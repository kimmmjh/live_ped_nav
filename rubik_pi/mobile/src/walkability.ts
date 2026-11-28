import { maxRegionDelta, type Region } from './walkNetwork';

export type LinkWalkability = {
  road_id: number;
  status: 'passable' | 'blocked';
  observed_at_ms: number;
};

export function readWalkabilityLinks(value: unknown) {
  if (!Array.isArray(value)) return undefined;
  const links = new Map<number, LinkWalkability>();
  for (const item of value) {
    if (!item || typeof item !== 'object') return undefined;
    const { road_id, status, observed_at_ms } = item;
    if (!Number.isSafeInteger(road_id) || road_id <= 0 || links.has(road_id)
      || (status !== 'passable' && status !== 'blocked')
      || !Number.isSafeInteger(observed_at_ms) || observed_at_ms <= 0 || observed_at_ms > 8.64e15) return undefined;
    links.set(road_id, { road_id, status, observed_at_ms });
  }
  return links;
}

export function readWalkabilityArea(value: unknown) {
  if (!value || typeof value !== 'object') return undefined;
  const { version, links, truncated } = value as Record<string, unknown>;
  if (version !== 1 || typeof truncated !== 'boolean') return undefined;
  const byId = readWalkabilityLinks(links);
  return byId && { links: byId, truncated };
}

export function readRouteWalkability(value: unknown, routeLinks?: { id: number }[]) {
  const byId = readWalkabilityLinks(value);
  if (!byId || !Array.isArray(routeLinks)) return undefined;
  const ids = new Set(routeLinks.map(link => link?.id));
  return [...byId.values()].filter(link => ids.has(link.road_id));
}

export function walkabilityAreaPath(region: Region) {
  const { longitude, latitude, longitudeDelta, latitudeDelta } = region;
  if (![longitude, latitude, longitudeDelta, latitudeDelta].every(Number.isFinite)
    || longitudeDelta <= 0 || longitudeDelta > maxRegionDelta
    || latitudeDelta <= 0 || latitudeDelta > maxRegionDelta) return null;
  const bounds = {
    west: longitude - longitudeDelta / 2, south: latitude - latitudeDelta / 2,
    east: longitude + longitudeDelta / 2, north: latitude + latitudeDelta / 2,
  };
  if (bounds.west < -180 || bounds.east > 180 || bounds.south < -90 || bounds.north > 90
    || bounds.west >= bounds.east || bounds.south >= bounds.north) return null;
  const query = new URLSearchParams(Object.fromEntries(Object.entries(bounds).map(([key, n]) => [key, String(n)])));
  return `/v1/walkability?${query}`;
}
