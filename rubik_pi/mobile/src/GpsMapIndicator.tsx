import React, { useEffect, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import * as Location from 'expo-location';
import { NaverMapCircleOverlay, NaverMapMarkerOverlay } from '@mj-studio/react-native-naver-map';
import { color } from './uiTheme';
import type { Fix } from './walkingGuidance';

const blue = '#1568CE';
const markerSize = 34;
const centerAnchor = { x: 0.5, y: 0.5 };

function validBearing(value: number | null | undefined): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0 && value < 360;
}

export function GpsMapIndicator({ fix }: { fix: Fix }) {
  const [compass, setCompass] = useState<number | null>(null);
  useEffect(() => {
    let active = true;
    let subscription: Location.LocationSubscription | undefined;
    void Location.watchHeadingAsync(({ accuracy, trueHeading, magHeading }) => {
      if (!active) return;
      const heading = validBearing(trueHeading) ? trueHeading : magHeading;
      if (!Number.isFinite(accuracy) || accuracy < 2 || !validBearing(heading)) { setCompass(null); return; }
      setCompass(previous => previous !== null && Math.abs((heading - previous + 540) % 360 - 180) < 3
        ? previous : heading);
    }, () => { if (active) setCompass(null); }).then(watch => {
      if (active) subscription = watch;
      else watch.remove();
    }).catch(() => { if (active) setCompass(null); });
    return () => { active = false; subscription?.remove(); };
  }, []);

  const { latitude, longitude, accuracy, speed, heading } = fix;
  const course = speed !== null && Number.isFinite(speed) && speed >= 0.7 && validBearing(heading) ? heading : compass;

  return <>
    {accuracy !== null && accuracy > 0 && <NaverMapCircleOverlay latitude={latitude} longitude={longitude}
      radius={accuracy} color="rgba(21, 104, 206, 0.12)" outlineColor="rgba(21, 104, 206, 0.28)" outlineWidth={1} />}
    <NaverMapMarkerOverlay latitude={latitude} longitude={longitude} width={markerSize} height={markerSize}
      anchor={centerAnchor} angle={course ?? 0} isFlatEnabled isForceShowIcon zIndex={200}>
      <View collapsable={false} style={styles.marker}>
        {course !== null && <>
          <View style={styles.directionBorder} />
          <View style={styles.direction} />
        </>}
        <View style={styles.dot} />
      </View>
    </NaverMapMarkerOverlay>
  </>;
}

const styles = StyleSheet.create({
  marker: { width: markerSize, height: markerSize, justifyContent: 'center', alignItems: 'center' },
  dot: { width: 16, height: 16, borderRadius: 8, borderWidth: 2, borderColor: color.surface, backgroundColor: blue },
  directionBorder: {
    position: 'absolute', top: 1, width: 0, height: 0,
    borderLeftWidth: 6, borderRightWidth: 6, borderBottomWidth: 9,
    borderLeftColor: 'transparent', borderRightColor: 'transparent', borderBottomColor: color.surface,
  },
  direction: {
    position: 'absolute', top: 3, width: 0, height: 0,
    borderLeftWidth: 4, borderRightWidth: 4, borderBottomWidth: 6,
    borderLeftColor: 'transparent', borderRightColor: 'transparent', borderBottomColor: blue,
  },
});
