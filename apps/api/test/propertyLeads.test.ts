/**
 * Properties are Active (being serviced), Lead (not serviced yet) or Inactive, like customers. A lead's properties are
 * Leads; they become Active when the lead becomes a customer, when an estimate there is accepted or when work is
 * booked there. The office can set Active or Lead by hand; a property with work booked can't be made a Lead.
 */
import { readFileSync } from "node:fs";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { FastifyInstance } from "fastify";
import { eq } from "drizzle-orm";
import { buildApp } from "../src/app";
import { db, pool } from "../src/db";
import { properties } from "../src/db/schema";
import { flushNotifications, setPushTransport } from "../src/lib/notify";
import { setEmailTransport } from "../src/lib/channels";

let app: FastifyInstance;
const suffix = Date.now();
const email = (n: string) => `${n}-${suffix}@propleads.test`;
const T: Record<string, string> = {};

async function call(method: string, url: string, payload?: unknown) {
  const res = await app.inject({ method: method as never, url, payload: payload as never, headers: { authorization: `Bearer ${T.office}` } });
  let body: any = null;
  try { body = res.json(); } catch { body = null; }
  return { status: res.statusCode, body };
}
let n = 0;
const person = async (status: "lead" | "active") => {
  n++;
  const r = await call("POST", "/customers", { status, firstName: `P${n}`, lastName: "Person", phone: "(405) 555-0142", email: email(`p${n}`), property: { street: `${n} Pine St`, city: "Norman", state: "OK", zip: "73069" } });
  expect(r.status, JSON.stringify(r.body)).toBe(200);
  return r.body as { id: string; propertyId: string };
};
const statusOf = async (propertyId: string) => (await call("GET", `/properties/${propertyId}`)).body.status as string;
const listed = async (status: string) => ((await call("GET", `/properties?status=${status}&limit=200`)).body.rows as any[]).map((r) => r.id);
const workOrder = (c: { id: string; propertyId: string }) =>
  call("POST", "/visits", { title: "Round 1", customerId: c.id, propertyId: c.propertyId, date: "2027-04-01", lines: [{ description: "Fertilizer", quantity: 1, unitPriceCents: 5000 }] });

beforeAll(async () => {
  setPushTransport({ send: async (m) => m.map(() => ({ status: "ok" as const, id: "x" })) });
  setEmailTransport({ send: async () => {} });
  app = await buildApp({ logger: false });
  T.owner = (await app.inject({ method: "POST", url: "/auth/signup", payload: { companyName: "Lead Props Co", firstName: "Lee", lastName: "Owner", email: email("owner"), password: "password123" } })).json().token;
  await app.inject({ method: "PUT", url: "/auth/policy", payload: { twoFactorRequiredFor: "none" }, headers: { authorization: `Bearer ${T.owner}` } });
  await app.inject({ method: "POST", url: "/employees", payload: { firstName: "Olive", lastName: "Office", email: email("office"), password: "password123", role: "manager" }, headers: { authorization: `Bearer ${T.owner}` } });
  T.office = (await app.inject({ method: "POST", url: "/auth/login", payload: { email: email("office"), password: "password123" } })).json().token;
});

afterAll(async () => {
  setEmailTransport(null);
  await app.close();
  await flushNotifications();
  await pool.end();
});

