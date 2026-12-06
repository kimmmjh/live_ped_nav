import { isInvalidSignalData } from './signalTiming';
import { crossingDirection, type RouteCrossing } from './routeCrossings';
import type { CrossingResponse } from './useRouteCrossingSignals';
import type { SignalCycle } from './signalCycles';
import { usableFix, type Fix } from './walkingGuidance';

export function routePollingIds(crossings:RouteCrossing[],responses:Record<string,CrossingResponse>,counts:Record<string,number>,cycles:Record<string,SignalCycle>,position:{fix:Fix;along:number|null}|null,now:number,invalidOnly=false) {
  const ids=new Set<string>();
  for(const crossing of crossings) {
    const id=crossing.intersection?.id;
    if(!id || (crossing.referenceDirection===null && crossing.signalFacilityCount!==1)) continue;
    const direction=crossingDirection(crossing,responses[id]?.data,counts[id]);
    const cycle=direction?cycles[`${id}:${direction}`]:undefined;
    const complete=cycle?.redSeconds!==undefined&&cycle.greenSeconds!==undefined&&cycle.phaseStartedAt!==undefined&&!cycle.verification;
    if(complete) continue;
    if(invalidOnly) {
      const data=responses[id]?.data;
      const signal=data?.signals.find(s=>s.direction===direction);
      if(!data||!signal||!isInvalidSignalData(signal,data)) continue;
    }
    const valid=position&&position.along!==null&&usableFix(position.fix,now);
    const passed=valid&&position.along!>crossing.endAlong+10;
    if(passed) continue;
    ids.add(id);
  }
  return [...ids].sort();
}
