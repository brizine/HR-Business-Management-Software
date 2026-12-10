import { randomUUID } from "node:crypto";
import { and, asc, eq, gte, inArray, isNull, lte, ne, notInArray, or, sql } from "drizzle-orm";
import { billToEmail, coveredShare, customerName, formatAddress, formatMoney, isAutopayPreference, lineAmount, prepaySplit, toE164, visitNumber } from "@crewdesk/shared";
import type { PDFDocument } from "pdf-lib";
import { db } from "../db";
import { customerCredits, invoices, prepayments, properties, visitAssignees, visits } from "../db/schema";
import { creditLeft } from "./credits";
import { addDays, billingSettings, portalUrl } from "./invoices";
import { invoiceLayoutFor, layoutExtras } from "./invoiceLayouts";
import { addInvoicePages, billToLines, type PdfCompany, type PdfInvoice } from "./invoicePdf";
import { payingFor } from "./paymentMethods";
import { cashLeft, discountLeft, prepaymentProperties } from "./prepayments";
import { summaryTokenFor, summaryUrl } from "./serviceSummary";
import { stripeConfig } from "./stripe";
import { textingConfig } from "./texting";

/**
 * Door hanger bills: for a customer Crewdesk can't send a bill to (no cell phone to text and no email address), the
 * bill for the day's service is printed with the morning's route sheets and left on their door at the stop. It's
 * printed before the work is done or invoiced, so it shows the work order's number; it comes to what the invoice made
 * afterwards will, worked out the same way. When that invoice is sent, it counts as delivered at the door and isn't
 * mailed again (see doorDelivered).
 *
 * Only for someone who lives at the property (no billing address of their own, or that address): a bill-to living
 * elsewhere still gets theirs by mail. Prepaid and autopay customers get theirs too (it's the record that the work was
 * done): it shows what will pay it, the way sending the invoice will (any credit on their account, then their
 * prepayment, then their autopay card or bank account for the rest), and what's left to pay (usually nothing).
 */

type Visit = typeof visits.$inferSelect;
type Planned = Awaited<ReturnType<typeof import("../routes/visits").plannedInvoices>>["planned"][number];
/** A bill with what goes into it: the planned invoice, and the credits and prepayments that will pay it. */
type Bill = DoorBill & { plan: Planned; usedCredits: { number: number; amountCents: number }[]; usedPrepaid: { number: number; cents: number }[] };

export interface DoorBill {
  visitId: string; number: string; employeeIds: string[]; customerId: string; customerName: string; address: string;
  /** The service day it's for. */
  date: string; totalCents: number;
  /** What their account credit, prepayment and autopay (card or bank account on file) will pay of it, and what's left for them to pay. */
  prepaidCents: number; creditCents: number; autopayCents: number; dueCents: number;
  /** The card or bank account autopay charges ("Visa ending 4242"), when it does. */
  autopayMethod: string | null;
  /** When it was last printed (null: not yet). */
  printedAt: string | null;
}
/** A stop whose customer has no cell phone or email, but who gets no door bill, and why. */
export interface DoorBillSkip { visitId: string; number: string; customerName: string; address: string; reason: string }

const street = (s: string | null | undefined) => (s ?? "").toLowerCase().replace(/[^a-z0-9]/g, "");
/** A saved card or bank account in words that print on paper: "Visa ending 4242", "Chase account ending 6789". */
const methodName = (m: { type: string; brand: string | null; last4: string | null; bankName: string | null }) => {
  const end = m.last4 ? ` ending ${m.last4}` : "";
  if (m.type === "card") return `${m.brand ? m.brand.charAt(0).toUpperCase() + m.brand.slice(1) : "Card"}${end}`;
  return `${m.bankName ?? "Bank"} account${end}`;
};

/** The work orders on a day that could be billed: not skipped, finished or on hold, invoiced, nor set to "Don't invoice". */
async function dayWork(companyId: string, date: string) {
  return db.select().from(visits).where(and(
    eq(visits.companyId, companyId), inArray(visits.status, ["open", "on_site"]), ne(visits.billing, "none"), lte(visits.date, date),
    or(gte(visits.endDate, date), and(isNull(visits.endDate), eq(visits.date, date))),
    or(isNull(visits.invoiceId), sql`exists (select 1 from invoices i where i.id = ${visits.invoiceId} and i.status = 'void')`),
  ));
}

/**
 * The bill each of these work orders would get (one bill per work order), and whether it goes on the door. `force`:
 * the office asked for this one by hand, so it's made whoever the customer is (but still not for work with nothing to bill).
 */
