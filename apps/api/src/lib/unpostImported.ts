/**
 * Takes back out of Bigcapital what the scheduled retry sent from an import (Service Autopilot history) before it
 * learned to leave imports alone: the imported invoices, their payments and credits that carry a Bigcapital id.
 * Only what Crewdesk itself recorded as sent is touched, in the order the books need (payments and credit
 * applications before the credits and invoices they sit on). An imported invoice that also has a payment taken in
 * Crewdesk (new money, sent on purpose) is left in the books and listed. Each thing removed has its Bigcapital id
 * cleared and is marked "kept out of the books", so it is never sent again. Without `confirm` nothing is changed.
 */
import { and, eq, inArray, isNotNull, or, sql } from "drizzle-orm";
import { db } from "../db";
import { accountingPostings, creditApplications, customerCredits, invoicePayments, invoices } from "../db/schema";
import { clientFor } from "./accounting";
import { IMPORTED_CREDIT, IMPORTED_INVOICE, IMPORTED_PAYMENT } from "./billingSync";

const WHY = "Imported history: kept out of the books";
const usd = (cents: number) => `$${(cents / 100).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
/** Already gone from Bigcapital counts as removed. */
async function gone(fn: () => Promise<unknown>) {
  try { await fn(); } catch (e) { if ((e as { status?: number }).status !== 404 && !/\b404\b|not[ _-]?found|doesn.?t exist|no longer exists/i.test((e as Error).message)) throw e; }
}

export async function unpostImported(companyId: string, o: { confirm?: boolean; limit?: number; log?: (line: string) => void } = {}) {
  const log = o.log ?? (() => {});
  const pays = await db.select().from(invoicePayments).where(and(eq(invoicePayments.companyId, companyId), IMPORTED_PAYMENT,
    or(isNotNull(invoicePayments.bigcapitalPaymentId), isNotNull(invoicePayments.bigcapitalJournalId), isNotNull(invoicePayments.bigcapitalCreditNoteId), isNotNull(invoicePayments.bigcapitalApplicationId))));
  const credits = await db.select().from(customerCredits).where(and(eq(customerCredits.companyId, companyId), IMPORTED_CREDIT));
  const creditIds = credits.map((c) => c.id);
  const invs = await db.select().from(invoices).where(and(eq(invoices.companyId, companyId), IMPORTED_INVOICE, isNotNull(invoices.bigcapitalInvoiceId)));
  const invIds = invs.map((i) => i.id);
  const apps = creditIds.length || invIds.length ? await db.select().from(creditApplications).where(and(eq(creditApplications.companyId, companyId), isNotNull(creditApplications.bigcapitalApplicationId),
    or(creditIds.length ? inArray(creditApplications.creditId, creditIds) : sql`false`, invIds.length ? inArray(creditApplications.invoiceId, invIds) : sql`false`))) : [];
  const postedCredits = credits.filter((c) => c.bigcapitalCreditNoteId);
  // Money taken in Crewdesk on an old invoice was sent on purpose, with its invoice: both stay.
  const importedPayIds = new Set(pays.map((p) => p.id));
  const others = invIds.length ? await db.select({ id: invoicePayments.id, invoiceId: invoicePayments.invoiceId }).from(invoicePayments)
    .where(and(inArray(invoicePayments.invoiceId, invIds), or(isNotNull(invoicePayments.bigcapitalPaymentId), isNotNull(invoicePayments.bigcapitalJournalId)))) : [];
  const keepInv = new Set(others.filter((p) => !importedPayIds.has(p.id)).map((p) => p.invoiceId));
  const kept = invs.filter((i) => keepInv.has(i.id));
  const goInvs = invs.filter((i) => !keepInv.has(i.id));
  // A kept invoice keeps the imported payments and credit on it too, or it would read as unpaid in the books.
  const goPays = pays.filter((p) => !keepInv.has(p.invoiceId));
  const goApps = apps.filter((a) => !keepInv.has(a.invoiceId));
  const dates = goInvs.map((i) => i.issueDate).sort();
  const report = {
    invoices: goInvs.length, invoiceCents: goInvs.reduce((s, i) => s + i.totalCents, 0), from: dates[0] ?? null, to: dates[dates.length - 1] ?? null,
    payments: goPays.length, paymentCents: goPays.reduce((s, p) => s + p.amountCents, 0),
    credits: postedCredits.length, creditApplications: goApps.length,
    kept: kept.map((i) => ({ number: i.number, issueDate: i.issueDate, totalCents: i.totalCents })),
    removed: { invoices: 0, payments: 0, credits: 0, creditApplications: 0 }, failed: [] as string[], left: 0,
  };
  log(`In Bigcapital from the import: ${report.invoices} invoices (${usd(report.invoiceCents)}, dated ${report.from ?? "-"} to ${report.to ?? "-"}), ${report.payments} payments (${usd(report.paymentCents)}), ${report.credits} credits, ${report.creditApplications} credit applications.`);
  if (kept.length) log(`Left in the books (a payment was taken on them in Crewdesk): ${kept.length} invoices: ${kept.slice(0, 20).map((i) => i.number ?? "no number").join(", ")}${kept.length > 20 ? ", ..." : ""}`);
  if (!o.confirm) { log("Preview only: nothing was changed. Add --confirm to remove them from Bigcapital."); return report; }
  const { bc } = await clientFor(companyId);
  let budget = o.limit ?? Infinity; let done = 0;
  const mark = async (kind: string, sourceId: string, amountCents: number) => {
    await db.delete(accountingPostings).where(and(eq(accountingPostings.kind, kind), eq(accountingPostings.sourceId, sourceId)));
    await db.insert(accountingPostings).values({ companyId, kind, sourceId, status: "skipped", amountCents, error: WHY });
  };
  const step = async (what: string, fn: () => Promise<void>) => {
    if (budget <= 0) { report.left++; return false; }
    budget--;
    try { await fn(); if (++done % 100 === 0) log(`  ${done} removed so far...`); return true; }
    catch (e) { report.failed.push(`${what}: ${(e as Error).message}`.slice(0, 200)); return false; }
  };
  for (const p of goPays) {
    if (await step(`payment of ${usd(p.amountCents)} on ${p.receivedOn}`, async () => {
      if (p.bigcapitalApplicationId) await gone(() => bc.deleteCreditApplication(p.bigcapitalApplicationId!));
      if (p.bigcapitalCreditNoteId) await gone(() => bc.deleteCreditNote(p.bigcapitalCreditNoteId!));
      if (p.bigcapitalJournalId) await gone(() => bc.deleteJournal(p.bigcapitalJournalId!));
      if (p.bigcapitalPaymentId) await gone(() => bc.deletePayment(p.bigcapitalPaymentId!));
      await db.update(invoicePayments).set({ bigcapitalPaymentId: null, bigcapitalJournalId: null, bigcapitalCreditNoteId: null, bigcapitalApplicationId: null }).where(eq(invoicePayments.id, p.id));
      await mark("payment", p.id, p.amountCents);
    })) report.removed.payments++;
  }
  for (const a of goApps) {
    if (await step(`credit applied ${a.appliedOn}`, async () => {
      await gone(() => bc.deleteCreditApplication(a.bigcapitalApplicationId!));
      await db.update(creditApplications).set({ bigcapitalApplicationId: null }).where(eq(creditApplications.id, a.id));
    })) report.removed.creditApplications++;
  }
  // A credit still applied to an invoice that stays in the books stays too.
  const stillApplied = new Set(apps.filter((a) => keepInv.has(a.invoiceId)).map((a) => a.creditId));
  for (const c of postedCredits.filter((c) => !stillApplied.has(c.id))) {
    if (await step(`credit ${c.number}`, async () => {
      await gone(() => bc.deleteCreditNote(c.bigcapitalCreditNoteId!));
      await db.update(customerCredits).set({ bigcapitalCreditNoteId: null }).where(eq(customerCredits.id, c.id));
      await mark("credit", c.id, c.amountCents);
    })) report.removed.credits++;
  }
  for (const i of goInvs) {
    if (await step(`invoice ${i.number ?? ""} of ${i.issueDate}`, async () => {
      await gone(() => bc.deleteInvoice(i.bigcapitalInvoiceId!));
      await db.update(invoices).set({ bigcapitalInvoiceId: null }).where(eq(invoices.id, i.id));
      await mark("invoice", i.id, i.totalCents);
    })) report.removed.invoices++;
  }
  log(`Removed from Bigcapital: ${report.removed.invoices} invoices, ${report.removed.payments} payments, ${report.removed.credits} credits, ${report.removed.creditApplications} credit applications.`);
  if (report.left) log(`${report.left} more to go (the --limit was reached): run it again.`);
  if (report.failed.length) { log(`${report.failed.length} could not be removed (run it again; if they stay, send these lines):`); report.failed.slice(0, 15).forEach((f) => log(`  ${f}`)); }
  return report;
}
