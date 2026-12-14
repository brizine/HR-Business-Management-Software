import { and, asc, eq, gte, inArray, isNotNull, lte } from "drizzle-orm";
import {
  LEARN_BANDS, LEARN_DAYS, LEARN_MIN_DAYS, LEARN_MIN_DRIVES, learnBand, learnedDrive, routeTimeline, weekdayOf,
  type DayPlan, type DriveModel, type Leg, type Measured,
} from "@crewdesk/shared";
import { db } from "../db";
import { driveLearning, visits } from "../db/schema";
import { addDaysYmd } from "./tz";
import { minuteOfDay } from "./waitlist";

/**
 * Learning from the crews' own drives.
 *
 * When a tech taps Arrived, the plan for that stop is kept on the work order, with the drive into it as it was
 * measured. The time from one stop's Completed to the next stop's Arrived is the real thing. Set side by side over
 * the last weeks, they say two things: how long getting from one stop to the next takes beyond the drive itself
 * (packing up, parking), and how the drive compares with the map, by weekday and time of day.
 *
 * Nothing here leaves Crewdesk, and nothing is corrected until there is enough history (LEARN_MIN_DRIVES drives on
 * LEARN_MIN_DAYS days). The correction is held inside limits, so a few odd days can't run away with the plan.
 */

/** One real drive between two stops next to each other on a route. */
export type DriveSample = {
  date: string; weekday: number;
  /** When it began: minutes from midnight of its day. */
  minute: number;
  /** The drive as it was measured (seconds), and what it really took, Completed to Arrived. */
  base: number; actual: number;
  /** How it was measured (null on work orders from before that was kept). */
  method: Measured | null;
};

/** The most a correction may add to each drive between stops (seconds), and how far the drive itself may be scaled. */
export const OVERHEAD_MAX = 600;
export const FACTOR_MIN = 0.6;
export const FACTOR_MAX = 2;
/** How many drives a part of the week needs before it counts for more than the whole. */
const LEAN = 15;
/** The plan's own times are kept to the minute, so two of them can be this far apart (seconds) and still agree. */
const PLAN_SLACK = 150;

const clamp = (x: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, x));
const sum = (xs: number[]) => xs.reduce((s, x) => s + x, 0);
function median(xs: number[]) {
  if (!xs.length) return 0;
  const s = [...xs].sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
}

/** The real drives between stops in a range of days, and how many pairs of stops couldn't be used. */
export async function driveSamples(companyId: string, o: { from: string; to: string; tz: string }): Promise<{ samples: DriveSample[]; leftOut: number }> {
  const vs = await db.select({
    id: visits.id, date: visits.date, crewId: visits.crewId, startedAt: visits.startedAt, completedAt: visits.completedAt, resumedAt: visits.resumedAt, pausedAt: visits.pausedAt,
    plannedArriveAt: visits.plannedArriveAt, plannedStop: visits.plannedStop, plannedMinutes: visits.plannedMinutes,
    plannedDriveSeconds: visits.plannedDriveSeconds, plannedBaseSeconds: visits.plannedBaseSeconds, plannedMeasured: visits.plannedMeasured,
  }).from(visits).where(and(
    eq(visits.companyId, companyId), gte(visits.date, o.from), lte(visits.date, o.to), isNotNull(visits.startedAt), isNotNull(visits.plannedArriveAt),
    inArray(visits.status, ["on_site", "completed"]),
  )).orderBy(asc(visits.date), asc(visits.startedAt)).limit(20_000);
  // Each crew's day, its stops in the order they were reached.
  const days = new Map<string, typeof vs>();
  for (const v of vs) {
    const k = `${v.date}|${v.crewId ?? ""}`;
    days.set(k, [...(days.get(k) ?? []), v]);
  }
  const samples: DriveSample[] = [];
  let leftOut = 0;
  for (const list of days.values()) {
    for (let i = 1; i < list.length; i++) {
      const prev = list[i - 1], v = list[i];
      // Only the stop that came next on the route, reached after the one before it was finished.
      if (prev.plannedStop == null || v.plannedStop !== prev.plannedStop + 1 || prev.plannedMinutes == null || v.plannedDriveSeconds == null) continue;
      if (!prev.completedAt || prev.completedAt > v.startedAt!) continue;
      // A stop that was stopped for now and started again: the crew didn't drive on from its Completed tap.
      if (prev.resumedAt || prev.pausedAt) continue;
      const base = v.plannedBaseSeconds ?? v.plannedDriveSeconds;
      // Two work orders at one place: no drive to learn from.
      if (base <= 0) continue;
      // The plan had more than the drive between them (lunch), or it changed between the two taps: not a clean drive.
      const plannedGap = (v.plannedArriveAt!.getTime() - prev.plannedArriveAt!.getTime()) / 1000 - prev.plannedMinutes * 60;
      const actual = (v.startedAt!.getTime() - prev.completedAt.getTime()) / 1000;
      if (Math.abs(plannedGap - v.plannedDriveSeconds) > PLAN_SLACK || actual > 4 * 3600) { leftOut += 1; continue; }
      const method = (["estimate", "road", "traffic"] as const).find((m) => m === v.plannedMeasured) ?? null;
      samples.push({ date: v.date!, weekday: weekdayOf(v.date!), minute: minuteOfDay(prev.completedAt, v.date!, o.tz), base, actual, method });
    }
  }
  return { samples, leftOut };
}

