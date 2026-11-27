import React, { useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { profileLines, type RouteElevation } from './routeSlope';
import { color, type } from './uiTheme';

const profileHeight = 42;

export function RouteSlopeProfile({ elevation }: { elevation?: RouteElevation }) {
  const [width, setWidth] = useState(0);
  if (elevation?.status !== 'ready' || !elevation.samples || elevation.samples.length < 2) {
    return <View style={[styles.profile, styles.missing]}><Text style={type.note}>경사 정보 없음</Text></View>;
  }

  const lines = profileLines(elevation, width, profileHeight);
  return <View style={styles.profile} accessible
    accessibilityLabel={`경로 고도 변화, 총 오르막 ${Math.round(elevation.ascent_m ?? 0)}미터, 내리막 ${Math.round(elevation.descent_m ?? 0)}미터`}
    onLayout={event => setWidth(event.nativeEvent.layout.width)}>
    <View style={styles.baseline} />
    {lines.map((line, index) => <View key={index} style={[styles.segment, {
      left: line.x - line.length / 2,
      top: line.y - 1.5,
      width: line.length + 0.5,
      backgroundColor: line.color,
      transform: [{ rotate: `${line.angle}rad` }],
    }]} />)}
  </View>;
}

const styles = StyleSheet.create({
  profile: { height: profileHeight, marginTop: 8 },
  missing: { justifyContent: 'center' },
  baseline: { position: 'absolute', bottom: 1, left: 0, right: 0, height: 1, backgroundColor: color.controlBorder },
  segment: { position: 'absolute', height: 3, borderRadius: 2 },
});
