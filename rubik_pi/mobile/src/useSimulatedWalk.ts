import { useEffect, useRef, useState } from 'react';
import { projectProgress, type Coord, type Fix } from './walkingGuidance';
import { simulationFix, simulationPoint, simulationStep } from './simulatedWalk';

export function useSimulatedWalk(line:Coord[],enabled:boolean,foreground:boolean,placed:{point:Coord;id:number}|null) {
  const [playing,setPlaying]=useState(false),[kmh,setKmh]=useState(4);
  const [samples,setSamples]=useState<Fix[]>([]);
  const [revision,setRevision]=useState(0);
  const [along,setAlong]=useState(0);
  const cursor=useRef({along:0,point:line[0],lastTime:0});
  const source=useRef(line);
  const consumed=useRef<number|null>(null);
  useEffect(()=>{
    if(source.current!==line) {
      cursor.current.along=projectProgress(cursor.current.point,line).along;
      source.current=line;
    }
  },[line]);
  useEffect(()=>{
    if(!enabled||!foreground) return;
    const publish=()=>{
      const now=Date.now(), state=cursor.current;
      if(playing && state.lastTime) {
        const next=simulationStep(line,state.along,kmh,(now-state.lastTime)/1000);
        state.along=next.along;state.point=next.point;
        if(next.finished) setPlaying(false);
      }
      state.lastTime=now;
      const fix=simulationFix(state.point,playing?kmh:0,now);
      setSamples(old=>[...old.filter(p=>now-p.timestamp<=65000),fix].slice(-70));
      setAlong(state.along);
    };
    cursor.current.lastTime=0;
    const initial=setTimeout(publish,0),timer=setInterval(publish,1000);
    return ()=>{clearTimeout(initial);clearInterval(timer);cursor.current.lastTime=0;};
  },[enabled,foreground,line,playing,kmh]);
  useEffect(()=>{
    if(!enabled||!placed||consumed.current===placed.id) return;
    consumed.current=placed.id;
    cursor.current={along:projectProgress(placed.point,line).along,point:placed.point,lastTime:0};
  },[placed,enabled,line]);
  const jump=(distance:number)=>{
    const total=projectProgress(line[0],line).total;
    const next=Math.max(0,Math.min(total,distance));
    cursor.current={along:next,point:simulationPoint(line,next),lastTime:0};
    setRevision(value=>value+1);
    setAlong(next);setSamples([simulationFix(cursor.current.point,playing?kmh:0,Date.now())]);
  };
  return {samples,along,revision,playing,setPlaying,kmh,setKmh,jump};
}
