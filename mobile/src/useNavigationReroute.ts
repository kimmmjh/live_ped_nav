import type { RoutePreferences } from './routePreferences';
import { useCallback, useEffect, useRef, useState } from 'react';
import { fetchWalkingRoutes } from './routesApi';
import { usableFix, type Fix } from './walkingGuidance';
import type { Place } from './PlaceSearch';
import type { WalkingRoute } from './useWalkingRoute';

export function useNavigationReroute(enabled: boolean, destination: Place | null, strategy: string | undefined, onRoute: (route: WalkingRoute) => void, preferences: RoutePreferences, testBlocked = '') {
  const [loading,setLoading]=useState(false), [error,setError]=useState<string|null>(null);
  const controller=useRef<AbortController|null>(null), generation=useRef(0), lastAttempt=useRef(0);
  const [context,setContext]=useState({enabled,destination});
  if(context.enabled!==enabled||context.destination!==destination){
    setContext({enabled,destination});setLoading(false);setError(null);
  }
  useEffect(()=>{
    lastAttempt.current=0;
    return ()=>{
      // Invalidate the latest request, not the generation at effect setup.
      // eslint-disable-next-line react-hooks/exhaustive-deps
      generation.current++;controller.current?.abort();controller.current=null;
    };
  },[enabled,destination]);
  const reroute=useCallback(async (fix: Fix, manual=false)=>{
    if(!enabled || !destination || !usableFix(fix,Date.now()) || controller.current) return;
    if(!manual && Date.now()-lastAttempt.current<30000) return;
    lastAttempt.current=Date.now();
    const request=new AbortController(), current=++generation.current;
    controller.current=request;setLoading(true);setError(null);
    const timeout=setTimeout(()=>request.abort(),30000);
    try {
      const {routes}=await fetchWalkingRoutes(fix,destination,request.signal,preferences,testBlocked);
      if(current!==generation.current) return;
      const route=routes.find(route=>route.strategies?.includes(strategy as NonNullable<WalkingRoute['strategies']>[number])) ?? routes[0];
      onRoute(route);
    } catch(error) {
      if(current===generation.current) setError(request.signal.aborted?'재탐색 시간이 초과됐습니다.':error instanceof Error?error.message:'경로를 다시 찾지 못했습니다.');
    } finally {
      clearTimeout(timeout);
      if(current===generation.current){controller.current=null;setLoading(false);}
    }
  },[enabled,destination,strategy,onRoute,preferences,testBlocked]);
  return {reroute,loading,error};
}
