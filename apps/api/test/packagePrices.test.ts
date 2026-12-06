/**
 * Changing what a property pays for its package's rounds once the package is on. Permanent: the regular price from now
 * on (this season's rounds still to come take it on their work orders, and every renewal starts from it). Temporary:
 * this season only; the package renews at the regular price. A round already done keeps what it was charged.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { FastifyInstance } from "fastify";
import { asc, eq, sql } from "drizzle-orm";
import { nextSeasonDate } from "@crewdesk/shared";
import { buildApp } from "../src/app";
import { db, pool } from "../src/db";
import { propertyPackageRounds, visitLines, visits } from "../src/db/schema";
import { flushNotifications, setPushTransport } from "../src/lib/notify";

let app: FastifyInstance;
const suffix = Date.now();
const email = (n: string) => `${n}-${suffix}@prices.test`;
const T: Record<string, string> = {};
const ID: Record<string, string> = {};
let today = "";
let pkgRounds: { id: string; name: string; startDate: string; endDate: string }[] = [];

async function call(method: string, url: string, who: string, payload?: unknown) {
  const res = await app.inject({ method: method as never, url, payload: payload as never, headers: { authorization: `Bearer ${T[who]}` } });
  let body: any = null;
  try { body = res.json(); } catch { body = null; }
  return { status: res.statusCode, body };
}
const iso = (d: Date) => d.toISOString().slice(0, 10);
const plus = (d: string, n: number) => iso(new Date(Date.parse(`${d}T00:00:00Z`) + n * 86_400_000));
const ok = async (r: Promise<{ status: number; body: any }>) => { const x = await r; expect(x.status, JSON.stringify(x.body)).toBe(200); return x.body; };
const addCustomer = async (first: string, street: string) => {
  const id = (await ok(call("POST", "/customers", "office", { firstName: first, lastName: "Pricing", email: email(first.toLowerCase()), property: { street, city: "Norman", zip: "73069" } }))).id as string;
  const prop = (await call("GET", `/customers/${id}`, "office")).body.properties[0].id as string;
  return { id, prop };
};
const enroll = (propertyId: string, more: Record<string, unknown> = {}) =>
  ok(call("POST", "/packages/enrollments", "office", { propertyId, packageId: ID.pkg, renewal: "auto", rounds: pkgRounds.map((r) => ({ roundId: r.id, include: true, unitPriceCents: 4500 })), ...more }));
const on = async (propertyId: string) => (await call("GET", `/packages/enrollments?propertyId=${propertyId}`, "office")).body.items as any[];
const view = async (propertyId: string, id: string) => (await on(propertyId)).find((e) => e.id === id);
/** [name, this season's price, the regular price] for each round. */
const priced = (e: any) => e.rounds.map((r: any) => [r.name, r.unitPriceCents, r.regularPriceCents]);
const change = (id: string, kind: string, to: Record<string, number>, who = "office") =>
  call("PUT", `/packages/enrollments/${id}/prices`, who, { kind, rounds: Object.entries(to).map(([name, unitPriceCents]) => ({ roundId: ID[name], unitPriceCents })) });
const orders = async (enrollmentId: string) =>
  ((await db.execute(sql`select id, title, status, total_cents as total from visits where property_package_id = ${enrollmentId} and status <> 'cancelled' order by release_on nulls first, number`)).rows as { id: string; title: string; status: string; total: number }[]);
const totals = async (enrollmentId: string) => (await orders(enrollmentId)).map((v) => [v.title, v.status, v.total]);
const saved = async (enrollmentId: string) => Object.fromEntries((await db.select().from(propertyPackageRounds).where(eq(propertyPackageRounds.propertyPackageId, enrollmentId)))
  .map((r) => [pkgRounds.find((x) => x.id === r.roundId)!.name, [r.unitPriceCents, r.seasonPriceCents]]));
const history = async (id: string) => (await ok(call("GET", `/packages/enrollments/${id}/price-changes`, "office"))).items as any[];
/** The round's work order done: scheduled for today, then completed. */
const finish = async (enrollmentId: string, title: string) => {
  const v = (await orders(enrollmentId)).find((x) => x.title === title)!;
  await db.update(visits).set({ date: today }).where(eq(visits.id, v.id));
  await ok(call("POST", `/visits/${v.id}/complete`, "office", {}));
  return v.id;
};

