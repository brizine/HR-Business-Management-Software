/**
 * Lists and scheduling: the invoice and estimate lists filter by tag and Map Code; properties are tagged in bulk
 * (ticked, or everything a list's filters match); the workload strip counts approved time off; a repeating work
 * order skips chosen dates and holidays; and "also move their later services" pushes what follows a moved work order.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { FastifyInstance } from "fastify";
import { and, asc, eq } from "drizzle-orm";
import { buildApp } from "../src/app";
import { db, pool } from "../src/db";
import { customers, holidays, properties, ptoPolicies, ptoRequests, visitSeries, visits } from "../src/db/schema";
import { topUpVisitSeries } from "../src/lib/visitSeries";
import { setPushTransport } from "../src/lib/notify";

let app: FastifyInstance;
const suffix = Date.now();
const email = (n: string) => `${n}-${suffix}@stage5b.test`;
const T: Record<string, string> = {};
const ID: Record<string, string> = {};
let today = "";
let companyId = "";
const plus = (d: string, n: number) => new Date(Date.parse(`${d}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);
const weekday = (d: string) => new Date(`${d}T12:00:00Z`).getUTCDay();
/** The first Monday at least `after` days from today. */
const monday = (after: number) => { let d = plus(today, after); while (weekday(d) !== 1) d = plus(d, 1); return d; };

async function call(method: string, url: string, who: string | null, payload?: unknown) {
  const res = await app.inject({ method: method as never, url, payload: payload as never, headers: who ? { authorization: `Bearer ${T[who]}` } : {} });
  let body: any = null;
  try { body = res.json(); } catch { body = res.rawPayload; }
  return { status: res.statusCode, body };
}
const ok = async (method: string, url: string, who: string | null, payload?: unknown) => { const r = await call(method, url, who, payload); expect(r.status, `${method} ${url}: ${JSON.stringify(r.body).slice(0, 400)}`).toBe(200); return r.body; };
const line = (description: string, cents: number, serviceTypeId?: string) => ({ ...(serviceTypeId ? { serviceTypeId } : {}), description, quantity: 1, unitPriceCents: cents });
const seriesVisits = (seriesId: string) => db.select({ id: visits.id, date: visits.date, status: visits.status }).from(visits).where(eq(visits.seriesId, seriesId)).orderBy(asc(visits.date));

beforeAll(async () => {
  setPushTransport({ send: async (m) => m.map(() => ({ status: "ok" as const, id: "x" })) });
  app = await buildApp({ logger: false });
  T.owner = (await app.inject({ method: "POST", url: "/auth/signup", payload: { companyName: "Lists Co", firstName: "Lee", lastName: "Owner", email: email("owner"), password: "password123" } })).json().token;
  await call("PUT", "/auth/policy", "owner", { twoFactorRequiredFor: "none" });
  await ok("PUT", "/company", "owner", { name: "Lists Co", addressLine1: "1 Main", city: "Norman", state: "OK", zip: "73069", phone: "(405) 555-0912", email: "office@stage5b.test", timezone: "America/Chicago" });
  for (const [key, first, role] of [["office", "Oli", "manager"], ["tech", "Tad", "employee"], ["tech2", "Tess", "employee"]] as const) {
    ID[key] = (await ok("POST", "/employees", "owner", { firstName: first, lastName: "Field", email: email(key), password: "password123", role })).id;
    T[key] = (await app.inject({ method: "POST", url: "/auth/login", payload: { email: email(key), password: "password123" } })).json().token;
  }
  today = (await ok("GET", "/todos?limit=1", "owner")).today;
  ID.fert = (await ok("POST", "/service-types", "owner", { name: "Fertilizer", pricing: "flat", priceCents: 5000 })).id;
  for (const [k, first, code] of [["ann", "Ann", "80"], ["bo", "Bo", "81"], ["cy", "Cy", null]] as const) {
    const c = await ok("POST", "/customers", "office", { firstName: first, lastName: "Lane", email: email(k), property: { street: `${first.length} ${first} St`, city: "Norman", zip: "73069" } });
    ID[k] = c.id; ID[`${k}Home`] = c.propertyId;
    await db.update(properties).set({ mapCode: code, mapCodeManual: true, lawnSqFt: 8000 }).where(eq(properties.id, c.propertyId));
  }
  [{ companyId }] = await db.select({ companyId: customers.companyId }).from(customers).where(eq(customers.id, ID.ann));
  ID.vip = (await ok("POST", "/crm/tags", "owner", { name: "VIP", color: "green" })).id;
  ID.dog = (await ok("POST", "/crm/tags", "owner", { name: "Dog", color: "orange" })).id;
});

