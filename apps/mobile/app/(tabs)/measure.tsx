import { useEffect, useRef, useState } from "react";
import { Platform, Pressable } from "react-native";
import { router } from "expo-router";
import { api } from "@/lib/api";
import type { FieldSearch, FieldSearchRow } from "@/lib/field";
import { mapAvailable } from "@/components/stop-map";
import { Button, Card, ErrorText, Input, Screen, Txt, useTheme } from "@/components/ui";

/**
 * Measure (its own tab on a tablet, on More on a phone; Customers & billing managers): open the map where you're
 * standing (Search on the map finds an address or a customer), or pick a property here to measure it and save the
 * sizes on it.
 */
export default function Measure() {
  const t = useTheme();
  const [q, setQ] = useState("");
  const [rows, setRows] = useState<FieldSearchRow[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const seq = useRef(0);
  // Search as they type (a short pause first), newest answer wins; with nothing typed, today's stops.
  useEffect(() => {
    const n = ++seq.current;
    const timer = setTimeout(() => {
      api<FieldSearch>(`/field/search?q=${encodeURIComponent(q.trim())}`)
        .then((r) => { if (n === seq.current) { setRows(r.items); setError(null); } }, (e) => { if (n === seq.current) setError((e as Error).message); });
    }, q.trim() ? 300 : 0);
    return () => clearTimeout(timer);
  }, [q]);
  if (!mapAvailable && Platform.OS !== "web") return <Screen><Card title="Measure a lawn"><Txt>Measuring needs the satellite map, which this device doesn&apos;t have. Measure on the website (Property Info → Measurement).</Txt></Card></Screen>;
  return (
    <Screen>
      <Card title="Measure a lawn">
        <Txt muted>The aerial photo fills the screen (the Oklahoma leaf-off photo first). Move it so the crosshair sits on each corner and tap Drop point, or tap the corners. Search on the map finds an address or a customer, and Save keeps it.</Txt>
        <Button title="📍 Open the map where I am" onPress={() => router.push("/measure/here" as never)} />
      </Card>
      <Card title={q.trim() ? "Found" : "Today's stops"}>
        <Txt muted>Or pick a property to measure and save the sizes on it.</Txt>
        <Input label="Search" value={q} onChangeText={setQ} placeholder="Name, address or phone" autoCapitalize="none" autoCorrect={false} clearButtonMode="while-editing" />
        <ErrorText error={error} />
        {rows === null ? <Txt muted>Loading…</Txt> : rows.length ? rows.map((r) => (
          <Pressable key={r.propertyId} onPress={() => router.push(`/measure/${r.propertyId}` as never)} accessibilityRole="button" accessibilityLabel={`Measure ${r.address}`}
            style={{ paddingVertical: 10, borderTopWidth: 1, borderTopColor: t.border }}>
            <Txt style={{ fontWeight: "600" }}>{r.customerName}</Txt>
            <Txt muted>{r.address}</Txt>
          </Pressable>
        )) : <Txt muted>{q.trim() ? "Nothing found. Try part of the street name or the last name." : "No stops today. Type to search every property."}</Txt>}
      </Card>
    </Screen>
  );
}
