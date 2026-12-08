/**
 * Learning from the crews' own drives: the time from one stop's Completed to the next stop's Arrived, set beside
 * the drive the route had planned. With enough of them, drive times are corrected: what getting between stops takes
 * beyond the drive, and how the drive runs against the map by weekday and time of day. Nothing is corrected on thin
 * history, the correction stays inside limits, and it never learns from its own corrections.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { FastifyInstance } from "fastify";
import { and, eq, isNotNull } from "drizzle-orm";
import { LEARN_BANDS, LEARN_MIN_DRIVES, learnBand, learnedDrive, weekdayOf, type DriveModel } from "@crewdesk/shared";
import { buildApp } from "../src/app";
import { db, pool } from "../src/db";
import { companies, driveLearning, properties, visits } from "../src/db/schema";
import { runDriveLearning, setDispatchLocator } from "../src/lib/dispatch";
import { FACTOR_MAX, OVERHEAD_MAX, correctLegs, fitDrives, type DriveSample } from "../src/lib/driveLearning";
import { setEmailTransport } from "../src/lib/channels";
import { flushNotifications, setPushTransport } from "../src/lib/notify";
import { zonedTime } from "../src/lib/tz";

const suffix = Date.now();
let app: FastifyInstance;
const email = (x: string) => `${x}-${suffix}@learn.test`;
const T: Record<string, string> = {};
const ID: Record<string, string> = {};
let today = "";
let companyId = "";
const TZ = "America/Chicago";
const plus = (d: string, n: number) => new Date(Date.parse(`${d}T12:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);
async function call(method: string, url: string, who: string, payload?: unknown) {
  const res = await app.inject({ method: method as never, url, payload: payload as never, headers: { authorization: `Bearer ${T[who]}` } });
  let body: any = null;
  try { body = res.json(); } catch { body = res.rawPayload; }
  return { status: res.statusCode, body };
}
const list = async (day: string, who = "mgr") => (await call("GET", `/dispatch/list?from=${day}&to=${day}`, who)).body;
const routeOf = async (day: string) => (await list(day)).routes.find((r: any) => r.crewId === ID.north);
const learning = async () => (await call("GET", `/dispatch/list?from=${today}&to=${today}`, "owner")).body.learning as { on: boolean; ready: boolean; model: DriveModel | null; fittedAt: string | null };

/** Places at different distances, so the drives between them differ in length. */
const SPOTS = { a: [35.222, -97.445], b: [35.224, -97.446], c: [35.206, -97.446], d: [35.19, -97.4], e: [35.25, -97.48], f: [35.252, -97.481], g: [35.215, -97.43] } as const;
type Spot = keyof typeof SPOTS;
/** How this company's crews really drive: two minutes to pack up and park, and half again as long as the plan says. */
const REAL = (base: number) => 120 + 1.5 * base;

