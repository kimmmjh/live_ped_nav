import type { Snapshot } from './signalTiming';
type PaceAdvice = { approachSeconds: number; crossingSeconds: number };
export function assessPaceAdvice(data:Snapshot|undefined,direction:string|undefined,elapsed:number,distance:number,length:number|undefined,speed:number|null):{advice:PaceAdvice|null;reason:string} {
  const no=(reason:string)=>({advice:null,reason});
  if(!data) return no('신호 응답 대기');
  if(!direction) return no('신호 방향 매칭 대기');
  if(data.mock) return no('모의 신호는 판정하지 않음');
  if(!data.fresh||!Number.isFinite(elapsed)||elapsed<0) return no('사용 가능한 신호 응답 필요');
  const signal=data.signals.find(s=>s.direction===direction);
  if(!signal||signal.status!=='green'||signal.invalid_time||signal.remaining_seconds===null||!Number.isFinite(signal.remaining_seconds)||signal.remaining_seconds<=0||signal.remaining_seconds>600) return no('유효한 녹색 신호 필요');
  return assessGreenPace(signal.remaining_seconds-elapsed,distance,length,speed);
}

export function assessGreenPace(remaining:number,distance:number,length:number|undefined,speed:number|null) {
  const no=(reason:string)=>({advice:null,reason});
  if(speed===null||!Number.isFinite(speed)||speed<=0) return no('이동 속도 확인 필요');
  if(!Number.isFinite(distance)||distance<0) return no('횡단보도까지 거리 확인 필요');
  if(length===undefined||!Number.isFinite(length)||length<=0) return no('횡단 길이 데이터 확인 필요');
  // Follow a valid countdown to its end, matching the API polling schedule.
  const deadline=remaining-1;
  const normal=(distance+length)/speed;
  const approachSeconds=distance/(speed*2.5);
  const crossingSeconds=length/(speed*1.5);
  if(deadline<=0) return no('남은 녹색 시간 부족');
  if(normal<=deadline) return no('현재 순간속도로도 시간 내 도착 가능');
  if(approachSeconds+crossingSeconds>deadline) return no('진입 및 횡단 시간 부족');
  return {advice:{approachSeconds,crossingSeconds},reason:'횡단 시간 포함 조건 충족'};
}
export function paceAdvice(...args:Parameters<typeof assessPaceAdvice>) {
  return assessPaceAdvice(...args).advice;
}

export type HeldPaceNotice = { key:string; until:number };
export function holdPaceNotice(previous:HeldPaceNotice|null,key:string|null,eligible:boolean,now:number):HeldPaceNotice|null {
  if(!key) return null;
  if(previous?.key===key&&now<previous.until) return previous;
  return eligible?{key,until:now+30000}:null;
}
