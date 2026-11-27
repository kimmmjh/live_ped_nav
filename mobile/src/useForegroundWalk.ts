import { useEffect, useState } from 'react';
import { AppState } from 'react-native';
import * as Location from 'expo-location';
import { usableFix, type Fix } from './walkingGuidance';

export function useForegroundWalk(enabled = true) {
  const [publishedAt, setPublishedAt] = useState(0);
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
    if (!foreground || !enabled) return;
    let active = true;
    let watcher: Location.LocationSubscription | undefined;
    let pending: Fix | null = null;
    let lastTimestamp = -Infinity;
    const publish = () => {
      if (!active || !pending || pending.timestamp <= lastTimestamp) return;
      const fix = pending;
      if (!usableFix(fix, Date.now())) return;
      lastTimestamp = fix.timestamp;
      setPublishedAt(Date.now());
      setError(null);
      setSamples(previous => [...previous.filter(p => p.timestamp < fix.timestamp && fix.timestamp - p.timestamp <= 65000), fix].slice(-70));
    };
    // iOS chooses sensor cadence; publish the latest real fix once each second.
    // Never manufacture new timestamps when the sensor has not produced a fix.
    const timer = setInterval(publish, 1000);
    async function start() {
      try {
        const permission = await Location.requestForegroundPermissionsAsync();
        if (!active) return;
        if (!permission.granted) { setError('위치 권한이 필요합니다. 설정에서 위치 접근을 허용해 주세요.'); return; }
        if (!await Location.hasServicesEnabledAsync()) { if (active) setError('휴대폰 위치 서비스를 켜 주세요.'); return; }
        watcher = await Location.watchPositionAsync({ accuracy: Location.Accuracy.High, timeInterval: 1000, distanceInterval: 0 }, location => {
          if (!active) return;
          const fix: Fix = { ...location.coords, timestamp: location.timestamp };
          if (usableFix(fix, Date.now()) && (!pending || fix.timestamp > pending.timestamp)) pending = fix;
          if (lastTimestamp === -Infinity) publish();
        }, () => { if (active) setError('현재 위치를 읽지 못했습니다. 안내를 종료한 뒤 다시 시작해 주세요.'); });
        if (!active) watcher.remove();
      } catch { if (active) setError('위치 추적을 시작하지 못했습니다. 권한과 위치 서비스를 확인해 주세요.'); }
    }
    void start();
    return () => { active = false; clearInterval(timer); watcher?.remove(); };
  }, [foreground, enabled]);
  return { samples, error, foreground, publishedAt };
}
