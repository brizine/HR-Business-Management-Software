/**
 * Leads: a new lead is entered with their property in one go (the estimate form does it without leaving the
 * estimate), and a lead who accepts an estimate becomes a customer, tagged "New customer". Someone who was already
 * a customer is left as they are, and a lead who declines stays a lead.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { FastifyInstance } from "fastify";
import { and, eq } from "drizzle-orm";
import { buildApp } from "../src/app";
import { db, pool } from "../src/db";
import { crmTags, tagEvents } from "../src/db/schema";
import { setEmailTransport, type EmailMessage } from "../src/lib/channels";
import { flushNotifications, setPushTransport } from "../src/lib/notify";

let app: FastifyInstance;
const suffix = Date.now();
const email = (n: string) => `${n}-${suffix}@lead.test`;
const T: Record<string, string> = {};
let companyId = "";
const sent: EmailMessage[] = [];

async function call(method: string, url: string, who: string | null, payload?: unknown) {
  const res = await app.inject({ method: method as never, url, payload: payload as never, headers: who ? { authorization: `Bearer ${T[who]}` } : {} });
  let body: any = null;
  try { body = res.json(); } catch { body = null; }
  return { status: res.statusCode, body };
}
const tokenOf = (link: string) => link.split("/estimate/")[1];
const lead = async (first: string, more: object = {}) => {
  const r = await call("POST", "/customers", "office", { status: "lead", firstName: first, lastName: "Lead", phone: "(405) 555-0142", email: email(first.toLowerCase()), source: "Yard sign", property: { street: `${first.length} Pine St`, city: "Norman", state: "OK", zip: "73069" }, ...more });
  expect(r.status, JSON.stringify(r.body)).toBe(200);
  return r.body as { id: string; name: string; propertyId: string; status: string };
};
const estimateFor = async (c: { id: string; propertyId?: string | null }) =>
  (await call("POST", "/estimates", "office", { customerId: c.id, propertyId: c.propertyId ?? null, lines: [{ description: "Fertilizer round", quantity: 1, unitPriceCents: 5000 }] })).body as { id: string; number: number };
const newCustomerTag = async () => (await db.select().from(crmTags).where(and(eq(crmTags.companyId, companyId), eq(crmTags.name, "New customer"))))[0];

beforeAll(async () => {
  setPushTransport({ send: async (m) => m.map(() => ({ status: "ok" as const, id: "x" })) });
  setEmailTransport({ send: async (m) => { sent.push(m); } });
  app = await buildApp({ logger: false });
  const s = (await app.inject({ method: "POST", url: "/auth/signup", payload: { companyName: "Lead Co", firstName: "Lee", lastName: "Owner", email: email("owner"), password: "password123" } })).json();
  T.owner = s.token; companyId = s.company.id;
  await call("PUT", "/auth/policy", "owner", { twoFactorRequiredFor: "none" });
  await call("PUT", "/company", "owner", { name: "Lead Co", addressLine1: "1 Main", city: "Norman", state: "OK", zip: "73069", phone: "(405) 555-0100", email: "office@lead.test", timezone: "America/Chicago" });
  await call("POST", "/employees", "owner", { firstName: "Olive", lastName: "Office", email: email("office"), password: "password123", role: "manager" });
  T.office = (await app.inject({ method: "POST", url: "/auth/login", payload: { email: email("office"), password: "password123" } })).json().token;
});

afterAll(async () => {
  setEmailTransport(null);
  await app.close();
  await flushNotifications();
  await pool.end();
});

describe("a new lead", () => {
  it("is made with their property in one go, as its bill-to, and can be picked for an estimate", async () => {
    const l = await lead("Nora");
    expect(l).toMatchObject({ status: "lead", name: "Nora Lead", propertyId: expect.any(String) });
    const c = (await call("GET", `/customers/${l.id}`, "office")).body;
    expect(c).toMatchObject({ status: "lead", source: "Yard sign", tagIds: [] });
    expect(c.properties).toMatchObject([{ id: l.propertyId, street: "4 Pine St", role: "bill_to" }]);
    // A customer added without a property says so.
    expect((await call("POST", "/customers", "office", { firstName: "No", lastName: "Address", email: email("noaddr") })).body.propertyId).toBeNull();
    // A lead needs a way to be reached.
    expect((await call("POST", "/customers", "office", { status: "lead", firstName: "Nobody", lastName: "Reachable", property: { street: "9 Pine St" } })).status).toBe(400);
    const e = await estimateFor(l);
    expect((await call("GET", `/estimates/${e.id}`, "office")).body).toMatchObject({ customer: { id: l.id }, propertyId: l.propertyId, status: "draft" });
  });
});

describe("a lead who accepts an estimate", () => {
  it("online: becomes a customer, tagged New customer, and the office is told", async () => {
    const l = await lead("Olga");
    const e = await estimateFor(l);
    const s = await call("POST", `/estimates/${e.id}/send`, "office", {});
    expect(s.status, JSON.stringify(s.body)).toBe(200);
    // Sending it changes nothing: still a lead.
    expect((await call("GET", `/customers/${l.id}`, "office")).body.status).toBe("lead");
    const ok = await call("POST", `/public/estimates/${tokenOf(s.body.link)}/respond`, null, { action: "accept", name: "Olga Lead" });
    expect(ok.status, JSON.stringify(ok.body)).toBe(200);
    const tag = await newCustomerTag();
    expect(tag).toMatchObject({ color: "green", archived: false });
    expect((await call("GET", `/customers/${l.id}`, "office")).body).toMatchObject({ status: "active", tagIds: [tag.id] });
    expect(await db.select().from(tagEvents).where(and(eq(tagEvents.customerId, l.id), eq(tagEvents.tagId, tag.id)))).toMatchObject([{ action: "add", source: "accepted estimate", byId: null }]);
    await flushNotifications();
    const notes = (await call("GET", "/notifications", "office")).body;
    const first = (notes.items ?? notes)[0];
    expect(first.title).toMatch(/Olga Lead accepted/);
    expect(first.body).toMatch(/They were a lead: they're a customer now, tagged New customer\./);
  });

  it("recorded by the office: the same, and the answer says so", async () => {
    const l = await lead("Pia");
    const e = await estimateFor(l);
    const r = await call("POST", `/estimates/${e.id}/respond`, "office", { action: "accept" });
    expect(r.body).toMatchObject({ status: "accepted", becameCustomer: true });
    const tag = await newCustomerTag();
    expect((await call("GET", `/customers/${l.id}`, "office")).body).toMatchObject({ status: "active", tagIds: [tag.id] });
    expect(await db.select().from(tagEvents).where(and(eq(tagEvents.customerId, l.id), eq(tagEvents.tagId, tag.id)))).toMatchObject([{ action: "add", source: "accepted estimate", byId: expect.any(String) }]);
  });

  it("a lead who declines stays a lead; a customer who accepts isn't tagged", async () => {
    const l = await lead("Quin");
    const e = await estimateFor(l);
    expect((await call("POST", `/estimates/${e.id}/respond`, "office", { action: "decline" })).body).toMatchObject({ status: "declined", becameCustomer: false });
    expect((await call("GET", `/customers/${l.id}`, "office")).body).toMatchObject({ status: "lead", tagIds: [] });
    const c = (await call("POST", "/customers", "office", { firstName: "Rae", lastName: "Regular", email: email("rae") })).body;
    const e2 = await estimateFor(c);
    expect((await call("POST", `/estimates/${e2.id}/respond`, "office", { action: "accept" })).body).toMatchObject({ status: "accepted", becameCustomer: false });
    expect((await call("GET", `/customers/${c.id}`, "office")).body).toMatchObject({ status: "active", tagIds: [] });
  });

  it("with the New customer tag archived, they still become a customer, without the tag", async () => {
    const tag = await newCustomerTag();
    await db.update(crmTags).set({ archived: true }).where(eq(crmTags.id, tag.id));
    const l = await lead("Sam");
    const e = await estimateFor(l);
    expect((await call("POST", `/estimates/${e.id}/respond`, "office", { action: "accept" })).body.becameCustomer).toBe(true);
    expect((await call("GET", `/customers/${l.id}`, "office")).body).toMatchObject({ status: "active", tagIds: [] });
  });
});
