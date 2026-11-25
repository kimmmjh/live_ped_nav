import { isInvalidSignalData, type Snapshot } from './signalTiming';
export type SignalCycle = {
  status: 'red'|'green'; expires: number; observedAt:number;
  redSeconds?:number; greenSeconds?:number; phaseStartedAt?:number;
};
// Durations are estimates from observed transitions, never the initial remainder.
export function observeCycle(previous:SignalCycle|undefined,data:Snapshot,direction:string,at:number):SignalCycle|undefined {
  const signal=data.signals.find(s=>s.direction===direction);
  if(data.mock||!data.fresh||data.data_age_seconds===null||data.data_age_seconds<0||data.data_age_seconds>data.max_age_seconds||
    !signal||isInvalidSignalData(signal,data)||!['red','green'].includes(signal.status)||signal.remaining_seconds===null||!Number.isFinite(signal.remaining_seconds)||signal.remaining_seconds<=0) return previous;
  if(previous && at<=previous.observedAt) return previous;
  const status=signal.status as 'red'|'green', expires=at+signal.remaining_seconds*1000;
  const current:SignalCycle={status,expires,observedAt:at};
  if(!previous) return current;
  if(status===previous.status) {
    // A changed countdown end means the previously inferred schedule no longer applies.
    return Math.abs(expires-previous.expires)<=10000?{...previous,...current}:current;
  }
  const delay=at-previous.expires;
  if(delay < -2000 || delay>30000) return current; // Cannot bridge missing phases.
  const duration=(expires-previous.expires)/1000;
  if(duration<3||duration>600) return current;
  return {...previous,...current,phaseStartedAt:previous.expires,
    ...(status==='red'?{redSeconds:duration}:{greenSeconds:duration})};
}
export function cycleWait(cycle:SignalCycle|undefined,now:number,eta:number) {
  if(!cycle?.redSeconds||!cycle.greenSeconds||cycle.phaseStartedAt===undefined||now<cycle.observedAt||now-cycle.observedAt>600000||!Number.isFinite(eta)||eta<0) return null;
  const period=cycle.redSeconds+cycle.greenSeconds;
  const phase=((now+eta*1000-cycle.phaseStartedAt)/1000%period+period)%period;
  if(cycle.status==='red') return phase<cycle.redSeconds?cycle.redSeconds-phase:0;
  return phase<cycle.greenSeconds?0:period-phase;
}
