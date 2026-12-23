/**
 * The owner deleting money typed in by mistake: an invoice, or a cash, check or other payment recorded by hand.
 *
 * The books come first, by the rules they already keep:
 *  - An invoice is voided. Dated this month, it comes out of the books; dated in an earlier month, it stays in its
 *    month as reported and is reversed on the day it was deleted (the VOID- credit note, see billingSync).
 *  - A payment is voided (the same void the Void button does). Dated this month, it comes out of the books; dated
 *    in an earlier month (and in the books), it stays on its day and is reversed on the day it was voided with
 *    dated entries, the way a refund is entered, worded as a mistake.
 * Only once the books have taken that does the record go to the recycle bin. If the books can't be reached, the
 * record stays (voided or reversed in Crewdesk) and Delete can be pressed again later.
 *
 * Put back from the bin, a record returns as it was deleted: a voided invoice, a voided payment. The books aren't
 * touched again; one that was wanted after all is entered again.
 *
 * Card and bank payments moved real money: they are refunded, never deleted.
 */
import { and, eq, inArray } from "drizzle-orm";
import { customerName, formatMoney } from "@crewdesk/shared";
import { db } from "../db";
import { accountingPostings, customerCredits, customers, invoicePayments, invoices, paymentRefunds, prepayments } from "../db/schema";
import { REVERSED_REASON, syncCredit, syncInvoice, syncPayment, syncPrepayment } from "./billingSync";
import { removeInvoiceCredits, voidCredit } from "./credits";
import { HttpError, notFound } from "./errors";
import { refreshInvoice } from "./invoices";
import { companyToday } from "./payRates";
import { returnToPrepayment } from "./prepayments";
import { BinEntry, binDay } from "./recycleBin";

type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];

/**
 * Voids a payment recorded by hand (cash, check, other, or paid from a prepayment): the Void button and the owner's
 * Delete both come through here. The invoice goes back to owing it. For the books, one dated in an earlier month
 * that is already there gets a reversal row, dated today: the sync then leaves the payment's own day as it was
 * recorded and takes the money back out today, instead of removing it from the earlier month.
 */
export async function voidPaymentIn(tx: Tx, companyId: string, invoiceId: string, paymentId: string, byId: string) {
  const [p] = await tx.select().from(invoicePayments).where(and(eq(invoicePayments.id, paymentId), eq(invoicePayments.invoiceId, invoiceId), eq(invoicePayments.companyId, companyId))).for("update");
  if (!p) throw new HttpError(404, "Payment not found");
  if (p.status === "void") throw new HttpError(400, "That payment is already void");
  if (p.method === "card" || p.method === "ach") throw new HttpError(400, "Card and bank payments are refunded, not voided");
  if (p.refundedCents > 0) throw new HttpError(400, "Part of this payment was refunded, so it can't be voided. Refund the rest instead");
  const today = await companyToday(companyId);
  // In the books (one paid from a prepayment has both its payment and its journal out of 2400 there) from an earlier month.
  const inBooks = p.method === "prepaid" ? !!(p.bigcapitalPaymentId && p.bigcapitalJournalId) : !!p.bigcapitalPaymentId;
  const reversed = p.status === "completed" && inBooks && p.receivedOn.slice(0, 7) < today.slice(0, 7);
  await tx.update(invoicePayments).set({ status: "void", voidedAt: new Date() }).where(eq(invoicePayments.id, p.id));
  if (reversed) {
    await tx.insert(paymentRefunds).values({
      companyId, paymentId: p.id, invoiceId: p.invoiceId, stripeRefundId: null, amountCents: p.amountCents, status: "succeeded", reason: REVERSED_REASON,
      note: "Voided in a later month than its date: reversed in the books on this day (no money moved)", createdById: byId, refundedOn: today,
    });
  }
  // Paid from a prepayment: the money (and its discount on this invoice) goes back to the prepayment.
  const credits = p.method === "prepaid" ? await returnToPrepayment(tx, companyId, p) : [];
  const invoice = await refreshInvoice(tx, p.invoiceId);
  return { invoice, paymentId: p.id, credits, reversed, today };
}

