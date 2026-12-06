import { useSyncExternalStore } from 'react';
import { Camera, type CameraView } from 'expo-camera';
import * as FileSystem from 'expo-file-system/legacy';
import { Album, Asset, requestPermissionsAsync } from 'expo-media-library';
import Storage from 'expo-sqlite/kv-store';
import type { BoardConnection } from './fieldCapture';

// Hidden demo mode: while a normal capture runs, the phone's rear camera records a video, and after
// the capture the board turns its judged photos into two videos (plain and with verdicts). All three
// are saved to the gallery. Each file name carries its start time so the videos can be lined up.

export type DemoPhase = 'idle' | 'starting' | 'recording' | 'stopping' | 'saving' | 'building' | 'downloading' | 'done' | 'error';
export type DemoState = {
  enabled: boolean;
  phase: DemoPhase;
  connection?: BoardConnection;
  sessionId?: string;
  boardVideo: boolean;
  message?: string;
  progress?: number;
  saved: string[];
  // A failed board video can be fetched again without recording anew.
  retryBoard: boolean;
};

const enabledKey = 'demo-mode-enabled-v1';
const albumName = 'LivePedNav 시연';
const cameraStartMs = 8000;
const boardWaitMs = 60_000;
const buildWaitMs = 15 * 60_000;

function readFlag(key: string) {
  try { return Storage.getItemSync(key) === 'true'; } catch { return false; }
}

function writeFlag(key: string, value: boolean) {
  try { Storage.setItemSync(key, String(value)); } catch { /* Keep the setting for this session. */ }
}

let state: DemoState = {
  enabled: readFlag(enabledKey), phase: 'idle', boardVideo: false, saved: [], retryBoard: false,
};
const listeners = new Set<() => void>();

function update(next: Partial<DemoState>) {
  state = { ...state, ...next };
  listeners.forEach(listener => listener());
}

export function useDemoCapture() {
  return useSyncExternalStore(listener => { listeners.add(listener); return () => listeners.delete(listener); }, () => state);
}

export function demoState() {
  return state;
}

export function setDemoEnabled(value: boolean) {
  writeFlag(enabledKey, value);
  update({ enabled: value });
}

export const demoBusy = (phase: DemoPhase) => phase !== 'idle' && phase !== 'done' && phase !== 'error';
export const demoCameraActive = (phase: DemoPhase) => phase === 'starting' || phase === 'recording' || phase === 'stopping';

// The camera layer registers its view; recording starts once the preview is ready.
let camera: CameraView | null = null;
let recording: Promise<{ uri: string } | undefined> | null = null;
let recordingStartedAt = 0;
let cameraStarted: { resolve: () => void; reject: (error: Error) => void } | null = null;

export function attachDemoCamera(view: CameraView | null) {
  camera = view;
}

export function demoCameraReady() {
  if (!camera || state.phase !== 'starting' || recording) return;
  recordingStartedAt = Date.now();
  recording = camera.recordAsync();
  // A recording that ends on its own (camera closed by the system) still resolves this promise.
  recording.catch(() => undefined);
  update({ phase: 'recording', message: '후면 카메라 녹화 중' });
  cameraStarted?.resolve();
  cameraStarted = null;
}

export function demoCameraFailed(message: string) {
  cameraStarted?.reject(new Error(message));
  cameraStarted = null;
}

/** Asks for camera and gallery access, then starts the rear camera recording. */
export async function startDemoCamera() {
  if (demoBusy(state.phase)) throw new Error('이전 시연 영상을 처리하는 중입니다. 끝난 뒤 다시 시작해 주세요.');
  if (!(await Camera.requestCameraPermissionsAsync()).granted) throw new Error('시연 녹화를 하려면 카메라 접근을 허용해 주세요.');
  if (!(await requestPermissionsAsync(false, ['video'])).granted) throw new Error('시연 영상을 저장하려면 사진·동영상 접근을 허용해 주세요.');
  recording = null;
  update({ phase: 'starting', sessionId: undefined, connection: undefined, message: '후면 카메라 준비 중', progress: undefined,
    saved: [], retryBoard: false, boardVideo: false });
  await new Promise<void>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('후면 카메라를 시작하지 못했습니다.')), cameraStartMs);
    cameraStarted = {
      resolve: () => { clearTimeout(timer); resolve(); },
      reject: error => { clearTimeout(timer); reject(error); },
    };
  }).catch(async error => {
    cameraStarted = null;
    await stopCamera().catch(() => undefined);
    update({ phase: 'error', message: error instanceof Error ? error.message : '후면 카메라를 시작하지 못했습니다.' });
    throw error;
  });
}

