import React, { useEffect, useState } from 'react';
import { Image, StyleSheet, Text, View } from 'react-native';
import { getBoardPreview, type BoardConnection } from './fieldCapture';
import { color, radius, type, ui } from './uiTheme';

// A session refreshes its preview once per capture; the idle live view polls as fast as the board answers.
const sessionInterval = 1000;
const liveInterval = 120;
const requestTimeout = 5000;

export function CapturePreview({ connection, ready, online, active, live = false }: {
  connection: BoardConnection;
  ready: boolean;
  online: boolean;
  active: boolean;
  live?: boolean;
}) {
  // Two stacked layers: a new frame decodes in the hidden one and is shown only after it loads,
  // because swapping one Image's source on Android clears it to the background first.
  const [frames, setFrames] = useState<{ layers: [string | null, string | null]; front: 0 | 1 }>({ layers: [null, null], front: 0 });
  const [failed, setFailed] = useState(false);
  const photo = frames.layers[frames.front];

  useEffect(() => {
    if (!ready || !online || !active) return;
    let mounted = true;
    let nextRefresh: ReturnType<typeof setTimeout> | undefined;
    let request: AbortController | undefined;

    async function refresh() {
      request = new AbortController();
      const controller = request;
      const timeout = setTimeout(() => controller.abort(), requestTimeout);
      try {
        const jpeg = await getBoardPreview(connection, controller.signal);
        if (!mounted || controller.signal.aborted) return;
        setFrames(current => {
          const layers: [string | null, string | null] = [...current.layers];
          layers[current.front === 0 ? 1 : 0] = jpeg;
          return { ...current, layers };
        });
        setFailed(false);
      } catch {
        if (mounted) setFailed(true);
      } finally {
        clearTimeout(timeout);
        if (mounted) nextRefresh = setTimeout(() => void refresh(), live ? liveInterval : sessionInterval);
      }
    }

    void refresh();
    return () => {
      mounted = false;
      clearTimeout(nextRefresh);
      request?.abort();
    };
  }, [connection, ready, online, active, live]);

  const message = !online
    ? photo ? '연결 끊김 · 마지막 사진 표시 중' : '보드에 다시 연결되면 보여 드려요.'
    : failed
      ? photo ? '갱신 실패 · 다시 불러오는 중' : '사진 수신 실패 · 다시 불러오는 중'
      : photo ? null : live ? '카메라 켜는 중' : '첫 사진 대기 중';

  return <View style={styles.card}>
    <View style={styles.heading}>
      <Text accessibilityRole="header" style={type.label}>{live ? '카메라 미리보기' : '촬영 미리보기'}</Text>
      {live && photo && online && !failed && <View style={styles.liveBadge}><View style={styles.liveDot} /><Text style={styles.liveText}>실시간</Text></View>}
    </View>
    {(frames.layers[0] || frames.layers[1]) && <View style={styles.image} accessible accessibilityRole="image"
      accessibilityLabel={live ? '보드 카메라 실시간 화면' : '보드 카메라 최신 사진'}>
      {frames.layers.map((uri, index) => uri && <Image key={index} style={[StyleSheet.absoluteFill, index !== frames.front && styles.hidden]}
        resizeMode="contain" fadeDuration={0} source={{ uri }} onError={() => setFailed(true)}
        onLoad={() => setFrames(current => current.layers[index] === uri && current.front !== index
          ? { ...current, front: index as 0 | 1 } : current)} />)}
    </View>}
    {live && <Text style={type.note}>촬영 전 카메라 방향과 초점을 확인하세요.</Text>}
    {message && <Text style={type.note}>{message}</Text>}
  </View>;
}

const styles = StyleSheet.create({
  card: { ...ui.card, padding: 12, gap: 8 },
  heading: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8 },
  liveBadge: { flexDirection: 'row', alignItems: 'center', gap: 4, paddingHorizontal: 8, borderRadius: radius.pill, backgroundColor: color.dangerTint },
  liveDot: { width: 8, height: 8, borderRadius: 4, backgroundColor: color.error },
  liveText: { ...type.note, color: color.danger, fontWeight: '600' },
  image: { width: '100%', aspectRatio: 16 / 9, backgroundColor: color.text, borderRadius: radius.control, overflow: 'hidden' },
  hidden: { opacity: 0 },
});
