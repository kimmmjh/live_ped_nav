import { EstimatedTime } from './EstimatedTime';
import React from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { ActionButton } from './ActionButton';
import { color, type, ui } from './uiTheme';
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
  return <View style={styles.card}>
    <Text style={type.label}>{choice.name} · 횡단 순서 비교</Text>
      <Text style={type.note}>현재 {label(comparison.directions[0])} · 통과까지 약 <EstimatedTime key={choice.id} seconds={comparison.seconds[0]} now={now}/></Text>
      <Text style={type.note}>반대편 {label(comparison.directions[1])} · 통과까지 약 <EstimatedTime key={choice.id} seconds={comparison.seconds[1]} now={now}/></Text>
      {comparison.best===1?<ActionButton variant="secondary" label="더 빠른 횡단 순서로 안내" onPress={()=>onRoute(choice.alternative)} />:<Text style={type.note}>현재 경로의 횡단 순서가 유리합니다.</Text>}
  </View>;
}

const styles = StyleSheet.create({
  card: { ...ui.card, backgroundColor: color.canvas, padding: 10, gap: 4 },
});
