import { baseUrl, fetchSignalApi } from './signalApi';
import React, { useEffect, useEffectEvent, useRef, useState } from "react";
import { Alert, BackHandler, InputAccessoryView, Keyboard, KeyboardAvoidingView, Platform, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from "react-native";

import { currentLocationPlace } from "./currentLocation";
import { ActionButton } from "./ActionButton";
import { Icon, IconButton } from "./Icon";
import { forgetPlace, loadRecentPlaces, rememberPlace } from "./recentPlaces";
import { routeHistoryKey, type RouteHistoryEntry } from "./routeHistory";
import { color, radius, type, ui } from "./uiTheme";

export type Place = { name: string; address: string; latitude: number; longitude: number };
export type Endpoint = "origin" | "destination";
export const endpointName = { origin: "출발지", destination: "도착지" } as const;

// Expanded route planner opened from the "길 찾기" bar. Each endpoint row opens place search,
// recent places, "내 위치" or "지도에서 선택".
export function PlaceSearch({
  origin, destination, originPending, initialTarget, onSelect, onSwap, onClear, onClose, onPickOnMap,
  history, onClearHistory, onHistorySelect,
}: {
  history: RouteHistoryEntry[];
  onClearHistory: () => void;
  onHistorySelect: (entry: RouteHistoryEntry) => void;
  origin: Place | null; destination: Place | null;
  originPending: boolean; // the current location is being filled in as the origin
  initialTarget: Endpoint | null;
  onSelect: (target: Endpoint, place: Place) => void;
  onSwap: () => void;
  onClear: () => void;
  onClose: () => void;
  onPickOnMap: (target: Endpoint) => void;
}) {
  const [keyboardVisible, setKeyboardVisible] = useState(false);
  const [target, setTarget] = useState<Endpoint | null>(initialTarget);
  const [recent, setRecent] = useState(loadRecentPlaces);
  const [query, setQuery] = useState("");
  const [results, setResults] = useState<Place[]>([]);
  const [message, setMessage] = useState("");
  const [loading, setLoading] = useState(false);
  const input = useRef<React.ElementRef<typeof TextInput>>(null);
  const request = useRef<AbortController | null>(null);
  const generation = useRef(0);
  useEffect(() => () => { generation.current++; request.current?.abort(); }, []);

  useEffect(() => {
    if (Platform.OS !== "android") return;
    const show = Keyboard.addListener("keyboardDidShow", () => setKeyboardVisible(true));
    const hide = Keyboard.addListener("keyboardDidHide", () => setKeyboardVisible(false));
    return () => { show.remove(); hide.remove(); };
  }, []);


  const cancel = () => { generation.current++; request.current?.abort(); setLoading(false); };
  const open = (next: Endpoint | null) => {
    cancel(); setTarget(next); setQuery(""); setResults([]); setMessage("");
    if (!next) Keyboard.dismiss();
    else input.current?.focus();
  };
  const close = () => { cancel(); Keyboard.dismiss(); onClose(); };
  // Android back: leave the search step first, then close the planner.
  const backStep = useEffectEvent(() => { if (target) open(null); else close(); return true; });
  useEffect(() => {
    const subscription = BackHandler.addEventListener("hardwareBackPress", () => backStep());
    return () => subscription.remove();
  }, []);
  const chooseResult = (endpoint: Endpoint, place: Place) => { setRecent(rememberPlace(place)); choose(endpoint, place); };
  // After one endpoint is chosen, move on to the other if it is still empty; otherwise show the route.
  const choose = (endpoint: Endpoint, place: Place) => {
    onSelect(endpoint, place);
    const other: Endpoint = endpoint === "origin" ? "destination" : "origin";
    if (!(other === "origin" ? origin || originPending : destination)) open(other);
    else close();
  };
  const search = async () => {
    cancel();
    const text = query.trim();
    setResults([]);
    if (!text) { setMessage("장소 이름을 입력하세요."); return; }
    if (!baseUrl) { setMessage("검색 서버 주소가 설정되지 않았습니다."); return; }
    const current = generation.current;
    const controller = new AbortController(); request.current = controller;
    const timeout = setTimeout(() => controller.abort(), 15000);
    setLoading(true); setMessage(""); Keyboard.dismiss();
    try {
      const response = await fetchSignalApi(`/places/search?q=${encodeURIComponent(text)}`, { signal: controller.signal });
      const data = await response.json();
      if (current !== generation.current) return;
      if (!response.ok) { setMessage(data.error || "검색에 실패했습니다."); return; }
      if (!Array.isArray(data.places)) throw new Error("Invalid places");
      setResults(data.places);
      if (!data.places.length) setMessage("검색 결과가 없어요. 지역명과 함께 검색해 보세요.");
    } catch {
      if (current === generation.current) setMessage("검색 서버에 연결하지 못했습니다. 다시 검색하세요.");
    } finally {
      clearTimeout(timeout);
      if (current === generation.current) setLoading(false);
    }
  };
  const selectCurrentLocation = async () => {
    if (!target || loading) return;
    const endpoint = target;
    cancel();
    const current = generation.current;
    setLoading(true); setMessage(""); setResults([]); Keyboard.dismiss();
    try {
      const place = await currentLocationPlace();
      if (current !== generation.current) return;
      setLoading(false);
      choose(endpoint, place);
    } catch (error) {
      if (current === generation.current) setMessage(error instanceof Error ? error.message : "현재 위치를 불러오지 못했습니다.");
    } finally {
      if (current === generation.current) setLoading(false);
    }
  };
  const hasEndpoint = !!origin || !!destination;
  const confirm = <View style={styles.keyboardBar}>
    <ActionButton label="확인" accessibilityLabel="검색어 확인 후 검색" disabled={loading}
      onPress={() => void search()} variant="ghost" style={styles.confirm} />
  </View>;
  return <><View style={styles.panel}>
    <View style={styles.header}>
      <Text accessibilityRole="header" style={styles.title}>길 찾기</Text>
      {hasEndpoint && <IconButton name="refresh" label="출발지와 도착지 지우기" onPress={() => { open(null); onClear(); }} />}
      <IconButton name="close" label="길 찾기 닫기" onPress={close} />
    </View>
    <View style={styles.endpoints}>
      <View style={styles.endpointColumn}>
        <View pointerEvents="none" style={styles.connector} />
        {(["origin", "destination"] as const).map(key => {
          const place = key === "origin" ? origin : destination;
          return <Pressable key={key} accessibilityRole="button" accessibilityState={{ expanded: target === key }}
            accessibilityLabel={`${endpointName[key]} ${place ? place.name : "선택 안 됨"}, 눌러서 변경`}
            onPress={() => open(target === key ? null : key)}
            style={({ pressed }) => [styles.endpoint, pressed && ui.pressed]}>
            {key === "destination" && <View style={styles.endpointDivider} />}
            <View style={[styles.endpointDot, key === "destination" && styles.destinationDot]} />
            <Text style={styles.label}>{key === "origin" ? "출발" : "도착"}</Text>
            <Text numberOfLines={1} style={[styles.name, !place && styles.placeholder, target === key && styles.activeName]}>
              {place?.name || (key === "origin" && originPending ? "내 위치 확인 중…" : `${endpointName[key]} 선택`)}
            </Text>
          </Pressable>;
        })}
      </View>
      <Pressable accessibilityRole="button" accessibilityLabel="출발지와 도착지 바꾸기"
        disabled={!hasEndpoint} onPress={() => { open(null); onSwap(); }}
        style={({ pressed }) => [styles.swap, pressed && ui.pressed, !hasEndpoint && styles.disabled]}>
        <Icon name="swap-vert" size={24} color={hasEndpoint ? color.accent : color.disabled} />
      </Pressable>
    </View>
    {target && <>
      <View style={[styles.row, styles.query]}>
        <TextInput key={target} ref={input} autoFocus style={styles.input} value={query} maxLength={100}
          placeholder={`${endpointName[target]} 검색 (예: 신촌역)`}
          placeholderTextColor={color.muted} selectionColor={color.accent}
          inputAccessoryViewID={Platform.OS === "ios" ? "place-search-confirm" : undefined}
          accessibilityLabel={`${endpointName[target]} 검색어`} returnKeyType="search" onSubmitEditing={() => void search()}
          onChangeText={text => { cancel(); setQuery(text); setResults([]); setMessage(""); }} />
        <ActionButton label={loading ? "검색 중" : "검색"} onPress={() => void search()} disabled={loading} />
      </View>
      <View style={[styles.row, styles.shortcuts]}>
        <Pressable accessibilityRole="button" accessibilityLabel={`${endpointName[target]}를 내 위치로 설정`}
          disabled={loading} onPress={() => void selectCurrentLocation()}
          style={({ pressed }) => [styles.shortcut, pressed && ui.pressed, loading && styles.disabled]}>
          <Icon name="my-location" size={18} color={color.accent} />
          <Text style={styles.shortcutText}>내 위치</Text>
        </Pressable>
        <Pressable accessibilityRole="button" accessibilityLabel={`지도에서 ${endpointName[target]} 선택`}
          disabled={loading} onPress={() => { const endpoint = target; open(null); onPickOnMap(endpoint); }}
          style={({ pressed }) => [styles.shortcut, pressed && ui.pressed, loading && styles.disabled]}>
          <Icon name="place" size={18} color={color.accent} />
          <Text style={styles.shortcutText}>지도에서 선택</Text>
        </Pressable>
      </View>
      {!!message && <Text style={styles.message}>{message}</Text>}
      <ScrollView style={styles.results} keyboardShouldPersistTaps="handled">
        {results.map((place, index) => <Pressable key={index} accessibilityRole="button"
          style={({ pressed }) => [styles.result, styles.iconRow, pressed && ui.pressed]}
          onPress={() => chooseResult(target, place)}>
          <Icon name="place" size={20} color={color.muted} />
          <View style={styles.resultText}><Text style={styles.name}>{place.name}</Text><Text style={styles.address}>{place.address}</Text></View>
        </Pressable>)}
        {!results.length && !query.trim() && !loading && history.length > 0 && <>
          <View style={styles.historyHeader}>
            <Text style={styles.sectionTitle}>최근 경로</Text>
            <ActionButton variant="ghost" label="기록 삭제" accessibilityLabel="최근 경로 기록 모두 삭제"
              onPress={() => Alert.alert('최근 경로 기록 삭제', '저장된 경로 기록을 모두 삭제할까요?', [
                { text: '취소', style: 'cancel' },
                { text: '삭제', style: 'destructive', onPress: onClearHistory },
              ])} />
          </View>
          {history.map(entry => <Pressable key={routeHistoryKey(entry)} accessibilityRole="button"
            accessibilityLabel={entry.origin.name + '에서 ' + entry.destination.name + '까지 경로 검색'}
            onPress={() => { Keyboard.dismiss(); onHistorySelect(entry); }}
            style={({ pressed }) => [styles.result, styles.iconRow, pressed && ui.pressed]}>
            <Icon name="history" size={20} color={color.muted} />
            <Text numberOfLines={2} style={styles.name}>{entry.origin.name} → {entry.destination.name}</Text>
          </Pressable>)}
        </>}
        {!results.length && !query.trim() && !loading && recent.length > 0 && <>
          <Text style={styles.sectionTitle}>최근 장소</Text>
          {recent.map(place => <View key={`${place.name}:${place.latitude}:${place.longitude}`} style={styles.recentRow}>
            <View style={styles.recentIcon}><Icon name="place" size={20} color={color.muted} /></View>
            <Pressable accessibilityRole="button" accessibilityLabel={`최근 장소 ${place.name}을 ${endpointName[target]}로 설정`}
              style={({ pressed }) => [styles.recentPlace, pressed && ui.pressed]} onPress={() => chooseResult(target, place)}>
              <Text numberOfLines={1} style={styles.name}>{place.name}</Text>
              <Text numberOfLines={1} style={styles.address}>{place.address}</Text>
            </Pressable>
            <Pressable accessibilityRole="button" accessibilityLabel={`최근 장소 ${place.name} 지우기`}
              style={({ pressed }) => [styles.recentRemove, pressed && ui.pressed]} onPress={() => setRecent(forgetPlace(place))}>
              <Icon name="close" size={18} color={color.muted} />
            </Pressable>
          </View>)}
        </>}
      </ScrollView>
    </>}
  </View>
    {Platform.OS === "ios" && <InputAccessoryView nativeID="place-search-confirm">{confirm}</InputAccessoryView>}
    {Platform.OS === "android" && <KeyboardAvoidingView pointerEvents="box-none" behavior="height" style={StyleSheet.absoluteFill}>
      {target && keyboardVisible && <View style={styles.androidBar}>{confirm}</View>}
    </KeyboardAvoidingView>}
  </>;
}
const styles = StyleSheet.create({
  panel: { ...ui.card, ...ui.floating, position: "absolute", top: 56, left: 12, right: 12, padding: 12, borderRadius: radius.sheet },
  header: { flexDirection: "row", alignItems: "center", gap: 4, marginBottom: 6 },
  title: { ...type.title, flex: 1, paddingLeft: 4 },
  headerButton: { paddingHorizontal: 10 },
  endpoints: { flexDirection: "row", gap: 8, alignItems: "center" },
  endpointColumn: { flex: 1, minWidth: 0, borderRadius: radius.control, backgroundColor: color.canvas, overflow: "hidden" },
  // Vertical line between the origin and destination dots.
  connector: { position: "absolute", left: 16, top: 30, bottom: 30, width: 2, borderRadius: 1, backgroundColor: color.controlBorder },
  endpoint: { minHeight: 48, flexDirection: "row", alignItems: "center", gap: 8, paddingHorizontal: 12 },
  // Starts at the label so the dots and the connector stay uninterrupted.
  endpointDivider: { position: "absolute", top: 0, left: 30, right: 0, height: StyleSheet.hairlineWidth, backgroundColor: color.controlBorder },
  activeName: { color: color.accent },
  endpointDot: { width: 10, height: 10, borderRadius: 5, backgroundColor: color.success },
  destinationDot: { backgroundColor: color.error },
  label: { ...type.note, fontWeight: "500", width: 28 },
  name: { ...type.label, fontWeight: "600", flex: 1 },
  placeholder: { color: color.muted, fontWeight: "400" },
  swap: { width: 44, height: 44, borderRadius: 22, alignItems: "center", justifyContent: "center" },
  swapIcon: { fontSize: 22, color: color.accent },
  disabledIcon: { color: color.disabled },
  disabled: { opacity: 0.55 },
  row: { flexDirection: "row", gap: 8, alignItems: "center" },
  query: { marginTop: 10 },
  input: { ...ui.input, minWidth: 0, flex: 1, backgroundColor: color.canvas, borderColor: color.canvas },
  shortcuts: { marginTop: 8 },
  shortcut: { flex: 1, minHeight: 44, flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 8,
    paddingVertical: 8, paddingHorizontal: 12, borderRadius: radius.pill, borderWidth: 1, borderColor: color.controlBorder },
  shortcutText: { ...type.label, color: color.text },
  sectionTitle: { ...type.note, fontWeight: "500", marginTop: 10, marginBottom: 2, paddingHorizontal: 8 },
  recentRow: { flexDirection: "row", alignItems: "center", borderBottomWidth: StyleSheet.hairlineWidth, borderColor: color.border },
  historyHeader: { flexDirection: "row", alignItems: "center", justifyContent: "space-between" },
  recentPlace: { flex: 1, minWidth: 0, minHeight: 48, paddingVertical: 8, paddingHorizontal: 8, borderRadius: radius.control },
  recentRemove: { width: 44, height: 44, alignItems: "center", justifyContent: "center", borderRadius: radius.control },
  recentRemoveText: { fontSize: 20, color: color.muted },
  keyboardBar: { backgroundColor: color.canvas, borderTopWidth: 1, borderColor: color.border, alignItems: "flex-end", paddingHorizontal: 12 },
  confirm: { minWidth: 64 },
  androidBar: { position: "absolute", bottom: 0, left: 0, right: 0 },
  results: { maxHeight: 210 },
  result: { minHeight: 48, paddingVertical: 10, paddingHorizontal: 8, borderBottomWidth: StyleSheet.hairlineWidth, borderColor: color.border },
  iconRow: { flexDirection: "row", alignItems: "center", gap: 12 },
  resultText: { flex: 1, minWidth: 0 },
  recentIcon: { paddingLeft: 8 },
  address: { ...type.note, marginTop: 2 },
  message: { ...type.note, marginTop: 8, padding: 8, backgroundColor: color.canvas, borderRadius: radius.control },
});
