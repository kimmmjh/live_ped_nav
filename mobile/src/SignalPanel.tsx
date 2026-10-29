import React, { useEffect, useState } from "react";
import { AppState, Pressable, ScrollView, StyleSheet, Text, View } from "react-native";
import type { Intersection } from "./intersections";
import { displaySignal, nextPollMs, unknownReason, type Evidence, type Snapshot } from "./signalTiming";
const directions: Record<string, string> = {
  nt: "북", ne: "북동", et: "동", se: "남동", st: "남", sw: "남서", wt: "서", nw: "북서",
};
const baseUrl = process.env.EXPO_PUBLIC_SIGNAL_API_URL?.replace(/\/$/, "");

export function SignalPanel({ intersection, onClose }: { intersection: Intersection; onClose: () => void }) {
  const [snapshot, setSnapshot] = useState<{ data: Snapshot; received: number } | null>(null);
  const [evidence, setEvidence] = useState<Record<string, Evidence>>({});
  const [error, setError] = useState<string | null>(baseUrl ? null :
    "mobile/.env.local에 EXPO_PUBLIC_SIGNAL_API_URL을 설정하고 Expo를 다시 시작해 주세요.");
  const [now, setNow] = useState(() => Date.now());
  const [foreground, setForeground] = useState(AppState.currentState === "active");

  useEffect(() => {
    const subscription = AppState.addEventListener("change", state => {
      setSnapshot(null);
      setEvidence({});
      if (baseUrl) setError(null);
      setForeground(state === "active");
    });
    return () => subscription.remove();
  }, []);

  useEffect(() => {
    if (!foreground || !baseUrl) return;
    let active = true;
    let timer: ReturnType<typeof setTimeout>;
    let controller: AbortController;
    const poll = async () => {
      controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), 15000);
      const started = Date.now();
      let delay = 10000;
      try {
        const response = await fetch(`${baseUrl}/signals/${encodeURIComponent(intersection.id)}`, {
          signal: controller.signal,
        });
        const data = await response.json();
        if (!active) return;
        if (!response.ok) {
          const retry = Number(data.retry_after);
          if (Number.isFinite(retry)) delay = Math.max(10000, retry * 1000);
          setSnapshot(null);
          setEvidence({});
          setError(typeof data.error === "string" ? data.error : "신호 조회에 실패했습니다.");
        } else if (data.id !== intersection.id || !Array.isArray(data.signals)) {
          throw new Error("Invalid response");
        } else {
          // Include request duration conservatively; never prolong an old green signal.
          setSnapshot({ data, received: started });
          setNow(Date.now());
          delay = nextPollMs(data, Date.now() - started);
          setEvidence(previous => {
            const next = { ...previous };
            for (const signal of (data as Snapshot).signals) {
              if (data.fresh && (signal.status === "red" || signal.status === "green") &&
                  signal.remaining_seconds !== null && signal.remaining_seconds > 0) {
                next[signal.direction] = { status: signal.status, expires: started + signal.remaining_seconds * 1000 };
              } else if (signal.status !== "unknown") {
                delete next[signal.direction];
              }
            }
            return next;
          });
          setError(null);
        }
      } catch {
        if (!active) return;
        setSnapshot(null);
        setEvidence({});
        setError("신호 서버에 연결할 수 없습니다. 서버 실행과 주소를 확인해 주세요.");
      } finally {
        clearTimeout(timeout);
        if (active) timer = setTimeout(poll, delay);
      }
    };
    void poll();
    const ticker = setInterval(() => setNow(Date.now()), 1000);
    return () => {
      active = false;
      clearTimeout(timer);
      clearInterval(ticker);
      controller?.abort();
    };
  }, [intersection.id, foreground]);

  const elapsed = snapshot ? Math.max(0, (now - snapshot.received) / 1000) : 0;
  const fresh = !!snapshot?.data.fresh;

  return (
    <View style={styles.panel}>
      <View style={styles.header}>
        <Text style={styles.title}>{intersection.name}</Text>
        <Pressable onPress={onClose} accessibilityRole="button" accessibilityLabel="신호 정보 닫기" style={styles.close}>
          <Text>닫기</Text>
        </Pressable>
      </View>
      <Text style={styles.note}>교차로 {intersection.id} · 교차로 중심 위치</Text>
      {snapshot?.data.mock && <Text style={styles.warning}>테스트용 합성 신호 · 실제 신호가 아닙니다</Text>}
      <ScrollView style={styles.signals}>
        {!foreground ? <Text>앱으로 돌아오면 다시 조회합니다.</Text> : error ? <Text>{error}</Text> : !snapshot ?
          <Text>실시간 신호 조회 중…</Text> : snapshot.data.signals.length === 0 ?
            Object.keys(evidence).length === 0 ? <Text>현재 보행 신호 정보가 없습니다. 다시 조회 중입니다.</Text> : null : null}
        {foreground && !error && snapshot &&
            [...snapshot.data.signals, ...Object.keys(evidence)
              .filter(direction => !snapshot.data.signals.some(s => s.direction === direction))
              .map(direction => ({ direction, status: "unknown", remaining_seconds: null }))].map(signal => {
              const usable = fresh && (signal.remaining_seconds !== null ||
                (snapshot.data.data_age_seconds !== null &&
                 snapshot.data.data_age_seconds + elapsed <= snapshot.data.max_age_seconds));
              const { status, remaining } = displaySignal(signal, usable, elapsed, evidence[signal.direction], now);
              const color = status === "green" ? "#15803d" : status === "red" ? "#b91c1c" : "#64748b";
              const label = status === "green" ? "녹색" : status === "red" ? "적색" : "확인 불가";
              return <View key={signal.direction} style={styles.row}>
                <Text>{directions[signal.direction] ?? signal.direction} ({signal.direction})</Text>
                <View style={styles.signalValue}>
                  <Text style={{ color, fontWeight: "700", textAlign: "right" }}>{label}{status !== "unknown" && remaining !== null ? ` · 약 ${Math.ceil(remaining)}초` : ""}</Text>
                  {status === "unknown" && <Text style={styles.reason}>
                    {unknownReason(signal, snapshot.data, elapsed, evidence[signal.direction], now)}
                  </Text>}
                </View>
              </View>;
            })}
      </ScrollView>
      <Text style={styles.note}>방향은 API의 신호 그룹입니다. 실제 횡단보도 신호를 확인하세요.</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  panel: { position: "absolute", bottom: 0, left: 0, right: 0, backgroundColor: "white", padding: 20, paddingBottom: 36, borderTopLeftRadius: 20, borderTopRightRadius: 20 },
  header: { flexDirection: "row", alignItems: "center", justifyContent: "space-between" },
  title: { fontSize: 19, fontWeight: "700", flex: 1 },
  close: { padding: 12 },
  note: { fontSize: 12, color: "#475569", marginVertical: 6 },
  warning: { color: "#b45309", fontWeight: "700", marginVertical: 6 },
  signals: { maxHeight: 220, marginVertical: 8 },
  row: { flexDirection: "row", justifyContent: "space-between", paddingVertical: 10 },
  signalValue: { flex: 1, marginLeft: 16, alignItems: "flex-end" },
  reason: { marginTop: 4, fontSize: 12, color: "#64748b", textAlign: "right" },
});
