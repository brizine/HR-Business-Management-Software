/**
 * The owner's switch for deleting (Settings → Recycle Bin). Off, as it starts, nothing that is the owner's alone to
 * delete can be deleted, nor anything in the bin deleted for good; the everyday removes staff make are untouched.
 * On, it turns itself off after an hour, at midnight, or not until the owner does.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { FastifyInstance } from "fastify";
import { buildApp } from "../src/app";
import { pool } from "../src/db";
import { setEmailTransport } from "../src/lib/channels";
import { setDeleting } from "../src/lib/deleting";
import { flushNotifications, setPushTransport } from "../src/lib/notify";

let app: FastifyInstance;
const suffix = Date.now();
const email = (n: string) => `${n}-${suffix}@delswitch.test`;
const T: Record<string, string> = {};
const ID: Record<string, string> = {};
let companyId = "";
let today = "";

async function call(method: string, url: string, who: string, payload?: unknown) {
  const res = await app.inject({ method: method as never, url, payload: payload as never, headers: { authorization: `Bearer ${T[who]}` } });
  let body: any = null;
  try { body = res.json(); } catch { body = res.rawPayload; }
  return { status: res.statusCode, body };
}
const OFF = /Deleting is switched off\. Turn it on under Settings → Recycle Bin/;
const sw = (on: boolean, autoOff?: string) => call("PUT", "/recycle-bin/deleting", "owner", { on, ...(autoOff ? { autoOff } : {}) });
const order = (extra: Record<string, unknown> = {}) => ({ title: "Fertilizer round", customerId: ID.cust, propertyId: ID.prop, scheduling: "single", date: today, lines: [{ serviceTypeId: ID.fert, description: "Fertilizer", quantity: 1, unitPriceCents: 5000 }], ...extra });
const finished = async () => {
  const wo = (await call("POST", "/visits", "mgr", order())).body;
  await pool.query("update visits set status = 'completed', completed_at = now() where id = $1", [wo.id]);
  return wo.id as string;
};

beforeAll(async () => {
  setPushTransport({ send: async (m) => m.map(() => ({ status: "ok" as const, id: "x" })) });
  setEmailTransport({ send: async () => {} });
  app = await buildApp({ logger: false });
  const s = (await app.inject({ method: "POST", url: "/auth/signup", payload: { companyName: "Switch Co", firstName: "Olive", lastName: "Owner", email: email("owner"), password: "password123" } })).json();
  T.owner = s.token; companyId = s.company.id;
  await call("PUT", "/auth/policy", "owner", { twoFactorRequiredFor: "none" });
  await call("PUT", "/company", "owner", { name: "Switch Co", addressLine1: "1 Main", city: "Norman", state: "OK", zip: "73069", email: "office@delswitch.test", timezone: "America/Chicago" });
  for (const [who, role] of [["admin", "admin"], ["mgr", "manager"]]) {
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

describe("the owner's switch for deleting", () => {
  it("starts off, and only the owner sees or changes it", async () => {
    expect((await call("GET", "/recycle-bin/deleting", "owner")).body).toEqual({ on: false, offAt: null, autoOff: "hour", by: null, since: null });
    for (const who of ["admin", "mgr"]) {
      expect((await call("GET", "/recycle-bin/deleting", who)).status).toBe(403);
      expect((await call("PUT", "/recycle-bin/deleting", who, { on: true })).status).toBe(403);
    }
    expect((await call("GET", "/auth/me", "owner")).body.company).toMatchObject({ deletingOn: false, deletingOffAt: null });
  });

  it("off: what is the owner's alone to delete is refused, with where to turn it on", async () => {
    ID.done = await finished();
    const refused = await call("DELETE", `/visits/${ID.done}`, "owner");
    expect(refused.status).toBe(403);
    expect(refused.body.error ?? refused.body.message).toMatch(OFF);
    // Someone who isn't the owner is told it's the owner's, as before.
    expect((await call("DELETE", `/visits/${ID.done}`, "mgr")).body.error).toMatch(/Only the owner can delete a finished work order/);
    for (const [method, url, body] of [
      ["POST", `/customers/${ID.cust}/delete`, {}], ["POST", `/properties/${ID.prop}/delete`, {}],
      ["POST", "/recycle-bin/delete", { kind: "employee", id: ID.mgr }], ["POST", "/recycle-bin/purge", { all: true }],
      ["POST", "/dispatch/delete", { keys: [`v:${ID.done}`] }],
    ] as const) {
      const r = await call(method, url, "owner", body);
      if (url === "/dispatch/delete") { expect(r.body, url).toMatchObject({ deleted: 0, keptFinished: 1 }); continue; }
      expect(r.status, url).toBe(403);
      expect(r.body.error ?? r.body.message, url).toMatch(OFF);
    }
    expect((await call("GET", `/visits/${ID.done}`, "owner")).status).toBe(200);
    expect((await call("GET", `/customers/${ID.cust}`, "owner")).status).toBe(200);
  });

  it("off: the everyday removes carry on, and go to the bin as before", async () => {
    const open = (await call("POST", "/visits", "mgr", order())).body;
    expect((await call("DELETE", `/visits/${open.id}`, "mgr")).body).toEqual({ deleted: 1 });
    const todo = (await call("POST", "/todos", "mgr", { title: "Call the supplier", date: today })).body;
    expect((await call("DELETE", `/todos/${todo.id}`, "mgr")).status).toBe(200);
    const mine = (await call("POST", "/visits", "owner", order())).body;
    expect((await call("DELETE", `/visits/${mine.id}`, "owner")).body).toEqual({ deleted: 1 });
    // The bin can be read and things put back while deleting is off: only deleting for good needs it on.
    const bin = (await call("GET", "/recycle-bin", "owner")).body;
    expect(bin.total).toBe(3);
    expect((await call("POST", `/recycle-bin/${bin.items[0].id}/restore`, "owner", {})).status).toBe(200);
  });

  it("on: for an hour unless told otherwise, and then the owner's deletes work", async () => {
    const before = Date.now();
    const on = (await sw(true)).body;
    expect(on).toMatchObject({ on: true, autoOff: "hour", by: "Olive Owner" });
    expect(new Date(on.offAt).getTime() - before).toBeGreaterThan(59 * 60_000);
    expect(new Date(on.offAt).getTime() - before).toBeLessThan(61 * 60_000);
    expect((await call("GET", "/auth/me", "owner")).body.company).toMatchObject({ deletingOn: true });
    expect((await call("DELETE", `/visits/${ID.done}`, "owner")).body).toEqual({ deleted: 1 });
    // It is still the owner's alone: on doesn't open it to anyone else.
    const another = await finished();
    expect((await call("DELETE", `/visits/${another}`, "admin")).status).toBe(403);
    expect((await call("DELETE", `/visits/${another}`, "mgr")).status).toBe(403);
    ID.another = another;
  });

  it("turns itself off when its time has passed", async () => {
    await pool.query("update companies set deleting_off_at = now() - interval '1 minute' where id = $1", [companyId]);
    expect((await call("GET", "/recycle-bin/deleting", "owner")).body).toMatchObject({ on: false, offAt: null, by: null });
    const refused = await call("DELETE", `/visits/${ID.another}`, "owner");
    expect(refused.body.error ?? refused.body.message).toMatch(OFF);
  });

  it("can be left on until midnight, or until the owner turns it off; the choice is remembered", async () => {
    const night = (await sw(true, "midnight")).body;
    expect(night).toMatchObject({ on: true, autoOff: "midnight" });
    // Midnight where the company is: the start of a day in Oklahoma (5 or 6 AM UTC), within the next 24 hours.
    const off = new Date(night.offAt);
    expect(new Intl.DateTimeFormat("en-US", { timeZone: "America/Chicago", hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).format(off)).toBe("00:00");
    expect(off.getTime() - Date.now()).toBeGreaterThan(0);
    expect(off.getTime() - Date.now()).toBeLessThanOrEqual(24 * 3_600_000 + 1000);

    expect((await sw(false)).body).toMatchObject({ on: false, autoOff: "midnight" });
    expect((await sw(true)).body).toMatchObject({ on: true, autoOff: "midnight" });
    const stays = (await sw(true, "never")).body;
    expect(stays).toMatchObject({ on: true, autoOff: "never", offAt: null });
    // A day later it is still on.
    expect((await import("../src/lib/deleting")).deletingOn(companyId, new Date(Date.now() + 26 * 3_600_000))).resolves.toBe(true);
    expect((await call("PUT", "/recycle-bin/deleting", "owner", { on: true, autoOff: "weekly" })).status).toBe(400);
  });

  it("deleting for good in the bin follows the switch too", async () => {
    await sw(false);
    const bin = (await call("GET", "/recycle-bin", "owner")).body;
    expect(bin.total).toBeGreaterThan(0);
    expect((await call("POST", "/recycle-bin/purge", "owner", { ids: [bin.items[0].id] })).status).toBe(403);
    await setDeleting(companyId, ID.mgr, true, "hour");
    expect((await call("POST", "/recycle-bin/purge", "mgr", { ids: [bin.items[0].id] })).status).toBe(403);
    expect((await call("POST", "/recycle-bin/purge", "owner", { ids: [bin.items[0].id] })).body).toEqual({ deleted: 1 });
  });

  it("the screens are told whether Delete can be shown", async () => {
    await sw(true, "hour");
    expect((await call("GET", "/pay-periods", "owner")).body.canDelete).toBe(true);
    expect((await call("GET", "/pay-periods", "admin")).body.canDelete).toBe(false);
    await sw(false);
    expect((await call("GET", "/pay-periods", "owner")).body.canDelete).toBe(false);
  });
});
