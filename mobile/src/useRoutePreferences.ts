import { useState } from 'react';
import Storage from 'expo-sqlite/kv-store';
import { defaultRoutePreferences, parseRoutePreferences, type RoutePreferences } from './routePreferences';
const key = 'route-preferences-v1';
export function useRoutePreferences() {
  const [preferences, setPreferences] = useState(() => {
    try { return parseRoutePreferences(Storage.getItemSync(key)); }
    catch { return { ...defaultRoutePreferences }; }
  });
  const [error, setError] = useState<string | null>(null);
  function update(next: RoutePreferences) {
    setPreferences(next);
    try { Storage.setItemSync(key, JSON.stringify(next)); setError(null); }
    catch { setError('설정을 저장하지 못했습니다. 이번 실행에만 적용됩니다.'); }
  }
  return { preferences, update, error };
}
