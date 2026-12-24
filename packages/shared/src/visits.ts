import { missingOr, z } from "./zodCompat";
import { taxRateSchema } from "./tax";
import { lineAmount } from "./billing";
import { DEFAULT_TODO_COLOR, describeTodoRule, formatDay, normalizeRule, ruleDates, todoRuleSchema, type TodoRule } from "./todos";
import { checkWaitWindow, waitWindowFields } from "./waitlist";
import { chemicalCompletionSchema } from "./chemicalRecords";
import { VISIT_FORMS_MAX } from "./visitForms";
import { lawnAreaFields } from "./lawnArea";
import { treatedAreaField } from "./treatedArea";

/**
 * Work orders: scheduled jobs at a customer's property (Homeworks calls them visits). Each has the
 * services to do (from the price list, priced for the lawn), the crew, a date (or the waitlist), and
 * goes Open → On site → Completed (or Skipped). Completed ones are invoiced. Stored as "visits" so
 * they don't clash with repair orders (which are stored as work_orders).
 */

/** "held": a package's round while the package is paused. It's kept whole, off the waiting list, and goes back on it when the package is resumed. */
export const VISIT_STATUSES = ["open", "on_site", "completed", "skipped", "cancelled", "held"] as const;
export type VisitStatus = (typeof VISIT_STATUSES)[number];
export const VISIT_STATUS_LABELS: Record<VisitStatus, string> = { open: "Open", on_site: "On site", completed: "Completed", skipped: "Skipped", cancelled: "Cancelled", held: "On hold" };
/** How a started job that was stopped for now reads, in place of "On site". */
export const VISIT_STOPPED_LABEL = "Not finished";
/** Kept for its history, and out of the way until it comes back: nothing is done to it meanwhile. */
export const visitSetAside = (status: string) => status === "cancelled" || status === "held";

/** "level": the services a level billing plan covers are billed by the plan's monthly invoices; anything else is invoiced. */
export const VISIT_BILLING = ["invoice", "level", "none"] as const;
export type VisitBilling = (typeof VISIT_BILLING)[number];
export const VISIT_BILLING_LABELS: Record<VisitBilling, string> = { invoice: "Invoice services", level: "Level billing agreement", none: "Don't invoice" };

export const VISIT_SCHEDULING = ["single", "repeat", "waitlist"] as const;
export type VisitScheduling = (typeof VISIT_SCHEDULING)[number];
export const VISIT_SCHEDULING_LABELS: Record<VisitScheduling, string> = {
  single: "One Time Work Order",
  repeat: "Recurring Work Order",
  waitlist: "Waiting List Work Order (no date yet)",
};

/**
 * What "Add work order" asks first, in the order it's asked. Three are a work order's scheduling; a
 * package isn't one work order but a season of rounds, each a work order on the waiting list.
 */
export const WORK_ORDER_TYPES = ["waitlist", "package", "single", "repeat"] as const;
export type WorkOrderType = (typeof WORK_ORDER_TYPES)[number];
export const WORK_ORDER_TYPE_LABELS: Record<WorkOrderType, string> = {
  waitlist: "Waiting List Work Order",
  package: "Package Work Order",
  single: "One Time Work Order",
  repeat: "Recurring Work Order",
};
export const WORK_ORDER_TYPE_HINTS: Record<WorkOrderType, string> = {
  waitlist: "No date yet. It waits on the waiting list until it's scheduled.",
  package: "A season of rounds from a package. Each round goes on the waiting list in its own window.",
  single: "One work order on a date you pick.",
  repeat: "The same work order every so many days, weeks, months or years, until a date.",
};
export const isWorkOrderType = (v: unknown): v is WorkOrderType => (WORK_ORDER_TYPES as readonly unknown[]).includes(v);

export const REPEAT_UNITS = ["day", "week", "month", "year"] as const;
export type RepeatUnit = (typeof REPEAT_UNITS)[number];
/**
 * A series ending on a date runs up to three years and is made up front (up to 200 at a time); one with no end
 * date is made a year ahead and topped up as time passes; one of N work orders is made all at once (up to 200).
 */
