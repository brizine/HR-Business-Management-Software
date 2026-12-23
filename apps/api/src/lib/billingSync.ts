import { and, asc, eq, inArray, isNotNull, isNull, lt, or, sql } from "drizzle-orm";
import { customerName, formatTaxRate, splitIncome, type PostingKind } from "@crewdesk/shared";
import { db } from "../db";
import { accountingPostings, bigcapitalLinks, companies, creditApplications, customerCredits, customers, invoiceLines, invoicePayments, invoices, paymentRefunds, prepaymentRefunds, prepayments, serviceTypes } from "../db/schema";
import { accountingConfig } from "./accounting";
import { companyToday } from "./payRates";
import { localParts } from "./tz";
import { billingSettings } from "./invoices";
import { bigcapital, BigcapitalError, type BigcapitalInvoice } from "./bigcapital";

/**
 * Keeps Bigcapital in step with Crewdesk's billing (see the plan's "Bigcapital sync"):
 * - A customer is created in Bigcapital the first time one of their invoices is sent, then kept up to date.
 * - A sent invoice becomes a Bigcapital sale invoice with the same number; each line goes to its income
 *   account (4000/4100/4200/4950) through a Bigcapital service item. Edits update it. Voiding it in the month of its
 *   date deletes it; voiding it in a later month leaves it in its own month (as reported) and cancels it with a credit
 *   note on the day it was voided (see cancelInBooks).
 * - A payment becomes a payment received against that invoice: cash, checks and other payments go to
 *   1020 Undeposited Funds, card and bank payments to 1030 Card Processor Clearing. Voiding deletes it.
 * - Each refund is its own journal on the day it was refunded, card and bank (through Stripe) or cash and checks
 *   (paid back by the office), back onto what the customer owes; the payment is replaced by one for what was kept
 *   (see syncRefundEntries).
 * - A prepayment is held in 2400 Customer Prepayments (a liability) until the work it pays for is invoiced; each
 *   invoice it pays is the income, in the invoice's month (see syncPrepayment and syncPrepaidUse).
 * Accounts are found by code, so the same setup works with the real books and the test books.
 * Bigcapital being down never blocks Crewdesk: each failure is recorded and retried.
 * Sample customers are only ever sent from the test company, so they can't reach the real books.
 */

type Client = ReturnType<typeof bigcapital>;
const dollars = (cents: number) => Math.round(cents) / 100;
const DEPOSIT_CODES: Record<string, string> = { cash: "1020", check: "1020", other: "1020", card: "1030", ach: "1030" };
/** Where prepayments are held until the invoices they pay for (or a refund) take them out. */
const PREPAYMENTS = "2400";
/** Bigcapital's own sales tax account (it books invoice tax there). */
const TAX_PAYABLE = "20006";
/**
 * Crewdesk's clearing account. Bigcapital closes an invoice only with a payment into a cash, bank or other current
 * asset account, or a credit note on income accounts. So an invoice paid from a prepayment (and the sales tax on a
 * cancelled invoice) is closed by a payment into 1045, and a journal moves the same amount out of 2400 (or Tax
 * Payable) into 1045: 1045 always nets to zero.
 */
const CLEARING = "1045";
/** Accounts Crewdesk adds when they're first needed. */
const MADE_BY_CREWDESK: Record<string, { name: string; accountType: string; description: string }> = {
  [CLEARING]: { name: "Crewdesk Clearing", accountType: "other-current-asset", description: "Crewdesk: invoices paid from 2400 Customer Prepayments (and sales tax on cancelled invoices) pass through here; always nets to zero" },
};
/** A refund's statuses that count: money going back, or gone. A failed or cancelled refund didn't happen. */
export const REFUNDING = ["pending", "requires_action", "succeeded"];
/**
 * The reason on a refund row that isn't a refund: a hand-entered payment voided (or deleted) in a later month than
 * its date. The payment stays on its own day in the books and is reversed on the day it was voided, with the same
 * two entries a refund uses, worded as a mistake. Nothing was paid back, so it is never shown as a refund.
 */
export const REVERSED_REASON = "entered_by_mistake";

/* ── Work queue: sync calls for the same company run one after another (no double-creating) ── */

const chains = new Map<string, Promise<unknown>>();
const pending = new Set<Promise<unknown>>();

function serialize<T>(key: string, fn: () => Promise<T>): Promise<T> {
  const prev = chains.get(key) ?? Promise.resolve();
  const next = prev.catch(() => undefined).then(fn);
  chains.set(key, next);
  next.finally(() => { if (chains.get(key) === next) chains.delete(key); }).catch(() => undefined);
  return next;
}

/** Runs a sync in the background (errors are recorded, never thrown at the person who clicked). */
export function queueBillingSync(fn: () => Promise<unknown>) {
  const p = fn().catch((e) => console.error("Bigcapital sync failed:", (e as Error).message));
  pending.add(p);
  p.finally(() => pending.delete(p));
}

/** Waits for queued syncs (tests, and before answering "is it in Bigcapital yet?"). */
export async function flushBillingSync() {
  while (pending.size) await Promise.all([...pending]);
}

/* ── Status records ── */

async function record(companyId: string, kind: PostingKind, sourceId: string, r: { status: "posted" | "failed" | "skipped"; externalId?: string | null; amountCents?: number; error?: string | null; by?: string | null }) {
  const values = { companyId, kind, sourceId, status: r.status, externalId: r.externalId ?? null, amountCents: r.amountCents ?? 0, error: r.error ?? null, postedById: r.by ?? null, updatedAt: new Date() };
  await db.insert(accountingPostings).values(values).onConflictDoUpdate({ target: [accountingPostings.companyId, accountingPostings.kind, accountingPostings.sourceId], set: values });
}

/** The connected Bigcapital client and account ids by code, or null when Bigcapital isn't connected. */
async function connection(companyId: string) {
  const cfg = await accountingConfig(companyId);
  if (!cfg.settings.enabled || !cfg.settings.baseUrl || !cfg.key) return null;
  const bc = bigcapital(cfg.settings.baseUrl, cfg.key);
  let all: Awaited<ReturnType<typeof bc.accounts>> | null = null;
  const list = async () => (all ??= await bc.accounts());
  let byCode: Map<string, number> | null = null;
  const account = async (code: string) => {
    if (!byCode) byCode = new Map((await list()).filter((a) => a.code).map((a) => [a.code!, a.id]));
    let id = byCode.get(code);
    // Crewdesk's own working accounts are made the first time they're needed.
    if (!id && MADE_BY_CREWDESK[code]) {
      const made = await bc.createAccount({ code, ...MADE_BY_CREWDESK[code] });
      if (made) { id = Number(made); byCode.set(code, id); }
    }
    if (!id) throw new BigcapitalError(`Bigcapital has no account with code ${code}. Add it there (or run Set up test books in the test company).`);
    return id;
  };
  /** The receivables account Bigcapital's own invoices use (its Accounts Receivable; 1200 in these books). */
  const receivable = async () => {
    const ar = (await list()).filter((a) => a.type === "accounts-receivable" && a.active).sort((a, b) => a.id - b.id);
    const id = (ar.find((a) => a.code === "1200") ?? ar[0])?.id;
    if (!id) throw new BigcapitalError("Bigcapital has no Accounts Receivable account");
    return id;
  };
  return { bc, account, receivable };
}
type Conn = NonNullable<Awaited<ReturnType<typeof connection>>>;

async function isTestCompany(companyId: string) {
  const [c] = await db.select({ testOf: companies.testOfCompanyId }).from(companies).where(eq(companies.id, companyId));
  return !!c?.testOf;
}

/* ── Customers ── */

function customerBody(c: typeof customers.$inferSelect) {
  return {
    customerType: c.kind === "residential" ? "individual" as const : "business" as const,
    displayName: customerName(c),
    firstName: c.firstName ?? undefined, lastName: c.lastName ?? undefined, companyName: c.companyName ?? undefined,
    email: c.email ?? undefined, workPhone: c.phone ?? undefined, personalPhone: c.altPhone ?? undefined, code: String(c.number),
    active: c.status !== "cancelled",
    billingAddress1: c.billingStreet ?? undefined, billingAddressCity: c.billingCity ?? undefined, billingAddressState: c.billingState ?? undefined,
    billingAddressPostcode: c.billingZip ?? undefined, billingAddressCountry: c.billingStreet ? "US" : undefined,
  };
}

/** The customer's Bigcapital id, creating them there the first time. */
async function ensureCustomer(conn: Conn, companyId: string, customerId: string): Promise<number> {
  const [c] = await db.select().from(customers).where(and(eq(customers.id, customerId), eq(customers.companyId, companyId)));
  if (!c) throw new BigcapitalError("Customer not found");
  if (c.bigcapitalCustomerId) return c.bigcapitalCustomerId;
  const id = await conn.bc.createCustomer(customerBody(c));
  if (!id) throw new BigcapitalError("Bigcapital didn't return the new customer's id");
  await db.update(customers).set({ bigcapitalCustomerId: Number(id) }).where(eq(customers.id, c.id));
  await record(companyId, "customer", c.id, { status: "posted", externalId: id });
  return Number(id);
}

