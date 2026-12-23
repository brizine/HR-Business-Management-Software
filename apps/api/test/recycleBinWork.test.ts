/** The recycle bin, stage 2: work orders, to-dos and packages go there and come back; a finished work order is the owner's to delete. */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { FastifyInstance } from "fastify";
import { eq, sql } from "drizzle-orm";
import { buildApp } from "../src/app";
import { db, pool } from "../src/db";
import { applicants, estimates, jobs, todoSeries, visitLines, visitSeries, visits } from "../src/db/schema";
import { setEmailTransport } from "../src/lib/channels";
import { flushNotifications, setPushTransport } from "../src/lib/notify";

let app: FastifyInstance;
const suffix = Date.now();
const email = (n: string) => `${n}-${suffix}@binwork.test`;
const T: Record<string, string> = {};
const ID: Record<string, string> = {};
let today = "";
const plus = (d: string, n: number) => new Date(Date.parse(`${d}T12:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);

async function call(method: string, url: string, who: string, payload?: unknown) {
  const res = await app.inject({ method: method as never, url, payload: payload as never, headers: { authorization: `Bearer ${T[who]}` } });
  let body: any = null;
  try { body = res.json(); } catch { body = res.rawPayload; }
  return { status: res.statusCode, body };
}
const bin = async (query = "") => (await call("GET", `/recycle-bin${query}`, "owner")).body as { items: any[]; total: number };
const restore = (id: string) => call("POST", `/recycle-bin/${id}/restore`, "owner", {});
const order = (extra: Record<string, unknown> = {}) => ({ title: "Fertilizer round", customerId: ID.cust, propertyId: ID.prop, scheduling: "single", date: today, lines: [{ serviceTypeId: ID.fert, description: "Fertilizer", quantity: 1, unitPriceCents: 5000 }], ...extra });
const visit = async (id: string) => (await db.select().from(visits).where(eq(visits.id, id)))[0];

beforeAll(async () => {
  setPushTransport({ send: async (m) => m.map(() => ({ status: "ok" as const, id: "x" })) });
  setEmailTransport({ send: async () => {} });
  app = await buildApp({ logger: false });
  T.owner = (await app.inject({ method: "POST", url: "/auth/signup", payload: { companyName: "Bin Work Co", firstName: "Olive", lastName: "Owner", email: email("owner"), password: "password123" } })).json().token;
  await call("PUT", "/auth/policy", "owner", { twoFactorRequiredFor: "none" });
  // The owner's deletes need deleting switched on (Settings → Recycle Bin); these tests are about the deletes themselves.
  await call("PUT", "/recycle-bin/deleting", "owner", { on: true, autoOff: "never" });
  for (const [who, role] of [["admin", "admin"], ["mgr", "manager"], ["tech", "employee"]]) {
    ID[who] = (await call("POST", "/employees", "owner", { firstName: who, lastName: "Person", email: email(who), password: "password123", role })).body.id;
    T[who] = (await app.inject({ method: "POST", url: "/auth/login", payload: { email: email(who), password: "password123" } })).json().token;
  }
  today = (await call("GET", "/todos?limit=1", "owner")).body.today;
  ID.fert = (await call("POST", "/service-types", "owner", { name: "Fertilizer", priceCents: 5000 })).body.id;
  ID.cust = (await call("POST", "/customers", "owner", { firstName: "Ada", lastName: "Lee", email: email("ada"), property: { street: "201 W Gray St", city: "Norman", zip: "73069", lawnSqFt: 10000 } })).body.id;
  ID.prop = (await call("GET", `/customers/${ID.cust}`, "owner")).body.properties[0].id;
});

afterAll(async () => {
  await flushNotifications();
  await app.close();
  await pool.end();
});

describe("the recycle bin: work orders, to-dos and packages", () => {
  it("a deleted work order goes to the bin with its lines and comes back", async () => {
    const made = (await call("POST", "/visits", "mgr", order())).body;
    expect(made.id).toBeTruthy();
    const linesBefore = await db.select().from(visitLines).where(eq(visitLines.visitId, made.id));
    expect(linesBefore).toHaveLength(1);
    expect((await call("DELETE", `/visits/${made.id}`, "tech")).status).toBe(403);
    expect((await call("DELETE", `/visits/${made.id}`, "mgr")).body).toEqual({ deleted: 1 });
    expect(await visit(made.id)).toBeUndefined();
    expect((await call("GET", `/visits/${made.id}`, "owner")).status).toBe(404);

    const [entry] = (await bin("?kind=work_order")).items;
    expect(entry).toMatchObject({ kind: "work_order", label: `Work order #${made.number}: Ada Lee`, deletedBy: "mgr Person" });
    expect(entry.detail).toMatch(/^Fertilizer round · \w{3} \d{1,2}, \d{4} · not started$/);
    expect(entry.rows).toBeGreaterThanOrEqual(2);
    // The bin is the owner's: whoever deleted it can't see it or put it back.
    expect((await call("GET", "/recycle-bin", "mgr")).status).toBe(403);
    expect((await call("POST", `/recycle-bin/${entry.id}/restore`, "mgr", {})).status).toBe(403);

    expect((await restore(entry.id)).status).toBe(200);
    expect((await call("GET", `/visits/${made.id}`, "owner")).body).toMatchObject({ id: made.id, number: made.number, status: "open", title: "Fertilizer round" });
    expect(await db.select().from(visitLines).where(eq(visitLines.visitId, made.id))).toEqual(linesBefore);
    ID.wo = made.id;
  });

  it("a finished work order is the owner's to delete", async () => {
    expect((await call("POST", `/visits/${ID.wo}/complete`, "mgr", {})).status).toBe(200);
    for (const who of ["mgr", "admin"]) {
      const r = await call("DELETE", `/visits/${ID.wo}`, who);
      expect(r.status).toBe(403);
      expect(r.body.error).toBe("Only the owner can delete a finished work order");
    }
    // From the dispatch board too: it stays, and the board says why.
    const open = (await call("POST", "/visits", "mgr", order({ title: "Open one" }))).body;
    expect((await call("POST", "/dispatch/delete", "mgr", { keys: [`v:${ID.wo}`, `v:${open.id}`] })).body).toEqual({ deleted: 1, kept: 0, keptFinished: 1 });
    expect(await visit(ID.wo)).toBeTruthy();
    expect((await bin("?kind=work_order")).items.map((i) => i.label)).toEqual([`Work order #${open.number}: Ada Lee`]);

    expect((await call("DELETE", `/visits/${ID.wo}`, "owner")).body).toEqual({ deleted: 1 });
    const [entry] = (await bin("?kind=work_order")).items;
    expect(entry.detail).toMatch(/· finished$/);
    expect((await restore(entry.id)).status).toBe(200);
    expect(await visit(ID.wo)).toMatchObject({ status: "completed" });
    await call("POST", "/recycle-bin/purge", "owner", { all: true });
  });

  it("this and the later ones in a series go together, and the series carries on when they come back", async () => {
    const first = (await call("POST", "/visits", "mgr", order({ title: "Mowing", scheduling: "repeat", date: plus(today, 2), rule: { freq: "weekly", end: "count", count: 4 } }))).body;
    const inSeries = async () => (await db.select({ id: visits.id, date: visits.date }).from(visits).where(eq(visits.seriesId, first.seriesId))).sort((a, b) => a.date!.localeCompare(b.date!));
    const all = await inSeries();
    expect(all).toHaveLength(4);
    expect((await call("DELETE", `/visits/${all[1].id}?scope=following`, "mgr")).body).toEqual({ deleted: 3 });
    expect((await inSeries()).map((v) => v.id)).toEqual([all[0].id]);
    expect((await db.select().from(visitSeries).where(eq(visitSeries.id, first.seriesId)))[0].stoppedAt).toBeTruthy();

    const items = (await bin("?kind=work_order")).items;
    expect(items).toHaveLength(1);
    expect(items[0].label).toMatch(/^Work order #\d+ and 2 later ones in its series: Ada Lee$/);
    expect((await restore(items[0].id)).status).toBe(200);
    expect((await inSeries()).map((v) => v.id)).toEqual(all.map((v) => v.id));
    expect((await db.select().from(visitSeries).where(eq(visitSeries.id, first.seriesId)))[0].stoppedAt).toBeNull();
  });

  it("to-dos go to the bin, one at a time or a series together", async () => {
    const todo = (await call("POST", "/todos", "mgr", { title: "Pick up fertilizer", date: today })).body;
    expect((await call("DELETE", `/todos/${todo.id}`, "mgr")).body).toEqual({ deleted: 1 });
    expect((await call("GET", `/todos/${todo.id}`, "owner")).status).toBe(404);
    const [one] = (await bin("?kind=todo")).items;
    expect(one).toMatchObject({ label: "To-do: Pick up fertilizer", deletedBy: "mgr Person", rows: expect.any(Number) });
    expect((await restore(one.id)).status).toBe(200);
    expect((await call("GET", `/todos/${todo.id}`, "owner")).body).toMatchObject({ id: todo.id, title: "Pick up fertilizer" });

    // A series with no end: deleting "this and later" tells it to make no more.
    const daily = (await call("POST", "/todos", "mgr", { title: "Restock the truck", date: today, rule: { freq: "monthly", end: "never" } })).body;
    const stopped = async () => (await db.select().from(todoSeries).where(eq(todoSeries.id, daily.seriesId)))[0].stoppedAt;
    expect(await stopped()).toBeNull();
    const n = (await call("DELETE", `/todos/${daily.id}?scope=following`, "mgr")).body.deleted as number;
    expect(n).toBeGreaterThan(2);
    expect(await stopped()).toBeTruthy();
    const [series] = (await bin("?kind=todo")).items;
    expect(series.label).toBe(`To-do: Restock the truck and ${n - 1} later ones in its series`);
    expect((await restore(series.id)).status).toBe(200);
    expect(await stopped()).toBeNull();
    expect((await call("GET", `/todos/${daily.id}`, "owner")).status).toBe(200);

    // From the dispatch board: each event is its own item.
    const wo = (await call("POST", "/visits", "mgr", order({ title: "Board one" }))).body;
    expect((await call("POST", "/dispatch/delete", "mgr", { keys: [`v:${wo.id}`, `t:${todo.id}`] })).body).toEqual({ deleted: 2, kept: 0, keptFinished: 0 });
    expect((await bin()).items.map((i) => i.kind).sort()).toEqual(["todo", "work_order"]);
    for (const i of (await bin()).items) expect((await restore(i.id)).status).toBe(200);
    expect(await visit(wo.id)).toBeTruthy();
    expect((await call("GET", `/todos/${todo.id}`, "owner")).status).toBe(200);
  });

  it("a deleted package goes to the bin with its services and comes back", async () => {
    const round = (name: string, from: number, to: number) => ({ name, serviceTypeId: ID.fert, startDate: plus(today, from), endDate: plus(today, to), minDays: 35 });
    const made = await call("POST", "/packages", "owner", { name: "Lawn Care Basic", description: "Weed control", rounds: [round("Spring", 10, 40), round("Summer", 60, 90)] });
    expect(made.status).toBe(200);
    const before = (await call("GET", "/packages", "owner")).body.find((p: any) => p.id === made.body.id);
    expect((await call("DELETE", `/packages/${made.body.id}`, "owner")).body).toEqual({ ok: true });
    expect((await call("GET", "/packages", "owner")).body.some((p: any) => p.id === made.body.id)).toBe(false);
    const [entry] = (await bin("?kind=package")).items;
    expect(entry).toMatchObject({ label: "Package: Lawn Care Basic", deletedBy: "Olive Owner" });
    expect(entry.rows).toBeGreaterThanOrEqual(3);
    expect((await restore(entry.id)).status).toBe(200);
    expect((await call("GET", "/packages", "owner")).body.find((p: any) => p.id === made.body.id)).toEqual(before);
  });
});

