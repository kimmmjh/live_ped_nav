import { useCallback, useEffect, useState } from 'react';
import Storage from 'expo-sqlite/kv-store';
import { addRouteHistory, parseRouteHistory, type RouteHistoryEntry } from './routeHistory';

const key = 'route-search-history-v1';
export function useRouteHistory() {
  const [history, setHistory] = useState(() => {
    try { return parseRouteHistory(Storage.getItemSync(key)); }
    catch { return []; }
  });
  useEffect(() => {
    try { Storage.setItemSync(key, JSON.stringify(history)); }
    catch { console.warn('경로 검색 기록을 저장하지 못했습니다.'); }
  }, [history]);
  const remember = useCallback((entry: RouteHistoryEntry) => {
    setHistory(previous => addRouteHistory(previous, entry));
  }, []);
  const clearHistory = useCallback(() => setHistory([]), []);
  return { history, remember, clearHistory };
}
