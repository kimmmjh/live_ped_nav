import { useEffect, useState } from 'react';
import { AppState } from 'react-native';
import * as Location from 'expo-location';
import type { Fix } from './walkingGuidance';

export function useForegroundWalk() {
  const [samples, setSamples] = useState<Fix[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [foreground, setForeground] = useState(AppState.currentState === 'active');
  useEffect(() => {
    const sub = AppState.addEventListener('change', state => {
      setSamples([]); setForeground(state === 'active');
    });
    return () => sub.remove();
  }, []);
  useEffect(() => {
    if (!foreground) return;
    let active = true;
    let watcher: Location.LocationSubscription | undefined;
    async function start() {
      try {
        const permission = await Location.requestForegroundPermissionsAsync();
        if (!active) return;
        if (!permission.granted) { setError('위치 권한이 필요합니다. 설정에서 위치 접근을 허용해 주세요.'); return; }
        if (!await Location.hasServicesEnabledAsync()) { if (active) setError('휴대폰 위치 서비스를 켜 주세요.'); return; }
        watcher = await Location.watchPositionAsync({ accuracy: Location.Accuracy.High, timeInterval: 1000, distanceInterval: 0 }, location => {
          if (!active) return;
          setError(null);
          const fix: Fix = { ...location.coords, timestamp: location.timestamp };
          setSamples(previous => [...previous.filter(p => p.timestamp < fix.timestamp && fix.timestamp - p.timestamp <= 10000), fix].slice(-10));
        }, () => { if (active) setError('현재 위치를 읽지 못했습니다. 안내를 종료한 뒤 다시 시작해 주세요.'); });
        if (!active) watcher.remove();
      } catch { if (active) setError('위치 추적을 시작하지 못했습니다. 권한과 위치 서비스를 확인해 주세요.'); }
    }
    void start();
    return () => { active = false; watcher?.remove(); };
  }, [foreground]);
  return { samples, error, foreground };
}
