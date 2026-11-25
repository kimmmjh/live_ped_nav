import React from 'react';
import { Modal, Pressable, ScrollView, StyleSheet, Switch, Text, View } from 'react-native';
import { ApiCallCounter } from './ApiCallCounter';

export function MapSettings({ showMapDetails, onChangeMapDetails, testModeEnabled, onChangeTestMode, onClose }: {
  showMapDetails: boolean;
  testModeEnabled: boolean;
  onChangeTestMode: (value: boolean) => void;
  onChangeMapDetails: (value: boolean) => void;
  onClose: () => void;
}) {
  return <Modal transparent animationType="slide" onRequestClose={onClose}>
    <View style={styles.backdrop}>
      <Pressable style={StyleSheet.absoluteFill} accessibilityRole="button" accessibilityLabel="설정 닫기" onPress={onClose} />
      <View style={styles.sheet} accessibilityViewIsModal>
        <View style={styles.header}>
          <Text accessibilityRole="header" style={styles.title}>설정</Text>
          <Pressable accessibilityRole="button" accessibilityLabel="설정 닫기" onPress={onClose} style={styles.close}>
            <Text style={styles.closeText}>닫기</Text>
          </Pressable>
        </View>
        <ScrollView>
          <View style={styles.row}>
            <View style={styles.description}>
              <Text style={styles.label}>신호등·보행로 보기</Text>
              <Text style={styles.note}>선택 경로와 경로 주변 신호등은 항상 표시됩니다.</Text>
            </View>
            <Switch accessibilityLabel="일반 신호등과 보행로 표시" value={showMapDetails} onValueChange={onChangeMapDetails}
              trackColor={{ false: '#cbd5e1', true: '#7c3aed' }} />
          </View>
          <View style={styles.row}>
            <View style={styles.description}>
              <Text style={styles.label}>테스트 모드</Text>
              <Text style={styles.note}>안내 화면에 GPS 테스트 버튼을 표시합니다.</Text>
            </View>
            <Switch accessibilityLabel="테스트 모드" value={testModeEnabled} onValueChange={onChangeTestMode}
              trackColor={{ false: '#cbd5e1', true: '#7c3aed' }} />
          </View>
          <View style={styles.counter}><ApiCallCounter /></View>
          <View style={styles.counter}>
            <Text style={styles.label}>경사 데이터</Text>
            <Text style={styles.note}>지형 고도 기반 추정치 · Mapzen Terrain Tiles</Text>
            <Text style={styles.note}>Global GMTED2010 and SRTM terrain data courtesy of the U.S. Geological Survey.</Text>
          </View>
        </ScrollView>
      </View>
    </View>
  </Modal>;
}
const styles = StyleSheet.create({
  backdrop: { flex: 1, backgroundColor: 'rgba(15,23,42,0.35)', justifyContent: 'flex-end' },
  sheet: { backgroundColor: 'white', borderTopLeftRadius: 24, borderTopRightRadius: 24, padding: 20, paddingBottom: 40, maxHeight: '80%' },
  header: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: 12 },
  title: { fontSize: 22, fontWeight: '700', color: '#0f172a' },
  close: { minHeight: 44, minWidth: 44, alignItems: 'center', justifyContent: 'center' },
  closeText: { color: '#6d28d9', fontWeight: '600', fontSize: 14 },
  row: { flexDirection: 'row', gap: 12, alignItems: 'center', paddingVertical: 16 },
  description: { flex: 1 },
  label: { fontSize: 16, fontWeight: '600', color: '#0f172a' },
  note: { fontSize: 12, color: '#64748b', marginTop: 6, lineHeight: 18 },
  counter: { borderTopWidth: 1, borderColor: '#e2e8f0', paddingTop: 18, marginTop: 4 },
});
