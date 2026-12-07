import React, {useEffect, useState} from 'react';
import {Pressable, StyleSheet, Text, View} from 'react-native';
import {EstimatedTime} from './EstimatedTime';
import {platformSeconds, subwayEstimate, type SubwayDirection} from './subwayTiming';
import {baseUrl as base, fetchSignalApi} from './signalApi';
import {color, radius, type, ui} from './uiTheme';

export function useSubwayDirections(station: string|null, active: boolean) {
  const [result, setResult] = useState<{station:string; directions: SubwayDirection[]; error?: string} | null>(null);
  useEffect(() => {
    if (!station || !active) return;
    let stopped = false;
    let timer: ReturnType<typeof setTimeout>;
    const controller = new AbortController();
    async function refresh() {
      const request = new AbortController();
      const cancel = () => request.abort();
      controller.signal.addEventListener('abort', cancel);
      const timeout = setTimeout(cancel, 10000);
      try {
        if (!base) throw new Error('서버 주소가 설정되지 않았어요.');
        const response = await fetchSignalApi(`/subway/arrivals?station=${encodeURIComponent(station!)}`, {signal:request.signal});
        const data = await response.json();
        if (!response.ok || !Array.isArray(data.directions)) throw new Error(data.error || '열차 조회에 실패했어요.');
        if (!stopped) setResult({station:station!,directions:data.directions});
      } catch (error) {
        if (!stopped) setResult({station:station!,directions:[], error:error instanceof Error ? error.message : '열차 조회에 실패했어요.'});
      } finally {
        clearTimeout(timeout);
        controller.signal.removeEventListener('abort', cancel);
        if (!stopped) timer=setTimeout(refresh, 30000);
      }
    }
    void refresh();
    return () => {stopped=true; controller.abort(); clearTimeout(timer);};
  }, [station, active]);
  return active && result?.station===station ? result : null;
}

function duration(seconds:number) {
  const total = Math.ceil(seconds);
  return total >= 60 ? `${Math.floor(total/60)}분 ${total%60}초` : `${total}초`;
}

function trainTime(direction:SubwayDirection|undefined, now:number) {
  const next=direction?.arrivals.find(stamp=>stamp>now/1000);
  if(next===undefined) {
    const seconds=(direction?.estimated_arrival??0)-now/1000;
    if(seconds>0)return `${direction?.message} · 약 ${Math.max(1,Math.round(seconds/60))}분 예상`;
    return direction?.message || '도착시간 미정';
  }
  const clock=new Date(next*1000).toLocaleTimeString('ko-KR',{timeZone:'Asia/Seoul',hour:'2-digit',minute:'2-digit',hour12:false});
  return `${duration(next-now/1000)} 후 · ${clock} 도착 예정`;
}

export function SubwayCard({station, result, selection, onSelect, now, distance, speed, averageSpeed, inside}:{
  station:string; result:ReturnType<typeof useSubwayDirections>; selection:SubwayDirection|null;
  onSelect:(value:SubwayDirection|null)=>void; now:number; distance:number|null; speed:number|null; averageSpeed:number; inside:number;
}) {
  const active = result?.directions.find(d=>d.id===selection?.id);
  const estimate = subwayEstimate(active?.arrivals??[], now, distance, speed, inside);
  const wait = subwayEstimate(active?.arrivals??[], now, distance, averageSpeed, inside).wait;
  return <View>
    <View style={styles.header}><Text style={styles.small}>지하철 · {station}역</Text>
      {selection && <Pressable onPress={()=>onSelect(null)} hitSlop={6}><Text style={styles.link}>방면 변경</Text></Pressable>}
    </View>
    {selection && <Text style={styles.title}>{selection.label}</Text>}
    {!result ? <Text style={type.body}>열차 조회 중…</Text> : result.error ? <Text style={type.body}>{result.error}</Text> :
      !selection ? <><Text style={styles.title}>어느 방면으로 타세요?</Text>
        <View style={styles.choices}>{result.directions.map(d=><Pressable key={d.id} style={styles.choice} onPress={()=>onSelect(d)}>
          <Text style={styles.link}>{d.label}</Text><Text style={styles.small}>{trainTime(d,now)}</Text></Pressable>)}</View>
        {!result.directions.length && <Text style={type.body}>현재 도착정보가 없어요.</Text>}</> :
      <><Text style={styles.title}>{trainTime(active,now)}</Text>
        {wait!==null&&<Text style={type.body}><EstimatedTime key={selection.id} seconds={wait} now={now}/> 대기 예상</Text>}
        {estimate.faster!==null && <Text style={styles.advice}>지금보다 빠르게 이동하면 {duration(estimate.faster)} 후 열차에 맞출 수 있어요.</Text>}
        <Text style={styles.small}>역에서 승강장까지 약 {platformSeconds/60}분 포함</Text></>}
  </View>;
}
const styles = StyleSheet.create({
  header: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  small: type.note,
  title: { ...type.label, ...type.number, fontSize: 16, marginVertical: 2 },
  choices: { flexDirection: 'row', flexWrap: 'wrap', gap: 6 },
  choice: { ...ui.card, borderRadius: radius.control, paddingVertical: 8, paddingHorizontal: 10 },
  link: { ...type.label, color: color.accent },
  advice: { ...type.body, color: color.warning, backgroundColor: color.warningTint, borderRadius: radius.control, padding: 8, marginVertical: 4 },
});
