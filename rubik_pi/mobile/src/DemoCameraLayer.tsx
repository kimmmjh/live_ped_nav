import React, { useEffect, useRef } from 'react';
import { StyleSheet, View } from 'react-native';
import { CameraView } from 'expo-camera';
import { useKeepAwake } from 'expo-keep-awake';
import {
  attachDemoCamera, demoCameraActive, demoCameraFailed, demoCameraReady, finishDemo, useDemoCapture,
} from './demoCapture';
import type { BoardStatus } from './fieldCapture';

/** Rear-camera recorder for a demo capture; mounted above the map but practically invisible. */
export function DemoCameraLayer({ status }: { status: BoardStatus | null }) {
  const demo = useDemoCapture();
  const active = demoCameraActive(demo.phase);
  const boardSession = status?.session_id;

  // A capture the board ends on its own (lost location, camera error) also ends the phone recording.
  // Status polled before the start reached the board still shows no session, so wait until it was seen.
  const seen = useRef<string | null>(null);
  useEffect(() => {
    if (!demo.sessionId) {
      seen.current = null;
    } else if (boardSession === demo.sessionId) {
      seen.current = demo.sessionId;
    } else if (demo.phase === 'recording' && seen.current === demo.sessionId) {
      void finishDemo();
    }
  }, [demo.phase, demo.sessionId, boardSession]);

  if (!active) return null;
  return <DemoCamera />;
}

// The camera view is kept to one pixel so the screen stays clean for screen recording. CameraX records the full
// sensor frame at the requested quality regardless of the preview size; the settings card shows the progress.
function DemoCamera() {
  useKeepAwake('demo-capture');
  useEffect(() => () => attachDemoCamera(null), []);
  return <View pointerEvents="none" style={styles.frame} accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
    <CameraView ref={attachDemoCamera} style={StyleSheet.absoluteFill} facing="back" mode="video" mute
      videoQuality="1080p" onCameraReady={demoCameraReady}
      onMountError={event => demoCameraFailed(event.message || '후면 카메라를 열 수 없습니다.')} />
  </View>;
}

const styles = StyleSheet.create({
  frame: { position: 'absolute', left: 0, top: 0, width: 1, height: 1, overflow: 'hidden' },
});
