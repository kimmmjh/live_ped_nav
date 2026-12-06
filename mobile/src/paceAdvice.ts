import type { Snapshot } from './signalTiming';
const approachSpeedMultiplier = 2.3;
const crossingSpeedMultiplier = 1.5;
const comfortableMarginSeconds = 3;
export const paceAdviceRangeMeters = 110;

type PaceAdvice = { approachSeconds: number; crossingSeconds: number };
export type PaceAssessment = {
  advice: PaceAdvice | null;
  reason: string;
  times?: { normal: number; faster: number; deadline: number };
};
export function assessPaceAdvice(data:Snapshot|undefined,direction:string|undefined,elapsed:number,distance:number,length:number|undefined,speed:number|null,greenSeconds?:number):PaceAssessment {
  const no=(reason:string)=>({advice:null,reason});
  if(!data) return no('신호 응답 대기');
  if(!direction) return no('신호 방향 매칭 대기');
  if(data.mock) return no('모의 신호는 판정하지 않음');
  if(!data.fresh||!Number.isFinite(elapsed)||elapsed<0) return no('사용 가능한 신호 응답 필요');
  const signal=data.signals.find(s=>s.direction===direction);
  if(!signal||(signal.status!=='green'&&signal.status!=='red')||signal.invalid_time||signal.remaining_seconds===null||!Number.isFinite(signal.remaining_seconds)||signal.remaining_seconds<=0||signal.remaining_seconds>600) return no('유효한 신호색과 남은 시간 필요');
  return assessSignalPace(signal.status,signal.remaining_seconds-elapsed,greenSeconds,distance,length,speed);
}

export function assessSignalPace(status:'red'|'green',remaining:number,greenSeconds:number|undefined,distance:number,length:number|undefined,speed:number|null):PaceAssessment {
  const no=(reason:string)=>({advice:null,reason});
  if(speed===null||!Number.isFinite(speed)||speed<=0) return no('이동 속도 확인 필요');
  if(!Number.isFinite(distance)||distance<0) return no('횡단보도까지 거리 확인 필요');
  if(distance>paceAdviceRangeMeters) return no(`횡단보도 ${paceAdviceRangeMeters}m 밖`);
  if(length===undefined||!Number.isFinite(length)||length<=0) return no('횡단 길이 데이터 확인 필요');
  // Follow a valid countdown to its end, matching the API polling schedule.
  if(!Number.isFinite(remaining)||remaining<=0) return no('현재 신호 시간 확인 필요');
  const opensIn=status==='red'?remaining:0;
  const green=status==='green'?remaining:greenSeconds;
  if(green===undefined||!Number.isFinite(green)||green<=0) return no('녹색 지속시간 확인 필요');
  const deadline=opensIn+green-1;
  const normal=Math.max(opensIn,distance/speed)+length/speed;
  const approachSeconds=distance/(speed*approachSpeedMultiplier);
  const crossingSeconds=length/(speed*crossingSpeedMultiplier);
  const times={normal, faster:Math.max(opensIn,approachSeconds)+crossingSeconds, deadline};
  if(opensIn>0 && distance/speed<=opensIn) return {...no('현재 속도로 녹색 시작 전 도착 가능'),times};
  if(deadline<=0) return {...no('남은 녹색 시간 부족'),times};
  if(normal+comfortableMarginSeconds<=deadline) return {...no('현재 속도로도 횡단 완료 가능'),times};
  if(times.faster>deadline) return {...no('속도를 높여도 횡단 시간 부족'),times};
  return {advice:{approachSeconds,crossingSeconds},reason:'속도를 높이면 녹색 종료 전 횡단 예상',times};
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
