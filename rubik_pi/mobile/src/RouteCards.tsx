import React, { useRef } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, View, useWindowDimensions } from 'react-native';
import { remainingMinutes } from './navigation';
import { RouteSlopeProfile } from './RouteSlopeProfile';
import type { WalkingRoute } from './useWalkingRoute';
import { color, radius, type, ui } from './uiTheme';

const strategyLabels = {
  distance: '최단 거리',
  turns: '최소 회전',
  crossings: '최소 횡단보도',
  gentle: '최소 경사',
  recommended: '추천',
};

function routeLabel(route: WalkingRoute, index: number) {
  const labels = new Set<string>();
  if (route.recommended) labels.add(strategyLabels.recommended);
  if (Array.isArray(route.strategies)) {
    for (const strategy of route.strategies) {
      if (Object.hasOwn(strategyLabels, strategy)) labels.add(strategyLabels[strategy]);
    }
  }
  if (!labels.size && Array.isArray(route.strategy_labels)) {
    for (const label of route.strategy_labels) {
      if (typeof label === 'string' && label.trim()) labels.add(label);
    }
  }
  return [...labels].join(' · ') || (index === 0 ? '최단 거리' : '대안 경로');
}

function walkabilitySummary(route: WalkingRoute) {
  if (!route.walkability?.length) return null;
  const blocked = route.walkability.filter(link => link.status === 'blocked').length;
  const passable = route.walkability.length - blocked;
  const labels = [passable ? `통행 가능 ${passable}구간` : '', blocked ? `통행 불가 ${blocked}구간` : ''].filter(Boolean);
  return { label: labels.join(' · '), blocked: blocked > 0 };
}

export function RouteCards({ routes, selectedIndex, onSelect, notes = [], signalPositions }: {
  routes: WalkingRoute[]; selectedIndex: number; onSelect: (index: number) => void;
  notes?: string[];
  signalPositions?: { key: string; distance: number }[][];
}) {
  const { width } = useWindowDimensions();
  const viewport = width;
  // Extend the rail to the screen edges while keeping the active card centered.
  const sideInset = routes.length > 1 ? 32 : 16;
  const cardWidth = viewport - sideInset * 2;
  const stride = cardWidth + 12;
  const summaries = routes.map(walkabilitySummary);
  const scroll = useRef<React.ElementRef<typeof ScrollView>>(null);
  const selectOffset = (offset: number) => {
    const index = Math.max(0, Math.min(routes.length - 1, Math.round(offset / stride)));
    if (index !== selectedIndex) onSelect(index);
  };
  return <View style={{ marginHorizontal: -16 }}>
    <ScrollView key={width} ref={scroll} style={{ height: summaries.some(Boolean) ? 226 : 200, flexGrow: 0 }} horizontal showsHorizontalScrollIndicator={false}
      snapToInterval={stride} snapToAlignment="start" decelerationRate="fast" disableIntervalMomentum
      contentContainerStyle={{ paddingHorizontal: sideInset, paddingVertical: 4 }}
      contentOffset={{ x: selectedIndex * stride, y: 0 }}
      onMomentumScrollEnd={event => selectOffset(event.nativeEvent.contentOffset.x)}
      onScrollEndDrag={event => {
        if (!event.nativeEvent.velocity?.x) selectOffset(event.nativeEvent.contentOffset.x);
      }}>
      {routes.map((route, index) => <Pressable key={index} accessibilityRole="button"
        accessibilityLabel={'경로 ' + (index + 1) + ', ' + routeLabel(route, index) + ', ' + Math.round(route.distance_m) + '미터'
          + (summaries[index] ? ', ' + summaries[index].label : '')}
        accessibilityState={{ selected: selectedIndex === index }}
        onPress={() => { onSelect(index); scroll.current?.scrollTo({ x: index * stride, animated: true }); }}
        style={({ pressed }) => [styles.card, { width: cardWidth, marginRight: index < routes.length - 1 ? 12 : 0 },
          selectedIndex === index && styles.active, pressed && ui.pressed]}>
        <View style={styles.header}><Text style={styles.label}>경로 {index + 1}</Text>
          <Text numberOfLines={2} style={[styles.badge, selectedIndex === index && styles.activeBadge]}>{routeLabel(route, index)}</Text></View>
        <View style={styles.summary}>
          <Text style={styles.time}>{remainingMinutes(route.distance_m, null).minutes}<Text style={styles.unit}>분</Text></Text>
          <Text style={styles.distance}>{route.distance_m >= 1000 ? `${(route.distance_m / 1000).toFixed(2)} km` : `${Math.round(route.distance_m)} m`}</Text>
        </View>
        <RouteSlopeProfile elevation={route.elevation} signals={signalPositions?.[index]} />
        {summaries[index] && <Text style={[styles.walkability, summaries[index].blocked && styles.blocked]}>{summaries[index].label}</Text>}
      </Pressable>)}
    </ScrollView>
    {routes.length > 1 && <View style={styles.dots} accessibilityLabel={`${routes.length}개 중 경로 ${selectedIndex + 1} 선택됨`}>
      {routes.map((_, index) => <View key={index} style={[styles.dot, selectedIndex === index && styles.activeDot]} />)}
    </View>}
    {notes.length > 0 && <Text style={styles.note}>{notes.join('\n')}</Text>}
  </View>;
}
const styles = StyleSheet.create({
  card: { ...ui.card, minHeight: 112, padding: 16, borderWidth: 2, borderColor: color.controlBorder },
  active: { borderColor: color.accent, backgroundColor: color.surface },
  header: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8 },
  label: type.label,
  badge: { ...type.label, flexShrink: 1, color: color.muted, fontSize: 12, backgroundColor: color.tint, overflow: 'hidden',
    paddingHorizontal: 8, borderRadius: radius.pill },
  activeBadge: { color: color.accent, backgroundColor: color.accentTint },
  summary: { flexDirection: 'row', alignItems: 'baseline', gap: 8, marginTop: 4 },
  time: { ...type.headline, ...type.number, fontSize: 30, lineHeight: 40 },
  unit: { fontSize: 18, fontWeight: '600' },
  distance: { ...type.body, ...type.number, color: color.muted, fontSize: 15 },
  walkability: { ...type.note, marginTop: 4 },
  blocked: { color: color.textError, fontWeight: '700' },
  dots: { flexDirection: 'row', justifyContent: 'center', gap: 6, paddingVertical: 8 },
  dot: { width: 6, height: 6, borderRadius: 3, backgroundColor: color.controlBorder },
  activeDot: { width: 18, backgroundColor: color.accent },
  note: { ...type.note, backgroundColor: color.surface, marginHorizontal: 12, borderRadius: radius.control, paddingHorizontal: 8 },
});
