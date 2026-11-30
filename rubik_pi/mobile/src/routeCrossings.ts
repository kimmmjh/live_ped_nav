import type { Intersection } from './intersections';
import { crosswalkAxesAgree, crosswalkAxis, facilityPassToleranceMeters, facilityReference, type SignalFace } from './seoulSignalReference';
import type { Snapshot } from './signalTiming';
import type { WalkingRoute } from './useWalkingRoute';
import { meters, projectProgress, type Coord } from './walkingGuidance';

export type RouteCrossing = {
  key: string; coordinates: Coord[]; center: Coord; along: number; endAlong: number;
  crossingLengthMeters?: number;
  facilityId?: string; facilityName?: string; hasSignal?: boolean; signalFacilityCount?: number;
  tgisSite?: string; faces?: [SignalFace, SignalFace];
  intersection?: Intersection; direction?: string;
};

// The route must pass the facility on both sides and follow its physical axis.
function routeTangent(line: Coord[], at: number): [Coord, Coord] {
  const pointAt = (position: number): Coord => {
    let walked = 0;
    for (let i = 1; i < line.length; i++) {
      const length = meters(line[i - 1], line[i]);
      if (length > 0 && walked + length >= position) {
        const t = Math.max(0, (position - walked) / length);
        return [line[i - 1][0] + t * (line[i][0] - line[i - 1][0]), line[i - 1][1] + t * (line[i][1] - line[i - 1][1])];
      }
      walked += length;
    }
    return line.at(-1)!;
  };
  return [pointAt(Math.max(0, at - 3)), pointAt(at + 3)];
}

export function routeCrossings(route: WalkingRoute | undefined, catalog: Intersection[]): RouteCrossing[] {
  if (!route || route.coordinates.length < 2) return [];
  const intersections = new Map(catalog.map(point => [point.id, point]));
  const facilities = new Map<string, RouteCrossing>();
  for (const candidate of route.crosswalk_candidates ?? []) {
    const center: Coord = [candidate.longitude, candidate.latitude];
    // A crossing-link candidate may sit beside the link; the route passes its projection.
    const passage: Coord = candidate.edge_point ?? center;
    const { gap, along, total } = projectProgress(passage, route.coordinates);
    if (gap > facilityPassToleranceMeters) continue;

    const reference = facilityReference(candidate.id);
    const axis = reference && crosswalkAxis(center, reference.faces);
    const tangent = routeTangent(route.coordinates, along);
    const fraction = candidate.fraction;
    const onLink = fraction !== undefined && route.links?.some(link => link.id === candidate.road_id
      && fraction >= Math.min(link.from_fraction, link.to_fraction)
      && fraction <= Math.max(link.from_fraction, link.to_fraction));
    const matchesSegment = candidate.has_signal === 1 && reference && onLink
      && (candidate.edge_point !== undefined || candidate.distance_m <= facilityPassToleranceMeters)
      && meters(center, reference.center) <= facilityPassToleranceMeters
      && along >= 3 && total - along >= 3 && axis && crosswalkAxesAgree(tangent, axis);
    const assignment = matchesSegment ? reference.signal : undefined;
    const intersection = assignment && intersections.get(assignment[0]);

    facilities.set(candidate.id, {
      key: `facility-${candidate.id}`, coordinates: tangent, center, along, endAlong: along,
      facilityId: candidate.id, facilityName: candidate.intersection_name, hasSignal: candidate.has_signal === 1,
      signalFacilityCount: candidate.signal_facility_count, tgisSite: candidate.tgis_intersection_id,
      faces: matchesSegment ? reference.faces : undefined,
      intersection, direction: intersection ? assignment?.[1] : undefined,
    });
  }
  return [...facilities.values()].sort((a, b) => a.along - b.along);
}

export function crossingMatch(crossing: RouteCrossing, snapshot?: Snapshot, nearbyLinkCount?: number) {
  const expected = crossing.direction;
  const details = { expected, returned: snapshot?.signals.map(s => s.direction) ?? [],
    facilityCount: crossing.signalFacilityCount ?? nearbyLinkCount };
  const result = (reason: string, direction?: string) => ({ ...details, reason, direction });
  if (!crossing.intersection || !expected) return result('시설 방향 배정 미확인');
  if (!snapshot) return result('API 응답 대기', expected);
  const matches = snapshot.signals.filter(s => s.direction === expected);
  if (snapshot.id !== crossing.intersection.id || matches.length !== 1 || !matches[0].raw_state) {
    return result('해당 방위 보행 신호 미제공');
  }
  return result('시설 ID·API 방위 일치', expected);
}

export function crossingDirection(crossing: RouteCrossing, snapshot?: Snapshot, nearbyLinkCount?: number) {
  return crossingMatch(crossing, snapshot, nearbyLinkCount).direction;
}
