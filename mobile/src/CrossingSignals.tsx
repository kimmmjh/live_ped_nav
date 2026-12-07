import React from 'react';
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { crossingMatch, directionNames, uniqueSignalMarkers, type RouteCrossing } from './routeCrossings';
import type { CrossingResponse } from './useRouteCrossingSignals';
import { cycleSignal, type SignalCycle } from './signalCycles';
import { pendingColor, transitionColor, observedPhase, phaseText, isInvalidSignalData } from './signalTiming';
import { color, radius, type, ui } from './uiTheme';

export function crossingLabel(crossing: RouteCrossing, response: CrossingResponse | undefined, now: number, count?: number, cycles?: Record<string,SignalCycle>) {
  if (crossing.diagonal && !crossing.referenceDirection) return '대각선 신호 연결 미확인';
  if (!crossing.intersection) return '신호 연결 미확인';
  const direction = crossingMatch(crossing,response?.data,count).direction;
  const predicted = direction && cycleSignal(cycles?.[`${crossing.intersection.id}:${direction}`],now);
  if (predicted) return `${directionNames[direction!]??direction} · ${predicted.status==='green'?'녹색':'적색'} ${Math.ceil(predicted.remaining)}초`;
  const waiting = direction && response?.pendingSince !== undefined
    ? pendingColor(response.evidence?.[direction],now,response.pendingSince) : null;
  if (response?.error) return waiting ? `${directionNames[direction!]??direction} · ${phaseText(waiting.status)}` : response.error;
  if (!response?.data) return '신호 조회 중…';
  const data = response.data;
  const signal = data.signals.find(s => s.direction === direction);
  if (!signal) return '방위 매칭 미확인';
  const special=observedPhase(signal,data,Math.max(0,(now-response.at)/1000));
  if(special)return `${directionNames[direction!]} · ${phaseText(special.status)}${special.remaining===null?'':` ${Math.ceil(special.remaining)}초`}`;
  const transition = transitionColor(signal,data,response.at,now,response.pendingSince) ?? (isInvalidSignalData(signal,data) ? waiting : null);
  if (transition) return `${directionNames[direction!]??direction} · ${phaseText(transition.status)}`;
  if (isInvalidSignalData(signal, data)) return 'invalid data';
  const elapsed = Math.max(0, (now - response.at) / 1000);
  const remaining = signal.remaining_seconds === null ? null : signal.remaining_seconds - elapsed;
  const fresh = data.fresh && (remaining !== null ? remaining > 0 :
    data.data_age_seconds !== null && data.data_age_seconds + elapsed <= data.max_age_seconds);
  if (!fresh || !['green', 'red'].includes(signal.status)) return '확인 불가';
  return `${data.mock ? '모의 · ' : ''}${directionNames[direction!]} · ${signal.status === 'green' ? '녹색' : '적색'}${remaining !== null ? ` ${Math.ceil(remaining)}초` : ''}`;
}

export function CrossingSignals({ crossings, responses, counts, cycles, testModeEnabled, now, onSelect }: {
  crossings: RouteCrossing[]; responses: Record<string, CrossingResponse>; counts: Record<string, number>;
  cycles: Record<string, SignalCycle>;
  testModeEnabled: boolean;
  now: number; onSelect: (crossing: RouteCrossing) => void;
}) {
  const signals = uniqueSignalMarkers(crossings, responses, counts);
  return <View style={styles.panel}>
    <Text numberOfLines={1} style={styles.section}>
      {signals.length ? `경로 횡단보도 ${signals.length}곳` : '이 경로에서 보행등이 확인된 횡단보도가 없습니다.'}</Text>
    {signals.length > 0 &&
      <ScrollView horizontal showsHorizontalScrollIndicator={false}>
        {signals.map((crossing, index) => {
          const id=crossing.intersection?.id;
          const response=id?responses[id]:undefined;
          const direction=crossingMatch(crossing,response?.data,id?counts[id]:undefined).direction;
          const predicted=id&&direction?cycleSignal(cycles[`${id}:${direction}`],now):null;
          const label=crossingLabel(crossing,response,now,id?counts[id]:undefined,cycles);
          return <Pressable key={crossing.key} accessibilityRole="button"
            style={({ pressed }) => [styles.card, pressed && ui.pressed]}
            onPress={() => onSelect(crossing)}>
            <Text numberOfLines={1} style={styles.name}>{index + 1}. {crossing.facilityName || crossing.intersection?.name || '횡단보도'}</Text>
            {testModeEnabled&&(!crossing.diagonal || direction)&&<Text style={styles.note}>{predicted?'주기 예측':'실시간 · 주기 수집 중'}</Text>}
            <Text numberOfLines={1} style={[styles.value, label.includes('녹색') ? styles.green : label.includes('적색') ? styles.red : null]}>{label}</Text>
          </Pressable>;
        })}
      </ScrollView>}
  </View>;
}
const styles = StyleSheet.create({
  panel: { paddingTop: 4 },
  section: { ...type.section, marginBottom: 8 },
  note: { ...type.note, fontSize: 11, lineHeight: 16 },
  card: { width: 190, minHeight: 44, justifyContent: 'center', paddingVertical: 8, paddingHorizontal: 12,
    marginRight: 8, borderRadius: radius.control, borderWidth: 1, borderColor: color.controlBorder },
  name: type.label,
  value: { ...type.label, ...type.number, color: color.muted, marginTop: 2 },
  green: { color: color.textSuccess },
  red: { color: color.textError },
});
