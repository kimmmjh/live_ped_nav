import { useEffect, useState } from 'react';
import { AppState, Platform } from 'react-native';
import * as Location from 'expo-location';
import { usableFix, type Fix } from './walkingGuidance';

const updateIntervalMs = 1000;
const fallbackDelayMs = 5000;
const locationWaitMs = 15000;
const trackingError = '위치 추적을 시작하지 못했습니다. 안내를 다시 시작해 주세요.';
const waitingError = '안내에 쓸 수 있는 GPS 위치를 아직 받지 못했습니다. 신호가 잘 잡히는 곳에서 잠시 기다려 주세요.';

export function useForegroundWalk(enabled = true, retry = 0) {
  const [samples, setSamples] = useState<Fix[]>([]);
  const [receivedAt, setReceivedAt] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const [foreground, setForeground] = useState(AppState.currentState === 'active');
  useEffect(() => {
    const sub = AppState.addEventListener('change', state => {
      setForeground(state === 'active');
      if (state !== 'active') {
        setSamples([]);
        setReceivedAt(0);
        setError(null);
      }
    });
    return () => sub.remove();
  }, []);
  useEffect(() => {
    if (!foreground || !enabled) return;
    let active = true;
    const canPollLocation = Platform.OS === 'android';
    let watcher: Location.LocationSubscription | undefined;
    let timer: ReturnType<typeof setInterval> | undefined;
    let latestTimestamp = -Infinity;
    let latestWatchTimestamp = -Infinity;
    let lastUsableAt = 0;
    let lastWatchFixAt = 0;
    let polling = false;

    function acceptLocation(location: Location.LocationObject, fromWatch: boolean) {
      const now = Date.now();
      const fix: Fix = { ...location.coords, timestamp: location.timestamp };
      if (!active || !usableFix(fix, now)) return;

      // A fallback read and the watcher can receive the same fix in either order.
      if (fromWatch && fix.timestamp > latestWatchTimestamp) {
        latestWatchTimestamp = fix.timestamp;
        lastWatchFixAt = now;
      }
      if (fix.timestamp <= latestTimestamp) return;

      latestTimestamp = fix.timestamp;
      lastUsableAt = now;
      setReceivedAt(now);
      setError(null);
      setSamples(previous => [...previous.filter(p => p.timestamp < fix.timestamp && fix.timestamp - p.timestamp <= 65000), fix].slice(-70));
    }

    function checkLocation() {
      const now = Date.now();
      if (now - lastUsableAt >= locationWaitMs) setError(waitingError);
      if (!canPollLocation || polling || now - lastWatchFixAt < fallbackDelayMs) return;

      // A subscription can start without delivering fixes. Keep at most one fallback request in flight.
      polling = true;
      void Location.getCurrentPositionAsync({
        accuracy: Location.Accuracy.High,
        timeInterval: updateIntervalMs,
        mayShowUserSettingsDialog: false,
      }).then(location => acceptLocation(location, false), () => undefined).finally(() => { polling = false; });
    }

    async function start() {
      let permission = await Location.getForegroundPermissionsAsync();
      if (!active) return;
      if (permission.status === Location.PermissionStatus.UNDETERMINED && permission.canAskAgain) {
        permission = await Location.requestForegroundPermissionsAsync();
      }
      if (!active) return;
      if (!permission.granted) { setError('위치 권한이 필요합니다. 설정에서 위치 접근을 허용해 주세요.'); return; }
      const servicesEnabled = await Location.hasServicesEnabledAsync();
      if (!active) return;
      if (!servicesEnabled) { setError('휴대폰 위치 서비스를 켜 주세요.'); return; }

      lastUsableAt = lastWatchFixAt = Date.now();
      timer = setInterval(checkLocation, updateIntervalMs);
      try {
        const subscription = await Location.watchPositionAsync({
          accuracy: Location.Accuracy.High, timeInterval: updateIntervalMs, distanceInterval: 0,
        }, location => acceptLocation(location, true), () => {
          if (active && !canPollLocation) setError(waitingError);
        });
        if (active) watcher = subscription;
        else subscription.remove();
      } catch {
        if (active && !canPollLocation) {
          clearInterval(timer);
          setError(trackingError);
        }
      }
    }
    void start().catch(() => { if (active) setError(trackingError); });
    return () => {
      active = false;
      clearInterval(timer);
      watcher?.remove();
    };
  }, [foreground, enabled, retry]);
  return { samples, receivedAt, error, foreground };
}
