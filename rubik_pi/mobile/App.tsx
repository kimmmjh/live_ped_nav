import React, { useCallback, useEffect, useEffectEvent, useMemo, useRef, useState } from "react";
import { ActivityIndicator, Alert, BackHandler, Keyboard, Linking, Pressable, StyleSheet, Text, View } from "react-native";
import { NaverMapView, NaverMapPolylineOverlay, NaverMapMarkerOverlay, type NaverMapViewRef } from "@mj-studio/react-native-naver-map";
import { naverRegionToCenter } from "./src/mapRegion";
import { SQLiteProvider, useSQLiteContext } from "expo-sqlite";
import { useFonts } from "expo-font";
import { StatusBar } from "expo-status-bar";
import { emptyWalkLayer, loadWalkLayer } from "./src/walkNetwork";
import { visibleIntersections, allIntersections, type Intersection } from "./src/intersections";
import { SignalPanel } from "./src/SignalPanel";
import { MapSettings } from "./src/MapSettings";
import { hasBundledInvite, inviteCode, redeemBundledInvite, redeemInvite } from "./src/signalApi";

import { currentLocationPlace } from "./src/currentLocation";

import { PlaceSearch, endpointName, type Endpoint, type Place } from "./src/PlaceSearch";

import { useWalkingRoute } from "./src/useWalkingRoute";

import { groupSignalCrossings, routeCrossings, uniqueSignalMarkers } from "./src/routeCrossings";
import { useRouteCrossingSignals } from "./src/useRouteCrossingSignals";
import { useCrossingCounts } from "./src/useCrossingCounts";
import { CrossingSignals, crossingLabel } from "./src/CrossingSignals";

import { RouteCards } from "./src/RouteCards";
import { WalkingGuide } from "./src/WalkingGuide";
import { ActionButton } from "./src/ActionButton";
import { LocateIcon, PinIcon, SearchIcon } from "./src/Icons";
import { color, fontFamily, radius, type, ui } from "./src/uiTheme";
import type { Fix } from "./src/walkingGuidance";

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
      databaseName="walk_network_seoul_v2.db"
      assetSource={{ assetId: require("./assets/walk_network_seoul_v2.db") }}
    >
      <WalkMap />
    </SQLiteProvider>
  );
}

