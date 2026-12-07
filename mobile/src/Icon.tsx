import React from 'react';
import { Pressable, StyleSheet, type PressableProps, type StyleProp, type ViewStyle } from 'react-native';
import { MaterialIcons } from '@expo/vector-icons';
import { color as palette, ui } from './uiTheme';

export type IconName = React.ComponentProps<typeof MaterialIcons>['name'];

// One icon family across the app so stroke weight and optical size match.
export function Icon({ name, size = 22, color = palette.text }: { name: IconName; size?: number; color?: string }) {
  return <MaterialIcons name={name} size={size} color={color} importantForAccessibility="no" accessibilityElementsHidden />;
}

// Icon-only control with a 44dp target; the label is spoken by screen readers.
export function IconButton({ name, label, onPress, disabled, color, size = 22, style }: Pick<PressableProps, 'onPress' | 'disabled'> & {
  name: IconName; label: string; color?: string; size?: number; style?: StyleProp<ViewStyle>;
}) {
  return <Pressable accessibilityRole="button" accessibilityLabel={label} accessibilityState={{ disabled: !!disabled }}
    onPress={onPress} disabled={disabled} hitSlop={4}
    style={({ pressed }) => [styles.button, style, pressed && ui.pressed, disabled && styles.disabled]}>
    <Icon name={name} size={size} color={color ?? palette.text} />
  </Pressable>;
}

const styles = StyleSheet.create({
  button: { width: 44, height: 44, borderRadius: 22, alignItems: 'center', justifyContent: 'center' },
  disabled: { opacity: 0.4 },
});
