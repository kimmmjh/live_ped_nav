import React, { useEffect, useRef, useState } from "react";
import { InputAccessoryView, Keyboard, KeyboardAvoidingView, Platform, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from "react-native";

import { routeHistoryKey, type RouteHistoryEntry } from "./routeHistory";
import { currentLocationPlace } from "./currentLocation";

export type Place = { name: string; address: string; latitude: number; longitude: number };
export type Endpoint = "origin" | "destination";
const baseUrl = process.env.EXPO_PUBLIC_SIGNAL_API_URL?.replace(/\/$/, "");

export function PlaceSearch({ origin, destination, onSelect, onSwap, onSearchOpen, history, onHistorySelect, onClearHistory }: {
  origin: Place | null; destination: Place | null;
  onSelect: (target: Endpoint, place: Place) => void;
  onSwap: () => void;
  history: RouteHistoryEntry[];
  onClearHistory: () => void;
  onHistorySelect: (entry: RouteHistoryEntry) => void;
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
    <Pressable accessibilityRole="button" accessibilityLabel="검색어 확인 후 검색" disabled={loading}
      onPress={() => void search()} style={styles.confirm}>
      <Text style={styles.confirmText}>확인</Text>
    </Pressable>
  </View>;
  return <><View style={styles.panel}>
    <View style={styles.row}>
      {(["origin", "destination"] as const).map(key => <React.Fragment key={key}><Pressable
        accessibilityRole="button" onPress={() => open(key)} style={[styles.endpoint, target === key && styles.active]}>
        <Text style={styles.label}>{key === "origin" ? "출발" : "도착"}</Text>
        <Text numberOfLines={1} style={styles.name}>{(key === "origin" ? origin : destination)?.name || "장소 선택"}</Text>
      </Pressable>
      {key === "origin" && <Pressable accessibilityRole="button" accessibilityLabel="출발지와 도착지 바꾸기"
        disabled={!origin && !destination} onPress={() => { open(null); onSwap(); }}
        style={[styles.swap, !origin && !destination && styles.disabled]}>
        <Text style={styles.swapIcon}>⇄</Text>
      </Pressable>}
      </React.Fragment>)}
    </View>
    {target && <>
      <View style={styles.row}>
        <TextInput key={target} ref={input} autoFocus style={styles.input} value={query} maxLength={100} placeholder="예: 신촌역, 연희동 카페"
          inputAccessoryViewID={Platform.OS === "ios" ? "place-search-confirm" : undefined}
          accessibilityLabel="장소 검색어" returnKeyType="search" onSubmitEditing={() => void search()}
          onChangeText={text => { cancel(); setQuery(text); setResults([]); setMessage(""); }} />
        <Pressable accessibilityRole="button" onPress={() => void search()} disabled={loading} style={styles.button}>
          <Text>{loading ? "검색 중" : "검색"}</Text>
        </Pressable>
      </View>
      <Pressable accessibilityRole="button" accessibilityLabel={`${target === "origin" ? "출발지" : "도착지"}를 내 위치로 설정`}
        disabled={loading} onPress={() => void selectCurrentLocation()} style={[styles.currentLocation, loading && styles.disabled]}>
        <Text style={styles.currentLocationText}>◎ 내 위치</Text>
      </Pressable>
    {target && !query.trim() && history.length > 0 && <View style={styles.history}>
      <View style={styles.historyHeader}>
        <Text style={styles.label}>최근 경로</Text>
        <Pressable accessibilityRole="button" accessibilityLabel="최근 경로 기록 모두 삭제"
          onPress={onClearHistory} style={styles.clearHistory}>
          <Text style={styles.clearHistoryText}>기록 삭제</Text>
        </Pressable>
      </View>
      <ScrollView style={styles.results} keyboardShouldPersistTaps="handled">
        {history.map(entry => <Pressable key={routeHistoryKey(entry)} accessibilityRole="button"
          accessibilityLabel={`${entry.origin.name}에서 ${entry.destination.name}까지 경로 검색`}
          style={styles.result} onPress={() => { open(null); onHistorySelect(entry); }}>
          <Text numberOfLines={1} style={styles.name}>{entry.origin.name} → {entry.destination.name}</Text>
        </Pressable>)}
      </ScrollView>
    </View>}
      {!!message && <Text style={styles.message}>{message}</Text>}
      <ScrollView style={styles.results} keyboardShouldPersistTaps="handled">
        {results.map((place, index) => <Pressable key={index} accessibilityRole="button" style={styles.result}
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
  historyHeader: { flexDirection: "row", alignItems: "center", justifyContent: "space-between" },
  clearHistory: { minHeight: 44, paddingHorizontal: 8, justifyContent: "center" },
  clearHistoryText: { color: "#64748b", fontSize: 12 },
  history: { marginTop: 12 },
  currentLocation: { paddingVertical: 14, paddingHorizontal: 8, marginTop: 4, borderRadius: 8, backgroundColor: "#f5f3ff" },
  currentLocationText: { color: "#6d28d9", fontSize: 14, fontWeight: "600" },
  keyboardBar: { backgroundColor: "#f8fafc", borderTopWidth: 1, borderColor: "#e2e8f0", alignItems: "flex-end", paddingHorizontal: 12 },
  confirm: { minHeight: 44, minWidth: 64, alignItems: "center", justifyContent: "center" },
  confirmText: { color: "#6d28d9", fontSize: 16, fontWeight: "700" },
  androidBar: { position: "absolute", bottom: 0, left: 0, right: 0 },
  panel: { position: "absolute", top: 126, left: 12, right: 12, backgroundColor: "white", borderRadius: 12, padding: 10 },
  row: { flexDirection: "row", gap: 8, alignItems: "center" },
  endpoint: { flex: 1, padding: 8, borderWidth: 1, borderColor: "#e2e8f0", borderRadius: 8 },
  swap: { minWidth: 44, minHeight: 44, alignItems: "center", justifyContent: "center" },
  swapIcon: { fontSize: 24, color: "#2563eb" },
  disabled: { opacity: 0.35 },
  active: { borderColor: "#2563eb" },
  label: { fontSize: 12, color: "#2563eb", marginBottom: 4 },
  name: { color: "#0f172a", fontSize: 14, fontWeight: "600" },
  input: { flex: 1, minWidth: 0, marginTop: 8, padding: 8, color: "#0f172a", borderBottomWidth: 1, borderColor: "#cbd5e1" },
  button: { paddingVertical: 14, paddingHorizontal: 5 },
  results: { maxHeight: 210 },
  result: { paddingVertical: 12, borderBottomWidth: 1, borderColor: "#f1f5f9" },
  address: { marginTop: 4, fontSize: 12, color: "#64748b" },
  message: { marginTop: 10, color: "#475569", fontSize: 13 },
});
