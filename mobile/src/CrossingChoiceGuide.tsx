import { EstimatedTime } from './EstimatedTime';
import React from 'react';
import { Pressable, Text, View } from 'react-native';
import { allIntersections } from './intersections';
import { compareCrossingChoice, type CrossingChoice } from './crossingChoices';
import type { CrossingResponse } from './useRouteCrossingSignals';
import type { SignalCycle } from './signalCycles';
import type { WalkingRoute } from './useWalkingRoute';
import { directionNames } from './routeCrossings';
export function CrossingChoiceGuide({choices,responses,counts,cycles,along,speed,now,onRoute}:{choices:CrossingChoice[];responses:Record<string,CrossingResponse>;counts:Record<string,number>;cycles:Record<string,SignalCycle>;along:number;speed:number|null;now:number;onRoute:(route:WalkingRoute)=>void}) {
  const choice=choices.find(c=>along<=c.start_m+2&&c.start_m-along<=150);
  if(!choice) return null;
  const comparison=compareCrossingChoice(choice,allIntersections,responses,counts,cycles,along,speed,now);
  if(!comparison) return null;
  const label=(directions:string[])=>directions.map(d=>directionNames[d]??d).join(' → ');
  return <View style={{padding:10,marginTop:8,borderRadius:12,backgroundColor:'#ede9fe'}}>
    <Text style={{fontSize:13,fontWeight:'700',color:'#6d28d9'}}>{choice.name} · 횡단 순서 비교</Text>
      <Text style={{fontSize:12,marginTop:4}}>현재 {label(comparison.directions[0])} · 통과까지 약 <EstimatedTime key={choice.id} seconds={comparison.seconds[0]} now={now}/></Text>
      <Text style={{fontSize:12,marginTop:4}}>반대편 {label(comparison.directions[1])} · 통과까지 약 <EstimatedTime key={choice.id} seconds={comparison.seconds[1]} now={now}/></Text>
      {comparison.best===1?<Pressable accessibilityRole="button" onPress={()=>onRoute(choice.alternative)} style={{paddingVertical:10}}><Text style={{fontWeight:'700',color:'#6d28d9'}}>더 빠른 횡단 순서로 안내</Text></Pressable>:<Text style={{fontSize:12,marginTop:5}}>현재 경로의 횡단 순서가 유리합니다.</Text>}
  </View>;
}
