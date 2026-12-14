export interface EntryLike {
  clockIn: string | Date;
  clockOut: string | Date | null;
}

export function entryHours(e: EntryLike, now = new Date()): number {
  const start = new Date(e.clockIn).getTime();
  const end = e.clockOut ? new Date(e.clockOut).getTime() : now.getTime();
  return Math.max(0, (end - start) / 3_600_000);
}

/** ISO week key (Monday start) used to bucket hours for weekly overtime. */
export function weekKey(d: string | Date): string {
  const date = new Date(d);
  const day = (date.getUTCDay() + 6) % 7;
  const monday = new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate() - day));
  return monday.toISOString().slice(0, 10);
}

export interface HoursSummary {
  totalHours: number;
  regularHours: number;
  overtimeHours: number;
}

/**
 * Splits hours into regular and overtime using the US federal (FLSA) rule:
 * hours over 40 in a workweek are overtime. States with daily overtime
 * (e.g. California) need an extra rule on top of this.
 */
export function summarizeHours(entries: EntryLike[], weeklyThreshold = 40, now = new Date()): HoursSummary {
  const byWeek = new Map<string, number>();
  for (const e of entries) {
    const k = weekKey(e.clockIn);
    byWeek.set(k, (byWeek.get(k) ?? 0) + entryHours(e, now));
  }
  let regular = 0;
  let overtime = 0;
  for (const h of byWeek.values()) {
    regular += Math.min(h, weeklyThreshold);
    overtime += Math.max(0, h - weeklyThreshold);
  }
  const round = (n: number) => Math.round(n * 100) / 100;
  return { totalHours: round(regular + overtime), regularHours: round(regular), overtimeHours: round(overtime) };
}

/** Clocked in, on a paid break, out at lunch, or clocked out. */
export type ClockStateKind = "in" | "break" | "lunch" | "out";

/** Someone out at lunch longer than this counts as clocked out (they forgot to come back, or went home). */
export const LUNCH_LIMIT_HOURS = 4;

export interface PunchRow {
  clockIn: string | Date;
  clockOut: string | Date | null;
  clockOutReason?: string | null;
}

export interface ClockState {
  kind: ClockStateKind;
  /** When the current state began (clock-in, break start, lunch start); null when clocked out. */
  since: string | null;
  /** The first clock-in of this working day (punches joined by lunches); null when clocked out. */
  dayStart: string | null;
  /** Hours worked so far in this working day, lunches left out and paid breaks counted. */
  hoursToday: number;
}

const iso = (d: string | Date) => new Date(d).toISOString();

/**
 * Where someone is on the clock, from their latest punches (any order) and their open paid break, if any.
 * A punch that ended for lunch less than LUNCH_LIMIT_HOURS ago, with nothing after it, is "out at lunch".
 */
export function clockState(punches: PunchRow[], openBreak: { startedAt: string | Date } | null, now = new Date()): ClockState {
  const sorted = [...punches].sort((a, b) => new Date(b.clockIn).getTime() - new Date(a.clockIn).getTime());
  const last = sorted[0];
  const limit = LUNCH_LIMIT_HOURS * 3_600_000;
  const atLunch = !!last?.clockOut && last.clockOutReason === "lunch" && now.getTime() - new Date(last.clockOut).getTime() <= limit;
  if (!last || (last.clockOut && !atLunch)) return { kind: "out", since: null, dayStart: null, hoursToday: 0 };
  // The working day: this punch and the ones before it that ended for a lunch it came back from in time.
  const day = [last];
  for (let i = 1; i < sorted.length; i++) {
    const prev = sorted[i];
    const gap = new Date(day[day.length - 1].clockIn).getTime() - new Date(prev.clockOut ?? 0).getTime();
    if (prev.clockOutReason !== "lunch" || !prev.clockOut || gap < 0 || gap > limit) break;
    day.push(prev);
  }
  const hoursToday = Math.round(day.reduce((h, p) => h + entryHours(p, now), 0) * 100) / 100;
  const dayStart = iso(day[day.length - 1].clockIn);
  if (atLunch) return { kind: "lunch", since: iso(last.clockOut!), dayStart, hoursToday };
  if (openBreak) return { kind: "break", since: iso(openBreak.startedAt), dayStart, hoursToday };
  return { kind: "in", since: iso(last.clockIn), dayStart, hoursToday };
}

/** "1h 05m" or "12m": how long something has run. */
export function clockDuration(fromIso: string, now = new Date()): string {
  const mins = Math.max(0, Math.floor((now.getTime() - new Date(fromIso).getTime()) / 60_000));
  return mins >= 60 ? `${Math.floor(mins / 60)}h ${String(mins % 60).padStart(2, "0")}m` : `${mins}m`;
}

/** Hours as "3h 05m". */
export function hoursLabel(hours: number): string {
  const mins = Math.round(hours * 60);
  return `${Math.floor(mins / 60)}h ${String(mins % 60).padStart(2, "0")}m`;
}
