import React, { useId, useMemo, useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import Svg, { Defs, Line, LinearGradient, Path, Stop } from 'react-native-svg';
import { maxProfileGrade, profileDrawing, profileGradeLegend, type RouteElevation } from './routeSlope';
import { color, type } from './uiTheme';

const profileHeight = 42;

export function RouteSlopeProfile({ elevation, signals = [] }: {
  elevation?: RouteElevation; signals?: { key: string; distance: number }[];
}) {
  const [width, setWidth] = useState(0);
  const gradientId = useId();
  const drawing = useMemo(() => elevation && profileDrawing(elevation, width, profileHeight), [elevation, width]);
  if (elevation?.status !== 'ready' || !elevation.samples || elevation.samples.length < 2) {
    return <View style={[styles.profile, styles.missing]}><Text style={type.note}>경사 정보 없음</Text></View>;
  }

  const markers = signals.filter(signal => Number.isFinite(signal.distance));
  return <View accessible
    accessibilityLabel={'경로 고도 변화, 총 오르막 ' + Math.round(elevation.ascent_m ?? 0)
      + '미터, 내리막 ' + Math.round(elevation.descent_m ?? 0) + '미터, 신호등 위치 ' + markers.length
      + `개를 세로선으로 표시, 색상은 절대 경사도 0에서 ${maxProfileGrade}퍼센트 이상`}>
    <View style={styles.profile} onLayout={event => setWidth(event.nativeEvent.layout.width)}>
      {drawing && <Svg width={width} height={profileHeight}>
        <Defs>
          <LinearGradient id={gradientId} gradientUnits="userSpaceOnUse"
            x1={drawing.inset} x2={width - drawing.inset} y1={0} y2={0}>
            {drawing.stops.map(stop => <Stop key={stop.offset} offset={stop.offset} stopColor={stop.color} />)}
          </LinearGradient>
        </Defs>
        <Line x1={drawing.inset} x2={width - drawing.inset} y1={profileHeight - 2} y2={profileHeight - 2}
          stroke={color.controlBorder} />
        {markers.map(marker => {
          const x = drawing.xAt(marker.distance);
          return <Line key={marker.key} x1={x} x2={x} y1={2} y2={profileHeight - 2}
            stroke={color.muted} strokeWidth={1} strokeOpacity={0.7} />;
        })}
        <Path d={drawing.path} fill="none" stroke={`url(#${gradientId})`} strokeWidth={3}
          strokeLinecap="round" strokeLinejoin="round" />
      </Svg>}
    </View>
    <View style={styles.legends}>
      {markers.length > 0 && <View style={styles.legend}>
        <View style={styles.signalKey} />
        <Text style={type.note}>신호등 위치</Text>
      </View>}
      <View style={[styles.legend, styles.gradeLegend]}>
        <Text style={type.note}>경사도 0%</Text>
        <View style={styles.legendBar} />
        <Text style={type.note}>{maxProfileGrade}%+</Text>
      </View>
    </View>
  </View>;
}

const styles = StyleSheet.create({
  profile: { height: profileHeight, marginTop: 8 },
  missing: { justifyContent: 'center' },
  legends: { flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap', columnGap: 12, rowGap: 2, marginTop: 4 },
  legend: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  gradeLegend: { marginLeft: 'auto' },
  signalKey: { width: 1, height: 10, backgroundColor: color.muted, opacity: 0.7 },
  legendBar: { width: 72, height: 4, borderRadius: 2, backgroundImage: profileGradeLegend },
});
