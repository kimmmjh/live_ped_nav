import { useEffect, useMemo, useState } from 'react';
import { useSQLiteContext } from 'expo-sqlite';
import type { RouteCrossing } from './routeCrossings';

// Count ALL tagged links near a center, not just links on the chosen route.
// Split links intentionally do not qualify for the single-link shortcut.
export function useCrossingCounts(crossings: RouteCrossing[]) {
  const db = useSQLiteContext();
  const key = JSON.stringify([...new Map(crossings.flatMap(c => c.intersection ? [[c.intersection.id, c.intersection] as const] : [])).values()]);
  const points = useMemo(() => JSON.parse(key) as { id: string; longitude: number; latitude: number }[], [key]);
  const [result, setResult] = useState<{ key: string; counts: Record<string, number> } | null>(null);
  useEffect(() => {
    let active = true;
    async function load() {
      const result: Record<string, number> = {};
      for (const point of points) {
        const dx = 70 / (111320 * Math.cos(point.latitude * Math.PI / 180)), dy = 70 / 111320;
        const row = await db.getFirstAsync<{ count: number }>(
          'SELECT COUNT(*) AS count FROM roads WHERE crswk=1 AND east>=? AND west<=? AND north>=? AND south<=?',
          [point.longitude - dx, point.longitude + dx, point.latitude - dy, point.latitude + dy]);
        if (!active) return;
        result[point.id] = row?.count ?? 0;
      }
      if (active) setResult({ key, counts: result });
    }
    void load().catch(() => { /* Keep the singleton shortcut disabled on a DB failure. */ });
    return () => { active = false; };
  }, [db, points, key]);
  return result?.key === key ? result.counts : {};
}