/** The books said no (or couldn't be reached): what they said, for the owner. Nothing is deleted. */
async function booksMustHaveTaken(companyId: string, kind: "invoice" | "payment" | "credit" | "prepayment", sourceIds: string[], what: string) {
  if (!sourceIds.length) return;
  const failed = await db.select({ error: accountingPostings.error }).from(accountingPostings)
    .where(and(eq(accountingPostings.companyId, companyId), eq(accountingPostings.kind, kind), inArray(accountingPostings.sourceId, sourceIds), eq(accountingPostings.status, "failed")));
  if (failed.length) throw new HttpError(409, `The books (Bigcapital) haven't taken this yet, so ${what} wasn't deleted: ${failed[0].error ?? "no reason given"}. It will be tried again by itself; press Delete again once it has gone through.`);
}

const nameOf = async (customerId: string) => {
  const [c] = await db.select({ kind: customers.kind, firstName: customers.firstName, lastName: customers.lastName, companyName: customers.companyName }).from(customers).where(eq(customers.id, customerId));
  return c ? customerName(c) : "Customer";
};

/** A draft: never sent, never in the books. Straight to the bin. */
export async function deleteDraftInvoice(companyId: string, inv: typeof invoices.$inferSelect, byId: string) {
  await db.transaction(async (tx) => {
    const entry = new BinEntry(tx, { companyId, byId, kind: "invoice", label: `Draft invoice: ${await nameOf(inv.customerId)}`, detail: `${formatMoney(inv.totalCents)} · never sent` });
    await entry.take("invoices", [inv.id]);
    await entry.save();
  });
  return { ok: true };
}

/** A sent (or already voided) invoice, deleted by the owner. */
export async function deleteInvoiceToBin(companyId: string, invoiceId: string, byId: string) {
  let [inv] = await db.select().from(invoices).where(and(eq(invoices.id, invoiceId), eq(invoices.companyId, companyId)));
  if (!inv) notFound("Invoice");
  if (inv.status === "draft") return deleteDraftInvoice(companyId, inv, byId);
  const wasVoid = inv.status === "void";
  const wasInBooks = !!inv.bigcapitalInvoiceId;
  if (!wasVoid) {
    if (inv.paidCents > 0) throw new HttpError(400, "This invoice has payments on it. Delete, void or refund its payments first");
    // Voided as the Void button does it: any credit on it goes back on the customer's account.
    const credits = await db.transaction(async (tx) => {
      const back = await removeInvoiceCredits(tx, inv.id);
      await tx.update(invoices).set({ status: "void", voidedAt: new Date(), voidReason: "Entered by mistake (deleted)", needsMailing: false, updatedAt: new Date() }).where(eq(invoices.id, inv.id));
      return back;
    });
    for (const creditId of credits) await syncCredit(companyId, creditId, byId);
    [inv] = await db.select().from(invoices).where(eq(invoices.id, inv.id));
  }
  // The books, now (the invoice only: its payments were settled when they were voided or refunded).
  if (inv.number != null) await syncInvoice(companyId, inv.id, byId);
  const pays = await db.select({ id: invoicePayments.id }).from(invoicePayments).where(eq(invoicePayments.invoiceId, inv.id));
  await booksMustHaveTaken(companyId, "invoice", [inv.id], "the invoice");
  await booksMustHaveTaken(companyId, "payment", pays.map((p) => p.id), "the invoice");
  const [after] = await db.select().from(invoices).where(eq(invoices.id, inv.id));
  const books = after.bigcapitalVoid ? (wasVoid ? "reversed in the books" : `reversed in the books on ${binDay(await companyToday(companyId))}`)
    : wasInBooks ? "out of the books" : wasVoid ? "nothing more for the books" : "not in the books";
  await db.transaction(async (tx) => {
    const entry = new BinEntry(tx, { companyId, byId, kind: "invoice", label: `Invoice #${after.number}: ${await nameOf(after.customerId)}`, detail: `${formatMoney(after.totalCents)} · dated ${binDay(after.issueDate)} · ${wasVoid ? "already void" : "voided"}, ${books}` });
    await entry.take("invoices", [after.id]);
    await entry.save();
  });
  return { ok: true, books };
}

