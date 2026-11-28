import signalMatches from '../assets/intersection_signal_matches.json';
import type { Intersection } from './intersections';
import type { Snapshot } from './signalTiming';
import type { WalkingRoute } from './useWalkingRoute';
import { meters, projectProgress, type Coord } from './walkingGuidance';

export const directionNames: Record<string, string> = { nt: '북', ne: '북동', et: '동', se: '남동', st: '남', sw: '남서', wt: '서', nw: '북서' };
const directions = Object.keys(directionNames);
// Facility points must lie on the selected route, allowing a small coordinate tolerance.
export const facilityPassToleranceMeters = 5;
export type RouteCrossing = {
  displayCoordinates?: Coord[];
  crossingLengthMeters?: number; key: string; coordinates: Coord[]; center: Coord; along: number; endAlong: number;
  source?: 'facility_candidate'; facilityName?: string; hasSignal?: boolean; candidateCount?: number; signalFacilityCount?: number;
  intersection?: Intersection; direction?: string;
};

// Hypothesis: orient the crossing tangent clockwise around the intersection.
// Reversing the walking route must not reverse the chosen signal direction.
export function clockwiseBearing(line: Coord[], center: Coord): number | undefined {
  const a = line[0], b = line.at(-1);
  if (!a || !b) return;
  const scale = Math.cos(center[1] * Math.PI / 180);
  let dx = (b[0] - a[0]) * scale, dy = b[1] - a[1];
  const rx = ((a[0] + b[0]) / 2 - center[0]) * scale;
  const ry = (a[1] + b[1]) / 2 - center[1];
  const length = Math.hypot(dx, dy), radius = Math.hypot(rx, ry);
  const cross = rx * dy - ry * dx;
  if (length < 1e-7 || radius < 1e-7 || Math.abs(cross) / (length * radius) < 0.2) return;
  if (cross > 0) { dx = -dx; dy = -dy; }
  return (Math.atan2(dx, dy) * 180 / Math.PI + 360) % 360;
}

export function clockwiseDirection(line: Coord[], center: Coord): string | undefined {
  const bearing = clockwiseBearing(line, center);
  return bearing === undefined ? undefined : directions[Math.round(bearing / 45) % 8];
}

// Use the path tangent within 3m on each side of the facility projection, not the entire road link.
export function routeTangent(line: Coord[], at: number): Coord[] {
  const pointAt = (position: number): Coord => {
    let walked = 0;
    for (let i = 1; i < line.length; i++) {
      const length = meters(line[i - 1], line[i]);
      if (length > 0 && walked + length >= position) {
        const t = Math.max(0, Math.min(1, (position - walked) / length));
        return [line[i - 1][0] + t * (line[i][0] - line[i - 1][0]), line[i - 1][1] + t * (line[i][1] - line[i - 1][1])];
      }
      walked += length;
    }
    return line.at(-1)!;
  };
  return [pointAt(Math.max(0, at - 3)), pointAt(at + 3)];
}

// Public, reviewed ID evidence. Signal freshness is checked separately at runtime.
const verifiedDuplicateSignals = signalMatches.groups.filter(group => group.preferredId !== null);
function matchIntersection(center: Coord, catalog: Intersection[], name?: string) {
  const nearby = catalog.map(point => ({ point, distance: meters(center, [point.longitude, point.latitude]) }))
    .filter(item => item.distance <= 70).sort((a, b) => a.distance - b.distance);
  const named = name ? nearby.filter(item => item.point.name.trim() === name.trim()) : [];
  const candidates = named.length ? named : nearby;
  if (named.length > 1) {
    const verified = verifiedDuplicateSignals.find(group =>
      group.name === name?.trim() && group.ids.length === named.length &&
      named.every(item => {
        const recorded = group.locations.find(point => point.id === item.point.id);
        return recorded && meters([item.point.longitude,item.point.latitude],
          [recorded.longitude,recorded.latitude]) <= 1;
      }));
    if (verified) return named.find(item => item.point.id === verified.preferredId)!.point;
  }
  return candidates[0] && (!candidates[1] || candidates[1].distance - candidates[0].distance >= 10)
    ? candidates[0].point : undefined;
}

