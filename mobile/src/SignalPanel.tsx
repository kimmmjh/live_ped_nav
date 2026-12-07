import React, { useEffect, useMemo, useState } from "react";
import { AppState, Pressable, ScrollView, StyleSheet, Text, View } from "react-native";
import { IconButton } from "./Icon";
import { StatusTag } from "./StatusTag";
import { color, radius, type, ui } from "./uiTheme";
import type { Intersection } from "./intersections";
import { transitionColor, observedPhase, phaseText, displaySignal, nextPollMs, isInvalidSignalData, type Evidence, type Snapshot } from "./signalTiming";
import { useIntersectionCrossings } from './useIntersectionCrossings';
import { mapCrossingSignals, type MapCrossingSignal } from './mapCrossingSignals';
import type { CrossingResponse } from './useRouteCrossingSignals';
import { cycleSignal, type SignalCycle } from './signalCycles';
import { crossingDirection, directionNames, type RouteCrossing } from './routeCrossings';
import { crossingDisplay } from './crossingDisplay';
import { baseUrl, fetchSignalApi } from './signalApi';

export function SignalPanel({ routeCrossings, cycles, cached, intersection, onClose, selectedKey, onShowAll, onLayerChange }: {
  routeCrossings:RouteCrossing[]; cycles:Record<string,SignalCycle>; cached?:CrossingResponse; intersection: Intersection; onClose: () => void; selectedKey:string|null; onShowAll:()=>void;
  onLayerChange:(layer:{id:string;lines:MapCrossingSignal[]})=>void;
}) {
  const [pendingSince,setPendingSince]=useState<number>();
  const pending=pendingSince!==undefined;
  const physical=useIntersectionCrossings(intersection);
  const [liveSnapshot, setSnapshot] = useState<{ data: Snapshot; received: number } | null>(null);
  const [evidence, setEvidence] = useState<Record<string, Evidence>>({});
  const [error, setError] = useState<string | null>(baseUrl ? null :
    "mobile/.env.local에 EXPO_PUBLIC_SIGNAL_API_URL을 설정하고 Expo를 다시 시작해 주세요.");
  const [now, setNow] = useState(() => Date.now());
  const [foreground, setForeground] = useState(AppState.currentState === "active");

  const snapshot=useMemo(()=>{
    if(cached?.data && (!liveSnapshot || cached.at>liveSnapshot.received))
      return {data:cached.data,received:cached.at};
    return liveSnapshot;
  },[cached,liveSnapshot]);
  const directions=snapshot?.data.signals??[];
  const complete=directions.length>0&&directions.every(s=>{
    const cycle=cycles[`${intersection.id}:${s.direction}`];
    return cycle?.redSeconds&&cycle.greenSeconds&&cycle.phaseStartedAt!==undefined&&!cycle.verification;
  });
  useEffect(()=>{
    if(!foreground)return;
    const ticker=setInterval(()=>setNow(Date.now()),1000);
    return ()=>clearInterval(ticker);
  },[foreground]);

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
    if (!foreground || !baseUrl || complete) return;
    let active = true;
    let timer: ReturnType<typeof setTimeout>;
    let controller: AbortController;
    const poll = async () => {
      if(active)setPendingSince(Date.now());
      controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), 15000);
      const started = Date.now();
      let delay = 10000;
      try {
        const response = await fetchSignalApi(`/signals/${encodeURIComponent(intersection.id)}`, {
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
              if (!isInvalidSignalData(signal,data) && data.fresh && (signal.status === "red" || signal.status === "green") &&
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
        if(active)setPendingSince(undefined);
        if (active) timer = setTimeout(poll, delay);
      }
    };
    void poll();
    return () => {
      active = false;
      clearTimeout(timer);
      controller?.abort();
    };
  }, [intersection.id, foreground, complete]);

  const mapCrossings=useMemo(()=>{
    const active=new Map(routeCrossings.filter(c=>c.intersection?.id===intersection.id && c.roadIds?.length).map(c=>[c.key,c]));
    return physical?.crossings.map(c=>active.get(c.key)??c)??[];
  },[physical,routeCrossings,intersection.id]);
  const lines=useMemo(()=>mapCrossingSignals(mapCrossings,foreground&&!error?snapshot:null,evidence,now,pending).map(line=>{
    const direction=crossingDirection(line.crossing,snapshot?.data);
    const predicted=foreground&&line.crossing.hasSignal&&direction&&cycleSignal(cycles[`${intersection.id}:${direction}`],now);
    return predicted?{...line,...predicted,invalid:false}:line;
  }),[mapCrossings,foreground,error,snapshot,evidence,now,pending,cycles,intersection.id]);
  useEffect(()=>{onLayerChange({id:intersection.id,lines});},[intersection.id,lines,onLayerChange]);
  const multiple=(snapshot?.data.signals.length??0)>1 || lines.some(line=>line.crossing.referenceDirection!==undefined);
  const chosen=multiple?lines.find(line=>line.crossing.key===selectedKey):undefined;
  const overview=(snapshot?.data.signals??[]).map((signal,index)=>{
    const invalid=isInvalidSignalData(signal,snapshot!.data);
    const elapsed=Math.max(0,(now-snapshot!.received)/1000);
    const usable=foreground&&!error&&snapshot!.data.fresh&&!invalid&&(signal.remaining_seconds!==null||
      (snapshot!.data.data_age_seconds!==null&&snapshot!.data.data_age_seconds+elapsed<=snapshot!.data.max_age_seconds));
    const predicted=foreground?cycleSignal(cycles[`${intersection.id}:${signal.direction}`],now):null;
    const shown=predicted??(foreground&&!error?observedPhase(signal,snapshot!.data,elapsed):null)??(foreground&&!error?transitionColor(signal,snapshot!.data,snapshot!.received,now,pendingSince):null)??displaySignal(signal,usable,elapsed,invalid?undefined:evidence[signal.direction],now,pending);
    return {key:signal.direction,label:directionNames[signal.direction]??`신호 ${index+1}`,...shown,invalid};
  });
  const rows=chosen?[{key:chosen.crossing.key,label:`${crossingDisplay(chosen.crossing).label} · ${crossingDisplay(chosen.crossing).axis}`,
    status:chosen.status,remaining:chosen.remaining,invalid:chosen.invalid}]:overview;

  return (
    <View style={styles.panel}>
      <View style={ui.handle} />
      <View style={styles.header}>
        <Text accessibilityRole="header" style={styles.title}>{intersection.name}</Text>
        <IconButton name="close" label="신호 정보 닫기" onPress={onClose} />
      </View>
      <Text style={styles.note}>itstId: {intersection.id}</Text>
      {physical?.error&&<Text style={styles.note}>{physical.error}</Text>}
      {snapshot?.data.mock && <Text style={styles.warning}>테스트용 합성 신호 · 실제 신호가 아닙니다</Text>}
      <ScrollView style={styles.signals}>
        {!foreground ? <Text style={type.body}>앱으로 돌아오면 다시 조회합니다.</Text> : error ? <Text style={ui.error}>{error}</Text> : !snapshot ?
          <Text style={type.body}>신호 조회 중…</Text> : snapshot.data.signals.length === 0 ?
            Object.keys(evidence).length === 0 ? <Text style={type.body}>현재 보행 신호 정보가 없습니다. 다시 조회 중입니다.</Text> : null : null}
        {chosen&&<View style={styles.header}>
          <Text style={styles.note}>선택한 횡단보도</Text>
          <Pressable accessibilityRole="button" onPress={onShowAll} hitSlop={4}
            style={({ pressed }) => [styles.showAll, pressed && ui.pressed]}><Text style={styles.showAllText}>전체 보기</Text></Pressable>
        </View>}
        {rows.map(row=>{
          const label=row.status!=='unknown'?phaseText(row.status):row.invalid?'invalid data':'확인 불가';
          return <View key={row.key} style={styles.row}>
            <Text style={styles.direction}>{row.label}</Text>
            <View style={styles.signalValue}>
              <StatusTag label={`${label}${row.status!=='unknown'&&row.remaining!==null?` · ${Math.ceil(row.remaining)}초 남음`:''}`}
                tone={row.status==='green'?'positive':row.status==='red'?'danger':'neutral'} />
            </View>
          </View>;
        })}
      </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  panel: { ...ui.sheet, position: "absolute", bottom: 0, left: 0, right: 0, padding: 16, paddingTop: 10, paddingBottom: 72 },
  header: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 8 },
  title: { ...type.title, flex: 1 },
  note: { ...type.note, ...type.number, marginVertical: 4 },
  warning: { ...type.note, backgroundColor: color.warningTint, color: color.warning,
    borderRadius: radius.control, padding: 8, fontWeight: "700", marginVertical: 6 },
  signals: { maxHeight: 260, marginVertical: 8 },
  showAll: { minHeight: 44, justifyContent: "center", paddingHorizontal: 12, borderRadius: radius.control },
  showAllText: { ...type.label, color: color.accent },
  row: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 12, paddingVertical: 8,
    borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: color.border },
  direction: { ...type.label, flexShrink: 1 },
  signalValue: { flexShrink: 1 },
});
