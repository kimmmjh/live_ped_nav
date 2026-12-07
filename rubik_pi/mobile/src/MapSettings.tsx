import React, { useEffect, useState } from 'react';
import {
  Animated, Easing, KeyboardAvoidingView, Modal, Platform, Pressable, ScrollView, StyleSheet, Switch, Text, View, useWindowDimensions,
} from 'react-native';
import { ApiCallCounter } from './ApiCallCounter';
import { FieldCapturePanel } from './FieldCapturePanel';
import { FieldTestRecords } from './FieldTestRecords';
import { fieldCaptureSupported, type BoardConnection } from './fieldCapture';
import { demoBusy, setDemoEnabled, useDemoCapture } from './demoCapture';
import { Icon, IconButton } from './Icon';
import { ThemeSetting } from './ThemeSetting';
import { color, radius, type, ui } from './uiTheme';
import type { PreferenceLevel, RoutePreferences } from './routePreferences';
import type { CaptureMonitor } from './useCaptureMonitor';

const preferenceLabels = [
  ['slope', '경사 피하기'],
  ['crossings', '횡단보도 줄이기'],
  ['turns', '회전 줄이기'],
] as const satisfies readonly (readonly [keyof RoutePreferences, string])[];
const preferenceLevels = [
  ['low', '적게'],
  ['normal', '보통'],
  ['high', '많이'],
] as const satisfies readonly (readonly [PreferenceLevel, string])[];

