import React, { useRef, useState } from 'react';
import { ScrollView, StyleSheet, Text, View } from 'react-native';
import { crossingDirection, directionNames, uniqueSignalMarkers, type RouteCrossing } from './routeCrossings';
import { cycleSignal, cycleWait, presentedSignal, type SignalCycle } from './signalCycles';
import { isInvalidSignalData } from './signalTiming';
import { estimateWait, formatEstimatedWait, shouldFetchSignal } from './walkingGuidance';
import { formatDistance } from './navigation';
import type { CrossingResponse } from './useRouteCrossingSignals';

export function NavigationSignals({crossings,responses,counts,cycles,along,speed,now,subwayCard,chooseDirection}:{
  subwayCard?:React.ReactNode; chooseDirection?:boolean;
  crossings:RouteCrossing[];responses:Record<string,CrossingResponse>;counts:Record<string,number>;
  cycles:Record<string,SignalCycle>;along:number;speed:number|null;now:number;
}) {
  const scroll=useRef<React.ComponentRef<typeof ScrollView>>(null);

  const [width,setWidth]=useState(0);
  // Filter passed crossings first so a later visit to the same signal remains visible.
  const upcoming=uniqueSignalMarkers(crossings.filter(c=>c.endAlong+10>=along),responses,counts);
  return <View onLayout={event=>setWidth(event.nativeEvent.layout.width)} style={styles.container}>
    <ScrollView ref={scroll} key={subwayCard?'station':upcoming[0]?.key??'empty'} horizontal
      onContentSizeChange={()=>{
        if(width && chooseDirection){
          scroll.current?.scrollToEnd({animated:false});
        }
      }} showsHorizontalScrollIndicator={false}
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
        const current=presentedSignal(cycle,response?.data,direction,response?.at??now,now,live);
        const eta=speed!==null&&speed>=0.3?distance/speed:null;
        const realWait=live&&usable&&response?.data&&direction?estimateWait(response.data,direction,elapsed,distance,speed)?.wait:null;
        const greenWait=current?.status==='green'&&eta!==null&&eta<current.remaining?0:null;
        const wait=realWait??greenWait??(eta!==null?cycleWait(cycle,now,eta):null);
        const color=current?.status==='red'?'#b91c1c':current?.status==='green'?'#15803d':'#475569';
        return <View key={crossing.key} style={[styles.card,{width:Math.max(180,width-24)}]}>
          <View style={styles.header}><Text style={styles.small}>{index===0?'다음 신호등':`${index+1}번째 신호등`} · {formatDistance(distance)}</Text>
            <Text style={styles.badge}>{live?'실시간':'주기 예측'}</Text></View>
          <Text numberOfLines={1} style={styles.name}>{crossing.facilityName||crossing.intersection?.name||'횡단보도'}{direction?` · ${directionNames[direction]??direction}`:''}</Text>
          <Text style={[styles.signal,{color}]}>{current?`${current.status==='red'?'적색':'녹색'} · ${Math.ceil(current.remaining)}초 후 전환`:response?.error?'신호 조회 오류':!direction?'방위 매칭 대기':'새 신호 응답 대기'}</Text>
          <Text style={styles.wait}>{wait===null?(eta===null?'평균 속도 수집 중':'예상 대기 계산 중'):wait===0?'0초 대기 예상':`${formatEstimatedWait(wait)} 대기 예상`}</Text>
        </View>;
      })}
      {subwayCard && <View style={[styles.card,{width:Math.max(180,width-24)}]}>{subwayCard}</View>}
    </ScrollView>
  </View>;
}
const styles=StyleSheet.create({container:{marginTop:12},card:{backgroundColor:'#f8fafc',borderRadius:12,padding:10},header:{flexDirection:'row',justifyContent:'space-between',gap:8},small:{fontSize:11,color:'#64748b'},badge:{fontSize:10,color:'#7c3aed'},name:{fontSize:12,color:'#475569',marginTop:5},signal:{fontSize:17,fontWeight:'700',marginTop:5},wait:{fontSize:12,color:'#92400e',marginTop:5}});
