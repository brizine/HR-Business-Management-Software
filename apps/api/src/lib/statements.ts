import { PDFDocument } from "pdf-lib";
import { and, asc, eq, inArray, isNotNull, isNull, sql } from "drizzle-orm";
import {
  AGING_BUCKETS, LAYOUT_INK, LAYOUT_SIZE_SCALE, LOGO_BOX, STATEMENT_TEMPLATE_KEY, agingBucket, billToEmail, customerName, daysPastDue, formatAddress, formatMoney, invoiceBalance,
  type AgingKey, type InvoiceLayout,
} from "@crewdesk/shared";
import { db } from "../db";
import { customerContacts, invoicePayments, invoices, properties, propertyAssignments, templates } from "../db/schema";
import { emailTransport } from "./channels";
import { customerInCompany } from "./crm";
import { randomToken } from "./crypto";
import { HttpError } from "./errors";
import { invoiceLayoutFor } from "./invoiceLayouts";
import { FONTS, H, IN, INK, MUTED, Pen, W, billToLines, companyLines, embedLogo, hexRgb, usDate, wrap, type PdfCompany } from "./invoicePdf";
import { PAY_LINK_DAYS, payLinkFor, portalUrl } from "./invoices";
import { companyToday } from "./payRates";
import { stripeConfig } from "./stripe";
import { ensureSystemTemplates, sendTemplateEmail } from "./templates";

/**
 * Statements: everything a customer still owes on one page. The invoices that are sent and not fully paid, oldest
 * first, with how late each is; the total; how much of it is late and by how long; and what they hold in credit and
 * prepaid. The office opens one from the customer's page (to look at, print or email); the customer can download
 * theirs from the portal. Nothing is sent on a schedule.
 */

export type StatementLine = {
  id: string; number: number | null; issueDate: string; dueDate: string; serviceAddress: string | null;
  totalCents: number; /** Payments and credits so far. */ paidCents: number; balanceCents: number;
  /** A bank payment for it that's still on its way. */ pendingCents: number; daysLate: number;
};
export type Statement = {
  /** The day it's for (today, where the company is). */
  date: string;
  customer: { id: string; number: number; name: string; billTo: string[]; /** Where it's emailed. */ email: string | null; /** Contacts who get a copy of invoices. */ copies: string[] };
  invoices: StatementLine[];
  totalDueCents: number; overdueCents: number; pendingCents: number;
  aging: Record<AgingKey, number>;
  /** Credit and prepaid money on the account that hasn't been used yet. */
  creditCents: number; prepaidCents: number;
  /** The portal's address, printed when the company takes payments online. */
  payOnline: string | null;
};

