import React, { useCallback, useEffect, useRef, useState } from 'react';
import { AppState, Platform, ScrollView, StyleSheet, Switch, Text, TextInput, View } from 'react-native';
import {
  boardConnection, getBoardStatus, loadBoardConnection, reconcileCaptureSession, saveBoardConnection,
  startFieldCapture, stopFieldCapture, type BoardConnection, type BoardStatus,
} from './fieldCapture';
import { modelBytes, modelErrors, phoneModelBundle, transferPhoneModel } from './phoneModel';
import { ActionButton } from './ActionButton';
import { CapturePreview } from './CapturePreview';
import { color, radius, type, ui } from './uiTheme';

const statusLabels = { idle: '촬영 대기', starting: '카메라 연결 중', running: '촬영 중', stopping: '촬영 정리 중', error: '촬영 중단' };
const verdictLabels = { passable: '원활', blocked: '불가', hold: '보류' };
const boardErrors: Record<string, string> = {
  camera_error: '카메라 연결을 확인해 주세요.',
  processing_error: '보드에서 프레임 처리가 중단됐습니다. 보드 로그를 확인해 주세요.',
  phone_location_timeout: '휴대폰 위치 전송이 끊겨 촬영이 멈췄습니다.',
};

function locationStatus(status: BoardStatus) {
  const fix = status.location;
  if (!fix) return '측정 대기';
  const seconds = Math.max(0, Math.round((status.server_time_ms - fix.timestamp_ms) / 1000));
  const accuracy = fix.accuracy_m === null ? '정확도 미확인' : `오차 반경 ${Math.round(fix.accuracy_m)}m`;
  return `${seconds}초 전 · ${accuracy}`;
}

