import { useEffect, useRef, useState } from "react";
import { Pressable, View, useWindowDimensions } from "react-native";
import { router } from "expo-router";
import { api } from "@/lib/api";
import { useApi } from "@/lib/hooks";
import type { FieldProperty, FieldSearch, FieldSearchRow } from "@/lib/field";
import { PropertyView } from "@/components/property-view";
import { Badge, Button, Card, ErrorText, Input, Row, Screen, Txt, useTheme } from "@/components/ui";

/**
 * Customers: find a property by the customer's name, the address or a phone number. With nothing typed, today's stops
 * are listed. On a phone a property opens on its own screen; on a tablet the list stays on the left and the property
 * opens beside it. What shows on a property follows "Customers in the app" on the Permissions page; with Manager there,
 * + New Lead adds a lead and starts their estimate.
 */
export default function Customers() {
  const t = useTheme();
  const split = useWindowDimensions().width >= 900;
  const [q, setQ] = useState("");
  const [rows, setRows] = useState<FieldSearchRow[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [openId, setOpenId] = useState<string | null>(null);
  const [canAdd, setCanAdd] = useState(false);
  const seq = useRef(0);
  // Search as they type (a short pause first), newest answer wins.
  useEffect(() => {
    const n = ++seq.current;
    const timer = setTimeout(() => {
      api<FieldSearch>(`/field/search?q=${encodeURIComponent(q.trim())}`)
        .then((r) => { if (n === seq.current) { setRows(r.items); setCanAdd(!!r.canAddLeads); setError(null); } }, (e) => { if (n === seq.current) setError((e as Error).message); });
    }, q.trim() ? 300 : 0);
    return () => clearTimeout(timer);
  }, [q]);
  const open = (id: string) => (split ? setOpenId(id) : router.push(`/property/${id}` as never));
  const opened = useApi<FieldProperty>(split && openId ? `/field/properties/${openId}` : null);

  const list = (
    <Card title={q.trim() ? "Found" : "Today's stops"}>
      <Input label="Search" value={q} onChangeText={setQ} placeholder="Name, address or phone" autoCapitalize="none" autoCorrect={false} clearButtonMode="while-editing" />
      {canAdd ? <Button title="+ New Lead" kind="secondary" onPress={() => router.push("/new-lead" as never)} /> : null}
      <ErrorText error={error} />
      {rows === null ? <Txt muted>Loading…</Txt> : rows.length ? rows.map((r) => (
        <Pressable key={r.propertyId} onPress={() => open(r.propertyId)} accessibilityRole="button" accessibilityLabel={`${r.customerName}, ${r.address}`}
          style={{ paddingVertical: 10, borderTopWidth: 1, borderTopColor: t.border, backgroundColor: split && openId === r.propertyId ? t.bg : undefined }}>
          <Row>
            <Txt style={{ fontWeight: "600", flex: 1 }}>{r.stop ? `${r.stop}. ` : ""}{r.customerName}</Txt>
            {r.inactive ? <Badge value="inactive" /> : null}
          </Row>
          <Txt muted>{r.address}</Txt>
        </Pressable>
      )) : <Txt muted>{q.trim() ? "Nothing found. Try part of the street name, the last name or the last four digits of the phone." : "No stops today. Type to search every property."}</Txt>}
    </Card>
  );

  if (split) return (
    <Screen full>
      <View style={{ flexDirection: "row", gap: 16, alignItems: "flex-start" }}>
        <View style={{ width: 360 }}>{list}</View>
        <View style={{ flex: 1 }}>
          {opened.data && openId ? <PropertyView data={opened.data} onChanged={opened.reload} /> : <Card><Txt muted>{opened.error ?? (openId ? "Loading…" : "Pick a property on the left to open it here.")}</Txt></Card>}
        </View>
      </View>
    </Screen>
  );
  return <Screen>{list}</Screen>;
}
