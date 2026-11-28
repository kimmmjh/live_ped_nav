import type { RoutePreferences, PreferenceLevel } from './routePreferences';
import React from 'react';
import { Modal, Pressable, ScrollView, StyleSheet, Switch, Text, View } from 'react-native';
import { ApiCallCounter } from './ApiCallCounter';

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
              <Text style={styles.note}>GPS 테스트 버튼과 지도 원본 횡단보도 점을 표시합니다. 확대해서 확인하세요. 주황색은 후보 있음, 분홍색은 후보 없음입니다.</Text>
            </View>
            <Switch accessibilityLabel="테스트 모드" value={testModeEnabled} onValueChange={onChangeTestMode}
              trackColor={{ false: '#cbd5e1', true: '#7c3aed' }} />
          </View>
          <View style={styles.counter}>
            <Text style={styles.label}>추천 경로 선호도</Text>
            <Text style={styles.note}>변경하면 현재 출발·도착지로 경로를 다시 검색합니다.</Text>
            {([['slope', '경사 피하기'], ['crossings', '횡단보도 줄이기'], ['turns', '회전 줄이기']] as const).map(([key, label]) => <View key={key} style={{marginTop:16}}>
              <Text style={styles.label}>{label}</Text>
              <View style={{flexDirection:'row',gap:8,marginTop:8}}>
                {([['low','적게'],['normal','보통'],['high','많이']] as [PreferenceLevel,string][]).map(([level,text]) => <Pressable key={level}
                  accessibilityRole="radio" accessibilityLabel={`${label} ${text}`} accessibilityState={{checked:preferences[key]===level}}
                  onPress={()=>onChangePreferences({...preferences,[key]:level})}
                  style={{flex:1,minHeight:44,alignItems:'center',justifyContent:'center',borderRadius:10,backgroundColor:preferences[key]===level?'#7c3aed':'#f1f5f9'}}>
                  <Text style={{color:preferences[key]===level?'white':'#475569',fontWeight:'600'}}>{text}</Text>
                </Pressable>)}
              </View>
            </View>)}
            {preferencesError && <Text style={styles.note}>{preferencesError}</Text>}
          </View>
          <View style={[styles.counter,{marginTop:20}]}><ApiCallCounter /></View>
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
