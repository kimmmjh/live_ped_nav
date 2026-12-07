import type { SignalCycle } from './signalCycles';
import React from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { IconButton } from './Icon';
import { color, type, ui } from './uiTheme';
import { type RouteCrossing } from './routeCrossings';
import { crossingDisplay } from './crossingDisplay';
import { crossingLabel } from './CrossingSignals';
import type { CrossingResponse } from './useRouteCrossingSignals';

export function CrossingSignalPanel({ crossing, response, count, cycles, now, onClose }: {
  cycles:Record<string,SignalCycle>; crossing: RouteCrossing; response?: CrossingResponse; count?: number; now: number; onClose: () => void;
}) {
  const label = crossingLabel(crossing, response, now, count, cycles).replace(/^(모의 · )?(북동|북서|남동|남서|북|남|동|서) · /,'$1');
  const direction=crossingDisplay(crossing);
  const tint = label.includes('녹색') ? color.textSuccess : label.includes('적색') ? color.textError : color.muted;
  return <View style={styles.panel}>
    <View style={ui.handle} />
    <View style={styles.header}>
      <Text accessibilityRole="header" style={styles.title}>{crossing.facilityName || crossing.intersection?.name || '횡단보도 신호'}</Text>
      <IconButton name="close" label="횡단보도 신호 닫기" onPress={onClose} />
    </View>
    {crossing.intersection && <Text style={type.note}>itstId: {crossing.intersection.id}</Text>}
    <Text style={styles.direction}>{direction.label} · {direction.axis}</Text>
    <Text style={[styles.signal, { color: tint }]}>{label}</Text>
    {!crossing.intersection && <Text style={type.note}>시설 이름과 위치에 대응하는 T-Data 교차로를 확정하지 못했습니다.</Text>}
  </View>;
}
const styles = StyleSheet.create({
  panel: { ...ui.sheet, position: 'absolute', bottom: 0, left: 0, right: 0, padding: 16, paddingBottom: 32, gap: 6 },
  header: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8 },
  title: { ...type.title, flex: 1 },
  direction: { ...type.label, fontSize: 16, color: color.muted, marginTop: 4 },
  signal: { ...type.title, ...type.number, fontSize: 23, lineHeight: 32, marginVertical: 8 },
});
