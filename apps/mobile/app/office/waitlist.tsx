import { router } from "expo-router";
import { useState } from "react";
import { Linking, Pressable, TextInput } from "react-native";
import { formatMoney } from "@crewdesk/shared";
import { WEB_URL } from "@/lib/api";
import { useApi } from "@/lib/hooks";
import { Badge, Button, ErrorText, Row, Screen, Txt, useTheme } from "@/components/ui";

/** The waiting list (Customers & billing managers): what's waiting to be scheduled, oldest first, with due dates and badges. */

type Row = {
  id: string; number: number; title: string; priority: string; dueBy: string | null; eligible: string | null; waitingDays: number; backReason: string | null;
  estMinutes: number | null; totalCents: number; service: { name: string }; customer: { id: string; name: string }; property: { id: string; address: string; mapCode: string | null } | null;
};
type List = { rows: Row[]; today: string };
const short = (d: string) => new Date(`${d}T12:00:00`).toLocaleDateString([], { month: "short", day: "numeric" });

export default function Waitlist() {
  const t = useTheme();
  const list = useApi<List>("/waitlist");
  const [q, setQ] = useState("");
  const rows = (list.data?.rows ?? []).filter((r) => !q.trim() || `${r.customer.name} ${r.property?.address ?? ""} ${r.service.name} ${r.title} ${r.property?.mapCode ?? ""}`.toLowerCase().includes(q.trim().toLowerCase()));
  const today = list.data?.today ?? "";
  return (
    <Screen refreshing={list.loading} onRefresh={list.reload}>
      <TextInput value={q} onChangeText={setQ} placeholder="Find a customer, address, service or map code" placeholderTextColor={t.muted} accessibilityLabel="Find on the waiting list" autoCapitalize="none"
        style={{ borderWidth: 1, borderColor: t.border, borderRadius: 10, backgroundColor: t.surface, color: t.text, paddingHorizontal: 12, paddingVertical: 10, fontSize: 16 }} />
      <ErrorText error={list.error} />
      {list.data ? <Txt muted>{rows.length} waiting{q ? " that match" : ""} · {Math.round(rows.reduce((s, r) => s + (r.estMinutes ?? 0), 0) / 6) / 10} h · {formatMoney(rows.reduce((s, r) => s + r.totalCents, 0))}</Txt> : null}
      {rows.map((r) => {
        const late = !!r.dueBy && today && r.dueBy < today;
        const notYet = !!r.eligible && today && r.eligible > today;
        return (
          <Pressable key={r.id} onPress={() => (r.property ? router.push(`/property/${r.property.id}` as never) : undefined)} accessibilityRole="button"
            style={({ pressed }) => ({ backgroundColor: t.surface, borderWidth: 1, borderColor: late ? t.bad : t.border, borderRadius: 12, padding: 12, gap: 2, opacity: pressed ? 0.7 : 1 })}>
            <Row>
              <Txt style={{ fontWeight: "600", flex: 1 }} numberOfLines={1}>{r.customer.name}</Txt>
              {late ? <Badge value="overdue" /> : notYet ? <Badge value={`from ${short(r.eligible!)}`} /> : r.priority === "high" ? <Badge value="high" /> : null}
            </Row>
            <Txt muted numberOfLines={1}>{[r.service.name, `WO-${r.number}`, r.estMinutes ? `${r.estMinutes} min` : null, formatMoney(r.totalCents)].filter(Boolean).join(" · ")}</Txt>
            {r.property ? <Txt muted numberOfLines={1}>{r.property.address}{r.property.mapCode ? ` · ${r.property.mapCode}` : ""}</Txt> : null}
            <Txt muted style={{ fontSize: 12 }}>Waiting {r.waitingDays} day{r.waitingDays === 1 ? "" : "s"}{r.dueBy ? ` · due by ${short(r.dueBy)}` : ""}{r.backReason ? ` · back: ${r.backReason}` : ""}</Txt>
          </Pressable>
        );
      })}
      {list.data && !rows.length ? <Txt muted>{q ? "Nothing matches." : "Nothing is waiting."}</Txt> : null}
      <Button title="Schedule from the waiting list on the website" kind="secondary" onPress={() => Linking.openURL(`${WEB_URL}/waitlist`).catch(() => {})} />
    </Screen>
  );
}
