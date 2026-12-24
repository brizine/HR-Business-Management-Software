import { z } from "./zodCompat";

/**
 * Notes for the tech: shown when they tap Arrived on a work order (and on it while they're there).
 * A note is for that one work order, or (on a work order from a package) for the package on that
 * property: Master is every work order from it, By service only those for the services picked.
 * Start and end dates make one temporary: it shows only from and through those days.
 */
export const TECH_NOTE_SCOPES = ["visit", "package", "service", "round"] as const;
export type TechNoteScope = (typeof TECH_NOTE_SCOPES)[number];
/** "round" (Edit package → "Only these services"): the work orders for some of the package's rounds. */
export const TECH_NOTE_SCOPE_LABELS: Record<TechNoteScope, string> = { visit: "This work order", package: "Master", service: "By service", round: "Some of its services" };

const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Use YYYY-MM-DD");
const blankToNull = (v: unknown) => (typeof v === "string" && v.trim() === "" ? null : v);

export const techNoteSchema = z.object({
  body: z.string().trim().min(1, "Type the note").max(2000),
  scope: z.enum(TECH_NOTE_SCOPES).default("visit"),
  /** By service: which of the package's services it's for. */
  serviceTypeIds: z.array(z.string().guid()).max(50).default([]),
  /** Some of its services (rounds): which of the package's rounds it's for. */
  roundIds: z.array(z.string().guid()).max(60).default([]),
  startDate: z.preprocess(blankToNull, isoDate.nullable()).optional(),
  endDate: z.preprocess(blankToNull, isoDate.nullable()).optional(),
}).superRefine((n, ctx) => {
  if (n.scope === "service" && !n.serviceTypeIds.length) ctx.addIssue({ code: "custom", path: ["serviceTypeIds"], message: "Pick the services it's for" });
  if (n.scope === "round" && !n.roundIds.length) ctx.addIssue({ code: "custom", path: ["roundIds"], message: "Pick the services it's for" });
  if (n.startDate && n.endDate && n.endDate < n.startDate) ctx.addIssue({ code: "custom", path: ["endDate"], message: "The end date is before the start date" });
});
export type TechNoteInput = z.infer<typeof techNoteSchema>;

/** Whether a note shows on a day (no dates: always). */
export const techNoteInEffect = (n: { startDate?: string | null; endDate?: string | null }, day: string) =>
  (!n.startDate || n.startDate <= day) && (!n.endDate || n.endDate >= day);

/** "Through Jun 5", "Jun 1 – Jun 5", "From Jun 1" (blank when it has no dates). */
export function techNoteDates(n: { startDate?: string | null; endDate?: string | null }) {
  const d = (v: string) => new Date(`${v}T12:00:00Z`).toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "UTC" });
  if (n.startDate && n.endDate) return `${d(n.startDate)} – ${d(n.endDate)}`;
  if (n.startDate) return `From ${d(n.startDate)}`;
  if (n.endDate) return `Through ${d(n.endDate)}`;
  return "";
}
