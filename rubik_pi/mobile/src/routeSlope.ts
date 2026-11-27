import type { Coord } from './walkingGuidance';
export type RouteElevation = {
  status: 'ready' | 'unavailable'; reason?: string; source: string; estimated?: boolean;
  ascent_m?: number; descent_m?: number;
  samples?: { distance_m: number; elevation_m: number }[];
  segments?: { grade_percent: number; coordinates: Coord[] }[];
};
export function slopeColor(grade: number) {
  if (!Number.isFinite(grade)) return '#94a3b8';
  if (grade <= -8) return '#2563eb';
  if (grade < -2) return '#06b6d4';
  if (grade <= 2) return '#22a06b';
  if (grade < 8) return '#f59e0b';
  return '#e24b40';
}
// Merge adjacent equal-color geometry without cutting across bends in the route.
export function slopeOverlays(elevation?: RouteElevation) {
  const groups: { color: string; coords: { longitude: number; latitude: number }[] }[] = [];
  if (elevation?.status !== 'ready') return groups;
  for (const segment of elevation.segments ?? []) {
    if (segment.coordinates.length < 2) continue;
    const color = slopeColor(segment.grade_percent);
    const coords = segment.coordinates.map(([longitude, latitude]) => ({longitude, latitude}));
    const last = groups.at(-1);
    const end = last?.coords.at(-1);
    if (last && last.color === color && end && Math.abs(end.longitude - coords[0].longitude) < 1e-8 && Math.abs(end.latitude - coords[0].latitude) < 1e-8) {
      last.coords.push(...coords.slice(1));
    } else groups.push({color, coords});
  }
  return groups;
}
function profileScale(elevation: RouteElevation, width: number, height: number) {
  const samples = elevation.samples ?? [];
  if (elevation.status !== 'ready' || samples.length < 2 || width <= 0) return undefined;
  const elevations = samples.map(sample => sample.elevation_m);
  const low = Math.min(...elevations), high = Math.max(...elevations);
  const range = Math.max(10, high - low);
  const scaleFloor = (low + high - range) / 2;
  const total = samples.at(-1)!.distance_m;
  if (total <= 0) return undefined;
  // Reserve room above the curve for the small signal icon without growing the card.
  const relativeHeight = (h: number) => (h - scaleFloor) / range;
  const y = (h: number) => 16 + (height - 20) * (1 - relativeHeight(h));
  return { samples, total, y, relativeHeight };
}

const lowElevationColor = [37, 99, 235];
const highElevationColor = [180, 53, 62];

function elevationColor(relativeHeight: number) {
  const rgb = lowElevationColor.map((low, i) => Math.round(low + (highElevationColor[i] - low) * relativeHeight));
  return `rgb(${rgb.join(', ')})`;
}
export function profilePoint(elevation: RouteElevation, distance: number, width: number, height: number) {
  const scale = profileScale(elevation, width, height);
  if (!scale || !Number.isFinite(distance)) return undefined;
  const {samples, total, y} = scale;
  const along = Math.max(0, Math.min(total, distance));
  for (let i = 1; i < samples.length; i++) {
    if (along > samples[i].distance_m) continue;
    const previous = samples[i-1], next = samples[i];
    const span = next.distance_m - previous.distance_m;
    const t = span > 0 ? (along - previous.distance_m) / span : 0;
    return {x: along / total * width, y: y(previous.elevation_m + (next.elevation_m - previous.elevation_m) * t)};
  }
  return undefined;
}
export function profileLines(elevation: RouteElevation, width: number, height: number) {
  const scale = profileScale(elevation, width, height);
  if (!scale) return [];
  const {samples, total, y, relativeHeight} = scale;
  return samples.slice(1).map((sample, i) => {
    const previous = samples[i];
    const x1 = previous.distance_m / total * width, x2 = sample.distance_m / total * width;
    const y1 = y(previous.elevation_m), y2 = y(sample.elevation_m);
    return { x: (x1 + x2) / 2, y: (y1 + y2) / 2, length: Math.hypot(x2 - x1, y2 - y1),
      angle: Math.atan2(y2 - y1, x2 - x1),
      startColor: elevationColor(relativeHeight(previous.elevation_m)),
      endColor: elevationColor(relativeHeight(sample.elevation_m)),
    };
  });
}
