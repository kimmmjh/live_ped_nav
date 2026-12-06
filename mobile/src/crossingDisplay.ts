import { meters, type Coord } from './walkingGuidance';
import type { RouteCrossing } from './routeCrossings';

// Physical position and bidirectional crossing axis, independent of Tdata's labels.
export function crossingDisplay(crossing:RouteCrossing) {
  const a=crossing.coordinates[0],b=crossing.coordinates.at(-1);
  const angle=a&&b?((Math.atan2((b[0]-a[0])*Math.cos(a[1]*Math.PI/180),b[1]-a[1])*180/Math.PI+360)%180):0;
  const axis=Math.round(angle/45)%4;
  const axes=['남–북 횡단','북동–남서 횡단','동–서 횡단','북서–남동 횡단'];
  const center=crossing.intersection;
  const origin:Coord=center?[center.longitude,center.latitude]:crossing.center;
  const bearing=(Math.atan2((crossing.center[0]-origin[0])*Math.cos(origin[1]*Math.PI/180),crossing.center[1]-origin[1])*180/Math.PI+360)%360;
  const side=['위쪽','오른쪽 위','오른쪽','오른쪽 아래','아래쪽','왼쪽 아래','왼쪽','왼쪽 위'][Math.round(bearing/45)%8];
  return {label:crossing.diagonal ? '대각선 횡단보도' : `${meters(origin,crossing.center)<3?'중앙':side} 횡단보도`,axis:axes[axis]};
}

// Full geometry exists only on roads explicitly tagged as crosswalks.
// Otherwise draw a longer local road section, not an invented crosswalk extent.
export function crossingLineCoordinates(road:Coord[],tagged:boolean,at:number):Coord[] {
  if(tagged) return road;
  const start=Math.max(0,at-15),end=at+15,result:Coord[]=[];
  let walked=0;
  for(let i=1;i<road.length;i++) {
    const a=road[i-1],b=road[i],length=meters(a,b);
    if(length>0&&walked+length>=start&&walked<=end) {
      const interpolate=(d:number):Coord=>{const t=Math.max(0,Math.min(1,(d-walked)/length));return [a[0]+(b[0]-a[0])*t,a[1]+(b[1]-a[1])*t];};
      const left=interpolate(start),right=interpolate(end);
      if(!result.length)result.push(left);
      if(meters(result.at(-1)!,right)>0.01)result.push(right);
    }
    walked+=length;
    if(walked>end)break;
  }
  return result.length>=2?result:road;
}
