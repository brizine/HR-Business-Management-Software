/**
 * Cancelled work orders are kept, and can be brought back. When a customer, a property or a package is cancelled, the
 * work orders still to come are marked Cancelled (off the waiting list, the schedule and invoicing) with their prices
 * and notes. If they sign up again, the office picks what comes back: a package restarts with the rounds still to
 * come, a work order goes back on the waiting list, a repeating work order carries on. Each at the price it had, or at
 * today's.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { FastifyInstance } from "fastify";
import { and, eq, sql } from "drizzle-orm";
import { bringBackResultText, formatDay, priceChangeText } from "@crewdesk/shared";
import { buildApp } from "../src/app";
import { db, pool } from "../src/db";
import { cancellations, propertyPackageRounds, propertyPackages, visitLines, visitSeries, visits } from "../src/db/schema";
import { flushNotifications, setPushTransport } from "../src/lib/notify";

let app: FastifyInstance;
const suffix = Date.now();
const email = (n: string) => `${n}-${suffix}@bringback.test`;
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
  const id = (await ok(call("POST", "/customers", "office", { firstName: first, lastName: "Returning", email: email(first.toLowerCase()), property: { street, city: "Norman", zip: "73069" } }))).id as string;
  const prop = (await call("GET", `/customers/${id}`, "office")).body.properties[0].id as string;
  return { id, prop };
};
const order = (c: { id: string; prop: string }, more: object = {}) => ({ title: "Fert round", customerId: c.id, propertyId: c.prop, lines: [{ serviceTypeId: ID.fert, description: "Fertilization", quantity: 1, unitPriceCents: 6000 }], ...more });
const rows = async (where: ReturnType<typeof sql>) =>
  ((await db.execute(sql`select id, number, date::text as date, status, title, notes, total_cents as total, customer_id as customer, property_package_id as pkg, series_id as series, cancelled_from_date::text as was, back_reason as back, release_on::text as release, due_by::text as due from visits where ${where} order by title, date nulls first, number`)).rows as
    { id: string; number: number; date: string | null; status: string; title: string; notes: string | null; total: number; customer: string; pkg: string | null; series: string | null; was: string | null; back: string | null; release: string | null; due: string | null }[]);
const of = (customerId: string) => rows(sql`customer_id = ${customerId}`);
const enroll = (propertyId: string, pkg = ID.pkg, a = "Spring", b = "Summer") =>
  ok(call("POST", "/packages/enrollments", "office", { propertyId, packageId: pkg, renewal: "call", notes: "Skip the back bed", rounds: [{ roundId: ID[a], include: true, unitPriceCents: 4500 }, { roundId: ID[b], include: true, unitPriceCents: 4500 }] }));
/** Theirs on the waiting list, with the ones not yet released (a later round). */
const waiting = async (customerId: string) => ((await call("GET", "/waitlist?upcoming=1", "office")).body.rows as any[]).filter((x) => x.customerId === customerId || x.customer?.id === customerId);
const cancel = (customerId: string) => ok(call("POST", `/customers/${customerId}/cancel`, "office", { reasonId: ID.reason, comment: "Moving away" }));
const list = async (url: string) => (await ok(call("GET", url, "office"))).items as any[];

beforeAll(async () => {
  setPushTransport({ send: async (m) => m.map(() => ({ status: "ok" as const, id: "x" })) });
  app = await buildApp({ logger: false });
  const s = (await app.inject({ method: "POST", url: "/auth/signup", payload: { companyName: "Bring Back Co", firstName: "Bo", lastName: "Owner", email: email("owner"), password: "password123" } })).json();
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
  // One whose first round is already over.
  const short = await ok(call("POST", "/packages", "owner", { name: "Short Program", renewalDate: plus(today, 300), rounds: [round("Early", -40, -10), round("Late", 10, 50)] }));
  ID.short = short.id;
  for (const x of short.rounds) ID[x.name] = x.id;
  const reasons = (await call("GET", "/crm/cancel-reasons", "office")).body as { id: string; label: string; commentRequired: boolean }[];
  ID.reason = reasons.find((r) => !r.commentRequired)!.id;
  ID.reasonLabel = reasons.find((r) => r.id === ID.reason)!.label;
});

afterAll(async () => {
  await app.close();
  await flushNotifications();
  await pool.end();
});

