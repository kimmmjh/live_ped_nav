import React, { useRef } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, View, useWindowDimensions } from 'react-native';
import type { WalkingRoute } from './useWalkingRoute';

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
    <ScrollView key={width} ref={scroll} style={{ height: 144, flexGrow: 0 }} horizontal showsHorizontalScrollIndicator={false}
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
        style={[styles.card, { width: cardWidth, marginRight: index < routes.length - 1 ? 12 : 0 },
          selectedIndex === index && styles.active]}>
        <View style={styles.header}><Text style={styles.label}>경로 {index + 1}</Text>
          <Text style={styles.badge}>{index === 0 ? '최단 거리' : '대안 경로'}</Text></View>
        <Text style={styles.distance}>{route.distance_m >= 1000 ? `${(route.distance_m / 1000).toFixed(2)} km` : `${Math.round(route.distance_m)} m`}</Text>
      </Pressable>)}
    </ScrollView>
    {routes.length > 1 && <View style={styles.dots} accessibilityLabel={`${routes.length}개 중 경로 ${selectedIndex + 1} 선택됨`}>
      {routes.map((_, index) => <View key={index} style={[styles.dot, selectedIndex === index && styles.activeDot]} />)}
    </View>}
  </View>;
}
const styles = StyleSheet.create({
  card: { minHeight: 112, padding: 16, borderRadius: 16, backgroundColor: 'white', borderWidth: 2, borderColor: '#e2e8f0' },
  active: { borderColor: '#7c3aed', backgroundColor: '#faf5ff' },
  header: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8 },
  label: { color: '#334155', fontSize: 14, fontWeight: '600' },
  badge: { color: '#6d28d9', fontSize: 11, backgroundColor: '#ede9fe', paddingHorizontal: 8, paddingVertical: 4, borderRadius: 8 },
  distance: { fontSize: 26, fontWeight: '700', color: '#0f172a', marginTop: 8 },
  dots: { flexDirection: 'row', justifyContent: 'center', gap: 6, paddingVertical: 8 },
  dot: { width: 6, height: 6, borderRadius: 3, backgroundColor: '#cbd5e1' },
  activeDot: { width: 18, backgroundColor: '#7c3aed' },
});
