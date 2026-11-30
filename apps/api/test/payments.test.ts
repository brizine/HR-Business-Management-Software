/** Taking payments: preferred payment (customer and property), cards per property, the Add Payment box (search, what it shows, cash/check/other, cards on file, new cards, prepayments for some services with a discount that ends), the account box and Billing → Payments, against a pretend Stripe. */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createServer, type Server } from "node:http";
import type { FastifyInstance } from "fastify";
import { eq } from "drizzle-orm";
import { buildApp } from "../src/app";
import { db, pool } from "../src/db";
import { customerPaymentMethods, invoices, prepayments, properties } from "../src/db/schema";
import { setEmailTransport } from "../src/lib/channels";
import { flushBillingSync } from "../src/lib/billingSync";
import { flushNotifications, setPushTransport } from "../src/lib/notify";

/* ── A pretend Stripe ── */
const WEBHOOK_SECRET = "whsec_pay_secret";
const suffix = Date.now();
let n = 0;
const calls: { method: string; path: string; form: URLSearchParams }[] = [];
type PM = { id: string; object: "payment_method"; type: string; card?: object; us_bank_account?: object; customer?: string | null };
const PMS: Record<string, PM> = {
  pm_visa: { id: "pm_visa", object: "payment_method", type: "card", card: { brand: "visa", last4: "4242", exp_month: 4, exp_year: 2031 } },
  pm_declines: { id: "pm_declines", object: "payment_method", type: "card", card: { brand: "mastercard", last4: "0341", exp_month: 1, exp_year: 2032 } },
  pm_bank: { id: "pm_bank", object: "payment_method", type: "us_bank_account", us_bank_account: { bank_name: "Arvest Bank", account_type: "checking", last4: "6789" } },
  pm_amex: { id: "pm_amex", object: "payment_method", type: "card", card: { brand: "amex", last4: "0005", exp_month: 9, exp_year: 2032 } },
  pm_mgr: { id: "pm_mgr", object: "payment_method", type: "card", card: { brand: "visa", last4: "1111", exp_month: 7, exp_year: 2033 } },
};
const setups = new Map<string, { id: string; status: string; metadata: Record<string, string>; pm: string | null; customer: string; types: string[] }>();
const intents = new Map<string, { id: string; amount: number; status: string; metadata: Record<string, string>; pm: string; setup_future_usage?: string }>();
let server: Server;

const meta = (form: URLSearchParams) => { const m: Record<string, string> = {}; for (const [k, v] of form) { const x = k.match(/^metadata\[(.+)\]$/); if (x) m[x[1]] = v; } return m; };
function piBody(pi: { id: string; amount: number; status: string; metadata: Record<string, string>; pm: string; setup_future_usage?: string }) {
  const charge = pi.status === "succeeded" ? { id: `ch_${pi.id}`, object: "charge", balance_transaction: { id: `txn_${pi.id}`, object: "balance_transaction", fee: 100 } } : null;
  return { id: pi.id, object: "payment_intent", amount: pi.amount, amount_received: pi.status === "succeeded" ? pi.amount : 0, status: pi.status, metadata: pi.metadata, payment_method: PMS[pi.pm] ?? null, latest_charge: charge, setup_future_usage: pi.setup_future_usage ?? null, client_secret: `${pi.id}_secret` };
}

