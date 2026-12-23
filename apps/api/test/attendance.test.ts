/** Attendance: report from shifts vs punches, calendar changes, rules, alerts and points. */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { FastifyInstance } from "fastify";
import { buildApp } from "../src/app";
import { pool } from "../src/db";
import { flushNotifications, setPushTransport } from "../src/lib/notify";
import { runScheduledChecks } from "../src/lib/jobs";

let app: FastifyInstance;
const suffix = Date.now();
const email = (n: string) => `${n}-${suffix}@attend.test`;
const T: Record<string, string> = {};
const ID: Record<string, string> = {};

async function call(method: string, url: string, who: string, payload?: unknown) {
  const res = await app.inject({ method: method as never, url, payload: payload as never, headers: { authorization: `Bearer ${T[who]}` } });
  return { status: res.statusCode, body: res.json() };
}
const inbox = async (who: string) => (await call("GET", "/notifications", who)).body.items as any[];

/** 8am–4pm Central on a day in October 2026 (CDT, UTC-5). */
const at = (day: string, hour: number, min = 0) => new Date(Date.UTC(Number(day.slice(0, 4)), Number(day.slice(5, 7)) - 1, Number(day.slice(8, 10)), hour + 5, min)).toISOString();

async function shift(day: string) {
  const s = await call("POST", "/shifts", "owner", { employeeId: ID.crew, startsAt: at(day, 8), endsAt: at(day, 16) });
  expect(s.status).toBe(200);
}
async function punch(day: string, inH: number, inM: number, outH: number, outM: number) {
  await call("POST", "/time/clock-in", "crew", {});
  await call("POST", "/time/clock-out", "crew", {});
  const e = ((await call("GET", "/time/entries", "crew")).body as any[]).find((x: any) => !x.clockIn.startsWith("2026-10"));
  await call("PATCH", `/time/entries/${e.id}`, "owner", { clockIn: at(day, inH, inM), clockOut: at(day, outH, outM) });
}

beforeAll(async () => {
  setPushTransport({ send: async (m) => m.map(() => ({ status: "ok" as const, id: "x" })) });
  app = await buildApp({ logger: false });
  const signup = await app.inject({ method: "POST", url: "/auth/signup", payload: { companyName: "Attend Co", firstName: "Ann", lastName: "Owner", email: email("owner"), password: "password123" } });
  T.owner = signup.json().token;
  // The owner's deletes need deleting switched on (Settings → Recycle Bin); these tests are about the deletes themselves.
  await call("PUT", "/recycle-bin/deleting", "owner", { on: true, autoOff: "never" });
  // lead: a manager (no Time clock access beyond their own); keeper: a manager given admin in Time clock.
  for (const [who, role] of [["lead", "manager"], ["keeper", "manager"], ["crew", "employee"], ["other", "employee"]]) {
    const e = await call("POST", "/employees", "owner", { firstName: who, lastName: "Person", email: email(who), password: "password123", role });
    ID[who] = e.body.id;
    T[who] = (await app.inject({ method: "POST", url: "/auth/login", payload: { email: email(who), password: "password123" } })).json().token;
  }
  expect((await call("PUT", `/permissions/${ID.keeper}`, "owner", { areas: { time: "admin" } })).status).toBe(200);
  // Mon–Fri Oct 12–16: on time, late, no-show, sick (approved sick time), left early.
  for (const d of ["2026-10-12", "2026-10-13", "2026-10-14", "2026-10-15", "2026-10-16"]) await shift(d);
  await call("POST", "/shifts/publish", "owner", { from: "2026-10-12T00:00:00.000Z", to: "2026-10-19T00:00:00.000Z" });
  await punch("2026-10-12", 7, 58, 16, 2);
  await punch("2026-10-13", 8, 20, 16, 0);
  await punch("2026-10-16", 8, 0, 14, 0);
  const sick = await call("POST", "/pto/policies", "owner", { name: "Sick Leave" });
  await call("POST", "/pto/adjustments", "owner", { employeeId: ID.crew, policyId: sick.body.id, hours: 40, reason: "grant" });
  const req = await call("POST", "/pto/requests", "crew", { policyId: sick.body.id, startDate: "2026-10-15", endDate: "2026-10-15", hours: 8 });
  await call("POST", `/pto/requests/${req.body.id}/decide`, "owner", { status: "approved" });
});