async function wo(spot: Spot, day: string) {
  if (!ID[`cust${spot}`]) {
    const c = (await call("POST", "/customers", "owner", { firstName: `Cust${spot}`, lastName: "Learn", email: email(spot), property: { street: `${spot} Learn St`, city: "Norman", zip: "73069", lawnSqFt: 10000 } })).body.id as string;
    ID[`cust${spot}`] = c;
    ID[`prop${spot}`] = (await call("GET", `/customers/${c}`, "owner")).body.properties[0].id;
    await db.update(properties).set({ lat: SPOTS[spot][0], lng: SPOTS[spot][1] }).where(eq(properties.id, ID[`prop${spot}`]));
  }
  return (await call("POST", "/visits", "owner", { title: `${spot} ${day}`, customerId: ID[`cust${spot}`], propertyId: ID[`prop${spot}`], scheduling: "single", date: day, crewId: ID.north, assigneeIds: [ID.ann], budgetedHours: 0.25, lines: [{ serviceTypeId: ID.fert, description: "Fertilizer", quantity: 1, unitPriceCents: 5000 }] })).body.id as string;
}
/** A day's route of seven stops, saved in order. */
async function routeFor(day: string) {
  const ids: string[] = [];
  for (const spot of Object.keys(SPOTS) as Spot[]) ids.push(await wo(spot, day));
  expect((await call("POST", "/dispatch/lane", "mgr", { date: day, crewId: ID.north, keys: ids.map((id) => `v:${id}`) })).status).toBe(200);
  return ids;
}
/** The crew works a day's route: Arrived is tapped at each stop (keeping the plan), and the times are set to how they really drive. */
async function work(ids: string[]) {
  let done: Date | null = null;
  const kept = [];
  for (const id of ids) {
    expect((await call("POST", `/visits/${id}/start`, "owner")).status).toBe(200);
    const [v] = await db.select().from(visits).where(eq(visits.id, id));
    const startedAt: Date = done ? new Date(done.getTime() + REAL(v.plannedBaseSeconds!) * 1000) : v.plannedArriveAt!;
    done = new Date(startedAt.getTime() + v.plannedMinutes! * 60_000);
    await db.update(visits).set({ status: "completed", startedAt, completedAt: done }).where(eq(visits.id, id));
    kept.push(v);
  }
  return kept;
}

beforeAll(async () => {
  setPushTransport({ send: async (m) => m.map(() => ({ status: "ok" as const, id: "x" })) });
  setEmailTransport({ send: async () => {} });
  setDispatchLocator(async () => ({ lat: 35.26, lng: -97.465 }));
  app = await buildApp({ logger: false });
  T.owner = (await app.inject({ method: "POST", url: "/auth/signup", payload: { companyName: "Learn Co", firstName: "Lee", lastName: "Owner", email: email("owner"), password: "password123" } })).json().token;
  await call("PUT", "/auth/policy", "owner", { twoFactorRequiredFor: "none" });
  await call("PUT", "/company", "owner", { name: "Learn Co", addressLine1: "1601 Deskin Dr", city: "Norman", state: "OK", zip: "73069", email: "office@learn.test", timezone: TZ });
  for (const [who, first, role] of [["mgr", "Mo", "manager"], ["ann", "Ann", "employee"]] as const) {
    ID[who] = (await call("POST", "/employees", "owner", { firstName: first, lastName: who === "mgr" ? "Manager" : "Tech", email: email(who), password: "password123", role })).body.id;
    T[who] = (await app.inject({ method: "POST", url: "/auth/login", payload: { email: email(who), password: "password123" } })).json().token;
  }
  today = (await call("GET", "/todos?limit=1", "owner")).body.today;
  companyId = (await db.select({ id: companies.id }).from(companies).where(eq(companies.name, "Learn Co")).orderBy(companies.createdAt)).at(-1)!.id;
  ID.fert = (await call("POST", "/service-types", "owner", { name: "Fertilizer", priceCents: 5000, setupMinutes: 5, minutesPer1000: 3 })).body.id;
  ID.north = (await call("POST", "/crews", "owner", { name: "North", color: "#2563eb", memberIds: [ID.ann], dailyHours: 8, startTime: "07:30" })).body.id;
});

afterAll(async () => {
  // Left on, the nightly run would keep working this company out in every later test run.
  await call("PUT", "/dispatch/settings", "owner", { learn: false });
  await flushNotifications();
  await app.close();
  await pool.end();
});

