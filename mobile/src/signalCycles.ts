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
  // A cached complete cycle can be re-anchored after many unpolled periods.
  const predicted=cycleSignal(previous,at);
  if(predicted && predicted.status===status && Math.abs(predicted.remaining-signal.remaining_seconds)<=10) {
    return {...previous,...current,phaseStartedAt:expires-(status==='red'?previous.redSeconds!:previous.greenSeconds!)*1000};
  }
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
export function cycleSignal(cycle:SignalCycle|undefined,now:number) {
  if(!cycle?.redSeconds||!cycle.greenSeconds||cycle.phaseStartedAt===undefined||now<cycle.observedAt) return null;
  const red=cycle.redSeconds,green=cycle.greenSeconds,period=red+green;
  const duration=cycle.status==='red'?red:green;
  const start=cycle.expires-duration*1000;
  const phase=((now-start)/1000%period+period)%period;
  const first=phase<duration;
  const status=first?cycle.status:cycle.status==='red'?'green':'red';
  return {status,remaining:first?duration-phase:period-phase};
}
export function cycleWait(cycle:SignalCycle|undefined,now:number,eta:number) {
  if(!Number.isFinite(eta)||eta<0||!cycle||now<cycle.observedAt) return null;
  const signal=cycleSignal(cycle,now+eta*1000);
  return signal?(signal.status==='red'?signal.remaining:0):null;
}
