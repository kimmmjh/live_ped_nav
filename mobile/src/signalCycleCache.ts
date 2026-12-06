import type { SignalCycle } from './signalCycles';

type Durations = { redSeconds: number; greenSeconds: number };
export type CycleRecord = Durations & { key: string; learnedAt: number };
const day = 86_400_000;
const maxRecords = 2048;
const validDuration = (s: unknown) => typeof s === 'number' && Number.isFinite(s) && s >= 3 && s <= 600;

function localTime(timestamp: number) {
  const date = new Date(timestamp + 9 * 3_600_000); // Seoul has no daylight saving time.
  const weekday = date.getUTCDay();
  return { weekend: weekday === 0 || weekday === 6, minute: date.getUTCHours() * 60 + date.getUTCMinutes() };
}

export function parseCycleRecords(raw: string | null, now: number): CycleRecord[] {
  if (!raw) return [];
  try {
    const records = JSON.parse(raw);
    if (!Array.isArray(records)) return [];
    return records.filter(r => r && typeof r.key === 'string' && Number.isFinite(r.learnedAt) &&
      r.learnedAt <= now && now-r.learnedAt <= 28*day &&
      validDuration(r.redSeconds) && validDuration(r.greenSeconds)).slice(-maxRecords);
  } catch { return []; }
}

function currentRecord(record: CycleRecord, now: number) {
  return record.learnedAt <= now && now-record.learnedAt <= 28*day;
}

function scheduleDifference(learnedAt: number, target: ReturnType<typeof localTime>) {
  const time = localTime(learnedAt);
  if (time.weekend !== target.weekend) return Infinity;
  const delta = Math.abs(time.minute - target.minute);
  return Math.min(delta, 1440 - delta);
}

export function matchesSchedule(record: CycleRecord, now: number) {
  return scheduleDifference(record.learnedAt, localTime(now)) <= 60;
}

export function cachedDurations(records: CycleRecord[], key: string, now: number) {
  const target = localTime(now);
  let best: CycleRecord | undefined;
  let bestDifference = Infinity;
  let latest: CycleRecord | undefined;
  for (const record of records) {
    if (record.key !== key || !currentRecord(record,now)) continue;
    if (!latest || record.learnedAt > latest.learnedAt) latest = record;
    const difference = scheduleDifference(record.learnedAt, target);
    if (difference <= 60 &&
      (difference < bestDifference || (difference === bestDifference && record.learnedAt > (best?.learnedAt ?? 0)))) {
      best = record;
      bestDifference = difference;
    }
  }
  return best ?? latest;
}

export function rememberCycle(records: CycleRecord[], key: string, cycle: SignalCycle) {
  const { observedAt: learnedAt, redSeconds, greenSeconds } = cycle;
  if (!redSeconds || !greenSeconds || cycle.verification) return records;
  const time = localTime(learnedAt);
  const kept = records.filter(record => {
    if (learnedAt-record.learnedAt > 28*day) return false;
    const other = localTime(record.learnedAt);
    return record.key !== key || other.weekend !== time.weekend ||
      Math.floor(other.minute/60) !== Math.floor(time.minute/60);
  });
  return [...kept.slice(1-maxRecords), { key, learnedAt, redSeconds, greenSeconds }];
}

// Track this session's independent observations while the stored durations supply estimates.
export function applyCachedDurations(live: SignalCycle, cached: CycleRecord): SignalCycle {
  const duration = live.status === 'red' ? cached.redSeconds : cached.greenSeconds;
  const tolerance = (seconds: number) => Math.max(5, seconds*0.1);
  if ((live.expires-live.observedAt)/1000 > duration+tolerance(duration)) return live;
  for (const phase of ['redSeconds','greenSeconds'] as const) {
    const observed = live[phase];
    if (observed !== undefined && Math.abs(observed-cached[phase]) > tolerance(cached[phase])) return live;
  }
  if (live.redSeconds && live.greenSeconds) return live;
  return { ...live, redSeconds:live.redSeconds ?? cached.redSeconds, greenSeconds:live.greenSeconds ?? cached.greenSeconds,
    phaseStartedAt:live.expires-(live.status==='red' ? live.redSeconds ?? duration : live.greenSeconds ?? duration)*1000,
    verification:live, cacheLearnedAt:cached.learnedAt };
}
