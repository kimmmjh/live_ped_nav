import {
  NaverMapArrowheadPathOverlay, NaverMapMarkerOverlay, NaverMapPolylineOverlay, NaverMapView, type NaverMapViewRef,
} from '@mj-studio/react-native-naver-map';
import { useSQLiteContext } from 'expo-sqlite';
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { ActivityIndicator, FlatList, Image, Pressable, ScrollView, StyleSheet, Text, View, type GestureResponderEvent } from 'react-native';
import {
  getFieldTestPhoto, getFieldTestSessionRecords, type BoardConnection, type FieldTestPhoto, type FieldTestRecord, type FieldTestSession,
} from './fieldCapture';
import { getSavedFieldTestPhoto, getSavedFieldTestSessionRecords, saveFieldTestPhoto } from './fieldTestStorage';
import { ActionButton } from './ActionButton';
import { modelDateText } from './phoneModel';
import { StatusTag } from './StatusTag';
import { color, mapCaption, radius, type, ui } from './uiTheme';
import {
  aggregateLinkUpdates, aheadOf, headingText, linkChange, linkCountsText, linkUpdateText, matchSessionWalkways, minLinkJudgments,
  metersBetween, searchRadiusM, walkwayShortText, type LinkUpdate, type WalkwayMatch,
} from './walkwayMatch';

const verdicts = { passable: '원활', blocked: '불가', hold: '보류' };
const outcomes = { passable: 'positive', blocked: 'danger', hold: 'warning' } as const;
// Naver's built-in pin colors; the legend uses the matching theme colors.
const pinSymbols = { passable: 'green', hold: 'yellow', blocked: 'red', none: 'gray' } as const;
const legend = [
  { label: '원활', color: color.success }, { label: '보류', color: color.warningBadge },
  { label: '불가', color: color.error }, { label: '판정 없음', color: color.disabled },
];
const lineLegend = [
  { label: '원활 갱신', color: color.success }, { label: '불가 갱신', color: color.error },
  { label: '미반영', color: color.walkway },
];
// A location with several photos shows its most severe verdict.
const severity = { passable: 0, none: 1, hold: 2, blocked: 3 };
type PinVerdict = keyof typeof pinSymbols;
const fullTime = new Intl.DateTimeFormat('ko-KR', { dateStyle: 'medium', timeStyle: 'medium' });
const clock = new Intl.DateTimeFormat('ko-KR', { timeStyle: 'medium' });
const emptyRecords: FieldTestRecord[] = [];
const emptyMatches = new Map<string, WalkwayMatch>();
type TimelineItem = { record: FieldTestRecord; number: number };
type CapturePoint = {
  latitude: number;
  longitude: number;
  items: TimelineItem[];
};
type PhotoFilter = { title: string; items: TimelineItem[]; point?: CapturePoint };
type VerdictFilter = 'all' | PinVerdict;
type Gap = { previous: number | null; next: number | null };

function formatSessionTimestamp(timestamp: number) {
  const date = new Date(timestamp);
  const twoDigits = (value: number) => String(value).padStart(2, '0');
  return `${twoDigits(date.getFullYear() % 100)}${twoDigits(date.getMonth() + 1)}${twoDigits(date.getDate())} ${twoDigits(date.getHours())}:${twoDigits(date.getMinutes())}`;
}

const verdictChips: { value: VerdictFilter; label: string; color?: string }[] = [
  { value: 'all', label: '전체' },
  { value: 'passable', label: '원활', color: color.success },
  { value: 'blocked', label: '불가', color: color.error },
  { value: 'hold', label: '보류', color: color.warningBadge },
  { value: 'none', label: '미판정', color: color.disabled },
];

// Share of the session; one decimal below 10% so a single photo does not read as 0%.
function share(count: number, total: number) {
  const value = total ? count * 100 / total : 0;
  return `${value > 0 && value < 10 ? value.toFixed(1) : Math.round(value)}%`;
}

function meters(value: number | null) {
  return value === null ? '—' : value >= 1000 ? `${(value / 1000).toFixed(2)}km` : `${value.toFixed(1)}m`;
}

function gapText(gap: Gap | undefined) {
  return gap ? `이전 ${meters(gap.previous)} · 다음 ${meters(gap.next)}` : null;
}

