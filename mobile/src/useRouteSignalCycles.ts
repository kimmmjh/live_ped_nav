import { useState } from 'react';
import { crossingDirection, type RouteCrossing } from './routeCrossings';
import type { CrossingResponse } from './useRouteCrossingSignals';
import { observeCycle, type SignalCycle } from './signalCycles';

// App-lifetime memory: route changes and guidance stop never discard learned cycles.
export function useRouteSignalCycles(session:string,enabled:boolean,crossings:RouteCrossing[],responses:Record<string,CrossingResponse>,counts:Record<string,number>) {
  const countsKey=JSON.stringify(counts);
  const [state,setState]=useState<{session:string;crossings:RouteCrossing[];responses:typeof responses;countsKey:string;enabled:boolean;cycles:Record<string,SignalCycle>}>({session,crossings,responses:{},countsKey:"",enabled,cycles:{}});
  let cycles=state.cycles;
  if(state.session!==session||state.crossings!==crossings||state.responses!==responses||state.countsKey!==countsKey||state.enabled!==enabled){
    const next:Record<string,SignalCycle>={...cycles};
    if(enabled) for(const crossing of crossings) {
      const id=crossing.intersection?.id, response=id?responses[id]:undefined;
      if(!id) continue;
      if(!response?.data||response.error){
        for(const [key,cycle] of Object.entries(cycles)) if(key.startsWith(`${id}:`)) next[key]=cycle;
        continue;
      }
      const direction=crossingDirection(crossing,response.data,counts[id]);
      if(!direction){
        for(const [key,cycle] of Object.entries(cycles)) if(key.startsWith(`${id}:`)) next[key]=cycle;
        continue;
      }
      const key=`${id}:${direction}`;
      if(cycles[key]?.redSeconds && cycles[key]?.greenSeconds && cycles[key]?.phaseStartedAt!==undefined) continue;
      const cycle=observeCycle(cycles[key],response.data,direction,response.at);
      if(cycle) next[key]=cycle;
    }
    cycles=next;
    setState({session,crossings,responses,countsKey,enabled,cycles});
  }
  return cycles;
}