async function plan(companyId: string, rows: Visit[], o: { force?: boolean } = {}) {
  const { plannedInvoices } = await import("../routes/visits");
  const plans = (await plannedInvoices(companyId, rows, { each: true })).planned.filter((p) => p.totals.totalCents > 0);
  const propIds = [...new Set(plans.map((p) => p.visits[0].propertyId).filter((x): x is string => !!x))];
  const props = new Map((propIds.length ? await db.select().from(properties).where(inArray(properties.id, propIds)) : []).map((p) => [p.id, p]));
  const texting = !!(await textingConfig(companyId));
  const online = !!(await stripeConfig(companyId));
  const payerIds = [...new Set(plans.map((p) => p.payerId))];
  // What will pay each bill when its invoice is sent: open credit first (when the company uses it automatically), then
  // prepayments, oldest first. Kept as it's used up, so two bills on one prepayment don't both count all of it.
  const prepaid = payerIds.length ? (await db.select().from(prepayments).where(and(eq(prepayments.companyId, companyId), inArray(prepayments.customerId, payerIds), eq(prepayments.status, "open")))
    .orderBy(asc(prepayments.receivedOn), asc(prepayments.number))).filter((p) => cashLeft(p) > 0) : [];
  const left = new Map(prepaid.map((p) => [p.id, { cash: cashLeft(p), discount: discountLeft(p) }]));
  const credits = payerIds.length && (await billingSettings(companyId)).autoApplyCredits ? (await db.select().from(customerCredits)
    .where(and(eq(customerCredits.companyId, companyId), inArray(customerCredits.customerId, payerIds), eq(customerCredits.status, "open"), isNull(customerCredits.prepaymentId)))
    .orderBy(asc(customerCredits.issuedOn), asc(customerCredits.number))).filter((c) => creditLeft(c) > 0) : [];
  const creditsLeft = new Map(credits.map((c) => [c.id, creditLeft(c)]));
  const crew = rows.length ? await db.select({ visitId: visitAssignees.visitId, id: visitAssignees.employeeId }).from(visitAssignees).where(inArray(visitAssignees.visitId, rows.map((v) => v.id))) : [];
  const bills: Bill[] = [];
  const skipped: DoorBillSkip[] = [];
  for (const p of plans) {
    const v = p.visits[0];
    const payer = p.payer;
    if (!payer) continue;
    const prop = v.propertyId ? props.get(v.propertyId) ?? null : null;
    const who = { visitId: v.id, number: visitNumber(v.number), customerName: customerName(payer), address: prop ? formatAddress(prop) : v.location ?? "" };
    if (!o.force) {
      // Someone the bill can reach another way gets it that way.
      const canText = texting && !payer.textOptOutAt && !!toE164(payer.phone);
      if (canText || billToEmail(payer, prop)) continue;
      if (payer.billingStreet?.trim() && prop && street(payer.billingStreet) !== street(prop.street)) {
        skipped.push({ ...who, reason: `Their bills go to ${[payer.billingStreet, payer.billingCity].filter(Boolean).join(", ")}, so it's mailed there` });
        continue;
      }
    }
    // Credit, then prepayments, as sending the invoice uses them.
    const total = p.totals.totalCents;
    let room = total;
    const usedCredits: { number: number; amountCents: number }[] = [];
    for (const c of credits.filter((x) => x.customerId === payer.id && (!x.propertyId || x.propertyId === v.propertyId))) {
      const amount = Math.min(creditsLeft.get(c.id) ?? 0, room);
      if (amount <= 0) continue;
      creditsLeft.set(c.id, (creditsLeft.get(c.id) ?? 0) - amount);
      usedCredits.push({ number: c.number, amountCents: amount });
      room -= amount;
    }
    const usedPrepaid: { number: number; cents: number }[] = [];
    const lines = p.items.map((l) => ({ serviceTypeId: l.serviceTypeId ?? null, amountCents: lineAmount(l) }));
    for (const pp of prepaid.filter((x) => x.customerId === payer.id && (!prepaymentProperties(x).length || (!!v.propertyId && prepaymentProperties(x).includes(v.propertyId))))) {
      const has = left.get(pp.id)!;
      // One for certain services pays only their share of the bill.
      const share = pp.serviceTypeIds?.length ? Math.min(room, coveredShare({ totalCents: total, lines }, pp.serviceTypeIds)) : room;
      const { cashCents, discountCents } = prepaySplit(share, has.cash, has.discount);
      if (cashCents <= 0) continue;
      left.set(pp.id, { cash: has.cash - cashCents, discount: has.discount - discountCents });
      usedPrepaid.push({ number: pp.number, cents: cashCents + discountCents });
      room -= cashCents + discountCents;
    }
    // Then autopay charges the rest to the card or bank account on file, as it does once the invoice is sent.
    let autopayCents = 0, autopayMethod: string | null = null;
    if (online && room > 0) {
      const paying = await payingFor(companyId, { customerId: payer.id, propertyId: v.propertyId });
      if (isAutopayPreference(paying.preferred) && paying.method) {
        autopayCents = room;
        autopayMethod = methodName(paying.method);
        room = 0;
      }
    }
    const creditCents = usedCredits.reduce((s, c) => s + c.amountCents, 0);
    const prepaidCents = usedPrepaid.reduce((s, x) => s + x.cents, 0);
    bills.push({
      ...who, employeeIds: crew.filter((c) => c.visitId === v.id).map((c) => c.id), customerId: payer.id,
      date: v.date ?? "", totalCents: total, prepaidCents, creditCents, autopayCents, autopayMethod, dueCents: Math.max(0, room),
      printedAt: v.doorBillPrintedAt?.toISOString() ?? null, plan: p, usedCredits, usedPrepaid,
    });
  }
  return { bills, skipped };
}

