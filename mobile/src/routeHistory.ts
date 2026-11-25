import type { Place } from './PlaceSearch';

export type RouteHistoryEntry = { origin: Place; destination: Place };
export const routeHistoryKey = (entry: RouteHistoryEntry) => JSON.stringify([
  entry.origin.latitude, entry.origin.longitude, entry.destination.latitude, entry.destination.longitude,
]);
export function addRouteHistory(history: RouteHistoryEntry[], entry: RouteHistoryEntry) {
  return [entry, ...history.filter(item => routeHistoryKey(item) !== routeHistoryKey(entry))].slice(0, 20);
}
export function parseRouteHistory(value: string | null): RouteHistoryEntry[] {
  const place = (p: unknown): p is Place => {
    if (!p || typeof p !== 'object') return false;
    const v = p as Place;
    return typeof v.name === 'string' && typeof v.address === 'string' &&
      Number.isFinite(v.latitude) && Math.abs(v.latitude) <= 90 &&
      Number.isFinite(v.longitude) && Math.abs(v.longitude) <= 180;
  };
  try {
    const entries: unknown = JSON.parse(value ?? '[]');
    if (!Array.isArray(entries)) return [];
    return entries.filter((entry): entry is RouteHistoryEntry =>
      !!entry && place(entry.origin) && place(entry.destination)).slice(0, 20);
  } catch { return []; }
}