function fakeStripe() {
  return createServer((req, res) => {
    let raw = "";
    req.on("data", (c) => (raw += c));
    req.on("end", () => {
      const url = new URL(req.url ?? "/", "http://x");
      const form = new URLSearchParams(req.method === "GET" ? url.search : raw);
      calls.push({ method: req.method!, path: url.pathname, form });
      const send = (status: number, data: unknown) => { res.writeHead(status, { "Content-Type": "application/json", "request-id": `req_${++n}` }); res.end(JSON.stringify(data)); };
      const p = url.pathname;
      if (req.method === "GET" && p === "/v1/account") return send(200, { id: "acct_1", object: "account", business_profile: { name: "Lawn (test)" } });
      if (req.method === "GET" && p === "/v1/webhook_endpoints") return send(200, { object: "list", data: [], has_more: false });
      if (req.method === "POST" && p === "/v1/webhook_endpoints") return send(200, { id: `we_${++n}`, object: "webhook_endpoint", secret: WEBHOOK_SECRET });
      if (req.method === "POST" && p === "/v1/customers") return send(200, { id: `cus_${suffix}_${++n}`, object: "customer" });
      if (req.method === "POST" && p === "/v1/setup_intents") {
        const si = { id: `seti_${suffix}x${++n}`, status: "requires_payment_method", metadata: meta(form), pm: null, customer: form.get("customer")!, types: [...form].filter(([k]) => k.startsWith("allowed_payment_method_types[")).map(([, v]) => v) };
        setups.set(si.id, si);
        return send(200, { id: si.id, object: "setup_intent", status: si.status, client_secret: `${si.id}_secret`, metadata: si.metadata });
      }
      if (req.method === "GET" && p.startsWith("/v1/setup_intents/")) {
        const si = setups.get(p.split("/")[3]);
        if (!si) return send(404, { error: { type: "invalid_request_error", message: "No such setup_intent" } });
        return send(200, { id: si.id, object: "setup_intent", status: si.status, metadata: si.metadata, payment_method: si.pm ? { ...PMS[si.pm], customer: si.customer } : null });
      }
      if (req.method === "POST" && /^\/v1\/payment_methods\/[^/]+\/detach$/.test(p)) {
        const id = p.split("/")[3];
        return PMS[id] ? send(200, { ...PMS[id], customer: null }) : send(404, { error: { type: "invalid_request_error", code: "resource_missing", message: "No such PaymentMethod" } });
      }
      if (req.method === "POST" && p === "/v1/payment_intents") {
        const pm = form.get("payment_method") ?? "pm_visa";
        const pi = { id: `pi_${suffix}x${++n}`, amount: Number(form.get("amount")), status: "requires_payment_method", metadata: meta(form), pm, setup_future_usage: form.get("setup_future_usage") ?? undefined };
        if (form.get("confirm") === "true") {
          if (pm.startsWith("pm_declines")) return send(402, { error: { type: "card_error", code: "card_declined", decline_code: "insufficient_funds", message: "Your card has insufficient funds.", payment_intent: { ...piBody({ ...pi, status: "requires_payment_method" }) } } });
          pi.status = PMS[pm]?.type === "us_bank_account" ? "processing" : "succeeded";
        }
        intents.set(pi.id, pi);
        return send(200, piBody(pi));
      }
      if (req.method === "GET" && p.startsWith("/v1/payment_intents/")) {
        const pi = intents.get(p.split("/")[3]);
        return pi ? send(200, piBody(pi)) : send(404, { error: { type: "invalid_request_error", message: "No such payment_intent" } });
      }
      send(404, { error: { type: "invalid_request_error", message: `Unrecognized request URL (${req.method}: ${p})` } });
    });
  });
}

let app: FastifyInstance;
const email = (x: string) => `${x}-${suffix}@pay.test`;
const T: Record<string, string> = {};
const ID: Record<string, string> = {};
let today = "";
const plus = (d: string, k: number) => new Date(Date.parse(`${d}T12:00:00Z`) + k * 86_400_000).toISOString().slice(0, 10);