describe("a customer is cancelled", () => {
  const C = { id: "", prop: "" };
  let before: Awaited<ReturnType<typeof of>> = [];

  it("keeps the work orders still to come, marked Cancelled, with their prices and notes", async () => {
    Object.assign(C, await addCustomer("Cora", "5 Elm St"));
    const e = await enroll(C.prop);
    ID.enr = e.id;
    ID.grub = (await ok(call("POST", "/visits", "office", order(C, {
      title: "Grub control", date: plus(today, 7), notes: "Gate code 1234. Dog in the back.",
      lines: [{ serviceTypeId: ID.fert, description: "Fertilization", quantity: 1, unitPriceCents: 6000 }, { description: "Extra bag", quantity: 2, unitPriceCents: 500 }],
    })))).id;
    ID.aerate = (await ok(call("POST", "/visits", "office", order(C, { title: "Aeration", scheduling: "waitlist" })))).id;
    ID.done = (await ok(call("POST", "/visits", "office", order(C, { title: "Done last week", date: plus(today, -7) })))).id;
    await ok(call("POST", `/visits/${ID.done}/complete`, "office", {}));
    ID.series = (await ok(call("POST", "/visits", "office", order(C, { title: "Mowing", scheduling: "repeat", date: plus(today, 2), rule: { freq: "weekly", end: "count", count: 4 } })))).seriesId;
    // The office wrote on one of the package's rounds.
    await db.update(visits).set({ notes: "Spot-treat the nutsedge by the mailbox" }).where(and(eq(visits.propertyPackageId, ID.enr), eq(visits.packageRoundId, ID.Spring)));
    before = await of(C.id);
    expect(before).toHaveLength(9);

    const r = await cancel(C.id);
    expect(r.effects).toMatchObject({ scheduled: 5, waiting: 3, kept: 0, packages: 1, series: 1 });
    const after = await of(C.id);
    // Nothing was deleted: the same nine, eight of them Cancelled with no date (the day each had is kept aside).
    expect(after.map((v) => v.id).sort()).toEqual(before.map((v) => v.id).sort());
    expect(after.filter((v) => v.status === "cancelled")).toHaveLength(8);
    expect(after.filter((v) => v.status === "cancelled").every((v) => v.date === null)).toBe(true);
    expect(after.find((v) => v.id === ID.grub)).toMatchObject({ status: "cancelled", was: plus(today, 7), total: 7000, notes: "Gate code 1234. Dog in the back." });
    expect(after.filter((v) => v.series).map((v) => v.was)).toEqual([2, 9, 16, 23].map((n) => plus(today, n)));
    expect(after.find((v) => v.id === ID.done)).toMatchObject({ status: "completed", date: plus(today, -7) });
  });

  it("keeps them off the waiting list, the schedule and the work orders list unless Cancelled is asked for", async () => {
    expect(await waiting(C.id)).toEqual([]);
    const live = (await call("GET", `/visits?customerId=${C.id}`, "office")).body.items as any[];
    expect(live.map((v) => v.title)).toEqual(["Done last week"]);
    expect((await call("GET", `/visits?from=${today}&to=${plus(today, 30)}`, "office")).body.items.filter((v: any) => v.customer.id === C.id)).toEqual([]);
    const gone = (await call("GET", `/visits?customerId=${C.id}&status=cancelled`, "office")).body.items as any[];
    expect(gone).toHaveLength(8);
    expect(gone.every((v) => v.statusLabel === "Cancelled")).toBe(true);
    // Each says why, from when, and what it comes back with.
    const grub = gone.find((v) => v.id === ID.grub);
    expect(grub.cancelled).toMatchObject({ wasOn: plus(today, 7), reason: ID.reasonLabel, effectiveDate: today, comment: "Moving away", by: "Olive Office", with: null });
    expect(grub.lines.map((l: any) => [l.description, l.quantity, l.unitPriceCents])).toEqual([["Fertilization", 1, 6000], ["Extra bag", 2, 500]]);
    expect(gone.filter((v) => v.cancelled.with === "package")).toHaveLength(2);
    expect(gone.filter((v) => v.cancelled.with === "series")).toHaveLength(4);
    // The package shows its rounds' work orders as cancelled, and counts nothing for them.
    const [e] = (await call("GET", `/packages/enrollments?propertyId=${C.prop}`, "office")).body.items;
    expect(e.rounds.map((x: any) => x.visit.status)).toEqual(["cancelled", "cancelled"]);
  });

  it("nothing can be done to a cancelled work order until it's brought back", async () => {
    for (const [method, url, body] of [
      ["PUT", `/visits/${ID.grub}`, order(C, { title: "Grub control", date: plus(today, 9) })], ["POST", `/visits/${ID.grub}/complete`, {}], ["POST", `/visits/${ID.grub}/skip`, { reason: "Rain" }],
      ["POST", `/visits/${ID.grub}/reopen`, {}],
    ] as const) {
      const r = await call(method, url, "office", body);
      expect(r.status, `${method} ${url}`).toBe(400);
      expect(r.body.error).toMatch(/was cancelled\. Bring it back first/);
    }
    const inv = await call("POST", `/visits/${ID.grub}/invoice`, "office", {});
    expect(inv.status).toBe(400);
    expect(inv.body.error).toMatch(/was cancelled, so there's nothing to invoice/);
    expect((await call("POST", "/waitlist/back", "office", { ids: [ID.grub], reason: "Rain" })).status).toBe(400);
  });

  it("lists what can come back, with the price each had and today's", async () => {
    // Prices went up since.
    await ok(call("PUT", `/service-types/${ID.fert}`, "owner", { name: "Fertilization", priceCents: 6600 }));
    // Listed while they're still inactive (the Reactivate box shows it).
    const items = await list(`/customers/${C.id}/bring-back`);
    expect(items.map((i) => [i.kind, i.title])).toEqual([["package", "Lawn Program"], ["series", "Mowing"], ["workOrder", "Grub control"], ["workOrder", "Aeration"]]);
    expect(items.every((i) => i.blocked === null && i.customer.id === C.id && i.property.inactive === true && i.cancelled.reason === ID.reasonLabel)).toBe(true);
    const [pkg, series, grub, aerate] = items;
    expect(pkg).toMatchObject({
      id: ID.enr, notes: "Skip the back bed", comes: "2 rounds back on the waiting list.", oldCents: 9000, currentCents: 13200,
      lines: [{ description: "Spring", quantity: 1, oldCents: 4500, currentCents: 6600 }, { description: "Summer", quantity: 1, oldCents: 4500, currentCents: 6600 }],
    });
    expect(pkg.detail).toMatch(/season$/);
    expect(series).toMatchObject({ id: ID.series, comes: `4 work orders back on their days, from ${formatDay(plus(today, 2))}.`, oldCents: 6000, currentCents: 6600 });
    expect(series.detail).toMatch(/ · each$/);
    expect(grub).toMatchObject({
      id: ID.grub, wasOn: plus(today, 7), notes: "Gate code 1234. Dog in the back.", comes: "Back on the waiting list.", oldCents: 7000, currentCents: 7600,
      // A line with no service (the extra bag) keeps its price.
      lines: [{ description: "Fertilization", oldCents: 6000, currentCents: 6600 }, { description: "Extra bag", quantity: 2, oldCents: 500, currentCents: 500 }],
    });
    expect(grub.detail).toMatch(/^WO-\d+$/);
    expect(aerate).toMatchObject({ id: ID.aerate, wasOn: null, oldCents: 6000, currentCents: 6600 });
    expect(priceChangeText(grub.oldCents, grub.currentCents)).toBe("was $70.00, now $76.00");
    expect(priceChangeText(500, 500)).toBeNull();
  });

  it("brings nothing back while they're inactive, or with nothing ticked", async () => {
    const early = await call("POST", `/customers/${C.id}/bring-back`, "office", { workOrders: [{ id: ID.grub }] });
    expect(early.status).toBe(400);
    expect(early.body.error).toBe("Reactivate them first");
    const none = await call("POST", `/customers/${C.id}/bring-back`, "office", {});
    expect(none.status).toBe(400);
    expect(JSON.stringify(none.body.issues)).toMatch(/Tick what to bring back/);
  });

  it("brings back what's ticked: the package and the repeat as they were, a work order at today's price", async () => {
    await ok(call("POST", `/customers/${C.id}/reactivate`, "office", {}));
    // Reactivating alone brought nothing back.
    expect((await of(C.id)).filter((v) => v.status === "cancelled")).toHaveLength(8);
    const r = await ok(call("POST", `/customers/${C.id}/bring-back`, "office", {
      packages: [{ id: ID.enr, prices: "old" }], series: [{ id: ID.series }], workOrders: [{ id: ID.grub, prices: "current" }],
    }));
    expect(r).toMatchObject({ packages: 1, rounds: 2, workOrders: 1, series: 1, seriesVisits: 4, properties: 1 });
    expect(r.message).toBe("Brought back 1 package (2 rounds on the waiting list), 1 work order on the waiting list and 1 repeating work order (4 work orders scheduled). 1 property made active again.");
    expect(bringBackResultText({ packages: 0, rounds: 0, workOrders: 2, series: 0, seriesVisits: 0, properties: 0 })).toBe("Brought back 2 work orders on the waiting list.");

    const after = await of(C.id);
    // The very same work orders (ids and numbers), not copies.
    expect(after.map((v) => [v.id, v.number]).sort()).toEqual(before.map((v) => [v.id, v.number]).sort());
    // The package runs again, its rounds on the waiting list in their windows, at the price they had, the note still on it.
    const [e] = (await call("GET", `/packages/enrollments?propertyId=${C.prop}`, "office")).body.items;
    expect(e).toMatchObject({ id: ID.enr, status: "active", cancelled: null, totalCents: 9000 });
    expect(e.rounds.map((x: any) => [x.visit.status, x.visit.date, x.unitPriceCents])).toEqual([["open", null, 4500], ["open", null, 4500]]);
    const spring = after.find((v) => v.pkg === ID.enr && v.title === "Spring")!;
    expect(spring).toMatchObject({ status: "open", date: null, was: null, notes: "Spot-treat the nutsedge by the mailbox", total: 4500, release: plus(today, -5), due: plus(today, 40), back: "Brought back" });
    expect(before.find((v) => v.title === "Spring")!.id).toBe(spring.id);
    // The one-off is on the waiting list at today's price for its service; the line with no service kept its own.
    const grub = (await call("GET", `/visits/${ID.grub}`, "office")).body;
    expect(grub).toMatchObject({ status: "open", date: null, cancelled: null, totalCents: 7600, notes: "Gate code 1234. Dog in the back.", backReason: "Brought back" });
    expect(grub.lines.map((l: any) => [l.description, l.unitPriceCents, l.amountCents])).toEqual([["Fertilization", 6600, 6600], ["Extra bag", 500, 1000]]);
    expect((await waiting(C.id)).map((x) => x.title).sort()).toEqual(["Grub control", "Spring", "Summer"]);
    // The repeat is back on the days it had, and makes more again.
    expect(after.filter((v) => v.series).map((v) => [v.status, v.date, v.total])).toEqual([2, 9, 16, 23].map((n) => ["open", plus(today, n), 6000]));
    const [s] = await db.select().from(visitSeries).where(eq(visitSeries.id, ID.series));
    expect(s).toMatchObject({ stoppedAt: null, cancellationId: null });
    // The property is active again, and the package's own cancellation is closed.
    expect((await call("GET", `/properties/${C.prop}`, "office")).body.status).toBe("active");
    expect((await db.select().from(cancellations).where(eq(cancellations.propertyPackageId, ID.enr))).every((x) => x.reactivatedAt)).toBe(true);
  });

  it("leaves what wasn't ticked cancelled, still there to bring back or to delete", async () => {
    const items = await list(`/customers/${C.id}/bring-back`);
    expect(items.map((i) => [i.kind, i.id])).toEqual([["workOrder", ID.aerate]]);
    expect(items[0].property.inactive).toBe(false);
    // Twice is refused.
    const again = await call("POST", `/customers/${C.id}/bring-back`, "office", { workOrders: [{ id: ID.grub }] });
    expect(again.status).toBe(400);
    expect(again.body.error).toMatch(/isn't there to bring back any more/);
    // A cancelled work order can still be deleted for good.
    expect((await ok(call("DELETE", `/visits/${ID.aerate}`, "office"))).deleted).toBe(1);
    expect(await list(`/customers/${C.id}/bring-back`)).toEqual([]);
  });
});

describe("a package cancelled on its own", () => {
  it("comes back from the property's page with the rounds still to come, at today's prices when asked", async () => {
    const p = await addCustomer("Pat", "20 Cedar St");
    const e = await enroll(p.prop, ID.short, "Early", "Late");
    // Early's window is over, so only Late was made.
    expect(e.created).toBe(1);
    const [late] = await rows(sql`property_package_id = ${e.id}`);
    const r = await ok(call("POST", `/packages/enrollments/${e.id}/cancel`, "office", { reasonId: ID.reason, comment: "Too expensive this year" }));
    expect(r).toMatchObject({ status: "cancelled", removed: 1 });
    expect(await rows(sql`property_package_id = ${e.id}`)).toMatchObject([{ id: late.id, status: "cancelled", date: null }]);
    expect((await call("GET", `/visits/${late.id}`, "office")).body.cancelled).toMatchObject({ reason: ID.reasonLabel, comment: "Too expensive this year", with: "package" });
    // The customer and the property carry on; a package's round isn't offered by itself.
    expect((await call("GET", `/customers/${p.id}`, "office")).body.status).toBe("active");
    const items = await list(`/properties/${p.prop}/bring-back`);
    expect(items).toMatchObject([{
      kind: "package", id: e.id, title: "Short Program", blocked: null, oldCents: 4500, currentCents: 6600,
      comes: "1 round back on the waiting list. 1 round has passed and stays cancelled.", lines: [{ description: "Late", oldCents: 4500, currentCents: 6600 }],
      cancelled: { reason: ID.reasonLabel },
    }]);
    const back = await ok(call("POST", `/properties/${p.prop}/bring-back`, "office", { packages: [{ id: e.id, prices: "current" }] }));
    expect(back).toMatchObject({ packages: 1, rounds: 1, workOrders: 0, properties: 0, message: "Brought back 1 package (1 round on the waiting list)." });
    // The same package and the same work order, with the round still to come at today's price. The one that passed keeps what it was.
    expect(await rows(sql`property_package_id = ${e.id}`)).toMatchObject([{ id: late.id, status: "open", date: null, total: 6600, release: plus(today, 10), due: plus(today, 50) }]);
    expect((await db.select().from(visitLines).where(eq(visitLines.visitId, late.id))).map((l) => [l.unitPriceCents, l.amountCents])).toEqual([[6600, 6600]]);
    const settings = await db.select().from(propertyPackageRounds).where(eq(propertyPackageRounds.propertyPackageId, e.id));
    expect(settings.find((s) => s.roundId === ID.Late)!.unitPriceCents).toBe(6600);
    expect(settings.find((s) => s.roundId === ID.Early)!.unitPriceCents).toBe(4500);
    expect((await call("GET", `/packages/enrollments?propertyId=${p.prop}`, "office")).body.items[0]).toMatchObject({ id: e.id, status: "active", cancelled: null });
    expect(await list(`/properties/${p.prop}/bring-back`)).toEqual([]);
    // Pausing is different: its waiting rounds are put on hold (resume puts them back), not kept as Cancelled.
    expect((await ok(call("POST", `/packages/enrollments/${e.id}/pause`, "office"))).removed).toBe(1);
    expect(await rows(sql`property_package_id = ${e.id}`)).toMatchObject([{ id: late.id, status: "held", total: 6600, was: null }]);
    expect(await list(`/properties/${p.prop}/bring-back`)).toEqual([]);
  });

  it("can't come back while the property is on that package again, or once its season is over", async () => {
    const b = await addCustomer("Bea", "22 Cedar St");
    const first = await enroll(b.prop);
    await ok(call("POST", `/packages/enrollments/${first.id}/cancel`, "office", { reasonId: ID.reason }));
    // They were put on it again by hand.
    await enroll(b.prop);
    const items = await list(`/properties/${b.prop}/bring-back`);
    expect(items).toMatchObject([{ id: first.id, blocked: "This property is already on Lawn Program.", comes: "" }]);
    const no = await call("POST", `/properties/${b.prop}/bring-back`, "office", { packages: [{ id: first.id }] });
    expect(no.status).toBe(400);
    expect(no.body.error).toBe("Lawn Program: This property is already on Lawn Program.");
    expect((await db.select().from(propertyPackages).where(eq(propertyPackages.id, first.id)))[0].status).toBe("cancelled");

    // A season that's over: every round has passed.
    const over = await addCustomer("Ovi", "24 Cedar St");
    const e = await enroll(over.prop, ID.short, "Early", "Late");
    await ok(call("POST", `/packages/enrollments/${e.id}/cancel`, "office", { reasonId: ID.reason }));
    await db.execute(sql`update property_package_rounds set start_date = start_date - 100, end_date = end_date - 100 where property_package_id = ${e.id}`);
    await db.execute(sql`update package_lines set start_date = start_date - 100, end_date = end_date - 100 where package_id = ${ID.short}`);
    const [gone] = await list(`/properties/${over.prop}/bring-back`);
    expect(gone.blocked).toMatch(/^Its season is over\. Renew Short Program for next season first/);
    await db.execute(sql`update package_lines set start_date = start_date + 100, end_date = end_date + 100 where package_id = ${ID.short}`);
  });
});

describe("the property has a new bill-to customer", () => {
  it("starts the package again for them and hands them the work order, notes and all; the old ones stay as history", async () => {
    const o = await addCustomer("Olga", "30 Dogwood St");
    const e = await enroll(o.prop);
    await db.update(visits).set({ notes: "Sprinkler heads are flagged" }).where(and(eq(visits.propertyPackageId, e.id), eq(visits.packageRoundId, ID.Summer)));
    const wo = (await ok(call("POST", "/visits", "office", order(o, { title: "Aeration", scheduling: "waitlist", notes: "Side gate sticks" })))).id as string;
    await cancel(o.id);
    // Somebody new buys the house.
    const n = await addCustomer("Ned", "99 Elsewhere Rd");
    await ok(call("POST", `/properties/${o.prop}/assign`, "office", { customerId: n.id, role: "bill_to" }));
    const items = await list(`/properties/${o.prop}/bring-back`);
    expect(items).toMatchObject([
      { kind: "package", id: e.id, customer: { id: o.id, name: "Olga Returning" }, blocked: null, comes: "Starts again for Ned Returning: 2 rounds on the waiting list." },
      { kind: "workOrder", id: wo, customer: { id: o.id }, blocked: null, comes: "Back on the waiting list, for Ned Returning.", notes: "Side gate sticks" },
    ]);
    const r = await ok(call("POST", `/properties/${o.prop}/bring-back`, "office", { packages: [{ id: e.id }], workOrders: [{ id: wo }] }));
    expect(r).toMatchObject({ packages: 1, rounds: 2, workOrders: 1, properties: 1 });
    // A new package for Ned, linked to Olga's, which stays cancelled with its cancelled rounds.
    const all = (await call("GET", `/packages/enrollments?propertyId=${o.prop}`, "office")).body.items as any[];
    const mine = all.find((x) => x.customer.id === n.id);
    expect(mine).toMatchObject({ status: "active", renewedFromId: e.id, notes: "Skip the back bed", renewal: "call", totalCents: 9000 });
    expect(all.find((x) => x.id === e.id)).toMatchObject({ status: "cancelled", renewedIntoId: mine.id });
    expect((await rows(sql`property_package_id = ${e.id}`)).map((v) => v.status)).toEqual(["cancelled", "cancelled"]);
    const made = await rows(sql`property_package_id = ${mine.id}`);
    expect(made.map((v) => [v.title, v.status, v.customer, v.notes])).toEqual([["Spring", "open", n.id, null], ["Summer", "open", n.id, "Sprinkler heads are flagged"]]);
    // The one-off is Ned's now.
    expect((await rows(sql`id = ${wo}`))[0]).toMatchObject({ status: "open", customer: n.id, notes: "Side gate sticks", date: null });
    expect((await call("GET", `/properties/${o.prop}`, "office")).body.status).toBe("active");
    // Olga is still inactive, with nothing left to bring back.
    expect((await call("GET", `/customers/${o.id}`, "office")).body.status).toBe("cancelled");
    expect(await list(`/customers/${o.id}/bring-back`)).toEqual([]);
    expect(await list(`/properties/${o.prop}/bring-back`)).toEqual([]);
  });

  it("with nobody active to bill, it's shown for its history but can't come back", async () => {
    const l = await addCustomer("Lou", "32 Dogwood St");
    const wo = (await ok(call("POST", "/visits", "office", order(l, { title: "Aeration", scheduling: "waitlist" })))).id as string;
    await cancel(l.id);
    const items = await list(`/properties/${l.prop}/bring-back`);
    expect(items).toMatchObject([{ id: wo, blocked: "Lou Returning is inactive. Reactivate them first.", oldCents: 6000 }]);
    expect((await call("POST", `/properties/${l.prop}/bring-back`, "office", { workOrders: [{ id: wo }] })).body.error).toBe("Aeration: Lou Returning is inactive. Reactivate them first.");
  });
});

describe("a repeating work order", () => {
  it("starts again from today when its days have all gone by, at today's price when asked", async () => {
    const m = await addCustomer("Moe", "40 Fir St");
    const seriesId = (await ok(call("POST", "/visits", "office", order(m, { title: "Mowing", scheduling: "repeat", date: plus(today, 1), rule: { freq: "weekly", end: "never" } })))).seriesId as string;
    const made = (await of(m.id)).length;
    expect(made).toBeGreaterThan(40);
    await cancel(m.id);
    expect((await of(m.id)).every((v) => v.status === "cancelled")).toBe(true);
    // A long time passes: every day it had is behind us.
    await db.execute(sql`update visits set cancelled_from_date = cancelled_from_date - 500 where series_id = ${seriesId}`);
    const [item] = await list(`/customers/${m.id}/bring-back`);
    expect(item).toMatchObject({ kind: "series", id: seriesId, blocked: null, oldCents: 6000, currentCents: 6600 });
    expect(item.comes).toMatch(/^Starts again from today \(/);
    await ok(call("POST", `/customers/${m.id}/reactivate`, "office", {}));
    const r = await ok(call("POST", `/customers/${m.id}/bring-back`, "office", { series: [{ id: seriesId, prices: "current" }] }));
    expect(r.series).toBe(1);
    expect(r.seriesVisits).toBeGreaterThan(40);
    const after = await of(m.id);
    // The old ones stay cancelled; new ones run from today at today's price.
    expect(after.filter((v) => v.status === "cancelled")).toHaveLength(made);
    const live = after.filter((v) => v.status === "open");
    expect(live).toHaveLength(r.seriesVisits);
    expect(live.every((v) => v.date! >= today && v.total === 6600)).toBe(true);
    const [s] = await db.select().from(visitSeries).where(eq(visitSeries.id, seriesId));
    expect(s).toMatchObject({ stoppedAt: null, cancellationId: null, startDate: today });
    expect(s.template.lines[0].unitPriceCents).toBe(6600);
  });

  it("that was paused stays paused; one that had finished isn't offered", async () => {
    const q = await addCustomer("Quin", "42 Fir St");
    const paused = (await ok(call("POST", "/visits", "office", order(q, { title: "Edging", scheduling: "repeat", date: plus(today, 1), rule: { freq: "weekly", end: "never" } })))).seriesId as string;
    await ok(call("POST", `/visits/series/${paused}/pause`, "office", { from: today }));
    // One that's all done: two visits, both completed.
    const done = await ok(call("POST", "/visits", "office", order(q, { title: "Cleanup", scheduling: "repeat", date: plus(today, -14), rule: { freq: "weekly", end: "count", count: 2 } })));
    for (const v of await rows(sql`series_id = ${done.seriesId}`)) await ok(call("POST", `/visits/${v.id}/complete`, "office", {}));
    await cancel(q.id);
    const items = await list(`/customers/${q.id}/bring-back`);
    expect(items).toMatchObject([{ kind: "series", id: paused, title: "Edging", comes: "Stays paused. Resume it when they're ready." }]);
    await ok(call("POST", `/customers/${q.id}/reactivate`, "office", {}));
    expect(await ok(call("POST", `/customers/${q.id}/bring-back`, "office", { series: [{ id: paused }] }))).toMatchObject({ series: 1, seriesVisits: 0 });
    const [s] = await db.select().from(visitSeries).where(eq(visitSeries.id, paused));
    expect(s.stoppedAt).toBeNull();
    expect(s.pausedAt).toBeTruthy();
    // It can be resumed like any paused one.
    expect((await ok(call("POST", `/visits/series/${paused}/resume`, "office", { from: today }))).made).toBeGreaterThan(40);
  });
});
