import React, { useEffect, useMemo, useRef, useState } from 'react';
import { ActivityIndicator, Linking, ScrollView, StyleSheet, Text, View } from 'react-native';
import { ActionButton } from './ActionButton';
import { IconButton } from './Icon';
import { CrossingChoiceGuide } from './CrossingChoiceGuide';
import { NavigationSignals } from './NavigationSignals';
import { usePaceNotice } from './PaceNotice';
import { SignalCycleDebug } from './SignalCycleDebug';
import { SubwayCard, useSubwayDirections } from './SubwayCard';
import type { Place } from './PlaceSearch';
import type { CrossingChoice } from './crossingChoices';
import {
  arrivalState, buildManeuvers, formatDistance, navigationProgress, needsReroute,
  nextManeuver, remainingMinutes, trackDeviation, type Deviation,
} from './navigation';
import type { RouteCrossing } from './routeCrossings';
import type { RoutePreferences } from './routePreferences';
import type { SignalCycle } from './signalCycles';
import type { useForegroundWalk } from './useForegroundWalk';
import { useNavigationReroute } from './useNavigationReroute';
import type { CrossingResponse } from './useRouteCrossingSignals';
import { platformSeconds, stationFromPlace, type SubwayDirection } from './subwayTiming';
import { useSimulatedWalk } from './useSimulatedWalk';
import type { WalkingRoute } from './useWalkingRoute';
import { color, radius, type, ui } from './uiTheme';
import { meters, recentWalkSpeed, usableFix, type Coord, type Fix } from './walkingGuidance';

type Props = {
  gps: ReturnType<typeof useForegroundWalk>;
  route: WalkingRoute;
  destination: Place;
  strategy?: string;
  preferences: RoutePreferences;
  crossings: RouteCrossing[];
  responses: Record<string, CrossingResponse>;
  counts: Record<string, number>;
  choices: CrossingChoice[];
  collectionCrossings: RouteCrossing[];
  choiceError?: string;
  signalCycles: Record<string, SignalCycle>;
  testModeEnabled: boolean;
  testing: boolean;
  picking: boolean;
  placed: { point: Coord; id: number } | null;
  following: boolean;
  hidden: boolean;
  onStop: () => void;
  onPosition: (fix: Fix | null, along: number | null) => void;
  onRoute: (route: WalkingRoute) => void;
  onFollow: () => void;
  onOverview: () => void;
  onSettings: () => void;
  onTesting: (value: boolean) => void;
  onPicking: (value: boolean) => void;
};

