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
const NOT_FOUND = /\b404\b|not[ _-]?found|doesn.?t exist|no longer exists/i;
const TOO_MANY = /too many requests|throttl|rate limit/i;
const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));
/** Stops the whole run, leaving everything not yet done as it is. */
class Halt extends Error {}

export async function unpostImported(companyId: string, o: { confirm?: boolean; limit?: number; log?: (line: string) => void; gapMs?: number; sleep?: (ms: number) => Promise<void> } = {}) {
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
    removed: { invoices: 0, payments: 0, credits: 0, creditApplications: 0 }, alreadyGone: 0, pauses: 0, unconfirmed: [] as string[], failed: [] as string[], halted: "", left: 0,
  };
  log(`In Bigcapital from the import: ${report.invoices} invoices (${usd(report.invoiceCents)}, dated ${report.from ?? "-"} to ${report.to ?? "-"}), ${report.payments} payments (${usd(report.paymentCents)}), ${report.credits} credits, ${report.creditApplications} credit applications.`);
  if (kept.length) log(`Left in the books (a payment was taken on them in Crewdesk): ${kept.length} invoices: ${kept.slice(0, 20).map((i) => i.number ?? "no number").join(", ")}${kept.length > 20 ? ", ..." : ""}`);
  if (!o.confirm) { log("Preview only: nothing was changed. Add --confirm to remove them from Bigcapital."); return report; }
  const { bc } = await clientFor(companyId);
  const trial = (o.limit ?? Infinity) <= 50;
  let budget = o.limit ?? Infinity; let done = 0; let streak = 0;
  const mark = async (kind: string, sourceId: string, amountCents: number) => {
    await db.delete(accountingPostings).where(and(eq(accountingPostings.kind, kind), eq(accountingPostings.sourceId, sourceId)));
    await db.insert(accountingPostings).values({ companyId, kind, sourceId, status: "skipped", amountCents, error: WHY });
  };
  // "Not found" from Bigcapital normally means the record is already gone (a run that was cut off part way). It would
  // also be the answer if the request itself were wrong, and then clearing Crewdesk's note of the id would strand the
  // record in the books. So a not-found is only believed once a real removal of the same kind has worked in this run;
  // until then the record is set aside untouched, and five of them with no success stops the run.
  // Bigcapital limits how fast it may be asked (about 300 requests, then "too many requests"). Requests are spaced
  // out to stay under that, and if it still says "too many" the same request is tried again after the pause it asks
  // for: a busy spell is waited out, never counted as a failure.
  const gapMs = o.gapMs ?? 220; const nap = o.sleep ?? sleep; let lastAt = 0;
  const paced = async (fn: () => Promise<unknown>) => {
    for (let tries = 0; ; tries++) {
      const wait = lastAt + gapMs - Date.now();
      if (wait > 0) await sleep(wait);
      lastAt = Date.now();
      try { return await fn(); }
      catch (e) {
        const err = e as { status?: number; retryAfter?: number; message?: string };
        if ((err.status !== 429 && !TOO_MANY.test(err.message ?? "")) || tries >= 20) throw e;
        const secs = Math.min(120, Math.max(2, (err.retryAfter ?? 20) + 1));
        if (++report.pauses <= 3 || report.pauses % 10 === 0) log(`  Bigcapital asked for a pause: waiting ${secs}s, then carrying on...`);
        await nap(secs * 1000);
      }
    }
  };
  const okOn: Record<string, number> = {}; const missingOn: Record<string, number> = {};
  const aside: { what: string; kinds: string[]; finish: () => Promise<void>; count: () => void }[] = [];
  const del = async (kind: string, fn: () => Promise<unknown>) => {
    try { await paced(fn); okOn[kind] = (okOn[kind] ?? 0) + 1; return null; }
    catch (e) {
      if ((e as { status?: number }).status !== 404 && !NOT_FOUND.test((e as Error).message)) throw e;
      missingOn[kind] = (missingOn[kind] ?? 0) + 1;
      if (!okOn[kind] && missingOn[kind] >= 5) throw new Halt(`Stopped: Bigcapital could not find any of the first ${missingOn[kind]} ${kind} it was asked to remove. Nothing was cleared for them and nothing after them was touched. Send this line.`);
      return kind;
    }
  };
  const step = async (what: string, count: () => void, remove: () => Promise<(string | null)[]>, finish: () => Promise<void>) => {
    if (report.halted || budget <= 0) { report.left++; return; }
    budget--;
    try {
      const missing = (await remove()).filter((k): k is string => !!k);
      if (missing.some((k) => !okOn[k])) { aside.push({ what, kinds: missing, finish, count }); return; }
      await finish(); count(); streak = 0;
      if (missing.length) report.alreadyGone++;
      if (trial) log(`  removed: ${what}`);
      if (++done % 100 === 0) log(`  ${done} removed so far...`);
    } catch (e) {
      if (e instanceof Halt) { report.halted = e.message; return; }
      report.failed.push(`${what}: ${(e as Error).message}`.slice(0, 200));
      if (++streak >= 25) report.halted = "Stopped: 25 in a row could not be removed. Nothing after them was touched. Send the lines below.";
    }
  };
  const numberOf = new Map(invs.map((i) => [i.id, i.number]));
  for (const p of goPays) {
    await step(`payment of ${usd(p.amountCents)} received ${p.receivedOn} on invoice ${numberOf.get(p.invoiceId) ?? "?"}`, () => report.removed.payments++, async () => {
      const r: (string | null)[] = [];
      if (p.bigcapitalApplicationId) r.push(await del("credit applications", () => bc.deleteCreditApplication(p.bigcapitalApplicationId!)));
      if (p.bigcapitalCreditNoteId) r.push(await del("credit notes", () => bc.deleteCreditNote(p.bigcapitalCreditNoteId!)));
      if (p.bigcapitalJournalId) r.push(await del("journal entries", () => bc.deleteJournal(p.bigcapitalJournalId!)));
      if (p.bigcapitalPaymentId) r.push(await del("payments", () => bc.deletePayment(p.bigcapitalPaymentId!)));
      return r;
    }, async () => {
      await db.update(invoicePayments).set({ bigcapitalPaymentId: null, bigcapitalJournalId: null, bigcapitalCreditNoteId: null, bigcapitalApplicationId: null }).where(eq(invoicePayments.id, p.id));
      await mark("payment", p.id, p.amountCents);
    });
  }
  for (const a of goApps) {
    await step(`credit applied ${a.appliedOn} to invoice ${numberOf.get(a.invoiceId) ?? "?"}`, () => report.removed.creditApplications++,
      async () => [await del("credit applications", () => bc.deleteCreditApplication(a.bigcapitalApplicationId!))],
      async () => { await db.update(creditApplications).set({ bigcapitalApplicationId: null }).where(eq(creditApplications.id, a.id)); });
  }
  // A credit still applied to an invoice that stays in the books stays too.
  const stillApplied = new Set(apps.filter((a) => keepInv.has(a.invoiceId)).map((a) => a.creditId));
  // Bigcapital's ids of the imported invoices that are going: an application onto one of these goes with it.
  const goingInBooks = new Set(goInvs.map((i) => String(i.bigcapitalInvoiceId)));
  for (const c of postedCredits.filter((c) => !stillApplied.has(c.id))) {
    const noteId = c.bigcapitalCreditNoteId!;
    await step(`credit ${c.number} of ${usd(c.amountCents)}`, () => report.removed.credits++,
      async () => {
        try { return [await del("credit notes", () => bc.deleteCreditNote(noteId))]; }
        catch (e) {
          if (!/HAS_APPLIED_INVOICES/i.test((e as Error).message)) throw e;
          // Bigcapital has this credit applied to an invoice and Crewdesk kept no note of that application. Ask
          // Bigcapital where it is applied, and take those applications off first, but only when every one is onto
          // an imported invoice that is going too; applied to anything that stays, the credit stays.
          const where = (await paced(() => bc.creditNoteApplications(noteId))) as { id: string; invoiceId: number; amount: number }[];
          const staying = where.filter((a) => !goingInBooks.has(String(a.invoiceId)));
          if (!where.length) throw e;
          if (staying.length) throw new Error(`it is applied in Bigcapital to ${staying.length === 1 ? "an invoice" : `${staying.length} invoices`} that stay${staying.length === 1 ? "s" : ""} in the books, so it stays too`);
          const r: (string | null)[] = [];
          for (const a of where) r.push(await del("credit applications", () => bc.deleteCreditApplication(a.id)));
          r.push(await del("credit notes", () => bc.deleteCreditNote(noteId)));
          return r;
        }
      },
      async () => { await db.update(customerCredits).set({ bigcapitalCreditNoteId: null }).where(eq(customerCredits.id, c.id)); await mark("credit", c.id, c.amountCents); });
  }
  for (const i of goInvs) {
    await step(`invoice ${i.number ?? ""} of ${i.issueDate} for ${usd(i.totalCents)}`, () => report.removed.invoices++,
      async () => [await del("invoices", () => bc.deleteInvoice(i.bigcapitalInvoiceId!))],
      async () => { await db.update(invoices).set({ bigcapitalInvoiceId: null }).where(eq(invoices.id, i.id)); await mark("invoice", i.id, i.totalCents); });
  }
  // Set-aside records: believed gone only if a removal of the same kind worked in this run.
  for (const d of aside) {
    if (!report.halted && d.kinds.every((k) => okOn[k])) {
      try { await d.finish(); d.count(); report.alreadyGone++; } catch (e) { report.failed.push(`${d.what}: ${(e as Error).message}`.slice(0, 200)); }
    } else report.unconfirmed.push(d.what);
  }
  log(`Removed from Bigcapital: ${report.removed.invoices} invoices, ${report.removed.payments} payments, ${report.removed.credits} credits, ${report.removed.creditApplications} credit applications.${report.alreadyGone ? ` (${report.alreadyGone} of them were already gone.)` : ""}`);
  if (report.halted) log(report.halted);
  if (report.unconfirmed.length) { log(`${report.unconfirmed.length} left exactly as they are, because Bigcapital says it can't find them and that couldn't be checked:`); report.unconfirmed.slice(0, 15).forEach((f) => log(`  ${f}`)); }
  if (report.failed.length) { log(`${report.failed.length} could not be removed (run it again; if they stay, send these lines):`); report.failed.slice(0, 15).forEach((f) => log(`  ${f}`)); }
  if (report.left) log(report.halted ? `${report.left} not attempted.` : `${report.left} more to go (the --limit was reached): run it again.`);
  return report;
}
