import React, { useId, useMemo, useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import Svg, { Defs, Line, LinearGradient, Mask, Path, Rect, Stop } from 'react-native-svg';
import { maxProfileGrade, minProfileGrade, profileDrawing, profileGradeLegend, type RouteElevation } from './routeSlope';
import { color, type } from './uiTheme';

const profileHeight = 54;

export function RouteSlopeProfile({ elevation, signals = [] }: {
  elevation?: RouteElevation; signals?: { key: string; distance: number }[];
}) {
  const [width, setWidth] = useState(0);
  const gradientId = useId();
  const fadeId = `${gradientId}-fade`;
  const maskId = `${gradientId}-mask`;
  const legendId = `${gradientId}-legend`;
  const drawing = useMemo(() => elevation && profileDrawing(elevation, width, profileHeight), [elevation, width]);
  if (elevation?.status !== 'ready' || !elevation.samples || elevation.samples.length < 2) {
    return <View style={[styles.profile, styles.missing]}><Text style={type.note}>경사 정보 없음</Text></View>;
  }

  const markers = signals.filter(signal => Number.isFinite(signal.distance));
  return <View accessible
    accessibilityLabel={'경로 고도 변화, 총 오르막 ' + Math.round(elevation.ascent_m ?? 0)
      + '미터, 내리막 ' + Math.round(elevation.descent_m ?? 0) + '미터, 신호등 위치 ' + markers.length
      + '개, 급내리막은 보라색, 평지는 초록색, 급오르막은 빨간색'}>
    <View style={styles.profile} onLayout={event => setWidth(event.nativeEvent.layout.width)}>
      {drawing && <Svg width={width} height={profileHeight}>
        <Defs>
          <LinearGradient id={gradientId} gradientUnits="userSpaceOnUse"
            x1={drawing.inset} x2={width - drawing.inset} y1={0} y2={0}>
            {drawing.stops.map(stop => <Stop key={stop.offset} offset={stop.offset} stopColor={stop.color} />)}
          </LinearGradient>
          <LinearGradient id={fadeId} x1="0%" x2="0%" y1="0%" y2="100%">
            <Stop offset={0} stopColor="white" stopOpacity={0.54} />
            <Stop offset={0.55} stopColor="white" stopOpacity={0.32} />
            <Stop offset={1} stopColor="white" stopOpacity={0.04} />
          </LinearGradient>
          <Mask id={maskId} x={0} y={0} width={width} height={drawing.baseline}
            maskUnits="userSpaceOnUse" maskContentUnits="userSpaceOnUse" maskType="alpha">
            <Rect width={width} height={drawing.baseline} fill={`url(#${fadeId})`} />
          </Mask>
        </Defs>
        <Path d={drawing.area} fill={`url(#${gradientId})`} mask={`url(#${maskId})`} />
        <Line x1={drawing.inset} x2={width - drawing.inset} y1={drawing.baseline} y2={drawing.baseline}
          stroke={color.controlBorder} />
        {markers.map(marker => {
          const x = drawing.xAt(marker.distance);
          return <Line key={marker.key} x1={x} x2={x} y1={2} y2={drawing.baseline}
            stroke={color.muted} strokeWidth={1} strokeOpacity={0.7} />;
        })}
        <Path d={drawing.path} fill="none" stroke={`url(#${gradientId})`} strokeWidth={3}
          strokeLinecap="round" strokeLinejoin="round" />
      </Svg>}
    </View>
    <View style={styles.legends}>
      {markers.length > 0 && <View style={styles.legend}>
        <View style={styles.signalKey} />
        <Text style={type.note}>신호등</Text>
      </View>}
      <View style={[styles.legend, styles.gradeLegend]}>
        <Text style={type.note}>내리막 {minProfileGrade}%</Text>
        <View style={styles.gradeScale}>
          <Svg width="100%" height={4}>
            <Defs><LinearGradient id={legendId} x1="0%" x2="100%" y1="0%" y2="0%">
              {profileGradeLegend.map(stop => <Stop key={stop.offset} offset={stop.offset} stopColor={stop.color} />)}
            </LinearGradient></Defs>
            <Rect width="100%" height={4} rx={2} fill={`url(#${legendId})`} />
          </Svg>
          <Text style={styles.zero}>0%</Text>
        </View>
        <Text style={type.note}>+{maxProfileGrade}% 오르막</Text>
      </View>
    </View>
  </View>;
}

const styles = StyleSheet.create({
  profile: { height: profileHeight, marginTop: 8 },
  missing: { justifyContent: 'center' },
  legends: { flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap', columnGap: 12, rowGap: 2, marginTop: 4 },
  legend: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  gradeLegend: { flexGrow: 1, justifyContent: 'flex-end' },
  signalKey: { width: 1, height: 10, backgroundColor: color.muted, opacity: 0.7 },
  gradeScale: { flexGrow: 1, minWidth: 32, maxWidth: 104, paddingTop: 8 },
  zero: { ...type.note, lineHeight: 14, textAlign: 'center' },
});