afterAll(async () => {
  await app.close();
  await pool.end();
});

describe("stage 5B: lists, bulk tags and scheduling", () => {
  it("invoices and estimates filter by a tag (on the customer or the property) and by the property's Map Code", async () => {
    // Ann has the tag herself; Bo's property has it; Cy has neither.
    await ok("POST", "/crm/tags/apply", "office", { tagId: ID.vip, action: "add", customerIds: [ID.ann], propertyIds: [ID.boHome] });
    for (const k of ["ann", "bo", "cy"]) {
      ID[`${k}Inv`] = (await ok("POST", "/invoices", "office", { customerId: ID[k], propertyId: ID[`${k}Home`], lines: [line("Fertilizer", 5000)] })).id;
      ID[`${k}Est`] = (await ok("POST", "/estimates", "office", { customerId: ID[k], propertyId: ID[`${k}Home`], title: `For ${k}`, lines: [line("Fertilizer", 5000, ID.fert)] })).id;
    }
    // An invoice with no property is found by its customer's tag, and never by a Map Code.
    ID.annLoose = (await ok("POST", "/invoices", "office", { customerId: ID.ann, lines: [line("Consult", 2500)] })).id;
    const inv = async (q: string) => (await ok("GET", `/invoices?status=draft${q}`, "office")).rows.map((r: any) => r.id).sort();
    const est = async (q: string) => (await ok("GET", `/estimates?status=all${q}`, "office"));
    const ids = (...keys: string[]) => keys.map((k) => ID[k]).sort();
    expect(await inv("")).toEqual(ids("annInv", "boInv", "cyInv", "annLoose"));
    expect(await inv(`&tag=${ID.vip}`)).toEqual(ids("annInv", "boInv", "annLoose"));
    expect(await inv(`&tag=${ID.dog}`)).toEqual([]);
    expect(await inv("&mapCode=80")).toEqual(ids("annInv"));
    expect(await inv("&mapCode=none")).toEqual(ids("cyInv", "annLoose"));
    expect(await inv(`&tag=${ID.vip}&mapCode=81`)).toEqual(ids("boInv"));
    // A tag that isn't an id is ignored rather than failing the list.
    expect(await inv("&tag=nonsense")).toEqual(ids("annInv", "boInv", "cyInv", "annLoose"));
    expect((await ok("GET", "/invoices?status=draft&mapCode=80", "office")).rows[0]).toMatchObject({ mapCode: "80" });

    const all = await est("");
    expect(all.rows.map((r: any) => r.id).sort()).toEqual(ids("annEst", "boEst", "cyEst"));
    const tagged = await est(`&tag=${ID.vip}`);
    expect(tagged.rows.map((r: any) => r.id).sort()).toEqual(ids("annEst", "boEst"));
    // The counts on the tabs follow the filter too.
    expect(tagged.counts).toMatchObject({ all: 2, draft: 2 });
    expect((await est("&mapCode=81")).rows.map((r: any) => [r.id, r.mapCode])).toEqual([[ID.boEst, "81"]]);
    expect((await est("&mapCode=none")).rows.map((r: any) => r.id)).toEqual([ID.cyEst]);
    expect((await call("GET", "/estimates?tag=nonsense", "office")).status).toBe(400);
  });

  it("properties are tagged in bulk: the ticked ones, or everything the Properties list's filters match", async () => {
    // Ticked: two properties, one of which has the tag already.
    await ok("POST", "/crm/tags/apply", "office", { tagId: ID.dog, action: "add", propertyIds: [ID.annHome] });
    expect(await ok("POST", "/crm/tags/apply", "office", { tagId: ID.dog, action: "add", propertyIds: [ID.annHome, ID.cyHome] })).toEqual({ changed: 1, of: 2 });
    // All that match: Map Codes starting 8 are Ann's and Bo's (the list's own filter).
    expect(await ok("POST", "/crm/tags/apply", "office", { tagId: ID.dog, action: "add", propertyMatch: { status: "active", mapCode: "8" } })).toEqual({ changed: 1, of: 2 });
    const tagsOf = async (id: string) => (await db.select({ t: properties.tagIds }).from(properties).where(eq(properties.id, id)))[0].t;
    for (const k of ["annHome", "boHome", "cyHome"]) expect(await tagsOf(ID[k])).toContain(ID.dog);
    // Bo's property keeps the tag it had.
    expect(await tagsOf(ID.boHome)).toContain(ID.vip);
    // Taken off everything the search matches.
    expect(await ok("POST", "/crm/tags/apply", "office", { tagId: ID.dog, action: "remove", propertyMatch: { status: "active", q: "Cy St" } })).toEqual({ changed: 1, of: 1 });
    expect(await tagsOf(ID.cyHome)).not.toContain(ID.dog);
    // The change is on the property's tag history as a bulk one.
    const history = await ok("GET", `/crm/tags/history?propertyId=${ID.cyHome}`, "office");
    expect(JSON.stringify(history)).toMatch(/bulk/);
    // Another company's properties are never touched.
    const o = (await app.inject({ method: "POST", url: "/auth/signup", payload: { companyName: "Other Co", firstName: "Otto", lastName: "Other", email: email("other"), password: "password123" } })).json();
    T.otherCo = o.token;
    await call("PUT", "/auth/policy", "otherCo", { twoFactorRequiredFor: "none" });
    const theirs = (await ok("POST", "/crm/tags", "otherCo", { name: "Theirs", color: "blue" })).id;
    expect(await ok("POST", "/crm/tags/apply", "otherCo", { tagId: theirs, action: "add", propertyIds: [ID.annHome] })).toEqual({ changed: 0, of: 1 });
    expect((await call("POST", "/crm/tags/apply", "otherCo", { tagId: ID.dog, action: "add", propertyIds: [ID.annHome] })).status).toBe(404);
  });

  it("the workload strip counts approved time off: who's off, and the crew's day shorter by their share", async () => {
    const solo = await ok("POST", "/crews", "owner", { name: "Truck 1", dailyHours: 8, memberIds: [ID.tech] });
    const pair = await ok("POST", "/crews", "owner", { name: "Truck 2", dailyHours: 8, memberIds: [ID.tech, ID.tech2] });
    const [policy] = await db.insert(ptoPolicies).values({ companyId, name: "Vacation" }).returning();
    const off = plus(today, 2), half = plus(today, 3);
    await db.insert(ptoRequests).values([
      // Tad: two full days off (16 hours over two days), approved. Tess: four hours on the second day, approved; and a day still pending.
      { companyId, employeeId: ID.tech, policyId: policy.id, startDate: off, endDate: half, hours: 16, status: "approved" },
      { companyId, employeeId: ID.tech2, policyId: policy.id, startDate: half, endDate: half, hours: 4, status: "approved" },
      { companyId, employeeId: ID.tech2, policyId: policy.id, startDate: plus(today, 4), endDate: plus(today, 4), hours: 8, status: "pending" },
    ]);
    const w = await ok("GET", `/waitlist/workload?from=${today}&days=7`, "office");
    const day = (crewId: string, d: string) => w.crews.find((c: any) => c.id === crewId).days[w.dates.indexOf(d)];
    // A one-person crew whose tech is off has no hours that day.
    expect(day(solo.id, off)).toMatchObject({ off: [{ name: "Tad Field", hours: 8 }], availableHours: 0 });
    // One of two off: half a day. The next day one is off all day and the other for half of it: a quarter left.
    expect(day(pair.id, off)).toMatchObject({ off: [{ name: "Tad Field", hours: 8 }], availableHours: 4 });
    expect(day(pair.id, half).availableHours).toBe(2);
    expect(day(pair.id, half).off.map((o: any) => [o.name, o.hours]).sort()).toEqual([["Tad Field", 8], ["Tess Field", 4]]);
    // A request that isn't approved doesn't count, and a day with nobody off says nothing about it.
    expect(day(pair.id, plus(today, 4)).off).toBeUndefined();
    expect(day(solo.id, today).off).toBeUndefined();
    expect(w.crews.find((c: any) => c.id === null).days.every((d: any) => d.off === undefined)).toBe(true);
  });

  it("a repeating work order skips chosen dates and holidays: the visit moves to the next working day, or is left out", async () => {
    const start = monday(7);
    const mondays = [0, 1, 2, 3, 4, 5].map((i) => plus(start, i * 7));
    // The third Monday is a company holiday; the fifth is a date the office picks.
    await db.insert(holidays).values({ companyId, name: "Founders Day", rule: { kind: "once", date: mondays[2] }, observe: "none" });
    const body = (more: Record<string, unknown>) => ({
      title: "Weekly mow check", customerId: ID.ann, propertyId: ID.annHome, date: start, scheduling: "repeat", lines: [line("Fertilizer", 5000, ID.fert)],
      rule: { freq: "weekly", every: 1, weekdays: [1], end: "count", count: 6 }, ...more,
    });
    // Moves: six work orders still, the two that landed on a day off now on the Tuesday.
    const a = await ok("POST", "/visits", "office", body({ skipHolidays: true, skipDates: [mondays[4]] }));
    expect(a.created).toBe(6);
    const made = (await seriesVisits(a.seriesId)).map((v) => v.date);
    expect(made).toEqual([mondays[0], mondays[1], plus(mondays[2], 1), mondays[3], plus(mondays[4], 1), mondays[5]]);
    const info = await ok("GET", `/visits/series/${a.seriesId}`, "office");
    expect(info).toMatchObject({ skipHolidays: true, skipDates: [mondays[4]], skipMove: true });
    // Left out instead: four work orders.
    const b = await ok("POST", "/visits", "office", body({ customerId: ID.bo, propertyId: ID.boHome, skipHolidays: true, skipDates: [mondays[4]], skipMove: false }));
    expect(b.created).toBe(4);
    expect((await seriesVisits(b.seriesId)).map((v) => v.date)).toEqual([mondays[0], mondays[1], mondays[3], mondays[5]]);
    // A series that skips nothing is as before.
    const c = await ok("POST", "/visits", "office", body({ customerId: ID.cy, propertyId: ID.cyHome }));
    expect((await seriesVisits(c.seriesId)).map((v) => v.date)).toEqual(mondays);

    // Days off set afterwards: what it would do is said first, and nothing changes until it's saved.
    const check = await ok("POST", `/visits/series/${c.seriesId}/skips/check`, "office", { skipDates: [mondays[1]], skipHolidays: true, skipMove: true });
    expect(check.moved).toEqual([{ from: mondays[1], to: plus(mondays[1], 1) }, { from: mondays[2], to: plus(mondays[2], 1) }]);
    expect(check.removed).toEqual([]);
    expect((await seriesVisits(c.seriesId)).map((v) => v.date)).toEqual(mondays);
    // One already done on a day off stays where it is.
    const rows = await seriesVisits(c.seriesId);
    await db.update(visits).set({ status: "completed", completedAt: new Date() }).where(eq(visits.id, rows[1].id));
    const saved = await ok("PUT", `/visits/series/${c.seriesId}/skips`, "office", { skipDates: [mondays[1]], skipHolidays: true, skipMove: true });
    expect(saved.moved).toEqual([{ from: mondays[2], to: plus(mondays[2], 1) }]);
    expect((await seriesVisits(c.seriesId)).map((v) => v.date)).toEqual([mondays[0], mondays[1], plus(mondays[2], 1), mondays[3], mondays[4], mondays[5]]);
    // Left out instead, with another date: that open work order comes off.
    const dropped = await ok("PUT", `/visits/series/${c.seriesId}/skips`, "office", { skipDates: [mondays[1], mondays[5]], skipHolidays: true, skipMove: false });
    expect(dropped).toMatchObject({ moved: [], removed: [mondays[5]] });
    expect((await seriesVisits(c.seriesId)).map((v) => v.date)).toEqual([mondays[0], mondays[1], plus(mondays[2], 1), mondays[3], mondays[4]]);
    // The work orders it makes later skip them too: two more are asked for, and the one that lands on the skipped Monday isn't made.
    const more = await ok("PUT", `/visits/series/${c.seriesId}`, "office", { rule: { freq: "weekly", every: 1, weekdays: [1], end: "count", count: 8 }, offMonths: [], from: start });
    expect(more.mode).toBe("end");
    const after = (await seriesVisits(c.seriesId)).map((v) => v.date);
    expect(after).not.toContain(mondays[5]);
    expect(after).toContain(plus(start, 6 * 7));
    // Clearing them: nothing skipped from now on (what was moved stays moved).
    expect(await ok("PUT", `/visits/series/${c.seriesId}/skips`, "office", { skipDates: [], skipHolidays: false, skipMove: true })).toMatchObject({ skipDates: [], skipHolidays: false, moved: [], removed: [] });
    // A tech can't set them; too many dates are refused.
    expect((await call("PUT", `/visits/series/${a.seriesId}/skips`, "tech", { skipDates: [], skipHolidays: false })).status).toBe(403);
    expect((await call("PUT", `/visits/series/${a.seriesId}/skips`, "office", { skipDates: Array.from({ length: 121 }, (_, i) => plus(today, i)) })).status).toBe(400);
    // Every date skipped and none allowed to move: there's nothing to make.
    const none = await call("POST", "/visits", "office", body({ rule: { freq: "weekly", every: 1, weekdays: [1], end: "count", count: 1 }, skipDates: [start], skipMove: false }));
    expect(none.status).toBe(400);
    expect(none.body.error).toMatch(/one it skips/);
    ID.seriesA = a.seriesId;
  });

  it("a series with no end date keeps skipping as the year's work orders are topped up", async () => {
    const start = monday(14);
    const s = await ok("POST", "/visits", "office", { title: "Monthly check", customerId: ID.bo, propertyId: ID.boHome, date: start, scheduling: "repeat", lines: [line("Fertilizer", 5000, ID.fert)],
      rule: { freq: "weekly", every: 4, weekdays: [1], end: "never" }, skipDates: [plus(start, 28)], skipMove: true });
    const first = (await seriesVisits(s.seriesId)).map((v) => v.date);
    // Every four weeks for a year, the second one moved off its skipped Monday to the Tuesday.
    expect(first.length).toBeGreaterThanOrEqual(13);
    expect(first.slice(0, 3)).toEqual([start, plus(start, 29), plus(start, 56)]);
    // As if only the first sixteen weeks had been made so far, with a later Monday now one it skips: the top-up makes
    // the rest of the year, and that one lands on the Tuesday.
    const cut = plus(start, 16 * 7), beyond = plus(start, 28 * 6);
    for (const v of (await seriesVisits(s.seriesId)).filter((x) => x.date! > cut)) await db.delete(visits).where(eq(visits.id, v.id));
    await db.update(visitSeries).set({ generatedThrough: cut, skipDates: [plus(start, 28), beyond] }).where(eq(visitSeries.id, s.seriesId));
    expect(await topUpVisitSeries()).toBeGreaterThan(0);
    const later = (await seriesVisits(s.seriesId)).map((v) => v.date);
    // (The top-up makes them a year ahead of today; the first batch was a year ahead of the first date.)
    expect(later.length).toBeGreaterThanOrEqual(first.length - 1);
    expect(later).not.toContain(beyond);
    expect(later).toContain(plus(beyond, 1));
    expect(later).toContain(plus(start, 28 * 7));
  });

  it("\"also move their later services\": a recurring work order moved in the bulk edit box takes its later ones with it", async () => {
    const before = (await seriesVisits(ID.seriesA)).map((v) => ({ id: v.id, date: v.date! }));
    // The second one moves two days later; without the tick only it moves.
    const second = before[1];
    const plain = await ok("POST", "/dispatch/edit", "office", { visitIds: [second.id], to: "board", date: plus(second.date, 1), routeOrder: "keep" });
    expect(plain).toMatchObject({ scheduled: 1, later: 0 });
    expect((await seriesVisits(ID.seriesA)).map((v) => v.date)).toEqual([before[0].date, plus(second.date, 1), ...before.slice(2).map((v) => v.date)]);
    // With it: one more day for the second, and every later one in the series moves a day too. The first stays.
    const moved = await ok("POST", "/dispatch/edit", "office", { visitIds: [second.id], to: "board", date: plus(second.date, 2), routeOrder: "keep", moveLater: true });
    expect(moved).toMatchObject({ scheduled: 1, later: 4 });
    expect((await seriesVisits(ID.seriesA)).map((v) => v.date)).toEqual([before[0].date, plus(second.date, 2), ...before.slice(2).map((v) => plus(v.date, 1))]);
    // The ones the series hasn't made yet will follow.
    expect((await db.select({ n: visitSeries.shiftDays }).from(visitSeries).where(eq(visitSeries.id, ID.seriesA)))[0].n).toBe(1);
    // Two of the same series moved together: each goes where it's put, and only what's after them is pushed (once).
    const now = (await seriesVisits(ID.seriesA)).map((v) => ({ id: v.id, date: v.date! }));
    const target = plus(now[3].date, 3);
    const both = await ok("POST", "/dispatch/edit", "office", { visitIds: [now[2].id, now[3].id], to: "board", date: target, routeOrder: "keep", moveLater: true });
    expect(both.later).toBe(2);
    const end = (await seriesVisits(ID.seriesA)).map((v) => v.date);
    const push = Math.round((Date.parse(target) - Date.parse(now[2].date)) / 86_400_000);
    expect(end.slice(4)).toEqual(now.slice(4).map((v) => plus(v.date, push)));
    // One that's done isn't touched by a later push.
    await db.update(visits).set({ status: "completed", completedAt: new Date() }).where(eq(visits.id, now[5].id));
    const again = await ok("POST", "/dispatch/edit", "office", { visitIds: [now[4].id], to: "board", date: plus(end[4]!, 1), routeOrder: "keep", moveLater: true });
    expect(again.later).toBe(0);
    expect((await db.select({ d: visits.date }).from(visits).where(eq(visits.id, now[5].id)))[0].d).toBe(end[5]);
  });

  it("\"also move its later rounds\": a package round done late pushes the later rounds' windows, and a scheduled one's date", async () => {
    const pkg = await ok("POST", "/packages", "owner", {
      name: "Four Step", rounds: [
        { name: "Round 1", serviceTypeId: ID.fert, startDate: plus(today, -20), endDate: plus(today, 5), minDays: 0 },
        { name: "Round 2", serviceTypeId: ID.fert, startDate: plus(today, 30), endDate: plus(today, 50), minDays: 0 },
        { name: "Round 3", serviceTypeId: ID.fert, startDate: plus(today, 70), endDate: plus(today, 90), minDays: 0 },
        { name: "Round 4", serviceTypeId: ID.fert, startDate: plus(today, 110), endDate: plus(today, 130), minDays: 0 },
      ],
    });
    const on = await ok("POST", "/packages/enrollments", "office", { propertyId: ID.cyHome, packageId: pkg.id, renewal: "auto", rounds: pkg.rounds.map((r: any) => ({ roundId: r.id, include: true, quantity: 1, unitPriceCents: 5000, budgetedHours: 0.5 })) });
    const rounds = async () => db.select({ id: visits.id, date: visits.date, releaseOn: visits.releaseOn, dueBy: visits.dueBy }).from(visits)
      .where(and(eq(visits.propertyPackageId, on.id), eq(visits.companyId, companyId))).orderBy(asc(visits.releaseOn));
    const r0 = await rounds();
    expect(r0.map((r) => [r.date, r.releaseOn, r.dueBy])).toEqual([
      [null, plus(today, -20), plus(today, 5)], [null, plus(today, 30), plus(today, 50)], [null, plus(today, 70), plus(today, 90)], [null, plus(today, 110), plus(today, 130)],
    ]);
    // Round 1 done inside its window: nothing to push, tick or no tick.
    const inWindow = await ok("POST", "/dispatch/edit", "office", { visitIds: [r0[0].id], to: "board", date: plus(today, 3), routeOrder: "keep", moveLater: true });
    expect(inWindow.later).toBe(0);
    // Moved to 12 days later (7 past its window... it had a date, so it's the 12 days it moved): the three later rounds' windows move 12 days.
    const late = await ok("POST", "/dispatch/edit", "office", { visitIds: [r0[0].id], to: "board", date: plus(today, 15), routeOrder: "keep", moveLater: true });
    expect(late.later).toBe(3);
    const r1 = await rounds();
    expect(r1.slice(1).map((r) => [r.date, r.releaseOn, r.dueBy])).toEqual([
      [null, plus(today, 42), plus(today, 62)], [null, plus(today, 82), plus(today, 102)], [null, plus(today, 122), plus(today, 142)],
    ]);
    // Round 2 scheduled 8 days past the end of its window, from its own page with "also move its later rounds".
    const [id1, id2, id3, id4] = r0.map((r) => r.id);
    const one = async (id: string) => (await rounds()).find((r) => r.id === id)!;
    const v2 = await ok("GET", `/visits/${id2}`, "office");
    const put = await ok("PUT", `/visits/${id2}?applyTo=following`, "office", {
      title: v2.title, customerId: ID.cy, propertyId: ID.cyHome, date: plus(today, 70), releaseOn: v2.releaseOn, dueBy: v2.dueBy, lines: [line("Fertilizer", 5000, ID.fert)],
    });
    expect(put.laterMoved).toBe(2);
    expect([(await one(id3)).releaseOn, (await one(id3)).dueBy]).toEqual([plus(today, 90), plus(today, 110)]);
    expect([(await one(id4)).releaseOn, (await one(id4)).dueBy]).toEqual([plus(today, 130), plus(today, 150)]);
    // Saved again without the tick (and without another move): nothing more is pushed.
    const same = await ok("PUT", `/visits/${id2}`, "office", { title: v2.title, customerId: ID.cy, propertyId: ID.cyHome, date: plus(today, 71), releaseOn: v2.releaseOn, dueBy: v2.dueBy, lines: [line("Fertilizer", 5000, ID.fert)] });
    expect(same.laterMoved).toBe(0);
    expect((await one(id3)).releaseOn).toBe(plus(today, 90));
    // Round 3 put on the schedule, then round 2 moved again: round 3's date moves, round 4's window moves, round 1 (earlier) stays.
    await ok("POST", "/dispatch/edit", "office", { visitIds: [id3], to: "board", date: plus(today, 95), routeOrder: "keep" });
    const back = await ok("POST", "/dispatch/edit", "office", { visitIds: [id2], to: "board", date: plus(today, 74), routeOrder: "keep", moveLater: true });
    expect(back.later).toBe(2);
    expect((await one(id1)).date).toBe(plus(today, 15));
    expect((await one(id3)).date).toBe(plus(today, 98));
    expect([(await one(id4)).releaseOn, (await one(id4)).dueBy]).toEqual([plus(today, 133), plus(today, 153)]);
    // Without the tick, a move leaves the later rounds alone.
    const quiet = await ok("POST", "/dispatch/edit", "office", { visitIds: [id2], to: "board", date: plus(today, 76), routeOrder: "keep" });
    expect(quiet.later).toBe(0);
    expect((await one(id3)).date).toBe(plus(today, 98));
  });
});
