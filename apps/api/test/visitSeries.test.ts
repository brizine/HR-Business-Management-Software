/** Recurring work orders: rules (weekdays, Nth weekday), no end date and top-up, changing how often or the end, pausing, older series. */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { FastifyInstance } from "fastify";
import { sql } from "drizzle-orm";
import { buildApp } from "../src/app";
import { db, pool } from "../src/db";
import { topUpVisitSeries } from "../src/lib/visitSeries";
import { flushNotifications, setPushTransport } from "../src/lib/notify";

let app: FastifyInstance;
const suffix = Date.now();
const email = (n: string) => `${n}-${suffix}@series.test`;
const T: Record<string, string> = {};
const ID: Record<string, string> = {};

async function call(method: string, url: string, who: string, payload?: unknown) {
  const res = await app.inject({ method: method as never, url, payload: payload as never, headers: { authorization: `Bearer ${T[who]}` } });
  let body: any = null;
  try { body = res.json(); } catch { body = null; }
  return { status: res.statusCode, body };
}
const iso = (d: Date) => d.toISOString().slice(0, 10);
const plus = (d: string, n: number) => iso(new Date(Date.parse(`${d}T00:00:00Z`) + n * 86_400_000));
const dow = (d: string) => new Date(`${d}T00:00:00Z`).getUTCDay();
let today = "";
/** The next date on or after `from` that falls on weekday `w` (0 = Sunday). */
const nextDow = (from: string, w: number) => plus(from, (w - dow(from) + 7) % 7);
const base = () => ({ title: "Mowing", customerId: ID.cust, propertyId: ID.prop, scheduling: "repeat", lines: [{ description: "Mowing", quantity: 1, unitPriceCents: 4500 }] });
/** The series' work orders, oldest first. */
async function seriesVisits(seriesId: string) {
  const r = await db.execute(sql`select id, number, date::text as date, status, title from visits where series_id = ${seriesId} order by date`);
  return r.rows as { id: string; number: number; date: string; status: string; title: string }[];
}
async function make(body: Record<string, unknown>) {
  const r = await call("POST", "/visits", "office", { ...base(), ...body });
  expect(r.status, JSON.stringify(r.body)).toBe(200);
  return { visit: r.body, seriesId: r.body.seriesId as string };
}

beforeAll(async () => {
  setPushTransport({ send: async (m) => m.map(() => ({ status: "ok" as const, id: "x" })) });
  app = await buildApp({ logger: false });
  T.owner = (await app.inject({ method: "POST", url: "/auth/signup", payload: { companyName: "Series Co", firstName: "Sue", lastName: "Owner", email: email("owner"), password: "password123" } })).json().token;
  await call("PUT", "/auth/policy", "owner", { twoFactorRequiredFor: "none" });
  for (const [who, role] of [["office", "manager"], ["tech", "employee"]] as const) {
    await call("POST", "/employees", "owner", { firstName: who, lastName: "Person", email: email(who), password: "password123", role });
    T[who] = (await app.inject({ method: "POST", url: "/auth/login", payload: { email: email(who), password: "password123" } })).json().token;
  }
  ID.cust = (await call("POST", "/customers", "office", { firstName: "Ray", lastName: "Peat", email: email("ray"), property: { street: "5 Elm St", city: "Norman", zip: "73069" } })).body.id;
  ID.prop = (await call("GET", `/customers/${ID.cust}`, "office")).body.properties[0].id;
  today = (await call("GET", "/my-day", "office")).body.today;
});

afterAll(async () => {
  await app.close();
  await flushNotifications();
  await pool.end();
});