async function call(method: string, url: string, who: string, payload?: unknown) {
  const res = await app.inject({ method: method as never, url, payload: payload as never, headers: { authorization: `Bearer ${T[who]}` } });
  let body: any = null;
  try { body = res.json(); } catch { body = null; }
  return { status: res.statusCode, body };
}
/** A sent invoice for a property, one line of a service. */
async function invoiceFor(customerId: string, propertyId: string, serviceTypeId: string, cents: number, issueDate?: string) {
  const inv = await call("POST", "/invoices", "owner", { customerId, propertyId, ...(issueDate ? { issueDate } : {}), lines: [{ serviceTypeId, description: "Service", quantity: 1, unitPriceCents: cents }] });
  expect(inv.status, JSON.stringify(inv.body)).toBe(200);
  const s = await call("POST", `/invoices/${inv.body.id}/send`, "owner", { via: ["paper"] });
  expect(s.status, JSON.stringify(s.body)).toBe(200);
  return inv.body.id as string;
}
const inv = async (id: string) => (await call("GET", `/invoices/${id}`, "office")).body;
/** A card of its own (Stripe's ids are unique; the pretend ones are copied per use). */
const pmCopy = (base: string) => { const id = `${base}_${suffix}_${++n}`; PMS[id] = { ...PMS[base], id }; return id; };
/** A card saved from the office, by Stripe's form. */
async function saveCard(customerId: string, pm: string) {
  const s = await call("POST", `/customers/${customerId}/payment-methods/setup`, "office");
  const si = setups.get(s.body.setupIntentId)!;
  si.status = "succeeded"; si.pm = pmCopy(pm);
  return (await call("POST", `/customers/${customerId}/payment-methods/finish`, "office", { setupIntentId: si.id })).body.method.id as string;
}
async function customerWith(first: string, streets: string[]) {
  const c = await call("POST", "/customers", "owner", { firstName: first, lastName: "Payer", email: email(first.toLowerCase()), property: { street: streets[0], city: "Norman", zip: "73069", lawnSqFt: 8000 } });
  expect(c.status, JSON.stringify(c.body)).toBe(200);
  ID[first] = c.body.id;
  for (const s of streets.slice(1)) {
    const p = await call("POST", "/properties", "owner", { street: s, city: "Norman", zip: "73069", lawnSqFt: 5000, billToCustomerId: c.body.id });
    expect(p.status, JSON.stringify(p.body)).toBe(200);
  }
  const props = (await call("GET", `/customers/${c.body.id}`, "owner")).body.properties;
  for (const [i, s] of streets.entries()) ID[`${first}${i}`] = props.find((p: any) => p.street === s).id;
}

beforeAll(async () => {
  server = fakeStripe();
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", () => r()));
  const addr = server.address();
  process.env.STRIPE_API_HOST = "127.0.0.1";
  process.env.STRIPE_API_PORT = String(typeof addr === "object" && addr ? addr.port : 0);
  process.env.STRIPE_API_PROTOCOL = "http";
  process.env.PUBLIC_API_URL = "https://crew.example.test/api";
  setPushTransport({ send: async (m) => m.map(() => ({ status: "ok" as const, id: "x" })) });
  setEmailTransport({ send: async () => {} });
  app = await buildApp({ logger: false });
  T.owner = (await app.inject({ method: "POST", url: "/auth/signup", payload: { companyName: "Pay Co", firstName: "Pat", lastName: "Owner", email: email("owner"), password: "password123" } })).json().token;
  await call("PUT", "/auth/policy", "owner", { twoFactorRequiredFor: "none" });
  await call("PUT", "/company", "owner", { name: "Pay Co", addressLine1: "1 Main", city: "Norman", state: "OK", zip: "73069", email: "office@pay.test", timezone: "America/Chicago" });
  await call("POST", "/employees", "owner", { firstName: "Olive", lastName: "Office", email: email("office"), password: "password123", role: "manager" });
  T.office = (await app.inject({ method: "POST", url: "/auth/login", payload: { email: email("office"), password: "password123" } })).json().token;
  today = (await call("GET", "/my-day", "office")).body.today;
  ID.fert = (await call("POST", "/service-types", "owner", { name: "Fertilizer", priceCents: 5000 })).body.id;
  ID.grub = (await call("POST", "/service-types", "owner", { name: "Grub control", priceCents: 8500 })).body.id;
  expect((await call("PUT", "/stripe/settings", "owner", { publishableKey: "pk_test_abcdefghij", secretKey: "sk_test_good" })).status).toBe(200);
});

afterAll(async () => {
  setEmailTransport(null);
  for (const k of ["STRIPE_API_HOST", "STRIPE_API_PORT", "STRIPE_API_PROTOCOL", "PUBLIC_API_URL"]) delete process.env[k];
  await flushBillingSync();
  await app.close();
  await flushNotifications();
  await pool.end();
  server.close();
});

