import React from 'react';
import { ScrollView, StyleSheet, Text, View } from 'react-native';
import { ActionButton } from './ActionButton';
import { CrosswalkSignalLegend } from './CrosswalkSignalLegend';
import { crossingLabel } from './CrossingSignals';
import type { RouteCrossing } from './routeCrossings';
import { intersectionReference } from './seoulSignalReference';
import { SignalReference } from './SignalReference';
import type { CrossingResponse } from './useRouteCrossingSignals';
import { color, type, ui } from './uiTheme';

export function CrossingSignalPanel({ crossing, response, count, now, enabled, showMapSignals, onClose }: {
  crossing: RouteCrossing;
  response?: CrossingResponse;
  count?: number;
  now: number;
  enabled: boolean;
  showMapSignals: boolean;
  onClose: () => void;
}) {
  const label = crossingLabel(crossing, response, now, count, enabled);
  const tint = label.includes('녹색') ? color.textSuccess : label.includes('적색') ? color.textError : color.muted;

  return <View style={styles.panel}>
    <View style={styles.header}>
      <Text accessibilityRole="header" style={styles.title}>{crossing.facilityName || crossing.intersection?.name || '횡단보도 신호'}</Text>
      <ActionButton variant="ghost" label="닫기" accessibilityLabel="횡단보도 신호 닫기" onPress={onClose} />
    </View>
    {showMapSignals && <CrosswalkSignalLegend />}
    <ScrollView style={styles.details}>
      <Text style={type.note}>{crossing.facilityId}{crossing.direction
        ? ` · T-Data ${crossing.intersection?.id} / ${crossing.direction.toUpperCase()}` : ''}</Text>
      <Text style={[styles.signal, { color: tint }]}>{label}</Text>
      {crossing.faces && <Text style={type.note}>
        보행등 방위 후보 {crossing.faces[0][2]}° / {crossing.faces[1][2]}° · 북쪽 기준
      </Text>}
      <SignalReference key={crossing.key} reference={intersectionReference(crossing.tgisSite, crossing.intersection)} />
    </ScrollView>
  </View>;
}

const styles = StyleSheet.create({
  panel: { ...ui.card, ...ui.floating, position: 'absolute', bottom: 16, left: 12, right: 12, padding: 16, gap: 6 },
  header: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8 },
  title: { ...type.title, flex: 1 },
  signal: { ...type.title, ...type.number, marginVertical: 4 },
  details: { maxHeight: 320 },
});
