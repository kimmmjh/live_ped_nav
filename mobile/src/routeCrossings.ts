import type { Intersection } from './intersections';
import type { Snapshot } from './signalTiming';
import type { WalkingRoute } from './useWalkingRoute';
import { meters, projectProgress, type Coord } from './walkingGuidance';

export const directionNames: Record<string, string> = { nt: '북', ne: '북동', et: '동', se: '남동', st: '남', sw: '남서', wt: '서', nw: '북서' };
const directions = Object.keys(directionNames);
export type RouteCrossing = {
  key: string; coordinates: Coord[]; center: Coord; along: number; endAlong: number;
  intersection?: Intersection; direction?: string;
};

// Hypothesis: orient the crossing tangent clockwise around the intersection.
// Reversing the walking route must not reverse the chosen signal direction.
export function clockwiseDirection(line: Coord[], center: Coord): string | undefined {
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
  const bearing = (Math.atan2(dx, dy) * 180 / Math.PI + 360) % 360;
  return directions[Math.round(bearing / 45) % 8];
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
  return lines.map((line, index) => {
    const a = line[0], b = line.at(-1)!;
    const center: Coord = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
    const candidates = catalog.map(point => ({ point, distance: meters(center, [point.longitude, point.latitude]) }))
      .filter(item => item.distance <= 70).sort((x, y) => x.distance - y.distance);
    // Do not guess between almost equally close intersection centers.
    const intersection = candidates[0] && (!candidates[1] || candidates[1].distance - candidates[0].distance >= 10)
      ? candidates[0].point : undefined;
    return { key: `crossing-${index}`, coordinates: line, center,
      along: projectProgress(a, route.coordinates).along, endAlong: projectProgress(b, route.coordinates).along, intersection,
      direction: intersection ? clockwiseDirection(line, [intersection.longitude, intersection.latitude]) : undefined };
  });
}

export function crossingDirection(crossing: RouteCrossing, snapshot?: Snapshot, nearbyLinkCount?: number) {
  if (!snapshot) return crossing.direction;
  const signals = snapshot.signals.filter(s => directionNames[s.direction] && s.raw_state != null && s.raw_state !== '');
  // Conservative single-crossing candidate: only one tagged link nearby AND one API direction.
  if (nearbyLinkCount === 1 && signals.length === 1) return signals[0].direction;
  return snapshot.signals.some(s => s.direction === crossing.direction) ? crossing.direction : undefined;
}
