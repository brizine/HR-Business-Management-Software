import { z } from "./zodCompat";

const clock = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, "Pick a time");
const mins = (t: string) => Number(t.slice(0, 2)) * 60 + Number(t.slice(3, 5));
const inside = (q: { start: string; end: string }, t: string) => { const s = mins(q.start), e = mins(q.end), m = mins(t); return s < e ? m >= s && m < e : m >= s || m < e; };

/**
 * Pre visit notifications: customers who asked (Text ahead, Email ahead, Call ahead) hear about tomorrow's work
 * the day before, not the moment it's put on the board. Settings → Pre visit notifications.
 */
export const previsitSettingsSchema = z.object({
  /** Off: nothing goes out by itself (Send now still works). */
  enabled: z.boolean().default(true),
  /** The daily send: tomorrow's board as it stands then. */
  sendAt: clock.default("15:00"),
  /** The safety net: anything put on tomorrow after the daily send, before quiet hours. */
  sweepAt: clock.default("19:30"),
  /** Quiet hours (company time): nothing goes to customers between these, unless an admin sends now. */
  quiet: z.object({ start: clock, end: clock }).default({ start: "20:00", end: "08:00" }),
  /** Quiet hours hold emails too (off: only texts wait). */
  quietEmail: z.boolean().default(true),
}).superRefine((s, ctx) => {
  if (s.quiet.start === s.quiet.end) ctx.addIssue({ code: "custom", path: ["quiet"], message: "Quiet hours need two different times" });
  if (inside(s.quiet, s.sendAt)) ctx.addIssue({ code: "custom", path: ["sendAt"], message: "The daily send falls inside quiet hours" });
  if (inside(s.quiet, s.sweepAt)) ctx.addIssue({ code: "custom", path: ["sweepAt"], message: "The sweep falls inside quiet hours" });
  if (mins(s.sweepAt) <= mins(s.sendAt)) ctx.addIssue({ code: "custom", path: ["sweepAt"], message: "The sweep comes after the daily send" });
});
export type PrevisitSettings = z.infer<typeof previsitSettingsSchema>;
export const PREVISIT_DEFAULTS: PrevisitSettings = previsitSettingsSchema.parse({});

/** Send now: the day's notices, right away. Inside quiet hours only an admin may, with `override`. */
export const previsitSendSchema = z.object({
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  override: z.boolean().default(false),
});
export const previsitHoldSchema = z.object({
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  /** True: still working on the day; the automatic sends skip it until quiet hours, when the hold ends. */
  held: z.boolean(),
});

/** What a notice says: the work order's day (scheduled), that it moved (the weather, their request, running behind, sooner, better timing), or that it's back on the waiting list. */
export const PREVISIT_CHANGES = ["scheduled", "moved", "request", "behind", "sooner", "timing", "put_off"] as const;
export type PrevisitChange = (typeof PREVISIT_CHANGES)[number];