export const VISIT_REPEAT_MAX_DAYS = 3 * 366;
export const VISIT_REPEAT_MAX = 200;
export const VISIT_SERIES_HORIZON_DAYS = 366;
/** A series whose last work order is this close (in days) is "ending soon". */
export const VISIT_SERIES_ENDING_DAYS = 30;
export const MONTH_SHORT = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"] as const;

export const visitNumber = (n: number | null | undefined) => (n ? `WO-${n}` : "WO");

const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Use YYYY-MM-DD");
const hhmm = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, "Use HH:MM");
const blankToNull = (v: unknown) => (typeof v === "string" && v.trim() === "" ? null : v);

export const visitLineSchema = z.object({
  serviceTypeId: z.preprocess(blankToNull, z.string().guid().nullable()).optional(),
  description: z.string().trim().min(1, "Name the line item").max(500),
  quantity: z.coerce.number().positive("The quantity must be more than 0").max(100_000).multipleOf(0.01),
  budgetedHours: z.preprocess(blankToNull, z.coerce.number().min(0).max(999).nullable()).optional(),
  unitPriceCents: z.coerce.number().int().min(0, "Prices can't be negative").max(100_000_000),
  /** Sales tax on this line, in percent (0 = not taxed); invoices made from the work order keep it. */
  taxRate: taxRateSchema.default(0),
  /** The part of the lawn the line is for: its price, time and product amounts come from that size. */
  ...lawnAreaFields,
  /** Who decided that part: "line" when set on this line by hand, else where it was inherited from (LawnAreaSource). */
  lawnAreaSource: z.enum(["line", "property_package", "package", "service", "property", "default"]).nullable().optional(),
  /** What it treats (Lawn, Trees & Shrubs, Bare Ground): its chemical record is for that area. */
  ...treatedAreaField,
});
export type VisitLineInput = z.infer<typeof visitLineSchema>;

const visitFields = z.object({
  title: z.string().trim().min(1, "Give the work order a title or description").max(300),
  customerId: z.string(missingOr({ required: "Pick the customer" })).guid({ message: "Pick the customer" }),
  propertyId: z.string(missingOr({ required: "Pick the property" })).guid({ message: "Pick the property" }),
  color: z.string().regex(/^#[0-9a-fA-F]{6}$/, "Pick a color").default(DEFAULT_TODO_COLOR),
  location: z.preprocess(blankToNull, z.string().trim().max(300).nullable()).optional(),
  billing: z.enum(VISIT_BILLING).default("invoice"),
  /** The level billing plan, when billing is "level". */
  levelAgreementId: z.preprocess(blankToNull, z.string().guid().nullable()).optional(),
  lines: z.array(visitLineSchema).max(50).default([]),
  scheduling: z.enum(VISIT_SCHEDULING).default("single"),
  date: z.preprocess(blankToNull, isoDate.nullable()).optional(),
  endDate: z.preprocess(blankToNull, isoDate.nullable()).optional(),
  startTime: z.preprocess(blankToNull, hhmm.nullable()).optional(),
  endTime: z.preprocess(blankToNull, hhmm.nullable()).optional(),
  /** Left empty, it's the line items' budgeted hours added up. */
  budgetedHours: z.preprocess(blankToNull, z.coerce.number().min(0).max(999).nullable()).optional(),
  assigneeIds: z.array(z.string().guid()).max(50).default([]),
  /** From the company's tag list (the same tags as customers and properties). */
  tagIds: z.array(z.string().guid()).max(30).default([]),
  /** The crew it's for (its members are usually the people above). */
  crewId: z.preprocess(blankToNull, z.string().guid().nullable()).optional(),
  /** For the crew (gate, where to start, what to watch for). */
  notes: z.preprocess(blankToNull, z.string().trim().max(5000).nullable()).optional(),
  /**
   * The visit forms the crew fills in on it (Resources → Visit Forms). Left out of a new work
   * order, it gets the forms set to attach automatically; left out of a change, its forms stay.
   */
  formIds: z.array(z.string().guid()).max(VISIT_FORMS_MAX).optional(),
  repeatEvery: z.coerce.number().int().min(1).max(52).default(1),
  repeatUnit: z.enum(REPEAT_UNITS).default("week"),
  repeatUntil: z.preprocess(blankToNull, isoDate.nullable()).optional(),
  /** Months with no work (the off-season): repeats that land in them are left out. */
  offMonths: z.array(z.number().int().min(1).max(12)).max(11).default([]),
  /**
   * How a series repeats (the same rules as recurring to-dos): every N days, weeks on chosen weekdays, months on
   * a day or the Nth weekday, or years; ending on a date, after N work orders, or never. Without it, the older
   * repeatEvery / repeatUnit / repeatUntil above.
   */
  rule: todoRuleSchema.nullable().optional(),
  /** A series' days off (see seriesSkipSchema). */
  skipDates: z.array(isoDate).max(120).optional(),
  skipHolidays: z.boolean().optional(),
  skipMove: z.boolean().optional(),
  // The waiting list window: eligible from, due by, minimum days since the last service, priority, appointment window.
  ...waitWindowFields,
});
type VisitFields = z.infer<typeof visitFields>;

const daysBetween = (a: string, b: string) => Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / 86_400_000);

