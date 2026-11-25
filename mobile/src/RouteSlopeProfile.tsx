import React, { useState } from 'react';
import { Image, StyleSheet, Text, View } from 'react-native';
import { profileLines, profilePoint, type RouteElevation } from './routeSlope';

export function RouteSlopeProfile({ elevation, signals = [] }: { elevation?: RouteElevation; signals?: {key: string; distance: number}[] }) {
  const [width, setWidth] = useState(0);
  if (elevation?.status !== 'ready' || !elevation.samples?.length) return <View style={styles.missing}>
    <Text style={styles.unavailable}>경사 정보 없음</Text>
  </View>;
  const height = 42;
  const lines = profileLines(elevation, width, height);
  const markers = signals.flatMap(signal => {
    const point = profilePoint(elevation, signal.distance, width, height);
    return point ? [{...signal, ...point}] : [];
  });
  return <View style={{marginTop:8}}>
    <View accessible accessibilityLabel={`경로 고도 변화, 총 오르막 ${Math.round(elevation.ascent_m ?? 0)}미터, 내리막 ${Math.round(elevation.descent_m ?? 0)}미터, 신호등 위치 ${markers.length}개`}
      onLayout={event => setWidth(event.nativeEvent.layout.width)} style={{ height }}>
      <View style={styles.baseline} />
      {lines.map((line, index) => <View key={index} style={{ position: 'absolute',
        left: line.x - line.length / 2, top: line.y - 1.5, width: line.length + 0.5, height: 3,
        borderRadius: 2, backgroundColor: line.color, transform: [{rotate: `${line.angle}rad`}] }} />)}
      {markers.map(marker => <Image key={marker.key} pointerEvents="none"
        source={require('../assets/signal-marker.png')} resizeMode="contain"
        style={{position:'absolute',left:marker.x-5,top:marker.y-14,width:10,height:14}} />)}
    </View>
  </View>;
}
const styles = StyleSheet.create({
  unavailable: {fontSize:14,color:'#64748b'},
  baseline: {position:'absolute',bottom:1,left:0,right:0,height:1,backgroundColor:'#e2e8f0'},
  missing:{height:42,justifyContent:'center'},
});