describe("what a set of real drives shows", () => {
  const WEEK = ["2026-11-02", "2026-11-03", "2026-11-04", "2026-11-05", "2026-11-06"];
  const BASES = [60, 200, 400, 700, 1000, 300, 150, 520];
  const mk = (date: string, minute: number, base: number, actual: number): DriveSample => ({ date, weekday: weekdayOf(date), minute, base, actual, method: "road" });
  /** Mornings run 10% over the map, the late afternoon 60% over; every drive has three minutes of packing up and parking. */
  const week = () => WEEK.flatMap((date) => [
    ...BASES.map((base, i) => mk(date, 9 * 60 + i * 12, base, 180 + 1.1 * base)),
    ...BASES.slice(0, 4).map((base, i) => mk(date, 16 * 60 + 20 + i * 10, base, 180 + 1.6 * base)),
  ]);

  it("the parts of the day, and nothing learned from thin history", () => {
    expect([0, 479, 480, 600, 719, 720, 959, 960, 1079, 1080, 1500].map(learnBand)).toEqual([0, 0, 1, 2, 2, 3, 4, 5, 5, 6, 0]);
    expect(LEARN_BANDS).toHaveLength(7);
    const few = fitDrives(week().slice(0, LEARN_MIN_DRIVES - 1), { method: "road", from: WEEK[0], to: WEEK[4] });
    expect(few).toMatchObject({ ready: false, drives: LEARN_MIN_DRIVES - 1 });
    // Plenty of drives, but from four days only.
    expect(fitDrives(week().filter((s) => s.date !== WEEK[4]), { method: "road", from: WEEK[0], to: WEEK[4] })).toMatchObject({ ready: false, drives: 48, days: 4 });
    // Until there is enough, a drive is left as it was measured.
    expect(learnedDrive(few, { weekday: 1, minute: 600, seconds: 400, between: true })).toBe(400);
  });

  it("packing up and parking apart from the drive itself, and the drive by time of day", () => {
    const breaks = [mk(WEEK[0], 600, 300, 300 + 2400), mk(WEEK[1], 600, 300, 300 + 2700), mk(WEEK[2], 610, 900, 20)];
    const m = fitDrives([...week(), ...breaks], { method: "road", from: WEEK[0], to: WEEK[4], leftOut: 2 });
    expect(m).toMatchObject({ ready: true, method: "road", drives: 60, days: 5 });
    // A 40-minute break on the way and a tap out of order are not drives; nor are the two pairs the plan itself ruled out.
    expect(m.leftOut).toBe(5);
    expect(m.overhead).toBeGreaterThan(150);
    expect(m.overhead).toBeLessThan(215);
    // 8 to 10 am and 10 am to noon hold the mornings; 4 to 6 pm the afternoons, plainly longer.
    expect(m.bands[1].drives + m.bands[2].drives).toBe(40);
    expect(m.bands[5].drives).toBe(20);
    expect(m.bands[1].factor).toBeGreaterThan(1.02);
    expect(m.bands[1].factor).toBeLessThan(1.25);
    expect(m.bands[5].factor).toBeGreaterThan(m.bands[1].factor + 0.25);
    // A part of the week with no drives of its own leans on the time of day, and that on the whole.
    expect(m.cells[0][5]).toBe(m.bands[5].factor);
    expect(m.cells[1][0]).toBe(m.factor);
    // The correction is checked against the drives it came from.
    expect(m.errorAfter).toBeLessThan(m.errorBefore / 3);
    // A Monday 4:40 pm drive of 10 minutes on the map, between two stops: the overhead and the afternoon's share.
    const drive = learnedDrive(m, { weekday: 1, minute: 16 * 60 + 40, seconds: 600, between: true });
    expect(drive).toBe(Math.round(m.overhead + m.cells[1][5] * 600));
    expect(drive).toBeGreaterThan(600 + 150 + 0.3 * 600);
    // From the shop, or back to it, there is no packing up to add.
    expect(learnedDrive(m, { weekday: 1, minute: 16 * 60 + 40, seconds: 600, between: false })).toBe(Math.round(m.cells[1][5] * 600));
    expect(learnedDrive(m, { weekday: 1, minute: 600, seconds: 0, between: true })).toBe(0);
  });

  it("a few wild days can't run away with the plan", () => {
    const wild = WEEK.flatMap((date) => BASES.map((base, i) => mk(date, 9 * 60 + i * 12, base, 700 + 2.9 * base)));
    const m = fitDrives(wild, { method: "estimate", from: WEEK[0], to: WEEK[4] });
    expect(m).toMatchObject({ ready: true, overhead: OVERHEAD_MAX, factor: FACTOR_MAX });
    expect(Math.max(...m.cells.flat())).toBeLessThanOrEqual(FACTOR_MAX);
  });

  it("short hops all about the same length can't stretch the long drive from the shop", () => {
    // Three-minute hops that really take five and a half: is that packing up, or slow driving? The hops can't say.
    const hops = WEEK.flatMap((date, d) => [150, 165, 180, 195, 210, 170, 185, 200].map((base, i) => mk(date, 9 * 60 + i * 20, base, base + 150 + ((i * 37 + d * 53) % 41) - 20)));
    const m = fitDrives(hops, { method: "road", from: WEEK[0], to: WEEK[4] });
    expect(m).toMatchObject({ ready: true, drives: 40 });
    // It's taken as packing up: minutes added between stops, and the drive left close to what the map says.
    expect(m.overhead).toBeGreaterThan(90);
    expect(m.overhead).toBeLessThan(210);
    expect(m.factor).toBeGreaterThan(0.75);
    expect(m.factor).toBeLessThan(1.35);
    expect(m.errorAfter).toBeLessThan(20);
    // A 20-minute drive from the shop stays near 20 minutes, where one plain ratio (5.5 min for every 3) would make it 37.
    const fromShop = learnedDrive(m, { weekday: 1, minute: 7 * 60 + 30, seconds: 1200, between: false });
    expect(fromShop).toBeGreaterThan(900);
    expect(fromShop).toBeLessThan(1620);
    // Hops of exactly one length say nothing about the drive itself: all of it is added, none of it scaled.
    const same = fitDrives(WEEK.flatMap((date) => BASES.map((_, i) => mk(date, 9 * 60 + i * 12, 180, 330))), { method: "road", from: WEEK[0], to: WEEK[4] });
    expect(same).toMatchObject({ ready: true, overhead: 150, factor: 1 });
  });

  it("on a route, what is added for packing up goes on the drives between stops only", () => {
    const flat: DriveModel = { method: "road", from: "", to: "", drives: 40, days: 6, leftOut: 0, ready: true, overhead: 100, factor: 1, bands: LEARN_BANDS.map(() => ({ drives: 0, factor: 1 })), cells: [0, 1, 2, 3, 4, 5, 6].map(() => LEARN_BANDS.map(() => 1)), errorBefore: 0, errorAfter: 0 };
    const w = { date: "2026-11-02", startTime: "07:30", minutes: [30, 10, 30, 30], day: { loadMinutes: 0, lunchMinutes: 0, lunchAt: "12:00" } };
    const leg = (seconds: number) => ({ meters: 1000, seconds });
    // From the shop: the first drive is from it, a to-do with no place adds none, the last is back to it.
    const c = correctLegs(flat, w, [leg(300), null, leg(200), leg(400)], leg(500), true)!;
    expect(c.legs.map((l) => l?.seconds ?? null)).toEqual([300, null, 300, 500]);
    expect(c.endLeg?.seconds).toBe(500);
    expect(c.learnedSeconds).toBe(200);
    // A route with no start: every drive there is runs between two stops.
    expect(correctLegs(flat, w, [null, leg(200), leg(400), null], null, false)!.legs.map((l) => l?.seconds ?? null)).toEqual([null, 300, 500, null]);
    expect(correctLegs({ ...flat, ready: false }, w, [leg(300)], null, true)).toBeNull();
  });
});