export function MapSettings({
  showMapDetails, onChangeMapDetails, showWalkability, onChangeWalkability, preferences, preferencesError,
  onChangePreferences, testModeEnabled, onChangeTestMode, capture, openCapture, onClose,
}: {
  showMapDetails: boolean;
  onChangeMapDetails: (value: boolean) => void;
  showWalkability: boolean;
  onChangeWalkability: (value: boolean) => void;
  preferences: RoutePreferences;
  preferencesError: string | null;
  onChangePreferences: (value: RoutePreferences) => void;
  testModeEnabled: boolean;
  onChangeTestMode: (value: boolean) => void;
  capture: CaptureMonitor;
  openCapture: boolean;
  onClose: () => void;
}) {
  const [fieldOpen, setFieldOpen] = useState(openCapture);
  const [records, setRecords] = useState<{ connection: BoardConnection | null } | null>(null);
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
  const close = records ? () => setRecords(null) : fieldOpen ? () => setFieldOpen(false) : dismiss;
  const demo = useDemoCapture();
  return <Modal transparent animationType="none" onRequestClose={close}>
    <KeyboardAvoidingView style={styles.backdrop} behavior={fieldOpen && Platform.OS === 'ios' ? 'padding' : undefined}>
      <Pressable style={StyleSheet.absoluteFill} accessibilityRole="button" accessibilityLabel="설정 닫기" onPress={dismiss} />
      <Animated.View style={[styles.sheet, records && styles.archiveSheet, { transform: [{ translateY: offset }] }]}
        accessibilityViewIsModal>
        <View style={ui.handle} />
        <View style={styles.header}>
          {fieldOpen && <IconButton name="arrow-back" label={records ? '현장 촬영으로 돌아가기' : '설정으로 돌아가기'} onPress={close} />}
          <Text accessibilityRole="header" style={styles.title}>
            {records ? '촬영 보관함' : fieldOpen ? '현장 촬영' : '설정'}</Text>
          {!fieldOpen && <IconButton name="close" label="설정 닫기" onPress={close} />}
        </View>
        {records ? <FieldTestRecords connection={records.connection} /> : fieldOpen
          ? <FieldCapturePanel capture={capture} onOpenRecords={connection => setRecords({ connection })} /> : <ScrollView style={styles.scroll} contentContainerStyle={styles.content}>
          <Text accessibilityRole="header" style={[styles.section, styles.firstSection]}>지도</Text>
          <View style={styles.group}>
          <View style={styles.row}>
            <View style={styles.description}>
              <Text style={styles.label}>모든 신호등·보행로 표시</Text>
            </View>
            <Switch accessibilityLabel="일반 신호등과 보행로 표시" value={showMapDetails} onValueChange={onChangeMapDetails}
              trackColor={{ false: color.switchOff, true: color.accent }} thumbColor={color.onAccent} />
          </View>
          <View style={[styles.row, styles.divided]}>
            <View style={styles.description}>
              <Text style={styles.label}>통행 가능·불가 구간 표시</Text>
            </View>
            <Switch accessibilityLabel="보행로 통행 상태 표시" value={showWalkability} onValueChange={onChangeWalkability}
              trackColor={{ false: color.switchOff, true: color.accent }} thumbColor={color.onAccent} />
          </View>
          </View>
          {fieldCaptureSupported && <>
            <Text accessibilityRole="header" style={styles.section}>현장 촬영</Text>
            <Pressable accessibilityRole="button"
              style={({ pressed }) => [styles.group, styles.fieldButton, pressed && ui.pressed]} onPress={() => setFieldOpen(true)}>
              <View style={styles.description}>
                <Text style={styles.label}>RUBIK Pi 보드 연결·촬영</Text>

              </View>
              <Icon name="chevron-right" size={24} color={color.disabled} />
            </Pressable>
          </>}
          <Text accessibilityRole="header" style={styles.section}>화면</Text>
          <View style={[styles.group, styles.preferences]}><ThemeSetting /></View>
          <Text accessibilityRole="header" style={styles.section}>추천 경로 선호도</Text>
          <View style={[styles.group, styles.preferences]}>
            {preferenceLabels.map(([key, label]) => <View key={key} style={styles.preference}>
              <Text style={type.label}>{label}</Text>
              <View accessibilityRole="radiogroup" accessibilityLabel={label} style={styles.segments}>
                {preferenceLevels.map(([level, title]) => {
                  const checked = preferences[key] === level;
                  return <Pressable key={level} accessibilityRole="radio" accessibilityLabel={label + ' ' + title}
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
          {fieldCaptureSupported && <View style={styles.row}>
            <View style={styles.description}>
              <Text style={styles.label}>시연 모드</Text>
              <Text style={styles.note}>후면 카메라·보드 판정 영상을 사진 앱에 저장</Text>
            </View>
            <Switch accessibilityLabel="시연 모드" value={demo.enabled} onValueChange={setDemoEnabled} disabled={demoBusy(demo.phase)}
              trackColor={{ false: color.switchOff, true: color.accent }} thumbColor={color.onAccent} />
          </View>}
          <View style={[styles.row, fieldCaptureSupported && styles.divided]}>
            <View style={styles.description}>
              <Text style={styles.label}>도보 안내 테스트 모드</Text>
              <Text style={styles.note}>시설별 신호 조회, 가상 GPS, 원본 횡단보도 점</Text>
            </View>
            <Switch accessibilityLabel="도보 안내 테스트 모드" value={testModeEnabled} onValueChange={onChangeTestMode}
              trackColor={{ false: color.switchOff, true: color.accent }} thumbColor={color.onAccent} />
          </View>
          </View>
          <Text accessibilityRole="header" style={styles.section}>API 사용량</Text>
          <View style={[styles.group, styles.counter]}><ApiCallCounter /></View>
          <Text style={styles.footnote}>경사 데이터는 지형 고도 기반 추정치입니다. Mapzen Terrain Tiles · USGS</Text>
        </ScrollView>}
      </Animated.View>
    </KeyboardAvoidingView>
  </Modal>;
}
// Flat full-width rows on the sheet surface; sections are split by thick canvas bands.
const styles = StyleSheet.create({
  backdrop: { flex: 1, backgroundColor: color.scrim, justifyContent: 'flex-end' },
  sheet: { ...ui.sheet, padding: 16, paddingTop: 10, paddingBottom: 40, maxHeight: '85%' },
  archiveSheet: { height: '92%', maxHeight: '92%', paddingBottom: 28 },
  header: { flexDirection: 'row', alignItems: 'center', gap: 4, marginBottom: 8, minHeight: 44 },
  title: { ...type.title, flex: 1 },
  closeText: { ...type.label, color: color.accent },
  scroll: { marginHorizontal: -16 },
  content: { gap: 8, paddingBottom: 8, paddingHorizontal: 16 },
  group: { marginHorizontal: -16 },
  row: { minHeight: 56, flexDirection: 'row', gap: 12, alignItems: 'center', paddingVertical: 12, paddingHorizontal: 16 },
  divided: { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: color.controlBorder },
  chevron: { fontSize: 26, lineHeight: 28, color: color.disabled },
  description: { flex: 1 },
  label: type.label,
  note: { ...type.note, marginTop: 2 },
  section: { ...type.section, marginHorizontal: -16, paddingHorizontal: 16, paddingTop: 16, marginTop: 8,
    borderTopWidth: 8, borderTopColor: color.canvas },
  firstSection: { borderTopWidth: 0, marginTop: 0, paddingTop: 0 },
  footnote: { ...type.note, marginTop: 4, marginHorizontal: 4 },
  fieldButton: { minHeight: 56, flexDirection: 'row', alignItems: 'center', gap: 8, paddingVertical: 12, paddingHorizontal: 16 },
  counter: { padding: 16 },
  preferences: { padding: 16, gap: 16 },
  preference: { gap: 8 },
  segments: { flexDirection: 'row', gap: 4, backgroundColor: color.canvas, borderRadius: radius.control, padding: 4 },
  segment: { flex: 1, minHeight: 44, alignItems: 'center', justifyContent: 'center', borderRadius: radius.control - 4 },
  segmentSelected: { backgroundColor: color.raised, shadowColor: '#0b1a33', shadowOpacity: 0.12, shadowRadius: 4,
    shadowOffset: { width: 0, height: 1 }, elevation: 2 },
  segmentSelectedText: { color: color.accent, fontWeight: '700' },
});