/** A payment recorded by hand, deleted by the owner. */
export async function deletePaymentToBin(companyId: string, invoiceId: string, paymentId: string, byId: string) {
  const [p] = await db.select().from(invoicePayments).where(and(eq(invoicePayments.id, paymentId), eq(invoicePayments.invoiceId, invoiceId), eq(invoicePayments.companyId, companyId)));
  if (!p) notFound("Payment");
  if (p.method === "card" || p.method === "ach" || p.stripePaymentId) throw new HttpError(400, "Card and bank payments moved real money: they are refunded, not deleted");
  if (p.status === "pending") throw new HttpError(400, "This payment is still clearing");
  const today = await companyToday(companyId);
  const [inv] = await db.select({ number: invoices.number, customerId: invoices.customerId }).from(invoices).where(eq(invoices.id, p.invoiceId));
  const left = p.status === "completed" ? p.amountCents - p.refundedCents : 0;
  const earlier = p.receivedOn.slice(0, 7) < today.slice(0, 7);
  let books = "not in the books";
  let credits: string[] = [];
  if (left > 0) {
    const inBooks = !!(p.bigcapitalPaymentId || p.bigcapitalJournalId);
    if (p.refundedCents > 0) throw new HttpError(400, "Part of this payment was paid back. Refund the rest; then its record can be deleted");
    const done = await db.transaction((tx) => voidPaymentIn(tx, companyId, invoiceId, p.id, byId));
    credits = done.credits;
    books = done.reversed ? `reversed in the books on ${binDay(today)}` : inBooks ? "out of the books" : "not in the books";
  }
  else if (p.status === "void") {
    // Voided before (by the Void button, or a Delete the books hadn't taken yet): say what the books did with it.
    const [row] = await db.select({ id: paymentRefunds.id }).from(paymentRefunds).where(and(eq(paymentRefunds.paymentId, p.id), eq(paymentRefunds.reason, REVERSED_REASON)));
    books = row ? "reversed in the books" : "nothing more for the books";
  }
  // The books, now.
  await syncPayment(companyId, p.id, byId);
  for (const creditId of credits) await syncCredit(companyId, creditId, byId);
  await booksMustHaveTaken(companyId, "payment", [p.id], "the payment");
  const how = p.method === "check" ? `check${p.reference ? ` ${p.reference}` : ""}` : p.method === "prepaid" ? "prepaid" : p.method;
  await db.transaction(async (tx) => {
    const entry = new BinEntry(tx, {
      companyId, byId, kind: "payment", label: `Payment: ${formatMoney(p.amountCents)} ${how} on invoice #${inv?.number ?? ""}, ${await nameOf(p.customerId)}`,
      detail: `Received ${binDay(p.receivedOn)} · ${left > 0 ? `voided, ${books}` : p.status === "void" ? `already void, ${books}` : "already paid back in full"}`,
    });
    await entry.take("invoice_payments", [p.id]);
    await entry.save();
  });
  return { ok: true, books };
}

/**
 * Voids a prepayment: a pay link nobody used, or a cash or check prepayment entered by mistake (nothing used from
 * it). The Void button and the owner's Delete both come through here. For the books, see syncPrepayment: voided in
 * the month it was received, its journal comes out; in a later month, it stays on its day and is reversed that day.
 */
export async function voidPrepaymentIn(tx: Tx, companyId: string, prepaymentId: string, reason: string) {
  const [p] = await tx.select().from(prepayments).where(and(eq(prepayments.id, prepaymentId), eq(prepayments.companyId, companyId))).for("update");
  if (!p) throw new HttpError(404, "Prepayment not found");
  if (p.status === "void") throw new HttpError(400, "It's already void");
  if (p.status === "pending") throw new HttpError(400, "A bank payment for it is on its way; wait for it to clear, then refund it");
  if (p.appliedCents > 0 || p.appliedDiscountCents > 0) throw new HttpError(400, "It has paid invoices. Void those payments first, or refund what's left");
  if ((p.method === "card" || p.method === "ach") && p.status !== "requested") throw new HttpError(400, "It was paid online; refund it instead");
  const [u] = await tx.update(prepayments).set({ status: "void", voidedAt: new Date(), voidReason: reason, payTokenExpiresAt: new Date() }).where(eq(prepayments.id, p.id)).returning();
  return u;
}

