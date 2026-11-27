import React, { useRef } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, View, useWindowDimensions } from 'react-native';
import { RouteSlopeProfile } from './RouteSlopeProfile';
import type { WalkingRoute } from './useWalkingRoute';
import { color, radius, type, ui } from './uiTheme';

export function RouteCards({ routes, selectedIndex, onSelect }: {
  routes: WalkingRoute[]; selectedIndex: number; onSelect: (index: number) => void;
}) {
  const { width } = useWindowDimensions();
  const viewport = width;
  // Extend the rail to the screen edges while keeping the active card centered.
  const sideInset = routes.length > 1 ? 36 : 12;
  const cardWidth = viewport - sideInset * 2;
  const stride = cardWidth + 12;
  const scroll = useRef<React.ElementRef<typeof ScrollView>>(null);
  const selectOffset = (offset: number) => {
    const index = Math.max(0, Math.min(routes.length - 1, Math.round(offset / stride)));
    if (index !== selectedIndex) onSelect(index);
  };
  return <View style={{ marginHorizontal: -12 }}>
    <ScrollView key={width} ref={scroll} style={{ height: 172, flexGrow: 0 }} horizontal showsHorizontalScrollIndicator={false}
      snapToInterval={stride} snapToAlignment="start" decelerationRate="fast" disableIntervalMomentum
      contentContainerStyle={{ paddingHorizontal: sideInset, paddingVertical: 4 }}
      contentOffset={{ x: selectedIndex * stride, y: 0 }}
      onMomentumScrollEnd={event => selectOffset(event.nativeEvent.contentOffset.x)}
      onScrollEndDrag={event => {
        if (!event.nativeEvent.velocity?.x) selectOffset(event.nativeEvent.contentOffset.x);
      }}>
      {routes.map((route, index) => <Pressable key={index} accessibilityRole="button"
        accessibilityLabel={`경로 ${index + 1}, ${Math.round(route.distance_m)}미터`}
        accessibilityState={{ selected: selectedIndex === index }}
        onPress={() => { onSelect(index); scroll.current?.scrollTo({ x: index * stride, animated: true }); }}
        style={({ pressed }) => [styles.card, { width: cardWidth, marginRight: index < routes.length - 1 ? 12 : 0 },
          selectedIndex === index && styles.active, pressed && ui.pressed]}>
        <View style={styles.header}><Text style={styles.label}>경로 {index + 1}</Text>
          <Text style={[styles.badge, selectedIndex === index && styles.activeBadge]}>{index === 0 ? '최단 거리' : '대안 경로'}</Text></View>
        <Text style={styles.distance}>{route.distance_m >= 1000 ? `${(route.distance_m / 1000).toFixed(2)} km` : `${Math.round(route.distance_m)} m`}</Text>
        <RouteSlopeProfile elevation={route.elevation} />
      </Pressable>)}
    </ScrollView>
    {routes.length > 1 && <View style={styles.dots} accessibilityLabel={`${routes.length}개 중 경로 ${selectedIndex + 1} 선택됨`}>
      {routes.map((_, index) => <View key={index} style={[styles.dot, selectedIndex === index && styles.activeDot]} />)}
    </View>}
  </View>;
}
const styles = StyleSheet.create({
  card: { ...ui.card, minHeight: 112, padding: 16, borderWidth: 2 },
  active: { borderColor: color.accent, backgroundColor: color.surface },
  header: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8 },
  label: type.label,
  badge: { ...type.label, color: color.muted, fontSize: 12, backgroundColor: color.tint, overflow: 'hidden',
    paddingHorizontal: 8, borderRadius: radius.pill },
  activeBadge: { color: color.text },
  distance: { ...type.title, ...type.number, fontSize: 29, lineHeight: 40, marginTop: 6 },
  dots: { flexDirection: 'row', justifyContent: 'center', gap: 6, paddingVertical: 8 },
  dot: { width: 6, height: 6, borderRadius: 3, backgroundColor: color.controlBorder },
  activeDot: { width: 18, backgroundColor: color.accent },
});
