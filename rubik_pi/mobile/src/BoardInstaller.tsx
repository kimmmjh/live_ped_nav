import { useKeepAwake } from 'expo-keep-awake';
import React, { useEffect, useRef, useState } from 'react';
import { Platform, Pressable, StyleSheet, Text, TextInput, View } from 'react-native';
import { ActionButton } from './ActionButton';
import {
  checkBoardQualcomm, installBoard, SetupError, setupSizeMB, validateSetupRequest,
  type QualcommStatus, type SetupProgress, type SetupResult, type SetupStep,
} from './boardSetup';
import { setupBundleBytes } from './boardSetupBundle';
import { color, radius, type, ui } from './uiTheme';

const steps: { key: SetupStep; label: string }[] = [
  { key: 'connect', label: '보드 접속과 권한 확인' },
  { key: 'upload', label: '설치 파일 전송' },
  { key: 'check', label: '설치 파일 확인' },
  { key: 'install', label: '패키지·코드·서비스 설치 (몇 분 걸려요)' },
  { key: 'done', label: '완료' },
];

function KeepScreenOn() {
  useKeepAwake('board-install');
  return null;
}

/** Installs the field-capture service on a fresh board over SSH, then hands the connection back. */
export function BoardInstaller({ onInstalled, disabled, initialHost = '', initiallyExpanded = false }: {
  onInstalled: (result: SetupResult) => void;
  disabled?: boolean;
  initialHost?: string;
  initiallyExpanded?: boolean;
}) {
  const [expanded, setExpanded] = useState(initiallyExpanded);
  const [host, setHost] = useState(initialHost);
  const [username, setUsername] = useState('ubuntu');
  const [password, setPassword] = useState('');
  const [boardId, setBoardId] = useState('');
  const [progress, setProgress] = useState<SetupProgress | null>(null);
  const [checkedQualcomm, setCheckedQualcomm] = useState<QualcommStatus | null>(null);
  const [running, setRunning] = useState<'check' | 'install' | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [errorLog, setErrorLog] = useState<string[]>([]);
  const [warnings, setWarnings] = useState<string[]>([]);
  const job = useRef<AbortController | null>(null);

  useEffect(() => () => job.current?.abort(), []);

  async function start(kind: 'check' | 'install') {
    const request = { host, username, password, boardId };
    const invalid = validateSetupRequest({ ...request, boardId: kind === 'install' ? boardId : '' });
    setError(invalid);
    setErrorLog([]);
    setWarnings([]);
    if (invalid) return;
    setCheckedQualcomm(null);
    setProgress(null);
    const controller = new AbortController();
    job.current = controller;
    setRunning(kind);
    try {
      if (kind === 'check') {
        const status = await checkBoardQualcomm(request);
        if (!controller.signal.aborted) setCheckedQualcomm(status);
        return;
      }
      const result = await installBoard(request, controller.signal, setProgress);
      setPassword('');
      setWarnings(result.warnings);
      onInstalled(result);
    } catch (failure) {
      if (!controller.signal.aborted || failure instanceof SetupError) {
        setError(failure instanceof Error ? failure.message : '보드 작업을 완료하지 못했습니다.');
        setErrorLog(failure instanceof SetupError ? failure.log.slice(-12) : []);
      }
    } finally {
      job.current = null;
      setRunning(null);
    }
  }

  const current = progress ? steps.findIndex(step => step.key === progress.step) : -1;
  const uploadPct = progress ? Math.min(100, Math.floor(progress.uploadedBytes * 100 / setupBundleBytes)) : 0;
  const log = error ? errorLog : progress?.log.slice(-12) ?? [];
  const qualcomm = checkedQualcomm ?? progress?.qualcomm;

  return <View style={styles.box}>
    {running && <KeepScreenOn />}
    <Pressable accessibilityRole="button" accessibilityLabel="휴대폰으로 새 보드 설치 (권장)" accessibilityState={{ expanded }}
      onPress={() => setExpanded(value => !value)} style={({ pressed }) => [styles.toggle, pressed && ui.pressed]}>
      <Text style={styles.title}>휴대폰으로 새 보드 설치 (권장)</Text>
      <Text style={styles.note}>{expanded ? '접기' : '펼치기'}</Text>
    </Pressable>
    {!expanded && <Text style={styles.note}>Ubuntu와 Tailscale만 설치된 보드를 이 휴대폰에서 바로 준비할 수 있어요.</Text>}
    {expanded && <>
      <Text style={styles.note}>
        보드가 인터넷과 Tailscale에 연결돼 있고, 이 휴대폰도 같은 Tailscale에 로그인돼 있어야 합니다. 앱에 포함된 설치 파일(약 {setupSizeMB}MB)을 SSH로 보내 설치해요.
      </Text>
      <Field label="보드 주소 (Tailscale IP)" value={host} onChange={value => {
        setHost(value); setCheckedQualcomm(null); setProgress(null);
      }} placeholder="100.64.0.10" editable={!running} keyboardType="numbers-and-punctuation" />
      <Field label="Ubuntu 계정" value={username} onChange={setUsername} placeholder="ubuntu" editable={!running} />
      <Field label="비밀번호" value={password} onChange={setPassword} editable={!running} secure />
      <Field label="보드 이름 (선택)" value={boardId} onChange={setBoardId} placeholder="rubik-02" editable={!running} />
      <Text style={styles.note}>비밀번호는 SSH 접속과 sudo 설치에 쓰며 휴대폰에 저장하지 않아요. Qualcomm 점검은 패키지와 장치 상태를 조회합니다.</Text>
      {qualcomm && <QualcommCheckResult status={qualcomm} installation={Boolean(progress)} />}
      {progress && <View style={styles.steps} accessibilityLiveRegion="polite">
        {steps.map((step, index) => {
          const state = error && index === current ? 'failed' : index < current || progress.step === 'done' ? 'done' : index === current ? 'active' : 'waiting';
          return <View key={step.key} style={styles.stepRow}>
            <Text style={[styles.stepMark, state === 'done' && styles.ok, state === 'failed' && styles.bad]}>
              {state === 'done' ? '✓' : state === 'active' ? '…' : state === 'failed' ? '!' : '·'}</Text>
            <Text style={[styles.stepLabel, state === 'waiting' && styles.waiting]}>
              {step.label}{step.key === 'upload' && index === current && !error ? ` ${uploadPct}%` : ''}</Text>
          </View>;
        })}
      </View>}
      {log.length > 0 && <Text selectable style={styles.log}>{log.join('\n')}</Text>}
      {error && <Text accessibilityRole="alert" style={styles.error}>{error}</Text>}
      {warnings.length > 0 && <Text style={styles.warning}>{`설치 중 확인할 점:\n${warnings.join('\n')}`}</Text>}
      {!running && <ActionButton variant="secondary" label="Qualcomm 패키지 확인" onPress={() => void start('check')} disabled={disabled} />}
      {running === 'check' && <Text style={styles.note} accessibilityLiveRegion="polite">Qualcomm 패키지 확인 중…</Text>}
      {running === 'install'
        ? <ActionButton variant="secondary" label="취소" onPress={() => job.current?.abort()} />
        : <ActionButton label="설치 시작" onPress={() => void start('install')} disabled={disabled || Boolean(running)} />}
    </>}
  </View>;
}

