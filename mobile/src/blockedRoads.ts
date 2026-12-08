import type { SQLiteDatabase } from 'expo-sqlite';
import type { Coord } from './walkingGuidance';

// Fingerprint of roads in the bundled walk_network_seoul_v2.db (server.walkability.network_sha256).
export const roadNetworkHash = 'bd999f52b3f2302e20b10636e74bd6e2c2b023e285d8c8c8566d038a1ec65dd6';
type LatLng = { latitude: number; longitude: number };
export type BlockedRoad = { id: number; coords: LatLng[]; observedAt?: number };
type Database = Pick<SQLiteDatabase, 'getAllAsync'>;

export async function roadLines(db: Database, ids: number[]) {
  const lines = new Map<number, LatLng[]>();
  for (let start = 0; start < ids.length; start += 500) {
    const batch = ids.slice(start, start + 500);
    const rows = await db.getAllAsync<{id: number; coordinates: string}>(
      `SELECT id, coordinates FROM roads WHERE id IN (${batch.map(() => '?').join(',')})`, batch);
    for (const row of rows) {
      const line: Coord[] = JSON.parse(row.coordinates);
      if (line.length >= 2) lines.set(row.id, line.map(([longitude, latitude]) => ({latitude, longitude})));
    }
  }
  return lines;
}

export async function blockedRoads(db: Database, document: {
  version?: number; network_sha256?: string; links?: {road_id: number; status: string; observed_at_ms: number}[];
}): Promise<BlockedRoad[]> {
  if (document.version !== 1 || document.network_sha256 !== roadNetworkHash || !Array.isArray(document.links)) return [];
  const blocked = new Map<number, number>();
  for (const link of document.links) {
    if (link.status === 'blocked' && Number.isSafeInteger(link.road_id) && Number.isSafeInteger(link.observed_at_ms)) {
      blocked.set(link.road_id, link.observed_at_ms);
    }
  }
  const lines = await roadLines(db, [...blocked.keys()]);
  return [...lines].map(([id, coords]) => ({id, coords, observedAt: blocked.get(id)!}));
}
