import React, { useCallback, useEffect, useRef, useState } from 'react';
import { AppState, Keyboard, Platform, Pressable, ScrollView, StyleSheet, Switch, Text, TextInput, View } from 'react-native';
import {
  boardConnection, getBoardStatus, saveBoardConnection,
  startFieldCapture, stopFieldCapture, type BoardConnection, type BoardStatus,
} from './fieldCapture';
import { modelBytes, modelDateText, modelErrors, phoneModelBundle, transferPhoneModel } from './phoneModel';
import { ActionButton } from './ActionButton';
import { BoardInstaller } from './BoardInstaller';
import { CapturePreview } from './CapturePreview';
import {
  attachDemoSession, cancelDemoCamera, demoBusy, demoState, fetchBoardVideos, finishDemo, startDemoCamera, useDemoCapture,
} from './demoCapture';
import type { CaptureMonitor } from './useCaptureMonitor';
import { color, radius, type, ui } from './uiTheme';

const statusLabels = { idle: '촬영 대기 중', starting: '카메라 시작 중', running: '촬영 중', stopping: '촬영 정리 중', error: '촬영 중단' };
const verdictLabels = { passable: '원활', blocked: '불가', hold: '보류' };
const boardErrors: Record<string, string> = {
  camera_error: '카메라 연결을 확인해 주세요.',
  processing_error: '보드에서 프레임 처리가 중단됐습니다. 보드 로그를 확인해 주세요.',
  phone_location_timeout: '휴대폰 위치 전송이 끊겨 촬영이 멈췄어요.',
};

function locationStatus(status: BoardStatus) {
  const fix = status.location;
  if (!fix) return '측정 대기';
  const seconds = Math.max(0, Math.round((status.server_time_ms - fix.timestamp_ms) / 1000));
  const accuracy = fix.accuracy_m === null ? '정확도 미확인' : `오차 반경 ${Math.round(fix.accuracy_m)}m`;
  const age = seconds < 60 ? `${seconds}초 전` : seconds < 3600 ? `${Math.floor(seconds / 60)}분 전` : `${Math.floor(seconds / 3600)}시간 전`;
  return `${age} · ${accuracy}`;
}

