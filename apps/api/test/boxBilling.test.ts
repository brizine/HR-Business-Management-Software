/**
 * The data behind a customer's Work Orders and Invoices boxes: done work orders listed alone (newest first), each with
 * its invoice's balance and whether a prepayment paid it; invoice rows with the work orders they billed; and how many
 * invoices each of the Invoices box's tabs holds.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { FastifyInstance } from "fastify";
import { sql } from "drizzle-orm";
import { buildApp } from "../src/app";
import { db, pool } from "../src/db";
import { flushNotifications, setPushTransport } from "../src/lib/notify";

let app: FastifyInstance;
const suffix = Date.now();
const email = (n: string) => `${n}-${suffix}@boxes.test`;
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
const order = (title: string, date: string) =>
  ok(call("POST", "/visits", "office", { title, customerId: ID.cust, propertyId: ID.prop, date, lines: [{ serviceTypeId: ID.fert, description: "Fertilization", quantity: 1, unitPriceCents: 6000 }] }));
const V: Record<string, string> = {};
const I: Record<string, string> = {};

beforeAll(async () => {
  setPushTransport({ send: async (m) => m.map(() => ({ status: "ok" as const, id: "x" })) });
  app = await buildApp({ logger: false });
  const s = (await app.inject({ method: "POST", url: "/auth/signup", payload: { companyName: "Boxes Co", firstName: "Pat", lastName: "Owner", email: email("owner"), password: "password123" } })).json();
  T.owner = s.token;
  await call("PUT", "/auth/policy", "owner", { twoFactorRequiredFor: "none" });
  await call("POST", "/employees", "owner", { firstName: "Olive", lastName: "Office", email: email("office"), password: "password123", role: "manager" });
  T.office = (await app.inject({ method: "POST", url: "/auth/login", payload: { email: email("office"), password: "password123" } })).json().token;
  today = (await call("GET", "/my-day", "office")).body.today;
  ID.fert = (await ok(call("POST", "/service-types", "owner", { name: "Fertilization", priceCents: 6000 }))).id;
  ID.cust = (await ok(call("POST", "/customers", "office", { firstName: "Bea", lastName: "Boxes", delivery: ["paper"], billingStreet: "7 Box Ln", billingCity: "Norman", billingState: "OK", billingZip: "73069", property: { street: "7 Box Ln", city: "Norman", zip: "73069" } }))).id;
  ID.prop = (await call("GET", `/customers/${ID.cust}`, "office")).body.properties[0].id;

  // Round 1 paid, Round 2 partly paid, Round 3 paid by a prepayment, Round 4 on a draft, Round 5 not invoiced, Round 6 skipped, Round 7 coming up.
  for (const [k, d] of [["r1", -70], ["r2", -56], ["r3", -42], ["r4", -28], ["r5", -14], ["r6", -7], ["r7", 21]] as const) V[k] = (await order(`Round ${k.slice(1)}`, plus(today, d))).id;
  for (const k of ["r1", "r2", "r3", "r4", "r5"]) await ok(call("POST", `/visits/${V[k]}/complete`, "office", {}));
  await db.execute(sql`update visits set status = 'skipped', skipped_at = now() where id = ${V.r6}`);
  for (const k of ["r1", "r2", "r3", "r4"]) I[k] = (await ok(call("POST", "/visits/invoice", "office", { ids: [V[k]] }))).invoices[0].id;
  const send = (k: string) => ok(call("POST", `/invoices/${I[k]}/send`, "office", { via: ["paper"] }));
  await send("r1");
  await ok(call("POST", `/invoices/${I.r1}/payments`, "office", { amountCents: 6000, method: "cash" }));
  await ok(call("POST", "/prepayments", "office", { customerId: ID.cust, propertyId: ID.prop, description: "Round 3", coversCents: 6000, how: "cash" }));
  await send("r3");
  await send("r2");
  await ok(call("POST", `/invoices/${I.r2}/payments`, "office", { amountCents: 1500, method: "cash" }));
});

afterAll(async () => {
  await app.close();
  await flushNotifications();
  await pool.end();
});

describe("a customer's Work Orders box", () => {
  it("lists the done (finished or skipped) work orders alone, newest first", async () => {
    const r = await ok(call("GET", `/visits?customerId=${ID.cust}&status=done&order=recent&limit=40`, "office"));
    expect(r.items.map((v: any) => v.title)).toEqual(["Round 6", "Round 5", "Round 4", "Round 3", "Round 2", "Round 1"]);
    expect(r.items.every((v: any) => v.status === "completed" || v.status === "skipped")).toBe(true);
  });

  it("gives each one's invoice with what's owed on it and whether a prepayment paid it", async () => {
    const r = await ok(call("GET", `/visits?customerId=${ID.cust}&status=done&order=recent&limit=40`, "office"));
    const by = (t: string) => r.items.find((v: any) => v.title === t);
    expect(by("Round 1").invoice).toMatchObject({ id: I.r1, status: "paid", balanceCents: 0, prepaid: false });
    expect(by("Round 2").invoice).toMatchObject({ id: I.r2, status: "partial", balanceCents: 4500, prepaid: false });
    expect(by("Round 3").invoice).toMatchObject({ id: I.r3, status: "paid", balanceCents: 0, prepaid: true });
    expect(by("Round 4").invoice).toMatchObject({ id: I.r4, status: "draft", number: null });
    expect(by("Round 5").invoice).toBeNull();
    expect(by("Round 5").invoiced).toBe(false);
  });

  it("doesn't show the balance to someone who can't see prices", async () => {
    await call("POST", "/employees", "owner", { firstName: "Tom", lastName: "Tech", email: email("tech"), password: "password123", role: "employee" });
    T.tech = (await app.inject({ method: "POST", url: "/auth/login", payload: { email: email("tech"), password: "password123" } })).json().token;
    await db.execute(sql`insert into visit_assignees (visit_id, employee_id) select ${V.r2}::uuid, id from employees where email = ${email("tech")}`);
    const v = await ok(call("GET", `/visits/${V.r2}`, "tech"));
    expect(v.invoice?.balanceCents ?? null).toBeNull();
    expect(v.invoice?.prepaid ?? false).toBe(false);
  });
});

describe("a customer's Invoices box", () => {
  it("lists the work orders each invoice billed when asked", async () => {
    const r = await ok(call("GET", `/invoices?status=all&customerId=${ID.cust}&limit=50&workOrders=1`, "office"));
    const row = r.rows.find((x: any) => x.id === I.r2);
    expect(row.workOrders).toEqual([{ id: V.r2, number: expect.any(Number), title: "Round 2", date: plus(today, -56) }]);
    // Not asked: the list is as it was.
    const plain = await ok(call("GET", `/invoices?status=all&customerId=${ID.cust}&limit=50`, "office"));
    expect(plain.rows[0].workOrders).toBeUndefined();
  });

  it("counts the invoices for each tab", async () => {
    const s = await ok(call("GET", `/invoices/customer-summary/${ID.cust}`, "office"));
    expect(s.counts).toEqual({ all: 4, open: 1, paid: 2, draft: 1 });
  });

  it("lists what's done but not invoiced, adding up to the account box's Uninvoiced", async () => {
    const waiting = await ok(call("GET", `/visits?customerId=${ID.cust}&invoiceable=true&order=recent&limit=200`, "office"));
    expect(waiting.items.map((v: any) => v.title)).toEqual(["Round 5"]);
    const acct = await ok(call("GET", `/payments/summary?customerId=${ID.cust}`, "office"));
    expect(waiting.items.reduce((t: number, v: any) => t + (v.billableCents ?? v.totalCents), 0)).toBe(acct.uninvoicedCents);
  });
});