/** After a customer is edited: update them in Bigcapital (only if they're already there). */
export function syncCustomer(companyId: string, customerId: string) {
  return serialize(companyId, async () => {
    const [c] = await db.select().from(customers).where(and(eq(customers.id, customerId), eq(customers.companyId, companyId)));
    if (!c?.bigcapitalCustomerId) return;
    const conn = await connection(companyId);
    if (!conn) return;
    try {
      await conn.bc.updateCustomer(String(c.bigcapitalCustomerId), customerBody(c));
      await record(companyId, "customer", c.id, { status: "posted", externalId: String(c.bigcapitalCustomerId) });
    } catch (e) {
      await record(companyId, "customer", c.id, { status: "failed", externalId: String(c.bigcapitalCustomerId), error: (e as Error).message });
    }
  });
}

/* ── Items (one Bigcapital service item per price-list service, plus one for custom lines) ── */

async function ensureItem(conn: Conn, companyId: string, serviceTypeId: string | null, incomeCode: string): Promise<number> {
  const key = serviceTypeId ?? "custom";
  const [link] = await db.select().from(bigcapitalLinks).where(and(eq(bigcapitalLinks.companyId, companyId), eq(bigcapitalLinks.kind, "item"), eq(bigcapitalLinks.localKey, key)));
  if (link) return Number(link.externalId);
  let name = "Services (Crewdesk)", priceCents: number | undefined, description: string | undefined;
  if (serviceTypeId) {
    const [s] = await db.select().from(serviceTypes).where(eq(serviceTypes.id, serviceTypeId));
    if (s) { name = s.name; priceCents = s.pricing === "flat" ? s.priceCents : undefined; description = s.description ?? undefined; incomeCode = s.incomeAccountCode; }
  }
  const sellAccountId = await conn.account(incomeCode);
  let id: string | null = null;
  try {
    id = await conn.bc.createServiceItem({ name, sellAccountId, ...(priceCents != null ? { sellPrice: dollars(priceCents) } : {}), ...(description ? { sellDescription: description } : {}) });
  } catch (e) {
    // Already there by that name (e.g. made by hand): use it.
    if (!(e instanceof BigcapitalError) || !/ITEM_NAME_EXISTS|already exists|exists/i.test(e.message)) throw e;
    id = await conn.bc.findItemByName(name);
  }
  if (!id) throw new BigcapitalError(`Couldn't find or create the Bigcapital item "${name}"`);
  await db.insert(bigcapitalLinks).values({ companyId, kind: "item", localKey: key, externalId: id }).onConflictDoNothing();
  return Number(id);
}

/* ── Sales tax rates (one Bigcapital tax rate per rate used, e.g. "Sales tax 8.625%") ── */

async function ensureTaxRate(conn: Conn, companyId: string, rate: number): Promise<number> {
  const key = rate.toFixed(3);
  const [link] = await db.select().from(bigcapitalLinks).where(and(eq(bigcapitalLinks.companyId, companyId), eq(bigcapitalLinks.kind, "taxrate"), eq(bigcapitalLinks.localKey, key)));
  if (link) return Number(link.externalId);
  const { taxName } = await billingSettings(companyId);
  const code = `CD${key.replace(/\.?0+$/, "")}`;
  const notOn = (e: unknown) => e instanceof BigcapitalError && /SALES_TAX_FEATURE_NOT_ENABLED|sales tax feature/i.test(e.message);
  let id: string | null = null;
  try {
    const found = (await conn.bc.taxRates()).find((t) => t.code === code || Math.abs(t.rate - rate) < 0.0005);
    id = found ? String(found.id) : await conn.bc.createTaxRate({ name: `${taxName} ${formatTaxRate(rate)}`, code, rate, description: "Made by Crewdesk" });
  } catch (e) {
    if (notOn(e)) throw new BigcapitalError("Sales tax isn't turned on in Bigcapital. Turn on Sales Tax in Bigcapital's preferences, then post this invoice again.");
    throw e;
  }
  if (!id) throw new BigcapitalError(`Couldn't find or create the Bigcapital tax rate ${formatTaxRate(rate)}`);
  await db.insert(bigcapitalLinks).values({ companyId, kind: "taxrate", localKey: key, externalId: id }).onConflictDoNothing();
  return Number(id);
}

/* ── Invoices ── */

async function invoiceBody(conn: Conn, companyId: string, inv: typeof invoices.$inferSelect, customerBcId: number): Promise<BigcapitalInvoice> {
  const lines = await db.select().from(invoiceLines).where(eq(invoiceLines.invoiceId, inv.id)).orderBy(asc(invoiceLines.sortOrder));
  const entries: BigcapitalInvoice["entries"] = [];
  for (const [i, l] of lines.entries()) {
    entries.push({
      index: i + 1, itemId: await ensureItem(conn, companyId, l.serviceTypeId, l.incomeAccountCode), rate: dollars(l.unitPriceCents),
      quantity: l.quantity, description: l.description, sellAccountId: await conn.account(l.incomeAccountCode),
      ...(l.taxRate > 0 ? { taxRateId: await ensureTaxRate(conn, companyId, l.taxRate) } : {}),
    });
  }
  // Bigcapital taxes each line before the invoice discount; Crewdesk taxes what's paid after it. Any
  // difference goes on as an adjustment, so the invoice totals match to the cent.
  const taxed = lines.some((l) => l.taxRate > 0);
  const bcTaxCents = Math.round(lines.reduce((s, l) => s + (l.quantity * l.unitPriceCents * l.taxRate) / 100, 0) + 1e-9);
  const adjustCents = taxed ? inv.taxCents - bcTaxCents : 0;
  return {
    customerId: customerBcId, invoiceDate: inv.issueDate, dueDate: inv.dueDate, invoiceNo: String(inv.number), delivered: true,
    ...(inv.poNumber ? { referenceNo: inv.poNumber } : {}), ...(inv.notes ? { invoiceMessage: inv.notes } : {}),
    ...(inv.discountCents ? { discount: dollars(inv.discountCents), discountType: "amount" as const } : {}),
    ...(taxed ? { isInclusiveTax: false } : {}),
    ...(adjustCents ? { adjustment: dollars(adjustCents) } : {}),
    entries,
  };
}

/** Makes Bigcapital match the invoice: created, updated, or (once void) deleted. Returns its status. */
export function syncInvoice(companyId: string, invoiceId: string, by: string | null = null) {
  return serialize(companyId, () => syncInvoiceNow(companyId, invoiceId, by));
}

async function syncInvoiceNow(companyId: string, invoiceId: string, by: string | null): Promise<"posted" | "failed" | "skipped" | "not_connected"> {
  const [inv] = await db.select().from(invoices).where(and(eq(invoices.id, invoiceId), eq(invoices.companyId, companyId)));
  if (!inv || inv.number == null) return "skipped";
  const conn = await connection(companyId);
  if (!conn) return "not_connected";
  try {
    const [cust] = await db.select({ sample: customers.sample }).from(customers).where(eq(customers.id, inv.customerId));
    if (cust?.sample && !(await isTestCompany(companyId))) {
      await record(companyId, "invoice", inv.id, { status: "skipped", amountCents: inv.totalCents, error: "Sample customer: kept out of the real books", by });
      return "skipped";
    }
    if (inv.status === "void") {
      // Voided in a later month than its date: it stays in its own month, as reported, and is cancelled on the day
      // it was voided. In the same month: it comes out.
      const voidDay = await companyDay(companyId, inv.voidedAt ?? new Date());
      if (inv.bigcapitalInvoiceId && (inv.bigcapitalVoid || voidDay.slice(0, 7) > inv.issueDate.slice(0, 7))) {
        const noteId = await cancelInBooks(conn, companyId, inv, voidDay);
        await record(companyId, "invoice", inv.id, { status: "posted", externalId: noteId ?? inv.bigcapitalInvoiceId, amountCents: 0, error: null, by });
        return "posted";
      }
      if (inv.bigcapitalInvoiceId) {
        await conn.bc.deleteInvoice(inv.bigcapitalInvoiceId);
        await db.update(invoices).set({ bigcapitalInvoiceId: null }).where(eq(invoices.id, inv.id));
      }
      await record(companyId, "invoice", inv.id, { status: "posted", amountCents: 0, error: null, by });
      return "posted";
    }
    const customerBcId = await ensureCustomer(conn, companyId, inv.customerId);
    const body = await invoiceBody(conn, companyId, inv, customerBcId);
    let externalId = inv.bigcapitalInvoiceId;
    if (externalId) await conn.bc.updateInvoice(externalId, body);
    else {
      externalId = await conn.bc.createInvoice(body);
      if (!externalId) throw new BigcapitalError("Bigcapital didn't return the new invoice's id");
      await db.update(invoices).set({ bigcapitalInvoiceId: externalId }).where(eq(invoices.id, inv.id));
    }
    await record(companyId, "invoice", inv.id, { status: "posted", externalId, amountCents: inv.totalCents, by });
    return "posted";
  } catch (e) {
    await record(companyId, "invoice", inv.id, { status: "failed", externalId: inv.bigcapitalInvoiceId, amountCents: inv.totalCents, error: (e as Error).message, by });
    return "failed";
  }
}