export function FieldCapturePanel({ onOpenRecords }: { onOpenRecords: (connection: BoardConnection | null) => void }) {
  const [connection, setConnection] = useState<BoardConnection | null>(null);
  const [address, setAddress] = useState('');
  const [token, setToken] = useState('');
  const [editing, setEditing] = useState(false);
  const [loading, setLoading] = useState(true);
  const [foreground, setForeground] = useState(AppState.currentState === 'active');
  const [status, setStatus] = useState<BoardStatus | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [offline, setOffline] = useState(false);
  const [testMode, setTestMode] = useState(false);
  const [modelProgress, setModelProgress] = useState<number | null>(null);
  const acting = useRef(false);
  const automaticTransfer = useRef(false);
  const transfer = useRef<AbortController | null>(null);

  useEffect(() => {
    let mounted = true;
    loadBoardConnection().then(saved => {
      if (!mounted) return;
      setConnection(saved);
      setAddress(saved?.url ?? '');
      setEditing(!saved);
    }).catch(() => {
      if (!mounted) return;
      setEditing(true);
      setError('저장한 연결 정보를 읽지 못했습니다. 보드 주소와 키를 다시 입력해 주세요.');
    }).finally(() => { if (mounted) setLoading(false); });
    const listener = AppState.addEventListener('change', next => setForeground(next === 'active'));
    return () => { mounted = false; listener.remove(); transfer.current?.abort(); };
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
      if (!controller.signal.aborted) setStatus(await getBoardStatus(target));
    } finally {
      transfer.current = null;
      if (!controller.signal.aborted) setModelProgress(null);
    }
  }, []);

  useEffect(() => {
    if (!connection || !foreground || busy || editing) return;
    let mounted = true;
    let timer: ReturnType<typeof setTimeout> | undefined;
    async function refresh(target: BoardConnection) {
      try {
        const next = await getBoardStatus(target);
        if (!mounted || acting.current) return;
        setStatus(next);
        setOffline(false);
        if (!automaticTransfer.current && !next.session_id &&
            next.phone_model?.phase === 'pending' && next.phone_model.bundle_id === phoneModelBundle) {
          automaticTransfer.current = true;
          void perform(() => installModel(target, next));
        }
        if (!next.session_id) await reconcileCaptureSession(next, target);
      } catch {
        if (mounted && !acting.current) setOffline(true);
      } finally {
        if (mounted) timer = setTimeout(() => void refresh(target), 1800);
      }
    }
    void refresh(connection);
    return () => { mounted = false; clearTimeout(timer); };
  }, [connection, foreground, busy, editing, perform, installModel]);

  function connect() {
    void perform(async () => {
      const next = boardConnection(address, token);
      const nextStatus = await getBoardStatus(next);
      await saveBoardConnection(next);
      automaticTransfer.current = false;
      setConnection(next);
      setAddress(next.url);
      setStatus(nextStatus);
      setOffline(false);
      setToken('');
      setEditing(false);
    });
  }

  function changeCapture() {
    if (!connection) return;
    const id = status?.session_id;
    void perform(async () => {
      if (id) {
        await stopFieldCapture(connection, id);
      } else {
        await startFieldCapture(connection, testMode);
      }
      setStatus(await getBoardStatus(connection));
    });
  }

  function retryModel() {
    if (!connection) return;
    automaticTransfer.current = true;
    void perform(async () => {
      const current = await getBoardStatus(connection);
      setStatus(current);
      if (current.session_id) throw new Error(modelErrors.capture_in_progress);
      if (current.phone_model?.phase === 'ready' || current.phone_model?.phase === 'preparing') return;
      await installModel(connection, current);
    });
  }

  const phoneModel = status?.phone_model;
  const modelActive = phoneModel?.phase === 'receiving' || phoneModel?.phase === 'preparing' || modelProgress !== null;
  const modelNeeded = Boolean(phoneModel && !status?.model_configured);
  const modelVersionMatches = phoneModel?.bundle_id === phoneModelBundle;
  const pct = modelProgress === null ? null : Math.floor(modelProgress * 100 / modelBytes);
  const modelDescription = pct !== null ? `모델 파일 전송 ${pct}%`
    : phoneModel?.phase === 'receiving' ? '보드가 모델 파일을 받는 중'
    : phoneModel?.phase === 'preparing' ? '보드에서 두 모델을 확인하고 있습니다. 몇 분 걸릴 수 있습니다.'
    : phoneModel?.phase === 'ready' ? '이 보드에 모델을 설치했습니다.'
    : !modelVersionMatches ? '보드와 앱에 설정된 모델 버전이 다릅니다.'
    : phoneModel?.error ? modelErrors[phoneModel.error] ?? '보드 모델 설치를 다시 시도해 주세요.'
    : '앱에 포함된 모델 파일을 보드에 설치합니다.';

  const canStop = Boolean(status?.session_id && status.state !== 'stopping');
  const canStart = Boolean(status && !status.session_id && !offline && !modelActive && !modelNeeded);
  const previewSession = status?.state === 'starting' || status?.state === 'running' ? status.session_id : null;
  const heading = offline ? '보드 연결 끊김' : status ? statusLabels[status.state] : '보드 확인 중';
  const stateColor = offline || status?.state === 'error' ? color.textError
    : status?.state === 'running' ? color.textSuccess : color.muted;
  const captureAction = <Action label={busy ? '처리 중' : canStop ? '촬영 중지' : status?.state === 'stopping' ? '촬영 정리 중' : testMode ? '테스트 촬영 시작' : '촬영 시작'}
    onPress={changeCapture} disabled={busy || (!canStart && !canStop) || (canStart && testMode && !status?.test_records_supported)} stop={canStop} />;

  return <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={styles.content}>
    {loading && <Text style={styles.note}>저장한 연결 확인 중</Text>}
    {editing && <View style={styles.form}>
      <Text style={styles.label}>보드 주소</Text>
      <TextInput accessibilityLabel="보드 주소" value={address} onChangeText={setAddress} autoCapitalize="none"
        autoCorrect={false} keyboardType="url" placeholder="192.168.43.100:8765" placeholderTextColor={color.muted} selectionColor={color.accent}
        editable={!busy} style={styles.input} />
      <Text style={styles.label}>연결 키</Text>
      <TextInput accessibilityLabel="연결 키" value={token} onChangeText={setToken} secureTextEntry
        autoCapitalize="none" autoCorrect={false} editable={!busy} returnKeyType="done" onSubmitEditing={connect}
        selectionColor={color.accent} style={styles.input} />
      <View style={styles.keyGuide}>
        <Text accessibilityRole="header" style={styles.label}>연결 키 확인 방법</Text>
        {connection && <Text style={styles.note}>같은 보드의 주소만 바뀌었다면 기존 연결 키를 입력하세요.</Text>}
        <Text style={styles.note}>보드에 연결한 터미널에서 아래 명령을 실행하세요. SSH로 접속해도 됩니다.</Text>
        <Text selectable style={styles.command}>{`sudo grep '^RUBIK_FIELD_CONTROL_TOKEN=' /etc/rubik-field-capture.env`}</Text>
        <Text style={styles.note}>= 뒤의 값을 따옴표 없이 앱에 입력하세요. 명령 결과가 비어 있거나 접근 권한이 없으면 보드 관리자에게 현장 촬영 연결 키를 요청하세요.</Text>
      </View>
      <Text style={styles.note}>보드와 같은 Wi-Fi 또는 같은 Tailscale 네트워크에 연결한 뒤 입력해 주세요.</Text>
      <Text style={styles.note}>새 보드에 모델이 필요하면 앱에 포함된 약 121MB를 전송합니다.</Text>
      <Action label={busy ? '연결 확인 중' : '보드 연결'} onPress={connect} disabled={busy} />
      {connection && <Action label="연결 변경 취소" onPress={() => { setAddress(connection.url); setToken(''); setEditing(false); setError(null); }} disabled={busy} secondary />}
    </View>}
    {connection && !editing && <>
      {status?.session_id && captureAction}
      {previewSession && <CapturePreview key={previewSession} connection={connection}
        ready={status?.camera_ready === true} online={!offline} active={foreground && !busy} />}
      <View style={styles.summary}>
        <View style={styles.summaryHeading}>
          <View style={styles.stateLine}>
            <View style={[styles.stateDot, { backgroundColor: stateColor }]} />
            <Text accessibilityRole="header" style={[styles.state, { color: stateColor }]}>{heading}</Text>
          </View>
          {status && <Text style={styles.note}>{status.board_id}</Text>}
        </View>
        {offline && <Text style={styles.note}>Wi-Fi 또는 Tailscale 연결과 보드 주소를 확인해 주세요. 아래 수치는 마지막으로 받은 값입니다.</Text>}
        {status && <>
          <StatusRow label="카메라" value={status.camera_ready ? `${status.frames}장 처리` : '대기'} />
          <StatusRow label="휴대폰 위치" value={locationStatus(status)} />
          <StatusRow label="마지막 판독" value={status.last?.verdict ? verdictLabels[status.last.verdict] : status.model_configured ? '대기' : '모델 미설정'} />
          {status.last && <StatusRow label="촬영 위치" value={status.last.location_matched ? '촬영 시각과 연결됨' : '쓸 수 있는 위치 없음'} />}
          {status.test_mode ? <StatusRow label="촬영 방식" value="보드에 테스트 기록 저장" /> : <StatusRow label="서버 전송" value={status.upload.configured
            ? `대기 ${status.upload.pending}건${status.upload.failed ? ` · 실패 ${status.upload.failed}건` : ''}`
            : `수신 주소 미설정 · 대기 ${status.upload.pending}건`} />}
          {status.upload.last_success_ms !== null && <StatusRow label="마지막 서버 수신" value={new Date(status.upload.last_success_ms).toLocaleTimeString()} />}
          {status.upload.error && <Text style={styles.note}>서버 전송 오류 ({status.upload.error})</Text>}
          {status.error && <Text style={styles.error}>{boardErrors[status.error] ?? '보드에서 촬영이 중단됐습니다.'}</Text>}
        </>}
      </View>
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
      <View style={styles.mode}>
        <View style={styles.modeText}>
          <Text style={styles.label}>테스트 모드</Text>
          <Text style={styles.note}>{status && !status.test_records_supported
            ? '보드의 현장 촬영 서비스를 업데이트해 주세요.' : '사진·시각·GPS·판정·처리 시간을 촬영 세션에 저장합니다.'}</Text>
        </View>
        <Switch accessibilityLabel="테스트 모드" value={status?.session_id ? status.test_mode === true : testMode}
          trackColor={{ false: color.switchOff, true: color.accent }} thumbColor={color.surface}
          onValueChange={setTestMode} disabled={busy || !canStart || !status?.test_records_supported} />
      </View>
      {!status?.session_id && captureAction}
      <Action label="보드 주소 변경" onPress={() => { setEditing(true); setError(null); }} secondary disabled={busy || Boolean(status?.session_id && !offline)} />
    </>}
    <Action label="테스트 촬영 보관함" onPress={() => onOpenRecords(connection)} secondary />
    {error && <Text accessibilityRole="alert" style={styles.error}>{error}</Text>}
  </ScrollView>;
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
  keyGuide: { backgroundColor: color.canvas, borderRadius: radius.control, padding: 10, gap: 5 },
  command: { ...type.note, color: color.text, fontFamily: Platform.select({ android: 'monospace', ios: 'Menlo' }),
    backgroundColor: color.surface, borderRadius: radius.control, padding: 8 },
  summary: { ...ui.card, padding: 14, gap: 8 },
  summaryHeading: { gap: 3, paddingBottom: 6 },
  stateLine: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  stateDot: { width: 8, height: 8, borderRadius: 4 },
  model: { ...ui.card, gap: 8, padding: 14 },
  progress: { height: 8, borderRadius: radius.pill, backgroundColor: color.tint, overflow: 'hidden' },
  progressFill: { height: '100%', borderRadius: radius.pill, backgroundColor: color.accent },
  mode: { ...ui.card, flexDirection: 'row', alignItems: 'center', gap: 12, padding: 14 },
  modeText: { flex: 1, gap: 3 },
  state: { ...type.title, flexShrink: 1 },
  row: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'baseline', justifyContent: 'space-between', columnGap: 8,
    borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: color.border, paddingTop: 7 },
  rowLabel: { ...type.note, flexShrink: 1 },
  value: { ...type.body, ...type.number, fontWeight: '700', flexShrink: 1 },
  note: type.note,
  error: ui.error,
  action: { minHeight: 48 },
});
