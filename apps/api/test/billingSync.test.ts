import { randomUUID } from "node:crypto";
/** Bigcapital sync for billing, against a pretend Bigcapital: customers, items, invoices, payments, voids, failures and retries. */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createServer, type Server } from "node:http";
import type { FastifyInstance } from "fastify";
import { and, eq } from "drizzle-orm";
import { DEFAULT_ACCOUNTING_SETTINGS } from "@crewdesk/shared";
import { buildApp } from "../src/app";
import { db, pool } from "../src/db";
import { accountingPostings, customerCredits, customers, importLinks, invoiceLines, invoicePayments, invoices, paymentRefunds, prepayments } from "../src/db/schema";
import { flushBillingSync, retryBillingSyncs, syncInvoice, syncPayment } from "../src/lib/billingSync";
import { unpostImported } from "../src/lib/unpostImported";
import { flushNotifications, setPushTransport } from "../src/lib/notify";

/* ── A pretend Bigcapital ── */
type Call = { method: string; path: string; body: any };
const calls: Call[] = [];
let failInvoices = false;
/** A Bigcapital that answers 404 to every DELETE (a wrong request), or just to the paths in `lost` (already gone). */
let noDeleteRoute = false;
/** How many of the next DELETEs Bigcapital answers with "too many requests" (and a 7-second Retry-After). */
let tooMany = 0;
/** Refuse to delete a credit note that is still applied to an invoice, as the real Bigcapital does. */
let strictCredits = false;
const lost = new Set<string>();
let failJournals = false;
let taxFeatureOff = true;
const taxRates: { id: number; name: string; code: string; rate: number }[] = [];
let nextId = 500;
const items: { id: number; name: string }[] = [{ id: 99, name: "Core aeration" }];
const ACCOUNTS: { id: number; code: string; name: string; account_type: string; active: boolean }[] = [["1020", 1002], ["1030", 1034], ["4000", 1026], ["4100", 1047], ["4200", 1048], ["4950", 1028], ["20006", 1090]]
  .map(([code, id]) => ({ id: id as number, code: code as string, name: `Acct ${code}`, account_type: "income", active: true }));
// Accounts Receivable (Bigcapital's own, coded 1200 in these books): where refunds go back to what the customer owes.
ACCOUNTS.push({ id: 1006, code: "1200", name: "Accounts Receivable", account_type: "accounts-receivable", active: true });
// As the real books have them: 2400 Customer Prepayments and 4900 Discounts and credits.
ACCOUNTS.push({ id: 1029, code: "2400", name: "Customer Prepayments", account_type: "other-current-liability", active: true }, { id: 1031, code: "4900", name: "Discounts & Credits", account_type: "income", active: true });
const applied: { id: number; creditNoteId: number; invoiceId: number; amount: number }[] = [];
let server: Server;
let baseUrl = "";

function fake() {
  return createServer((req, res) => {
    let raw = "";
    req.on("data", (c) => (raw += c));
    req.on("end", () => {
      const path = (req.url ?? "").replace(/^\/api/, "");
      const body = raw ? JSON.parse(raw) : null;
      calls.push({ method: req.method!, path, body });
      const send = (status: number, data: unknown) => { res.writeHead(status, { "Content-Type": "application/json" }); res.end(JSON.stringify(data)); };
      if (req.headers.authorization !== "Bearer bc_test_key") return send(401, { message: "Unauthorized" });
      if (req.method === "GET" && path.startsWith("/accounts")) return send(200, { accounts: ACCOUNTS });
      if (req.method === "POST" && path === "/accounts") { const id = nextId++; ACCOUNTS.push({ id, code: body.code, name: body.name, account_type: body.accountType, active: true }); return send(200, { id }); }
      if (path.startsWith("/credit-notes")) {
        const seg = path.split("?")[0].split("/");
        if (req.method === "POST" && seg.length === 2) return send(201, { id: nextId++ });
        if (req.method === "POST" && seg[3] === "apply-invoices") { for (const e of body.entries) applied.push({ id: nextId++, creditNoteId: Number(seg[2]), invoiceId: e.invoiceId, amount: e.amount }); return send(200, {}); }
        if (req.method === "GET" && seg[3] === "applied-invoices") return send(200, applied.filter((a) => a.creditNoteId === Number(seg[2])).map((a) => ({ id: a.id, invoice_id: a.invoiceId, amount: a.amount })));
        // As Bigcapital does: an application is removed by its own id, and a credit note still applied to an invoice can't be deleted.
        if (req.method === "DELETE" && seg[2] === "applied-invoices") { const at = applied.findIndex((a) => a.id === Number(seg[3])); if (at < 0) return send(404, { message: "Not found" }); applied.splice(at, 1); return send(200, {}); }
        if (req.method === "DELETE" && strictCredits && applied.some((a) => a.creditNoteId === Number(seg[2]))) return send(400, { errors: [{ type: "CREDIT_NOTE_HAS_APPLIED_INVOICES" }] });
        return send(200, {});
      }
      if (req.method === "GET" && path.startsWith("/items")) return send(200, { items });
      if (req.method === "POST" && path === "/items") {
        if (items.some((i) => i.name.toLowerCase() === body.name.toLowerCase())) return send(400, { errors: [{ type: "ITEM_NAME_EXISTS", code: 100 }] });
        const id = nextId++; items.push({ id, name: body.name });
        return send(200, { id, message: "The item has been successfully created." });
      }
      if (path.startsWith("/tax-rates")) {
        if (taxFeatureOff) return send(400, { errors: [{ type: "SALES_TAX_FEATURE_NOT_ENABLED", message: "The sales tax feature is not enabled.", code: 400 }] });
        if (req.method === "GET") return send(200, { data: taxRates });
        const id = nextId++; taxRates.push({ id, name: body.name, code: body.code, rate: body.rate });
        return send(200, { id, message: "The tax rate has been created successfully." });
      }
      if (req.method === "POST" && path === "/customers") return send(201, { id: nextId++, displayName: body.displayName });
      if (req.method === "PUT" && path.startsWith("/customers/")) return send(200, { id: Number(path.split("/")[2]) });
      if (req.method === "DELETE" && tooMany > 0) { tooMany--; res.setHeader("Retry-After", "7"); return send(429, { message: "ThrottlerException: Too Many Requests" }); }
      if (req.method === "DELETE" && (noDeleteRoute || lost.has(path))) return send(404, { message: `Cannot DELETE ${path}` });
      if (path.startsWith("/sale-invoices")) {
        if (failInvoices) return send(500, { message: "Bigcapital is restarting" });
        if (req.method === "POST") return send(201, { id: nextId++, invoiceNo: body.invoiceNo });
        return send(200, { id: Number(path.split("/")[2]) });
      }
      if (path.startsWith("/payments-received")) {
        if (req.method === "POST") return send(201, { id: nextId++ });
        return send(200, { id: Number(path.split("/")[2]) });
      }
      if (path.startsWith("/manual-journals")) {
        if (failJournals) return send(500, { message: "Bigcapital is restarting" });
        if (req.method === "POST") return send(201, { id: nextId++ });
        return send(200, { id: Number(path.split("/")[2]) });
      }
      send(404, { message: `Cannot ${req.method} ${path}` });
    });
  });
}

let app: FastifyInstance;
const suffix = Date.now();
const email = (n: string) => `${n}-${suffix}@bcsync.test`;
const T: Record<string, string> = {};
const ID: Record<string, string> = {};
async function call(method: string, url: string, who: string, payload?: unknown) {
  const res = await app.inject({ method: method as never, url, payload: payload as never, headers: { authorization: `Bearer ${T[who]}` } });
  return { status: res.statusCode, body: res.json() };
}
const last = (method: string, prefix: string) => [...calls].reverse().find((c) => c.method === method && c.path.startsWith(prefix));
const count = (method: string, prefix: string) => calls.filter((c) => c.method === method && c.path.startsWith(prefix)).length;

beforeAll(async () => {
  server = fake();
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", () => r()));
  const addr = server.address();
  baseUrl = `http://127.0.0.1:${typeof addr === "object" && addr ? addr.port : 0}`;
  setPushTransport({ send: async (m) => m.map(() => ({ status: "ok" as const, id: "x" })) });
  app = await buildApp({ logger: false });
  T.owner = (await app.inject({ method: "POST", url: "/auth/signup", payload: { companyName: "Sync Co", firstName: "Sy", lastName: "Owner", email: email("owner"), password: "password123" } })).json().token;
  await call("PUT", "/auth/policy", "owner", { twoFactorRequiredFor: "none" });
  // The owner's deletes need deleting switched on (Settings → Recycle Bin); these tests are about the deletes themselves.
  await call("PUT", "/recycle-bin/deleting", "owner", { on: true, autoOff: "never" });
  const saved = await call("PUT", "/accounting/settings", "owner", { ...DEFAULT_ACCOUNTING_SETTINGS, enabled: true, baseUrl, apiKey: "bc_test_key" });
  expect(saved.status).toBe(200);
  ID.round = (await call("POST", "/service-types", "owner", { name: "Fertilizer & weed control round", pricing: "per_thousand", priceCents: 425, minimumCents: 4000, incomeAccountCode: "4000" })).body.id;
  ID.aer = (await call("POST", "/service-types", "owner", { name: "Core aeration", pricing: "flat", priceCents: 9500, incomeAccountCode: "4200" })).body.id;
  const c = await call("POST", "/customers", "owner", {
    firstName: "Rita", lastName: "Real", email: "rita@example.com", phone: "4055550199", billingStreet: "12 Oak St", billingCity: "Norman", billingZip: "73069",
    property: { street: "12 Oak St", city: "Norman", zip: "73069", lawnSqFt: 10000 },
  });
  ID.rita = c.body.id;
  await call("POST", "/crm/sample-customers", "owner");
  ID.sample = (await call("GET", "/customers?q=jane", "owner")).body.rows[0].id;
});

afterAll(async () => {
  await app.close();
  await flushNotifications();
  await pool.end();
  server.close();
});

async function sentInvoice(customerId: string, lines: unknown[], extra = {}) {
  const inv = await call("POST", "/invoices", "owner", { customerId, issueDate: "2026-03-02", dueDate: "2026-03-17", lines, ...extra });
  await call("POST", `/invoices/${inv.body.id}/send`, "owner", { via: ["paper"] });
  await flushBillingSync();
  return inv.body.id as string;
}

