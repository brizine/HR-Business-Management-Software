/**
 * Failed payments: every failed charge to a card or bank account on file is kept (autopay, the office's Charge,
 * a retry, a bank payment that comes back), the "needs attention" list, the cards to watch, the retry and its
 * limits, and Crewdesk's own "Failed payment" automation. Against a pretend Stripe.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createServer, type Server } from "node:http";
import { readFileSync } from "node:fs";
import type { FastifyInstance } from "fastify";
import Stripe from "stripe";
import { and, eq, sql } from "drizzle-orm";
import { buildApp } from "../src/app";
import { db, pool } from "../src/db";
import { automationEvents, automationRuns, automationSteps, automations, customerPaymentMethods, invoices, templates, todos } from "../src/db/schema";
import { setEmailTransport, type EmailMessage } from "../src/lib/channels";
import { flushBillingSync } from "../src/lib/billingSync";
import { flushNotifications, setPushTransport } from "../src/lib/notify";
import { runAutomations } from "../src/lib/automations";
import { retryPayment } from "../src/lib/paymentRetry";
import { applyLateFees } from "../src/lib/billingJobs";

/* ── A pretend Stripe ── */
const WEBHOOK_SECRET = "whsec_fp_secret";
const suffix = Date.now();
let n = 0;
const calls: { method: string; path: string; form: URLSearchParams; key: string | null }[] = [];
type PM = { id: string; object: "payment_method"; type: string; card?: { brand: string; last4: string; exp_month: number; exp_year: number }; us_bank_account?: object };
const today = new Date();
const lastMonth = new Date(Date.UTC(today.getUTCFullYear(), today.getUTCMonth() - 2, 15));
/** Stripe's ids for the cards and the bank account: this run's own, as a real one belongs to one customer only. */
const P = { good: `pm_good_${suffix}`, low: `pm_low_${suffix}`, lost: `pm_lost_${suffix}`, bank: `pm_bank_${suffix}`, old: `pm_old_${suffix}` };
const card = (id: string, brand: string, last4: string, exp_month: number, exp_year: number): PM => ({ id, object: "payment_method", type: "card", card: { brand, last4, exp_month, exp_year } });
const PMS: Record<string, PM> = {
  [P.good]: card(P.good, "visa", "4242", 4, today.getUTCFullYear() + 4),
  [P.low]: card(P.low, "mastercard", "0341", 1, today.getUTCFullYear() + 5),
  [P.lost]: card(P.lost, "visa", "9987", 6, today.getUTCFullYear() + 3),
  [P.bank]: { id: P.bank, object: "payment_method", type: "us_bank_account", us_bank_account: { bank_name: "Arvest Bank", account_type: "checking", last4: "6789" } },
  // Ran out two months ago, and Stripe has no newer one.
  [P.old]: card(P.old, "visa", "1881", lastMonth.getUTCMonth() + 1, lastMonth.getUTCFullYear()),
};
/** Cards the bank turns down, and with what. */
const declining = new Map<string, string>([[P.low, "insufficient_funds"], [P.lost, "lost_card"]]);
const setups = new Map<string, { id: string; status: string; metadata: Record<string, string>; pm: string | null; customer: string }>();
type Intent = { id: string; amount: number; status: string; metadata: Record<string, string>; pm: string; failure?: { code: string; message: string } };
const intents = new Map<string, Intent>();
let server: Server;

const meta = (form: URLSearchParams) => { const m: Record<string, string> = {}; for (const [k, v] of form) { const x = k.match(/^metadata\[(.+)\]$/); if (x) m[x[1]] = v; } return m; };
function piBody(pi: Intent) {
  const ok = pi.status === "succeeded";
  // A payment that came back: Stripe drops its payment method and keeps it with the error.
  const back = pi.status === "requires_payment_method" && pi.failure;
  const charge = ok ? { id: `ch_${pi.id}`, object: "charge", balance_transaction: { id: `txn_${pi.id}`, object: "balance_transaction", fee: 100 } }
    : back ? { id: `ch_${pi.id}`, object: "charge", failure_code: pi.failure!.code, failure_message: pi.failure!.message, balance_transaction: null } : null;
  return {
    id: pi.id, object: "payment_intent", amount: pi.amount, amount_received: ok ? pi.amount : 0, status: pi.status, metadata: pi.metadata,
    payment_method: back ? null : PMS[pi.pm] ?? null, latest_charge: charge, setup_future_usage: null, client_secret: `${pi.id}_secret`,
    last_payment_error: back ? { code: pi.failure!.code, message: pi.failure!.message, payment_method: PMS[pi.pm] } : null,
  };
}

