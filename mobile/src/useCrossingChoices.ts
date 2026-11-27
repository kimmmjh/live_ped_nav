import { useEffect, useState } from 'react';
import type { WalkingRoute } from './useWalkingRoute';
import type { CrossingChoice } from './crossingChoices';
const baseUrl=process.env.EXPO_PUBLIC_SIGNAL_API_URL?.replace(/\/$/,'');
export function useCrossingChoices(route:WalkingRoute|undefined) {
  const [result,setResult]=useState<{route:WalkingRoute;choices:CrossingChoice[];error?:string}|null>(null);
  useEffect(()=>{
    if(!route?.links?.length||!baseUrl) return;
    const controller=new AbortController();let active=true;
    const timeout=setTimeout(()=>controller.abort(),20000);
    async function load(){
      try {
        const response=await fetch(`${baseUrl}/crossing-options`,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({links:route!.links}),signal:controller.signal});
        const data=await response.json();
        if(!response.ok||!Array.isArray(data.choices)) throw new Error(data.error||'횡단 순서 비교 실패');
        if(active) setResult({route:route!,choices:data.choices});
      }catch(error){if(active) setResult({route:route!,choices:[],error:error instanceof Error?error.message:'횡단 순서 비교 실패'});}
      finally{clearTimeout(timeout);}
    }
    void load();return()=>{active=false;controller.abort();clearTimeout(timeout);};
  },[route]);
  return result?.route===route?result:null;
}
