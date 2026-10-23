import React, { useState } from "react";
import { StyleSheet, View } from "react-native";
import MapView, { Geojson, type GeojsonProps } from "react-native-maps";

const walkNetwork = require("./assets/ped_network_seodaemun.json") as GeojsonProps["geojson"];
const initialRegion = {
  latitude: 37.57,
  longitude: 126.94,
  latitudeDelta: 0.05,
  longitudeDelta: 0.05,
};
const maxVisibleLines = 500;
// Precompute road bounds; graph nodes (Point) would create thousands of markers.
const walkLines = walkNetwork.features.flatMap((feature) => {
  if (feature.geometry.type !== "LineString") return [];
  const longitudes = feature.geometry.coordinates.map(([longitude]) => longitude);
  const latitudes = feature.geometry.coordinates.map(([, latitude]) => latitude);
  return [{
    feature,
    west: Math.min(...longitudes),
    east: Math.max(...longitudes),
    south: Math.min(...latitudes),
    north: Math.max(...latitudes),
  }];
});

export default function App() {
  const [region, setRegion] = useState(initialRegion);
  const visibleLines = walkLines
    .filter(({ west, east, south, north }) =>
      east >= region.longitude - region.longitudeDelta / 2 &&
      west <= region.longitude + region.longitudeDelta / 2 &&
      north >= region.latitude - region.latitudeDelta / 2 &&
      south <= region.latitude + region.latitudeDelta / 2
    )
    .sort((a, b) =>
      Math.hypot((a.south + a.north) / 2 - region.latitude, (a.west + a.east) / 2 - region.longitude) -
      Math.hypot((b.south + b.north) / 2 - region.latitude, (b.west + b.east) / 2 - region.longitude)
    )
    .slice(0, maxVisibleLines)
    .map(({ feature }) => feature);

  return (
    <View style={styles.container}>
      <MapView
        style={styles.map}
        initialRegion={initialRegion}
        onRegionChangeComplete={setRegion}
      >
        <Geojson
          geojson={{ ...walkNetwork, features: visibleLines }}
          strokeWidth={2}
        />
      </MapView>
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
});
