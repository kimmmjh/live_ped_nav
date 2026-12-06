import { useEffect, useRef, useState } from 'react';
import Storage from 'expo-sqlite/kv-store';
import { crossingDirection, type RouteCrossing } from './routeCrossings';
import type { CrossingResponse } from './useRouteCrossingSignals';
import { observeCycle, type SignalCycle } from './signalCycles';
import { applyCachedDurations, cachedDurations, matchesSchedule, parseCycleRecords, rememberCycle } from './signalCycleCache';

const storageKey = 'pedestrian-signal-durations-v1';

export function useRouteSignalCycles(session:string,enabled:boolean,crossings:RouteCrossing[],responses:Record<string,CrossingResponse>,counts:Record<string,number>,now:number) {
  const countsKey = JSON.stringify(counts);
  const [state,setState] = useState(() => {
    let raw = null;
    try { raw = Storage.getItemSync(storageKey); }
    catch { console.warn('신호 주기 기록을 읽지 못했습니다.'); }
    return {session, baseline:responses, crossings, responses:{} as typeof responses, countsKey:'', enabled,
      records:parseCycleRecords(raw,Date.now()), cycles:{} as Record<string,SignalCycle>};
  });
  const saved = useRef(state.records);
  useEffect(() => {
    if (saved.current === state.records) return;
    try {
      Storage.setItemSync(storageKey,JSON.stringify(state.records));
      saved.current = state.records;
    }
    catch { console.warn('신호 주기 기록을 저장하지 못했습니다.'); }
  },[state.records]);

  if (state.session===session && state.crossings===crossings && state.responses===responses &&
    state.countsKey===countsKey && state.enabled===enabled) return {cycles:state.cycles, records:state.records};

  const baseline = session===state.session ? state.baseline : responses;
  const cycles = session===state.session ? {...state.cycles} : {};
  let records = state.records;
  if (enabled) for (const crossing of crossings) {
    const id = crossing.intersection?.id;
    const response = id ? responses[id] : undefined;
    if (!id || !response?.data || response.error || response.at===baseline[id]?.at) continue;
    const direction = crossingDirection(crossing,response.data,counts[id]);
    if (!direction) continue;
    const key = `${id}:${direction}`;
    const previous = cycles[key];
    if (previous?.redSeconds && previous.greenSeconds && !previous.verification) continue;
    const observed = previous?.verification ?? previous;
    const live = observeCycle(observed,response.data,direction,response.at);
    if (!live || live===observed || (!previous && live.expires<=Math.max(now,response.receivedAt ?? response.at))) continue;
    const cached = previous?.verification
      ? records.find(record => record.key===key && record.learnedAt===previous.cacheLearnedAt)
      : previous ? undefined : cachedDurations(records,key,response.at);
    const next = cached ? applyCachedDurations(live,cached) : live;
    if (cached && next===live && matchesSchedule(cached,response.at) && !(live.redSeconds && live.greenSeconds)) records = records.filter(r=>r!==cached);
    if (next.redSeconds && next.greenSeconds && !next.verification) records = rememberCycle(records,key,next);
    cycles[key] = next;
  }
  setState({session,baseline,crossings,responses,countsKey,enabled,records,cycles});
  return {cycles,records};
}