describe("Bigcapital billing sync", () => {
  it("drafts stay out; sending creates the customer, the items and the invoice with the same number", async () => {
    const draft = await call("POST", "/invoices", "owner", { customerId: ID.rita, lines: [{ description: "x", quantity: 1, unitPriceCents: 100 }] });
    await flushBillingSync();
    expect(calls.length).toBe(0);
    await call("DELETE", `/invoices/${draft.body.id}`, "owner");

    ID.inv = await sentInvoice(ID.rita, [
      { serviceTypeId: ID.round, description: "Round 1", quantity: 1, unitPriceCents: 4250, incomeAccountCode: "4000" },
      { serviceTypeId: ID.aer, description: "Core aeration", quantity: 1, unitPriceCents: 9500, incomeAccountCode: "4200" },
      { description: "Gate repair", quantity: 2, unitPriceCents: 1250, incomeAccountCode: "4950" },
    ], { discountKind: "amount", discountValue: 1000, poNumber: "PO-1", notes: "Thanks!" });
    expect(last("POST", "/customers")!.body).toMatchObject({ customerType: "individual", displayName: "Rita Real", email: "rita@example.com", workPhone: "(405) 555-0199", billingAddress1: "12 Oak St", billingAddressPostcode: "73069", currencyCode: "USD", code: "1001" });
    // The service item is made; the existing "Core aeration" item is reused by name; one item for custom lines.
    expect(calls.filter((c) => c.method === "POST" && c.path === "/items").map((c) => c.body.name)).toEqual(["Fertilizer & weed control round", "Core aeration", "Services (Crewdesk)"]);
    expect(last("POST", "/items")!.body).toMatchObject({ type: "service", sellable: true, sellAccountId: 1028 });
    const inv = last("POST", "/sale-invoices")!.body;
    expect(inv).toMatchObject({ invoiceNo: "1001", invoiceDate: "2026-03-02", dueDate: "2026-03-17", delivered: true, referenceNo: "PO-1", invoiceMessage: "Thanks!", discount: 10, discountType: "amount" });
    expect(inv.entries).toEqual([
      expect.objectContaining({ index: 1, rate: 42.5, quantity: 1, sellAccountId: 1026, description: "Round 1" }),
      expect.objectContaining({ index: 2, itemId: 99, rate: 95, sellAccountId: 1048 }),
      expect.objectContaining({ index: 3, rate: 12.5, quantity: 2, sellAccountId: 1028 }),
    ]);
    const detail = await call("GET", `/invoices/${ID.inv}`, "owner");
    expect(detail.body.sync).toMatchObject({ connected: true, invoice: { status: "posted", error: null } });
    expect(detail.body.bigcapitalInvoiceId).toBeTruthy();
  });

  it("a second invoice reuses the customer and items", async () => {
    const before = { items: count("POST", "/items"), customers: count("POST", "/customers") };
    await sentInvoice(ID.rita, [{ serviceTypeId: ID.round, description: "Round 2", quantity: 1, unitPriceCents: 4250, incomeAccountCode: "4000" }]);
    expect({ items: count("POST", "/items"), customers: count("POST", "/customers") }).toEqual(before);
    expect(last("POST", "/sale-invoices")!.body.invoiceNo).toBe("1002");
  });

  it("payments go to Undeposited Funds against the invoice; voiding one deletes it", async () => {
    const bcInvoice = (await call("GET", `/invoices/${ID.inv}`, "owner")).body.bigcapitalInvoiceId;
    const p = await call("POST", `/invoices/${ID.inv}/payments`, "owner", { amountCents: 5000, method: "check", reference: "1042", receivedOn: "2026-03-10" });
    await flushBillingSync();
    expect(last("POST", "/payments-received")!.body).toMatchObject({
      paymentDate: "2026-03-10", depositAccountId: 1002, referenceNo: "Check 1042", amount: 50, entries: [{ invoiceId: Number(bcInvoice), paymentAmount: 50 }],
    });
    const detail = await call("GET", `/invoices/${ID.inv}`, "owner");
    expect(detail.body.sync.payments[p.body.payment.id]).toMatchObject({ status: "posted" });
    await call("POST", `/invoices/${ID.inv}/payments/${p.body.payment.id}/void`, "owner");
    await flushBillingSync();
    expect(last("DELETE", "/payments-received")).toBeTruthy();
  });

  it("editing a sent invoice updates it; editing the customer updates them", async () => {
    await call("PUT", `/invoices/${ID.inv}`, "owner", { customerId: ID.rita, issueDate: "2026-03-02", dueDate: "2026-03-31", lines: [{ serviceTypeId: ID.round, description: "Round 1 (corrected)", quantity: 1, unitPriceCents: 4000, incomeAccountCode: "4000" }] });
    await flushBillingSync();
    expect(last("PUT", "/sale-invoices")!.body).toMatchObject({ invoiceNo: "1001", dueDate: "2026-03-31", entries: [expect.objectContaining({ rate: 40 })] });
    await call("PUT", `/customers/${ID.rita}`, "owner", { firstName: "Rita", lastName: "Real", email: "rita.new@example.com", delivery: ["email"] });
    await flushBillingSync();
    expect(last("PUT", "/customers")!.body).toMatchObject({ email: "rita.new@example.com", displayName: "Rita Real" });
  });

  it("when Bigcapital is down it's recorded, retried on schedule and by the button", async () => {
    failInvoices = true;
    const id = await sentInvoice(ID.rita, [{ description: "Spring cleanup", quantity: 1, unitPriceCents: 20000, incomeAccountCode: "4200" }]);
    let detail = await call("GET", `/invoices/${id}`, "owner");
    expect(detail.body.sync.invoice).toMatchObject({ status: "failed" });
    expect(detail.body.sync.invoice.error).toMatch(/restarting/);
    // The button while it's still down: still failed.
    expect((await call("POST", `/invoices/${id}/sync`, "owner")).body.invoice.status).toBe("failed");
    failInvoices = false;
    // The scheduled retry picks up failures older than a couple of minutes.
    await db.update(accountingPostings).set({ updatedAt: new Date(Date.now() - 10 * 60_000) }).where(eq(accountingPostings.sourceId, id));
    await retryBillingSyncs();
    detail = await call("GET", `/invoices/${id}`, "owner");
    expect(detail.body.sync.invoice.status).toBe("posted");
    ID.retried = id;
  });

  it("voiding an invoice in the month of its date deletes the Bigcapital copy", async () => {
    const today = (await call("GET", "/my-day", "owner")).body.today as string;
    const id = await sentInvoice(ID.rita, [{ description: "Spring cleanup", quantity: 1, unitPriceCents: 20000, incomeAccountCode: "4200" }], { issueDate: today, dueDate: today });
    const bcId = (await call("GET", `/invoices/${id}`, "owner")).body.bigcapitalInvoiceId;
    expect(bcId).toBeTruthy();
    await call("POST", `/invoices/${id}/void`, "owner", { reason: "Duplicate" });
    await flushBillingSync();
    expect(last("DELETE", "/sale-invoices")!.path).toBe(`/sale-invoices/${bcId}`);
    expect((await call("GET", `/invoices/${id}`, "owner")).body.bigcapitalInvoiceId).toBeNull();
  });

  it("voiding an invoice in a later month keeps it in its own month and cancels it with a credit note on the day it was voided", async () => {
    const today = (await call("GET", "/my-day", "owner")).body.today as string;
    const detail = (await call("GET", `/invoices/${ID.retried}`, "owner")).body;
    expect(detail.issueDate.slice(0, 7) < today.slice(0, 7)).toBe(true);
    const bcId = detail.bigcapitalInvoiceId;
    const n = calls.length;
    await call("POST", `/invoices/${ID.retried}/void`, "owner", { reason: "Customer moved" });
    await flushBillingSync();
    const steps = () => calls.slice(n).filter((c) => c.method !== "GET");
    expect(steps().map((c) => `${c.method} ${c.path.replace(/\d+/g, "#")}`)).toEqual(["POST /credit-notes", "POST /credit-notes/#/apply-invoices"]);
    const note = steps()[0].body;
    expect(note).toMatchObject({ creditNoteDate: today, creditNoteNumber: `VOID-${detail.number}`, referenceNo: `Invoice ${detail.number}`, open: true });
    expect(note.note).toMatch(new RegExp(`cancelled on ${today} \\(Customer moved\\); it stays in ${detail.issueDate.slice(0, 7)} as reported`));
    // The same income account as the invoice's line (4200), for the whole invoice.
    expect(note.entries).toEqual([expect.objectContaining({ rate: 200, quantity: 1, sellAccountId: 1048 })]);
    expect(steps()[1].body.entries).toEqual([{ invoiceId: Number(bcId), amount: 200 }]);
    const after = (await call("GET", `/invoices/${ID.retried}`, "owner")).body;
    expect(after.bigcapitalInvoiceId).toBe(bcId);
    expect(after.sync.invoice).toMatchObject({ status: "posted" });
    // Done once: the button (or the scheduled retry) makes nothing new.
    const m = calls.length;
    expect((await call("POST", `/invoices/${ID.retried}/sync`, "owner")).status).toBe(200);
    expect(calls.slice(m).filter((c) => c.method !== "GET")).toEqual([]);
  });

  it("card payments go to Card Processor Clearing; a refund replaces the payment with what's left; clearing and failed bank payments stay out", async () => {
    const id = await sentInvoice(ID.rita, [{ description: "Round 2", quantity: 1, unitPriceCents: 9000, incomeAccountCode: "4000" }]);
    const [inv] = await db.select().from(invoices).where(eq(invoices.id, id));
    const base = { companyId: inv.companyId, invoiceId: id, customerId: inv.customerId, receivedOn: "2026-03-12", note: "Paid online" };
    const [card] = await db.insert(invoicePayments).values({ ...base, amountCents: 9000, method: "card", methodDetail: "Visa ·· 4242", stripePaymentId: `pi_bc_${suffix}_1` }).returning();
    await syncPayment(inv.companyId, card.id);
    const first = last("POST", "/payments-received")!;
    expect(first.body).toMatchObject({ depositAccountId: 1034, entries: [{ paymentAmount: 90 }] });
    // Part refunded: the old payment goes and one for $60 takes its place.
    const before = calls.length;
    await db.update(invoicePayments).set({ refundedCents: 3000 }).where(eq(invoicePayments.id, card.id));
    await syncPayment(inv.companyId, card.id);
    const after = calls.slice(before).filter((c) => c.method !== "GET");
    expect(after.map((c) => c.method)).toEqual(["DELETE", "POST"]);
    expect(after[1].body).toMatchObject({ depositAccountId: 1034, entries: [{ paymentAmount: 60 }] });
    expect(after[1].body.statement).toContain("$90.00 paid, $30.00 refunded");
    // Nothing changed: nothing sent.
    const again = calls.length;
    await syncPayment(inv.companyId, card.id);
    expect(calls.slice(again).filter((c) => c.method !== "GET")).toEqual([]);
    // Fully refunded: out of the books.
    await db.update(invoicePayments).set({ refundedCents: 9000 }).where(eq(invoicePayments.id, card.id));
    await syncPayment(inv.companyId, card.id);
    expect(calls.slice(again).filter((c) => c.method !== "GET").map((c) => c.method)).toEqual(["DELETE"]);
    const [row] = await db.select().from(invoicePayments).where(eq(invoicePayments.id, card.id));
    expect(row.bigcapitalPaymentId).toBeNull();
    // A bank payment still clearing, or one the bank returned, never goes to the books.
    const quiet = calls.length;
    const [pending] = await db.insert(invoicePayments).values({ ...base, amountCents: 9000, method: "ach", status: "pending", stripePaymentId: `pi_bc_${suffix}_2` }).returning();
    const [failed] = await db.insert(invoicePayments).values({ ...base, amountCents: 9000, method: "ach", status: "failed", stripePaymentId: `pi_bc_${suffix}_3` }).returning();
    expect(await syncPayment(inv.companyId, pending.id)).toBe("skipped");
    expect(await syncPayment(inv.companyId, failed.id)).toBe("skipped");
    await call("POST", `/invoices/${id}/sync`, "owner");
    expect(calls.slice(quiet).filter((c) => c.path.startsWith("/payments-received"))).toEqual([]);
  });

  it("a check the office paid back: each refund is its own entry on the day it was paid back, and the payment's day still shows all that came in", async () => {
    const id = await sentInvoice(ID.rita, [{ description: "Round 3", quantity: 1, unitPriceCents: 6000, incomeAccountCode: "4000" }, { description: "Cleanup", quantity: 1, unitPriceCents: 2000, incomeAccountCode: "4200" }]);
    const p = await call("POST", `/invoices/${id}/payments`, "owner", { amountCents: 8000, method: "check", reference: "2207", receivedOn: "2026-03-14" });
    await flushBillingSync();
    expect(last("POST", "/payments-received")!.body).toMatchObject({ depositAccountId: 1002, referenceNo: "Check 2207", entries: [{ paymentAmount: 80 }] });
    const refund = (body: object) => call("POST", `/invoices/${id}/payments/${p.body.payment.id}/refund`, "owner", body);
    const toBooks = (from: number) => calls.slice(from).filter((c) => c.method !== "GET" && (c.path.startsWith("/payments-received") || c.path.startsWith("/manual-journals")));
    const line = (c: Call, accountId: number) => c.body.entries.find((e: any) => e.accountId === accountId);

    // $30 of it paid back on the 20th, with check 3105.
    let before = calls.length;
    expect((await refund({ amountCents: 3000, paidBack: "Check 3105", paidBackOn: "2026-03-20", note: "Missed the back yard" })).status).toBe(200);
    await flushBillingSync();
    let sent = toBooks(before);
    // Its own entries first, then the payment for what was kept.
    expect(sent.map((c) => `${c.method} ${c.path.split("/")[1]}`)).toEqual(["POST manual-journals", "POST manual-journals", "DELETE payments-received", "POST payments-received"]);
    const [out, came, , kept] = sent;
    // The refund, on the day it was paid back: out of Undeposited Funds, and back onto Accounts Receivable for the
    // customer (the invoice is owed again, as in Crewdesk). Income isn't touched: the invoice was the income.
    expect(out.body).toMatchObject({ date: "2026-03-20", publish: true });
    expect(out.body.description).toContain("Refund paid back to the customer: $30.00 of the $80.00 check 2207 payment on invoice");
    expect(out.body.description).toContain("Paid back: Check 3105 · Missed the back yard");
    expect(out.body.entries).toEqual([
      expect.objectContaining({ accountId: 1006, debit: 30, contactId: expect.any(Number) }),
      expect.objectContaining({ accountId: 1002, credit: 30 }),
    ]);
    // The payment's own day: a payment for the $50 kept, and an entry for the $30 that was later paid back, off
    // Accounts Receivable. Together, the $80 that came in.
    expect(came.body).toMatchObject({ date: "2026-03-14" });
    expect(came.body.entries).toEqual([
      expect.objectContaining({ accountId: 1002, debit: 30 }),
      expect.objectContaining({ accountId: 1006, credit: 30, contactId: expect.any(Number) }),
    ]);
    expect(sent.some((c) => c.body?.entries?.some((e: any) => [1026, 1048].includes(e.accountId)))).toBe(false);
    expect(kept.body).toMatchObject({ depositAccountId: 1002, referenceNo: "Check 2207", paymentDate: "2026-03-14", entries: [{ paymentAmount: 50 }] });
    expect((await call("GET", `/invoices/${id}`, "owner")).body.sync.payments[p.body.payment.id]).toMatchObject({ status: "posted" });
    // Asked again with nothing changed: nothing more goes.
    before = calls.length;
    await syncPayment((await db.select().from(invoices).where(eq(invoices.id, id)))[0].companyId, p.body.payment.id);
    expect(toBooks(before)).toEqual([]);

    // The rest paid back while Bigcapital can't take a journal: the books are left as they were, and it's marked failed.
    failJournals = true;
    before = calls.length;
    expect((await refund({ paidBack: "Cash", paidBackOn: "2026-03-25" })).status).toBe(200);
    await flushBillingSync();
    expect(toBooks(before).filter((c) => c.path.startsWith("/payments-received"))).toEqual([]);
    expect((await call("GET", `/invoices/${id}`, "owner")).body.sync.payments[p.body.payment.id]).toMatchObject({ status: "failed" });
    // Tried again on schedule once it's back: the second refund's entries on its own day, and nothing of the payment is left.
    failJournals = false;
    await db.update(accountingPostings).set({ updatedAt: new Date(Date.now() - 10 * 60_000) }).where(eq(accountingPostings.sourceId, p.body.payment.id));
    before = calls.length;
    await retryBillingSyncs();
    sent = toBooks(before);
    expect(sent.map((c) => `${c.method} ${c.path.split("/")[1]}`)).toEqual(["POST manual-journals", "POST manual-journals", "DELETE payments-received"]);
    expect(sent[0].body).toMatchObject({ date: "2026-03-25" });
    expect(line(sent[0], 1002)).toMatchObject({ credit: 50 });
    expect(sent[1].body).toMatchObject({ date: "2026-03-14" });
    const [row] = await db.select().from(invoicePayments).where(eq(invoicePayments.id, p.body.payment.id));
    expect(row).toMatchObject({ refundedCents: 8000, bigcapitalPaymentId: null });
    const kept2 = await db.select().from(paymentRefunds).where(eq(paymentRefunds.paymentId, p.body.payment.id));
    expect(kept2.every((r) => r.bigcapitalJournalId && r.bigcapitalInJournalId)).toBe(true);
    expect(kept2.map((r) => r.refundedOn).sort()).toEqual(["2026-03-20", "2026-03-25"]);
  });

  it("a card or bank refund is its own entry on the day Stripe made it; one whose amount changes is posted again, and one that fails comes out", async () => {
    const id = await sentInvoice(ID.rita, [{ description: "Round 4", quantity: 1, unitPriceCents: 9000, incomeAccountCode: "4000" }]);
    const [inv] = await db.select().from(invoices).where(eq(invoices.id, id));
    const companyId = inv.companyId;
    const [card] = await db.insert(invoicePayments).values({ companyId, invoiceId: id, customerId: inv.customerId, receivedOn: "2026-03-13", amountCents: 9000, method: "card", methodDetail: "Visa ·· 4242", stripePaymentId: `pi_bc_${suffix}_r` }).returning();
    await syncPayment(companyId, card.id);
    expect(last("POST", "/payments-received")!.body).toMatchObject({ depositAccountId: 1034, entries: [{ paymentAmount: 90 }] });
    const toBooks = (from: number) => calls.slice(from).filter((c) => c.method !== "GET" && (c.path.startsWith("/payments-received") || c.path.startsWith("/manual-journals")));
    const steps = (from: number) => toBooks(from).map((c) => `${c.method} ${c.path.split("/")[1]}`);
    const line = (c: Call, accountId: number) => c.body.entries.find((e: any) => e.accountId === accountId);
    const refunded = (cents: number) => db.update(invoicePayments).set({ refundedCents: cents }).where(eq(invoicePayments.id, card.id));

    // $30 refunded in Stripe's own dashboard on the 19th.
    const [r1] = await db.insert(paymentRefunds).values({ companyId, paymentId: card.id, invoiceId: id, stripeRefundId: `re_bc_${suffix}_1`, amountCents: 3000, status: "succeeded", reason: "requested_by_customer", refundedOn: "2026-03-19" }).returning();
    await refunded(3000);
    let before = calls.length;
    await syncPayment(companyId, card.id);
    expect(steps(before)).toEqual(["POST manual-journals", "POST manual-journals", "DELETE payments-received", "POST payments-received"]);
    let [out, came, , kept] = toBooks(before);
    // On the 19th: out of Card Processor Clearing and back onto Accounts Receivable.
    expect(out.body).toMatchObject({ date: "2026-03-19", reference: `Invoice ${inv.number} refund` });
    expect(out.body.description).toContain(`Refund to Visa ·· 4242 through Stripe (made in Stripe's dashboard): $30.00 of the $90.00 Visa ·· 4242 payment on invoice ${inv.number}`);
    expect([line(out, 1034).credit, line(out, 1006).debit]).toEqual([30, 30]);
    // On the payment's own day: $60 kept and $30 later refunded, the $90 that came in.
    expect(came.body).toMatchObject({ date: "2026-03-13" });
    expect([line(came, 1034).debit, line(came, 1006).credit]).toEqual([30, 30]);
    expect(kept.body).toMatchObject({ depositAccountId: 1034, paymentDate: "2026-03-13", entries: [{ paymentAmount: 60 }] });

    // Stripe says it was $20 after all: posted again for $20.
    await db.update(paymentRefunds).set({ amountCents: 2000 }).where(eq(paymentRefunds.id, r1.id));
    await refunded(2000);
    before = calls.length;
    await syncPayment(companyId, card.id);
    expect(steps(before)).toEqual(["DELETE manual-journals", "DELETE manual-journals", "POST manual-journals", "POST manual-journals", "DELETE payments-received", "POST payments-received"]);
    [, , out, came, , kept] = toBooks(before);
    expect([out.body.date, line(out, 1034).credit, came.body.date, line(came, 1034).debit]).toEqual(["2026-03-19", 20, "2026-03-13", 20]);
    expect(kept.body.entries).toMatchObject([{ paymentAmount: 70 }]);

    // The refund fails: its entries come out, and the payment is for all of it again.
    await db.update(paymentRefunds).set({ status: "failed" }).where(eq(paymentRefunds.id, r1.id));
    await refunded(0);
    before = calls.length;
    await syncPayment(companyId, card.id);
    expect(steps(before)).toEqual(["DELETE manual-journals", "DELETE manual-journals", "DELETE payments-received", "POST payments-received"]);
    expect(toBooks(before)[3].body.entries).toMatchObject([{ paymentAmount: 90 }]);
    const [gone] = await db.select().from(paymentRefunds).where(eq(paymentRefunds.id, r1.id));
    expect(gone).toMatchObject({ bigcapitalJournalId: null, bigcapitalInJournalId: null, bigcapitalJournalCents: null });

    // A bank refund still on its way, made before refunds had their own entries: the scheduled check posts it.
    await db.insert(paymentRefunds).values({ companyId, paymentId: card.id, invoiceId: id, stripeRefundId: `re_bc_${suffix}_2`, amountCents: 4500, status: "pending", refundedOn: "2026-03-21", createdAt: new Date(Date.now() - 10 * 60_000) });
    await refunded(4500);
    before = calls.length;
    await retryBillingSyncs();
    const mine = toBooks(before).filter((c) => c.method === "POST" && c.path.startsWith("/manual-journals") && String(c.body.reference).startsWith(`Invoice ${inv.number} `));
    expect(mine.map((c) => [c.body.date, line(c, 1034).credit ?? line(c, 1034).debit])).toEqual([["2026-03-21", 45], ["2026-03-13", 45]]);
    expect(last("POST", "/payments-received")!.body.entries).toMatchObject([{ paymentAmount: 45 }]);
  });

  it("a refund posted through income (before refunds went through Accounts Receivable) is redone by the scheduled check", async () => {
    const id = await sentInvoice(ID.rita, [{ description: "Round 5", quantity: 1, unitPriceCents: 5000, incomeAccountCode: "4000" }]);
    const p = await call("POST", `/invoices/${id}/payments`, "owner", { amountCents: 5000, method: "cash", receivedOn: "2026-03-16" });
    expect((await call("POST", `/invoices/${id}/payments/${p.body.payment.id}/refund`, "owner", { amountCents: 1000, paidBack: "Cash", paidBackOn: "2026-03-18" })).status).toBe(200);
    await flushBillingSync();
    // Pretend its two entries were posted the earlier way.
    await pool.query("update payment_refunds set bigcapital_to_receivable = false, created_at = now() - interval '1 hour' where payment_id = $1", [p.body.payment.id]);
    const before = calls.length;
    await retryBillingSyncs();
    const steps = calls.slice(before).filter((c) => c.method !== "GET" && (c.path.startsWith("/manual-journals") || c.path.startsWith("/payments-received")));
    // Both entries out and in again through Accounts Receivable, on their own days; the payment for what was kept stays.
    expect(steps.map((c) => `${c.method} ${c.path.split("/")[1]}`)).toEqual(["DELETE manual-journals", "DELETE manual-journals", "POST manual-journals", "POST manual-journals"]);
    const [out, came] = steps.slice(2).map((c) => c.body);
    expect(out).toMatchObject({ date: "2026-03-18" });
    expect(out.entries[0]).toMatchObject({ accountId: 1006, debit: 10, contactId: expect.any(Number) });
    expect(came).toMatchObject({ date: "2026-03-16" });
    expect(came.entries[1]).toMatchObject({ accountId: 1006, credit: 10, contactId: expect.any(Number) });
    expect((await pool.query("select bigcapital_to_receivable as ar from payment_refunds where payment_id = $1", [p.body.payment.id])).rows).toEqual([{ ar: true }]);
    // Done: the next check leaves it alone.
    const n = calls.length;
    await retryBillingSyncs();
    expect(calls.slice(n).filter((c) => c.method !== "GET" && c.path.startsWith("/manual-journals"))).toEqual([]);
  });

  it("sample customers never reach the real books (outside the test company)", async () => {
    const before = calls.length;
    const id = await sentInvoice(ID.sample, [{ description: "Round 1", quantity: 1, unitPriceCents: 4000, incomeAccountCode: "4000" }]);
    const detail = await call("GET", `/invoices/${id}`, "owner");
    expect(detail.body.sync.invoice).toMatchObject({ status: "skipped" });
    expect(calls.slice(before).filter((c) => c.method !== "GET")).toEqual([]);
    const paid = await call("POST", `/invoices/${id}/payments`, "owner", { amountCents: 4000, method: "cash" });
    await flushBillingSync();
    expect(calls.slice(before).filter((c) => c.method !== "GET")).toEqual([]);
    // Nor does a refund of their cash, paid back by the office.
    expect((await call("POST", `/invoices/${id}/payments/${paid.body.payment.id}/refund`, "owner", { amountCents: 1500, paidBack: "Cash" })).status).toBe(200);
    await flushBillingSync();
    await retryBillingSyncs();
    expect(calls.slice(before).filter((c) => c.method !== "GET")).toEqual([]);
  });

  it("sales tax: each taxed line carries a Bigcapital tax rate (made once per rate); a discount's tax difference goes on as an adjustment", async () => {
    await call("PUT", "/invoices/settings", "owner", { nextInvoiceNumber: 1, termsDays: 15, taxEnabled: true, taxName: "Sales tax", defaultTaxRate: 8.625 });
    // Sales tax off in Bigcapital: a clear message, and the invoice waits to be posted again.
    const off = await sentInvoice(ID.rita, [{ description: "Mulch", quantity: 2, unitPriceCents: 650, incomeAccountCode: "4950", taxRate: 8.625 }]);
    const [o] = await db.select().from(invoices).where(eq(invoices.id, off));
    expect(o.taxCents).toBe(112);
    expect((await call("GET", `/invoices/${off}`, "owner")).body.sync.invoice.error).toMatch(/Sales tax isn.t turned on in Bigcapital/);
    taxFeatureOff = false;
    const before = calls.length;
    const id = await sentInvoice(ID.rita, [
      { description: "Mulch", quantity: 2, unitPriceCents: 650, incomeAccountCode: "4950", taxRate: 8.625 },
      { serviceTypeId: ID.aer, description: "Core aeration", quantity: 1, unitPriceCents: 9500, incomeAccountCode: "4200" },
    ], { discountKind: "amount", discountValue: 1080 });
    const made = calls.slice(before).filter((c) => c.method === "POST" && c.path === "/tax-rates");
    expect(made.map((c) => c.body)).toEqual([expect.objectContaining({ name: "Sales tax 8.625%", code: "CD8.625", rate: 8.625 })]);
    const body = last("POST", "/sale-invoices")!.body;
    expect(body.isInclusiveTax).toBe(false);
    expect(body.entries[0].taxRateId).toBe(taxRates[0].id);
    expect(body.entries[1].taxRateId).toBeUndefined();
    // Crewdesk: the $13 of mulch takes $1.30 of the $10.80 discount, so tax is 8.625% of $11.70 = $1.01.
    // Bigcapital taxes the full $13 ($1.12), so a -$0.11 adjustment makes the totals match.
    const [inv] = await db.select().from(invoices).where(eq(invoices.id, id));
    expect(inv.taxCents).toBe(101);
    expect(body.adjustment).toBe(-0.11);
    // Another invoice at the same rate reuses the Bigcapital tax rate.
    const n = calls.length;
    await sentInvoice(ID.rita, [{ description: "Mulch", quantity: 1, unitPriceCents: 650, incomeAccountCode: "4950", taxRate: 8.625 }]);
    expect(calls.slice(n).filter((c) => c.path.startsWith("/tax-rates"))).toEqual([]);
    expect(last("POST", "/sale-invoices")!.body).not.toHaveProperty("adjustment");

    // Voided in a later month: the credit note takes back the income ($97.20 after the discount, split 1,300 : 9,500
    // between the lines' accounts); credit notes carry no tax, so the $1.01 tax is closed through 1045 Crewdesk
    // Clearing (made the first time it's needed) with a journal out of Tax Payable.
    const v = calls.length;
    await call("POST", `/invoices/${id}/void`, "owner", { reason: "Wrong customer" });
    await flushBillingSync();
    const steps = calls.slice(v).filter((c) => c.method !== "GET");
    expect(steps.map((c) => `${c.method} ${c.path.replace(/\d+/g, "#")}`)).toEqual([
      "POST /credit-notes", "POST /credit-notes/#/apply-invoices", "POST /accounts", "POST /payments-received", "POST /manual-journals",
    ]);
    expect(steps[0].body.entries).toEqual([expect.objectContaining({ rate: 11.7, sellAccountId: 1028 }), expect.objectContaining({ rate: 85.5, sellAccountId: 1048 })]);
    expect(steps[1].body.entries[0].amount).toBe(97.2);
    const clearing = ACCOUNTS.find((a) => a.code === "1045")!.id;
    expect(steps[3].body).toMatchObject({ depositAccountId: clearing, amount: 1.01 });
    expect(steps[4].body.entries).toEqual([expect.objectContaining({ accountId: 1090, debit: 1.01 }), expect.objectContaining({ accountId: clearing, credit: 1.01 })]);
    expect((await db.select().from(invoices).where(eq(invoices.id, id)))[0].bigcapitalVoid).toEqual({ noteId: expect.any(String), applicationId: expect.any(String), paymentId: expect.any(String), journalId: expect.any(String) });
  });
  it("history brought in by an import is never sent to the books by the scheduled retry", async () => {
    const [{ companyId }] = await db.select({ companyId: customers.companyId }).from(customers).where(eq(customers.id, ID.rita));
    const old = new Date(Date.now() - 60 * 60_000);
    const mk = async (number: number) => (await db.insert(invoices).values({ companyId, number, customerId: ID.rita, status: "sent", issueDate: "2019-05-02", dueDate: "2019-05-02",
      subtotalCents: 4500, discountCents: 0, taxCents: 0, totalCents: 4500, updatedAt: old }).returning())[0];
    const imported = await mk(880001); const notImported = await mk(880002);
    for (const inv of [imported, notImported]) await db.insert(invoiceLines).values({ invoiceId: inv.id, description: "Round 3", quantity: 1, unitPriceCents: 4500, amountCents: 4500, serviceDate: "2019-05-02" });
    await db.insert(importLinks).values({ companyId, source: "service-autopilot", kind: "invoice", externalId: `inv-${suffix}`, localId: imported.id });
    // Its payment (linked by its batch), a credit the import applied the same day, and an open credit memo.
    const batchId = randomUUID();
    await db.insert(importLinks).values({ companyId, source: "service-autopilot", kind: "payment", externalId: `pay-${suffix}`, localId: batchId });
    const base = { companyId, invoiceId: imported.id, customerId: ID.rita, receivedOn: "2019-05-20", status: "completed", createdAt: old };
    const [paid] = await db.insert(invoicePayments).values({ ...base, amountCents: 4000, method: "check", reference: "1881", batchId }).returning();
    const [memo] = await db.insert(customerCredits).values({ companyId, number: 990001, customerId: ID.rita, amountCents: 1200, reason: "other", description: "Account credit",
      note: "Service Autopilot credit memo 77", issuedOn: "2019-06-01", status: "open", createdAt: old }).returning();
    // A posting for the imported invoice that failed earlier is left alone too.
    await db.insert(accountingPostings).values({ companyId, kind: "payment", sourceId: paid.id, status: "failed", amountCents: 4000, error: "earlier try", updatedAt: old });
    const before = calls.length;
    await retryBillingSyncs(200);
    const sent = JSON.stringify(calls.slice(before).filter((c) => c.method !== "GET"));
    expect(sent).not.toContain("880001");
    expect((await db.select().from(invoices).where(eq(invoices.id, imported.id)))[0].bigcapitalInvoiceId).toBeNull();
    expect((await db.select().from(invoicePayments).where(eq(invoicePayments.id, paid.id)))[0].bigcapitalPaymentId).toBeNull();
    expect((await db.select().from(customerCredits).where(eq(customerCredits.id, memo.id)))[0].bigcapitalCreditNoteId).toBeNull();
    expect((await db.select().from(accountingPostings).where(eq(accountingPostings.sourceId, paid.id)))[0]).toMatchObject({ status: "failed", error: "earlier try" });
    // An invoice that didn't come from an import still goes, as before.
    expect((await db.select().from(invoices).where(eq(invoices.id, notImported.id)))[0].bigcapitalInvoiceId).not.toBeNull();
  });
  it("what an import already put in the books is taken back out, and nothing else", async () => {
    const [{ companyId }] = await db.select({ companyId: customers.companyId }).from(customers).where(eq(customers.id, ID.rita));
    const mk = async (number: number, linked: boolean) => {
      const [inv] = await db.insert(invoices).values({ companyId, number, customerId: ID.rita, status: "sent", issueDate: "2018-04-10", dueDate: "2018-04-10", subtotalCents: 6000, discountCents: 0, taxCents: 0, totalCents: 6000 }).returning();
      await db.insert(invoiceLines).values({ invoiceId: inv.id, description: "Round 2", quantity: 1, unitPriceCents: 6000, amountCents: 6000, serviceDate: "2018-04-10" });
      if (linked) await db.insert(importLinks).values({ companyId, source: "service-autopilot", kind: "invoice", externalId: `u-${number}-${suffix}`, localId: inv.id });
      expect(await syncInvoice(companyId, inv.id)).toBe("posted");
      return inv;
    };
    const pay = async (invoiceId: string, linked: boolean) => {
      const batchId = randomUUID();
      if (linked) await db.insert(importLinks).values({ companyId, source: "service-autopilot", kind: "payment", externalId: `up-${batchId}`, localId: batchId });
      const [p] = await db.insert(invoicePayments).values({ companyId, invoiceId, customerId: ID.rita, receivedOn: "2018-04-20", status: "completed", amountCents: 6000, method: "check", reference: "77", batchId }).returning();
      expect(await syncPayment(companyId, p.id)).toBe("posted");
      return p;
    };
    const history = await mk(881001, true); const historyPaid = await pay(history.id, true);
    const paidHere = await mk(881002, true); const newMoney = await pay(paidHere.id, false);
    const ours = await mk(881003, false);
    const row = async (id: string) => (await db.select().from(invoices).where(eq(invoices.id, id)))[0];
    const bcIds = { inv: (await row(history.id)).bigcapitalInvoiceId!, pay: (await db.select().from(invoicePayments).where(eq(invoicePayments.id, historyPaid.id)))[0].bigcapitalPaymentId! };
    // The preview counts them and changes nothing.
    let before = calls.length;
    const preview = await unpostImported(companyId);
    expect(preview).toMatchObject({ payments: 1, paymentCents: 6000, kept: [expect.objectContaining({ number: 881002 })] });
    expect(preview.invoices).toBeGreaterThanOrEqual(1);
    expect(calls.slice(before).filter((c) => c.method === "DELETE")).toEqual([]);
    // For real: the payment first, then its invoice; each is marked so it is never sent again.
    before = calls.length;
    const lines: string[] = [];
    const done = await unpostImported(companyId, { confirm: true, log: (l) => lines.push(l) });
    const deleted = calls.slice(before).filter((c) => c.method === "DELETE").map((c) => c.path);
    expect(deleted.indexOf(`/payments-received/${bcIds.pay}`)).toBeGreaterThanOrEqual(0);
    expect(deleted.indexOf(`/sale-invoices/${bcIds.inv}`)).toBeGreaterThan(deleted.indexOf(`/payments-received/${bcIds.pay}`));
    expect(done.failed).toEqual([]);
    expect((await row(history.id)).bigcapitalInvoiceId).toBeNull();
    expect((await db.select().from(invoicePayments).where(eq(invoicePayments.id, historyPaid.id)))[0].bigcapitalPaymentId).toBeNull();
    expect((await db.select().from(accountingPostings).where(eq(accountingPostings.sourceId, history.id)))[0]).toMatchObject({ status: "skipped", error: expect.stringMatching(/Imported history/) });
    // An old invoice paid in Crewdesk stays (invoice and payment), and so does an invoice made in Crewdesk.
    expect((await row(paidHere.id)).bigcapitalInvoiceId).not.toBeNull();
    expect((await db.select().from(invoicePayments).where(eq(invoicePayments.id, newMoney.id)))[0].bigcapitalPaymentId).not.toBeNull();
    expect((await row(ours.id)).bigcapitalInvoiceId).not.toBeNull();
    // Running it again finds nothing to do, and the retry leaves the removed ones alone.
    await db.update(accountingPostings).set({ updatedAt: new Date(Date.now() - 10 * 60_000) }).where(eq(accountingPostings.sourceId, history.id));
    await retryBillingSyncs(200);
    expect((await row(history.id)).bigcapitalInvoiceId).toBeNull();
    expect((await unpostImported(companyId, { confirm: true })).removed).toMatchObject({ invoices: 0, payments: 0 });
  });
  it("a not-found from Bigcapital is only believed once a real removal has worked; otherwise nothing is cleared", async () => {
    const [{ companyId }] = await db.select({ companyId: customers.companyId }).from(customers).where(eq(customers.id, ID.rita));
    const made: string[] = [];
    for (let n = 0; n < 6; n++) {
      const [inv] = await db.insert(invoices).values({ companyId, number: 882001 + n, customerId: ID.rita, status: "sent", issueDate: "2017-06-01", dueDate: "2017-06-01", subtotalCents: 3000, discountCents: 0, taxCents: 0, totalCents: 3000 }).returning();
      await db.insert(invoiceLines).values({ invoiceId: inv.id, description: "Round 4", quantity: 1, unitPriceCents: 3000, amountCents: 3000, serviceDate: "2017-06-01" });
      await db.insert(importLinks).values({ companyId, source: "service-autopilot", kind: "invoice", externalId: `g-${n}-${suffix}`, localId: inv.id });
      expect(await syncInvoice(companyId, inv.id)).toBe("posted");
      made.push(inv.id);
    }
    const bcIdOf = async (id: string) => (await db.select().from(invoices).where(eq(invoices.id, id)))[0].bigcapitalInvoiceId;
    // Every DELETE answers 404, as a wrong request would: the run stops and Crewdesk's ids are all still there.
    noDeleteRoute = true;
    const lines: string[] = [];
    const stopped = await unpostImported(companyId, { confirm: true, log: (l) => lines.push(l) });
    noDeleteRoute = false;
    expect(stopped.halted).toMatch(/could not find any of the first 5 invoices/);
    expect(stopped.removed.invoices).toBe(0);
    expect(stopped.unconfirmed.length).toBe(4);
    for (const id of made) expect(await bcIdOf(id)).not.toBeNull();
    expect(lines.join("\n")).toMatch(/Stopped: Bigcapital could not find/);
    // One that really is gone already (a run cut off part way) is cleared once another invoice has been removed for real.
    lost.add(`/sale-invoices/${await bcIdOf(made[0])}`);
    const finished = await unpostImported(companyId, { confirm: true });
    lost.clear();
    expect(finished).toMatchObject({ halted: "", alreadyGone: 1, unconfirmed: [], failed: [] });
    expect(finished.removed.invoices).toBe(6);
    for (const id of made) expect(await bcIdOf(id)).toBeNull();
  });
  it("when Bigcapital says too many requests, the clean-up waits as long as it asks and carries on", async () => {
    const [{ companyId }] = await db.select({ companyId: customers.companyId }).from(customers).where(eq(customers.id, ID.rita));
    const made: string[] = [];
    for (let n = 0; n < 2; n++) {
      const [inv] = await db.insert(invoices).values({ companyId, number: 883001 + n, customerId: ID.rita, status: "sent", issueDate: "2016-06-01", dueDate: "2016-06-01", subtotalCents: 3000, discountCents: 0, taxCents: 0, totalCents: 3000 }).returning();
      await db.insert(invoiceLines).values({ invoiceId: inv.id, description: "Round 4", quantity: 1, unitPriceCents: 3000, amountCents: 3000, serviceDate: "2016-06-01" });
      await db.insert(importLinks).values({ companyId, source: "service-autopilot", kind: "invoice", externalId: `t-${n}-${suffix}`, localId: inv.id });
      expect(await syncInvoice(companyId, inv.id)).toBe("posted");
      made.push(inv.id);
    }
    tooMany = 3;
    const waits: number[] = []; const lines: string[] = [];
    const done = await unpostImported(companyId, { confirm: true, gapMs: 0, sleep: async (ms) => { waits.push(ms); }, log: (l) => lines.push(l) });
    expect(waits).toEqual([8000, 8000, 8000]);
    expect(done).toMatchObject({ pauses: 3, failed: [], halted: "" });
    expect(done.removed.invoices).toBe(2);
    for (const id of made) expect((await db.select().from(invoices).where(eq(invoices.id, id)))[0].bigcapitalInvoiceId).toBeNull();
    expect(lines.join("\n")).toMatch(/asked for a pause: waiting 8s/);
  });
  it("a credit Bigcapital has applied to an imported invoice, with no note of it in Crewdesk, comes off with that invoice", async () => {
    const [{ companyId }] = await db.select({ companyId: customers.companyId }).from(customers).where(eq(customers.id, ID.rita));
    const mk = async (number: number, linked: boolean) => {
      const [inv] = await db.insert(invoices).values({ companyId, number, customerId: ID.rita, status: "sent", issueDate: "2023-05-31", dueDate: "2023-05-31", subtotalCents: 5035, discountCents: 0, taxCents: 0, totalCents: 5035 }).returning();
      await db.insert(invoiceLines).values({ invoiceId: inv.id, description: "Round 3", quantity: 1, unitPriceCents: 5035, amountCents: 5035, serviceDate: "2023-05-31" });
      if (linked) await db.insert(importLinks).values({ companyId, source: "service-autopilot", kind: "invoice", externalId: `c-${number}-${suffix}`, localId: inv.id });
      expect(await syncInvoice(companyId, inv.id)).toBe("posted");
      return (await db.select().from(invoices).where(eq(invoices.id, inv.id)))[0];
    };
    const credit = async (number: number, bcInvoiceId: string) => {
      const noteId = nextId++;
      const [c] = await db.insert(customerCredits).values({ companyId, number, customerId: ID.rita, amountCents: 15175, reason: "other", description: "Account credit", note: "Service Autopilot credit memo", issuedOn: "2023-05-01", status: "open", bigcapitalCreditNoteId: String(noteId) }).returning();
      // Applied in Bigcapital; Crewdesk has no application id for it.
      applied.push({ id: nextId++, creditNoteId: noteId, invoiceId: Number(bcInvoiceId), amount: 50.35 });
      return c;
    };
    const old = await mk(884001, true); const ours = await mk(884002, false);
    const goes = await credit(994001, old.bigcapitalInvoiceId!);
    const stays = await credit(994002, ours.bigcapitalInvoiceId!);
    strictCredits = true;
    const before = calls.length;
    const done = await unpostImported(companyId, { confirm: true, gapMs: 0 });
    strictCredits = false;
    // The one on the imported invoice: its application is taken off, then the credit, then the invoice.
    const deleted = calls.slice(before).filter((c) => c.method === "DELETE").map((c) => c.path);
    const at = (p: string) => deleted.findIndex((d) => d.startsWith(p));
    expect(at("/credit-notes/applied-invoices/")).toBeGreaterThanOrEqual(0);
    expect(deleted.lastIndexOf(`/credit-notes/${goes.bigcapitalCreditNoteId}`)).toBeGreaterThan(at("/credit-notes/applied-invoices/"));
    expect(at(`/sale-invoices/${old.bigcapitalInvoiceId}`)).toBeGreaterThan(deleted.lastIndexOf(`/credit-notes/${goes.bigcapitalCreditNoteId}`));
    expect((await db.select().from(customerCredits).where(eq(customerCredits.id, goes.id)))[0].bigcapitalCreditNoteId).toBeNull();
    expect((await db.select().from(invoices).where(eq(invoices.id, old.id)))[0].bigcapitalInvoiceId).toBeNull();
    // The one applied to an invoice made in Crewdesk stays, with its application, and says why.
    expect((await db.select().from(customerCredits).where(eq(customerCredits.id, stays.id)))[0].bigcapitalCreditNoteId).not.toBeNull();
    expect(applied.some((a) => a.invoiceId === Number(ours.bigcapitalInvoiceId))).toBe(true);
    expect(done.failed).toEqual([expect.stringMatching(/credit 994002.*applied in Bigcapital to an invoice that stays in the books/)]);
    await db.update(customerCredits).set({ bigcapitalCreditNoteId: null }).where(eq(customerCredits.id, stays.id));
  });
});

