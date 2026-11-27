import React from 'react';
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { crossingMatch, crossingSideNames, type RouteCrossing } from './routeCrossings';
import type { CrossingResponse } from './useRouteCrossingSignals';
import { cycleSignal, type SignalCycle } from './signalCycles';
import { isInvalidSignalData, unknownReason } from './signalTiming';

export function crossingLabel(crossing: RouteCrossing, response: CrossingResponse | undefined, now: number, count?: number) {
  if (!crossing.intersection) return '신호 연결 미확인';
  if (response?.error) return response.error;
  if (!response?.data) return '신호 조회 중…';
  const data = response.data;
  const match = crossingMatch(crossing, data, count);
  const direction = match.direction;
  const signal = data.signals.find(s => s.direction === direction);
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

export function CrossingSignals({ crossings, responses, counts, cycles, testModeEnabled, now, onSelect }: {
  crossings: RouteCrossing[]; responses: Record<string, CrossingResponse>; counts: Record<string, number>;
  cycles: Record<string, SignalCycle>;
  testModeEnabled: boolean;
  now: number; onSelect: (crossing: RouteCrossing) => void;
}) {
  return <View style={styles.panel}>
    {!crossings.length ? <Text style={styles.note}>이 경로에서 보행등이 확인된 횡단보도가 없습니다.</Text> :
      <ScrollView horizontal showsHorizontalScrollIndicator={false}>
        {crossings.map((crossing, index) => {
          const id=crossing.intersection?.id;
          const response=id?responses[id]:undefined;
          const direction=crossingMatch(crossing,response?.data,id?counts[id]:undefined).direction;
          const predicted=id&&direction?cycleSignal(cycles[`${id}:${direction}`],now):null;
          const label=predicted?`${crossingSideNames[direction!]??direction} · ${predicted.status==='green'?'녹색':'적색'} ${Math.ceil(predicted.remaining)}초`
            :crossingLabel(crossing,response,now,id?counts[id]:undefined);
          return <Pressable key={crossing.key} style={styles.card} accessibilityRole="button"
            onPress={() => onSelect(crossing)}>
            <Text numberOfLines={1} style={styles.name}>{index + 1}. {crossing.facilityName || crossing.intersection?.name || '횡단보도'}</Text>
            <Text style={styles.note}>{predicted?'주기 예측':testModeEnabled?'실시간 · 주기 수집 중':'실시간'}</Text>
            <Text style={styles.value}>{label}</Text>
          </Pressable>;
        })}
      </ScrollView>}
  </View>;
}
const styles = StyleSheet.create({
  panel: { backgroundColor: 'white', borderRadius: 12, padding: 10, marginBottom: 8 },
  note: { color: '#64748b', fontSize: 11, marginBottom: 4 },
  card: { width: 190, padding: 8, marginRight: 8, borderRadius: 8, backgroundColor: '#f5f3ff' },
  name: { color: '#334155', fontSize: 12 },
  value: { color: '#6d28d9', fontWeight: '700', fontSize: 14, marginTop: 4 },
});
