import { router } from "expo-router";
import { useState } from "react";
import { Linking, Platform, Pressable, View } from "react-native";
import { WEB_URL } from "@/lib/api";
import { useApi } from "@/lib/hooks";
import { Badge, Button, Card, ErrorText, Row, Screen, Txt, useTheme } from "@/components/ui";
import { StopActions, laneChoices } from "@/components/office-actions";

/**
 * Office (Customers & billing managers): the day by crew, as on the dispatch board — each crew's stops in route
 * order with how each stands (open, on site, not finished, done, skipped) — with each crew's route in the maps app
 * and the board's map on the website.
 */

type Ev = {
  key: string; kind: "visit" | "todo"; id: string; number: number | null; title: string; status: "open" | "on_site" | "completed" | "skipped";
  date: string; startTime: string | null; crewId: string | null; assigneeIds: string[]; customer: { id: string; name: string } | null; propertyId: string | null;
  location: { address: string; lat: number | null; lng: number | null } | null; onSite: boolean; stopped?: boolean; arrived: number | null;
  planned: { arrive: number; stop: number | null } | null; route: { id: string; order: number } | null; finishedAt: string | null; skipReason: string | null;
};
type Day = { today: string; events: Ev[]; crews: { id: string; name: string; color: string }[]; people: { id: string; firstName: string; lastName: string | null; color?: string | null }[] };

