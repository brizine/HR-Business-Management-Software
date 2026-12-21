/** Bill to email: invoices go to the property's bill to email, else the customer's, else their email. Estimates keep to their email. */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { FastifyInstance } from "fastify";
import { billToEmail } from "@crewdesk/shared";
import { buildApp } from "../src/app";
import { pool } from "../src/db";
import { setEmailTransport, type EmailMessage } from "../src/lib/channels";
import { flushNotifications, setPushTransport } from "../src/lib/notify";

let app: FastifyInstance;
const suffix = Date.now();
const email = (n: string) => `${n}-${suffix}@billto.test`;
const T: Record<string, string> = {};
const ID: Record<string, string> = {};
const sent: EmailMessage[] = [];
let janeEmail = "";

async function call(method: string, url: string, who: string, payload?: unknown) {
  const res = await app.inject({ method: method as never, url, payload: payload as never, headers: { authorization: `Bearer ${T[who]}` } });
  let body: any = null;
  try { body = res.json(); } catch { body = res.rawPayload; }
  return { status: res.statusCode, body };
}

/** Customer Info's save (the whole customer), with this bill to email (left out: blank). */
const saveJane = (billingEmail?: string) =>
  call("PUT", `/customers/${ID.jane}`, "office", { firstName: "Jane", lastName: "Example", email: janeEmail, delivery: ["email"], ...(billingEmail !== undefined ? { billingEmail } : {}) });

/** A new invoice for Jane (on her property unless told not to), and where it'll be emailed. */
async function invoice(onProperty = true) {
  const made = await call("POST", "/invoices", "office", {
    customerId: ID.jane, ...(onProperty ? { propertyId: ID.janeProp } : {}), lines: [{ description: "Fertilizer round", quantity: 1, unitPriceCents: 4500 }],
  });
  expect(made.status, JSON.stringify(made.body)).toBe(200);
  return { id: made.body.id as string, billEmail: (await call("GET", `/invoices/${made.body.id}`, "office")).body.customer.billEmail as string };
}

/** Sends it by email; says who it went to. */
async function send(invoiceId: string) {
  sent.length = 0;
  const r = await call("POST", `/invoices/${invoiceId}/send`, "office", { via: ["email"] });
  expect(r.status, JSON.stringify(r.body)).toBe(200);
  expect(sent).toHaveLength(1);
  return sent[0].to;
}

beforeAll(async () => {
  setPushTransport({ send: async (m) => m.map(() => ({ status: "ok" as const, id: "x" })) });
  setEmailTransport({ send: async (m) => { sent.push(m); } });
  app = await buildApp({ logger: false });
  T.owner = (await app.inject({ method: "POST", url: "/auth/signup", payload: { companyName: "Bill To Co", firstName: "Bo", lastName: "Owner", email: email("owner"), password: "password123" } })).json().token;
  await call("PUT", "/auth/policy", "owner", { twoFactorRequiredFor: "none" });
  for (const [who, role] of [["office", "manager"], ["tech", "employee"]] as const) {
    await call("POST", "/employees", "owner", { firstName: who, lastName: "Person", email: email(who), password: "password123", role });
    T[who] = (await app.inject({ method: "POST", url: "/auth/login", payload: { email: email(who), password: "password123" } })).json().token;
  }
  const samples = await call("POST", "/crm/sample-customers", "owner");
  expect(samples.status, JSON.stringify(samples.body)).toBe(200);
  const found = await call("GET", "/customers?q=jane", "office");
  expect(found.body.rows?.length, JSON.stringify(found.body)).toBeTruthy();
  ID.jane = found.body.rows[0].id;
  const jane = (await call("GET", `/customers/${ID.jane}`, "office")).body;
  ID.janeProp = jane.properties[0].id;
  janeEmail = jane.email;
  expect(janeEmail).toBeTruthy();
});

afterAll(async () => {
  setEmailTransport(null);
  await app.close();
  await flushNotifications();
  await pool.end();
});

