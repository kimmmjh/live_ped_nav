import React, { useState } from 'react';
import { ScrollView, StyleSheet, Text, View } from 'react-native';
import { crossingDirection, type RouteCrossing } from './routeCrossings';
import { cycleWait, type SignalCycle } from './signalCycles';
import { timedSignal } from './signalTiming';
import { estimateWait, formatEstimatedWait } from './walkingGuidance';
import { formatDistance } from './navigation';
import type { CrossingResponse } from './useRouteCrossingSignals';
import { ActionButton } from './ActionButton';
import { color, radius, type, ui } from './uiTheme';

export function NavigationSignals({crossings,responses,counts,cycles,enabled,along,speed,now,onSkip}:{
  crossings:RouteCrossing[];responses:Record<string,CrossingResponse>;counts:Record<string,number>;
  cycles:Record<string,SignalCycle>;enabled:boolean;along:number;speed:number|null;now:number;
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
        const distance=Math.max(0,crossing.along-along);
        const elapsed=response?Math.max(0,(now-response.at)/1000):0;
        const current=enabled&&!response?.error ? timedSignal(response?.data,direction,elapsed) : null;
        const eta=speed!==null&&speed>=0.3?distance/speed:null;
        const realWait=current&&response?.data&&direction?estimateWait(response.data,direction,elapsed,distance,speed)?.wait:null;
        const greenWait=current?.status==='green'&&!response?.data?.mock&&eta!==null&&eta<current.remaining?0:null;
        const wait=realWait??greenWait??(enabled&&eta!==null?cycleWait(cycle,now,eta):null);
        const tint=current?.status==='red'?color.textError:current?.status==='green'?color.textSuccess:color.muted;
        return <View key={crossing.key} style={[styles.card,{width:Math.max(180,width-24)}]}>
          <View style={styles.header}><Text style={styles.small}>{index===0?'다음 신호등':`${index+1}번째 신호등`} · {formatDistance(distance)}</Text>
            {current && <Text style={styles.badge}>{response?.data?.mock?'모의':'실시간'}</Text>}</View>
          <Text numberOfLines={1} style={styles.name}>{crossing.facilityName||crossing.intersection?.name||'횡단보도'}
            {enabled && crossing.direction ? ' · API ' + crossing.direction.toUpperCase() : ''}</Text>
          {(current||enabled)&&<Text style={[styles.signal,{color:tint}]}>{current?`${current.status==='red'?'적색':'녹색'} · ${Math.ceil(current.remaining)}초`:
            !crossing.direction?'시설 방향 배정 미확인':!enabled?'테스트 모드에서 신호 조회':response?.error?'신호 조회 오류':'최신 보행 신호 미확인'}</Text>}
          {wait!==null&&<Text style={styles.wait}>{wait===0?'평균 속도로 도착 시 대기 없음 예상':`평균 속도로 도착 시 약 ${formatEstimatedWait(wait)} 대기 예상`}</Text>}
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
