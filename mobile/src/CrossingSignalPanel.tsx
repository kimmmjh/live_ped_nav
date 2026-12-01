import type { SignalCycle } from './signalCycles';
import React from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { type RouteCrossing } from './routeCrossings';
import { crossingDisplay } from './crossingDisplay';
import { crossingLabel } from './CrossingSignals';
import type { CrossingResponse } from './useRouteCrossingSignals';

export function CrossingSignalPanel({ crossing, response, count, cycles, now, onClose }: {
  cycles:Record<string,SignalCycle>; crossing: RouteCrossing; response?: CrossingResponse; count?: number; now: number; onClose: () => void;
}) {
  const label = crossingLabel(crossing, response, now, count, cycles).replace(/^(모의 · )?(북동|북서|남동|남서|북|남|동|서) · /,'$1');
  const direction=crossingDisplay(crossing);
  return <View style={styles.panel}>
    <View style={styles.header}>
      <Text style={styles.title}>{crossing.facilityName || crossing.intersection?.name || '횡단보도 신호'}</Text>
      <Pressable accessibilityRole="button" accessibilityLabel="횡단보도 신호 닫기" onPress={onClose} style={styles.close}><Text>닫기</Text></Pressable>
    </View>
    {crossing.intersection && <Text style={styles.note}>itstId: {crossing.intersection.id}</Text>}
    <Text style={styles.note}>↑ 북쪽 · 지도와 같은 방향</Text>
    <Text style={styles.direction}>{direction.label} · {direction.axis}</Text>
    <Text style={[styles.signal, { color: label.includes('녹색') ? '#15803d' : label.includes('적색') ? '#b91c1c' : '#475569' }]}>{label}</Text>
    {!crossing.intersection && <Text style={styles.note}>시설 이름과 위치에 대응하는 T-Data 교차로를 확정하지 못했습니다.</Text>}
  </View>;
}
const styles = StyleSheet.create({
  panel: { position: 'absolute', bottom: 0, left: 0, right: 0, backgroundColor: 'white', padding: 20, paddingBottom: 40, borderTopLeftRadius: 20, borderTopRightRadius: 20 },
  header: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  title: { flex: 1, fontSize: 18, fontWeight: '700' }, close: { padding: 12 },
  direction: {fontSize:16,fontWeight:'600',marginTop:12,color:'#334155'},
  note: { color: '#64748b', fontSize: 12, marginTop: 6 }, signal: { fontSize: 23, fontWeight: '700', marginVertical: 18 },
});
