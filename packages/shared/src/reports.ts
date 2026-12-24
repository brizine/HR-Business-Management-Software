import { z } from "./zodCompat";
import { formatMoney } from "./money";

/**
 * Operations reports (Reports → Operations Reports): each one is a table of groups (months, services, people…)
 * with a line of totals, over a range of dates, that can be downloaded as a spreadsheet. The server works each one
 * out from the company's own records; this file is what they have in common: which reports there are, how each can
 * be grouped, the dates to pick from, and how a number is written.
 */

export const REPORTS = ["close-rate", "sales", "cancellations", "customers", "revenue", "money-owed", "job-costing", "callbacks", "chemicals"] as const;
export type ReportName = (typeof REPORTS)[number];

export interface ReportDef {
  title: string;
  /** One line for the Reports page. */
  about: string;
  /** The ways it can be grouped; the first is the one it opens on. */
  groups: { key: string; label: string }[];
  /** False for a report that's always as of today (money owed). */
  dated: boolean;
  /** "chemical": only for people with Chemical Tracking access. */
  gate?: "chemical";
}

export const REPORT_DEFS: Record<ReportName, ReportDef> = {
  "close-rate": {
    title: "Close Rate", dated: true,
    about: "Of the estimates sent, how many were accepted: by service, by who wrote them, or by month.",
    groups: [{ key: "service", label: "Service" }, { key: "staff", label: "Who wrote it" }, { key: "month", label: "Month sent" }],
  },
  sales: {
    title: "Sales", dated: true,
    about: "What was sold: estimates accepted in these dates, by who wrote them, by month, by service or by where the customer came from.",
    groups: [{ key: "staff", label: "Who wrote it" }, { key: "month", label: "Month accepted" }, { key: "service", label: "Service" }, { key: "source", label: "Customer's source" }],
  },
  cancellations: {
    title: "Cancellations", dated: true,
    about: "Customers, properties and packages cancelled: by reason, by month, by package, by service or by the tech who was last there.",
    groups: [{ key: "reason", label: "Reason" }, { key: "month", label: "Month" }, { key: "package", label: "Package" }, { key: "service", label: "Service" }, { key: "tech", label: "Last tech there" }],
  },
  customers: {
    title: "Customers", dated: true,
    about: "New customers and leads, cancellations and the ones who came back: by month, by source or by type.",
    groups: [{ key: "month", label: "Month" }, { key: "source", label: "Source" }, { key: "type", label: "Customer type" }],
  },
  revenue: {
    title: "Revenue", dated: true,
    about: "What was invoiced and what was collected: by month, by service or by customer.",
    groups: [{ key: "month", label: "Month" }, { key: "service", label: "Service" }, { key: "customer", label: "Customer" }],
  },
  "money-owed": {
    title: "Money Owed", dated: false,
    about: "Unpaid invoices as of today, by how far past due they are: by customer, or invoice by invoice.",
    groups: [{ key: "customer", label: "Customer" }, { key: "invoice", label: "Invoice" }],
  },
  "job-costing": {
    title: "Job Costing", dated: true,
    about: "What completed work brought in against what it cost in materials and labor: by property, customer, service or month.",
    groups: [{ key: "property", label: "Property" }, { key: "customer", label: "Customer" }, { key: "service", label: "Service" }, { key: "month", label: "Month" }],
  },
  callbacks: {
    title: "Callbacks", dated: true,
    about: "Return visits at no charge, against the work completed: by service, by the tech who did the first visit, or by month.",
    groups: [{ key: "service", label: "Service" }, { key: "tech", label: "Tech on the first visit" }, { key: "month", label: "Month" }],
  },
  chemicals: {
    title: "Chemical Use", dated: true, gate: "chemical",
    about: "Products applied on completed work orders: how much, over how much area and at what cost, by product, service, tech or month.",
    groups: [{ key: "product", label: "Product" }, { key: "service", label: "Service" }, { key: "tech", label: "Tech" }, { key: "month", label: "Month" }],
  },
};
export const isReport = (s: string): s is ReportName => (REPORTS as readonly string[]).includes(s);

/* ───────────── The dates ───────────── */

const ymd = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Use YYYY-MM-DD");
/** The longest stretch one report covers. */
export const REPORT_MAX_DAYS = 366 * 3;
const daysBetween = (a: string, b: string) => Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / 86_400_000);

export const reportQuerySchema = z.object({
  from: ymd.optional(), to: ymd.optional(),
  by: z.string().trim().max(20).optional(),
}).superRefine((q, ctx) => {
  if (!!q.from !== !!q.to) ctx.addIssue({ code: "custom", path: ["to"], message: "Pick both dates" });
  if (q.from && q.to && q.from > q.to) ctx.addIssue({ code: "custom", path: ["to"], message: "The end date is before the start date" });
  if (q.from && q.to && daysBetween(q.from, q.to) > REPORT_MAX_DAYS) ctx.addIssue({ code: "custom", path: ["to"], message: "Pick three years or less" });
});
export type ReportQuery = z.infer<typeof reportQuerySchema>;