export async function statementFor(companyId: string, customerId: string): Promise<Statement> {
  const cust = await customerInCompany(db, companyId, customerId);
  const today = await companyToday(companyId);
  const open = (await db.select().from(invoices)
    .where(and(eq(invoices.companyId, companyId), eq(invoices.customerId, customerId), inArray(invoices.status, ["sent", "partial"])))
    .orderBy(asc(invoices.dueDate), asc(invoices.number))).filter((i) => invoiceBalance(i) > 0);
  const ids = open.map((i) => i.id);
  const pending = new Map((ids.length ? await db.select({ invoiceId: invoicePayments.invoiceId, cents: sql<number>`sum(${invoicePayments.amountCents})::int` }).from(invoicePayments)
    .where(and(inArray(invoicePayments.invoiceId, ids), eq(invoicePayments.status, "pending"))).groupBy(invoicePayments.invoiceId) : []).map((p) => [p.invoiceId, Number(p.cents)]));
  const propIds = [...new Set(open.map((i) => i.propertyId).filter((x): x is string => !!x))];
  const addr = new Map((propIds.length ? await db.select().from(properties).where(inArray(properties.id, propIds)) : []).map((p) => [p.id, formatAddress(p)]));
  // Mailed to the billing address, else the first property they pay for.
  const [first] = await db.select({ p: properties }).from(propertyAssignments).innerJoin(properties, eq(properties.id, propertyAssignments.propertyId))
    .where(and(eq(propertyAssignments.customerId, cust.id), isNull(propertyAssignments.endDate))).orderBy(asc(propertyAssignments.startDate)).limit(1);
  const email = billToEmail(cust);
  const copies = (await db.select({ email: customerContacts.email }).from(customerContacts)
    .where(and(eq(customerContacts.customerId, cust.id), eq(customerContacts.getsInvoices, true), isNotNull(customerContacts.email)))).map((c) => c.email!).filter((e) => e !== email);
  const { creditsFor } = await import("../routes/credits");
  const { prepaymentsFor } = await import("../routes/prepayments");
  const lines: StatementLine[] = open.map((i) => {
    const balanceCents = invoiceBalance(i);
    return {
      id: i.id, number: i.number, issueDate: i.issueDate, dueDate: i.dueDate, serviceAddress: i.propertyId ? addr.get(i.propertyId) ?? null : null,
      totalCents: i.totalCents, paidCents: i.totalCents - balanceCents, balanceCents, pendingCents: Math.min(balanceCents, pending.get(i.id) ?? 0), daysLate: daysPastDue(i.dueDate, today),
    };
  });
  const aging = Object.fromEntries(AGING_BUCKETS.map((b) => [b.key, 0])) as Record<AgingKey, number>;
  for (const l of lines) aging[agingBucket(l.daysLate)] += l.balanceCents;
  return {
    date: today,
    customer: { id: cust.id, number: cust.number, name: customerName(cust), billTo: billToLines(cust, first?.p ?? null), email, copies: [...new Set(copies)] },
    invoices: lines,
    totalDueCents: lines.reduce((s, l) => s + l.balanceCents, 0),
    overdueCents: lines.filter((l) => l.daysLate > 0).reduce((s, l) => s + l.balanceCents, 0),
    pendingCents: lines.reduce((s, l) => s + l.pendingCents, 0),
    aging,
    creditCents: (await creditsFor(companyId, cust.id)).availableCents,
    prepaidCents: (await prepaymentsFor(companyId, cust.id)).prepaidCents,
    payOnline: (await stripeConfig(companyId)) ? portalUrl(companyId).replace(/^https?:\/\//, "").replace(/\?.*$/, "") : null,
  };
}

const days = (n: number) => `${n} day${n === 1 ? "" : "s"}`;

/**
 * The statement as a letter-size PDF. The company's address and the customer's sit where an invoice's do, so it
 * folds into the same double-window envelope; the fonts, accent colour and logo are the invoice layout's.
 */
export async function statementPdf(c: PdfCompany, st: Statement, lay: InvoiceLayout): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  doc.setTitle(`Statement for ${st.customer.name}`);
  const k = LAYOUT_SIZE_SCALE[lay.page.size];
  const z = (n: number) => n * k;
  const reg = await doc.embedFont(FONTS[lay.page.font][0]);
  const bold = await doc.embedFont(FONTS[lay.page.font][1]);
  const accent = lay.page.accent === LAYOUT_INK ? INK : hexRgb(lay.page.accent);
  const logo = lay.header.logo.show ? await embedLogo(doc, c.logo) : null;
  let page = doc.addPage([W, H]);
  let pen = new Pen(page, reg, bold);
  const L = 0.5 * IN, R = W - 0.5 * IN;
  const box = LOGO_BOX[lay.header.logo.size];
  const ls = logo ? Math.min(box.w / logo.width, box.h / logo.height) : 0;
  const logoW = logo ? logo.width * ls : 0, logoH = logo ? logo.height * ls : 0;

  // Top window: who it's from.
  let y = 0.45 * IN;
  if (logo && lay.header.logo.place === "left") { page.drawImage(logo, { x: L, y: H - y - logoH, width: logoW, height: logoH }); y += logoH + 4; }
  pen.text(c.name, L, y, { bold: true, size: z(11) }); y += z(13);
  for (const l of companyLines(c)) { pen.text(l, L, y, { size: z(9) }); y += z(11); }
  const contact = [c.phone, c.email, c.website].filter(Boolean).join(" · ");
  if (contact) pen.text(contact, L, y, { size: z(8.5), color: MUTED });

  // Right: the title, the day it's for and what's owed.
  let top = 0.45 * IN;
  if (logo && lay.header.logo.place === "right") { page.drawImage(logo, { x: R - logoW, y: H - top - logoH, width: logoW, height: logoH }); top += logoH + 8; }
  pen.text("STATEMENT", R, top, { bold: true, size: z(18), right: true, color: accent });
  let fy = top + z(26);
  for (const [label, v] of [["Date", usDate(st.date)], ["Customer #", String(st.customer.number)]] as const) {
    pen.text(label, R - 120, fy, { size: z(9), color: MUTED, right: true });
    pen.text(v, R, fy, { size: z(9), right: true });
    fy += z(12);
  }
  pen.text("Amount due", R - 120, fy + z(4), { size: z(10), bold: true, right: true });
  pen.text(formatMoney(st.totalDueCents), R, fy + z(2), { size: z(13), bold: true, right: true, color: accent });
  fy += z(20);

  // Bottom window: who it's for.
  let by = 2.1 * IN;
  pen.text(st.customer.name, 0.85 * IN, by, { size: z(10.5), bold: true }); by += z(13);
  for (const l of st.customer.billTo) { pen.text(l, 0.85 * IN, by, { size: z(10) }); by += z(12); }

  let ty = Math.max(3.45 * IN, fy + 10);
  const limit = H - 0.8 * IN;
  // Columns: three at the left, the address in the middle, the money at the right.
  const col = { number: L, date: L + 54, due: L + 114, address: L + 174, total: R - 140, paid: R - 70, balance: R };
  const addressW = col.total - 62 - col.address - 8;
  const head = () => {
    const hs = z(8.5);
    pen.text("Invoice", col.number, ty, { size: hs, bold: true, color: MUTED });
    pen.text("Date", col.date, ty, { size: hs, bold: true, color: MUTED });
    pen.text("Due", col.due, ty, { size: hs, bold: true, color: MUTED });
    pen.text("For", col.address, ty, { size: hs, bold: true, color: MUTED });
    pen.text("Amount", col.total, ty, { size: hs, bold: true, color: MUTED, right: true });
    pen.text("Paid", col.paid, ty, { size: hs, bold: true, color: MUTED, right: true });
    pen.text("Still owed", col.balance, ty, { size: hs, bold: true, color: MUTED, right: true });
    ty += z(13);
    pen.line(L, ty - 2, R);
    ty += 4;
  };
  const nextPage = () => {
    page = doc.addPage([W, H]); pen = new Pen(page, reg, bold); ty = 0.6 * IN;
    pen.text(`Statement for ${st.customer.name}, ${usDate(st.date)}, continued`, L, ty, { size: z(9), color: MUTED }); ty += z(18);
  };

  if (!st.invoices.length) {
    pen.text(`Nothing is owed as of ${usDate(st.date)}. Thank you!`, L, ty, { size: z(11) }); ty += z(22);
  } else {
    head();
    const step = z(12);
    for (const l of st.invoices) {
      const where = l.serviceAddress ? wrap(l.serviceAddress, reg, z(9.5), addressW) : [""];
      // Under the row: how late it is, and any bank payment still on its way.
      const sub = [l.daysLate > 0 ? `${days(l.daysLate)} past due` : null, l.pendingCents > 0 ? `${formatMoney(l.pendingCents)} bank payment on its way` : null].filter(Boolean).join(" · ");
      const height = where.length * step + (sub ? z(10) : 0) + 4;
      if (ty + height > limit) { nextPage(); head(); }
      pen.text(l.number != null ? String(l.number) : "", col.number, ty, { size: z(9.5) });
      pen.text(usDate(l.issueDate), col.date, ty, { size: z(9.5) });
      pen.text(usDate(l.dueDate), col.due, ty, { size: z(9.5) });
      where.forEach((w, j) => pen.text(w, col.address, ty + j * step, { size: z(9.5) }));
      pen.text(formatMoney(l.totalCents), col.total, ty, { size: z(9.5), right: true });
      pen.text(l.paidCents ? formatMoney(l.paidCents) : "-", col.paid, ty, { size: z(9.5), right: true });
      pen.text(formatMoney(l.balanceCents), col.balance, ty, { size: z(9.5), right: true, bold: l.daysLate > 0 });
      if (sub) pen.text(sub, col.date, ty + where.length * step - 1, { size: z(8), color: MUTED });
      ty += height;
    }

    // What it comes to (less anything already on its way from the bank).
    const totals: [string, string, boolean][] = [["Total due", formatMoney(st.totalDueCents), true]];
    if (st.pendingCents > 0) totals.push(["Bank payments on their way", `-${formatMoney(st.pendingCents)}`, false], ["Left to pay", formatMoney(st.totalDueCents - st.pendingCents), true]);
    if (ty + totals.length * z(13) + z(60) > limit) nextPage();
    ty += 2; pen.line(col.total - 70, ty, R); ty += 6;
    for (const [label, v, strong] of totals) { pen.text(label, col.paid, ty, { size: z(9.5), bold: strong, right: true }); pen.text(v, R, ty, { size: z(9.5), bold: strong, right: true }); ty += z(13); }

    // How late it is, in five columns.
    ty += z(10);
    const w = (R - L) / AGING_BUCKETS.length;
    pen.line(L, ty, R); ty += 5;
    AGING_BUCKETS.forEach((b, i) => {
      pen.text(b.label, L + i * w + w / 2, ty, { size: z(8.5), color: MUTED, center: true });
      pen.text(formatMoney(st.aging[b.key]), L + i * w + w / 2, ty + z(12), { size: z(10), bold: b.key !== "current" && st.aging[b.key] > 0, center: true });
    });
    ty += z(27); pen.line(L, ty, R); ty += z(14);
  }

  // What they hold that hasn't been used, and how to pay.
  const notes = [
    st.creditCents > 0 ? `Credit on your account, not used yet: ${formatMoney(st.creditCents)}` : null,
    st.prepaidCents > 0 ? `Prepaid for coming services: ${formatMoney(st.prepaidCents)}` : null,
    st.totalDueCents > 0 && st.payOnline ? `Pay online at ${st.payOnline}` : null,
    st.totalDueCents > 0 ? `To pay by check, make it out to ${c.legalName || c.name} and write customer number ${st.customer.number} on it.` : null,
    c.phone ? `Questions? Call ${c.phone}.` : null,
  ].filter((x): x is string => !!x);
  for (const n of notes) for (const row of wrap(n, reg, z(9.5), R - L)) {
    if (ty + z(12) > limit) nextPage();
    pen.text(row, L, ty, { size: z(9.5) }); ty += z(13);
  }
  return doc.save();
}

