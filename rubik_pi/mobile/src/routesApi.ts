import type { Place } from './PlaceSearch';
import type { RoutePreferences } from './routePreferences';
import type { WalkingRoute } from './useWalkingRoute';
import { fetchSignalApi } from './signalApi';
import { readRouteWalkability } from './walkability';

const isCoordinate = (value: unknown) => Array.isArray(value) && value.length >= 2
  && Number.isFinite(value[0]) && Number.isFinite(value[1]);

export function isWalkingRoute(value: unknown): value is WalkingRoute {
  if (!value || typeof value !== 'object') return false;
  const route = value as WalkingRoute;
  return Number.isFinite(route.distance_m) && Array.isArray(route.coordinates)
    && route.coordinates.length >= 2 && route.coordinates.every(isCoordinate)
    && Array.isArray(route.crosswalks)
    && route.crosswalks.every(line => Array.isArray(line) && line.every(isCoordinate));
}

export async function fetchWalkingRoutes(
  origin: Pick<Place, 'longitude' | 'latitude'>,
  destination: Pick<Place, 'longitude' | 'latitude'>,
  signal: AbortSignal,
  preferences: RoutePreferences,
) {
  const query = new URLSearchParams({
    origin_lon: String(origin.longitude),
    origin_lat: String(origin.latitude),
    destination_lon: String(destination.longitude),
    destination_lat: String(destination.latitude),
    prefer_slope: preferences.slope,
    prefer_crossings: preferences.crossings,
    prefer_turns: preferences.turns,
  });
  const response = await fetchSignalApi('/routes?' + query.toString(), { signal });
  const data = await response.json().catch(() => null);
  if (!response.ok) throw new Error(data?.error || '도보 경로를 찾지 못했습니다.');
  const routes = data?.routes ?? [data];
  if (!Array.isArray(routes) || !routes.length || !routes.every(isWalkingRoute)) {
    throw new Error('서버에서 올바른 도보 경로를 받지 못했습니다.');
  }
  const notes = Array.isArray(data?.route_notes)
    ? data.route_notes.filter((note: unknown): note is string => typeof note === 'string') : [];
  return { routes: (routes as WalkingRoute[]).map(route => ({
    ...route, walkability: readRouteWalkability(route.walkability, route.links),
  })), notes: notes as string[] };
}
