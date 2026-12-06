import React, { useEffect, useState } from 'react';
import {
  Animated, Easing, KeyboardAvoidingView, Modal, Platform, Pressable, ScrollView, StyleSheet, Switch, Text, View, useWindowDimensions,
} from 'react-native';
import { ApiCallCounter } from './ApiCallCounter';
import { FieldCapturePanel } from './FieldCapturePanel';
import { FieldTestRecords } from './FieldTestRecords';
import { fieldCaptureSupported, type BoardConnection } from './fieldCapture';
import { demoBusy, setDemoEnabled, useDemoCapture } from './demoCapture';
import { ActionButton } from './ActionButton';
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
        <View style={styles.header}>
          <Text accessibilityRole="header" style={styles.title}>
            {records ? '촬영 보관함' : fieldOpen ? '현장 촬영' : '설정'}</Text>
          <ActionButton variant="ghost" label={fieldOpen ? '뒤로' : '닫기'}
            accessibilityLabel={records ? '현장 촬영으로 돌아가기' : fieldOpen ? '설정으로 돌아가기' : '설정 닫기'} onPress={close} />
        </View>
        {records ? <FieldTestRecords connection={records.connection} /> : fieldOpen
          ? <FieldCapturePanel capture={capture} onOpenRecords={connection => setRecords({ connection })} /> : <ScrollView contentContainerStyle={styles.content}>
          <View style={styles.row}>
            <View style={styles.description}>
              <Text style={styles.label}>신호등·보행로 보기</Text>
              <Text style={styles.note}>경로 주변 신호등은 항상 표시돼요.</Text>
            </View>
            <Switch accessibilityLabel="일반 신호등과 보행로 표시" value={showMapDetails} onValueChange={onChangeMapDetails}
              trackColor={{ false: color.switchOff, true: color.accent }} thumbColor={color.surface} />
          </View>
          <View style={styles.row}>
            <View style={styles.description}>
              <Text style={styles.label}>보행로 통행 상태</Text>
              <Text style={styles.note}>서버에 기록된 통행 가능·불가 구간을 지도에 표시해요.</Text>
            </View>
            <Switch accessibilityLabel="보행로 통행 상태 표시" value={showWalkability} onValueChange={onChangeWalkability}
              trackColor={{ false: color.switchOff, true: color.accent }} thumbColor={color.surface} />
          </View>
          {fieldCaptureSupported && <Pressable accessibilityRole="button"
            style={({ pressed }) => [styles.fieldButton, pressed && ui.pressed]} onPress={() => setFieldOpen(true)}>
            <Text style={styles.label}>현장 촬영</Text>
            <Text style={styles.closeText}>열기</Text>
          </Pressable>}
          <Text accessibilityRole="header" style={styles.section}>디버그</Text>
          {fieldCaptureSupported && <View style={styles.row}>
            <View style={styles.description}>
              <Text style={styles.label}>시연 모드</Text>
              <Text style={styles.note}>현장 촬영 때 휴대폰 후면 카메라를 함께 녹화하고, 촬영이 끝나면 보드 판정 영상(원본·판정 표시)과 함께 사진 앱에 저장해요.</Text>
            </View>
            <Switch accessibilityLabel="시연 모드" value={demo.enabled} onValueChange={setDemoEnabled} disabled={demoBusy(demo.phase)}
              trackColor={{ false: color.switchOff, true: color.accent }} thumbColor={color.surface} />
          </View>}
          <View style={styles.row}>
            <View style={styles.description}>
              <Text style={styles.label}>도보 안내 테스트 모드</Text>
              <Text style={styles.note}>경로에서 시설별 신호를 조회하고 안내에서 가상 GPS로 시험해요. 확대한 지도에 원본 횡단보도 점을 표시해요(주황: 보행로 후보 있음, 분홍: 없음).</Text>
            </View>
            <Switch accessibilityLabel="도보 안내 테스트 모드" value={testModeEnabled} onValueChange={onChangeTestMode}
              trackColor={{ false: color.switchOff, true: color.accent }} thumbColor={color.surface} />
          </View>
          <View style={styles.preferences}>
            <Text accessibilityRole="header" style={type.label}>추천 경로 선호도</Text>
            <Text style={type.note}>설정을 바꾸면 현재 출발지와 도착지로 경로를 다시 찾아요.</Text>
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
          <View style={styles.counter}><ApiCallCounter /></View>
          <Text style={type.note}>경사 데이터는 지형 고도 기반 추정치입니다. Mapzen Terrain Tiles · USGS</Text>
        </ScrollView>}
      </Animated.View>
    </KeyboardAvoidingView>
  </Modal>;
}
const styles = StyleSheet.create({
  backdrop: { flex: 1, backgroundColor: color.scrim, justifyContent: 'flex-end' },
  sheet: { ...ui.floating, backgroundColor: color.surface, borderTopLeftRadius: radius.card, borderTopRightRadius: radius.card,
    borderTopWidth: 1, borderColor: color.border, padding: 16, paddingBottom: 40, maxHeight: '80%' },
  archiveSheet: { height: '92%', maxHeight: '92%', paddingBottom: 28 },
  header: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', gap: 8, marginBottom: 12 },
  title: { ...type.title, flexShrink: 1 },
  closeText: { ...type.label, color: color.accent },
  content: { gap: 10 },
  row: { ...ui.card, flexDirection: 'row', gap: 12, alignItems: 'center', padding: 14 },
  description: { flex: 1 },
  label: type.label,
  note: { ...type.note, marginTop: 4 },
  section: { ...type.note, marginTop: 6, marginLeft: 4 },
  fieldButton: { ...ui.card, minHeight: 48, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8, padding: 14 },
  counter: { ...ui.card, padding: 14 },
  preferences: { ...ui.card, padding: 14, gap: 6 },
  preference: { gap: 6, marginTop: 6 },
  segments: { flexDirection: 'row', gap: 4, backgroundColor: color.canvas, borderRadius: radius.control, padding: 3 },
  segment: { flex: 1, minHeight: 44, alignItems: 'center', justifyContent: 'center', borderRadius: radius.control - 2 },
  segmentSelected: { backgroundColor: color.accent },
  segmentSelectedText: { color: color.surface },
});
