/**
 * Pausing a package holds its waiting rounds. The work orders are kept as they are (notes, prices, numbers), marked
 * On hold and off the waiting list, the schedule and invoicing. Resume puts the same work orders back. A round whose
 * months went by while it was paused stays on hold until someone puts it on the list by hand. Cancelling while it's
 * paused turns the held ones into Cancelled, to come back with Bring back.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { FastifyInstance } from "fastify";
import { and, eq, sql } from "drizzle-orm";
import { buildApp } from "../src/app";
import { db, pool } from "../src/db";
import { propertyPackageRounds, visits } from "../src/db/schema";
import { flushNotifications, setPushTransport } from "../src/lib/notify";

let app: FastifyInstance;
const suffix = Date.now();
const email = (n: string) => `${n}-${suffix}@pause.test`;
const T: Record<string, string> = {};
const ID: Record<string, string> = {};
let today = "";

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
  const id = (await ok(call("POST", "/customers", "office", { firstName: first, lastName: "Pausing", email: email(first.toLowerCase()), property: { street, city: "Norman", zip: "73069" } }))).id as string;
  const prop = (await call("GET", `/customers/${id}`, "office")).body.properties[0].id as string;
  return { id, prop };
};
const rows = async (where: ReturnType<typeof sql>) =>
  ((await db.execute(sql`select id, number, status, title, notes, total_cents as total, customer_id as customer, back_reason as back, release_on::text as release, due_by::text as due from visits where ${where} order by title, number`)).rows as
    { id: string; number: number; status: string; title: string; notes: string | null; total: number; customer: string; back: string | null; release: string | null; due: string | null }[]);
const enroll = (propertyId: string) =>
  ok(call("POST", "/packages/enrollments", "office", { propertyId, packageId: ID.pkg, renewal: "call", rounds: [{ roundId: ID.Spring, include: true, unitPriceCents: 4500 }, { roundId: ID.Summer, include: true, unitPriceCents: 4500 }] }));
const waiting = async (customerId: string) => ((await call("GET", "/waitlist?upcoming=1", "office")).body.rows as any[]).filter((x) => x.customerId === customerId || x.customer?.id === customerId);
const list = async (url: string) => (await ok(call("GET", url, "office"))).items as any[];
const pause = (id: string) => ok(call("POST", `/packages/enrollments/${id}/pause`, "office"));
const resume = (id: string) => ok(call("POST", `/packages/enrollments/${id}/resume`, "office"));

beforeAll(async () => {
  setPushTransport({ send: async (m) => m.map(() => ({ status: "ok" as const, id: "x" })) });
  app = await buildApp({ logger: false });
  const s = (await app.inject({ method: "POST", url: "/auth/signup", payload: { companyName: "Pause Co", firstName: "Pat", lastName: "Owner", email: email("owner"), password: "password123" } })).json();
  T.owner = s.token;
  await call("PUT", "/auth/policy", "owner", { twoFactorRequiredFor: "none" });
  await call("POST", "/employees", "owner", { firstName: "Olive", lastName: "Office", email: email("office"), password: "password123", role: "manager" });
  T.office = (await app.inject({ method: "POST", url: "/auth/login", payload: { email: email("office"), password: "password123" } })).json().token;
  today = (await call("GET", "/my-day", "office")).body.today;
  ID.fert = (await ok(call("POST", "/service-types", "owner", { name: "Fertilization", priceCents: 6000 }))).id;
  const round = (name: string, from: number, to: number) => ({ name, serviceTypeId: ID.fert, startDate: plus(today, from), endDate: plus(today, to), minDays: 30 });
  const pkg = await ok(call("POST", "/packages", "owner", { name: "Lawn Program", renewalDate: plus(today, 300), rounds: [round("Spring", -5, 40), round("Summer", 50, 90)] }));
  ID.pkg = pkg.id;
  for (const x of pkg.rounds) ID[x.name] = x.id;
  const reasons = (await call("GET", "/crm/cancel-reasons", "office")).body as { id: string; commentRequired: boolean }[];
  ID.reason = reasons.find((r) => !r.commentRequired)!.id;
});

afterAll(async () => {
  await app.close();
  await flushNotifications();
  await pool.end();
});

describe("pausing a package", () => {
  const C = { id: "", prop: "" };
  let before: Awaited<ReturnType<typeof rows>> = [];

  it("holds its waiting rounds: the same work orders, with their notes and prices, off the waiting list", async () => {
    Object.assign(C, await addCustomer("Hattie", "5 Elm St"));
    const e = await enroll(C.prop);
    ID.enr = e.id;
    const made = await rows(sql`property_package_id = ${e.id}`);
    const spring = made.find((v) => v.title === "Spring")!;
    // The office wrote a note on Spring and raised its price by hand (Edit on the work order, which sends its window along as the screen does).
    await ok(call("PUT", `/visits/${spring.id}`, "office", {
      title: "Spring", customerId: C.id, propertyId: C.prop, notes: "Spot-treat the nutsedge by the mailbox", releaseOn: plus(today, -5), dueBy: plus(today, 40),
      lines: [{ serviceTypeId: ID.fert, description: "Fertilization", quantity: 1, unitPriceCents: 5200 }],
    }));
    before = await rows(sql`property_package_id = ${e.id}`);
    expect(before.map((v) => [v.title, v.status, v.total])).toEqual([["Spring", "open", 5200], ["Summer", "open", 4500]]);
    expect(await waiting(C.id)).toHaveLength(2);

    const r = await pause(e.id);
    expect(r).toMatchObject({ status: "paused", removed: 2, stillScheduled: 0 });
    const held = await rows(sql`property_package_id = ${e.id}`);
    // Nothing deleted: the same work orders and numbers, with the note and the raised price.
    expect(held.map((v) => [v.id, v.number, v.status, v.total, v.notes])).toEqual(before.map((v) => [v.id, v.number, "held", v.total, v.notes]));
    expect(held[0].notes).toBe("Spot-treat the nutsedge by the mailbox");
    // Off the waiting list and the ordinary lists; listed when asked for.
    expect(await waiting(C.id)).toEqual([]);
    expect(await list(`/visits?customerId=${C.id}`)).toEqual([]);
    expect(await list(`/visits?customerId=${C.id}&waitlist=true`)).toEqual([]);
    expect((await list(`/visits?customerId=${C.id}&status=held`)).map((v) => v.id).sort()).toEqual(before.map((v) => v.id).sort());
    // The package's rounds point at them.
    expect(r.rounds.map((x: any) => [x.name, x.visit?.id, x.visit?.status])).toEqual([["Spring", before[0].id, "held"], ["Summer", before[1].id, "held"]]);
  });

  it("leaves a held work order alone: no editing, invoicing or putting on the list by hand while the package is paused", async () => {
    const [spring] = before;
    const one = await ok(call("GET", `/visits/${spring.id}`, "office"));
    expect(one).toMatchObject({ status: "held", statusLabel: "On hold", held: { packageName: "Lawn Program", paused: true, passed: false }, cancelled: null });
    const edit = await call("PUT", `/visits/${spring.id}`, "office", { title: "Spring", customerId: C.id, propertyId: C.prop, lines: [{ serviceTypeId: ID.fert, description: "Fertilization", quantity: 1, unitPriceCents: 1 }] });
    expect(edit).toMatchObject({ status: 400, body: { error: expect.stringMatching(/on hold/) } });
    expect(await call("POST", `/visits/${spring.id}/invoice`, "office")).toMatchObject({ status: 400, body: { error: expect.stringMatching(/on hold, so there's nothing to invoice/) } });
    expect(await call("POST", `/visits/${spring.id}/start`, "office")).toMatchObject({ status: 400 });
    expect(await call("POST", `/visits/${spring.id}/complete`, "office", {})).toMatchObject({ status: 400 });
    expect(await call("POST", `/visits/${spring.id}/unhold`, "office")).toMatchObject({ status: 400, body: { error: expect.stringMatching(/Lawn Program is paused/) } });
    expect(await call("POST", "/waitlist/back", "office", { visitIds: [spring.id], reason: "Rain" })).not.toMatchObject({ status: 200 });
    expect((await rows(sql`id = ${spring.id}`))[0]).toMatchObject({ status: "held", total: 5200 });
  });

  it("resume puts the same work orders back on the waiting list", async () => {
    const r = await resume(ID.enr);
    expect(r).toMatchObject({ status: "active", created: 2, restored: 2, stillHeld: 0 });
    const back = await rows(sql`property_package_id = ${ID.enr}`);
    expect(back.map((v) => [v.id, v.number, v.status, v.total, v.notes])).toEqual(before.map((v) => [v.id, v.number, "open", v.total, v.notes]));
    // Each in its round's window, as before.
    expect(back.map((v) => [v.release, v.due])).toEqual([[plus(today, -5), plus(today, 40)], [plus(today, 50), plus(today, 90)]]);
    expect((await waiting(C.id)).map((x) => x.id).sort()).toEqual(before.map((v) => v.id).sort());
    expect((await ok(call("GET", `/visits/${before[0].id}`, "office")))).toMatchObject({ status: "open", held: null, totalCents: 5200, notes: "Spot-treat the nutsedge by the mailbox" });
    // And it can be edited again.
    expect((await call("PUT", `/visits/${before[0].id}`, "office", { title: "Spring", customerId: C.id, propertyId: C.prop, notes: "Spot-treat the nutsedge by the mailbox", releaseOn: plus(today, -5), dueBy: plus(today, 40), lines: [{ serviceTypeId: ID.fert, description: "Fertilization", quantity: 1, unitPriceCents: 5200 }] })).status).toBe(200);
  });

  it("makes a new work order only for a round that has none", async () => {
    await pause(ID.enr);
    // One of the held ones is deleted by hand.
    expect((await call("DELETE", `/visits/${before[1].id}`, "office")).status).toBe(200);
    const r = await resume(ID.enr);
    expect(r).toMatchObject({ created: 2, restored: 1, stillHeld: 0 });
    const now = await rows(sql`property_package_id = ${ID.enr}`);
    expect(now.map((v) => [v.title, v.status, v.total])).toEqual([["Spring", "open", 5200], ["Summer", "open", 4500]]);
    expect(now[0].id).toBe(before[0].id);
    expect(now[1].id).not.toBe(before[1].id);
  });
});

describe("a round whose months went by while its package was paused", () => {
  it("stays on hold after Resume, and can be put on the waiting list by hand", async () => {
    const c = await addCustomer("Lars", "9 Oak St");
    const e = await enroll(c.prop);
    await pause(e.id);
    const [spring, summer] = await rows(sql`property_package_id = ${e.id}`);
    // Time passes: Spring's months are over for this property.
    await db.update(propertyPackageRounds).set({ startDate: plus(today, -60), endDate: plus(today, -1) }).where(and(eq(propertyPackageRounds.propertyPackageId, e.id), eq(propertyPackageRounds.roundId, ID.Spring)));
    await db.update(visits).set({ releaseOn: plus(today, -60), dueBy: plus(today, -1) }).where(eq(visits.id, spring.id));

    const r = await resume(e.id);
    expect(r).toMatchObject({ status: "active", created: 1, restored: 1, stillHeld: 1 });
    const now = await rows(sql`property_package_id = ${e.id}`);
    expect(now.map((v) => [v.id, v.status])).toEqual([[spring.id, "held"], [summer.id, "open"]]);
    expect((await waiting(c.id)).map((x) => x.id)).toEqual([summer.id]);
    expect(await ok(call("GET", `/visits/${spring.id}`, "office"))).toMatchObject({ status: "held", held: { packageName: "Lawn Program", paused: false, passed: true } });

    // "Put on the waiting list": it waits with no window, like a missed round done late.
    const put = await ok(call("POST", `/visits/${spring.id}/unhold`, "office"));
    expect(put).toMatchObject({ status: "open", held: null });
    expect((await rows(sql`id = ${spring.id}`))[0]).toMatchObject({ status: "open", release: null, due: null, back: "Taken off hold", total: 4500 });
    expect((await waiting(c.id)).map((x) => x.id).sort()).toEqual([spring.id, summer.id].sort());
    expect((await call("POST", `/visits/${spring.id}/unhold`, "office")).status).toBe(400);
  });
});

describe("a round that was being done late when its package was paused", () => {
  it("goes back on the waiting list as it was: no window, due now", async () => {
    const c = await addCustomer("Odell", "4 Birch St");
    const e = await enroll(c.prop);
    const [spring, summer] = await rows(sql`property_package_id = ${e.id}`);
    // Spring's months are over and the office put it on the list anyway (no window).
    await db.update(propertyPackageRounds).set({ startDate: plus(today, -60), endDate: plus(today, -1) }).where(and(eq(propertyPackageRounds.propertyPackageId, e.id), eq(propertyPackageRounds.roundId, ID.Spring)));
    await db.update(visits).set({ releaseOn: null, dueBy: null }).where(eq(visits.id, spring.id));
    await pause(e.id);
    expect(await resume(e.id)).toMatchObject({ created: 2, restored: 2, stillHeld: 0 });
    expect((await rows(sql`property_package_id = ${e.id}`)).map((v) => [v.id, v.status, v.release, v.due])).toEqual([[spring.id, "open", null, null], [summer.id, "open", plus(today, 50), plus(today, 90)]]);
  });
});

describe("changing the package while a property's is paused", () => {
  it("a round's new months and name reach the work order on hold, and aren't counted as moved on the waiting list", async () => {
    const pkg = await ok(call("POST", "/packages", "owner", { name: "Shrub Program", renewalDate: plus(today, 300), rounds: [{ name: "Dormant Oil", serviceTypeId: ID.fert, startDate: plus(today, -5), endDate: plus(today, 20), minDays: 0 }] }));
    const on = async (first: string, street: string) => {
      const c = await addCustomer(first, street);
      const e = await ok(call("POST", "/packages/enrollments", "office", { propertyId: c.prop, packageId: pkg.id, renewal: "call", rounds: [{ roundId: pkg.rounds[0].id, include: true, unitPriceCents: 3000 }] }));
      return { c, e, wo: (await rows(sql`property_package_id = ${e.id}`))[0] };
    };
    const a = await on("Pia", "1 Fir St"), b = await on("Quin", "2 Fir St");
    await pause(a.e.id);
    const full = (await call("GET", `/packages/${pkg.id}`, "owner")).body;
    const changed = await ok(call("PUT", `/packages/${pkg.id}`, "owner", { ...full, rounds: full.rounds.map((x: any) => ({ ...x, name: "Dormant Oil Spray", endDate: plus(today, 35) })) }));
    // One on the waiting list (the other property's); the one on hold took the changes without being counted.
    expect(changed).toMatchObject({ movedWorkOrders: 1, updatedWorkOrders: 1 });
    expect((await rows(sql`id in (${a.wo.id}, ${b.wo.id})`)).map((v) => [v.status, v.title, v.due]).sort()).toEqual([["held", "Dormant Oil Spray", plus(today, 35)], ["open", "Dormant Oil Spray", plus(today, 35)]]);
    expect(await resume(a.e.id)).toMatchObject({ created: 1, restored: 1, stillHeld: 0 });
    expect((await rows(sql`id = ${a.wo.id}`))[0]).toMatchObject({ status: "open", title: "Dormant Oil Spray", total: 3000, due: plus(today, 35) });
  });
});

describe("cancelling while a package is paused", () => {
  it("the package cancelled: its held rounds become Cancelled, and Bring back puts the same ones back", async () => {
    const c = await addCustomer("Mona", "3 Pine St");
    const e = await enroll(c.prop);
    await db.update(visits).set({ notes: "Sprinkler heads are flagged" }).where(and(eq(visits.propertyPackageId, e.id), eq(visits.title, "Summer")));
    const made = await rows(sql`property_package_id = ${e.id}`);
    await pause(e.id);
    const cancelled = await ok(call("POST", `/packages/enrollments/${e.id}/cancel`, "office", { reasonId: ID.reason }));
    expect(cancelled).toMatchObject({ status: "cancelled", removed: 2 });
    expect((await rows(sql`property_package_id = ${e.id}`)).map((v) => [v.id, v.status])).toEqual(made.map((v) => [v.id, "cancelled"]));
    const items = await list(`/properties/${c.prop}/bring-back`);
    expect(items).toMatchObject([{ kind: "package", id: e.id, blocked: null, comes: "2 rounds back on the waiting list." }]);
    await ok(call("POST", `/properties/${c.prop}/bring-back`, "office", { packages: [{ id: e.id }] }));
    const back = await rows(sql`property_package_id = ${e.id}`);
    expect(back.map((v) => [v.id, v.status, v.notes])).toEqual(made.map((v) => [v.id, "open", v.notes]));
    expect((await call("GET", `/packages/enrollments?propertyId=${c.prop}`, "office")).body.items[0]).toMatchObject({ id: e.id, status: "active" });
  });

  it("the customer made inactive: the held rounds are kept as Cancelled with the rest", async () => {
    const c = await addCustomer("Nell", "7 Ash St");
    const e = await enroll(c.prop);
    const made = await rows(sql`property_package_id = ${e.id}`);
    await pause(e.id);
    await ok(call("POST", `/customers/${c.id}/cancel`, "office", { reasonId: ID.reason, comment: "Moving away" }));
    expect((await rows(sql`property_package_id = ${e.id}`)).map((v) => [v.id, v.status])).toEqual(made.map((v) => [v.id, "cancelled"]));
    await ok(call("POST", `/customers/${c.id}/reactivate`, "office"));
    const items = await list(`/customers/${c.id}/bring-back`);
    expect(items).toMatchObject([{ kind: "package", id: e.id, blocked: null }]);
    await ok(call("POST", `/customers/${c.id}/bring-back`, "office", { packages: [{ id: e.id }] }));
    expect((await rows(sql`property_package_id = ${e.id}`)).map((v) => [v.id, v.status])).toEqual(made.map((v) => [v.id, "open"]));
  });
});