afterAll(async () => {
  await app.close();
  await flushNotifications();
  await pool.end();
});

describe("attendance", () => {
  it("compares the schedule with punches and time off", async () => {
    const r = await call("GET", "/attendance?from=2026-10-12&to=2026-10-16", "keeper");
    expect(r.status).toBe(200);
    const crew = r.body.people.find((p: any) => p.employee.id === ID.crew);
    expect(crew.days.map((d: any) => [d.date, d.status, d.points])).toEqual([
      ["2026-10-12", "on_time", 0],
      ["2026-10-13", "tardy", 0.5],
      ["2026-10-14", "no_show", 1],
      ["2026-10-15", "sick", 0],
      ["2026-10-16", "early_leave", 0.5],
    ]);
    expect(crew.days[1].shifts[0].minutesLate).toBe(20);
    expect(crew.summary).toMatchObject({ scheduledDays: 5, onTime: 1, tardy: 1, noShow: 1, sick: 1, earlyLeave: 1, onTimeRate: 25, minutesLate: 20 });
    expect(crew.points.total).toBe(2);
    expect(r.body.canEdit).toBe(true); // admin in Time clock: sees and changes everyone's
  });

  it("employees see only their own; only owners/admins change days and rules", async () => {
    const mine = await call("GET", "/attendance?from=2026-10-12&to=2026-10-16", "other");
    expect(mine.body.people.map((p: any) => p.employee.id)).toEqual([ID.other]);
    expect((await call("GET", `/attendance?from=2026-10-12&to=2026-10-16&employeeId=${ID.crew}`, "other")).body.people.map((p: any) => p.employee.id)).toEqual([ID.other]);
    expect((await call("PUT", "/attendance/override", "lead", { employeeId: ID.crew, date: "2026-10-14", status: "sick" })).status).toBe(403);
    expect((await call("PUT", "/attendance/rules", "lead", {})).status).toBe(403);
  });

  it("everything beyond your own time takes admin in Time clock: a plain manager gets only their own", async () => {
    const lead = await call("GET", "/attendance?from=2026-10-12&to=2026-10-16", "lead");
    expect(lead.body.people.map((p: any) => p.employee.id)).toEqual([ID.lead]);
    expect(lead.body.canEdit).toBe(false);
    expect((await call("GET", "/time/timesheets?from=2026-10-12&to=2026-10-19", "lead")).status).toBe(403);
    expect((await call("GET", "/time/who-is-in", "lead")).status).toBe(403);
    expect((await call("POST", "/time/entries/approve", "lead", { ids: [] })).status).toBe(403);
    expect((await call("POST", "/job-sites", "lead", { name: "Yard", lat: 35.2, lng: -97.4 })).status).toBe(403);
    expect(((await call("GET", `/time/entries?employeeId=${ID.crew}`, "lead")).body as any[]).every((e) => e.employeeId === ID.lead)).toBe(true);
    // The manager given admin in Time clock gets all of it.
    expect((await call("GET", "/time/timesheets?from=2026-10-12&to=2026-10-19", "keeper")).status).toBe(200);
    expect((await call("GET", "/time/who-is-in", "keeper")).status).toBe(200);
    expect(((await call("GET", `/time/entries?employeeId=${ID.crew}`, "keeper")).body as any[]).length).toBeGreaterThan(0);
  });

  it("owners and admins change a day (e.g. called in sick), with a note, and can put it back", async () => {
    const set = await call("PUT", "/attendance/override", "owner", { employeeId: ID.crew, date: "2026-10-14", status: "sick", note: "Called at 6:45am" });
    expect(set.body.day).toMatchObject({ status: "sick", auto: "no_show", overridden: true, note: "Called at 6:45am", points: 0 });
    expect(set.body.points.total).toBe(1);
    // A custom points amount for one day.
    const custom = await call("PUT", "/attendance/override", "owner", { employeeId: ID.crew, date: "2026-10-13", status: "tardy", points: 0 });
    expect(custom.body.day.points).toBe(0);
    // Back to automatic.
    expect((await call("PUT", "/attendance/override", "owner", { employeeId: ID.crew, date: "2026-10-13", status: null })).body.day).toMatchObject({ status: "tardy", overridden: false, points: 0.5 });
    // A day with no shift can be marked too.
    expect((await call("PUT", "/attendance/override", "owner", { employeeId: ID.crew, date: "2026-10-17", status: "excused" })).body.day.status).toBe("excused");
  });

  it("the grace period and points are set in the software", async () => {
    const rules = (await call("GET", "/attendance/rules", "crew")).body;
    expect(rules).toMatchObject({ graceMinutes: 5, noShowMinutes: 30, pointsExpireDays: 90 });
    const saved = await call("PUT", "/attendance/rules", "owner", { ...rules, graceMinutes: 25, tardyPoints: 1, thresholds: [{ points: 5, label: "Written" }, { points: 2, label: "Talk" }] });
    expect(saved.body.thresholds.map((t: any) => t.points)).toEqual([2, 5]);
    const crew = (await call("GET", "/attendance?from=2026-10-12&to=2026-10-16", "owner")).body.people.find((p: any) => p.employee.id === ID.crew);
    expect(crew.days.find((d: any) => d.date === "2026-10-13").status).toBe("on_time"); // 20 minutes late is within 25
    expect((await call("PUT", "/attendance/rules", "owner", { ...rules, graceMinutes: -1 })).status).toBe(400);
    await call("PUT", "/attendance/rules", "owner", rules);
  });

  it("alerts Time clock admins and the employee once when someone hasn't clocked in", async () => {
    await call("POST", "/shifts", "owner", { employeeId: ID.other, startsAt: at("2026-10-19", 8), endsAt: at("2026-10-19", 16) });
    await call("POST", "/shifts/publish", "owner", { from: "2026-10-19T00:00:00.000Z", to: "2026-10-20T00:00:00.000Z" });
    // 20 minutes in: not yet (alert at 30).
    await runScheduledChecks(new Date(at("2026-10-19", 8, 20)));
    await flushNotifications();
    expect((await inbox("keeper")).some((n) => n.title.includes("hasn't clocked in"))).toBe(false);
    await runScheduledChecks(new Date(at("2026-10-19", 8, 35)));
    await runScheduledChecks(new Date(at("2026-10-19", 8, 50)));
    await flushNotifications();
    const keeper = (await inbox("keeper")).filter((n) => n.title === "other Person hasn't clocked in");
    expect(keeper).toHaveLength(1);
    expect(keeper[0].link).toEqual({ screen: "attendance", employeeId: ID.other });
    // A plain manager doesn't get time clock alerts.
    expect((await inbox("lead")).some((n) => n.title.includes("hasn't clocked in"))).toBe(false);
    expect((await inbox("other")).filter((n) => n.title === "You haven't clocked in")).toHaveLength(1);
    // Someone who clocked in isn't flagged.
    await shift("2026-10-20");
    await call("POST", "/shifts/publish", "owner", { from: "2026-10-20T00:00:00.000Z", to: "2026-10-21T00:00:00.000Z" });
    await punch("2026-10-20", 8, 1, 16, 0);
    await runScheduledChecks(new Date(at("2026-10-20", 8, 45)));
    await flushNotifications();
    expect((await inbox("keeper")).some((n) => n.title === "crew Person hasn't clocked in" && n.body.includes("8:00"))).toBe(false);
  });

  it("alerts Time clock admins when someone reaches a point level", async () => {
    await call("PUT", "/attendance/rules", "owner", { ...(await call("GET", "/attendance/rules", "owner")).body, thresholds: [{ points: 2, label: "Verbal warning" }] });
    // crew: late (0.5) + early (0.5) + another no-show below = 2.
    await shift("2026-10-21");
    await call("POST", "/shifts/publish", "owner", { from: "2026-10-21T00:00:00.000Z", to: "2026-10-22T00:00:00.000Z" });
    await runScheduledChecks(new Date(at("2026-10-22", 9)));
    await runScheduledChecks(new Date(at("2026-10-22", 11)));
    await flushNotifications();
    const n = (await inbox("keeper")).filter((x) => x.title === "crew Person reached 2 attendance points");
    expect((await inbox("lead")).some((x) => x.title === "crew Person reached 2 attendance points")).toBe(false);
    expect(n).toHaveLength(1);
    expect(n[0].body).toContain("Verbal warning");
  });
});

