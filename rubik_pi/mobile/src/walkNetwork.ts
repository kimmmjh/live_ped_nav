import type { SQLiteDatabase } from "expo-sqlite";
// Provider-independent viewport: latitude/longitude are the center.
export type Region = {
  latitude: number;
  longitude: number;
  latitudeDelta: number;
  longitudeDelta: number;
};

type WalkGeoJSON = {
  type: "FeatureCollection";
  features: {
    type: "Feature";
    id: number;
    properties: null;
    geometry: { type: "LineString"; coordinates: [number, number][] };
  }[];
};

// Use the visible span rather than platform-dependent camera zoom values.
export const maxRegionDelta = 0.03;
export const maxVisibleLines = 2000;
// Regenerate with the canonical roads fingerprint when replacing the bundled network.
export const bundledRoadNetworkSha256 = 'bd999f52b3f2302e20b10636e74bd6e2c2b023e285d8c8c8566d038a1ec65dd6';
// Roads in the earlier bundles retain their geometry and observation IDs.
export const compatibleRoadNetworkSha256: readonly string[] = [
  'b231579d8ef694d73fd7c1a62675b39a164caefb6f84f6973fe2223a901b449d',
  '61e8b4a931ec329f494aa2c32bcfda5b472f310a2099085a9ca2efacdf853ce0',
  '3bb288ce7a7eaea6ad226ac7e156886a6287cbccd2ca84c5e26dfa09fdffa104',
  '9044001ed15a3a064b2c70adb712421e40c3304a5dd97823754fa0ccaf721004',
];
const cellSize = 0.002; // Must match scripts/build_walk_network.py.

export type WalkLayer = {
  status: "zoom" | "dense" | "ready";
  geojson: WalkGeoJSON;
  fetchedLines: number;
  coordinateBytes: number;
  loadMs: number;
};

export const emptyWalkLayer: WalkLayer = {
  status: "zoom",
  geojson: { type: "FeatureCollection", features: [] },
  fetchedLines: 0,
  coordinateBytes: 0,
  loadMs: 0,
};

export async function loadWalkLayer(
  db: Pick<SQLiteDatabase, "getAllAsync">,
  region: Region,
): Promise<WalkLayer> {
  if (region.latitudeDelta > maxRegionDelta || region.longitudeDelta > maxRegionDelta) {
    return emptyWalkLayer;
  }

  const started = performance.now();
  const west = region.longitude - region.longitudeDelta / 2;
  const east = region.longitude + region.longitudeDelta / 2;
  const south = region.latitude - region.latitudeDelta / 2;
  const north = region.latitude + region.latitudeDelta / 2;
  const cells: string[] = [];
  for (let x = Math.floor(west / cellSize); x <= Math.floor(east / cellSize); x++) {
    for (let y = Math.floor(south / cellSize); y <= Math.floor(north / cellSize); y++) {
      cells.push(`${x}:${y}`);
    }
  }

  const rows = await db.getAllAsync<{ id: number; coordinates: string }>(
    `SELECT id, coordinates FROM roads
     WHERE id IN (
       SELECT road_id FROM road_cells WHERE cell_id IN (${cells.map(() => "?").join(",")})
     ) AND east >= ? AND west <= ? AND north >= ? AND south <= ?
     ORDER BY id LIMIT ?`,
    [...cells, west, east, south, north, maxVisibleLines + 1],
  );
  const dense = rows.length > maxVisibleLines;
  return {
    status: dense ? "dense" : "ready",
    geojson: {
      type: "FeatureCollection",
      // A dense viewport must be zoomed further; never show an arbitrary subset.
      features: dense ? [] : rows.map(({ id, coordinates }) => ({
        type: "Feature",
        id,
        properties: null,
        geometry: { type: "LineString", coordinates: JSON.parse(coordinates) },
      })),
    },
    fetchedLines: rows.length,
    // Stored coordinates contain only ASCII numbers and punctuation.
    coordinateBytes: rows.reduce((total, row) => total + row.coordinates.length, 0),
    loadMs: performance.now() - started,
  };
}
