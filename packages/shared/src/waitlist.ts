import { z } from "./zodCompat";

/**
 * The waiting list (from the Crewdesk plan): every service that needs doing but has no date yet.
 * Each has a window: it's eligible from its release date (and, when its round says so, a minimum
 * number of days after the property's last service), and due by a date. Badges say what to watch.
 */

export const PRIORITIES = ["low", "normal", "high"] as const;
export type Priority = (typeof PRIORITIES)[number];
export const PRIORITY_LABELS: Record<Priority, string> = { low: "Low", normal: "Normal", high: "High" };

/** How a customer wants to hear before a visit: their Pre Visit Notification. */
export const NOTIFY_BEFORE = ["none", "text", "email", "call"] as const;
export type NotifyBefore = (typeof NOTIFY_BEFORE)[number];
export const NOTIFY_BEFORE_LABELS: Record<NotifyBefore, string> = { none: "No notice", text: "Text ahead", email: "Email ahead", call: "Call ahead" };

/** Why a scheduled service went back to the waiting list. */
export const BACK_REASONS = ["rain", "wind", "no_access", "customer", "other"] as const;
export const BACK_REASON_LABELS: Record<(typeof BACK_REASONS)[number], string> = { rain: "Rain", wind: "Wind", no_access: "No access", customer: "Customer asked", other: "Other" };
/** The reason as the customer reads it, after "because of" (the {{EVENT_CHANGE_REASON}} fill-in). */
export const BACK_REASON_PHRASES: Record<(typeof BACK_REASONS)[number], string> = { rain: "rain", wind: "wind", no_access: "not being able to get in", customer: "your request", other: "a change in our schedule" };

/** Days before the due-by date that a service counts as closing. */
export const CLOSING_DAYS = 7;

const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Use a date like 2026-04-15");
const hhmm = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, "Use a time like 13:00");
const blankToNull = (v: unknown) => (typeof v === "string" && v.trim() === "" ? null : v);

/** The window fields on a work order (also on its form). */
export const waitWindowFields = {
  /** When it can first be done (its release date); empty = now. */
  releaseOn: z.preprocess(blankToNull, isoDate.nullable()).optional(),
  /** When its window closes. */
  dueBy: z.preprocess(blankToNull, isoDate.nullable()).optional(),
  /** At least this many days after the property's last service (e.g. 21 between rounds). */
  minDaysAfterLast: z.preprocess(blankToNull, z.coerce.number().int().min(1).max(365).nullable()).optional(),
  priority: z.enum(PRIORITIES).default("normal"),
  /** An appointment window, e.g. after 13:00 (start only) or 9:00–12:00. */
  windowStart: z.preprocess(blankToNull, hhmm.nullable()).optional(),
  windowEnd: z.preprocess(blankToNull, hhmm.nullable()).optional(),
};

export function checkWaitWindow(v: { releaseOn?: string | null; dueBy?: string | null; windowStart?: string | null; windowEnd?: string | null }, add: (path: string, message: string) => void) {
  if (v.releaseOn && v.dueBy && v.dueBy < v.releaseOn) add("dueBy", "The due-by date can't be before it's eligible");
  if (v.windowStart && v.windowEnd && v.windowEnd <= v.windowStart) add("windowEnd", "The window must end after it starts");
}

