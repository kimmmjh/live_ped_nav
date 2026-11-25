import React from 'react';
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { crossingDirection, directionNames, type RouteCrossing } from './routeCrossings';
import type { CrossingResponse } from './useRouteCrossingSignals';
import { isInvalidSignalData } from './signalTiming';
import { color, radius, type, ui } from './uiTheme';

export function crossingLabel(crossing: RouteCrossing, response: CrossingResponse | undefined, now: number, count?: number) {
  if (crossing.source === 'facility_candidate') return crossing.hasSignal ? '횡단 후보 · 신호 연결 미확인' : '횡단 후보 · 보행등 없음';
  if (!crossing.intersection) return '신호 연결 미확인';
  if (response?.error) return response.error;
  if (!response?.data) return '신호 조회 중…';
  const data = response.data;
  const direction = crossingDirection(crossing, data, count);
  const signal = data.signals.find(s => s.direction === direction);
  if (!signal) return '방위 매칭 미확인';
  if (isInvalidSignalData(signal, data)) return 'invalid data';
  const elapsed = Math.max(0, (now - response.at) / 1000);
  const remaining = signal.remaining_seconds === null ? null : signal.remaining_seconds - elapsed;
  const fresh = data.fresh && (remaining !== null ? remaining > 0 :
    data.data_age_seconds !== null && data.data_age_seconds + elapsed <= data.max_age_seconds);
  if (!fresh || !['green', 'red'].includes(signal.status)) return '확인 불가';
  return `${data.mock ? '모의 · ' : ''}${directionNames[direction!]} · ${signal.status === 'green' ? '녹색' : '적색'}${remaining !== null ? ` ${Math.ceil(remaining)}초` : ''}`;
}

export function CrossingSignals({ crossings, responses, counts, now, onSelect }: {
  crossings: RouteCrossing[]; responses: Record<string, CrossingResponse>; counts: Record<string, number>;
  now: number; onSelect: (crossing: RouteCrossing) => void;
}) {
  return <View style={styles.panel}>
    <Text style={styles.note}>경로 횡단보도 · 자동 매칭(미검증)</Text>
    {!crossings.length ? <Text style={styles.note}>이 경로에서 횡단보도 태그나 시설 후보를 찾지 못했습니다.</Text> :
      <ScrollView horizontal showsHorizontalScrollIndicator={false}>
        {crossings.map((crossing, index) => <Pressable key={crossing.key} accessibilityRole="button"
          style={({ pressed }) => [styles.card, pressed && ui.pressed]}
          onPress={() => onSelect(crossing)}>
          <Text numberOfLines={1} style={styles.name}>{index + 1}. {crossing.facilityName || crossing.intersection?.name || '횡단보도'}</Text>
          <Text style={styles.value}>{crossingLabel(crossing, responses[crossing.intersection?.id ?? ''], now, counts[crossing.intersection?.id ?? ''])}</Text>
        </Pressable>)}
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
