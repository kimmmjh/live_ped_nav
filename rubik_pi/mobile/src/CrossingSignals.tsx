import React from 'react';
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { crossingDirection, crossingMatch, crossingSideNames, type RouteCrossing } from './routeCrossings';
import type { CrossingResponse } from './useRouteCrossingSignals';
import { isInvalidSignalData, unknownReason } from './signalTiming';
import { color, radius, type, ui } from './uiTheme';
import { cycleSignal, type SignalCycle } from './signalCycles';

export function crossingLabel(crossing: RouteCrossing, response: CrossingResponse | undefined, now: number, count?: number) {
  if (!crossing.intersection) return '신호 연결 미확인';
  if (response?.error) return response.error;
  if (!response?.data) return '신호 조회 중…';
  const data = response.data;
  const match = crossingMatch(crossing, data, count);
  const signal = data.signals.find(s => s.direction === match.direction);
  if (!signal) return match.expected ? '해당 방위 보행 신호 미제공' : '방위 매칭 미확인';
  if (isInvalidSignalData(signal, data)) return '신호 데이터 오류';
  const elapsed = Math.max(0, (now - response.at) / 1000);
  const remaining = signal.remaining_seconds === null ? null : signal.remaining_seconds - elapsed;
  const fresh = data.fresh && (remaining !== null ? remaining > 0 :
    data.data_age_seconds !== null && data.data_age_seconds + elapsed <= data.max_age_seconds);
  if (!fresh || !['green', 'red'].includes(signal.status)) return unknownReason(signal, data, elapsed);
  const source = data.mock ? '모의 · ' : crossing.hasSignal === undefined ? '연결 후보 · ' : '';
  const duration = remaining === null ? ' · 잔여시간 미제공' : ` ${Math.ceil(remaining)}초`;
  return `${source}${crossingSideNames[signal.direction]}측 횡단보도 · ${signal.status === 'green' ? '녹색' : '적색'}${duration}`;
}

export function CrossingSignals({ crossings, responses, counts, cycles, now, onSelect }: {
  crossings: RouteCrossing[]; responses: Record<string, CrossingResponse>; counts: Record<string, number>;
  cycles: Record<string, SignalCycle>;
  now: number; onSelect: (crossing: RouteCrossing) => void;
}) {
  return <View style={styles.panel}>
    <Text style={styles.note}>경로 횡단보도 · 자동 매칭(미검증)</Text>
    {!crossings.length ? <Text style={styles.note}>이 경로에서 보행등이 확인된 횡단보도가 없습니다.</Text> :
      <ScrollView horizontal showsHorizontalScrollIndicator={false}>
        {crossings.map((crossing, index) => {
          const id = crossing.intersection?.id ?? '';
          const direction = crossingDirection(crossing, responses[id]?.data, counts[id]);
          const predicted = direction ? cycleSignal(cycles[id + ':' + direction], now) : null;
          return <Pressable key={crossing.key} accessibilityRole="button"
          style={({ pressed }) => [styles.card, pressed && ui.pressed]}
          onPress={() => onSelect(crossing)}>
          <Text numberOfLines={1} style={styles.name}>{index + 1}. {crossing.facilityName || crossing.intersection?.name || '횡단보도'}</Text>
          <Text style={styles.value}>{predicted && direction
            ? crossingSideNames[direction] + '측 · 주기 예측 · ' + (predicted.status === 'green' ? '녹색 ' : '적색 ')
              + Math.ceil(predicted.remaining) + '초'
            : crossingLabel(crossing, responses[id], now, counts[id])}</Text>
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