export const REPORT_RANGES = ["this-month", "last-month", "last-30", "last-90", "this-year", "last-year", "last-12-months"] as const;
export type ReportRangeKey = (typeof REPORT_RANGES)[number];
export const REPORT_RANGE_LABELS: Record<ReportRangeKey, string> = {
  "this-month": "This month", "last-month": "Last month", "last-30": "Last 30 days", "last-90": "Last 90 days",
  "this-year": "This year", "last-year": "Last year", "last-12-months": "Last 12 months",
};
const plusDays = (d: string, n: number) => new Date(Date.parse(`${d}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);
const lastOfMonth = (y: number, m: number) => new Date(Date.UTC(y, m, 0)).toISOString().slice(0, 10);
/** The dates a ready-made range covers, counted from today (the company's own today). */
export function reportRange(key: ReportRangeKey, today: string): { from: string; to: string } {
  const y = Number(today.slice(0, 4)), m = Number(today.slice(5, 7));
  const pad = (n: number) => String(n).padStart(2, "0");
  switch (key) {
    case "this-month": return { from: `${y}-${pad(m)}-01`, to: today };
    case "last-month": { const py = m === 1 ? y - 1 : y, pm = m === 1 ? 12 : m - 1; return { from: `${py}-${pad(pm)}-01`, to: lastOfMonth(py, pm) }; }
    case "last-30": return { from: plusDays(today, -29), to: today };
    case "last-90": return { from: plusDays(today, -89), to: today };
    case "this-year": return { from: `${y}-01-01`, to: today };
    case "last-year": return { from: `${y - 1}-01-01`, to: `${y - 1}-12-31` };
    case "last-12-months": { const sy = m === 12 ? y : y - 1, sm = m === 12 ? 1 : m + 1; return { from: `${sy}-${pad(sm)}-01`, to: today }; }
  }
}
/** "2026-03" as "Mar 2026". */
export function monthLabel(month: string) {
  return new Date(`${month}-15T12:00:00Z`).toLocaleDateString("en-US", { month: "short", year: "numeric", timeZone: "UTC" });
}
/** Every month from one day's month to another's, oldest first ("2026-01", "2026-02"…). */
export function monthsBetween(from: string, to: string): string[] {
  const out: string[] = [];
  let y = Number(from.slice(0, 4)), m = Number(from.slice(5, 7));
  const ey = Number(to.slice(0, 4)), em = Number(to.slice(5, 7));
  while (y < ey || (y === ey && m <= em)) { out.push(`${y}-${String(m).padStart(2, "0")}`); m++; if (m > 12) { m = 1; y++; } if (out.length > 600) break; }
  return out;
}

/* ───────────── The table ───────────── */

export type ReportColumnKind = "count" | "money" | "percent" | "hours" | "number" | "days";
export interface ReportColumn { key: string; label: string; kind: ReportColumnKind; /** What the number is, for the heading's hover text. */ hint?: string }
export interface ReportRow {
  key: string; label: string;
  /** A second line under the label (an address, a unit). */
  sub?: string | null;
  /** Where the label goes when clicked (a customer, a property, an invoice). */
  href?: string | null;
  values: Record<string, number | null>;
}
export interface ReportResult {
  name: ReportName; title: string; by: string; byLabel: string;
  /** Null for a report that's as of today. */
  from: string | null; to: string | null; today: string;
  columns: ReportColumn[]; rows: ReportRow[];
  totals: Record<string, number | null>;
  /** What the numbers mean and what's left out, in plain words. */
  notes: string[];
}

/** A number the way its column writes it; blank when there's nothing to say. */
export function formatReportValue(kind: ReportColumnKind, v: number | null | undefined): string {
  if (v == null || !Number.isFinite(v)) return "";
  switch (kind) {
    case "money": return formatMoney(Math.round(v));
    case "percent": return `${(Math.round(v * 10) / 10).toLocaleString("en-US", { maximumFractionDigits: 1 })}%`;
    case "hours": return (Math.round(v * 10) / 10).toLocaleString("en-US", { minimumFractionDigits: 1, maximumFractionDigits: 1 });
    case "days": return (Math.round(v * 10) / 10).toLocaleString("en-US", { maximumFractionDigits: 1 });
    case "number": return (Math.round(v * 100) / 100).toLocaleString("en-US", { maximumFractionDigits: 2 });
    case "count": return Math.round(v).toLocaleString("en-US");
  }
}
/** Part of a whole as a percentage; null when there's no whole. */
export const percentOf = (part: number, whole: number): number | null => (whole > 0 ? Math.round((part / whole) * 1000) / 10 : null);

/** The report as a spreadsheet (CSV): money in dollars, percentages as numbers, then the totals line. */
export function reportCsv(r: ReportResult): string {
  const q = (s: string) => (/[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s);
  const cell = (c: ReportColumn, v: number | null | undefined) => (v == null ? "" : c.kind === "money" ? (v / 100).toFixed(2) : String(Math.round(v * 100) / 100));
  const lines = [
    [q(r.byLabel), ...r.columns.map((c) => q(c.label))].join(","),
    ...r.rows.map((row) => [q(row.sub ? `${row.label} (${row.sub})` : row.label), ...r.columns.map((c) => cell(c, row.values[c.key]))].join(",")),
    [q("Total"), ...r.columns.map((c) => cell(c, r.totals[c.key]))].join(","),
  ];
  return lines.join("\n");
}