describe("bill to email", () => {
  it("the rule: the property's, else the customer's, else their email (blanks skipped)", () => {
    expect(billToEmail({ email: "a@x.test", billingEmail: null })).toBe("a@x.test");
    expect(billToEmail({ email: "a@x.test", billingEmail: " " }, { billingEmail: "" })).toBe("a@x.test");
    expect(billToEmail({ email: "a@x.test", billingEmail: "ap@x.test" })).toBe("ap@x.test");
    expect(billToEmail({ email: "a@x.test", billingEmail: "ap@x.test" }, { billingEmail: "p@x.test" })).toBe("p@x.test");
    expect(billToEmail({ email: null, billingEmail: null })).toBeNull();
  });

  it("Customer Info saves the customer's bill to email; a bad one is refused; blank clears it", async () => {
    expect((await saveJane("AP@Example.TEST ")).body.billingEmail).toBe("ap@example.test");
    expect((await saveJane("not an email")).status).toBe(400);
    expect((await saveJane()).body.billingEmail).toBeNull();
    // Only a bill to email is enough for invoices by email.
    expect((await call("POST", "/customers", "office", { lastName: "Payables", billingEmail: "ap@payables.test", delivery: ["email"] })).status).toBe(200);
  });

  it("invoices go to the customer's bill to email, and the invoice says so", async () => {
    await saveJane("ap@example.test");
    const inv = await invoice();
    expect(inv.billEmail).toBe("ap@example.test");
    expect(await send(inv.id)).toBe("ap@example.test");
  });

  it("a property's own bill to email wins for that property's invoices", async () => {
    expect((await call("PUT", `/payments/property/${ID.janeProp}`, "tech", { billingEmail: "x@example.test" })).status).toBe(403);
    expect((await call("PUT", `/payments/property/${ID.janeProp}`, "office", { billingEmail: "nope" })).status).toBe(400);
    expect((await call("PUT", `/payments/property/${ID.janeProp}`, "office", { billingEmail: "Manager@Example.test" })).status).toBe(200);
    const prop = (await call("GET", `/properties/${ID.janeProp}`, "office")).body;
    expect(prop.billingEmail).toBe("manager@example.test");
    // Property Info shows the customer's for the "Same as customer" hint, and the customer's tax rate, exemption and
    // Pre Visit Notification beside the property's blank ones.
    expect(prop.assignments.find((a: any) => a.role === "bill_to")).toMatchObject({ billingEmail: "ap@example.test", taxExempt: false, taxRate: null, notifyBefore: "none" });

    const onProp = await invoice();
    expect(onProp.billEmail).toBe("manager@example.test");
    expect(await send(onProp.id)).toBe("manager@example.test");
    // An invoice for no property: the customer's.
    expect((await invoice(false)).billEmail).toBe("ap@example.test");
    // Cleared: back to the customer's.
    await call("PUT", `/payments/property/${ID.janeProp}`, "office", { billingEmail: "" });
    expect((await call("GET", `/properties/${ID.janeProp}`, "office")).body.billingEmail).toBeNull();
    expect((await invoice()).billEmail).toBe("ap@example.test");
  });

  it("with no bill to email anywhere, invoices go to their email as before", async () => {
    await saveJane();
    const inv = await invoice();
    expect(inv.billEmail).toBe(janeEmail);
    expect(await send(inv.id)).toBe(janeEmail);
  });

  it("a new bill-to does not inherit the property's own bill to email, card choice, way of paying or card exemption", async () => {
    const set = () => call("PUT", `/payments/property/${ID.janeProp}`, "office", { billingEmail: "old-owner@example.test", preferredPayment: "check" });
    expect((await set()).status).toBe(200);
    // The office let this owner go without a card on file at this property.
    expect((await call("PUT", "/waitlist/card-exempt", "office", { propertyId: ID.janeProp, exempt: true, reason: "Pays by check, net 30" })).status).toBe(200);
    // A property that stops paying automatically by its own setting goes on its customer's autopay record.
    expect((await call("GET", `/customers/${ID.jane}/payment-methods`, "office")).body.consents[0]).toMatchObject({ kind: "autopay", granted: false, source: "office", wording: "This property's preferred payment set to Check." });
    expect((await call("GET", `/customers/${ID.jane}/payment-methods`, "office")).body.consents[0].property).toBeTruthy();
    // Putting the same bill-to on again, or adding a resident, changes nothing.
    const again = await call("POST", `/properties/${ID.janeProp}/assign`, "office", { customerId: ID.jane, role: "bill_to" });
    expect(again.body.cleared).toEqual({ billingEmail: null, card: false, preferredPayment: false, cardExempt: false, automations: [] });
    const tenant = await call("POST", "/customers", "office", { firstName: "Tess", lastName: "Tenant", email: email("tenant"), delivery: ["email"] });
    expect((await call("POST", `/properties/${ID.janeProp}/assign`, "office", { customerId: tenant.body.id, role: "resident" })).body.cleared).toEqual({ billingEmail: null, card: false, preferredPayment: false, cardExempt: false, automations: [] });
    expect((await call("GET", `/properties/${ID.janeProp}`, "office")).body).toMatchObject({ billingEmail: "old-owner@example.test", preferredPayment: "check", cardExemptReason: "Pays by check, net 30", cardExemptAt: expect.any(String) });

    // The house is sold: the buyer becomes the bill-to.
    const buyer = await call("POST", "/customers", "office", { firstName: "Nora", lastName: "Newowner", email: email("buyer"), delivery: ["email"] });
    expect(buyer.status, JSON.stringify(buyer.body)).toBe(200);
    const moved = await call("POST", `/properties/${ID.janeProp}/assign`, "office", { customerId: buyer.body.id, role: "bill_to" });
    expect(moved.status, JSON.stringify(moved.body)).toBe(200);
    expect(moved.body.cleared).toEqual({ billingEmail: "old-owner@example.test", card: false, preferredPayment: true, cardExempt: true, automations: [] });
    // The exemption was for the old owner, so the buyer is asked for a card like anyone else.
    expect((await call("GET", `/properties/${ID.janeProp}`, "office")).body).toMatchObject({ billingEmail: null, preferredPayment: null, paymentMethodId: null, cardExemptAt: null, cardExemptReason: null, cardExemptById: null });
    // The buyer's invoice for the property goes to the buyer, not to the address the old owner left on it.
    const made = await call("POST", "/invoices", "office", { customerId: buyer.body.id, propertyId: ID.janeProp, lines: [{ description: "Fertilizer round", quantity: 1, unitPriceCents: 4500 }] });
    expect(made.status, JSON.stringify(made.body)).toBe(200);
    expect((await call("GET", `/invoices/${made.body.id}`, "office")).body.customer.billEmail).toBe(email("buyer"));
    expect(await send(made.body.id)).toBe(email("buyer"));
    // Back to Jane for the tests that follow.
    expect((await call("POST", `/properties/${ID.janeProp}/assign`, "office", { customerId: ID.jane, role: "bill_to" })).status).toBe(200);
  });

  it("estimates still go to their email", async () => {
    await saveJane("ap@example.test");
    const est = await call("POST", "/estimates", "office", { customerId: ID.jane, lines: [{ description: "Core aeration", quantity: 1, unitPriceCents: 9500 }] });
    expect(est.status, JSON.stringify(est.body)).toBe(200);
    sent.length = 0;
    expect((await call("POST", `/estimates/${est.body.id}/send`, "office", {})).status).toBe(200);
    expect(sent.map((m) => m.to)).toEqual([janeEmail]);
  });
});