/** Before any drives are seen, the map's own time for a drive is taken to be right within about a quarter. */
const SLOPE_DOUBT = 0.25;

/**
 * The straight line through the drives: seconds beyond the drive (0 or more), and the drive scaled. Both inside
 * their limits.
 *
 * What is added to every drive can only be told from the drive itself when the drives differ in length. Where they
 * are much alike, or scattered, the line leans on "the drive takes what the map says" and the difference goes to
 * the seconds added: a crew's short hops then can't stretch the long drive from the shop.
 */
function line(xs: DriveSample[]): { a: number; b: number } {
  const n = xs.length;
  if (!n) return { a: 0, b: 1 };
  const sx = sum(xs.map((s) => s.base)), sy = sum(xs.map((s) => s.actual));
  const mx = sx / n, my = sy / n;
  const sxx = sum(xs.map((s) => (s.base - mx) ** 2)), sxy = sum(xs.map((s) => (s.base - mx) * (s.actual - my)));
  let slope = 1;
  if (n >= 10 && sxx > 0) {
    const plain = sxy / sxx;
    const scatter = sum(xs.map((s) => (s.actual - my - plain * (s.base - mx)) ** 2)) / (n - 2);
    const doubt = scatter / SLOPE_DOUBT ** 2;
    slope = (sxy + doubt) / (sxx + doubt);
  }
  const a = clamp(my - clamp(slope, FACTOR_MIN, FACTOR_MAX) * mx, 0, OVERHEAD_MAX);
  return { a, b: clamp(sx > 0 ? (sy - a * n) / sx : 1, FACTOR_MIN, FACTOR_MAX) };
}

/** What a set of real drives shows. Nothing is read from fewer than LEARN_MIN_DRIVES drives on LEARN_MIN_DAYS days. */
export function fitDrives(all: DriveSample[], o: { method: Measured; from: string; to: string; leftOut?: number }): DriveModel {
  const round = (x: number) => Math.round(x * 1000) / 1000;
  const build = (used: DriveSample[]): DriveModel => {
    const { a, b } = line(used);
    const ratio = (xs: DriveSample[]) => { const sx = sum(xs.map((s) => s.base)); return sx > 0 ? (sum(xs.map((s) => s.actual)) - a * xs.length) / sx : null; };
    const lean = (xs: DriveSample[], toward: number) => { const r = ratio(xs); return clamp(r == null ? toward : (xs.length * r + LEAN * toward) / (xs.length + LEAN), FACTOR_MIN, FACTOR_MAX); };
    const bands = LEARN_BANDS.map((_, k) => { const xs = used.filter((s) => learnBand(s.minute) === k); return { drives: xs.length, factor: lean(xs, b) }; });
    const cells = [0, 1, 2, 3, 4, 5, 6].map((wd) => LEARN_BANDS.map((_, k) => round(lean(used.filter((s) => s.weekday === wd && learnBand(s.minute) === k), bands[k].factor))));
    const days = new Set(used.map((s) => s.date)).size;
    return {
      method: o.method, from: o.from, to: o.to, drives: used.length, days, leftOut: (o.leftOut ?? 0) + (all.length - used.length),
      ready: used.length >= LEARN_MIN_DRIVES && days >= LEARN_MIN_DAYS,
      overhead: Math.round(a), factor: round(b), bands: bands.map((x) => ({ drives: x.drives, factor: round(x.factor) })), cells,
      errorBefore: 0, errorAfter: 0,
    };
  };
  /** How far each drive stands from what the model says, checked as if it were in use (whether or not there is enough history yet). */
  const off = (m: DriveModel, xs: DriveSample[]) => { const asIf = { ...m, ready: true }; return xs.map((s) => s.actual - learnedDrive(asIf, { weekday: s.weekday, minute: s.minute, seconds: s.base, between: true })); };
  // Plainly not a drive: far longer than the trip (a break, an errand on the way), or over before it could be made (a late tap).
  let used = all.filter((s) => s.actual >= 0 && s.actual <= 3 * s.base + 1200 && !(s.base >= 180 && s.actual < 0.3 * s.base));
  // Then the ones that stand far from the rest, for their own weekday and time of day (a slow rush hour is not an odd one out).
  if (used.length >= 10) {
    const r = off(build(used), used);
    const mid = median(r);
    const spread = 1.4826 * median(r.map((x) => Math.abs(x - mid)));
    const cut = Math.max(300, 3 * spread);
    used = used.filter((_, i) => Math.abs(r[i] - mid) <= cut);
  }
  const model = build(used);
  if (used.length) {
    model.errorBefore = Math.round(sum(used.map((s) => Math.abs(s.actual - s.base))) / used.length);
    model.errorAfter = Math.round(sum(off(model, used).map(Math.abs)) / used.length);
  }
  return model;
}

