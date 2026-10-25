import React, { useEffect, useState } from "react";
import { StyleSheet, Text, View } from "react-native";
import MapView, { Geojson } from "react-native-maps";
import { SQLiteProvider, useSQLiteContext } from "expo-sqlite";
import { emptyWalkLayer, loadWalkLayer } from "./src/walkNetwork";
import { MemoryMonitor } from "./src/MemoryMonitor";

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

  const message = loadError
    ? "보행로를 불러오지 못했습니다. 지도를 움직여 다시 시도해 주세요."
    : layer.status === "zoom"
      ? "지도를 확대하면 보행로가 표시됩니다."
      : layer.status === "dense"
        ? "보행로가 많습니다. 지도를 조금 더 확대해 주세요."
        : null;

  return (
    <View style={styles.container}>
      <MapView
        style={styles.map}
        initialRegion={initialRegion}
        onRegionChangeComplete={setRegion}
      >
        <Geojson geojson={layer.geojson} strokeWidth={2} />
      </MapView>
      {__DEV__ && <MemoryMonitor layer={layer} />}
      {message && (
        <View style={styles.notice} pointerEvents="none">
          <Text>{message}</Text>
        </View>
      )}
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
    top: 60,
    alignSelf: "center",
    maxWidth: "90%",
    padding: 12,
    borderRadius: 8,
    backgroundColor: "white",
  },
});
