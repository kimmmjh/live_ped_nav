import { useEffect, useRef, useState } from 'react';
import { isInvalidSignalData, type Snapshot } from './signalTiming';
const baseUrl = process.env.EXPO_PUBLIC_SIGNAL_API_URL?.replace(/\/$/, '');
export function useApproachSignal(id: string | undefined, enabled: boolean, direction: string | undefined) {
  const [result, setResult] = useState<{ id: string; data?: Snapshot; at: number; error?: string } | null>(null);
  const nextAllowed = useRef(0);
  useEffect(() => {
    if (!id || !enabled) return;
    let active = true;
    let timer: ReturnType<typeof setTimeout>;
    let controller: AbortController | undefined;
    async function poll() {
      if (Date.now() < nextAllowed.current) { timer = setTimeout(poll, nextAllowed.current - Date.now()); return; }
      const at = Date.now();
      let delay = 10000;
      controller = new AbortController();
      const timeout = setTimeout(() => controller?.abort(), 15000);
      nextAllowed.current = at + 5000;
      try {
        if (!baseUrl) throw new Error('신호 서버 주소를 설정해 주세요.');
        const response = await fetch(`${baseUrl}/signals/${encodeURIComponent(id!)}`, { signal: controller.signal });
        const data = await response.json();
        if (!active) return;
        if (!response.ok) {
          const retry = Number(data.retry_after);
          if (Number.isFinite(retry) && retry > 0) delay = Math.max(1000, retry * 1000);
          throw new Error(data.error || '신호 조회에 실패했습니다.');
        }
        if (data.id !== id || !Array.isArray(data.signals)) throw new Error('신호 응답이 올바르지 않습니다.');
        setResult({ id: id!, data, at });
        const signal = data.signals.find((s: { direction: string }) => s.direction === direction);
        const remaining = signal?.remaining_seconds;
        // Refresh before freshness expires, or at the selected phase boundary.
        const invalid = (data as Snapshot).signals.some(s => isInvalidSignalData(s, data));
        // The server already performs one immediate upstream retry for invalid data.
        delay = invalid ? 7000 : data.fresh ? Math.max(5000, Math.min(20000, typeof remaining === 'number' ? remaining * 1000 - (Date.now() - at) : 20000)) : 5000;
      } catch (error) {
        if (active) setResult({ id: id!, at, error: error instanceof Error ? error.message : '신호 조회 실패' });
      } finally {
        clearTimeout(timeout);
        nextAllowed.current = Date.now() + delay;
        if (active) timer = setTimeout(poll, Math.max(0, nextAllowed.current - Date.now()));
      }
    }
    void poll();
    return () => { active = false; clearTimeout(timer); controller?.abort(); };
  }, [id, enabled, direction]);
  return enabled && result?.id === id ? result : null;
}
