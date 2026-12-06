import React, { useCallback, useEffect, useEffectEvent, useMemo, useRef, useState } from "react";
import { ActivityIndicator, Alert, BackHandler, Image, Keyboard, Linking, Pressable, StyleSheet, Text, View, useWindowDimensions } from "react-native";
import { NaverMapView, NaverMapPolylineOverlay, NaverMapMarkerOverlay, type NaverMapViewRef } from "@mj-studio/react-native-naver-map";
import { naverRegionToCenter } from "./src/mapRegion";
import { SQLiteProvider, useSQLiteContext } from "expo-sqlite";
import { useFonts } from "expo-font";
import { StatusBar } from "expo-status-bar";
import { emptyWalkLayer, loadWalkLayer } from "./src/walkNetwork";
import { visibleIntersections, allIntersections, type Intersection } from "./src/intersections";
import { SignalPanel, useIntersectionSignal } from "./src/SignalPanel";
import { intersectionCrosswalks, intersectionCrosswalkSignals } from "./src/seoulSignalReference";
import { loadCrosswalkMapLinks } from "./src/crosswalkMapLinks";
import { crosswalkSignalColor } from "./src/CrosswalkSignalLegend";
import { MapSettings } from "./src/MapSettings";
import { DemoCameraLayer } from "./src/DemoCameraLayer";
import { WalkabilityLegend, walkabilityAppearance } from "./src/WalkabilityLegend";
import { useWalkability, useWalkabilityPreference } from "./src/useWalkability";
import { useCaptureMonitor } from "./src/useCaptureMonitor";
import { useForegroundWalk } from "./src/useForegroundWalk";
import { GpsMapIndicator } from "./src/GpsMapIndicator";
import { TestCrosswalkPoints } from "./src/TestCrosswalkPoints";
import { hasBundledInvite, inviteCode, redeemBundledInvite, redeemInvite } from "./src/signalApi";

import { currentLocationPlace } from "./src/currentLocation";

import { PlaceSearch, endpointName, type Endpoint, type Place } from "./src/PlaceSearch";

import { useWalkingRoute } from "./src/useWalkingRoute";

import { routeCrossings } from "./src/routeCrossings";
import { useRouteCrossingSignals } from "./src/useRouteCrossingSignals";
import { useRoutePreferences } from "./src/useRoutePreferences";
import { useRouteHistory } from "./src/useRouteHistory";
import { routePollingIds } from "./src/signalPolling";
import { useRouteSignalCycles } from "./src/useRouteSignalCycles";
import { useCrossingChoices } from "./src/useCrossingChoices";
import { choiceCrossings } from "./src/crossingChoices";
import { CrossingSignalPanel } from "./src/CrossingSignalPanel";
import { useCrossingCounts } from "./src/useCrossingCounts";
import { CrossingSignals, crossingLabel } from "./src/CrossingSignals";

import { RouteCards } from "./src/RouteCards";
import { WalkingGuide } from "./src/WalkingGuide";
import { ActionButton } from "./src/ActionButton";
import { LocateIcon, PinIcon, SearchIcon } from "./src/Icons";
import { color, fontFamily, radius, type, ui } from "./src/uiTheme";
import { meters, projectProgress, usableFix, type Coord, type Fix } from "./src/walkingGuidance";
import { completedRoute } from "./src/navigation";
import { slopeOverlays } from "./src/routeSlope";
import type { WalkingRoute } from "./src/useWalkingRoute";

const fonts = [{
  fontFamily,
  fontDefinitions: [
    { path: require("./assets/fonts/Pretendard-Regular.otf"), weight: 400 },
    { path: require("./assets/fonts/Pretendard-Medium.otf"), weight: 500 },
    { path: require("./assets/fonts/Pretendard-SemiBold.otf"), weight: 600 },
    { path: require("./assets/fonts/Pretendard-Bold.otf"), weight: 700 },
  ],
}];

const initialRegion = {
  latitude: 37.57,
  longitude: 126.94,
  latitudeDelta: 0.05,
  longitudeDelta: 0.05,
};
export default function App() {
  const [fontsLoaded, fontError] = useFonts(fonts);
  const [registering, setRegistering] = useState(hasBundledInvite);
  useEffect(() => {
    let mounted = true;
    let registration = Promise.resolve();

    const register = (code?: string) => {
      const automatic = code === undefined;
      if (!mounted || (automatic && !hasBundledInvite)) return Promise.resolve();
      registration = registration.then(async () => {
        if (!mounted) return;
        if (automatic) setRegistering(true);
        try {
          if (code) {
            await redeemInvite(code);
            if (mounted) Alert.alert('접속 등록 완료', '이 기기에서 서버를 사용할 수 있습니다.');
          } else {
            await redeemBundledInvite();
          }
        } catch (error) {
          const message = error instanceof Error ? error.message : '서버에 연결하지 못했습니다.';
          if (mounted) Alert.alert('접속 등록 실패', message, automatic ? [
            { text: '닫기', style: 'cancel' },
            { text: '다시 시도', onPress: () => { void register(); } },
          ] : undefined);
        } finally {
          if (mounted) setRegistering(false);
        }
      });
      return registration;
    };
    const listener = Linking.addEventListener('url', event => {
      const code = inviteCode(event.url);
      if (code) void register(code);
    });
    void Linking.getInitialURL().catch(() => null).then(url => register(url ? inviteCode(url) : undefined));
    return () => {
      mounted = false;
      listener.remove();
    };
  }, []);
  if (!fontsLoaded && !fontError) return null;
  if (registering) return <ActivityIndicator style={{ flex: 1 }} color={color.accent} accessibilityLabel="서버 접속 등록 중" />;

  return (
    <SQLiteProvider
      databaseName="walk_network_seoul_facilities_v7.db"
      assetSource={{ assetId: require("./assets/walk_network_seoul_v2.db") }}
    >
      <WalkMap />
    </SQLiteProvider>
  );
}

