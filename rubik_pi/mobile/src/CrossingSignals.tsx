import React from 'react';
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { crossingMatch, type RouteCrossing } from './routeCrossings';
import type { CrossingResponse } from './useRouteCrossingSignals';
import { timedSignal, unknownReason } from './signalTiming';
import { color, radius, type, ui } from './uiTheme';

export function crossingLabel(crossing: RouteCrossing, response: CrossingResponse | undefined, now: number, count?: number, enabled = true) {
  if (!crossing.direction) return '시설 방향 배정 미확인';
  if (!enabled) return '테스트 모드에서 신호 조회';
  if (response?.error) return response.error;
  if (!response?.data) return '신호 조회 중…';
  const data = response.data;
  const match = crossingMatch(crossing, data, count);
  const signal = data.signals.find(s => s.direction === match.direction);
  if (!signal) return match.expected ? '해당 방위 보행 신호 미제공' : '방위 매칭 미확인';
  const elapsed = Math.max(0, (now - response.at) / 1000);
  const phase = timedSignal(data, match.direction, elapsed);
  if (!phase) return unknownReason(signal, data, elapsed);
  const source = data.mock ? '모의' : '실시간';
  return `${source} · ${signal.direction.toUpperCase()} · ${phase.status === 'green' ? '녹색' : '적색'} ${Math.ceil(phase.remaining)}초`;
}

export function CrossingSignals({ crossings, responses, counts, enabled, now, onSelect }: {
  crossings: RouteCrossing[]; responses: Record<string, CrossingResponse>; counts: Record<string, number>;
  enabled: boolean;
  now: number; onSelect: (crossing: RouteCrossing) => void;
}) {
  return <View style={styles.panel}>
    <Text style={styles.note}>경로 횡단보도</Text>
    {!crossings.length ? <Text style={styles.note}>이 경로에서 보행등이 확인된 횡단보도가 없습니다.</Text> :
      <ScrollView horizontal showsHorizontalScrollIndicator={false}>
        {crossings.map((crossing, index) => {
          const id = crossing.intersection?.id ?? '';
          return <Pressable key={crossing.key} accessibilityRole="button"
          style={({ pressed }) => [styles.card, pressed && ui.pressed]}
          onPress={() => onSelect(crossing)}>
          <Text numberOfLines={1} style={styles.name}>{index + 1}. {crossing.facilityName || crossing.intersection?.name || '횡단보도'}</Text>
          <Text style={styles.value}>{crossingLabel(crossing, responses[id], now, counts[id], enabled)}</Text>
        </Pressable>; })}
      </ScrollView>}
  </View>;
}
const styles = StyleSheet.create({
  panel: { ...ui.card, ...ui.floating, padding: 10, marginBottom: 8 },
  note: { ...type.note, fontSize: 12, marginBottom: 5 },
  card: { width: 190, padding: 8, marginRight: 8, borderRadius: radius.control, backgroundColor: color.canvas,
    borderColor: color.border, borderWidth: 1 },
  name: type.note,
  value: { ...type.label, ...type.number, fontSize: 14, marginTop: 2 },
});