const addDays = (d: string, n: number) => new Date(Date.parse(`${d}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);
const dayLabel = (d: string) => new Date(`${d}T12:00:00`).toLocaleDateString([], { weekday: "long", month: "short", day: "numeric" });
const atMinute = (m: number) => { const h = Math.floor(m / 60), mm = String(m % 60).padStart(2, "0"); return `${h % 12 || 12}:${mm} ${h < 12 ? "AM" : "PM"}`; };
const hhmm = (t: string | null) => (t ? atMinute(Number(t.slice(0, 2)) * 60 + Number(t.slice(3, 5))) : null);
/** What a stop's badge says. */
const state = (e: Ev) => (e.status === "completed" ? "completed" : e.status === "skipped" ? "skipped" : e.stopped ? "not_finished" : e.onSite ? "in_progress" : "open");
const order = (a: Ev, b: Ev) => (a.route?.order ?? 999) - (b.route?.order ?? 999) || (a.startTime ?? "99").localeCompare(b.startTime ?? "99") || (a.number ?? 0) - (b.number ?? 0);

/** A crew's stops still to do, as directions in the maps app (Google Maps takes up to 9 stops on the way). */
function openRoute(stops: Ev[]) {
  const places = stops.filter((e) => e.status === "open" || e.status === "on_site").map((e) => (e.location?.lat != null && e.location.lng != null ? `${e.location.lat},${e.location.lng}` : e.location?.address)).filter((x): x is string => !!x);
  if (!places.length) return;
  const dest = places[places.length - 1];
  const way = places.slice(0, -1).slice(0, 9);
  const url = `https://www.google.com/maps/dir/?api=1&destination=${encodeURIComponent(dest)}${way.length ? `&waypoints=${encodeURIComponent(way.join("|"))}` : ""}&travelmode=driving`;
  Linking.openURL(Platform.OS === "ios" && way.length === 0 ? `http://maps.apple.com/?daddr=${encodeURIComponent(dest)}` : url).catch(() => {});
}

export default function Office() {
  const t = useTheme();
  const [date, setDate] = useState<string | null>(null);
  /** The stop opened to act on (move it, give it to someone, back to the waiting list). */
  const [open, setOpen] = useState<string | null>(null);
  const day = useApi<Day>(`/dispatch${date ? `?from=${date}&to=${date}` : ""}`);
  const d = day.data;
  const shown = date ?? d?.today ?? null;
  const visits = (d?.events ?? []).filter((e) => e.kind === "visit" && e.date === shown);
  const crews = (d?.crews ?? []).map((c) => ({ ...c, stops: visits.filter((e) => e.crewId === c.id).sort(order) })).filter((c) => c.stops.length);
  // Stops with no crew: by the person they're given to (as the board's lanes), then any given to nobody.
  const noCrew = visits.filter((e) => !e.crewId || !crews.some((c) => c.id === e.crewId));
  const people = (d?.people ?? []).map((p) => ({ id: p.id, name: [p.firstName, p.lastName].filter(Boolean).join(" "), stops: noCrew.filter((e) => e.assigneeIds[0] === p.id).sort(order) })).filter((p) => p.stops.length);
  const loose = noCrew.filter((e) => !e.assigneeIds.length || !people.some((p) => p.id === e.assigneeIds[0])).sort(order);
  const count = (s: string) => visits.filter((e) => state(e) === s).length;
  const lanes = laneChoices(d?.crews ?? [], d?.people ?? []);
  const row = (e: Ev, i: number) => {
    const when = e.arrived != null ? `arrived ${atMinute(e.arrived)}` : e.planned ? `about ${atMinute(e.planned.arrive)}` : hhmm(e.startTime);
    return (
      <View key={e.key} style={{ borderTopWidth: i ? 1 : 0, borderTopColor: t.border }}>
      <Pressable onPress={() => setOpen(open === e.key ? null : e.key)} accessibilityRole="button" accessibilityState={{ expanded: open === e.key }}
        accessibilityLabel={`${e.customer?.name ?? e.title}, ${state(e).replace("_", " ")}`}
        style={({ pressed }) => ({ paddingVertical: 8, opacity: pressed ? 0.7 : 1, gap: 2 })}>
        <Row>
          <Txt style={{ fontWeight: "600", flex: 1 }} numberOfLines={1}>{e.route ? `${e.route.order}. ` : ""}{e.customer?.name ?? e.title}</Txt>
          <Badge value={state(e)} />
        </Row>
        <Txt muted numberOfLines={1}>{[when, e.title, `WO-${e.number}`].filter(Boolean).join(" · ")}</Txt>
        {e.location ? <Txt muted numberOfLines={1}>{e.location.address}</Txt> : null}
        {e.status === "skipped" && e.skipReason ? <Txt muted numberOfLines={2}>Skipped: {e.skipReason}</Txt> : null}
      </Pressable>
      {open === e.key && d ? <View style={{ paddingBottom: 8 }}><StopActions visitId={e.id} propertyId={e.propertyId} date={e.date} today={d.today} lanes={lanes} done={e.status === "completed"} onDone={() => { setOpen(null); void day.reload(); }} /></View> : null}
      </View>
    );
  };
  return (
    <Screen refreshing={day.loading} onRefresh={day.reload}>
      <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8 }}>
        <View style={{ flexGrow: 1 }}><Button title="⏳  Waiting list" kind="secondary" onPress={() => router.push("/office/waitlist" as never)} /></View>
        <View style={{ flexGrow: 1 }}><Button title="✅  Close Out Day" kind="secondary" onPress={() => router.push("/office/close-out" as never)} /></View>
        <View style={{ flexGrow: 1 }}><Button title="📊  KPIs" kind="secondary" onPress={() => router.push("/office/kpis" as never)} /></View>
      </View>
      <Row>
        <Pressable onPress={() => shown && setDate(addDays(shown, -1))} accessibilityRole="button" accessibilityLabel="The day before" hitSlop={10}><Txt style={{ fontSize: 22, color: t.primary }}>‹</Txt></Pressable>
        <View style={{ flex: 1, alignItems: "center" }}>
          <Txt style={{ fontWeight: "700", fontSize: 17 }}>{shown ? dayLabel(shown) : "Today"}</Txt>
          {shown && d && shown !== d.today ? <Pressable onPress={() => setDate(null)} accessibilityRole="button"><Txt style={{ color: t.primary, fontSize: 13 }}>Back to today</Txt></Pressable> : null}
        </View>
        <Pressable onPress={() => shown && setDate(addDays(shown, 1))} accessibilityRole="button" accessibilityLabel="The day after" hitSlop={10}><Txt style={{ fontSize: 22, color: t.primary }}>›</Txt></Pressable>
      </Row>
      <ErrorText error={day.error} />
      {d ? (
        <Txt muted>
          {visits.length} stop{visits.length === 1 ? "" : "s"} · {count("completed")} done · {count("in_progress")} on site{count("not_finished") ? ` · ${count("not_finished")} not finished` : ""} · {count("open")} to go{count("skipped") ? ` · ${count("skipped")} skipped` : ""}
        </Txt>
      ) : null}
      {crews.map((c) => {
        const done = c.stops.filter((e) => e.status === "completed" || e.status === "skipped").length;
        return (
          <Card key={c.id} title={`${c.name} · ${done} of ${c.stops.length} done`}>
            <View style={{ height: 4, borderRadius: 2, backgroundColor: c.color }} />
            {c.stops.map(row)}
            {c.stops.some((e) => e.status === "open" || e.status === "on_site") ? <Button title="🗺  Route in Maps (stops still to do)" kind="secondary" onPress={() => openRoute(c.stops)} /> : null}
          </Card>
        );
      })}
      {people.map((p) => {
        const done = p.stops.filter((e) => e.status === "completed" || e.status === "skipped").length;
        return (
          <Card key={p.id} title={`${p.name} · ${done} of ${p.stops.length} done`}>
            {p.stops.map(row)}
            {p.stops.some((e) => e.status === "open" || e.status === "on_site") ? <Button title="🗺  Route in Maps (stops still to do)" kind="secondary" onPress={() => openRoute(p.stops)} /> : null}
          </Card>
        );
      })}
      {loose.length ? <Card title={`Nobody on it yet · ${loose.length}`}>{loose.map(row)}</Card> : null}
      {d && !visits.length ? <Txt muted>Nothing is scheduled this day.</Txt> : null}
      <Button title="Open the dispatch map on the website" kind="secondary" onPress={() => Linking.openURL(`${WEB_URL}/dispatch-beta`).catch(() => {})} />
      <Txt muted style={{ fontSize: 12 }}>Tap a stop to move it to another day, give it to another crew or person, or put it back on the waiting list. Routing is on the dispatch board on the website.</Txt>
    </Screen>
  );
}
