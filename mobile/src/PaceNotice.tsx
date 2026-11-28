import React, { useState } from 'react';
import { Text, View } from 'react-native';
import { crossingDirection, type RouteCrossing } from './routeCrossings';
import type { CrossingResponse } from './useRouteCrossingSignals';
import { assessPaceAdvice, holdPaceNotice, type HeldPaceNotice } from './paceAdvice';
import type { Fix } from './walkingGuidance';
export function usePaceNotice({crossings,responses,counts,along,fix,now,enabled,debug=false}:{crossings:RouteCrossing[];responses:Record<string,CrossingResponse>;counts:Record<string,number>;along:number|null;fix:Fix|null;now:number;enabled:boolean;debug?:boolean}) {
  const c=along===null?undefined:crossings.find(c=>c.along>along);
  const id=c?.intersection?.id,response=id?responses[id]:undefined;
  const direction=c?crossingDirection(c,response?.data,id?counts[id]:undefined):undefined;
  const assessment=!enabled?{advice:null,reason:'경로 위 GPS 위치 확인 필요'}:
    !c||along===null?{advice:null,reason:'앞으로 남은 횡단보도 없음'}:
    response?.error?{advice:null,reason:'신호 조회 오류'}:
    assessPaceAdvice(response?.data,direction,response?(now-response.at)/1000:0,c.along-along,c.crossingLengthMeters,fix?.speed??null);
  const advice=assessment.advice;
  const instantSpeed=fix?.speed;
  const speedDetail=instantSpeed!=null&&Number.isFinite(instantSpeed)&&instantSpeed>=0
    ? `순간 ${instantSpeed.toFixed(2)} → 250% ${(instantSpeed*2.5).toFixed(2)} m/s`
    : '순간속도 미수신';
  const [held,setHeld]=useState<HeldPaceNotice|null>(null);
  const key=enabled&&c?c.key:null;
  const visible=holdPaceNotice(held,key,advice?{arrivalOnly:advice.arrivalOnly,speedDetail}:null,now);
  if(visible!==held) setHeld(visible);
  if(!visible) {
    return debug?<Text style={{fontSize:12,color:'#64748b',marginTop:8}}>속도 안내: {assessment.reason}{'\n'}판정 기준: {speedDetail}</Text>:null;
  }
  return <View accessibilityLiveRegion="polite" style={{marginTop:10,padding:12,borderRadius:12,backgroundColor:'#fef3c7'}}>
    <Text style={{fontWeight:'700',color:'#92400e'}}>{visible.arrivalOnly?'조금 빠르게 걸으면 녹색 신호가 끝나기 전에 도착할 것으로 예상돼요':'조금 빠르게 걸으면 이번 신호에 맞출 것으로 예상돼요'}</Text>
    <Text style={{fontSize:12,color:'#92400e',marginTop:4}}>{visible.speedDetail}로 접근할 때</Text>
  </View>;
}