describe("property status: Active, Lead or Inactive", () => {
  it("a lead's property is a Lead; a customer's is Active; the list filters by each", async () => {
    const lead = await person("lead");
    const cust = await person("active");
    expect(await statusOf(lead.propertyId)).toBe("lead");
    expect(await statusOf(cust.propertyId)).toBe("active");
    expect(await listed("lead")).toContain(lead.propertyId);
    expect(await listed("lead")).not.toContain(cust.propertyId);
    expect(await listed("active")).toContain(cust.propertyId);
    expect(await listed("active")).not.toContain(lead.propertyId);
    expect(await listed("all")).toEqual(expect.arrayContaining([lead.propertyId, cust.propertyId]));
    // On the customer's page too.
    expect((await call("GET", `/customers/${lead.id}`)).body.properties).toMatchObject([{ id: lead.propertyId, status: "lead" }]);
  });

  it("follows the customer: a lead made a customer makes its properties Active, and back", async () => {
    const lead = await person("lead");
    expect((await call("POST", "/customers/bulk", { ids: [lead.id], status: "active" })).status).toBe(200);
    expect(await statusOf(lead.propertyId)).toBe("active");
    expect((await call("POST", "/customers/bulk", { ids: [lead.id], status: "lead" })).status).toBe(200);
    expect(await statusOf(lead.propertyId)).toBe("lead");
  });

  it("an accepted estimate makes the lead a customer and the property Active", async () => {
    const lead = await person("lead");
    const e = (await call("POST", "/estimates", { customerId: lead.id, propertyId: lead.propertyId, lines: [{ description: "Fertilizer round", quantity: 1, unitPriceCents: 5000 }] })).body;
    const r = await call("POST", `/estimates/${e.id}/respond`, { action: "accept" });
    expect(r.body).toMatchObject({ status: "accepted", becameCustomer: true });
    expect(await statusOf(lead.propertyId)).toBe("active");
  });

  it("an existing customer's second address, marked a Lead, becomes Active once its estimate is accepted", async () => {
    const cust = await person("active");
    const second = (await call("POST", "/properties", { street: "77 Second St", city: "Norman", state: "OK", zip: "73069", billToCustomerId: cust.id })).body;
    expect(second.id).toBeTruthy();
    expect((await call("POST", `/properties/${second.id}/status`, { status: "lead" })).body).toEqual({ ok: true, status: "lead" });
    expect(await statusOf(second.id)).toBe("lead");
    const e = (await call("POST", "/estimates", { customerId: cust.id, propertyId: second.id, lines: [{ description: "Aeration", quantity: 1, unitPriceCents: 9500 }] })).body;
    expect((await call("POST", `/estimates/${e.id}/respond`, { action: "accept" })).body).toMatchObject({ status: "accepted", becameCustomer: false });
    expect(await statusOf(second.id)).toBe("active");
  });

  it("booking work at a Lead property makes it Active, and then it can't be made a Lead", async () => {
    const lead = await person("lead");
    const wo = await workOrder(lead);
    expect(wo.status, JSON.stringify(wo.body)).toBe(200);
    expect(await statusOf(lead.propertyId)).toBe("active");
    const r = await call("POST", `/properties/${lead.propertyId}/status`, { status: "lead" });
    expect(r.status).toBe(400);
    expect(r.body.error).toMatch(/a work order booked, so it's being serviced/);
    // Its customer marked a lead again: a property with work booked stays Active.
    await call("POST", "/customers/bulk", { ids: [lead.id], status: "lead" });
    expect(await statusOf(lead.propertyId)).toBe("active");
    // Made Active by hand works whatever the bill-to is.
    const other = await person("lead");
    expect((await call("POST", `/properties/${other.propertyId}/status`, { status: "active" })).body).toEqual({ ok: true, status: "active" });
    expect(await statusOf(other.propertyId)).toBe("active");
  });

  it("inactive is its own step: a Lead property made inactive comes back as a Lead", async () => {
    const lead = await person("lead");
    const reasons = (await call("GET", "/crm/cancel-reasons")).body;
    const reason = reasons.find((x: any) => !x.commentRequired);
    const c = await call("POST", `/properties/${lead.propertyId}/cancel`, { reasonId: reason.id });
    expect(c.status, JSON.stringify(c.body)).toBe(200);
    expect(await statusOf(lead.propertyId)).toBe("cancelled");
    expect((await call("POST", `/properties/${lead.propertyId}/status`, { status: "active" })).status).toBe(400);
    expect((await call("POST", `/properties/${lead.propertyId}/reactivate`)).status).toBe(200);
    expect(await statusOf(lead.propertyId)).toBe("lead");
    // Cancelling the lead takes their Lead properties with them.
    const r = await call("POST", `/customers/${lead.id}/cancel`, { reasonId: reason.id });
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    expect(await statusOf(lead.propertyId)).toBe("cancelled");
  });

  it("the migration marks existing properties of leads, with no work open, as Leads", async () => {
    const lead = await person("lead");
    const busy = await person("lead");
    await workOrder(busy);
    const cust = await person("active");
    // As things were before: every property not cancelled was "active".
    for (const id of [lead.propertyId, busy.propertyId, cust.propertyId]) await db.update(properties).set({ status: "active" }).where(eq(properties.id, id));
    await pool.query(readFileSync(new URL("../drizzle/0213_property_leads.sql", import.meta.url), "utf8"));
    expect(await statusOf(lead.propertyId)).toBe("lead");
    expect(await statusOf(busy.propertyId)).toBe("active");
    expect(await statusOf(cust.propertyId)).toBe("active");
  });
});