/** A moment as a date in the company's own time zone. */
async function companyDay(companyId: string, at: Date) {
  const [c] = await db.select({ tz: companies.timezone }).from(companies).where(eq(companies.id, companyId));
  return localParts(at, c?.tz ?? "America/Chicago").date;
}

/**
 * Cancels an invoice in Bigcapital without taking it out of the month it was dated in (so that month stays as it
 * was reported): on the day it was voided, a credit note on the invoice's own income accounts (in proportion, after
 * its discount) is applied to it, taking the income back out in the month it was cancelled. Bigcapital's credit
 * notes carry no sales tax, so any tax on it is closed with a payment into 1045 and a journal moving the same amount
 * out of Tax Payable. Each step is kept as it's made, so a step that fails is picked up where it stopped.
 * (Crewdesk only voids an invoice with nothing paid, and any credit on it goes back to the customer first, so the
 * whole invoice is open.) Returns the credit note's id.
 */
async function cancelInBooks(conn: Conn, companyId: string, inv: typeof invoices.$inferSelect, voidDay: string) {
  const done = { ...(inv.bigcapitalVoid ?? {}) };
  const save = async () => { await db.update(invoices).set({ bigcapitalVoid: { ...done } }).where(eq(invoices.id, inv.id)); };
  const bcInvoiceId = Number(inv.bigcapitalInvoiceId);
  const customerBcId = await ensureCustomer(conn, companyId, inv.customerId);
  const why = `Invoice ${inv.number} cancelled on ${voidDay}${inv.voidReason ? ` (${inv.voidReason})` : ""}; it stays in ${inv.issueDate.slice(0, 7)} as reported`;
  const incomeCents = inv.totalCents - inv.taxCents;
  if (incomeCents > 0) {
    if (!done.noteId) {
      const lines = await db.select({ code: invoiceLines.incomeAccountCode, cents: invoiceLines.amountCents }).from(invoiceLines).where(eq(invoiceLines.invoiceId, inv.id));
      const parts = splitIncome(incomeCents, lines.map((l) => [l.code, l.cents] as [string, number]));
      const itemId = await ensureItem(conn, companyId, null, "4950");
      const noteId = await conn.bc.createCreditNote({
        customerId: customerBcId, creditNoteDate: voidDay, creditNoteNumber: `VOID-${inv.number}`, referenceNo: `Invoice ${inv.number}`, note: why,
        entries: await Promise.all(parts.map(async (part, i) => ({ index: i + 1, itemId, rate: dollars(part.cents), quantity: 1, description: `Invoice ${inv.number} cancelled`, sellAccountId: await conn.account(part.code) }))),
      });
      if (!noteId) throw new BigcapitalError("Bigcapital didn't return the credit note's id");
      done.noteId = noteId;
      await save();
    }
    if (!done.applicationId) {
      const before = new Set((await conn.bc.creditNoteApplications(done.noteId)).map((x) => x.id));
      await conn.bc.applyCreditNote(done.noteId, [{ invoiceId: bcInvoiceId, amount: dollars(incomeCents) }]);
      done.applicationId = (await conn.bc.creditNoteApplications(done.noteId)).find((x) => !before.has(x.id) && x.invoiceId === bcInvoiceId)?.id ?? "unknown";
      await save();
    }
  }
  if (inv.taxCents > 0) {
    const clearing = await conn.account(CLEARING);
    if (!done.paymentId) {
      const id = await conn.bc.createPayment({
        customerId: customerBcId, paymentDate: voidDay, depositAccountId: clearing, referenceNo: `VOID-${inv.number}`, statement: `Sales tax on ${why}`,
        entries: [{ invoiceId: bcInvoiceId, paymentAmount: dollars(inv.taxCents) }],
      });
      if (!id) throw new BigcapitalError("Bigcapital didn't return the new payment's id");
      done.paymentId = id;
      await save();
    }
    if (!done.journalId) {
      const id = await conn.bc.createJournal({
        date: voidDay, reference: `VOID-${inv.number}`, description: `Sales tax on ${why}`,
        lines: [
          { accountId: await conn.account(TAX_PAYABLE), debitCents: inv.taxCents, contactId: customerBcId, note: `Invoice ${inv.number} cancelled` },
          { accountId: clearing, creditCents: inv.taxCents, note: `Invoice ${inv.number} cancelled` },
        ],
      });
      if (!id) throw new BigcapitalError("Bigcapital didn't return the journal's id");
      done.journalId = id;
      await save();
    }
  }
  return done.noteId ?? done.paymentId ?? null;
}

/* ── Payments ── */

/** Makes Bigcapital match the payment (its invoice is sent first if it isn't there yet). */
export function syncPayment(companyId: string, paymentId: string, by: string | null = null) {
  return serialize(companyId, () => syncPaymentNow(companyId, paymentId, by));
}

async function syncPaymentNow(companyId: string, paymentId: string, by: string | null): Promise<"posted" | "failed" | "skipped" | "not_connected"> {
  const [p] = await db.select().from(invoicePayments).where(and(eq(invoicePayments.id, paymentId), eq(invoicePayments.companyId, companyId)));
  if (!p) return "skipped";
  // A bank payment still clearing isn't money in yet; it goes to the books when it clears.
  if (p.status === "pending" && !p.bigcapitalPaymentId) return "skipped";
  const conn = await connection(companyId);
  if (!conn) return "not_connected";
  if (p.method === "prepaid") return syncPrepaidUse(conn, companyId, p, by);
  // What belongs in the books: a completed payment, less anything refunded.
  const net = p.status === "completed" ? p.amountCents - p.refundedCents : 0;
  try {
    // Each refund's own entries first (and out again for one that failed), then the payment for what was kept.
    await syncRefundEntries(conn, companyId, p);
    if (net <= 0) {
      // Void, failed (the bank returned it) or fully refunded: take it out of the books.
      if (p.bigcapitalPaymentId || p.bigcapitalJournalId) {
        await takeOutOfBooks(conn, p);
      } else if (p.status === "failed") {
        return "skipped";
      }
      await record(companyId, "payment", p.id, { status: "posted", amountCents: 0, error: null, by });
      return "posted";
    }
    if (p.bigcapitalPaymentId) {
      const [posted] = await db.select({ amountCents: accountingPostings.amountCents, status: accountingPostings.status }).from(accountingPostings)
        .where(and(eq(accountingPostings.companyId, companyId), eq(accountingPostings.kind, "payment"), eq(accountingPostings.sourceId, p.id)));
      // Already right (a failed replacement is tried again).
      if (!posted || (posted.status === "posted" && posted.amountCents === net)) return "posted";
      // Part of it was refunded (or a refund failed): replace the Bigcapital payment with one for what's left.
      await takeOutOfBooks(conn, p);
    }
    let [inv] = await db.select().from(invoices).where(eq(invoices.id, p.invoiceId));
    if (!inv.bigcapitalInvoiceId) {
      const r = await syncInvoiceNow(companyId, inv.id, by);
      if (r === "skipped") { await record(companyId, "payment", p.id, { status: "skipped", amountCents: net, error: "Its invoice isn't sent to Bigcapital (sample customer)", by }); return "skipped"; }
      [inv] = await db.select().from(invoices).where(eq(invoices.id, p.invoiceId));
      if (!inv.bigcapitalInvoiceId) throw new BigcapitalError("Its invoice couldn't be sent to Bigcapital yet");
    }
    const customerBcId = await ensureCustomer(conn, companyId, p.customerId);
    const refundNote = p.refundedCents > 0 ? `${dollarsText(p.amountCents)} paid, ${dollarsText(p.refundedCents)} refunded` : null;
    const externalId = await conn.bc.createPayment({
      customerId: customerBcId, paymentDate: p.receivedOn, depositAccountId: await conn.account(DEPOSIT_CODES[p.method] ?? "1020"),
      ...(p.reference ? { referenceNo: p.method === "check" ? `Check ${p.reference}` : p.reference } : {}),
      statement: [`Invoice ${inv.number}`, p.note, refundNote].filter(Boolean).join(" · "),
      entries: [{ invoiceId: Number(inv.bigcapitalInvoiceId), paymentAmount: dollars(net) }],
    });
    if (!externalId) throw new BigcapitalError("Bigcapital didn't return the new payment's id");
    await db.update(invoicePayments).set({ bigcapitalPaymentId: externalId }).where(eq(invoicePayments.id, p.id));
    await record(companyId, "payment", p.id, { status: "posted", externalId, amountCents: net, by });
    return "posted";
  } catch (e) {
    // Read it again: a step above may already have taken the old payment out of Bigcapital.
    const [now] = await db.select({ bc: invoicePayments.bigcapitalPaymentId }).from(invoicePayments).where(eq(invoicePayments.id, p.id));
    await record(companyId, "payment", p.id, { status: "failed", externalId: now?.bc ?? null, amountCents: net, error: (e as Error).message, by });
    return "failed";
  }
}

