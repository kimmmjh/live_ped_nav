import React, { useEffect, useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { useForegroundWalk } from './useForegroundWalk';
import { estimateWait, projectProgress, smoothSpeed, usableFix, type Fix } from './walkingGuidance';
import { crossingDirection, directionNames as names, type RouteCrossing } from './routeCrossings';
import type { CrossingResponse } from './useRouteCrossingSignals';
import { crossingLabel } from './CrossingSignals';
import type { WalkingRoute } from './useWalkingRoute';
import { ActionButton } from './ActionButton';
import { color, radius, type, ui } from './uiTheme';
export function WalkingGuide({ route, crossings, responses, counts, onStop, onPosition }: {
  route: WalkingRoute; crossings: RouteCrossing[]; responses: Record<string, CrossingResponse>; counts: Record<string, number>; onStop: () => void; onPosition: (fix: Fix | null) => void;
}) {
  const { samples, receivedAt, error, foreground } = useForegroundWalk();
  const [clock, setClock] = useState(Date.now);
  const [passed, setPassed] = useState<string[]>([]);
  useEffect(() => { const timer = setInterval(() => setClock(Date.now()), 1000); return () => clearInterval(timer); }, []);
  const now = Math.max(clock, receivedAt);
  const fix = samples.at(-1) ?? null;
  const valid = foreground && !error && usableFix(fix, now);
  useEffect(() => { onPosition(valid ? fix : null); }, [fix, valid, onPosition]);
  const progress = valid ? projectProgress([fix.longitude, fix.latitude], route.coordinates) : null;
  const onRoute = !!progress && progress.gap <= 35;
  const speed = valid ? smoothSpeed(samples, now) : null;
  const next = onRoute ? crossings.find(c => c.endAlong + 5 >= progress!.along && !passed.includes(c.key)) : undefined;
  const distance = next && progress ? Math.max(0, next.along - progress.along) : null;
  const signal = next?.intersection ? responses[next.intersection.id] : undefined;
  const direction = next ? crossingDirection(next, signal?.data, counts[next.intersection?.id ?? '']) : undefined;
  const estimate = signal?.data && direction && distance !== null ? estimateWait(signal.data, direction,
    (now - signal.at) / 1000, distance, speed) : null;
  const slow = estimate !== null && estimate.wait >= 60;
  const remaining = progress ? Math.max(0, progress.total - progress.along) : null;
  return <View style={styles.panel}>
    <View style={styles.row}><Text style={styles.title}>도보 안내 · {speed === null ? '—' : (speed * 3.6).toFixed(1)} km/h</Text>
      <ActionButton label="종료" variant="ghost" onPress={onStop} /></View>
    {error ? <Text style={ui.error}>{error}</Text> : !foreground ? <Text style={type.body}>앱으로 돌아오면 안내를 이어서 해요.</Text> : !valid ?
      <Text style={type.body}>정확한 현재 위치와 속도를 확인하고 있어요.</Text> : !onRoute ?
      <Text style={styles.warning}>선택 경로에서 벗어났어요. 경로로 이동해 주세요.</Text> :
      <Text style={styles.distance}>남은 거리 약 {Math.round(remaining!)}m{remaining! < 10 ? ' · 경로 끝에 도착했습니다' : ''}</Text>}
    {next && distance !== null && <>
      <Text style={styles.note}>다음 {next.source === 'facility_candidate' ? '횡단 후보' : '횡단보도'}: {next.facilityName || next.intersection?.name || '신호 연결 미확인'} · 약 {Math.round(distance)}m</Text>
      {speed !== null && speed >= 0.3 && <Text style={styles.note}>현재 속도로 약 {Math.ceil(distance / speed)}초 후 도착</Text>}
      <Text style={styles.note}>자동 매칭(미검증) · {crossingLabel(next, signal, now, counts[next.intersection?.id ?? ''])}</Text>
      {signal?.data && <>
        {signal.data.mock && <Text style={styles.note}>모의 신호 · 대기 예측 없음</Text>}
        {direction && <Text style={slow ? styles.warning : styles.note} accessibilityLiveRegion="polite">
          {estimate ? `${names[direction]} 신호 기준 · 현재 속도로 이동하면 ${slow ? "1분 이상 대기 예상 · " : ""}약 ${Math.ceil(estimate.wait)}초` :
            '현재 정보로는 도착 시 대기시간을 예측할 수 없어요.'}
        </Text>}
      </>}
      <ActionButton label="이 횡단보도 건너뛰기" variant="secondary" style={styles.skip}
        onPress={() => setPassed(ids => [...ids, next.key])} />
    </>}
    {valid && onRoute && !next && <Text style={styles.note}>남은 횡단보도 없음</Text>}
  </View>;
}
const styles = StyleSheet.create({
  panel: { ...ui.card, ...ui.floating, position: 'absolute', left: 12, right: 12, bottom: 76, padding: 12 },
  row: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', gap: 6 },
  title: { ...type.label, ...type.number, fontSize: 16, flexShrink: 1 },
  distance: { ...type.label, ...type.number, color: color.accent },
  note: { ...type.note, ...type.number, marginTop: 5 },
  skip: { alignSelf: 'flex-start', marginTop: 8 },
  warning: { ...type.note, ...type.number, marginTop: 6, padding: 8, borderRadius: radius.control,
    backgroundColor: color.warningTint, color: color.warning, fontWeight: '700' },
});