describe("the owner deletes money typed in by mistake", () => {
  const email2 = (n: string) => `${n}-${randomUUID().slice(0, 8)}@del.test`;
  const today = async () => (await call("GET", "/my-day", "owner")).body.today as string;
  const bin = async (query = "") => (await call("GET", `/recycle-bin${query}`, "owner")).body.items as any[];
  const toBooks = (from: number) => calls.slice(from).filter((c) => c.method !== "GET").map((c) => `${c.method} ${c.path.split("/")[1]}`);

  beforeAll(async () => {
    const e = email2("admin");
    await call("POST", "/employees", "owner", { firstName: "Ada", lastName: "Admin", email: e, password: "password123", role: "admin" });
    T.admin = (await app.inject({ method: "POST", url: "/auth/login", payload: { email: e, password: "password123" } })).json().token;
    // A customer of their own: nothing on their account from the tests above.
    ID.mia = (await call("POST", "/customers", "owner", { firstName: "Mia", lastName: "Mistake", email: email2("mia"), billingStreet: "9 Elm St", billingCity: "Norman", billingZip: "73069", property: { street: "9 Elm St", city: "Norman", zip: "73069", lawnSqFt: 8000 } })).body.id;
    expect(ID.mia).toBeTruthy();
  });

  it("an invoice dated this month is voided, comes out of the books and goes to the recycle bin; put back, it is a voided invoice", async () => {
    const day = await today();
    const id = await sentInvoice(ID.mia, [{ description: "Typed twice", quantity: 1, unitPriceCents: 12000, incomeAccountCode: "4200" }], { issueDate: day, dueDate: day });
    const before = (await call("GET", `/invoices/${id}`, "owner")).body;
    expect(before.bigcapitalInvoiceId).toBeTruthy();
    // Only the owner, whatever someone's level in billing.
    const refused = await call("DELETE", `/invoices/${id}`, "admin");
    expect(refused.status).toBe(403);
    expect(refused.body.error).toMatch(/owner can delete one typed in by mistake/);
    const n = calls.length;
    expect((await call("DELETE", `/invoices/${id}`, "owner")).body).toEqual({ ok: true, books: "out of the books" });
    expect(toBooks(n)).toEqual(["DELETE sale-invoices"]);
    expect(last("DELETE", "/sale-invoices")!.path).toBe(`/sale-invoices/${before.bigcapitalInvoiceId}`);
    expect((await call("GET", `/invoices/${id}`, "owner")).status).toBe(404);
    const [entry] = await bin("?kind=invoice");
    expect(entry.label).toBe(`Invoice #${before.number}: Mia Mistake`);
    expect(entry.detail).toMatch(/^\$120\.00 · dated .* · voided, out of the books$/);
    // Put back: the record returns, voided. The books aren't touched again.
    const m = calls.length;
    expect((await call("POST", `/recycle-bin/${entry.id}/restore`, "owner", {})).status).toBe(200);
    expect((await call("GET", `/invoices/${id}`, "owner")).body).toMatchObject({ status: "void", voidReason: "Entered by mistake (deleted)", number: before.number });
    await retryBillingSyncs();
    expect(toBooks(m)).toEqual([]);
    // Deleted again (already void): nothing more for the books.
    expect((await call("DELETE", `/invoices/${id}`, "owner")).body).toEqual({ ok: true, books: "nothing more for the books" });
    expect(toBooks(m)).toEqual([]);
    expect((await bin("?kind=invoice"))[0].detail).toMatch(/already void/);
  });

  it("an invoice dated in an earlier month stays in its month and is reversed on the day it was deleted", async () => {
    const day = await today();
    const id = await sentInvoice(ID.mia, [{ description: "Wrong customer", quantity: 1, unitPriceCents: 9000, incomeAccountCode: "4000" }]);
    const before = (await call("GET", `/invoices/${id}`, "owner")).body;
    expect(before.issueDate.slice(0, 7) < day.slice(0, 7)).toBe(true);
    const n = calls.length;
    const r = (await call("DELETE", `/invoices/${id}`, "owner")).body;
    expect(r.books).toMatch(/^reversed in the books on /);
    expect(toBooks(n)).toEqual(["POST credit-notes", "POST credit-notes"]);
    expect(calls.slice(n).find((c) => c.method === "POST" && c.path === "/credit-notes")!.body).toMatchObject({ creditNoteDate: day, creditNoteNumber: `VOID-${before.number}` });
    // The invoice itself is never removed from the earlier month.
    expect(calls.slice(n).some((c) => c.method === "DELETE")).toBe(false);
    expect((await call("GET", `/invoices/${id}`, "owner")).status).toBe(404);
    expect((await bin("?kind=invoice"))[0].detail).toMatch(/voided, reversed in the books on /);
  });

  it("an invoice with a payment on it is held until the payment is dealt with; a draft goes straight to the bin", async () => {
    const id = await sentInvoice(ID.mia, [{ description: "Paid one", quantity: 1, unitPriceCents: 5000, incomeAccountCode: "4000" }]);
    await call("POST", `/invoices/${id}/payments`, "owner", { amountCents: 5000, method: "cash", receivedOn: "2026-03-05" });
    await flushBillingSync();
    const held = await call("DELETE", `/invoices/${id}`, "owner");
    expect(held.status).toBe(400);
    expect(held.body.error).toMatch(/payments on it/);
    const draft = (await call("POST", "/invoices", "owner", { customerId: ID.mia, issueDate: "2026-03-02", dueDate: "2026-03-17", lines: [{ description: "Never sent", quantity: 1, unitPriceCents: 1000 }] })).body;
    const n = calls.length;
    expect((await call("DELETE", `/invoices/${draft.id}`, "admin")).body).toEqual({ ok: true });
    expect(toBooks(n)).toEqual([]);
    expect((await bin("?kind=invoice"))[0]).toMatchObject({ label: "Draft invoice: Mia Mistake", detail: "$10.00 · never sent", deletedBy: "Ada Admin" });
  });

  it("a check dated this month is voided and comes out of the books", async () => {
    const day = await today();
    const id = await sentInvoice(ID.mia, [{ description: "Round", quantity: 1, unitPriceCents: 7000, incomeAccountCode: "4000" }], { issueDate: day, dueDate: day });
    const p = (await call("POST", `/invoices/${id}/payments`, "owner", { amountCents: 7000, method: "check", reference: "881", receivedOn: day })).body.payment;
    await flushBillingSync();
    const [row] = await db.select().from(invoicePayments).where(eq(invoicePayments.id, p.id));
    expect(row.bigcapitalPaymentId).toBeTruthy();
    expect((await call("POST", `/invoices/${id}/payments/${p.id}/delete`, "admin", {})).status).toBe(403);
    const n = calls.length;
    expect((await call("POST", `/invoices/${id}/payments/${p.id}/delete`, "owner", {})).body).toEqual({ ok: true, books: "out of the books" });
    expect(toBooks(n)).toEqual(["DELETE payments-received"]);
    expect(await db.select().from(invoicePayments).where(eq(invoicePayments.id, p.id))).toEqual([]);
    expect((await call("GET", `/invoices/${id}`, "owner")).body).toMatchObject({ paidCents: 0, status: "sent" });
    const [entry] = await bin("?kind=payment");
    expect(entry.label).toMatch(/^Payment: \$70\.00 check 881 on invoice #\d+, Mia Mistake$/);
    expect(entry.detail).toMatch(/· voided, out of the books$/);
    expect((await call("POST", `/recycle-bin/${entry.id}/restore`, "owner", {})).status).toBe(200);
    expect((await db.select().from(invoicePayments).where(eq(invoicePayments.id, p.id)))[0]).toMatchObject({ status: "void", bigcapitalPaymentId: null });
    expect((await call("GET", `/invoices/${id}`, "owner")).body.paidCents).toBe(0);
  });

  it("a check dated in an earlier month is reversed on the day it was deleted, and its own day still shows what was recorded", async () => {
    const day = await today();
    const id = await sentInvoice(ID.mia, [{ description: "Round", quantity: 1, unitPriceCents: 8000, incomeAccountCode: "4000" }]);
    const p = (await call("POST", `/invoices/${id}/payments`, "owner", { amountCents: 8000, method: "check", reference: "990", receivedOn: "2026-03-14" })).body.payment;
    await flushBillingSync();
    // The books are down: nothing is deleted, and it says why.
    failJournals = true;
    const down = await call("POST", `/invoices/${id}/payments/${p.id}/delete`, "owner", {});
    expect(down.status).toBe(409);
    expect(down.body.error).toMatch(/books \(Bigcapital\) haven't taken this yet, so the payment wasn't deleted: .*restarting/);
    expect(await db.select({ id: invoicePayments.id }).from(invoicePayments).where(eq(invoicePayments.id, p.id))).toHaveLength(1);
    failJournals = false;
    // Pressed again: the same reversal goes through (made once), then the record goes.
    const n = calls.length;
    const r = (await call("POST", `/invoices/${id}/payments/${p.id}/delete`, "owner", {})).body;
    expect(r).toEqual({ ok: true, books: "reversed in the books" });
    expect(toBooks(n)).toEqual(["POST manual-journals", "POST manual-journals", "DELETE payments-received"]);
    const [out, came] = calls.slice(n).filter((c) => c.method === "POST");
    expect(out.body).toMatchObject({ date: day });
    expect(out.body.description).toContain("Entered by mistake, reversed: $80.00 of the $80.00 check 990 payment on invoice");
    expect(came.body).toMatchObject({ date: "2026-03-14" });
    expect(came.body.description).toContain(`entered by mistake and reversed on ${day}`);
    expect(JSON.stringify([out.body, came.body])).not.toMatch(/[Rr]efund|[Pp]aid back/);
    expect(await db.select().from(invoicePayments).where(eq(invoicePayments.id, p.id))).toEqual([]);
    expect((await call("GET", `/invoices/${id}`, "owner")).body.paidCents).toBe(0);
    const [entry] = await bin("?kind=payment");
    expect(entry.detail).toMatch(/^Received Mar 14, 2026 · /);
    // Put back: a voided payment, with the note of how the books reversed it. Nothing new for the books.
    const m = calls.length;
    await call("POST", `/recycle-bin/${entry.id}/restore`, "owner", {});
    expect((await db.select().from(invoicePayments).where(eq(invoicePayments.id, p.id)))[0]).toMatchObject({ status: "void", amountCents: 8000, refundedCents: 0 });
    expect((await db.select().from(paymentRefunds).where(eq(paymentRefunds.paymentId, p.id))).map((x) => [x.reason, x.refundedOn, x.amountCents])).toEqual([["entered_by_mistake", day, 8000]]);
    await retryBillingSyncs();
    expect(toBooks(m)).toEqual([]);
  });

  it("the Void button follows the same rule: this month it comes out, an earlier month is reversed today and never shown as a refund", async () => {
    const day = await today();
    const id = await sentInvoice(ID.mia, [{ description: "Round", quantity: 1, unitPriceCents: 6000, incomeAccountCode: "4000" }]);
    const pay = async (receivedOn: string, reference: string) => {
      const p = (await call("POST", `/invoices/${id}/payments`, "owner", { amountCents: 3000, method: "check", reference, receivedOn })).body.payment;
      await flushBillingSync();
      return p;
    };
    // Dated in March, voided today (by an admin: Void is not the owner's alone).
    const old = await pay("2026-03-20", "501");
    let n = calls.length;
    expect((await call("POST", `/invoices/${id}/payments/${old.id}/void`, "admin")).status).toBe(200);
    await flushBillingSync();
    expect(toBooks(n)).toEqual(["POST manual-journals", "POST manual-journals", "DELETE payments-received"]);
    const [out, came] = calls.slice(n).filter((c) => c.method === "POST");
    expect(out.body).toMatchObject({ date: day });
    expect(out.body.description).toContain("Entered by mistake, reversed: $30.00 of the $30.00 check 501 payment on invoice");
    expect(came.body).toMatchObject({ date: "2026-03-20" });
    const [row] = await db.select().from(invoicePayments).where(eq(invoicePayments.id, old.id));
    expect(row).toMatchObject({ status: "void", refundedCents: 0, bigcapitalPaymentId: null });
    const detail = (await call("GET", `/invoices/${id}`, "owner")).body;
    expect(detail.paidCents).toBe(0);
    // It is a void, not a refund: no refund is listed on the invoice.
    expect(detail.payments.find((x: any) => x.id === old.id)).toMatchObject({ status: "void", refundedCents: 0 });
    expect(JSON.stringify(detail)).not.toContain("entered_by_mistake");
    expect(detail.sync.payments[old.id]).toMatchObject({ status: "posted" });
    // Done once: the scheduled retry adds nothing.
    n = calls.length;
    await retryBillingSyncs();
    expect(toBooks(n)).toEqual([]);

    // Dated today: it simply comes out, as before.
    const fresh = await pay(day, "502");
    n = calls.length;
    await call("POST", `/invoices/${id}/payments/${fresh.id}/void`, "owner");
    await flushBillingSync();
    expect(toBooks(n)).toEqual(["DELETE payments-received"]);
    expect(await db.select().from(paymentRefunds).where(eq(paymentRefunds.paymentId, fresh.id))).toEqual([]);
  });

  it("card and bank payments are never deleted", async () => {
    const id = await sentInvoice(ID.mia, [{ description: "Round", quantity: 1, unitPriceCents: 4000, incomeAccountCode: "4000" }]);
    const [inv] = await db.select().from(invoices).where(eq(invoices.id, id));
    const [card] = await db.insert(invoicePayments).values({ companyId: inv.companyId, invoiceId: id, customerId: inv.customerId, receivedOn: "2026-03-13", amountCents: 4000, method: "card", methodDetail: "Visa ·· 4242", stripePaymentId: `pi_${randomUUID().slice(0, 8)}`, status: "completed" }).returning();
    const r = await call("POST", `/invoices/${id}/payments/${card.id}/delete`, "owner", {});
    expect(r.status).toBe(400);
    expect(r.body.error).toBe("Card and bank payments moved real money: they are refunded, not deleted");
    expect(await db.select({ id: invoicePayments.id }).from(invoicePayments).where(eq(invoicePayments.id, card.id))).toHaveLength(1);
  });
  const acct = (code: string) => ACCOUNTS.find((a) => a.code === code)!.id;
  const journals = (from: number) => calls.slice(from).filter((c) => c.method === "POST" && c.path === "/manual-journals").map((c) => c.body);
  const give = async (amountCents: number, applyTo: string = "none") => {
    const c = (await call("POST", "/credits", "owner", { customerId: ID.mia, amountCents, reason: "goodwill", description: "Typed by mistake", applyTo })).body;
    await flushBillingSync();
    return c as { id: string; number: number };
  };
  const take = async (coversCents: number, extra: Record<string, unknown> = {}) => {
    const r = await call("POST", "/prepayments", "owner", { customerId: ID.mia, description: "2027 season", coversCents, how: "check", reference: "4410", ...extra });
    expect(r.status).toBe(200);
    await flushBillingSync();
    return r.body as { id: string; number: number };
  };

  it("a credit voided in the month it was given comes out of the books; one from an earlier month stays there and is reversed on the day it is voided", async () => {
    const day = await today();
    const now = await give(1500);
    expect((await db.select().from(customerCredits).where(eq(customerCredits.id, now.id)))[0].bigcapitalCreditNoteId).toBeTruthy();
    let n = calls.length;
    expect((await call("POST", `/credits/${now.id}/void`, "owner", { reason: "Wrong customer" })).status).toBe(200);
    await flushBillingSync();
    expect(toBooks(n)).toEqual(["DELETE credit-notes"]);

    // Given in March, used on an invoice, voided today.
    const invId = await sentInvoice(ID.mia, [{ description: "Round", quantity: 1, unitPriceCents: 8000, incomeAccountCode: "4000" }]);
    const old = await give(2500, invId);
    await db.update(customerCredits).set({ issuedOn: "2026-03-10" }).where(eq(customerCredits.id, old.id));
    const [before] = await db.select().from(customerCredits).where(eq(customerCredits.id, old.id));
    expect((await call("GET", `/invoices/${invId}`, "owner")).body).toMatchObject({ creditedCents: 2500, balanceCents: 5500 });
    n = calls.length;
    expect((await call("POST", `/credits/${old.id}/void`, "owner", { reason: "Wrong customer" })).status).toBe(200);
    await flushBillingSync();
    // It comes off the invoice; then an invoice dated today puts the amount back, and the credit note is applied to that.
    expect(toBooks(n)).toEqual(["DELETE credit-notes", "POST sale-invoices", "POST credit-notes"]);
    expect(calls.slice(n).find((c) => c.method === "DELETE")!.path).toMatch(/^\/credit-notes\/applied-invoices\/\d+$/);
    const made = calls.slice(n).find((c) => c.method === "POST" && c.path === "/sale-invoices")!.body;
    expect(made).toMatchObject({ invoiceDate: day, dueDate: day, invoiceNo: `VOID-CR-${old.number}`, delivered: true, entries: [expect.objectContaining({ rate: 25, quantity: 1, sellAccountId: acct("4900") })] });
    expect(made.invoiceMessage).toContain(`Credit CR-${old.number} cancelled on ${day} (Wrong customer); it stays in 2026-03 as reported`);
    const [after] = await db.select().from(customerCredits).where(eq(customerCredits.id, old.id));
    expect(after).toMatchObject({ status: "void", bigcapitalCreditNoteId: before.bigcapitalCreditNoteId });
    expect(after.bigcapitalVoid).toMatchObject({ invoiceId: expect.any(String), applicationId: expect.any(String) });
    const applyCall = calls.slice(n).find((c) => c.method === "POST" && c.path.endsWith("/apply-invoices"))!;
    expect(applyCall.path).toBe(`/credit-notes/${before.bigcapitalCreditNoteId}/apply-invoices`);
    expect(applyCall.body.entries).toEqual([{ invoiceId: Number(after.bigcapitalVoid!.invoiceId), amount: 25 }]);
    // In Crewdesk the invoice owes it again.
    expect((await call("GET", `/invoices/${invId}`, "owner")).body).toMatchObject({ creditedCents: 0, balanceCents: 8000 });
    // Sent again: nothing more is made.
    const m = calls.length;
    expect((await call("POST", `/credits/${old.id}/sync`, "owner", {})).status).toBe(200);
    await retryBillingSyncs();
    expect(toBooks(m)).toEqual([]);
  });

  it("the owner deletes a credit typed in by mistake: voided by the same rule, then to the recycle bin, and its number is never used again", async () => {
    const c = await give(4000);
    await db.update(customerCredits).set({ issuedOn: "2026-03-10" }).where(eq(customerCredits.id, c.id));
    const refused = await call("POST", `/credits/${c.id}/delete`, "admin", {});
    expect(refused.status).toBe(403);
    // The books are down: it stays (voided in Crewdesk), and it says why.
    failInvoices = true;
    const down = await call("POST", `/credits/${c.id}/delete`, "owner", {});
    expect(down.status).toBe(409);
    expect(down.body.error).toMatch(/books \(Bigcapital\) haven't taken this yet, so the credit wasn't deleted: .*restarting/);
    expect(await db.select({ status: customerCredits.status }).from(customerCredits).where(eq(customerCredits.id, c.id))).toEqual([{ status: "void" }]);
    failInvoices = false;
    const n = calls.length;
    expect((await call("POST", `/credits/${c.id}/delete`, "owner", {})).body).toEqual({ ok: true, books: "reversed in the books" });
    expect(toBooks(n)).toEqual(["POST sale-invoices", "POST credit-notes"]);
    expect(await db.select().from(customerCredits).where(eq(customerCredits.id, c.id))).toEqual([]);
    const [entry] = await bin("?kind=credit");
    expect(entry).toMatchObject({ label: `Credit CR-${c.number}: Mia Mistake`, detail: "$40.00 · dated Mar 10, 2026 · already void, reversed in the books" });
    // The next credit takes a new number: "CR-n" may still be in the books.
    const next = await give(500);
    expect(next.number).toBe(c.number + 1);
    await call("POST", `/credits/${next.id}/delete`, "owner", {});
    expect((await bin("?kind=credit"))[0].detail).toMatch(/· voided, out of the books$/);
    expect((await give(600)).number).toBe(c.number + 2);
    // Put back: a voided credit, nothing new for the books.
    const m = calls.length;
    expect((await call("POST", `/recycle-bin/${entry.id}/restore`, "owner", {})).status).toBe(200);
    expect((await db.select().from(customerCredits).where(eq(customerCredits.id, c.id)))[0]).toMatchObject({ status: "void", number: c.number, voidReason: "Entered by mistake (deleted)" });
    await retryBillingSyncs();
    expect(toBooks(m)).toEqual([]);
    // The one left open goes too, so the tests below start with no credit on the account.
    for (const x of await db.select().from(customerCredits).where(and(eq(customerCredits.customerId, ID.mia), eq(customerCredits.status, "open")))) await call("POST", `/credits/${x.id}/void`, "owner", { reason: "tidy" });
    await flushBillingSync();
  });

  it("a prepayment voided in the month it was received comes out of the books; one from an earlier month stays on its day and is reversed on the day it is voided", async () => {
    const day = await today();
    const now = await take(20000);
    expect((await db.select().from(prepayments).where(eq(prepayments.id, now.id)))[0]).toMatchObject({ status: "open", bigcapitalIn2400: true });
    let n = calls.length;
    expect((await call("POST", `/prepayments/${now.id}/void`, "owner", { reason: "Typed twice" })).status).toBe(200);
    await flushBillingSync();
    expect(toBooks(n)).toEqual(["DELETE manual-journals"]);

    const old = await take(30000);
    await db.update(prepayments).set({ receivedOn: "2026-03-10" }).where(eq(prepayments.id, old.id));
    const [before] = await db.select().from(prepayments).where(eq(prepayments.id, old.id));
    n = calls.length;
    expect((await call("POST", `/prepayments/${old.id}/void`, "owner", { reason: "Typed twice" })).body).toMatchObject({ status: "void" });
    await flushBillingSync();
    expect(toBooks(n)).toEqual(["POST manual-journals"]);
    const [j] = journals(n);
    expect(j).toMatchObject({ date: day, reference: `Prepayment PP-${old.number} reversed` });
    expect(j.description).toBe(`Prepayment PP-${old.number}: entered by mistake, reversed on ${day} (Typed twice); it stays on 2026-03-10 as recorded`);
    expect(j.entries).toEqual([
      expect.objectContaining({ accountId: acct("2400"), debit: 300, contactId: expect.any(Number) }),
      expect.objectContaining({ accountId: acct("1020"), credit: 300 }),
    ]);
    expect(JSON.stringify(j)).not.toMatch(/[Rr]efund|[Pp]aid back/);
    const [after] = await db.select().from(prepayments).where(eq(prepayments.id, old.id));
    expect(after).toMatchObject({ status: "void", bigcapitalReceiptId: before.bigcapitalReceiptId });
    expect(after.bigcapitalVoidJournalId).toBeTruthy();
    // Sent again: made once.
    const m = calls.length;
    await call("POST", `/prepayments/${old.id}/sync`, "owner", {});
    await retryBillingSyncs();
    expect(toBooks(m)).toEqual([]);
    // Nothing left to use.
    expect((await call("GET", `/invoices/customer-summary/${ID.mia}`, "owner")).body.prepaidCents).toBe(0);
  });

  it("the owner deletes a prepayment typed in by mistake: voided by the same rule, then to the recycle bin, and its number is never used again", async () => {
    const p = await take(15000);
    await db.update(prepayments).set({ receivedOn: "2026-03-10" }).where(eq(prepayments.id, p.id));
    expect((await call("POST", `/prepayments/${p.id}/delete`, "admin", {})).status).toBe(403);
    failJournals = true;
    const down = await call("POST", `/prepayments/${p.id}/delete`, "owner", {});
    expect(down.status).toBe(409);
    expect(down.body.error).toMatch(/so the prepayment wasn't deleted: .*restarting/);
    failJournals = false;
    const n = calls.length;
    expect((await call("POST", `/prepayments/${p.id}/delete`, "owner", {})).body).toEqual({ ok: true, books: "reversed in the books" });
    expect(toBooks(n)).toEqual(["POST manual-journals"]);
    expect(await db.select().from(prepayments).where(eq(prepayments.id, p.id))).toEqual([]);
    const [entry] = await bin("?kind=prepayment");
    expect(entry).toMatchObject({ label: `Prepayment PP-${p.number}: Mia Mistake`, detail: "$150.00 check · received Mar 10, 2026 · already void, reversed in the books" });
    // Received this month: out of the books. And the number moves on.
    const now = await take(5000, { how: "cash", reference: undefined });
    expect(now.number).toBe(p.number + 1);
    const k = calls.length;
    expect((await call("POST", `/prepayments/${now.id}/delete`, "owner", {})).body).toEqual({ ok: true, books: "out of the books" });
    expect(toBooks(k)).toEqual(["DELETE manual-journals"]);
    expect((await take(100)).number).toBe(p.number + 2);
    await call("POST", `/prepayments/${(await db.select().from(prepayments).where(and(eq(prepayments.customerId, ID.mia), eq(prepayments.status, "open"))))[0].id}/delete`, "owner", {});
    // Put back: a voided prepayment, nothing new for the books.
    const m = calls.length;
    expect((await call("POST", `/recycle-bin/${entry.id}/restore`, "owner", {})).status).toBe(200);
    expect((await db.select().from(prepayments).where(eq(prepayments.id, p.id)))[0]).toMatchObject({ status: "void", number: p.number, voidReason: "Entered by mistake (deleted)" });
    await retryBillingSyncs();
    expect(toBooks(m)).toEqual([]);
  });

  it("an invoice paid from a prepayment in an earlier month: voiding the payment reverses it today, the money is back on the prepayment, and it is never shown as a refund", async () => {
    const day = await today();
    // $500 of work prepaid with 5% off: $475 by check. An invoice for $100 is then paid $95 from it, $5 by its discount.
    const pp = await take(50000, { discountKind: "percent", discountValue: 5 });
    const invId = await sentInvoice(ID.mia, [{ description: "Round 1", quantity: 1, unitPriceCents: 10000, incomeAccountCode: "4000" }]);
    await flushBillingSync();
    const inv0 = (await call("GET", `/invoices/${invId}`, "owner")).body;
    expect(inv0).toMatchObject({ status: "paid", paidCents: 9500, creditedCents: 500 });
    const [pay] = await db.select().from(invoicePayments).where(eq(invoicePayments.invoiceId, invId));
    expect(pay).toMatchObject({ method: "prepaid", status: "completed" });
    expect(pay.bigcapitalPaymentId && pay.bigcapitalJournalId).toBeTruthy();
    const [disc] = await db.select().from(customerCredits).where(eq(customerCredits.prepaymentId, pp.id));
    // All of it happened in March.
    await db.update(prepayments).set({ receivedOn: "2026-03-01" }).where(eq(prepayments.id, pp.id));
    await db.update(invoicePayments).set({ receivedOn: "2026-03-20" }).where(eq(invoicePayments.id, pay.id));
    await db.update(customerCredits).set({ issuedOn: "2026-03-20" }).where(eq(customerCredits.id, disc.id));

    // The discount is the prepayment's: it can't be deleted on its own, and the prepayment can't go while it has paid an invoice.
    expect((await call("POST", `/credits/${disc.id}/delete`, "owner", {})).body.error).toMatch(/goes with that prepayment/);
    expect((await call("POST", `/prepayments/${pp.id}/delete`, "owner", {})).body.error).toMatch(/It paid an invoice\. Delete that payment on the invoice first/);

    const n = calls.length;
    const voided = await call("POST", `/invoices/${invId}/payments/${pay.id}/void`, "owner", {});
    expect(voided.status).toBe(200);
    await flushBillingSync();
    expect(voided.body).toMatchObject({ status: "sent", paidCents: 0, creditedCents: 0, totalCents: 10000 });
    // The payment: two dated entries, and the payment that closed the invoice goes. Its journal out of 2400 stays on its day.
    const [back, came] = journals(n);
    expect(back).toMatchObject({ date: day });
    expect(back.description).toContain(`Entered by mistake, reversed: $95.00 of invoice ${inv0.number} paid from prepayment pp-${pp.number}`);
    expect(back.entries).toEqual([
      expect.objectContaining({ accountId: 1006, debit: 95, contactId: expect.any(Number) }),
      expect.objectContaining({ accountId: acct("2400"), credit: 95, contactId: expect.any(Number) }),
    ]);
    expect(came).toMatchObject({ date: "2026-03-20" });
    expect(came.description).toContain(`entered by mistake and reversed on ${day}`);
    expect(came.entries).toEqual([
      expect.objectContaining({ accountId: acct("1045"), debit: 95 }),
      expect.objectContaining({ accountId: 1006, credit: 95, contactId: expect.any(Number) }),
    ]);
    expect(journals(n)).toHaveLength(2);
    const deleted = calls.slice(n).filter((c) => c.method === "DELETE").map((c) => c.path);
    expect(deleted).toContain(`/payments-received/${pay.bigcapitalPaymentId}`);
    expect(deleted.some((p) => p.startsWith("/manual-journals"))).toBe(false);
    expect(JSON.stringify([back, came])).not.toMatch(/[Rr]efund|[Pp]aid back/);
    // Its discount: off the invoice, kept in March, reversed today.
    expect(deleted.filter((p) => p.startsWith("/credit-notes/")).every((p) => p.startsWith("/credit-notes/applied-invoices/"))).toBe(true);
    expect(calls.slice(n).find((c) => c.method === "POST" && c.path === "/sale-invoices")!.body).toMatchObject({ invoiceDate: day, invoiceNo: `VOID-CR-${disc.number}`, entries: [expect.objectContaining({ rate: 5 })] });
    // In Crewdesk: void, not a refund; the prepayment has its money and its discount back.
    const inv1 = (await call("GET", `/invoices/${invId}`, "owner")).body;
    expect(inv1.payments.find((x: any) => x.id === pay.id)).toMatchObject({ status: "void", refundedCents: 0 });
    expect(inv1.refunds ?? []).toEqual([]);
    expect((await db.select().from(prepayments).where(eq(prepayments.id, pp.id)))[0]).toMatchObject({ status: "open", appliedCents: 0, appliedDiscountCents: 0 });
    expect((await db.select().from(invoicePayments).where(eq(invoicePayments.id, pay.id)))[0]).toMatchObject({ status: "void", bigcapitalPaymentId: null, bigcapitalJournalId: pay.bigcapitalJournalId });
    // Sent again: made once.
    const m = calls.length;
    await retryBillingSyncs();
    expect(toBooks(m)).toEqual([]);

    // The owner clears the lot: the payment's record, then the prepayment (reversed today, as it was received in March).
    expect((await call("POST", `/invoices/${invId}/payments/${pay.id}/delete`, "owner", {})).body).toEqual({ ok: true, books: "reversed in the books" });
    const k = calls.length;
    expect((await call("POST", `/prepayments/${pp.id}/delete`, "owner", {})).body.books).toMatch(/^reversed in the books on /);
    const [out] = journals(k);
    expect(out.entries).toEqual([expect.objectContaining({ accountId: acct("2400"), debit: 475 }), expect.objectContaining({ accountId: acct("1020"), credit: 475 })]);
    expect(toBooks(k)).toEqual(["POST manual-journals"]);
    // Its discount credit went with it, and comes back with it.
    expect(await db.select().from(customerCredits).where(eq(customerCredits.id, disc.id))).toEqual([]);
    const [entry] = await bin("?kind=prepayment");
    expect(entry.detail).toMatch(/^\$475\.00 check · received Mar 1, 2026 · voided, reversed in the books on /);
    expect((await call("POST", `/recycle-bin/${entry.id}/restore`, "owner", {})).status).toBe(200);
    expect((await db.select().from(customerCredits).where(eq(customerCredits.id, disc.id)))[0]).toMatchObject({ status: "void", prepaymentId: pp.id });
  });

  it("a payment made from a prepayment this month still comes straight out of the books when voided", async () => {
    const pp = await take(20000);
    const day = await today();
    const invId = await sentInvoice(ID.mia, [{ description: "Round 2", quantity: 1, unitPriceCents: 6000, incomeAccountCode: "4000" }], { issueDate: day, dueDate: day });
    await flushBillingSync();
    const [pay] = await db.select().from(invoicePayments).where(eq(invoicePayments.invoiceId, invId));
    expect(pay).toMatchObject({ method: "prepaid", amountCents: 6000, receivedOn: day });
    const n = calls.length;
    await call("POST", `/invoices/${invId}/payments/${pay.id}/void`, "owner", {});
    await flushBillingSync();
    expect(toBooks(n).sort()).toEqual(["DELETE manual-journals", "DELETE payments-received"]);
    expect(await db.select().from(paymentRefunds).where(eq(paymentRefunds.paymentId, pay.id))).toEqual([]);
    await call("POST", `/prepayments/${pp.id}/void`, "owner", { reason: "tidy" });
    await flushBillingSync();
  });
});
