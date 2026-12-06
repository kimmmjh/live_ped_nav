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
  const labels = crossings.map(crossing => {
    const id = crossing.intersection?.id ?? '';
    return crossingLabel(crossing, responses[id], now, counts[id], enabled);
  });
  const shared = labels.length > 1 && labels.every(label => label === labels[0]) ? labels[0] : null;
  return <View style={styles.panel}>
    <Text numberOfLines={1} style={styles.note}>
      {crossings.length ? `경로 횡단보도 ${crossings.length}곳${enabled && shared ? ' · ' + shared : ''}` : '보행등이 있는 횡단보도 없음'}</Text>
    {crossings.length > 0 &&
      <ScrollView horizontal showsHorizontalScrollIndicator={false}>
        {crossings.map((crossing, index) => {
          return <Pressable key={crossing.key} accessibilityRole="button"
          style={({ pressed }) => [styles.card, pressed && ui.pressed]}
          onPress={() => onSelect(crossing)}>
          <Text numberOfLines={1} style={styles.name}>{index + 1}. {crossing.facilityName || crossing.intersection?.name || '횡단보도'}</Text>
          {enabled && !shared && <Text numberOfLines={1} style={labels[index].includes('녹색') ? [styles.live, styles.green]
            : labels[index].includes('적색') ? [styles.live, styles.red] : styles.status}>{labels[index]}</Text>}
        </Pressable>; })}
      </ScrollView>}
  </View>;
}
const styles = StyleSheet.create({
  panel: { paddingTop: 4 },
  note: { ...type.section, marginBottom: 8 },
  card: { minWidth: 120, maxWidth: 200, minHeight: 44, justifyContent: 'center', paddingVertical: 8, paddingHorizontal: 12,
    marginRight: 8, borderRadius: radius.control, borderWidth: 1, borderColor: color.controlBorder },
  name: type.label,
  status: { ...type.note, marginTop: 2 },
  live: { ...type.label, ...type.number, marginTop: 2 },
  green: { color: color.textSuccess },
  red: { color: color.textError },
});
