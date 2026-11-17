import React, { useEffect, useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { useForegroundWalk } from './useForegroundWalk';
import { estimateWait, projectProgress, smoothSpeed, usableFix, type Fix } from './walkingGuidance';
import { crossingDirection, directionNames as names, type RouteCrossing } from './routeCrossings';
import type { CrossingResponse } from './useRouteCrossingSignals';
import { crossingLabel } from './CrossingSignals';
import type { WalkingRoute } from './useWalkingRoute';
export function WalkingGuide({ route, crossings, responses, counts, onStop, onPosition }: {
  route: WalkingRoute; crossings: RouteCrossing[]; responses: Record<string, CrossingResponse>; counts: Record<string, number>; onStop: () => void; onPosition: (fix: Fix | null) => void;
}) {
  const { samples, error, foreground } = useForegroundWalk();
  const [now, setNow] = useState(Date.now);
  const [passed, setPassed] = useState<string[]>([]);
  useEffect(() => { const timer = setInterval(() => setNow(Date.now()), 1000); return () => clearInterval(timer); }, []);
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
      <Pressable accessibilityRole="button" onPress={onStop} style={styles.button}><Text>종료</Text></Pressable></View>
    {error ? <Text>{error}</Text> : !foreground ? <Text>앱으로 돌아오면 안내를 재개합니다.</Text> : !valid ?
      <Text>정확한 현재 위치와 속도를 확인 중입니다.</Text> : !onRoute ? <Text>선택 경로에서 벗어나 있습니다. 경로로 이동해 주세요.</Text> :
      <Text>남은 거리 약 {Math.round(remaining!)}m{remaining! < 10 ? ' · 경로 끝에 도착했습니다' : ''}</Text>}
    {next && distance !== null && <>
      <Text style={styles.note}>다음 {next.source === 'facility_candidate' ? '횡단 후보' : '횡단보도'}: {next.facilityName || next.intersection?.name || '신호 연결 미확인'} · 약 {Math.round(distance)}m</Text>
      {speed !== null && speed >= 0.3 && <Text style={styles.note}>현재 속도로 약 {Math.ceil(distance / speed)}초 후 도착</Text>}
      <Text style={styles.note}>자동 매칭(미검증) · {crossingLabel(next, signal, now, counts[next.intersection?.id ?? ''])}</Text>
      {signal?.data && <>
        {signal.data.mock && <Text style={styles.note}>모의 신호 · 실제 대기 예측은 하지 않습니다.</Text>}
        {direction && <Text style={slow ? styles.warning : styles.note} accessibilityLiveRegion="polite">
          {estimate ? `${names[direction]} 신호 기준 · 현재 속도로 이동하면 ${slow ? "1분 이상 대기 예상 · " : ""}약 ${Math.ceil(estimate.wait)}초` :
            '현재 정보로 도착 시 대기시간을 예측할 수 없습니다.'}
        </Text>}
      </>}
      <Pressable accessibilityRole="button" style={styles.button} onPress={() => setPassed(ids => [...ids, next.key])}>
        <Text style={styles.note}>이 횡단보도 건너뛰기</Text>
      </Pressable>
    </>}
    {valid && onRoute && !next && <Text style={styles.note}>앞으로 남은 횡단보도 태그가 없습니다.</Text>}
  </View>;
}
const styles = StyleSheet.create({
  panel: { position: 'absolute', left: 12, right: 12, bottom: 76, backgroundColor: 'white', padding: 14, borderRadius: 12 },
  row: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  title: { fontWeight: '700', fontSize: 16, color: '#0f172a' },
  note: { fontSize: 12, color: '#475569', marginTop: 6 },
  button: { padding: 8 }, direction: { padding: 10, marginTop: 8, marginRight: 6, backgroundColor: '#f1f5f9', borderRadius: 8 },
  chosen: { backgroundColor: '#ddd6fe' },
  warning: { marginTop: 8, padding: 10, borderRadius: 8, backgroundColor: '#fef3c7', color: '#92400e', fontWeight: '700' },
});
