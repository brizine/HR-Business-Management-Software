import { z } from "./zodCompat";
import { distanceMeters } from "./location";

/**
 * The KPI Cockpit: how the business is doing at a glance. Each number comes with its last 12 months
 * (oldest first, ending with the window's month) for a small trend line. Filters narrow every number
 * at once (dates, a tag, a service, a Map Code, a tech), and each number opens the list behind it.
 */

/** A value per month for the trend line: one per month in `KpiCockpit.months`, null for a month with nothing to go on. */
export type KpiMonths = (number | null)[];

/** One row of the first table: the window's figure (the last 30 days, or the dates picked), and the 12 months' trend. */
export interface KpiRolling { value: number | null; months: KpiMonths }

export interface KpiWeek { from: string; to: string; hours: number; capacity: number }
export interface KpiRange { from: string; to: string }

export interface KpiCockpit {
  today: string;
  /** "2025-12" … "2026-11": the trend lines' months, oldest first. */
  months: string[];
  /** The first table's window: the last 30 days, or the dates picked (`custom`). */
  window: KpiRange & { custom: boolean };
  /** "This month" (the dates picked, when picked). */
  monthWindow: KpiRange;
  /** The trailing 12 months (the dates picked, when picked). */
  yearWindow: KpiRange;
  filters: KpiFilters;
  /** Days from sending an estimate to its acceptance (estimates accepted in the window). */
  timeToClose: KpiRolling;
  /** Percent of the estimates sent in the window that were accepted. */
  closeRatio: KpiRolling;
  /** Days from the request (or the estimate's start, when no request date was entered) to sending the estimate. */
  leadResponse: KpiRolling;
  /** Days from sending an invoice to its payment in full (invoices paid in the window; prepaid ones aren't counted). */
  timeToGetPaid: KpiRolling;
  /** Budgeted hours as a percent of the hours actually on site, for completed work orders in the window. */
  laborEfficiency: KpiRolling;
  /** Percent of the running recurring packages cancelled in the month (or the dates picked). */
  attrition: { thisMonth: number | null; months: KpiMonths };
  /** Everything ever collected from customers with recurring work, per paying customer. */
  lifetimeValueRecurringCents: number | null;
  /** Collected over the year window, per paying customer: those with recurring work, and the rest. */
  annualValueRecurringCents: number | null;
  annualValueProjectCents: number | null;
  /** Budgeted hours and invoiceable revenue scheduled (tax, level billing and "no invoice" work orders left out). */
  potential: { today: KpiPeriod; tomorrow: KpiPeriod; thisWeek: KpiPeriod };
  /** Straight-line miles from the business address: the average over the window's completed work, and the farthest property worked at in the year window. */
  serviceArea: { hasBusinessAddress: boolean; averageMiles: number | null; radiusMiles: number | null };
  /** People who count toward capacity (Dispatch → capacity), the budgeted hours each can take in a week, and in all. */
  capacity: { employees: number; hoursPerEmployee: number; weeklyHours: number };
  /** The next 4 weeks (Sunday to Saturday, starting next Sunday): budgeted hours scheduled against capacity. */
  bookedOut: { weeks: KpiWeek[]; until: string | null; fullThrough: string | null };
  /** Paid invoices over the year window by service: the top 5, then everything else as "Other". */
  revenueByService: { name: string; cents: number }[];
  /** Collected per hour on the time clock (cents an hour). `unavailable`: why it can't be worked out with these filters. */
  effectiveRate: { thisMonth: number | null; months: KpiMonths; unavailable: string | null };
  /** The average completed work order, one-time and recurring (cents). */
  averageProject: { thisMonth: number | null; months: KpiMonths };
  averageRecurring: { thisMonth: number | null; months: KpiMonths };
  /**
   * Collected (payments and prepayments, less refunds), cents: the month (or the dates picked) and the same
   * dates a year earlier; each month and the same month a year earlier; the year to date and last year's.
   */
  monthRevenue: {
    thisMonth: number | null; lastYear: number | null; months: KpiMonths; lastYearMonths: KpiMonths;
    yearToDate: KpiRange & { cents: number; lastYearCents: number };
    /** The first payment recorded in Crewdesk (null: none), so "nothing last year" can say why. */
    firstPaymentOn: string | null;
  };
  /** Completed work over the year window: recurring and one-time (cents). */
  recurringVsProject: { recurringCents: number; projectCents: number };
}

export interface KpiPeriod { from: string; to: string; hours: number; cents: number }

/** The date the office says it's booked out until (empty clears it). */
export const bookedOutUntilSchema = z.object({ until: z.union([z.string().regex(/^\d{4}-\d{2}-\d{2}$/), z.literal(""), z.null()]) });

const ymd = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Use a date like 2026-11-30");
const blank = (v: unknown) => (v === "" || v === null ? undefined : v);
const opt = <T extends z.ZodTypeAny>(t: T) => z.preprocess(blank, t.optional());

