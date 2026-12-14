import { Linking, View, useWindowDimensions } from "react-native";
import { formatMoney, type KpiCockpit } from "@crewdesk/shared";
import { WEB_URL } from "@/lib/api";
import { useApi } from "@/lib/hooks";
import { Button, ErrorText, Screen, Txt, useTheme } from "@/components/ui";

/** The KPI Cockpit's tiles (Customers & billing managers), for the last 30 days; charts, filters and lists are on the website. */

const days = (v: number | null) => (v == null ? "—" : `${Math.round(v * 10) / 10} days`);
const pct = (v: number | null) => (v == null ? "—" : `${Math.round(v)}%`);
const hours = (h: number) => `${Math.round(h * 10) / 10} h`;
const short = (d: string) => new Date(`${d}T12:00:00`).toLocaleDateString([], { month: "short", day: "numeric" });

export default function Kpis() {
  const t = useTheme();
  const k = useApi<KpiCockpit>("/kpi");
  const wide = useWindowDimensions().width >= 600;
  const d = k.data;
  const tile = (label: string, value: string, about: string) => (
    <View key={label} style={{ width: wide ? "31%" : "47%", backgroundColor: t.surface, borderWidth: 1, borderColor: t.border, borderRadius: 12, padding: 12, gap: 4 }}>
      <Txt muted style={{ fontSize: 13 }}>{label}</Txt>
      <Txt style={{ fontSize: 22, fontWeight: "700" }}>{value}</Txt>
      <Txt muted style={{ fontSize: 11 }}>{about}</Txt>
    </View>
  );
  return (
    <Screen refreshing={k.loading} onRefresh={k.reload}>
      <ErrorText error={k.error} />
      {d ? <Txt muted>{short(d.window.from)} – {short(d.window.to)}</Txt> : null}
      {d ? (
        <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 10, justifyContent: "space-between" }}>
          {tile("Close ratio", pct(d.closeRatio.value), "Estimates sent that were accepted")}
          {tile("Time to close", days(d.timeToClose.value), "Sent to accepted")}
          {tile("Lead response", days(d.leadResponse.value), "Request to estimate sent")}
          {tile("Time to get paid", days(d.timeToGetPaid.value), "Invoice sent to paid in full")}
          {tile("Labor efficiency", pct(d.laborEfficiency.value), "Budgeted hours against time on site")}
          {tile("Attrition", pct(d.attrition.thisMonth), "Recurring packages cancelled this month")}
          {tile("Today", `${formatMoney(d.potential.today.cents)}`, `${hours(d.potential.today.hours)} scheduled`)}
          {tile("Tomorrow", `${formatMoney(d.potential.tomorrow.cents)}`, `${hours(d.potential.tomorrow.hours)} scheduled`)}
          {tile("This week", `${formatMoney(d.potential.thisWeek.cents)}`, `${hours(d.potential.thisWeek.hours)} scheduled`)}
          {tile("Booked out", d.bookedOut.fullThrough ? `to ${short(d.bookedOut.fullThrough)}` : d.bookedOut.until ? `to ${short(d.bookedOut.until)}` : "—", `${hours(d.capacity.weeklyHours)} a week of capacity`)}
          {tile("Customer value", d.annualValueRecurringCents != null ? formatMoney(d.annualValueRecurringCents) : "—", "A year, per recurring customer")}
          {tile("Service area", d.serviceArea.averageMiles != null ? `${Math.round(d.serviceArea.averageMiles * 10) / 10} mi` : "—", "Average from the business address")}
        </View>
      ) : null}
      <Button title="Charts, filters and lists on the website" kind="secondary" onPress={() => Linking.openURL(`${WEB_URL}/kpi`).catch(() => {})} />
    </Screen>
  );
}
