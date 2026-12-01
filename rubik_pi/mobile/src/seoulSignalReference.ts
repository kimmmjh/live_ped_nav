import source from '../assets/seoulSignalReference.json';
import type { Intersection } from './intersections';
import { timedSignal, type Snapshot } from './signalTiming';
import { projectProgress, type Coord } from './walkingGuidance';

export type SignalFace = [longitude: number, latitude: number, bearing: number];
export const facilityPassToleranceMeters = 5;
type FacilityReference = {
  center: Coord;
  faces: [SignalFace, SignalFace];
  signal?: [intersectionId: string, direction: string];
};
type IntersectionPlan = {
  name: string;
  collected: string;
  week: string[];
  schedules: Record<string, [minuteOfDay: number, cycleSeconds: number][]>;
};
type Observation = {
  startKst: string;
  events: [elapsedSeconds: number, directions: string[]][];
};

const facilities = source.facilities as unknown as Record<string, FacilityReference>;
const plans = source.plans as unknown as Record<string, IntersectionPlan>;
const planSiteByIntersection = source.planSiteByIntersection as Record<string, string>;
const planSiteByLegacyGroup = source.planSiteByLegacyGroup as Record<string, string>;
const observations = source.observations as unknown as Record<string, Observation[]>;

export function crosswalkAxis(center: Coord, [first, second]: [SignalFace, SignalFace]) {
  const axis: [Coord, Coord] = [[first[0], first[1]], [second[0], second[1]]];
  const passage = projectProgress(center, axis);
  return passage.gap <= facilityPassToleranceMeters && passage.along > 0 && passage.along < passage.total
    ? axis : undefined;
}

export function crosswalkAxesAgree([from, to]: [Coord, Coord], [first, second]: [Coord, Coord]) {
  const scale = Math.cos(from[1] * Math.PI / 180);
  const dx = (to[0] - from[0]) * scale, dy = to[1] - from[1];
  const east = (second[0] - first[0]) * scale, north = second[1] - first[1];
  const length = Math.hypot(dx, dy) * Math.hypot(east, north);
  return length > 0 && Math.abs(dx * east + dy * north) / length >= Math.cos(35 * Math.PI / 180);
}

export type MappedCrosswalk = { id: string; direction: string; center: Coord; axis: [Coord, Coord] };
const crosswalksByIntersection = new Map<string, MappedCrosswalk[]>();
for (const [id, facility] of Object.entries(facilities)) {
  if (!facility.signal) continue;
  const [intersectionId, direction] = facility.signal;
  const axis = crosswalkAxis(facility.center, facility.faces);
  if (!axis) continue;
  const group = crosswalksByIntersection.get(intersectionId) ?? [];
  group.push({ id, direction, center: facility.center, axis });
  crosswalksByIntersection.set(intersectionId, group);
}

export function intersectionCrosswalks(intersectionId: string): readonly MappedCrosswalk[] {
  return crosswalksByIntersection.get(intersectionId) ?? [];
}

export function intersectionCrosswalkSignals(intersectionId: string, snapshot?: Snapshot, elapsed = 0) {
  const live = snapshot?.id === intersectionId && snapshot.mock === false ? snapshot : undefined;
  return intersectionCrosswalks(intersectionId).map(crosswalk => ({
    ...crosswalk,
    status: timedSignal(live, crosswalk.direction, elapsed)?.status ?? ('unknown' as const),
  }));
}

export function facilityReference(id: string) {
  return Object.hasOwn(facilities, id) ? facilities[id] : undefined;
}

export function intersectionReference(tgisSite?: string, intersection?: Intersection) {
  // Police, T-GIS, and the route DB group IDs have different namespaces.
  const byIntersection = intersection && planSiteByIntersection[intersection.id];
  const byGroup = tgisSite && (Object.hasOwn(plans, tgisSite) ? tgisSite : planSiteByLegacyGroup[tgisSite]);
  if (byGroup && byIntersection && byGroup !== byIntersection) return null;
  const site = byGroup || (!tgisSite ? byIntersection : undefined);
  return site && Object.hasOwn(plans, site) ? { plan: plans[site], observations: observations[site] ?? [] } : null;
}