describe("taking payments", () => {
  it("preferred payment: autopay to start, carried to the properties unless they choose their own; the autopay switch follows", async () => {
    await customerWith("Pam", ["1 Oak St", "2 Elm St"]);
    expect((await call("GET", `/customers/${ID.Pam}`, "office")).body).toMatchObject({ preferredPayment: "autopay", autopay: true });
    expect((await call("PUT", `/customers/${ID.Pam}/preferred-payment`, "office", { preferredPayment: "check" })).body).toEqual({ preferredPayment: "check", autopay: false });
    expect((await call("PUT", `/customers/${ID.Pam}/preferred-payment`, "office", { preferredPayment: "wire" })).status).toBe(400);
    // A property can choose its own; blank is the customer's.
    expect((await call("PUT", `/payments/property/${ID.Pam1}`, "office", { preferredPayment: "cash" })).status).toBe(200);
    const ctx = (await call("GET", `/payments/context?customerId=${ID.Pam}`, "office")).body;
    expect(ctx.properties.map((p: any) => [p.address, p.preferredPayment, p.effectivePreferred])).toEqual([["1 Oak St, Norman", null, "check"], ["2 Elm St, Norman", "cash", "cash"]]);
    expect((await call("GET", `/properties/${ID.Pam1}`, "office")).body).toMatchObject({ preferredPayment: "cash" });
  });

  it("the box's search finds customers, property addresses and invoice numbers", async () => {
    ID.pamFert = await invoiceFor(ID.Pam, ID.Pam0, ID.fert, 5000);
    ID.pamGrub = await invoiceFor(ID.Pam, ID.Pam0, ID.grub, 8500);
    ID.pamElm = await invoiceFor(ID.Pam, ID.Pam1, ID.fert, 4000);
    const n = (await inv(ID.pamElm)).number;
    const byName = (await call("GET", "/payments/search?q=Pam", "office")).body;
    expect(byName.find((r: any) => r.kind === "customer")).toMatchObject({ customerId: ID.Pam, label: "Pam Payer" });
    expect((await call("GET", "/payments/search?q=Elm St", "office")).body.find((r: any) => r.kind === "property")).toMatchObject({ propertyId: ID.Pam1, customerId: ID.Pam });
    expect((await call("GET", `/payments/search?q=${n}`, "office")).body.find((r: any) => r.kind === "invoice")).toMatchObject({ invoiceId: ID.pamElm, customerId: ID.Pam, propertyId: ID.Pam1 });
    // Opened from that invoice: its property is picked, and the open invoices come oldest first.
    const ctx = (await call("GET", `/payments/context?customerId=${ID.Pam}&invoiceId=${ID.pamElm}`, "office")).body;
    expect(ctx.picked).toEqual({ propertyId: ID.Pam1, invoiceId: ID.pamElm });
    expect(ctx.openInvoices.map((i: any) => [i.id, i.balanceCents])).toEqual([[ID.pamFert, 5000], [ID.pamGrub, 8500], [ID.pamElm, 4000]]);
    expect(ctx.prepay.services.filter((s: any) => s.propertyId === ID.Pam0).map((s: any) => [s.name, s.valueCents])).toEqual([["Fertilizer", 5000], ["Grub control", 8500]]);
  });

  it("a check over two invoices: each is paid, and what's left stays on the account for the next invoices", async () => {
    const r = await call("POST", "/payments", "office", {
      customerId: ID.Pam, receivedOn: today, amountCents: 12000, method: "check", reference: "1042", memo: "Mailed in",
      allocations: [{ invoiceId: ID.pamElm, amountCents: 4000 }, { invoiceId: ID.pamFert, amountCents: 5000 }],
    });
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    expect(r.body).toMatchObject({ status: "completed", invoices: 2 });
    expect((await inv(ID.pamElm)).status).toBe("paid");
    expect((await inv(ID.pamFert)).status).toBe("paid");
    // The $30 left over didn't touch the grub invoice: it waits for the next invoices.
    expect((await inv(ID.pamGrub)).status).toBe("sent");
    const [left] = await db.select().from(prepayments).where(eq(prepayments.id, r.body.prepaymentId));
    expect(left).toMatchObject({ amountCents: 3000, method: "check", status: "open", serviceTypeIds: [], batchId: r.body.batchId, useNow: false });
    // One row on Billing → Payments, both invoices on it.
    const list = (await call("GET", `/payments?customerId=${ID.Pam}`, "office")).body;
    expect(list.rows).toHaveLength(1);
    expect(list.rows[0]).toMatchObject({ amountCents: 12000, methods: ["check"], reference: "1042", memo: "Mailed in", kind: "both", status: "completed", leftCents: 3000, recordedBy: "Olive Office" });
    expect(list.rows[0].invoiceNumbers).toEqual([(await inv(ID.pamFert)).number, (await inv(ID.pamElm)).number].sort((a, b) => a - b));
    const d = (await call("GET", `/payments/detail/${list.rows[0].key}`, "office")).body;
    expect(d.invoices.map((x: any) => x.amountCents).sort()).toEqual([4000, 5000]);
    expect(d.prepayments).toMatchObject([{ amountCents: 3000, leftCents: 3000, services: [] }]);
    // More than an invoice owes is refused.
    expect((await call("POST", "/payments", "office", { customerId: ID.Pam, amountCents: 99999, method: "cash", allocations: [{ invoiceId: ID.pamGrub, amountCents: 99999 }] })).status).toBe(400);
  });

  it("a prepayment for some services at one property: it pays only those, with its discount until the date it ends", async () => {
    await customerWith("Ray", ["5 Pine St", "6 Ash St"]);
    await call("PUT", `/customers/${ID.Ray}/preferred-payment`, "office", { preferredPayment: "check" });
    const grubOpen = await invoiceFor(ID.Ray, ID.Ray0, ID.grub, 8500);
    const fertOpen = await invoiceFor(ID.Ray, ID.Ray0, ID.fert, 5000);
    const otherProp = await invoiceFor(ID.Ray, ID.Ray1, ID.grub, 8500);
    // Grub control at 5 Pine St, $153 paid ahead with 10% off its $85 value ($8.50): it covers $161.50. The discount ends tomorrow.
    expect((await call("POST", "/payments", "office", { customerId: ID.Ray, propertyIds: [ID.Ray0], amountCents: 15300, method: "check", prepayment: { serviceTypeIds: [] } })).status).toBe(400);
    const r = await call("POST", "/payments", "office", {
      customerId: ID.Ray, propertyIds: [ID.Ray0], amountCents: 15300, method: "check", reference: "77",
      prepayment: { serviceTypeIds: [ID.grub], discountKind: "percent", discountValue: 10, discountUntil: plus(today, 1) },
    });
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    const [p] = await db.select().from(prepayments).where(eq(prepayments.id, r.body.prepaymentId));
    expect(p).toMatchObject({ amountCents: 15300, discountCents: 850, coversCents: 16150, serviceTypeIds: [ID.grub], propertyIds: [ID.Ray0], discountUntil: plus(today, 1), useNow: true });
    // The open grub invoice there is paid, its share of the discount spread over all it covers ($85 of $161.50: $4.47);
    // the fertilizer one and the other property's aren't.
    const g = await inv(grubOpen);
    expect(g).toMatchObject({ status: "paid", paidCents: 8053, creditedCents: 447 });
    expect((await inv(fertOpen)).status).toBe("sent");
    expect((await inv(otherProp)).status).toBe("sent");
    // A grub invoice dated after the discount ends: paid from what's left, at full price.
    const late = await invoiceFor(ID.Ray, ID.Ray0, ID.grub, 5000, plus(today, 3));
    const l = await inv(late);
    expect(l).toMatchObject({ status: "paid", paidCents: 5000, creditedCents: 0 });
    // Listed as a prepayment.
    const row = (await call("GET", `/payments?customerId=${ID.Ray}&kind=prepayment`, "office")).body.rows[0];
    expect(row).toMatchObject({ kind: "prepayment", amountCents: 15300, leftCents: 15300 - 8053 - 5000 });
    expect((await call("GET", `/payments/detail/${row.key}`, "office")).body.prepayments[0]).toMatchObject({ services: ["Grub control"], properties: ["5 Pine St, Norman"], discountUntil: plus(today, 1) });
  });

  it("a card on file: the property's own card for that property's invoices; what's left is its own charge", async () => {
    await customerWith("Sue", ["8 Bay St", "9 Cove St"]);
    await call("PUT", `/customers/${ID.Sue}/preferred-payment`, "office", { preferredPayment: "card" });
    const visa = await saveCard(ID.Sue, "pm_visa");
    const mgr = await saveCard(ID.Sue, "pm_mgr");
    // 9 Cove St's property manager pays with their own card.
    expect((await call("PUT", `/customers/${ID.Sue}/payment-methods/${mgr}/properties`, "office", { propertyIds: [ID.Sue1] })).status).toBe(200);
    const pm = (await call("GET", `/customers/${ID.Sue}/payment-methods`, "office")).body;
    expect(pm.methods.find((m: any) => m.id === mgr).properties.map((p: any) => p.id)).toEqual([ID.Sue1]);
    expect(pm.methods.find((m: any) => m.id === visa).isDefault).toBe(true);
    const a = await invoiceFor(ID.Sue, ID.Sue1, ID.fert, 6000);
    const b = await invoiceFor(ID.Sue, ID.Sue1, ID.fert, 4000);
    calls.length = 0;
    const r = await call("POST", "/payments", "office", { customerId: ID.Sue, propertyIds: [ID.Sue1], amountCents: 12500, method: "onfile", allocations: [{ invoiceId: a, amountCents: 6000 }, { invoiceId: b, amountCents: 4000 }] });
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    expect(r.body).toMatchObject({ status: "completed", method: "Visa ·· 1111" });
    const charges = calls.filter((c) => c.path === "/v1/payment_intents" && c.method === "POST");
    expect(charges.map((c) => [c.form.get("amount"), c.form.get("payment_method")?.split("_").slice(0, 2).join("_")])).toEqual([["10000", "pm_mgr"], ["2500", "pm_mgr"]]);
    expect((await inv(a)).status).toBe("paid");
    expect((await inv(b)).status).toBe("paid");
    const row = (await call("GET", `/payments?customerId=${ID.Sue}`, "office")).body.rows;
    expect(row).toHaveLength(1);
    expect(row[0]).toMatchObject({ amountCents: 12500, methods: ["card"], kind: "both", leftCents: 2500 });
    // A declined card says why, and nothing is recorded.
    const declines = await saveCard(ID.Sue, "pm_declines");
    const c = await invoiceFor(ID.Sue, ID.Sue0, ID.fert, 3000);
    const no = await call("POST", "/payments", "office", { customerId: ID.Sue, amountCents: 3000, method: "onfile", paymentMethodId: declines, allocations: [{ invoiceId: c, amountCents: 3000 }] });
    expect(no.status).toBe(400);
    expect(no.body.error).toMatch(/not enough funds/);
    expect((await inv(c)).status).toBe("sent");
  });

  it("a new card: used once and removed, or kept on file for the properties picked", async () => {
    await customerWith("Tom", ["11 Lake St", "12 Hill St"]);
    await call("PUT", `/customers/${ID.Tom}/preferred-payment`, "office", { preferredPayment: "online" });
    const x = await invoiceFor(ID.Tom, ID.Tom0, ID.fert, 5000);
    const newCard = async (pm: string) => {
      const s = await call("POST", "/payments/new-card", "office", { customerId: ID.Tom });
      expect(s.body.clientSecret).toMatch(/^seti_/);
      const si = setups.get(s.body.setupIntentId)!;
      si.status = "succeeded"; si.pm = pmCopy(pm);
      return si.id;
    };
    const once = await call("POST", "/payments", "office", { customerId: ID.Tom, amountCents: 5000, method: "newcard", newCard: { setupIntentId: await newCard("pm_amex"), save: false }, allocations: [{ invoiceId: x, amountCents: 5000 }] });
    expect(once.status, JSON.stringify(once.body)).toBe(200);
    expect((await inv(x)).status).toBe("paid");
    // Used once: nothing kept, and their preference is untouched.
    expect(await db.select().from(customerPaymentMethods).where(eq(customerPaymentMethods.customerId, ID.Tom))).toHaveLength(0);
    expect((await call("GET", `/customers/${ID.Tom}`, "office")).body.preferredPayment).toBe("online");
    // Kept on file for 12 Hill St only.
    const y = await invoiceFor(ID.Tom, ID.Tom1, ID.fert, 4500);
    const kept = await call("POST", "/payments", "office", { customerId: ID.Tom, amountCents: 4500, method: "newcard", newCard: { setupIntentId: await newCard("pm_visa"), save: true, propertyIds: [ID.Tom1] }, allocations: [{ invoiceId: y, amountCents: 4500 }] });
    expect(kept.status, JSON.stringify(kept.body)).toBe(200);
    const saved = await db.select().from(customerPaymentMethods).where(eq(customerPaymentMethods.customerId, ID.Tom));
    expect(saved).toHaveLength(1);
    const [hill] = await db.select({ m: properties.paymentMethodId }).from(properties).where(eq(properties.id, ID.Tom1));
    expect(hill.m).toBe(saved[0].id);
  });

  it("autopay follows the property: its own preferred payment, charged to its own card", async () => {
    await customerWith("Uma", ["14 Bend St", "15 Fork St"]);
    const def = await saveCard(ID.Uma, "pm_visa");
    const own = await saveCard(ID.Uma, "pm_mgr");
    await call("PUT", `/payments/property/${ID.Uma1}`, "office", { paymentMethodId: own });
    calls.length = 0;
    // Autopay (the customer's default preference): 15 Fork St's invoice goes on its own card.
    const a = await invoiceFor(ID.Uma, ID.Uma1, ID.fert, 3000);
    expect((await inv(a)).status).toBe("paid");
    expect(calls.filter((c) => c.path === "/v1/payment_intents" && c.method === "POST").map((c) => c.form.get("payment_method")?.split("_").slice(0, 2).join("_"))).toEqual(["pm_mgr"]);
    // 14 Bend St pays by check: no autopay there.
    await call("PUT", `/payments/property/${ID.Uma0}`, "office", { preferredPayment: "check" });
    const b = await invoiceFor(ID.Uma, ID.Uma0, ID.fert, 3000);
    expect((await inv(b)).status).toBe("sent");
    expect(def).toBeTruthy();
    // Someone else's card can't be given to the property.
    const other = (await db.select().from(customerPaymentMethods).where(eq(customerPaymentMethods.customerId, ID.Sue)))[0].id;
    expect((await call("PUT", `/payments/property/${ID.Uma0}`, "office", { paymentMethodId: other })).status).toBe(400);
  });

  it("the account box: past due, outstanding, paid this year, credit, prepaid and uninvoiced, for a customer or one property", async () => {
    // Finished work not invoiced yet at 2 Elm St.
    const v = await call("POST", "/visits", "owner", { title: "Round", customerId: ID.Pam, propertyId: ID.Pam1, scheduling: "single", date: today, lines: [{ serviceTypeId: ID.fert, description: "Fertilizer", quantity: 1, unitPriceCents: 4200 }] });
    expect((await call("POST", `/visits/${v.body.id}/complete`, "owner", {})).status).toBe(200);
    const all = (await call("GET", `/payments/summary?customerId=${ID.Pam}`, "office")).body;
    expect(all).toMatchObject({ outstandingCents: 8500, paidThisYearCents: 9000, prepaidCents: 3000, uninvoicedCents: 4200, creditCents: 0 });
    const elm = (await call("GET", `/payments/summary?propertyId=${ID.Pam1}`, "office")).body;
    expect(elm).toMatchObject({ outstandingCents: 0, paidThisYearCents: 4000, uninvoicedCents: 4200, prepaidCents: 0 });
    const oak = (await call("GET", `/payments/summary?propertyId=${ID.Pam0}`, "office")).body;
    expect(oak).toMatchObject({ outstandingCents: 8500, paidThisYearCents: 5000, uninvoicedCents: 0 });
  });

  it("Billing → Payments filters: invoice #, customer, address, dates, method, type", async () => {
    const q = async (s: string) => (await call("GET", `/payments?${s}`, "office")).body;
    const n = (await inv(ID.pamElm)).number;
    expect((await q(`invoice=${n}`)).rows.map((r: any) => r.customer.name)).toEqual(["Pam Payer"]);
    expect((await q("method=check&customer=Ray")).rows.map((r: any) => r.customer.name)).toEqual(["Ray Payer"]);
    expect((await q("address=Cove")).rows.map((r: any) => r.customer.name)).toEqual(["Sue Payer"]);
    expect((await q(`from=${plus(today, 5)}`)).rows).toHaveLength(0);
    const cards = await q("method=card");
    expect(cards.rows.every((r: any) => r.methods.includes("card"))).toBe(true);
    expect(cards.total.count).toBe(cards.rows.length);
    expect((await q("kind=prepayment")).rows.map((r: any) => r.customer.name)).toEqual(["Ray Payer"]);
    expect((await q("q=Mailed")).rows.map((r: any) => r.customer.name)).toEqual(["Pam Payer"]);
    expect((await call("GET", "/payments", "office")).status).toBe(200);
  });
});
