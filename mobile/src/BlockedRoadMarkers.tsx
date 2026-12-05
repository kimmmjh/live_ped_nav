import React, { useEffect, useRef, useState } from 'react';
import { Alert, AppState } from 'react-native';
import { NaverMapMarkerOverlay } from '@mj-studio/react-native-naver-map';
import { useSQLiteContext } from 'expo-sqlite';
import { blockedRoadMarkers, type BlockedRoad } from './blockedRoads';
import { fetchSignalApi } from './signalApi';
import type { Region } from './walkNetwork';

export function BlockedRoadMarkers({region}: {region: Region}) {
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
  return <>{markers.filter(({point: [lon, lat]}) =>
    Math.abs(lat - region.latitude) <= region.latitudeDelta / 2 &&
    Math.abs(lon - region.longitude) <= region.longitudeDelta / 2
  ).map(({id, point, observedAt}) => <NaverMapMarkerOverlay key={id}
    latitude={point[1]} longitude={point[0]} width={24} height={32} tintColor="#dc2626"
    zIndex={300} caption={{text: '통행 불가', textSize: 11}}
    onTap={() => Alert.alert('통행 불가', `마지막 관측 · ${new Date(observedAt).toLocaleString('ko-KR')}`)} />)}</>;
}
