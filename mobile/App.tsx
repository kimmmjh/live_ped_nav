import React, { useEffect, useMemo, useRef, useState } from "react";
import { StyleSheet, Text, View } from "react-native";
import { NaverMapView, NaverMapPolylineOverlay, NaverMapMarkerOverlay, type NaverMapViewRef } from "@mj-studio/react-native-naver-map";
import { naverRegionToCenter } from "./src/mapRegion";
import { SQLiteProvider, useSQLiteContext } from "expo-sqlite";
import { emptyWalkLayer, loadWalkLayer } from "./src/walkNetwork";
import { visibleIntersections, type Intersection } from "./src/intersections";
import { SignalPanel } from "./src/SignalPanel";
import { ApiCallCounter } from "./src/ApiCallCounter";

import { PlaceSearch, type Place } from "./src/PlaceSearch";

const initialRegion = {
  latitude: 37.57,
  longitude: 126.94,
  latitudeDelta: 0.05,
  longitudeDelta: 0.05,
};

export default function App() {
  return (
    <SQLiteProvider
      databaseName="walk_network_seoul_v1.db"
      assetSource={{ assetId: require("./assets/walk_network_seoul_v1.db") }}
    >
      <WalkMap />
    </SQLiteProvider>
  );
}

function WalkMap() {
  const db = useSQLiteContext();
  const map = useRef<NaverMapViewRef>(null);
  const [origin, setOrigin] = useState<Place | null>(null);
  const [destination, setDestination] = useState<Place | null>(null);
  const [region, setRegion] = useState(initialRegion);
  const [layer, setLayer] = useState(emptyWalkLayer);
  const [loadError, setLoadError] = useState(false);
  const [selected, setSelected] = useState<Intersection | null>(null);
  const intersections = useMemo(() => visibleIntersections(region), [region]);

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

  const message = loadError
    ? "보행로를 불러오지 못했습니다. 지도를 움직여 다시 시도해 주세요."
    : null;

  return (
    <View style={styles.container}>
      <NaverMapView
        ref={map}
        style={styles.map}
        initialCamera={{ latitude: initialRegion.latitude, longitude: initialRegion.longitude, zoom: 12 }}
        onCameraIdle={({ region: visibleRegion }) => setRegion(naverRegionToCenter(visibleRegion))}
        isZoomGesturesEnabled={true}
        isShowZoomControls={false}
        isTiltGesturesEnabled={false}
        isRotateGesturesEnabled={false}
        logoAlign="TopRight"
        logoMargin={{ top: 60, right: 12 }}
      >
        {lines.map(line => (
          <NaverMapPolylineOverlay key={line.id} coords={line.coords} width={2} color="#2563EB" />
        ))}
        {intersections.locations.map(point => (
          <NaverMapMarkerOverlay key={`intersection-${point.id}`}
            latitude={point.latitude} longitude={point.longitude}
            width={28} height={36} tintColor={selected?.id === point.id ? "#2563eb" : "#64748b"}
            caption={{ text: point.name, minZoom: 16, textSize: 12 }}
            onTap={() => setSelected(point)} />
        ))}
        {origin && <NaverMapMarkerOverlay latitude={origin.latitude} longitude={origin.longitude}
          tintColor="#16a34a" caption={{ text: "출발", textSize: 14 }} />}
        {destination && <NaverMapMarkerOverlay latitude={destination.latitude} longitude={destination.longitude}
          tintColor="#dc2626" caption={{ text: "도착", textSize: 14 }} />}
      </NaverMapView>
      <ApiCallCounter />
      <PlaceSearch origin={origin} destination={destination} onSelect={(target, place) => {
        if (target === "origin") setOrigin(place); else setDestination(place);
        setSelected(null);
        map.current?.animateCameraTo({ latitude: place.latitude, longitude: place.longitude, zoom: 16 });
      }} />
      {message && (
        <View style={styles.notice} pointerEvents="none">
          <Text>{message}</Text>
        </View>
      )}
      {selected && <SignalPanel key={selected.id} intersection={selected} onClose={() => setSelected(null)} />}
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
  notice: {
    position: "absolute",
    bottom: 40,
    alignSelf: "center",
    maxWidth: "90%",
    padding: 12,
    borderRadius: 8,
    backgroundColor: "white",
  },
});
