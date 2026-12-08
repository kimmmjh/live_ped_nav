import { useRoutePreferences } from "./src/useRoutePreferences";
import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ActivityIndicator, Alert, Image, Keyboard, Pressable, StyleSheet, Text, View } from "react-native";
import { NaverMapView, NaverMapPolylineOverlay, NaverMapMarkerOverlay, type NaverMapViewRef } from "@mj-studio/react-native-naver-map";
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

import { useForegroundWalk } from "./src/useForegroundWalk";
import { usableFix } from "./src/walkingGuidance";
import { currentLocationPlace } from "./src/currentLocation";

import { PlaceSearch, type Place } from "./src/PlaceSearch";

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
import { projectProgress, type Fix, type Coord } from "./src/walkingGuidance";

import { completedRoute } from "./src/navigation";
import { hasBundledInvite, redeemBundledInvite } from "./src/signalApi";

const initialRegion = {
  latitude: 37.57,
  longitude: 126.94,
  latitudeDelta: 0.05,
  longitudeDelta: 0.05,
};

export default function App() {
  useBundledRegistration();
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
  const [locating, setLocating] = useState(false);
  const locatingRef = useRef(false);
  const gps = useForegroundWalk(true);
  const latestFix = gps.samples.at(-1) ?? null;
  const gpsFix = gps.foreground && !gps.error && usableFix(latestFix, Date.now()) ? latestFix : null;
  const [lastLocatedPlace, setLocatedPlace] = useState<Place | null>(null);
  const locatedPlace = gpsFix ?? lastLocatedPlace;
  const moveToCurrentLocation = async () => {
    if (locatingRef.current) return;
    locatingRef.current = true; setLocating(true); Keyboard.dismiss();
    try {
      const place = await currentLocationPlace();
      setLocatedPlace(place);
      map.current?.animateCameraTo({ latitude: place.latitude, longitude: place.longitude, zoom: 16 });
    } catch (error) {
      Alert.alert("현재 위치", error instanceof Error ? error.message : "현재 위치를 불러오지 못했습니다.");
    } finally {
      locatingRef.current = false; setLocating(false);
    }
  };
  const [searchOpen, setSearchOpen] = useState(false);
  const [searchVersion, setSearchVersion] = useState(0);
  const {preferences, update: updatePreferences, error: preferencesError} = useRoutePreferences();
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [showSignals, setShowSignals] = useState(false);
  const map = useRef<NaverMapViewRef>(null);
  const [origin, setOrigin] = useState<Place | null>(null);
  const [destination, setDestination] = useState<Place | null>(null);
  const { history, remember, clearHistory } = useRouteHistory();
  const [submittedEndpoints, setSubmittedEndpoints] = useState<{ origin: Place; destination: Place } | null>(null);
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
  useEffect(()=>{if(!guiding) fitRoute();},[fitRoute,guiding]);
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

  return (
    <View style={styles.container}>
      <NaverMapView
        ref={map}
        style={styles.map}
        initialCamera={{ latitude: initialRegion.latitude, longitude: initialRegion.longitude, zoom: 12 }}
        onCameraIdle={({ region: visibleRegion }) => setRegion(naverRegionToCenter(visibleRegion))}
        onTapMap={({latitude,longitude})=>{if(guiding&&testing&&picking){setTestPoint({point:[longitude,latitude],id:Date.now()});setPicking(false);}}}
        onCameraChanged={({reason})=>{if(guiding && reason==='Gesture'){followRef.current=false;setFollowing(false);}}}
        mapPadding={guiding ? {top:150,bottom:testing?430:340,left:0,right:0} : {top:0,bottom:0,left:0,right:0}}
        isZoomGesturesEnabled={true}
        isShowZoomControls={false}
        isTiltGesturesEnabled={false}
        isRotateGesturesEnabled={false}
        logoAlign="TopRight"
        logoMargin={{ top: guiding ? 160 : 108, right: 12 }}
      >
        <BlockedRoadMarkers testClosures={closures}
          onRemoveTests={ids=>setClosures(current=>current.filter(c=>!ids.includes(c.id)))} />
        {testModeEnabled&&<TestCrosswalkPoints region={region}/> }
        {showWalkways && !selected && walkLines.map(line => <NaverMapPolylineOverlay key={`walk-${line.id}`}
          coords={line.coords} width={2} color="#2563eb" />)}
        {markers.map(point => (
          <NaverMapMarkerOverlay key={`intersection-${point.id}`}
            latitude={point.latitude} longitude={point.longitude}
            width={20} height={28}
            image={selected?.id === point.id ? require("./assets/signal-marker-selected.png") : require("./assets/signal-marker.png")}
            anchor={{ x: 0.5, y: 1 }}
            caption={{ text: point.name, minZoom: 16, textSize: 11 }}
            onTap={() => { setCrossingSelection(null); setMapCrossingKey(null); setSelected(point);
              map.current?.animateCameraTo({latitude:point.latitude,longitude:point.longitude,zoom:18}); }} />
        ))}
        {signalMarkers.map((crossing) => <NaverMapMarkerOverlay key={crossing.key}
          latitude={crossing.center[1]} longitude={crossing.center[0]} width={20} height={28} zIndex={200}
          isForceShowIcon={true} isHideCollidedMarkers={false} isHideCollidedSymbols={false}
          image={selectedCrossing?.key === crossing.key ? require("./assets/signal-marker-selected.png") : require("./assets/signal-marker.png")} anchor={{ x: 0.5, y: 1 }}
          caption={{ text: `${crossings.indexOf(crossing) + 1}. ${crossing.diagonal ? '대각선 횡단보도' : '신호등'}`, textSize: 11 }}
          onTap={() => {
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
            {isSelected && <NaverMapPolylineOverlay coords={coords} width={24} color="#4c1d95"
              globalZIndex={250002} onTap={select} />}
            {isSelected && <NaverMapPolylineOverlay coords={coords} width={18} color="#ffffff"
              globalZIndex={250003} onTap={select} />}
            <NaverMapPolylineOverlay coords={coords} width={isSelected?14:mapCrossingKey?8:12}
              globalZIndex={isSelected?250004:250001} zIndex={401}
              color={line.status==='green'?'#16a34a':line.status==='red'?'#dc2626':'#94a3b8'} onTap={select} />
          </React.Fragment>;
        })}
        {routeCoords.length >= 2 && <NaverMapPolylineOverlay coords={routeCoords} width={6} color={slopeLines.length ? "#94a3b8" : "#9333ea"} zIndex={100} />}
        {slopeLines.map((line, index) => <NaverMapPolylineOverlay key={`slope-${index}`}
          coords={line.coords} width={6} color={line.color} zIndex={101} />)}
        {traveled.length>=2 && <NaverMapPolylineOverlay coords={traveled} width={7} color="#94a3b8" zIndex={102} />}
        {guiding && position?.key === guideKey && <NaverMapMarkerOverlay
          latitude={position.fix.latitude} longitude={position.fix.longitude} zIndex={300} width={22} height={28}
          tintColor="#0891b2" caption={{ text: "현재 위치", textSize: 12 }} />}
        {!guiding && locatedPlace && <NaverMapMarkerOverlay latitude={locatedPlace.latitude} longitude={locatedPlace.longitude}
          width={22} height={28} tintColor="#0891b2" caption={{ text: "현재 위치", textSize: 12 }} />}
        {origin && <NaverMapMarkerOverlay latitude={origin.latitude} longitude={origin.longitude}
          tintColor="#16a34a" caption={{ text: "출발", textSize: 14 }} />}
        {destination && <NaverMapMarkerOverlay latitude={destination.latitude} longitude={destination.longitude}
          tintColor="#dc2626" caption={{ text: "도착", textSize: 14 }} />}
      </NaverMapView>
      {testModeEnabled && !guiding && route && !settingsOpen && !searchOpen && !selected && !selectedCrossing &&
        <TestRoadClosurePicker key={guideKey} route={route} map={map} onBlock={closure => {
          if (closures.length >= 100) { Alert.alert("테스트 차단은 최대 100개까지 추가할 수 있어요."); return; }
          setClosures(current => current.some(item => item.id === closure.id) ? current : [...current,closure]);
        }} />}
      {!guiding && <Pressable accessibilityRole="button" accessibilityLabel="설정 열기" style={styles.settingsButton}
        onPress={() => { Keyboard.dismiss(); setSettingsOpen(true); }}>
        <Text style={styles.settingsLabel}>설정</Text>
      </Pressable>}
      {!guiding && (searchOpen || origin || destination) && <Pressable accessibilityRole="button" accessibilityLabel="경로 메뉴 닫기"
        style={styles.closeRoute} onPress={() => {
          Keyboard.dismiss(); setSubmittedEndpoints(null); setOrigin(null); setDestination(null); setSelected(null); setCrossingSelection(null);
          setActiveGuide(null); setPosition(null); setSearchOpen(false);
          setRouteChoice({ key: "", index: 0 }); setSearchVersion(value => value + 1);
        }}><Text style={styles.closeRouteText}>×</Text></Pressable>}
      {(routeLoading || routeError || route) && !selected && !selectedCrossing && !guiding && <View style={[styles.routeInfo, (routeLoading || routeError) ? { padding: 14, backgroundColor: "white", borderRadius: 12 } : null]}>
        {route && <CrossingSignals testModeEnabled={testModeEnabled} cycles={signalCycles} crossings={crossings} responses={crossingResponses} counts={crossingCounts} now={signalNow}
          onSelect={crossing => {
            setSelected(null); setCrossingSelection({ routeKey: guideKey, key: crossing.key });
            map.current?.animateCameraTo({ latitude: crossing.center[1], longitude: crossing.center[0], zoom: 18 });
          }} />}
        {routeLoading ? <Text>도보 경로 찾는 중…</Text> : routeError ? <>
          <Text style={styles.routeError}>{routeError}</Text>
          <Pressable accessibilityRole="button" onPress={retry} style={styles.retry}><Text>다시 시도</Text></Pressable>
        </> : routes && <RouteCards key={requestKey} routes={routes} notes={routeNotes} selectedIndex={routeIndex} signalPositions={profileSignalPositions}
          onSelect={index => { setRouteChoice({ key: requestKey, index }); setSelected(null); }} />}
      </View>}
      {route && !selected && !selectedCrossing && !guiding && <View style={styles.startBar}>
        <Pressable accessibilityRole="button" accessibilityLabel={`경로 ${routeIndex + 1} 안내 시작`}
          onPress={() => {
            Keyboard.dismiss();
            setEndedCycleSession(null);
            setTesting(false);setPicking(false);setTestPoint(null);
            followRef.current=true; setFollowing(true); setNavigationRoute(null); setPosition(null);
            setActiveGuide(guideKey); setSelected(null); setCrossingSelection(null); setSettingsOpen(false); setSearchOpen(false);
          }}
          style={({ pressed }) => [styles.startButton, pressed && { opacity: 0.8 }]}>
          <Text style={styles.startLabel}>경로 {routeIndex + 1} 안내 시작</Text>
        </Pressable>
      </View>}
      {!guiding && <PlaceSearch key={searchVersion} onSearchOpen={setSearchOpen} origin={origin} destination={destination}
        history={history} onClearHistory={clearHistory} onHistorySelect={entry => {
          setOrigin(entry.origin); setDestination(entry.destination);
          setSubmittedEndpoints(entry); remember(entry); retry();
          setRouteChoice({ key: "", index: 0 });
          setSelected(null); setCrossingSelection(null); setActiveGuide(null); setPosition(null);
        }} onSwap={() => {
          setOrigin(destination); setDestination(origin);
          if (origin && destination) {
            remember({ origin: destination, destination: origin });
            setSubmittedEndpoints({ origin: destination, destination: origin });
            retry();
            setSelected(null); setCrossingSelection(null); setActiveGuide(null); setPosition(null);
          }
        }} onSelect={(target, place) => {
          const nextOrigin = target === "origin" ? place : origin;
          const nextDestination = target === "destination" ? place : destination;
          if (target === "origin") setOrigin(place); else setDestination(place);
          if (nextOrigin && nextDestination) {
            remember({ origin: nextOrigin, destination: nextDestination });
            setSubmittedEndpoints({ origin: nextOrigin, destination: nextDestination });
            retry();
            setRouteChoice({ key: "", index: 0 });
            setSelected(null); setCrossingSelection(null); setActiveGuide(null); setPosition(null);
          }
        }} />}
      {guiding && route && submittedEndpoints && <WalkingGuide gps={gps} testBlocked={testBlocked} preferences={preferences} key={`${guideKey}:${testing}`} choices={choiceResult?.choices??[]} collectionCrossings={collectionCrossings} choiceError={choiceResult?.error} cycleRecords={cycleRecords} signalCycles={signalCycles} testing={testing} testModeEnabled={testModeEnabled} picking={picking} placed={testPoint}
        onPicking={value=>{setPicking(value);if(value){followRef.current=false;setFollowing(false);}}}
        onTesting={value=>{setNavigationRoute(null);setTesting(value && testModeEnabled);setPicking(false);setTestPoint(null);setPosition(null);followRef.current=true;setFollowing(true);}} route={route} destination={submittedEndpoints.destination}
        strategy={previewRoute?.recommended?"recommended":previewRoute?.strategies?.[0]} crossings={crossings} responses={crossingResponses} counts={crossingCounts}
        following={following} hidden={!!selected || !!selectedCrossing || settingsOpen} onRoute={onNavigationRoute}
        onOverview={()=>{followRef.current=false;setFollowing(false);fitRoute();}}
        onFollow={()=>{followRef.current=true;setFollowing(true);if(position?.key===guideKey) map.current?.animateCameraTo({latitude:position.fix.latitude,longitude:position.fix.longitude,zoom:17});}}
        onStop={() => { setEndedCycleSession(guideKey); setActiveGuide(null); setPosition(null); setNavigationRoute(null); }} onPosition={onPosition} />}
      {selected && <SignalPanel routeCrossings={rawCrossings} cycles={signalCycles} cached={crossingResponses[selected.id]} key={selected.id} intersection={selected} selectedKey={mapCrossingKey} onShowAll={()=>setMapCrossingKey(null)} onLayerChange={setMapSignalLayer} onClose={() => {setSelected(null);setMapCrossingKey(null);}} />}
      {selectedCrossing && <CrossingSignalPanel cycles={signalCycles} crossing={selectedCrossing}
        response={crossingResponses[selectedCrossing.intersection?.id ?? '']} count={crossingCounts[selectedCrossing.intersection?.id ?? '']}
        now={signalNow} onClose={() => setCrossingSelection(null)} />}
      {!guiding && !selected && !selectedCrossing && !searchOpen && <Pressable accessibilityRole="button" accessibilityLabel="내 현위치로 지도 이동"
        accessibilityState={{ disabled: locating, busy: locating }} disabled={locating}
        onPress={() => void moveToCurrentLocation()}
        style={[styles.locateButton, { bottom: !guiding && (route || routeLoading || routeError) ? 398 : 24 }]}>
        {locating ? <ActivityIndicator color="#6d28d9" /> : <Text style={styles.locateIcon}>◎</Text>}
      </Pressable>}
      {!guiding && !selected && !selectedCrossing && !searchOpen && <Pressable accessibilityRole="button"
        accessibilityLabel={showSignals ? "신호등 마커 숨기기" : "신호등 마커 보기"}
        accessibilityState={{ selected: showSignals }}
        onPress={() => setShowSignals(value => !value)}
        style={[styles.signalToggle, showSignals && styles.signalToggleActive,
          { bottom: route || routeLoading || routeError ? 398 : 24 }]}>
        <Image source={require("./assets/signal-marker.png")} style={{width:20,height:28}} resizeMode="contain" />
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
  },
  map: {
    width: "100%",
    height: "100%",
  },
  locateButton: { position: "absolute", right: 16, width: 48, height: 48, borderRadius: 24, backgroundColor: "white", alignItems: "center", justifyContent: "center", borderWidth: 1, borderColor: "#e2e8f0", elevation: 3 },
  signalToggle: { position: "absolute", left: 16, width: 48, height: 48, borderRadius: 24, backgroundColor: "white", alignItems: "center", justifyContent: "center", borderWidth: 1, borderColor: "#e2e8f0", elevation: 3 },
  signalToggleActive: { backgroundColor: "#7c3aed", borderColor: "#7c3aed" },
  locateIcon: { fontSize: 30, color: "#6d28d9" },
  closeRoute: { position: "absolute", top: 60, right: 12, width: 44, height: 44, alignItems: "center", justifyContent: "center", backgroundColor: "white", borderRadius: 12 },
  closeRouteText: { fontSize: 28, color: "#334155" },
  settingsButton: { position: "absolute", top: 60, left: 12, minHeight: 44, justifyContent: "center", backgroundColor: "white", paddingHorizontal: 14, borderRadius: 12 },
  settingsLabel: { color: "#334155", fontSize: 15, fontWeight: "600" },
  routeInfo: { position: "absolute", bottom: 104, left: 12, right: 12 },
  startBar: { position: "absolute", bottom: 0, left: 0, right: 0, paddingHorizontal: 12, paddingTop: 10, paddingBottom: 34, backgroundColor: "white" },
  startButton: { minHeight: 50, borderRadius: 14, backgroundColor: "#7c3aed", alignItems: "center", justifyContent: "center", padding: 12 },
  startLabel: { color: "white", fontSize: 16, fontWeight: "700" },
  routeTitle: { color: "#7e22ce", fontSize: 16, fontWeight: "700" },
  routeError: { color: "#475569" },
  routeNote: { color: "#64748b", fontSize: 12, marginTop: 4 },
  retry: { alignSelf: "flex-start", paddingVertical: 10, paddingHorizontal: 8, marginTop: 4 },
  notice: {
    position: "absolute",
    bottom: 160,
    alignSelf: "center",
    maxWidth: "90%",
    padding: 12,
    borderRadius: 8,
    backgroundColor: "white",
  },
});
