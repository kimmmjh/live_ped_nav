import React from 'react';
import { Pressable, StyleSheet, Text, View, type PressableProps, type StyleProp, type ViewStyle } from 'react-native';
import { color, radius, type } from './uiTheme';

const tones = {
  primary: { backgroundColor: color.accent, text: color.surface },
  secondary: { backgroundColor: color.tint, text: color.text },
  ghost: { backgroundColor: 'transparent', text: color.text },
  destructive: { backgroundColor: color.error, text: color.surface },
};

type Props = Pick<PressableProps, 'accessibilityLabel' | 'onPress' | 'disabled'> & {
  label: string;
  variant?: keyof typeof tones;
  style?: StyleProp<ViewStyle>;
};

export function ActionButton({ label, variant = 'primary', disabled, accessibilityLabel, onPress, style }: Props) {
  const tone = tones[variant];
  return <Pressable accessibilityRole="button" accessibilityLabel={accessibilityLabel}
    accessibilityState={{ disabled: !!disabled }} onPress={onPress} disabled={disabled}
    style={[styles.button, { backgroundColor: tone.backgroundColor }, style, disabled && styles.disabled]}>
    {({ pressed }) => <>
      {pressed && <View pointerEvents="none" style={[StyleSheet.absoluteFill, styles.pressOverlay]} />}
      <Text style={[styles.text, { color: tone.text }]}>{label}</Text>
    </>}
  </Pressable>;
}

const styles = StyleSheet.create({
  button: { minHeight: 44, paddingHorizontal: 12, paddingVertical: 8, alignItems: 'center', justifyContent: 'center', borderRadius: radius.control },
  pressOverlay: { borderRadius: radius.control, backgroundColor: color.pressedOverlay },
  text: { ...type.label, textAlign: 'center' },
  disabled: { opacity: 0.5 },
});
