import React from "react";
import { StyleSheet, View } from "react-native";
import MapView, { Geojson } from "react-native-maps";

const walkNetwork = require("./assets/ped_network_seodaemun.json");

export default function App() {
  return (
    <View style={styles.container}>
      <MapView
        style={styles.map}
        initialRegion={{
          latitude: 37.57,
          longitude: 126.94,
          latitudeDelta: 0.05,
          longitudeDelta: 0.05,
        }}
      >
        <Geojson
          geojson={walkNetwork}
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