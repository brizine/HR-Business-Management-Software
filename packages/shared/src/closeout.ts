import { z } from "./zodCompat";

/**
 * Close Out Day (Schedule → Close Out Day): the office goes through a day once it's over. Everything that was on
 * the schedule is finished, skipped or moved to another day; start and finish times that look wrong are corrected;
 * the finished work is invoiced; then the day is closed, with who closed it and when.
 */

const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Use YYYY-MM-DD");
const blankToNull = (v: unknown) => (typeof v === "string" && v.trim() === "" ? null : v);

/** The day's numbers. */
export interface CloseoutCounts {
  scheduled: number; completed: number; skipped: number; notDone: number; callbacks: number;
  /** What the finished work comes to, and how much of it isn't on an invoice yet. */
  completedCents: number; toInvoice: number; toInvoiceCents: number;
  /** Finished work whose times look wrong. */
  oddTimes: number;
}

export const closeoutSchema = z.object({
  date: isoDate,
  note: z.preprocess(blankToNull, z.string().trim().max(1000).nullable()).optional(),
});

/** Correcting when a work order was started and finished. */
export const visitTimesSchema = z.object({
  startedAt: z.string().datetime({ offset: true }),
  /** Left out for one that's still on site. */
  completedAt: z.string().datetime({ offset: true }).nullable().optional(),
  note: z.preprocess(blankToNull, z.string().trim().max(300).nullable()).optional(),
});
export type VisitTimesInput = z.infer<typeof visitTimesSchema>;

/** The longest a stop can be said to have taken. */
export const VISIT_TIMES_MAX_HOURS = 16;
/** What's wrong with corrected times, if anything. */
export function visitTimesProblem(startedAt: Date, completedAt: Date | null, now = new Date()): string | null {
  if (startedAt.getTime() > now.getTime() + 5 * 60_000) return "The start can't be in the future";
  if (!completedAt) return null;
  if (completedAt.getTime() > now.getTime() + 5 * 60_000) return "The finish can't be in the future";
  if (completedAt.getTime() <= startedAt.getTime()) return "The finish has to be after the start";
  if (completedAt.getTime() - startedAt.getTime() > VISIT_TIMES_MAX_HOURS * 3_600_000) return `That's more than ${VISIT_TIMES_MAX_HOURS} hours on one stop. Check the dates`;
  return null;
}

/**
 * Why a finished stop's times look wrong, or null when they look right: no Arrived was tapped, it took under two
 * minutes, it took more than four hours (or three times what was budgeted, when that's over an hour), or it was
 * finished on a different day from the one it was scheduled for.
 */
export function oddTimes(o: {
  startedAt: string | Date | null; completedAt: string | Date | null; budgetedMinutes?: number | null; date?: string | null; finishedOn?: string | null;
  /** Minutes actually worked, when the job was stopped for now and started again (the time it stood stopped left out). */
  workedMinutes?: number | null;
  /** It was stopped for now and started again, so finishing on a later day was planned. */
  stoppedOnce?: boolean;
}): string | null {
  if (!o.completedAt) return null;
  if (!o.startedAt) return "No arrival was recorded";
  const minutes = o.workedMinutes ?? (new Date(o.completedAt).getTime() - new Date(o.startedAt).getTime()) / 60_000;
  if (minutes < 2) return "Under 2 minutes on site";
  if (minutes > 240) return `${Math.round(minutes / 6) / 10} hours on site`;
  if (o.budgetedMinutes && minutes > 60 && minutes > o.budgetedMinutes * 3) return `${Math.round(minutes)} minutes on site, against ${Math.round(o.budgetedMinutes)} budgeted`;
  if (o.date && o.finishedOn && o.finishedOn !== o.date && !o.stoppedOnce) return "Finished on a different day from the one it was scheduled for";
  return null;
}

/* ───────────── Callbacks ───────────── */

/** What a work order is: ordinary work, or a callback (a return visit, at no charge, to put right a service already done). */
export const VISIT_KINDS = ["service", "callback"] as const;
export type VisitKind = (typeof VISIT_KINDS)[number];
export const VISIT_KIND_LABELS: Record<VisitKind, string> = { service: "Service", callback: "Callback" };

export const callbackSchema = z.object({
  /** Why they're going back ("weeds along the fence came back"). */
  reason: z.preprocess(blankToNull, z.string().trim().max(500).nullable()).optional(),
  /** A day for it; left out, it goes on the waiting list. */
  date: z.preprocess(blankToNull, isoDate.nullable()).optional(),
});
export type CallbackInput = z.infer<typeof callbackSchema>;
