import { baseUrl, fetchSignalApi } from './signalApi';
import React, { useEffect, useMemo, useState } from "react";
import { AppState, ScrollView, StyleSheet, Text, View } from "react-native";
import type { Intersection } from "./intersections";
import { timedSignal, nextPollMs, type Snapshot } from "./signalTiming";
import { intersectionReference } from './seoulSignalReference';
import { SignalReference } from './SignalReference';
import { ActionButton } from "./ActionButton";
import { CrosswalkSignalLegend } from './CrosswalkSignalLegend';
import { StatusTag } from "./StatusTag";
import { color, radius, type, ui } from "./uiTheme";
const directions: Record<string, string> = {
  nt: "북", ne: "북동", et: "동", se: "남동", st: "남", sw: "남서", wt: "서", nw: "북서",
};

type SignalRequest = { id: string };
type SignalResult = { request: SignalRequest; snapshot?: Snapshot; started: number; directions: string[]; error?: string };

export function useIntersectionSignal(id?: string) {
  const request = useMemo(() => id ? { id } : undefined, [id]);
  const [result, setResult] = useState<SignalResult>();
  const [now, setNow] = useState(() => Date.now());
  const [foreground, setForeground] = useState(AppState.currentState === "active");

  useEffect(() => {
    const subscription = AppState.addEventListener("change", state => {
      setResult(undefined);
      setNow(Date.now());
      setForeground(state === "active");
    });
    return () => subscription.remove();
  }, []);

  useEffect(() => {
    if (!request || !foreground || !baseUrl) return;
    let active = true;
    let timer: ReturnType<typeof setTimeout>;
    let controller: AbortController;
    const poll = async () => {
      controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), 15000);
      const started = Date.now();
      let delay = 10000;
      try {
        const response = await fetchSignalApi(`/signals/${encodeURIComponent(request.id)}`, {
          signal: controller.signal,
        });
        const data = await response.json();
        if (!active) return;
        if (!response.ok) {
          const retry = Number(data.retry_after);
          if (Number.isFinite(retry) && retry > 0) delay = Math.max(1000, retry * 1000);
          const error = typeof data.error === "string" ? data.error : "신호 조회에 실패했습니다.";
          setResult({ request, started, directions: [], error });
        } else if (data.id !== request.id || !Array.isArray(data.signals)) {
          throw new Error("Invalid response");
        } else {
          // Include request duration conservatively; never prolong an old green signal.
          const snapshot: Snapshot = data;
          setResult(previous => ({ request, snapshot, started, directions: [...new Set([
            ...(previous?.request === request ? previous.directions : []), ...snapshot.signals.map(signal => signal.direction),
          ])] }));
          setNow(Date.now());
          delay = nextPollMs(data, Date.now() - started);
        }
      } catch {
        if (!active) return;
        setResult({ request, started, directions: [], error: "신호 서버에 연결할 수 없습니다. 서버 실행과 주소를 확인해 주세요." });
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
  }, [request, foreground]);

  const current = foreground && result?.request === request ? result : undefined;
  return { snapshot: current?.snapshot, seenDirections: current?.directions ?? [], foreground, now,
    error: current?.error ?? (baseUrl ? undefined : "신호 서버 주소를 설정해 주세요."),
    elapsed: current ? Math.max(0, (now - current.started) / 1000) : 0 };
}

export function SignalPanel({ intersection, signal, showMapSignals, onClose }: {
  intersection: Intersection; signal: ReturnType<typeof useIntersectionSignal>; showMapSignals: boolean; onClose: () => void;
}) {
  const { snapshot, seenDirections, foreground, error, elapsed } = signal;

  return (
    <View style={styles.panel}>
      <View style={styles.header}>
        <Text style={styles.title}>{intersection.name}</Text>
        <ActionButton label="닫기" variant="ghost" accessibilityLabel="신호 정보 닫기" onPress={onClose} />
      </View>
      <Text style={styles.note}>itstId: {intersection.id}</Text>
      {showMapSignals && <CrosswalkSignalLegend />}
      {snapshot?.mock && <Text style={styles.warning}>테스트용 합성 신호 · 실제 신호가 아닙니다</Text>}
      <ScrollView style={styles.signals}>
        {!foreground ? <Text style={type.body}>앱으로 돌아오면 다시 조회해요.</Text> : error ? <Text style={ui.error}>{error}</Text> : !snapshot ?
          <Text style={type.body}>실시간 신호 조회 중…</Text> : snapshot.signals.length === 0 ?
            seenDirections.length === 0 ? <Text style={type.body}>현재 보행 신호 정보가 없어요. 다시 조회 중입니다.</Text> : null : null}
        {foreground && !error && snapshot && seenDirections.map(direction => {
              const phase = timedSignal(snapshot, direction, elapsed);
              const label = phase?.status === "green" ? "녹색" : phase?.status === "red" ? "적색" : "확인 불가";
              return <View key={direction} style={styles.row}>
                <Text style={styles.direction}>{directions[direction] ?? direction} ({direction})</Text>
                <View style={styles.signalValue}>
                  <StatusTag label={`${label}${phase ? ` · 약 ${Math.ceil(phase.remaining)}초` : ""}`}
                    tone={phase?.status === "green" ? "positive" : phase?.status === "red" ? "danger" : "neutral"} />
                </View>
              </View>;
            })}
        <SignalReference key={intersection.id} reference={intersectionReference(undefined, intersection)} />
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
  signals: { maxHeight: 340, marginVertical: 8 },
  row: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 12, paddingVertical: 8,
    borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: color.border },
  direction: { ...type.label, flexShrink: 1 },
  signalValue: { flexShrink: 1 },
});
