import type { RoutePreferences } from './routePreferences';
import type { Place } from './PlaceSearch';
import type { WalkingRoute } from './useWalkingRoute';
import { baseUrl, fetchSignalApi } from './signalApi';
export async function fetchWalkingRoutes(origin: Pick<Place,'longitude'|'latitude'>, destination: Pick<Place,'longitude'|'latitude'>, signal: AbortSignal, preferences?: RoutePreferences, testBlocked = '') {
  if(!baseUrl) throw new Error('경로 서버 주소가 설정되지 않았습니다.');
  const preferenceQuery = preferences ? `&prefer_slope=${preferences.slope}&prefer_crossings=${preferences.crossings}&prefer_turns=${preferences.turns}` : '';
  const result=await fetchSignalApi(`/routes?origin_lon=${origin.longitude}&origin_lat=${origin.latitude}&destination_lon=${destination.longitude}&destination_lat=${destination.latitude}${preferenceQuery}${testBlocked ? '&test_blocked=' + encodeURIComponent(testBlocked) : ''}`,{signal});
  const data=await result.json();
  if(!result.ok) throw new Error(data?.error || '경로를 찾지 못했습니다.');
  if(!data || typeof data!=='object') throw new Error('경로 응답이 올바르지 않습니다.');
  const routes: WalkingRoute[]=data.routes ?? [data];
  if(!Array.isArray(routes) || !routes.length || routes.some(route=>!route || !Array.isArray(route.crosswalks))) throw new Error('서버를 최신 버전으로 다시 시작해 주세요.');
  if(routes.some(route=>!Array.isArray(route.coordinates) || route.coordinates.length<2 || !Number.isFinite(route.distance_m) ||
    route.coordinates.some(p=>!Array.isArray(p)||p.length<2||!Number.isFinite(p[0])||!Number.isFinite(p[1])))) throw new Error('경로 응답이 올바르지 않습니다.');
  return {routes,notes:Array.isArray(data.route_notes)?data.route_notes as string[]:[]};
}