function cameraText(camera: NonNullable<FieldTestRecord['camera']>) {
  if (camera.mode === 'vehicle') {
    return [`차량 모드 · 노출 ${camera.exposure_ms ?? '?'}ms · 게인 ${camera.gain ?? '?'}`,
      camera.lower_luma === null ? null : `직전 하단 밝기 ${Math.round(camera.lower_luma)}`].filter(Boolean).join(' · ');
  }
  const level = ((camera.brightness ?? 128) - 128) / 16;
  return [level > 0 ? `밝기 보정 +${level}단계` : '밝기 보정 없음',
    camera.backlight_compensation ? '역광 보정 켬' : null,
    camera.lower_luma === null ? null : `직전 하단 밝기 ${Math.round(camera.lower_luma)}`].filter(Boolean).join(' · ');
}

function lineColor(link: LinkUpdate | undefined) {
  const change = link && linkChange(link);
  return change === 'passable' ? color.success : change === 'blocked' ? color.error : color.walkway;
}

// Why a matched link leaves the map unchanged.
function keepReason(link: LinkUpdate) {
  if (link.total < minLinkJudgments) return `판정 ${link.total}회 (${minLinkJudgments}회 미만)`;
  return link.majority === 'hold' ? '보류 과반 · 유지' : '과반 없음';
}

function pinVerdict(record: FieldTestRecord): PinVerdict {
  return record.decision?.verdict ?? 'none';
}

function groupVerdict(items: TimelineItem[]): PinVerdict {
  return items.map(item => pinVerdict(item.record)).reduce((worst, value) => severity[value] > severity[worst] ? value : worst);
}

function decisionText(record: FieldTestRecord) {
  return record.decision ? verdicts[record.decision.verdict]
    : record.decision_status === 'model_unconfigured' ? '모델 미설정' : '판독 오류';
}

const holdReasons: Record<string, string> = {
  unassessable: '1차에서 평가 불가로 판정',
  stage1_low_confidence: '1차 확률이 기준 미만',
  stage2_low_confidence: '2차 확률이 기준 미만',
};

// Board scores are the softmax probability of the chosen label; older boards omit them.
function withScore(label: string, score: number | undefined) {
  return typeof score === 'number' && Number.isFinite(score) ? `${label} · 확률 ${(score * 100).toFixed(1)}%` : label;
}

function percent(score: number | undefined) {
  return typeof score === 'number' && Number.isFinite(score) ? `${(score * 100).toFixed(1)}%` : null;
}

// Each stage's label and probability on one line, for the timeline rows.
function scoreLine(record: FieldTestRecord) {
  const decision = record.decision;
  if (!decision) return null;
  const parts = [`1차 ${decision.stage1 === 'assessable' ? '가능' : '보류'} ${percent(decision.stage1_score) ?? ''}`.trim()];
  if (decision.stage2) parts.push(`2차 ${verdicts[decision.stage2]} ${percent(decision.stage2_score) ?? ''}`.trim());
  return parts.join(' · ');
}

function walkwayFact(match: WalkwayMatch | undefined) {
  if (!match || match.status === 'no_heading') return '진행 방향을 알 수 없어 매칭하지 않았어요.';
  if (match.status === 'none') return `오른쪽 ${searchRadiusM}m 안에 보도가 없어요(횡단보도 제외).`;
  return `${match.distanceM.toFixed(1)}m · 보행 링크 ${match.roadId}`;
}

// Board processing time per frame, also as the frame rate it allows.
function processingText(record: FieldTestRecord) {
  const ms = record.processing_ms;
  if (ms === undefined || ms === null) return '측정 기록 없음';
  if (ms <= 0) return `${ms.toFixed(1)}ms`;
  const fps = 1000 / ms;
  return `${ms.toFixed(1)}ms · ${fps.toFixed(fps < 10 ? 2 : 1)}fps`;
}

