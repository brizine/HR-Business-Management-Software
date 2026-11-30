import { z } from "zod";
import { distanceMeters } from "./location";

/**
 * The KPI Cockpit: how the business is doing at a glance. Each number comes with its last 12 months
 * (oldest first, ending with this month) for a small trend line.
 */

/** A value per month for the trend line: one per month in `KpiCockpit.months`, null for a month with nothing to go on. */
export type KpiMonths = (number | null)[];

/** One row of the first table: the last 30 days, and the 12 months' trend. */
export interface KpiRolling { last30: number | null; months: KpiMonths }

export interface KpiWeek { from: string; to: string; hours: number; capacity: number }

export interface KpiCockpit {
  today: string;
  /** "2025-12" … "2026-11": the trend lines' months, oldest first. */
  months: string[];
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
  /** Percent of the running recurring packages cancelled in the month. */
  attrition: { thisMonth: number | null; months: KpiMonths };
  /** Everything ever collected from customers with recurring packages, per such customer. */
  lifetimeValueRecurringCents: number | null;
  /** Collected over the last 12 months, per paying customer: those with recurring packages, and the rest. */
  annualValueRecurringCents: number | null;
  annualValueProjectCents: number | null;
  /** Budgeted hours and invoiceable revenue scheduled (tax, level billing and "no invoice" work orders left out). */
  potential: { today: KpiPeriod; tomorrow: KpiPeriod; thisWeek: KpiPeriod };
  /** Straight-line miles from the business address: the average over the last 30 days' work, and the farthest property served in 12 months. */
  serviceArea: { hasBusinessAddress: boolean; averageMiles: number | null; radiusMiles: number | null };
  /** People who count toward capacity (Dispatch → capacity), the budgeted hours each can take in a week, and in all. */
  capacity: { employees: number; hoursPerEmployee: number; weeklyHours: number };
  /** The next 4 weeks (Sunday to Saturday, starting next Sunday): budgeted hours scheduled against capacity. */
  bookedOut: { weeks: KpiWeek[]; until: string | null; fullThrough: string | null };
  /** Paid invoices over the last 12 months by service: the top 5, then everything else as "Other". */
  revenueByService: { name: string; cents: number }[];
  /** Collected per hour on the time clock (cents an hour). */
  effectiveRate: { thisMonth: number | null; months: KpiMonths };
  /** The average completed work order, one-time and recurring (cents). */
  averageProject: { thisMonth: number | null; months: KpiMonths };
  averageRecurring: { thisMonth: number | null; months: KpiMonths };
  /** Collected (payments and prepayments, less refunds), by month (cents). */
  monthRevenue: { thisMonth: number | null; months: KpiMonths };
  /** Completed work over the last 12 months: recurring and one-time (cents). */
  recurringVsProject: { recurringCents: number; projectCents: number };
}

export interface KpiPeriod { from: string; to: string; hours: number; cents: number }

/** The date the office says it's booked out until (empty clears it). */
export const bookedOutUntilSchema = z.object({ until: z.union([z.string().regex(/^\d{4}-\d{2}-\d{2}$/), z.literal(""), z.null()]) });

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

/** Straight-line miles between two points. */
export const milesBetween = (a: { lat: number; lng: number }, b: { lat: number; lng: number }) => distanceMeters(a, b) / 1609.344;