/** A prepayment typed in by mistake, deleted by the owner. */
export async function deletePrepaymentToBin(companyId: string, prepaymentId: string, byId: string) {
  const [p] = await db.select().from(prepayments).where(and(eq(prepayments.id, prepaymentId), eq(prepayments.companyId, companyId)));
  if (!p) notFound("Prepayment");
  // Payments it made on invoices (voided or not) still point at it: those records go first.
  const used = await db.select({ id: invoicePayments.id }).from(invoicePayments).where(eq(invoicePayments.prepaymentId, p.id));
  if (used.length) throw new HttpError(400, `It paid ${used.length === 1 ? "an invoice" : `${used.length} invoices`}. Delete ${used.length === 1 ? "that payment" : "those payments"} on the invoice${used.length === 1 ? "" : "s"} first; then this can be deleted`);
  if ((p.method === "card" || p.method === "ach" || p.stripePaymentId) && p.status !== "requested") throw new HttpError(400, "Card and bank prepayments moved real money: they are refunded, not deleted");
  if (p.status === "pending") throw new HttpError(400, "A bank payment for it is still clearing");
  const wasVoid = p.status === "void";
  // Paid back in full by the office: real money came in and went back out. Its record can go; the books keep both entries.
  const paidBack = !wasVoid && p.refundedCents > 0 && p.refundedCents >= p.amountCents;
  if (!wasVoid && !paidBack && p.refundedCents > 0) throw new HttpError(400, "Part of this prepayment was refunded. Refund the rest; then its record can be deleted");
  const wasInBooks = !!p.bigcapitalReceiptId;
  let books = "the books keep it and its refund";
  if (!paidBack) {
    if (!wasVoid) await db.transaction((tx) => voidPrepaymentIn(tx, companyId, p.id, "Entered by mistake (deleted)"));
    await syncPrepayment(companyId, p.id, byId);
    await booksMustHaveTaken(companyId, "prepayment", [p.id], "the prepayment");
    const [after] = await db.select().from(prepayments).where(eq(prepayments.id, p.id));
    books = after.bigcapitalVoidJournalId ? (wasVoid ? "reversed in the books" : `reversed in the books on ${binDay(await companyToday(companyId))}`)
      : wasInBooks ? "out of the books" : wasVoid ? "nothing more for the books" : "not in the books";
  }
  const how = p.method === "check" ? "check" : p.method ?? "pay link, never paid";
  await db.transaction(async (tx) => {
    const entry = new BinEntry(tx, {
      companyId, byId, kind: "prepayment", label: `Prepayment PP-${p.number}: ${await nameOf(p.customerId)}`,
      detail: `${formatMoney(p.amountCents)} ${how}${p.receivedOn ? ` · received ${binDay(p.receivedOn)}` : ""} · ${paidBack ? `already refunded in full, ${books}` : `${wasVoid ? "already void" : "voided"}, ${books}`}`,
    });
    await entry.take("prepayments", [p.id]);
    await entry.save();
  });
  return { ok: true, books };
}

/** A credit typed in by mistake, deleted by the owner. It comes off any invoices it was used on (they owe it again). */
export async function deleteCreditToBin(companyId: string, creditId: string, byId: string) {
  const [c] = await db.select().from(customerCredits).where(and(eq(customerCredits.id, creditId), eq(customerCredits.companyId, companyId)));
  if (!c) notFound("Credit");
  if (c.prepaymentId) throw new HttpError(400, "This credit is the discount that came with a prepayment. It goes with that prepayment, not on its own");
  const wasVoid = c.status === "void";
  const wasInBooks = !!c.bigcapitalCreditNoteId;
  if (!wasVoid) await db.transaction((tx) => voidCredit(tx, companyId, c.id, "Entered by mistake (deleted)"));
  await syncCredit(companyId, c.id, byId);
  await booksMustHaveTaken(companyId, "credit", [c.id], "the credit");
  const [after] = await db.select().from(customerCredits).where(eq(customerCredits.id, c.id));
  const books = after.bigcapitalVoid ? (wasVoid ? "reversed in the books" : `reversed in the books on ${binDay(await companyToday(companyId))}`)
    : wasInBooks ? "out of the books" : wasVoid ? "nothing more for the books" : "not in the books";
  await db.transaction(async (tx) => {
    const entry = new BinEntry(tx, {
      companyId, byId, kind: "credit", label: `Credit CR-${c.number}: ${await nameOf(c.customerId)}`,
      detail: `${formatMoney(c.amountCents)} · dated ${binDay(c.issuedOn)} · ${wasVoid ? "already void" : "voided"}, ${books}`,
    });
    await entry.take("customer_credits", [c.id]);
    await entry.save();
  });
  return { ok: true, books };
}

