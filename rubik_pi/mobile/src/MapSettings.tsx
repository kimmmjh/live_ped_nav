import React, { useEffect, useState } from 'react';
import {
  Animated, Easing, KeyboardAvoidingView, Modal, Platform, Pressable, ScrollView, StyleSheet, Switch, Text, View, useWindowDimensions,
} from 'react-native';
import { ApiCallCounter } from './ApiCallCounter';
import { FieldCapturePanel } from './FieldCapturePanel';
import { FieldTestRecords } from './FieldTestRecords';
import { fieldCaptureSupported, type BoardConnection } from './fieldCapture';
import { ActionButton } from './ActionButton';
import { color, radius, type, ui } from './uiTheme';

export function MapSettings({ showMapDetails, onChangeMapDetails, onClose }: {
  showMapDetails: boolean;
  onChangeMapDetails: (value: boolean) => void;
  onClose: () => void;
}) {
  const [fieldOpen, setFieldOpen] = useState(false);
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
  return <Modal transparent animationType="none" onRequestClose={close}>
    <KeyboardAvoidingView style={styles.backdrop} behavior={fieldOpen && Platform.OS === 'ios' ? 'padding' : undefined}>
      <Pressable style={StyleSheet.absoluteFill} accessibilityRole="button" accessibilityLabel="설정 닫기" onPress={dismiss} />
      <Animated.View style={[styles.sheet, records && styles.archiveSheet, { transform: [{ translateY: offset }] }]}
        accessibilityViewIsModal>
        <View style={styles.header}>
          <Text accessibilityRole="header" style={styles.title}>{records ? '촬영 보관함' : fieldOpen ? '현장 촬영' : '설정'}</Text>
          <ActionButton variant="ghost" label={fieldOpen ? '뒤로' : '닫기'}
            accessibilityLabel={records ? '현장 촬영으로 돌아가기' : fieldOpen ? '설정으로 돌아가기' : '설정 닫기'} onPress={close} />
        </View>
        {records ? <FieldTestRecords connection={records.connection} /> : fieldOpen
          ? <FieldCapturePanel onOpenRecords={connection => setRecords({ connection })} /> : <ScrollView contentContainerStyle={styles.content}>
          <View style={styles.row}>
            <View style={styles.description}>
              <Text style={styles.label}>신호등·보행로 보기</Text>
              <Text style={styles.note}>경로 주변 신호등은 항상 표시돼요.</Text>
            </View>
            <Switch accessibilityLabel="일반 신호등과 보행로 표시" value={showMapDetails} onValueChange={onChangeMapDetails}
              trackColor={{ false: color.switchOff, true: color.accent }} thumbColor={color.surface} />
          </View>
          {fieldCaptureSupported && <Pressable accessibilityRole="button"
            style={({ pressed }) => [styles.fieldButton, pressed && ui.pressed]} onPress={() => setFieldOpen(true)}>
            <Text style={styles.label}>현장 촬영</Text>
            <Text style={styles.closeText}>열기</Text>
          </Pressable>}
          <View style={styles.counter}><ApiCallCounter /></View>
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
  fieldButton: { ...ui.card, minHeight: 48, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8, padding: 14 },
  counter: { ...ui.card, padding: 14 },
});
