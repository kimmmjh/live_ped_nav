import React, { useEffect, useState } from "react";
import { AppState, Platform, StyleSheet, Text, View } from "react-native";
import Constants from "expo-constants";
import { getMaxMemoryAsync } from "expo-device";
import { maxVisibleLines, type WalkLayer } from "./walkNetwork";

type AndroidMemory = { javaUsedMiB: number; totalPssMiB: number };
const host = Constants.expoConfig?.hostUri;
const memoryUrl = host ? `http://${host}/_dev/android-memory` : null;

function readJsBytes(): number | null {
  try {
    const bytes = (performance as typeof performance & {
      memory?: { usedJSHeapSize?: number | null };
    }).memory?.usedJSHeapSize;
    return typeof bytes === "number" && Number.isFinite(bytes) ? bytes : null;
  } catch {
    return null;
  }
}

export function MemoryMonitor({ layer }: { layer: WalkLayer }) {
  const [sample, setSample] = useState<{ jsBytes: number | null; android: AndroidMemory | null }>({
    jsBytes: null, android: null,
  });
  const [javaLimitMiB, setJavaLimitMiB] = useState<number | null>(null);

  useEffect(() => {
    let active = true;
    let timer: ReturnType<typeof setTimeout>;
    let controller: AbortController | undefined;
    if (Platform.OS === "android") {
      getMaxMemoryAsync().then((bytes) => {
        if (active && Number.isFinite(bytes)) setJavaLimitMiB(bytes / 1024 / 1024);
      }).catch(() => {});
    }
    async function poll() {
      if (AppState.currentState === "active") {
        const jsBytes = readJsBytes();
        let android: AndroidMemory | null = null;
        if (Platform.OS === "android" && memoryUrl) {
          controller = new AbortController();
          const timeout = setTimeout(() => controller?.abort(), 6000);
          try {
            const response = await fetch(memoryUrl, { signal: controller.signal });
            if (response.ok) {
              const data: AndroidMemory = await response.json();
              if (Number.isFinite(data.javaUsedMiB) && Number.isFinite(data.totalPssMiB)) android = data;
            }
          } catch {
            // USB/server unavailability must not affect the map.
          } finally {
            clearTimeout(timeout);
          }
        }
        if (active) setSample({ jsBytes: typeof jsBytes === "number" ? jsBytes : null, android });
      }
      if (active) timer = setTimeout(poll, 2000);
    }
    void poll();
    return () => {
      active = false;
      clearTimeout(timer);
      controller?.abort();
    };
  }, []);

  return (
    <View style={styles.panel} pointerEvents="none">
      <Text style={styles.text}>
        {Platform.OS === "android"
          ? `Java (USB): ${sample.android ? `${sample.android.javaUsedMiB.toFixed(1)} MiB` : "연결 대기"} / ${javaLimitMiB?.toFixed(0) ?? "?"} MiB\nPSS (USB): ${sample.android?.totalPssMiB.toFixed(1) ?? "?"} MiB · Expo Go 전체`
          : "iOS: Java 힙 없음"}
        {`\nJS 힙: ${sample.jsBytes === null ? "측정 불가" : `${(sample.jsBytes / 1024 / 1024).toFixed(1)} MiB`}`}
        {`\n보행로: ${layer.geojson.features.length}/${maxVisibleLines} · 조회 ${layer.fetchedLines}개`}
        {`\n좌표: ${(layer.coordinateBytes / 1024).toFixed(1)} KiB · ${layer.loadMs.toFixed(1)} ms`}
      </Text>
    </View>
  );
}

const styles = StyleSheet.create({
  panel: {
    position: "absolute", bottom: 48, left: 12, maxWidth: "95%",
    padding: 10, borderRadius: 8, backgroundColor: "rgba(0, 0, 0, 0.78)",
  },
  text: { color: "white", fontSize: 12, lineHeight: 18 },
});
