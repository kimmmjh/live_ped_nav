import React, { useEffect, useRef, useState } from 'react';
import { ActivityIndicator, FlatList, Pressable, StyleSheet, Text, View } from 'react-native';
import { FieldTestSessionView } from './FieldTestSessionView';
import { getFieldTestSessions, type BoardConnection, type FieldTestSession, type FieldTestSessionPage } from './fieldCapture';
import { getSavedFieldTestSessions } from './fieldTestStorage';

type Source = 'board' | 'phone';
const sourceLabels = { board: '보드 기록', phone: '휴대폰 저장' };
const sessionTime = new Intl.DateTimeFormat('ko-KR', { dateStyle: 'medium', timeStyle: 'short' });
const endTime = new Intl.DateTimeFormat('ko-KR', { timeStyle: 'medium' });

export function FieldTestRecords({ connection }: { connection: BoardConnection | null }) {
  const [source, setSource] = useState<Source>(connection ? 'board' : 'phone');
  const [session, setSession] = useState<FieldTestSession | null>(null);
  const [updated, setUpdated] = useState(0);
  return <View style={styles.screen}>
    {session ? <FieldTestSessionView session={session} connection={source === 'board' ? connection : null}
      onBack={() => { setSession(null); setUpdated(value => value + 1); }} /> : <>
      <View style={styles.tabs}>
        {(['board', 'phone'] as const).map(value =>
          <Pressable key={value} accessibilityRole="tab" accessibilityState={{ selected: value === source }}
            style={[styles.tab, source === value && styles.tabActive]} onPress={() => setSource(value)}>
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
        : connection ? await getFieldTestSessions(connection, before) : { sessions: [], next_before: null };
      setSessions(previous => before === null ? page.sessions : [...previous, ...page.sessions]);
      setNext(page.next_before);
    } catch (failure) {
      setError(source === 'board' && failure instanceof Error ? failure.message : '저장한 세션을 불러오지 못했습니다.');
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
      style={({ pressed }) => [styles.session, pressed && styles.pressed]}>
      <View style={styles.info}>
        <Text style={styles.date}>{sessionTime.format(item.first_captured_at_ms)}</Text>
        <Text style={styles.note}>마지막 촬영 {endTime.format(item.last_captured_at_ms)} · {item.board_id}</Text>
      </View>
      <View style={styles.counts}>
        <Text style={styles.count}>{item.photo_count}장</Text>
        <Text style={styles.note}>위치 {item.located_count}장</Text>
      </View>
    </Pressable>}
    ListEmptyComponent={loading || error ? undefined : <Text style={styles.empty}>
      {source === 'phone' ? '휴대폰에 저장한 촬영 세션이 없습니다.'
        : connection ? '보드에 저장된 테스트 촬영이 없습니다.' : '현장 촬영 화면에서 보드를 연결해 주세요.'}
    </Text>}
    ListFooterComponent={<View style={styles.footer}>
      {error && <Text accessibilityRole="alert" style={styles.error}>{error}</Text>}
      {loading ? <ActivityIndicator color="#1d4f63" /> : (connection || source === 'phone') &&
        <Pressable accessibilityRole="button" style={styles.button}
          onPress={() => void load(error ? null : next)}>
          <Text style={styles.buttonText}>{error ? '다시 시도' : next === null ? '새로 고침' : '지난 세션 더 보기'}</Text>
        </Pressable>}
    </View>} />;
}

const styles = StyleSheet.create({
  screen: { flex: 1 },
  tabs: { flexDirection: 'row', gap: 8, marginBottom: 8 },
  tab: { flex: 1, minHeight: 44, borderRadius: 8, backgroundColor: '#f0f6f8', alignItems: 'center', justifyContent: 'center' },
  tabActive: { backgroundColor: '#1d4f63' },
  tabText: { color: '#183f50', fontSize: 14, fontWeight: '700' },
  activeText: { color: '#fff' },
  session: { minHeight: 72, flexDirection: 'row', alignItems: 'center', gap: 12, paddingHorizontal: 3, paddingVertical: 12,
    borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: '#bdccd4' },
  pressed: { backgroundColor: '#f0f6f8' },
  info: { flex: 1, gap: 4 },
  counts: { alignItems: 'flex-end', gap: 4 },
  date: { color: '#152938', fontSize: 16, fontWeight: '700' },
  note: { color: '#425863', fontSize: 13, lineHeight: 18 },
  count: { color: '#1d4f63', fontSize: 16, fontWeight: '700', fontVariant: ['tabular-nums'] },
  empty: { color: '#425863', fontSize: 14, lineHeight: 21, paddingVertical: 20 },
  footer: { gap: 8, paddingVertical: 12 },
  button: { minHeight: 44, justifyContent: 'center', alignItems: 'center', borderRadius: 8, backgroundColor: '#f0f6f8' },
  buttonText: { color: '#183f50', fontSize: 14, fontWeight: '700' },
  error: { color: '#9b352e', fontSize: 14, lineHeight: 21 },
});
