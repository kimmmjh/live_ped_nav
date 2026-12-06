import { isInvalidSignalData, type Snapshot } from './signalTiming';
export type SignalCycle = {
  status: 'red'|'green'; expires: number; observedAt:number;
  redSeconds?:number; greenSeconds?:number; phaseStartedAt?:number; verification?: SignalCycle; cacheLearnedAt?: number;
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
  // Missing transitions must not discard durations already learned for the other phase.
  const retain = ():SignalCycle => {
    const duration=status==='red'?previous.redSeconds:previous.greenSeconds;
    return {...previous,...current,phaseStartedAt:duration===undefined?undefined:expires-duration*1000};
  };
  // A cached complete cycle can be re-anchored after many unpolled periods.
  const predicted=cycleSignal(previous,at);
  if(predicted && predicted.status===status && Math.abs(predicted.remaining-signal.remaining_seconds)<=30) {
    return retain();
  }
  if(status===previous.status) {
    // A countdown correction alone is not evidence that both phase durations changed.
    return retain();
  }
  const delay=at-previous.expires;
  if(delay>60000) return retain(); // Do not infer durations across long unobserved gaps.
  // The observed color change wins over the old countdown prediction.
  // If it arrived early, use its remaining time as a conservative phase estimate.
  const startedAt=Math.min(previous.expires,at);
  const duration=(expires-startedAt)/1000;
  if(duration<3||duration>600) return retain();
  return {...previous,...current,phaseStartedAt:startedAt,
    ...(status==='red'?{redSeconds:duration}:{greenSeconds:duration})};
}
export function cycleSignal(cycle:SignalCycle|undefined,now:number) {
  if(!cycle?.redSeconds||!cycle.greenSeconds||cycle.phaseStartedAt===undefined||now<cycle.observedAt) return null;
  // Honor the latest observed countdown even when it exceeds the old phase estimate.
  if(now<cycle.expires) return {status:cycle.status,remaining:(cycle.expires-now)/1000};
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

// Presentation keeps ticking while a live refresh is pending or fails.
// This does not feed predicted states back into cycle collection.
export function presentedSignal(cycle:SignalCycle|undefined,data:Snapshot|undefined,direction:string|undefined,receivedAt:number,now:number,live:boolean) {
  const signal=data?.signals.find(s=>s.direction===direction);
  const remaining=signal?.remaining_seconds==null?null:signal.remaining_seconds-(now-receivedAt)/1000;
  const observed=data?.fresh&&signal&&!isInvalidSignalData(signal,data)&&
    ['red','green'].includes(signal.status)&&now>=receivedAt&&remaining!==null&&remaining>0
    ? {status:signal.status,remaining}:null;
  const predicted=cycleSignal(cycle,now);
  // A partial cycle still provides a valid countdown until its observed expiry.
  const last=cycle&&now>=cycle.observedAt&&now<cycle.expires
    ? {status:cycle.status,remaining:(cycle.expires-now)/1000}:null;
  return live?(observed??predicted??last):(predicted??observed??last);
}