function fakeStripe() {
  return createServer((req, res) => {
    let raw = "";
    req.on("data", (c) => (raw += c));
    req.on("end", () => {
      const url = new URL(req.url ?? "/", "http://x");
      const form = new URLSearchParams(req.method === "GET" ? url.search : raw);
      calls.push({ method: req.method!, path: url.pathname, form, key: (req.headers["idempotency-key"] as string | undefined) ?? null });
      const send = (status: number, data: unknown) => { res.writeHead(status, { "Content-Type": "application/json", "request-id": `req_${++n}` }); res.end(JSON.stringify(data)); };
      const p = url.pathname;
      if (req.method === "GET" && p === "/v1/account") return send(200, { id: "acct_1", object: "account", business_profile: { name: "Lawn (test)" } });
      if (req.method === "GET" && p === "/v1/webhook_endpoints") return send(200, { object: "list", data: [], has_more: false });
      if (req.method === "POST" && p === "/v1/webhook_endpoints") return send(200, { id: `we_${++n}`, object: "webhook_endpoint", secret: WEBHOOK_SECRET });
      if (req.method === "POST" && p === "/v1/customers") return send(200, { id: `cus_${suffix}_${++n}`, object: "customer" });
      if (req.method === "POST" && p === "/v1/setup_intents") {
        const si = { id: `seti_${suffix}x${++n}`, status: "requires_payment_method", metadata: meta(form), pm: null, customer: form.get("customer")! };
        setups.set(si.id, si);
        return send(200, { id: si.id, object: "setup_intent", status: si.status, client_secret: `${si.id}_secret`, metadata: si.metadata });
      }
      if (req.method === "GET" && p.startsWith("/v1/setup_intents/")) {
        const si = setups.get(p.split("/")[3]);
        if (!si) return send(404, { error: { type: "invalid_request_error", message: "No such setup_intent" } });
        return send(200, { id: si.id, object: "setup_intent", status: si.status, metadata: si.metadata, payment_method: si.pm ? { ...PMS[si.pm], customer: si.customer } : null });
      }
      if (req.method === "GET" && /^\/v1\/payment_methods\/[^/]+$/.test(p)) {
        const id = p.split("/")[3];
        return PMS[id] ? send(200, PMS[id]) : send(404, { error: { type: "invalid_request_error", code: "resource_missing", message: "No such PaymentMethod" } });
      }
      if (req.method === "POST" && p === "/v1/payment_intents") {
        const pm = form.get("payment_method") ?? P.good;
        const pi: Intent = { id: `pi_${suffix}x${++n}`, amount: Number(form.get("amount")), status: "requires_payment_method", metadata: meta(form), pm };
        if (form.get("confirm") === "true") {
          const why = declining.get(pm);
          if (why) return send(402, { error: { type: "card_error", code: "card_declined", decline_code: why, message: "Your card was declined.", payment_intent: piBody(pi) } });
          pi.status = PMS[pm]?.type === "us_bank_account" ? "processing" : "succeeded";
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
const email = (x: string) => `${x}-${suffix}@fp.test`;
const T: Record<string, string> = {};
const ID: Record<string, string> = {};
const M: Record<string, string> = {};
const sent: EmailMessage[] = [];
let companyId = "";
const DAY = 86_400_000;

async function call(method: string, url: string, who: string | null, payload?: unknown) {
  const headers: Record<string, string> = {};
  if (who) headers.authorization = `Bearer ${T[who]}`;
  const res = await app.inject({ method: method as never, url, payload: payload as never, headers });
  let body: any = null;
  try { body = res.json(); } catch { body = null; }
  return { status: res.statusCode, body };
}
async function webhook(type: string, object: unknown) {
  const payload = JSON.stringify({ id: `evt_${++n}`, object: "event", type, data: { object } });
  const header = new Stripe("sk_test_x").webhooks.generateTestHeaderString({ payload, secret: WEBHOOK_SECRET });
  return (await app.inject({ method: "POST", url: `/stripe/webhook/${companyId}`, payload, headers: { "content-type": "application/json", "stripe-signature": header } })).statusCode;
}
async function sentInvoice(customerId: string, cents: number) {
  const inv = await call("POST", "/invoices", "owner", { customerId, lines: [{ description: "Lawn service", quantity: 1, unitPriceCents: cents }] });
  const s = await call("POST", `/invoices/${inv.body.id}/send`, "owner", { via: ["paper"] });
  return { id: inv.body.id as string, number: s.body.number as number, send: s.body };
}
/** Saves a card or bank account on the customer, the way the office's card form does. */
async function save(customerId: string, pm: string) {
  const s = await call("POST", `/customers/${customerId}/payment-methods/setup`, "office");
  const si = setups.get(s.body.setupIntentId)!;
  si.status = "succeeded"; si.pm = pm;
  const f = await call("POST", `/customers/${customerId}/payment-methods/finish`, "office", { setupIntentId: si.id });
  expect(f.status).toBe(200);
  return f.body.method.id as string;
}
const attention = async () => (await call("GET", "/payments/attention", "office")).body;
const rowFor = async (invoiceId: string) => (await attention()).failed.rows.find((r: any) => r.invoiceId === invoiceId);
const intentFor = (invoiceId: string) => [...intents.values()].filter((i) => i.metadata.crewdeskInvoiceId === invoiceId).at(-1)!;
/** The bank sends a payment back. */
async function comesBack(invoiceId: string, code: string, message = "The bank returned this payment.") {
  const pi = intentFor(invoiceId);
  pi.status = "requires_payment_method"; pi.failure = { code, message };
  expect(await webhook("payment_intent.payment_failed", { id: pi.id, object: "payment_intent" })).toBe(200);
  return pi;
}
const failuresOf = async (invoiceId: string) => (await call("GET", `/invoices/${invoiceId}`, "office")).body.paymentFailures as any[];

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
  T.owner = (await app.inject({ method: "POST", url: "/auth/signup", payload: { companyName: "Retry Co", firstName: "Rae", lastName: "Owner", email: email("owner"), password: "password123" } })).json().token;
  await call("PUT", "/auth/policy", "owner", { twoFactorRequiredFor: "none" });
  await call("PUT", "/company", "owner", { name: "Retry Co", addressLine1: "1 Main", city: "Norman", state: "OK", zip: "73069", email: "office@fp.test", timezone: "America/Chicago" });
  companyId = (await call("GET", "/auth/me", "owner")).body.company.id;
  await call("POST", "/employees", "owner", { firstName: "Olive", lastName: "Office", email: email("office"), password: "password123", role: "manager" });
  T.office = (await app.inject({ method: "POST", url: "/auth/login", payload: { email: email("office"), password: "password123" } })).json().token;
  expect((await call("PUT", "/stripe/settings", "owner", { publishableKey: "pk_test_abcdefghij", secretKey: "sk_test_good" })).status).toBe(200);
  for (const [k, first, last] of [["ann", "Ann", "Apple"], ["bob", "Bob", "Berry"], ["cat", "Cat", "Cole"], ["dee", "Dee", "Dunn"], ["eve", "Eve", "Elm"]]) {
    ID[k] = (await call("POST", "/customers", "owner", { firstName: first, lastName: last, email: email(k) })).body.id;
  }
  M.ann = await save(ID.ann, P.low);
  M.bob = await save(ID.bob, P.bank);
  M.cat = await save(ID.cat, P.lost);
  M.dee = await save(ID.dee, P.old);
  for (const k of ["ann", "cat", "dee"]) expect((await call("PUT", `/customers/${ID[k]}/preferred-payment`, "owner", { preferredPayment: "autopay" })).body).toMatchObject({ autopay: true });
  expect((await call("PUT", `/customers/${ID.bob}/preferred-payment`, "owner", { preferredPayment: "autopay_ach" })).body).toMatchObject({ autopay: true });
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

describe("failed payments", () => {
  let first = "";

  it("keeps an autopay decline: who, which card, why; the office trying again is kept too, as a new charge", async () => {
    const inv = await sentInvoice(ID.ann, 8500);
    first = inv.id;
    expect(inv.send.autopay).toMatchObject({ ok: false });
    expect(inv.send.autopay.error).toMatch(/Mastercard ·· 0341: Declined: not enough funds/);
    const att = await attention();
    expect(att.failed).toMatchObject({ total: 1, rows: [{
      invoiceId: inv.id, balanceCents: 8500, customer: { id: ID.ann, name: "Ann Apple" }, retries: 0, retriesLeft: 4, nextRetryAt: null,
      failure: { source: "autopay", methodType: "card", method: "Mastercard ·· 0341", amountCents: 8500, reason: "Declined: not enough funds", retryable: true },
    }] });
    // Nothing is set to retry by itself yet: the list says so, and where to turn it on.
    expect(att.retry).toMatchObject({ on: false, own: { name: "Failed payment (Crewdesk)", enabled: false } });
    expect(att.methods.failed).toMatchObject([{ id: M.ann, label: "Mastercard ·· 0341", failReason: "Declined: not enough funds", autopay: true, customer: { id: ID.ann, name: "Ann Apple" } }]);
    // The office presses Charge: declined again, kept as theirs, and asked of Stripe as a new charge (not the old answer replayed).
    const again = await call("POST", `/invoices/${inv.id}/charge`, "office", {});
    expect(again.status).toBe(400);
    expect(again.body.error).toMatch(/Declined: not enough funds/);
    const keys = calls.filter((c) => c.method === "POST" && c.path === "/v1/payment_intents" && c.form.get("metadata[crewdeskInvoiceId]") === inv.id).map((c) => c.key);
    expect(keys).toHaveLength(2);
    expect(new Set(keys).size).toBe(2);
    const page = (await call("GET", `/invoices/${inv.id}`, "office")).body;
    expect(page.paymentFailureOpen).toBe(true);
    expect(page.paymentFailures.map((f: any) => f.source)).toEqual(["office", "autopay"]);
    expect((await attention()).failed.total).toBe(1);
  });

  it("My Day shows them; Handled takes one off the list until another payment on it fails", async () => {
    let day = (await call("GET", "/my-day", "office")).body;
    expect(day.failedPayments).toMatchObject({ total: 1, rows: [{ invoiceId: first }] });
    expect(day.cardsToWatch).toMatchObject({ failed: 1 });
    expect((await call("POST", `/payments/attention/${first}/handled`, "office", {})).status).toBe(200);
    expect((await attention()).failed.total).toBe(0);
    expect((await call("GET", `/invoices/${first}`, "office")).body.paymentFailureOpen).toBe(false);
    day = (await call("GET", "/my-day", "office")).body;
    expect(day.failedPayments.total).toBe(0);
    // Another decline on it: back on the list.
    expect((await call("POST", `/invoices/${first}/charge`, "office", {})).status).toBe(400);
    expect((await attention()).failed.total).toBe(1);
    // And "handled" can be taken back.
    await call("POST", `/payments/attention/${first}/handled`, "office", {});
    expect((await call("POST", `/payments/attention/${first}/handled`, "office", { handled: false })).status).toBe(200);
    expect((await attention()).failed.total).toBe(1);
    expect((await call("POST", `/payments/attention/${ID.ann}/handled`, "office", {})).status).toBe(404);
  });

  it("an expired card is a failed payment too; autopay with nothing on file is not", async () => {
    const dee = await sentInvoice(ID.dee, 2500);
    expect(dee.send.autopay).toMatchObject({ ok: false });
    expect(dee.send.autopay.error).toMatch(/Visa ·· 1881 has expired/);
    expect(await rowFor(dee.id)).toMatchObject({ failure: { source: "autopay", reason: "The card has expired", method: "Visa ·· 1881" } });
    const eve = await sentInvoice(ID.eve, 1900);
    expect(eve.send.autopay).toBeNull();
    expect(await rowFor(eve.id)).toBeUndefined();
    expect(await failuresOf(eve.id)).toEqual([]);
    // Cards to watch: the one that has run out, and the ones whose last charge failed.
    const { methods } = await attention();
    expect(methods.expired).toMatchObject([{ id: M.dee, label: "Visa ·· 1881", expired: true, customer: { name: "Dee Dunn" } }]);
    expect(methods.expired[0].daysLeft).toBeLessThan(0);
    expect(methods.failed.map((m: any) => m.id).sort()).toEqual([M.ann, M.dee].sort());
    expect(methods.expiring).toEqual([]);
    // One that runs out at the end of this month is "expiring".
    const [y, mo] = methods.today.split("-").map(Number);
    await db.update(customerPaymentMethods).set({ expMonth: mo, expYear: y }).where(eq(customerPaymentMethods.id, M.cat));
    const soon = (await attention()).methods.expiring;
    expect(soon).toMatchObject([{ id: M.cat, expired: false }]);
    expect(soon[0].daysLeft).toBeGreaterThanOrEqual(0);
    expect(soon[0].daysLeft).toBeLessThanOrEqual(30);
    await db.update(customerPaymentMethods).set({ expMonth: 6, expYear: y + 3 }).where(eq(customerPaymentMethods.id, M.cat));
  });

  it("the retry: only after a failure, at most once a day and four times in all", async () => {
    const t = Date.now() + DAY;
    const none = await sentInvoice(ID.eve, 1000);
    expect(await retryPayment(companyId, none.id, new Date(t))).toEqual({ status: "skipped", detail: "No payment has failed on this invoice, so there's nothing to retry" });
    const r1 = await retryPayment(companyId, first, new Date(t));
    expect(r1.status).toBe("failed");
    expect(r1.detail).toMatch(/^Retry 1 of 4 didn't go through\. Mastercard ·· 0341: Declined: not enough funds/);
    expect((await failuresOf(first))[0]).toMatchObject({ source: "retry", reason: "Declined: not enough funds" });
    expect(await retryPayment(companyId, first, new Date(t + 3_600_000))).toEqual({ status: "skipped", detail: "Not retried: this invoice was already retried in the last day" });
    for (const [i, d] of [1, 2, 3].entries()) expect((await retryPayment(companyId, first, new Date(t + d * DAY))).detail).toMatch(new RegExp(`^Retry ${i + 2} of 4 didn't go through`));
    expect(await retryPayment(companyId, first, new Date(t + 5 * DAY))).toEqual({ status: "skipped", detail: "Not retried: this invoice has already been retried 4 times" });
    expect(await rowFor(first)).toMatchObject({ retries: 4, retriesLeft: 0 });
    // Each retry was its own charge at Stripe, marked as a retry.
    const tries = calls.filter((c) => c.method === "POST" && c.path === "/v1/payment_intents" && c.form.get("metadata[crewdeskInvoiceId]") === first && c.form.get("metadata[retry]") === "1");
    expect(tries).toHaveLength(4);
    expect(new Set(tries.map((c) => c.key)).size).toBe(4);
    // A retry that's declined starts no automation of its own.
    const kinds = (await db.select({ kind: automationEvents.kind }).from(automationEvents).where(and(eq(automationEvents.companyId, companyId), eq(automationEvents.subjectId, first)))).map((e) => e.kind);
    expect(kinds.filter((k) => k === "payment_retry_declined")).toHaveLength(4);
  });

  it("a card its bank said never to try again isn't retried; a different card on file is", async () => {
    const inv = await sentInvoice(ID.cat, 4000);
    expect(inv.send.autopay.error).toMatch(/Visa ·· 9987: Declined by the card's bank: the card was reported lost/);
    expect(await rowFor(inv.id)).toMatchObject({ failure: { retryable: false } });
    const no = await retryPayment(companyId, inv.id, new Date());
    expect(no.status).toBe("skipped");
    expect(no.detail).toMatch(/^Not retried: Visa ·· 9987 can't be tried again \(Declined by the card's bank: the card was reported lost\)/);
    expect((await db.select({ n: invoices.payRetries }).from(invoices).where(eq(invoices.id, inv.id)))[0].n).toBe(0);
    // The customer's new card, made the default: the retry charges that one.
    const fresh = await save(ID.cat, P.good);
    expect((await call("POST", `/customers/${ID.cat}/payment-methods/${fresh}/default`, "office", {})).status).toBe(200);
    expect(await retryPayment(companyId, inv.id, new Date())).toEqual({ status: "done", detail: "Retry 1 of 4: charged $40.00 to Visa ·· 4242" });
    expect((await call("GET", `/invoices/${inv.id}`, "office")).body).toMatchObject({ status: "paid", paymentFailureOpen: false });
    expect(await rowFor(inv.id)).toBeUndefined();
    expect(await retryPayment(companyId, inv.id, new Date(Date.now() + 2 * DAY))).toEqual({ status: "skipped", detail: "The invoice is paid" });
  });

  it("a bank payment that comes back is kept; a bank account is retried only for 'not enough funds', and twice at most", async () => {
    const inv = await sentInvoice(ID.bob, 3000);
    expect(inv.send.autopay).toMatchObject({ ok: true });
    expect(await rowFor(inv.id)).toBeUndefined();
    await comesBack(inv.id, "insufficient_funds");
    expect(await rowFor(inv.id)).toMatchObject({ balanceCents: 3000, failure: { source: "autopay", methodType: "ach", method: "Arvest Bank checking ·· 6789", reason: "Returned by the bank: not enough funds", retryable: true } });
    // The failed payment keeps the bank account it was made from.
    expect((await call("GET", `/invoices/${inv.id}`, "office")).body.payments).toMatchObject([{ status: "failed", method: "ach" }]);
    // Stripe saying so twice changes nothing.
    await webhook("payment_intent.payment_failed", { id: intentFor(inv.id).id, object: "payment_intent" });
    expect(await failuresOf(inv.id)).toHaveLength(1);
    expect((await attention()).methods.failed.map((m: any) => m.id)).toContain(M.bob);

    const t = Date.now() + DAY;
    expect(await retryPayment(companyId, inv.id, new Date(t))).toEqual({ status: "done", detail: "Retry 1 of 4: a bank payment of $30.00 from Arvest Bank checking ·· 6789 is on its way (about 4 business days)" });
    // On its way: off the list, and nothing more is tried meanwhile.
    expect(await rowFor(inv.id)).toBeUndefined();
    expect(await retryPayment(companyId, inv.id, new Date(t + 2 * DAY))).toEqual({ status: "skipped", detail: "A bank payment for this invoice is on its way" });
    // The retry comes back too (days later): automations hear of it like any failed payment.
    await comesBack(inv.id, "insufficient_funds");
    expect((await failuresOf(inv.id)).map((f: any) => f.source)).toEqual(["retry", "autopay"]);
    const kinds = (await db.select({ kind: automationEvents.kind }).from(automationEvents).where(and(eq(automationEvents.companyId, companyId), eq(automationEvents.subjectId, inv.id)))).map((e) => e.kind);
    expect(kinds).toEqual(["payment_declined", "payment_declined"]);
    expect((await retryPayment(companyId, inv.id, new Date(t + 5 * DAY))).detail).toMatch(/^Retry 2 of 4: a bank payment/);
    await comesBack(inv.id, "insufficient_funds");
    expect(await retryPayment(companyId, inv.id, new Date(t + 10 * DAY))).toEqual({ status: "skipped", detail: "Not retried: a bank account is retried at most 2 times" });
    expect(await rowFor(inv.id)).toMatchObject({ retries: 2 });

    // Any other reason (a closed account here) needs the customer: never retried.
    const closed = await sentInvoice(ID.bob, 1500);
    await comesBack(closed.id, "account_closed");
    expect(await rowFor(closed.id)).toMatchObject({ failure: { reason: "Returned by the bank: the account is closed", retryable: false } });
    const no = await retryPayment(companyId, closed.id, new Date(t));
    expect(no.detail).toMatch(/^Not retried: Arvest Bank checking ·· 6789 can't be tried again \(Returned by the bank: the account is closed\)/);
  });
});

describe("Crewdesk's own Failed payment automation", () => {
  let auto: any;

  it("is there from the start, switched off, and can't be deleted", async () => {
    // Crewdesk's own: this one and "On my way".
    const list = (await call("GET", "/automations", "owner")).body.automations.filter((a: any) => a.system);
    expect(list).toHaveLength(5);
    auto = list.find((a: any) => a.name === "Failed payment (Crewdesk)");
    expect(auto).toMatchObject({ name: "Failed payment (Crewdesk)", kind: "sequence", enabled: false });
    expect(auto.def.blocks).toHaveLength(1);
    expect(auto.def.blocks[0].trigger.key).toBe("customer_payment_declined");
    expect(auto.def.blocks[0].actions.map((a: any) => [a.action, a.waitMinutes])).toEqual([["message_customer", 0], ["retry_payment", 3 * 1440], ["retry_payment", 7 * 1440], ["create_assign_todo", 7 * 1440]]);
    expect(auto.def.stops.map((s: any) => s.key)).toEqual(["invoice_paid_in_full", "invoice_write_off"]);
    const del = await call("DELETE", `/automations/${auto.id}`, "owner");
    expect(del.status).toBe(400);
    expect(del.body.error).toMatch(/can't be deleted/);
    // Looking again makes no second one.
    expect((await call("GET", "/automations", "owner")).body.automations.filter((a: any) => a.system)).toHaveLength(5);
    // While it's off, a failed payment starts nothing.
    expect((await runAutomations(new Date(Date.now() + 60_000))).started).toBe(0);
  });

  it("one made before preferred contact (its first step \"Email Customer\") is moved to the new step once; a changed one is left alone", async () => {
    // The statement the update runs once, on every company's sequence.
    const upgrade = readFileSync(new URL("../drizzle/0155_preferred_contact.sql", import.meta.url), "utf8").split("--> statement-breakpoint")[1];
    const tpl = async (key: string) => (await db.select({ id: templates.id }).from(templates).where(and(eq(templates.companyId, companyId), eq(templates.systemKey, key))))[0].id;
    const [emailId, textId] = [await tpl("payment_failed_email"), await tpl("payment_failed_text")];
    const stored = async () => (await db.select().from(automations).where(eq(automations.id, auto.id)))[0];
    const first = async () => ((await stored()).def as any).blocks[0].actions[0];
    expect(await first()).toMatchObject({ action: "message_customer", templateId: emailId, textTemplateId: textId });
    // As it was made before: "Email Customer" with Crewdesk's own email, and the old description.
    const old = "When a payment is declined: emails the customer a link to pay or update their card, tries the payment again after 3 days and after 7 days, then makes a to-do for the office. It stops when the invoice is paid.";
    const asBefore = async (templateId: string) => {
      const def = structuredClone((await stored()).def) as any;
      def.blocks[0].actions[0] = { waitMinutes: 0, action: "email_customer", templateId, employeeIds: [], tagId: null, todoTitle: null };
      await db.update(automations).set({ def, description: old }).where(eq(automations.id, auto.id));
    };
    await asBefore(emailId);
    await db.execute(sql.raw(upgrade));
    expect(await first()).toMatchObject({ action: "message_customer", templateId: emailId, textTemplateId: textId, waitMinutes: 0 });
    expect((await stored()).description).toMatch(/by their preferred contact/);
    expect(((await stored()).def as any).blocks[0].actions.map((a: any) => a.action)).toEqual(["message_customer", "retry_payment", "retry_payment", "create_assign_todo"]);
    expect((await stored()).enabled).toBe(false);
    // One whose first step was pointed at another email is somebody's own choice: left as it is.
    const other = (await call("POST", "/templates", "owner", { channel: "email", audience: "customer", name: "Our own failed payment email", subject: "About your payment", body: "<p>Please call us.</p>" })).body.id;
    await asBefore(other);
    await db.execute(sql.raw(upgrade));
    expect(await first()).toMatchObject({ action: "email_customer", templateId: other });
    // Back as Crewdesk makes it, for the tests below.
    await asBefore(emailId);
    await db.execute(sql.raw(upgrade));
    expect((await first()).action).toBe("message_customer");
  });

  it("switched on: the email at once, a retry after 3 days, another after 7, and it stops when the invoice is paid", async () => {
    expect((await call("POST", `/automations/${auto.id}/enabled`, "owner", { enabled: true })).body).toMatchObject({ enabled: true });
    sent.length = 0;
    const inv = await sentInvoice(ID.ann, 6000);
    expect(inv.send.autopay).toMatchObject({ ok: false });
    const t0 = Date.now();
    expect((await runAutomations(new Date(t0 + 60_000))).started).toBe(1);
    expect((await attention()).retry).toMatchObject({ on: true, own: { enabled: true } });
    const mail = sent.find((m) => m.to === email("ann") && /didn't go through/.test(m.subject))!;
    expect(mail.subject).toBe("Your payment to Retry Co didn't go through");
    expect(mail.html).toContain("Mastercard ·· 0341");
    expect(mail.html).toContain(`invoice ${inv.number}`);
    // The office tries the card as well: one run per invoice is enough.
    await call("POST", `/invoices/${inv.id}/charge`, "office", {});
    expect((await runAutomations(new Date(t0 + 2 * 60_000))).started).toBe(0);
    const runs = await db.select().from(automationRuns).where(and(eq(automationRuns.automationId, auto.id), eq(automationRuns.subjectId, inv.id)));
    expect(runs.map((r) => [r.status, r.reason]).sort()).toEqual([["running", null], ["skipped", "Already running for this invoice"]].sort());
    const run = runs.find((r) => r.status === "running")!;
    const steps = async () => (await db.select().from(automationSteps).where(eq(automationSteps.runId, run.id)).orderBy(automationSteps.idx)).map((s) => ({ status: s.status, detail: s.detail }));
    // The list says when it will be tried next.
    const next = (await rowFor(inv.id)).nextRetryAt;
    expect(Math.abs(new Date(next).getTime() - (t0 + 3 * DAY))).toBeLessThan(120_000);

    // Day 3: tried, declined. It starts nothing new and the sequence carries on.
    expect(await runAutomations(new Date(t0 + 3 * DAY + 120_000))).toMatchObject({ started: 0 });
    expect((await steps())[1]).toMatchObject({ status: "failed" });
    expect((await steps())[1].detail).toMatch(/^Retry 1 of 4 didn't go through\. Mastercard ·· 0341: Declined: not enough funds/);
    expect((await runAutomations(new Date(t0 + 3 * DAY + 180_000))).started).toBe(0);
    expect(await rowFor(inv.id)).toMatchObject({ retries: 1, retriesLeft: 3 });

    // Day 7: there's money in the account now. Charged, and the to-do is never made.
    declining.delete(P.low);
    await runAutomations(new Date(t0 + 7 * DAY + 120_000));
    const done = await steps();
    expect(done[2]).toEqual({ status: "done", detail: "Retry 2 of 4: charged $60.00 to Mastercard ·· 0341" });
    expect(done[3].status).toBe("stopped");
    expect((await db.select().from(automationRuns).where(eq(automationRuns.id, run.id)))[0].status).toBe("stopped");
    expect((await call("GET", `/invoices/${inv.id}`, "office")).body.status).toBe("paid");
    expect(await rowFor(inv.id)).toBeUndefined();
    expect(await db.select().from(todos).where(and(eq(todos.companyId, companyId), sql`${todos.title} like 'Call %'`))).toHaveLength(0);
    // The card works again: it's off the failed list.
    expect((await attention()).methods.failed.map((m: any) => m.id)).not.toContain(M.ann);
  });

  it("when the retries don't work, the owner gets a to-do; a retry needs a trigger about an invoice", async () => {
    declining.set(P.low, "insufficient_funds");
    const inv = await sentInvoice(ID.ann, 7000);
    const t0 = Date.now();
    expect((await runAutomations(new Date(t0 + 60_000))).started).toBe(1);
    await runAutomations(new Date(t0 + 3 * DAY + 120_000));
    await runAutomations(new Date(t0 + 7 * DAY + 120_000));
    const [run] = await db.select().from(automationRuns).where(and(eq(automationRuns.automationId, auto.id), eq(automationRuns.subjectId, inv.id)));
    expect(run.status).toBe("done");
    const made = await db.select().from(todos).where(and(eq(todos.companyId, companyId), sql`${todos.title} like 'Call %'`));
    expect(made).toHaveLength(1);
    expect(made[0].title).toBe(`Call Ann Apple: the payment for invoice ${inv.number} failed`);
    expect(await rowFor(inv.id)).toMatchObject({ retries: 2, retriesLeft: 2, nextRetryAt: null });
    // A retry can't hang off a trigger with no invoice behind it.
    const simple = (key: string) => ({ kind: "simple", name: "Retry a day later", trigger: { key, tagIds: [], serviceIds: [], propertyTagIds: [], days: null }, delayMinutes: 1440, action: { action: "retry_payment", waitMinutes: 0, templateId: null, employeeIds: [], tagId: null, todoTitle: null } });
    const bad = await call("POST", "/automations", "owner", simple("customer_added"));
    expect(bad.status).toBe(400);
    expect(bad.body.error).toMatch(/Retry the Payment: choose a trigger about an invoice/);
    // On a failed payment it saves, and can be turned on.
    const ok = await call("POST", "/automations", "owner", simple("customer_payment_declined"));
    expect(ok.status).toBe(200);
    expect(ok.body.problems).toEqual([]);
  });
});

describe("late fees charged to autopay customers (Settings → Company Defaults)", () => {
  it("charges an autopay customer's card when a fee is added; a decline goes to the failed payments; others aren't charged", async () => {
    // This company's automations are switched off first, so the payments here leave nothing for another test file's
    // automation run (they share one database) to pick up.
    await db.update(automations).set({ enabled: false }).where(eq(automations.companyId, companyId));
    // The late fee steps are on before the invoices go out (an invoice keeps the steps it was sent with), and the charge is turned on.
    expect((await call("PUT", "/company-defaults/lateFees", "owner", { value: { enabled: true, emailCustomer: true, rules: [{ days: 30, kind: "amount", value: 1500 }] } })).status).toBe(200);
    expect((await call("PUT", "/company-defaults/lateFeeAutoCharge", "owner", { value: true })).body).toMatchObject({ value: true, standard: false });
    const Q = { gus: `pm_gus_${suffix}`, hal: `pm_hal_${suffix}`, ivy: `pm_ivy_${suffix}` };
    PMS[Q.gus] = card(Q.gus, "visa", "1111", 3, today.getUTCFullYear() + 3);
    PMS[Q.hal] = card(Q.hal, "visa", "2222", 3, today.getUTCFullYear() + 3);
    PMS[Q.ivy] = card(Q.ivy, "visa", "3333", 3, today.getUTCFullYear() + 3);
    declining.set(Q.hal, "insufficient_funds");
    for (const [k, first] of [["gus", "Gus"], ["hal", "Hal"], ["ivy", "Ivy"]]) ID[k] = (await call("POST", "/customers", "owner", { firstName: first, lastName: "Late", email: email(k) })).body.id;
    // Sent before a card was on file, so nothing was charged then.
    const inv = { gus: await sentInvoice(ID.gus, 10000), hal: await sentInvoice(ID.hal, 10000), ivy: await sentInvoice(ID.ivy, 10000) };
    for (const k of ["gus", "hal", "ivy"] as const) await save(ID[k], Q[k]);
    await call("PUT", `/customers/${ID.gus}/preferred-payment`, "owner", { preferredPayment: "autopay" });
    await call("PUT", `/customers/${ID.hal}/preferred-payment`, "owner", { preferredPayment: "autopay" });
    expect((await call("PUT", `/customers/${ID.ivy}/preferred-payment`, "owner", { preferredPayment: "card" })).body).toMatchObject({ autopay: false });
    const ago = new Date(Date.now() - 31 * DAY).toISOString().slice(0, 10);
    for (const k of ["gus", "hal", "ivy"] as const) await db.update(invoices).set({ sentOn: ago }).where(eq(invoices.id, inv[k].id));
    sent.length = 0;
    await applyLateFees();
    // Gus: the fee went on and the balance with it was charged to his card.
    const g = (await call("GET", `/invoices/${inv.gus.id}`, "office")).body;
    expect(g).toMatchObject({ totalCents: 11500, status: "paid" });
    expect(intentFor(inv.gus.id)).toMatchObject({ amount: 11500, status: "succeeded", metadata: { autopay: "1" } });
    const toGus = sent.find((m) => m.to === email("gus") && /Late fee added/.test(m.subject))!;
    expect(toGus.text).toMatch(/\$115\.00 \(the balance with the fee\) was charged to your Visa ·· 1111/);
    expect(toGus.text).not.toMatch(/Pay online/);
    // Hal: declined, kept with the failed payments (an autopay charge), and the email asks him to pay.
    expect((await call("GET", `/invoices/${inv.hal.id}`, "office")).body).toMatchObject({ totalCents: 11500, status: "sent" });
    expect((await failuresOf(inv.hal.id)).at(-1)).toMatchObject({ source: "autopay", amountCents: 11500 });
    expect(await rowFor(inv.hal.id)).toBeDefined();
    expect(sent.find((m) => m.to === email("hal") && /Late fee added/.test(m.subject))!.text).toMatch(/The balance is now \$115\.00/);
    // Ivy pays by card when she chooses (not autopay): the fee is added, nothing is charged.
    expect((await call("GET", `/invoices/${inv.ivy.id}`, "office")).body).toMatchObject({ totalCents: 11500, status: "sent" });
    expect([...intents.values()].some((i) => i.metadata.crewdeskInvoiceId === inv.ivy.id)).toBe(false);
  });
});
