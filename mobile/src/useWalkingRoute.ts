import type { RoutePreferences } from './routePreferences';
import { useEffect, useState } from "react";
import { fetchWalkingRoutes } from "./routesApi";
import type { Place } from "./PlaceSearch";

import type { RouteElevation } from "./routeSlope";

export type WalkingRoute = {
  links?: {id:number;from_fraction:number;to_fraction:number;crswk:number}[];
  recommended?: boolean;
  strategies?: ("distance" | "turns" | "crossings" | "gentle" | "recommended")[];
  strategy_labels?: string[];
  elevation?: RouteElevation;
  crosswalk_candidates?: { id: string; intersection_name: string; has_signal: number; longitude: number; latitude: number;
    tgis_intersection_id: string; signal_facility_count?: number; road_id: number; crossing_start_m?: number; crossing_length_m?: number; edge_point?: [number, number]; distance_m: number; along_m: number; status: 'unverified' }[];
  crosswalks: [number, number][][];
  distance_m: number;
  coordinates: [number, number][];
  snapped_origin: { distance_m: number };
  snapped_destination: { distance_m: number };
};


export function useWalkingRoute(origin: Place | null, destination: Place | null, preferences: RoutePreferences, testBlocked = '') {
  const [attempt, setAttempt] = useState(0);
  const key = origin && destination
    ? `${origin.longitude},${origin.latitude},${destination.longitude},${destination.latitude},${attempt},${preferences.slope},${preferences.crossings},${preferences.turns}:${testBlocked}` : "";
  const [response, setResponse] = useState<{ key: string; routes?: WalkingRoute[]; notes?: string[]; error?: string } | null>(null);
  useEffect(() => {
    if (!key) return;
    const controller = new AbortController();
    let active = true;
    const timeout = setTimeout(() => controller.abort(), 30000);
    async function load() {
      try {
        const fields = key.split(":")[0].split(",");
        const [longitude, latitude, destinationLongitude, destinationLatitude] = fields.slice(0,4).map(Number);
        const requestPreferences = { slope: fields[5], crossings: fields[6], turns: fields[7] } as RoutePreferences;
        const data = await fetchWalkingRoutes({longitude,latitude}, {longitude:destinationLongitude,latitude:destinationLatitude}, controller.signal, requestPreferences, testBlocked);
        if (active) setResponse({ key, routes:data.routes, notes:data.notes });
      } catch (error) {
        if (active) setResponse({ key, error: controller.signal.aborted ? "경로 요청 시간이 초과됐습니다." :
          error instanceof Error ? error.message : "경로 서버에 연결하지 못했습니다." });
      } finally { clearTimeout(timeout); }
    }
    void load();
    return () => { active = false; clearTimeout(timeout); controller.abort(); };
  }, [key, testBlocked]);
  const current = key && response?.key === key ? response : null;
  return { routes: current?.routes, notes: current?.notes, requestKey: key, error: current?.error, loading: !!key && !current,
    retry: () => setAttempt(value => value + 1) };
}