/**
 * Each refund of a payment is its own entry in the books, on the day it was refunded: the money out of the account
 * the payment went into (1020 Undeposited Funds for cash and checks, 1030 Card Processor Clearing for card and bank
 * payments) and back onto Accounts Receivable for that customer, as Crewdesk has it: a refunded payment no longer
 * counts toward the invoice, so the invoice is owed again until it's paid, credited or voided (which is when its
 * income changes). The payment itself is then replaced by one for what was kept, so the invoice in Bigcapital shows
 * the same amount due; a second entry on the payment's own day carries the part that was later refunded, off
 * Accounts Receivable, so that day still shows all that came in and all the customer paid. Income is never touched
 * by a refund, so the books are right on an accrual basis (the invoice was the income, in its own month).
 *
 * Cash and checks: paid back by the office, on the day it says. Card and bank: through Stripe (from Crewdesk or
 * Stripe's dashboard), on the day Stripe made it; one still on its way counts. One that fails or is cancelled
 * comes out of the books again, and one whose amount changes is posted again for the new amount.
 *
 * All this happens before the payment is replaced: if Bigcapital won't take an entry, the payment is left as it was,
 * marked failed, and tried again. Each entry is made once (its id is kept on the refund).
 */
async function syncRefundEntries(conn: Conn, companyId: string, p: typeof invoicePayments.$inferSelect) {
  const rows = await db.select().from(paymentRefunds).where(eq(paymentRefunds.paymentId, p.id)).orderBy(asc(paymentRefunds.createdAt));
  // Only while the payment itself is in the books; and the reversal of one voided in a later month than its date.
  const counts = (r: typeof rows[number]) => (p.status === "completed" && REFUNDING.includes(r.status))
    || (p.status === "void" && r.reason === REVERSED_REASON && r.status === "succeeded");
  const postedFor = (r: typeof rows[number]) => r.bigcapitalJournalCents ?? r.amountCents;
  const posted = (r: typeof rows[number]) => !!(r.bigcapitalJournalId || r.bigcapitalInJournalId);
  // Out and in again: one that failed or was cancelled, one posted for another amount, and one posted through income
  // (before refunds went through Accounts Receivable).
  const stale = rows.filter((r) => posted(r) && (!counts(r) || postedFor(r) !== r.amountCents || !r.bigcapitalToReceivable));
  const missing = (r: typeof rows[number]) => counts(r) && (!r.bigcapitalJournalId || !r.bigcapitalInJournalId);
  if (!stale.length && !rows.some(missing)) return;
  const [cust] = await db.select({ sample: customers.sample }).from(customers).where(eq(customers.id, p.customerId));
  // Sample customers stay out of the real books.
  if (cust?.sample && !(await isTestCompany(companyId))) return;
  // Out first: a refund that failed or was cancelled, or one posted for another amount.
  for (const r of stale) {
    for (const key of ["bigcapitalJournalId", "bigcapitalInJournalId"] as const) {
      const id = r[key];
      if (!id) continue;
      await conn.bc.deleteJournal(id);
      await db.update(paymentRefunds).set({ [key]: null }).where(eq(paymentRefunds.id, r.id));
      r[key] = null;
    }
    await db.update(paymentRefunds).set({ bigcapitalJournalCents: null, bigcapitalToReceivable: false }).where(eq(paymentRefunds.id, r.id));
    r.bigcapitalJournalCents = null; r.bigcapitalToReceivable = false;
  }
  const todo = rows.filter(missing);
  if (!todo.length) return;
  const [inv] = await db.select({ number: invoices.number }).from(invoices).where(eq(invoices.id, p.invoiceId));
  const customerBcId = await ensureCustomer(conn, companyId, p.customerId);
  const receivable = await conn.receivable();
  const deposit = await conn.account(DEPOSIT_CODES[p.method] ?? "1020");
  const online = p.method === "card" || p.method === "ach";
  const how = online ? (p.methodDetail ?? (p.method === "ach" ? "bank" : "card"))
    : p.method === "check" ? `check${p.reference ? ` ${p.reference}` : ""}` : p.method === "cash" ? "cash" : "payment";
  const paid = `the ${dollarsText(p.amountCents)} ${how} payment on invoice ${inv?.number ?? ""}`.replace(/\s+$/, "");
  for (const r of todo) {
    // A payment entered by mistake and deleted: reversed on that day with the same entries, said as what it is.
    const mistake = r.reason === REVERSED_REASON;
    const what = mistake ? "Entered by mistake, reversed" : !r.stripeRefundId ? "Refund paid back to the customer"
      : `Refund to ${p.methodDetail ?? (p.method === "ach" ? "their bank account" : "their card")} through Stripe${r.createdById ? "" : " (made in Stripe's dashboard)"}`;
    if (!r.bigcapitalJournalId) {
      const id = await conn.bc.createJournal({
        date: r.refundedOn, reference: `Invoice ${inv?.number ?? ""} ${mistake ? "payment reversed" : "refund"}`.replace("  ", " "),
        description: `${what}: ${dollarsText(r.amountCents)} of ${paid}${r.note ? ` · ${r.note}` : ""}`,
        lines: [
          { accountId: receivable, debitCents: r.amountCents, contactId: customerBcId, note: `${mistake ? "Entered by mistake" : "Refunded"}: owed again on invoice ${inv?.number ?? ""}`.trim() },
          { accountId: deposit, creditCents: r.amountCents, note: mistake ? "Entered by mistake: reversed" : r.stripeRefundId ? "Refunded through Stripe" : "Paid back by the office" },
        ],
      });
      if (!id) throw new BigcapitalError("Bigcapital didn't return the refund journal's id");
      await db.update(paymentRefunds).set({ bigcapitalJournalId: id, bigcapitalJournalCents: r.amountCents, bigcapitalToReceivable: true }).where(eq(paymentRefunds.id, r.id));
    }
    if (!r.bigcapitalInJournalId) {
      const id = await conn.bc.createJournal({
        date: p.receivedOn, reference: `Invoice ${inv?.number ?? ""} payment`.replace("  ", " "),
        description: mistake
          ? `${dollarsText(r.amountCents)} of ${paid}, entered by mistake and reversed on ${r.refundedOn}. With this, the day still shows what was recorded on it.`
          : `${dollarsText(r.amountCents)} of ${paid}, refunded on ${r.refundedOn}. The payment here is for what was kept; with this, the day still shows all that came in.`,
        lines: [
          { accountId: deposit, debitCents: r.amountCents, note: mistake ? "Recorded, later reversed" : "Received, later refunded" },
          { accountId: receivable, creditCents: r.amountCents, contactId: customerBcId, note: mistake ? "Recorded, later reversed" : "Received, later refunded" },
        ],
      });
      if (!id) throw new BigcapitalError("Bigcapital didn't return the journal's id");
      await db.update(paymentRefunds).set({ bigcapitalInJournalId: id, bigcapitalJournalCents: r.amountCents, bigcapitalToReceivable: true }).where(eq(paymentRefunds.id, r.id));
    }
  }
}

/* ── Prepayments ── */

/**
 * Prepayments are held in 2400 Customer Prepayments (a liability) until the work is done: Bigcapital gets a journal
 * for the money in (bank or card clearing → 2400) and one for each refund back out, on the day it was refunded (paid
 * back by the office, or made by Stripe), out of 2400. A Stripe refund that fails or is cancelled comes out again,
 * and one whose amount changes is posted again. The income is each invoice it pays, in that invoice's month (see
 * syncPrepaidUse). Nothing goes until it's paid; voiding removes its journals. One booked while prepayments counted
 * as income when received is taken out and booked again into 2400 (on its own days, so the earlier months show
 * the money held, not earned).
 */
export function syncPrepayment(companyId: string, prepaymentId: string, by: string | null = null) {
  return serialize(companyId, () => syncPrepaymentNow(companyId, prepaymentId, by));
}

