import catalog from "../assets/intersections.json";
import type { Region } from "./walkNetwork";

export type Intersection = { id: string; name: string; latitude: number; longitude: number };

export function visibleIntersections(region: Region) {
  if (Math.max(region.latitudeDelta, region.longitudeDelta) > 0.03) {
    return { locations: [] as Intersection[], dense: false };
  }
  const locations = catalog.locations.filter(point =>
    Math.abs(point.latitude - region.latitude) <= region.latitudeDelta / 2 &&
    Math.abs(point.longitude - region.longitude) <= region.longitudeDelta / 2);
  return { locations: locations.length > 100 ? [] : locations, dense: locations.length > 100 };
}

export const allIntersections: Intersection[] = catalog.locations;
