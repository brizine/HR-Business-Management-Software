import { router } from "expo-router";
import { useState } from "react";
import { Linking, Pressable, Switch, TextInput, View } from "react-native";
import { tell } from "@/lib/confirm";
import { formatMoney } from "@crewdesk/shared";
import { WEB_URL, api } from "@/lib/api";
import { Chips } from "@/components/chips";
import { dayChoices } from "@/components/office-actions";
import { useApi } from "@/lib/hooks";
import { Badge, Button, Card, ErrorText, Input, Row, Screen, Txt, useTheme } from "@/components/ui";

/**
 * The waiting list (Customers & billing managers): what's waiting to be scheduled, with due dates and badges. Tick
 * some and schedule them on a day (with a crew if picked), the same as on the website; the customers are told only
 * when that's switched on here.
 */

type Row = {
  id: string; number: number; title: string; priority: string; dueBy: string | null; eligible: string | null; releaseOn: string | null; waitingDays: number; backReason: string | null;
  estMinutes: number | null; totalCents: number; service: { name: string }; customer: { id: string; name: string }; property: { id: string; address: string; mapCode: string | null } | null;
};
type List = { rows: Row[]; today: string; crews: { id: string; name: string }[] };
const short = (d: string) => new Date(`${d}T12:00:00`).toLocaleDateString([], { month: "short", day: "numeric" });

