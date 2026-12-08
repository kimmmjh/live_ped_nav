import React, { useEffect, useRef, useState } from 'react';
import { Alert, AppState } from 'react-native';
import { NaverMapPolylineOverlay } from '@mj-studio/react-native-naver-map';
import { useSQLiteContext } from 'expo-sqlite';
import { blockedRoads, roadLines, roadNetworkHash, type BlockedRoad } from './blockedRoads';
import { fetchSignalApi } from './signalApi';
import type { TestClosure } from './TestRoadClosurePicker';
import { color } from './uiTheme';

// Blocked walkways are painted like the field admin app: a red line over a light casing.
const lineWidth = 6;

export function BlockedRoadMarkers({testClosures, onRemoveTests}: {
  testClosures: TestClosure[]; onRemoveTests:(ids:number[])=>void;
}) {
  const db = useSQLiteContext();
  const [roads, setRoads] = useState<BlockedRoad[]>([]);
  const [tests, setTests] = useState<BlockedRoad[]>([]);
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
        const response = await fetchSignalApi(`/v1/walkability/snapshot?network_sha256=${roadNetworkHash}`, {
          headers: etag.current ? {'If-None-Match': etag.current} : undefined, signal: request.signal,
        });
        if (response.ok) {
          const next = await blockedRoads(db, await response.json());
          if (!stopped) {
            setRoads(next);
            etag.current = response.headers.get('etag');
          }
        } else if (!stopped && [401, 403, 404, 501].includes(response.status)) {
          etag.current = null;
          setRoads([]);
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
  const testKey = testClosures.map(c => c.id).join(',');
  useEffect(() => {
    let stopped = false;
    const ids = testKey ? testKey.split(',').map(Number) : [];
    roadLines(db, ids).then(lines => {
      if (!stopped) setTests([...lines].map(([id, coords]) => ({id, coords})));
    }).catch(() => { if (!stopped) setTests([]); });
    return () => { stopped = true; };
  }, [db, testKey]);
  const testIds = new Set(tests.map(t => t.id));
  return <>{[...roads.filter(r => !testIds.has(r.id)), ...tests].map(road => {
    const test = road.observedAt === undefined;
    const onTap = () => {
      if (test) Alert.alert('테스트 차단 해제', '이 보행로의 테스트 차단을 해제할까요?', [
        {text:'취소',style:'cancel'}, {text:'해제',onPress:()=>onRemoveTests([road.id])},
      ]);
      else Alert.alert('통행 불가', `마지막 관측 · ${new Date(road.observedAt!).toLocaleString('ko-KR')}`);
    };
    return <React.Fragment key={`${test ? 'test' : 'road'}-${road.id}`}>
      <NaverMapPolylineOverlay coords={road.coords}
        width={lineWidth + 4} color={color.surface} zIndex={110} onTap={onTap} />
      <NaverMapPolylineOverlay coords={road.coords}
        width={lineWidth} color={color.error} zIndex={111} onTap={onTap} />
    </React.Fragment>;
  })}</>;
}
