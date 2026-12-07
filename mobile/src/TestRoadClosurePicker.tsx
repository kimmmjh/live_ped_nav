import React, { useEffect, useRef, useState } from 'react';
import { Alert, Pressable, StyleSheet, Text } from 'react-native';
import type { NaverMapViewRef } from '@mj-studio/react-native-naver-map';
import { useSQLiteContext } from 'expo-sqlite';
import type { WalkingRoute } from './useWalkingRoute';
import { pointAt, routeLengths } from './navigation';
import { projectProgress, type Coord } from './walkingGuidance';
import { color, radius, type, ui } from './uiTheme';

export type TestClosure = {id: number; point: Coord};

export function TestRoadClosurePicker({map, route, onBlock}: {
  map: React.RefObject<NaverMapViewRef | null>; route: WalkingRoute; onBlock: (closure: TestClosure) => void;
}) {
  const [picking, setPicking] = useState(false);
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);
  const db = useSQLiteContext();
  async function select(screenX: number, screenY: number) {
    setPicking(false);
    try {
      const coord = await map.current?.screenToCoordinate({screenX, screenY});
      if (!coord?.isValid) return;
      const tap: Coord = [coord.longitude, coord.latitude];
      const links = new Map(route.links?.map(link => [link.id, link]));
      const rows = await db.getAllAsync<{id:number;coordinates:string}>(
        'SELECT id, coordinates FROM roads WHERE west <= ? AND east >= ? AND south <= ? AND north >= ?',
        [tap[0]+0.0002,tap[0]-0.0002,tap[1]+0.0002,tap[1]-0.0002]);
      let chosen: TestClosure | undefined;
      let closest = 15;
      for (const row of rows) {
        const link = links.get(row.id);
        if (!link) continue;
        const line: Coord[] = JSON.parse(row.coordinates);
        const {gap, along, total} = projectProgress(tap, line);
        if (!total || gap > closest || along < total*Math.min(link.from_fraction,link.to_fraction)-1 ||
          along > total*Math.max(link.from_fraction,link.to_fraction)+1) continue;
        closest = gap;
        chosen = {id: row.id, point: pointAt(line, routeLengths(line), along)};
      }
      if (!mounted.current) return;
      if (chosen) onBlock(chosen);
      else Alert.alert('경로 위 보행로를 길게 눌러 주세요.');
    } catch { if (mounted.current) Alert.alert('보행로 위치를 확인할 수 없어요.'); }
  }
  return <>
    {picking && <Pressable style={StyleSheet.absoluteFill} onLongPress={e => void select(e.nativeEvent.locationX,e.nativeEvent.locationY)} />}
    <Pressable accessibilityRole="button" style={({ pressed }) => [ui.floating, styles.button, picking && styles.picking, pressed && ui.pressed]}
      onPress={()=>setPicking(!picking)}>
      <Text style={[type.label, picking && styles.pickingText]}>{picking ? '경로 길게 누르기 · 취소' : '보행로 차단 테스트'}</Text>
    </Pressable>
  </>;
}

const styles = StyleSheet.create({
  // Below the search bar so both stay reachable.
  button: {position:'absolute', top:120, alignSelf:'center', minHeight:44, justifyContent:'center', backgroundColor:color.surface, borderRadius:radius.pill, paddingHorizontal:16},
  picking: {backgroundColor:color.warningTint},
  pickingText: {color:color.warning},
});
