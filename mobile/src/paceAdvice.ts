import type { Snapshot } from './signalTiming';
export function paceAdvice(data:Snapshot|undefined,direction:string|undefined,elapsed:number,distance:number,length:number|undefined,speed:number|null,accuracy:number|null) {
  if(!data||!direction||data.mock||!data.fresh||!Number.isFinite(data.max_age_seconds)||data.max_age_seconds<=0||
    data.data_age_seconds===null||!Number.isFinite(data.data_age_seconds)||data.data_age_seconds<0||
    !Number.isFinite(elapsed)||elapsed<0||elapsed>10||data.data_age_seconds+elapsed>Math.min(10,data.max_age_seconds)||
    speed===null||!Number.isFinite(speed)||speed<0.5||speed>2||accuracy===null||!Number.isFinite(accuracy)||accuracy<0||accuracy>10||
    !Number.isFinite(distance)||distance<15||distance>60||length===undefined||!Number.isFinite(length)||length<3||length>80) return null;
  const signal=data.signals.find(s=>s.direction===direction);
  if(!signal||signal.status!=='green'||signal.invalid_time||signal.remaining_seconds===null||!Number.isFinite(signal.remaining_seconds)||signal.remaining_seconds<=0||signal.remaining_seconds>600) return null;
  const buffer=5+accuracy/speed+data.data_age_seconds;
  const deadline=signal.remaining_seconds-elapsed-length/speed-buffer;
  const normal=distance/speed,fast=distance/(speed*1.2);
  const missed=normal-deadline;
  if(deadline<=0||missed<1||missed>5||fast>deadline) return null;
  return {targetSpeed:distance/deadline};
}
export type PaceNoticeState={last:number;key:string|null;count:number;shown:string[];until:number};
export const emptyPaceNotice: PaceNoticeState={last:0,key:null,count:0,shown:[],until:0};
export function trackPaceNotice(previous:PaceNoticeState,key:string|null,timestamp:number,now:number):PaceNoticeState {
  if(timestamp===previous.last) return previous;
  const count=key&&key===previous.key&&timestamp>previous.last&&timestamp-previous.last<=3000?previous.count+1:key?1:0;
  const show=key&&count>=3&&!previous.shown.includes(key);
  return {last:timestamp,key,count,shown:show?[...previous.shown,key]:previous.shown,until:show?now+8000:previous.until};
}
