import { EstimatedTime } from './EstimatedTime';
import { usePaceNotice } from './PaceNotice';
import type { RoutePreferences } from './routePreferences';
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { ActivityIndicator, Linking, Pressable, StyleSheet, Text, View, ScrollView } from 'react-native';
import type { useForegroundWalk } from './useForegroundWalk';
import { recentWalkSpeed, usableFix, meters, type Fix, type Coord } from './walkingGuidance';
import { type RouteCrossing } from './routeCrossings';
import type { CrossingResponse } from './useRouteCrossingSignals';
import type { WalkingRoute } from './useWalkingRoute';
import type { Place } from './PlaceSearch';
import { arrivalState, buildManeuvers, formatDistance, navigationProgress, needsReroute, nextManeuver, remainingTime, trackDeviation, type Deviation } from './navigation';
import { CrossingChoiceGuide } from './CrossingChoiceGuide';
import type { CrossingChoice } from './crossingChoices';
import { SubwayCard, useSubwayDirections } from './SubwayCard';
import { platformSeconds, stationFromPlace, type SubwayDirection } from './subwayTiming';
import { NavigationSignals } from './NavigationSignals';
import type { CycleRecord } from './signalCycleCache';
import { SignalCycleDebug } from './SignalCycleDebug';
import { useSimulatedWalk } from './useSimulatedWalk';
import { type SignalCycle } from './signalCycles';
import { useNavigationReroute } from './useNavigationReroute';

