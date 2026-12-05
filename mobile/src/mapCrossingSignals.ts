import { crossingDirection, type RouteCrossing } from './routeCrossings';
import { transitionColor, observedPhase, displaySignal, isInvalidSignalData, type Evidence, type Snapshot } from './signalTiming';
export type MapCrossingSignal={crossing:RouteCrossing;status:string;remaining:number|null;invalid:boolean};
export function mapCrossingSignals(crossings:RouteCrossing[],snapshot:{data:Snapshot;received:number}|null,evidence:Record<string,Evidence>,now:number,pending=false):MapCrossingSignal[] {
  return crossings.map(crossing=>{
    if(!crossing.hasSignal) return {crossing,status:'unknown',remaining:null,invalid:false};
    const direction=crossingDirection(crossing,snapshot?.data);
    const signal=snapshot?.data.signals.find(s=>s.direction===direction);
    if(!snapshot||!signal) return {crossing,status:'unknown',remaining:null,invalid:false};
    const invalid=isInvalidSignalData(signal,snapshot.data);
    const elapsed=Math.max(0,(now-snapshot.received)/1000);
    const usable=snapshot.data.fresh&&!invalid&&(signal.remaining_seconds!==null||
      (snapshot.data.data_age_seconds!==null&&snapshot.data.data_age_seconds+elapsed<=snapshot.data.max_age_seconds));
    const shown=observedPhase(signal,snapshot.data,elapsed)??transitionColor(signal,snapshot.data,snapshot.received,now)??displaySignal(signal,usable,elapsed,invalid?undefined:evidence[signal.direction],now,pending);
    return {crossing,...shown,invalid};
  });
}
