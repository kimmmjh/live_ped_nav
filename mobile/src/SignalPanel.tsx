import React, { useEffect, useMemo, useState } from "react";
import { AppState, Pressable, ScrollView, StyleSheet, Text, View } from "react-native";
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
      <View style={styles.header}>
        <Text style={styles.title}>{intersection.name}</Text>
        <Pressable onPress={onClose} accessibilityRole="button" accessibilityLabel="신호 정보 닫기" style={styles.close}>
          <Text>닫기</Text>
        </Pressable>
      </View>
      <Text style={styles.note}>itstId: {intersection.id}</Text>
      {physical?.error&&<Text style={styles.note}>{physical.error}</Text>}
      {snapshot?.data.mock && <Text style={styles.warning}>테스트용 합성 신호 · 실제 신호가 아닙니다</Text>}
      <ScrollView style={styles.signals}>
        {!foreground ? <Text>앱으로 돌아오면 다시 조회합니다.</Text> : error ? <Text>{error}</Text> : !snapshot ?
          <Text>신호 조회 중…</Text> : snapshot.data.signals.length === 0 ?
            Object.keys(evidence).length === 0 ? <Text>현재 보행 신호 정보가 없습니다. 다시 조회 중입니다.</Text> : null : null}
        {chosen&&<View style={styles.header}>
          <Text style={styles.note}>선택한 횡단보도</Text>
          {chosen&&<Pressable accessibilityRole="button" onPress={onShowAll} style={styles.close}><Text>전체 보기</Text></Pressable>}
        </View>}
        {rows.map(row=><View key={row.key} style={styles.row}>
          <View style={styles.direction}><Text style={styles.directionTitle}>{row.label}</Text></View>
          <View style={styles.signalValue}><Text style={{fontSize:20,fontWeight:'700',color:row.status==='green'?'#15803d':row.status==='red'?'#b91c1c':'#64748b'}}>
            {row.status!=='unknown'?phaseText(row.status):row.invalid?'invalid data':'확인 불가'}
          </Text>{row.status!=='unknown'&&row.remaining!==null&&<Text style={styles.directionTitle}>{Math.ceil(row.remaining)}초 남음</Text>}</View>
        </View>)}
      </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  panel: { position: "absolute", bottom: 0, left: 0, right: 0, backgroundColor: "white", padding: 20, paddingBottom: 72, borderTopLeftRadius: 20, borderTopRightRadius: 20 },
  header: { flexDirection: "row", alignItems: "center", justifyContent: "space-between" },
  title: { fontSize: 19, fontWeight: "700", flex: 1 },
  close: { padding: 12 },
  note: { fontSize: 12, color: "#475569", marginVertical: 6 },
  warning: { color: "#b45309", fontWeight: "700", marginVertical: 6 },
  signals: { maxHeight: 220, marginVertical: 8 },
  row: { flexDirection: "row", justifyContent: "space-between", paddingVertical: 10 },
  direction: {flex:1}, directionTitle: {fontSize:14,lineHeight:23,color:"#334155"},
  signalValue: { flex: 1, marginLeft: 16, alignItems: "flex-end" },
});