async function syncPrepaymentNow(companyId: string, prepaymentId: string, by: string | null): Promise<"posted" | "failed" | "skipped" | "not_connected"> {
  let [p] = await db.select().from(prepayments).where(and(eq(prepayments.id, prepaymentId), eq(prepayments.companyId, companyId)));
  if (!p) return "skipped";
  if ((p.status === "requested" || p.status === "pending") && !p.bigcapitalReceiptId) return "skipped";
  const conn = await connection(companyId);
  if (!conn) return "not_connected";
  const [cust] = await db.select({ sample: customers.sample }).from(customers).where(eq(customers.id, p.customerId));
  if (cust?.sample && !(await isTestCompany(companyId))) {
    await record(companyId, "prepayment", p.id, { status: "skipped", amountCents: p.amountCents, error: "Sample customers stay out of the real books", by });
    return "skipped";
  }
  const refunds = await db.select().from(prepaymentRefunds).where(eq(prepaymentRefunds.prepaymentId, p.id)).orderBy(asc(prepaymentRefunds.createdAt), asc(prepaymentRefunds.id));
  const dropRefund = async (r: (typeof refunds)[number]) => {
    if (!r.bigcapitalJournalId) return;
    await conn.bc.deleteJournal(r.bigcapitalJournalId);
    await db.update(prepaymentRefunds).set({ bigcapitalJournalId: null, bigcapitalJournalCents: null }).where(eq(prepaymentRefunds.id, r.id));
    r.bigcapitalJournalId = null; r.bigcapitalJournalCents = null;
  };
  const removeJournals = async () => {
    for (const r of refunds) await dropRefund(r);
    for (const [key, id] of [["bigcapitalRefundId", p.bigcapitalRefundId], ["bigcapitalReceiptId", p.bigcapitalReceiptId]] as const) {
      if (!id) continue;
      await conn.bc.deleteJournal(id);
      await db.update(prepayments).set({ [key]: null, ...(key === "bigcapitalRefundId" ? { bigcapitalRefundCents: 0 } : {}) }).where(eq(prepayments.id, p.id));
    }
  };
  try {
    // Voided in a later month than it was received (and held in 2400 in the books): its journal stays on its own
    // day, and what hadn't been paid back is taken out of 2400 on the day it was voided. In the same month, or
    // never paid: its journals come out.
    if (p.status === "void" && p.bigcapitalReceiptId && p.bigcapitalIn2400 && p.receivedOn) {
      const voidDay = await companyDay(companyId, p.voidedAt ?? new Date());
      if (p.bigcapitalVoidJournalId || voidDay.slice(0, 7) > p.receivedOn.slice(0, 7)) {
        const rest = p.amountCents - refunds.filter((r) => REFUNDING.includes(r.status)).reduce((n, r) => n + r.amountCents, 0);
        if (!p.bigcapitalVoidJournalId && rest > 0) {
          const ref = `Prepayment PP-${p.number}`;
          const id = await conn.bc.createJournal({
            date: voidDay, reference: `${ref} reversed`,
            description: `${ref}: entered by mistake, reversed on ${voidDay}${p.voidReason ? ` (${p.voidReason})` : ""}; it stays on ${p.receivedOn} as recorded`,
            lines: [
              { accountId: await conn.account(PREPAYMENTS), debitCents: rest, contactId: await ensureCustomer(conn, companyId, p.customerId), note: "Entered by mistake: reversed" },
              { accountId: await conn.account(DEPOSIT_CODES[p.method ?? "other"] ?? "1020"), creditCents: rest, note: "Entered by mistake: reversed" },
            ],
          });
          if (!id) throw new BigcapitalError("Bigcapital didn't return the journal's id");
          await db.update(prepayments).set({ bigcapitalVoidJournalId: id }).where(eq(prepayments.id, p.id));
        }
        await record(companyId, "prepayment", p.id, { status: "posted", externalId: p.bigcapitalReceiptId, amountCents: 0, error: null, by });
        return "posted";
      }
    }
    if (p.status === "void" || p.status === "requested" || p.status === "pending") {
      await removeJournals();
      await record(companyId, "prepayment", p.id, { status: "posted", amountCents: 0, error: null, by });
      return "posted";
    }
    // Booked another way (as income when received, Nov 22 to Dec 2026): take it out and book it into 2400.
    if (p.bigcapitalReceiptId && !p.bigcapitalIn2400) {
      await removeJournals();
      [p] = await db.select().from(prepayments).where(eq(prepayments.id, p.id));
    }
    const customerBcId = await ensureCustomer(conn, companyId, p.customerId);
    const deposit = await conn.account(DEPOSIT_CODES[p.method ?? "other"] ?? "1020");
    const held = await conn.account(PREPAYMENTS);
    const ref = `Prepayment PP-${p.number}`;
    if (!p.bigcapitalReceiptId) {
      const id = await conn.bc.createJournal({
        date: p.receivedOn!, reference: ref,
        description: `${ref}: ${p.description}${p.discountCents ? ` (covers ${dollarsText(p.coversCents)}, ${dollarsText(p.discountCents)} prepay discount)` : ""}; held in 2400 until the work is invoiced`,
        lines: [
          { accountId: deposit, debitCents: p.amountCents, note: p.methodDetail ?? p.method ?? undefined },
          { accountId: held, creditCents: p.amountCents, contactId: customerBcId, note: `Prepaid: ${p.description}` },
        ],
      });
      if (!id) throw new BigcapitalError("Bigcapital didn't return the journal's id");
      await db.update(prepayments).set({ bigcapitalReceiptId: id, bigcapitalIn2400: true, bigcapitalAsIncome: false }).where(eq(prepayments.id, p.id));
      p.bigcapitalReceiptId = id;
    }
    // One journal for everything refunded, from before each refund was kept with its own day: the refunds below take its place.
    if (p.bigcapitalRefundId) {
      await conn.bc.deleteJournal(p.bigcapitalRefundId);
      await db.update(prepayments).set({ bigcapitalRefundId: null, bigcapitalRefundCents: 0 }).where(eq(prepayments.id, p.id));
    }
    // Each refund is its own journal on the day it was refunded. Out first: one that failed, was cancelled or was
    // replaced, or one posted for another amount.
    const counts = (r: (typeof refunds)[number]) => REFUNDING.includes(r.status) && r.amountCents > 0;
    for (const r of refunds) if (r.bigcapitalJournalId && (!counts(r) || (r.bigcapitalJournalCents ?? r.amountCents) !== r.amountCents)) await dropRefund(r);
    for (const r of refunds.filter((x) => counts(x) && !x.bigcapitalJournalId)) {
      const how = r.stripeRefundId
        ? `to ${p.methodDetail ?? (p.method === "ach" ? "their bank account" : "their card")} through Stripe${r.createdById ? "" : " (made in Stripe's dashboard)"}`
        : `paid back by the office${r.reference ? `: ${r.reference}` : ""}`;
      const id = await conn.bc.createJournal({
        date: r.refundedOn, reference: `${ref} refund`, description: `${ref}: ${dollarsText(r.amountCents)} refunded ${how}`,
        lines: [
          { accountId: held, debitCents: r.amountCents, contactId: customerBcId, note: "Prepayment refunded" },
          { accountId: deposit, creditCents: r.amountCents, note: r.stripeRefundId ? "Refunded through Stripe" : "Paid back by the office" },
        ],
      });
      if (!id) throw new BigcapitalError("Bigcapital didn't return the refund journal's id");
      await db.update(prepaymentRefunds).set({ bigcapitalJournalId: id, bigcapitalJournalCents: r.amountCents }).where(eq(prepaymentRefunds.id, r.id));
    }
    await record(companyId, "prepayment", p.id, { status: "posted", externalId: p.bigcapitalReceiptId, amountCents: p.amountCents, error: null, by });
    return "posted";
  } catch (e) {
    const [now] = await db.select({ bc: prepayments.bigcapitalReceiptId }).from(prepayments).where(eq(prepayments.id, p.id));
    await record(companyId, "prepayment", p.id, { status: "failed", externalId: now?.bc ?? null, amountCents: p.amountCents, error: (e as Error).message, by });
    return "failed";
  }
}

/**
 * An invoice paid from a prepayment. The invoice is the income (in its own month); the prepayment was held in 2400.
 * Bigcapital closes the invoice with a payment into 1045 (Crewdesk Clearing), and a journal on the same day moves the
 * amount out of 2400 into 1045, so 1045 nets to zero and 2400 goes down by what was used. One closed the earlier way
 * (a credit note on income, while prepayments counted as income when received) is taken out and done again.
 */
