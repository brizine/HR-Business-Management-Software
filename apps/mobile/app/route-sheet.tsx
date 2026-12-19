import { useState } from "react";
import { Linking, Platform, Pressable, View } from "react-native";
import { useApi } from "@/lib/hooks";
import { Chips } from "@/components/chips";
import { Card, Divider, ErrorText, Row, Screen, Txt, useTheme } from "@/components/ui";

type Stop = {
  visitId: string; stop: number; number: string; title: string; status: string; time: string; arrive?: string | null;
  address: string; propertyName: string | null; mapCode: string | null; lat: number | null; lng: number | null;
  customer: { name: string; phones: string[] };
  people: { name: string; relation: string; phones: string[]; notes: string | null }[];
  services: { name: string; sqFt: number | null; treatedArea: string | null; treat?: string | null; notes: string | null; hours: number | null }[];
  budgetedHours: number | null;
  notes: { label: string; text: string }[];
};
type Sheet = { employee: { id: string; name: string } | null; date: string; stops: Stop[]; budgetedHours: number; day?: string | null };

const ymd = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
const longDay = (d: string) => new Date(`${d}T12:00:00`).toLocaleDateString([], { weekday: "long", month: "long", day: "numeric" });
const sq = (n: number | null) => (n ? `${Math.round(n).toLocaleString()} sq ft` : "size not on file");

function openMap(address: string, lat?: number | null, lng?: number | null) {
  const q = lat != null && lng != null ? `${lat},${lng}` : encodeURIComponent(address);
  Linking.openURL(Platform.OS === "ios" ? `http://maps.apple.com/?q=${q}` : `geo:0,0?q=${q}`).catch(() => Linking.openURL(`https://www.google.com/maps/search/?api=1&query=${q}`));
}
/** The work order's own notes and the notes for the tech (the rest are the property's: access, gate code, pets). */
const onOrder = (n: { label: string }) => n.label === "Work order" || n.label === "For the tech";
const call = (phone: string) => Linking.openURL(`tel:${phone.replace(/[^\d+]/g, "")}`).catch(() => {});

/**
 * My route sheet: today's (or tomorrow's) stops in route order with everything to read before heading
 * out: the address, who's there and their numbers (tap to call), each service with its size, and every
 * note: notes for the tech, the work order's, access, gate code, pets and the property's.
 */
export default function RouteSheetScreen() {
  const t = useTheme();
  const [which, setWhich] = useState<"today" | "tomorrow">("today");
  const day = which === "today" ? ymd(new Date()) : ymd(new Date(Date.now() + 86_400_000));
  const { data, loading, reload, error } = useApi<{ date: string; sheets: Sheet[] }>(`/visits/route-sheet?date=${day}`);
  const sheet = data?.sheets[0];
  return (
    <Screen refreshing={loading} onRefresh={reload}>
      <Chips label="Day" light value={which} onChange={setWhich} options={[{ value: "today", label: "Today" }, { value: "tomorrow", label: "Tomorrow" }]} />
      <Txt style={{ fontWeight: "700", fontSize: 18 }}>{longDay(day)}</Txt>
      <ErrorText error={error} />
      {data && !sheet?.stops.length ? <Txt muted>No stops {which === "today" ? "today" : "tomorrow"}.</Txt> : null}
      {sheet ? <Txt muted>{sheet.stops.length} stop{sheet.stops.length === 1 ? "" : "s"}{sheet.budgetedHours ? ` · ${sheet.budgetedHours} budgeted hours` : ""}</Txt> : null}
      {sheet?.day ? <Txt muted>{sheet.day}. Times are estimates.</Txt> : null}
      {sheet?.stops.map((s) => (
        <Card key={s.visitId} title={`${s.stop}. ${s.address}`} right={s.status === "completed" ? <Txt muted>Done</Txt> : undefined}>
          <View style={{ gap: 4 }}>
            <Txt muted>{[s.arrive ? `About ${s.arrive}` : null, s.time, s.number, s.mapCode ? `Map ${s.mapCode}` : null, s.budgetedHours ? `${s.budgetedHours} h` : null].filter(Boolean).join(" · ")}</Txt>
            {s.propertyName ? <Txt muted>{s.propertyName}</Txt> : null}
            <Pressable onPress={() => openMap(s.address, s.lat, s.lng)} accessibilityRole="link" accessibilityLabel={`Directions to ${s.address}`}>
              <Txt style={{ color: t.primary }}>Directions</Txt>
            </Pressable>
            <Row style={{ flexWrap: "wrap", justifyContent: "flex-start", gap: 8 }}>
              <Txt style={{ fontWeight: "600" }}>{s.customer.name}</Txt>
              {s.customer.phones.map((p) => (
                <Pressable key={p} onPress={() => call(p)} accessibilityRole="link" accessibilityLabel={`Call ${s.customer.name} at ${p}`}><Txt style={{ color: t.primary }}>{p}</Txt></Pressable>
              ))}
            </Row>
            {s.people.map((p, i) => (
              <View key={`${p.name}-${i}`} style={{ gap: 2 }}>
                <Row style={{ flexWrap: "wrap", justifyContent: "flex-start", gap: 8 }}>
                  <Txt>{p.name} <Txt muted>({p.relation.toLowerCase()})</Txt></Txt>
                  {p.phones.map((ph) => (
                    <Pressable key={ph} onPress={() => call(ph)} accessibilityRole="link" accessibilityLabel={`Call ${p.name} at ${ph}`}><Txt style={{ color: t.primary }}>{ph}</Txt></Pressable>
                  ))}
                </Row>
                {p.notes ? <Txt muted>{p.notes}</Txt> : null}
              </View>
            ))}
            <Divider />
            {s.services.map((sv, i) => (
              <View key={`${sv.name}-${i}`} style={{ gap: 2 }}>
                {/* The service, its size and treated area, then which part of the lawn in the service's own bold. */}
                <Txt style={{ fontWeight: "600" }}>{sv.name}{sv.treatedArea ? <Txt muted> · {sq(sv.sqFt)}, {sv.treatedArea}</Txt> : null}{sv.treat ? <Txt style={{ fontWeight: "600" }}> · {sv.treat}</Txt> : null}</Txt>
                {sv.notes ? <Txt muted>{sv.notes}</Txt> : null}
              </View>
            ))}
            {/* The work order's notes and the notes for the tech: bold on a highlighter yellow, as on the open stop. */}
            {s.notes.some(onOrder) ? (
              <View style={{ gap: 6, padding: 10, borderRadius: 8, backgroundColor: "#fde047", borderWidth: 2, borderColor: "#ca8a04", marginTop: 4 }} accessibilityLabel="Work order notes">
                <Txt style={{ fontWeight: "800", fontSize: 13, letterSpacing: 1, color: "#422006" }}>⚠️ WORK ORDER NOTES</Txt>
                {s.notes.filter(onOrder).map((n, i) => (
                  <Txt key={`${n.label}-${i}`} style={{ fontWeight: "800", fontSize: 16, color: "#1c1917" }}>{n.text}</Txt>
                ))}
              </View>
            ) : null}
            {s.notes.some((n) => !onOrder(n)) ? <Divider /> : null}
            {s.notes.filter((n) => !onOrder(n)).map((n, i) => (
              <Txt key={`${n.label}-${i}`}><Txt style={{ fontWeight: "700" }}>{n.label}: </Txt>{n.text}</Txt>
            ))}
          </View>
        </Card>
      ))}
    </Screen>
  );
}
