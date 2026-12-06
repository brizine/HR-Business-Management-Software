/**
 * An invoice made from a work order goes to whoever was the property's bill-to on the service date. A property's
 * bill-to can change while work is open, and the work order keeps the customer it was made for, so the invoice
 * follows the bill-to history. A work order made for someone who was never the property's bill-to (a resident paying
 * for their own extra) stays theirs.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { FastifyInstance } from "fastify";
import { sql } from "drizzle-orm";
import { buildApp } from "../src/app";
import { db, pool } from "../src/db";
import { flushNotifications, setPushTransport } from "../src/lib/notify";

let app: FastifyInstance;
const suffix = Date.now();
const email = (n: string) => `${n}-${suffix}@payer.test`;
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
const order = (customerId: string, date: string | null, more: object = {}) =>
  ok(call("POST", "/visits", "office", { title: "Fert round", customerId, propertyId: ID.prop, ...(date ? { date } : { scheduling: "waitlist" }), lines: [{ serviceTypeId: ID.fert, description: "Fertilization", quantity: 1, unitPriceCents: 6000 }], ...more }));
const invoiceOf = async (id: string) => (await ok(call("GET", `/invoices/${id}`, "office"))) as { id: string; customerId: string; propertyId: string | null; totalCents: number; status: string };

beforeAll(async () => {
  setPushTransport({ send: async (m) => m.map(() => ({ status: "ok" as const, id: "x" })) });
  app = await buildApp({ logger: false });
  const s = (await app.inject({ method: "POST", url: "/auth/signup", payload: { companyName: "Payer Co", firstName: "Pat", lastName: "Owner", email: email("owner"), password: "password123" } })).json();
  T.owner = s.token;
  await call("PUT", "/auth/policy", "owner", { twoFactorRequiredFor: "none" });
  await call("POST", "/employees", "owner", { firstName: "Olive", lastName: "Office", email: email("office"), password: "password123", role: "manager" });
  T.office = (await app.inject({ method: "POST", url: "/auth/login", payload: { email: email("office"), password: "password123" } })).json().token;
  today = (await call("GET", "/my-day", "office")).body.today;
  ID.fert = (await ok(call("POST", "/service-types", "owner", { name: "Fertilization", priceCents: 6000 }))).id;

  // The house was Olga's until 11 days ago; Nick has been its bill-to for the last 10 days. Tess lives there and pays for nothing.
  ID.olga = (await ok(call("POST", "/customers", "office", { firstName: "Olga", lastName: "Oldowner", email: email("olga"), property: { street: "9 Sale St", city: "Norman", zip: "73069" } }))).id;
  ID.prop = (await call("GET", `/customers/${ID.olga}`, "office")).body.properties[0].id;
  await db.execute(sql`update property_assignments set start_date = ${plus(today, -60)} where property_id = ${ID.prop} and customer_id = ${ID.olga}`);
  ID.nick = (await ok(call("POST", "/customers", "office", { firstName: "Nick", lastName: "Newowner", email: email("nick") }))).id;
  await ok(call("POST", `/properties/${ID.prop}/assign`, "office", { customerId: ID.nick, role: "bill_to", startDate: plus(today, -10) }));
  ID.tess = (await ok(call("POST", "/customers", "office", { firstName: "Tess", lastName: "Tenant", email: email("tess") }))).id;
  await ok(call("POST", `/properties/${ID.prop}/assign`, "office", { customerId: ID.tess, role: "resident", startDate: plus(today, -30) }));
});

afterAll(async () => {
  await app.close();
  await flushNotifications();
  await pool.end();
});

describe("an invoice from a work order", () => {
  it("goes to the work order's customer when they were the bill-to on the service date", async () => {
    const w = await order(ID.olga, plus(today, -20));
    const r = await ok(call("POST", `/visits/${w.id}/invoice`, "office"));
    expect(r.billedTo).toBeNull();
    expect(await invoiceOf(r.invoiceId)).toMatchObject({ customerId: ID.olga, propertyId: ID.prop, totalCents: 6000 });
    expect((await ok(call("GET", `/visits/${w.id}`, "office"))).invoice).toMatchObject({ id: r.invoiceId, billedTo: null });
  });

  it("goes to the new bill-to when the service date is after the property changed hands, though the work order is still the old one's", async () => {
    const w = await order(ID.olga, plus(today, -5));
    const r = await ok(call("POST", `/visits/${w.id}/invoice`, "office"));
    expect(r.billedTo).toBe("Nick Newowner");
    expect(await invoiceOf(r.invoiceId)).toMatchObject({ customerId: ID.nick, propertyId: ID.prop, totalCents: 6000 });
    // The work order keeps its customer, and says who its invoice went to.
    const v = await ok(call("GET", `/visits/${w.id}`, "office"));
    expect(v.customer.id).toBe(ID.olga);
    expect(v.invoice.billedTo).toEqual({ id: ID.nick, name: "Nick Newowner" });
  });

  it("goes to the old bill-to for work done before the change, though the work order was made for the new one", async () => {
    const w = await order(ID.nick, plus(today, -20));
    const r = await ok(call("POST", `/visits/${w.id}/invoice`, "office"));
    expect(r.billedTo).toBe("Olga Oldowner");
    expect((await invoiceOf(r.invoiceId)).customerId).toBe(ID.olga);
  });

  it("stays with a resident who pays for their own extra", async () => {
    const w = await order(ID.tess, plus(today, -5), { title: "Tenant's flea treatment" });
    const r = await ok(call("POST", `/visits/${w.id}/invoice`, "office"));
    expect(r.billedTo).toBeNull();
    expect((await invoiceOf(r.invoiceId)).customerId).toBe(ID.tess);
  });

  it("stays with the work order's customer when nobody was bill-to on that day, or it has no day", async () => {
    const before = await order(ID.nick, plus(today, -90));
    const none = await order(ID.olga, null);
    const a = await ok(call("POST", `/visits/${before.id}/invoice`, "office"));
    const b = await ok(call("POST", `/visits/${none.id}/invoice`, "office"));
    expect((await invoiceOf(a.invoiceId)).customerId).toBe(ID.nick);
    expect((await invoiceOf(b.invoiceId)).customerId).toBe(ID.olga);
    expect([a.billedTo, b.billedTo]).toEqual([null, null]);
  });

  it("makes one invoice per payer when several are invoiced together, and says one went to someone else", async () => {
    const old1 = await order(ID.olga, plus(today, -25));
    const old2 = await order(ID.olga, plus(today, -15));
    const late = await order(ID.olga, plus(today, -3));
    const r = await ok(call("POST", "/visits/invoice", "office", { ids: [old1.id, late.id, old2.id] }));
    expect(r.invoices).toHaveLength(2);
    expect(r.summary).toBe("2 draft invoices for $180.00. One went to Nick Newowner, the bill-to on the service date");
    const olgas = r.invoices.find((i: any) => i.customerId === ID.olga), nicks = r.invoices.find((i: any) => i.customerId === ID.nick);
    expect(olgas).toMatchObject({ visits: 2, totalCents: 12000, billedTo: null });
    expect(nicks).toMatchObject({ visits: 1, totalCents: 6000, billedTo: "Nick Newowner" });
    // The new bill-to's own defaults are the ones used on their invoice.
    expect((await invoiceOf(nicks.id)).customerId).toBe(ID.nick);
  });

  it("takes the days to pay and discount of whoever is billed", async () => {
    await db.execute(sql`update customers set discount_percent = 10 where id = ${ID.nick}`);
    const w = await order(ID.olga, plus(today, -2));
    const r = await ok(call("POST", `/visits/${w.id}/invoice`, "office"));
    expect(r.totalCents).toBe(5400);
  });
});