describe("the recycle bin: the owner deletes a customer or a property with its history", () => {
  const newCustomer = async (first: string, street: string) => {
    const id = (await call("POST", "/customers", "owner", { firstName: first, lastName: "Dupe", email: email(first.toLowerCase()), property: { street, city: "Norman", zip: "73069", lawnSqFt: 8000 } })).body.id as string;
    const full = (await call("GET", `/customers/${id}`, "owner")).body;
    return { id, number: full.number as number, prop: full.properties[0].id as string };
  };
  const wo = async (c: { id: string; prop: string }, title: string) => (await call("POST", "/visits", "owner", order({ title, customerId: c.id, propertyId: c.prop }))).body;

  it("lists what goes with a customer, deletes it all as one item, and puts it all back", async () => {
    const c = await newCustomer("Bea", "12 Twice St");
    const one = await wo(c, "Round one"), two = await wo(c, "Round two");
    await call("POST", `/visits/${one.id}/complete`, "owner", {});
    // An estimate and the work order made from it point at each other.
    const est = (await call("POST", "/estimates", "owner", { customerId: c.id, title: "Spring program", lines: [{ description: "Fertilizer", quantity: 1, unitPriceCents: 30000 }] })).body;
    await db.update(estimates).set({ visitId: two.id }).where(eq(estimates.id, est.id));
    await db.update(visits).set({ estimateId: est.id }).where(eq(visits.id, two.id));
    // A to-do about them stays, unlinked.
    const todo = (await call("POST", "/todos", "owner", { title: "Call Bea", date: today, customerId: c.id })).body;

    for (const who of ["admin", "mgr", "tech"]) {
      expect((await call("GET", `/customers/${c.id}/deletion`, who)).status).toBe(403);
      expect((await call("POST", `/customers/${c.id}/delete`, who, {})).status).toBe(403);
    }
    const preview = (await call("GET", `/customers/${c.id}/deletion`, "owner")).body;
    expect(preview.name).toBe(`Customer #${c.number}: Bea Dupe`);
    expect(preview.blockers).toEqual([]);
    expect(preview.goes).toEqual(expect.arrayContaining([{ what: "property", count: 1 }, { what: "work orders", count: 2 }, { what: "estimate", count: 1 }]));
    expect(preview.stays[0]).toMatch(/Texts, emails and calls/);

    expect((await call("POST", `/customers/${c.id}/delete`, "owner", {})).body).toMatchObject({ deleted: true });
    expect((await call("GET", `/customers/${c.id}`, "owner")).status).toBe(404);
    expect((await call("GET", `/properties/${c.prop}`, "owner")).status).toBe(404);
    expect(await visit(one.id)).toBeUndefined();
    expect((await call("GET", `/todos/${todo.id}`, "owner")).body.customerId ?? null).toBeNull();

    const [entry] = (await bin("?kind=customer")).items;
    expect(entry.label).toBe(`Customer #${c.number}: Bea Dupe`);
    expect(entry.detail).toMatch(/^With 1 property, 2 work orders, 1 estimate/);
    expect((await restore(entry.id)).status).toBe(200);
    const back = (await call("GET", `/customers/${c.id}`, "owner")).body;
    expect(back).toMatchObject({ id: c.id, number: c.number });
    expect(back.properties.map((p: any) => p.id)).toEqual([c.prop]);
    expect(await visit(one.id)).toMatchObject({ status: "completed", propertyId: c.prop });
    expect(await visit(two.id)).toMatchObject({ estimateId: est.id, propertyId: c.prop });
    expect((await db.select().from(estimates).where(eq(estimates.id, est.id)))[0].visitId).toBe(two.id);
    expect((await call("GET", `/todos/${todo.id}`, "owner")).body.customerId).toBe(c.id);
  });

  it("a customer with money on record can't be deleted", async () => {
    const c = await newCustomer("Cal", "14 Paid St");
    const inv = await call("POST", "/invoices", "owner", { customerId: c.id, propertyId: c.prop, lines: [{ description: "Fertilizer round", quantity: 1, unitPriceCents: 4500 }] });
    expect(inv.status).toBe(200);
    expect((await call("GET", `/customers/${c.id}/deletion`, "owner")).body.blockers).toEqual([{ what: "invoice", count: 1 }]);
    const r = await call("POST", `/customers/${c.id}/delete`, "owner", {});
    expect(r.status).toBe(409);
    expect(r.body.error).toBe("This customer has money on record (1 invoice) and can't be deleted. Use Make inactive instead, which keeps the history.");
    expect((await call("GET", `/customers/${c.id}`, "owner")).status).toBe(200);
    // The property it was billed at is held the same way.
    expect((await call("POST", `/properties/${c.prop}/delete`, "owner", {})).status).toBe(409);
  });

  it("a property goes with its work orders; its customer stays, and it all comes back", async () => {
    const c = await newCustomer("Dot", "16 Wrong Ave");
    const job = await wo(c, "At the wrong address");
    expect((await call("POST", `/properties/${c.prop}/delete`, "admin", {})).status).toBe(403);
    const preview = (await call("GET", `/properties/${c.prop}/deletion`, "owner")).body;
    expect(preview).toMatchObject({ name: "Property: 16 Wrong Ave, Norman", blockers: [] });
    expect(preview.goes).toEqual(expect.arrayContaining([{ what: "work order", count: 1 }]));
    expect(preview.stays[0]).toBe("1 customer on it stays, no longer at this address.");
    expect((await call("POST", `/properties/${c.prop}/delete`, "owner", {})).body).toMatchObject({ deleted: true });
    expect((await call("GET", `/properties/${c.prop}`, "owner")).status).toBe(404);
    expect(await visit(job.id)).toBeUndefined();
    expect((await call("GET", `/customers/${c.id}`, "owner")).body.properties).toEqual([]);
    const [entry] = (await bin("?kind=property")).items;
    expect(entry).toMatchObject({ label: "Property: 16 Wrong Ave, Norman" });
    expect((await restore(entry.id)).status).toBe(200);
    expect((await call("GET", `/customers/${c.id}`, "owner")).body.properties.map((p: any) => p.id)).toEqual([c.prop]);
    expect(await visit(job.id)).toMatchObject({ propertyId: c.prop });
  });

  it("an admin's delete of a lead goes to the bin too", async () => {
    const lead = (await call("POST", "/customers", "owner", { firstName: "Lee", lastName: "Lead", email: email("lead"), status: "lead" })).body;
    expect((await call("DELETE", `/customers/${lead.id}`, "admin")).body).toEqual({ ok: true });
    const [entry] = (await bin("?q=Lee%20Lead")).items;
    expect(entry).toMatchObject({ kind: "customer", deletedBy: "admin Person" });
    expect(entry.label).toMatch(/#\d+: Lee Lead$/);
    expect((await restore(entry.id)).status).toBe(200);
    expect((await call("GET", `/customers/${lead.id}`, "owner")).status).toBe(200);
  });
});

describe("the recycle bin: the owner deletes people and fleet records entered by mistake", () => {
  const preview = (kind: string, id: string, who = "owner") => call("GET", `/recycle-bin/deletion?kind=${kind}&id=${id}`, who);
  const del = (kind: string, id: string, who = "owner") => call("POST", "/recycle-bin/delete", who, { kind, id });
  const repairOrderThere = async (id: string) => (await db.execute(sql`select 1 from work_orders where id = ${id}`)).rows.length === 1;

  it("a vehicle goes with its inspections and repair orders, and comes back with them", async () => {
    const asset = (await call("POST", "/assets", "owner", { name: "Truck 7", type: "vehicle", odometer: 10000 })).body;
    const insp = (await call("POST", "/inspections", "tech", { assetId: asset.id, items: [{ item: "Brakes", ok: false, note: "Squealing" }, { item: "Lights", ok: true }] })).body;
    const wo = (await call("POST", "/work-orders", "owner", { assetId: asset.id, title: "Brake pads", priority: "medium" })).body;
    for (const who of ["admin", "mgr"]) {
      expect((await preview("asset", asset.id, who)).status).toBe(403);
      expect((await del("asset", asset.id, who)).status).toBe(403);
    }
    const p = (await preview("asset", asset.id)).body;
    expect(p.name).toBe("Fleet: Truck 7 (vehicle)");
    expect(p.blockers).toEqual([]);
    expect(p.goes).toEqual(expect.arrayContaining([{ what: "inspection", count: 1 }]));
    expect(p.goes.find((g: any) => /repair order/.test(g.what)).count).toBeGreaterThanOrEqual(1);
    // Looking changed nothing.
    expect((await call("GET", `/assets/${asset.id}`, "owner")).status).toBe(200);

    expect((await del("asset", asset.id)).body).toMatchObject({ deleted: true });
    expect((await call("GET", `/assets/${asset.id}`, "owner")).status).toBe(404);
    const [entry] = (await bin("?kind=asset")).items;
    expect(entry.label).toBe("Fleet: Truck 7 (vehicle)");
    expect(entry.detail).toMatch(/^With .*1 inspection/);
    expect((await restore(entry.id)).status).toBe(200);
    expect((await call("GET", `/assets/${asset.id}`, "owner")).body).toMatchObject({ id: asset.id, name: "Truck 7" });
    expect(await repairOrderThere(wo.id)).toBe(true);
    expect(insp.inspection?.id ?? insp.id).toBeTruthy();

    // A repair order on its own.
    expect((await preview("repair_order", wo.id)).body.name).toBe(`Repair order #${wo.number}: Brake pads`);
    expect((await del("repair_order", wo.id)).body).toMatchObject({ deleted: true });
    expect(await repairOrderThere(wo.id)).toBe(false);
    const [one] = (await bin("?kind=repair_order")).items;
    expect((await restore(one.id)).status).toBe(200);
    expect(await repairOrderThere(wo.id)).toBe(true);
  });

  it("an employee entered by mistake can go; one with pay history, the owner, and yourself can't", async () => {
    const made = (await call("POST", "/employees", "owner", { firstName: "Typo", lastName: "Person", email: email("typo"), password: "password123", role: "employee" })).body;
    expect((await preview("employee", made.id)).body).toMatchObject({ name: "Employee: Typo Person", blockers: [] });
    expect((await del("employee", made.id)).body).toMatchObject({ deleted: true });
    expect((await call("GET", `/employees/${made.id}`, "owner")).status).toBe(404);
    const [entry] = (await bin("?kind=employee")).items;
    expect(entry.label).toBe("Employee: Typo Person");
    expect((await restore(entry.id)).status).toBe(200);
    expect((await call("GET", `/employees/${made.id}`, "owner")).body).toMatchObject({ id: made.id, firstName: "Typo" });

    // One who has clocked in: their pay history holds them.
    const punched = await call("POST", "/time/entries", "owner", { employeeId: made.id, clockIn: new Date(Date.now() - 7_200_000).toISOString(), clockOut: new Date(Date.now() - 3_600_000).toISOString() });
    expect(punched.status).toBe(200);
    expect((await preview("employee", made.id)).body.blockers).toEqual([{ what: "clock punch", count: 1 }]);
    const held = await del("employee", made.id);
    expect(held.status).toBe(409);
    expect(held.body.error).toMatch(/history on record \(1 clock punch\) and can't be deleted\. Delete those first/);
    // The owner, and yourself.
    const me = (await call("GET", "/auth/me", "owner")).body.user.id;
    expect((await preview("employee", me)).body.blockers).toEqual([{ what: "The owner can't be deleted", count: 0 }]);
    expect((await del("employee", me)).status).toBe(400);
    expect((await del("nonsense", made.id)).status).toBe(400);
    expect((await del("employee", "not-an-id")).status).toBe(404);
  });

  it("an applicant and an inspection go to the bin the same way", async () => {
    const companyId = (await visit(ID.wo)).companyId;
    const [job] = await db.insert(jobs).values({ companyId, title: "Spray technician" }).returning();
    const [app1] = await db.insert(applicants).values({ companyId, jobId: job.id, firstName: "Abe", lastName: "Applied", email: email("abe") }).returning();
    expect((await del("applicant", app1.id)).body).toMatchObject({ deleted: true });
    expect(await db.select().from(applicants).where(eq(applicants.id, app1.id))).toEqual([]);
    const [entry] = (await bin("?kind=applicant")).items;
    expect(entry.label).toBe("Applicant: Abe Applied");
    expect((await restore(entry.id)).status).toBe(200);
    expect(await db.select().from(applicants).where(eq(applicants.id, app1.id))).toHaveLength(1);

    const asset = (await call("POST", "/assets", "owner", { name: "Mower 2", type: "small_equipment" })).body;
    const made = (await call("POST", "/inspections", "tech", { assetId: asset.id, items: [{ item: "Blades", ok: true }] })).body;
    const inspId = made.inspection?.id ?? made.id;
    expect((await preview("inspection", inspId)).body.name).toMatch(/^Inspection of Mower 2, \w{3} \d{1,2}, \d{4} \(passed\)$/);
    expect((await del("inspection", inspId)).body).toMatchObject({ deleted: true });
    const binned = (await bin("?kind=inspection")).items;
    expect(binned).toHaveLength(1);
    expect(binned[0].label).toMatch(/^Inspection of Mower 2, .* \(passed\)$/);
    // Put back, it is on the Inspections list again.
    expect((await restore(binned[0].id)).status).toBe(200);
    expect((await call("GET", "/inspections", "owner")).body.some((r: any) => r.inspection.id === inspId)).toBe(true);
  });
});