export function FieldCapturePanel({ capture, onOpenRecords }: {
  capture: CaptureMonitor; onOpenRecords: (connection: BoardConnection | null) => void;
}) {
  const { connection, loading, readError, status, connectionError, reportStatus, selectBoard } = capture;
  const [address, setAddress] = useState('');
  const [token, setToken] = useState('');
  const [editingConnection, setEditing] = useState(false);
  const editing = editingConnection || (!loading && !connection);
  const [foreground, setForeground] = useState(AppState.currentState === 'active');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [testMode, setTestMode] = useState(false);
  const [vehicleMode, setVehicleMode] = useState(false);
  const [modelProgress, setModelProgress] = useState<number | null>(null);
  const acting = useRef(false);
  const automaticTransfer = useRef(false);
  const transfer = useRef<AbortController | null>(null);
  const demo = useDemoCapture();

  useEffect(() => {
    const listener = AppState.addEventListener('change', next => setForeground(next === 'active'));
    return () => { listener.remove(); transfer.current?.abort(); };
  }, []);

  const perform = useCallback(async (action: () => Promise<void>) => {
    if (acting.current) return;
    acting.current = true;
    setBusy(true);
    setError(null);
    try {
      await action();
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : '작업을 완료하지 못했습니다.');
    } finally {
      acting.current = false;
      setBusy(false);
    }
  }, []);

  const installModel = useCallback(async (target: BoardConnection, current: BoardStatus) => {
    if (!current.phone_model) return;
    const controller = new AbortController();
    transfer.current = controller;
    setModelProgress(0);
    try {
      await transferPhoneModel(target, current.phone_model, controller.signal, setModelProgress);
      if (!controller.signal.aborted) reportStatus(target, await getBoardStatus(target));
    } finally {
      transfer.current = null;
      if (!controller.signal.aborted) setModelProgress(null);
    }
  }, [reportStatus]);

  useEffect(() => {
    if (!connection || !foreground || busy || editing || connectionError || !status || status.session_id ||
        automaticTransfer.current || status.phone_model?.phase !== 'pending' || status.phone_model.bundle_id !== phoneModelBundle) return;
    const timer = setTimeout(() => {
      automaticTransfer.current = true;
      void perform(() => installModel(connection, status));
    }, 0);
    return () => clearTimeout(timer);
  }, [connection, foreground, busy, editing, connectionError, status, perform, installModel]);

  function connect(nextAddress = address, nextToken = token) {
    Keyboard.dismiss();
    void perform(async () => {
      const next = boardConnection(nextAddress, nextToken);
      const nextStatus = await getBoardStatus(next);
      await saveBoardConnection(next);
      automaticTransfer.current = false;
      selectBoard(next, nextStatus);
      setAddress(next.url);
      setToken('');
      setEditing(false);
    });
  }

  function changeCapture() {
    if (!connection) return;
    const id = status?.session_id;
    void perform(async () => {
      const cameraMode = vehicleMode && vehicleSupported ? 'vehicle' : 'auto';
      if (id) {
        try {
          await stopFieldCapture(connection, id);
        } finally {
          if (demoState().sessionId === id) void finishDemo();
        }
      } else if (demo.enabled) {
        // Demo captures are normal captures (uploaded to the server) with the rear camera recording alongside.
        await startDemoCamera();
        try {
          const sessionId = await startFieldCapture(connection, false, cameraMode);
          attachDemoSession(connection, sessionId, Boolean(status?.session_videos_supported));
        } catch (failure) {
          await cancelDemoCamera(failure instanceof Error ? failure.message : '촬영을 시작하지 못했습니다.');
          throw failure;
        }
      } else {
        await startFieldCapture(connection, testMode, cameraMode);
      }
      reportStatus(connection, await getBoardStatus(connection));
    });
  }

  function retryModel() {
    if (!connection) return;
    automaticTransfer.current = true;
    void perform(async () => {
      const current = await getBoardStatus(connection);
      reportStatus(connection, current);
      if (current.session_id) throw new Error(modelErrors.capture_in_progress);
      if (current.phone_model?.phase === 'ready' || current.phone_model?.phase === 'preparing') return;
      await installModel(connection, current);
    });
  }

  const phoneModel = status?.phone_model;
  const vehicleSupported = Boolean(status?.camera_modes?.includes('vehicle'));
  const offline = connectionError !== null;
  const modelActive = phoneModel?.phase === 'receiving' || phoneModel?.phase === 'preparing' || modelProgress !== null;
  const modelNeeded = Boolean(phoneModel && !status?.model_configured);
  const modelVersionMatches = phoneModel?.bundle_id === phoneModelBundle;
  const pct = modelProgress === null ? null : Math.floor(modelProgress * 100 / modelBytes);
  const modelDescription = pct !== null ? `모델 파일 전송 ${pct}%`
    : phoneModel?.phase === 'receiving' ? '보드가 모델 파일을 받는 중'
    : phoneModel?.phase === 'preparing' ? '보드에서 모델 준비 중 (몇 분 소요)'
    : phoneModel?.phase === 'ready' ? `설치됨 · ${modelDateText(phoneModel.bundle_id)} 모델`
    : !modelVersionMatches ? '보드와 앱의 모델 버전이 다릅니다.'
    : phoneModel?.error ? modelErrors[phoneModel.error] ?? '모델 설치를 다시 시도해 주세요.'
    : `앱 내장 ${modelDateText(phoneModelBundle)} 모델을 설치합니다.`;

  const canStop = Boolean(status?.session_id && status.state !== 'stopping');
  const canStart = Boolean(status && !status.session_id && !offline && !modelActive && !modelNeeded);
  const previewSession = status?.state === 'starting' || status?.state === 'running' ? status.session_id : null;
  // While waiting, boards that support it stream the camera so the phone can aim it before capture.
  // Stays mounted through short disconnects (it shows the last frame) so the layout does not jump.
  const livePreview = Boolean(status?.standby_preview_supported && !status.session_id && !modelActive);
  const connectionLabel = offline ? status ? '보드 연결 끊김' : '보드 연결 실패'
    : status ? '보드 연결됨' : '보드 연결 확인 중';
  const connectionColor = offline ? color.textError : status ? color.textSuccess : color.muted;
  const demoMode = demo.enabled;
  const captureAction = <Action label={busy ? '처리 중' : canStop ? '촬영 중지' : status?.state === 'stopping' ? '촬영 정리 중'
    : demoMode ? '시연 촬영 시작' : testMode ? '테스트 촬영 시작' : '촬영 시작'}
    onPress={changeCapture} disabled={busy || (!canStart && !canStop) || (canStart && (demoMode ? demoBusy(demo.phase)
      : testMode && !status?.test_records_supported))} stop={canStop} />;
  const changeAddressAction = <Action label="보드 주소 변경" onPress={() => { setAddress(connection?.url ?? ''); setEditing(true); setError(null); }}
    secondary disabled={busy || Boolean(status?.session_id && !offline)} />;

  return <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={styles.content}>
    {loading && <Text style={styles.note}>저장한 연결 확인 중</Text>}
    {editing && <View style={styles.form}>
      <ConnectionHeading label={busy ? '보드 연결 확인 중' : error ? '보드 연결 실패' : connection ? '보드 주소 변경' : '보드 미연결'}
        tint={error ? color.textError : color.muted} />
      {(error || readError) && <Text accessibilityRole="alert" style={styles.error}>{error || readError}</Text>}
      <BoardInstaller disabled={busy} initiallyExpanded={!connection} initialHost={connection?.url.match(/^http:\/\/([\d.]+):/)?.[1]}
        onInstalled={result => { setAddress(result.url); connect(result.url, result.token); }} />
      <Text style={styles.label}>보드 주소</Text>
      <TextInput accessibilityLabel="보드 주소" value={address} onChangeText={value => { setAddress(value); setError(null); }} autoCapitalize="none"
        autoCorrect={false} keyboardType="url" placeholder="192.168.43.100:8765" placeholderTextColor={color.muted} selectionColor={color.accent}
        editable={!busy} style={styles.input} />
      <BoardSetupGuide />
      <WifiSetupGuide />
      <Text style={styles.label}>연결 키</Text>
      <TextInput accessibilityLabel="연결 키" value={token} onChangeText={value => { setToken(value); setError(null); }} secureTextEntry
        autoCapitalize="none" autoCorrect={false} editable={!busy} returnKeyType="done" onSubmitEditing={() => connect()}
        selectionColor={color.accent} style={styles.input} />
      <View style={styles.guide}>
        <Text accessibilityRole="header" style={styles.label}>연결 키 확인 방법</Text>
        {connection && <Text style={styles.note}>같은 보드의 주소만 바뀌었다면 기존 연결 키를 입력하세요.</Text>}
        <Text style={styles.note}>보드에 연결한 터미널에서 아래 명령을 실행하세요. SSH로 접속해도 돼요.</Text>
        <Text selectable style={styles.command}>{`sudo grep '^RUBIK_FIELD_CONTROL_TOKEN=' /etc/rubik-field-capture.env`}</Text>
        <Text style={styles.note}>= 뒤의 값을 따옴표 없이 앱에 입력하세요. 명령 결과가 비어 있거나 접근 권한이 없으면 보드 관리자에게 현장 촬영 연결 키를 요청하세요.</Text>
      </View>
      <Text style={styles.note}>새 보드에 모델이 필요하면 앱에 포함된 약 {Math.round(modelBytes / 1e6)}MB를 보내요.</Text>
      <Action label={busy ? '연결 확인 중' : '보드 연결'} onPress={() => connect()} disabled={busy} />
      {connection && <Action label="연결 변경 취소" onPress={() => { setAddress(connection.url); setToken(''); setEditing(false); setError(null); }} disabled={busy} secondary />}
    </View>}
    {connection && !editing && <>
      <View style={styles.summary}>
        <ConnectionHeading label={connectionLabel} tint={connectionColor} />
        {status && !offline && <Text accessibilityLiveRegion="polite"
          style={[styles.captureState, status.state === 'error' && styles.captureError]}>{statusLabels[status.state]}</Text>}
        <Text style={styles.note}>{status ? `${status.board_id} · ` : ''}{connection.url.replace('http://', '')}</Text>
        {connectionError && <>
          <Text style={styles.error}>{connectionError}</Text>
          <Text style={styles.note}>{status ? '아래는 마지막 수신 값 · ' : ''}자동으로 다시 연결합니다.</Text>
        </>}
      </View>
      {status?.session_id && captureAction}
      {previewSession && <CapturePreview key={previewSession} connection={connection}
        ready={status?.camera_ready === true} online={!offline} active={foreground && !busy} />}
      {livePreview && <CapturePreview key="standby" live connection={connection}
        ready online={!offline} active={foreground && !busy} />}
      {status && <View style={styles.summary}>
        <StatusRow label="카메라" value={status.camera_ready ? `${status.frames}장 처리` : '대기'} />
        <StatusRow label="휴대폰 위치" value={locationStatus(status)} />
        <StatusRow label="마지막 판독" value={status.last?.verdict ? verdictLabels[status.last.verdict] : status.model_configured ? '대기' : '모델 미설정'} />
        {status.last && <StatusRow label="촬영 위치" value={status.last.location_matched ? '촬영 시각과 연결됨' : '쓸 수 있는 위치 없음'} />}
        {status.test_mode ? <StatusRow label="촬영 방식" value="보드에 테스트 기록 저장" /> : <StatusRow label="서버 전송" value={status.upload.configured
          ? `대기 ${status.upload.pending}건${status.upload.failed ? ` · 실패 ${status.upload.failed}건` : ''}`
          : `수신 주소 미설정 · 대기 ${status.upload.pending}건`} />}
        {status.upload.last_success_ms !== null && <StatusRow label="마지막 서버 수신" value={new Date(status.upload.last_success_ms).toLocaleTimeString()} />}
        {status.upload.error && <Text style={styles.note}>서버 전송 오류 ({status.upload.error})</Text>}
        {status.capture_archive_error && <Text accessibilityRole="alert" style={styles.error}>일반 촬영 사진을 일부 보관하지 못했습니다.</Text>}
        {status.error && <Text style={styles.error}>{boardErrors[status.error] ?? '보드에서 촬영이 중단됐습니다.'}</Text>}
      </View>}
      {phoneModel && <View style={styles.model}>
        <Text style={styles.label}>보드 모델</Text>
        <Text style={styles.note} accessibilityLiveRegion="polite">{modelDescription}</Text>
        {pct !== null && <View style={styles.progress} accessibilityRole="progressbar" accessibilityValue={{ min: 0, max: 100, now: pct }}>
          <View style={[styles.progressFill, { width: `${pct}%` }]} />
        </View>}
        {modelVersionMatches && !modelActive && phoneModel.phase !== 'ready' &&
          <Action label={phoneModel.phase === 'error' || error ? '모델 설치 다시 시도' : '앱 모델 설치'}
            onPress={retryModel} disabled={busy || offline || Boolean(status?.session_id)} secondary />}
      </View>}
      {(demoMode || demo.phase !== 'idle') && <View style={styles.model}>
        <Text style={styles.label}>시연 영상</Text>
        <Text style={styles.note} accessibilityLiveRegion="polite">{demo.message ?? (demoMode
          ? '촬영을 시작하면 후면 카메라 녹화가 함께 시작돼요. 촬영을 멈추면 보드 판정 영상까지 사진 앱에 저장해요.'
          : '시연 모드가 꺼져 있어요.')}</Text>
        {demo.progress !== undefined && <View style={styles.progress} accessibilityRole="progressbar"
          accessibilityValue={{ min: 0, max: 100, now: Math.round(demo.progress * 100) }}>
          <View style={[styles.progressFill, { width: `${Math.round(demo.progress * 100)}%` }]} />
        </View>}
        {demo.saved.map(name => <Text key={name} style={styles.note}>저장됨 · {name}</Text>)}
        {demoMode && status && !status.session_videos_supported && <Text style={styles.note}>
          이 보드는 판정 영상을 만들지 못해요. 보드 서비스를 업데이트하면 보드 영상도 저장돼요.</Text>}
        {demo.retryBoard && <Action label="보드 영상 다시 받기" onPress={() => void fetchBoardVideos()}
          disabled={offline || Boolean(status?.session_id)} secondary />}
      </View>}
      {!demoMode && <View style={styles.mode}>
        <View style={styles.modeText}>
          <Text style={styles.label}>테스트 모드</Text>
          <Text style={styles.note}>{status && !status.test_records_supported
            ? '보드 서비스 업데이트가 필요합니다.' : '사진·GPS·판정을 세션에 저장해요.'}</Text>
        </View>
        <Switch accessibilityLabel="테스트 모드" value={status?.session_id ? status.test_mode === true : testMode}
          trackColor={{ false: color.switchOff, true: color.accent }} thumbColor={color.onAccent}
          onValueChange={setTestMode} disabled={busy || !canStart || !status?.test_records_supported} />
      </View>}
      {status && <View style={styles.mode}>
        <View style={styles.modeText}>
          <Text style={styles.label}>차량 모드</Text>
          <Text style={styles.note}>{vehicleSupported
            ? '노출을 짧게 고정해 흔들림·속도 흐림을 줄여요. 밝은 낮에 쓰세요. 어두우면 사진이 어둡거나 거칠어집니다.'
            : '보드 서비스 업데이트가 필요합니다.'}</Text>
        </View>
        <Switch accessibilityLabel="차량 모드" value={status.session_id ? status.camera_mode === 'vehicle' : vehicleMode}
          trackColor={{ false: color.switchOff, true: color.accent }} thumbColor={color.onAccent}
          onValueChange={setVehicleMode} disabled={busy || !canStart || !vehicleSupported} />
      </View>}
      {!status?.session_id && captureAction}
      {changeAddressAction}
    </>}
    <Action label="촬영 보관함" onPress={() => onOpenRecords(connection)} secondary />
    {!editing && error && <Text accessibilityRole="alert" style={styles.error}>{error}</Text>}
  </ScrollView>;
}