beforeAll(async () => {
  setPushTransport({ send: async (m) => m.map(() => ({ status: "ok" as const, id: "x" })) });
  app = await buildApp({ logger: false });
  const s = (await app.inject({ method: "POST", url: "/auth/signup", payload: { companyName: "Prices Co", firstName: "Pat", lastName: "Owner", email: email("owner"), password: "password123" } })).json();
  T.owner = s.token;
  await call("PUT", "/auth/policy", "owner", { twoFactorRequiredFor: "none" });
  await call("POST", "/employees", "owner", { firstName: "Olive", lastName: "Office", email: email("office"), password: "password123", role: "manager" });
  T.office = (await app.inject({ method: "POST", url: "/auth/login", payload: { email: email("office"), password: "password123" } })).json().token;
  await call("POST", "/employees", "owner", { firstName: "Hank", lastName: "Hand", email: email("hand"), password: "password123", role: "employee" });
  T.hand = (await app.inject({ method: "POST", url: "/auth/login", payload: { email: email("hand"), password: "password123" } })).json().token;
  today = (await call("GET", "/my-day", "office")).body.today;
  ID.fert = (await ok(call("POST", "/service-types", "owner", { name: "Fertilization", priceCents: 6000 }))).id;
  const round = (name: string, from: number, to: number) => ({ name, serviceTypeId: ID.fert, startDate: plus(today, from), endDate: plus(today, to), minDays: 30 });
  const pkg = await ok(call("POST", "/packages", "owner", { name: "Lawn Program", renewalDate: plus(today, 20), rounds: [round("Spring", -5, 40), round("Summer", 50, 90), round("Fall", 100, 140)] }));
  ID.pkg = pkg.id;
  pkgRounds = pkg.rounds;
  for (const x of pkg.rounds) ID[x.name] = x.id;
  const reasons = (await call("GET", "/crm/cancel-reasons", "office")).body as { id: string; commentRequired: boolean }[];
  ID.reason = reasons.find((r) => !r.commentRequired)!.id;
});

afterAll(async () => {
  await app.close();
  await flushNotifications();
  await pool.end();
});

describe("a permanent price change", () => {
  it("is the regular price from now on: the rounds still to come take it, a round already done keeps what it was charged", async () => {
    const a = await addCustomer("Ada", "1 Elm St");
    const e = await enroll(a.prop);
    Object.assign(ID, { adaProp: a.prop, ada: e.id });
    expect(priced(e)).toEqual([["Spring", 4500, 4500], ["Summer", 4500, 4500], ["Fall", 4500, 4500]]);
    await finish(e.id, "Spring");

    const r = await ok(change(e.id, "permanent", { Spring: 4800, Summer: 4800, Fall: 4800 }));
    expect(r.changed).toEqual({ rounds: 3, workOrders: 2, leftAlone: 1 });
    // Spring is done at $45.00: that's still what this season shows for it, and $48.00 is what it renews at.
    expect(priced(r)).toEqual([["Spring", 4500, 4800], ["Summer", 4800, 4800], ["Fall", 4800, 4800]]);
    expect(r.totalCents).toBe(4500 + 4800 + 4800);
    expect(await totals(e.id)).toEqual([["Spring", "completed", 4500], ["Summer", "open", 4800], ["Fall", "open", 4800]]);
    expect(await saved(e.id)).toEqual({ Spring: [4800, 4500], Summer: [4800, null], Fall: [4800, null] });

    const h = await history(e.id);
    expect(h).toHaveLength(3);
    expect(h.find((x) => x.round === "Summer")).toMatchObject({ kind: "permanent", fromCents: 4500, toCents: 4800, regularFromCents: 4500, regularToCents: 4800, by: "Olive Office" });
    expect(h.find((x) => x.round === "Spring")).toMatchObject({ kind: "permanent", fromCents: 4500, toCents: 4500, regularFromCents: 4500, regularToCents: 4800 });
    // Sending the same prices again changes nothing and adds no history.
    expect((await ok(change(e.id, "permanent", { Spring: 4800, Summer: 4800, Fall: 4800 }))).changed).toEqual({ rounds: 0, workOrders: 0, leftAlone: 0 });
    expect(await history(e.id)).toHaveLength(3);
  });
});

