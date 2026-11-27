import React from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { ActionButton } from './ActionButton';
import { crossingLabel } from './CrossingSignals';
import type { RouteCrossing } from './routeCrossings';
import type { CrossingResponse } from './useRouteCrossingSignals';
import { color, type, ui } from './uiTheme';

export function CrossingSignalPanel({ crossing, response, count, now, onClose }: {
  crossing: RouteCrossing;
  response?: CrossingResponse;
  count?: number;
  now: number;
  onClose: () => void;
}) {
  const label = crossingLabel(crossing, response, now, count);
  const tint = label.includes('녹색') ? color.textSuccess : label.includes('적색') ? color.textError : color.muted;

  return <View style={styles.panel}>
    <View style={styles.header}>
      <Text accessibilityRole="header" style={styles.title}>{crossing.facilityName || crossing.intersection?.name || '횡단보도 신호'}</Text>
      <ActionButton variant="ghost" label="닫기" accessibilityLabel="횡단보도 신호 닫기" onPress={onClose} />
    </View>
    {crossing.intersection && <Text style={type.note}>itstId {crossing.intersection.id}</Text>}
    <Text style={[styles.signal, { color: tint }]}>{label}</Text>
    {!crossing.intersection && <Text style={type.note}>시설 이름과 위치에 대응하는 T-Data 교차로를 확인할 수 없어요.</Text>}
  </View>;
}

const styles = StyleSheet.create({
  panel: { ...ui.card, ...ui.floating, position: 'absolute', bottom: 16, left: 12, right: 12, padding: 16, gap: 6 },
  header: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8 },
  title: { ...type.title, flex: 1 },
  signal: { ...type.title, ...type.number, marginVertical: 4 },
});
