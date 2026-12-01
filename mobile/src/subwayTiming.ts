export type SubwayDirection = {id: string; label: string; arrivals: number[]; estimated_arrival?:number; message?:string};

export function stationFromPlace(title: string) {
  // Search titles include the line or exit, e.g. "강남구청역 7호선".
  const match = title.trim().match(/^(.+?)역(?:\([^)]*\))?(?:\s*(?:(?:\d+호선|[가-힣]+선|공항철도|GTX-[A-Z])|(?:\d+(?:-\d+)?번\s*출구))(?:\s.*)?)?$/i);
  const station = match?.[1].trim();
  if (station === '신촌' && title.includes('경의중앙선')) return '신촌(경의중앙선)';
  return station || null;
}

export const platformSeconds = 120;

export function subwayEstimate(arrivals: number[], now: number, distance: number|null, speed: number|null, insideSeconds = platformSeconds) {
  const trains = arrivals.map(stamp => stamp - now / 1000).filter(seconds => seconds > 0).sort((a,b)=>a-b);
  const next = trains[0] ?? null;
  if (distance === null || (distance > 0 && (speed === null || speed < 0.3))) {
    return {next, wait: null, faster: null};
  }
  const outside = distance > 0 ? distance / speed! : 0;
  const eta = outside + insideSeconds;
  const catchable = trains.find(seconds => seconds >= eta);
  const faster = trains.find(seconds => seconds < eta && seconds >= outside / 2.5 + insideSeconds);
  return {next, wait: catchable === undefined ? null : catchable - eta, faster: faster ?? null};
}