function ConnectionHeading({ label, tint }: { label: string; tint: string }) {
  return <View style={styles.stateLine}>
    <View style={[styles.stateDot, { backgroundColor: tint }]} />
    <Text accessibilityRole="header" accessibilityLiveRegion="polite"
      style={[styles.state, { color: tint }]}>{label}</Text>
  </View>;
}

// New board: one install script sets up packages, code, service and the connection key.
function BoardSetupGuide() {
  const [expanded, setExpanded] = useState(false);
  return <View style={styles.guide}>
    <Pressable accessibilityRole="button" accessibilityLabel="새 보드 설치 방법" accessibilityState={{ expanded }}
      onPress={() => setExpanded(value => !value)} style={({ pressed }) => [styles.guideToggle, pressed && ui.pressed]}>
      <Text style={styles.guideTitle}>새 보드 설치 방법</Text>
      <Text style={styles.note}>{expanded ? '접기' : '펼치기'}</Text>
    </Pressable>
    {!expanded && <Text style={styles.note}>휴대폰 설치가 안 될 때는 PC에서 설치 묶음의 스크립트 한 번으로 준비할 수 있어요.</Text>}
    {expanded && <>
      <Text style={styles.label}>1. 준비</Text>
      <Text style={styles.note}>보드에 Ubuntu 24.04를 설치하고 인터넷(작업실 Wi-Fi 또는 이더넷)에 연결하세요. 원격으로 쓸 보드는 Tailscale에도 로그인하세요. C922 카메라를 USB-A에 연결합니다.</Text>
      <Text style={styles.label}>2. 설치 묶음 만들기 (PC)</Text>
      <Text style={styles.note}>팀에서 받은 rubik-field-setup-날짜.tar.gz가 있으면 건너뛰어도 돼요. 없으면 live_ped_nav 폴더에서 실행하세요.</Text>
      <Text selectable style={styles.command}>{'python rubik_pi/board_setup/build_setup_bundle.py --runtime ../Rubik_Pi_3/runtime/board_runtime/onnxruntime-qnn-1.23.0 --output ../output'}</Text>
      <Text style={styles.label}>3. 보드로 복사하고 설치</Text>
      <Text style={styles.note}>PC에서 보드로 복사한 뒤 보드 터미널(SSH)에서 실행하세요. 날짜와 보드 이름은 바꿔 입력합니다.</Text>
      <Text selectable style={styles.command}>{'scp rubik-field-setup-20261127.tar.gz ubuntu@보드주소:'}</Text>
      <Text selectable style={styles.command}>{'tar -xzf rubik-field-setup-20261127.tar.gz\ncd rubik-field-setup-20261127\nsudo ./install.sh --check\nsudo ./install.sh --board-id rubik-02'}</Text>
      <Text style={styles.note}>스크립트가 Qualcomm 런타임과 Python 패키지를 설치하고 서비스를 등록합니다. 휴대폰 핫스팟을 함께 등록하려면 --hotspot 뒤에 핫스팟 이름을 붙이세요. 다시 실행하면 코드만 갱신하고 연결 키는 유지해요.</Text>
      <Text style={styles.label}>4. 앱에서 연결</Text>
      <Text style={styles.note}>마지막에 표시된 보드 주소와 연결 키를 위에 입력하세요. 앱이 내장 모델을 보내면 보드가 파일을 검사하고 시험 실행한 뒤 설치를 마쳐요. 전송이 끝날 때까지 화면을 열어 두고 기다리세요.</Text>
    </>}
  </View>;
}

