import React from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { ActionButton } from './ActionButton';
import { compareCrossingChoice, type CrossingChoice } from './crossingChoices';
import { allIntersections } from './intersections';
import { crossingSideNames } from './routeCrossings';
import type { SignalCycle } from './signalCycles';
import type { CrossingResponse } from './useRouteCrossingSignals';
import type { WalkingRoute } from './useWalkingRoute';
import { color, type, ui } from './uiTheme';

export function CrossingChoiceGuide({ choices, responses, counts, cycles, along, speed, now, onRoute }: {
  choices: CrossingChoice[];
  responses: Record<string, CrossingResponse>;
  counts: Record<string, number>;
  cycles: Record<string, SignalCycle>;
  along: number;
  speed: number | null;
  now: number;
  onRoute: (route: WalkingRoute) => void;
}) {
  const choice = choices.find(candidate => along <= candidate.start_m + 2 && candidate.start_m - along <= 150);
  if (!choice) return null;

  const comparison = compareCrossingChoice(choice, allIntersections, responses, counts, cycles, along, speed, now);
  const label = (directions: string[]) => directions.map(direction => crossingSideNames[direction] + '측').join(' → ');
  const seconds = (index: number) => Math.ceil(comparison!.seconds[index] / 10) * 10;

  return <View style={styles.card}>
    <Text style={type.label}>{choice.name} · 횡단 순서 비교</Text>
    {comparison ? <>
      <Text style={type.note}>현재 {label(comparison.directions[0])} · 통과까지 약 {seconds(0)}초</Text>
      <Text style={type.note}>반대편 {label(comparison.directions[1])} · 통과까지 약 {seconds(1)}초</Text>
      {comparison.best === 1
        ? <ActionButton variant="secondary" label="더 빠른 횡단 순서로 안내" onPress={() => onRoute(choice.alternative)} />
        : <Text style={type.note}>현재 경로의 횡단 순서가 유리해요.</Text>}
    </> : <Text style={type.note}>네 횡단보도의 방위와 신호 주기, 평균 보행 속도를 확인하고 있어요.</Text>}
  </View>;
}

const styles = StyleSheet.create({
  card: { ...ui.card, backgroundColor: color.canvas, padding: 10, gap: 4 },
});
