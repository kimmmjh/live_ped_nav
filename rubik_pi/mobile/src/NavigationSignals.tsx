import React, { useState } from 'react';
import { ScrollView, StyleSheet, Text, View } from 'react-native';
import { crossingDirection, crossingSideNames, type RouteCrossing } from './routeCrossings';
import { cycleSignal, cycleWait, type SignalCycle } from './signalCycles';
import { isInvalidSignalData } from './signalTiming';
import { estimateWait, formatEstimatedWait, shouldFetchSignal } from './walkingGuidance';
import { formatDistance } from './navigation';
import type { CrossingResponse } from './useRouteCrossingSignals';
import { ActionButton } from './ActionButton';
import { color, radius, type, ui } from './uiTheme';

export function NavigationSignals({crossings,responses,counts,cycles,along,speed,now,onSkip}:{
  crossings:RouteCrossing[];responses:Record<string,CrossingResponse>;counts:Record<string,number>;
  cycles:Record<string,SignalCycle>;along:number;speed:number|null;now:number;
  onSkip: (key: string) => void;
}) {
  const [width,setWidth]=useState(0);
  const upcoming=crossings.filter(c=>c.endAlong+10>=along);
  return <View onLayout={event=>setWidth(event.nativeEvent.layout.width)} style={styles.container}>
    <ScrollView key={upcoming[0]?.key??'empty'} horizontal showsHorizontalScrollIndicator={false}
      snapToInterval={Math.max(1,width-16)} decelerationRate="fast" disableIntervalMomentum contentContainerStyle={{gap:8}}>
      {upcoming.map((crossing,index)=>{
        const id=crossing.intersection?.id, response=id?responses[id]:undefined;
        const direction=crossingDirection(crossing,response?.data,id?counts[id]:undefined);
        const cycle=id&&direction?cycles[`${id}:${direction}`]:undefined;
        const predicted=cycleSignal(cycle,now);
        const distance=Math.max(0,crossing.along-along);
        const live=!predicted||shouldFetchSignal(distance,speed);
        const signal=response?.data?.signals.find(s=>s.direction===direction);
        const elapsed=response?Math.max(0,(now-response.at)/1000):0;
        const remaining=signal?.remaining_seconds==null?null:signal.remaining_seconds-elapsed;
        const usable=!!(response?.data&&!response.error&&response.data.fresh&&signal&&!isInvalidSignalData(signal,response.data)&&
          ['red','green'].includes(signal.status)&&remaining!==null&&remaining>0);
        const current=live?(usable?{status:signal!.status,remaining:remaining!}:null):predicted;
        const eta=speed!==null&&speed>=0.3?distance/speed:null;
        const realWait=live&&response?.data&&direction?estimateWait(response.data,direction,elapsed,distance,speed)?.wait:null;
        const greenWait=live&&usable&&signal?.status==='green'&&eta!==null&&remaining!==null&&eta<remaining?0:null;
        const wait=realWait??greenWait??(eta!==null?cycleWait(cycle,now,eta):null);
        const tint=current?.status==='red'?color.textError:current?.status==='green'?color.textSuccess:color.muted;
        return <View key={crossing.key} style={[styles.card,{width:Math.max(180,width-24)}]}>
          <View style={styles.header}><Text style={styles.small}>{index===0?'다음 신호등':`${index+1}번째 신호등`} · {formatDistance(distance)}</Text>
            <Text style={styles.badge}>{live?'실시간':'주기 예측'}</Text></View>
          <Text numberOfLines={1} style={styles.name}>{crossing.facilityName||crossing.intersection?.name||'횡단보도'}
            {direction && crossingSideNames[direction] ? ' · ' + crossingSideNames[direction] + '측' : ''}</Text>
          <Text style={[styles.signal,{color:tint}]}>{current?`${current.status==='red'?'적색':'녹색'} · ${Math.ceil(current.remaining)}초 후 전환`:response?.error?'신호 조회 오류':!direction?'방위 매칭 대기':'새 신호 응답 대기'}</Text>
          <Text style={styles.wait}>{wait===null?(eta===null?'평균 속도 수집 중':'예상 대기 계산 중'):wait===0?'평균 속도로 도착 시 대기 없음 예상':`평균 속도로 도착 시 약 ${formatEstimatedWait(wait)} 대기 예상`}</Text>
          {index === 0 && <ActionButton variant="secondary" style={styles.skip} label="이 횡단보도 건너뛰기" onPress={() => onSkip(crossing.key)} />}
        </View>;
      })}
    </ScrollView>
  </View>;
}
const styles = StyleSheet.create({
  container: { marginTop: 4 },
  card: { ...ui.card, backgroundColor: color.canvas, borderRadius: radius.control, padding: 10, gap: 3 },
  header: { flexDirection: 'row', justifyContent: 'space-between', gap: 8 },
  small: type.note,
  badge: { ...type.note, fontWeight: '600' },
  name: type.label,
  signal: { ...type.label, ...type.number, fontSize: 16 },
  wait: type.note,
  skip: { alignSelf: 'flex-start', marginTop: 2 },
});
