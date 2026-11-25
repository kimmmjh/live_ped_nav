import { meters, projectProgress, type Coord, type Fix } from './walkingGuidance';
export function simulationPoint(line: Coord[], distance: number): Coord {
  let left=Math.max(0,distance);
  for(let i=1;i<line.length;i++) {
    const length=meters(line[i-1],line[i]);
    if(length>0 && left<=length) {
      const t=left/length;
      return [line[i-1][0]+(line[i][0]-line[i-1][0])*t,line[i-1][1]+(line[i][1]-line[i-1][1])*t];
    }
    left-=length;
  }
  return line.at(-1) ?? [0,0];
}
export function simulationFix(point:Coord, kmh:number, timestamp:number):Fix {
  return {longitude:point[0],latitude:point[1],accuracy:3,speed:kmh/3.6,timestamp};
}
export function simulationStep(line:Coord[],along:number,kmh:number,seconds:number) {
  const total=projectProgress(line[0],line).total;
  const distance=Math.min(total,Math.max(0,along+kmh/3.6*Math.min(2,Math.max(0,seconds))));
  return {along:distance,point:simulationPoint(line,distance),finished:distance>=total};
}
