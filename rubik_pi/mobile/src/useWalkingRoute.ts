import { baseUrl, fetchSignalApi } from './signalApi';
import { useEffect, useState } from "react";
import type { Place } from "./PlaceSearch";
import type { RouteElevation } from './routeSlope';

export type WalkingRoute = {
  elevation?: RouteElevation;
  crosswalk_candidates?: { id: string; intersection_name: string; has_signal: number; longitude: number; latitude: number;
    tgis_intersection_id: string; signal_facility_count?: number; road_id: number; distance_m: number; along_m: number; status: 'unverified' }[];
  crosswalks: [number, number][][];
  distance_m: number;
  coordinates: [number, number][];
  snapped_origin: { distance_m: number };
  snapped_destination: { distance_m: number };
};

export function useWalkingRoute(origin: Place | null, destination: Place | null) {
  const [attempt, setAttempt] = useState(0);
  const key = origin && destination
    ? `${origin.longitude},${origin.latitude},${destination.longitude},${destination.latitude},${attempt}` : "";
  const [response, setResponse] = useState<{ key: string; routes?: WalkingRoute[]; error?: string } | null>(null);
  useEffect(() => {
    if (!key) return;
    const controller = new AbortController();
    let active = true;
    const timeout = setTimeout(() => controller.abort(), 30000);
    async function load() {
      try {
        if (!baseUrl) throw new Error("경로 서버 주소가 설정되지 않았습니다.");
        const [lon1, lat1, lon2, lat2] = key.split(",");
        const result = await fetchSignalApi(`/routes?origin_lon=${lon1}&origin_lat=${lat1}&destination_lon=${lon2}&destination_lat=${lat2}`, { signal: controller.signal });
        const data = await result.json();
        if (!result.ok) throw new Error(data.error || "경로를 찾지 못했습니다.");
        const routes: WalkingRoute[] = data.routes ?? [data];
        if (!routes.length || routes.some(route => !Array.isArray(route.crosswalks))) throw new Error("서버를 최신 버전으로 다시 시작해 주세요.");
        if (!Array.isArray(data.coordinates) || data.coordinates.length < 2 || !Number.isFinite(data.distance_m)) {
          throw new Error("경로 응답이 올바르지 않습니다.");
        }
        if (active) setResponse({ key, routes });
      } catch (error) {
        if (active) setResponse({ key, error: controller.signal.aborted ? "경로 요청 시간이 초과됐습니다." :
          error instanceof Error ? error.message : "경로 서버에 연결하지 못했습니다." });
      } finally { clearTimeout(timeout); }
    }
    void load();
    return () => { active = false; clearTimeout(timeout); controller.abort(); };
  }, [key]);
  const current = key && response?.key === key ? response : null;
  return { routes: current?.routes, requestKey: key, error: current?.error, loading: !!key && !current,
    retry: () => setAttempt(value => value + 1) };
}