export function FieldTestSessionView({ session, connection, onBack }: {
  session: FieldTestSession; connection: BoardConnection | null; onBack: () => void;
}) {
  const [records, setRecords] = useState<FieldTestRecord[] | null>(null);
  const [revision, setRevision] = useState(0);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [filter, setFilter] = useState<PhotoFilter | null>(null);
  const [tab, setTab] = useState<'photos' | 'links'>('photos');
  const [verdictFilter, setVerdictFilter] = useState<VerdictFilter>('all');
  const [selected, setSelected] = useState<TimelineItem | null>(null);
  const [savedCount, setSavedCount] = useState<number | null>(null);
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const transfer = useRef<AbortController | null>(null);
  const map = useRef<NaverMapViewRef>(null);
  const db = useSQLiteContext();
  const [matches, setMatches] = useState<Map<string, WalkwayMatch> | null>(null);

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

  useEffect(() => {
    if (!records) return;
    let active = true;
    matchSessionWalkways(db, records).then(result => { if (active) setMatches(result); }).catch(error => {
      console.error('[walkway-match]', error);
      if (active) setMatches(emptyMatches);
    });
    return () => { active = false; };
  }, [db, records]);

  // Session result per matched link; updated links first, otherwise in capture order.
  const links = useMemo(() => {
    const list = records && matches ? aggregateLinkUpdates(records, matches) : [];
    return [...list.filter(link => linkChange(link)), ...list.filter(link => !linkChange(link))];
  }, [records, matches]);
  const linkByRecord = useMemo(() => new Map(links.flatMap(link => link.recordIds.map(id => [id, link] as const))), [links]);
  const changed = links.filter(link => linkChange(link));
  const linkSummary = `링크 ${links.length}개 · 원활 갱신 ${changed.filter(link => link.majority === 'passable').length} · `
    + `불가 갱신 ${changed.filter(link => link.majority === 'blocked').length} · 미반영 ${links.length - changed.length}`;

  const items = useMemo(() => (records ?? emptyRecords).map((record, index) => ({ record, number: index + 1 })), [records]);
  const counts = useMemo(() => {
    const result: Record<PinVerdict, number> = { passable: 0, blocked: 0, hold: 0, none: 0 };
    for (const item of items) result[pinVerdict(item.record)]++;
    return result;
  }, [items]);
  // Distance to the adjacent frames in capture order; null when either frame has no GPS.
  const gaps = useMemo(() => new Map(items.map((item, index) => {
    const here = item.record.location;
    const to = (other: TimelineItem | undefined) =>
      here && other?.record.location ? metersBetween(here, other.record.location) : null;
    return [item.record.id, { previous: to(items[index - 1]), next: to(items[index + 1]) }] as const;
  })), [items]);
  const shown = (list: TimelineItem[]) =>
    verdictFilter === 'all' ? list : list.filter(item => pinVerdict(item.record) === verdictFilter);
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
        const photo = await getFieldTestPhoto(connection, record.id, session.capture_kind);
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
    const visible = shown(value.items);
    if (visible.length === 1) setSelected(visible[0]);
    else setFilter({ title: `이 위치의 사진 ${visible.length}장`, items: value.items, point: value });
  }

  function openLink(link: LinkUpdate) {
    const ids = new Set(link.recordIds);
    setFilter({ title: `링크 ${link.roadId}의 사진 ${ids.size}장`, items: items.filter(item => ids.has(item.record.id)) });
    const lats = link.line.map(point => point.latitude);
    const lons = link.line.map(point => point.longitude);
    const pad = 0.0003;
    map.current?.animateRegionTo({
      latitude: Math.min(...lats) - pad, longitude: Math.min(...lons) - pad,
      latitudeDelta: Math.max(...lats) - Math.min(...lats) + 2 * pad, longitudeDelta: Math.max(...lons) - Math.min(...lons) + 2 * pad,
      duration: 250,
    });
  }

  // Previous/next follow the list the photo was opened from (all photos, one location or one link).
  const browsing = shown(filter?.items ?? items);
  const selectedIndex = selected ? browsing.findIndex(item => item.record.id === selected.record.id) : -1;
  const step = (offset: number) => {
    const next = browsing[selectedIndex + offset];
    if (next) setSelected(next);
  };

  const total = records?.length ?? session.photo_count;
  const hasCompletedCopy = total > 0 && savedCount === total;
  return <View style={styles.flex}>
    <View style={[styles.flex, selected && styles.hidden]}>
      <View style={styles.sessionHeader}>
        <ActionButton variant="secondary" label="목록" accessibilityLabel="세션 목록으로 돌아가기"
          style={styles.sessionAction} onPress={onBack} />
        <View style={styles.sessionHeading} accessible accessibilityRole="header"
          accessibilityLabel={`${fullTime.format(session.first_captured_at_ms)}, ${session.board_id}`}>
          <Text style={styles.sessionTimestamp} numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.8}>
            {formatSessionTimestamp(session.first_captured_at_ms)}
          </Text>
          <Text style={type.note} numberOfLines={1}>{session.board_id}</Text>
        </View>
        {connection ? <ActionButton label="저장" accessibilityLabel="세션 전체 저장" style={styles.sessionAction}
          disabled={!records?.length || saving || hasCompletedCopy} onPress={() => void saveSession()} />
          : <View style={styles.sessionAction} />}
      </View>
      {connection && (saving || hasCompletedCopy) && <Text style={[styles.note, styles.saveStatus]} accessibilityLiveRegion="polite">
        {hasCompletedCopy ? '휴대폰에 저장됨' : `저장 중 ${savedCount ?? 0}/${total}`}
      </Text>}
      {saveError && <Text style={styles.error} accessibilityRole="alert">{saveError} 다시 누르면 이어서 저장해요.</Text>}
      {links.length > 0 && <Text style={styles.note}>{linkSummary}</Text>}
      {records && records.length > 0 && <View style={styles.chips} accessibilityRole="tablist">
        {verdictChips.filter(chip => chip.value === 'all' || chip.value !== 'none' || counts.none > 0).map(chip => {
          const count = chip.value === 'all' ? items.length : counts[chip.value];
          const active = verdictFilter === chip.value;
          return <Pressable key={chip.value} accessibilityRole="tab" accessibilityState={{ selected: active }}
            accessibilityLabel={`${chip.label} ${count}장${chip.value === 'all' ? '' : `, ${share(count, items.length)}`}`}
            onPress={() => setVerdictFilter(chip.value)}
            style={({ pressed }) => [styles.chip, active && styles.chipActive, pressed && ui.pressed]}>
            <View style={styles.chipLabel}>
              {chip.color && <View style={[styles.legendDot, { backgroundColor: chip.color }]} />}
              <Text numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.75}
                style={[styles.chipText, active && styles.chipTextActive]}>{chip.label}</Text>
            </View>
            <Text numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.7}
              style={[styles.chipCount, active && styles.chipTextActive]}>
              {count}{chip.value === 'all' ? '장' : ` · ${share(count, items.length)}`}</Text>
          </Pressable>;
        })}
      </View>}
      {!records && (loadError ? <View style={styles.message}>
        <Text style={styles.error} accessibilityRole="alert">{loadError}</Text>
        <ActionButton variant="secondary" label="다시 시도" onPress={() => { setLoadError(null); setRevision(revision + 1); }} />
      </View> : <ActivityIndicator style={styles.message} color={color.accent} />)}
      {records && <>
        {points.length > 0 ? <View style={styles.mapPanel}>
          <NaverMapView ref={map} style={styles.flex} initialRegion={region}
            isRotateGesturesEnabled={false} isTiltGesturesEnabled={false} isShowLocationButton={false} isShowZoomControls={false}>
            {links.map(link => <NaverMapPolylineOverlay key={`walk-${link.roadId}`} coords={link.line}
              width={linkChange(link) ? 7 : 4} zIndex={linkChange(link) ? 2 : 1} color={lineColor(link)} />)}
            {track.length > 1 && <NaverMapPolylineOverlay coords={track} width={3} color={color.route} />}
            {items.map(({ record }) => {
              const match = matches?.get(record.id);
              return match?.status === 'matched' && record.location ? <NaverMapPolylineOverlay key={`link-${record.id}`}
                coords={[record.location, match.snapped]} width={2} color={color.muted} /> : null;
            })}
            {points.map(group => {
              const visible = shown(group.items);
              if (!visible.length) return null;
              const verdict = groupVerdict(visible);
              const marker = visible.length > 1 ? `${visible.length}장` : undefined;
              const focused = filter?.point === group;
              return <NaverMapMarkerOverlay key={group.items[0].record.id} latitude={group.latitude} longitude={group.longitude}
                width={focused ? 28 : 20} height={focused ? 38 : 27} zIndex={focused ? 10 : severity[verdict]}
                image={{ symbol: pinSymbols[verdict] }}
                caption={marker ? { ...mapCaption, text: marker, textSize: 11 } : undefined}
                isHideCollidedCaptions={true} onTap={() => openPoint(group)} />;
            })}
          </NaverMapView>
          <View style={styles.fitButton}><ActionButton variant="secondary" label="전체 위치"
            onPress={() => map.current?.animateRegionTo({ ...region, duration: 250 })} /></View>
          <Legend />
        </View> : <Text style={styles.message}>이 세션에는 지도에 표시할 GPS 기록이 없어요.</Text>}
        <View style={styles.timelineHeader}>
          {filter ? <Text accessibilityRole="header" style={styles.timelineTitle}>{filter.title}</Text>
            : <View style={styles.tabs} accessibilityRole="tablist">
              {(['photos', 'links'] as const).map(value => <Pressable key={value} accessibilityRole="tab"
                accessibilityState={{ selected: tab === value }} onPress={() => setTab(value)}
                style={({ pressed }) => [styles.tab, tab === value && styles.tabActive, pressed && ui.pressed]}>
                <Text style={[styles.tabText, tab === value && styles.tabTextActive]}>
                  {value === 'photos' ? '촬영 순서' : `링크 갱신 ${links.length}`}</Text>
              </Pressable>)}
            </View>}
          {filter && <ActionButton variant="ghost" label="모든 사진" onPress={() => setFilter(null)} />}
        </View>
        {!filter && tab === 'links' ? <FlatList style={styles.flex} data={links} keyExtractor={link => String(link.roadId)}
          ListHeaderComponent={<Text style={styles.listNote}>
            {minLinkJudgments}회 이상 판정된 링크만 50% 초과 판정으로 갱신해요.</Text>}
          ListEmptyComponent={<Text style={styles.note}>{matches ? '매칭된 보도 없음' : '보도 매칭 중'}</Text>}
          renderItem={({ item: link }) => <Pressable accessibilityRole="button"
            style={({ pressed }) => [styles.timelineRow, pressed && ui.pressed]} onPress={() => openLink(link)}>
            <View style={[styles.swatch, { backgroundColor: lineColor(link) }]} />
            <View style={styles.rowBody}>
              <Text style={styles.value}>링크 {link.roadId}</Text>
              <Text style={styles.score}>{linkCountsText(link)}</Text>
              <Text style={styles.note}>사진 {link.recordIds.length}장{linkChange(link) ? '' : ` · ${keepReason(link)}`}</Text>
            </View>
            <View style={styles.outcome}><StatusTag label={linkChange(link) ? `${verdicts[linkChange(link)!]}로 갱신` : '반영 안 함'}
              tone={linkChange(link) ? outcomes[linkChange(link)!] : undefined} /></View>
          </Pressable>} />
        : <FlatList style={styles.flex} data={browsing} keyExtractor={item => item.record.id}
          ListEmptyComponent={<Text style={styles.note}>{verdictFilter === 'all' ? '촬영 기록이 없어요.' : '해당 판정의 사진이 없어요.'}</Text>}
          renderItem={({ item }) => <Pressable accessibilityRole="button"
            style={({ pressed }) => [styles.timelineRow, pressed && ui.pressed]} onPress={() => setSelected(item)}>
            <Text style={styles.number}>{item.number}</Text>
            <View style={styles.rowBody}>
              <Text style={styles.value}>{clock.format(item.record.captured_at_ms)}</Text>
              {item.record.decision && <Text style={styles.score}>{scoreLine(item.record)}</Text>}
              <Text style={styles.note}>{item.record.location
                ? [gapText(gaps.get(item.record.id)), walkwayShortText(matches?.get(item.record.id))].filter(Boolean).join(' · ')
                : '위치 없음'}</Text>
              <Text style={styles.note}>{processingText(item.record)}</Text>
            </View>
            <View style={styles.outcome}><StatusTag label={decisionText(item.record)}
              tone={item.record.decision ? outcomes[item.record.decision.verdict] : undefined} /></View>
          </Pressable>} />}
      </>}
    </View>
    {selected && <PhotoDetail key={selected.record.id} item={selected} connection={connection} match={matches?.get(selected.record.id)}
      link={linkByRecord.get(selected.record.id)} gap={gaps.get(selected.record.id)} matching={!matches} onBack={() => setSelected(null)}
      position={selectedIndex >= 0 ? { index: selectedIndex, count: browsing.length } : null}
      onPrevious={selectedIndex > 0 ? () => step(-1) : undefined}
      onNext={selectedIndex >= 0 && selectedIndex < browsing.length - 1 ? () => step(1) : undefined} />}
  </View>;
}

