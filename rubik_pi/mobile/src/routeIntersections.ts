// Nearby intersection centers, not a verified crossing-to-signal-direction mapping.
type Point = { id: string; latitude: number; longitude: number };
type Coord = [number, number];
export function nearbyRouteIntersections<T extends Point>(coordinates: Coord[], catalog: T[]): T[] {
  const xScale = 111320 * Math.cos(37.57 * Math.PI / 180), yScale = 111320;
  const radius = 70;
  return catalog.filter(point => {
    for (let i = 1; i < coordinates.length; i++) {
      const a = coordinates[i - 1], b = coordinates[i];
      // Skip distant segments before computing the projection.
      if (point.longitude < Math.min(a[0], b[0]) - radius / xScale ||
          point.longitude > Math.max(a[0], b[0]) + radius / xScale ||
          point.latitude < Math.min(a[1], b[1]) - radius / yScale ||
          point.latitude > Math.max(a[1], b[1]) + radius / yScale) continue;
      const dx = (b[0] - a[0]) * xScale, dy = (b[1] - a[1]) * yScale;
      const px = (point.longitude - a[0]) * xScale, py = (point.latitude - a[1]) * yScale;
      const square = dx * dx + dy * dy;
      const t = square ? Math.max(0, Math.min(1, (px * dx + py * dy) / square)) : 0;
      if (Math.hypot(px - t * dx, py - t * dy) <= radius) return true;
    }
    return false;
  });
}

export function mergeIntersectionMarkers<T extends Point>(showAll: boolean, visible: T[], route: T[]): T[] {
  return [...new Map([...(showAll ? visible : []), ...route].map(point => [point.id, point])).values()];
}
