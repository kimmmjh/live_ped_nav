import React, { useState } from 'react';
import { Modal, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { crossingDirection, directionNames, type RouteCrossing } from './routeCrossings';
import type { CrossingResponse } from './useRouteCrossingSignals';
import type { SignalCycle } from './signalCycles';
import { cachedDurations, type CycleRecord } from './signalCycleCache';
import { crossingLabel } from './CrossingSignals';
import { color, radius, type, ui } from './uiTheme';

const seconds=(value:number|undefined)=>value===undefined?'수집 중':`${Math.round(value)}초`;
const time=(value:number)=>new Date(value).toLocaleTimeString('ko-KR',{hour12:false});
export function SignalCycleDebug({crossings,responses,counts,cycles,records,now}:{
  crossings:RouteCrossing[]; responses:Record<string,CrossingResponse>; counts:Record<string,number>;
  cycles:Record<string,SignalCycle>; records:CycleRecord[]; now:number;
}) {
  const [open,setOpen]=useState(false);
  const rows=[...new Map(crossings.map(c=>{
    const id=c.intersection?.id, response=id?responses[id]:undefined;
    const direction=crossingDirection(c,response?.data,id?counts[id]:undefined);
    const key=id&&direction?`${id}:${direction}`:c.key;
    const cycle=id&&direction?cycles[key]:undefined;
    const complete=cycle?.redSeconds!==undefined&&cycle.greenSeconds!==undefined&&cycle.phaseStartedAt!==undefined&&!cycle.verification;
    let cacheLabel;
    if(open && id && direction) {
      if(cycle?.verification) cacheLabel='캐시 사용 중';
      else if(cachedDurations(records,key,now)) cacheLabel='캐시 있음';
    }
    const current=crossingLabel(c,response,now,id?counts[id]:undefined,cycles);
    const latest=response?.data?.signals.find(signal=>signal.direction===direction);
    return [key,{key,cacheLabel,name:c.facilityName||c.intersection?.name||'횡단보도',id,direction,cycle,complete,current,latest,responseAt:response?.at,error:complete?undefined:response?.error}] as const;
  })).values()];
  const completed=rows.filter(row=>row.complete).length;
  return <>
    <Pressable accessibilityRole="button" onPress={()=>setOpen(true)} style={styles.button}>
      <Text style={styles.title}>신호 주기 · {completed}/{rows.length} 수집 완료</Text><Text style={styles.link}>상세 보기</Text>
    </Pressable>
    <Modal visible={open} transparent animationType="slide" onRequestClose={()=>setOpen(false)}>
      <View style={styles.backdrop}>
        <Pressable style={StyleSheet.absoluteFill} accessibilityRole="button" accessibilityLabel="신호 주기 닫기" onPress={()=>setOpen(false)}/>
        <View style={styles.sheet} accessibilityViewIsModal>
          <View style={styles.header}><Text style={styles.title}>테스트 · 경로 신호 주기</Text>
            <Pressable accessibilityRole="button" onPress={()=>setOpen(false)} style={styles.close}><Text style={styles.link}>닫기</Text></Pressable></View>
          <ScrollView contentContainerStyle={{paddingBottom:24}}>
            {!rows.length&&<Text style={styles.note}>이 경로에 표시할 신호등이 없습니다.</Text>}
            {rows.map(row=><View key={row.key} style={styles.row}>
              <Text style={styles.title}>{row.name}</Text>
              <Text style={styles.note}>itstId: {row.id??'미확인'} · {row.direction?(directionNames[row.direction]??row.direction):'방위 미확인'}{row.cacheLabel && ` · ${row.cacheLabel}`}</Text>
              <Text style={[styles.values,{fontWeight:'700',color:row.current.includes('녹색')?color.textSuccess:row.current.includes('적색')?color.textError:color.muted}]}>현재 상태: {row.current}</Text>
              {row.latest&&row.responseAt!==undefined&&<Text style={styles.note}>마지막 API 응답: {row.latest.status==='red'?'적색':row.latest.status==='green'?'녹색':'확인 불가'} · 남은 시간 {row.latest.remaining_seconds===null?'없음':`${Math.round(row.latest.remaining_seconds)}초`} ({time(row.responseAt)})</Text>}
              <Text style={styles.status}>{row.error?'조회 오류':!row.direction?'방위 매칭 대기':row.complete?'주기 수집 완료':row.cycle?.verification?'저장된 주기 확인 중':row.cycle?'신호 전환 관측 중':'유효한 응답 대기'}</Text>
              <Text style={styles.values}>빨강 {seconds(row.cycle?.redSeconds)} · 초록 {seconds(row.cycle?.greenSeconds)}</Text>
              {row.complete&&<Text style={styles.values}>전체 주기 {Math.round(row.cycle!.redSeconds!+row.cycle!.greenSeconds!)}초</Text>}
              {row.cycle?.phaseStartedAt!==undefined&&<Text style={styles.note}>기준 전환: {time(row.cycle.phaseStartedAt)} → {row.cycle.status==='red'?'빨강':'초록'}</Text>}
              {row.cycle&&<Text style={styles.note}>최근 관측: {time(row.cycle.observedAt)} · {Math.max(0,Math.floor((now-row.cycle.observedAt)/1000))}초 전</Text>}
              {!!row.error&&<Text style={styles.note}>{row.error}</Text>}
            </View>)}
          </ScrollView>
        </View>
      </View>
    </Modal>
  </>;
}
const styles = StyleSheet.create({
  button: { ...ui.card, flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center',
    paddingHorizontal: 12, paddingVertical: 8, minHeight: 44, gap: 8 },
  title: { ...type.label, fontWeight: '600' },
  link: { ...type.label, color: color.accent },
  backdrop: { flex: 1, justifyContent: 'flex-end', backgroundColor: color.scrim },
  sheet: { backgroundColor: color.surface, borderTopLeftRadius: radius.sheet, borderTopRightRadius: radius.sheet,
    padding: 16, paddingBottom: 28, maxHeight: '75%' },
  header: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  close: { padding: 12, minHeight: 44 },
  row: { paddingVertical: 12, borderBottomWidth: 1, borderColor: color.border },
  note: { ...type.note, marginTop: 4 },
  status: { ...type.note, marginTop: 6 },
  values: { ...type.label, ...type.number, marginTop: 4 },
});
