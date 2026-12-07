import { cycleSignal, type SignalCycle } from './signalCycles';
import React, { useState } from 'react';
import { Text, View } from 'react-native';
import { color, radius, type } from './uiTheme';
import { crossingDirection, paceExtent, type RouteCrossing } from './routeCrossings';
import type { CrossingResponse } from './useRouteCrossingSignals';
import { paceAdviceRangeMeters, assessSignalPace, assessPaceAdvice, type PaceAssessment, holdPaceNotice, type HeldPaceNotice } from './paceAdvice';
import type { Fix } from './walkingGuidance';
export function usePaceNotice({cycles,crossings,responses,counts,along,fix,now,enabled,testModeEnabled,instruction}:{cycles:Record<string,SignalCycle>;crossings:RouteCrossing[];responses:Record<string,CrossingResponse>;counts:Record<string,number>;along:number|null;fix:Fix|null;now:number;enabled:boolean;testModeEnabled:boolean;instruction:string}) {
  const c=along===null?undefined:crossings.find(c=>c.along>along);
  const id=c?.intersection?.id,response=id?responses[id]:undefined;
  const direction=c?crossingDirection(c,response?.data,id?counts[id]:undefined):undefined;
  const cycle=id&&direction?cycles[`${id}:${direction}`]:undefined;
  const predicted=cycleSignal(cycle,now);
  const observed=response?.data?.signals.find(signal=>signal.direction===direction);
  const livePhase=!response?.error&&response?.data?.fresh&&!response.data.mock&&observed&&!observed.invalid_time&&
    observed.remaining_seconds!==null&&observed.remaining_seconds<=600&&now>=response.at&&
    now<response.at+observed.remaining_seconds*1000?observed.status:null;
  const phase=predicted?.status??livePhase;
  const extent=c?paceExtent(c):undefined;
  const distance=extent&&along!==null?Math.max(0,extent.start-along):null;
  const inRange=distance!==null && distance<=paceAdviceRangeMeters;
  const speed=fix?.speed??null;
  let assessment:PaceAssessment={advice:null,reason:enabled?'앞으로 건널 신호등 없음':instruction};
  if(enabled&&c&&distance!==null&&!inRange) assessment.reason=`횡단보도 ${paceAdviceRangeMeters}m 밖`;
  if(enabled&&c&&inRange) {
    if(predicted) {
      assessment=assessSignalPace(predicted.status,predicted.remaining,cycle?.greenSeconds,distance,extent?.length,speed);
    } else if(response?.error) {
      assessment={advice:null,reason:'신호 조회 실패'};
    } else {
      assessment=assessPaceAdvice(response?.data,direction,response?(now-response.at)/1000:0,distance,extent?.length,speed,cycle?.greenSeconds);
    }
  }
  const [held,setHeld]=useState<HeldPaceNotice|null>(null);
  const key=enabled&&inRange&&c&&(phase==='green'||phase==='red')?`${c.key}:${phase}`:null;
  const visible=holdPaceNotice(held,key,assessment.advice!==null,now);
  if(visible!==held) setHeld(visible);
  if(!visible&&!testModeEnabled) return null;
  if(visible) {
    return <View accessibilityLiveRegion="polite" style={{padding:10,borderRadius:radius.control,backgroundColor:color.warningTint}}>
      <Text numberOfLines={1} adjustsFontSizeToFit style={[type.label,{color:color.warning,fontSize:16,textAlign:'center'}]}>
        조금 서두르면 다음 횡단보도 안기다려도 돼요.
      </Text>
    </View>;
  }
  return <Text numberOfLines={1} style={type.note}>
    {`속도 판정 · ${assessment.reason}`}
  </Text>;
}
