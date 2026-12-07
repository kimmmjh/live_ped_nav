import { EstimatedTime } from './EstimatedTime';
import { usePaceNotice } from './PaceNotice';
import type { RoutePreferences } from './routePreferences';
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { ActivityIndicator, Linking, StyleSheet, Text, View, ScrollView } from 'react-native';
import { ActionButton } from './ActionButton';
import { IconButton } from './Icon';
import { color, radius, type, ui } from './uiTheme';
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

export function WalkingGuide({ gps, onSettings, preferences, testBlocked, route, destination, strategy, crossings, responses, counts, following, hidden, onStop, onPosition, onRoute, onFollow, onOverview, choices, collectionCrossings, choiceError, signalCycles, cycleRecords, testModeEnabled, testing, onTesting, picking, onPicking, placed }: {
  gps: ReturnType<typeof useForegroundWalk>; onSettings?: () => void;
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
      <View style={styles.iconBox}>{rerouting||(!valid&&!error)?<ActivityIndicator color={color.onAccent}/>:<Text style={styles.icon}>{icon}</Text>}</View>
      <View style={styles.bannerText}><Text style={type.title}>{instruction}</Text><Text style={type.note}>{subtitle}</Text>
        {error&&<ActionButton variant="ghost" label="위치 권한 설정 열기" onPress={()=>void Linking.openSettings()} />}
      </View>
    </View>
    <View style={styles.bottom} pointerEvents="box-none">
      <View style={styles.controls}>
        <IconButton name="zoom-out-map" label="전체 경로 보기" style={styles.mapButton} onPress={onOverview} />
        <IconButton name="navigation" label={testing?'가상 위치 따라가기':'현재 위치 따라가기'}
          color={following?color.onAccent:color.accent} style={following?styles.followingButton:styles.mapButton} onPress={onFollow} />
        {onSettings?<IconButton name="settings" label="설정 열기" style={styles.mapButton} onPress={onSettings} />:<View />}
      </View>
      <ScrollView style={styles.sheet} contentContainerStyle={styles.sheetContent} keyboardShouldPersistTaps="handled">
        <View style={[ui.handle,styles.handle]} />
        {testModeEnabled&&<View style={styles.testRow}>
          <Text style={styles.testLabel}>{testing?'GPS 테스트 모드':''}</Text>
          <ActionButton variant="ghost" label={testing?'실제 GPS로 전환':'GPS 테스트'} onPress={()=>onTesting(!testing)} />
        </View>}
        {testModeEnabled&&<SignalCycleDebug records={cycleRecords} crossings={collectionCrossings} responses={responses} counts={counts} cycles={signalCycles} now={now}/>}
        {testModeEnabled&&choiceError&&<Text style={type.note}>횡단 순서 비교: {choiceError}</Text>}
        {testModeEnabled&&testing&&<ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.testControls}>
          <ActionButton variant="secondary" label={simulation.playing?'일시정지':'재생'} onPress={()=>{onPicking(false);simulation.setPlaying(!simulation.playing);}} />
          <ActionButton variant="secondary" label={`${(simulation.kmh/3.6).toFixed(1)} m/s`} accessibilityLabel="가상 보행 속도 변경"
            onPress={()=>simulation.setKmh(simulation.kmh===2?4:simulation.kmh===4?6:simulation.kmh===6?10:2)} />
          <ActionButton variant="secondary" label="처음" onPress={()=>simulation.jump(0)} />
          <ActionButton variant="secondary" label="−50m" onPress={()=>simulation.jump(simulation.along-50)} />
          <ActionButton variant="secondary" label="+50m" onPress={()=>simulation.jump(simulation.along+50)} />
          <ActionButton variant="secondary" label="다음 신호등 60m 앞" onPress={()=>{const target=crossings.find(c=>c.along>simulation.along+21);if(target) simulation.jump(Math.max(0,target.along-60));}} />
          <ActionButton variant="secondary" label={picking?'위치 지정 취소':'지도에서 위치 지정'} onPress={()=>{simulation.setPlaying(false);onPicking(!picking);}} />
        </ScrollView>}
        <Text numberOfLines={1} style={type.label}>도착 · {destination.name}</Text>
        <View style={styles.stats}>
          <View style={styles.stat}><Text style={styles.value}>{arrived?'도착':eta?<EstimatedTime key={simulation.revision} seconds={eta.seconds} now={now}/>: '—'}</Text><Text style={type.note}>예상 소요</Text></View>
          <View style={styles.stat}><Text style={styles.value}>{arrived?'0m':onPath&&remaining!==null?formatDistance(remaining):'—'}</Text><Text style={type.note}>남은 거리</Text></View>
          <View style={styles.stat}><Text style={styles.value}>{instantSpeed===null?'—':<>{instantSpeed.toFixed(1)}<Text style={styles.unit}> m/s</Text></>}</Text><Text style={type.note}>속도</Text></View>
        </View>
        {onPath&&progress.total>0&&<View style={styles.track}><View style={[styles.fill,{width:`${Math.min(100,progress.along/progress.total*100)}%`}]} /></View>}
        {paceNotice}
        {((onPath&&!arrived)||!!station)&&<NavigationSignals testModeEnabled={testModeEnabled} subwayCard={subwayCard} chooseDirection={!!station&&!trainDirection} crossings={onPath&&!arrived?crossings:[]} responses={responses} counts={counts}
          cycles={signalCycles} along={along??0} speed={forecastSpeed} now={now}/>}
        {onPath&&!arrived&&<CrossingChoiceGuide choices={choices} responses={responses} counts={counts} cycles={signalCycles} along={progress.along} speed={forecastSpeed} now={now} onRoute={onRoute}/>}
        {!!rerouteError&&<Text style={ui.error}>재탐색 실패 · {rerouteError} 기존 경로를 유지합니다.</Text>}
        <View style={styles.actions}>
          {!arrived&&<ActionButton variant="secondary" disabled={!valid||rerouting} style={styles.action}
            label={rerouting?'재탐색 중…':'다시 찾기'} onPress={()=>{if(valid) void reroute(fix,true);}} />}
          <ActionButton variant={arrived?'primary':'destructive'} onPress={onStop} style={styles.action} label={arrived?'안내 완료':'안내 종료'} />
        </View>
      </ScrollView>
    </View>
  </View>;
}
const styles=StyleSheet.create({
  banner: { ...ui.card, ...ui.floating, position: 'absolute', top: 56, left: 12, right: 12,
    padding: 12, flexDirection: 'row', alignItems: 'center', gap: 12, borderRadius: radius.sheet },
  iconBox: { width: 56, height: 56, borderRadius: radius.control,
    alignItems: 'center', justifyContent: 'center', backgroundColor: color.accentFill },
  icon: { ...type.title, fontSize: 30, lineHeight: 36, color: color.onAccent },
  bannerText: { flex: 1 },
  bottom: { position: 'absolute', bottom: 0, left: 0, right: 0, maxHeight: '65%' },
  controls: { flexDirection: 'row', justifyContent: 'space-between', gap: 8, paddingHorizontal: 12, marginBottom: 8 },
  mapButton: { ...ui.fab },
  followingButton: { ...ui.fab, backgroundColor: color.accentFill },
  sheet: { ...ui.sheet },
  sheetContent: { paddingHorizontal: 16, paddingTop: 10, paddingBottom: 32, gap: 8 },
  handle: { marginBottom: 2 },
  testRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  testLabel: { ...type.label, color: color.warning },
  testControls: { gap: 6 },
  stats: { flexDirection: 'row', gap: 8 },
  stat: { flex: 1 },
  value: { ...type.title, ...type.number },
  unit: { fontSize: 14, fontWeight: '600', color: color.muted },
  track: { height: 4, backgroundColor: color.controlBorder, borderRadius: 2 },
  fill: { height: 4, borderRadius: 2, backgroundColor: color.route },
  actions: { flexDirection: 'row', gap: 8 },
  action: { flex: 1 },
});
