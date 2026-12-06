import * as Location from 'expo-location';
import * as SecureStore from 'expo-secure-store';
import * as TaskManager from 'expo-task-manager';
import { Platform } from 'react-native';

export type BoardConnection = { url: string; token: string };
type CaptureSession = BoardConnection & { sessionId: string };
export type PhoneModelStatus = {
  bundle_id: string;
  phase: 'pending' | 'receiving' | 'preparing' | 'ready' | 'error';
  received: number[];
  error: string | null;
};
export type BoardStatus = {
  version: number;
  board_id: string;
  session_id: string | null;
  state: 'idle' | 'starting' | 'running' | 'stopping' | 'error';
  camera_ready: boolean;
  model_configured: boolean;
  phone_model?: PhoneModelStatus;
  test_records_supported?: boolean;
  test_sessions_supported?: boolean;
  capture_sessions_supported?: boolean;
  capture_archive_error?: boolean;
  // Boards that keep the camera open for a live preview while no session runs.
  standby_preview_supported?: boolean;
  // Boards that turn a session's judged photos into videos (demo mode).
  session_videos_supported?: boolean;
  // Camera exposure modes the board accepts at session start, and the running session's mode.
  camera_modes?: string[];
  camera_mode?: string | null;
  test_mode?: boolean | null;
  frames: number;
  server_time_ms: number;
  error: string | null;
  location: { timestamp_ms: number; accuracy_m: number | null } | null;
  last: { captured_at_ms: number; location_matched: boolean; verdict: 'passable' | 'blocked' | 'hold' | null } | null;
  upload: { configured: boolean; pending: number; failed: number; last_success_ms: number | null; error: string | null };
};
export type CaptureKind = 'normal' | 'test';
export type FieldTestRecord = {
  id: string;
  board_id: string;
  session_id: string;
  captured_at_ms: number;
  capture_kind?: CaptureKind;
  processing_ms?: number;
  location: {
    timestamp_ms: number; latitude: number; longitude: number; accuracy_m: number;
    speed_mps?: number | null; heading_deg?: number | null;
  } | null;
  decision_status: 'available' | 'model_unconfigured' | 'processing_error';
  decision: {
    verdict: 'passable' | 'blocked' | 'hold';
    model_version: string;
    stage1: 'assessable' | 'unassessable';
    stage2?: 'passable' | 'blocked';
    // Softmax probability of the label chosen at each stage, as reported by the board.
    stage1_score?: number;
    stage2_score?: number;
    reason?: 'unassessable' | 'stage1_low_confidence' | 'stage2_low_confidence';
  } | null;
  // Camera exposure settings the board used for this frame (boards with exposure tuning).
  camera?: {
    mode?: 'auto' | 'vehicle';
    brightness?: number;
    backlight_compensation?: number;
    exposure_ms?: number;
    gain?: number;
    lower_luma: number | null;
  };
};
export type FieldTestPhoto = FieldTestRecord & { jpeg_base64: string };
export type FieldTestSession = {
  session_id: string;
  board_id: string;
  first_captured_at_ms: number;
  last_captured_at_ms: number;
  photo_count: number;
  located_count: number;
  last_sequence: number;
  capture_kind?: CaptureKind;
};
export type FieldTestSessionPage = { sessions: FieldTestSession[]; next_before: number | null };
type FieldTestSessionRecordPage = { records: FieldTestRecord[]; next_after: number | null };

const locationTask = 'field-capture-location';
const connectionKey = 'field-capture-connection';
const sessionKey = 'field-capture-session';
const storageOptions = Platform.OS === 'ios'
  ? { keychainAccessible: SecureStore.AFTER_FIRST_UNLOCK_THIS_DEVICE_ONLY }
  : {};

export const fieldCaptureSupported = Platform.OS === 'android' || Platform.OS === 'ios';

export function boardConnection(address: string, password: string): BoardConnection {
  const input = address.trim();
  const match = /^(?:http:\/\/)?(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})(?::(\d{1,5}))?\/?$/.exec(input);
  if (!match) throw new Error('보드의 사설 또는 Tailscale IPv4 주소를 입력해 주세요.');
  const octets = match.slice(1, 5).map(Number);
  const [first, second] = octets;
  const port = match[5] ? Number(match[5]) : 8765;
  const privateAddress = first === 10 || (first === 172 && second >= 16 && second <= 31) || (first === 192 && second === 168);
  const tailscaleAddress = first === 100 && second >= 64 && second <= 127;
  if ((!privateAddress && !tailscaleAddress) || octets.some(part => part > 255) || port < 1 || port > 65535) {
    throw new Error('보드의 사설 또는 Tailscale IPv4 주소와 포트를 확인해 주세요.');
  }
  const token = password.trim();
  if (!/^[!-~]{16,128}$/.test(token)) throw new Error('보드에서 설정한 연결 키를 입력해 주세요.');
  return { url: `http://${octets.join('.')}:${port}`, token };
}

class BoardError extends Error {
  constructor(readonly status: number, message: string) { super(message); }
}

