import React, { useEffect, useState } from 'react';
import { Image, StyleSheet, Text, View } from 'react-native';
import { getBoardPreview, type BoardConnection } from './fieldCapture';
import { color, radius, type, ui } from './uiTheme';

const refreshInterval = 1800;
const requestTimeout = 4000;

export function CapturePreview({ connection, ready, online, active }: {
  connection: BoardConnection;
  ready: boolean;
  online: boolean;
  active: boolean;
}) {
  const [photo, setPhoto] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);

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
        setPhoto(jpeg);
        setFailed(false);
      } catch {
        if (mounted) setFailed(true);
      } finally {
        clearTimeout(timeout);
        if (mounted) nextRefresh = setTimeout(() => void refresh(), refreshInterval);
      }
    }

    void refresh();
    return () => {
      mounted = false;
      clearTimeout(nextRefresh);
      request?.abort();
    };
  }, [connection, ready, online, active]);

  const message = !online
    ? photo ? '연결이 끊겨 마지막으로 받은 사진을 표시합니다.' : '보드에 다시 연결되면 사진이 표시됩니다.'
    : failed
      ? photo ? '사진 갱신에 실패했습니다. 다시 불러오는 중입니다.' : '사진을 받지 못했습니다. 다시 불러오는 중입니다.'
      : photo ? null : '첫 사진을 기다리는 중입니다.';

  return <View style={styles.card}>
    <Text accessibilityRole="header" style={type.label}>촬영 미리보기</Text>
    {photo && <Image accessibilityLabel="보드 카메라 최신 사진" style={styles.image}
      resizeMode="contain" source={{ uri: photo }} onError={() => { setPhoto(null); setFailed(true); }} />}
    {message && <Text style={type.note}>{message}</Text>}
  </View>;
}

const styles = StyleSheet.create({
  card: { ...ui.card, padding: 12, gap: 8 },
  image: { width: '100%', aspectRatio: 16 / 9, backgroundColor: color.text, borderRadius: radius.control },
});