async function syncPrepaidUse(conn: Conn, companyId: string, p: typeof invoicePayments.$inferSelect, by: string | null): Promise<"posted" | "failed" | "skipped" | "not_connected"> {
  const net = p.status === "completed" ? p.amountCents - p.refundedCents : 0;
  try {
    if (p.bigcapitalCreditNoteId) await removePrepaidUse(conn, p);
    // Voided in a later month than its date: its day stays as recorded and it is reversed on the day it was voided.
    if (p.status === "void" && p.bigcapitalJournalId) {
      const [rev] = await db.select().from(paymentRefunds).where(and(eq(paymentRefunds.paymentId, p.id), eq(paymentRefunds.reason, REVERSED_REASON), eq(paymentRefunds.status, "succeeded")));
      if (rev) {
        await reversePrepaidUse(conn, companyId, p, rev);
        await record(companyId, "payment", p.id, { status: "posted", amountCents: 0, error: null, by });
        return "posted";
      }
    }
    if (p.bigcapitalPaymentId || p.bigcapitalJournalId) {
      const [posted] = await db.select({ amountCents: accountingPostings.amountCents, status: accountingPostings.status }).from(accountingPostings)
        .where(and(eq(accountingPostings.companyId, companyId), eq(accountingPostings.kind, "payment"), eq(accountingPostings.sourceId, p.id)));
      if (net > 0 && p.bigcapitalPaymentId && p.bigcapitalJournalId && posted?.status === "posted" && posted.amountCents === net) return "posted";
      await takeOutOfBooks(conn, p);
      p.bigcapitalPaymentId = null; p.bigcapitalJournalId = null;
    }
    if (net <= 0) {
      await record(companyId, "payment", p.id, { status: "posted", amountCents: 0, error: null, by });
      return "posted";
    }
    let [inv] = await db.select().from(invoices).where(eq(invoices.id, p.invoiceId));
    if (!inv.bigcapitalInvoiceId) {
      const r = await syncInvoiceNow(companyId, inv.id, by);
      if (r === "skipped") { await record(companyId, "payment", p.id, { status: "skipped", amountCents: net, error: "Its invoice isn't sent to Bigcapital (sample customer)", by }); return "skipped"; }
      [inv] = await db.select().from(invoices).where(eq(invoices.id, p.invoiceId));
      if (!inv.bigcapitalInvoiceId) throw new BigcapitalError("Its invoice couldn't be sent to Bigcapital yet");
    }
    const [pp] = p.prepaymentId ? await db.select({ number: prepayments.number }).from(prepayments).where(eq(prepayments.id, p.prepaymentId)) : [];
    const ref = `Prepayment PP-${pp?.number ?? "?"}`;
    const customerBcId = await ensureCustomer(conn, companyId, p.customerId);
    const clearing = await conn.account(CLEARING);
    const paymentId = await conn.bc.createPayment({
      customerId: customerBcId, paymentDate: p.receivedOn, depositAccountId: clearing, referenceNo: ref,
      statement: `Invoice ${inv.number} paid from ${ref.toLowerCase()} (held in 2400 until now)`,
      entries: [{ invoiceId: Number(inv.bigcapitalInvoiceId), paymentAmount: dollars(net) }],
    });
    if (!paymentId) throw new BigcapitalError("Bigcapital didn't return the new payment's id");
    await db.update(invoicePayments).set({ bigcapitalPaymentId: paymentId }).where(eq(invoicePayments.id, p.id));
    const journalId = await conn.bc.createJournal({
      date: p.receivedOn, reference: `${ref} → invoice ${inv.number}`, description: `${ref} used on invoice ${inv.number}: out of 2400 Customer Prepayments`,
      lines: [
        { accountId: await conn.account(PREPAYMENTS), debitCents: net, contactId: customerBcId, note: `Invoice ${inv.number}` },
        { accountId: clearing, creditCents: net, note: `Invoice ${inv.number}` },
      ],
    });
    if (!journalId) throw new BigcapitalError("Bigcapital didn't return the journal's id");
    await db.update(invoicePayments).set({ bigcapitalJournalId: journalId }).where(eq(invoicePayments.id, p.id));
    await record(companyId, "payment", p.id, { status: "posted", externalId: paymentId, amountCents: net, by });
    return "posted";
  } catch (e) {
    const [now] = await db.select({ bc: invoicePayments.bigcapitalPaymentId }).from(invoicePayments).where(eq(invoicePayments.id, p.id));
    await record(companyId, "payment", p.id, { status: "failed", externalId: now?.bc ?? null, amountCents: net, error: (e as Error).message, by });
    return "failed";
  }
}

/**
 * An invoice paid from a prepayment, voided in a later month than its date. The journal that took the amount out of
 * 2400 stays on its day. The payment that closed the invoice is replaced by an entry on the same day (1045 Clearing
 * to Accounts Receivable), so that day still shows what was recorded and the invoice is open again in Bigcapital.
 * On the day it was voided, the amount goes back onto Accounts Receivable (owed again) and into 2400 (back on the
 * prepayment). Each entry is made once (its id is kept on the reversal row).
 */
async function reversePrepaidUse(conn: Conn, companyId: string, p: typeof invoicePayments.$inferSelect, rev: typeof paymentRefunds.$inferSelect) {
  const [inv] = await db.select({ number: invoices.number }).from(invoices).where(eq(invoices.id, p.invoiceId));
  const [pp] = p.prepaymentId ? await db.select({ number: prepayments.number }).from(prepayments).where(eq(prepayments.id, p.prepaymentId)) : [];
  const ref = `Prepayment PP-${pp?.number ?? "?"}`;
  const customerBcId = await ensureCustomer(conn, companyId, p.customerId);
  const receivable = await conn.receivable();
  const what = `${dollarsText(rev.amountCents)} of invoice ${inv?.number ?? ""} paid from ${ref.toLowerCase()}`.replace("  ", " ");
  if (!rev.bigcapitalJournalId) {
    const id = await conn.bc.createJournal({
      date: rev.refundedOn, reference: `${ref} → invoice ${inv?.number ?? ""} reversed`.replace("  ", " "),
      description: `Entered by mistake, reversed: ${what}. Owed again on the invoice, and back on the prepayment`,
      lines: [
        { accountId: receivable, debitCents: rev.amountCents, contactId: customerBcId, note: `Entered by mistake: owed again on invoice ${inv?.number ?? ""}`.trim() },
        { accountId: await conn.account(PREPAYMENTS), creditCents: rev.amountCents, contactId: customerBcId, note: "Entered by mistake: back on the prepayment" },
      ],
    });
    if (!id) throw new BigcapitalError("Bigcapital didn't return the journal's id");
    await db.update(paymentRefunds).set({ bigcapitalJournalId: id, bigcapitalJournalCents: rev.amountCents, bigcapitalToReceivable: true }).where(eq(paymentRefunds.id, rev.id));
  }
  if (!rev.bigcapitalInJournalId) {
    const id = await conn.bc.createJournal({
      date: p.receivedOn, reference: `${ref} → invoice ${inv?.number ?? ""}`.replace("  ", " "),
      description: `${what}, entered by mistake and reversed on ${rev.refundedOn}. With this, the day still shows what was recorded on it.`,
      lines: [
        { accountId: await conn.account(CLEARING), debitCents: rev.amountCents, note: "Recorded, later reversed" },
        { accountId: receivable, creditCents: rev.amountCents, contactId: customerBcId, note: "Recorded, later reversed" },
      ],
    });
    if (!id) throw new BigcapitalError("Bigcapital didn't return the journal's id");
    await db.update(paymentRefunds).set({ bigcapitalInJournalId: id, bigcapitalJournalCents: rev.amountCents, bigcapitalToReceivable: true }).where(eq(paymentRefunds.id, rev.id));
  }
  // The payment itself goes (the invoice is open again); the journal out of 2400 stays on its day.
  if (p.bigcapitalPaymentId) {
    await conn.bc.deletePayment(p.bigcapitalPaymentId);
    await db.update(invoicePayments).set({ bigcapitalPaymentId: null }).where(eq(invoicePayments.id, p.id));
  }
}

/** Takes a prepaid payment's credit note (booked while prepayments counted as income when received) off its invoice and out of Bigcapital. */
async function removePrepaidUse(conn: Conn, p: typeof invoicePayments.$inferSelect) {
  if (!p.bigcapitalCreditNoteId) return;
  let appId = p.bigcapitalApplicationId;
  if (!appId || appId === "unknown") {
    const [inv] = await db.select({ bc: invoices.bigcapitalInvoiceId }).from(invoices).where(eq(invoices.id, p.invoiceId));
    appId = (await conn.bc.creditNoteApplications(p.bigcapitalCreditNoteId)).find((x) => x.invoiceId === Number(inv?.bc))?.id ?? null;
  }
  if (appId) await conn.bc.deleteCreditApplication(appId);
  await db.update(invoicePayments).set({ bigcapitalApplicationId: null }).where(eq(invoicePayments.id, p.id));
  await conn.bc.deleteCreditNote(p.bigcapitalCreditNoteId);
  await db.update(invoicePayments).set({ bigcapitalCreditNoteId: null }).where(eq(invoicePayments.id, p.id));
  p.bigcapitalCreditNoteId = null; p.bigcapitalApplicationId = null;
}

/** Takes a payment out of Bigcapital (and, for a prepaid one, its journal out of 2400). */
async function takeOutOfBooks(conn: Conn, p: typeof invoicePayments.$inferSelect) {
  if (p.bigcapitalPaymentId) {
    await conn.bc.deletePayment(p.bigcapitalPaymentId);
    await db.update(invoicePayments).set({ bigcapitalPaymentId: null }).where(eq(invoicePayments.id, p.id));
  }
  if (p.bigcapitalJournalId) {
    await conn.bc.deleteJournal(p.bigcapitalJournalId);
    await db.update(invoicePayments).set({ bigcapitalJournalId: null }).where(eq(invoicePayments.id, p.id));
  }
}

const dollarsText = (cents: number) => `$${(cents / 100).toFixed(2)}`;

/* ── Credits ── */

/**
 * Makes Bigcapital match a customer credit: a credit note in 4900 Discounts and Refunds, applied to
 * the same invoices. Credit taken off an invoice is unapplied there; a void credit is removed.
 */
