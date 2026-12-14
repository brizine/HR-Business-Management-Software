import { router } from "expo-router";
import { useState } from "react";
import { Alert, Linking, Pressable, View } from "react-native";
import { formatMoney, type CloseoutCounts } from "@crewdesk/shared";
import { WEB_URL, api } from "@/lib/api";
import { useApi } from "@/lib/hooks";
import { Badge, Button, Card, ErrorText, Row, Screen, Txt, useTheme } from "@/components/ui";

/** Close Out Day (Customers & billing managers): the day's numbers, what's not done, finished work with odd times, and Close the day. */

type R = { id: string; number: number; title: string; status: string; customer: { id: string; name: string }; address: string; propertyId: string | null; crew: string | null; totalCents: number };
type Day = {
  date: string; today: string; future: boolean; closed: { at: string; by: string | null; note: string | null } | null; counts: CloseoutCounts;
  notDone: (R & { startedAt: string | null; stopped?: boolean; pauseReason?: string | null })[];
  completed: (R & { minutes: number | null; budgetedMinutes: number | null; finishedBy: string | null; odd: string | null; invoiced: boolean | null })[];
  skipped: (R & { reason: string | null })[];
};
const addDays = (d: string, n: number) => new Date(Date.parse(`${d}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);
const dayLabel = (d: string) => new Date(`${d}T12:00:00`).toLocaleDateString([], { weekday: "long", month: "short", day: "numeric" });

export default function CloseOut() {
  const t = useTheme();
  const [date, setDate] = useState<string | null>(null);
  const day = useApi<Day>(`/closeout${date ? `?date=${date}` : ""}`);
  const [busy, setBusy] = useState(false);
  const d = day.data;
  const open = (r: R) => (r.propertyId ? router.push(`/property/${r.propertyId}` as never) : undefined);
  const close = () => Alert.alert("Close the day?", `${d ? dayLabel(d.date) : ""}: ${d?.counts.completed ?? 0} completed, ${d?.counts.skipped ?? 0} skipped.`, [
    { text: "Not yet", style: "cancel" },
    { text: "Close the day", onPress: async () => {
      setBusy(true);
      try { await api("/closeout", { method: "POST", body: { date: d!.date } }); await day.reload(); } catch (e) { Alert.alert("Couldn't close the day", (e as Error).message); }
      setBusy(false);
    } },
  ]);
  const item = (r: R, extra: string | null, badge: string, i: number) => (
    <Pressable key={r.id} onPress={() => open(r)} accessibilityRole="button" style={{ paddingVertical: 8, borderTopWidth: i ? 1 : 0, borderTopColor: t.border, gap: 2 }}>
      <Row><Txt style={{ fontWeight: "600", flex: 1 }} numberOfLines={1}>{r.customer.name}</Txt><Badge value={badge} /></Row>
      <Txt muted numberOfLines={1}>{[`WO-${r.number}`, r.title, r.crew].filter(Boolean).join(" · ")}</Txt>
      {extra ? <Txt style={{ fontSize: 13 }}>{extra}</Txt> : null}
    </Pressable>
  );
  return (
    <Screen refreshing={day.loading} onRefresh={day.reload}>
      <Row>
        <Pressable onPress={() => d && setDate(addDays(d.date, -1))} accessibilityRole="button" accessibilityLabel="The day before" hitSlop={10}><Txt style={{ fontSize: 22, color: t.primary }}>‹</Txt></Pressable>
        <Txt style={{ fontWeight: "700", fontSize: 17 }}>{d ? dayLabel(d.date) : "Close Out Day"}</Txt>
        <Pressable onPress={() => d && d.date < d.today && setDate(addDays(d.date, 1))} accessibilityRole="button" accessibilityLabel="The day after" hitSlop={10}><Txt style={{ fontSize: 22, color: d && d.date < d.today ? t.primary : t.border }}>›</Txt></Pressable>
      </Row>
      <ErrorText error={day.error} />
      {d ? (
        <Card title="The day's numbers">
          <Txt>{d.counts.scheduled} on the schedule · {d.counts.completed} completed ({formatMoney(d.counts.completedCents)}) · {d.counts.notDone} not done · {d.counts.skipped} skipped</Txt>
          {d.counts.oddTimes ? <Txt style={{ color: t.warn }}>{d.counts.oddTimes} with times to check</Txt> : null}
          {d.counts.toInvoice ? <Txt>{d.counts.toInvoice} not on an invoice yet ({formatMoney(d.counts.toInvoiceCents)})</Txt> : null}
          {d.closed ? <Txt style={{ fontWeight: "600" }}>✓ Closed{d.closed.by ? ` by ${d.closed.by}` : ""} {new Date(d.closed.at).toLocaleString([], { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" })}</Txt>
            : d.counts.notDone ? <Txt muted>Finish, skip or move what&apos;s not done before closing the day (moving is on the website).</Txt>
            : !d.future ? <Button title="Close the day" busy={busy} onPress={close} /> : null}
        </Card>
      ) : null}
      {d?.notDone.length ? <Card title={`Not done · ${d.notDone.length}`}>{d.notDone.map((r, i) => item(r, r.stopped ? `Stopped for now${r.pauseReason ? `: ${r.pauseReason}` : ""}` : null, r.stopped ? "not_finished" : r.status === "on_site" ? "in_progress" : "open", i))}</Card> : null}
      {d?.completed.length ? (
        <Card title={`Completed · ${d.completed.length}`}>
          {d.completed.map((r, i) => item(r, [r.minutes != null ? `${r.minutes} min on site${r.budgetedMinutes ? ` of ${r.budgetedMinutes} budgeted` : ""}` : null, r.odd ? `⚠ ${r.odd}` : null, r.invoiced === false ? "Not invoiced yet" : null].filter(Boolean).join(" · ") || null, "completed", i))}
        </Card>
      ) : null}
      {d?.skipped.length ? <Card title={`Skipped · ${d.skipped.length}`}>{d.skipped.map((r, i) => item(r, r.reason, "skipped", i))}</Card> : null}
      <View style={{ gap: 4 }}>
        <Button title="Correct times, move or invoice on the website" kind="secondary" onPress={() => Linking.openURL(`${WEB_URL}/close-out${d ? `?date=${d.date}` : ""}`).catch(() => {})} />
      </View>
    </Screen>
  );
}