async function request<T>(connection: BoardConnection, path: string, body?: object, timeoutMs = 4000): Promise<T> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetch(`${connection.url}/v1/${path}`, {
      method: body ? 'POST' : 'GET',
      headers: { Authorization: `Bearer ${connection.token}`, 'Content-Type': 'application/json' },
      body: body ? JSON.stringify(body) : undefined,
      signal: controller.signal,
    });
    if (response.status === 401) throw new BoardError(401, '보드 연결 키를 확인해 주세요.');
    if (response.status === 409) {
      const body = await response.json().catch(() => null);
      const messages: Record<string, string> = {
        phone_model_busy: '보드에서 모델을 준비 중입니다.',
        phone_model_required: '보드에 모델을 설치한 뒤 촬영을 시작해 주세요.',
        phone_model_incomplete: '보드에서 모델 파일 전체를 받지 못했습니다. 전송을 다시 시도해 주세요.',
        phone_model_version_mismatch: '보드와 앱에 설정된 모델 버전이 다릅니다.',
        capture_in_progress: '촬영을 중지한 뒤 모델을 설치해 주세요.',
      };
      throw new BoardError(409, messages[body?.error] ?? '촬영 세션이 바뀌었습니다. 상태를 다시 확인해 주세요.');
    }
    if (!response.ok) throw new BoardError(response.status, '보드가 요청을 처리하지 못했습니다.');
    return await response.json() as T;
  } catch (error) {
    if (error instanceof BoardError) throw error;
    throw new Error('보드에 연결할 수 없습니다. Wi-Fi 또는 Tailscale 연결과 보드 주소를 확인해 주세요.');
  } finally {
    clearTimeout(timer);
  }
}

export async function getBoardStatus(connection: BoardConnection) {
  const status = await request<BoardStatus>(connection, 'status');
  if (status?.version !== 1 || typeof status.board_id !== 'string' || !status.upload) {
    throw new Error('보드에 설치된 현장 촬영 서비스 버전을 확인해 주세요.');
  }
  return status;
}

export async function getBoardPreview(connection: BoardConnection, signal: AbortSignal) {
  const response = await fetch(`${connection.url}/v1/preview`, {
    headers: { Authorization: `Bearer ${connection.token}`, 'Cache-Control': 'no-store' },
    signal,
  });
  if (!response.ok || !response.headers.get('content-type')?.startsWith('image/jpeg')) {
    throw new Error('카메라 사진을 불러오지 못했습니다.');
  }

  const jpeg = await response.blob();
  return new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') resolve(reader.result);
      else reject(new Error('카메라 사진을 표시할 수 없습니다.'));
    };
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(jpeg);
  });
}

export function preparePhoneModel(connection: BoardConnection, bundle: string) {
  return request<{ accepted: boolean }>(connection, `phone-model/${encodeURIComponent(bundle)}/prepare`, {});
}

const archivePrefix = (kind: CaptureKind) => kind === 'normal' ? 'capture' : 'test';

export async function getFieldTestSessions(connection: BoardConnection, before: number | null, kind: CaptureKind) {
  try {
    const path = `${archivePrefix(kind)}-sessions${before === null ? '' : `?before=${before}`}`;
    const page = await request<FieldTestSessionPage>(connection, path);
    return { ...page, sessions: page.sessions.map(session => ({ ...session, capture_kind: kind })) };
  } catch (error) {
    if (error instanceof BoardError && error.status === 404) {
      throw new Error('촬영 세션을 보려면 보드 서비스를 업데이트해 주세요.');
    }
    throw error;
  }
}

export async function getFieldTestSessionRecords(connection: BoardConnection, session: FieldTestSession, signal: AbortSignal) {
  const records: FieldTestRecord[] = [];
  let after: number | null = null;
  do {
    if (signal.aborted) return [];
    const query = `through=${session.last_sequence}${after === null ? '' : `&after=${after}`}`;
    // A page holds up to 128 records (about 70KB); allow slow mobile and Tailscale links like photo requests.
    const page: FieldTestSessionRecordPage = await request(
      connection, `${archivePrefix(session.capture_kind ?? 'test')}-sessions/${encodeURIComponent(session.session_id)}/records?${query}`,
      undefined, 15000);
    records.push(...page.records);
    after = page.next_after;
  } while (after !== null);
  return records;
}

export function getFieldTestPhoto(connection: BoardConnection, id: string, kind: CaptureKind = 'test') {
  return request<FieldTestPhoto>(connection, `${archivePrefix(kind)}-records/${encodeURIComponent(id)}`, undefined, 15000);
}

export function saveBoardConnection(connection: BoardConnection) {
  return SecureStore.setItemAsync(connectionKey, JSON.stringify(connection), storageOptions);
}

export async function loadBoardConnection() {
  const saved = await SecureStore.getItemAsync(connectionKey, storageOptions);
  if (!saved) return null;
  const { url, token } = JSON.parse(saved) as BoardConnection;
  return boardConnection(url, token);
}

async function currentSession(): Promise<CaptureSession | null> {
  const saved = await SecureStore.getItemAsync(sessionKey, storageOptions);
  return saved ? JSON.parse(saved) as CaptureSession : null;
}