export function WalkingGuide({ gps, preferences, testBlocked, route, destination, strategy, crossings, responses, counts, following, hidden, onStop, onPosition, onRoute, onFollow, onOverview, choices, collectionCrossings, choiceError, signalCycles, cycleRecords, testModeEnabled, testing, onTesting, picking, onPicking, placed }: {
  gps: ReturnType<typeof useForegroundWalk>;
  preferences:RoutePreferences; testBlocked:string; choices:CrossingChoice[]; collectionCrossings:RouteCrossing[]; choiceError?:string;
  cycleRecords:CycleRecord[]; signalCycles:Record<string,SignalCycle>; testModeEnabled:boolean; testing:boolean; onTesting:(value:boolean)=>void; picking:boolean; onPicking:(value:boolean)=>void; placed:{point:Coord;id:number}|null;
  route: WalkingRoute; destination: Place; strategy?: string; crossings: RouteCrossing[];
  responses: Record<string,CrossingResponse>; counts: Record<string,number>; following: boolean; hidden: boolean;
  onStop: () => void; onPosition: (fix: Fix|null, along: number|null) => void;
  onRoute: (route: WalkingRoute) => void; onFollow: () => void; onOverview: () => void;
}) {
  const real=gps;
  const simulation=useSimulatedWalk(route.coordinates,testing,real.foreground,placed);
  const {foreground}=real;
  const samples=testing?simulation.samples:real.samples;
  const error=testing?null:real.error;
  const publishedAt=testing?(samples.at(-1)?.timestamp??0):real.publishedAt;
  const [now,setNow]=useState(Date.now), [atStation,setAtStation]=useState<number|null>(null);
  const arrived=atStation!==null;
  const [cursor,setCursor]=useState<{route:WalkingRoute;fix:Fix;progress:ReturnType<typeof navigationProgress>;deviation:Deviation|null}|null>(null);
  const [testContext,setTestContext]=useState({revision:simulation.revision,point:placed?.id});
  if(testContext.revision!==simulation.revision||testContext.point!==placed?.id){
    setTestContext({revision:simulation.revision,point:placed?.id});setAtStation(null);setCursor(null);
  }
  const arrivalSamples=useRef({timestamp:0,count:0});
  const {reroute,loading:rerouting,error:rerouteError}=useNavigationReroute(foreground&&!arrived,destination,strategy,onRoute,preferences,testBlocked);
  useEffect(()=>{const timer=setInterval(()=>setNow(Date.now()),1000);return ()=>clearInterval(timer);},[]);
  useEffect(()=>{arrivalSamples.current={timestamp:0,count:0};},[route,simulation.revision,placed?.id]);
  const fix=samples.at(-1)??null;
  const valid=foreground&&!error&&usableFix(fix,Math.max(now,publishedAt));
  let nextProgress=valid&&cursor?.route===route?cursor.progress:null;
  if(valid&&(cursor?.route!==route||cursor.fix!==fix)) {
    nextProgress=navigationProgress([fix.longitude,fix.latitude],route.coordinates,cursor?.route===route?cursor.progress.along:undefined);
    setCursor({route,fix,progress:nextProgress,deviation:trackDeviation(cursor?.route===route?cursor.deviation:null,fix,nextProgress.gap)});
  }
  const progress=nextProgress;
  const offRoute=valid&&cursor?.route===route&&needsReroute(cursor.deviation);
  const onPath=!!progress&&!offRoute;
  const along=onPath?progress.along:null;
  const remaining=progress?Math.max(0,progress.total-progress.along):null;
  const arrival=valid&&onPath&&remaining!==null?arrivalState(fix,remaining,progress.gap,[destination.longitude,destination.latitude]):'walking';
  const recent=recentWalkSpeed(samples,Math.max(now,publishedAt));
  const instantSpeed=valid&&fix.speed!==null&&Number.isFinite(fix.speed)&&fix.speed>=0?fix.speed:null;
  const speed=testing?instantSpeed:valid?recent.speed:null;
  const forecastSpeed=speed??1.3;
  useEffect(()=>{
    onPosition(valid?{...fix,speed}:null,along);
  },[fix,valid,along,route,onPosition,speed]);
  useEffect(()=>{
    if(!valid){arrivalSamples.current={timestamp:0,count:0};return;}
    if(arrived) return;
    if(arrivalSamples.current.timestamp!==fix.timestamp){
      arrivalSamples.current={timestamp:fix.timestamp,count:arrival==='arrived'?arrivalSamples.current.count+1:0};
      if(arrivalSamples.current.count>=3) setAtStation(Date.now());
    }
    if(offRoute) void reroute(fix);
  },[fix,valid,arrival,arrived,offRoute,reroute]);
  const turns=useMemo(()=>buildManeuvers(route.coordinates),[route]);
  const turn=onPath?nextManeuver(turns,progress.along):undefined;
  const turnDistance=turn&&progress?Math.max(0,turn.along-progress.along):0;
  const eta=onPath&&remaining!==null?remainingTime(remaining,speed):null;
  const instruction=arrived?'목적지에 도착했어요':error?'현재 위치를 확인할 수 없어요':!foreground?'안내 일시 정지':!valid?'현재 위치 확인 중':rerouting?'현재 위치에서 경로 재탐색 중':!onPath?'경로에서 벗어났어요':arrival==='nearby'?'목적지 인근에 도착했어요':turn?.label??'경로를 따라 이동하세요';
  const icon=arrived?'✓':!valid||!onPath?'◎':turn?.icon??'↑';
  const subtitle=arrived?destination.name:error??(!foreground?'앱으로 돌아오면 안내를 재개합니다.':!valid?'GPS 신호를 기다리고 있어요.':!onPath?`기존 경로까지 약 ${formatDistance(progress?.gap??0)}`:arrival==='nearby'?`도보 경로 끝 · 목적지까지 직선 약 ${formatDistance(meters([fix.longitude,fix.latitude],[destination.longitude,destination.latitude]))}`:`${formatDistance(turnDistance)} ${turn?.kind==='arrival'?'앞 도보 경로 끝':'앞'}`);
  const paceNotice=usePaceNotice({cycles:signalCycles,crossings,responses,counts,along,fix,now,testModeEnabled,instruction,
    enabled:!hidden&&onPath&&!arrived&&!rerouting&&valid&&!!progress});
  const station=stationFromPlace(destination.name);
  const trains=useSubwayDirections(station,foreground&&!hidden);
  const [trainDirection,setTrainDirection]=useState<SubwayDirection|null>(null);
  const subwayCard=station && <SubwayCard station={station} result={trains} selection={trainDirection} onSelect={setTrainDirection}
    now={now} distance={arrived?0:onPath?remaining:null} speed={instantSpeed} averageSpeed={forecastSpeed}
    inside={atStation===null?platformSeconds:Math.max(0,platformSeconds-(now-atStation)/1000)}/>;
  if(hidden) return null;
  return <View pointerEvents="box-none" style={StyleSheet.absoluteFill}>
    <View style={styles.banner} accessibilityLiveRegion="polite">
      <View style={styles.iconBox}>{rerouting||(!valid&&!error)?<ActivityIndicator color="white"/>:<Text style={styles.icon}>{icon}</Text>}</View>
      <View style={styles.bannerText}><Text style={styles.instruction}>{instruction}</Text><Text style={styles.subtitle}>{subtitle}</Text>
        {error&&<Pressable accessibilityRole="button" onPress={()=>void Linking.openSettings()}><Text style={styles.link}>위치 권한 설정 열기</Text></Pressable>}
      </View>
    </View>
    <View style={styles.bottom}>
      <View style={styles.controls}>
        <Pressable accessibilityRole="button" onPress={onOverview} style={styles.mapButton}><Text style={styles.buttonText}>전체 경로</Text></Pressable>
        <Pressable accessibilityRole="button" accessibilityLabel="현재 위치 따라가기" onPress={onFollow} style={[styles.mapButton,following&&styles.following]}>
          <Text style={[styles.buttonText,following&&{color:'white'}]}>◎ 내 위치</Text>
        </Pressable>
      </View>
      <View style={styles.sheet}>
        {testModeEnabled&&<View style={{flexDirection:'row',justifyContent:'space-between',alignItems:'center'}}>
          <Text style={[styles.small,testing&&{color:'#b45309',fontWeight:'700'}]}>{testing?'GPS 테스트 모드':''}</Text>
          <Pressable accessibilityRole="button" onPress={()=>onTesting(!testing)} style={{padding:8}}><Text style={styles.buttonText}>{testing?'실제 GPS로 전환':'GPS 테스트'}</Text></Pressable>
        </View>}
        {testModeEnabled&&<SignalCycleDebug records={cycleRecords} crossings={collectionCrossings} responses={responses} counts={counts} cycles={signalCycles} now={now}/>}
        {testModeEnabled&&choiceError&&<Text style={styles.small}>횡단 순서 비교: {choiceError}</Text>}
        {testModeEnabled&&testing&&<ScrollView horizontal showsHorizontalScrollIndicator={false} style={{marginBottom:8}} contentContainerStyle={{gap:8}}>
          <Pressable style={styles.testButton} onPress={()=>{onPicking(false);simulation.setPlaying(!simulation.playing);}}><Text>{simulation.playing?'일시정지':'재생'}</Text></Pressable>
          <Pressable style={styles.testButton} onPress={()=>simulation.setKmh(simulation.kmh===2?4:simulation.kmh===4?6:simulation.kmh===6?10:2)}><Text>{(simulation.kmh/3.6).toFixed(1)} m/s</Text></Pressable>
          <Pressable style={styles.testButton} onPress={()=>simulation.jump(0)}><Text>처음</Text></Pressable>
          <Pressable style={styles.testButton} onPress={()=>simulation.jump(simulation.along-50)}><Text>−50m</Text></Pressable>
          <Pressable style={styles.testButton} onPress={()=>simulation.jump(simulation.along+50)}><Text>+50m</Text></Pressable>
          <Pressable style={styles.testButton} onPress={()=>{const target=crossings.find(c=>c.along>simulation.along+21);if(target) simulation.jump(Math.max(0,target.along-60));}}><Text>다음 신호등 60m 앞</Text></Pressable>
          <Pressable style={styles.testButton} onPress={()=>{simulation.setPlaying(false);onPicking(!picking);}}><Text>{picking?'위치 지정 취소':'지도에서 위치 지정'}</Text></Pressable>
        </ScrollView>}
        <Text numberOfLines={1} style={styles.destination}>도착 · {destination.name}</Text>
        <View style={styles.stats}>
          <View><Text style={styles.value}>{arrived?'도착':eta?<EstimatedTime key={simulation.revision} seconds={eta.seconds} now={now}/>: '—'}</Text><Text style={styles.small}>예상 소요</Text></View>
          <View><Text style={styles.value}>{arrived?'0m':onPath&&remaining!==null?formatDistance(remaining):'—'}</Text><Text style={styles.small}>남은 거리</Text></View>
          <View><Text style={styles.value}>{instantSpeed===null?'—':instantSpeed.toFixed(1)}</Text><Text style={styles.small}>속도 · m/s</Text></View>
        </View>
        {onPath&&progress.total>0&&<View style={styles.track}><View style={[styles.fill,{width:`${Math.min(100,progress.along/progress.total*100)}%`}]} /></View>}
        {paceNotice}
        {((onPath&&!arrived)||!!station)&&<NavigationSignals testModeEnabled={testModeEnabled} subwayCard={subwayCard} chooseDirection={!!station&&!trainDirection} crossings={onPath&&!arrived?crossings:[]} responses={responses} counts={counts}
          cycles={signalCycles} along={along??0} speed={forecastSpeed} now={now}/>}
        {onPath&&!arrived&&<CrossingChoiceGuide choices={choices} responses={responses} counts={counts} cycles={signalCycles} along={progress.along} speed={forecastSpeed} now={now} onRoute={onRoute}/>}
        {!!rerouteError&&<Text style={styles.error}>재탐색 실패 · {rerouteError} 기존 경로를 유지합니다.</Text>}
        <View style={styles.actions}>
          {!arrived&&<Pressable accessibilityRole="button" disabled={!valid||rerouting} onPress={()=>{if(valid) void reroute(fix,true);}}
            style={[styles.action,(!valid||rerouting)&&{opacity:0.4}]}><Text style={styles.buttonText}>{rerouting?'재탐색 중…':'다시 찾기'}</Text></Pressable>}
          <Pressable accessibilityRole="button" onPress={onStop} style={[styles.action,styles.stop]}><Text style={styles.stopText}>{arrived?'안내 완료':'안내 종료'}</Text></Pressable>
        </View>
      </View>
    </View>
  </View>;
}
const styles=StyleSheet.create({
  testButton:{backgroundColor:'#fef3c7',paddingHorizontal:12,paddingVertical:12,borderRadius:10},
  banner:{position:'absolute',top:58,left:12,right:12,backgroundColor:'white',borderRadius:20,padding:14,flexDirection:'row',gap:12,elevation:4},
  iconBox:{width:58,height:64,borderRadius:16,backgroundColor:'#7c3aed',alignItems:'center',justifyContent:'center'},
  icon:{fontSize:38,color:'white',fontWeight:'700'},bannerText:{flex:1,justifyContent:'center'},instruction:{fontSize:19,fontWeight:'700',color:'#0f172a'},
  subtitle:{fontSize:13,color:'#64748b',marginTop:6},link:{color:'#7c3aed',marginTop:8},
  bottom:{position:'absolute',bottom:0,left:0,right:0},controls:{flexDirection:'row',justifyContent:'space-between',paddingHorizontal:14,marginBottom:12},
  mapButton:{backgroundColor:'white',borderRadius:24,paddingHorizontal:18,minHeight:44,justifyContent:'center',elevation:3},following:{backgroundColor:'#7c3aed'},
  buttonText:{fontSize:14,fontWeight:'600',color:'#6d28d9'},sheet:{backgroundColor:'white',borderTopLeftRadius:24,borderTopRightRadius:24,padding:20,paddingBottom:34},
  destination:{color:'#475569',fontSize:14,fontWeight:'600'},stats:{flexDirection:'row',justifyContent:'space-between',marginVertical:14},value:{fontSize:25,fontWeight:'700',color:'#0f172a'},
  small:{color:'#64748b',fontSize:11,marginTop:4},track:{height:4,backgroundColor:'#e2e8f0',borderRadius:2,marginTop:10},fill:{height:4,backgroundColor:'#7c3aed',borderRadius:2},
  signalBox:{backgroundColor:'#f8fafc',borderRadius:12,padding:10,marginTop:12},signal:{fontSize:17,fontWeight:'700',marginTop:4},wait:{color:'#92400e',fontSize:12,marginTop:5},
  error:{color:'#b45309',fontSize:12,marginTop:8},actions:{flexDirection:'row',gap:10,marginTop:14},action:{flex:1,minHeight:46,borderRadius:12,backgroundColor:'#f1f5f9',alignItems:'center',justifyContent:'center'},
  stop:{backgroundColor:'#7c3aed'},stopText:{color:'white',fontWeight:'700',fontSize:15},
});
