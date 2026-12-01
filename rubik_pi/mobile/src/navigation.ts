import { meters, projectProgress, type Coord, type Fix } from './walkingGuidance';
export type Maneuver = { along: number; kind: 'left' | 'right' | 'uturn' | 'arrival'; label: string; icon: string };
export function routeLengths(line: Coord[]) {
  const lengths:number[]=[];
  for(let i=0;i<line.length;i++) lengths.push(i?lengths[i-1]+meters(line[i-1],line[i]):0);
  return lengths;
}
export function pointAt(line: Coord[], lengths: number[], at: number): Coord {
  for (let i=1;i<line.length;i++) if (at<=lengths[i]) {
    const span=lengths[i]-lengths[i-1], t=span ? Math.max(0,(at-lengths[i-1])/span) : 0;
    return [line[i-1][0]+t*(line[i][0]-line[i-1][0]),line[i-1][1]+t*(line[i][1]-line[i-1][1])];
  }
  return line.at(-1)!;
}
export function completedRoute(line: Coord[], along: number | null): Coord[] {
  if (along === null || line.length<2 || along<=0) return [];
  const lengths=routeLengths(line), at=Math.min(along,lengths.at(-1)!);
  return [...line.filter((_,i)=>lengths[i]<at),pointAt(line,lengths,at)];
}
export function navigationProgress(point: Coord, line: Coord[], previous?: number) {
  const global=projectProgress(point,line);
  if (previous===undefined || line.length<2) return global;
  // At crossing/parallel sections prefer the nearby part of the current passage.
  let offset=0, local: typeof global | undefined;
  for(let i=1;i<line.length;i++) {
    const p=projectProgress(point,[line[i-1],line[i]]), along=offset+p.along;
    if (along>=previous-30 && along<=previous+100 && (!local || p.gap<local.gap)) local={along,gap:p.gap,total:global.total};
    offset+=p.total;
  }
  return local && local.gap<=35 && local.gap<=global.gap+10 ? local : global;
}
export function buildManeuvers(line: Coord[]): Maneuver[] {
  if (line.length<2) return [];
  const lengths=routeLengths(line), total=lengths.at(-1)!;
  // Simplify 5m GPS/map geometry jitter, retaining the original along-route distances.
  const keep=new Set([0,line.length-1]);
  const stack:[number,number][]=[[0,line.length-1]];
  while(stack.length) {
    const [a,b]=stack.pop()!; let far=5, index=-1;
    for(let i=a+1;i<b;i++) {
      const gap=projectProgress(line[i],[line[a],line[b]]).gap;
      if(gap>far){far=gap;index=i;}
    }
    if(index>=0){keep.add(index);stack.push([a,index],[index,b]);}
  }
  const indices=[...keep].sort((a,b)=>a-b), turns:(Maneuver & {angle:number})[]=[];
  for(let j=1;j<indices.length-1;j++) {
    const i=indices[j], a=line[indices[j-1]], b=line[i], c=line[indices[j+1]];
    const scale=Math.cos(b[1]*Math.PI/180);
    const ux=(b[0]-a[0])*scale,uy=b[1]-a[1],vx=(c[0]-b[0])*scale,vy=c[1]-b[1];
    const angle=Math.atan2(ux*vy-uy*vx,ux*vx+uy*vy)*180/Math.PI;
    if(Math.abs(angle)<35 || lengths[i]<3 || total-lengths[i]<3) continue;
    const kind = Math.abs(angle)>=150 ? 'uturn' : angle>0 ? 'left' : 'right';
    const turn={along:lengths[i],kind,label:kind==='uturn'?'돌아서 이동':kind==='left'?'왼쪽으로 이동':'오른쪽으로 이동',icon:kind==='uturn'?'↶':kind==='left'?'↰':'↱',angle:Math.abs(angle)} as const;
    const last=turns.at(-1);
    if(last && turn.along-last.along<12){if(turn.angle>last.angle) turns[turns.length-1]=turn;}
    else turns.push(turn);
  }
  return [...turns,{along:total,kind:'arrival',label:'목적지 방향으로 이동',icon:'⚑'}];
}
export function nextManeuver(turns: Maneuver[], along: number) {
  return turns.find(turn=>turn.along+6>=along) ?? turns.at(-1);
}
export function arrivalState(fix: Fix, remaining: number, gap: number, destination: Coord) {
  const nearEnd=remaining<=20 && gap<=20 && (fix.accuracy ?? Infinity)<=20;
  if(!nearEnd) return 'walking' as const;
  return meters([fix.longitude,fix.latitude],destination)<=25 ? 'arrived' as const : 'nearby' as const;
}
export type Deviation = { since: number; lastTimestamp: number; samples: number };
export function trackDeviation(previous: Deviation | null, fix: Fix | null, gap: number | null): Deviation | null {
  if(!fix || gap===null || !Number.isFinite(gap) || fix.accuracy===null || fix.accuracy>30) return null;
  const distance=Math.max(0,gap-fix.accuracy);
  // Different departure/return thresholds prevent flicker near the boundary.
  if(distance<=25) return null;
  if(previous?.lastTimestamp===fix.timestamp) return previous;
  const continuous=previous && fix.timestamp>previous.lastTimestamp && fix.timestamp-previous.lastTimestamp<=10000;
  if(distance<=45) return continuous && needsReroute(previous) ? {...previous,lastTimestamp:fix.timestamp} : null;
  if(!continuous) return {since:fix.timestamp,lastTimestamp:fix.timestamp,samples:1};
  return {...previous,lastTimestamp:fix.timestamp,samples:previous.samples+1};
}
export const needsReroute = (deviation: Deviation | null) => !!deviation && deviation.samples>=5 && deviation.lastTimestamp-deviation.since>=8000;
export function remainingMinutes(remaining: number, speed: number | null) {
  const estimated = speed===null || speed<0.3;
  return {minutes:Math.max(1,Math.ceil(remaining/(estimated?1.2:speed)/60)),estimated};
}
export const formatDistance = (meters: number) => meters>=1000 ? `${(meters/1000).toFixed(1)}km` : `${Math.max(0,Math.round(meters/5)*5)}m`;
