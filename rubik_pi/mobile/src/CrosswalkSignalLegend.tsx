import React from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { color, type } from './uiTheme';

export const crosswalkSignalColor = { green: color.success, red: color.error, unknown: color.muted };

export function CrosswalkSignalLegend() {
  return <View style={styles.legend} accessibilityLabel="지도 횡단보도 신호 범례">
    <Text style={type.note}>횡단보도</Text>
    <View style={styles.item}><View style={[styles.line, styles.green]} /><Text style={type.note}>녹색</Text></View>
    <View style={styles.item}><View style={[styles.line, styles.red]} /><Text style={type.note}>적색</Text></View>
    <View style={styles.item}><Text style={styles.dashes}>┄</Text><Text style={type.note}>확인 불가</Text></View>
  </View>;
}

const styles = StyleSheet.create({
  legend: { flexDirection: 'row', flexWrap: 'wrap', columnGap: 10 },
  item: { flexDirection: 'row', alignItems: 'center', gap: 4 },
  line: { width: 14, height: 3, borderRadius: 2 },
  green: { backgroundColor: crosswalkSignalColor.green },
  red: { backgroundColor: crosswalkSignalColor.red },
  dashes: { ...type.note, color: crosswalkSignalColor.unknown },
});
