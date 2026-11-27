import React, { useState } from 'react';
import { Text, View } from 'react-native';
import { crossingDirection, type RouteCrossing } from './routeCrossings';
import type { CrossingResponse } from './useRouteCrossingSignals';
import { paceAdvice, trackPaceNotice, emptyPaceNotice } from './paceAdvice';
import { color, radius, type } from './uiTheme';
import type { Fix } from './walkingGuidance';
export function usePaceNotice({crossings,responses,counts,along,speed,fix,now,enabled}:{crossings:RouteCrossing[];responses:Record<string,CrossingResponse>;counts:Record<string,number>;along:number|null;speed:number|null;fix:Fix|null;now:number;enabled:boolean}) {
  const c=along===null?undefined:crossings.find(c=>c.endAlong+10>=along);
  const id=c?.intersection?.id,response=id?responses[id]:undefined;
  const direction=c?crossingDirection(c,response?.data,id?counts[id]:undefined):undefined;
  const advice=enabled&&c&&along!==null&&response&&!response.error?paceAdvice(response.data,direction,(now-response.at)/1000,c.along-along,c.crossingLengthMeters,speed,fix?.accuracy??null):null;
  const key=advice?`${id}:${direction}`:null;
  const [state,setState]=useState(emptyPaceNotice);
  const next=trackPaceNotice(state,key,fix?.timestamp??0,now);
  if(next!==state) setState(next);
  if(!advice||!key||next.key!==key||next.count<3||now>=next.until) return null;
  return <View accessibilityLiveRegion="polite" style={{padding:10,borderRadius:radius.control,backgroundColor:color.warningTint}}>
    <Text style={[type.label, {color:color.warning}]}>조금 빠르게 걸으면 이번 신호에 맞출 것으로 예상돼요.</Text>
    <Text style={[type.note, {color:color.warning}]}>최근 1분 평균보다 최대 20% 빠르게 접근할 때의 예상이에요. 실제 보행 신호를 확인하세요.</Text>
  </View>;
}