describe("fixing attendance and flexible rules", () => {
  const week = "/attendance?from=2026-10-12&to=2026-10-16";
  const crewDays = async () => (await call("GET", week, "owner")).body.people.find((p: any) => p.employee.id === ID.crew).days as any[];

  it("each day lists its punches, and Time clock admins add or remove one to fix the day", async () => {
    const days = await crewDays();
    expect(days.find((d) => d.date === "2026-10-13").punches).toHaveLength(1);
    expect(days.find((d) => d.date === "2026-10-14").punches).toEqual([]);
    // The no-show actually worked: a manager adds the missed punch.
    expect((await call("POST", "/time/entries", "crew", { employeeId: ID.crew, clockIn: at("2026-10-14", 8), clockOut: at("2026-10-14", 16) })).status).toBe(403);
    expect((await call("POST", "/time/entries", "lead", { employeeId: ID.crew, clockIn: at("2026-10-14", 8), clockOut: at("2026-10-14", 16) })).status).toBe(403);
    const added = await call("POST", "/time/entries", "keeper", { employeeId: ID.crew, clockIn: at("2026-10-14", 8), clockOut: at("2026-10-14", 16) });
    expect(added.status).toBe(200);
    // (An owner marked that day sick earlier, so look at what the punches now show.)
    expect((await crewDays()).find((d) => d.date === "2026-10-14").auto).toBe("on_time");
    // Overlapping an existing punch is refused.
    expect((await call("POST", "/time/entries", "keeper", { employeeId: ID.crew, clockIn: at("2026-10-14", 9), clockOut: at("2026-10-14", 10) })).status).toBe(409);
    // Removing it puts the day back.
    // (Deleting a punch is the owner's alone: it goes to the recycle bin.)
    expect((await call("DELETE", `/time/entries/${added.body.id}`, "lead")).status).toBe(403);
    expect((await call("DELETE", `/time/entries/${added.body.id}`, "keeper")).status).toBe(403);
    expect((await call("DELETE", `/time/entries/${added.body.id}`, "owner")).status).toBe(200);
    expect((await crewDays()).find((d) => d.date === "2026-10-14").auto).toBe("no_show");
  });

  it("very late and left very early earn their own points; both can count on one day", async () => {
    const rules = (await call("GET", "/attendance/rules", "owner")).body;
    expect(rules).toMatchObject({ lateTierMinutes: 0, earlyTierMinutes: 0, countLateAndEarly: false });
    // Tue 10/13 was 20 minutes late; Fri 10/16 left 2 hours early.
    await call("PUT", "/attendance/rules", "owner", { ...rules, graceMinutes: 5, tardyPoints: 0.5, earlyLeavePoints: 0.5, lateTierMinutes: 15, lateTierPoints: 1, earlyTierMinutes: 60, earlyTierPoints: 2 });
    let days = await crewDays();
    expect(days.find((d) => d.date === "2026-10-13").points).toBe(1);
    expect(days.find((d) => d.date === "2026-10-16").points).toBe(2);
    // Mon 10/12: make it late (8:30, very late) and early (3:30 pm, not very early); with both counting it earns 1 + 0.5.
    const mon = days.find((d) => d.date === "2026-10-12").punches[0];
    await call("PATCH", `/time/entries/${mon.id}`, "keeper", { clockIn: at("2026-10-12", 8, 30), clockOut: at("2026-10-12", 15, 30) });
    expect((await crewDays()).find((d) => d.date === "2026-10-12").points).toBe(1);
    await call("PUT", "/attendance/rules", "owner", { ...(await call("GET", "/attendance/rules", "owner")).body, countLateAndEarly: true });
    days = await crewDays();
    expect(days.find((d) => d.date === "2026-10-12")).toMatchObject({ status: "tardy", points: 1.5 });
    await call("PUT", "/attendance/rules", "owner", rules);
  });
});

