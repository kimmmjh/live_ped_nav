import { useRoutePreferences } from "./src/useRoutePreferences";
import React, { useCallback, useEffect, useEffectEvent, useMemo, useRef, useState } from "react";
import { ActivityIndicator, Alert, BackHandler, Image, Keyboard, Pressable, StyleSheet, Text, View, useWindowDimensions } from "react-native";
import { NaverMapView, NaverMapPolylineOverlay, NaverMapMarkerOverlay, type NaverMapViewRef } from "@mj-studio/react-native-naver-map";
import { MaterialIcons } from "@expo/vector-icons";
import { useFonts } from "expo-font";
import { StatusBar } from "expo-status-bar";
import { naverRegionToCenter } from "./src/mapRegion";
import { emptyWalkLayer, loadWalkLayer } from "./src/walkNetwork";
import { SQLiteProvider, useSQLiteContext } from "expo-sqlite";
import { visibleIntersections, allIntersections, type Intersection } from "./src/intersections";
import type { MapCrossingSignal } from "./src/mapCrossingSignals";
import { TestRoadClosurePicker, type TestClosure } from "./src/TestRoadClosurePicker";
import { BlockedRoadMarkers } from "./src/BlockedRoadMarkers";
import { TestCrosswalkPoints } from "./src/TestCrosswalkPoints";
import { SignalPanel } from "./src/SignalPanel";
import { MapSettings } from "./src/MapSettings";

import { currentLocationPlace } from "./src/currentLocation";

import { PlaceSearch, endpointName, type Endpoint, type Place } from "./src/PlaceSearch";

import { useRouteHistory } from "./src/useRouteHistory";
import { useWalkingRoute, type WalkingRoute } from "./src/useWalkingRoute";

import { routeCrossings, groupSignalCrossings, uniqueSignalMarkers } from "./src/routeCrossings";
import { useRouteCrossingSignals } from "./src/useRouteCrossingSignals";
import { routePollingIds } from "./src/signalPolling";
import { useCrossingChoices } from "./src/useCrossingChoices";
import { choiceCrossings } from "./src/crossingChoices";
import { useRouteSignalCycles } from "./src/useRouteSignalCycles";
import { useCrossingCounts } from "./src/useCrossingCounts";
import { CrossingSignals } from "./src/CrossingSignals";

import { CrossingSignalPanel } from "./src/CrossingSignalPanel";

import { slopeOverlays } from "./src/routeSlope";
import { RouteCards } from "./src/RouteCards";
import { WalkingGuide } from "./src/WalkingGuide";
import { projectProgress, usableFix, type Fix, type Coord } from "./src/walkingGuidance";
import { useForegroundWalk } from "./src/useForegroundWalk";
import { GpsMapIndicator } from "./src/GpsMapIndicator";
import { ActionButton } from "./src/ActionButton";
import { Icon } from "./src/Icon";
import { color, dark, fontFamily, mapCaption, radius, type, ui } from "./src/uiTheme";

import { completedRoute } from "./src/navigation";
import { hasBundledInvite, redeemBundledInvite } from "./src/signalApi";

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

// Signal colours for the crossings drawn on the map around a selected intersection.
const crossingLineColor = { green: color.success, red: color.error, unknown: color.disabled };

export default function App() {
  useBundledRegistration();
  const [fontsLoaded, fontError] = useFonts(fonts);
  useFonts(MaterialIcons.font);
  if (!fontsLoaded && !fontError) return null;
  return (
    <SQLiteProvider
      databaseName="walk_network_seoul_facilities_v8.db"
      assetSource={{ assetId: require("./assets/walk_network_seoul_v2.db") }}
    >
      <WalkMap />
    </SQLiteProvider>
  );
}

// Register this installation with the bundled enrollment code on first launch.
// Server requests also wait for the same registration, so the map stays usable meanwhile.
function useBundledRegistration() {
  useEffect(() => {
    if (!hasBundledInvite) return;
    let mounted = true;
    const register = () => {
      redeemBundledInvite().catch(error => {
        if (!mounted) return;
        Alert.alert("서버 접속 등록 실패", error instanceof Error ? error.message : "서버에 연결하지 못했습니다.", [
          { text: "닫기", style: "cancel" },
          { text: "다시 시도", onPress: register },
        ]);
      });
    };
    register();
    return () => { mounted = false; };
  }, []);
}

