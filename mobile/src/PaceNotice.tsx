import { cycleSignal, type SignalCycle } from './signalCycles';
import React, { useState } from 'react';
import { Text, View } from 'react-native';
import { crossingDirection, type RouteCrossing } from './routeCrossings';
import type { CrossingResponse } from './useRouteCrossingSignals';
import { assessGreenPace, paceAdvice, holdPaceNotice, type HeldPaceNotice } from './paceAdvice';
import type { Fix } from './walkingGuidance';
export function usePaceNotice({cycles,crossings,responses,counts,along,fix,now,enabled}:{cycles:Record<string,SignalCycle>;crossings:RouteCrossing[];responses:Record<string,CrossingResponse>;counts:Record<string,number>;along:number|null;fix:Fix|null;now:number;enabled:boolean}) {
  const c=along===null?undefined:crossings.find(c=>c.along>along);
  const id=c?.intersection?.id,response=id?responses[id]:undefined;
  const direction=c?crossingDirection(c,response?.data,id?counts[id]:undefined):undefined;
  const predicted=id&&direction?cycleSignal(cycles[`${id}:${direction}`],now):null;
  let advice=null;
  if(enabled&&c&&along!==null) {
    const distance=c.along-along, speed=fix?.speed??null;
    if(predicted?.status==='green') {
      advice=assessGreenPace(predicted.remaining,distance,c.crossingLengthMeters,speed).advice;
    } else if(!predicted&&!response?.error) {
      advice=paceAdvice(response?.data,direction,response?(now-response.at)/1000:0,distance,c.crossingLengthMeters,speed);
    }
  }
  const [held,setHeld]=useState<HeldPaceNotice|null>(null);
  const key=enabled&&c&&predicted?.status!=='red'?c.key:null;
  const visible=holdPaceNotice(held,key,advice?{arrivalOnly:advice.arrivalOnly}:null,now);
  if(visible!==held) setHeld(visible);
  if(!visible) return null;
  return <View accessibilityLiveRegion="polite" style={{marginTop:10,padding:12,borderRadius:12,backgroundColor:'#fef3c7'}}>
    <Text style={{fontWeight:'700',color:'#92400e'}}>{visible.arrivalOnly?'조금 빠르게 걸으면 녹색 신호가 끝나기 전에 도착할 것으로 예상돼요':'조금 빠르게 걸으면 이번 신호에 맞출 것으로 예상돼요'}</Text>
  </View>;
}