function WalkMap() {
  const db = useSQLiteContext();
  const [locating, setLocating] = useState(false);
  const locatingRef = useRef(false);
  const [locatedPlace, setLocatedPlace] = useState<Place | null>(null);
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
  const [routeOpen, setRouteOpen] = useState(false);
  const [routeTarget, setRouteTarget] = useState<Endpoint | null>(null);
  const [pickTarget, setPickTarget] = useState<Endpoint | null>(null);
  const [originPending, setOriginPending] = useState(false);
  const cameraCenter = useRef({ latitude: initialRegion.latitude, longitude: initialRegion.longitude });
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [showMapDetails, setShowMapDetails] = useState(false);
  const map = useRef<NaverMapViewRef>(null);
  const [origin, setOrigin] = useState<Place | null>(null);
  const [destination, setDestination] = useState<Place | null>(null);
  const [region, setRegion] = useState(initialRegion);
  const [layer, setLayer] = useState(emptyWalkLayer);
  const [loadError, setLoadError] = useState(false);
  const [selected, setSelected] = useState<Intersection | null>(null);
  const { routes, requestKey, error: routeError, loading: routeLoading, retry } = useWalkingRoute(origin, destination);
  const [routeChoice, setRouteChoice] = useState({ key: "", index: 0 });
  const routeIndex = routeChoice.key === requestKey ? Math.min(routeChoice.index, (routes?.length ?? 1) - 1) : 0;
  const route = routes?.[routeIndex];
  const guideKey = `${requestKey}:${routeIndex}`;
  const [activeGuide, setActiveGuide] = useState<string | null>(null);
  const guiding = !!route && activeGuide === guideKey;
  const [position, setPosition] = useState<{ key: string; fix: Fix } | null>(null);
  const pendingGuideZoom = useRef<string | null>(null);
  const onPosition = useCallback((fix: Fix | null) => {
    setPosition(fix ? { key: guideKey, fix } : null);
    // Center once on the first usable guidance fix; subsequent GPS updates allow free panning.
    if (fix && guiding && pendingGuideZoom.current === guideKey && map.current) {
      pendingGuideZoom.current = null;
      map.current.animateCameraTo({ latitude: fix.latitude, longitude: fix.longitude, zoom: 17 });
    }
  }, [guideKey, guiding]);
  const rawCrossings = useMemo(() => routeCrossings(route, allIntersections)
    .filter(crossing => crossing.hasSignal === true || (crossing.hasSignal === undefined && crossing.intersection)), [route]);
  const crossingResponses = useRouteCrossingSignals(rawCrossings);
  const crossingCounts = useCrossingCounts(rawCrossings);
  const crossings = useMemo(() => groupSignalCrossings(rawCrossings, crossingResponses, crossingCounts),
    [rawCrossings, crossingResponses, crossingCounts]);
  const signalMarkers = useMemo(() => uniqueSignalMarkers(crossings.filter(crossing => crossing.hasSignal === true),
    crossingResponses, crossingCounts), [crossings, crossingResponses, crossingCounts]);
  const [signalNow, setSignalNow] = useState(Date.now);
  useEffect(() => {
    if (!rawCrossings.length) return;
    const timer = setInterval(() => setSignalNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [rawCrossings]);
  const routeCoords = useMemo(() => route?.coordinates.map(([longitude, latitude]) => ({ latitude, longitude })) ?? [], [route]);
  useEffect(() => {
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
  const intersections = useMemo(() => visibleIntersections(region), [region]);

  const markers = useMemo(() => showMapDetails ? intersections.locations.filter(point =>
    !signalMarkers.some(crossing => crossing.intersection?.id === point.id)) : [], [showMapDetails, intersections, signalMarkers]);

  useEffect(() => {
    let active = true;
    loadWalkLayer(db, region).then((result) => {
      if (!active) return;
      setLayer(result);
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
      setLayer(emptyWalkLayer);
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

  const clearRoute = () => {
    Keyboard.dismiss(); setOrigin(null); setDestination(null); setSelected(null);
    setActiveGuide(null); setPosition(null); setRouteChoice({ key: "", index: 0 });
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
    setActiveGuide(null);
    setPosition(null);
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
        isZoomGesturesEnabled={true}
        isShowZoomControls={false}
        isTiltGesturesEnabled={false}
        isRotateGesturesEnabled={false}
        logoAlign="TopRight"
        logoMargin={{ top: 108, right: 12 }}
      >
        {showMapDetails && lines.map(line => (
          <NaverMapPolylineOverlay key={line.id} coords={line.coords} width={2} color="#2563EB" />
        ))}
        {markers.map(point => (
          <NaverMapMarkerOverlay key={`intersection-${point.id}`}
            latitude={point.latitude} longitude={point.longitude}
            width={20} height={28}
            image={selected?.id === point.id ? require("./assets/signal-marker-selected.png") : require("./assets/signal-marker.png")}
            anchor={{ x: 0.5, y: 1 }}
            caption={{ text: point.name, minZoom: 16, textSize: 11 }}
            onTap={() => setSelected(point)} />
        ))}
        {signalMarkers.map(crossing => <NaverMapMarkerOverlay key={crossing.key}
          latitude={crossing.center[1]} longitude={crossing.center[0]} width={20} height={28} zIndex={200}
          isForceShowIcon={true} isHideCollidedMarkers={false} isHideCollidedSymbols={false}
          image={require("./assets/signal-marker-selected.png")} anchor={{ x: 0.5, y: 1 }}
          caption={{ text: `${crossingLabel(crossing, crossingResponses[crossing.intersection?.id ?? ''], signalNow, crossingCounts[crossing.intersection?.id ?? ''])} · 자동매칭`, textSize: 11 }}
          onTap={() => { setSelected(null); map.current?.animateCameraTo({ latitude: crossing.center[1], longitude: crossing.center[0], zoom: 18 }); }} />)}
        {routeCoords.length >= 2 && <NaverMapPolylineOverlay coords={routeCoords} width={6} color={color.route} zIndex={100} />}
        {guiding && position?.key === guideKey && <NaverMapMarkerOverlay
          latitude={position.fix.latitude} longitude={position.fix.longitude} width={22} height={28}
          tintColor="#0891b2" caption={{ text: "현재 위치", textSize: 12 }} />}
        {!guiding && locatedPlace && <NaverMapMarkerOverlay latitude={locatedPlace.latitude} longitude={locatedPlace.longitude}
          width={22} height={28} tintColor="#0891b2" caption={{ text: "현재 위치", textSize: 12 }} />}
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
      {!routeOpen && !pickTarget && <View style={styles.topBar} pointerEvents="box-none">
        <Pressable accessibilityRole="button" accessibilityLabel="설정 열기"
          style={({ pressed }) => [ui.card, ui.floating, styles.settingsButton, pressed && ui.pressed]}
          onPress={() => { Keyboard.dismiss(); setSettingsOpen(true); }}>
          <Text style={styles.settingsLabel}>⚙ 설정</Text>
        </Pressable>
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
      {(routeLoading || routeError || route) && !selected && !guiding && !routeOpen && !pickTarget && <View style={[styles.routeInfo, (routeLoading || routeError) && styles.routeFeedback]}>
        {route && <CrossingSignals crossings={crossings} responses={crossingResponses} counts={crossingCounts} now={signalNow}
          onSelect={crossing => map.current?.animateCameraTo({ latitude: crossing.center[1], longitude: crossing.center[0], zoom: 18 })} />}
        {routeLoading ? <Text style={type.body}>도보 경로 찾는 중…</Text> : routeError ? <>
          <Text style={ui.error}>{routeError}</Text>
          <ActionButton label="다시 시도" variant="secondary" onPress={retry} style={styles.retry} />
        </> : routes && <RouteCards key={requestKey} routes={routes} selectedIndex={routeIndex}
          onSelect={index => { setRouteChoice({ key: requestKey, index }); setSelected(null); }} />}
      </View>}
      {route && !selected && !guiding && !routeOpen && !pickTarget && <View style={styles.startBar}>
        <ActionButton label={`경로 ${routeIndex + 1} 안내 시작`} style={styles.startButton}
          onPress={() => {
            Keyboard.dismiss();
            pendingGuideZoom.current = guideKey;
            setActiveGuide(guideKey); setSelected(null);
          }} />
      </View>}
      {routeOpen && <PlaceSearch origin={origin} destination={destination} originPending={originPending} initialTarget={routeTarget}
        onClose={() => setRouteOpen(false)} onClear={clearRoute}
        onPickOnMap={target => { Keyboard.dismiss(); setRouteOpen(false); setPickTarget(target); }} onSwap={() => {
        setOrigin(destination);
        setDestination(origin);
        setRouteChoice({ key: "", index: 0 });
        setSelected(null);
        setActiveGuide(null);
        setPosition(null);
      }} onSelect={selectEndpoint} />}
      {message && (
        <View style={[ui.card, ui.floating, styles.notice]} pointerEvents="none">
          <Text style={type.body}>{message}</Text>
        </View>
      )}
      {guiding && route && <WalkingGuide key={guideKey} route={route} crossings={crossings} responses={crossingResponses} counts={crossingCounts}
        onStop={() => { setActiveGuide(null); setPosition(null); }} onPosition={onPosition} />}
      {selected && <SignalPanel key={selected.id} intersection={selected} onClose={() => setSelected(null)} />}
      {!selected && !routeOpen && <Pressable accessibilityRole="button" accessibilityLabel="내 현위치로 지도 이동"
        accessibilityState={{ disabled: locating, busy: locating }} disabled={locating}
        onPress={() => void moveToCurrentLocation()}
        style={({ pressed }) => [ui.card, ui.floating, styles.locateButton,
          { bottom: pickTarget ? 110 : !guiding && (route || routeLoading || routeError) ? 380 : 24 }, pressed && ui.pressed]}>
        {locating ? <ActivityIndicator color={color.route} /> : <LocateIcon size={26} color={color.route} />}
      </Pressable>}
      {settingsOpen && <MapSettings showMapDetails={showMapDetails} onClose={() => setSettingsOpen(false)}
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
  topBar: { position: "absolute", top: 60, left: 12, right: 12, flexDirection: "row", gap: 8 },
  settingsButton: { minHeight: 44, justifyContent: "center", paddingHorizontal: 14, borderRadius: radius.control },
  settingsLabel: { ...type.label, color: color.accent },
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
