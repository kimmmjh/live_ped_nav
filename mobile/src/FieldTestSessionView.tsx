import { NaverMapMarkerOverlay, NaverMapPolylineOverlay, NaverMapView, type NaverMapViewRef } from '@mj-studio/react-native-naver-map';
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { ActivityIndicator, FlatList, Image, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import {
  getFieldTestPhoto, getFieldTestSessionRecords, type BoardConnection, type FieldTestPhoto, type FieldTestRecord, type FieldTestSession,
} from './fieldCapture';
import { getSavedFieldTestPhoto, getSavedFieldTestSessionRecords, saveFieldTestPhoto } from './fieldTestStorage';

const verdicts = { passable: '원활', blocked: '불가', hold: '보류' };
const outcomes = { passable: '#166344', blocked: '#9b352e', hold: '#775710' };
const fullTime = new Intl.DateTimeFormat('ko-KR', { dateStyle: 'medium', timeStyle: 'medium' });
const clock = new Intl.DateTimeFormat('ko-KR', { timeStyle: 'medium' });
const emptyRecords: FieldTestRecord[] = [];
type TimelineItem = { record: FieldTestRecord; number: number };
type CapturePoint = {
  latitude: number;
  longitude: number;
  items: TimelineItem[];
};

function decisionText(record: FieldTestRecord) {
  return record.decision ? verdicts[record.decision.verdict]
    : record.decision_status === 'model_unconfigured' ? '모델 미설정' : '판독 오류';
}

function processingText(record: FieldTestRecord) {
  const ms = record.processing_ms;
  if (ms === undefined || ms === null) return '측정 기록 없음';
  return ms >= 1000 ? `${(ms / 1000).toFixed(2)}초` : `${ms.toFixed(1)}ms`;
}

export function FieldTestSessionView({ session, connection, onBack }: {
  session: FieldTestSession; connection: BoardConnection | null; onBack: () => void;
}) {
  const [records, setRecords] = useState<FieldTestRecord[] | null>(null);
  const [revision, setRevision] = useState(0);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [point, setPoint] = useState<CapturePoint | null>(null);
  const [selected, setSelected] = useState<TimelineItem | null>(null);
  const [savedCount, setSavedCount] = useState<number | null>(null);
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const transfer = useRef<AbortController | null>(null);
  const map = useRef<NaverMapViewRef>(null);

  useEffect(() => {
    const controller = new AbortController();
    const pending = connection ? getFieldTestSessionRecords(connection, session, controller.signal)
      : getSavedFieldTestSessionRecords(session.session_id);
    pending.then(list => {
      if (!controller.signal.aborted) setRecords(list.sort((a, b) => a.captured_at_ms - b.captured_at_ms));
    }).catch(failure => {
      if (!controller.signal.aborted) setLoadError(connection && failure instanceof Error ? failure.message : '세션 기록을 불러오지 못했습니다.');
    });
    return () => controller.abort();
  }, [connection, revision, session]);

  useEffect(() => () => transfer.current?.abort(), []);

  const items = useMemo(() => (records ?? emptyRecords).map((record, index) => ({ record, number: index + 1 })), [records]);
  const { points, track, region } = useMemo(() => {
    const byCoord = new Map<string, CapturePoint>();
    const track: { latitude: number; longitude: number }[] = [];
    let south = 90;
    let north = -90;
    let west = 180;
    let east = -180;
    for (const item of items) {
      const fix = item.record.location;
      if (!fix) continue;
      const { latitude, longitude } = fix;
      const key = `${latitude}/${longitude}`;
      const group = byCoord.get(key);
      if (group) group.items.push(item);
      else byCoord.set(key, { latitude, longitude, items: [item] });
      const last = track[track.length - 1];
      if (last?.latitude !== latitude || last.longitude !== longitude) track.push({ latitude, longitude });
      south = Math.min(south, latitude);
      north = Math.max(north, latitude);
      west = Math.min(west, longitude);
      east = Math.max(east, longitude);
    }
    const latPadding = Math.max((north - south) * 0.15, 0.0004);
    const lonPadding = Math.max((east - west) * 0.15, 0.0004);
    return {
      points: [...byCoord.values()],
      track,
      region: {
        latitude: south - latPadding, longitude: west - lonPadding,
        latitudeDelta: north - south + 2 * latPadding, longitudeDelta: east - west + 2 * lonPadding,
      },
    };
  }, [items]);

  async function saveSession() {
    if (!connection || !records?.length || transfer.current) return;
    const controller = new AbortController();
    transfer.current = controller;
    setSaving(true);
    setSaveError(null);
    try {
      const saved = new Set((await getSavedFieldTestSessionRecords(session.session_id)).map(record => record.id));
      let done = records.filter(record => saved.has(record.id)).length;
      if (!controller.signal.aborted) setSavedCount(done);
      for (const record of records) {
        if (controller.signal.aborted) return;
        if (saved.has(record.id)) continue;
        const photo = await getFieldTestPhoto(connection, record.id);
        if (controller.signal.aborted) return;
        await saveFieldTestPhoto(photo);
        if (!controller.signal.aborted) setSavedCount(++done);
      }
    } catch (error) {
      if (!controller.signal.aborted) {
        setSaveError(error instanceof Error ? `저장을 중단했습니다. ${error.message}` : '저장을 중단했습니다. 다시 시도해 주세요.');
      }
    } finally {
      transfer.current = null;
      if (!controller.signal.aborted) setSaving(false);
    }
  }

  function openPoint(value: CapturePoint) {
    if (value.items.length === 1) setSelected(value.items[0]);
    else setPoint(value);
  }

  const total = records?.length ?? session.photo_count;
  const hasCompletedCopy = total > 0 && savedCount === total;
  return <View style={styles.flex}>
    <View style={[styles.flex, selected && styles.hidden]}>
      <View style={styles.header}>
        <Action label="세션 목록" onPress={onBack} />
        <Text style={styles.note}>{session.board_id}</Text>
      </View>
      <Text style={styles.title} accessibilityRole="header">{fullTime.format(session.first_captured_at_ms)}</Text>
      <View style={styles.meta}>
        <Text style={styles.note}>사진 {total}장 · 위치 {session.located_count}장</Text>
        {connection && <Action disabled={!records?.length || saving || hasCompletedCopy}
          label={hasCompletedCopy ? '휴대폰에 저장됨' : saving ? `저장 중 ${savedCount ?? 0}/${total}` : '세션 전체 저장'}
          onPress={() => void saveSession()} />}
      </View>
      {saveError && <Text style={styles.error} accessibilityRole="alert">{saveError} 다시 누르면 이어서 저장합니다.</Text>}
      {!records && (loadError ? <View style={styles.message}>
        <Text style={styles.error} accessibilityRole="alert">{loadError}</Text>
        <Action label="다시 시도" onPress={() => { setLoadError(null); setRevision(revision + 1); }} />
      </View> : <ActivityIndicator style={styles.message} color="#1d4f63" />)}
      {records && <>
        {points.length > 0 ? <View style={styles.mapPanel}>
          <NaverMapView ref={map} style={styles.flex} initialRegion={region}
            isRotateGesturesEnabled={false} isTiltGesturesEnabled={false} isShowLocationButton={false} isShowZoomControls={false}>
            {track.length > 1 && <NaverMapPolylineOverlay coords={track} width={4} color="#256a7e" />}
            {points.map(group => {
              const multiple = group.items.length > 1;
              const marker = multiple ? `${group.items.length}장` : undefined;
              return <NaverMapMarkerOverlay key={group.items[0].record.id} latitude={group.latitude} longitude={group.longitude}
                width={20} height={27} image={{ symbol: point === group ? 'red' : 'blue' }}
                caption={marker ? { text: marker, textSize: 11 } : undefined}
                isHideCollidedCaptions={true} onTap={() => openPoint(group)} />;
            })}
          </NaverMapView>
          <View style={styles.fitButton}><Action label="전체 위치"
            onPress={() => map.current?.animateRegionTo({ ...region, duration: 250 })} /></View>
        </View> : <Text style={styles.message}>이 세션에 지도에 표시할 GPS 기록이 없습니다.</Text>}
        <View style={styles.timelineHeader}>
          <Text accessibilityRole="header" style={styles.timelineTitle}>{point ? `이 위치의 사진 ${point.items.length}장` : '촬영 순서'}</Text>
          {point && <Action label="모든 사진" onPress={() => setPoint(null)} />}
        </View>
        <FlatList style={styles.flex} data={point?.items ?? items} keyExtractor={item => item.record.id}
          ListEmptyComponent={<Text style={styles.note}>촬영 기록이 없습니다.</Text>}
          renderItem={({ item }) => <Pressable accessibilityRole="button"
            style={({ pressed }) => [styles.timelineRow, pressed && styles.pressed]} onPress={() => setSelected(item)}>
            <Text style={styles.number}>{item.number}</Text>
            <View style={styles.rowBody}>
              <Text style={styles.value}>{clock.format(item.record.captured_at_ms)}</Text>
              <Text style={styles.note}>{processingText(item.record)}{item.record.location ? '' : ' · 위치 없음'}</Text>
            </View>
            <Text style={[styles.outcome, item.record.decision && { color: outcomes[item.record.decision.verdict] }]}>
              {decisionText(item.record)}
            </Text>
          </Pressable>} />
      </>}
    </View>
    {selected && <PhotoDetail item={selected} connection={connection} onBack={() => setSelected(null)} />}
  </View>;
}

function PhotoDetail({ item, connection, onBack }: { item: TimelineItem; connection: BoardConnection | null; onBack: () => void }) {
  const { record, number } = item;
  const [photo, setPhoto] = useState<FieldTestPhoto | null>(null);
  const [loading, setLoading] = useState(true);
  const [saved, setSaved] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [revision, setRevision] = useState(0);

  useEffect(() => {
    let mounted = true;
    async function load() {
      try {
        const cached = await getSavedFieldTestPhoto(record.id).catch(() => null);
        const result = cached ?? (connection ? await getFieldTestPhoto(connection, record.id) : null);
        if (!mounted) return;
        setSaved(Boolean(cached));
        setPhoto(result);
        if (!result) setError('휴대폰에 저장된 사진을 찾을 수 없습니다.');
      } catch (failure) {
        if (mounted) setError(failure instanceof Error ? failure.message : '사진을 불러오지 못했습니다.');
      } finally {
        if (mounted) setLoading(false);
      }
    }
    void load();
    return () => { mounted = false; };
  }, [connection, record.id, revision]);

  async function save() {
    if (!photo || saving) return;
    setSaving(true);
    setError(null);
    try {
      await saveFieldTestPhoto(photo);
      setSaved(true);
    } catch {
      setError('휴대폰에 저장하지 못했습니다. 저장 공간을 확인하고 다시 시도해 주세요.');
    } finally {
      setSaving(false);
    }
  }

  return <ScrollView style={styles.flex} contentContainerStyle={styles.detail}>
    <View style={styles.header}><Action label="세션 지도로 돌아가기" onPress={onBack} /></View>
    <Text style={styles.title} accessibilityRole="header">{number}번째 사진</Text>
    {loading && <ActivityIndicator color="#1d4f63" />}
    {photo && <Image accessibilityLabel={`${number}번째 보드 촬영 사진`} style={styles.photo} resizeMode="contain"
      source={{ uri: `data:image/jpeg;base64,${photo.jpeg_base64}` }} onError={() => setError('사진을 표시할 수 없습니다.')} />}
    <Fact label="촬영 시각" value={fullTime.format(record.captured_at_ms)} />
    <Fact label="최종 판정" value={decisionText(record)} />
    <Fact label="보드 처리 시간" value={processingText(record)} />
    {record.decision && <>
      <Fact label="1차 판정" value={record.decision.stage1 === 'assessable' ? '평가 가능' : '보류'} />
      {record.decision.stage2 && <Fact label="2차 판정" value={verdicts[record.decision.stage2]} />}
      <Fact label="모델 버전" value={record.decision.model_version} />
    </>}
    <Fact label="휴대폰 GPS" value={record.location
      ? `${record.location.latitude.toFixed(6)}, ${record.location.longitude.toFixed(6)} · 오차 반경 ${Math.round(record.location.accuracy_m)}m`
      : '촬영 시점에 유효한 위치 없음'} />
    {record.location && <Fact label="GPS 측정 시각" value={fullTime.format(record.location.timestamp_ms)} />}
    {error && <Text style={styles.error} accessibilityRole="alert">{error}</Text>}
    {error && !photo && connection && <Action label="사진 다시 불러오기" onPress={() => { setError(null); setLoading(true); setRevision(revision + 1); }} />}
    {photo && connection && <Action label={saved ? '휴대폰에 저장됨' : saving ? '저장 중' : '이 사진만 저장'}
      disabled={saved || saving} onPress={() => void save()} />}
  </ScrollView>;
}

function Fact({ label, value }: { label: string; value: string }) {
  return <View style={styles.fact}><Text style={styles.note}>{label}</Text><Text style={styles.value}>{value}</Text></View>;
}

function Action({ label, onPress, disabled }: { label: string; onPress: () => void; disabled?: boolean }) {
  return <Pressable accessibilityRole="button" accessibilityState={{ disabled: !!disabled }} disabled={disabled}
    style={({ pressed }) => [styles.button, (pressed || disabled) && styles.dimmed]} onPress={onPress}>
    <Text style={styles.buttonText}>{label}</Text>
  </Pressable>;
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  hidden: { display: 'none' },
  header: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginBottom: 8 },
  title: { color: '#152938', fontSize: 19, fontWeight: '700', lineHeight: 26 },
  meta: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: 6, marginBottom: 8 },
  note: { color: '#425863', fontSize: 13, lineHeight: 19 },
  value: { color: '#152938', fontSize: 15, fontWeight: '600', fontVariant: ['tabular-nums'] },
  mapPanel: { position: 'relative', flex: 1.2, minHeight: 162, overflow: 'hidden', borderRadius: 12, borderColor: '#bdccd4',
    borderWidth: StyleSheet.hairlineWidth, backgroundColor: '#f0f6f8' },
  fitButton: { position: 'absolute', top: 8, right: 8 },
  timelineHeader: { minHeight: 44, flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', gap: 6, marginTop: 5 },
  timelineTitle: { color: '#152938', fontSize: 16, fontWeight: '700' },
  timelineRow: { minHeight: 54, flexDirection: 'row', alignItems: 'center', gap: 10, paddingVertical: 7,
    borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: '#bdccd4' },
  pressed: { backgroundColor: '#f0f6f8' },
  number: { color: '#256a7e', fontSize: 14, fontWeight: '700', fontVariant: ['tabular-nums'], minWidth: 36, textAlign: 'center' },
  rowBody: { flex: 1 },
  outcome: { color: '#425863', fontSize: 14, fontWeight: '700' },
  message: { color: '#425863', fontSize: 14, lineHeight: 21, marginVertical: 12, gap: 8 },
  detail: { gap: 10, paddingBottom: 12 },
  photo: { width: '100%', aspectRatio: 16 / 9, backgroundColor: '#152938', borderRadius: 8 },
  fact: { gap: 2, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: '#bdccd4', paddingBottom: 7 },
  button: { minHeight: 44, justifyContent: 'center', alignItems: 'center', borderRadius: 8, backgroundColor: '#f0f6f8', paddingHorizontal: 10 },
  buttonText: { color: '#183f50', fontSize: 14, fontWeight: '700' },
  dimmed: { opacity: 0.65 },
  error: { color: '#9b352e', fontSize: 14, lineHeight: 21 },
});