function checkVisit(v: Partial<VisitFields>, ctx: z.RefinementCtx) {
  if (v.billing === "level" && !v.levelAgreementId) ctx.addIssue({ code: "custom", path: ["levelAgreementId"], message: "Pick the level billing agreement" });
  checkWaitWindow(v, (path, message) => ctx.addIssue({ code: "custom", path: [path], message }));
  const waitlist = v.scheduling === "waitlist";
  if (!waitlist && !v.date) ctx.addIssue({ code: "custom", path: ["date"], message: "Pick the date (or add it to the waitlist)" });
  if (v.endDate && v.date && v.endDate < v.date) ctx.addIssue({ code: "custom", path: ["endDate"], message: "The last day can't be before the first" });
  if (v.endTime && !v.startTime) ctx.addIssue({ code: "custom", path: ["startTime"], message: "Add a start time too" });
  if (v.startTime && v.endTime && (!v.endDate || v.endDate === v.date) && v.endTime <= v.startTime) {
    ctx.addIssue({ code: "custom", path: ["endTime"], message: "The end time must be after the start time" });
  }
  if (v.scheduling === "repeat" && v.rule) {
    if (v.endDate && v.endDate !== v.date) ctx.addIssue({ code: "custom", path: ["endDate"], message: "Recurring work orders are one day each" });
    if (v.date) for (const m of seriesRuleProblems(v.date, v.rule, v.offMonths ?? [])) ctx.addIssue({ code: "custom", path: m.path, message: m.message });
  } else if (v.scheduling === "repeat") {
    if (v.endDate && v.endDate !== v.date) ctx.addIssue({ code: "custom", path: ["endDate"], message: "Recurring work orders are one day each" });
    if (!v.repeatUntil) ctx.addIssue({ code: "custom", path: ["repeatUntil"], message: "Pick the last date it repeats" });
    else if (v.date && v.repeatUntil <= v.date) ctx.addIssue({ code: "custom", path: ["repeatUntil"], message: "Pick a date after the first one" });
    else if (v.date && daysBetween(v.date, v.repeatUntil) > VISIT_REPEAT_MAX_DAYS) ctx.addIssue({ code: "custom", path: ["repeatUntil"], message: "A series can run up to three years" });
    else if (v.date && v.offMonths && visitDates(v.date, v.repeatUnit ?? "week", v.repeatEvery ?? 1, v.repeatUntil, v.offMonths).length > VISIT_REPEAT_MAX) {
      ctx.addIssue({ code: "custom", path: ["repeatUntil"], message: `That's more than ${VISIT_REPEAT_MAX} work orders; pick an earlier end date` });
    }
  }
}

export const visitSchema = visitFields.superRefine(checkVisit);
export type VisitInput = z.infer<typeof visitSchema>;
/** Editing one work order (or this and later ones): no new series; no date puts it on the waitlist. */
export const visitUpdateSchema = visitFields.omit({ scheduling: true, repeatEvery: true, repeatUnit: true, repeatUntil: true, offMonths: true, rule: true, skipDates: true, skipHolidays: true, skipMove: true })
  .superRefine((v, ctx) => checkVisit({ ...v, scheduling: v.date ? "single" : "waitlist" }, ctx));
export type VisitUpdate = z.infer<typeof visitUpdateSchema>;

