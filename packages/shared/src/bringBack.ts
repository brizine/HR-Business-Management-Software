import { z } from "./zodCompat";
import { formatMoney } from "./money";

/**
 * Bringing back what was cancelled. When a customer, a property or a package is cancelled, the work still to come is
 * kept (work orders marked Cancelled, the package with its rounds and prices). If they sign up again, the office picks
 * what comes back: packages restart with the rounds still to come, work orders go back on the waiting list, and
 * repeating work orders carry on. Each can come back at the price it had or at today's.
 */

/** "old": the price it had. "current": today's price for the same service and lawn. */
export const BRING_BACK_PRICES = ["old", "current"] as const;
export type BringBackPrices = (typeof BRING_BACK_PRICES)[number];

const pick = z.object({ id: z.string().guid(), prices: z.enum(BRING_BACK_PRICES).default("old") });

export const bringBackSchema = z.object({
  packages: z.array(pick).max(200).default([]),
  workOrders: z.array(pick).max(500).default([]),
  series: z.array(pick).max(200).default([]),
}).superRefine((b, ctx) => {
  if (!b.packages.length && !b.workOrders.length && !b.series.length) ctx.addIssue({ code: "custom", path: ["packages"], message: "Tick what to bring back" });
});
export type BringBackInput = z.infer<typeof bringBackSchema>;

export type BringBackKind = "package" | "workOrder" | "series";

/** One thing that was cancelled and can come back (or can't: `blocked` says why, and it's shown for its history). */
export interface BringBackItem {
  kind: BringBackKind;
  id: string;
  /** The package's name, or the work order's title. */
  title: string;
  /** "WO-1042", "Every week", "2027 season". */
  detail: string | null;
  property: { id: string; address: string; inactive: boolean } | null;
  /** Who it was for. */
  customer: { id: string; name: string };
  cancelled: { reason: string | null; effectiveDate: string | null; at: string | null };
  /** The day a work order had when it was cancelled. */
  wasOn: string | null;
  notes: string | null;
  /** What comes back, line by line (a package's rounds still to come; a work order's lines), each with its old price and today's. */
  lines: { description: string; quantity: number; oldCents: number; currentCents: number }[];
  /** What it comes to at the prices it had, and at today's (the same when nothing has changed or it can't be told). */
  oldCents: number;
  currentCents: number;
  /** What bringing it back does: "3 rounds back on the waiting list (2 have passed)". */
  comes: string;
  /** Why it can't be brought back. */
  blocked: string | null;
}

export interface BringBackResult {
  packages: number;
  /** Package rounds put on the waiting list. */
  rounds: number;
  /** One-off work orders put back on the waiting list. */
  workOrders: number;
  series: number;
  /** A repeating work order's dated work orders, back on their days or made again. */
  seriesVisits: number;
  /** Inactive properties made active because something at them came back. */
  properties: number;
}

/** "was $45.00, now $48.00", or null when today's price is the same. */
export function priceChangeText(oldCents: number, currentCents: number): string | null {
  return oldCents === currentCents ? null : `was ${formatMoney(oldCents)}, now ${formatMoney(currentCents)}`;
}

/** What was brought back, in a sentence. */
export function bringBackResultText(r: BringBackResult): string {
  const n = (count: number, one: string, many = `${one}s`) => `${count} ${count === 1 ? one : many}`;
  const parts = [
    r.packages > 0 && `${n(r.packages, "package")} (${n(r.rounds, "round")} on the waiting list)`,
    r.workOrders > 0 && `${n(r.workOrders, "work order")} on the waiting list`,
    r.series > 0 && `${n(r.series, "repeating work order")} (${n(r.seriesVisits, "work order")} scheduled)`,
  ].filter((x): x is string => !!x);
  if (!parts.length) return "Nothing was brought back.";
  const list = parts.length > 1 ? `${parts.slice(0, -1).join(", ")} and ${parts[parts.length - 1]}` : parts[0];
  return `Brought back ${list}.${r.properties > 0 ? ` ${n(r.properties, "property", "properties")} made active again.` : ""}`;
}
