import { baseUrl, fetchSignalApi } from './signalApi';
import React, { useEffect, useState } from "react";
import { AppState, StyleSheet, Text, View } from "react-native";
import { color, type } from "./uiTheme";

type Stats = { api_calls: number; api_calls_day: string; mock: boolean };
const kstOffsetMs = 9 * 60 * 60 * 1000;
const dayMs = 24 * 60 * 60 * 1000;
const kstDay = (now = Date.now()) => new Date(now + kstOffsetMs).toISOString().slice(0, 10);

export function ApiCallCounter() {
  const [stats, setStats] = useState<Stats | null>(null);
  const [day, setDay] = useState(kstDay);
  const [unavailable, setUnavailable] = useState(false);
  useEffect(() => {
    if (!baseUrl) return;
    let disposed = false;
    let generation = 0;
    let timer: ReturnType<typeof setTimeout>;
    let midnightTimer: ReturnType<typeof setTimeout>;
    let controller: AbortController | undefined;
    const stop = () => {
      generation += 1;
      clearTimeout(timer);
      clearTimeout(midnightTimer);
      controller?.abort();
    };
    const scheduleMidnight = () => {
      const now = Date.now();
      setDay(kstDay(now));
      midnightTimer = setTimeout(scheduleMidnight, dayMs - (now + kstOffsetMs) % dayMs);
    };
    const poll = async () => {
      if (disposed || AppState.currentState !== "active") return;
      const current = generation;
      const requestDay = kstDay();
      const request = new AbortController();
      controller = request;
      const timeout = setTimeout(() => request.abort(), 5000);
      try {
        const response = await fetchSignalApi(`/health`, { signal: request.signal });
        const data = await response.json();
        if (!response.ok || !Number.isInteger(data.api_calls)) {
          throw new Error("Counter unavailable");
        }
        if (!disposed && current === generation) {
          setStats({ ...data, api_calls_day: data.api_calls_day ?? requestDay });
          setUnavailable(false);
        }
      } catch {
        if (!disposed && current === generation) setUnavailable(true);
      } finally {
        clearTimeout(timeout);
        if (!disposed && current === generation) timer = setTimeout(poll, 2000);
      }
    };
    const start = () => {
      scheduleMidnight();
      void poll();
    };
    const subscription = AppState.addEventListener("change", state => {
      stop();
      if (state === "active") start();
    });
    if (AppState.currentState === "active") start();
    return () => { disposed = true; stop(); subscription.remove(); };
  }, []);

  const note = !baseUrl ? "서버 주소 미설정" : unavailable ? "카운터 연결 끊김" :
    stats ? (stats.mock ? "모의 모드" : null) : "연결 중…";
  const count = stats ? (stats.api_calls_day === day ? stats.api_calls : 0) : null;

  return <View style={styles.panel} pointerEvents="none">
    <View style={styles.row}><Text style={styles.title}>T-Data 호출 횟수</Text>
      <Text style={styles.value}>{count === null ? "—" : `${count}회`}</Text></View>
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