describe("a temporary price change", () => {
  it("is for this season only: the rounds still to come take it, and the regular price stays", async () => {
    const b = await addCustomer("Bea", "2 Elm St");
    const e = await enroll(b.prop);
    Object.assign(ID, { beaProp: b.prop, bea: e.id });
    const r = await ok(change(e.id, "temporary", { Summer: 4000, Fall: 4000 }));
    expect(r.changed).toEqual({ rounds: 2, workOrders: 2, leftAlone: 0 });
    expect(priced(r)).toEqual([["Spring", 4500, 4500], ["Summer", 4000, 4500], ["Fall", 4000, 4500]]);
    expect(await totals(e.id)).toEqual([["Spring", "open", 4500], ["Summer", "open", 4000], ["Fall", "open", 4000]]);
    expect(await saved(e.id)).toEqual({ Spring: [4500, null], Summer: [4500, 4000], Fall: [4500, 4000] });
    expect((await history(e.id)).find((x) => x.round === "Fall")).toMatchObject({ kind: "temporary", fromCents: 4500, toCents: 4000, regularFromCents: 4500, regularToCents: 4500 });
  });

  it("can't change a round that's already done, and goes back to the regular price when it's set to it", async () => {
    await finish(ID.bea, "Spring");
    const done = await change(ID.bea, "temporary", { Spring: 3000 });
    expect(done).toMatchObject({ status: 400, body: { error: expect.stringMatching(/Spring is already started, done or invoiced this season/) } });
    // Sent as it is (the screen's box for a done round can't be changed), it's simply left.
    expect((await ok(change(ID.bea, "temporary", { Spring: 4500 }))).changed.rounds).toBe(0);

    const back = await ok(change(ID.bea, "temporary", { Summer: 4500 }));
    expect(back.changed).toEqual({ rounds: 1, workOrders: 1, leftAlone: 0 });
    expect(priced(back)).toEqual([["Spring", 4500, 4500], ["Summer", 4500, 4500], ["Fall", 4000, 4500]]);
    expect(await saved(ID.bea)).toEqual({ Spring: [4500, null], Summer: [4500, null], Fall: [4500, 4000] });
    expect((await totals(ID.bea)).find((x) => x[0] === "Summer")).toEqual(["Summer", "open", 4500]);
    expect((await history(ID.bea))[0]).toMatchObject({ round: "Summer", kind: "temporary", fromCents: 4000, toCents: 4500, regularToCents: 4500 });
  });

  it("a permanent change afterwards replaces a temporary price", async () => {
    const r = await ok(change(ID.bea, "permanent", { Fall: 4600 }));
    expect(r.changed).toEqual({ rounds: 1, workOrders: 1, leftAlone: 0 });
    expect(priced(r).find((x: any) => x[0] === "Fall")).toEqual(["Fall", 4600, 4600]);
    // Then a discount for this season again, for the renewal test below.
    await ok(change(ID.bea, "temporary", { Fall: 4000 }));
    expect(await saved(ID.bea)).toEqual({ Spring: [4500, null], Summer: [4500, null], Fall: [4600, 4000] });
  });
});

describe("a work order's own lines", () => {
  it("the round's line takes the price; a line added by hand stays, and so does a hand-changed price on a round that isn't being changed", async () => {
    const c = await addCustomer("Cal", "3 Elm St");
    const e = await enroll(c.prop, { renewal: "none" });
    const [spring, summer] = await orders(e.id);
    // By hand on Spring's work order: $52.00, and an extra line.
    await ok(call("PUT", `/visits/${spring.id}`, "office", {
      title: "Spring", customerId: c.id, propertyId: c.prop, releaseOn: plus(today, -5), dueBy: plus(today, 40),
      lines: [{ serviceTypeId: ID.fert, description: "Fertilization", quantity: 1, unitPriceCents: 5200 }, { description: "Extra bag", quantity: 2, unitPriceCents: 500 }],
    }));
    const lines = async (id: string) => (await db.select().from(visitLines).where(eq(visitLines.visitId, id)).orderBy(asc(visitLines.sortOrder))).map((l) => [l.description, l.quantity, l.unitPriceCents, l.amountCents]);

    // Only Summer changes: Spring's hand price is left alone.
    expect((await ok(change(e.id, "permanent", { Summer: 4700 }))).changed).toEqual({ rounds: 1, workOrders: 1, leftAlone: 0 });
    expect(await lines(spring.id)).toEqual([["Fertilization", 1, 5200, 5200], ["Extra bag", 2, 500, 1000]]);
    expect((await lines(summer.id))[0]).toEqual(["Fertilization", 1, 4700, 4700]);

    // Spring changed on the package: its own line takes the new price, the extra line stays.
    expect((await ok(change(e.id, "temporary", { Spring: 4100 }))).changed).toEqual({ rounds: 1, workOrders: 1, leftAlone: 0 });
    expect(await lines(spring.id)).toEqual([["Fertilization", 1, 4100, 4100], ["Extra bag", 2, 500, 1000]]);
    expect((await orders(e.id))[0]).toMatchObject({ id: spring.id, total: 5100 });
  });
});