function WifiSetupGuide() {
  const [expanded, setExpanded] = useState(false);
  return <View style={styles.guide}>
    <Pressable accessibilityRole="button" accessibilityLabel="보드 Wi-Fi 설정 방법" accessibilityState={{ expanded }}
      onPress={() => setExpanded(value => !value)} style={({ pressed }) => [styles.guideToggle, pressed && ui.pressed]}>
      <Text style={styles.guideTitle}>보드 Wi-Fi 설정 방법</Text>
      <Text style={styles.note}>{expanded ? '접기' : '펼치기'}</Text>
    </Pressable>
    {!expanded && <Text style={styles.note}>보드를 Wi-Fi나 휴대폰 핫스팟에 연결하고 보드의 IPv4를 확인하세요.</Text>}
    {expanded && <>
      <Text style={styles.label}>1. 보드 터미널 열기</Text>
      <Text style={styles.note}>보드에 화면과 키보드를 연결하거나 기존 네트워크에서 SSH로 접속하세요. Wi-Fi를 바꾸면 SSH가 끊길 수 있으니 처음 전환할 때는 화면과 키보드 또는 임시 이더넷을 사용하세요.</Text>
      <Text style={styles.label}>2. Wi-Fi 또는 휴대폰 핫스팟에 연결</Text>
      <Text style={styles.note}>공유 Wi-Fi를 쓸 때는 보드와 휴대폰을 같은 네트워크에 연결하세요. 핫스팟을 쓸 때는 휴대폰에서 먼저 켜세요. iPhone은 보드가 연결될 때까지 개인용 핫스팟 설정 화면을 열어 두세요.</Text>
      <Text style={styles.note}>보드의 Ubuntu Wi-Fi 메뉴에서 네트워크를 선택하거나 터미널에서 아래 명령을 실행하세요. 네트워크 이름을 바꾸고, 비밀번호는 요청할 때 입력하세요.</Text>
      <Text selectable style={styles.command}>nmcli device wifi list</Text>
      <Text selectable style={styles.command}>{'sudo nmcli --ask device wifi connect "Wi-Fi 이름"'}</Text>
      <Text style={styles.label}>3. 보드 주소 확인</Text>
      <Text selectable style={styles.command}>ip -4 -br address</Text>
      <Text style={styles.note}>wlan0 같은 Wi-Fi 인터페이스의 IPv4에서 / 뒤 숫자는 빼고 포트 8765를 붙이세요. 예를 들어 192.168.43.100:8765를 입력해요.</Text>
      <Text style={styles.note}>두 기기가 인터넷에 연결되어 있고 같은 Tailscale 네트워크를 쓴다면 아래 명령으로 보드의 주소를 확인하세요. 이 경우에도 포트는 8765예요.</Text>
      <Text selectable style={styles.command}>tailscale ip -4</Text>
    </>}
  </View>;
}

