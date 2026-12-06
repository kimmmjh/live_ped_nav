import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AppState } from 'react-native';
import { isInvalidSignalData, type Evidence, nextPollMs, type Snapshot } from './signalTiming';
import type { RouteCrossing } from './routeCrossings';
import { baseUrl, fetchSignalApi } from './signalApi';
export type CrossingResponse = { data?: Snapshot; at: number; receivedAt?: number; pendingSince?: number; evidence?: Record<string,Evidence>; error?: string };

// One serial queue, one response per intersection shared by all of its crossings.
export function useRouteCrossingSignals(crossings: RouteCrossing[], session:string, enabled=true) {
  const idsKey = JSON.stringify([...new Set(crossings.flatMap(c => c.intersection ? [c.intersection.id] : []))].sort());
  const ids: string[] = useMemo(() => JSON.parse(idsKey), [idsKey]);
  const [responses, setResponses] = useState<Record<string, CrossingResponse>>({});
  const policy=useRef<Set<string>|null>(null);
  const updatePollingIds=useCallback((ids:string[])=>{policy.current=new Set(ids);},[]);
  const [foreground, setForeground] = useState(AppState.currentState === 'active');
  useEffect(() => {
    const sub = AppState.addEventListener('change', state => {
      setForeground(state === 'active');
    });
    return () => sub.remove();
  }, []);
  // Keep direction mapping snapshots with the app-lifetime cycle cache.
  useEffect(() => {
    if (!enabled || !foreground || !ids.length) return;
    let active = true;
    let timer: ReturnType<typeof setTimeout>;
    let controller: AbortController;
    const due = new Map(ids.map(id => [id, 0]));
    let previousAllowed=new Set<string>();
    let blockedUntil=0;
    async function poll() {
      const allowed=new Set(ids.filter(id=>policy.current?.has(id)??true));
      for(const id of allowed) if(!previousAllowed.has(id)) due.set(id,0);
      previousAllowed=allowed;
      const id=[...allowed].sort((a,b)=>due.get(a)!-due.get(b)!)[0];
      if(!id){timer=setTimeout(poll,1000);return;}
      const wait=Math.max(due.get(id)!,blockedUntil)-Date.now();
      if(wait>0){timer=setTimeout(poll,Math.min(wait,1000));return;}
      const at = Date.now();
      let delay = 10000, globalDelay = 1100;
      controller = new AbortController();
      setResponses(previous => ({...previous, [id]: {...previous[id], at: previous[id]?.at ?? at, pendingSince: at}}));
      const timeout = setTimeout(() => controller.abort(), 25000);
      try {
        if (!baseUrl) throw new Error('신호 서버 주소를 설정해 주세요.');
        const response = await fetchSignalApi(`/signals/${encodeURIComponent(id)}`, { signal: controller.signal });
        const data = await response.json();
        if (!response.ok) {
          if (Number.isFinite(Number(data.retry_after)) && Number(data.retry_after) > 0) {
            delay = Number(data.retry_after) * 1000;
            globalDelay = Math.max(globalDelay, delay);
            blockedUntil=Date.now()+globalDelay;
          }
          throw new Error(data.error || '신호 조회 실패');
        }
        if (data.id !== id || !Array.isArray(data.signals)) throw new Error('신호 응답 오류');
        delay = nextPollMs(data, Date.now() - at);
        const receivedAt = Date.now();
        if (active) setResponses(previous => {
          const evidence = {...previous[id]?.evidence};
          for (const signal of (data as Snapshot).signals) {
            if (data.fresh && !isInvalidSignalData(signal,data) && signal.remaining_seconds !== null &&
                signal.remaining_seconds > 0 && ['red','green','permissive'].includes(signal.status)) {
              evidence[signal.direction] = {status:signal.status, expires:at + signal.remaining_seconds * 1000};
            } else if (signal.raw_state && ['stop-And-Remain','protected-Movement-Allowed','permissive-Movement-Allowed'].includes(signal.raw_state) &&
                signal.remaining_seconds === null && data.fresh) {
              delete evidence[signal.direction];
            }
          }
          return {...previous, [id]: {data, at, receivedAt, evidence}};
        });
      } catch (error) {
        // Retain direction mapping and its original timestamp across failures.
        // Dropping it makes completed cycles look uncollected and restarts distant polling.
        if (active) setResponses(previous => ({ ...previous, [id]: {
          ...previous[id], at: previous[id]?.at ?? at, pendingSince: undefined,
          error: error instanceof Error ? error.message : '신호 연결 실패',
        } }));
      } finally {
        clearTimeout(timeout);
        due.set(id, Date.now() + delay);
        if (active) timer = setTimeout(poll, globalDelay);
      }
    }
    timer=setTimeout(poll,0);
    return () => { active = false; clearTimeout(timer); controller?.abort(); };
  }, [ids, foreground, session, enabled]);
  return {responses,updatePollingIds};
}