export function syncCredit(companyId: string, creditId: string, by: string | null = null) {
  return serialize(companyId, () => syncCreditNow(companyId, creditId, by));
}

async function syncCreditNow(companyId: string, creditId: string, by: string | null): Promise<"posted" | "failed" | "skipped" | "not_connected"> {
  const [c] = await db.select().from(customerCredits).where(and(eq(customerCredits.id, creditId), eq(customerCredits.companyId, companyId)));
  if (!c) return "skipped";
  const conn = await connection(companyId);
  if (!conn) return "not_connected";
  const [cust] = await db.select({ sample: customers.sample }).from(customers).where(eq(customers.id, c.customerId));
  if (cust?.sample && !(await isTestCompany(companyId))) {
    await record(companyId, "credit", c.id, { status: "skipped", amountCents: c.amountCents, error: "Sample customers stay out of the real books", by });
    return "skipped";
  }
  const apps = await db.select().from(creditApplications).where(eq(creditApplications.creditId, c.id)).orderBy(asc(creditApplications.createdAt));
  try {
    // Credit taken off invoices: unapply it in Bigcapital.
    for (const a of apps.filter((x) => x.removedAt && x.bigcapitalApplicationId)) {
      let appId: string | null = a.bigcapitalApplicationId;
      if (appId === "unknown" && c.bigcapitalCreditNoteId) appId = await findApplication(conn, c.bigcapitalCreditNoteId, a);
      if (appId && appId !== "unknown") await conn.bc.deleteCreditApplication(appId);
      await db.update(creditApplications).set({ bigcapitalApplicationId: null }).where(eq(creditApplications.id, a.id));
    }
    if (c.status === "void") {
      // Voided in a later month than its date: it stays in its own month, as reported, and is reversed on the day
      // it was voided. In the same month: it comes out.
      const voidDay = await companyDay(companyId, c.voidedAt ?? new Date());
      if (c.bigcapitalCreditNoteId && (c.bigcapitalVoid || voidDay.slice(0, 7) > c.issuedOn.slice(0, 7))) {
        const invoiceId = await reverseCreditInBooks(conn, companyId, c, voidDay);
        await record(companyId, "credit", c.id, { status: "posted", externalId: invoiceId ?? c.bigcapitalCreditNoteId, amountCents: 0, error: null, by });
        return "posted";
      }
      if (c.bigcapitalCreditNoteId) {
        await conn.bc.deleteCreditNote(c.bigcapitalCreditNoteId);
        await db.update(customerCredits).set({ bigcapitalCreditNoteId: null }).where(eq(customerCredits.id, c.id));
      }
      await record(companyId, "credit", c.id, { status: "posted", amountCents: 0, error: null, by });
      return "posted";
    }
    let noteId = c.bigcapitalCreditNoteId;
    if (!noteId) {
      const customerBcId = await ensureCustomer(conn, companyId, c.customerId);
      const itemId = await ensureItem(conn, companyId, null, "4950");
      noteId = await conn.bc.createCreditNote({
        customerId: customerBcId, creditNoteDate: c.issuedOn, creditNoteNumber: `CR-${c.number}`, referenceNo: `Crewdesk credit CR-${c.number}`, note: c.description,
        entries: [{ index: 1, itemId, rate: dollars(c.amountCents), quantity: 1, description: c.description, sellAccountId: await conn.account("4900") }],
      });
      if (!noteId) throw new BigcapitalError("Bigcapital didn't return the new credit note's id");
      await db.update(customerCredits).set({ bigcapitalCreditNoteId: noteId }).where(eq(customerCredits.id, c.id));
    }
    // Credit used on invoices: apply it in Bigcapital (each invoice goes there first if it isn't yet).
    for (const a of apps.filter((x) => !x.removedAt && !x.bigcapitalApplicationId)) {
      let [inv] = await db.select().from(invoices).where(eq(invoices.id, a.invoiceId));
      if (!inv.bigcapitalInvoiceId) {
        await syncInvoiceNow(companyId, inv.id, by);
        [inv] = await db.select().from(invoices).where(eq(invoices.id, a.invoiceId));
        if (!inv.bigcapitalInvoiceId) throw new BigcapitalError(`Invoice ${inv.number} couldn't be sent to Bigcapital yet`);
      }
      const before = new Set((await conn.bc.creditNoteApplications(noteId)).map((x) => x.id));
      await conn.bc.applyCreditNote(noteId, [{ invoiceId: Number(inv.bigcapitalInvoiceId), amount: dollars(a.amountCents) }]);
      const made = (await conn.bc.creditNoteApplications(noteId)).find((x) => !before.has(x.id) && x.invoiceId === Number(inv.bigcapitalInvoiceId));
      // If Bigcapital doesn't say which it was, it's found by invoice and amount when it needs removing.
      await db.update(creditApplications).set({ bigcapitalApplicationId: made?.id ?? "unknown" }).where(eq(creditApplications.id, a.id));
    }
    await record(companyId, "credit", c.id, { status: "posted", externalId: noteId, amountCents: c.amountCents, error: null, by });
    return "posted";
  } catch (e) {
    await record(companyId, "credit", c.id, { status: "failed", externalId: c.bigcapitalCreditNoteId, amountCents: c.amountCents, error: (e as Error).message, by });
    return "failed";
  }
}

/**
 * A credit voided in a later month than its date. Its credit note stays where it is (that month was reported with
 * it). On the day it was voided, an invoice for the same amount on the same account (4900) puts the amount back as
 * owed, and the credit note is applied to that invoice so neither is left open: the mirror of how a later-month
 * void of an invoice is done. Each step is made once (its id is kept on the credit). Returns the invoice's id.
 */
async function reverseCreditInBooks(conn: Conn, companyId: string, c: typeof customerCredits.$inferSelect, voidDay: string) {
  const done = { ...(c.bigcapitalVoid ?? {}) };
  const save = async () => { await db.update(customerCredits).set({ bigcapitalVoid: { ...done } }).where(eq(customerCredits.id, c.id)); };
  const noteId = c.bigcapitalCreditNoteId!;
  if (!done.invoiceId) {
    const customerBcId = await ensureCustomer(conn, companyId, c.customerId);
    const itemId = await ensureItem(conn, companyId, null, "4950");
    const why = `Credit CR-${c.number} cancelled on ${voidDay}${c.voidReason ? ` (${c.voidReason})` : ""}; it stays in ${c.issuedOn.slice(0, 7)} as reported`;
    const id = await conn.bc.createInvoice({
      customerId: customerBcId, invoiceDate: voidDay, dueDate: voidDay, invoiceNo: `VOID-CR-${c.number}`, referenceNo: `Credit CR-${c.number}`, delivered: true, invoiceMessage: why,
      entries: [{ index: 1, itemId, rate: dollars(c.amountCents), quantity: 1, description: `Credit CR-${c.number} cancelled`, sellAccountId: await conn.account("4900") }],
    });
    if (!id) throw new BigcapitalError("Bigcapital didn't return the invoice's id");
    done.invoiceId = id;
    await save();
  }
  if (!done.applicationId) {
    const bcInvoiceId = Number(done.invoiceId);
    const before = new Set((await conn.bc.creditNoteApplications(noteId)).map((x) => x.id));
    await conn.bc.applyCreditNote(noteId, [{ invoiceId: bcInvoiceId, amount: dollars(c.amountCents) }]);
    done.applicationId = (await conn.bc.creditNoteApplications(noteId)).find((x) => !before.has(x.id) && x.invoiceId === bcInvoiceId)?.id ?? "unknown";
    await save();
  }
  return done.invoiceId ?? null;
}

async function findApplication(conn: Conn, noteId: string, a: typeof creditApplications.$inferSelect) {
  const [inv] = await db.select({ bc: invoices.bigcapitalInvoiceId }).from(invoices).where(eq(invoices.id, a.invoiceId));
  const hit = (await conn.bc.creditNoteApplications(noteId)).find((x) => x.invoiceId === Number(inv?.bc) && Math.round(x.amount * 100) === a.amountCents);
  return hit?.id ?? null;
}

/** An invoice and its payments, now (the "Send to Bigcapital" button). */
export async function syncInvoiceAndPayments(companyId: string, invoiceId: string, by: string | null) {
  const result = await syncInvoice(companyId, invoiceId, by);
  const pays = await db.select({ id: invoicePayments.id }).from(invoicePayments).where(eq(invoicePayments.invoiceId, invoiceId));
  for (const p of pays) await syncPayment(companyId, p.id, by);
  return result;
}

/**
 * Scheduled retry (every few minutes): failed syncs, plus sent invoices and payments that never
 * reached Bigcapital (e.g. made while it was disconnected). A few per company per run.
 */
/**
 * History brought in by an import (Service Autopilot): its invoices, the payments and credits that came with them.
 * It is in Crewdesk for the customer's record; the books already have those years, so the scheduled retry never
 * sends it. (An import writes numbered, sent invoices with no posting, which is exactly what "never reached
 * Bigcapital" looks like.) A payment counts as imported when its batch came in with the import; a payment taken in
 * Crewdesk on an old invoice is new money and goes to the books as usual.
 */