function Legend() {
  return <View style={styles.legend} accessible
    accessibilityLabel="핀 색: 초록 원활, 노랑 보류, 빨강 불가, 회색 판정 없음. 보도 선: 초록 원활로 갱신, 빨강 불가로 갱신, 보라 반영 안 함">
    {/* Two fixed rows (pins, then walkway lines) so items never wrap unevenly. */}
    <View style={styles.legendRow}>
      {legend.map(entry => <View key={entry.label} style={styles.legendItem}>
        <View style={[styles.legendDot, { backgroundColor: entry.color }]} /><Text style={styles.legendText}>{entry.label}</Text>
      </View>)}
    </View>
    <View style={styles.legendRow}>
      {lineLegend.map(entry => <View key={entry.label} style={styles.legendItem}>
        <View style={[styles.legendLine, { backgroundColor: entry.color }]} /><Text style={styles.legendText}>{entry.label}</Text>
      </View>)}
    </View>
  </View>;
}

function MatchMap({ record, match, link }: { record: FieldTestRecord; match: WalkwayMatch | undefined; link: LinkUpdate | undefined }) {
  const fix = record.location;
  if (!fix) return null;
  const heading = match && match.status !== 'no_heading' ? match.heading : null;
  return <View style={styles.matchMap}>
    <NaverMapView style={styles.flex} initialRegion={{
      latitude: fix.latitude - 0.00035, longitude: fix.longitude - 0.00045, latitudeDelta: 0.0007, longitudeDelta: 0.0009,
    }} isRotateGesturesEnabled={false} isTiltGesturesEnabled={false} isShowLocationButton={false} isShowZoomControls={false}>
      {match?.status === 'matched' && <>
        <NaverMapPolylineOverlay coords={match.line} width={6} color={lineColor(link)} />
        <NaverMapPolylineOverlay coords={[fix, match.snapped]} width={2} color={color.muted} />
      </>}
      {heading && <NaverMapArrowheadPathOverlay coords={[fix, aheadOf(fix, heading, 14)]} width={4} color={color.route}
        headSizeRatio={2.5} />}
      <NaverMapMarkerOverlay latitude={fix.latitude} longitude={fix.longitude} width={24} height={32}
        image={{ symbol: pinSymbols[pinVerdict(record)] }} zIndex={10} />
    </NaverMapView>
  </View>;
}

