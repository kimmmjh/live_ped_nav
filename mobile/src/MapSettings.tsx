import React, { useState } from 'react';
import { KeyboardAvoidingView, Modal, Platform, Pressable, ScrollView, StyleSheet, Switch, Text, View } from 'react-native';
import { ApiCallCounter } from './ApiCallCounter';
import { FieldCapturePanel } from './FieldCapturePanel';
import { FieldTestRecords } from './FieldTestRecords';
import { fieldCaptureSupported, type BoardConnection } from './fieldCapture';

export function MapSettings({ showMapDetails, onChangeMapDetails, onClose }: {
  showMapDetails: boolean;
  onChangeMapDetails: (value: boolean) => void;
  onClose: () => void;
}) {
  const [fieldOpen, setFieldOpen] = useState(false);
  const [records, setRecords] = useState<{ connection: BoardConnection | null } | null>(null);
  const close = records ? () => setRecords(null) : fieldOpen ? () => setFieldOpen(false) : onClose;
  return <Modal transparent animationType="slide" onRequestClose={close}>
    <KeyboardAvoidingView style={styles.backdrop} behavior={fieldOpen && Platform.OS === 'ios' ? 'padding' : undefined}>
      <Pressable style={StyleSheet.absoluteFill} accessibilityRole="button" accessibilityLabel="설정 닫기" onPress={onClose} />
      <View style={[styles.sheet, records && styles.archiveSheet]} accessibilityViewIsModal>
        <View style={styles.header}>
          <Text accessibilityRole="header" style={styles.title}>{records ? '촬영 보관함' : fieldOpen ? '현장 촬영' : '설정'}</Text>
          <Pressable accessibilityRole="button" accessibilityLabel={records ? '현장 촬영으로 돌아가기' : fieldOpen ? '설정으로 돌아가기' : '설정 닫기'} onPress={close} style={styles.close}>
            <Text style={styles.closeText}>{fieldOpen ? '뒤로' : '닫기'}</Text>
          </Pressable>
        </View>
        {records ? <FieldTestRecords connection={records.connection} /> : fieldOpen
          ? <FieldCapturePanel onOpenRecords={connection => setRecords({ connection })} /> : <ScrollView>
          <View style={styles.row}>
            <View style={styles.description}>
              <Text style={styles.label}>신호등·보행로 보기</Text>
              <Text style={styles.note}>선택 경로와 경로 주변 신호등은 항상 표시됩니다.</Text>
            </View>
            <Switch accessibilityLabel="일반 신호등과 보행로 표시" value={showMapDetails} onValueChange={onChangeMapDetails}
              trackColor={{ false: '#cbd5e1', true: '#7c3aed' }} />
          </View>
          {fieldCaptureSupported && <Pressable accessibilityRole="button" style={styles.fieldButton} onPress={() => setFieldOpen(true)}>
            <Text style={styles.label}>현장 촬영</Text>
            <Text style={styles.closeText}>열기</Text>
          </Pressable>}
          <View style={styles.counter}><ApiCallCounter /></View>
        </ScrollView>}
      </View>
    </KeyboardAvoidingView>
  </Modal>;
}
const styles = StyleSheet.create({
  backdrop: { flex: 1, backgroundColor: 'rgba(15,23,42,0.35)', justifyContent: 'flex-end' },
  sheet: { backgroundColor: 'white', borderTopLeftRadius: 24, borderTopRightRadius: 24, padding: 20, paddingBottom: 40, maxHeight: '80%' },
  archiveSheet: { height: '92%', maxHeight: '92%', paddingBottom: 28 },
  header: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: 12 },
  title: { fontSize: 22, fontWeight: '700', color: '#0f172a' },
  close: { minHeight: 44, minWidth: 44, alignItems: 'center', justifyContent: 'center' },
  closeText: { color: '#6d28d9', fontWeight: '600', fontSize: 14 },
  row: { flexDirection: 'row', gap: 12, alignItems: 'center', paddingVertical: 16 },
  description: { flex: 1 },
  label: { fontSize: 16, fontWeight: '600', color: '#0f172a' },
  note: { fontSize: 12, color: '#64748b', marginTop: 6, lineHeight: 18 },
  fieldButton: { minHeight: 48, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingVertical: 12 },
  counter: { borderTopWidth: 1, borderColor: '#e2e8f0', paddingTop: 18, marginTop: 4 },
});