describe("a paused package", () => {
  it("its rounds on hold take the price, and a round made new on Resume is at this season's price", async () => {
    const d = await addCustomer("Dee", "4 Elm St");
    const e = await enroll(d.prop, { renewal: "none" });
    await ok(call("POST", `/packages/enrollments/${e.id}/pause`, "office"));
    const held = await orders(e.id);
    expect(held.map((v) => v.status)).toEqual(["held", "held", "held"]);
    expect((await ok(change(e.id, "temporary", { Summer: 4000 }))).changed).toEqual({ rounds: 1, workOrders: 1, leftAlone: 0 });
    expect(await totals(e.id)).toEqual([["Spring", "held", 4500], ["Summer", "held", 4000], ["Fall", "held", 4500]]);
    // Fall's held work order is deleted; its price is changed with no work order to take it.
    expect((await call("DELETE", `/visits/${held[2].id}`, "office")).status).toBe(200);
    expect((await ok(change(e.id, "temporary", { Fall: 3900 }))).changed).toEqual({ rounds: 1, workOrders: 0, leftAlone: 0 });
    expect(await ok(call("POST", `/packages/enrollments/${e.id}/resume`, "office"))).toMatchObject({ restored: 2, created: 3 });
    expect(await totals(e.id)).toEqual([["Spring", "open", 4500], ["Summer", "open", 4000], ["Fall", "open", 3900]]);
  });
});

describe("renewal", () => {
  it("starts from the regular prices: a permanent change carries into next season, a temporary one doesn't", async () => {
    const next = pkgRounds.map((r) => ({ id: r.id, startDate: nextSeasonDate(r.startDate), endDate: nextSeasonDate(r.endDate) }));
    const r = await call("POST", `/packages/${ID.pkg}/renew`, "owner", { renewalDate: nextSeasonDate(plus(today, 20)), rounds: next });
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    expect(r.body).toMatchObject({ renewed: 2 });
    // Ada: $48.00 for good, Spring included (it was done at $45.00 this season).
    const ada = (await on(ID.adaProp)).find((e) => e.renewedFromId === ID.ada);
    expect(priced(ada)).toEqual([["Spring", 4800, 4800], ["Summer", 4800, 4800], ["Fall", 4800, 4800]]);
    expect((await totals(ada.id)).map((x) => x[2])).toEqual([4800, 4800, 4800]);
    // Bea: Fall was $40.00 for this season only; it renews at its regular $46.00.
    const bea = (await on(ID.beaProp)).find((e) => e.renewedFromId === ID.bea);
    expect(priced(bea)).toEqual([["Spring", 4500, 4500], ["Summer", 4500, 4500], ["Fall", 4600, 4600]]);
    expect(await saved(bea.id)).toEqual({ Spring: [4500, null], Summer: [4500, null], Fall: [4600, null] });
    // Last season's still shows what it was.
    expect(priced(await view(ID.beaProp, ID.bea)).find((x: any) => x[0] === "Fall")).toEqual(["Fall", 4000, 4600]);
    // A season that's over isn't repriced: renew it first.
    expect(await change(ID.bea, "permanent", { Fall: 9999 })).toMatchObject({ status: 400, body: { error: expect.stringMatching(/season is over/) } });
  });
});