export function routeCrossings(route: WalkingRoute | undefined, catalog: Intersection[]): RouteCrossing[] {
  if (!route) return [];
  // Join consecutive, nearly collinear crossing pieces (e.g. a median split).
  const lines: Coord[][] = [];
  for (const line of route.crosswalks) {
    if (line.length < 2 || meters(line[0], line.at(-1)!) < 0.5) continue;
    const prev = lines.at(-1);
    if (prev && meters(prev.at(-1)!, line[0]) < 1) {
      const a = prev[0], b = prev.at(-1)!, c = line.at(-1)!;
      const ux = (b[0] - a[0]) * 0.793, uy = b[1] - a[1];
      const vx = (c[0] - line[0][0]) * 0.793, vy = c[1] - line[0][1];
      if ((ux * vx + uy * vy) / (Math.hypot(ux, uy) * Math.hypot(vx, vy)) > 0.9) {
        prev.push(...line.slice(1)); continue;
      }
    }
    lines.push([...line]);
  }
  const representedFacilities = new Set<string>();
  const tagged: RouteCrossing[] = lines.map((line, index) => {
    const a = line[0], b = line.at(-1)!;
    const center: Coord = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
    const facility = (route.crosswalk_candidates ?? []).filter(p =>
      projectProgress(p.edge_point ?? [p.longitude, p.latitude], line).gap <= facilityPassToleranceMeters
    ).sort((x, y) => meters(center, [x.longitude, x.latitude]) - meters(center, [y.longitude, y.latitude]))[0];
    if (facility) representedFacilities.add(facility.id);
    const intersection = matchIntersection(center, catalog, facility?.intersection_name);
    return { crossingLengthMeters: line.slice(1).reduce((sum,p,i)=>sum+meters(line[i],p),0), key: `crossing-${index}`, coordinates: line, center, hasSignal: facility?.has_signal === 1,
      signalFacilityCount: facility?.signal_facility_count,
      along: projectProgress(a, route.coordinates).along, endAlong: projectProgress(b, route.coordinates).along, intersection,
      direction: intersection ? clockwiseDirection(line, [intersection.longitude, intersection.latitude]) : undefined };
  });
  const points = (route.crosswalk_candidates ?? []).filter(point =>
    projectProgress(point.edge_point ?? [point.longitude, point.latitude], route.coordinates).gap <= facilityPassToleranceMeters &&
    !representedFacilities.has(point.id)
  ).map(point => {
    const projection = projectProgress(point.edge_point ?? [point.longitude, point.latitude], route.coordinates);
    const coordinates = routeTangent(route.coordinates, projection.along);
    const intersection = matchIntersection([point.longitude, point.latitude], catalog, point.intersection_name);
    const direction = intersection ? clockwiseDirection(coordinates, [intersection.longitude, intersection.latitude]) : undefined;
    return { ...point, coordinates, intersection, direction };
  }).sort((a, b) => a.along_m - b.along_m);
  const groups: (typeof points)[] = [];
  for (const point of points) {
    const group = groups.find(items => point.tgis_intersection_id && point.road_id != null && items.every(other =>
      other.tgis_intersection_id === point.tgis_intersection_id && other.road_id === point.road_id &&
      other.has_signal === point.has_signal && other.direction === point.direction && other.intersection?.id === point.intersection?.id &&
      Math.abs(other.along_m - point.along_m) <= 35 &&
      meters([other.longitude, other.latitude], [point.longitude, point.latitude]) <= 35));
    if (group) group.push(point); else groups.push([point]);
  }
  const facilities: RouteCrossing[] = groups.map(group => {
    // Display grouping only, not a claim that several facilities are one physical crossing.
    // Use an actual middle facility point rather than inventing a location between roads.
    const point = group[Math.floor(group.length / 2)];
    return { key: `facility-${group.map(p => p.id).sort().join('-')}`, coordinates: point.coordinates,
      intersection: point.intersection, direction: point.direction, signalFacilityCount: point.signal_facility_count,
      center: [point.longitude, point.latitude], along: Math.min(...group.map(p => p.along_m)),
      endAlong: Math.max(...group.map(p => p.along_m)), source: 'facility_candidate',
      facilityName: point.intersection_name, hasSignal: group.some(p => p.has_signal === 1), candidateCount: group.length };
  });
  return [...tagged, ...facilities].sort((a, b) => a.along - b.along);
}

