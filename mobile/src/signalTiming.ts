export type Signal = { direction: string; status: string; remaining_seconds: number | null; invalid_time?: boolean; raw_state?: string | null };
export type Snapshot = {
  id: string; mock: boolean; fresh: boolean; data_age_seconds: number | null;
  max_age_seconds: number; signals: Signal[];
};
export type Evidence = { status: string; expires: number };
export const graceMs = 10000;

export function isInvalidSignalData(signal: Signal, data: Snapshot) {
  // A direction missing from this response is unavailable, not malformed.
  if (!data.signals.some(s => s.direction === signal.direction)) return false;
  if(signal.invalid_time) return true;
  const age = data.data_age_seconds;
  if (age === null || !Number.isFinite(age) || age < 0) return true;
  if (signal.remaining_seconds !== null &&
      (!Number.isFinite(signal.remaining_seconds) || signal.remaining_seconds < 0 || signal.remaining_seconds > 600)) return true;
  // Missing state values mean no information; unexpected nonempty values are invalid.
  return signal.raw_state != null && signal.raw_state !== "" &&
    signal.raw_state !== "permissive-Movement-Allowed" && signal.raw_state !== "protected-Movement-Allowed" && signal.raw_state !== "stop-And-Remain";
}

// Explain only conditions observable in the response; do not infer network causes.
export function unknownReason(signal: Signal, data: Snapshot, elapsed: number, evidence: Evidence | undefined, now: number) {
  const age = data.data_age_seconds;
  if (age === null) return "신호 데이터 시각 없음";
  if (age < 0) return "신호 시각이 서버보다 미래임";
  if (!data.fresh && age > data.max_age_seconds) return `오래된 데이터 · ${Math.floor(age + elapsed)}초 전`;
  if (!data.signals.some(s => s.direction === signal.direction)) return "이번 응답에 해당 방향 정보 없음";
  if (signal.raw_state === null || signal.raw_state === "") return "신호 상태 값 없음";
  if (signal.raw_state !== undefined &&
      signal.raw_state !== "permissive-Movement-Allowed" && signal.raw_state !== "protected-Movement-Allowed" && signal.raw_state !== "stop-And-Remain") {
    return `지원하지 않는 신호 상태 · ${signal.raw_state}`;
  }
  if (evidence && now >= evidence.expires + graceMs) return `신호 종료 후 새 정보 대기 · ${graceMs / 1000}초 경과`;
  if (signal.remaining_seconds !== null && signal.remaining_seconds <= elapsed) return "남은 시간 만료 · 새 정보 대기";
  if (age + elapsed > data.max_age_seconds) return `오래된 데이터 · ${Math.floor(age + elapsed)}초 전`;
  return "유효한 신호 상태를 확인할 수 없음";
}

// A bad timer does not invalidate a separately reported, fresh phase.
export function observedPhase(signal:Signal, data:Snapshot, elapsed:number) {
  const age=data.data_age_seconds;
  if(!data.fresh || age===null || !Number.isFinite(age) || age<0 || age+elapsed>data.max_age_seconds) return null;
  const badTime=signal.invalid_time || (signal.remaining_seconds!==null && (signal.remaining_seconds>600 || signal.remaining_seconds<0));
  if(!badTime && signal.raw_state!=='permissive-Movement-Allowed') return null;
  const status=signal.raw_state==='permissive-Movement-Allowed'?'permissive':
    signal.raw_state==='stop-And-Remain'?'red':signal.raw_state==='protected-Movement-Allowed'?'green':null;
  if(!status)return null;
  const remaining=badTime||signal.remaining_seconds===null?null:signal.remaining_seconds-elapsed;
  return remaining!==null&&remaining<=0?null:{status,remaining};
}
export function phaseText(status:string) {
  return status==='permissive'?'비보호 신호':status==='red'?'적색':'녹색';
}

export function displaySignal(signal: Signal, fresh: boolean, elapsed: number, evidence: Evidence | undefined, now: number, pending = false) {
  const remaining = signal.remaining_seconds === null ? null : Math.max(0, signal.remaining_seconds - elapsed);
  if (fresh && (signal.status === "red" || signal.status === "green") && (remaining === null || remaining > 0)) {
    return { status: signal.status, remaining };
  }
  if (evidence && now >= evidence.expires && (pending || now < evidence.expires + graceMs)) {
    return { status: evidence.status === "green" ? "red" : "green", remaining: null };
  }
  return { status: "unknown", remaining: null };
}

// Use one observed boundary for display only. A failed or delayed refresh cannot start a new countdown.
export function transitionColor(signal: Signal, data: Snapshot, received: number, now: number, pendingSince?: number) {
  const seconds = signal.remaining_seconds;
  if (!data.fresh || isInvalidSignalData(signal, data) || seconds === null || seconds <= 0) return null;
  const permissive = signal.raw_state === 'permissive-Movement-Allowed';
  if (!permissive && signal.status !== 'red' && signal.status !== 'green') return null;
  return pendingColor({status: signal.status, expires: received + seconds * 1000}, now, pendingSince);
}

export function pendingColor(evidence: Evidence | undefined, now: number, pendingSince?: number) {
  if (!evidence) return null;
  const {expires} = evidence;
  if (now < expires) return null;
  const awaiting = pendingSince !== undefined && pendingSince <= expires + graceMs && now - pendingSince <= 25000;
  if (!awaiting && now >= expires + graceMs) return null;
  return {status: evidence.status === 'red' ? 'green' : 'red', remaining: null};
}

export function nextPollMs(data: Snapshot, requestMs: number) {
  if (data.signals.some(s => isInvalidSignalData(s, data))) return 7000;
  if (!data.fresh || !data.signals.length || data.signals.some(s => s.status === "unknown")) return 2000;
  // A valid countdown is followed to its end, even when it exceeds 30 seconds.
  // Directions without a countdown require a separate retry schedule.
  const boundaries = data.signals.map(s => s.remaining_seconds === null
    ? 10000 : s.remaining_seconds * 1000 - requestMs);
  return Math.max(1000, Math.min(...boundaries));
}
