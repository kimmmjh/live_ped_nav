import React, { useEffect, useState } from "react";
import { AppState, StyleSheet, Text, View } from "react-native";
import { color, type } from "./uiTheme";

const baseUrl = process.env.EXPO_PUBLIC_SIGNAL_API_URL?.replace(/\/$/, "");
type Stats = { api_calls: number; mock: boolean };

export function ApiCallCounter() {
  const [stats, setStats] = useState<Stats | null>(null);
  const [unavailable, setUnavailable] = useState(false);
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
      const timeout = setTimeout(() => request.abort(), 5000);
      try {
        const response = await fetch(`${baseUrl}/health`, { signal: request.signal });
        const data = await response.json();
        if (!response.ok || !Number.isInteger(data.api_calls)) {
          throw new Error("Counter unavailable");
        }
        if (!disposed && current === generation) {
          setStats(data);
          setUnavailable(false);
        }
      } catch {
        if (!disposed && current === generation) setUnavailable(true);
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

  const note = !baseUrl ? "서버 주소 미설정" : unavailable ? "카운터 연결 끊김" :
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