describe("clock-in early buffer", () => {
  it("notes days someone clocked in earlier than the buffer allows", async () => {
    const rules = (await call("GET", "/attendance/rules", "owner")).body;
    expect(rules).toMatchObject({ earlyClockInMinutes: 0, earlyClockInAction: "note" });
    await call("PUT", "/attendance/rules", "owner", { ...rules, earlyClockInMinutes: 10, earlyClockInAction: "points", earlyClockInPoints: 0.25 });
    // Fri 10/16 punch moved to start at 7:30 for an 8:00 shift (and still leaves at 2pm: left early).
    const days = (await call("GET", "/attendance?from=2026-10-12&to=2026-10-16", "owner")).body.people.find((p: any) => p.employee.id === ID.crew).days as any[];
    const fri = days.find((d) => d.date === "2026-10-16");
    await call("PATCH", `/time/entries/${fri.punches[0].id}`, "keeper", { clockIn: at("2026-10-16", 7, 30), clockOut: at("2026-10-16", 14) });
    const after = (await call("GET", "/attendance?from=2026-10-12&to=2026-10-16", "owner")).body.people.find((p: any) => p.employee.id === ID.crew);
    const day = after.days.find((d: any) => d.date === "2026-10-16");
    expect(day).toMatchObject({ earlyIn: true, status: "early_leave" });
    expect(day.shifts[0].minutesEarlyIn).toBe(30);
    expect(day.points).toBe(0.25 + rules.earlyLeavePoints);
    expect(after.summary.earlyClockIns).toBe(1);
    await call("PUT", "/attendance/rules", "owner", rules);
  });

  it("can stop people clocking in too early at the time clock", async () => {
    const rules = (await call("GET", "/attendance/rules", "owner")).body;
    await call("PUT", "/attendance/rules", "owner", { ...rules, earlyClockInMinutes: 15, earlyClockInAction: "block" });
    const soon = (min: number) => new Date(Date.now() + min * 60_000).toISOString();
    const s = await call("POST", "/shifts", "owner", { employeeId: ID.other, startsAt: soon(120), endsAt: soon(480) });
    await call("POST", "/shifts/publish", "owner", { from: soon(-60), to: soon(600) });
    const tooEarly = await call("POST", "/time/clock-in", "other", {});
    expect(tooEarly.status).toBe(400);
    expect(tooEarly.body.error).toMatch(/^Your shift starts at .+\. You can clock in from .+\.$/);
    // Within the buffer it's fine.
    await call("PATCH", `/shifts/${s.body.shift.id}`, "owner", { startsAt: soon(10), endsAt: soon(480) });
    expect((await call("POST", "/time/clock-in", "other", {})).status).toBe(200);
    await call("POST", "/time/clock-out", "other", {});
    await call("PUT", "/attendance/rules", "owner", rules);
  });
});

