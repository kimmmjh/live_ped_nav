import type { Snapshot } from './signalTiming';
export type Coord = [number, number];
export type Fix = { latitude: number; longitude: number; accuracy: number | null; speed: number | null; heading?: number | null; timestamp: number };
const sx = 111320 * Math.cos(37.57 * Math.PI / 180), sy = 111320;
export const meters = (a: Coord, b: Coord) => Math.hypot((a[0] - b[0]) * sx, (a[1] - b[1]) * sy);
export function projectProgress(point: Coord, line: Coord[]) {
  let along = 0, best = { along: 0, gap: Infinity, total: 0 };
  for (let i = 1; i < line.length; i++) {
    const a = line[i - 1], b = line[i];
    const dx = (b[0] - a[0]) * sx, dy = (b[1] - a[1]) * sy;
    const px = (point[0] - a[0]) * sx, py = (point[1] - a[1]) * sy;
    const length = Math.hypot(dx, dy);
    const t = length ? Math.max(0, Math.min(1, (px * dx + py * dy) / (length * length))) : 0;
    const gap = Math.hypot(px - t * dx, py - t * dy);
    if (gap < best.gap) best = { along: along + t * length, gap, total: 0 };
    along += length;
  }
  return { ...best, total: along };
}
export function usableFix(fix: Fix | null, now: number): fix is Fix {
  return !!fix && Number.isFinite(fix.latitude) && Number.isFinite(fix.longitude) &&
    fix.accuracy !== null && fix.accuracy >= 0 && fix.accuracy <= 30 &&
    now >= fix.timestamp && now - fix.timestamp <= 10000;
}
export function smoothSpeed(samples: Fix[], now: number): number | null {
  const valid = samples.filter(f => usableFix(f, now) && f.speed !== null && Number.isFinite(f.speed) && f.speed >= 0 && f.speed <= 4);
  if (valid.length < 3) return null;
  const speeds = valid.map(f => f.speed!).sort((a, b) => a - b);
  return speeds[Math.floor(speeds.length / 2)];
}
export type WalkSpeedTotal = { distance:number; duration:number; last:Fix|null };
// Integrate speed over measured time from guidance start; retain totals, not GPS history.
export function accumulateWalkSpeed(total:WalkSpeedTotal,samples:Fix[]):WalkSpeedTotal {
  let {distance,duration,last}=total;
  const valid=(fix:Fix)=>usableFix(fix,fix.timestamp)&&fix.speed!==null&&Number.isFinite(fix.speed)&&fix.speed>=0&&fix.speed<=4;
  for(const current of samples) {
    if(last&&current.timestamp<=last.timestamp) continue;
    const gap=last?current.timestamp-last.timestamp:0;
    if(last&&gap>0&&gap<=5000&&valid(last)&&valid(current)) {
      duration+=gap/1000;
      distance+=gap/1000*(last.speed!+current.speed!)/2;
    }
    last=current;
  }
  return {distance,duration,last:samples.length?last:null};
}
export function shouldFetchSignal(distance: number, speed: number | null) {
  return distance >= 0 && Number.isFinite(distance) && speed !== null && Number.isFinite(speed) && speed >= 0.3 && speed <= 4 && distance / speed <= 60;
}
export function estimateWait(snapshot: Snapshot, direction: string, elapsed: number, distance: number, speed: number | null) {
  if (speed === null || !Number.isFinite(speed) || speed < 0.3 || speed > 4 || distance < 0 || !Number.isFinite(distance)) return null;
  if (!Number.isFinite(snapshot.max_age_seconds) || snapshot.max_age_seconds <= 0 || !snapshot.fresh || snapshot.mock || snapshot.data_age_seconds === null ||
      !Number.isFinite(snapshot.data_age_seconds) || snapshot.data_age_seconds < 0 ||
      elapsed < 0 || !Number.isFinite(elapsed) || snapshot.data_age_seconds + elapsed > snapshot.max_age_seconds) return null;
  const signal = snapshot.signals.find(s => s.direction === direction);
  if (!signal || (signal.invalid_time || (signal.remaining_seconds!==null && signal.remaining_seconds>600)) || signal.remaining_seconds === null || !Number.isFinite(signal.remaining_seconds)) return null;
  const remaining = signal.remaining_seconds - elapsed, eta = distance / speed;
  if (remaining <= 0 || eta >= remaining) return null; // Next phase duration is unknown.
  if (signal.status === 'red') return { eta, wait: remaining - eta };
  // Do not interpret arriving during green as having enough time to finish crossing.
  return null;
}

// Keep calculations precise; round only the estimated wait shown to the user.
export function formatEstimatedWait(seconds: number) {
  const rounded = Math.max(0, Math.round(seconds / 30) * 30);
  if (seconds === 0) return '0초';
  if (rounded === 0) return '30초 미만';
  const minutes = Math.floor(rounded / 60), remainder = rounded % 60;
  return minutes ? `${minutes}분${remainder ? ` ${remainder}초` : ''}` : `${rounded}초`;
}

// Time-weighted mean of measured speed, clipped to the last minute. Stops count;
// missing/invalid GPS intervals and gaps longer than 5s do not.
export function recentWalkSpeed(samples: Fix[], now: number): {speed:number|null;duration:number} {
  let distance=0,duration=0;
  for(let i=1;i<samples.length;i++) {
    const a=samples[i-1],b=samples[i],gap=b.timestamp-a.timestamp;
    if(gap<=0||gap>5000||![a,b].every(f=>usableFix(f,f.timestamp)&&f.speed!==null&&Number.isFinite(f.speed)&&f.speed>=0&&f.speed<=4)) continue;
    const lo=Math.max(a.timestamp,now-60000),hi=Math.min(b.timestamp,now);
    if(hi<=lo) continue;
    const start=a.speed!+(b.speed!-a.speed!)*(lo-a.timestamp)/gap;
    const end=a.speed!+(b.speed!-a.speed!)*(hi-a.timestamp)/gap;
    duration+=(hi-lo)/1000;distance+=(hi-lo)/1000*(start+end)/2;
  }
  if (duration > 0) return {speed:distance/duration,duration};
  const first = [...samples].reverse().find(f => usableFix(f,now) && f.speed !== null && Number.isFinite(f.speed) && f.speed >= 0 && f.speed <= 4);
  return {speed:first?.speed ?? null,duration};
}
