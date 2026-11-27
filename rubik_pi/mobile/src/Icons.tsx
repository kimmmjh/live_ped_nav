import React from 'react';
import { StyleSheet, View } from 'react-native';
import { color as palette } from './uiTheme';

type IconProps = { size?: number; color?: string };

// GPS crosshair used by map apps for "my location": ring, centre dot and four ticks.
export function LocateIcon({ size = 24, color = palette.accent }: IconProps) {
  const stroke = Math.max(2, Math.round(size / 12));
  const ring = size * 0.64;
  const dot = size * 0.26;
  const tick = (size - ring) / 2 + stroke;
  const mid = (size - stroke) / 2;
  return <View pointerEvents="none" style={{ width: size, height: size }}>
    <View style={[styles.abs, { left: (size - ring) / 2, top: (size - ring) / 2, width: ring, height: ring,
      borderRadius: ring / 2, borderWidth: stroke, borderColor: color }]} />
    <View style={[styles.abs, { left: (size - dot) / 2, top: (size - dot) / 2, width: dot, height: dot,
      borderRadius: dot / 2, backgroundColor: color }]} />
    <View style={[styles.abs, { left: mid, top: 0, width: stroke, height: tick, backgroundColor: color }]} />
    <View style={[styles.abs, { left: mid, bottom: 0, width: stroke, height: tick, backgroundColor: color }]} />
    <View style={[styles.abs, { top: mid, left: 0, width: tick, height: stroke, backgroundColor: color }]} />
    <View style={[styles.abs, { top: mid, right: 0, width: tick, height: stroke, backgroundColor: color }]} />
  </View>;
}

// Magnifying glass: a ring with a handle toward the lower right.
export function SearchIcon({ size = 18, color = palette.muted }: IconProps) {
  const stroke = Math.max(2, Math.round(size / 9));
  const lens = size * 0.66;
  const handle = size * 0.38;
  return <View pointerEvents="none" style={{ width: size, height: size }}>
    <View style={[styles.abs, { left: 0, top: 0, width: lens, height: lens, borderRadius: lens / 2,
      borderWidth: stroke, borderColor: color }]} />
    <View style={[styles.abs, { left: size * 0.55, top: size * 0.72, width: handle, height: stroke, borderRadius: stroke / 2,
      backgroundColor: color, transform: [{ rotate: '45deg' }] }]} />
  </View>;
}

// Map pin: a ring head on a short stem whose bottom marks the point. Height is 1.5 × size.
export function PinIcon({ size = 20, color = palette.accent }: IconProps) {
  const stroke = Math.max(2, Math.round(size / 6));
  const stem = Math.max(2, Math.round(size / 9));
  return <View pointerEvents="none" style={{ width: size, height: size * 1.5, alignItems: 'center' }}>
    <View style={{ width: size, height: size, borderRadius: size / 2, borderWidth: stroke, borderColor: color, backgroundColor: palette.surface }} />
    <View style={{ width: stem, height: size * 0.5, marginTop: -stroke / 2, backgroundColor: color, borderBottomLeftRadius: stem / 2, borderBottomRightRadius: stem / 2 }} />
  </View>;
}

const styles = StyleSheet.create({ abs: { position: 'absolute' } });
