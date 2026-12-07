import { useEffect, useState } from 'react';
import { AppState, Platform } from 'react-native';
import * as Location from 'expo-location';
import { ensureWalkLocationAccess } from './currentLocation';
import { usableFix, type Fix } from './walkingGuidance';

const locationWaitMs = 15000;
const waitingError = '안내에 쓸 수 있는 GPS 위치를 아직 받지 못했습니다. 신호가 잘 잡히는 곳에서 잠시 기다려 주세요.';

// One subscription serves the map's location dot and walking guidance; `retry` restarts it after an error.
export function useForegroundWalk(enabled = true, retry = 0) {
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
    let lastPublishedAt = Date.now();
    const publish = () => {
      if (!active || !pending || pending.timestamp <= lastTimestamp) return;
      const fix = pending;
      if (!usableFix(fix, Date.now())) return;
      lastTimestamp = fix.timestamp;
      lastPublishedAt = Date.now();
      setPublishedAt(lastPublishedAt);
      setError(null);
      setSamples(previous => [...previous.filter(p => p.timestamp < fix.timestamp && fix.timestamp - p.timestamp <= 65000), fix].slice(-70));
    };
    // iOS chooses sensor cadence; publish the latest real fix once each second.
    // Never manufacture new timestamps when the sensor has not produced a fix.
    let lastWatchFixAt = 0;
    let lastWatchTimestamp = -Infinity;
    let polling = false;
    let timer: ReturnType<typeof setInterval> | undefined;
    const options = { accuracy: Location.Accuracy.High, mayShowUserSettingsDialog: false, timeInterval: 1000, distanceInterval: 0 };

    function accept(location: Location.LocationObject, fromWatch: boolean) {
      const fix: Fix = { ...location.coords, timestamp: location.timestamp };
      const now = Date.now();
      if (!active || !usableFix(fix, now)) return;
      if (fromWatch && fix.timestamp > lastWatchTimestamp) {
        lastWatchTimestamp = fix.timestamp;
        lastWatchFixAt = now;
      }
      if (!pending || fix.timestamp > pending.timestamp) pending = fix;
      if (lastTimestamp === -Infinity) publish();
    }

    function tick() {
      publish();
      if (Date.now() - lastPublishedAt >= locationWaitMs) setError(waitingError);
      if (Platform.OS !== 'android' || polling || Date.now() - lastWatchFixAt < 5000) return;
      polling = true;
      void Location.getCurrentPositionAsync(options)
        .then(location => accept(location, false), () => undefined)
        .finally(() => { polling = false; });
    }

    async function start() {
      try {
        await ensureWalkLocationAccess();
        if (!active) return;
        lastWatchFixAt = lastPublishedAt = Date.now();
        timer = setInterval(tick, 1000);
        watcher = await Location.watchPositionAsync(options, location => accept(location, true), () => {
          if (active && Platform.OS !== 'android') setError('현재 위치를 읽지 못했습니다. 안내를 종료한 뒤 다시 시작해 주세요.');
        });
        if (!active) watcher.remove();
      } catch (cause) {
        if (active) setError(cause instanceof Error ? cause.message : '위치 추적을 시작하지 못했습니다.');
      }
    }
    void start();
    return () => { active = false; clearInterval(timer); watcher?.remove(); };
  }, [foreground, enabled, retry]);
  return { samples, error, foreground, publishedAt };
}