function PhotoDetail({ item, connection, match, link, gap, matching, onBack, position, onPrevious, onNext }: {
  item: TimelineItem; connection: BoardConnection | null; match: WalkwayMatch | undefined; link: LinkUpdate | undefined;
  gap: Gap | undefined;
  matching: boolean; onBack: () => void; position: { index: number; count: number } | null;
  onPrevious?: () => void; onNext?: () => void;
}) {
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
        const result = cached ?? (connection ? await getFieldTestPhoto(connection, record.id, record.capture_kind) : null);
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
  }, [connection, record.id, record.capture_kind, revision]);

  // A horizontal swipe on the photo moves to the neighboring capture. Raw touch events are used because
  // the surrounding vertical ScrollView keeps the responder for drags.
  const touchStart = useRef<{ x: number; y: number } | null>(null);
  function swipeStart(event: GestureResponderEvent) {
    touchStart.current = { x: event.nativeEvent.pageX, y: event.nativeEvent.pageY };
  }
  function swipeEnd(event: GestureResponderEvent) {
    const start = touchStart.current;
    touchStart.current = null;
    if (!start) return;
    const dx = event.nativeEvent.pageX - start.x;
    const dy = event.nativeEvent.pageY - start.y;
    if (Math.abs(dx) < 60 || Math.abs(dx) < Math.abs(dy) * 2) return;
    if (dx < 0) onNext?.();
    else onPrevious?.();
  }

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
    <View style={styles.header}><ActionButton variant="secondary" label="세션 지도로 돌아가기" onPress={onBack} /></View>
    <View style={styles.pager}>
      <ActionButton variant="secondary" label="‹ 이전" accessibilityLabel="이전 사진" disabled={!onPrevious} onPress={() => onPrevious?.()} />
      <View style={styles.pagerTitle}>
        <Text style={styles.title} accessibilityRole="header">{number}번째 사진</Text>
        {position && <Text style={styles.note}>{position.index + 1} / {position.count}</Text>}
      </View>
      <ActionButton variant="secondary" label="다음 ›" accessibilityLabel="다음 사진" disabled={!onNext} onPress={() => onNext?.()} />
    </View>
    <View onTouchStart={swipeStart} onTouchEnd={swipeEnd} onTouchCancel={() => { touchStart.current = null; }}>
      {loading && <View style={[styles.photo, styles.photoLoading]}><ActivityIndicator color={color.surface} /></View>}
      {photo && <Image accessibilityLabel={`${number}번째 보드 촬영 사진`} style={styles.photo} resizeMode="contain" fadeDuration={0}
        source={{ uri: `data:image/jpeg;base64,${photo.jpeg_base64}` }} onError={() => setError('사진을 표시할 수 없습니다.')} />}
    </View>
    <Fact label="촬영 시각" value={fullTime.format(record.captured_at_ms)} />
    <Fact label="최종 판정" value={decisionText(record)} />
    <Fact label="보드 처리 시간" value={processingText(record)} />
    {record.decision && <>
      <Fact label="1차 판정" value={withScore(record.decision.stage1 === 'assessable' ? '평가 가능' : '보류', record.decision.stage1_score)} />
      {record.decision.stage2 && <Fact label="2차 판정" value={withScore(verdicts[record.decision.stage2], record.decision.stage2_score)} />}
      {record.decision.reason && <Fact label="보류 사유" value={holdReasons[record.decision.reason] ?? record.decision.reason} />}
      <Fact label="모델 버전" value={modelDateText(record.decision.model_version)} />
    </>}
    <Fact label="휴대폰 GPS" value={record.location
      ? `${record.location.latitude.toFixed(6)}, ${record.location.longitude.toFixed(6)} · 오차 반경 ${Math.round(record.location.accuracy_m)}m`
      : '촬영 시점에 유효한 위치 없음'} />
    {record.location && <Fact label="GPS 측정 시각" value={fullTime.format(record.location.timestamp_ms)} />}
    {record.location && gap && <Fact label="앞뒤 사진과의 거리" value={`이전 사진 ${meters(gap.previous)} · 다음 사진 ${meters(gap.next)}`} />}
    {record.camera && <Fact label="카메라 노출" value={cameraText(record.camera)} />}
    {record.location && <>
      <Fact label="진행 방향" value={matching ? '확인 중' : match && match.status !== 'no_heading' ? headingText(match.heading) : '알 수 없음'} />
      <Fact label="오른쪽 가장 가까운 보도" value={matching ? '확인 중' : walkwayFact(match)} />
      {link && <Fact label="이 링크의 세션 결과" value={`${linkUpdateText(link)}\n${linkCountsText(link)}`} />}
      <MatchMap key={record.id} record={record} match={match} link={link} />
      <Text style={styles.note}>파란 화살표: 진행 방향 · 회색 선: 보도까지 거리 · 보도 색: 세션 결과(초록 원활, 빨강 불가, 보라 미반영)</Text>
    </>}
    {error && <Text style={styles.error} accessibilityRole="alert">{error}</Text>}
    {error && !photo && connection && <ActionButton variant="secondary" label="사진 다시 불러오기" onPress={() => { setError(null); setLoading(true); setRevision(revision + 1); }} />}
    {photo && connection && <ActionButton label={saved ? '휴대폰에 저장됨' : saving ? '저장 중' : '이 사진만 저장'}
      disabled={saved || saving} onPress={() => void save()} />}
  </ScrollView>;
}

