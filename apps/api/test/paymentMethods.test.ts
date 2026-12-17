/** Cards and bank accounts on file: saving (office and portal), default, remove, charging an invoice, autopay, the list filter, webhooks, against a pretend Stripe. */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createServer, type Server } from "node:http";
import type { FastifyInstance } from "fastify";
import Stripe from "stripe";
import { sql } from "drizzle-orm";
import { buildApp } from "../src/app";
import { db, pool } from "../src/db";
import { setEmailTransport, type EmailMessage } from "../src/lib/channels";
import { flushBillingSync } from "../src/lib/billingSync";
import { flushNotifications, setPushTransport } from "../src/lib/notify";
import { refreshExpiredCards } from "../src/lib/paymentMethods";
import { autopayWording } from "@crewdesk/shared";

/* ── A pretend Stripe ── */
const WEBHOOK_SECRET = "whsec_pm_secret";
const suffix = Date.now();
let n = 0;
const calls: { method: string; path: string; form: URLSearchParams }[] = [];
type PM = { id: string; object: "payment_method"; type: string; card?: object; us_bank_account?: object; customer?: string | null };
const PMS: Record<string, PM> = {
  pm_visa: { id: "pm_visa", object: "payment_method", type: "card", card: { brand: "visa", last4: "4242", exp_month: 4, exp_year: 2031 } },
  pm_declines: { id: "pm_declines", object: "payment_method", type: "card", card: { brand: "mastercard", last4: "0341", exp_month: 1, exp_year: 2032 } },
  pm_bank: { id: "pm_bank", object: "payment_method", type: "us_bank_account", us_bank_account: { bank_name: "Arvest Bank", account_type: "checking", last4: "6789" } },
  pm_renewed: { id: "pm_renewed", object: "payment_method", type: "card", card: { brand: "visa", last4: "1111", exp_month: 1, exp_year: 2031 } },
  pm_dee: { id: "pm_dee", object: "payment_method", type: "card", card: { brand: "visa", last4: "5556", exp_month: 3, exp_year: 2032 } },
  pm_dee2: { id: "pm_dee2", object: "payment_method", type: "card", card: { brand: "mastercard", last4: "4444", exp_month: 9, exp_year: 2032 } },
  // Paying from the pay page with what's on file.
  pm_pick_visa: { id: "pm_pick_visa", object: "payment_method", type: "card", card: { brand: "visa", last4: "7001", exp_month: 5, exp_year: 2033 } },
  pm_pick_bank: { id: "pm_pick_bank", object: "payment_method", type: "us_bank_account", us_bank_account: { bank_name: "First Fidelity", account_type: "checking", last4: "2200" } },
  pm_pick_3ds: { id: "pm_pick_3ds", object: "payment_method", type: "card", card: { brand: "visa", last4: "3184", exp_month: 5, exp_year: 2033 } },
  pm_declines_pick: { id: "pm_declines_pick", object: "payment_method", type: "card", card: { brand: "mastercard", last4: "0342", exp_month: 5, exp_year: 2033 } },
  pm_pick_other: { id: "pm_pick_other", object: "payment_method", type: "card", card: { brand: "visa", last4: "8808", exp_month: 5, exp_year: 2033 } },
  pm_pick_rental: { id: "pm_pick_rental", object: "payment_method", type: "card", card: { brand: "amex", last4: "0005", exp_month: 5, exp_year: 2033 } },
  // Saved through a "set up autopay" or "add a card" link.
  pm_link_visa: { id: "pm_link_visa", object: "payment_method", type: "card", card: { brand: "visa", last4: "9101", exp_month: 6, exp_year: 2033 } },
  pm_link_old: { id: "pm_link_old", object: "payment_method", type: "card", card: { brand: "mastercard", last4: "9102", exp_month: 6, exp_year: 2033 } },
  pm_link_bank: { id: "pm_link_bank", object: "payment_method", type: "us_bank_account", us_bank_account: { bank_name: "BancFirst", account_type: "checking", last4: "9103" } },
  pm_link_ola: { id: "pm_link_ola", object: "payment_method", type: "card", card: { brand: "visa", last4: "9109", exp_month: 6, exp_year: 2033 } },
  pm_link_rae: { id: "pm_link_rae", object: "payment_method", type: "us_bank_account", us_bank_account: { bank_name: "MidFirst", account_type: "checking", last4: "9110" } },
  pm_link_una: { id: "pm_link_una", object: "payment_method", type: "us_bank_account", us_bank_account: { bank_name: "MidFirst", account_type: "checking", last4: "9111" } },
  pm_link_ten1: { id: "pm_link_ten1", object: "payment_method", type: "card", card: { brand: "visa", last4: "9112", exp_month: 6, exp_year: 2033 } },
  pm_link_ten2: { id: "pm_link_ten2", object: "payment_method", type: "card", card: { brand: "mastercard", last4: "9113", exp_month: 6, exp_year: 2033 } },
  pm_link_ned: { id: "pm_link_ned", object: "payment_method", type: "card", card: { brand: "visa", last4: "9104", exp_month: 6, exp_year: 2033 } },
  pm_link_q1: { id: "pm_link_q1", object: "payment_method", type: "card", card: { brand: "visa", last4: "9105", exp_month: 6, exp_year: 2033 } },
  pm_link_q2: { id: "pm_link_q2", object: "payment_method", type: "card", card: { brand: "discover", last4: "9106", exp_month: 6, exp_year: 2033 } },
  pm_link_q3: { id: "pm_link_q3", object: "payment_method", type: "card", card: { brand: "amex", last4: "9107", exp_month: 6, exp_year: 2033 } },
  pm_link_q4: { id: "pm_link_q4", object: "payment_method", type: "card", card: { brand: "visa", last4: "9108", exp_month: 6, exp_year: 2033 } },
  pm_after_hal: { id: "pm_after_hal", object: "payment_method", type: "card", card: { brand: "visa", last4: "9120", exp_month: 6, exp_year: 2033 } },
  // Told to the office (office notices).
  pm_note_ivy: { id: "pm_note_ivy", object: "payment_method", type: "card", card: { brand: "visa", last4: "1201", exp_month: 7, exp_year: 2033 } },
  pm_note_jo: { id: "pm_note_jo", object: "payment_method", type: "card", card: { brand: "visa", last4: "1202", exp_month: 7, exp_year: 2033 } },
  pm_note_kim: { id: "pm_note_kim", object: "payment_method", type: "card", card: { brand: "mastercard", last4: "1203", exp_month: 7, exp_year: 2033 } },
  pm_note_lou: { id: "pm_note_lou", object: "payment_method", type: "card", card: { brand: "visa", last4: "1204", exp_month: 7, exp_year: 2033 } },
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
      if (req.method === "GET" && /^\/v1\/payment_methods\/[^/]+$/.test(p)) {
        const id = p.split("/")[3];
        return PMS[id] ? send(200, PMS[id]) : send(404, { error: { type: "invalid_request_error", code: "resource_missing", message: "No such PaymentMethod" } });
      }
      if (req.method === "POST" && p === "/v1/payment_intents") {
        const pm = form.get("payment_method") ?? "pm_visa";
        const pi = { id: `pi_${suffix}x${++n}`, amount: Number(form.get("amount")), status: "requires_payment_method", metadata: meta(form), pm, setup_future_usage: form.get("setup_future_usage") ?? undefined };
        if (form.get("confirm") === "true") {
          if (pm.startsWith("pm_declines")) return send(402, { error: { type: "card_error", code: "card_declined", decline_code: "insufficient_funds", message: "Your card has insufficient funds.", payment_intent: { ...piBody({ ...pi, status: "requires_payment_method" }) } } });
          // pm_pick_3ds: the card's bank wants the customer to approve it first.
          pi.status = pm === "pm_pick_3ds" ? "requires_action" : PMS[pm]?.type === "us_bank_account" ? "processing" : "succeeded";
        }
        intents.set(pi.id, pi);
        return send(200, piBody(pi));
      }
      if (req.method === "POST" && /^\/v1\/payment_intents\/[^/]+$/.test(p)) {
        const pi = intents.get(p.split("/")[3]);
        if (!pi) return send(404, { error: { type: "invalid_request_error", message: "No such payment_intent" } });
        Object.assign(pi.metadata, meta(form));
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
const email = (x: string) => `${x}-${suffix}@pm.test`;
const T: Record<string, string> = {};
const ID: Record<string, string> = {};
const sent: EmailMessage[] = [];
let companyId = "";

async function call(method: string, url: string, who: string | null, payload?: unknown, cookie?: string) {
  const headers: Record<string, string> = cookie ? { "x-crewdesk-client": "web" } : {};
  if (who) headers.authorization = `Bearer ${T[who]}`;
  const res = await app.inject({ method: method as never, url, payload: payload as never, headers, cookies: cookie ? { crewdesk_portal: cookie } : undefined });
  let body: any = null;
  try { body = res.json(); } catch { body = null; }
  return { status: res.statusCode, body, cookies: res.cookies };
}
async function webhook(type: string, object: unknown) {
  const payload = JSON.stringify({ id: `evt_${++n}`, object: "event", type, data: { object } });
  const header = new Stripe("sk_test_x").webhooks.generateTestHeaderString({ payload, secret: WEBHOOK_SECRET });
  return (await app.inject({ method: "POST", url: `/stripe/webhook/${companyId}`, payload, headers: { "content-type": "application/json", "stripe-signature": header } })).statusCode;
}
async function signInPortal(addr: string) {
  sent.length = 0;
  await db.execute(sql`delete from portal_codes where email = ${addr}`);
  await call("POST", "/portal/start", null, { email: addr, companyId });
  const code = sent.find((m) => m.to === addr)!.subject.match(/^(\d{6})/)![1];
  const v = await call("POST", "/portal/verify", null, { email: addr, code, companyId });
  return v.cookies.find((c) => c.name === "crewdesk_portal")!.value;
}
async function sentInvoice(customerId: string, cents: number) {
  const inv = await call("POST", "/invoices", "owner", { customerId, lines: [{ description: "Lawn service", quantity: 1, unitPriceCents: cents }] });
  const s = await call("POST", `/invoices/${inv.body.id}/send`, "owner", { via: ["paper"] });
  return { id: inv.body.id as string, send: s.body };
}
const listNames = async (filters: unknown) => (await call("GET", `/customers?status=all&filters=${encodeURIComponent(JSON.stringify(filters))}`, "office")).body.rows.map((r: any) => r.name).sort();

beforeAll(async () => {
  server = fakeStripe();
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", () => r()));
  const addr = server.address();
  process.env.STRIPE_API_HOST = "127.0.0.1";
  process.env.STRIPE_API_PORT = String(typeof addr === "object" && addr ? addr.port : 0);
  process.env.STRIPE_API_PROTOCOL = "http";
  process.env.PUBLIC_API_URL = "https://crew.example.test/api";
  setPushTransport({ send: async (m) => m.map(() => ({ status: "ok" as const, id: "x" })) });
  setEmailTransport({ send: async (m) => { sent.push(m); } });
  app = await buildApp({ logger: false });
  T.owner = (await app.inject({ method: "POST", url: "/auth/signup", payload: { companyName: "Card Co", firstName: "Cara", lastName: "Owner", email: email("owner"), password: "password123" } })).json().token;
  await call("PUT", "/auth/policy", "owner", { twoFactorRequiredFor: "none" });
  await call("PUT", "/company", "owner", { name: "Card Co", addressLine1: "1 Main", city: "Norman", state: "OK", zip: "73069", email: "office@pm.test", timezone: "America/Chicago" });
  companyId = (await call("GET", "/auth/me", "owner")).body.company.id;
  await call("POST", "/employees", "owner", { firstName: "Olive", lastName: "Office", email: email("office"), password: "password123", role: "manager" });
  T.office = (await app.inject({ method: "POST", url: "/auth/login", payload: { email: email("office"), password: "password123" } })).json().token;
  ID.ann = (await call("POST", "/customers", "owner", { firstName: "Ann", lastName: "Apple", email: email("ann") })).body.id;
  ID.bob = (await call("POST", "/customers", "owner", { firstName: "Bob", lastName: "Berry", email: email("bob") })).body.id;
  ID.cat = (await call("POST", "/customers", "owner", { firstName: "Cat", lastName: "Cole", email: email("cat") })).body.id;
  // New customers start on Autopay (Preferred Payment); these start on card on file, so autopay is turned on here.
  for (const c of [ID.ann, ID.bob, ID.cat]) expect((await call("PUT", `/customers/${c}/preferred-payment`, "owner", { preferredPayment: "card" })).body).toEqual({ preferredPayment: "card", autopay: false });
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

describe("cards and bank accounts on file", () => {
  it("needs Stripe connected", async () => {
    expect((await call("GET", `/customers/${ID.ann}/payment-methods`, "office")).body).toMatchObject({ stripe: null, methods: [], autopay: false });
    expect((await call("POST", `/customers/${ID.ann}/payment-methods/setup`, "office")).status).toBe(400);
    expect((await call("PUT", "/stripe/settings", "owner", { publishableKey: "pk_test_abcdefghij", secretKey: "sk_test_good" })).status).toBe(200);
  });

  it("office saves a card (cards only); the first is the default; autopay needs one", async () => {
    expect((await call("PUT", `/customers/${ID.ann}/autopay`, "office", { on: true })).status).toBe(400);
    const s = await call("POST", `/customers/${ID.ann}/payment-methods/setup`, "office");
    expect(s.body.clientSecret).toMatch(/^seti_/);
    const si = setups.get(s.body.setupIntentId)!;
    expect(si.types).toEqual(["card"]);
    // Not finished yet: nothing saved.
    expect((await call("POST", `/customers/${ID.ann}/payment-methods/finish`, "office", { setupIntentId: si.id })).body).toMatchObject({ status: "requires_payment_method", method: null });
    si.status = "succeeded"; si.pm = "pm_visa";
    const f = await call("POST", `/customers/${ID.ann}/payment-methods/finish`, "office", { setupIntentId: si.id });
    expect(f.body.method).toMatchObject({ label: "Visa ·· 4242", isDefault: true, addedBy: "office", expMonth: 4, expYear: 2031 });
    // Someone else's setup can't be finished on this customer.
    expect((await call("POST", `/customers/${ID.bob}/payment-methods/finish`, "office", { setupIntentId: si.id })).status).toBe(404);
    expect((await call("PUT", `/customers/${ID.ann}/autopay`, "office", { on: true })).body).toEqual({ ok: true, autopay: true });
  });

  it("charges an invoice to the card on file; a decline says why", async () => {
    const { id } = await sentInvoice(ID.ann, 5000);
    // Autopay already paid it on send.
    const inv = (await call("GET", `/invoices/${id}`, "office")).body;
    expect(inv.status).toBe("paid");
    const pi = calls.filter((c) => c.path === "/v1/payment_intents" && c.method === "POST").at(-1)!;
    expect(pi.form.get("off_session")).toBe("true");
    expect(pi.form.get("metadata[autopay]")).toBe("1");
    expect(sent.some((m) => /Payment received/.test(m.subject) && m.to === email("ann"))).toBe(true);
    // Nothing owed now.
    expect((await call("POST", `/invoices/${id}/charge`, "office", {})).status).toBe(400);
    // Bob: no card on file.
    const bob = await sentInvoice(ID.bob, 3000);
    expect((await call("POST", `/invoices/${bob.id}/charge`, "office", {})).body.error).toMatch(/no card or bank account on file/);
  });

  it("portal: save a bank account, save-for-next-time when paying, default, remove; staff viewing can't change them", async () => {
    const cookie = await signInPortal(email("bob"));
    const s = await call("POST", `/portal/customers/${ID.bob}/payment-methods/setup`, null, {}, cookie);
    const si = setups.get(s.body.setupIntentId)!;
    expect(si.types).toEqual(["card", "us_bank_account"]);
    expect((await call("POST", `/portal/customers/${ID.ann}/payment-methods/setup`, null, {}, cookie)).status).toBe(404);
    si.status = "succeeded"; si.pm = "pm_bank";
    // The webhook saves it even if the browser never comes back.
    expect(await webhook("setup_intent.succeeded", { id: si.id, object: "setup_intent", metadata: si.metadata })).toBe(200);
    let me = (await call("GET", "/portal/me", null, undefined, cookie)).body;
    expect(me.customers[0].paymentMethods).toMatchObject([{ label: "Arvest Bank checking ·· 6789", isDefault: true, type: "ach" }]);
    // Paying an invoice with "save for next time".
    const { id } = await sentInvoice(ID.bob, 2000);
    const pay = await call("POST", `/portal/invoices/${id}/pay`, null, { save: true }, cookie);
    const pi = intents.get(pay.body.paymentIntentId)!;
    expect(pi.setup_future_usage).toBe("off_session");
    pi.status = "succeeded"; pi.pm = "pm_declines";
    await call("POST", `/portal/invoices/${id}/pay/confirm`, null, { paymentIntentId: pi.id }, cookie);
    me = (await call("GET", "/portal/me", null, undefined, cookie)).body;
    expect(me.customers[0].paymentMethods.map((m: any) => m.label)).toEqual(["Arvest Bank checking ·· 6789", "Mastercard ·· 0341"]);
    const card = me.customers[0].paymentMethods[1];
    expect((await call("POST", `/portal/customers/${ID.bob}/payment-methods/${card.id}/default`, null, {}, cookie)).status).toBe(200);
    expect((await call("PUT", `/portal/customers/${ID.bob}/autopay`, null, { on: true }, cookie)).body.autopay).toBe(true);
    // A charge on the default (the card that declines) fails with the reason; the bank account works and is "on its way".
    const owed = await sentInvoice(ID.bob, 4500);
    expect(owed.send.autopay).toMatchObject({ ok: false });
    expect(owed.send.autopay.error).toMatch(/Mastercard ·· 0341: Declined: not enough funds/);
    const after = (await call("GET", `/invoices/${owed.id}`, "office")).body;
    expect(after.autopayError).toMatch(/not enough funds/);
    const methods = (await call("GET", `/customers/${ID.bob}/payment-methods`, "office")).body.methods;
    const bank = methods.find((m: any) => m.type === "ach");
    const charged = await call("POST", `/invoices/${owed.id}/charge`, "office", { methodId: bank.id });
    expect(charged.body).toMatchObject({ status: "pending", method: "Arvest Bank checking ·· 6789", amountCents: 4500 });
    expect((await call("POST", `/invoices/${owed.id}/charge`, "office", { methodId: bank.id })).body.error).toMatch(/already on its way/);
    // Remove the card: the bank account becomes the default again.
    expect((await call("DELETE", `/portal/customers/${ID.bob}/payment-methods/${card.id}`, null, undefined, cookie)).status).toBe(200);
    me = (await call("GET", "/portal/me", null, undefined, cookie)).body;
    expect(me.customers[0].paymentMethods).toMatchObject([{ type: "ach", isDefault: true }]);
  });

  it("card and ACH are separate: autopay by card charges only a card, autopay ACH only a bank account", async () => {
    // Bob's card went (above): card autopay had nothing left to charge, so it turned off, to card on file.
    let r = (await call("GET", `/customers/${ID.bob}/payment-methods`, "office")).body;
    expect(r).toMatchObject({ preferredPayment: "card", autopay: false });
    expect((await call("PUT", `/customers/${ID.bob}/preferred-payment`, "office", { preferredPayment: "autopay_ach" })).body).toEqual({ preferredPayment: "autopay_ach", autopay: true });
    const byBank = await sentInvoice(ID.bob, 3100);
    expect(byBank.send.autopay).toMatchObject({ ok: true });
    expect((await call("GET", `/invoices/${byBank.id}`, "office")).body.payments).toEqual([expect.objectContaining({ method: "ach", amountCents: 3100 })]);
    // Autopay by card with only a bank account on file charges nothing.
    await call("PUT", `/customers/${ID.bob}/preferred-payment`, "office", { preferredPayment: "autopay" });
    expect((await sentInvoice(ID.bob, 1200)).send.autopay).toBeNull();
    // The autopay tick box keeps the kind: off is ACH on file; on again, from the default (a bank account), is autopay ACH.
    await call("PUT", `/customers/${ID.bob}/preferred-payment`, "office", { preferredPayment: "autopay_ach" });
    await call("PUT", `/customers/${ID.bob}/autopay`, "office", { on: false });
    expect((await call("GET", `/customers/${ID.bob}/payment-methods`, "office")).body).toMatchObject({ preferredPayment: "ach", autopay: false });
    await call("PUT", `/customers/${ID.bob}/preferred-payment`, "office", { preferredPayment: "check" });
    await call("PUT", `/customers/${ID.bob}/autopay`, "office", { on: true });
    r = (await call("GET", `/customers/${ID.bob}/payment-methods`, "office")).body;
    expect(r).toMatchObject({ preferredPayment: "autopay_ach", autopay: true });
    expect((await call("PUT", `/customers/${ID.bob}/preferred-payment`, "office", { preferredPayment: "venmo" })).status).toBe(400);
  });

  it("detached in Stripe: forgotten here, and autopay stops with nothing left (autopay ACH becomes ACH on file)", async () => {
    expect(await webhook("payment_method.detached", { id: "pm_bank", object: "payment_method" })).toBe(200);
    const r = (await call("GET", `/customers/${ID.bob}/payment-methods`, "office")).body;
    expect(r).toMatchObject({ methods: [], autopay: false, preferredPayment: "ach" });
  });

  it("list filters and columns: payment method on file, autopay", async () => {
    expect(await listNames([{ f: "paymentOnFile", op: "is", v: ["card"] }])).toEqual(["Ann Apple"]);
    expect(await listNames([{ f: "paymentOnFile", op: "is", v: ["none"] }])).toEqual(["Bob Berry", "Cat Cole"]);
    expect(await listNames([{ f: "paymentOnFile", op: "isnot", v: ["none"] }])).toEqual(["Ann Apple"]);
    expect(await listNames([{ f: "autopay", op: "yes" }])).toEqual(["Ann Apple"]);
    const row = (await call("GET", "/customers?status=all&q=Apple", "office")).body.rows[0];
    expect(row).toMatchObject({ autopay: true, onFile: "card|visa|||4242" });
    // Office removes Ann's card.
    const m = (await call("GET", `/customers/${ID.ann}/payment-methods`, "office")).body.methods[0];
    expect((await call("DELETE", `/customers/${ID.ann}/payment-methods/${m.id}`, "office")).status).toBe(200);
    expect(await listNames([{ f: "autopay", op: "yes" }])).toEqual([]);
  });
  it("a card its bank replaced isn't refused as expired: Stripe is asked first, and its notices and a nightly check keep the date right", async () => {
    const s = await call("POST", `/customers/${ID.cat}/payment-methods/setup`, "office");
    const si = setups.get(s.body.setupIntentId)!;
    si.status = "succeeded"; si.pm = "pm_renewed";
    expect((await call("POST", `/customers/${ID.cat}/payment-methods/finish`, "office", { setupIntentId: si.id })).body.method).toMatchObject({ label: "Visa ·· 1111", expYear: 2031 });
    const stale = (month: number, year: number) => db.execute(sql`update customer_payment_methods set exp_month = ${month}, exp_year = ${year} where stripe_payment_method_id = 'pm_renewed'`);
    const onFile = async () => (await call("GET", `/customers/${ID.cat}/payment-methods`, "office")).body.methods[0];

    // The date on file ran out, but Stripe has the bank's replacement (2031): the charge goes through and the date here follows.
    await stale(1, 2020);
    expect(await onFile()).toMatchObject({ expired: true });
    const inv = await sentInvoice(ID.cat, 2500);
    const lookups = () => calls.filter((c) => c.method === "GET" && c.path === "/v1/payment_methods/pm_renewed").length;
    const before = lookups();
    const charged = await call("POST", `/invoices/${inv.id}/charge`, "office", {});
    expect(charged.status, JSON.stringify(charged.body)).toBe(200);
    expect(lookups()).toBe(before + 1);
    expect(await onFile()).toMatchObject({ expired: false, expMonth: 1, expYear: 2031 });
    // A card that isn't past its date isn't looked up.
    const again = await sentInvoice(ID.cat, 1500);
    expect((await call("POST", `/invoices/${again.id}/charge`, "office", {})).status).toBe(200);
    expect(lookups()).toBe(before + 1);

    // Stripe shows it expired too: refused, in plain words, without a charge being tried.
    PMS.pm_renewed.card = { brand: "visa", last4: "1111", exp_month: 1, exp_year: 2020 };
    await stale(1, 2020);
    const third = await sentInvoice(ID.cat, 1800);
    const tries = calls.filter((c) => c.method === "POST" && c.path === "/v1/payment_intents").length;
    const refused = await call("POST", `/invoices/${third.id}/charge`, "office", {});
    expect(refused.status).toBe(400);
    expect(refused.body.error).toMatch(/Visa ·· 1111 has expired/);
    expect(calls.filter((c) => c.method === "POST" && c.path === "/v1/payment_intents").length).toBe(tries);

    // Stripe's notice that the bank sent a replacement: new last 4 and date, kept here.
    expect(await webhook("payment_method.automatically_updated", { id: "pm_renewed", object: "payment_method", type: "card", card: { brand: "visa", last4: "2222", exp_month: 6, exp_year: 2033 } })).toBe(200);
    expect(await onFile()).toMatchObject({ label: "Visa ·· 2222", expired: false, expMonth: 6, expYear: 2033 });

    // The nightly check: a card whose date ran out last month is read back from Stripe.
    PMS.pm_renewed.card = { brand: "visa", last4: "2222", exp_month: 6, exp_year: 2033 };
    const now = new Date(), last = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - 1, 1));
    await stale(last.getUTCMonth() + 1, last.getUTCFullYear());
    expect((await refreshExpiredCards(now.toISOString().slice(0, 10))).renewed).toBeGreaterThanOrEqual(1);
    expect(await onFile()).toMatchObject({ expired: false, expYear: 2033 });
    // Taken off again, so the next run of these tests starts clean.
    expect((await call("DELETE", `/customers/${ID.cat}/payment-methods/${(await onFile()).id}`, "office")).status).toBe(200);
  });
  it("keeps a record of automatic payments: who turned them on or off, when, from what device, and the words agreed to", async () => {
    // A new customer starts on Autopay; nothing is on record until a card is on file and someone agrees.
    ID.dee = (await call("POST", "/customers", "owner", { firstName: "Dee", lastName: "Dale", email: email("dee") })).body.id;
    const record = async () => (await call("GET", `/customers/${ID.dee}/payment-methods`, "office")).body.consents as any[];
    expect((await call("GET", `/customers/${ID.dee}/payment-methods`, "office")).body).toMatchObject({ autopay: true, preferredPayment: "autopay", consents: [] });
    const words = autopayWording("Card Co");
    expect(words).toMatch(/^I authorize Card Co to charge the payment method I have on file automatically for each invoice when it is sent/);

    // In the portal: the page is given the words, and saving a card with the box ticked puts their agreement on record.
    const cookie = await signInPortal(email("dee"));
    const me = (await call("GET", "/portal/me", null, undefined, cookie)).body;
    expect(me.payments.autopayWording).toBe(words);
    expect(me.customers[0].autopay).toBe(true);
    const s = await call("POST", `/portal/customers/${ID.dee}/payment-methods/setup`, null, {}, cookie);
    const si = setups.get(s.body.setupIntentId)!;
    si.status = "succeeded"; si.pm = "pm_dee";
    expect((await call("POST", `/portal/customers/${ID.dee}/payment-methods/finish`, null, { setupIntentId: si.id, autopay: true }, cookie)).body.method).toMatchObject({ label: "Visa ·· 5556" });
    let log = await record();
    expect(log).toHaveLength(1);
    expect(log[0]).toMatchObject({ kind: "autopay", granted: true, source: "portal", byName: null, method: "Visa ·· 5556", wording: words, ip: "127.0.0.1" });
    expect(log[0].userAgent).toBeTruthy();
    expect(Date.now() - +new Date(log[0].at)).toBeLessThan(60_000);

    // They turn it off themselves, then the office turns it on by phone: each is its own entry, and the office's has no device.
    expect((await call("PUT", `/portal/customers/${ID.dee}/autopay`, null, { on: false }, cookie)).body.autopay).toBe(false);
    expect((await record())[0]).toMatchObject({ granted: false, source: "portal", wording: null, ip: "127.0.0.1" });
    expect((await call("PUT", `/customers/${ID.dee}/autopay`, "office", { on: true })).body.autopay).toBe(true);
    expect((await record())[0]).toMatchObject({ granted: true, source: "office", byName: "Olive Office", ip: null, wording: null, method: "Visa ·· 5556" });

    // Preferred payment: recorded when it starts or stops automatic payments, not otherwise.
    await call("PUT", `/customers/${ID.dee}/preferred-payment`, "office", { preferredPayment: "check" });
    expect((await record())[0]).toMatchObject({ granted: false, source: "office", byName: "Olive Office", wording: "Preferred payment set to Check." });
    const n = (await record()).length;
    await call("PUT", `/customers/${ID.dee}/preferred-payment`, "office", { preferredPayment: "cash" });
    expect(await record()).toHaveLength(n);

    // Paying an invoice with "save for next time" and the automatic payments box ticked: on record when the card is saved, once.
    const inv = await sentInvoice(ID.dee, 2100);
    const pay = await call("POST", `/portal/invoices/${inv.id}/pay`, null, { save: true, autopay: true }, cookie);
    const pi = intents.get(pay.body.paymentIntentId)!;
    expect(pi.metadata).toMatchObject({ crewdeskAutopay: "1", crewdeskVia: "portal", crewdeskIp: "127.0.0.1" });
    pi.status = "succeeded"; pi.pm = "pm_dee2";
    await call("POST", `/portal/invoices/${inv.id}/pay/confirm`, null, { paymentIntentId: pi.id }, cookie);
    expect(await webhook("payment_intent.succeeded", { id: pi.id, object: "payment_intent" })).toBe(200);
    log = await record();
    expect(log).toHaveLength(n + 1);
    expect(log[0]).toMatchObject({ granted: true, source: "portal", wording: words, ip: "127.0.0.1" });
    expect((await call("GET", `/customers/${ID.dee}/payment-methods`, "office")).body).toMatchObject({ autopay: true, preferredPayment: "autopay" });
    // The invoice page tells the pay form where the box starts.
    expect((await call("GET", `/portal/invoices/${inv.id}`, null, undefined, cookie)).body.invoice.customer.autopay).toBe(true);

    // A card the office saves while automatic payments are on is noted too.
    const os = await call("POST", `/customers/${ID.dee}/payment-methods/setup`, "office");
    const osi = setups.get(os.body.setupIntentId)!;
    osi.status = "succeeded"; osi.pm = "pm_renewed";
    await call("POST", `/customers/${ID.dee}/payment-methods/finish`, "office", { setupIntentId: osi.id });
    expect((await record())[0]).toMatchObject({ granted: true, source: "office", byName: "Olive Office", method: "Visa ·· 2222", wording: "Saved by the office while automatic payments were on." });

    // The last card goes: automatic payments stop by themselves, and the record says why.
    for (const m of (await call("GET", `/customers/${ID.dee}/payment-methods`, "office")).body.methods) expect((await call("DELETE", `/customers/${ID.dee}/payment-methods/${m.id}`, "office")).status).toBe(200);
    expect((await call("GET", `/customers/${ID.dee}/payment-methods`, "office")).body).toMatchObject({ autopay: false, methods: [] });
    expect((await record())[0]).toMatchObject({ granted: false, source: "crewdesk", byName: null });
    expect((await record())[0].wording).toMatch(/Automatic payments stopped: .* was removed and no card was left on file\./);
    // Nobody else's record shows here: Cat's has only what the office did to hers.
    expect((await call("GET", `/customers/${ID.cat}/payment-methods`, "office")).body.consents.every((c: any) => c.source !== "portal" && c.method !== "Visa ·· 5556")).toBe(true);
  });

  it("the pay page offers what's on file: pay with a saved card or bank account, without typing one in", async () => {
    ID.pia = (await call("POST", "/customers", "owner", { firstName: "Pia", lastName: "Pick", email: email("pia") })).body.id;
    await call("PUT", `/customers/${ID.pia}/preferred-payment`, "owner", { preferredPayment: "card" });
    const save = async (pm: string) => {
      const st = await call("POST", `/customers/${ID.pia}/payment-methods/setup`, "office");
      const si = setups.get(st.body.setupIntentId)!;
      si.status = "succeeded"; si.pm = pm;
      return (await call("POST", `/customers/${ID.pia}/payment-methods/finish`, "office", { setupIntentId: si.id })).body.method.id as string;
    };
    const visa = await save("pm_pick_visa");
    const bank = await save("pm_pick_bank");
    const tokenOf = async (id: string) => (await db.execute<{ t: string }>(sql`select pay_token as t from invoices where id = ${id}`)).rows[0].t;
    const lastCharge = () => calls.filter((c) => c.method === "POST" && c.path === "/v1/payment_intents").at(-1)!.form;

    // A card: charged at once, with the customer there (not "off session"), and nothing new is saved.
    const one = await sentInvoice(ID.pia, 5000);
    const t1 = await tokenOf(one.id);
    let page = (await call("GET", `/pay/${t1}`, null)).body;
    expect(page.invoice.savedMethods).toEqual([{ id: visa, label: "Visa ·· 7001", type: "card" }, { id: bank, label: "First Fidelity checking ·· 2200", type: "ach" }]);
    expect(page.account.savedMethods).toHaveLength(2);
    expect(page.account.invoices[0].methodIds).toEqual([visa, bank]);
    const paid = await call("POST", `/pay/${t1}/pay`, null, { methodId: visa, save: true });
    expect(paid.body).toMatchObject({ paid: true, amountCents: 5000 });
    expect(lastCharge().get("payment_method")).toBe("pm_pick_visa");
    expect(lastCharge().get("confirm")).toBe("true");
    expect(lastCharge().get("off_session")).toBeNull();
    expect(lastCharge().get("setup_future_usage")).toBeNull();
    expect(lastCharge().get("metadata[byCustomer]")).toBe("1");
    const done = await call("POST", `/pay/${t1}/confirm`, null, { paymentIntentId: paid.body.paymentIntentId });
    expect(done.body).toMatchObject({ status: "completed", invoice: { status: "paid", savedMethods: [] } });
    expect((await call("GET", `/invoices/${one.id}`, "office")).body.payments).toMatchObject([{ method: "card", methodDetail: "Visa ·· 7001", amountCents: 5000, status: "completed" }]);

    // A bank account: on its way.
    const two = await sentInvoice(ID.pia, 2000);
    const t2 = await tokenOf(two.id);
    const byBank = await call("POST", `/pay/${t2}/pay`, null, { methodId: bank });
    expect(byBank.body).toMatchObject({ paid: true, amountCents: 2000 });
    expect(lastCharge().get("off_session")).toBe("true");
    expect((await call("POST", `/pay/${t2}/confirm`, null, { paymentIntentId: byBank.body.paymentIntentId })).body).toMatchObject({ status: "pending" });

    // A card that's declined: said plainly, nothing recorded, and it isn't a "failed payment" for the office's list.
    const low = await save("pm_declines_pick");
    const three = await sentInvoice(ID.pia, 3000);
    const t3 = await tokenOf(three.id);
    const no = await call("POST", `/pay/${t3}/pay`, null, { methodId: low });
    expect(no.status).toBe(400);
    expect(no.body.error).toBe("Mastercard ·· 0342 didn't go through (Declined: not enough funds). You can pay with another card or bank account");
    expect((await call("GET", `/invoices/${three.id}`, "office")).body).toMatchObject({ payments: [], paymentFailures: [] });
    // Its bank wants the customer to approve it: the page is told, and it's paid once they have.
    const sca = await save("pm_pick_3ds");
    const asked = await call("POST", `/pay/${t3}/pay`, null, { methodId: sca });
    expect(asked.body).toMatchObject({ requiresAction: true, amountCents: 3000 });
    expect(asked.body.clientSecret).toMatch(/_secret$/);
    expect(asked.body.paid).toBeUndefined();
    expect((await call("GET", `/invoices/${three.id}`, "office")).body.status).toBe("sent");
    intents.get(asked.body.paymentIntentId)!.status = "succeeded";
    expect((await call("POST", `/pay/${t3}/confirm`, null, { paymentIntentId: asked.body.paymentIntentId })).body).toMatchObject({ status: "completed", invoice: { status: "paid" } });

    // Someone else's card, or one that isn't offered, is refused.
    const four = await sentInvoice(ID.pia, 1500);
    const t4 = await tokenOf(four.id);
    const st = await call("POST", `/customers/${ID.cat}/payment-methods/setup`, "office");
    const si = setups.get(st.body.setupIntentId)!;
    si.status = "succeeded"; si.pm = "pm_pick_other";
    const catCard = (await call("POST", `/customers/${ID.cat}/payment-methods/finish`, "office", { setupIntentId: si.id })).body.method.id as string;
    for (const methodId of [catCard, "7d0c1a52-6a55-4c0e-9d5b-0d6f4d1f2a10"]) expect((await call("POST", `/pay/${t4}/pay`, null, { methodId })).body.error).toMatch(/can't be used here any more/);

    // Signed in to the portal: the same choice, on the invoice and on the box that pays several at once.
    const cookie = await signInPortal(email("pia"));
    const five = await sentInvoice(ID.pia, 2500);
    const me = (await call("GET", "/portal/me", null, undefined, cookie)).body;
    expect(me.savedMethods.map((m: any) => m.label)).toEqual(["Visa ·· 7001", "First Fidelity checking ·· 2200", "Mastercard ·· 0342", "Visa ·· 3184"]);
    expect(me.invoices.find((i: any) => i.id === five.id).methodIds).toHaveLength(4);
    const both = await call("POST", "/portal/pay", null, { invoiceIds: [four.id, five.id], methodId: visa }, cookie);
    expect(both.body).toMatchObject({ paid: true, amountCents: 4000 });
    expect((await call("POST", "/portal/pay/confirm", null, { paymentIntentId: both.body.paymentIntentId }, cookie)).body).toMatchObject({ status: "completed" });
    for (const id of [four.id, five.id]) expect((await call("GET", `/invoices/${id}`, "office")).body.status).toBe("paid");
  });

  it("a property that pays from its own account offers only that one, and its card isn't offered anywhere else", async () => {
    const prop = async (street: string) => (await call("POST", "/properties", "owner", { street, city: "Norman", zip: "73069", lawnSqFt: 5000, billToCustomerId: ID.pia })).body.id as string;
    const home = await prop("1 Home Ln");
    const rental = await prop("2 Rental Rd");
    const st = await call("POST", `/customers/${ID.pia}/payment-methods/setup`, "office");
    const si = setups.get(st.body.setupIntentId)!;
    si.status = "succeeded"; si.pm = "pm_pick_rental";
    const own = (await call("POST", `/customers/${ID.pia}/payment-methods/finish`, "office", { setupIntentId: si.id })).body.method.id as string;
    expect((await call("PUT", `/customers/${ID.pia}/payment-methods/${own}/properties`, "office", { propertyIds: [rental] })).status).toBe(200);
    const invoiceAt = async (propertyId: string) => {
      const inv = await call("POST", "/invoices", "owner", { customerId: ID.pia, propertyId, lines: [{ description: "Lawn service", quantity: 1, unitPriceCents: 1000 }] });
      await call("POST", `/invoices/${inv.body.id}/send`, "owner", { via: ["paper"] });
      const t = (await db.execute<{ t: string }>(sql`select pay_token as t from invoices where id = ${inv.body.id}`)).rows[0].t;
      return { id: inv.body.id as string, t };
    };
    const atRental = await invoiceAt(rental);
    const atHome = await invoiceAt(home);
    const labels = async (t: string) => (await call("GET", `/pay/${t}`, null)).body.invoice.savedMethods.map((m: any) => m.label);
    expect(await labels(atRental.t)).toEqual(["Amex ·· 0005"]);
    expect(await labels(atHome.t)).not.toContain("Amex ·· 0005");
    expect(await labels(atHome.t)).toContain("Visa ·· 7001");
    // The home's invoice can't be put on the rental's card, even by asking for it.
    expect((await call("POST", `/pay/${atHome.t}/pay`, null, { methodId: own })).body.error).toMatch(/can't be used here any more/);
    // Ticked together, they share no card: the box offers none, and Stripe's form is used.
    const acct = (await call("GET", `/pay/${atHome.t}`, null)).body.account;
    const mine = (id: string) => acct.invoices.find((i: any) => i.id === id).methodIds as string[];
    expect(mine(atRental.id)).toEqual([own]);
    expect(mine(atHome.id).filter((x) => mine(atRental.id).includes(x))).toEqual([]);
    // A property whose invoices go to someone else (its own bill to email) offers nothing of the customer's.
    await db.execute(sql`update properties set billing_email = 'tenant@pm.test' where id = ${home}`);
    expect(await labels(atHome.t)).toEqual([]);
  });

  /** What a link's page would do: Stripe's form goes through with this card or bank account, then Save. */
  const saveFromLink = async (token: string, pm: string, o: { autopay?: boolean; status?: string } = {}) => {
    const st = await call("POST", `/public/card-links/${token}/setup`, null);
    const si = setups.get(st.body.setupIntentId)!;
    si.status = o.status ?? "succeeded"; si.pm = pm;
    return { si, r: await call("POST", `/public/card-links/${token}/finish`, null, { setupIntentId: si.id, ...(o.autopay === undefined ? {} : { autopay: o.autopay }) }) };
  };
  const tokenOf = (url: string) => url.split("/card/")[1];
  const officeCard = async (customerId: string, pm: string) => {
    const st = await call("POST", `/customers/${customerId}/payment-methods/setup`, "office");
    const si = setups.get(st.body.setupIntentId)!;
    si.status = "succeeded"; si.pm = pm;
    return (await call("POST", `/customers/${customerId}/payment-methods/finish`, "office", { setupIntentId: si.id })).body.method.id as string;
  };

  it("set up autopay: the office sends a link, and the customer adds a card and agrees themselves, with no sign-in", async () => {
    ID.lia = (await call("POST", "/customers", "owner", { firstName: "Lia", lastName: "Lane", email: email("lia") })).body.id;
    await call("PUT", `/customers/${ID.lia}/preferred-payment`, "owner", { preferredPayment: "check" });
    // Managers in Customers & billing only; the box is told where it can go.
    expect((await call("GET", `/customers/${ID.lia}/card-link`, null)).status).toBe(401);
    expect((await call("GET", `/customers/${ID.lia}/card-link`, "office")).body).toEqual({ stripe: true, emailReady: true, texting: false, email: email("lia"), mobile: null, textOptOut: false, autopay: false, properties: [], prefers: { text: false, email: true, call: false, chosen: false, label: "Email (as invoices are sent)" } });
    expect((await call("POST", `/customers/${ID.lia}/card-link`, "office", { via: ["email"], emailTo: "not an address" })).status).toBe(400);

    // Emailed: Crewdesk's own wording, with the customer's own link, and it's kept with their emails.
    sent.length = 0;
    const first = await call("POST", `/customers/${ID.lia}/card-link`, "office", { via: ["email"], message: "As we discussed on the phone." });
    expect(first.body).toMatchObject({ emailed: email("lia"), texted: null, textError: null });
    expect(first.body.url).toMatch(/\/card\/[A-Za-z0-9_-]{30,}$/);
    const token = tokenOf(first.body.url);
    expect(sent).toHaveLength(1);
    expect(sent[0]).toMatchObject({ to: email("lia"), subject: "Set up automatic payments with Card Co" });
    expect(sent[0].html).toContain(`href="${first.body.url}"`);
    expect(sent[0].html).toContain("Set up automatic payments</a>");
    expect(sent[0].html).toContain("As we discussed on the phone.");
    expect(sent[0].text).toContain(first.body.url);
    expect(sent[0].html).not.toContain("/portal?c=");
    const kept = (await db.execute<{ via: string; about_label: string }>(sql`select via, about_label from customer_emails where customer_id = ${ID.lia} and direction = 'out'`)).rows;
    expect(kept).toEqual([{ via: "card-link", about_label: "Link to set up autopay" }]);
    expect(Date.parse(first.body.expiresAt) - Date.now()).toBeGreaterThan(29 * 86_400_000);
    // Sent again, or copied: the same link, not a pile of them. A text that can't go is said, and the link is still there.
    const again = await call("POST", `/customers/${ID.lia}/card-link`, "office", { via: ["text"] });
    expect(again.body).toMatchObject({ url: first.body.url, emailed: null, texted: null });
    expect(again.body.textError).toMatch(/Texting isn't connected/);
    expect((await call("POST", `/customers/${ID.lia}/card-link`, "office", { via: [] })).body.url).toBe(first.body.url);
    // An "add a card" link is a different one.
    const plain = (await call("POST", `/customers/${ID.lia}/card-link`, "office", { purpose: "card", via: [] })).body.url as string;
    expect(plain).not.toBe(first.body.url);

    // The page: the company, their name, the words they'd agree to. Nothing else about the account.
    const page = (await call("GET", `/public/card-links/${token}`, null)).body;
    expect(page).toMatchObject({ purpose: "autopay", customerName: "Lia Lane", property: null, onFile: null, autopay: { on: false, ask: true, wording: autopayWording("Card Co") }, payments: { enabled: true }, company: { name: "Card Co" } });
    expect(JSON.stringify(page)).not.toContain(email("lia"));
    expect((await call("GET", "/public/card-links/not-a-real-link-0000000000000000", null)).status).toBe(404);
    expect((await call("GET", "/public/card-links/x", null)).status).toBe(404);
    // Nothing is on file yet, so there's nothing to turn on.
    expect((await call("POST", `/public/card-links/${token}/autopay`, null, {})).body.error).toMatch(/Add a card or bank account first/);

    // Stripe's form takes a card or a bank account, as the customer's own.
    const { si, r } = await saveFromLink(token, "pm_link_visa", { autopay: true });
    expect(si.types.sort()).toEqual(["card", "us_bank_account"]);
    expect(si.metadata).toMatchObject({ crewdeskCustomerId: ID.lia, addedBy: "customer" });
    expect(r.body).toMatchObject({ saved: true, onFile: { label: "Visa ·· 9101", type: "card", problem: null }, autopay: { on: true } });
    // "Save and pay automatically": on, by card, and on the record with the words and their device.
    const office = (await call("GET", `/customers/${ID.lia}/payment-methods`, "office")).body;
    expect(office).toMatchObject({ autopay: true, preferredPayment: "autopay" });
    expect(office.methods).toMatchObject([{ label: "Visa ·· 9101", isDefault: true, addedBy: "customer" }]);
    // (The entry before it is the office moving them to Check.)
    expect(office.consents).toHaveLength(2);
    expect(office.consents[0]).toMatchObject({ kind: "autopay", granted: true, source: "card_link", byName: null, method: "Visa ·· 9101", wording: autopayWording("Card Co"), ip: "127.0.0.1" });
    // And it works: the next invoice is charged by itself.
    const inv = await sentInvoice(ID.lia, 3300);
    expect((await call("GET", `/invoices/${inv.id}`, "owner")).body.status).toBe("paid");

    // Someone else's setup can't be finished through this link, and an expired link is refused.
    const other = await call("POST", `/customers/${ID.ann}/payment-methods/setup`, "office");
    const osi = setups.get(other.body.setupIntentId)!;
    osi.status = "succeeded"; osi.pm = "pm_link_q4";
    expect((await call("POST", `/public/card-links/${token}/finish`, null, { setupIntentId: osi.id, autopay: true })).status).toBe(404);
    await db.execute(sql`update payment_setup_links set expires_at = now() - interval '1 minute' where token = ${tokenOf(plain)}`);
    const gone = await call("GET", `/public/card-links/${tokenOf(plain)}`, null);
    expect(gone.status).toBe(410);
    expect(gone.body.error).toMatch(/expired/);
    expect((await call("POST", `/public/card-links/${tokenOf(plain)}/setup`, null)).status).toBe(410);
  });

  it("a link with a card already on file: pay automatically with it, or add another; saving without agreeing leaves autopay off", async () => {
    ID.moe = (await call("POST", "/customers", "owner", { firstName: "Moe", lastName: "Mills", email: email("moe") })).body.id;
    await call("PUT", `/customers/${ID.moe}/preferred-payment`, "owner", { preferredPayment: "card" });
    await officeCard(ID.moe, "pm_link_old");
    const url = (await call("POST", `/customers/${ID.moe}/card-link`, "office", { via: [] })).body.url as string;
    const token = tokenOf(url);
    expect((await call("GET", `/public/card-links/${token}`, null)).body).toMatchObject({ onFile: { label: "Mastercard ·· 9102", problem: null }, autopay: { on: false } });
    // "Pay automatically with Mastercard ·· 9102": no new card needed.
    expect((await call("POST", `/public/card-links/${token}/autopay`, null, {})).body).toMatchObject({ autopay: { on: true }, onFile: { label: "Mastercard ·· 9102" } });
    let office = (await call("GET", `/customers/${ID.moe}/payment-methods`, "office")).body;
    expect(office).toMatchObject({ autopay: true, preferredPayment: "autopay" });
    expect(office.consents[0]).toMatchObject({ granted: true, source: "card_link", method: "Mastercard ·· 9102", wording: autopayWording("Card Co"), ip: "127.0.0.1" });
    // Pressed twice: still one entry for it.
    const entries = office.consents.length;
    await call("POST", `/public/card-links/${token}/autopay`, null, {});
    expect((await call("GET", `/customers/${ID.moe}/payment-methods`, "office")).body.consents).toHaveLength(entries);

    // An "add a card" link has nothing to ask here (automatic payments are on already), and can't turn them on by itself.
    const plain = tokenOf((await call("POST", `/customers/${ID.moe}/card-link`, "office", { purpose: "card", via: [] })).body.url);
    expect((await call("GET", `/public/card-links/${plain}`, null)).body).toMatchObject({ purpose: "card", autopay: { on: true, ask: false } });
    expect((await call("POST", `/public/card-links/${plain}/autopay`, null, {})).status).toBe(400);
    // A bank account that still has to be confirmed isn't saved yet. Automatic payments stay on the card until it is;
    // what they agreed to (they'll use the bank account from then on) is on the record now, with their device.
    const waiting = await saveFromLink(plain, "pm_link_bank", { status: "requires_action" });
    expect(waiting.r.body).toMatchObject({ saved: false, status: "requires_action", autopayWhenConfirmed: true, onFile: { label: "Mastercard ·· 9102" }, autopay: { on: true } });
    office = (await call("GET", `/customers/${ID.moe}/payment-methods`, "office")).body;
    expect(office).toMatchObject({ autopay: true, preferredPayment: "autopay" });
    expect(office.methods).toHaveLength(1);
    expect(office.consents).toHaveLength(entries + 1);
    expect(office.consents[0]).toMatchObject({ granted: true, source: "card_link", method: "A bank account, once it's confirmed", wording: autopayWording("Card Co"), ip: "127.0.0.1" });
    // Days later the bank confirms it and Stripe says so: it's the default now, and automatic payments carry on from it.
    waiting.si.status = "succeeded";
    expect(await webhook("setup_intent.succeeded", { id: waiting.si.id, object: "setup_intent", metadata: waiting.si.metadata })).toBe(200);
    office = (await call("GET", `/customers/${ID.moe}/payment-methods`, "office")).body;
    expect(office).toMatchObject({ autopay: true, preferredPayment: "autopay_ach" });
    expect(office.methods.find((m: any) => m.isDefault)).toMatchObject({ type: "ach", last4: "9103" });
    expect(office.consents).toHaveLength(entries + 1);
    // Told twice, or the page asking again: nothing more happens.
    expect(await webhook("setup_intent.succeeded", { id: waiting.si.id, object: "setup_intent", metadata: waiting.si.metadata })).toBe(200);
    expect((await call("POST", `/public/card-links/${plain}/finish`, null, { setupIntentId: waiting.si.id, autopay: false })).body).toMatchObject({ saved: true, autopay: { on: true } });
    office = (await call("GET", `/customers/${ID.moe}/payment-methods`, "office")).body;
    expect(office).toMatchObject({ autopay: true, preferredPayment: "autopay_ach" });
    expect(office.methods).toHaveLength(2);
    expect(office.consents).toHaveLength(entries + 1);

    // "Save without automatic payments": the card is on file, autopay stays off, and nothing goes on the autopay record.
    ID.ned = (await call("POST", "/customers", "owner", { firstName: "Ned", lastName: "Nash", email: email("ned") })).body.id;
    await call("PUT", `/customers/${ID.ned}/preferred-payment`, "owner", { preferredPayment: "check" });
    const nedToken = tokenOf((await call("POST", `/customers/${ID.ned}/card-link`, "office", { via: [] })).body.url);
    expect((await saveFromLink(nedToken, "pm_link_ned", { autopay: false })).r.body).toMatchObject({ saved: true, autopay: { on: false }, onFile: { label: "Visa ·· 9104" } });
    const nedRecord = (await call("GET", `/customers/${ID.ned}/payment-methods`, "office")).body;
    expect(nedRecord).toMatchObject({ autopay: false, preferredPayment: "check" });
    expect(nedRecord.consents.filter((c: any) => c.source === "card_link")).toEqual([]);
    // A card whose last charge failed can't be the one automatic payments start on.
    await db.execute(sql`update customer_payment_methods set last_failed_at = now(), last_fail_reason = 'Declined' where customer_id = ${ID.ned}`);
    expect((await call("GET", `/public/card-links/${nedToken}`, null)).body.onFile).toMatchObject({ label: "Visa ·· 9104", problem: "failed" });
    expect((await call("POST", `/public/card-links/${nedToken}/autopay`, null, {})).body.error).toMatch(/didn't go through/);
    await db.execute(sql`update customer_payment_methods set last_failed_at = null, last_fail_reason = null where customer_id = ${ID.ned}`);
  });

  it("an account set to Autopay with nothing on file: the page asks on any link, and \"save without\" is never charged by itself", async () => {
    // A new customer starts on Autopay. Saving a card would start it, so even an "add a card" link asks first.
    ID.ola = (await call("POST", "/customers", "owner", { firstName: "Ola", lastName: "Oaks", email: email("ola") })).body.id;
    expect((await call("GET", `/customers/${ID.ola}/payment-methods`, "office")).body).toMatchObject({ preferredPayment: "autopay", methods: [] });
    const plain = tokenOf((await call("POST", `/customers/${ID.ola}/card-link`, "office", { purpose: "card", via: [] })).body.url);
    expect((await call("GET", `/public/card-links/${plain}`, null)).body).toMatchObject({ purpose: "card", onFile: null, autopay: { on: false, ask: true } });
    // Stripe's own notice can arrive before the page gets back with the answer: nothing is saved behind its back.
    const st = await call("POST", `/public/card-links/${plain}/setup`, null);
    const si = setups.get(st.body.setupIntentId)!;
    expect(si.metadata.crewdeskCardLink).toBeTruthy();
    si.status = "succeeded"; si.pm = "pm_link_ola";
    expect(await webhook("setup_intent.succeeded", { id: si.id, object: "setup_intent", metadata: si.metadata })).toBe(200);
    expect((await call("GET", `/customers/${ID.ola}/payment-methods`, "office")).body.methods).toEqual([]);
    // "Save without automatic payments": on file, off Autopay (charged only when asked), and their answer is on the record.
    const r = await call("POST", `/public/card-links/${plain}/finish`, null, { setupIntentId: si.id, autopay: false });
    expect(r.body).toMatchObject({ saved: true, onFile: { label: "Visa ·· 9109" }, autopay: { on: false } });
    let office = (await call("GET", `/customers/${ID.ola}/payment-methods`, "office")).body;
    expect(office).toMatchObject({ autopay: false, preferredPayment: "card" });
    expect(office.methods).toMatchObject([{ label: "Visa ·· 9109", isDefault: true }]);
    expect(office.consents[0]).toMatchObject({ kind: "autopay", granted: false, source: "card_link", method: "Visa ·· 9109", wording: null, ip: "127.0.0.1" });
    const inv = await sentInvoice(ID.ola, 2100);
    expect((await call("GET", `/invoices/${inv.id}`, "owner")).body.status).not.toBe("paid");
    // The same save sent again, saying yes this time, changes nothing: each one is finished once.
    const entries = office.consents.length;
    expect((await call("POST", `/public/card-links/${plain}/finish`, null, { setupIntentId: si.id, autopay: true })).body).toMatchObject({ saved: true, autopay: { on: false } });
    office = (await call("GET", `/customers/${ID.ola}/payment-methods`, "office")).body;
    expect(office).toMatchObject({ autopay: false, preferredPayment: "card" });
    expect(office.consents).toHaveLength(entries);

    // A bank account that has to be confirmed first, with "Save and pay automatically": agreed now, on once it's confirmed.
    ID.rae = (await call("POST", "/customers", "owner", { firstName: "Rae", lastName: "Reed", email: email("rae") })).body.id;
    await call("PUT", `/customers/${ID.rae}/preferred-payment`, "owner", { preferredPayment: "check" });
    const raeToken = tokenOf((await call("POST", `/customers/${ID.rae}/card-link`, "office", { via: [] })).body.url);
    const rae = await saveFromLink(raeToken, "pm_link_rae", { autopay: true, status: "requires_action" });
    expect(rae.r.body).toMatchObject({ saved: false, autopayWhenConfirmed: true, onFile: null, autopay: { on: false } });
    office = (await call("GET", `/customers/${ID.rae}/payment-methods`, "office")).body;
    expect(office).toMatchObject({ autopay: false, preferredPayment: "check", methods: [] });
    expect(office.consents[0]).toMatchObject({ granted: true, source: "card_link", method: "A bank account, once it's confirmed", wording: autopayWording("Card Co") });
    rae.si.status = "succeeded";
    expect(await webhook("setup_intent.succeeded", { id: rae.si.id, object: "setup_intent", metadata: rae.si.metadata })).toBe(200);
    office = (await call("GET", `/customers/${ID.rae}/payment-methods`, "office")).body;
    expect(office).toMatchObject({ autopay: true, preferredPayment: "autopay_ach" });
    expect(office.methods).toMatchObject([{ type: "ach", last4: "9110", isDefault: true }]);

    // The same, on an account set to Autopay, with "Save without": off Autopay at once, so confirming it later starts nothing.
    ID.una = (await call("POST", "/customers", "owner", { firstName: "Una", lastName: "Usher", email: email("una") })).body.id;
    const unaToken = tokenOf((await call("POST", `/customers/${ID.una}/card-link`, "office", { via: [] })).body.url);
    const una = await saveFromLink(unaToken, "pm_link_una", { autopay: false, status: "requires_action" });
    expect(una.r.body).toMatchObject({ saved: false, autopayWhenConfirmed: false });
    office = (await call("GET", `/customers/${ID.una}/payment-methods`, "office")).body;
    expect(office).toMatchObject({ autopay: false, preferredPayment: "ach" });
    expect(office.consents[0]).toMatchObject({ granted: false, source: "card_link" });
    una.si.status = "succeeded";
    expect(await webhook("setup_intent.succeeded", { id: una.si.id, object: "setup_intent", metadata: una.si.metadata })).toBe(200);
    office = (await call("GET", `/customers/${ID.una}/payment-methods`, "office")).body;
    expect(office).toMatchObject({ autopay: false, preferredPayment: "ach" });
    expect(office.methods).toMatchObject([{ type: "ach", last4: "9111" }]);
  });

  it("a tenant's own link: the card and automatic payments are that property's alone, never the owner's", async () => {
    ID.sol = (await call("POST", "/customers", "owner", { firstName: "Sol", lastName: "Stone", email: email("sol") })).body.id;
    await call("PUT", `/customers/${ID.sol}/preferred-payment`, "owner", { preferredPayment: "check" });
    const prop = async (street: string) => (await call("POST", "/properties", "owner", { street, city: "Norman", zip: "73069", lawnSqFt: 5000, billToCustomerId: ID.sol })).body.id as string;
    const home = await prop("7 Owner Ave");
    const rental = await prop("8 Tenant Trl");
    await db.execute(sql`update properties set billing_email = 'tenant8@pm.test' where id = ${rental}`);
    const invoiceFor = async (propertyId: string, cents: number) => {
      const inv = await call("POST", "/invoices", "owner", { customerId: ID.sol, propertyId, lines: [{ description: "Lawn service", quantity: 1, unitPriceCents: cents }] });
      await call("POST", `/invoices/${inv.body.id}/send`, "owner", { via: ["paper"] });
      return (await call("GET", `/invoices/${inv.body.id}`, "owner")).body.status as string;
    };
    // The rental's invoices go to the tenant, so it can have a link of its own, sent to the tenant.
    expect((await call("GET", `/customers/${ID.sol}/card-link`, "office")).body.properties).toMatchObject([{ id: rental, email: "tenant8@pm.test" }]);
    const token = tokenOf((await call("POST", `/customers/${ID.sol}/card-link`, "office", { propertyId: rental, via: [] })).body.url);
    const page = (await call("GET", `/public/card-links/${token}`, null)).body;
    expect(page).toMatchObject({ onFile: null, autopay: { on: false, ask: true } });
    expect(page.property).toContain("8 Tenant Trl");
    // "Save and pay automatically": the rental pays by itself with the tenant's card. The owner's account is as it was.
    expect((await saveFromLink(token, "pm_link_ten1", { autopay: true })).r.body).toMatchObject({ saved: true, onFile: { label: "Visa ·· 9112" }, autopay: { on: true } });
    let office = (await call("GET", `/customers/${ID.sol}/payment-methods`, "office")).body;
    expect(office).toMatchObject({ autopay: false, preferredPayment: "check" });
    const tenantCard = office.methods.find((m: any) => m.label === "Visa ·· 9112");
    expect(tenantCard).toMatchObject({ isDefault: false });
    expect(office.properties.find((p: any) => p.id === rental).paymentMethodId).toBe(tenantCard.id);
    expect((await db.execute<{ p: string | null }>(sql`select preferred_payment as p from properties where id = ${rental}`)).rows[0].p).toBe("autopay");
    expect(office.consents[0]).toMatchObject({ granted: true, source: "card_link", method: "Visa ·· 9112", property: "8 Tenant Trl", wording: autopayWording("Card Co") });
    expect(await invoiceFor(rental, 4100)).toBe("paid");
    expect([...intents.values()].pop()).toMatchObject({ amount: 4100, pm: "pm_link_ten1" });
    // The owner turns their own autopay on later: the tenant's card isn't theirs. It's not shown on the owner's link,
    // doesn't pay for the owner's other property, and doesn't count as the owner's card on file.
    await call("PUT", `/customers/${ID.sol}/preferred-payment`, "owner", { preferredPayment: "autopay" });
    const owners = tokenOf((await call("POST", `/customers/${ID.sol}/card-link`, "office", { via: [] })).body.url);
    expect((await call("GET", `/public/card-links/${owners}`, null)).body).toMatchObject({ property: null, onFile: null, autopay: { on: false, ask: true } });
    expect((await call("POST", `/public/card-links/${owners}/autopay`, null, {})).body.error).toMatch(/Add a card or bank account first/);
    const charges = intents.size;
    expect(await invoiceFor(home, 5200)).not.toBe("paid");
    expect(intents.size).toBe(charges);
    const { cardOnFileCheck } = await import("../src/lib/paymentMethods");
    const covered = await cardOnFileCheck(companyId, [{ customerId: ID.sol, propertyId: home }, { customerId: ID.sol, propertyId: rental }]);
    expect(covered(ID.sol, home)).toBe("none");
    expect(covered(ID.sol, rental)).toBeNull();
    // The tenant changes their card: automatic payments carry on with the new one, and the old one is taken off file.
    expect((await saveFromLink(token, "pm_link_ten2")).r.body).toMatchObject({ saved: true, onFile: { label: "Mastercard ·· 9113" }, autopay: { on: true } });
    office = (await call("GET", `/customers/${ID.sol}/payment-methods`, "office")).body;
    expect(office.methods.map((m: any) => m.label)).toEqual(["Mastercard ·· 9113"]);
    expect(office.methods[0].isDefault).toBe(false);
    expect(office.properties.find((p: any) => p.id === rental).paymentMethodId).toBe(office.methods[0].id);
    expect(calls.some((c) => c.method === "POST" && c.path === "/v1/payment_methods/pm_link_ten1/detach")).toBe(true);
    expect(await invoiceFor(rental, 4300)).toBe("paid");
    expect([...intents.values()].pop()).toMatchObject({ amount: 4300, pm: "pm_link_ten2" });
    // The owner is still on Autopay with nothing of their own on file.
    expect((await call("GET", `/customers/${ID.sol}/payment-methods`, "office")).body).toMatchObject({ preferredPayment: "autopay" });
  });

  it("a property with its own card gets its own link; the card from it, or from that property's estimate, is that property's", async () => {
    ID.quin = (await call("POST", "/customers", "owner", { firstName: "Quin", lastName: "Quay", email: email("quin") })).body.id;
    await call("PUT", `/customers/${ID.quin}/preferred-payment`, "owner", { preferredPayment: "card" });
    const prop = async (street: string) => (await call("POST", "/properties", "owner", { street, city: "Norman", zip: "73069", lawnSqFt: 5000, billToCustomerId: ID.quin })).body.id as string;
    const home = await prop("5 Home Ct");
    const rental = await prop("6 Rental Row");
    const mine = await officeCard(ID.quin, "pm_link_q1");
    const own = await officeCard(ID.quin, "pm_link_q2");
    await call("PUT", `/customers/${ID.quin}/payment-methods/${own}/properties`, "office", { propertyIds: [rental] });
    // Only the property that pays with its own card can have a link of its own.
    const box = (await call("GET", `/customers/${ID.quin}/card-link`, "office")).body;
    expect(box.properties).toMatchObject([{ id: rental, address: expect.stringContaining("6 Rental Row") }]);
    // Somebody else's property can't be named.
    const elsewhere = (await call("POST", "/properties", "owner", { street: "9 Other Way", city: "Norman", zip: "73069", lawnSqFt: 5000, billToCustomerId: ID.ann })).body.id;
    expect((await call("POST", `/customers/${ID.quin}/card-link`, "office", { purpose: "card", propertyId: elsewhere, via: [] })).body.error).toMatch(/isn't billed to this customer/);

    const url = (await call("POST", `/customers/${ID.quin}/card-link`, "office", { purpose: "card", propertyId: rental, via: [] })).body.url as string;
    expect(url).not.toBe((await call("POST", `/customers/${ID.quin}/card-link`, "office", { purpose: "card", via: [] })).body.url);
    const page = (await call("GET", `/public/card-links/${tokenOf(url)}`, null)).body;
    expect(page.property).toContain("6 Rental Row");
    expect(page.onFile).toMatchObject({ label: "Discover ·· 9106" });
    // Saved: the rental pays with the new card; the customer's default is left alone.
    expect((await saveFromLink(tokenOf(url), "pm_link_q3")).r.body).toMatchObject({ saved: true, onFile: { label: "Amex ·· 9107" } });
    const methods = (await call("GET", `/customers/${ID.quin}/payment-methods`, "office")).body;
    expect(methods.methods.find((m: any) => m.isDefault).id).toBe(mine);
    expect(methods.properties.find((p: any) => p.id === rental).paymentMethodId).toBe(methods.methods.find((m: any) => m.label === "Amex ·· 9107").id);
    expect(methods.properties.find((p: any) => p.id === home).paymentMethodId).toBeNull();

    // An estimate for a property whose invoices go to someone else: the card saved from the estimate's page is that property's own.
    await db.execute(sql`update properties set billing_email = 'tenant2@pm.test' where id = ${home}`);
    await call("PUT", "/waitlist/settings", "owner", { requireCardOnFile: true });
    const est = (await call("POST", "/estimates", "office", { customerId: ID.quin, propertyId: home, lines: [{ description: "Core aeration", quantity: 1, unitPriceCents: 9500 }] })).body;
    const link = (await call("POST", `/estimates/${est.id}/link`, "office")).body.link as string;
    const et = link.split("/estimate/")[1];
    expect((await call("GET", `/public/estimates/${et}`, null)).body.card).toMatchObject({ needed: true, onFile: false });
    const es = await call("POST", `/public/estimates/${et}/card/setup`, null);
    const esi = setups.get(es.body.setupIntentId)!;
    esi.status = "succeeded"; esi.pm = "pm_link_q4";
    expect((await call("POST", `/public/estimates/${et}/card/finish`, null, { setupIntentId: esi.id })).body.card).toMatchObject({ onFile: true });
    const after = (await call("GET", `/customers/${ID.quin}/payment-methods`, "office")).body;
    expect(after.properties.find((p: any) => p.id === home).paymentMethodId).toBe(after.methods.find((m: any) => m.label === "Visa ·· 9108").id);
    expect(after.methods.find((m: any) => m.isDefault).id).toBe(mine);
    await call("PUT", "/waitlist/settings", "owner", { requireCardOnFile: false });
  });

  it("accepted without the card on file it needs: the office sees it, and Crewdesk's own follow-up sends the link a day later unless one goes on file", async () => {
    const { runAutomations } = await import("../src/lib/automations");
    await call("PUT", "/waitlist/settings", "owner", { requireCardOnFile: true });
    // Crewdesk's own follow-up is there from the start, switched off. Switched on here.
    const auto = (await call("GET", "/automations", "owner")).body.automations.find((a: any) => a.name === "Card on file needed (Crewdesk)");
    expect(auto).toMatchObject({ kind: "sequence", enabled: false, problems: [] });
    expect(auto.def.blocks[0]).toMatchObject({ trigger: { key: "estimate_accept" }, when: [[{ key: "estimate_needs_card" }]] });
    expect(auto.def.blocks[0].actions.map((a: any) => [a.action, a.waitMinutes])).toEqual([["message_customer", 1440]]);
    expect(auto.def.stops.map((s: any) => s.key)).toEqual(["estimate_card_ready"]);
    expect((await call("POST", `/automations/${auto.id}/enabled`, "owner", { enabled: true })).body).toMatchObject({ enabled: true });

    // Two new customers accept an estimate online with nothing on file: the page asks each for a card.
    const accepted = async (first: string) => {
      const c = (await call("POST", "/customers", "owner", { firstName: first, lastName: "Newman", email: email(first.toLowerCase()), property: { street: `${first.length} New St`, city: "Norman", zip: "73069", lawnSqFt: 6000 } })).body;
      const prop = (await call("GET", `/customers/${c.id}`, "office")).body.properties[0].id as string;
      const est = (await call("POST", "/estimates", "office", { customerId: c.id, propertyId: prop, lines: [{ description: "Core aeration", quantity: 1, unitPriceCents: 9500 }] })).body;
      const token = ((await call("POST", `/estimates/${est.id}/link`, "office")).body.link as string).split("/estimate/")[1];
      expect((await call("GET", `/estimates/${est.id}`, "office")).body.cardNeeded).toBe(false); // Not accepted yet.
      const r = await call("POST", `/public/estimates/${token}/respond`, null, { action: "accept", selectedLineIds: [], name: `${first} Newman` });
      expect(r.status, JSON.stringify(r.body)).toBe(200);
      expect(r.body.card).toMatchObject({ needed: true, onFile: false });
      return { id: c.id as string, est: est.id as string, token };
    };
    const gil = await accepted("Gil");
    const hal = await accepted("Hal");
    // The office sees it on the estimate and on the customer's page.
    expect((await call("GET", `/estimates/${gil.est}`, "office")).body.cardNeeded).toBe(true);
    expect((await call("GET", `/customers/${gil.id}`, "office")).body.properties[0].needsCard).toBe("No card or bank account is on file");

    // The follow-up starts for both and waits a day.
    const now = Date.now();
    sent.length = 0;
    await runAutomations(new Date(now + 60_000));
    const runs = async () => (await db.execute(sql`select subject_id, status from automation_runs where automation_id = ${auto.id} order by created_at`)).rows as { subject_id: string; status: string }[];
    expect((await runs()).map((r) => [r.subject_id, r.status])).toEqual([[gil.est, "running"], [hal.est, "running"]]);
    expect(sent.filter((m) => [email("gil"), email("hal")].includes(m.to))).toHaveLength(0);

    // Hal adds a card on the estimate's page before the day is up.
    const st = await call("POST", `/public/estimates/${hal.token}/card/setup`, null);
    const si = setups.get(st.body.setupIntentId)!;
    si.status = "succeeded"; si.pm = "pm_after_hal";
    expect((await call("POST", `/public/estimates/${hal.token}/card/finish`, null, { setupIntentId: si.id })).body.card).toMatchObject({ needed: false, onFile: true });
    expect((await call("GET", `/estimates/${hal.est}`, "office")).body.cardNeeded).toBe(false);

    // A day later: Gil gets the estimate's link (where the card step waits); Hal's stops, and Hal hears nothing.
    await runAutomations(new Date(now + 25 * 3_600_000));
    const toGil = sent.filter((m) => m.to === email("gil"));
    expect(toGil).toHaveLength(1);
    expect(toGil[0].subject).toBe("One more step to schedule your service with Card Co");
    expect(toGil[0].html).toContain(`/estimate/${gil.token}`);
    expect(toGil[0].html).toContain("Add a card or bank account");
    expect(sent.filter((m) => m.to === email("hal"))).toHaveLength(0);
    const after = await runs();
    expect(after.find((r) => r.subject_id === hal.est)?.status).toBe("stopped");
    expect(after.find((r) => r.subject_id === gil.est)?.status).not.toBe("stopped");
    await call("POST", `/automations/${auto.id}/enabled`, "owner", { enabled: false });
    await call("PUT", "/waitlist/settings", "owner", { requireCardOnFile: false });
  });

  it("in an email to one customer, the add-a-card and autopay tags are that customer's own link", async () => {
    const tpl = (await call("POST", "/templates", "owner", { channel: "email", name: "Card please", subject: "A card for {{COMPANY_NAME}}", body: "<p>{{CLIENT_PORTAL_ADD_CREDIT_CARD_LINK}}</p><p>{{AUTOPAY_SETUP_LINK}}</p><p>{{CLIENT_PORTAL_LINK}}</p>" })).body;
    expect(tpl.id).toBeTruthy();
    const { sendTemplateEmail } = await import("../src/lib/templates");
    sent.length = 0;
    await sendTemplateEmail({ companyId, template: tpl, to: email("lia"), ctx: { customerId: ID.lia } });
    const hrefs = [...sent[0].html!.matchAll(/href="([^"]+)"[^>]*>([^<]+)<\/a>/g)].map((m) => ({ href: m[1], words: m[2] }));
    const card = hrefs.find((h) => h.words === "Add a card or bank account")!, auto = hrefs.find((h) => h.words === "Set up automatic payments")!, portal = hrefs.find((h) => h.words === "Your customer portal")!;
    expect(card.href).toMatch(/\/card\/[A-Za-z0-9_-]{30,}$/);
    expect(auto.href).toMatch(/\/card\/[A-Za-z0-9_-]{30,}$/);
    expect(auto.href).not.toBe(card.href);
    expect(portal.href).toContain("/portal?c=");
    expect((await call("GET", `/public/card-links/${tokenOf(card.href)}`, null)).body).toMatchObject({ purpose: "card", customerName: "Lia Lane" });
    expect((await call("GET", `/public/card-links/${tokenOf(auto.href)}`, null)).body).toMatchObject({ purpose: "autopay", customerName: "Lia Lane" });
    // To a whole list (the bulk way) they stay the portal: no personal links are minted for a mailing.
    sent.length = 0;
    await sendTemplateEmail({ companyId, template: tpl, to: email("lia"), ctx: { customerId: ID.lia }, bulk: true });
    expect(sent[0].html).not.toContain("/card/");
  });
});

describe("office notices: cards added, accepted estimates waiting for one, and who gets them", () => {
  const inbox = async (who: string, about: string) => ((await call("GET", "/notifications", who)).body.items as any[]).filter((x) => x.title.includes(about));
  const release = async (minutes: number) => {
    const { releaseHeldNotices } = await import("../src/lib/heldNotices");
    const n = await releaseHeldNotices(new Date(Date.now() + minutes * 60_000));
    await flushNotifications();
    return n;
  };
  const newCustomer = async (first: string) => {
    const c = (await call("POST", "/customers", "owner", { firstName: first, lastName: "Notice", email: email(`n-${first.toLowerCase()}`), property: { street: `${first.length} Notice Ln`, city: "Norman", zip: "73069", lawnSqFt: 6000 } })).body;
    const prop = (await call("GET", `/customers/${c.id}`, "office")).body.properties[0].id as string;
    return { id: c.id as string, prop };
  };
  const accept = async (c: { id: string; prop: string }, first: string) => {
    const est = (await call("POST", "/estimates", "office", { customerId: c.id, propertyId: c.prop, lines: [{ description: "Core aeration", quantity: 1, unitPriceCents: 9500 }] })).body;
    const token = ((await call("POST", `/estimates/${est.id}/link`, "office")).body.link as string).split("/estimate/")[1];
    const r = await call("POST", `/public/estimates/${token}/respond`, null, { action: "accept", selectedLineIds: [], name: `${first} Notice` });
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    await flushNotifications();
    return { id: est.id as string, number: est.number as number, token };
  };
  const cardOnEstimate = async (token: string, pm: string) => {
    const st = await call("POST", `/public/estimates/${token}/card/setup`, null);
    const si = setups.get(st.body.setupIntentId)!;
    si.status = "succeeded"; si.pm = pm;
    expect((await call("POST", `/public/estimates/${token}/card/finish`, null, { setupIntentId: si.id, autopay: true })).status).toBe(200);
    return si;
  };

  it("a card a customer saves is told once, a minute later, with what it is, where it was saved and their autopay answer", async () => {
    const ivy = await newCustomer("Ivy");
    // Saved in their portal (no automatic payments).
    const cookie = await signInPortal(email("n-ivy"));
    const st = await call("POST", `/portal/customers/${ivy.id}/payment-methods/setup`, null, {}, cookie);
    const si = setups.get(st.body.setupIntentId)!;
    si.status = "succeeded"; si.pm = "pm_note_ivy";
    const fin = await call("POST", `/portal/customers/${ivy.id}/payment-methods/finish`, null, { setupIntentId: si.id, autopay: false }, cookie);
    expect(fin.status, JSON.stringify(fin.body)).toBe(200);
    await flushNotifications();
    // Not yet: where it goes and their answer are recorded first.
    expect(await inbox("office", "Ivy Notice")).toEqual([]);
    expect(await release(0)).toBe(0);
    expect(await release(2)).toBeGreaterThanOrEqual(1);
    const got = await inbox("office", "Ivy Notice");
    expect(got.map((x) => x.title)).toEqual(["Ivy Notice added Visa ·· 1201"]);
    expect(got[0].body).toContain("Visa ·· 1201 (expires 07/33).");
    expect(got[0].body).toContain("Saved in their customer portal; their default for everything; automatic payments off.");
    expect(got[0]).toMatchObject({ category: "billing", link: { screen: "customer", id: ivy.id } });
    expect((await inbox("owner", "Ivy Notice")).length).toBe(1);
    // Stripe saying so again changes nothing: it's told once.
    expect(await webhook("setup_intent.succeeded", { id: si.id, object: "setup_intent", metadata: si.metadata })).toBe(200);
    await release(5);
    expect(await inbox("office", "Ivy Notice")).toHaveLength(1);
    // One the office adds isn't told.
    const ost = await call("POST", `/customers/${ivy.id}/payment-methods/setup`, "office");
    const osi = setups.get(ost.body.setupIntentId)!;
    osi.status = "succeeded"; osi.pm = "pm_note_lou";
    expect((await call("POST", `/customers/${ivy.id}/payment-methods/finish`, "office", { setupIntentId: osi.id })).status).toBe(200);
    await release(5);
    expect(await inbox("office", "Ivy Notice")).toHaveLength(1);
  });

  it("an accepted estimate that asks for a card waits; a card saved in that time goes in the same notice", async () => {
    await call("PUT", "/waitlist/settings", "owner", { requireCardOnFile: true });
    const jo = await newCustomer("Jo");
    const e = await accept(jo, "Jo");
    // Held: nothing yet.
    expect(await inbox("office", "Jo Notice")).toEqual([]);
    await cardOnEstimate(e.token, "pm_note_jo");
    await release(2);
    const got = await inbox("office", "Jo Notice");
    expect(got.map((x) => x.title)).toEqual([`Jo Notice accepted ($95.00) estimate ${e.number} and added Visa ·· 1202`]);
    expect(got[0].body).toContain(`Saved on estimate ${e.number}'s page`);
    expect(got[0].body).toContain("automatic payments on");
    expect(got[0].body).toContain("Make it a work order or an invoice from the estimate.");
    expect(got[0]).toMatchObject({ category: "estimates", link: { screen: "estimate", id: e.id } });
    // And no notice of its own for the card.
    await release(30);
    expect(await inbox("office", "Jo Notice")).toHaveLength(1);
  });

  it("with no card in the wait, the estimate's notice goes when the wait is over and says the work waits for one", async () => {
    const kim = await newCustomer("Kim");
    const e = await accept(kim, "Kim");
    await release(5);
    expect(await inbox("office", "Kim Notice")).toEqual([]);
    await release(11);
    const got = await inbox("office", "Kim Notice");
    expect(got.map((x) => x.title)).toEqual([`Kim Notice accepted ($95.00) estimate ${e.number}`]);
    expect(got[0].body).toContain("No card or bank account on file yet: the work waits for one");
    // A card later is told on its own.
    await cardOnEstimate(e.token, "pm_note_kim");
    await release(13);
    expect((await inbox("office", "Kim Notice")).map((x) => x.title)).toEqual(["Kim Notice added Mastercard ·· 1203", `Kim Notice accepted ($95.00) estimate ${e.number}`]);
  });

  it("the wait can be turned off: the estimate's notice goes at once", async () => {
    expect((await call("PUT", "/notifications/card-wait", "office", { minutes: 0 })).status).toBe(403);
    expect((await call("PUT", "/notifications/card-wait", "owner", { minutes: 61 })).status).toBe(400);
    expect((await call("PUT", "/notifications/card-wait", "owner", { minutes: 0 })).body.cardWaitMinutes).toBe(0);
    const lou = await newCustomer("Lou");
    const e = await accept(lou, "Lou");
    expect((await inbox("office", "Lou Notice")).map((x) => x.title)).toEqual([`Lou Notice accepted ($95.00) estimate ${e.number}`]);
    expect((await call("PUT", "/notifications/card-wait", "owner", { minutes: 10 })).body.cardWaitMinutes).toBe(10);
    await call("PUT", "/waitlist/settings", "owner", { requireCardOnFile: false });
  });

  it("who gets an office notice: everyone it normally goes to, or only the people picked (who can open Customers & billing)", async () => {
    // Managers can't change it; admins in Customers & billing can.
    expect((await call("GET", "/notifications/audiences", "office")).status).toBe(403);
    const a = (await call("GET", "/notifications/audiences", "owner")).body;
    const row = (b: any, kind: string) => b.kinds.find((k: any) => k.kind === kind);
    expect(row(a, "estimates.response")).toMatchObject({ mode: "normal", label: "Customers answering estimates", normally: "Managers in Customers & billing, and whoever made the estimate", chosen: [] });
    expect(row(a, "billing.card_added")).toMatchObject({ mode: "normal", label: "Cards and bank accounts added" });
    expect(row(a, "packages.renewal")).toMatchObject({ min: "admin" });
    expect(a.people.map((p: any) => p.name)).toEqual(["Cara Owner", "Olive Office"]);
    const olive = a.people.find((p: any) => p.name === "Olive Office").id;
    const owner = a.people.find((p: any) => p.name === "Cara Owner").id;
    // Someone who can't open Customers & billing can't be picked; nor can a manager for an admins' notice; nor nobody.
    const tech = (await call("POST", "/employees", "owner", { firstName: "Tad", lastName: "Tech", email: email("tad"), password: "password123", role: "employee" })).body.id;
    expect((await call("PUT", "/notifications/audiences", "owner", { kind: "estimates.response", mode: "chosen", employeeIds: [tech] })).body.error).toMatch(/Tad Tech can't open Customers & billing as a manager/);
    expect((await call("PUT", "/notifications/audiences", "owner", { kind: "packages.renewal", mode: "chosen", employeeIds: [olive] })).body.error).toMatch(/as an admin/);
    expect((await call("PUT", "/notifications/audiences", "owner", { kind: "estimates.response", mode: "chosen", employeeIds: [] })).status).toBe(400);
    expect((await call("PUT", "/notifications/audiences", "owner", { kind: "texts.incoming", mode: "chosen", employeeIds: [olive] })).status).toBe(400);
    // Only Olive gets answers to estimates.
    const b = (await call("PUT", "/notifications/audiences", "owner", { kind: "estimates.response", mode: "chosen", employeeIds: [olive] })).body;
    expect(row(b, "estimates.response")).toMatchObject({ mode: "chosen", chosen: [{ id: olive, name: "Olive Office", canGet: true }], goesTo: ["Olive Office"] });
    const mo = await newCustomer("Mo");
    const est = (await call("POST", "/estimates", "owner", { customerId: mo.id, propertyId: mo.prop, lines: [{ description: "Core aeration", quantity: 1, unitPriceCents: 9500 }] })).body;
    const token = ((await call("POST", `/estimates/${est.id}/link`, "owner")).body.link as string).split("/estimate/")[1];
    await call("POST", `/public/estimates/${token}/respond`, null, { action: "decline", selectedLineIds: [], name: "Mo Notice" });
    await flushNotifications();
    expect((await inbox("office", "Mo Notice")).map((x) => x.title)).toEqual([`Mo Notice declined estimate ${est.number}`]);
    // The owner made the estimate, but isn't picked: not told.
    expect(await inbox("owner", "Mo Notice")).toEqual([]);
    // Back to everyone it normally goes to.
    expect(row((await call("PUT", "/notifications/audiences", "owner", { kind: "estimates.response", mode: "normal" })).body, "estimates.response")).toMatchObject({ mode: "normal", chosen: [] });
    const est2 = (await call("POST", "/estimates", "owner", { customerId: mo.id, propertyId: mo.prop, lines: [{ description: "Grub control", quantity: 1, unitPriceCents: 7000 }] })).body;
    const token2 = ((await call("POST", `/estimates/${est2.id}/link`, "owner")).body.link as string).split("/estimate/")[1];
    await call("POST", `/public/estimates/${token2}/respond`, null, { action: "decline", selectedLineIds: [], name: "Mo Notice" });
    await flushNotifications();
    expect((await inbox("owner", "Mo Notice")).map((x) => x.title)).toEqual([`Mo Notice declined estimate ${est2.number}`]);
    // A person picked whose access is taken away later isn't told (and the list says so).
    await call("PUT", "/notifications/audiences", "owner", { kind: "billing.card_added", mode: "chosen", employeeIds: [olive, owner] });
    await db.execute(sql`update employees set role = 'employee' where id = ${olive}`);
    const c = (await call("GET", "/notifications/audiences", "owner")).body;
    expect(row(c, "billing.card_added").chosen.map((x: any) => [x.name, x.canGet])).toEqual([["Olive Office", false], ["Cara Owner", true]]);
    expect(row(c, "billing.card_added").goesTo).toEqual(["Cara Owner"]);
    await db.execute(sql`update employees set role = 'manager' where id = ${olive}`);
    await call("PUT", "/notifications/audiences", "owner", { kind: "billing.card_added", mode: "normal" });
  });
});