/** A day's door bills, and the stops with no cell phone or email that don't get one (and why). */
export async function doorBillsFor(companyId: string, date: string) {
  const { bills, skipped } = await plan(companyId, await dayWork(companyId, date));
  return { bills: bills.map(({ plan: _p, usedCredits: _c, usedPrepaid: _u, ...b }) => b), skipped };
}

/** The bill as a page in the company's invoice layout: the work order's number in place of an invoice number. */
async function pdfData(companyId: string, b: Bill): Promise<PdfInvoice> {
  const { visits: [v], payer, items, totals, notes } = b.plan;
  const [prop] = v.propertyId ? await db.select().from(properties).where(eq(properties.id, v.propertyId)) : [];
  const settings = await billingSettings(companyId);
  const layout = await invoiceLayoutFor(companyId);
  const online = !!(await stripeConfig(companyId));
  const termsDays = payer?.termsDays ?? settings.termsDays;
  const day = b.date;
  // Owed from before: every invoice they've been sent, as of this service day.
  const extras = await layoutExtras(companyId, layout, { invoiceId: randomUUID(), customerId: b.customerId, issueDate: day, createdAt: new Date(), invoiceCustom: null, customerCustom: payer?.custom ?? null, property: prop ?? null });
  // The service's own page (what was done, and its bill to pay once it's invoiced): the QR code opens it when bills can be paid online.
  const token = await summaryTokenFor(v.id);
  return {
    layout, ...extras, serviceDates: [day],
    number: null, reference: { label: "Work order", value: visitNumber(v.number) }, status: "sent", issueDate: day, dueDate: addDays(day, termsDays), poNumber: null,
    notes: [notes, "Left at your door on the day of your service.", payNote(b)].filter(Boolean).join("\n").slice(0, 2000),
    subtotalCents: totals.subtotalCents, discountCents: totals.discountCents, taxCents: totals.taxCents, taxName: settings.taxName, totalCents: totals.totalCents, termsDays,
    // What their prepayment and autopay (and credit on their account) will pay when the invoice is sent.
    paidCents: b.prepaidCents + b.autopayCents,
    paidLines: [
      ...(b.prepaidCents > 0 ? [{ label: `Prepaid (${b.usedPrepaid.map((x) => `PP-${x.number}`).join(", ")})`, cents: b.prepaidCents }] : []),
      ...(b.autopayCents > 0 ? [{ label: `Charged to ${b.autopayMethod}`, cents: b.autopayCents }] : []),
    ],
    creditedCents: b.creditCents, credits: b.usedCredits,
    customerName: b.customerName, customerNumber: payer?.number ?? 0, billTo: payer ? billToLines(payer, prop) : [], serviceAddress: prop ? formatAddress(prop) : null,
    lines: items.map((l) => ({ description: l.description, quantity: l.quantity, unitPriceCents: l.unitPriceCents, amountCents: lineAmount(l), taxRate: l.taxRate, serviceDate: l.serviceDate })),
    payOnline: online ? portalUrl(companyId).replace(/^https?:\/\//, "").replace(/\?.*$/, "") : null,
    payUrl: online && token ? summaryUrl(token) : null,
  };
}

/** What the bill says about paying it, when something other than the customer pays some or all of it. */
function payNote(b: Bill): string | null {
  const by = [b.prepaidCents > 0 && "your prepayment", b.autopayCents > 0 && `autopay (your ${b.autopayMethod?.includes("account") ? "bank account" : "card"} on file)`].filter(Boolean).join(" and ");
  if (!by) return null;
  return b.dueCents > 0 ? `Paid in part by ${by}: ${formatMoney(b.dueCents)} is left to pay.` : `Paid by ${by}: nothing to pay.`;
}

/** Kept on each work order: printed now, for this much (so the invoice made afterwards knows it was left on the door). */
async function markPrinted(bills: Bill[]) {
  const at = new Date();
  for (const b of bills) await db.update(visits).set({ doorBillPrintedAt: at, doorBillCents: b.totalCents }).where(eq(visits.id, b.visitId));
}

/**
 * The door bills to print with a day's route sheets: the ones asked for (`visitIds`) that still get one. Returns a
 * function that adds a route sheet's bills after it, in its stop order, and marks them printed.
 */
export async function doorBillPages(companyId: string, company: PdfCompany, date: string, visitIds: string[]) {
  const wanted = new Set(visitIds);
  const { bills } = await plan(companyId, (await dayWork(companyId, date)).filter((v) => wanted.has(v.id)));
  const done = new Set<string>();
  return async (doc: PDFDocument, stopIds: string[]) => {
    const these = stopIds.map((id) => bills.find((b) => b.visitId === id && !done.has(id))).filter((b): b is (typeof bills)[number] => !!b);
    for (const b of these) {
      await addInvoicePages(doc, company, await pdfData(companyId, b));
      done.add(b.visitId);
    }
    await markPrinted(these);
  };
}

/** One work order's door bill, printed from its page (for any customer: the office asked for it). */
export async function doorBillFor(companyId: string, visitId: string) {
  const [v] = await db.select().from(visits).where(and(eq(visits.id, visitId), eq(visits.companyId, companyId)));
  if (!v) return { error: "Work order not found" } as const;
  if (v.invoiceId) {
    const [inv] = await db.select({ number: invoices.number, status: invoices.status }).from(invoices).where(eq(invoices.id, v.invoiceId));
    if (inv && inv.status !== "void") return { error: `It's on invoice ${inv.number ?? "(draft)"}: print the invoice instead` } as const;
  }
  if (["skipped", "cancelled", "held"].includes(v.status) || v.billing === "none") return { error: "There's nothing to bill on this work order" } as const;
  const { bills } = await plan(companyId, [v], { force: true });
  const b = bills[0];
  if (!b) return { error: "There's nothing to bill on this work order" } as const;
  return {
    bill: b,
    addTo: async (doc: PDFDocument, company: PdfCompany) => { await addInvoicePages(doc, company, await pdfData(companyId, b)); await markPrinted([b]); },
  } as const;
}

/**
 * Whether an invoice was already delivered on the door: every work order on it had its door bill printed, and the
 * bills come to what the invoice does (to a cent a work order, for a discount rounded on the whole).
 */
export async function doorDelivered(companyId: string, invoiceId: string): Promise<{ on: string } | null> {
  const [inv] = await db.select({ totalCents: invoices.totalCents }).from(invoices).where(and(eq(invoices.id, invoiceId), eq(invoices.companyId, companyId)));
  if (!inv) return null;
  const vs = await db.select({ printed: visits.doorBillPrintedAt, cents: visits.doorBillCents, date: visits.date }).from(visits)
    .where(and(eq(visits.companyId, companyId), eq(visits.invoiceId, invoiceId))).orderBy(asc(visits.date));
  if (!vs.length || vs.some((v) => !v.printed || v.cents == null)) return null;
  const sum = vs.reduce((s, v) => s + (v.cents ?? 0), 0);
  if (Math.abs(sum - inv.totalCents) > vs.length) return null;
  return { on: vs[vs.length - 1].date ?? vs[vs.length - 1].printed!.toISOString().slice(0, 10) };
}

/** For the invoice page: its work orders' door bills, when any were printed (whether or not they match). */
export async function doorBillsOnInvoice(companyId: string, invoiceId: string) {
  const vs = await db.select({ number: visits.number, printed: visits.doorBillPrintedAt, cents: visits.doorBillCents }).from(visits)
    .where(and(eq(visits.companyId, companyId), eq(visits.invoiceId, invoiceId), notInArray(visits.status, ["cancelled"])));
  const printed = vs.filter((v) => v.printed);
  if (!printed.length) return null;
  return { matches: !!(await doorDelivered(companyId, invoiceId)), workOrders: printed.map((v) => ({ number: visitNumber(v.number), printedAt: v.printed!.toISOString(), cents: v.cents ?? 0 })) };
}
