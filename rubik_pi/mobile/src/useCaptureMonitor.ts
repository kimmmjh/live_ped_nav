import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { AppState } from 'react-native';
import {
  fieldCaptureSupported, getBoardStatus, loadBoardConnection, reconcileCaptureSession,
  type BoardConnection, type BoardStatus,
} from './fieldCapture';

function subscribeToAppState(update: () => void) {
  const listener = AppState.addEventListener('change', update);
  return () => listener.remove();
}

export function useCaptureMonitor(detailed: boolean) {
  const foreground = useSyncExternalStore(subscribeToAppState, () => AppState.currentState === 'active', () => false);
  const [connection, setConnection] = useState<BoardConnection | null>(null);
  const [loading, setLoading] = useState(fieldCaptureSupported);
  const [readError, setReadError] = useState<string | null>(null);
  const [status, setStatus] = useState<BoardStatus | null>(null);
  const [connectionError, setConnectionError] = useState<string | null>(null);
  const [walkabilityRevision, setWalkabilityRevision] = useState(0);
  const board = useRef<BoardConnection | null>(null);
  const latest = useRef<BoardStatus | null>(null);
  const waitingForUpload = useRef(false);

  const reportStatus = useCallback((target: BoardConnection, next: BoardStatus) => {
    if (target !== board.current) return;
    const previous = latest.current;
    const sameBoard = previous?.board_id === next.board_id;
    if (sameBoard && previous.server_time_ms > next.server_time_ms) return;
    const captureEnded = sameBoard && previous.session_id && next.session_id !== previous.session_id && previous.test_mode !== true;
    const uploadFinished = sameBoard && waitingForUpload.current && next.upload.pending === 0;
    if (captureEnded || uploadFinished) setWalkabilityRevision(value => value + 1);
    if (captureEnded) waitingForUpload.current = next.upload.configured && next.upload.pending > 0;
    else if (!sameBoard || uploadFinished) waitingForUpload.current = false;
    latest.current = next;
    setStatus(next);
    setConnectionError(null);
    if (!next.session_id && (!sameBoard || previous.session_id)) {
      void reconcileCaptureSession(next, target).catch(() => {});
    }
  }, []);

  const selectBoard = useCallback((target: BoardConnection, initial: BoardStatus) => {
    board.current = target;
    latest.current = null;
    waitingForUpload.current = false;
    setConnection(target);
    setReadError(null);
    reportStatus(target, initial);
  }, [reportStatus]);

  useEffect(() => {
    if (!fieldCaptureSupported) return;
    let active = true;
    void loadBoardConnection().then(saved => {
      if (!active || board.current) return;
      board.current = saved;
      setConnection(saved);
    }).catch(() => {
      if (active) setReadError('저장한 연결 정보를 읽지 못했습니다. 보드 주소와 키를 다시 입력해 주세요.');
    }).finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, []);

  useEffect(() => {
    if (!foreground || !connection) return;
    const target = connection;
    let active = true;
    let timer: ReturnType<typeof setTimeout>;
    async function poll() {
      const before = latest.current;
      try {
        const next = await getBoardStatus(target);
        if (active) reportStatus(target, next);
      } catch (error) {
        if (active && target === board.current && latest.current === before) {
          setConnectionError(error instanceof Error ? error.message : '보드 상태를 확인할 수 없습니다.');
        }
      } finally {
        if (active) timer = setTimeout(() => void poll(), detailed || latest.current?.session_id || waitingForUpload.current ? 1800 : 8000);
      }
    }
    void poll();
    return () => { active = false; clearTimeout(timer); };
  }, [connection, detailed, foreground, reportStatus]);

  return { connection, loading, readError, status, connectionError, reportStatus, selectBoard, walkabilityRevision };
}

export type CaptureMonitor = ReturnType<typeof useCaptureMonitor>;
