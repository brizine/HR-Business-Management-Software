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
    // Property Info shows the customer's for the "Same as customer" hint.
    expect(prop.assignments.find((a: any) => a.role === "bill_to")).toMatchObject({ billingEmail: "ap@example.test" });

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

  it("estimates still go to their email", async () => {
    await saveJane("ap@example.test");
    const est = await call("POST", "/estimates", "office", { customerId: ID.jane, lines: [{ description: "Core aeration", quantity: 1, unitPriceCents: 9500 }] });
    expect(est.status, JSON.stringify(est.body)).toBe(200);
    sent.length = 0;
    expect((await call("POST", `/estimates/${est.body.id}/send`, "office", {})).status).toBe(200);
    expect(sent.map((m) => m.to)).toEqual([janeEmail]);
  });
});
