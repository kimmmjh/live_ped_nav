import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { AppState } from 'react-native';
import Storage from 'expo-sqlite/kv-store';
import { baseUrl, fetchSignalApi } from './signalApi';
import type { Region } from './walkNetwork';
import { readWalkabilityArea, walkabilityAreaPath, type LinkWalkability } from './walkability';
import { fetchWalkabilitySnapshot, readCachedWalkability, type WalkabilitySnapshot } from './walkabilitySnapshot';

type MapStatus = { status: 'ready'; links: Map<number, LinkWalkability>; truncated: boolean; cached?: boolean }
  | { status: 'loading' | 'unsupported' | 'unauthorized' | 'unavailable' | 'incompatible' | 'error' };
const refreshMs = 20000;
const preferenceKey = 'show-walkability-v1';
const snapshotKey = 'walkability-snapshot-v1:' + baseUrl;

function subscribeToAppState(update: () => void) {
  const listener = AppState.addEventListener('change', update);
  return () => listener.remove();
}

export function useWalkabilityPreference() {
  const [visible, setVisible] = useState(() => {
    try { return Storage.getItemSync(preferenceKey) === 'true'; }
    catch { return false; }
  });
  function update(next: boolean) {
    setVisible(next);
    try { Storage.setItemSync(preferenceKey, String(next)); }
    catch { /* Keep the setting for this session. */ }
  }
  return [visible, update] as const;
}

export function useWalkability(region: Region, enabled: boolean, refreshWhileOpen: boolean, refreshRevision: number): MapStatus {
  const foreground = useSyncExternalStore(subscribeToAppState, () => AppState.currentState === 'active', () => false);
  const latestSnapshot = useRef<WalkabilitySnapshot | undefined>(undefined);
  const [sync, setSync] = useState<MapStatus>({ status: 'loading' });
  useEffect(() => {
    if (!foreground) return;
    let active = true;
    let refresh: ReturnType<typeof setTimeout>;
    let controller: AbortController | undefined;

    async function start() {
      const stored = latestSnapshot.current ?? readCachedWalkability(await Storage.getItem(snapshotKey).catch(() => null));
      if (!active) return;
      if (stored) {
        latestSnapshot.current = stored;
        setSync({ status: 'ready', links: stored.links, truncated: false, cached: true });
      }

      async function load() {
        const request = new AbortController();
        controller = request;
        const timeout = setTimeout(() => request.abort(), 10000);
        const result = await fetchWalkabilitySnapshot(latestSnapshot.current, request.signal);
        clearTimeout(timeout);
        if (!active) return;

        if (result.status === 'ready') {
          latestSnapshot.current = result.snapshot;
          setSync({ status: 'ready', links: result.snapshot.links, truncated: false });
          if (result.cache) void Storage.setItem(snapshotKey, result.cache).catch(() => {});
        } else if (result.status === 'incompatible' || result.status === 'unauthorized') {
          latestSnapshot.current = undefined;
          setSync(result);
          void Storage.removeItem(snapshotKey).catch(() => {});
        } else {
          const snapshot = latestSnapshot.current;
          setSync(snapshot ? { status: 'ready', links: snapshot.links, truncated: false, cached: true } : result);
        }

        if (refreshWhileOpen && result.status !== 'unsupported' && result.status !== 'incompatible') {
          refresh = setTimeout(() => void load(), refreshMs);
        }
      }
      await load();
    }
    void start();
    return () => { active = false; clearTimeout(refresh); controller?.abort(); };
  }, [foreground, refreshWhileOpen, refreshRevision]);

  const viewportPath = enabled && foreground && sync.status === 'unsupported' ? walkabilityAreaPath(region) : null;
  const viewport = useWalkabilityViewport(viewportPath, refreshRevision);
  if (!enabled) return { status: 'loading' };
  return viewportPath ? viewport : sync;
}

function useWalkabilityViewport(path: string | null, refreshRevision: number): MapStatus {
  const request = useMemo(() => path ? { path, refreshRevision } : null, [path, refreshRevision]);
  const [result, setResult] = useState<{ request: { path: string }; value: MapStatus }>();
  useEffect(() => {
    if (!request) return;
    const current = request;
    let active = true;
    let refresh: ReturnType<typeof setTimeout>;
    let controller: AbortController;
    async function load() {
      controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), 10000);
      let value: MapStatus;
      try {
        const response = await fetchSignalApi(current.path, { signal: controller.signal });
        if (response.status === 404 || response.status === 501) value = { status: 'unsupported' };
        else if (response.status === 401 || response.status === 403) value = { status: 'unauthorized' };
        else if (response.status === 503) value = { status: 'unavailable' };
        else if (!response.ok) value = { status: 'error' };
        else {
          const data = readWalkabilityArea(await response.json());
          value = data ? { status: 'ready', ...data } : { status: 'error' };
        }
      } catch {
        value = { status: 'error' };
      } finally {
        clearTimeout(timeout);
      }
      if (!active) return;
      setResult({ request: current, value });
      if (value.status !== 'unsupported' && value.status !== 'unauthorized') refresh = setTimeout(() => void load(), refreshMs);
    }
    void load();
    return () => { active = false; clearTimeout(refresh); controller?.abort(); };
  }, [request]);
  return result && result.request === request ? result.value : { status: 'loading' };
}