describe("bringing a cancelled package back", () => {
  it("at the price it had keeps a temporary price; at today's price ends it", async () => {
    const g = await addCustomer("Gus", "7 Elm St");
    const p2 = await ok(call("POST", "/packages", "owner", { name: "Shrub Program", renewalDate: plus(today, 300), rounds: [{ name: "Dormant Oil", serviceTypeId: ID.fert, startDate: plus(today, -5), endDate: plus(today, 40), minDays: 0 }, { name: "Shrub Feed", serviceTypeId: ID.fert, startDate: plus(today, 50), endDate: plus(today, 90), minDays: 0 }] }));
    const e = await ok(call("POST", "/packages/enrollments", "office", { propertyId: g.prop, packageId: p2.id, renewal: "call", rounds: p2.rounds.map((r: any) => ({ roundId: r.id, include: true, unitPriceCents: 4500 })) }));
    const feed = p2.rounds[1].id;
    await ok(call("PUT", `/packages/enrollments/${e.id}/prices`, "office", { kind: "temporary", rounds: [{ roundId: feed, unitPriceCents: 4000 }] }));
    const cancel = () => ok(call("POST", `/packages/enrollments/${e.id}/cancel`, "office", { reasonId: ID.reason }));
    const list = async () => (await ok(call("GET", `/properties/${g.prop}/bring-back`, "office"))).items as any[];
    const rows = async () => (await db.select().from(propertyPackageRounds).where(eq(propertyPackageRounds.propertyPackageId, e.id))).find((r) => r.roundId === feed)!;

    await cancel();
    // The price it had: $45.00 + this season's $40.00. Today's: the price list's $60.00 each.
    expect(await list()).toMatchObject([{ kind: "package", id: e.id, oldCents: 8500, currentCents: 12000 }]);
    await ok(call("POST", `/properties/${g.prop}/bring-back`, "office", { packages: [{ id: e.id, prices: "old" }] }));
    expect(await rows()).toMatchObject({ unitPriceCents: 4500, seasonPriceCents: 4000 });
    expect((await totals(e.id)).map((x) => x[2])).toEqual([4500, 4000]);

    await cancel();
    await ok(call("POST", `/properties/${g.prop}/bring-back`, "office", { packages: [{ id: e.id, prices: "current" }] }));
    expect(await rows()).toMatchObject({ unitPriceCents: 6000, seasonPriceCents: null });
    expect((await totals(e.id)).map((x) => x[2])).toEqual([6000, 6000]);
  });
});

describe("who and what it's refused for", () => {
  it("managers only; not a cancelled package, a round the property doesn't get, or a bad price", async () => {
    const f = await addCustomer("Flo", "6 Elm St");
    const p3 = await ok(call("POST", "/packages", "owner", { name: "Tree Program", renewalDate: plus(today, 300), rounds: [{ name: "Tree One", serviceTypeId: ID.fert, startDate: plus(today, -5), endDate: plus(today, 40), minDays: 0 }, { name: "Tree Two", serviceTypeId: ID.fert, startDate: plus(today, 50), endDate: plus(today, 90), minDays: 0 }] }));
    const [one, two] = p3.rounds.map((r: any) => r.id);
    const e = await ok(call("POST", "/packages/enrollments", "office", { propertyId: f.prop, packageId: p3.id, renewal: "call", rounds: [{ roundId: one, include: true, unitPriceCents: 4500 }, { roundId: two, include: false }] }));
    const put = (body: unknown, who = "office") => call("PUT", `/packages/enrollments/${e.id}/prices`, who, body);
    expect((await put({ kind: "permanent", rounds: [{ roundId: one, unitPriceCents: 5000 }] }, "hand")).status).toBe(403);
    expect((await call("GET", `/packages/enrollments/${e.id}/price-changes`, "hand")).status).toBe(403);
    expect(await put({ kind: "permanent", rounds: [{ roundId: two, unitPriceCents: 5000 }] })).toMatchObject({ status: 400, body: { error: expect.stringMatching(/isn't one this property gets/) } });
    expect((await put({ kind: "permanent", rounds: [{ roundId: one, unitPriceCents: -1 }] })).status).toBe(400);
    expect((await put({ kind: "permanent", rounds: [] })).status).toBe(400);
    expect((await put({ kind: "forever", rounds: [{ roundId: one, unitPriceCents: 5000 }] })).status).toBe(400);
    expect((await put({ rounds: [{ roundId: one, unitPriceCents: 5000 }] })).status).toBe(400);
    // Nothing above changed anything.
    expect(await history(e.id)).toEqual([]);
    await ok(call("POST", `/packages/enrollments/${e.id}/cancel`, "office", { reasonId: ID.reason }));
    expect(await put({ kind: "permanent", rounds: [{ roundId: one, unitPriceCents: 5000 }] })).toMatchObject({ status: 400, body: { error: expect.stringMatching(/cancelled/) } });
    // Another company's package isn't found.
    const other = (await app.inject({ method: "POST", url: "/auth/signup", payload: { companyName: "Other Co", firstName: "Ola", lastName: "Other", email: email("other"), password: "password123" } })).json();
    T.other = other.token;
    expect((await put({ kind: "permanent", rounds: [{ roundId: one, unitPriceCents: 5000 }] }, "other")).status).toBe(404);
  });
});