const addDays = (d: string, n: number) => new Date(Date.parse(`${d}T12:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);
export const daysBetween = (a: string, b: string) => Math.round((Date.parse(`${b}T12:00:00Z`) - Date.parse(`${a}T12:00:00Z`)) / 86_400_000);

/**
 * The first date it may be done: its release date, or the property's last service plus the
 * minimum days, whichever is later (null = any time).
 */
export function eligibleFrom(o: { releaseOn: string | null; minDaysAfterLast: number | null; lastServiceOn: string | null }): string | null {
  const byGap = o.minDaysAfterLast && o.lastServiceOn ? addDays(o.lastServiceOn, o.minDaysAfterLast) : null;
  if (!o.releaseOn) return byGap;
  if (!byGap) return o.releaseOn;
  return byGap > o.releaseOn ? byGap : o.releaseOn;
}

export type WaitBadge = "callback" | "missed" | "closing" | "early" | "needs_card" | "dog" | "text_ahead" | "email_ahead" | "call_ahead" | "high";
export const BADGE_LABELS: Record<WaitBadge, string> = {
  callback: "Callback", missed: "Missed", closing: "Closing", early: "Too early", needs_card: "Needs card", dog: "Dog", text_ahead: "Text ahead", email_ahead: "Email ahead", call_ahead: "Call ahead", high: "High priority",
};
export const BADGE_HINTS: Record<WaitBadge, string> = {
  callback: "A callback: a return visit, at no charge, to put right a service already done",
  missed: "Its due-by date has passed", closing: `Its window closes within ${CLOSING_DAYS} days`, early: "Before its eligible-from date (minimum days since the last service)",
  needs_card: "No card or bank account on file, and one is required", dog: "There's a dog at the property", text_ahead: "Text the customer before the visit", email_ahead: "Email the customer before the visit",
  call_ahead: "Call the customer before the visit", high: "High priority",
};

/** The badges for one waiting service, in the order they matter. */
export function waitBadges(o: { today: string; dueBy: string | null; eligible: string | null; needsCard: boolean; pets: string | null; notify: NotifyBefore; priority: Priority; callback?: boolean }): WaitBadge[] {
  const b: WaitBadge[] = [];
  if (o.callback) b.push("callback");
  if (o.dueBy && o.dueBy < o.today) b.push("missed");
  else if (o.dueBy && daysBetween(o.today, o.dueBy) <= CLOSING_DAYS) b.push("closing");
  if (o.eligible && o.eligible > o.today) b.push("early");
  if (o.needsCard) b.push("needs_card");
  if (o.priority === "high") b.push("high");
  if (o.pets && /\bdogs?\b/i.test(o.pets)) b.push("dog");
  if (o.notify === "text") b.push("text_ahead");
  if (o.notify === "email") b.push("email_ahead");
  if (o.notify === "call") b.push("call_ahead");
  return b;
}

/** Minutes from lawn size: setup plus minutes per 1,000 sq ft (e.g. 5 + 3/1,000: a 10,000 sq ft lawn ≈ 35 min). */
export function sizeMinutes(rate: { setupMinutes: number | null; minutesPer1000: number | null }, sqFt: number | null): number | null {
  if (rate.setupMinutes == null && rate.minutesPer1000 == null) return null;
  return Math.round((rate.setupMinutes ?? 0) + ((rate.minutesPer1000 ?? 0) * (sqFt ?? 0)) / 1000);
}

/**
 * Minutes from the property's own visits (newest first, each Start to Complete): an average of the last 5,
 * recent ones counting more. From three visits on, any far off the usual are left out (and counted, to flag).
 * One timed visit is enough: the real times replace the typed hours or the size estimate from then on.
 */
export function historyMinutes(durations: number[]): { minutes: number | null; used: number; leftOut: number } {
  const recent = durations.filter((d) => d > 0).slice(0, 8);
  if (!recent.length) return { minutes: null, used: 0, leftOut: 0 };
  const sorted = [...recent].sort((a, b) => a - b);
  const median = sorted[Math.floor(sorted.length / 2)];
  const kept = recent.filter((d) => recent.length < 3 || (d <= median * 2.5 && d >= median * 0.4)).slice(0, 5);
  const weights = kept.map((_, i) => kept.length - i);
  const avg = kept.reduce((s, d, i) => s + d * weights[i], 0) / weights.reduce((a, b) => a + b, 0);
  return { minutes: Math.round(avg), used: kept.length, leftOut: recent.length - kept.length };
}

/** Two techs on one stop take this share of one tech's time, unless the company sets its own (Settings → Company Defaults → Scheduling). */
export const DEFAULT_TWO_TECH_PERCENT = 60;

/**
 * The share of one tech's time a stop takes with this many techs on it: 1 for one tech, the company's two-tech
 * figure for two (three or more count as two until there's a figure for them). Stop times are turned into one-tech
 * minutes with it (a 24-minute two-tech stop at 60% is 40 one-tech minutes), and estimates back into the crew's.
 */
export const crewFactor = (techs: number, twoTechPercent: number = DEFAULT_TWO_TECH_PERCENT) => (techs >= 2 ? Math.min(100, Math.max(20, twoTechPercent)) / 100 : 1);

const median = (xs: number[]) => {
  const s = [...xs].sort((a, b) => a - b);
  return s.length % 2 ? s[(s.length - 1) / 2] : (s[s.length / 2 - 1] + s[s.length / 2]) / 2;
};
/** The windows the running two-tech figure is shown for. */
export const TWO_TECH_PERIODS = [
  { key: "30", label: "Last 30 days", days: 30 },
  { key: "90", label: "Last 90 days", days: 90 },
  { key: "365", label: "Last 12 months", days: 365 },
] as const;
/** Fewer two-tech stops than this in a window and no figure is given for it yet. */
export const TWO_TECH_MIN_STOPS = 3;

/** One finished stop, for the running two-tech figure: what it counted for, how many were on it, its lawn-size estimate. */
export type CrewStop = { property: string; services: string; techs: number; minutes: number; size: number | null; at: number };

/**
 * What two techs are actually taking, as a share of one tech's time, kept up to date from the company's own stops.
 * Each two-tech stop is compared with what one tech takes there: the property's own one-tech stops of the same
 * services when it has them, else its lawn-size estimate, adjusted by how the company's one-tech stops compare with
 * their estimates (per service when there are 5 or more, else overall). The middle of those, per window.
 */
export function twoTechRunning(stops: CrewStop[], now: number) {
  const one = stops.filter((s) => s.techs === 1 && s.minutes > 0);
  const place = (s: CrewStop) => `${s.property}|${s.services}`;
  const byPlace = new Map<string, number[]>();
  for (const s of one) byPlace.set(place(s), [...(byPlace.get(place(s)) ?? []), s.minutes]);
  const vsSize = (xs: CrewStop[]) => xs.filter((s) => s.size != null && s.size > 0).map((s) => s.minutes / s.size!);
  const overall = vsSize(one);
  const perService = new Map<string, number>();
  for (const key of new Set(one.map((s) => s.services))) {
    const r = vsSize(one.filter((s) => s.services === key));
    if (r.length >= 5) perService.set(key, median(r));
  }
  const adjust = (key: string) => perService.get(key) ?? (overall.length ? median(overall) : null);
  const ratios = stops.filter((s) => s.techs === 2 && s.minutes > 0).map((s) => {
    const own = byPlace.get(place(s));
    const k = adjust(s.services);
    const base = own ? median(own) : s.size != null && s.size > 0 && k != null ? s.size * k : null;
    return base ? { at: s.at, ratio: s.minutes / base } : null;
  }).filter((x): x is { at: number; ratio: number } => !!x);
  return TWO_TECH_PERIODS.map((p) => {
    const rs = ratios.filter((r) => r.at >= now - p.days * 86_400_000).map((r) => r.ratio);
    return { key: p.key, label: p.label, percent: rs.length >= TWO_TECH_MIN_STOPS ? Math.round(median(rs) * 100) : null, stops: rs.length };
  });
}

/** Stops Completed within this long of each other were finished together. */
export const TOGETHER_MS = 2 * 60_000;

/**
 * The minutes each stop counts for, for one group of side-by-side stops (the same crew or people, on site at
 * overlapping times; one tech or two alike). In the order they were Completed, each is timed from the later of its
 * Arrived and the group's previous Completed; stops Completed within two minutes of each other share that time by
 * `weight` (their lawn-size estimates; equal when any is missing). Arrived on two at 9:00, Completed at 9:30 and
 * 10:00: 30 minutes each. Both Completed at 10:00, a 35-minute and a 20-minute lawn: about 38 and 22.
 */
export function stopShares(stops: { id: string; start: number; end: number; weight: number | null }[]): Map<string, number> {
  const out = new Map<string, number>();
  const sorted = [...stops].sort((a, b) => a.end - b.end);
  const batches: (typeof sorted)[] = [];
  for (const s of sorted) {
    const last = batches[batches.length - 1];
    if (last && s.end - last[last.length - 1].end <= TOGETHER_MS) last.push(s);
    else batches.push([s]);
  }
  let prevEnd = -Infinity;
  for (const b of batches) {
    const end = Math.max(...b.map((s) => s.end));
    const begin = Math.max(prevEnd, Math.min(...b.map((s) => s.start)));
    const total = Math.max(0, end - begin) / 60_000;
    const weighed = b.every((s) => s.weight != null && s.weight > 0);
    const sum = weighed ? b.reduce((t, s) => t + s.weight!, 0) : b.length;
    for (const s of b) out.set(s.id, Math.round((total * (weighed ? s.weight! : 1) / sum) * 10) / 10);
    prevEnd = end;
  }
  return out;
}

const ids = z.array(z.string().guid()).min(1, "Select at least one").max(500);

/** "Edit work orders": schedule the selection. */
export const waitScheduleSchema = z.object({
  visitIds: ids,
  date: isoDate,
  crewId: z.preprocess(blankToNull, z.string().guid().nullable()).optional(),
  windowStart: z.preprocess(blankToNull, hhmm.nullable()).optional(),
  windowEnd: z.preprocess(blankToNull, hhmm.nullable()).optional(),
  /** Make the crew the property's preferred crew. */
  makePreferred: z.boolean().default(false),
  /** Text the customers who want a text ahead (when texting is connected). */
  notify: z.boolean().default(false),
  /** Put on the day as pending dispatch: off the techs' phones, no notices or automations, until confirmed. */
  pending: z.boolean().default(false),
  /** Needed when any are before their eligible-from date: why it's OK. */
  earlyReason: z.preprocess(blankToNull, z.string().trim().max(300).nullable()).optional(),
});
export type WaitScheduleInput = z.infer<typeof waitScheduleSchema>;

export const waitBackSchema = z.object({
  visitIds: ids,
  reason: z.enum(BACK_REASONS),
  note: z.preprocess(blankToNull, z.string().trim().max(300).nullable()).optional(),
});

export const waitBulkSchema = z.object({
  visitIds: ids,
  action: z.enum(["skip", "delete", "priority"]),
  reason: z.preprocess(blankToNull, z.string().trim().max(300).nullable()).optional(),
  priority: z.enum(PRIORITIES).optional(),
}).superRefine((v, ctx) => {
  if (v.action === "skip" && !v.reason) ctx.addIssue({ code: "custom", path: ["reason"], message: "Say why they're skipped" });
  if (v.action === "priority" && !v.priority) ctx.addIssue({ code: "custom", path: ["priority"], message: "Pick the priority" });
});

/** How narrow and how wide a list column can be dragged, in pixels. */
export const COLUMN_WIDTH_MIN = 48;
export const COLUMN_WIDTH_MAX = 720;
/** Widths worth keeping: whole pixels inside the limits, for columns that exist. */
export function cleanWidths(widths: Record<string, unknown> | null | undefined, known?: (key: string) => boolean): Record<string, number> {
  const out: Record<string, number> = {};
  for (const [k, v] of Object.entries(widths ?? {})) {
    if (typeof v !== "number" || !Number.isFinite(v) || (known && !known(k))) continue;
    out[k] = Math.min(COLUMN_WIDTH_MAX, Math.max(COLUMN_WIDTH_MIN, Math.round(v)));
  }
  return out;
}

/** A saved view of a list: its filters, columns and sort, for everyone or just you. */
export const savedViewSchema = z.object({
  page: z.enum(["waitlist", "dispatch"]),
  name: z.string().trim().min(1, "Name the view").max(80),
  shared: z.boolean().default(false),
  config: z.object({
    filters: z.array(z.object({ key: z.string().max(40), value: z.string().max(200) })).max(30).default([]),
    columns: z.array(z.string().max(40)).max(40).default([]),
    sort: z.object({ key: z.string().max(40), dir: z.enum(["asc", "desc"]) }).nullable().default(null),
    /** Column widths in pixels, for the columns that were dragged wider or narrower. */
    widths: z.record(z.string().max(60), z.number().int().min(COLUMN_WIDTH_MIN).max(COLUMN_WIDTH_MAX)).optional(),
  }),
});
export type SavedViewInput = z.infer<typeof savedViewSchema>;
/** Changing a saved view: a new name, or sharing it with everyone (an admin can also take a shared one back for themselves). */
export const savedViewUpdateSchema = z.object({ name: z.string().trim().min(1, "Name the view").max(80).optional(), shared: z.boolean().optional() })
  .refine((v) => v.name !== undefined || v.shared !== undefined, "Nothing to change");
/** Pinning a saved view to your own side menu, or taking it off. */
export const savedViewPinSchema = z.object({ pinned: z.boolean() });
/** The most views one person can pin (the menu stays a menu). */
export const PINNED_VIEWS_MAX = 8;

/** Rate fields on a service type (for time estimates). */
export const serviceRateFields = {
  setupMinutes: z.preprocess(blankToNull, z.coerce.number().int().min(0).max(600).nullable()).optional(),
  minutesPer1000: z.preprocess(blankToNull, z.coerce.number().min(0).max(120).nullable()).optional(),
};
