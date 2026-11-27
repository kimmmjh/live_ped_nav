import type { WalkingRoute } from './useWalkingRoute';
import type { Intersection } from './intersections';
import { crossingDirection, groupSignalCrossings, routeCrossings } from './routeCrossings';
import { cycleSignal, type SignalCycle } from './signalCycles';
import { meters } from './walkingGuidance';
import type { CrossingResponse } from './useRouteCrossingSignals';
export type CrossingChoice={id:string;name:string;start_m:number;end_m:number;options:[WalkingRoute,WalkingRoute];alternative:WalkingRoute};
export function choiceCrossings(choice:CrossingChoice,catalog:Intersection[]) {
  return choice.options.map((route,index)=>routeCrossings(route,catalog).filter(c=>c.hasSignal===true).map(c=>({...c,key:`choice-${choice.id}-${index}-${c.key}`})));
}
export function compareCrossingChoice(choice:CrossingChoice,catalog:Intersection[],responses:Record<string,CrossingResponse>,counts:Record<string,number>,cycles:Record<string,SignalCycle>,along:number,speed:number|null,now:number) {
  if(speed===null||speed<0.3||speed>4||along>choice.start_m+2) return null;
  const options=choiceCrossings(choice,catalog).map(cs=>groupSignalCrossings(cs,responses,counts));
  if(options.some(cs=>cs.length!==2)) return null;
  const ids=new Set(options.flat().map(c=>c.intersection?.id));
  if(ids.size!==1||ids.has(undefined)) return null;
  const directions=options.map(cs=>cs.map(c=>crossingDirection(c,responses[c.intersection!.id]?.data,counts[c.intersection!.id])));
  if(directions.flat().some(d=>!d)||new Set(directions.flat()).size!==4) return null;
  const scores=options.map((cs,index)=>{
    let elapsed=Math.max(0,choice.start_m-along)/speed,walked=0;
    for(let i=0;i<cs.length;i++) {
      const c=cs[i],cycle=cycles[`${c.intersection!.id}:${directions[index][i]}`];
      elapsed+=Math.max(0,c.along-walked)/speed;
      const signal=cycleSignal(cycle,now+elapsed*1000);
      const length=c.coordinates.slice(1).reduce((sum,p,j)=>sum+meters(c.coordinates[j],p),0);
      const crossingSeconds=Math.max(3,length/speed)+2;
      if(!signal||!cycle.greenSeconds||cycle.greenSeconds<crossingSeconds) return null;
      // Include time to finish crossing rather than counting a nearly ended green as available.
      elapsed+=signal.status==='red'?signal.remaining:signal.remaining<crossingSeconds?signal.remaining+cycle.redSeconds!:0;
      // Crossing movement is already part of the route length; do not add it twice.
      elapsed+=Math.max(0,(c.endAlong-c.along)/speed);
      walked=c.endAlong;
    }
    elapsed+=Math.max(0,choice.options[index].distance_m-walked)/speed;
    return elapsed;
  });
  if(scores.some(s=>s===null)) return null;
  return {seconds:scores as number[],directions:directions as string[][],best:scores[1]!+3<scores[0]!?1:0};
}
