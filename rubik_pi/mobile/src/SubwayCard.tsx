import React, { useEffect, useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { baseUrl, fetchSignalApi } from './signalApi';
import { platformSeconds, subwayEstimate, type SubwayDirection } from './subwayTiming';
import { color, radius, type, ui } from './uiTheme';
import { formatEstimatedWait } from './walkingGuidance';

// Ported from the general app (mobile/src/SubwayCard.tsx); requests use the registered device token.
export function useSubwayDirections(station: string | null, active: boolean) {
  const [result, setResult] = useState<{ station: string; directions: SubwayDirection[]; error?: string } | null>(null);
  useEffect(() => {
    if (!station || !active) return;
    let stopped = false;
    let timer: ReturnType<typeof setTimeout>;
    const controller = new AbortController();
    async function refresh() {
      const request = new AbortController();
      const cancel = () => request.abort();
      controller.signal.addEventListener('abort', cancel);
      const timeout = setTimeout(cancel, 10000);
      try {
        if (!baseUrl) throw new Error('서버 주소가 설정되지 않았어요.');
        const response = await fetchSignalApi(`/subway/arrivals?station=${encodeURIComponent(station!)}`, { signal: request.signal });
        const data = await response.json();
        if (!response.ok || !Array.isArray(data.directions)) throw new Error(data.error || '열차 조회에 실패했어요.');
        if (!stopped) setResult({ station: station!, directions: data.directions });
      } catch (error) {
        if (!stopped) setResult({ station: station!, directions: [], error: error instanceof Error ? error.message : '열차 조회에 실패했어요.' });
      } finally {
        clearTimeout(timeout);
        controller.signal.removeEventListener('abort', cancel);
        if (!stopped) timer = setTimeout(refresh, 30000);
      }
    }
    void refresh();
    return () => { stopped = true; controller.abort(); clearTimeout(timer); };
  }, [station, active]);
  return active && result?.station === station ? result : null;
}

function duration(seconds: number) {
  const total = Math.ceil(seconds);
  return total >= 60 ? `${Math.floor(total / 60)}분 ${total % 60}초` : `${total}초`;
}

export function SubwayCard({ station, result, selection, onSelect, now, distance, speed, inside }: {
  station: string; result: ReturnType<typeof useSubwayDirections>; selection: SubwayDirection | null;
  onSelect: (value: SubwayDirection | null) => void; now: number; distance: number | null; speed: number | null; inside: number;
}) {
  const active = result?.directions.find(direction => direction.id === selection?.id);
  const estimate = subwayEstimate(active?.arrivals ?? [], now, distance, speed, inside);
  return <View style={styles.card}>
    <View style={styles.header}>
      <Text style={type.note}>지하철 · {station}역</Text>
      {selection && <Pressable accessibilityRole="button" onPress={() => onSelect(null)} hitSlop={8}>
        <Text style={styles.link}>방면 변경</Text>
      </Pressable>}
    </View>
    {selection && <Text style={type.label}>{selection.label}</Text>}
    {!result ? <Text style={type.body}>열차 조회 중…</Text> : result.error ? <Text style={type.note}>도착 정보를 불러오지 못했어요</Text> :
      !selection ? <>
        <Text style={type.label}>어느 방면으로 타세요?</Text>
        <View style={styles.choices}>{result.directions.map(direction => <Pressable key={direction.id} accessibilityRole="button"
          style={({ pressed }) => [styles.choice, pressed && ui.pressed]} onPress={() => onSelect(direction)}>
          <Text style={styles.link}>{direction.label}</Text>
        </Pressable>)}</View>
        {!result.directions.length && <Text style={type.body}>현재 도착정보가 없어요.</Text>}
      </> : <>
        <Text style={[type.label, type.number]}>{estimate.next === null ? '열차 도착시간 미정' : `가까운 열차 · ${duration(estimate.next)} 후 도착`}</Text>
        <Text style={type.body}>{estimate.wait !== null ? `${formatEstimatedWait(estimate.wait)} 대기 예상`
          : distance === null || (!speed && distance !== 0) ? '이동 정보 확인 중' : '탑승 가능한 열차 시간 확인 중'}</Text>
        {estimate.faster !== null && <Text style={styles.advice}>지금보다 빠르게 이동하면 {duration(estimate.faster)} 후 열차에 맞출 수 있어요.</Text>}
        <Text style={type.note}>역에서 승강장까지 약 {platformSeconds / 60}분 포함</Text>
      </>}
  </View>;
}

const styles = StyleSheet.create({
  card: { ...ui.card, backgroundColor: color.canvas, borderRadius: radius.control, padding: 10, gap: 3 },
  header: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  choices: { flexDirection: 'row', flexWrap: 'wrap', gap: 6 },
  choice: { ...ui.card, borderRadius: radius.control, paddingVertical: 8, paddingHorizontal: 10 },
  link: { ...type.label, color: color.route },
  advice: { ...type.body, color: color.warning, backgroundColor: color.warningTint, borderRadius: radius.control, padding: 8 },
});