function WalkMap() {
  const db = useSQLiteContext();
  const { height } = useWindowDimensions();
  const [locating, setLocating] = useState(false);
  const locatingRef = useRef(false);
  const [gpsRetry, setGpsRetry] = useState(0);
  const gps = useForegroundWalk(true, gpsRetry);
  const latestFix = gps.samples.at(-1) ?? null;
  const gpsFix = gps.foreground && !gps.error && usableFix(latestFix, Date.now()) ? latestFix : null;
  const moveToCurrentLocation = async () => {
    if (locatingRef.current) return;
    locatingRef.current = true; setLocating(true); Keyboard.dismiss();
    try {
      const place = gpsFix ?? await currentLocationPlace();
      if (!gpsFix && gps.error) setGpsRetry(value => value + 1);
      map.current?.animateCameraTo({ latitude: place.latitude, longitude: place.longitude, zoom: 16 });
    } catch (error) {
      Alert.alert("현재 위치", error instanceof Error ? error.message : "현재 위치를 불러오지 못했습니다.");
    } finally {
      locatingRef.current = false; setLocating(false);
    }
  };
  const [routeOpen, setRouteOpen] = useState(false);
  const [routeTarget, setRouteTarget] = useState<Endpoint | null>(null);
  const [pickTarget, setPickTarget] = useState<Endpoint | null>(null);
  const [originPending, setOriginPending] = useState(false);
  const cameraCenter = useRef({ latitude: initialRegion.latitude, longitude: initialRegion.longitude });
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [captureFromMap, setCaptureFromMap] = useState(false);
  const capture = useCaptureMonitor(settingsOpen);
  const captureLabel = capture.status?.session_id
    ? capture.connectionError ? '촬영 상태 확인 중' : capture.status.state === 'stopping' ? '촬영 정리 중'
      : capture.status.test_mode ? '테스트 촬영 중' : '촬영 중' : null;
  const [showMapDetails, setShowMapDetails] = useState(false);
  const [showSignals, setShowSignals] = useState(false);
  const [showWalkability, setShowWalkability] = useWalkabilityPreference();
  const [selectedWalkabilityId, setSelectedWalkabilityId] = useState<number>();
  const map = useRef<NaverMapViewRef>(null);
  const [origin, setOrigin] = useState<Place | null>(null);
  const [destination, setDestination] = useState<Place | null>(null);
  const [region, setRegion] = useState(initialRegion);
  const [walkLayer, setWalkLayer] = useState<{ region: typeof region; data: typeof emptyWalkLayer }>();
  const layer = walkLayer?.data ?? emptyWalkLayer;
  const [loadError, setLoadError] = useState(false);
  const [selected, setSelected] = useState<Intersection | null>(null);
  const intersectionSignal = useIntersectionSignal(selected?.id);
  const { preferences, update: updatePreferences, error: preferencesError } = useRoutePreferences();
  const { history, remember, clearHistory } = useRouteHistory();
  const { routes, notes, requestKey, error: routeError, loading: routeLoading, retry } = useWalkingRoute(origin, destination, preferences);
  const recommendedIndex = routes?.findIndex(candidate => candidate.recommended) ?? -1;
  const [routeChoice, setRouteChoice] = useState({ key: "", index: 0 });
  const routeIndex = routeChoice.key === requestKey ? Math.min(routeChoice.index, (routes?.length ?? 1) - 1) : Math.max(0, recommendedIndex);
  const previewRoute = routes?.[routeIndex];
  const guideKey = `${requestKey}:${routeIndex}`;
  const [activeGuide, setActiveGuide] = useState<string | null>(null);
  const [navigationRoute, setNavigationRoute] = useState<{ key: string; route: WalkingRoute } | null>(null);
  const guiding = !!previewRoute && activeGuide === guideKey;
  const route = guiding && navigationRoute?.key === guideKey ? navigationRoute.route : previewRoute;
  const [position, setPosition] = useState<{ key: string; fix: Fix; along: number | null } | null>(null);
  const [following, setFollowing] = useState(true);
  const followRef = useRef(true);
  const lastFollowedFix = useRef<Coord | null>(null);
  const [testModeEnabled, setTestModeEnabled] = useState(false);
  const [testing, setTesting] = useState(false);
  const [picking, setPicking] = useState(false);
  const [testPoint, setTestPoint] = useState<{ point: Coord; id: number } | null>(null);
  const [endedCycleSession, setEndedCycleSession] = useState<string | null>(null);
  const [crossingSelection, setCrossingSelection] = useState<{ route: WalkingRoute; key: string } | null>(null);
  const onPosition = useCallback((fix: Fix | null, along: number | null) => {
    setPosition(fix ? { key: guideKey, fix, along } : null);
    if (fix && guiding && followRef.current) {
      const next: Coord = [fix.longitude, fix.latitude];
      const previous = lastFollowedFix.current;
      if (previous && meters(previous, next) < 1) return;
      lastFollowedFix.current = next;
      map.current?.animateCameraTo({ latitude: fix.latitude, longitude: fix.longitude, zoom: 17 });
    }
  }, [guideKey, guiding]);
  const onNavigationRoute = useCallback((next: WalkingRoute) => {
    setNavigationRoute({ key: guideKey, route: next });
    setSelected(null);
    setCrossingSelection(null);
  }, [guideKey]);
  const setLocationPicking = (value: boolean) => {
    setPicking(value);
    if (value) {
      followRef.current = false;
      setFollowing(false);
    }
  };
  const setSimulation = (value: boolean) => {
    setTesting(value && testModeEnabled);
    setPicking(false);
    setTestPoint(null);
    setPosition(null);
    setNavigationRoute(null);
    followRef.current = true;
    lastFollowedFix.current = null;
    setFollowing(true);
  };
  const stopGuide = () => {
    if (guiding) setEndedCycleSession(guideKey);
    setActiveGuide(null);
    setPosition(null);
    setNavigationRoute(null);
    setCrossingSelection(null);
    setTesting(false);
    setPicking(false);
    setTestPoint(null);
  };
  const crossings = useMemo(() => routeCrossings(route, allIntersections)
    .filter(crossing => crossing.hasSignal === true), [route]);
  const choiceResult = useCrossingChoices(route);
  const collectionCrossings = useMemo(() => [
    ...crossings,
    ...(choiceResult?.choices ?? []).flatMap(choice => choiceCrossings(choice, allIntersections).flat()
      .map(crossing => ({ ...crossing, along: choice.start_m + crossing.along, endAlong: choice.end_m }))),
  ], [crossings, choiceResult]);
  const shouldCollectSignals = testModeEnabled && endedCycleSession !== guideKey;
  const { responses: crossingResponses, updatePollingIds } = useRouteCrossingSignals(collectionCrossings, guideKey, shouldCollectSignals);
  const crossingCounts = useCrossingCounts(collectionCrossings);
  const signalCycles = useRouteSignalCycles(guideKey, shouldCollectSignals, collectionCrossings, crossingResponses, crossingCounts);
  const selectedCrossing = crossingSelection && crossingSelection.route === route
    ? crossings.find(crossing => crossing.key === crossingSelection.key) : undefined;
  const detailIntersection = selected ?? selectedCrossing?.intersection;
  const detailIntersectionId = detailIntersection?.id;
  const [detailLinks, setDetailLinks] = useState<{ id: string; links: Awaited<ReturnType<typeof loadCrosswalkMapLinks>> }>();
  useEffect(() => {
    if (!detailIntersectionId) return;
    let active = true;
    void loadCrosswalkMapLinks(db, intersectionCrosswalks(detailIntersectionId)).then(links => {
      if (active) setDetailLinks({ id: detailIntersectionId, links });
    }).catch(() => {
      if (active) setDetailLinks(undefined);
    });
    return () => { active = false; };
  }, [db, detailIntersectionId]);
  const routeDetailId = selectedCrossing?.intersection?.id;
  useEffect(() => {
    const update = () => {
      const ids = routePollingIds(collectionCrossings, crossingResponses, crossingCounts, signalCycles,
        guiding && position?.key === guideKey ? position : null, Date.now());
      if (routeDetailId && !ids.includes(routeDetailId)) ids.push(routeDetailId);
      updatePollingIds(ids.filter(id => id !== selected?.id));
    };
    update();
    const timer = setInterval(update, 1000);
    return () => clearInterval(timer);
  }, [collectionCrossings, crossingResponses, crossingCounts, signalCycles, guiding, position, guideKey,
    routeDetailId, selected?.id, updatePollingIds]);
  const focusSignal = (latitude: number, longitude: number) => {
    followRef.current = false;
    setFollowing(false);
    map.current?.animateCameraTo({ latitude, longitude, zoom: height < 850 ? 18 : 18.5 });
  };
  const showIntersection = (point: Intersection) => {
    if (picking || pickTarget) return;
    setCrossingSelection(null);
    setSelected(point);
    focusSignal(point.latitude, point.longitude);
  };
  const showCrossing = (crossing: typeof crossings[number]) => {
    if (!route || picking) return;
    setSelected(null);
    setCrossingSelection({ route, key: crossing.key });
    focusSignal(crossing.intersection?.latitude ?? crossing.center[1], crossing.intersection?.longitude ?? crossing.center[0]);
  };
  const profileSignals = useMemo(() => (routes ?? []).map(candidate => {
    const markers = candidate === route ? crossings :
      routeCrossings(candidate, allIntersections).filter(crossing => crossing.hasSignal === true);
    return markers.map(marker => ({ key: marker.key, distance: projectProgress(marker.center, candidate.coordinates).along }));
  }), [routes, route, crossings]);
  const [signalNow, setSignalNow] = useState(Date.now);
  useEffect(() => {
    if (!crossings.length || !testModeEnabled || !intersectionSignal.foreground) return;
    const timer = setInterval(() => setSignalNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [crossings.length, testModeEnabled, intersectionSignal.foreground]);
  const routeDetailSignal = routeDetailId && shouldCollectSignals && intersectionSignal.foreground
    ? crossingResponses[routeDetailId] : undefined;
  const mapCrosswalks = detailIntersectionId && detailLinks?.id === detailIntersectionId ? intersectionCrosswalkSignals(detailIntersectionId,
    selected ? intersectionSignal.snapshot : routeDetailSignal?.data,
    selected ? intersectionSignal.elapsed : routeDetailSignal
      ? Math.max(0, (Math.max(signalNow, intersectionSignal.now) - routeDetailSignal.at) / 1000) : 0)
    .flatMap(crosswalk => {
      const link = detailLinks.links.get(crosswalk.id);
      return link ? [{ id: crosswalk.id, status: crosswalk.status, ...link }] : [];
    }) : [];
  const routeCoords = useMemo(() => route?.coordinates.map(([longitude, latitude]) => ({ latitude, longitude })) ?? [], [route]);
  const slopeLines = useMemo(() => slopeOverlays(route?.elevation), [route]);
  const traveled = useMemo(() => guiding && route && position?.key === guideKey
    ? completedRoute(route.coordinates, position.along).map(([longitude, latitude]) => ({ latitude, longitude }))
    : [], [guiding, route, position, guideKey]);
  const fitRoute = useCallback(() => {
    if (!route) return;
    const longitudes = route.coordinates.map(p => p[0]);
    const latitudes = route.coordinates.map(p => p[1]);
    const west = Math.min(...longitudes), east = Math.max(...longitudes);
    const south = Math.min(...latitudes), north = Math.max(...latitudes);
    const dx = Math.max(east - west, 0.001) * 0.35;
    const dy = Math.max(north - south, 0.001) * 0.8;
    map.current?.animateCameraWithTwoCoords({
      coord1: { latitude: south - dy, longitude: west - dx }, coord2: { latitude: north + dy, longitude: east + dx },
    });
  }, [route]);
  useEffect(() => { if (!guiding) fitRoute(); }, [fitRoute, guiding]);
  useEffect(() => {
    if (origin && destination) remember({ origin, destination });
  }, [origin, destination, remember]);
  const intersections = useMemo(() => visibleIntersections(region), [region]);

  const markers = showMapDetails || showSignals ? intersections.locations : [];

  useEffect(() => {
    let active = true;
    loadWalkLayer(db, region).then((result) => {
      if (!active) return;
      setWalkLayer({ region, data: result });
      setLoadError(false);
      if (__DEV__) {
        console.log("[walk-layer]", JSON.stringify({
          latitude: region.latitude,
          longitude: region.longitude,
          latitudeDelta: region.latitudeDelta,
          longitudeDelta: region.longitudeDelta,
          status: result.status,
          renderedLines: result.geojson.features.length,
          fetchedLines: result.fetchedLines,
          coordinateBytes: result.coordinateBytes,
          loadMs: result.loadMs,
        }));
      }
    }).catch((error) => {
      if (!active) return;
      setWalkLayer({ region, data: emptyWalkLayer });
      setLoadError(true);
      console.error("[walk-layer]", error);
    });
    // A slower query for an earlier viewport must not replace the latest one.
    return () => { active = false; };
  }, [db, region]);

  const lines = useMemo(() => layer.geojson.features.map(feature => ({
    id: feature.id,
    coords: feature.geometry.coordinates.map(([longitude, latitude]) => ({ latitude, longitude })),
  })), [layer]);
  const showWalkabilityLayer = showWalkability && !routeOpen && !pickTarget && !picking && !selected && !selectedCrossing;
  const currentWalkLayer = walkLayer?.region === region;
  const readyWalkLayer = currentWalkLayer && layer.status === 'ready' && lines.length > 0;
  const walkability = useWalkability(region, showWalkabilityLayer && readyWalkLayer, showWalkabilityLayer, capture.walkabilityRevision);
  const walkabilityLines = walkability.status === 'ready' ? lines.flatMap(line => {
    const state = walkability.links.get(line.id);
    return state && line.coords.length >= 2 ? [{ ...line, state }] : [];
  }) : [];
  const selectedWalkability = walkabilityLines.find(line => line.id === selectedWalkabilityId)?.state;
  const walkabilityMessage = !currentWalkLayer ? '보행로를 불러오는 중…'
    : loadError ? '보행로를 불러오지 못했습니다.'
    : layer.status !== 'ready' ? '지도를 확대하면 통행 상태를 볼 수 있어요.'
    : !lines.length ? undefined
    : walkability.status === 'unsupported' ? '연결한 서버에 통행 상태 조회가 아직 열려 있지 않습니다.'
    : walkability.status === 'unauthorized' ? '서버 접속 등록을 확인해 주세요.'
    : walkability.status === 'unavailable' ? '서버의 통행 상태를 잠시 사용할 수 없습니다.'
    : walkability.status === 'incompatible' ? '서버와 앱의 보행망 버전이 다릅니다.'
    : walkability.status === 'error' ? '통행 상태를 불러오지 못했습니다.'
    : walkability.status === 'loading' ? '통행 상태를 불러오는 중…' : undefined;

  const clearRoute = () => {
    Keyboard.dismiss(); setOrigin(null); setDestination(null); setSelected(null);
    stopGuide();
    setRouteChoice({ key: "", index: 0 });
  };
  // Like commercial map apps, an empty origin starts as the current location and the destination search opens.
  const openRoute = () => {
    Keyboard.dismiss(); setSelected(null);
    setRouteTarget(destination ? null : "destination"); setRouteOpen(true);
    if (!origin) {
      setOriginPending(true);
      void currentLocationPlace().then(place => setOrigin(prev => prev ?? place))
        .catch(() => undefined).finally(() => setOriginPending(false));
    }
  };
  const selectEndpoint = (target: Endpoint, place: Place) => {
    if (target === "origin") setOrigin(place); else setDestination(place);
    setSelected(null);
    stopGuide();
    map.current?.animateCameraTo({ latitude: place.latitude, longitude: place.longitude, zoom: 16 });
  };
  const confirmPick = () => {
    if (!pickTarget) return;
    const { latitude, longitude } = cameraCenter.current;
    selectEndpoint(pickTarget, { name: "지도에서 선택한 위치", address: `${latitude.toFixed(5)}, ${longitude.toFixed(5)}`, latitude, longitude });
    const other = pickTarget === "origin" ? destination : origin ?? (originPending || null);
    setPickTarget(null);
    if (!other) { setRouteTarget(pickTarget === "origin" ? "destination" : "origin"); setRouteOpen(true); }
  };
  const cancelPick = () => { setPickTarget(null); setRouteTarget(null); setRouteOpen(true); };
  const onPickBack = useEffectEvent(() => { cancelPick(); return true; });
  useEffect(() => {
    if (!pickTarget) return;
    const subscription = BackHandler.addEventListener("hardwareBackPress", () => onPickBack());
    return () => subscription.remove();
  }, [pickTarget]);
  const routeSummary = origin || destination
    ? `${origin?.name ?? "출발지 선택"} → ${destination?.name ?? "도착지 선택"}` : null;

  const message = loadError
    ? "보행로를 불러오지 못했습니다. 지도를 움직여 다시 시도해 주세요."
    : null;

  return (
    <View style={styles.container}>
      <StatusBar style="dark" />
      <NaverMapView
        ref={map}
        style={styles.map}
        initialCamera={{ latitude: initialRegion.latitude, longitude: initialRegion.longitude, zoom: 12 }}
        onCameraChanged={({ latitude, longitude }) => { cameraCenter.current = { latitude, longitude }; }}
        onCameraIdle={({ latitude, longitude, region: visibleRegion }) => {
          cameraCenter.current = { latitude, longitude };
          setRegion(naverRegionToCenter(visibleRegion));
        }}
        onTapMap={({ latitude, longitude }) => {
          if (guiding && testing && picking) {
            setTestPoint({ point: [longitude, latitude], id: Date.now() });
            setPicking(false);
          }
        }}
        isZoomGesturesEnabled={true}
        isShowZoomControls={false}
        isTiltGesturesEnabled={false}
        isRotateGesturesEnabled={false}
        logoAlign="TopRight"
        logoMargin={{ top: 108, right: 12 }}
        mapPadding={detailIntersection ? { bottom: Math.min(340, Math.round(height * 0.45)) } : undefined}
      >
        {testModeEnabled && <TestCrosswalkPoints region={region} />}
        {showMapDetails && lines.map(line => (
          <NaverMapPolylineOverlay key={line.id} coords={line.coords} width={2} color="#2563EB" />
        ))}
        {walkabilityLines.map(line => {
          const appearance = walkabilityAppearance[line.state.status];
          const onTap = () => setSelectedWalkabilityId(line.id);
          return <React.Fragment key={`walkability-${line.id}`}>
            <NaverMapPolylineOverlay coords={line.coords} width={appearance.width + 4} color={color.surface} zIndex={110} onTap={onTap} />
            <NaverMapPolylineOverlay coords={line.coords} width={appearance.width} color={appearance.line} zIndex={111} onTap={onTap} />
          </React.Fragment>;
        })}
        {markers.map(point => (
          <NaverMapMarkerOverlay key={`intersection-${point.id}`}
            latitude={point.latitude} longitude={point.longitude}
            width={20} height={28} zIndex={selected?.id === point.id ? 200 : 0}
            image={selected?.id === point.id ? require("./assets/signal-marker-selected.png") : require("./assets/signal-marker.png")}
            anchor={{ x: 0.5, y: 1 }}
            caption={{ text: point.name, minZoom: 16, textSize: 11 }}
            onTap={() => showIntersection(point)} />
        ))}
        {crossings.map(crossing => <NaverMapMarkerOverlay key={crossing.key}
          latitude={crossing.center[1]} longitude={crossing.center[0]} width={20} height={28} zIndex={200}
          isForceShowIcon={true} isHideCollidedMarkers={false} isHideCollidedSymbols={false}
          image={require("./assets/signal-marker-selected.png")} anchor={{ x: 0.5, y: 1 }}
          caption={{ text: crossingLabel(crossing, crossingResponses[crossing.intersection?.id ?? ''], signalNow,
            crossingCounts[crossing.intersection?.id ?? ''], testModeEnabled), minZoom: 16, textSize: 11 }}
          onTap={() => showCrossing(crossing)} />)}
        {selectedCrossing?.faces?.map(([longitude, latitude, bearing], index) => <NaverMapMarkerOverlay
          key={`${selectedCrossing.key}-face-${index}`} latitude={latitude} longitude={longitude}
          width={18} height={25} zIndex={201} image={{ symbol: 'blue' }}
          caption={{ text: `보행등 ${index + 1} · ${bearing}°`, textSize: 11 }} />)}
        {routeCoords.length >= 2 && <NaverMapPolylineOverlay coords={routeCoords} width={6}
          color={slopeLines.length ? color.disabled : color.route} zIndex={100} />}
        {slopeLines.map((line, index) => <NaverMapPolylineOverlay key={index} coords={line.coords}
          width={6} color={line.color} zIndex={101} />)}
        {traveled.length >= 2 && <NaverMapPolylineOverlay coords={traveled} width={7} color={color.disabled} zIndex={102} />}
        {mapCrosswalks.map(crosswalk => <React.Fragment key={crosswalk.id}>
          <NaverMapPolylineOverlay coords={crosswalk.coords} width={11} color={color.surface} zIndex={150} />
          {crosswalk.status === 'unknown' ? crosswalk.dashes.map((coords, index) =>
            <NaverMapPolylineOverlay key={index} coords={coords} width={7} color={crosswalkSignalColor.unknown}
              capType="Butt" zIndex={151} />)
            : <NaverMapPolylineOverlay coords={crosswalk.coords} width={7} color={crosswalkSignalColor[crosswalk.status]} zIndex={151} />}
        </React.Fragment>)}
        {guiding && testing && position?.key === guideKey && <NaverMapMarkerOverlay
          latitude={position.fix.latitude} longitude={position.fix.longitude} width={22} height={28}
          tintColor={color.route} caption={{ text: testing ? "가상 위치" : "현재 위치", textSize: 12 }} />}
        {gpsFix && <GpsMapIndicator fix={gpsFix} />}
        {origin && <NaverMapMarkerOverlay latitude={origin.latitude} longitude={origin.longitude}
          tintColor="#16a34a" caption={{ text: "출발", textSize: 14 }} />}
        {destination && <NaverMapMarkerOverlay latitude={destination.latitude} longitude={destination.longitude}
          tintColor="#dc2626" caption={{ text: "도착", textSize: 14 }} />}
      </NaverMapView>
      {pickTarget && <>
        <View pointerEvents="none" style={styles.pickCenter}>
          <View style={styles.pickPin}><PinIcon size={30} color={pickTarget === "origin" ? color.success : color.error} /></View>
        </View>
        <View pointerEvents="none" style={[ui.card, ui.floating, styles.pickHint]}>
          <Text style={type.label}>지도를 움직여 {endpointName[pickTarget]}에 핀을 맞추세요</Text>
        </View>
        <View style={[styles.startBar, styles.pickBar]}>
          <ActionButton label="취소" variant="secondary" onPress={cancelPick} style={styles.pickCancel} />
          <ActionButton label={`이 위치를 ${endpointName[pickTarget]}로`} onPress={confirmPick} style={styles.pickConfirm} />
        </View>
      </>}
      {!routeOpen && !pickTarget && !guiding && <View style={styles.topBar} pointerEvents="box-none">
        <Pressable accessibilityRole="button" accessibilityLabel="설정 열기"
          style={({ pressed }) => [ui.card, ui.floating, styles.settingsButton, pressed && ui.pressed]}
          onPress={() => { Keyboard.dismiss(); setSettingsOpen(true); }}>
          <Text style={styles.settingsLabel}>⚙ 설정</Text>
        </Pressable>
        {captureLabel && <Pressable accessibilityRole="button" accessibilityLabel={`${captureLabel}, 현장 촬영 열기`}
          accessibilityLiveRegion="polite" style={({ pressed }) => [ui.card, ui.floating, styles.captureBadge, pressed && ui.pressed]}
          onPress={() => { setCaptureFromMap(true); setSettingsOpen(true); }}>
          <View style={[styles.captureDot, capture.connectionError && styles.captureDotMuted]} />
          <Text style={type.label}>{captureLabel}</Text>
        </Pressable>}
        <View style={[ui.card, ui.floating, styles.routeBar]}>
          <Pressable accessibilityRole="button" accessibilityLabel={routeSummary ? `길 찾기 열기, ${routeSummary}` : "길 찾기 열기"}
            style={({ pressed }) => [styles.routeBarOpen, pressed && ui.pressed]}
            onPress={openRoute}>
            <SearchIcon />
            <Text numberOfLines={1} style={[styles.routeBarText, !routeSummary && styles.routeBarPlaceholder]}>
              {routeSummary ?? "길 찾기…"}
            </Text>
          </Pressable>
          {routeSummary && <Pressable accessibilityRole="button" accessibilityLabel="경로 지우기" onPress={clearRoute}
            style={({ pressed }) => [styles.routeBarClear, pressed && ui.pressed]}>
            <Text style={styles.routeBarClearText}>×</Text>
          </Pressable>}
        </View>
      </View>}
      {(routeLoading || routeError || route) && !selected && !selectedCrossing && !guiding && !routeOpen && !pickTarget && <View style={[styles.routeInfo, (routeLoading || routeError) && styles.routeFeedback]}>
        {route && <CrossingSignals crossings={crossings} responses={crossingResponses} counts={crossingCounts} now={signalNow}
          enabled={testModeEnabled} onSelect={showCrossing} />}
        {routeLoading ? <Text style={type.body}>도보 경로 찾는 중…</Text> : routeError ? <>
          <Text style={ui.error}>{routeError}</Text>
          <ActionButton label="다시 시도" variant="secondary" onPress={retry} style={styles.retry} />
        </> : routes && <RouteCards key={requestKey} routes={routes} selectedIndex={routeIndex} notes={notes} signalPositions={profileSignals}
          onSelect={index => { setRouteChoice({ key: requestKey, index }); setSelected(null); }} />}
      </View>}
      {route && !selected && !selectedCrossing && !guiding && !routeOpen && !pickTarget && <View style={styles.startBar}>
        <ActionButton label={`경로 ${routeIndex + 1} 안내 시작`} style={styles.startButton}
          onPress={() => {
            Keyboard.dismiss();
            setSimulation(false);
            setEndedCycleSession(null);
            setCrossingSelection(null);
            setActiveGuide(guideKey); setSelected(null);
          }} />
      </View>}
      {routeOpen && <PlaceSearch origin={origin} destination={destination} originPending={originPending} initialTarget={routeTarget}
        history={history} onClearHistory={clearHistory} onHistorySelect={entry => {
          setOrigin(entry.origin);
          setDestination(entry.destination);
          setRouteChoice({ key: "", index: 0 });
          setSelected(null);
          stopGuide();
          setRouteOpen(false);
          retry();
        }}
        onClose={() => setRouteOpen(false)} onClear={clearRoute}
        onPickOnMap={target => { Keyboard.dismiss(); setRouteOpen(false); setPickTarget(target); }} onSwap={() => {
        setOrigin(destination);
        setDestination(origin);
        setRouteChoice({ key: "", index: 0 });
        setSelected(null);
        stopGuide();
      }} onSelect={selectEndpoint} />}
      {message && (
        <View style={[ui.card, ui.floating, styles.notice]} pointerEvents="none">
          <Text style={type.body}>{message}</Text>
        </View>
      )}
      {showWalkabilityLayer && !settingsOpen && (walkabilityMessage || walkabilityLines.length > 0) && <WalkabilityLegend message={walkabilityMessage}
        truncated={walkability.status === 'ready' && walkability.truncated}
        cached={walkability.status === 'ready' && walkability.cached} selected={selectedWalkability} guiding={guiding}
        onClose={() => setSelectedWalkabilityId(undefined)} />}
      {guiding && route && destination && <WalkingGuide key={guideKey + ':' + testing}
        gps={gps} route={route} destination={destination} preferences={preferences}
        strategy={previewRoute?.recommended ? 'recommended' : previewRoute?.strategies?.[0]}
        crossings={crossings} responses={crossingResponses} counts={crossingCounts}
        choices={choiceResult?.choices ?? []} choiceError={choiceResult?.error}
        collectionCrossings={collectionCrossings} signalCycles={signalCycles}
        testModeEnabled={testModeEnabled} testing={testing} picking={picking} placed={testPoint}
        onTesting={setSimulation} onPicking={setLocationPicking}
        hidden={!!selected || !!selectedCrossing || settingsOpen} following={following}
        onOverview={() => { followRef.current = false; setFollowing(false); fitRoute(); }}
        onFollow={() => {
          followRef.current = true;
          setFollowing(true);
          if (position?.key === guideKey) {
            lastFollowedFix.current = [position.fix.longitude, position.fix.latitude];
            map.current?.animateCameraTo({ latitude: position.fix.latitude, longitude: position.fix.longitude, zoom: 17 });
          }
        }}
        onSettings={() => setSettingsOpen(true)}
        onRoute={onNavigationRoute} onStop={stopGuide} onPosition={onPosition} />}
      {selected && <SignalPanel key={selected.id} intersection={selected} signal={intersectionSignal}
        showMapSignals={mapCrosswalks.length > 0} onClose={() => setSelected(null)} />}
      {selectedCrossing && <CrossingSignalPanel crossing={selectedCrossing}
        response={crossingResponses[selectedCrossing.intersection?.id ?? '']}
        count={crossingCounts[selectedCrossing.intersection?.id ?? '']} now={signalNow} enabled={testModeEnabled}
        showMapSignals={mapCrosswalks.length > 0}
        onClose={() => setCrossingSelection(null)} />}
      {!selected && !selectedCrossing && !routeOpen && !guiding && <Pressable accessibilityRole="button" accessibilityLabel="내 현위치로 지도 이동"
        accessibilityState={{ disabled: locating, busy: locating }} disabled={locating}
        onPress={() => void moveToCurrentLocation()}
        style={({ pressed }) => [ui.card, ui.floating, styles.locateButton,
          { bottom: pickTarget ? 110 : !guiding && (route || routeLoading || routeError) ? 380 : 24 }, pressed && ui.pressed]}>
        {locating ? <ActivityIndicator color={color.route} /> : <LocateIcon size={26} color={color.route} />}
      </Pressable>}
      {/* Route results already mark their signals and cover this corner with the crossing list. */}
      {!selected && !selectedCrossing && !routeOpen && !guiding && !pickTarget && !route && !routeLoading && !routeError && <Pressable
        accessibilityRole="button"
        accessibilityLabel={showSignals ? "신호등 마커 숨기기" : "신호등 마커 보기"} accessibilityState={{ selected: showSignals }}
        onPress={() => setShowSignals(value => !value)}
        style={({ pressed }) => [ui.card, ui.floating, styles.signalToggle, showSignals && styles.signalToggleActive,
          { bottom: 24 }, pressed && ui.pressed]}>
        <Image source={require("./assets/signal-marker.png")} style={styles.signalToggleIcon} resizeMode="contain" />
      </Pressable>}
      <DemoCameraLayer status={capture.status} />
      {settingsOpen && <MapSettings capture={capture} openCapture={captureFromMap} showMapDetails={showMapDetails} showWalkability={showWalkability}
        onChangeWalkability={value => {
          setShowWalkability(value);
          if (!value) setSelectedWalkabilityId(undefined);
        }} onClose={() => { setSettingsOpen(false); setCaptureFromMap(false); }}
        preferences={preferences} preferencesError={preferencesError} onChangePreferences={updatePreferences}
        testModeEnabled={testModeEnabled} onChangeTestMode={value => {
          setTestModeEnabled(value);
          if (!value && testing) setSimulation(false);
        }}
        onChangeMapDetails={value => {
          setShowMapDetails(value);
          if (!value) setSelected(null);
        }} />}
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: color.canvas,
  },
  map: {
    width: "100%",
    height: "100%",
  },
  locateButton: { position: "absolute", right: 16, width: 48, height: 48, borderRadius: radius.card, alignItems: "center", justifyContent: "center" },
  signalToggle: { position: "absolute", left: 16, width: 48, height: 48, borderRadius: radius.card, alignItems: "center", justifyContent: "center" },
  signalToggleActive: { borderColor: color.route, borderWidth: 2 },
  signalToggleIcon: { width: 20, height: 28 },
  topBar: { position: "absolute", top: 60, left: 12, right: 12, flexDirection: "row", gap: 8 },
  settingsButton: { minHeight: 44, justifyContent: "center", paddingHorizontal: 14, borderRadius: radius.control },
  settingsLabel: { ...type.label, color: color.accent },
  captureBadge: { minHeight: 44, paddingHorizontal: 10, gap: 6, flexDirection: "row", alignItems: "center" },
  captureDot: { width: 8, height: 8, borderRadius: 4, backgroundColor: color.error },
  captureDotMuted: { backgroundColor: color.muted },
  routeBar: { flex: 1, minWidth: 0, flexDirection: "row", alignItems: "center", borderRadius: radius.control },
  routeBarOpen: { flex: 1, minWidth: 0, minHeight: 44, flexDirection: "row", alignItems: "center", gap: 8, paddingHorizontal: 12,
    borderRadius: radius.control },
  routeBarText: { ...type.label, flex: 1 },
  routeBarPlaceholder: { color: color.muted, fontWeight: "400" },
  routeBarClear: { width: 44, height: 44, alignItems: "center", justifyContent: "center" },
  routeBarClearText: { fontSize: 24, color: color.muted },
  routeInfo: { position: "absolute", bottom: 104, left: 12, right: 12 },
  routeFeedback: { ...ui.card, ...ui.floating, padding: 14 },
  startBar: { position: "absolute", bottom: 0, left: 0, right: 0, paddingHorizontal: 12, paddingTop: 10, paddingBottom: 34,
    backgroundColor: color.surface, borderTopColor: color.border, borderTopWidth: 1 },
  startButton: { minHeight: 50 },
  pickCenter: { position: "absolute", top: 0, right: 0, bottom: 0, left: 0, alignItems: "center", justifyContent: "center" },
  // PinIcon is 30 × 45; lift it so the stem tip sits on the map centre.
  pickPin: { transform: [{ translateY: -22.5 }] },
  pickHint: { position: "absolute", top: 60, alignSelf: "center", maxWidth: "90%", paddingVertical: 10, paddingHorizontal: 14 },
  pickBar: { flexDirection: "row", gap: 8 },
  pickCancel: { minHeight: 50, flex: 1 },
  pickConfirm: { minHeight: 50, flex: 2 },
  retry: { alignSelf: "flex-start", marginTop: 8 },
  notice: {
    position: "absolute",
    bottom: 160,
    alignSelf: "center",
    maxWidth: "90%",
    padding: 12,
  },
});
