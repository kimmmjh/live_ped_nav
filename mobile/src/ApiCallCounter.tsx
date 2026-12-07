import React, { useEffect, useState } from "react";
import { AppState, StyleSheet, Text, View } from "react-native";

import { baseUrl, fetchSignalApi } from "./signalApi";
import { color, type } from "./uiTheme";
type Stats = { api_calls: number; mock: boolean };

export function ApiCallCounter() {
  const [stats, setStats] = useState<Stats | null>(null);
  const [connectionError, setConnectionError] = useState<string | null>(null);
  useEffect(() => {
    if (!baseUrl) return;
    let disposed = false;
    let generation = 0;
    let timer: ReturnType<typeof setTimeout>;
    let controller: AbortController | undefined;
    const stop = () => {
      generation += 1;
      clearTimeout(timer);
      controller?.abort();
    };
    const poll = async () => {
      if (disposed || AppState.currentState !== "active") return;
      const current = generation;
      const request = new AbortController();
      controller = request;
      let phase = "서버 응답 대기";
      const timeout = setTimeout(() => request.abort(), 15000);
      try {
        const response = await fetchSignalApi("/health", { signal: request.signal });
        phase = "응답 본문 읽기";
        if (!response.ok) throw new Error(`카운터 서버 오류 (HTTP ${response.status})`);
        const data = await response.json();
        if (!Number.isInteger(data?.api_calls)) {
          throw new Error("카운터 응답 형식 오류");
        }
        if (!disposed && current === generation) {
          setStats(data);
          setConnectionError(null);
        }
      } catch (error) {
        if (!disposed && current === generation) setConnectionError(request.signal.aborted
          ? `카운터 ${phase} 시간 초과 (15초)`
          : error instanceof Error ? error.message : "카운터 연결 실패");
      } finally {
        clearTimeout(timeout);
        if (!disposed && current === generation) timer = setTimeout(poll, 2000);
      }
    };
    const subscription = AppState.addEventListener("change", state => {
      stop();
      if (state === "active") void poll();
    });
    void poll();
    return () => { disposed = true; stop(); subscription.remove(); };
  }, []);

  const note = !baseUrl ? "서버 주소 미설정" : connectionError ? connectionError :
    stats ? (stats.mock ? "모의 모드" : null) : "연결 중…";

  return <View style={styles.panel} pointerEvents="none">
    <View style={styles.row}><Text style={styles.title}>T-Data 호출 횟수</Text>
      <Text style={styles.value}>{stats ? `${stats.api_calls}회` : "—"}</Text></View>
    {note && <Text style={styles.note}>{note}</Text>}
  </View>;
}

const styles = StyleSheet.create({
  panel: { paddingVertical: 4 },
  row: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 12 },
  value: { ...type.label, ...type.number, fontSize: 17, lineHeight: 24, fontWeight: "600", color: color.accent },
  title: { ...type.label, flexShrink: 1 },
  note: { ...type.note, marginTop: 3 },
});