let sessionCleanup: Promise<void> = Promise.resolve();

function stopPhoneLocation(sessionId: string) {
  // A late location reply can race with a stop button. Clean up one session at a time.
  const cleanup = sessionCleanup.then(async () => {
    if ((await currentSession())?.sessionId !== sessionId) return;
    await SecureStore.deleteItemAsync(sessionKey, storageOptions);
    if (await Location.hasStartedLocationUpdatesAsync(locationTask)) {
      await Location.stopLocationUpdatesAsync(locationTask);
    }
  });
  sessionCleanup = cleanup.catch(() => {});
  return cleanup;
}

export async function reconcileCaptureSession(status: BoardStatus, connection: BoardConnection) {
  const session = await currentSession();
  if (session?.url === connection.url && status.session_id !== session.sessionId) {
    await stopPhoneLocation(session.sessionId);
  }
}

function fixPayload(fix: Location.LocationObject) {
  const { latitude, longitude, accuracy, speed, heading } = fix.coords;
  return {
    timestamp_ms: fix.timestamp,
    latitude,
    longitude,
    accuracy_m: accuracy !== null && accuracy >= 0 ? accuracy : null,
    speed_mps: speed !== null && speed >= 0 ? speed : null,
    heading_deg: heading !== null && heading >= 0 ? heading : null,
  };
}

async function sendFix(session: CaptureSession, fix: Location.LocationObject) {
  await request(session, 'location', { session_id: session.sessionId, ...fixPayload(fix) });
}

if (fieldCaptureSupported) {
  TaskManager.defineTask<{ locations: Location.LocationObject[] }>(locationTask, async ({ data, error }) => {
    if (error || !data?.locations.length) return;
    const session = await currentSession();
    if (!session) return;
    const fix = data.locations.reduce((latest, location) => location.timestamp > latest.timestamp ? location : latest);
    try {
      await sendFix(session, fix);
    } catch (error) {
      if (error instanceof BoardError && error.status === 409) await stopPhoneLocation(session.sessionId);
      // The board shows the age of its last fix and expires the session if contact is lost.
    }
  });
}

export type CameraMode = 'auto' | 'vehicle';

export async function startFieldCapture(connection: BoardConnection, testMode = false, cameraMode: CameraMode = 'auto') {
  if (testMode && !(await getBoardStatus(connection)).test_records_supported) {
    throw new Error('테스트 모드를 지원하는 보드 서비스로 업데이트해 주세요.');
  }
  if (!await Location.hasServicesEnabledAsync()) throw new Error('휴대폰의 위치 서비스를 켜 주세요.');
  if (!(await Location.requestForegroundPermissionsAsync()).granted) throw new Error('촬영 중 위치 접근을 허용해 주세요.');
  if (Platform.OS === 'ios' && !(await Location.requestBackgroundPermissionsAsync()).granted) {
    throw new Error('화면을 잠근 동안에도 위치를 보내려면 설정에서 위치 접근을 항상 허용해 주세요.');
  }
  const previous = await currentSession();
  if (previous && previous.url !== connection.url) await stopPhoneLocation(previous.sessionId);
  await sessionCleanup;
  const initialFix = testMode
    ? await Location.getLastKnownPositionAsync({ maxAge: 3000, requiredAccuracy: 25 }).catch(() => null)
    : null;
  const { session_id } = await request<{ session_id: string }>(connection, 'session/start', {
    test_mode: testMode,
    // Older boards reject unknown modes only when asked for one, so send it only for vehicle mode.
    ...(cameraMode === 'vehicle' ? { camera_mode: cameraMode } : {}),
    initial_location: initialFix ? fixPayload(initialFix) : null,
  });
  if (!/^[a-f0-9]{32}$/.test(session_id)) throw new Error('보드가 촬영 세션을 만들지 못했습니다.');
  const session = { ...connection, sessionId: session_id };
  try {
    await SecureStore.setItemAsync(sessionKey, JSON.stringify(session), storageOptions);
    await Location.startLocationUpdatesAsync(locationTask, {
      accuracy: Location.Accuracy.High,
      timeInterval: 1000,
      distanceInterval: 0,
      pausesUpdatesAutomatically: false,
      showsBackgroundLocationIndicator: true,
      foregroundService: Platform.OS === 'android' ? {
        notificationTitle: '현장 촬영 중',
        notificationBody: 'RUBIK Pi에 현재 위치를 보내고 있어요.',
        killServiceOnDestroy: true,
      } : undefined,
    });
  } catch (error) {
    await Promise.allSettled([stopPhoneLocation(session_id), request(connection, 'session/stop', { session_id })]);
    throw error;
  }
  return session_id;
}

export async function stopFieldCapture(connection: BoardConnection, sessionId: string) {
  try {
    await request(connection, 'session/stop', { session_id: sessionId });
  } catch {
    throw new Error('보드의 중지를 확인하지 못했습니다. 위치 공유가 끊기면 보드가 자동으로 촬영을 멈춥니다.');
  } finally {
    await stopPhoneLocation(sessionId);
  }
}