export const IMPORTED_INVOICE = sql`exists (select 1 from import_links il where il.local_id = ${invoices.id} and il.kind = 'invoice')`;
export const IMPORTED_PAYMENT = sql`exists (select 1 from import_links il where il.local_id = ${invoicePayments.batchId} and il.kind = 'payment')`;
export const IMPORTED_CREDIT = sql`(exists (select 1 from import_links il where il.local_id = ${customerCredits.id} and il.kind in ('credit', 'unapplied'))
  or ${customerCredits.note} ilike '%Service Autopilot%')`;
/** The same, for a posting that failed: its source is an imported invoice, payment or credit. */
const IMPORTED_POSTING = sql`(exists (select 1 from import_links il where il.local_id = ${accountingPostings.sourceId} and il.kind in ('invoice', 'credit', 'unapplied'))
  or exists (select 1 from invoice_payments ip join import_links il on il.local_id = ip.batch_id and il.kind = 'payment' where ip.id = ${accountingPostings.sourceId})
  or exists (select 1 from customer_credits cc where cc.id = ${accountingPostings.sourceId} and cc.note ilike '%Service Autopilot%'))`;

export async function retryBillingSyncs(limit = 25) {
  const stale = new Date(Date.now() - 2 * 60_000);
  const failed = await db.select({ companyId: accountingPostings.companyId, kind: accountingPostings.kind, sourceId: accountingPostings.sourceId }).from(accountingPostings)
    .where(and(inArray(accountingPostings.kind, ["invoice", "payment", "credit", "prepayment"]), eq(accountingPostings.status, "failed"), lt(accountingPostings.updatedAt, stale), sql`not ${IMPORTED_POSTING}`)).limit(limit);
  const neverSent = await db.select({ companyId: invoices.companyId, id: invoices.id }).from(invoices)
    .where(and(isNotNull(invoices.number), isNull(invoices.bigcapitalInvoiceId), sql`${invoices.status} <> 'void'`, lt(invoices.updatedAt, stale),
      sql`not exists (select 1 from accounting_postings ap where ap.source_id = ${invoices.id} and ap.kind = 'invoice')`, sql`not ${IMPORTED_INVOICE}`)).limit(limit);
  const unpaidPayments = await db.select({ companyId: invoicePayments.companyId, id: invoicePayments.id }).from(invoicePayments)
    .where(and(eq(invoicePayments.status, "completed"), isNull(invoicePayments.bigcapitalPaymentId), lt(invoicePayments.createdAt, stale),
      sql`not exists (select 1 from accounting_postings ap where ap.source_id = ${invoicePayments.id} and ap.kind = 'payment')`, sql`not ${IMPORTED_PAYMENT}`)).limit(limit);
  const unsentCredits = await db.select({ companyId: customerCredits.companyId, id: customerCredits.id }).from(customerCredits)
    .where(and(eq(customerCredits.status, "open"), isNull(customerCredits.bigcapitalCreditNoteId), lt(customerCredits.createdAt, stale),
      sql`not exists (select 1 from accounting_postings ap where ap.source_id = ${customerCredits.id} and ap.kind = 'credit')`, sql`not ${IMPORTED_CREDIT}`)).limit(limit);
  let tried = 0;
  const unsentPrepayments = await db.select({ companyId: prepayments.companyId, id: prepayments.id }).from(prepayments)
    .where(and(inArray(prepayments.status, ["open", "closed"]), isNull(prepayments.bigcapitalReceiptId), lt(prepayments.createdAt, stale),
      sql`not exists (select 1 from accounting_postings ap where ap.source_id = ${prepayments.id} and ap.kind = 'prepayment')`)).limit(limit);
  const sync = { invoice: syncInvoice, credit: syncCredit, prepayment: syncPrepayment, payment: syncPayment } as Record<string, (c: string, id: string) => Promise<unknown>>;
  for (const f of failed) { tried++; await (sync[f.kind] ?? syncPayment)(f.companyId, f.sourceId); }
  for (const p of unsentPrepayments) { tried++; await syncPrepayment(p.companyId, p.id); }
  // Booked while prepayments counted as income when received: redo them into 2400 (the money in, its refunds, and
  // each invoice it paid).
  const oldPrepayments = await db.select({ companyId: prepayments.companyId, id: prepayments.id }).from(prepayments)
    .where(and(isNotNull(prepayments.bigcapitalReceiptId), eq(prepayments.bigcapitalIn2400, false))).limit(limit);
  const oldUses = await db.select({ companyId: invoicePayments.companyId, id: invoicePayments.id }).from(invoicePayments)
    .where(and(eq(invoicePayments.method, "prepaid"), isNotNull(invoicePayments.bigcapitalCreditNoteId))).limit(limit);
  // Refunds made before each had its own entries in the books (or whose entries didn't go), ones posted through
  // income (before refunds went through Accounts Receivable), and ones posted that failed or changed since: put right now.
  const counting = and(inArray(paymentRefunds.status, REFUNDING), eq(invoicePayments.status, "completed"));
  const refundsToPost = await db.selectDistinct({ companyId: paymentRefunds.companyId, id: paymentRefunds.paymentId }).from(paymentRefunds)
    .innerJoin(invoicePayments, eq(invoicePayments.id, paymentRefunds.paymentId)).innerJoin(customers, eq(customers.id, invoicePayments.customerId))
    .where(and(eq(customers.sample, false), lt(paymentRefunds.createdAt, stale), or(
      and(counting, or(isNull(paymentRefunds.bigcapitalJournalId), isNull(paymentRefunds.bigcapitalInJournalId), eq(paymentRefunds.bigcapitalToReceivable, false),
        sql`${paymentRefunds.bigcapitalJournalCents} is not null and ${paymentRefunds.bigcapitalJournalCents} <> ${paymentRefunds.amountCents}`)),
      and(sql`not (${counting})`, or(isNotNull(paymentRefunds.bigcapitalJournalId), isNotNull(paymentRefunds.bigcapitalInJournalId))),
    ))).limit(limit);
  for (const r of refundsToPost) { tried++; await syncPayment(r.companyId, r.id); }
  // The same for prepayments' refunds.
  const ppCounting = and(inArray(prepaymentRefunds.status, REFUNDING), sql`${prepaymentRefunds.amountCents} > 0`);
  const ppRefundsToPost = await db.selectDistinct({ companyId: prepaymentRefunds.companyId, id: prepaymentRefunds.prepaymentId }).from(prepaymentRefunds)
    .innerJoin(prepayments, eq(prepayments.id, prepaymentRefunds.prepaymentId)).innerJoin(customers, eq(customers.id, prepayments.customerId))
    .where(and(eq(customers.sample, false), lt(prepaymentRefunds.createdAt, stale), inArray(prepayments.status, ["open", "closed"]), or(
      and(ppCounting, or(isNull(prepaymentRefunds.bigcapitalJournalId),
        sql`${prepaymentRefunds.bigcapitalJournalCents} is not null and ${prepaymentRefunds.bigcapitalJournalCents} <> ${prepaymentRefunds.amountCents}`)),
      and(sql`not (${ppCounting})`, isNotNull(prepaymentRefunds.bigcapitalJournalId)),
    ))).limit(limit);
  for (const p of ppRefundsToPost) { tried++; await syncPrepayment(p.companyId, p.id); }
  for (const p of oldPrepayments) { tried++; await syncPrepayment(p.companyId, p.id); }
  for (const p of oldUses) { tried++; await syncPayment(p.companyId, p.id); }
  for (const c of unsentCredits) { tried++; await syncCredit(c.companyId, c.id); }
  for (const i of neverSent) { tried++; await syncInvoice(i.companyId, i.id); }
  for (const p of unpaidPayments) { tried++; await syncPayment(p.companyId, p.id); }
  return { tried };
}

/** The sync state of an invoice and its payments, for the invoice page. */
export async function syncStatus(companyId: string, invoiceId: string, paymentIds: string[]) {
  const ids = [invoiceId, ...paymentIds];
  const rows = await db.select().from(accountingPostings).where(and(eq(accountingPostings.companyId, companyId), inArray(accountingPostings.sourceId, ids), inArray(accountingPostings.kind, ["invoice", "payment"])));
  const of = (kind: string, id: string) => rows.find((r) => r.kind === kind && r.sourceId === id) ?? null;
  const cfg = await accountingConfig(companyId);
  return {
    connected: !!(cfg.settings.enabled && cfg.settings.baseUrl && cfg.key),
    invoice: of("invoice", invoiceId) && { status: of("invoice", invoiceId)!.status, error: of("invoice", invoiceId)!.error, at: of("invoice", invoiceId)!.updatedAt },
    payments: Object.fromEntries(paymentIds.map((id) => [id, of("payment", id) && { status: of("payment", id)!.status, error: of("payment", id)!.error }])),
  };
}