export function attachDemoSession(connection: BoardConnection, sessionId: string, boardVideo: boolean) {
  update({ connection, sessionId, boardVideo });
}

async function stopCamera() {
  const pending = recording;
  recording = null;
  if (state.phase === 'recording' || state.phase === 'starting') update({ phase: 'stopping', message: '후면 카메라 녹화 정리 중' });
  if (!pending) return undefined;
  camera?.stopRecording();
  return pending;
}

/** Stops the camera when the board capture could not start; the partial video is discarded. */
export async function cancelDemoCamera(message: string) {
  const result = await stopCamera().catch(() => undefined);
  if (result?.uri) await FileSystem.deleteAsync(result.uri, { idempotent: true }).catch(() => undefined);
  update({ phase: 'error', message });
}

function stamp(ms: number) {
  const date = new Date(ms);
  const pad = (value: number) => String(value).padStart(2, '0');
  return `${date.getFullYear()}${pad(date.getMonth() + 1)}${pad(date.getDate())}_${pad(date.getHours())}${pad(date.getMinutes())}${pad(date.getSeconds())}`;
}

async function saveToGallery(uri: string, name: string) {
  // The gallery keeps the file name, which carries the video's start time.
  const target = `${FileSystem.cacheDirectory}${name}`;
  if (uri !== target) {
    await FileSystem.deleteAsync(target, { idempotent: true });
    await FileSystem.moveAsync({ from: uri, to: target });
  }
  try {
    const album = await Album.get(albumName);
    if (album) await Asset.create(target, album);
    else await Album.create(albumName, [await Asset.create(target)], true);
  } finally {
    await FileSystem.deleteAsync(target, { idempotent: true }).catch(() => undefined);
  }
  update({ saved: [...state.saved, name] });
}

type BoardVideoStatus = {
  state: 'none' | 'building' | 'ready' | 'error';
  photos_done?: number;
  photo_count?: number;
  started_at_ms?: number;
  error?: string;
  files?: Record<'clean' | 'overlay', { bytes: number }>;
};

async function boardJson<T>(connection: BoardConnection, path: string, post: boolean): Promise<{ status: number; body: T | null }> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 10_000);
  try {
    const response = await fetch(`${connection.url}/v1/${path}`, {
      method: post ? 'POST' : 'GET', signal: controller.signal,
      headers: { Authorization: `Bearer ${connection.token}`, 'Content-Type': 'application/json' },
      body: post ? '{}' : undefined,
    });
    return { status: response.status, body: await response.json().catch(() => null) as T | null };
  } finally {
    clearTimeout(timer);
  }
}

const wait = (ms: number) => new Promise(resolve => setTimeout(resolve, ms));