describe("deleting days from attendance", () => {
  const days = async (who = "owner") => (await call("GET", `/attendance?from=2026-11-02&to=2026-11-06&employeeId=${ID.crew}`, who)).body.people[0];

  it("owners and admins delete a no-show or a worked day (its punches too), see it under deleted days, and restore it", async () => {
    // Mon Nov 2: a no-show; Tue Nov 3: worked late; Wed Nov 4: punched in with no shift.
    for (const d of ["2026-11-02", "2026-11-03"]) await shift(d);
    await call("POST", "/shifts/publish", "owner", { from: "2026-11-02T00:00:00.000Z", to: "2026-11-07T00:00:00.000Z" });
    await punch("2026-11-03", 8, 30, 16, 0);
    const extra = await call("POST", "/time/entries", "keeper", { employeeId: ID.crew, clockIn: at("2026-11-04", 9), clockOut: at("2026-11-04", 12) });
    expect(extra.status).toBe(200);
    let p = await days();
    expect(p.days.map((d: any) => [d.date, d.status])).toEqual([["2026-11-02", "no_show"], ["2026-11-03", "tardy"], ["2026-11-04", "unscheduled"]]);
    const pointsBefore = p.points.total;

    // Only the owner.
    expect((await call("POST", "/attendance/delete-day", "lead", { employeeId: ID.crew, date: "2026-11-02" })).status).toBe(403);
    expect((await call("POST", "/attendance/delete-day", "keeper", { employeeId: ID.crew, date: "2026-11-02" })).status).toBe(403);
    expect((await call("POST", "/attendance/delete-day", "owner", { employeeId: ID.crew, date: "2026-11-05" })).status).toBe(404);

    // The no-show: gone from the days, its point too; listed as deleted with who and why.
    const noShow = await call("POST", "/attendance/delete-day", "owner", { employeeId: ID.crew, date: "2026-11-02", note: "Shift was cancelled" });
    expect(noShow.body).toEqual({ deletedPunches: 0, restorable: true });
    p = await days();
    expect(p.days.map((d: any) => d.date)).toEqual(["2026-11-03", "2026-11-04"]);
    expect(p.summary.noShow).toBe(0);
    expect(p.points.total).toBe(pointsBefore - 1);
    expect(p.deletedDays).toEqual([{ date: "2026-11-02", note: "Shift was cancelled", by: "Ann Owner", at: expect.any(String) }]);
    // The employee doesn't see deleted days (and a plain manager sees only their own attendance).
    expect((await days("lead")).employee.id).toBe(ID.lead);
    expect((await days("crew")).days.map((d: any) => d.date)).toEqual(["2026-11-03", "2026-11-04"]);

    // The late day: its punch is deleted too (the hours come off the timesheet).
    const late = await call("POST", "/attendance/delete-day", "owner", { employeeId: ID.crew, date: "2026-11-03" });
    expect(late.body).toEqual({ deletedPunches: 1, restorable: true });
    const entries = (await call("GET", `/time/entries?employeeId=${ID.crew}`, "keeper")).body as any[];
    expect(entries.some((e) => e.clockIn === at("2026-11-03", 8, 30))).toBe(false);

    // A day with no shift: its punches go (to the recycle bin, like the rest).
    expect((await call("POST", "/attendance/delete-day", "owner", { employeeId: ID.crew, date: "2026-11-04" })).body).toEqual({ deletedPunches: 1, restorable: true });
    p = await days();
    expect(p.days).toEqual([]);
    expect(p.deletedDays.map((d: any) => d.date)).toEqual(["2026-11-02", "2026-11-03"]);

    // Restore: the schedule shows them again (with no punches left, both are no-shows).
    expect((await call("PUT", "/attendance/override", "owner", { employeeId: ID.crew, date: "2026-11-03", status: null })).body.day).toMatchObject({ status: "no_show", overridden: false });
    p = await days();
    expect(p.days.map((d: any) => [d.date, d.status])).toEqual([["2026-11-03", "no_show"]]);
    expect(p.deletedDays.map((d: any) => d.date)).toEqual(["2026-11-02"]);
    // A deleted day can't be set through the status menu, only by Delete day.
    expect((await call("PUT", "/attendance/override", "owner", { employeeId: ID.crew, date: "2026-11-03", status: "deleted" })).status).toBe(400);
  });
});