export const visitCompleteSchema = z.object({
  notes: z.preprocess(blankToNull, z.string().trim().max(5000).nullable()).optional(),
  /** Where the phone was (when location is allowed): stamped on the application record. */
  lat: z.number().min(-90).max(90).nullable().optional(),
  lng: z.number().min(-180).max(180).nullable().optional(),
  accuracy: z.number().min(0).max(100_000).nullable().optional(),
  /** Chemical work orders: what the tech confirms was applied, and how (see chemicalCompletionSchema). */
  chemicals: chemicalCompletionSchema.optional(),
});
export const visitSkipSchema = z.object({ reason: z.string().trim().min(1, "Say why it was skipped").max(500) });
/** "Stop for now": a started job left unfinished, to come back to. The reason is optional. */
export const visitPauseSchema = z.object({ reason: z.string().trim().max(500).optional() });

/**
 * A started job can be stopped before it's finished ("Stop for now") and started again later, the same day or
 * another. It stays "on site" (not finished) while stopped. `pausedAt`: when it was stopped (null while being
 * worked); `resumedAt`: when the stretch being worked now began (null if it was never stopped); `workedBeforeMinutes`:
 * the minutes worked in the stretches before that.
 */
export type VisitTiming = { startedAt: Date | string | null; completedAt?: Date | string | null; pausedAt?: Date | string | null; resumedAt?: Date | string | null; workedBeforeMinutes?: number | null };
const ms = (d: Date | string | null | undefined) => (d == null ? null : typeof d === "string" ? Date.parse(d) : d.getTime());
/** Whether a started job is stopped for now. */
export const visitStopped = (v: { status: string; pausedAt?: Date | string | null }) => v.status === "on_site" && !!v.pausedAt;
/**
 * The minutes worked on a job: every stretch from Arrived (or Start again) to Stop for now or Completed, never the
 * time it stood stopped. While it's being worked, counted up to `now`.
 */
export function visitWorkedMinutes(v: VisitTiming, now: Date = new Date()): number | null {
  const start = ms(v.resumedAt) ?? ms(v.startedAt);
  const before = v.workedBeforeMinutes ?? 0;
  if (start == null) return before > 0 ? before : null;
  if (ms(v.pausedAt) != null) return before;
  const end = ms(v.completedAt) ?? now.getTime();
  return before + Math.max(0, end - start) / 60_000;
}

const toIso = (y: number, m: number, d: number) => new Date(Date.UTC(y, m, d)).toISOString().slice(0, 10);
const lastDay = (y: number, m: number) => new Date(Date.UTC(y, m + 1, 0)).getUTCDate();

/**
 * The dates of a repeating series: every `every` days / weeks / months / years from `start` through
 * `until`, leaving out the off-season months. Months and years keep the day of the month (a short
 * month uses its last day: Jan 31 → Feb 28 → Mar 31).
 */
export function visitDates(start: string, unit: RepeatUnit, every: number, until: string | null | undefined, offMonths: number[] = []): string[] {
  if (!until || until < start) return [start];
  const last = daysBetween(start, until) > VISIT_REPEAT_MAX_DAYS ? toIso(+start.slice(0, 4), +start.slice(5, 7) - 1, +start.slice(8) + VISIT_REPEAT_MAX_DAYS) : until;
  const off = new Set(offMonths);
  const [y, m, d] = start.split("-").map(Number);
  const out: string[] = [];
  for (let i = 0; i < 2000; i++) {
    let date: string;
    if (unit === "day" || unit === "week") date = toIso(y, m - 1, d + i * every * (unit === "week" ? 7 : 1));
    else {
      const months = i * every * (unit === "year" ? 12 : 1);
      const yy = y + Math.floor((m - 1 + months) / 12), mm = (m - 1 + months) % 12;
      date = toIso(yy, mm, Math.min(d, lastDay(yy, mm)));
    }
    if (date > last) break;
    if (!off.has(Number(date.slice(5, 7)))) out.push(date);
  }
  return out;
}

