import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Alert, AppState } from 'react-native';
import { NaverMapMarkerOverlay } from '@mj-studio/react-native-naver-map';
import { useSQLiteContext } from 'expo-sqlite';
import { blockedRoadMarkers, type BlockedRoad } from './blockedRoads';
import { fetchSignalApi } from './signalApi';
import type { Region } from './walkNetwork';

import { closureIconSize, groupClosureMarkers, type ClosureMarker } from './groupClosureMarkers';

export function BlockedRoadMarkers({region, size, testClosures, onRemoveTests}: {
  region: Region; size: {width:number; height:number}; testClosures: ClosureMarker[]; onRemoveTests:(ids:number[])=>void;
}) {
  const db = useSQLiteContext();
  const [markers, setMarkers] = useState<BlockedRoad[]>([]);
  const etag = useRef<string | null>(null);
  const [active, setActive] = useState(AppState.currentState === 'active');
  useEffect(() => {
    const subscription = AppState.addEventListener('change', state => setActive(state === 'active'));
    return () => subscription.remove();
  }, []);
  useEffect(() => {
    if (!active) return;
    let stopped = false;
    let timer: ReturnType<typeof setTimeout>;
    let request: AbortController;
    async function refresh() {
      request = new AbortController();
      const timeout = setTimeout(() => request.abort(), 10000);
      try {
        const response = await fetchSignalApi('/v1/walkability/snapshot', {
          headers: etag.current ? {'If-None-Match': etag.current} : undefined, signal: request.signal,
        });
        if (response.ok) {
          const next = await blockedRoadMarkers(db, await response.json());
          if (!stopped) {
            setMarkers(next);
            etag.current = response.headers.get('etag');
          }
        } else if (!stopped && [401, 403, 404, 501].includes(response.status)) {
          etag.current = null;
          setMarkers([]);
        }
      } catch {
        // A transient outage keeps the last observed states until the next refresh.
      } finally {
        clearTimeout(timeout);
        if (!stopped) timer = setTimeout(refresh, 20000);
      }
    }
    void refresh();
    return () => { stopped = true; clearTimeout(timer); request?.abort(); };
  }, [db, active]);
  const groups = useMemo(() => groupClosureMarkers([...markers,...testClosures],region,size.width,size.height),
    [markers,testClosures,region,size]);
  return <>{groups.map(({anchor, members}) => <NaverMapMarkerOverlay key={`${anchor.observedAt === undefined ? 'test' : 'road'}-${anchor.id}`}
    latitude={anchor.point[1]} longitude={anchor.point[0]} width={closureIconSize} height={closureIconSize}
    image={require('../assets/blocked-road-marker.png')} anchor={{x:0.5,y:0.5}} zIndex={500}
    onTap={() => {
      const testIds = members.filter(m => m.observedAt === undefined).map(m => m.id);
      const latest = members.reduce((time,m) => Math.max(time,m.observedAt ?? 0),0);
      const count = new Set(members.map(m => m.id)).size;
      const message = [count > 1 ? `보행로 ${count}개` : '', latest ? `마지막 관측 · ${new Date(latest).toLocaleString('ko-KR')}` : ''].filter(Boolean).join('\n');
      if (testIds.length) Alert.alert('테스트 차단 해제', [message,`테스트 차단 ${testIds.length}개를 해제할까요?`].filter(Boolean).join('\n'), [
        {text:'취소',style:'cancel'}, {text:'해제',onPress:()=>onRemoveTests(testIds)},
      ]);
      else Alert.alert('통행 불가', message);
    }} />)}</>;
}