function Fact({ label, value }: { label: string; value: string }) {
  return <View style={styles.fact}><Text style={styles.note}>{label}</Text><Text style={styles.value}>{value}</Text></View>;
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  hidden: { display: 'none' },
  header: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8, marginBottom: 8 },
  sessionHeader: { flexDirection: 'row', alignItems: 'center', gap: 12, marginBottom: 8 },
  sessionAction: { width: 64 },
  sessionHeading: { flex: 1, minWidth: 0, alignItems: 'center' },
  sessionTimestamp: { ...type.title, ...type.number, alignSelf: 'stretch', textAlign: 'center', fontSize: 17, lineHeight: 22 },
  title: { ...type.title, ...type.number },
  saveStatus: { textAlign: 'right', marginBottom: 8 },
  note: type.note,
  value: { ...type.label, ...type.number },
  mapPanel: { ...ui.card, position: 'relative', flex: 1, minHeight: 150, overflow: 'hidden' },
  fitButton: { position: 'absolute', top: 8, right: 8 },
  timelineHeader: { minHeight: 44, flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', gap: 6, marginTop: 5 },
  timelineTitle: { ...type.label, flexShrink: 1 },
  timelineRow: { ...ui.card, minHeight: 54, flexDirection: 'row', alignItems: 'center', gap: 8, padding: 8, marginBottom: 6 },
  number: { ...type.label, ...type.number, color: color.accent, backgroundColor: color.tint, borderRadius: radius.control,
    overflow: 'hidden', minWidth: 34, padding: 4, textAlign: 'center' },
  rowBody: { flex: 1 },
  chips: { flexDirection: 'row', gap: 6, marginBottom: 8 },
  chip: { flex: 1, minWidth: 0, minHeight: 48, alignItems: 'center', justifyContent: 'center', gap: 1, paddingHorizontal: 4,
    paddingVertical: 5, borderRadius: radius.control, borderWidth: 1, borderColor: color.controlBorder, backgroundColor: color.surface },
  chipLabel: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 4, maxWidth: '100%' },
  chipCount: { ...type.note, ...type.number, color: color.text, fontSize: 12, lineHeight: 16, maxWidth: '100%' },
  chipActive: { borderColor: color.accentFill, backgroundColor: color.accentFill },
  chipText: { ...type.label, fontSize: 13, lineHeight: 18, flexShrink: 1 },
  chipTextActive: { color: color.onAccent },
  score: { ...type.note, ...type.number, color: color.text },
  legend: { position: 'absolute', left: 8, bottom: 8, gap: 2, paddingHorizontal: 8, paddingVertical: 4,
    borderRadius: radius.control, backgroundColor: '#ffffffe6' },
  legendRow: { flexDirection: 'row', columnGap: 10 },
  legendItem: { flexDirection: 'row', alignItems: 'center', gap: 4 },
  legendDot: { width: 10, height: 10, borderRadius: 5 },
  legendLine: { width: 14, height: 4, borderRadius: 2 },
  tabs: { flex: 1, flexDirection: 'row', gap: 2, backgroundColor: color.tint, borderRadius: radius.control, padding: 2 },
  tab: { flex: 1, minHeight: 40, borderRadius: radius.control - 2, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 8 },
  tabActive: { ...ui.floating, backgroundColor: color.surface, elevation: 1 },
  tabText: { ...type.label, color: color.muted, textAlign: 'center' },
  tabTextActive: { color: color.text },
  listNote: { ...type.note, marginBottom: 6 },
  swatch: { width: 6, alignSelf: 'stretch', borderRadius: 3 },
  legendText: { ...type.note, color: color.text, fontSize: 11 },
  matchMap: { ...ui.card, height: 220, overflow: 'hidden' },
  outcome: { maxWidth: '38%', flexShrink: 1 },
  message: { ...type.note, marginVertical: 12, gap: 8 },
  detail: { gap: 10, paddingBottom: 12 },
  photo: { width: '100%', aspectRatio: 16 / 9, backgroundColor: color.text, borderRadius: radius.card },
  photoLoading: { alignItems: 'center', justifyContent: 'center' },
  pager: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8 },
  pagerTitle: { flex: 1, alignItems: 'center' },
  fact: { ...ui.card, gap: 2, padding: 10 },
  error: ui.error,
});