async function boardVideos(connection: BoardConnection, sessionId: string) {
  const path = `capture-sessions/${sessionId}/video`;
  update({ phase: 'building', message: '보드가 촬영을 마무리하는 중', progress: undefined });
  // The board refuses to build while the capture is still closing.
  let deadline = Date.now() + boardWaitMs;
  for (;;) {
    const { status, body } = await boardJson<BoardVideoStatus & { error?: string }>(connection, path, true).catch(() => ({ status: 0, body: null }));
    if (status === 202 || status === 200) break;
    if (status === 404) throw new Error(body?.error === 'session_not_found' ? '보드에 저장된 촬영 사진이 없어 보드 영상을 만들 수 없습니다.' : '보드 서비스를 업데이트해야 보드 영상을 만들 수 있습니다.');
    if (status === 401) throw new Error('보드 연결 키를 확인해 주세요.');
    if (Date.now() > deadline) throw new Error('보드가 응답하지 않아 보드 영상을 만들지 못했습니다.');
    await wait(1500);
  }
  deadline = Date.now() + buildWaitMs;
  let video: BoardVideoStatus;
  for (;;) {
    const current = (await boardJson<BoardVideoStatus>(connection, path, false).catch(() => ({ status: 0, body: null }))).body;
    if (current?.state === 'ready') { video = current; break; }
    video = current ?? { state: 'building' };
    if (video.state === 'error') {
      throw new Error(video.error === 'video_encoder_unavailable' ? '보드에서 영상 인코더를 쓸 수 없습니다.' : '보드가 영상을 만들지 못했습니다.');
    }
    if (video.state === 'none') throw new Error('보드 영상 작업이 사라졌습니다. 다시 시도해 주세요.');
    if (video.state === 'building' && video.photo_count) {
      update({ message: `보드 영상 만드는 중 (${video.photos_done ?? 0}/${video.photo_count}장)`,
        progress: (video.photos_done ?? 0) / video.photo_count });
    }
    if (Date.now() > deadline) throw new Error('보드 영상 만들기가 너무 오래 걸립니다.');
    await wait(1500);
  }
  const start = stamp(video.started_at_ms ?? Date.now());
  const files = [['clean', `LivePedNav_${start}_board.mp4`], ['overlay', `LivePedNav_${start}_board_label.mp4`]] as const;
  const total = files.reduce((sum, [variant]) => sum + (video.files?.[variant].bytes ?? 0), 0);
  let before = 0;
  for (const [variant, name] of files) {
    const local = `${FileSystem.cacheDirectory}board-${variant}-${sessionId}.mp4`;
    const task = FileSystem.createDownloadResumable(`${connection.url}/v1/${path}/${variant}.mp4`, local,
      { headers: { Authorization: `Bearer ${connection.token}` } },
      ({ totalBytesWritten }) => update({ phase: 'downloading', message: '보드 영상 받는 중',
        progress: total ? (before + totalBytesWritten) / total : undefined }));
    const result = await task.downloadAsync();
    if (!result || result.status !== 200) {
      await FileSystem.deleteAsync(local, { idempotent: true }).catch(() => undefined);
      throw new Error('보드 영상을 받지 못했습니다. 보드 연결을 확인해 주세요.');
    }
    before += video.files?.[variant].bytes ?? 0;
    await saveToGallery(local, name);
  }
}

/** Ends the demo: saves the phone video, then has the board make its videos and saves them too. */
export async function finishDemo() {
  if (state.phase !== 'recording' && state.phase !== 'starting') return;
  const { connection, sessionId, boardVideo } = state;
  let phoneError: string | null = null;
  try {
    const result = await stopCamera();
    update({ phase: 'saving', message: '휴대폰 영상 저장 중' });
    if (result?.uri) await saveToGallery(result.uri, `LivePedNav_${stamp(recordingStartedAt)}_phone.mp4`);
    else phoneError = '휴대폰 영상이 녹화되지 않았습니다.';
  } catch {
    phoneError = '휴대폰 영상을 저장하지 못했습니다.';
  }
  if (!connection || !sessionId || !boardVideo) {
    update({ phase: phoneError ? 'error' : 'done', progress: undefined,
      message: phoneError ?? (boardVideo ? '휴대폰 영상을 저장했습니다.' : '휴대폰 영상을 저장했습니다. 보드 영상은 보드 서비스 업데이트 후 만들 수 있습니다.') });
    return;
  }
  await fetchBoardVideos(phoneError);
}

/** Builds and saves the board videos of the last demo session (also used to retry). */
export async function fetchBoardVideos(earlierError: string | null = null) {
  const { connection, sessionId } = state;
  if (!connection || !sessionId) return;
  try {
    update({ retryBoard: false });
    await boardVideos(connection, sessionId);
    update({ phase: earlierError ? 'error' : 'done', progress: undefined,
      message: earlierError ?? `사진 앱의 '${albumName}' 앨범에 저장했습니다.` });
  } catch (error) {
    const message = error instanceof Error ? error.message : '보드 영상을 받지 못했습니다.';
    update({ phase: 'error', progress: undefined, retryBoard: true, message: earlierError ? `${earlierError} ${message}` : message });
  }
}
