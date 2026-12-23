/** The recycle bin, stage 2: work orders, to-dos and packages go there and come back; a finished work order is the owner's to delete. */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { FastifyInstance } from "fastify";
import { eq } from "drizzle-orm";
import { buildApp } from "../src/app";
import { db, pool } from "../src/db";
import { todoSeries, visitLines, visitSeries, visits } from "../src/db/schema";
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