function WalkMap() {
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
      // The map already follows GPS; ask for a single fix only when that has nothing usable.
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
  const {preferences, update: updatePreferences, error: preferencesError} = useRoutePreferences();
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [showSignals, setShowSignals] = useState(false);
  const map = useRef<NaverMapViewRef>(null);
  const [origin, setOrigin] = useState<Place | null>(null);
  const [destination, setDestination] = useState<Place | null>(null);
  const { history, remember, clearHistory } = useRouteHistory();
  const [submittedEndpoints, setSubmittedEndpoints] = useState<{ origin: Place; destination: Place } | null>(null);
  const [mapSize,setMapSize] = useState({width:0,height:0});
  const [region, setRegion] = useState(initialRegion);
  const [selected, setSelected] = useState<Intersection | null>(null);
  const [mapSignalLayer,setMapSignalLayer]=useState<{id:string;lines:MapCrossingSignal[]}|null>(null);
  const [mapCrossingKey,setMapCrossingKey]=useState<string|null>(null);
  const [closures, setClosures] = useState<TestClosure[]>([]);
  const testBlocked = closures.map(c => c.id).join(',');
  const { routes, notes: routeNotes, requestKey, error: routeError, loading: routeLoading, retry } = useWalkingRoute(submittedEndpoints?.origin ?? null, submittedEndpoints?.destination ?? null, preferences, testBlocked);
  const [routeChoice, setRouteChoice] = useState({ key: "", index: 0 });
  const routeIndex = routeChoice.key === requestKey ? Math.min(routeChoice.index, (routes?.length ?? 1) - 1) : 0;
  const previewRoute = routes?.[routeIndex];
  const guideKey = `${requestKey}:${routeIndex}`;
  const [testModeEnabled,setTestModeEnabled]=useState(false);
  const [testing,setTesting]=useState(false);
  const [picking,setPicking]=useState(false);
  const [testPoint,setTestPoint]=useState<{point:Coord;id:number}|null>(null);
  const [endedCycleSession,setEndedCycleSession]=useState<string|null>(null);
  const [activeGuide, setActiveGuide] = useState<string | null>(null);
  const [navigationRoute, setNavigationRoute] = useState<{key:string;route:WalkingRoute}|null>(null);
  const guiding = !!previewRoute && activeGuide === guideKey;
  const route = guiding && navigationRoute?.key === guideKey ? navigationRoute.route : previewRoute;
  const [position, setPosition] = useState<{ key: string; fix: Fix; along:number|null } | null>(null);
  const [following,setFollowing] = useState(true);
  const followRef = useRef(true);
  const onPosition = useCallback((fix: Fix | null, along:number|null) => {
    setPosition(fix ? { key: guideKey, fix, along } : null);
    if (fix && guiding && followRef.current) {
      map.current?.animateCameraTo({ latitude: fix.latitude, longitude: fix.longitude, zoom: 17 });
    }
  }, [guideKey, guiding]);
  const traveled = useMemo(() => guiding && route ? completedRoute(route.coordinates,position?.key===guideKey?position.along:null)
    .map(([longitude,latitude])=>({latitude,longitude})) : [],[guiding,route,position,guideKey]);
  const rawCrossings = useMemo(() => routeCrossings(route, allIntersections).filter(c => c.hasSignal === true), [route]);
  const choiceResult=useCrossingChoices(route, testBlocked);
  const collectionCrossings=useMemo(()=>[...rawCrossings,...(choiceResult?.choices??[]).flatMap(choice=>choiceCrossings(choice,allIntersections).flat().map(c=>({...c,along:choice.start_m+c.along,endAlong:choice.end_m})))],[rawCrossings,choiceResult]);
  const {responses:crossingResponses,updatePollingIds}=useRouteCrossingSignals(collectionCrossings,guideKey);
  const crossingCounts = useCrossingCounts(collectionCrossings);
  const [signalNow, setSignalNow] = useState(Date.now);
  const {cycles:signalCycles,records:cycleRecords}=useRouteSignalCycles(guideKey,true,collectionCrossings,crossingResponses,crossingCounts,signalNow);
  useEffect(()=>{
    const update=()=>updatePollingIds(routePollingIds(endedCycleSession===guideKey?rawCrossings:collectionCrossings,crossingResponses,crossingCounts,signalCycles,
      guiding&&position?.key===guideKey?position:null,Date.now(),endedCycleSession===guideKey));
    update();
    const timer=setInterval(update,1000);
    return ()=>clearInterval(timer);
  },[collectionCrossings,rawCrossings,endedCycleSession,crossingResponses,crossingCounts,signalCycles,guiding,position,guideKey,updatePollingIds]);
  const crossings = useMemo(() => groupSignalCrossings(rawCrossings, crossingResponses, crossingCounts),
    [rawCrossings, crossingResponses, crossingCounts]);
  const signalMarkers = useMemo(() => uniqueSignalMarkers(crossings, crossingResponses, crossingCounts),
    [crossings, crossingResponses, crossingCounts]);
  const profileSignalPositions = useMemo(() => (routes ?? []).map((candidate, index) => {
    const markers = index === routeIndex ? signalMarkers : uniqueSignalMarkers(
      groupSignalCrossings(routeCrossings(candidate, allIntersections).filter(c => c.hasSignal === true), crossingResponses), crossingResponses);
    return markers.map(marker => ({key: marker.key, distance: projectProgress(marker.center, candidate.coordinates).along}));
  }), [routes, routeIndex, signalMarkers, crossingResponses]);
  const [crossingSelection, setCrossingSelection] = useState<{ routeKey: string; key: string } | null>(null);
  const selectedCrossing = crossingSelection?.routeKey === guideKey ? crossings.find(c => c.key === crossingSelection.key) : undefined;
  useEffect(() => {
    if (!crossings.length) return;
    const timer = setInterval(() => setSignalNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [crossings]);
  const slopeLines = useMemo(() => slopeOverlays(route?.elevation), [route]);
  const routeCoords = useMemo(() => route?.coordinates.map(([longitude, latitude]) => ({ latitude, longitude })) ?? [], [route]);
  const [routeSheetHeight, setRouteSheetHeight] = useState(0);
  const routeSheetOpen = !!(routeLoading || routeError || route) && !selected && !selectedCrossing && !guiding && !routeOpen && !pickTarget;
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
  // Refit once the sheet has its height so the route stays in the visible part of the map.
  useEffect(()=>{if(!guiding) fitRoute();},[fitRoute,guiding,routeSheetHeight]);
  const onNavigationRoute=useCallback((next:WalkingRoute)=>{
    setNavigationRoute({key:guideKey,route:next}); setCrossingSelection(null); setSelected(null);
  },[guideKey]);
  const db = useSQLiteContext();
  const [showWalkways, setShowWalkways] = useState(false);
  const [walkLayer, setWalkLayer] = useState(emptyWalkLayer);
  useEffect(() => {
    let active = true;
    setWalkLayer(emptyWalkLayer);
    if (showWalkways && !selected) {
      loadWalkLayer(db, region).then(layer => {
        if (active) setWalkLayer(layer);
      }).catch(error => console.warn("보행로 조회 실패", error));
    }
    return () => { active = false; };
  }, [db, region, showWalkways, selected]);
  const walkLines = useMemo(() => walkLayer.geojson.features.map(feature => ({
    id: feature.id,
    coords: feature.geometry.coordinates.map(([longitude, latitude]) => ({ longitude, latitude })),
  })), [walkLayer]);

  const intersections = useMemo(() => visibleIntersections(region), [region]);

  const markers = useMemo(() => showSignals ? intersections.locations.filter(point =>
    !crossings.some(crossing => crossing.intersection?.id === point.id)) : [], [showSignals, intersections, crossings]);

  // Every endpoint change starts a new route search from the beginning.
  const resetRoute = () => {
    setRouteChoice({ key: "", index: 0 });
    setSelected(null); setCrossingSelection(null); setActiveGuide(null); setPosition(null);
  };
  const submitEndpoints = (nextOrigin: Place | null, nextDestination: Place | null) => {
    resetRoute();
    if (nextOrigin && nextDestination) {
      remember({ origin: nextOrigin, destination: nextDestination });
      setSubmittedEndpoints({ origin: nextOrigin, destination: nextDestination });
      retry();
    } else {
      setSubmittedEndpoints(null);
    }
  };
  const clearRoute = () => {
    Keyboard.dismiss(); setOrigin(null); setDestination(null); setSubmittedEndpoints(null);
    resetRoute();
  };
  const selectEndpoint = (target: Endpoint, place: Place) => {
    const nextOrigin = target === "origin" ? place : origin;
    const nextDestination = target === "destination" ? place : destination;
    if (target === "origin") setOrigin(place); else setDestination(place);
    submitEndpoints(nextOrigin, nextDestination);
    map.current?.animateCameraTo({ latitude: place.latitude, longitude: place.longitude, zoom: 16 });
  };
  // Like commercial map apps, an empty origin starts as the current location and the destination search opens.
  const openRoute = () => {
    Keyboard.dismiss(); setSelected(null);
    setRouteTarget(destination ? null : "destination"); setRouteOpen(true);
    if (!origin) {
      setOriginPending(true);
      void currentLocationPlace().then(place => setOrigin(previous => previous ?? place))
        .catch(() => undefined).finally(() => setOriginPending(false));
    }
  };
  // The current location filled in above may arrive after the destination was chosen.
  useEffect(() => {
    if (origin && destination && !submittedEndpoints) submitEndpoints(origin, destination);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [origin]);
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
  const mapPadding = guiding ? { top: 150, bottom: testing ? 430 : 340, left: 0, right: 0 }
    : selected || selectedCrossing ? { top: 0, bottom: Math.min(340, Math.round(height * 0.45)), left: 0, right: 0 }
    : routeSheetOpen && routeSheetHeight ? { top: 120, bottom: routeSheetHeight, left: 0, right: 0 }
    : { top: 0, bottom: 0, left: 0, right: 0 };

  return (
    <View style={styles.container}>
      <StatusBar style={dark ? "light" : "dark"} />
      <NaverMapView
        ref={map}
        style={styles.map}
        onLayout={({nativeEvent:{layout:{width,height}}})=>setMapSize({width,height})}
        initialCamera={{ latitude: initialRegion.latitude, longitude: initialRegion.longitude, zoom: 12 }}
        onCameraIdle={({ latitude, longitude, region: visibleRegion }) => {
          cameraCenter.current = { latitude, longitude };
          setRegion(naverRegionToCenter(visibleRegion));
        }}
        onTapMap={({latitude,longitude})=>{if(guiding&&testing&&picking){setTestPoint({point:[longitude,latitude],id:Date.now()});setPicking(false);}}}
        onCameraChanged={({latitude,longitude,reason})=>{
          cameraCenter.current = { latitude, longitude };
          if(guiding && reason==='Gesture'){followRef.current=false;setFollowing(false);}
        }}
        mapPadding={mapPadding}
        mapType={dark ? "Navi" : "Basic"}
        isNightModeEnabled={dark}
        isZoomGesturesEnabled={true}
        isShowZoomControls={false}
        isTiltGesturesEnabled={false}
        isRotateGesturesEnabled={false}
        logoAlign="TopRight"
        logoMargin={{ top: guiding ? 160 : 116, right: 14 }}
      >
        <BlockedRoadMarkers region={region} size={mapSize} testClosures={closures}
          onRemoveTests={ids=>setClosures(current=>current.filter(c=>!ids.includes(c.id)))} />
        {testModeEnabled&&<TestCrosswalkPoints region={region}/> }
        {showWalkways && !selected && walkLines.map(line => <NaverMapPolylineOverlay key={`walk-${line.id}`}
          coords={line.coords} width={3} color={color.walkLink} />)}
        {markers.map(point => (
          <NaverMapMarkerOverlay key={`intersection-${point.id}`}
            latitude={point.latitude} longitude={point.longitude}
            width={20} height={28}
            image={selected?.id === point.id ? require("./assets/signal-marker-selected.png") : require("./assets/signal-marker.png")}
            anchor={{ x: 0.5, y: 1 }}
            caption={{ ...mapCaption, text: point.name, minZoom: 16, textSize: 11 }}
            onTap={() => { if (pickTarget) return; setCrossingSelection(null); setMapCrossingKey(null); setSelected(point);
              map.current?.animateCameraTo({latitude:point.latitude,longitude:point.longitude,zoom:18}); }} />
        ))}
        {signalMarkers.map((crossing) => <NaverMapMarkerOverlay key={crossing.key}
          latitude={crossing.center[1]} longitude={crossing.center[0]} width={20} height={28} zIndex={200}
          isForceShowIcon={true} isHideCollidedMarkers={false} isHideCollidedSymbols={false}
          image={selectedCrossing?.key === crossing.key ? require("./assets/signal-marker-selected.png") : require("./assets/signal-marker.png")} anchor={{ x: 0.5, y: 1 }}
          caption={{ ...mapCaption, text: `${crossings.indexOf(crossing) + 1}. ${crossing.diagonal ? '대각선 횡단보도' : '신호등'}`, textSize: 11 }}
          onTap={() => {
            if (pickTarget) return;
            if(crossing.intersection && !crossing.diagonal){setCrossingSelection(null);setMapCrossingKey(null);setSelected(crossing.intersection);
              map.current?.animateCameraTo({latitude:crossing.intersection.latitude,longitude:crossing.intersection.longitude,zoom:18});}
            else {setSelected(null);setCrossingSelection({ routeKey: guideKey, key: crossing.key });}
          }} />)}
        {selected&&mapSignalLayer?.id===selected.id&&mapSignalLayer.lines.map(line=>{
          const coords=(line.crossing.displayCoordinates??line.crossing.coordinates).map(([longitude,latitude])=>({latitude,longitude}));
          const select=()=>setMapCrossingKey(line.crossing.key);
          const isSelected=mapCrossingKey===line.crossing.key;
          return <React.Fragment key={`signal-line-${line.crossing.key}`}>
            <NaverMapPolylineOverlay coords={coords} width={44} color="#00000001" globalZIndex={250000} zIndex={400} onTap={select} />
            {isSelected && <NaverMapPolylineOverlay coords={coords} width={24} color={color.accent}
              globalZIndex={250002} onTap={select} />}
            {isSelected && <NaverMapPolylineOverlay coords={coords} width={18} color={color.surface}
              globalZIndex={250003} onTap={select} />}
            <NaverMapPolylineOverlay coords={coords} width={isSelected?14:mapCrossingKey?8:12}
              globalZIndex={isSelected?250004:250001} zIndex={401}
              color={line.status==='green'?crossingLineColor.green:line.status==='red'?crossingLineColor.red:crossingLineColor.unknown} onTap={select} />
          </React.Fragment>;
        })}
        {routeCoords.length >= 2 && <NaverMapPolylineOverlay coords={routeCoords} width={6} color={slopeLines.length ? color.disabled : color.route} zIndex={100} />}
        {slopeLines.map((line, index) => <NaverMapPolylineOverlay key={`slope-${index}`}
          coords={line.coords} width={6} color={line.color} zIndex={101} />)}
        {traveled.length>=2 && <NaverMapPolylineOverlay coords={traveled} width={7} color={color.disabled} zIndex={102} />}
        {guiding && testing && position?.key === guideKey && <NaverMapMarkerOverlay
          latitude={position.fix.latitude} longitude={position.fix.longitude} zIndex={300} width={22} height={28}
          tintColor={color.route} caption={{ ...mapCaption, text: "가상 위치", textSize: 12 }} />}
        {gpsFix && <GpsMapIndicator fix={gpsFix} />}
        {origin && <NaverMapMarkerOverlay latitude={origin.latitude} longitude={origin.longitude}
          image={{ symbol: "green" }} width={26} height={36} caption={{ ...mapCaption, text: "출발", textSize: 13 }} />}
        {destination && <NaverMapMarkerOverlay latitude={destination.latitude} longitude={destination.longitude}
          image={{ symbol: "red" }} width={26} height={36} caption={{ ...mapCaption, text: "도착", textSize: 13 }} />}
      </NaverMapView>
      {pickTarget && <>
        <View pointerEvents="none" style={styles.pickCenter}>
          <View style={styles.pickPin}><Icon name="location-on" size={48} color={pickTarget === "origin" ? color.success : color.error} /></View>
        </View>
        <View pointerEvents="none" style={[ui.toast, styles.pickHint]}>
          <Text style={ui.toastText}>지도를 움직여 {endpointName[pickTarget]}에 핀을 맞추세요</Text>
        </View>
        <View style={[styles.startBar, styles.pickBar]}>
          <ActionButton label="취소" variant="secondary" onPress={cancelPick} style={styles.pickCancel} />
          <ActionButton label={`이 위치를 ${endpointName[pickTarget]}로`} onPress={confirmPick} style={styles.pickConfirm} />
        </View>
      </>}
      {testModeEnabled && !guiding && route && !settingsOpen && !routeOpen && !pickTarget && !selected && !selectedCrossing &&
        <TestRoadClosurePicker key={guideKey} route={route} map={map} onBlock={closure => {
          if (closures.length >= 100) { Alert.alert("테스트 차단은 최대 100개까지 추가할 수 있어요."); return; }
          setClosures(current => current.some(item => item.id === closure.id) ? current : [...current,closure]);
        }} />}
      {!routeOpen && !pickTarget && !guiding && <View style={styles.topBar} pointerEvents="box-none">
        <View style={[ui.floating, styles.searchBar]}>
          <Pressable accessibilityRole="button" accessibilityLabel="설정 열기" hitSlop={4}
            style={({ pressed }) => [styles.menuButton, pressed && ui.pressed]}
            onPress={() => { Keyboard.dismiss(); setSettingsOpen(true); }}>
            <Icon name="menu" size={24} />
          </Pressable>
          <Pressable accessibilityRole="button" accessibilityLabel={routeSummary ? `길 찾기 열기, ${routeSummary}` : "길 찾기 열기"}
            style={({ pressed }) => [styles.routeBarOpen, pressed && ui.pressed]}
            onPress={openRoute}>
            <Icon name="search" size={22} color={color.muted} />
            <Text numberOfLines={1} style={[styles.routeBarText, !routeSummary && styles.routeBarPlaceholder]}>
              {routeSummary ?? "어디로 걸어갈까요?"}
            </Text>
          </Pressable>
          {routeSummary && <Pressable accessibilityRole="button" accessibilityLabel="경로 지우기" onPress={clearRoute}
            style={({ pressed }) => [styles.routeBarClear, pressed && ui.pressed]}>
            <Icon name="close" size={20} color={color.muted} />
          </Pressable>}
        </View>
      </View>}
      {routeSheetOpen && <View style={styles.routeSheet}
        onLayout={event => setRouteSheetHeight(Math.round(event.nativeEvent.layout.height))}>
        <View style={ui.handle} />
        {routeLoading ? <View style={styles.sheetState}><ActivityIndicator color={color.accent} /><Text style={type.body}>도보 경로 찾는 중…</Text></View>
          : routeError ? <View style={styles.sheetError}>
            <Text style={ui.error}>{routeError}</Text>
            <ActionButton label="다시 시도" variant="secondary" onPress={retry} style={styles.retry} />
          </View> : routes && <RouteCards key={requestKey} routes={routes} notes={routeNotes} selectedIndex={routeIndex} signalPositions={profileSignalPositions}
            onSelect={index => { setRouteChoice({ key: requestKey, index }); setSelected(null); }} />}
        {route && <CrossingSignals testModeEnabled={testModeEnabled} cycles={signalCycles} crossings={crossings} responses={crossingResponses} counts={crossingCounts} now={signalNow}
          onSelect={crossing => {
            setSelected(null); setCrossingSelection({ routeKey: guideKey, key: crossing.key });
            map.current?.animateCameraTo({ latitude: crossing.center[1], longitude: crossing.center[0], zoom: 18 });
          }} />}
        {route && <ActionButton label="안내 시작" accessibilityLabel={`경로 ${routeIndex + 1} 안내 시작`} style={styles.startButton}
          onPress={() => {
            Keyboard.dismiss();
            setEndedCycleSession(null);
            setTesting(false);setPicking(false);setTestPoint(null);
            followRef.current=true; setFollowing(true); setNavigationRoute(null); setPosition(null);
            setActiveGuide(guideKey); setSelected(null); setCrossingSelection(null); setSettingsOpen(false); setRouteOpen(false);
          }} />}
      </View>}
      {routeOpen && <PlaceSearch origin={origin} destination={destination} originPending={originPending} initialTarget={routeTarget}
        history={history} onClearHistory={clearHistory} onHistorySelect={entry => {
          setOrigin(entry.origin); setDestination(entry.destination);
          submitEndpoints(entry.origin, entry.destination);
          setRouteOpen(false);
        }}
        onClose={() => setRouteOpen(false)} onClear={clearRoute}
        onPickOnMap={target => { Keyboard.dismiss(); setRouteOpen(false); setPickTarget(target); }}
        onSwap={() => {
          setOrigin(destination); setDestination(origin);
          submitEndpoints(destination, origin);
        }} onSelect={selectEndpoint} />}
      {guiding && route && submittedEndpoints && <WalkingGuide gps={gps} testBlocked={testBlocked} preferences={preferences} key={`${guideKey}:${testing}`} choices={choiceResult?.choices??[]} collectionCrossings={collectionCrossings} choiceError={choiceResult?.error} cycleRecords={cycleRecords} signalCycles={signalCycles} testing={testing} testModeEnabled={testModeEnabled} picking={picking} placed={testPoint}
        onPicking={value=>{setPicking(value);if(value){followRef.current=false;setFollowing(false);}}}
        onTesting={value=>{setNavigationRoute(null);setTesting(value && testModeEnabled);setPicking(false);setTestPoint(null);setPosition(null);followRef.current=true;setFollowing(true);}} route={route} destination={submittedEndpoints.destination}
        strategy={previewRoute?.recommended?"recommended":previewRoute?.strategies?.[0]} crossings={crossings} responses={crossingResponses} counts={crossingCounts}
        following={following} hidden={!!selected || !!selectedCrossing || settingsOpen} onRoute={onNavigationRoute}
        onSettings={() => setSettingsOpen(true)}
        onOverview={()=>{followRef.current=false;setFollowing(false);fitRoute();}}
        onFollow={()=>{followRef.current=true;setFollowing(true);if(position?.key===guideKey) map.current?.animateCameraTo({latitude:position.fix.latitude,longitude:position.fix.longitude,zoom:17});}}
        onStop={() => { setEndedCycleSession(guideKey); setActiveGuide(null); setPosition(null); setNavigationRoute(null); }} onPosition={onPosition} />}
      {selected && <SignalPanel routeCrossings={rawCrossings} cycles={signalCycles} cached={crossingResponses[selected.id]} key={selected.id} intersection={selected} selectedKey={mapCrossingKey} onShowAll={()=>setMapCrossingKey(null)} onLayerChange={setMapSignalLayer} onClose={() => {setSelected(null);setMapCrossingKey(null);}} />}
      {selectedCrossing && <CrossingSignalPanel cycles={signalCycles} crossing={selectedCrossing}
        response={crossingResponses[selectedCrossing.intersection?.id ?? '']} count={crossingCounts[selectedCrossing.intersection?.id ?? '']}
        now={signalNow} onClose={() => setCrossingSelection(null)} />}
      {!selected && !selectedCrossing && !routeOpen && !guiding && <Pressable accessibilityRole="button" accessibilityLabel="내 현위치로 지도 이동"
        accessibilityState={{ disabled: locating, busy: locating }} disabled={locating}
        onPress={() => void moveToCurrentLocation()}
        style={({ pressed }) => [ui.fab, styles.locateButton,
          !pickTarget && (route || routeLoading || routeError) ? { top: 120 } : { bottom: pickTarget ? 110 : 24 }, pressed && ui.pressed]}>
        {locating ? <ActivityIndicator color={color.route} /> : <Icon name="my-location" size={24} color={color.accent} />}
      </Pressable>}
      {/* Route results already mark their signals; the sheet covers this corner. */}
      {!selected && !selectedCrossing && !routeOpen && !guiding && !pickTarget && !route && !routeLoading && !routeError && <Pressable
        accessibilityRole="button"
        accessibilityLabel={showSignals ? "신호등 마커 숨기기" : "신호등 마커 보기"} accessibilityState={{ selected: showSignals }}
        onPress={() => setShowSignals(value => !value)}
        style={({ pressed }) => [ui.fab, styles.signalToggle, showSignals && styles.signalToggleActive, pressed && ui.pressed]}>
        <Image source={require("./assets/signal-marker.png")} style={styles.signalToggleIcon} resizeMode="contain" />
      </Pressable>}
      {settingsOpen && <MapSettings preferences={preferences} onChangePreferences={updatePreferences} preferencesError={preferencesError} testModeEnabled={testModeEnabled} onChangeTestMode={value=>{
        setTestModeEnabled(value);
        if(!value){
          setClosures([]);
          setTesting(false);setPicking(false);setTestPoint(null);
          if(testing){setNavigationRoute(null);setPosition(null);}
        }
      }} showMapDetails={showSignals && showWalkways} onClose={() => setSettingsOpen(false)}
        onChangeMapDetails={value => {
          setShowSignals(value);
          setShowWalkways(value);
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
  locateButton: { position: "absolute", right: 16 },
  // Layer toggle stacked above the locate button; map apps group their map controls on one side.
  signalToggle: { position: "absolute", right: 16, bottom: 84 },
  signalToggleActive: { backgroundColor: color.accentTint, borderColor: color.accent, borderWidth: 2 },
  signalToggleIcon: { width: 18, height: 25 },
  topBar: { position: "absolute", top: 56, left: 12, right: 12 },
  searchBar: { minHeight: 52, flexDirection: "row", alignItems: "center", backgroundColor: color.surface,
    borderRadius: radius.pill, paddingHorizontal: 4 },
  menuButton: { width: 44, height: 44, borderRadius: 22, alignItems: "center", justifyContent: "center" },
  routeBarOpen: { flex: 1, minWidth: 0, minHeight: 44, flexDirection: "row", alignItems: "center", gap: 10, paddingHorizontal: 8,
    borderRadius: radius.pill },
  routeBarText: { ...type.label, fontSize: 15, flex: 1 },
  routeBarPlaceholder: { color: color.muted, fontWeight: "400" },
  routeBarClear: { width: 44, height: 44, borderRadius: 22, alignItems: "center", justifyContent: "center" },
  // One sheet holds the route options, the crossings on the chosen route and the start button.
  routeSheet: { ...ui.sheet, position: "absolute", bottom: 0, left: 0, right: 0, paddingHorizontal: 16, paddingTop: 8, paddingBottom: 24, gap: 8 },
  sheetState: { minHeight: 64, flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 8 },
  sheetError: { paddingVertical: 8 },
  startBar: { ...ui.sheet, position: "absolute", bottom: 0, left: 0, right: 0, paddingHorizontal: 16, paddingTop: 8, paddingBottom: 24 },
  startButton: { minHeight: 52, borderRadius: radius.pill },
  pickCenter: { position: "absolute", top: 0, right: 0, bottom: 0, left: 0, alignItems: "center", justifyContent: "center" },
  // The location-on glyph's tip is 20dp below the centre of its 48dp box; lift it onto the map centre.
  pickPin: { transform: [{ translateY: -20 }] },
  pickHint: { position: "absolute", top: 60, alignSelf: "center", maxWidth: "90%" },
  pickBar: { flexDirection: "row", gap: 8 },
  pickCancel: { minHeight: 52, flex: 1, borderRadius: radius.pill },
  pickConfirm: { minHeight: 52, flex: 2, borderRadius: radius.pill },
  retry: { alignSelf: "flex-start", marginTop: 8 },
});
