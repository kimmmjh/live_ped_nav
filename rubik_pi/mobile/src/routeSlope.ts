export type RouteElevation = {
  status: 'ready' | 'unavailable';
  ascent_m?: number;
  descent_m?: number;
  samples?: { distance_m: number; elevation_m: number }[];
  segments?: { grade_percent: number }[];
};

function slopeColor(grade: number) {
  if (!Number.isFinite(grade)) return '#94a3b8';
  if (grade <= -8) return '#2563eb';
  if (grade < -2) return '#06b6d4';
  if (grade <= 2) return '#22a06b';
  if (grade < 8) return '#f59e0b';
  return '#e24b40';
}

export function profileLines(elevation: RouteElevation, width: number, height: number) {
  const samples = elevation.samples ?? [];
  const total = samples.at(-1)?.distance_m ?? 0;
  if (elevation.status !== 'ready' || samples.length < 2 || total <= 0 || width <= 0) return [];

  const elevations = samples.map(sample => sample.elevation_m);
  const low = Math.min(...elevations);
  const high = Math.max(...elevations);
  const range = Math.max(10, high - low);
  const bottom = (low + high - range) / 2;
  const y = (value: number) => 4 + (height - 8) * (1 - (value - bottom) / range);

  return samples.slice(1).map((sample, index) => {
    const previous = samples[index];
    const x1 = previous.distance_m / total * width;
    const x2 = sample.distance_m / total * width;
    const y1 = y(previous.elevation_m);
    const y2 = y(sample.elevation_m);
    const grade = elevation.segments?.[index]?.grade_percent ??
      (sample.elevation_m - previous.elevation_m) / (sample.distance_m - previous.distance_m) * 100;
    return {
      x: (x1 + x2) / 2,
      y: (y1 + y2) / 2,
      length: Math.hypot(x2 - x1, y2 - y1),
      angle: Math.atan2(y2 - y1, x2 - x1),
      color: slopeColor(grade),
    };
  });
}
