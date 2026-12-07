import React, { useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { color, radius, setThemePreference, themePreference, type, ui, type ThemePreference } from './uiTheme';

const themeOptions = [
  ['system', '시스템'],
  ['light', '라이트'],
  ['dark', '다크'],
] as const satisfies readonly (readonly [ThemePreference, string])[];

// Light, dark or follow the system; picking another option saves it and restarts the app with that palette.
export function ThemeSetting() {
  const [error, setError] = useState<string | null>(null);
  const choose = (value: ThemePreference) => {
    setError(null);
    setThemePreference(value).catch(() => setError('테마를 바꾸지 못했습니다.'));
  };
  return <View style={styles.preference}>
    <Text style={type.label}>테마</Text>
    <View accessibilityRole="radiogroup" accessibilityLabel="화면 테마" style={styles.segments}>
      {themeOptions.map(([value, title]) => {
        const checked = themePreference === value;
        return <Pressable key={value} accessibilityRole="radio" accessibilityLabel={`화면 테마 ${title}`}
          accessibilityState={{ checked }} onPress={() => choose(value)}
          style={({ pressed }) => [styles.segment, checked && styles.segmentSelected, pressed && !checked && ui.pressed]}>
          <Text style={[type.label, checked && styles.segmentSelectedText]}>{title}</Text>
        </Pressable>;
      })}
    </View>
    <Text accessibilityRole={error ? 'alert' : undefined} style={type.note}>{error ?? '바꾸면 앱이 다시 시작됩니다.'}</Text>
  </View>;
}

const styles = StyleSheet.create({
  preference: { gap: 8 },
  segments: { flexDirection: 'row', gap: 4, backgroundColor: color.canvas, borderRadius: radius.control, padding: 4 },
  segment: { flex: 1, minHeight: 44, alignItems: 'center', justifyContent: 'center', borderRadius: radius.control - 4 },
  segmentSelected: { backgroundColor: color.raised, shadowColor: '#0b1a33', shadowOpacity: 0.12, shadowRadius: 4,
    shadowOffset: { width: 0, height: 1 }, elevation: 2 },
  segmentSelectedText: { color: color.accent, fontWeight: '700' },
});