describe("recurring work orders", () => {
  it("repeats on chosen weekdays, skipping the off-season months, to an end date", async () => {
    const start = nextDow(plus(today, 1), 1);
    const { visit, seriesId } = await make({ date: start, rule: { freq: "weekly", every: 1, weekdays: [1, 4], end: "date", until: plus(start, 27) }, offMonths: [] });
    const vs = await seriesVisits(seriesId);
    expect(vs.map((v) => dow(v.date))).toEqual([1, 4, 1, 4, 1, 4, 1, 4]);
    expect(visit.repeatLabel).toBe("Every week on Mon, Thu");
    const info = (await call("GET", `/visits/series/${seriesId}`, "office")).body;
    expect(info).toMatchObject({ label: "Every week on Mon, Thu", end: expect.stringMatching(/^until /), left: 8, paused: null, ended: false });
    expect((await call("GET", `/visits/${visit.id}`, "office")).body.series.id).toBe(seriesId);
    // The off-season: every week, but none in the start's month.
    const month = Number(start.slice(5, 7));
    const off = await make({ date: start, rule: { freq: "weekly", every: 1, end: "date", until: plus(start, 120) }, offMonths: [month] });
    expect((await seriesVisits(off.seriesId)).every((v) => Number(v.date.slice(5, 7)) !== month)).toBe(true);
    expect(off.visit.repeatLabel).toMatch(/\(not [A-Z][a-z]{2}\)$/);
  });

  it("repeats on the Nth weekday of the month, N times", async () => {
    const { seriesId, visit } = await make({ date: plus(today, 1), rule: { freq: "monthly", every: 1, by: "nth", nth: 2, weekday: 2, end: "count", count: 4 } });
    const vs = await seriesVisits(seriesId);
    expect(vs).toHaveLength(4);
    for (const v of vs) {
      expect(dow(v.date)).toBe(2);
      expect(Math.ceil(Number(v.date.slice(8)) / 7)).toBe(2);
    }
    expect(visit.repeatLabel).toBe("The second Tuesday of every month");
    expect((await call("GET", `/visits/series/${seriesId}`, "office")).body.end).toBe("4 work orders");
  });

  it("checks the rule: how many, how long, and that it makes some", async () => {
    const start = plus(today, 1);
    expect((await call("POST", "/visits", "office", { ...base(), date: start, rule: { freq: "weekly", end: "count", count: 201 } })).status).toBe(400);
    const long = await call("POST", "/visits", "office", { ...base(), date: start, rule: { freq: "weekly", end: "date", until: plus(start, 4 * 366) } });
    expect(long.body.issues[0].message).toMatch(/three years/);
    // Every month but one far from these dates is the off-season: nothing left to make.
    const keep = ((Number(start.slice(5, 7)) + 5) % 12) + 1;
    const none = await call("POST", "/visits", "office", { ...base(), date: start, rule: { freq: "weekly", end: "date", until: plus(start, 20) }, offMonths: [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12].filter((m) => m !== keep) });
    expect(none.status).toBe(400);
    // The older repeat fields still work, and make a series with a row.
    const old = await make({ date: start, repeatUnit: "week", repeatEvery: 2, repeatUntil: plus(start, 56) });
    expect((await seriesVisits(old.seriesId))).toHaveLength(5);
    expect((await call("GET", `/visits/series/${old.seriesId}`, "office")).body.label).toMatch(/^Every 2 weeks on /);
  });

  it("with no end date: a year made now, topped up as time passes, and copying 'this and later' changes", async () => {
    const start = nextDow(plus(today, 1), 3);
    const { seriesId, visit } = await make({ date: start, rule: { freq: "weekly", every: 1, end: "never" } });
    ID.never = seriesId;
    const vs = await seriesVisits(seriesId);
    expect(vs.length).toBeGreaterThanOrEqual(52);
    expect(vs[vs.length - 1].date <= plus(start, 366)).toBe(true);
    expect((await call("GET", `/visits/series/${seriesId}`, "office")).body).toMatchObject({ end: "no end date", endingSoon: false, ended: false });
    // "This and later" from the 3rd: new title, a day later. New ones made after copy both.
    const third = vs[2];
    const v3 = (await call("GET", `/visits/${third.id}`, "office")).body;
    const edit = await call("PUT", `/visits/${third.id}?applyTo=following`, "office", {
      title: "Mowing & edging", customerId: ID.cust, propertyId: ID.prop, date: plus(v3.date, 1), lines: [{ description: "Mowing & edging", quantity: 1, unitPriceCents: 5500 }],
    });
    expect(edit.status).toBe(200);
    // Pretend time has gone by: the last couple of months' work orders aren't made yet. (Counted from today, not the
    // start, which can be a week out: the top-up only looks at series made through less than 335 days ahead.)
    const cut = plus(today, 300);
    await db.execute(sql`delete from visits where series_id = ${seriesId} and date > ${plus(cut, 1)}`);
    await db.execute(sql`update visit_series set generated_through = ${cut} where id = ${seriesId}`);
    const before = (await seriesVisits(seriesId)).length;
    expect(await topUpVisitSeries()).toBeGreaterThan(0);
    const after = await seriesVisits(seriesId);
    expect(after.length).toBeGreaterThan(before);
    const added = after.filter((x) => x.date > plus(cut, 1));
    expect(added.length).toBeGreaterThan(0);
    // Copied "this and later": the new title, and Thursdays (moved a day).
    expect(added.every((x) => x.title === "Mowing & edging" && dow(x.date) === 4)).toBe(true);
    const one = (await call("GET", `/visits/${added[0].id}`, "office")).body;
    expect(one.lines.map((l: any) => [l.description, l.unitPriceCents])).toEqual([["Mowing & edging", 5500]]);
    expect(one.repeatLabel).toBe(visit.repeatLabel);
    // Run again: nothing more to do.
    expect(await topUpVisitSeries()).toBe(0);
  });

  it("moves the end: more made, or the extra ones taken off, without touching the rest", async () => {
    const start = nextDow(plus(today, 1), 2);
    const { seriesId } = await make({ date: start, rule: { freq: "weekly", end: "date", until: plus(start, 21) } });
    const first = await seriesVisits(seriesId);
    expect(first).toHaveLength(4);
    const rule = (until: string) => ({ rule: { freq: "weekly", weekdays: [2], end: "date", until }, offMonths: [], from: start });
    // A look first: nothing changes.
    const check = await call("POST", `/visits/series/${seriesId}/check`, "office", rule(plus(start, 49)));
    expect(check.body).toMatchObject({ mode: "end", removed: 0, made: 4 });
    expect(await seriesVisits(seriesId)).toHaveLength(4);
    const longer = await call("PUT", `/visits/series/${seriesId}`, "office", rule(plus(start, 49)));
    expect(longer.body).toMatchObject({ mode: "end", removed: 0, made: 4, last: plus(start, 49) });
    const now = await seriesVisits(seriesId);
    expect(now).toHaveLength(8);
    // The first four kept their numbers.
    expect(now.slice(0, 4).map((v) => v.number)).toEqual(first.map((v) => v.number));
    // Shorter: the ones past the new end go.
    expect((await call("PUT", `/visits/series/${seriesId}`, "office", rule(plus(start, 14)))).body).toMatchObject({ mode: "end", removed: 5, made: 0 });
    expect((await seriesVisits(seriesId)).map((v) => v.number)).toEqual(first.slice(0, 3).map((v) => v.number));
    // No end date: a year's worth.
    const never = await call("PUT", `/visits/series/${seriesId}`, "office", { rule: { freq: "weekly", weekdays: [2], end: "never" }, offMonths: [], from: start });
    expect(never.body.mode).toBe("end");
    expect((await seriesVisits(seriesId)).length).toBeGreaterThanOrEqual(52);
    expect((await call("GET", `/visits/series/${seriesId}`, "office")).body.end).toBe("no end date");
    // Too far, or too many.
    expect((await call("PUT", `/visits/series/${seriesId}`, "office", rule(plus(today, 4 * 366)))).status).toBe(400);
  });

  it("changes how often from a date: the later open ones are replaced, the earlier ones kept", async () => {
    const start = nextDow(plus(today, 1), 1);
    const { seriesId } = await make({ date: start, rule: { freq: "weekly", end: "date", until: plus(start, 63) } });
    const was = await seriesVisits(seriesId);
    expect(was).toHaveLength(10);
    // Mark the first done: it stays whatever happens.
    await call("POST", `/visits/${was[0].id}/complete`, "office", {});
    const from = plus(start, 21);
    const change = { rule: { freq: "weekly", every: 2, weekdays: [3], end: "date", until: plus(from, 70) }, offMonths: [], from };
    const check = await call("POST", `/visits/series/${seriesId}/check`, "office", change);
    // Wednesdays every other week from `from`: +2, +16, +30, +44, +58 days.
    expect(check.body).toMatchObject({ mode: "replace", removed: 7, made: 5, label: "Every 2 weeks on Wed" });
    expect(await seriesVisits(seriesId)).toHaveLength(10);
    const done = await call("PUT", `/visits/series/${seriesId}`, "office", change);
    expect(done.body).toMatchObject({ mode: "replace", removed: 7, made: 5 });
    const now = await seriesVisits(seriesId);
    expect(now.slice(0, 3).map((v) => v.number)).toEqual(was.slice(0, 3).map((v) => v.number));
    expect(now[0].status).toBe("completed");
    const later = now.filter((v) => v.date >= from);
    expect(later.map((v) => v.date)).toEqual([2, 16, 30, 44, 58].map((n) => plus(from, n)));
    expect(later.every((v) => dow(v.date) === 3)).toBe(true);
    expect((await call("GET", `/visits/series/${seriesId}`, "office")).body.label).toBe("Every 2 weeks on Wed");
    // A change can't start in the past.
    const back = await call("PUT", `/visits/series/${seriesId}`, "office", { ...change, rule: { ...change.rule, weekdays: [4] }, from: plus(today, -3) });
    expect(back.status).toBe(400);
    expect(back.body.error).toMatch(/today or a later date/);
  });

  it("pauses from a date (no more made, not even by the top-up) and resumes from another", async () => {
    const start = nextDow(plus(today, 1), 5);
    const { seriesId } = await make({ date: start, rule: { freq: "weekly", end: "never" } });
    const from = plus(start, 14);
    const paused = await call("POST", `/visits/series/${seriesId}/pause`, "office", { from });
    expect(paused.status).toBe(200);
    expect(paused.body.removed).toBeGreaterThan(40);
    expect((await seriesVisits(seriesId)).map((v) => v.date)).toEqual([start, plus(start, 7)]);
    const info = (await call("GET", `/visits/series/${seriesId}`, "office")).body;
    expect(info).toMatchObject({ paused: { from }, left: 2, endingSoon: false, ended: false });
    expect((await call("POST", `/visits/series/${seriesId}/pause`, "office", { from })).status).toBe(400);
    // The top-up leaves a paused series alone.
    await db.execute(sql`update visit_series set generated_through = ${plus(start, 7)} where id = ${seriesId}`);
    await topUpVisitSeries();
    expect(await seriesVisits(seriesId)).toHaveLength(2);
    // Resume four weeks on: a year's worth again, from then.
    const back = plus(start, 42);
    const resumed = await call("POST", `/visits/series/${seriesId}/resume`, "office", { from: back });
    expect(resumed.body).toMatchObject({ first: back });
    const vs = await seriesVisits(seriesId);
    expect(vs[2].date).toBe(back);
    expect(vs.length).toBeGreaterThan(50);
    expect((await call("POST", `/visits/series/${seriesId}/resume`, "office", { from: back })).status).toBe(400);
    expect((await call("GET", `/visits/series/${seriesId}`, "office")).body.paused).toBeNull();
  });

  it("an older series (no row yet) gets one from its work orders; deleting 'this and later' stops a series", async () => {
    const start = nextDow(plus(today, 1), 1);
    const { seriesId } = await make({ date: start, repeatUnit: "week", repeatEvery: 3, repeatUntil: plus(start, 63), offMonths: [] });
    await db.execute(sql`delete from visit_series where id = ${seriesId}`);
    await db.execute(sql`update visits set repeat_label = 'Every 3 weeks' where series_id = ${seriesId}`);
    const info = (await call("GET", `/visits/series/${seriesId}`, "office")).body;
    expect(info).toMatchObject({ label: "Every 3 weeks", left: 4, lastDate: plus(start, 63), paused: null });
    expect(info.rule).toMatchObject({ freq: "weekly", every: 3, end: "date", until: plus(start, 63) });
    // Extending it works like any other.
    expect((await call("PUT", `/visits/series/${seriesId}`, "office", { rule: { ...info.rule, until: plus(start, 105) }, offMonths: [], from: start })).body).toMatchObject({ mode: "end", made: 2 });
    // Delete from the 2nd on: the series stops.
    const vs = await seriesVisits(seriesId);
    expect((await call("DELETE", `/visits/${vs[1].id}?scope=following`, "office")).body.deleted).toBe(5);
    expect((await call("GET", `/visits/series/${seriesId}`, "office")).body).toMatchObject({ stopped: true, left: 1 });
  });

  it("says which series end soon (My Day, the customer's list), and keeps it to managers", async () => {
    const start = plus(today, 2);
    const { seriesId } = await make({ title: "Short program", date: start, rule: { freq: "weekly", end: "date", until: plus(start, 14) } });
    const info = (await call("GET", `/visits/series/${seriesId}`, "office")).body;
    expect(info).toMatchObject({ endingSoon: true, left: 3, lastDate: plus(start, 14), title: "Short program", customer: { id: ID.cust, name: "Ray Peat" } });
    const myDay = (await call("GET", "/my-day", "office")).body;
    expect(myDay.seriesEnding.map((s: any) => s.id)).toContain(seriesId);
    expect(myDay.seriesEnding.map((s: any) => s.id)).not.toContain(ID.never);
    expect((await call("GET", "/my-day", "tech")).body.seriesEnding ?? []).toEqual([]);
    const list = (await call("GET", `/visits/series?customerId=${ID.cust}`, "office")).body.series;
    expect(list.map((s: any) => s.id)).toEqual(expect.arrayContaining([seriesId, ID.never]));
    // The property's page lists the series made for it the same way.
    const atProperty = (await call("GET", `/visits/series?propertyId=${ID.prop}`, "office")).body.series;
    expect(atProperty.map((s: any) => s.id)).toEqual(expect.arrayContaining([seriesId, ID.never]));
    expect((await call("GET", `/visits/series?propertyId=${crypto.randomUUID()}`, "office")).body.series).toEqual([]);
    for (const [m, u] of [["GET", `/visits/series/${seriesId}`], ["POST", `/visits/series/${seriesId}/pause`], ["GET", `/visits/series?customerId=${ID.cust}`]] as const) {
      expect((await call(m, u, "tech", m === "POST" ? { from: start } : undefined)).status).toBe(403);
    }
    expect((await call("GET", "/visits/series/not-a-series", "office")).status).toBe(404);
  });
});