export function WalkingGuide({
  route, destination, strategy, preferences, crossings, responses, counts, choices, collectionCrossings, choiceError,
  signalCycles, testModeEnabled, testing, picking, placed, following, hidden, onStop, onPosition, onRoute, gps: real,
  onFollow, onOverview, onSettings, onTesting, onPicking,
}: Props) {
  const simulation = useSimulatedWalk(route.coordinates, testing, real.foreground, placed);
  const { foreground } = real;
  const samples = testing ? simulation.samples : real.samples;
  const error = testing ? null : real.error;
  const receivedAt = testing ? samples.at(-1)?.timestamp ?? 0 : real.receivedAt;
  const [now, setNow] = useState(Date.now);
  // Arrival time also starts the platform walk for the subway estimate.
  const [arrivedAt, setArrivedAt] = useState<number | null>(null);
  const arrived = arrivedAt !== null;
  const [cursor, setCursor] = useState<{
    route: WalkingRoute; fix: Fix; progress: ReturnType<typeof navigationProgress>; deviation: Deviation | null;
  } | null>(null);
  const [skipped, setSkipped] = useState<{ route: WalkingRoute; keys: string[] } | null>(null);
  const activeCrossings = skipped?.route === route ? crossings.filter(crossing => !skipped.keys.includes(crossing.key)) : crossings;
  const [testContext, setTestContext] = useState({ revision: simulation.revision, point: placed?.id });
  if (testContext.revision !== simulation.revision || testContext.point !== placed?.id) {
    setTestContext({ revision: simulation.revision, point: placed?.id });
    setArrivedAt(null);
    setCursor(null);
    setSkipped(null);
  }

  const arrivalSamples = useRef({ timestamp: 0, count: 0 });
  const { reroute, loading: rerouting, error: rerouteError } = useNavigationReroute(
    foreground && !arrived, destination, strategy, onRoute, preferences,
  );

  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, []);
  useEffect(() => {
    arrivalSamples.current = { timestamp: 0, count: 0 };
  }, [route, simulation.revision, placed?.id]);

  const fix = samples.at(-1) ?? null;
  const currentTime = Math.max(now, receivedAt);
  const valid = foreground && !error && usableFix(fix, currentTime);
  let progress = valid && cursor?.route === route ? cursor.progress : null;
  if (valid && (cursor?.route !== route || cursor.fix !== fix)) {
    const previous = cursor?.route === route ? cursor : null;
    progress = navigationProgress([fix.longitude, fix.latitude], route.coordinates, previous?.progress.along);
    setCursor({ route, fix, progress, deviation: trackDeviation(previous?.deviation ?? null, fix, progress.gap) });
  }
  const offRoute = valid && cursor?.route === route && needsReroute(cursor.deviation);
  const along = progress && !offRoute ? progress.along : null;
  const remaining = progress && along !== null ? Math.max(0, progress.total - along) : null;
  const arrival = valid && progress && remaining !== null
    ? arrivalState(fix, remaining, progress.gap, [destination.longitude, destination.latitude]) : 'walking';
  const recent = recentWalkSpeed(samples, currentTime);
  const speed = valid ? recent.speed : null;
  const instantSpeed = valid && fix.speed !== null && Number.isFinite(fix.speed) && fix.speed >= 0 ? fix.speed : null;

  useEffect(() => {
    onPosition(valid ? { ...fix, speed } : null, along);
  }, [fix, valid, along, onPosition, speed]);
  useEffect(() => {
    if (!valid) {
      arrivalSamples.current = { timestamp: 0, count: 0 };
      return;
    }
    if (arrived) return;
    if (arrivalSamples.current.timestamp !== fix.timestamp) {
      const count = arrival === 'arrived' ? arrivalSamples.current.count + 1 : 0;
      arrivalSamples.current = { timestamp: fix.timestamp, count };
      if (count >= 3) setArrivedAt(Date.now());
    }
    if (offRoute) void reroute(fix);
  }, [fix, valid, arrival, arrived, offRoute, reroute]);

  const turns = useMemo(() => buildManeuvers(route.coordinates), [route]);
  const turn = along === null ? undefined : nextManeuver(turns, along);
  const turnDistance = turn && along !== null ? Math.max(0, turn.along - along) : 0;
  const eta = remaining === null ? null : remainingMinutes(remaining, speed);
  let instruction = turn?.label ?? '경로를 따라 이동하세요';
  let subtitle = formatDistance(turnDistance) + ' 앞';
  if (arrived) {
    instruction = '목적지에 도착했어요';
    subtitle = destination.name;
  } else if (error) {
    instruction = '현재 위치를 확인할 수 없어요';
    subtitle = error;
  } else if (!foreground) {
    instruction = '안내 일시 정지';
    subtitle = '앱으로 돌아오면 안내를 이어서 해요.';
  } else if (!valid) {
    instruction = '현재 위치 확인 중';
    subtitle = 'GPS 신호를 기다리고 있어요.';
  } else if (rerouting || offRoute) {
    instruction = rerouting ? '현재 위치에서 경로를 다시 찾는 중' : '경로에서 벗어났어요';
    subtitle = '기존 경로까지 약 ' + formatDistance(progress?.gap ?? 0);
  } else if (arrival === 'nearby') {
    instruction = '목적지 인근에 도착했어요';
    subtitle = '도보 경로 끝 · 목적지까지 직선 약 ' + formatDistance(
      meters([fix.longitude, fix.latitude], [destination.longitude, destination.latitude]),
    );
  }
  const paceNotice = usePaceNotice({
    crossings: activeCrossings, responses, counts, along, speed, fix, now,
    enabled: !hidden && along !== null && !arrived && !rerouting
      && recent.duration >= 10 && !!progress && progress.gap <= 10,
  });
  const station = stationFromPlace(destination.name);
  const trains = useSubwayDirections(station, foreground && !hidden);
  const [trainDirection, setTrainDirection] = useState<SubwayDirection | null>(null);
  if (hidden) return null;

  return <View pointerEvents="box-none" style={StyleSheet.absoluteFill}>
    <View style={styles.banner} accessibilityLiveRegion="polite">
      <View style={styles.iconBox}>
        {rerouting || (!valid && !error)
          ? <ActivityIndicator color={color.onAccent} />
          : <Text style={styles.icon}>{arrived ? '✓' : turn?.icon ?? '↑'}</Text>}
      </View>
      <View style={styles.bannerText}>
        <Text style={type.title}>{instruction}</Text>
        <Text style={type.note}>{subtitle}</Text>
        {error && <ActionButton variant="ghost" label="위치 권한 설정 열기" onPress={() => void Linking.openSettings()} />}
      </View>
    </View>
    <View style={styles.bottom} pointerEvents="box-none">
      <View style={styles.controls}>
        <IconButton name="zoom-out-map" label="전체 경로 보기" style={styles.mapButton} onPress={onOverview} />
        <IconButton name="navigation" label={testing ? '가상 위치 따라가기' : '현재 위치 따라가기'}
          color={following ? color.onAccent : color.accent} style={following ? styles.followingButton : styles.mapButton} onPress={onFollow} />
        <IconButton name="settings" label="설정 열기" style={styles.mapButton} onPress={onSettings} />
      </View>
      <ScrollView style={styles.sheet} contentContainerStyle={styles.sheetContent} keyboardShouldPersistTaps="handled">
        <View style={[ui.handle, styles.handle]} />
        {testModeEnabled && <>
          <View style={styles.testRow}>
            <Text style={styles.testLabel}>{testing ? 'GPS 테스트 모드' : '안내 테스트'}</Text>
            <ActionButton variant="ghost" label={testing ? '실제 GPS로 전환' : 'GPS 테스트'} onPress={() => onTesting(!testing)} />
          </View>
          <SignalCycleDebug crossings={collectionCrossings} responses={responses} counts={counts} cycles={signalCycles} now={now} />
          {choiceError && <Text style={type.note}>{choiceError}</Text>}
        </>}
        {testing && <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.testControls}>
          <ActionButton variant="secondary" label={simulation.playing ? '일시정지' : '재생'}
            onPress={() => { onPicking(false); simulation.setPlaying(!simulation.playing); }} />
          <ActionButton variant="secondary" label={(simulation.kmh / 3.6).toFixed(1) + ' m/s'} accessibilityLabel="가상 보행 속도 변경"
            onPress={() => simulation.setKmh(({ 2: 4, 4: 6, 6: 10, 10: 2 } as Record<number, number>)[simulation.kmh] ?? 4)} />
          <ActionButton variant="secondary" label="처음" onPress={() => simulation.jump(0)} />
          <ActionButton variant="secondary" label="−50m" onPress={() => simulation.jump(simulation.along - 50)} />
          <ActionButton variant="secondary" label="+50m" onPress={() => simulation.jump(simulation.along + 50)} />
          <ActionButton variant="secondary" label="다음 신호등" onPress={() => {
            const target = activeCrossings.find(crossing => crossing.along > simulation.along + 21);
            if (target) simulation.jump(Math.max(0, target.along - 20));
          }} />
          <ActionButton variant="secondary" label={picking ? '위치 지정 취소' : '지도에서 위치 지정'} onPress={() => {
            simulation.setPlaying(false);
            onPicking(!picking);
          }} />
        </ScrollView>}
        {picking && <Text style={type.note}>지도를 누르면 가상 위치가 이동해요.</Text>}
        <Text numberOfLines={1} style={type.label}>도착 · {destination.name}</Text>
        <View style={styles.stats}>
          <View style={styles.stat}><Text style={styles.value}>{arrived ? '도착' : eta ? eta.minutes + '분' : '—'}</Text><Text style={type.note}>예상 소요</Text></View>
          <View style={styles.stat}><Text style={styles.value}>{arrived ? '0m' : remaining === null ? '—' : formatDistance(remaining)}</Text><Text style={type.note}>남은 거리</Text></View>
          <View style={styles.stat}><Text style={styles.value}>{speed === null ? '—' : <>{speed.toFixed(1)}<Text style={styles.unit}> m/s</Text></>}</Text><Text style={type.note}>평균 속도</Text></View>
        </View>
        {along !== null && progress && progress.total > 0 && <View style={styles.track}>
          <View style={[styles.fill, { width: Math.min(100, along / progress.total * 100) + '%' } as { width: `${number}%` }]} />
        </View>}
        {paceNotice}
        {along !== null && !arrived && <NavigationSignals crossings={activeCrossings} responses={responses}
          counts={counts} cycles={signalCycles} enabled={testModeEnabled} along={along} speed={speed} now={now}
          onSkip={key => setSkipped(previous => ({ route, keys: [...(previous?.route === route ? previous.keys : []), key] }))} />}
        {station && <SubwayCard station={station} result={trains} selection={trainDirection} onSelect={setTrainDirection}
          now={now} distance={arrived ? 0 : remaining} speed={instantSpeed ?? speed}
          inside={arrivedAt === null ? platformSeconds : Math.max(0, platformSeconds - (now - arrivedAt) / 1000)} />}
        {testing && along !== null && !arrived && <CrossingChoiceGuide choices={choices} responses={responses} counts={counts}
          cycles={signalCycles} along={along} speed={speed} now={now} onRoute={onRoute} />}
        {rerouteError && <Text style={ui.error}>경로를 다시 찾지 못했습니다. 기존 경로로 안내를 계속해요. {rerouteError}</Text>}
        <View style={styles.actions}>
          {!arrived && <ActionButton variant="secondary" disabled={!valid || rerouting} style={styles.action}
            label={rerouting ? '다시 찾는 중…' : '다시 찾기'} onPress={() => { if (valid) void reroute(fix, true); }} />}
          <ActionButton variant={arrived ? 'primary' : 'destructive'} onPress={onStop} style={styles.action} label={arrived ? '안내 완료' : '안내 종료'} />
        </View>
      </ScrollView>
    </View>
  </View>;
}

const styles = StyleSheet.create({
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
