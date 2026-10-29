import React, { useEffect, useMemo, useState } from "react";
import { StyleSheet, Text, View } from "react-native";
import { NaverMapView, NaverMapPolylineOverlay, NaverMapMarkerOverlay } from "@mj-studio/react-native-naver-map";
import { naverRegionToCenter } from "./src/mapRegion";
import { SQLiteProvider, useSQLiteContext } from "expo-sqlite";
import { emptyWalkLayer, loadWalkLayer } from "./src/walkNetwork";
import { visibleIntersections, type Intersection } from "./src/intersections";
import { SignalPanel } from "./src/SignalPanel";
import { ApiCallCounter } from "./src/ApiCallCounter";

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
    : layer.status === "zoom"
      ? "지도를 확대하면 보행로와 교차로 아이콘이 표시됩니다."
      : layer.status === "dense"
        ? "보행로가 많습니다. 지도를 조금 더 확대해 주세요."
        : intersections.dense ? "교차로가 많습니다. 조금 더 확대해 주세요." : null;

  return (
    <View style={styles.container}>
      <NaverMapView
        style={styles.map}
        initialCamera={{ latitude: initialRegion.latitude, longitude: initialRegion.longitude, zoom: 12 }}
        onCameraIdle={({ region: visibleRegion }) => setRegion(naverRegionToCenter(visibleRegion))}
        isZoomGesturesEnabled={true}
        isShowZoomControls={false}
        isTiltGesturesEnabled={false}
        isRotateGesturesEnabled={false}
        logoAlign="TopRight"
        logoMargin={{ top: 110, right: 12 }}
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
      </NaverMapView>
      <ApiCallCounter />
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
    top: 126,
    alignSelf: "center",
    maxWidth: "90%",
    padding: 12,
    borderRadius: 8,
    backgroundColor: "white",
  },
});
