import type { SQLiteDatabase } from 'expo-sqlite';
import { pointAt, routeLengths } from './navigation';
import { crosswalkAxesAgree, facilityPassToleranceMeters, type MappedCrosswalk } from './seoulSignalReference';
import { meters, projectProgress, type Coord } from './walkingGuidance';

type LinkRow = { facility_id: string; road_id: number; coordinates: string; status?: string };
type MapCoord = { longitude: number; latitude: number };
type CrosswalkMapLink = { roadId: number; coords: MapCoord[]; dashes: MapCoord[][] };
const endpointToleranceMeters = 10;
// The DB attaches a facility to a crossing link (`crossing_edge`) up to 10 m beside it.
const crossingEdgeToleranceMeters = 10;

function roadCoordinates(raw: string): Coord[] {
  try {
    const line: unknown = JSON.parse(raw);
    return Array.isArray(line) && line.every(p => Array.isArray(p) && p.length === 2 && p.every(Number.isFinite)) ? line : [];
  } catch {
    return [];
  }
}

function agreesWithFacility(facility: MappedCrosswalk, line: Coord[], tolerance: number) {
  if (line.length < 2) return false;
  const [a, b] = facility.axis;
  const start = line[0], end = line[line.length - 1];
  const projection = projectProgress(facility.center, line);
  const faceSpan = meters(a, b);
  return projection.gap <= tolerance
    && projection.along >= projection.total * 0.2 && projection.along <= projection.total * 0.8
    && projection.total >= faceSpan * 0.6 && projection.total <= faceSpan * 1.6
    && crosswalkAxesAgree(facility.axis, [start, end])
    && Math.min(Math.max(meters(a, start), meters(b, end)), Math.max(meters(a, end), meters(b, start))) <= endpointToleranceMeters;
}

const mapPoint = ([longitude, latitude]: Coord) => ({ longitude, latitude });

function dashedLink(line: Coord[]) {
  const lengths = routeLengths(line);
  const length = lengths[lengths.length - 1];
  // Use the link geometry for the dashed state on platforms without native pattern forwarding.
  const count = Math.max(1, Math.ceil(length / 4));
  const dash = 0.6;
  const span = count - 1 + dash;
  return Array.from({ length: count }, (_, i) => {
    const start = length * i / span;
    const end = length * (i + dash) / span;
    const vertices = line.filter((_, index) => lengths[index] > start && lengths[index] < end);
    return [pointAt(line, lengths, start), ...vertices, pointAt(line, lengths, end)].map(mapPoint);
  });
}

export function matchCrosswalkMapLinks(facilities: readonly MappedCrosswalk[], rows: LinkRow[]) {
  const matches = facilities.flatMap(facility => {
    const valid = rows.filter(row => row.facility_id === facility.id)
      .map(row => ({ roadId: row.road_id, line: roadCoordinates(row.coordinates),
        tolerance: row.status === 'crossing_edge' ? crossingEdgeToleranceMeters : facilityPassToleranceMeters }))
      .filter(({ line, tolerance }) => agreesWithFacility(facility, line, tolerance))
      .map(({ roadId, line }) => ({ roadId, line }));
    return valid.length === 1 ? [{ id: facility.id, ...valid[0] }] : [];
  });
  const result = new Map<string, CrosswalkMapLink>();
  for (const { id, roadId, line } of matches) {
    if (matches.some(other => other.id !== id && other.roadId === roadId)) continue;
    result.set(id, { roadId, coords: line.map(mapPoint), dashes: dashedLink(line) });
  }
  return result;
}

export async function loadCrosswalkMapLinks(db: Pick<SQLiteDatabase, 'getAllAsync'>, facilities: readonly MappedCrosswalk[]) {
  if (!facilities.length) return new Map<string, CrosswalkMapLink>();
  const ids = facilities.map(facility => facility.id);
  const rows = await db.getAllAsync<LinkRow>(`SELECT c.facility_id, c.road_id, r.coordinates, c.status
    FROM crosswalk_road_candidates c JOIN roads r ON r.id = c.road_id
    JOIN crosswalk_facilities f ON f.id = c.facility_id
    WHERE c.facility_id IN (${ids.map(() => '?').join(', ')}) AND f.has_signal = 1 AND (c.distance_m <= ? OR c.status = 'crossing_edge')`,
  [...ids, facilityPassToleranceMeters]);
  return matchCrosswalkMapLinks(facilities, rows);
}
