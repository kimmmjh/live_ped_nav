export type Signal = { direction: string; status: string; remaining_seconds: number | null; invalid_time?: boolean; raw_state?: string | null };
export type Snapshot = {
  id: string; mock: boolean; fresh: boolean; data_age_seconds: number | null;
  max_age_seconds: number; signals: Signal[];
  observed_at?: number | null; server_time?: number;
};

export function timedSignal(data: Snapshot | undefined, direction: string | undefined, elapsed: number):
  { status: 'red' | 'green'; remaining: number } | null {
  if (!data?.fresh || !direction || !Number.isFinite(elapsed) || elapsed < 0) return null;
  const { observed_at: observed, server_time: serverTime, data_age_seconds: age, max_age_seconds: limit } = data;
  if (observed == null || serverTime == null || age === null || !Number.isFinite(observed) ||
      observed <= 0 || !Number.isFinite(serverTime) || serverTime < observed || !Number.isFinite(age) || age < 0 ||
      !Number.isFinite(limit) || limit <= 0 || Math.max(age, serverTime - observed) + elapsed > Math.min(30, limit)) return null;
  const matches = data.signals.filter(signal => signal.direction === direction);
  if (matches.length !== 1) return null;
  const [signal] = matches;
  const status = signal.raw_state === 'stop-And-Remain' ? 'red' :
    signal.raw_state === 'protected-Movement-Allowed' ? 'green' : null;
  const remaining = signal.remaining_seconds;
  if (status === null || signal.status !== status || isInvalidSignalData(signal, data) ||
      remaining === null || remaining <= elapsed) return null;
  return { status, remaining: remaining - elapsed };
}

export function isInvalidSignalData(signal: Signal, data: Snapshot) {
  // A direction missing from this response is unavailable, not malformed.
  if (!data.signals.some(s => s.direction === signal.direction)) return false;
  if (signal.invalid_time) return true;
  const age = data.data_age_seconds;
  if (age === null || !Number.isFinite(age) || age < 0) return true;
  if (signal.remaining_seconds !== null &&
      (!Number.isFinite(signal.remaining_seconds) || signal.remaining_seconds < 0 || signal.remaining_seconds > 600)) return true;
  // Missing state values mean no information; unexpected nonempty values are invalid.
  return signal.raw_state != null && signal.raw_state !== "" &&
    signal.raw_state !== "protected-Movement-Allowed" && signal.raw_state !== "stop-And-Remain" &&
    signal.raw_state !== "permissive-Movement-Allowed";
}

// Explain only conditions observable in the response; do not infer network causes.
export function unknownReason(signal: Signal, data: Snapshot, elapsed: number) {
  const age = data.data_age_seconds;
  if (age === null) return "신호 데이터 시각 없음";
  if (age < 0) return "신호 시각이 서버보다 미래임";
  if (!data.fresh && age > data.max_age_seconds) return `오래된 데이터 · ${Math.floor(age + elapsed)}초 전`;
  if (!data.signals.some(s => s.direction === signal.direction)) return "이번 응답에 해당 방향 정보 없음";
  if (signal.raw_state === null || signal.raw_state === "") return "신호 상태 값 없음";
  if (signal.raw_state !== undefined &&
      signal.raw_state !== "protected-Movement-Allowed" && signal.raw_state !== "stop-And-Remain") {
    return `지원하지 않는 신호 상태 · ${signal.raw_state}`;
  }
  if (age + elapsed > Math.min(30, data.max_age_seconds)) return `오래된 데이터 · ${Math.floor(age + elapsed)}초 전`;
  if (signal.remaining_seconds === null) return "잔여시간 미제공";
  if (signal.remaining_seconds <= elapsed) return "남은 시간 만료 · 새 정보 대기";
  return "유효한 신호 상태를 확인할 수 없음";
}

export function nextPollMs(data: Snapshot, requestMs: number) {
  if (data.signals.some(s => isInvalidSignalData(s, data))) return 7000;
  if (!data.fresh || !Number.isFinite(data.max_age_seconds) || !data.signals.length ||
      data.signals.some(s => s.status === "unknown")) return 2000;
  // Update at a phase boundary or before the source observation expires.
  const boundaries = data.signals.map(s => s.remaining_seconds === null
    ? 10000 : s.remaining_seconds * 1000 - requestMs);
  const freshness = (Math.min(30, data.max_age_seconds) - (data.data_age_seconds ?? 30)) * 1000 - requestMs;
  return Math.max(1000, Math.min(freshness, ...boundaries));
}
