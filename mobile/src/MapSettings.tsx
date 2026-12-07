import type { RoutePreferences, PreferenceLevel } from './routePreferences';
import React, { useEffect, useState } from 'react';
import { Animated, Easing, Modal, Pressable, ScrollView, StyleSheet, Switch, Text, View, useWindowDimensions } from 'react-native';
import { ApiCallCounter } from './ApiCallCounter';
import { IconButton } from './Icon';
import { ThemeSetting } from './ThemeSetting';
import { color, radius, type, ui } from './uiTheme';

const preferenceLabels = [
  ['slope', '오르막 피하기'],
  ['crossings', '횡단보도 줄이기'],
  ['turns', '회전 줄이기'],
] as const satisfies readonly (readonly [keyof RoutePreferences, string])[];
const preferenceLevels = [
  ['low', '적게'],
  ['normal', '보통'],
  ['high', '많이'],
] as const satisfies readonly (readonly [PreferenceLevel, string])[];

export function MapSettings({ preferences, onChangePreferences, preferencesError, showMapDetails, onChangeMapDetails, testModeEnabled, onChangeTestMode, onClose }: {
  preferences: RoutePreferences;
  onChangePreferences: (value: RoutePreferences) => void;
  preferencesError: string | null;
  showMapDetails: boolean;
  testModeEnabled: boolean;
  onChangeTestMode: (value: boolean) => void;
  onChangeMapDetails: (value: boolean) => void;
  onClose: () => void;
}) {
  // The dimmed backdrop appears and disappears at once; only the sheet slides.
  const { height } = useWindowDimensions();
  const [offset] = useState(() => new Animated.Value(height));
  const [closing, setClosing] = useState(false);
  useEffect(() => {
    Animated.timing(offset, { toValue: 0, duration: 260, easing: Easing.out(Easing.cubic), useNativeDriver: true }).start();
  }, [offset]);
  const dismiss = () => {
    if (closing) return;
    setClosing(true);
    Animated.timing(offset, { toValue: height, duration: 200, easing: Easing.in(Easing.cubic), useNativeDriver: true })
      .start(() => onClose());
  };
  const switchColors = { trackColor: { false: color.switchOff, true: color.accent }, thumbColor: color.onAccent };
  return <Modal transparent animationType="none" onRequestClose={dismiss}>
    <View style={styles.backdrop}>
      <Pressable style={StyleSheet.absoluteFill} accessibilityRole="button" accessibilityLabel="설정 닫기" onPress={dismiss} />
      <Animated.View style={[styles.sheet, { transform: [{ translateY: offset }] }]} accessibilityViewIsModal>
        <View style={ui.handle} />
        <View style={styles.header}>
          <Text accessibilityRole="header" style={styles.title}>설정</Text>
          <IconButton name="close" label="설정 닫기" onPress={dismiss} />
        </View>
        <ScrollView style={styles.scroll} contentContainerStyle={styles.content}>
          <Text accessibilityRole="header" style={[styles.section, styles.firstSection]}>지도</Text>
          <View style={styles.group}>
            <View style={styles.row}>
              <View style={styles.description}>
                <Text style={styles.label}>신호등·보행로 보기</Text>
              </View>
              <Switch accessibilityLabel="일반 신호등과 보행로 표시" value={showMapDetails} onValueChange={onChangeMapDetails} {...switchColors} />
            </View>
          </View>
          <Text accessibilityRole="header" style={styles.section}>화면</Text>
          <View style={[styles.group, styles.preferences]}><ThemeSetting /></View>
          <Text accessibilityRole="header" style={styles.section}>추천 경로 선호도</Text>
          <View style={[styles.group, styles.preferences]}>
            {preferenceLabels.map(([key, label]) => <View key={key} style={styles.preference}>
              <Text style={type.label}>{label}</Text>
              <View accessibilityRole="radiogroup" accessibilityLabel={label} style={styles.segments}>
                {preferenceLevels.map(([level, title]) => {
                  const checked = preferences[key] === level;
                  return <Pressable key={level} accessibilityRole="radio" accessibilityLabel={`${label} ${title}`}
                    accessibilityState={{ checked }} onPress={() => onChangePreferences({ ...preferences, [key]: level })}
                    style={({ pressed }) => [styles.segment, checked && styles.segmentSelected, pressed && !checked && ui.pressed]}>
                    <Text style={[type.label, checked && styles.segmentSelectedText]}>{title}</Text>
                  </Pressable>;
                })}
              </View>
            </View>)}
            {preferencesError && <Text accessibilityRole="alert" style={type.note}>{preferencesError}</Text>}
          </View>
          <Text accessibilityRole="header" style={styles.section}>디버그</Text>
          <View style={styles.group}>
            <View style={styles.row}>
              <View style={styles.description}>
                <Text style={styles.label}>테스트 모드</Text>
              </View>
              <Switch accessibilityLabel="테스트 모드" value={testModeEnabled} onValueChange={onChangeTestMode} {...switchColors} />
            </View>
          </View>
          <Text accessibilityRole="header" style={styles.section}>API 사용량</Text>
          <View style={[styles.group, styles.counter]}><ApiCallCounter /></View>
          <Text style={styles.footnote}>경사 데이터는 지형 고도 기반 추정치입니다. Mapzen Terrain Tiles · Global GMTED2010 and SRTM terrain data courtesy of the U.S. Geological Survey.</Text>
        </ScrollView>
      </Animated.View>
    </View>
  </Modal>;
}
// Flat full-width rows on the sheet surface; sections are split by thick canvas bands.
const styles = StyleSheet.create({
  backdrop: { flex: 1, backgroundColor: color.scrim, justifyContent: 'flex-end' },
  sheet: { ...ui.sheet, padding: 16, paddingTop: 10, paddingBottom: 40, maxHeight: '85%' },
  header: { flexDirection: 'row', alignItems: 'center', gap: 4, marginBottom: 8, minHeight: 44 },
  title: { ...type.title, flex: 1 },
  scroll: { marginHorizontal: -16 },
  content: { gap: 8, paddingBottom: 8, paddingHorizontal: 16 },
  group: { marginHorizontal: -16 },
  row: { minHeight: 56, flexDirection: 'row', gap: 12, alignItems: 'center', paddingVertical: 12, paddingHorizontal: 16 },
  description: { flex: 1 },
  label: type.label,
  section: { ...type.section, marginHorizontal: -16, paddingHorizontal: 16, paddingTop: 16, marginTop: 8,
    borderTopWidth: 8, borderTopColor: color.canvas },
  firstSection: { borderTopWidth: 0, marginTop: 0, paddingTop: 0 },
  footnote: { ...type.note, marginTop: 4, marginHorizontal: 4 },
  counter: { padding: 16 },
  preferences: { padding: 16, gap: 16 },
  preference: { gap: 8 },
  segments: { flexDirection: 'row', gap: 4, backgroundColor: color.canvas, borderRadius: radius.control, padding: 4 },
  segment: { flex: 1, minHeight: 44, alignItems: 'center', justifyContent: 'center', borderRadius: radius.control - 4 },
  segmentSelected: { backgroundColor: color.raised, shadowColor: '#0b1a33', shadowOpacity: 0.12, shadowRadius: 4,
    shadowOffset: { width: 0, height: 1 }, elevation: 2 },
  segmentSelectedText: { color: color.accent, fontWeight: '700' },
});