function QualcommCheckResult({ status, installation }: { status: QualcommStatus; installation: boolean }) {
  const missing = status.packages.some(item => item.version === null);
  return <View style={styles.steps} accessibilityLiveRegion="polite">
    <Text style={styles.label}>{installation ? '설치 전 Qualcomm 상태' : 'Qualcomm 점검 결과'}</Text>
    {status.packages.map(({ name, version }) => <Text key={name} style={styles.note}>
      {name} · {version ? `설치됨 (${version})` : '미설치'}
    </Text>)}
    <Text style={styles.note}>QNN HTP 라이브러리 · {status.htp ? '있음' : '없음'}</Text>
    <Text style={styles.note}>FastRPC cDSP 장치 · {status.cdsp ? '있음' : '없음'}</Text>
    {missing && <Text style={styles.warning}>미설치 패키지는 설치 시작 시 보드에서 내려받습니다.</Text>}
    {!status.cdsp && <Text style={styles.warning}>패키지를 방금 설치했다면 보드를 재부팅한 뒤 cDSP 장치를 다시 확인하세요.</Text>}
  </View>;
}

function Field({ label, value, onChange, placeholder, editable, secure, keyboardType }: {
  label: string; value: string; onChange: (value: string) => void; placeholder?: string; editable: boolean; secure?: boolean;
  keyboardType?: 'default' | 'numbers-and-punctuation';
}) {
  return <View style={styles.field}>
    <Text style={styles.label}>{label}</Text>
    <TextInput accessibilityLabel={label} value={value} onChangeText={onChange} placeholder={placeholder}
      placeholderTextColor={color.muted} selectionColor={color.accent} editable={editable} secureTextEntry={secure}
      autoCapitalize="none" autoCorrect={false} keyboardType={keyboardType ?? 'default'} style={ui.input} />
  </View>;
}

const styles = StyleSheet.create({
  box: { backgroundColor: color.canvas, borderRadius: radius.control, padding: 10, gap: 8 },
  toggle: { minHeight: 44, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8, borderRadius: radius.control },
  title: { ...type.label, flexShrink: 1 },
  label: type.label,
  note: type.note,
  field: { gap: 4 },
  steps: { ...ui.card, padding: 10, gap: 4 },
  stepRow: { flexDirection: 'row', gap: 8, alignItems: 'flex-start' },
  stepMark: { ...type.label, width: 16, textAlign: 'center', color: color.muted },
  stepLabel: { ...type.body, flex: 1 },
  waiting: { color: color.muted },
  ok: { color: color.textSuccess },
  bad: { color: color.textError },
  log: { ...type.note, color: color.text, backgroundColor: color.surface, borderRadius: radius.control, padding: 8,
    fontFamily: Platform.select({ android: 'monospace', ios: 'Menlo' }), fontSize: 11, lineHeight: 15 },
  error: ui.error,
  warning: { ...type.body, backgroundColor: color.warningTint, color: color.warning, borderRadius: radius.control, padding: 10 },
});
