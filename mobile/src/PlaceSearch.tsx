import React, { useEffect, useRef, useState } from "react";
import { InputAccessoryView, Keyboard, KeyboardAvoidingView, Platform, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from "react-native";

import { currentLocationPlace } from "./currentLocation";
import { ActionButton } from "./ActionButton";
import { color, radius, type, ui } from "./uiTheme";

export type Place = { name: string; address: string; latitude: number; longitude: number };
export type Endpoint = "origin" | "destination";
const baseUrl = process.env.EXPO_PUBLIC_SIGNAL_API_URL?.replace(/\/$/, "");

export function PlaceSearch({ origin, destination, onSelect, onSwap, onSearchOpen }: {
  origin: Place | null; destination: Place | null;
  onSelect: (target: Endpoint, place: Place) => void;
  onSwap: () => void;
  onSearchOpen: (open: boolean) => void;
}) {
  const [keyboardVisible, setKeyboardVisible] = useState(false);
  const [target, setTarget] = useState<Endpoint | null>(null);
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
    onSearchOpen(next !== null);
    cancel(); setTarget(next); setQuery(""); setResults([]); setMessage("");
    if (!next) Keyboard.dismiss();
    else input.current?.focus();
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
      const response = await fetch(`${baseUrl}/places/search?q=${encodeURIComponent(text)}`, { signal: controller.signal });
      const data = await response.json();
      if (current !== generation.current) return;
      if (!response.ok) { setMessage(data.error || "검색에 실패했습니다."); return; }
      if (!Array.isArray(data.places)) throw new Error("Invalid places");
      setResults(data.places);
      if (!data.places.length) setMessage("검색 결과가 없습니다. 지역명과 함께 검색해 보세요.");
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
      onSelect(endpoint, place); open(null);
    } catch (error) {
      if (current === generation.current) setMessage(error instanceof Error ? error.message : "현재 위치를 불러오지 못했습니다.");
    } finally {
      if (current === generation.current) setLoading(false);
    }
  };
  const confirm = <View style={styles.keyboardBar}>
    <ActionButton label="확인" accessibilityLabel="검색어 확인 후 검색" disabled={loading}
      onPress={() => void search()} variant="ghost" style={styles.confirm} />
  </View>;
  return <><View style={styles.panel}>
    <View style={styles.row}>
      {(["origin", "destination"] as const).map(key => <React.Fragment key={key}><Pressable
        accessibilityRole="button" accessibilityState={{ expanded: target === key }} onPress={() => open(key)}
        style={({ pressed }) => [styles.endpoint, target === key && styles.active, pressed && ui.pressed]}>
        <View style={styles.endpointLabel}>
          <View style={[styles.endpointDot, key === "destination" && styles.destinationDot]} />
          <Text style={styles.label}>{key === "origin" ? "출발" : "도착"}</Text>
        </View>
        <Text numberOfLines={1} style={styles.name}>{(key === "origin" ? origin : destination)?.name || "장소 선택"}</Text>
      </Pressable>
      {key === "origin" && <Pressable accessibilityRole="button" accessibilityLabel="출발지와 도착지 바꾸기"
        disabled={!origin && !destination} onPress={() => { open(null); onSwap(); }}
        style={({ pressed }) => [styles.swap, pressed && ui.pressed, !origin && !destination && styles.disabled]}>
        <Text style={[styles.swapIcon, !origin && !destination && styles.disabledIcon]}>⇄</Text>
      </Pressable>}
      </React.Fragment>)}
    </View>
    {target && <>
      <View style={[styles.row, styles.query]}>
        <TextInput key={target} ref={input} autoFocus style={styles.input} value={query} maxLength={100} placeholder="예: 신촌역, 연희동 카페"
          placeholderTextColor={color.muted} selectionColor={color.accent}
          inputAccessoryViewID={Platform.OS === "ios" ? "place-search-confirm" : undefined}
          accessibilityLabel="장소 검색어" returnKeyType="search" onSubmitEditing={() => void search()}
          onChangeText={text => { cancel(); setQuery(text); setResults([]); setMessage(""); }} />
        <ActionButton label={loading ? "검색 중" : "검색"} onPress={() => void search()} disabled={loading} />
        <ActionButton label="닫기" variant="ghost" onPress={() => open(null)} style={styles.close} />
      </View>
      <Pressable accessibilityRole="button" accessibilityLabel={`${target === "origin" ? "출발지" : "도착지"}를 내 위치로 설정`}
        disabled={loading} onPress={() => void selectCurrentLocation()}
        style={({ pressed }) => [styles.currentLocation, pressed && ui.pressed, loading && styles.disabled]}>
        <Text style={styles.currentLocationText}>◎ 내 위치</Text>
      </Pressable>
      {!!message && <Text style={styles.message}>{message}</Text>}
      <ScrollView style={styles.results} keyboardShouldPersistTaps="handled">
        {results.map((place, index) => <Pressable key={index} accessibilityRole="button"
          style={({ pressed }) => [styles.result, pressed && ui.pressed]}
          onPress={() => { onSelect(target, place); open(null); }}>
          <Text style={styles.name}>{place.name}</Text><Text style={styles.address}>{place.address}</Text>
        </Pressable>)}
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
  currentLocation: { minHeight: 44, justifyContent: "center", paddingVertical: 8, paddingHorizontal: 12, marginTop: 8,
    borderRadius: radius.control, backgroundColor: color.tint },
  currentLocationText: { ...type.label, color: color.accent },
  keyboardBar: { backgroundColor: color.canvas, borderTopWidth: 1, borderColor: color.border, alignItems: "flex-end", paddingHorizontal: 12 },
  confirm: { minWidth: 64 },
  androidBar: { position: "absolute", bottom: 0, left: 0, right: 0 },
  panel: { ...ui.card, ...ui.floating, position: "absolute", top: 126, left: 12, right: 12, padding: 10 },
  row: { flexDirection: "row", gap: 8, alignItems: "center" },
  endpoint: { flex: 1, minWidth: 0, minHeight: 60, justifyContent: "center", padding: 8,
    backgroundColor: color.canvas, borderWidth: 1, borderColor: color.border, borderRadius: radius.control },
  endpointLabel: { flexDirection: "row", alignItems: "center", gap: 6 },
  endpointDot: { width: 7, height: 7, borderRadius: 4, backgroundColor: color.accent },
  destinationDot: { backgroundColor: color.danger },
  swap: { minWidth: 44, minHeight: 44, borderRadius: radius.control, backgroundColor: color.tint, alignItems: "center", justifyContent: "center" },
  swapIcon: { fontSize: 24, color: color.accent },
  disabledIcon: { color: color.disabled },
  disabled: { opacity: 0.55 },
  active: { borderColor: color.accent, backgroundColor: color.tint },
  label: { ...type.note, fontWeight: "500" },
  name: { ...type.label, fontWeight: "600" },
  query: { marginTop: 10 },
  input: { ...ui.input, minWidth: 0, flex: 1, borderColor: color.accent },
  close: { paddingHorizontal: 8 },
  results: { maxHeight: 210 },
  result: { minHeight: 48, paddingVertical: 10, paddingHorizontal: 8, borderBottomWidth: StyleSheet.hairlineWidth, borderColor: color.border },
  address: { ...type.note, marginTop: 2 },
  message: { ...type.note, marginTop: 8, padding: 8, backgroundColor: color.canvas, borderRadius: radius.control },
});