/** What the work order bills: its line items added up. */
export const visitTotal = (lines: { quantity: number; unitPriceCents: number }[]) => lines.reduce((s, l) => s + lineAmount(l), 0);
/** The line items' budgeted hours added up (rounded to the hundredth). */
export const visitLineHours = (lines: { budgetedHours?: number | null }[]) => Math.round(lines.reduce((s, l) => s + (l.budgetedHours ?? 0), 0) * 100) / 100;

/** "Every week", "Every 6 weeks", "Every month (not Dec–Feb)". */
export function describeRepeat(unit: RepeatUnit, every: number, offMonths: number[] = []) {
  const base = every === 1 ? `Every ${unit}` : `Every ${every} ${unit}s`;
  if (!offMonths.length) return base;
  return `${base} (not ${[...offMonths].sort((a, b) => a - b).map((n) => MONTH_SHORT[n - 1]).join(", ")})`;
}

/** Photos and documents on a work order (like Homeworks' Photos / Documents). */
export const VISIT_FILE_TYPES = [
  "image/jpeg", "image/png", "image/webp", "image/gif", "image/heic", "image/heif", "application/pdf", "video/mp4", "video/quicktime",
] as const;
export const VISIT_FILE_MAX_BYTES = 25 * 1024 * 1024;
export const VISIT_FILES_MAX = 40;
/** What a photo on a work order shows: picked on the phone when it's added, changed in the office. */
export const PHOTO_LABELS = ["before", "after", "problem", "proof"] as const;
export type PhotoLabel = (typeof PHOTO_LABELS)[number];
export const PHOTO_LABEL_NAMES: Record<PhotoLabel, string> = { before: "Before", after: "After", problem: "Problem", proof: "Proof of service" };
/** The photos a customer sees on a service summary: never a Problem photo, or one nobody labelled. */
export const SUMMARY_PHOTO_LABELS = ["before", "after", "proof"] as const satisfies readonly PhotoLabel[];
/** Picture types every browser shows (an iPhone's HEIC isn't one). */
export const SUMMARY_PHOTO_TYPES = ["image/jpeg", "image/png", "image/webp", "image/gif"] as const;
export const isPhotoLabel = (v: unknown): v is PhotoLabel => typeof v === "string" && (PHOTO_LABELS as readonly string[]).includes(v);
export const isImageType = (t: string | null | undefined) => !!t && t.startsWith("image/");
export const isVideoType = (t: string | null | undefined) => !!t && t.startsWith("video/");



/* ───────────── Series: recurring work orders with a rule ───────────── */

