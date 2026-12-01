/**
 * The open API's changes beyond adding and tagging customers: notes, properties, work orders (priced from the price
 * list, scheduled, tech notes), draft invoices (with lines, or from finished work) and sending an invoice. Each runs
 * the same code as the app (and as Claude's changes), as the key's person, within the key's scopes, and is logged.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { FastifyInstance } from "fastify";
import { eq } from "drizzle-orm";
import { buildApp } from "../src/app";
import { db, pool } from "../src/db";
import { invoices, properties } from "../src/db/schema";
import { setEmailTransport, type EmailMessage } from "../src/lib/channels";
import { flushNotifications, setPushTransport } from "../src/lib/notify";

let app: FastifyInstance;
const suffix = Date.now();
const email = (n: string) => `${n}-${suffix}@apiwrites.test`;
const T: Record<string, string> = {};
const K: Record<string, string> = {};
const ID: Record<string, string> = {};
const mails: EmailMessage[] = [];

async function call(method: string, url: string, who: string | null, payload?: unknown) {
  const res = await app.inject({ method: method as never, url, payload: payload as never, headers: who ? { authorization: `Bearer ${T[who] ?? who}` } : {} });
  let body: any = null;
  try { body = res.json(); } catch { body = res.body; }
  return { status: res.statusCode, body };
}
const api = (method: string, path: string, key: string, payload?: unknown) => call(method, `/v1${path}`, key, payload);

beforeAll(async () => {
  setPushTransport({ send: async (m) => m.map(() => ({ status: "ok" as const, id: "x" })) });
  setEmailTransport({ send: async (m) => { mails.push(m); } });
  app = await buildApp({ logger: false });
  T.owner = (await app.inject({ method: "POST", url: "/auth/signup", payload: { companyName: "Writes Co", firstName: "Wes", lastName: "Owner", email: email("owner"), password: "password123" } })).json().token;
  await call("PUT", "/auth/policy", "owner", { twoFactorRequiredFor: "none" });
  await call("PUT", "/company", "owner", { name: "Writes Co", addressLine1: "1 Main", city: "Norman", state: "OK", zip: "73069", email: "office@writes.test", phone: "(405) 555-0100", timezone: "America/Chicago" });
  ID.ada = (await call("POST", "/employees", "owner", { firstName: "Ada", lastName: "Admin", email: email("ada"), password: "password123", role: "admin" })).body.id;
  T.ada = (await app.inject({ method: "POST", url: "/auth/login", payload: { email: email("ada"), password: "password123" } })).json().token;
  ID.tess = (await call("POST", "/employees", "owner", { firstName: "Tess", lastName: "Tech", email: email("tess"), password: "password123", role: "employee" })).body.id;
  await call("POST", "/service-types", "owner", { name: "Fertilizer", pricing: "per_thousand", priceCents: 500, minimumCents: 3000, incomeAccountCode: "4000" });
  ID.jo = (await call("POST", "/customers", "owner", { firstName: "Jo", lastName: "Lane", email: email("jo"), delivery: ["email"], property: { street: "4 Oak St", city: "Norman", zip: "73069" } })).body.id;
  K.all = (await call("POST", "/developer/keys", "ada", { name: "Zapier", scopes: ["customers:read", "customers:write", "work_orders:read", "work_orders:write", "billing:read", "billing:write", "billing:send"] })).body.key;
  K.readOnly = (await call("POST", "/developer/keys", "ada", { name: "Reports", scopes: ["customers:read", "work_orders:read", "billing:read", "billing:write"] })).body.key;
});

afterAll(async () => { setEmailTransport(null); await app.close(); await flushNotifications(); await pool.end(); });

describe("the open API: changes", () => {
  it("notes on a customer and a property, signed with the key's person and name", async () => {
    const n = await api("POST", `/customers/${ID.jo}/notes`, K.all, { note: "Asked about spring aeration" });
    expect(n.status).toBe(201);
    expect(n.body.note).toMatch(/\(Ada Admin via API key "Zapier"\): Asked about spring aeration$/);
    expect((await call("GET", `/customers/${ID.jo}`, "owner")).body.notes).toContain('via API key "Zapier"');
    const p = await api("POST", "/properties", K.all, { customerId: ID.jo, street: "9 Elm St", city: "Norman", zip: "73069", lawnSqFt: 8000, gateCode: "2468" });
    expect(p.status).toBe(201);
    expect(p.body).toMatchObject({ address: "9 Elm St, Norman, OK 73069", lawnSqFt: 8000, gateCode: "2468", people: [expect.objectContaining({ customerId: ID.jo, role: "bill_to" })] });
    ID.elm = p.body.id;
    const pn = await api("POST", `/properties/${ID.elm}/notes`, K.all, { note: "New gate code 2468" });
    expect(pn.body).toMatchObject({ propertyId: ID.elm, note: expect.stringMatching(/New gate code 2468$/) });
    // Without customers:write: refused; with a bad body: said why.
    expect((await api("POST", `/customers/${ID.jo}/notes`, K.readOnly, { note: "x" })).status).toBe(403);
    expect((await api("POST", `/customers/${ID.jo}/notes`, K.all, {})).status).toBe(400);
  });

  it("work orders priced from the price list for the lawn, on the waiting list, scheduled, with a tech note", async () => {
    // Two properties now: it asks which.
    const which = await api("POST", "/work-orders", K.all, { customerId: ID.jo, services: [{ service: "Fertilizer" }] });
    expect(which.status).toBe(400);
    expect(which.body.error).toMatch(/has 2 properties; say which \(propertyId\)/);
    const wo = await api("POST", "/work-orders", K.all, { customerId: ID.jo, propertyId: ID.elm, services: [{ service: "Fertilizer" }] });
    expect(wo.status).toBe(201);
    // $5 per 1,000 sq ft × 8,000 = $40, on the waiting list.
    expect(wo.body).toMatchObject({ title: "Fertilizer", status: "open", date: null, totalCents: 4000, propertyId: ID.elm });
    ID.wo = wo.body.id;
    const s = await api("POST", `/work-orders/${ID.wo}/schedule`, K.all, { date: "2026-12-15", techs: ["Tess Tech"] });
    expect(s.body).toMatchObject({ date: "2026-12-15", techs: ["Tess Tech"] });
    const tn = await api("POST", `/work-orders/${ID.wo}/tech-notes`, K.all, { note: "Dog in the back yard" });
    expect(tn.status).toBe(201);
    expect((await call("GET", `/visits/${ID.wo}/tech-notes`, "owner")).body.notes.map((x: any) => x.body)).toContain("Dog in the back yard");
    // A price given (in cents) and a date.
    const priced = await api("POST", "/work-orders", K.all, { customerId: ID.jo, propertyId: ID.elm, services: [{ service: "Fertilizer", priceCents: 5500 }], date: "2026-12-20", title: "Elm fertilizer" });
    expect(priced.body).toMatchObject({ title: "Elm fertilizer", date: "2026-12-20", totalCents: 5500 });
    expect((await api("POST", "/work-orders", K.all, { customerId: ID.jo, propertyId: ID.elm, services: [{ service: "Nope" }] })).body.error).toMatch(/Nope/);
    expect((await api("POST", "/work-orders", K.readOnly, { customerId: ID.jo, services: [{ service: "Fertilizer" }] })).status).toBe(403);
  });

  it("draft invoices with lines, or from finished work; neither is sent", async () => {
    const d = await api("POST", "/invoices", K.all, { customerId: ID.jo, propertyId: ID.elm, poNumber: "PO-9", lines: [{ description: "Gutter cleaning", unitPriceCents: 12000, serviceDate: "2026-11-30" }] });
    expect(d.status).toBe(201);
    expect(d.body).toMatchObject({ status: "draft", number: null, poNumber: "PO-9", totalCents: 12000, lines: [expect.objectContaining({ description: "Gutter cleaning", quantity: 1, serviceDate: "2026-11-30" })] });
    ID.draft = d.body.id;
    // Only finished work.
    expect((await api("POST", "/invoices/from-work-orders", K.all, { workOrderIds: [ID.wo] })).body.error).toMatch(/Only completed work can be invoiced/);
    await call("POST", `/visits/${ID.wo}/complete`, "owner", {});
    const f = await api("POST", "/invoices/from-work-orders", K.readOnly, { workOrderIds: [ID.wo] });
    expect(f.status).toBe(201);
    expect(f.body).toMatchObject({ data: [expect.objectContaining({ status: "draft", customerId: ID.jo, totalCents: 4000 })], totalCents: 4000 });
    expect((await api("POST", "/invoices/from-work-orders", K.all, { workOrderIds: [ID.wo] })).body.error).toMatch(/Already invoiced/);
    expect(mails).toHaveLength(0);
  });

  it("sends an invoice only with billing:send, exactly as the Send button does", async () => {
    expect((await api("POST", `/invoices/${ID.draft}/send`, K.readOnly, {})).status).toBe(403);
    const sent = await api("POST", `/invoices/${ID.draft}/send`, K.all, { message: "Thanks for having us out." });
    expect(sent.status).toBe(200);
    const row = (await db.select().from(invoices).where(eq(invoices.id, ID.draft)))[0];
    expect(sent.body).toMatchObject({ id: ID.draft, status: "sent", number: row.number, autopay: null });
    expect(row.number).toEqual(expect.any(Number));
    expect(mails.map((m) => m.to)).toEqual([email("jo")]);
    // Paper: the print queue.
    const d2 = (await api("POST", "/invoices", K.all, { customerId: ID.jo, lines: [{ description: "Weed control", unitPriceCents: 4000 }] })).body.id;
    await api("POST", `/invoices/${d2}/send`, K.all, { via: "paper" });
    expect((await db.select().from(invoices).where(eq(invoices.id, d2)))[0]).toMatchObject({ needsMailing: true, status: "sent" });
    expect(mails).toHaveLength(1);
  });

  it("every change is logged with its key, and the reference lists the endpoints and scopes", async () => {
    const log = (await call("GET", "/developer/activity", "owner")).body;
    const rows = (log.rows ?? log) as any[];
    expect(rows.map((r) => `${r.method} ${r.path}`)).toEqual(expect.arrayContaining([`POST /v1/customers/${ID.jo}/notes`, "POST /v1/work-orders", `POST /v1/invoices/${ID.draft}/send`]));
    const doc = (await call("GET", "/v1/openapi.json", null)).body;
    for (const [path, method, scope] of [["/customers/{id}/notes", "post", "customers:write"], ["/properties", "post", "customers:write"], ["/properties/{id}/notes", "post", "customers:write"], ["/work-orders", "post", "work_orders:write"], ["/work-orders/{id}/schedule", "post", "work_orders:write"], ["/work-orders/{id}/tech-notes", "post", "work_orders:write"], ["/invoices", "post", "billing:write"], ["/invoices/from-work-orders", "post", "billing:write"], ["/invoices/{id}/send", "post", "billing:send"]]) {
      expect(doc.paths[path]?.[method]?.["x-scope"], `${method} ${path}`).toBe(scope);
    }
    expect(doc["x-scopes"].map((s: any) => s.key)).toEqual(expect.arrayContaining(["work_orders:write", "billing:write", "billing:send"]));
    expect((await db.select().from(properties).where(eq(properties.id, ID.elm)))[0].notes).toMatch(/New gate code 2468$/);
  });
});
