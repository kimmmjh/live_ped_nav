import React, { useEffect, useRef, useState } from 'react';
import { ActivityIndicator, FlatList, Pressable, StyleSheet, Text, View } from 'react-native';
import { FieldTestSessionView } from './FieldTestSessionView';
import { getFieldTestSessions, type BoardConnection, type FieldTestSession, type FieldTestSessionPage } from './fieldCapture';
import { getSavedFieldTestSessions } from './fieldTestStorage';
import { ActionButton } from './ActionButton';
import { color, radius, type, ui } from './uiTheme';

type Source = 'normal' | 'test' | 'phone';
const sourceLabels = { normal: '일반 촬영', test: '테스트 촬영', phone: '휴대폰 저장' };
const sessionTime = new Intl.DateTimeFormat('ko-KR', { dateStyle: 'medium', timeStyle: 'short' });
const endTime = new Intl.DateTimeFormat('ko-KR', { timeStyle: 'medium' });

export function FieldTestRecords({ connection }: { connection: BoardConnection | null }) {
  const [source, setSource] = useState<Source>(connection ? 'normal' : 'phone');
  const [session, setSession] = useState<FieldTestSession | null>(null);
  const [updated, setUpdated] = useState(0);
  return <View style={styles.screen}>
    {session ? <FieldTestSessionView session={session} connection={source === 'phone' ? null : connection}
      onBack={() => { setSession(null); setUpdated(value => value + 1); }} /> : <>
      <View style={styles.tabs}>
        {(['normal', 'test', 'phone'] as const).map(value =>
          <Pressable key={value} accessibilityRole="tab" accessibilityState={{ selected: value === source }}
            style={({ pressed }) => [styles.tab, source === value && styles.tabActive, pressed && ui.pressed]} onPress={() => setSource(value)}>
            <Text style={[styles.tabText, source === value && styles.activeText]}>{sourceLabels[value]}</Text>
          </Pressable>)}
      </View>
      <SessionList key={`${source}/${updated}`} source={source} connection={connection} onOpen={setSession} />
    </>}
  </View>;
}

function SessionList({ source, connection, onOpen }: {
  source: Source; connection: BoardConnection | null; onOpen: (session: FieldTestSession) => void;
}) {
  const [sessions, setSessions] = useState<FieldTestSession[]>([]);
  const [next, setNext] = useState<number | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const busy = useRef(false);

  const load = React.useCallback(async (before: number | null) => {
    if (busy.current) return;
    busy.current = true;
    setLoading(true);
    setError(null);
    try {
      const page: FieldTestSessionPage = source === 'phone' ? await getSavedFieldTestSessions(before)
        : connection ? await getFieldTestSessions(connection, before, source) : { sessions: [], next_before: null };
      setSessions(previous => before === null ? page.sessions : [...previous, ...page.sessions]);
      setNext(page.next_before);
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : '저장한 세션을 불러오지 못했습니다.');
    } finally {
      busy.current = false;
      setLoading(false);
    }
  }, [source, connection]);

  useEffect(() => {
    const scheduled = setTimeout(() => void load(null), 0);
    return () => clearTimeout(scheduled);
  }, [load]);

  return <FlatList style={styles.screen} data={sessions} keyExtractor={item => item.session_id}
    refreshing={loading && sessions.length > 0 && next === null} onRefresh={() => void load(null)}
    renderItem={({ item }) => <Pressable accessibilityRole="button" onPress={() => onOpen(item)}
      style={({ pressed }) => [styles.session, pressed && ui.pressed]}>
      <View style={styles.info}>
        <Text style={styles.date}>{sessionTime.format(item.first_captured_at_ms)}</Text>
        <Text style={styles.note}>~{endTime.format(item.last_captured_at_ms)} · {item.board_id}
          {source === 'phone' ? ` · ${sourceLabels[item.capture_kind ?? 'test']}` : ''}</Text>
      </View>
      <View style={styles.counts}>
        <Text style={styles.count}>{item.photo_count}장</Text>
        <Text style={styles.note}>위치 {item.located_count}장</Text>
      </View>
    </Pressable>}
    ListEmptyComponent={loading || error ? undefined : <Text style={styles.empty}>
      {source === 'phone' ? '휴대폰에 저장한 촬영 세션이 없어요.'
        : connection ? `보드에 저장된 ${sourceLabels[source]}이 없어요.` : '현장 촬영 화면에서 보드를 연결해 주세요.'}
    </Text>}
    ListFooterComponent={<View style={styles.footer}>
      {error && <Text accessibilityRole="alert" style={styles.error}>{error}</Text>}
      {loading ? <ActivityIndicator color={color.accent} /> : (connection || source === 'phone') &&
        <ActionButton variant="secondary" label={error ? '다시 시도' : next === null ? '새로 고침' : '지난 세션 더 보기'}
          onPress={() => void load(error ? null : next)} />}
    </View>} />;
}

const styles = StyleSheet.create({
  screen: { flex: 1 },
  tabs: { flexDirection: 'row', gap: 2, marginBottom: 12, backgroundColor: color.tint, borderRadius: radius.control, padding: 2 },
  tab: { flex: 1, minHeight: 44, borderRadius: radius.control - 2, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 12 },
  tabActive: { ...ui.floating, backgroundColor: color.surface, elevation: 1 },
  tabText: { ...type.label, color: color.muted, textAlign: 'center' },
  activeText: { color: color.text, fontWeight: '600' },
  session: { ...ui.card, minHeight: 72, flexDirection: 'row', alignItems: 'center', gap: 12, padding: 12, marginBottom: 8 },
  info: { flex: 1, gap: 4 },
  counts: { alignItems: 'flex-end', gap: 4 },
  date: { ...type.label, ...type.number },
  note: type.note,
  count: { ...type.label, ...type.number, color: color.accent },
  empty: { ...type.body, ...ui.card, color: color.muted, padding: 16 },
  footer: { gap: 8, paddingVertical: 12 },
  error: ui.error,
});
