import React, { useEffect, useState } from "react";
import { AppState, ScrollView, StyleSheet, Text, View } from "react-native";
import type { Intersection } from "./intersections";
import { displaySignal, nextPollMs, isInvalidSignalData, type Evidence, type Snapshot } from "./signalTiming";
import { ActionButton } from "./ActionButton";
import { StatusTag } from "./StatusTag";
import { color, radius, type, ui } from "./uiTheme";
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
          if (Number.isFinite(retry) && retry > 0) delay = Math.max(1000, retry * 1000);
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
        <ActionButton label="닫기" variant="ghost" accessibilityLabel="신호 정보 닫기" onPress={onClose} />
      </View>
      <Text style={styles.note}>itstId: {intersection.id}</Text>
      {snapshot?.data.mock && <Text style={styles.warning}>테스트용 합성 신호 · 실제 신호가 아닙니다</Text>}
      <ScrollView style={styles.signals}>
        {!foreground ? <Text style={type.body}>앱으로 돌아오면 다시 조회합니다.</Text> : error ? <Text style={ui.error}>{error}</Text> : !snapshot ?
          <Text style={type.body}>실시간 신호 조회 중…</Text> : snapshot.data.signals.length === 0 ?
            Object.keys(evidence).length === 0 ? <Text style={type.body}>현재 보행 신호 정보가 없습니다. 다시 조회 중입니다.</Text> : null : null}
        {foreground && !error && snapshot &&
            [...snapshot.data.signals, ...Object.keys(evidence)
              .filter(direction => !snapshot.data.signals.some(s => s.direction === direction))
              .map(direction => ({ direction, status: "unknown", remaining_seconds: null }))].map(signal => {
              const usable = fresh && (signal.remaining_seconds !== null ||
                (snapshot.data.data_age_seconds !== null &&
                 snapshot.data.data_age_seconds + elapsed <= snapshot.data.max_age_seconds));
              const { status, remaining } = displaySignal(signal, usable, elapsed, evidence[signal.direction], now);
              const label = status === "green" ? "녹색" : status === "red" ? "적색" :
                isInvalidSignalData(signal, snapshot.data) ? "invalid data" : "확인 불가";
              return <View key={signal.direction} style={styles.row}>
                <Text style={styles.direction}>{directions[signal.direction] ?? signal.direction} ({signal.direction})</Text>
                <View style={styles.signalValue}>
                  <StatusTag label={`${label}${status !== "unknown" && remaining !== null ? ` · 약 ${Math.ceil(remaining)}초` : ""}`}
                    tone={status === "green" ? "positive" : status === "red" ? "danger" : "neutral"} />
                </View>
              </View>;
            })}
      </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  panel: { ...ui.floating, position: "absolute", bottom: 0, left: 0, right: 0, backgroundColor: color.surface,
    padding: 16, paddingBottom: 72, borderTopLeftRadius: radius.card, borderTopRightRadius: radius.card,
    borderTopWidth: 1, borderColor: color.border },
  header: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 8 },
  title: { ...type.title, flex: 1 },
  note: { ...type.note, ...type.number, marginVertical: 4 },
  warning: { ...type.note, backgroundColor: color.warningTint, color: color.warning,
    borderRadius: radius.control, padding: 8, fontWeight: "700", marginVertical: 6 },
  signals: { maxHeight: 220, marginVertical: 8 },
  row: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 12, paddingVertical: 8,
    borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: color.border },
  direction: { ...type.label, flexShrink: 1 },
  signalValue: { flexShrink: 1 },
});
