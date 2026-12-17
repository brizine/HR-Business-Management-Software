"use client";
import { useAuth } from "@/lib/auth";
import { useApi } from "@/lib/hooks";
import { ReportsHub, type ReportLink } from "@/components/reports-hub";

const REPORTS: ReportLink[] = [
  { title: "Planned vs Actual Arrivals", about: "How each truck's day went against its route's plan: the start of the day, the time at stops and the time between them.", href: "/dispatch/plan-vs-actual", min: "manager", area: "customers" },
  { title: "Fuel & Costs", about: "Fuel, maintenance and cost per mile for every asset, plus lifetime cost of ownership.", href: "/fleet/costs", min: "manager", area: "fleet" },
  { title: "Repair Orders", about: "Open and completed repairs, parts and labor, by asset.", href: "/work-orders", min: "manager", area: "fleet" },
  { title: "Inspections", about: "Vehicle and equipment inspections and the problems found.", href: "/inspections", min: "manager", area: "fleet" },
];

/**
 * Operations reports: sales, customers, money and the work itself (for Customers & billing managers; the server says
 * which ones this person can open), then the fleet, equipment and dispatch reports.
 */
export default function OperationsReports() {
  const { can } = useAuth();
  const mine = useApi<{ reports: { name: string; title: string; about: string }[] }>(can("manager", "customers") ? "/reports" : null);
  const business: ReportLink[] = (mine.data?.reports ?? []).map((r) => ({ title: r.title, about: r.about, href: `/reports/operations/${r.name}`, min: "manager", area: "customers" }));
  return (
    <ReportsHub
      title="Operations Reports"
      sub="Sales, customers, money and the work, then fleet, equipment and dispatch"
      reports={[...business, ...REPORTS]}
      note="Each report can be grouped several ways, printed and downloaded as a spreadsheet. The KPI Cockpit has the headline numbers and their trends."
    />
  );
}
