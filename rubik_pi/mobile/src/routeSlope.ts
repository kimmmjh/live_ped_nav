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
// Fixed anchors let the same grade have the same color on every route.
const gradeColors = [
  { grade: -15, rgb: [126, 49, 181] },
  { grade: -6, rgb: [35, 101, 217] },
  { grade: 0, rgb: [25, 137, 67] },
  { grade: 6, rgb: [225, 114, 14] },
  { grade: 15, rgb: [209, 44, 55] },
] as const;
export const minProfileGrade = gradeColors[0].grade;
export const maxProfileGrade = gradeColors[gradeColors.length - 1].grade;

const cssColor = (rgb: readonly number[]) => `rgb(${rgb.join(', ')})`;
export const profileGradeLegend = gradeColors.map(({ grade, rgb }) => ({
  offset: (grade - minProfileGrade) / (maxProfileGrade - minProfileGrade),
  color: cssColor(rgb),
}));

function gradeColor(grade: number) {
  for (let i = 1; i < gradeColors.length; i++) {
    const low = gradeColors[i - 1], high = gradeColors[i];
    if (grade > high.grade) continue;
    const ratio = (grade - low.grade) / (high.grade - low.grade);
    return cssColor(low.rgb.map((channel, j) => Math.round(channel + (high.rgb[j] - channel) * ratio)));
  }
  return cssColor(gradeColors[gradeColors.length - 1].rgb);
}

function intermediateStops(fromGrade: number, toGrade: number, fromOffset: number, toOffset: number) {
  return gradeColors.filter(({ grade }) => grade > Math.min(fromGrade, toGrade) && grade < Math.max(fromGrade, toGrade))
    .map(({ grade, rgb }) => ({ color: cssColor(rgb), offset: fromOffset + (toOffset - fromOffset) * (grade - fromGrade) / (toGrade - fromGrade) }))
    .sort((a, b) => a.offset - b.offset);
}

export function profileDrawing(elevation: RouteElevation, width: number, height: number) {
  const samples = elevation.samples ?? [];
  const inset = 2;
  if (elevation.status !== 'ready' || samples.length < 2 || width <= 2 * inset || height <= 10) return undefined;
  if (samples.some((sample, i) => !Number.isFinite(sample.elevation_m) || !Number.isFinite(sample.distance_m)
    || (i > 0 && sample.distance_m <= samples[i - 1].distance_m))) return undefined;

  const start = samples[0].distance_m;
  const distanceSpan = samples[samples.length - 1].distance_m - start;
  const progress = (distance: number) => Math.max(0, Math.min(1, (distance - start) / distanceSpan));
  const xAt = (distance: number) => inset + progress(distance) * (width - 2 * inset);
  const elevations = samples.map(sample => sample.elevation_m);
  const low = Math.min(...elevations), high = Math.max(...elevations);
  const range = Math.max(10, high - low);
  const floor = (low + high - range) / 2;
  const y = (elevationMeters: number) => 4 + (height - 10) * (1 - (elevationMeters - floor) / range);
  const path = samples.map((sample, i) => `${i === 0 ? 'M' : 'L'}${xAt(sample.distance_m)} ${y(sample.elevation_m)}`).join(' ');
  const baseline = height - 2;
  const area = `${path} L${width - inset} ${baseline} L${inset} ${baseline} Z`;
  const grades = samples.slice(1).map((sample, i) => {
    const previous = samples[i];
    const span = sample.distance_m - previous.distance_m;
    const reported = elevation.segments?.[i]?.grade_percent;
    const grade = typeof reported === 'number' && Number.isFinite(reported) ? reported
      : (sample.elevation_m - previous.elevation_m) / span * 100;
    return Math.max(minProfileGrade, Math.min(maxProfileGrade, grade));
  });
  const stops = [{ offset: 0, color: gradeColor(grades[0]) }];
  grades.forEach((grade, i) => {
    const left = progress(samples[i].distance_m);
    const right = progress(samples[i + 1].distance_m);
    const middle = (left + right) / 2;
    // Keep the interval grade at the center and interpolate through each shared boundary.
    const leftGrade = ((grades[i - 1] ?? grade) + grade) / 2;
    const rightGrade = (grade + (grades[i + 1] ?? grade)) / 2;
    stops.push(...intermediateStops(leftGrade, grade, left, middle), { offset: middle, color: gradeColor(grade) },
      ...intermediateStops(grade, rightGrade, middle, right), { offset: right, color: gradeColor(rightGrade) });
  });
  return { inset, path, area, baseline, stops, xAt };
}
