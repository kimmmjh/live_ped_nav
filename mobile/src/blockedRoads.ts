import type { SQLiteDatabase } from 'expo-sqlite';
import { pointAt, routeLengths } from './navigation';
import type { Coord } from './walkingGuidance';

// Fingerprint of roads in the bundled walk_network_seoul_v2.db (server.walkability.network_sha256).
export const roadNetworkHash = '61e8b4a931ec329f494aa2c32bcfda5b472f310a2099085a9ca2efacdf853ce0';
export type BlockedRoad = { id: number; point: Coord; observedAt: number };

export async function blockedRoadMarkers(db: Pick<SQLiteDatabase, 'getAllAsync'>, document: {
  version?: number; network_sha256?: string; links?: {road_id: number; status: string; observed_at_ms: number}[];
}): Promise<BlockedRoad[]> {
  if (document.version !== 1 || document.network_sha256 !== roadNetworkHash || !Array.isArray(document.links)) return [];
  const blocked = new Map<number, number>();
  for (const link of document.links) {
    if (link.status === 'blocked' && Number.isSafeInteger(link.road_id) && Number.isSafeInteger(link.observed_at_ms)) {
      blocked.set(link.road_id, link.observed_at_ms);
    }
  }
  const ids = [...blocked.keys()];
  const markers: BlockedRoad[] = [];
  for (let start = 0; start < ids.length; start += 500) {
    const batch = ids.slice(start, start + 500);
    const rows = await db.getAllAsync<{id: number; coordinates: string}>(
      `SELECT id, coordinates FROM roads WHERE id IN (${batch.map(() => '?').join(',')})`, batch);
    for (const row of rows) {
      const line: Coord[] = JSON.parse(row.coordinates);
      if (!line.length) continue;
      const lengths = routeLengths(line);
      markers.push({id: row.id, observedAt: blocked.get(row.id)!, point: pointAt(line, lengths, lengths.at(-1)! / 2)});
    }
  }
  return markers;
}