/** The cockpit's filters, as they come in a link: a date range (both ends), and one tag, service, Map Code or tech. */
export const kpiFiltersSchema = z.object({
  from: opt(ymd), to: opt(ymd),
  tagId: opt(z.string().guid()), serviceTypeId: opt(z.string().guid()),
  mapCode: opt(z.string().trim().max(40)), employeeId: opt(z.string().guid()),
}).superRefine((f, ctx) => {
  if (!!f.from !== !!f.to) ctx.addIssue({ code: "custom", path: ["to"], message: "Pick both dates" });
  if (f.from && f.to && f.from > f.to) ctx.addIssue({ code: "custom", path: ["to"], message: "The end date is before the start date" });
});
export type KpiFilters = z.infer<typeof kpiFiltersSchema>;

/** Which number's list to open. */
export const KPI_DETAILS = [
  "timeToClose", "closeRatio", "leadResponse", "timeToGetPaid", "laborEfficiency",
  "attrition", "lifetimeValueRecurring", "annualValueRecurring", "annualValueProject",
  "potential", "serviceArea", "capacity", "bookedOut", "revenueByService",
  "effectiveRate", "averageProject", "averageRecurring", "monthRevenue", "recurringVsProject",
] as const;
export type KpiDetailName = (typeof KPI_DETAILS)[number];

/**
 * A number's list: the filters, plus `month` (a point on a trend line or a month's bar), `week` (a Booked
 * Out bar, its Sunday), `service` (a slice of Revenue by Service), `part` (recurring or project) or `period`.
 */
export const kpiDetailSchema = z.object({
  metric: z.enum(KPI_DETAILS),
  month: opt(z.string().regex(/^\d{4}-\d{2}$/)),
  week: opt(ymd),
  service: opt(z.string().max(200)),
  part: opt(z.enum(["recurring", "project"])),
  period: opt(z.enum(["today", "tomorrow", "week"])),
  lastYear: z.preprocess((v) => v === "1" || v === "true" || v === true, z.boolean()).default(false),
});
export type KpiDetailQuery = z.infer<typeof kpiDetailSchema>;

export type KpiCellKind = "text" | "date" | "money" | "days" | "hours" | "pct" | "miles" | "num";
export interface KpiColumn { key: string; label: string; kind: KpiCellKind }
export interface KpiDetailRow { href: string | null; cells: Record<string, string | number | null> }
/** A number's list, ready to show: its title, the window, columns, rows (each linking to its record) and what they add up to. */
export interface KpiDetail { title: string; sub: string; summary: string | null; columns: KpiColumn[]; rows: KpiDetailRow[]; more: number; link: { href: string; label: string } | null }

/**
 * Whether the trend is going the right way: the last month against the one before it. `better` says
 * which way is good ("down" for times, "up" for the rest). "none" when either month has nothing.
 */
export function kpiTrend(months: KpiMonths, better: "up" | "down"): "good" | "bad" | "flat" | "none" {
  const a = months[months.length - 2], b = months[months.length - 1];
  if (a == null || b == null) return "none";
  if (b === a) return "flat";
  return (b > a) === (better === "up") ? "good" : "bad";
}

/** "2026-11" → "Nov 2026" (short: "Nov"). */
export function kpiMonthLabel(month: string, short = false) {
  const [y, m] = month.split("-").map(Number);
  const name = new Date(Date.UTC(y, m - 1, 1)).toLocaleDateString("en-US", { month: "short", timeZone: "UTC" });
  return short ? name : `${name} ${y}`;
}

/** The 12 months ending with the one `today` falls in, oldest first. */
export function kpiMonths(today: string): string[] {
  const [y, m] = today.split("-").map(Number);
  return Array.from({ length: 12 }, (_, i) => {
    const d = new Date(Date.UTC(y, m - 12 + i, 1));
    return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}`;
  });
}

/** The same date a year earlier (Feb 29 → Feb 28). Works on "YYYY-MM" too. */
export function yearEarlier(d: string) {
  const y = String(Number(d.slice(0, 4)) - 1).padStart(4, "0");
  const rest = d.slice(4);
  return rest === "-02-29" ? `${y}-02-28` : `${y}${rest}`;
}

/** The last day of a "YYYY-MM". */
export function monthEnd(month: string) {
  const [y, m] = month.split("-").map(Number);
  return new Date(Date.UTC(y, m, 0)).toISOString().slice(0, 10);
}

/** "Nov 1 – Nov 30, 2026", "Dec 28, 2025 – Jan 3, 2026", or one day. */
export function kpiRangeLabel(r: KpiRange) {
  const f = (d: string, year: boolean) => new Date(`${d}T12:00:00Z`).toLocaleDateString("en-US", { month: "short", day: "numeric", ...(year ? { year: "numeric" } : {}), timeZone: "UTC" });
  if (r.from === r.to) return f(r.from, true);
  return r.from.slice(0, 4) === r.to.slice(0, 4) ? `${f(r.from, false)} – ${f(r.to, true)}` : `${f(r.from, true)} – ${f(r.to, true)}`;
}

/** Straight-line miles between two points. */
export const milesBetween = (a: { lat: number; lng: number }, b: { lat: number; lng: number }) => distanceMeters(a, b) / 1609.344;