function StatusRow({ label, value }: { label: string; value: string }) {
  return <View style={styles.row}><Text style={styles.rowLabel}>{label}</Text><Text style={styles.value}>{value}</Text></View>;
}

function Action({ label, onPress, disabled, secondary, stop }: {
  label: string; onPress: () => void; disabled?: boolean; secondary?: boolean; stop?: boolean;
}) {
  return <ActionButton label={label} onPress={onPress} disabled={disabled}
    variant={stop ? 'destructive' : secondary ? 'secondary' : 'primary'} style={styles.action} />;
}

const styles = StyleSheet.create({
  content: { gap: 12, paddingBottom: 8 },
  form: { ...ui.card, padding: 14, gap: 10 },
  label: type.label,
  input: ui.input,
  guide: { backgroundColor: color.canvas, borderRadius: radius.control, padding: 10, gap: 5 },
  guideToggle: { minHeight: 44, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8, borderRadius: radius.control },
  guideTitle: { ...type.label, flexShrink: 1 },
  command: { ...type.note, color: color.text, fontFamily: Platform.select({ android: 'monospace', ios: 'Menlo' }),
    backgroundColor: color.surface, borderRadius: radius.control, padding: 8 },
  summary: { ...ui.card, padding: 14, gap: 8 },
  stateLine: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  stateDot: { width: 8, height: 8, borderRadius: 4 },
  model: { ...ui.card, gap: 8, padding: 14 },
  progress: { height: 8, borderRadius: radius.pill, backgroundColor: color.tint, overflow: 'hidden' },
  progressFill: { height: '100%', borderRadius: radius.pill, backgroundColor: color.accent },
  mode: { ...ui.card, flexDirection: 'row', alignItems: 'center', gap: 12, padding: 14 },
  modeText: { flex: 1, gap: 3 },
  state: { ...type.title, flexShrink: 1 },
  captureState: { ...type.label, fontWeight: '600' },
  captureError: { color: color.textError },
  row: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'baseline', justifyContent: 'space-between', columnGap: 8,
    borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: color.border, paddingTop: 7 },
  rowLabel: { ...type.note, flexShrink: 1 },
  value: { ...type.body, ...type.number, fontWeight: '700', flexShrink: 1 },
  note: type.note,
  error: ui.error,
  action: { minHeight: 48 },
});