export type VisitRule = TodoRule;
type RuleIn = z.input<typeof todoRuleSchema>;
const plusDays = (d: string, n: number) => new Date(Date.parse(`${d}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);
/** Leaves out dates in the off-season months. */
export const offMonthsSkip = (offMonths: readonly number[]) => { const off = new Set(offMonths); return (d: string) => off.has(Number(d.slice(5, 7))); };

/**
 * The dates of a series from `start` (before any shift). A series ending on a date is made through that date; one
 * with no end date through a year from its start (or `through`); one of N, all N. `after` leaves out dates
 * already made. Never more than `max` (200).
 */
export function seriesDates(start: string, rule: RuleIn, offMonths: readonly number[] = [], opts: { through?: string; after?: string; max?: number } = {}) {
  const r = normalizeRule(start, rule);
  const through = opts.through ?? (r.end === "date" && r.until ? r.until : plusDays(start, VISIT_SERIES_HORIZON_DAYS));
  return ruleDates(start, r, { skip: offMonthsSkip(offMonths), through, after: opts.after, max: opts.max ?? VISIT_REPEAT_MAX });
}

/** "Every 2 weeks on Mon, Thu (not Dec, Jan, Feb)", "The second Tuesday of every month". */
export function describeVisitRule(start: string, rule: RuleIn, offMonths: readonly number[] = []) {
  const base = describeTodoRule(start, rule);
  return offMonths.length ? `${base} (not ${[...offMonths].sort((a, b) => a - b).map((n) => MONTH_SHORT[n - 1]).join(", ")})` : base;
}
/** How the series ends, in words: "until Jun 3, 2027", "12 work orders", "no end date". */
export function describeVisitEnd(rule: RuleIn) {
  const r = todoRuleSchema.parse(rule);
  return r.end === "date" && r.until ? `until ${formatDay(r.until)}` : r.end === "count" ? `${r.count ?? 1} work order${(r.count ?? 1) === 1 ? "" : "s"}` : "no end date";
}

/** What's wrong with a series' settings, if anything (checked on the form and by the API). */
export function seriesRuleProblems(start: string, rule: RuleIn, offMonths: readonly number[] = []): { path: string[]; message: string }[] {
  const parsed = todoRuleSchema.safeParse(rule);
  if (!parsed.success) return [];
  const r = parsed.data;
  if (r.end === "date") {
    if (!r.until) return [{ path: ["rule", "until"], message: "Pick the last date it repeats" }];
    if (r.until <= start) return [{ path: ["rule", "until"], message: "Pick a last date after the first one" }];
    if (daysBetween(start, r.until) > VISIT_REPEAT_MAX_DAYS) return [{ path: ["rule", "until"], message: "A series with an end date can run up to three years. Pick no end date for longer" }];
  }
  if (r.end === "count") {
    if (!r.count) return [{ path: ["rule", "count"], message: "How many work orders?" }];
    if (r.count > VISIT_REPEAT_MAX) return [{ path: ["rule", "count"], message: `Up to ${VISIT_REPEAT_MAX} work orders` }];
  }
  const dates = seriesDates(start, r, offMonths, { max: VISIT_REPEAT_MAX + 1 });
  if (!dates.length) return [{ path: ["rule"], message: "These settings don't make any work orders. Check the dates and the off-season" }];
  if (r.end === "date" && dates.length > VISIT_REPEAT_MAX) return [{ path: ["rule", "until"], message: `That's more than ${VISIT_REPEAT_MAX} work orders; pick an earlier last date, or no end date` }];
  return [];
}

/** What the form says a series will make: the first date, the last (or that they carry on), how many now. */
export function previewVisitSeries(start: string, rule: RuleIn, offMonths: readonly number[] = []) {
  const problems = seriesRuleProblems(start, rule, offMonths);
  if (problems.length) return { count: 0, dates: [] as string[], text: problems[0].message, ok: false };
  const r = normalizeRule(start, rule);
  const dates = seriesDates(start, r, offMonths);
  const first = formatDay(dates[0]);
  if (r.end === "never") {
    return { count: dates.length, dates, ok: true, text: `The first work order will be on ${first}, and they carry on with no end date. The first year's ${dates.length} are made now; more are added as time passes.` };
  }
  return { count: dates.length, dates, ok: true, text: `The first work order will be on ${first} and the last on ${formatDay(dates[dates.length - 1])} (${dates.length} work order${dates.length === 1 ? "" : "s"}).` };
}

/** The older every-N-units repeat as a rule. */
export function legacyVisitRule(start: string, unit: RepeatUnit, every: number, until: string | null | undefined): VisitRule {
  const freq = unit === "day" ? "daily" : unit === "week" ? "weekly" : unit === "month" ? "monthly" : "yearly";
  return normalizeRule(start, { freq, every, end: until ? "date" : "never", until: until ?? null });
}

/** Reads back a label the older repeats wrote ("Every 6 weeks (not Dec, Jan, Feb)"): how often and the off-season months. */
export function parseRepeatLabel(label: string | null | undefined): { unit: RepeatUnit; every: number; offMonths: number[] } | null {
  const m = /^Every (?:(\d+) )?(day|week|month|year)s?(?: \(not ([A-Za-z, ]+)\))?$/.exec((label ?? "").trim());
  if (!m) return null;
  const offMonths = (m[3] ?? "").split(",").map((x) => MONTH_SHORT.indexOf(x.trim() as (typeof MONTH_SHORT)[number]) + 1).filter((n) => n > 0);
  return { unit: m[2] as RepeatUnit, every: m[1] ? Number(m[1]) : 1, offMonths };
}

/** Whether two rules repeat the same way (only how they end differs). */
export function sameCadence(start: string, a: RuleIn, b: RuleIn) {
  const x = normalizeRule(start, a), y = normalizeRule(start, b);
  const key = (r: VisitRule) => JSON.stringify([r.freq, r.every, r.weekdaysOnly, r.freq === "weekly" ? r.weekdays : [], r.freq === "monthly" || r.freq === "yearly" ? [r.by, r.by === "day" ? r.day : [r.nth, r.weekday]] : [], r.freq === "yearly" ? r.month : null]);
  return key(x) === key(y);
}

export const visitSeriesChangeSchema = z.object({
  rule: todoRuleSchema,
  offMonths: z.array(z.number().int().min(1).max(12)).max(11).default([]),
  /** When the new way of repeating starts (only used when how often changes). */
  from: isoDate,
  /** The work order whose details the new ones copy (else the series' own). */
  templateVisitId: z.string().guid().optional(),
});
export type VisitSeriesChange = z.infer<typeof visitSeriesChangeSchema>;
export const visitSeriesDateSchema = z.object({ from: isoDate });

/**
 * The days a series doesn't work: dates the office picks (the customer is away, the yard is being dug up) and, when
 * ticked, the company's holidays. A work order that lands on one moves to the next working day, or is left out.
 */
export const SERIES_SKIP_DATES_MAX = 120;
export const seriesSkipSchema = z.object({
  skipDates: z.array(isoDate).max(SERIES_SKIP_DATES_MAX, `Up to ${SERIES_SKIP_DATES_MAX} dates`).default([]),
  skipHolidays: z.boolean().default(false),
  /** Lands on one: moved to the next working day (true), or left out (false). */
  skipMove: z.boolean().default(true),
});
export type SeriesSkips = z.infer<typeof seriesSkipSchema>;
const isWeekend = (d: string) => { const n = new Date(`${d}T12:00:00Z`).getUTCDay(); return n === 0 || n === 6; };
/**
 * A series' dates with its skipped days dealt with. A date that's blocked is moved to the next day that isn't
 * (and isn't already one of the series' dates; a weekday visit doesn't move onto a weekend), or left out when the
 * series says so or no day within two weeks is free. `taken`: dates the series already has work orders on.
 */
export function applySeriesSkips(dates: readonly string[], blocked: (d: string) => boolean, move: boolean, taken: Iterable<string> = []) {
  const used = new Set<string>([...taken, ...dates.filter((d) => !blocked(d))]);
  const out: string[] = [], moved: { from: string; to: string }[] = [], dropped: string[] = [];
  for (const d of dates) {
    if (!blocked(d)) { out.push(d); continue; }
    let to: string | null = null;
    if (move) {
      for (let i = 1; i <= 14; i++) {
        const c = plusDays(d, i);
        if (blocked(c) || used.has(c) || (!isWeekend(d) && isWeekend(c))) continue;
        to = c;
        break;
      }
    }
    if (to) { used.add(to); out.push(to); moved.push({ from: d, to }); } else dropped.push(d);
  }
  return { dates: out.sort(), moved, dropped };
}
/** "Skips holidays and 2 dates; a visit that lands on one moves to the next working day". Nothing when it skips nothing. */
export function describeSeriesSkips(s: { skipDates?: readonly string[] | null; skipHolidays?: boolean | null; skipMove?: boolean | null }): string {
  const n = s.skipDates?.length ?? 0;
  const what = [s.skipHolidays ? "holidays" : "", n ? `${n} date${n === 1 ? "" : "s"}` : ""].filter(Boolean);
  if (!what.length) return "";
  return `Skips ${what.join(" and ")}; a visit that lands on one ${s.skipMove === false ? "is left out" : "moves to the next working day"}`;
}

/** What each new work order in a series copies: its details, line items, people and visit forms. */
export interface VisitTemplate {
  fields: {
    title: string; customerId: string; propertyId: string | null; color: string; location: string | null; billing: VisitBilling; crewId: string | null;
    /** Older templates have none. */
    levelAgreementId?: string | null;
    tagIds: string[]; startTime: string | null; endTime: string | null; notes: string | null; budgetedHours: number | null;
    priority: string; windowStart: string | null; windowEnd: string | null; custom: Record<string, unknown>;
  };
  /** `treatedArea`: older templates have none (their lines treat the lawn). */
  lines: { serviceTypeId: string | null; description: string; quantity: number; budgetedHours: number | null; unitPriceCents: number; taxRate: number; lawnArea: string; lawnAreaSqFt: number | null; treatedArea?: string }[];
  assigneeIds: string[];
  formIds: string[];
}
