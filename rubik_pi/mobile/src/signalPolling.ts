import { isInvalidSignalData } from './signalTiming';
import { crossingDirection, type RouteCrossing } from './routeCrossings';
import type { CrossingResponse } from './useRouteCrossingSignals';
import type { SignalCycle } from './signalCycles';
import { shouldFetchSignal, usableFix, type Fix } from './walkingGuidance';

export function routePollingIds(crossings:RouteCrossing[],responses:Record<string,CrossingResponse>,counts:Record<string,number>,cycles:Record<string,SignalCycle>,position:{fix:Fix;along:number|null}|null,now:number) {
  const ids=new Set<string>();
  for(const crossing of crossings) {
    const id=crossing.intersection?.id;
    if(!id) continue;
    const direction=crossingDirection(crossing,responses[id]?.data,counts[id]);
    const cycle=direction?cycles[`${id}:${direction}`]:undefined;
    const complete=cycle?.redSeconds!==undefined&&cycle.greenSeconds!==undefined&&cycle.phaseStartedAt!==undefined;
    const valid=position&&position.along!==null&&usableFix(position.fix,now);
    const passed=valid&&position.along!>crossing.endAlong+10;
    if(passed) continue;
    const distance=valid?Math.max(0,crossing.along-position.along!):null;
    const speed=position?.fix.speed;
    const nearby=distance!==null&&shouldFetchSignal(distance,speed!==null&&speed!==undefined&&Number.isFinite(speed)&&speed>=0&&speed<=4?speed:null);
    const response=responses[id];
    const signal=response?.data?.signals.find(s=>s.direction===direction);
    const invalid=!!response?.error||!!(response?.data&&signal&&(isInvalidSignalData(signal,response.data)||!response.data.fresh||signal.status==='unknown'));
    if(!complete||nearby||invalid) ids.add(id);
  }
  return [...ids].sort();
}