describe("learning from our crews, on the boards", () => {
  let before: any;

  it("is off until an admin turns it on, and says how far the history has got", async () => {
    const l = await learning();
    expect(l).toMatchObject({ on: false, ready: false });
    expect(l.model).toMatchObject({ method: "estimate", drives: 0, days: 0, ready: false });
    // A manager's board knows whether it's on, not what was learned; and only an admin switches it.
    expect((await list(today)).learning).toEqual({ on: false, ready: false });
    expect((await call("PUT", "/dispatch/settings", "mgr", { learn: true })).status).toBe(403);
    expect((await call("POST", "/dispatch/settings/learn", "mgr")).status).toBe(403);
  });

  it("six days of Completed and Arrived taps: it finds the two minutes and the half again", async () => {
    for (let n = 6; n >= 1; n--) await work(await routeFor(plus(today, -n)));
    // One more day with lunch in the plan: the drive across lunch isn't a clean drive, so it's left out.
    expect((await call("PUT", "/dispatch/settings", "owner", { lunchMinutes: 30, lunchAt: "09:00" })).status).toBe(200);
    const lunchDay = await work(await routeFor(plus(today, -7)));
    expect((await call("PUT", "/dispatch/settings", "owner", { lunchMinutes: 0 })).status).toBe(200);
    // The plan kept at each Arrived has the drive as it was measured, and how.
    expect(lunchDay[1]).toMatchObject({ plannedStop: 2, plannedMeasured: "estimate" });
    expect(lunchDay[1].plannedBaseSeconds).toBe(lunchDay[1].plannedDriveSeconds);
    expect(lunchDay[0].plannedBaseSeconds).toBeGreaterThan(0);

    const again = await call("POST", "/dispatch/settings/learn", "owner");
    expect(again.status).toBe(200);
    const m = again.body.learning.model as DriveModel;
    expect(m).toMatchObject({ method: "estimate", ready: true, drives: 41, days: 7, leftOut: 1, overhead: 120, factor: 1.5 });
    expect(m.cells.flat().every((f) => f === 1.5)).toBe(true);
    expect(m.errorBefore).toBeGreaterThan(120);
    expect(m.errorAfter).toBeLessThanOrEqual(1);
    // Worked out, and still not in use.
    expect(again.body.learning).toMatchObject({ on: false, ready: true });
    expect((await list(today)).learning).toEqual({ on: false, ready: true });
    const report = (await call("GET", "/dispatch/plan-vs-actual?days=10", "owner")).body;
    expect(report.learning).toMatchObject({ on: false, ready: true });
    expect(report.totals.between.legs).toBeGreaterThanOrEqual(41);
  });

  it("turned on, the routes already saved for the coming days are corrected, and new ones as they're saved", async () => {
    const tomorrow = plus(today, 1);
    await routeFor(tomorrow);
    before = await routeOf(tomorrow);
    expect(before.learnedSeconds).toBeNull();
    const on = await call("PUT", "/dispatch/settings", "owner", { learn: true });
    expect(on.body.learning).toMatchObject({ on: true, ready: true });
    const after = await routeOf(tomorrow);
    // From the shop and back to it: half again as long. Between stops: that, and two minutes.
    expect(after.stops.map((s: any) => s.leg.seconds)).toEqual(before.stops.map((s: any, i: number) => Math.round((i ? 120 : 0) + 1.5 * s.leg.seconds)));
    expect(after.endLeg.seconds).toBe(Math.round(1.5 * before.endLeg.seconds));
    const total = [...after.stops.map((s: any) => s.leg.seconds), after.endLeg.seconds].reduce((a: number, b: number) => a + b, 0);
    expect(after.totalDriveSeconds).toBe(total);
    expect(after.learnedSeconds).toBe(total - before.totalDriveSeconds);
    expect(after.stops.every((s: any, i: number) => s.leg.meters === before.stops[i].leg.meters)).toBe(true);
    // A route built now comes out corrected, while it's being ordered and when it's saved.
    const day = plus(today, 2);
    const ids = await routeFor(day);
    const fresh = await routeOf(day);
    expect(fresh.stops.map((s: any) => s.leg.seconds)).toEqual(after.stops.map((s: any) => s.leg.seconds));
    expect(fresh.learnedSeconds).toBe(after.learnedSeconds);
    const p = await call("POST", "/dispatch/routes/preview", "mgr", { date: day, keys: ids.map((id) => `v:${id}`) });
    expect(p.body.learnedSeconds).toBe(after.learnedSeconds);
    expect(p.body.totalDriveSeconds).toBe(after.totalDriveSeconds);
    // Re-measuring a day ("Update drive times") keeps it corrected, from the drives as measured.
    expect((await call("POST", "/dispatch/retime", "mgr", { date: day })).body).toMatchObject({ routes: 1 });
    expect((await routeOf(day)).totalDriveSeconds).toBe(after.totalDriveSeconds);
  });

  it("it never learns from its own correction: a corrected day teaches the same thing", async () => {
    const kept = await work(await routeFor(today));
    // The plan the crew saw had the corrected drive; beside it, the drive as it was measured.
    expect(kept[1].plannedDriveSeconds).toBe(Math.round(120 + 1.5 * kept[1].plannedBaseSeconds!));
    expect(kept[0].plannedDriveSeconds).toBe(Math.round(1.5 * kept[0].plannedBaseSeconds!));
    const m = (await call("POST", "/dispatch/settings/learn", "owner")).body.learning.model as DriveModel;
    expect(m).toMatchObject({ ready: true, drives: 47, days: 8, overhead: 120, factor: 1.5 });
    // And on that day the plan held: the crew reached each stop when it said.
    const day = (await call("GET", `/dispatch/plan-vs-actual?from=${today}&to=${today}`, "owner")).body.days.find((d: any) => d.date === today);
    expect(day.between.legs).toBe(6);
    expect(Math.abs(day.between.actual - day.between.planned)).toBeLessThanOrEqual(2);
  });

  it("each night it is worked out again, once, after 2 am", async () => {
    const stamp = async () => (await db.select({ at: driveLearning.fittedAt }).from(driveLearning).where(eq(driveLearning.companyId, companyId)))[0].at.getTime();
    const old = new Date(Date.now() - 2 * 86_400_000);
    await db.update(driveLearning).set({ fittedAt: old }).where(eq(driveLearning.companyId, companyId));
    // 1 am: not yet.
    await runDriveLearning(zonedTime(today, "01:00", TZ));
    expect(await stamp()).toBe(old.getTime());
    expect(await runDriveLearning(zonedTime(today, "03:00", TZ))).toBeGreaterThanOrEqual(1);
    const fitted = await stamp();
    expect(fitted).toBeGreaterThan(old.getTime());
    // Later the same night: already done.
    await runDriveLearning(zonedTime(today, "04:00", TZ));
    expect(await stamp()).toBe(fitted);
  });

  it("turned off, the coming routes go back to the drives as measured", async () => {
    const tomorrow = plus(today, 1);
    const off = await call("PUT", "/dispatch/settings", "owner", { learn: false });
    expect(off.body.learning).toMatchObject({ on: false, ready: true });
    const back = await routeOf(tomorrow);
    expect(back.stops.map((s: any) => s.leg.seconds)).toEqual(before.stops.map((s: any) => s.leg.seconds));
    expect(back.endLeg.seconds).toBe(before.endLeg.seconds);
    expect(back).toMatchObject({ totalDriveSeconds: before.totalDriveSeconds, learnedSeconds: null });
    // A day already worked keeps the plan it was worked to. (The visits that were worked to a plan, picked by that:
    // "any one visit" could be one for tomorrow, which has no plan yet, and failed now and then.)
    const worked = await db.select().from(visits).where(and(eq(visits.companyId, companyId), isNotNull(visits.plannedStop)));
    expect(worked.length).toBeGreaterThan(0);
    expect(worked.filter((v) => v.plannedDriveSeconds !== null).length).toBeGreaterThan(0);
  });
});