export default function Waitlist() {
  const t = useTheme();
  /** Also the ones not released yet (their earliest date is still ahead), as the website's "Coming up". */
  const [upcoming, setUpcoming] = useState(false);
  const list = useApi<List>(`/waitlist${upcoming ? "?upcoming=1" : ""}`);
  const [q, setQ] = useState("");
  const rows = (list.data?.rows ?? []).filter((r) => !q.trim() || `${r.customer.name} ${r.property?.address ?? ""} ${r.service.name} ${r.title} ${r.property?.mapCode ?? ""}`.toLowerCase().includes(q.trim().toLowerCase()));
  const today = list.data?.today ?? "";
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [day, setDay] = useState("");
  const [crew, setCrew] = useState("none");
  const [notify, setNotify] = useState(false);
  const [earlyReason, setEarlyReason] = useState("");
  const [busy, setBusy] = useState(false);
  const tick = (id: string) => setPicked((s) => { const n = new Set(s); if (n.has(id)) n.delete(id); else n.add(id); return n; });
  const chosen = (list.data?.rows ?? []).filter((r) => picked.has(r.id));
  const early = day ? chosen.filter((r) => r.eligible && day < r.eligible) : [];
  const schedule = async () => {
    setBusy(true);
    try {
      const r = await api<{ scheduled: number; early: number }>("/waitlist/schedule", { method: "POST", body: {
        visitIds: chosen.map((x) => x.id), date: day, crewId: crew === "none" ? null : crew, notify, ...(early.length ? { earlyReason: earlyReason.trim() } : {}),
      } });
      tell("Scheduled", `${r.scheduled} scheduled for ${short(day)}.${notify ? " The customers who want to hear were told." : ""}`);
      setPicked(new Set()); setDay(""); setEarlyReason(""); setNotify(false);
      await list.reload();
    } catch (e) { tell("Couldn't schedule", (e as Error).message); }
    setBusy(false);
  };
  return (
    <Screen refreshing={list.loading} onRefresh={list.reload}>
      {chosen.length ? (
        <Card title={`Schedule ${chosen.length} ticked`}>
          <Chips label="Day" value={day} onChange={setDay} options={dayChoices(today, 21)} />
          <Txt muted style={{ fontSize: 13 }}>Truck (optional)</Txt>
          <Chips label="Truck" value={crew} onChange={setCrew} options={[{ value: "none", label: "No truck yet" }, ...(list.data?.crews ?? []).map((c) => ({ value: c.id, label: c.name }))]} />
          {early.length ? <Input label={`Why schedule ${early.length === 1 ? "it" : `${early.length} of them`} early? (not due until ${short(early.map((r) => r.eligible!).sort().pop()!)})`} value={earlyReason} onChangeText={setEarlyReason} placeholder="Customer asked" accessibilityLabel="Why schedule early" /> : null}
          <Row style={{ justifyContent: "flex-start", gap: 10 }}>
            <Switch value={notify} onValueChange={setNotify} accessibilityLabel="Tell the customers it's scheduled" />
            <Txt style={{ flex: 1 }}>Tell the customers it&apos;s scheduled (a text or email, the way each asked)</Txt>
          </Row>
          <Row>
            <View style={{ flex: 2 }}><Button title={day ? `Schedule on ${short(day)}` : "Pick a day"} disabled={!day || (early.length > 0 && !earlyReason.trim())} busy={busy} onPress={schedule} /></View>
            <View style={{ flex: 1 }}><Button title="Clear" kind="secondary" onPress={() => setPicked(new Set())} /></View>
          </Row>
        </Card>
      ) : null}
      <TextInput value={q} onChangeText={setQ} placeholder="Find a customer, address, service or map code" placeholderTextColor={t.muted} accessibilityLabel="Find on the waiting list" autoCapitalize="none"
        style={{ borderWidth: 1, borderColor: t.border, borderRadius: 10, backgroundColor: t.surface, color: t.text, paddingHorizontal: 12, paddingVertical: 10, fontSize: 16 }} />
      <Row style={{ justifyContent: "flex-start", gap: 10 }}>
        <Switch value={upcoming} onValueChange={setUpcoming} accessibilityLabel="Include ones not released yet" />
        <Txt style={{ flex: 1 }}>Include ones not released yet</Txt>
      </Row>
      <ErrorText error={list.error} />
      {list.data ? <Txt muted>{rows.length} waiting{q ? " that match" : ""} · {Math.round(rows.reduce((s, r) => s + (r.estMinutes ?? 0), 0) / 6) / 10} h · {formatMoney(rows.reduce((s, r) => s + r.totalCents, 0))}</Txt> : null}
      {rows.map((r) => {
        const late = !!r.dueBy && today && r.dueBy < today;
        const notYet = !!r.eligible && today && r.eligible > today;
        const unreleased = !!r.releaseOn && today && r.releaseOn > today;
        return (
          <Pressable key={r.id} onPress={() => tick(r.id)} accessibilityRole="checkbox" accessibilityState={{ checked: picked.has(r.id) }} accessibilityLabel={`Tick ${r.customer.name}, ${r.service.name}`}
            style={({ pressed }) => ({ backgroundColor: picked.has(r.id) ? t.bg : t.surface, borderWidth: picked.has(r.id) ? 2 : 1, borderColor: picked.has(r.id) ? t.primary : late ? t.bad : t.border, borderRadius: 12, padding: 12, gap: 2, opacity: pressed ? 0.7 : 1 })}>
            <Row>
              <Txt style={{ fontSize: 18, color: picked.has(r.id) ? t.primary : t.muted }}>{picked.has(r.id) ? "☑" : "☐"}</Txt>
              <Txt style={{ fontWeight: "600", flex: 1 }} numberOfLines={1}>{r.customer.name}</Txt>
              {late ? <Badge value="overdue" /> : unreleased ? <Badge value={`released ${short(r.releaseOn!)}`} /> : notYet ? <Badge value={`from ${short(r.eligible!)}`} /> : r.priority === "high" ? <Badge value="high" /> : null}
            </Row>
            <Txt muted numberOfLines={1}>{[r.service.name, `WO-${r.number}`, r.estMinutes ? `${r.estMinutes} min` : null, formatMoney(r.totalCents)].filter(Boolean).join(" · ")}</Txt>
            {r.property ? <Txt muted numberOfLines={1}>{r.property.address}{r.property.mapCode ? ` · ${r.property.mapCode}` : ""}</Txt> : null}
            <Txt muted style={{ fontSize: 12 }}>Waiting {r.waitingDays} day{r.waitingDays === 1 ? "" : "s"}{r.dueBy ? ` · due by ${short(r.dueBy)}` : ""}{r.backReason ? ` · back: ${r.backReason}` : ""}</Txt>
            {r.property ? <Pressable onPress={() => router.push(`/property/${r.property!.id}` as never)} accessibilityRole="link" hitSlop={6}><Txt style={{ color: t.primary, fontSize: 13 }}>Open the property →</Txt></Pressable> : null}
          </Pressable>
        );
      })}
      {list.data && !rows.length ? <Txt muted>{q ? "Nothing matches." : "Nothing is waiting."}</Txt> : null}
      <Txt muted style={{ fontSize: 12 }}>Tick to schedule. Filters, the map and bulk texts are on the website.</Txt>
      <Button title="Open the waiting list on the website" kind="secondary" onPress={() => Linking.openURL(`${WEB_URL}/waitlist`).catch(() => {})} />
    </Screen>
  );
}
