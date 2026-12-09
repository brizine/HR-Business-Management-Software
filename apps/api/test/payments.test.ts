/** Taking payments: preferred payment (customer and property), cards per property, the Add Payment box (search, what it shows, cash/check/other, cards on file, new cards, prepayments for some services with a discount that ends), the account box and Billing → Payments, against a pretend Stripe. */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createServer, type Server } from "node:http";
import type { FastifyInstance } from "fastify";
import { eq } from "drizzle-orm";
import { buildApp } from "../src/app";
import { db, pool } from "../src/db";
import { customerPaymentMethods, invoices, prepayments, properties } from "../src/db/schema";
import { setEmailTransport, type EmailMessage } from "../src/lib/channels";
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
      if (req.method === "POST" && p === "/v1/refunds") {
        const pi = intents.get(form.get("payment_intent") ?? "");
        if (!pi) return send(404, { error: { type: "invalid_request_error", message: "No such payment_intent" } });
        const r = { id: `re_${suffix}x${++n}`, object: "refund", amount: Number(form.get("amount") ?? pi.amount), payment_intent: pi.id, status: "succeeded", reason: form.get("reason"), metadata: meta(form), created: Math.floor(Date.now() / 1000) };
        refunds.push(r);
        return send(200, r);
      }
      if (req.method === "GET" && p === "/v1/refunds") return send(200, { object: "list", url: "/v1/refunds", has_more: false, data: refunds.filter((r) => r.payment_intent === form.get("payment_intent")) });
      send(404, { error: { type: "invalid_request_error", message: `Unrecognized request URL (${req.method}: ${p})` } });
    });
  });
}
const refunds: { id: string; object: string; amount: number; payment_intent: string; status: string; reason: string | null; metadata: Record<string, string>; created: number }[] = [];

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

  it("a prepayment for some services at one property: it pays only those, its discount spread over them until it runs out", async () => {
    await customerWith("Ray", ["5 Pine St", "6 Ash St"]);
    await call("PUT", `/customers/${ID.Ray}/preferred-payment`, "office", { preferredPayment: "check" });
    const grubOpen = await invoiceFor(ID.Ray, ID.Ray0, ID.grub, 8500);
    const fertOpen = await invoiceFor(ID.Ray, ID.Ray0, ID.fert, 5000);
    const otherProp = await invoiceFor(ID.Ray, ID.Ray1, ID.grub, 8500);
    // Grub control at 5 Pine St, $153 paid ahead with 10% off its $85 value ($8.50): it covers $161.50.
    expect((await call("POST", "/payments", "office", { customerId: ID.Ray, propertyIds: [ID.Ray0], amountCents: 15300, method: "check", prepayment: { serviceTypeIds: [] } })).status).toBe(400);
    const r = await call("POST", "/payments", "office", {
      customerId: ID.Ray, propertyIds: [ID.Ray0], amountCents: 15300, method: "check", reference: "77",
      prepayment: { serviceTypeIds: [ID.grub], discountKind: "percent", discountValue: 10 },
    });
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    const [p] = await db.select().from(prepayments).where(eq(prepayments.id, r.body.prepaymentId));
    expect(p).toMatchObject({ amountCents: 15300, discountCents: 850, coversCents: 16150, serviceTypeIds: [ID.grub], propertyIds: [ID.Ray0], useNow: true });
    // The open grub invoice there is paid, its share of the discount spread over all it covers ($85 of $161.50: $4.47);
    // the fertilizer one and the other property's aren't.
    const g = await inv(grubOpen);
    expect(g).toMatchObject({ status: "paid", paidCents: 8053, creditedCents: 447 });
    expect((await inv(fertOpen)).status).toBe("sent");
    expect((await inv(otherProp)).status).toBe("sent");
    // A later grub invoice: paid from what's left, with its share of what's left of the discount ($72.47 and $4.03 left: $2.63).
    const late = await invoiceFor(ID.Ray, ID.Ray0, ID.grub, 5000, plus(today, 3));
    const l = await inv(late);
    expect(l).toMatchObject({ status: "paid", paidCents: 4737, creditedCents: 263 });
    // Listed as a prepayment.
    const row = (await call("GET", `/payments?customerId=${ID.Ray}&kind=prepayment`, "office")).body.rows[0];
    expect(row).toMatchObject({ kind: "prepayment", amountCents: 15300, leftCents: 15300 - 8053 - 4737 });
    expect((await call("GET", `/payments/detail/${row.key}`, "office")).body.prepayments[0]).toMatchObject({ services: ["Grub control"], properties: ["5 Pine St, Norman"] });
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

describe("the Payments box on a customer's or a property's page", () => {
  const rows = async (q: string) => (await call("GET", `/payments?${q}`, "office")).body.rows as any[];
  const detail = async (key: string) => (await call("GET", `/payments/detail/${key}`, "office")).body;
  const refund = (invoiceId: string, paymentId: string, who: string, body: object) => call("POST", `/invoices/${invoiceId}/payments/${paymentId}/refund`, who, body);

  beforeAll(async () => {
    await customerWith("Uma", ["1 Refund Rd", "2 Refund Rd"]);
    // No autopay: the card on file is charged only when the office says so.
    await call("PUT", `/customers/${ID.Uma}/preferred-payment`, "office", { preferredPayment: "check" });
    ID.umaA = await invoiceFor(ID.Uma, ID.Uma0, ID.fert, 6000);
    ID.umaB = await invoiceFor(ID.Uma, ID.Uma1, ID.grub, 8500);
  });

  it("lists every payment and prepayment, for the customer or for one property, with how much of each could still go back", async () => {
    // A check for the first property's invoice, a card on file for the second's, and cash paid ahead for fertilizer at both.
    expect((await call("POST", "/payments", "office", { customerId: ID.Uma, amountCents: 6000, method: "check", reference: "2001", allocations: [{ invoiceId: ID.umaA, amountCents: 6000 }] })).status).toBe(200);
    await saveCard(ID.Uma, "pm_visa");
    const card = await call("POST", "/payments", "office", { customerId: ID.Uma, amountCents: 8500, method: "onfile", allocations: [{ invoiceId: ID.umaB, amountCents: 8500 }] });
    expect(card.status, JSON.stringify(card.body)).toBe(200);
    ID.umaC = await invoiceFor(ID.Uma, ID.Uma1, ID.fert, 5000);
    const pp = await call("POST", "/payments", "office", { customerId: ID.Uma, propertyIds: [ID.Uma0, ID.Uma1], amountCents: 20000, method: "cash", prepayment: { serviceTypeIds: [ID.fert] } });
    expect(pp.status, JSON.stringify(pp.body)).toBe(200);
    ID.umaPp = pp.body.prepaymentId;
    expect((await inv(ID.umaC)).status).toBe("paid");

    const all = await rows(`customerId=${ID.Uma}`);
    expect(all).toHaveLength(3);
    const check = all.find((r) => r.methods.includes("check")), byCard = all.find((r) => r.methods.includes("card")), ahead = all.find((r) => r.kind === "prepayment");
    expect(check).toMatchObject({ kind: "payment", amountCents: 6000, refundableCents: 6000, prepaymentNumbers: [], status: "completed" });
    expect(byCard).toMatchObject({ kind: "payment", amountCents: 8500, refundableCents: 8500, methodDetail: "Visa ·· 4242" });
    // The prepayment: what it hasn't used is what could go back.
    const [row] = await db.select().from(prepayments).where(eq(prepayments.id, ID.umaPp));
    expect(ahead).toMatchObject({ amountCents: 20000, leftCents: 15000, refundableCents: 15000, prepaymentNumbers: [row.number], prepaymentLabel: row.description, invoiceNumbers: [] });
    ID.umaCheckKey = check.key; ID.umaCardKey = byCard.key; ID.umaPpKey = ahead.key;

    // One property's: its own invoices' payments, and a prepayment that is for it (also when it's for other properties too).
    expect((await rows(`propertyId=${ID.Uma0}`)).map((r) => r.key).sort()).toEqual([check.key, ahead.key].sort());
    expect((await rows(`propertyId=${ID.Uma1}`)).map((r) => r.key).sort()).toEqual([byCard.key, ahead.key].sort());
  });

  it("a check that was paid back is recorded, part or all of it: nothing is sent, and the invoice owes it again unless it's written off", async () => {
    let d = await detail(ID.umaCheckKey);
    expect(d.invoices).toHaveLength(1);
    const pay = d.invoices[0];
    expect(pay).toMatchObject({ online: false, leftCents: 6000, canRefund: true, canVoid: true, refunds: [] });
    // It's money going back: admins only.
    expect((await refund(ID.umaA, pay.id, "office", { amountCents: 2000 })).status).toBe(403);
    // The day it was paid back is the date of its entry in the books: not in the future, and not before the payment came in.
    expect((await refund(ID.umaA, pay.id, "owner", { amountCents: 2000, paidBackOn: plus(today, 1) })).body.error).toMatch(/can't be in the future/);
    expect((await refund(ID.umaA, pay.id, "owner", { amountCents: 2000, paidBackOn: plus(today, -30) })).body.error).toMatch(/can't be before the payment came in/);
    expect((await refund(ID.umaA, pay.id, "owner", { amountCents: 2000, paidBackOn: "yesterday" })).status).toBe(400);
    const mails: EmailMessage[] = [];
    setEmailTransport({ send: async (m) => { mails.push(m); } });
    calls.length = 0;
    const r = await refund(ID.umaA, pay.id, "owner", { amountCents: 2000, reason: "requested_by_customer", note: "Missed the back yard", paidBack: "Check 3105", paidBackOn: today });
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    expect(r.body).toMatchObject({ status: "succeeded", amountCents: 2000, invoice: { status: "partial", paidCents: 4000, balanceCents: 2000 } });
    // Crewdesk sent no money and no email: the office hands it over.
    expect(calls.filter((c) => c.path === "/v1/refunds")).toHaveLength(0);
    expect(mails).toHaveLength(0);
    setEmailTransport({ send: async () => {} });
    d = await detail(ID.umaCheckKey);
    expect(d.invoices[0]).toMatchObject({ refundedCents: 2000, leftCents: 4000, canRefund: true, canVoid: false });
    expect(d.invoices[0].refunds).toMatchObject([{ amountCents: 2000, status: "succeeded", how: "recorded", reason: "requested_by_customer", note: "Paid back: Check 3105 · Missed the back yard", refundedOn: today }]);
    expect((await rows(`customerId=${ID.Uma}`)).find((x) => x.key === ID.umaCheckKey)).toMatchObject({ refundedCents: 2000, refundableCents: 4000, status: "partly_refunded" });
    // The customer sees it on their invoice too, with the rest of its payments.
    expect((await inv(ID.umaA)).payments[0].refunds).toHaveLength(1);
    // Part of it has gone back, so it can't be voided; and no more than what's left can go back.
    const no = await call("POST", `/invoices/${ID.umaA}/payments/${pay.id}/void`, "office");
    expect(no.status).toBe(400);
    expect(no.body.error).toMatch(/can't be voided/);
    expect((await refund(ID.umaA, pay.id, "owner", { amountCents: 4001 })).body.error).toMatch(/more than the \$40\.00 left/);
    // The rest, written off: a credit for it goes on the invoice, so the customer doesn't owe it again.
    const rest = await refund(ID.umaA, pay.id, "owner", { writeOff: true, paidBack: "Cash" });
    expect(rest.body).toMatchObject({ status: "succeeded", amountCents: 4000, invoice: { paidCents: 0, creditedCents: 4000, balanceCents: 2000 } });
    expect((await rows(`customerId=${ID.Uma}`)).find((x) => x.key === ID.umaCheckKey)).toMatchObject({ refundedCents: 6000, refundableCents: 0, status: "refunded" });
    expect((await refund(ID.umaA, pay.id, "owner", {})).body.error).toMatch(/already fully refunded/);
  });

  it("a card payment goes back through Stripe from the same place", async () => {
    let d = await detail(ID.umaCardKey);
    const pay = d.invoices[0];
    expect(pay).toMatchObject({ online: true, leftCents: 8500, canRefund: true, canVoid: false, refunds: [] });
    calls.length = 0;
    const r = await refund(ID.umaB, pay.id, "owner", { amountCents: 3500, reason: "duplicate", paidBack: "ignored for a card" });
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    expect(r.body).toMatchObject({ status: "succeeded", amountCents: 3500, invoice: { status: "partial", balanceCents: 3500 } });
    const made = calls.find((c) => c.method === "POST" && c.path === "/v1/refunds")!;
    expect([made.form.get("amount"), made.form.get("reason"), made.form.get("metadata[crewdeskPaymentId]")]).toEqual(["3500", "duplicate", pay.id]);
    d = await detail(ID.umaCardKey);
    expect(d.invoices[0]).toMatchObject({ refundedCents: 3500, leftCents: 5000, canRefund: true });
    expect(d.invoices[0].refunds).toMatchObject([{ amountCents: 3500, how: "crewdesk", note: null }]);
    expect((await rows(`propertyId=${ID.Uma1}`)).find((x) => x.key === ID.umaCardKey)).toMatchObject({ refundableCents: 5000, status: "partly_refunded" });
  });

  it("a prepayment shows the invoices it paid: taking one back puts that money on it again, and the rest is refunded", async () => {
    let d = await detail(ID.umaPpKey);
    expect(d.prepayments).toHaveLength(1);
    expect(d.prepayments[0]).toMatchObject({ leftCents: 15000, online: false, canRefund: true, services: ["Fertilizer"], properties: ["1 Refund Rd, Norman", "2 Refund Rd, Norman"] });
    expect(d.prepayments[0].paid).toMatchObject([{ invoiceId: ID.umaC, invoiceNumber: (await inv(ID.umaC)).number, amountCents: 5000 }]);
    const used = d.prepayments[0].paid[0];
    // What a prepayment paid isn't a payment to refund by itself: it goes back to the prepayment first.
    const no = await refund(ID.umaC, used.paymentId, "owner", {});
    expect(no.status).toBe(400);
    expect(no.body.error).toMatch(/paid from a prepayment/);
    expect((await call("POST", `/invoices/${ID.umaC}/payments/${used.paymentId}/void`, "office")).status).toBe(200);
    d = await detail(ID.umaPpKey);
    expect(d.prepayments[0]).toMatchObject({ leftCents: 20000, paid: [] });
    expect((await inv(ID.umaC)).status).toBe("sent");
    // All of it, paid back in cash.
    const back = await call("POST", `/prepayments/${ID.umaPp}/refund`, "owner", { reference: "Cash" });
    expect(back.body).toMatchObject({ status: "closed", refundedCents: 20000 });
    expect((await rows(`customerId=${ID.Uma}`)).find((x) => x.key === ID.umaPpKey)).toMatchObject({ leftCents: 0, refundableCents: 0, refundedCents: 20000, status: "refunded" });
    expect((await detail(ID.umaPpKey)).prepayments[0]).toMatchObject({ status: "closed", canRefund: false });
  });
});