/**
 * A route's drives as the crews really make them. Each drive is corrected for the weekday and the time it begins;
 * what is added for packing up and parking goes on the drives between stops only (not the one from the start, nor
 * the one back). Null when there is nothing to correct with.
 */
export function correctLegs(model: DriveModel | null, w: { date: string; startTime: string; minutes: (number | null)[]; day: DayPlan }, legs: (Leg | null)[], endLeg: Leg | null, hasStart: boolean) {
  if (!model?.ready) return null;
  const t = routeTimeline({ startTime: w.startTime, minutes: w.minutes, legs, endLeg, day: w.day });
  const weekday = weekdayOf(w.date);
  // On a route with a start, the first drive there is comes from it.
  let fromStart = hasStart, added = 0;
  const out = legs.map((leg, i) => {
    if (!leg) return null;
    const between = !fromStart;
    fromStart = false;
    const seconds = learnedDrive(model, { weekday, minute: t.arrive[i] - leg.seconds / 60, seconds: leg.seconds, between });
    added += seconds - leg.seconds;
    return { meters: leg.meters, seconds };
  });
  const end = endLeg ? { meters: endLeg.meters, seconds: learnedDrive(model, { weekday, minute: t.endAt - endLeg.seconds / 60, seconds: endLeg.seconds, between: false }) } : null;
  if (end) added += end.seconds - endLeg!.seconds;
  return { legs: out, endLeg: end, learnedSeconds: Math.round(added) };
}

/* ───────────── Kept between nights ───────────── */

const METHODS: Measured[] = ["estimate", "road", "traffic"];

/** What was learned for one way of measuring, as it was last worked out. */
export async function storedModel(companyId: string, method: Measured): Promise<{ model: DriveModel; fittedAt: Date } | null> {
  const [row] = await db.select({ model: driveLearning.model, fittedAt: driveLearning.fittedAt }).from(driveLearning).where(and(eq(driveLearning.companyId, companyId), eq(driveLearning.method, method)));
  return row ?? null;
}

/**
 * Works out again what the last LEARN_DAYS days of drives show, for each way of measuring, and keeps it. Drives
 * from before the way of measuring was kept count toward `current`, the company's way now.
 */
export async function fitCompany(companyId: string, o: { today: string; tz: string; current: Measured }) {
  const from = addDaysYmd(o.today, -LEARN_DAYS);
  const { samples, leftOut } = await driveSamples(companyId, { from, to: o.today, tz: o.tz });
  const models = new Map<Measured, DriveModel>();
  for (const method of METHODS) {
    const mine = samples.filter((s) => (s.method ?? o.current) === method);
    if (!mine.length && method !== o.current) continue;
    models.set(method, fitDrives(mine, { method, from, to: o.today, leftOut: method === o.current ? leftOut : 0 }));
  }
  const now = new Date();
  await db.transaction(async (tx) => {
    await tx.delete(driveLearning).where(eq(driveLearning.companyId, companyId));
    for (const model of models.values()) await tx.insert(driveLearning).values({ companyId, method: model.method, model, fittedAt: now });
  });
  return { models, fittedAt: now };
}