export function crossingMatch(crossing: RouteCrossing, snapshot?: Snapshot, nearbyLinkCount?: number) {
  const bearing = crossing.intersection ? clockwiseBearing(crossing.coordinates,
    [crossing.intersection.longitude, crossing.intersection.latitude]) : undefined;
  const expected = bearing === undefined ? undefined : directions[Math.round(bearing / 45) % 8];
  const signals = snapshot?.signals.filter(s => directionNames[s.direction] && s.raw_state != null && s.raw_state !== '') ?? [];
  const available = [...new Set(signals.map(s => s.direction))];
  const differences = bearing === undefined ? [] : available.map(direction => {
    const angle = directions.indexOf(direction) * 45;
    const delta = Math.abs(angle - bearing);
    return { direction, angle, difference: Math.min(delta, 360 - delta) };
  }).sort((a, b) => a.difference - b.difference);
  // Equal-angle ties stay unresolved; use a tiny tolerance for coordinate rounding.
  const candidates = differences.filter(item => item.difference - differences[0].difference < 0.001).map(item => item.direction);
  const details = { bearing, expected, available, differences, candidates,
    returned: snapshot?.signals.map(s => s.direction) ?? [],
    facilityCount: crossing.signalFacilityCount ?? (crossing.source !== 'facility_candidate' ? nearbyLinkCount : undefined) };
  const result = (reason: string, direction?: string) => ({ ...details, reason, direction });
  if (!crossing.intersection) return result('교차로 연결 미확인');
  if (!snapshot) return result('API 응답 대기', expected);
  // A single populated API direction needs no geometric disambiguation.
  if (available.length === 1) return result('단일 API 방위 연결', available[0]);
  if (bearing === undefined) return result('시계방향 방위각 계산 불가');
  if (!available.length) return result('신호값 있는 API 방위 없음');
  if (candidates.length > 1) return result(`최소 각도 차이 동일 (${candidates.length}개)`);
  return result('방위각 차이 최소', candidates[0]);
}

export function crossingDirection(crossing: RouteCrossing, snapshot?: Snapshot, nearbyLinkCount?: number) {
  return crossingMatch(crossing, snapshot, nearbyLinkCount).direction;
}

// Group repeated representations of one signal along a single nearby route passage.
// Use the resolved API direction when available: adjacent geometry sectors can map to it.
export function groupSignalCrossings(crossings: RouteCrossing[], responses: Record<string, { data?: Snapshot }> = {}, counts: Record<string, number> = {}): RouteCrossing[] {
  const groups: { direction?: string; items: RouteCrossing[] }[] = [];
  for (const crossing of [...crossings].sort((a, b) => a.along - b.along)) {
    const id = crossing.intersection?.id;
    const direction = id ? crossingDirection(crossing, responses[id]?.data, counts[id]) : undefined;
    const group = id && direction && groups.find(group => group.direction === direction && group.items.every(other =>
      other.intersection?.id === id && other.hasSignal === crossing.hasSignal &&
      Math.max(other.endAlong, crossing.endAlong) - Math.min(other.along, crossing.along) <= 35 &&
      meters(other.center, crossing.center) <= 35));
    if (group) group.items.push(crossing);
    else groups.push({ direction, items: [crossing] });
  }
  return groups.map(({ items }) => ({ ...items[0],
    // Only a single tagged crossing has a usable full extent; facility tangents are not lengths.
    crossingLengthMeters: items.length===1 ? items[0].crossingLengthMeters : undefined,
    endAlong: Math.max(...items.map(item => item.endAlong)),
    candidateCount: items.reduce((sum, item) => sum + (item.candidateCount ?? 1), 0),
  }));
}

// Shared marker/card presentation: retain separate passages in the underlying route.
export function uniqueSignalMarkers(crossings: RouteCrossing[], responses: Record<string, { data?: Snapshot }> = {}, counts: Record<string, number> = {}): RouteCrossing[] {
  const seen = new Set<string>();
  return crossings.filter(crossing => {
    const id = crossing.intersection?.id;
    const direction = id ? crossingDirection(crossing, responses[id]?.data, counts[id]) : undefined;
    if (!id || !direction) return true;
    const key = JSON.stringify([id, direction]);
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}
