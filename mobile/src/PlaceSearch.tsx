import React, { useEffect, useRef, useState } from "react";
import { Keyboard, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from "react-native";

export type Place = { name: string; address: string; latitude: number; longitude: number };
export type Endpoint = "origin" | "destination";
const baseUrl = process.env.EXPO_PUBLIC_SIGNAL_API_URL?.replace(/\/$/, "");

export function PlaceSearch({ origin, destination, onSelect }: {
  origin: Place | null; destination: Place | null;
  onSelect: (target: Endpoint, place: Place) => void;
}) {
  const [target, setTarget] = useState<Endpoint | null>(null);
  const [query, setQuery] = useState("");
  const [results, setResults] = useState<Place[]>([]);
  const [message, setMessage] = useState("");
  const [loading, setLoading] = useState(false);
  const request = useRef<AbortController | null>(null);
  const generation = useRef(0);
  useEffect(() => () => { generation.current++; request.current?.abort(); }, []);

  const cancel = () => { generation.current++; request.current?.abort(); setLoading(false); };
  const open = (next: Endpoint | null) => {
    cancel(); setTarget(next); setQuery(""); setResults([]); setMessage("");
    if (!next) Keyboard.dismiss();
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
  return <View style={styles.panel}>
    <View style={styles.row}>
      {(["origin", "destination"] as const).map(key => <Pressable key={key}
        accessibilityRole="button" onPress={() => open(key)} style={[styles.endpoint, target === key && styles.active]}>
        <Text style={styles.label}>{key === "origin" ? "출발" : "도착"}</Text>
        <Text numberOfLines={1} style={styles.name}>{(key === "origin" ? origin : destination)?.name || "장소 선택"}</Text>
      </Pressable>)}
    </View>
    {target && <>
      <View style={styles.row}>
        <TextInput style={styles.input} value={query} maxLength={100} placeholder="예: 신촌역, 연희동 카페"
          accessibilityLabel="장소 검색어" returnKeyType="search" onSubmitEditing={() => void search()}
          onChangeText={text => { cancel(); setQuery(text); setResults([]); setMessage(""); }} />
        <Pressable accessibilityRole="button" onPress={() => void search()} disabled={loading} style={styles.button}>
          <Text>{loading ? "검색 중" : "검색"}</Text>
        </Pressable>
        <Pressable accessibilityRole="button" onPress={() => open(null)} style={styles.button}><Text>닫기</Text></Pressable>
      </View>
      {!!message && <Text style={styles.message}>{message}</Text>}
      <ScrollView style={styles.results} keyboardShouldPersistTaps="handled">
        {results.map((place, index) => <Pressable key={index} accessibilityRole="button" style={styles.result}
          onPress={() => { onSelect(target, place); open(null); }}>
          <Text style={styles.name}>{place.name}</Text><Text style={styles.address}>{place.address}</Text>
        </Pressable>)}
      </ScrollView>
    </>}
  </View>;
}
const styles = StyleSheet.create({
  panel: { position: "absolute", top: 126, left: 12, right: 12, backgroundColor: "white", borderRadius: 12, padding: 10 },
  row: { flexDirection: "row", gap: 8, alignItems: "center" },
  endpoint: { flex: 1, padding: 8, borderWidth: 1, borderColor: "#e2e8f0", borderRadius: 8 },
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
