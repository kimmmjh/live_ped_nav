import React from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { ActionButton } from './ActionButton';
import { StatusTag } from './StatusTag';
import { color, type, ui } from './uiTheme';
import type { LinkWalkability } from './walkability';

export const walkabilityAppearance = {
  passable: { label: '통행 가능', line: '#087d68', width: 4 },
  blocked: { label: '통행 불가', line: color.error, width: 6 },
} as const;

const observedTime = new Intl.DateTimeFormat('ko-KR', {
  timeZone: 'Asia/Seoul', year: 'numeric', month: '2-digit', day: '2-digit',
  hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
});

export function WalkabilityLegend({ message, truncated, cached, selected, guiding, onClose }: {
  message?: string; truncated: boolean; cached?: boolean; selected?: LinkWalkability; guiding: boolean; onClose: () => void;
}) {
  return <View pointerEvents="box-none" style={[styles.position, guiding && styles.guiding]}>
    <View pointerEvents={selected ? 'auto' : 'none'} style={styles.card}>
      {selected ? <>
        <View style={styles.row}>
          <StatusTag label={walkabilityAppearance[selected.status].label} tone={selected.status === 'passable' ? 'positive' : 'danger'} />
          <ActionButton label="닫기" variant="ghost" accessibilityLabel="보행로 상태 닫기" onPress={onClose} style={styles.close} />
        </View>
        <Text style={type.note}>보행로 {selected.road_id}</Text>
        <Text style={type.note}>{observedTime.format(selected.observed_at_ms)} KST 관측</Text>
      </> : message ? <Text style={type.note}>{message}</Text> : <View style={styles.items} accessibilityLabel="보행로 통행 상태 범례">
        {Object.entries(walkabilityAppearance).map(([status, item]) => <View key={status} style={styles.key}>
          <View style={[styles.swatch, { backgroundColor: item.line, height: item.width }]} />
          <Text style={type.note}>{item.label}</Text>
        </View>)}
      </View>}
      {cached && <Text style={type.note}>기기에 마지막으로 저장한 통행 상태예요.</Text>}
      {truncated && <Text style={type.note}>일부 상태만 표시돼요. 지도를 확대해 주세요.</Text>}
    </View>
  </View>;
}

const styles = StyleSheet.create({
  position: { position: 'absolute', top: 112, left: 12, right: 78, alignItems: 'flex-start' },
  guiding: { top: 148 },
  card: { ...ui.card, ...ui.floating, paddingHorizontal: 10, paddingVertical: 5, maxWidth: '100%' },
  row: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8 },
  items: { flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap', columnGap: 12 },
  key: { flexDirection: 'row', alignItems: 'center', gap: 5 },
  swatch: { width: 12, borderRadius: 3 },
  close: { minHeight: 34, paddingVertical: 4, paddingHorizontal: 8 },
});