/** The statement's PDF for a customer, with the file name to give it. */
export async function statementFile(companyId: string, customerId: string) {
  const { companyForPdf } = await import("../routes/invoices");
  const st = await statementFor(companyId, customerId);
  const bytes = await statementPdf(await companyForPdf(companyId), st, await invoiceLayoutFor(companyId));
  return { statement: st, bytes, filename: `Statement-${st.customer.number}-${st.date}.pdf` };
}

/**
 * Emails a customer their statement: the PDF, what's owed and a link where every unpaid invoice can be paid at once
 * (the pay link of the oldest one, which lists the rest; each send gives it another 30 days). Goes to the bill to
 * email unless another address is given, with a copy to the contacts who get invoices.
 */
export async function sendStatement(companyId: string, customerId: string, o: { emailTo?: string | null; message?: string | null }, by: string | null) {
  const { statement: st, bytes, filename } = await statementFile(companyId, customerId);
  if (!st.invoices.length) throw new HttpError(400, `${st.customer.name} owes nothing, so there's no statement to send`);
  const to = o.emailTo?.trim() || st.customer.email;
  if (!to) throw new HttpError(400, "This customer has no email address. Add one, enter where to send it, or print the statement");
  if (!emailTransport()) throw new HttpError(400, "Email isn't set up on this server yet, so it can't be emailed. Print the statement for now");
  const [oldest] = await db.select().from(invoices).where(eq(invoices.id, st.invoices[0].id));
  const [linked] = await db.update(invoices).set({ payToken: oldest.payToken ?? randomToken(24), payTokenExpiresAt: new Date(Date.now() + PAY_LINK_DAYS * 86_400_000) })
    .where(eq(invoices.id, oldest.id)).returning();
  const link = ((await stripeConfig(companyId)) ? payLinkFor(linked)?.url : null) ?? portalUrl(companyId);
  await ensureSystemTemplates(companyId);
  const [tpl] = await db.select().from(templates).where(and(eq(templates.companyId, companyId), eq(templates.systemKey, STATEMENT_TEMPLATE_KEY)));
  const copies = st.customer.copies.filter((e) => e !== to);
  await sendTemplateEmail({
    companyId, template: tpl, to, cc: copies, ctx: { customerId, message: o.message ?? undefined }, transactional: true,
    vars: { INVOICES_LINKS: link },
    keep: { kind: "statement", byId: by, label: `Statement: ${formatMoney(st.totalDueCents)} due` },
    attachments: [{ filename, content: Buffer.from(bytes), contentType: "application/pdf" }],
  });
  return { sentTo: [to, ...copies], totalDueCents: st.totalDueCents };
}
