import { PDFDocument } from "pdf-lib";
import { and, asc, eq, inArray, isNotNull, or } from "drizzle-orm";
import { LAYOUT_INK, LAYOUT_SIZE_SCALE, LOGO_BOX, PAYMENT_METHOD_LABELS, customerName, formatAddress, formatMoney, invoiceBalance, type InvoiceLayout, type PaymentMethod } from "@crewdesk/shared";
import { db } from "../db";
import { customers, invoicePayments, invoices, properties } from "../db/schema";
import { HttpError } from "./errors";
import { invoiceLayoutFor } from "./invoiceLayouts";
import { FONTS, H, IN, INK, MUTED, Pen, W, billToLines, companyLines, embedLogo, hexRgb, usDate, wrap, type PdfCompany } from "./invoicePdf";

/**
 * A receipt for one payment, as a page the customer can keep: what was paid, when and how, and the invoices it went
 * to. A payment for several invoices at once (one charge, or one payment taken in the Add Payment box) is one receipt.
 * Downloaded from the portal's payment history; nothing is sent.
 */
export type Receipt = {
  paymentId: string; receivedOn: string; method: string; reference: string | null;
  /** A bank payment that hasn't cleared yet. */
  pending: boolean;
  customer: { id: string; number: number; name: string; billTo: string[] };
  parts: { invoiceId: string; number: number | null; serviceAddress: string | null; amountCents: number; refundedCents: number; balanceCents: number }[];
  totalCents: number; refundedCents: number;
};

/** The receipt a payment belongs to (the payment itself, with the others made in the same charge). */
export async function receiptFor(companyId: string, paymentId: string, customerIds?: string[]): Promise<Receipt> {
  const [p] = await db.select().from(invoicePayments).where(and(eq(invoicePayments.id, paymentId), eq(invoicePayments.companyId, companyId)));
  if (!p || !["completed", "pending"].includes(p.status) || (customerIds && !customerIds.includes(p.customerId)) || p.method === "prepaid") throw new HttpError(404, "Receipt not found");
  const together = [p.stripePaymentId ? eq(invoicePayments.stripePaymentId, p.stripePaymentId) : null, p.batchId ? eq(invoicePayments.batchId, p.batchId) : null].filter((x) => x !== null);
  const rows = together.length ? await db.select().from(invoicePayments)
    .where(and(eq(invoicePayments.companyId, companyId), eq(invoicePayments.customerId, p.customerId), inArray(invoicePayments.status, ["completed", "pending"]), isNotNull(invoicePayments.invoiceId), or(...together)))
    .orderBy(asc(invoicePayments.createdAt)) : [p];
  const invs = await db.select().from(invoices).where(inArray(invoices.id, rows.map((r) => r.invoiceId)));
  const propIds = [...new Set(invs.map((i) => i.propertyId).filter((x): x is string => !!x))];
  const props = propIds.length ? await db.select().from(properties).where(inArray(properties.id, propIds)) : [];
  const [cust] = await db.select().from(customers).where(eq(customers.id, p.customerId));
  const parts = rows.map((r) => {
    const inv = invs.find((i) => i.id === r.invoiceId);
    const prop = props.find((x) => x.id === inv?.propertyId);
    return { invoiceId: r.invoiceId, number: inv?.number ?? null, serviceAddress: prop ? formatAddress(prop) : null, amountCents: r.amountCents, refundedCents: r.refundedCents, balanceCents: inv && inv.status !== "void" ? invoiceBalance(inv) : 0 };
  });
  return {
    paymentId: p.id, receivedOn: p.receivedOn, method: p.methodDetail || PAYMENT_METHOD_LABELS[p.method as PaymentMethod] || p.method,
    reference: p.reference, pending: rows.some((r) => r.status === "pending"),
    customer: { id: cust.id, number: cust.number, name: customerName(cust), billTo: billToLines(cust, props[0] ?? null) },
    parts, totalCents: parts.reduce((s, x) => s + x.amountCents, 0), refundedCents: parts.reduce((s, x) => s + x.refundedCents, 0),
  };
}

export async function receiptPdf(c: PdfCompany, r: Receipt, lay: InvoiceLayout): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  doc.setTitle(`Receipt for ${r.customer.name}`);
  const k = LAYOUT_SIZE_SCALE[lay.page.size];
  const z = (n: number) => n * k;
  const reg = await doc.embedFont(FONTS[lay.page.font][0]);
  const bold = await doc.embedFont(FONTS[lay.page.font][1]);
  const accent = lay.page.accent === LAYOUT_INK ? INK : hexRgb(lay.page.accent);
  const logo = lay.header.logo.show ? await embedLogo(doc, c.logo) : null;
  const page = doc.addPage([W, H]);
  const pen = new Pen(page, reg, bold);
  const L = 0.5 * IN, R = W - 0.5 * IN;
  const box = LOGO_BOX[lay.header.logo.size];
  const ls = logo ? Math.min(box.w / logo.width, box.h / logo.height) : 0;
  const logoW = logo ? logo.width * ls : 0, logoH = logo ? logo.height * ls : 0;

  // Who it's from.
  let y = 0.45 * IN;
  if (logo && lay.header.logo.place === "left") { page.drawImage(logo, { x: L, y: H - y - logoH, width: logoW, height: logoH }); y += logoH + 4; }
  pen.text(c.name, L, y, { bold: true, size: z(11) }); y += z(13);
  for (const l of companyLines(c)) { pen.text(l, L, y, { size: z(9) }); y += z(11); }
  const contact = [c.phone, c.email, c.website].filter(Boolean).join(" · ");
  if (contact) pen.text(contact, L, y, { size: z(8.5), color: MUTED });

  // The title, the day and the amount.
  let top = 0.45 * IN;
  if (logo && lay.header.logo.place === "right") { page.drawImage(logo, { x: R - logoW, y: H - top - logoH, width: logoW, height: logoH }); top += logoH + 8; }
  pen.text("RECEIPT", R, top, { bold: true, size: z(18), right: true, color: accent });
  let fy = top + z(26);
  for (const [label, v] of [["Paid on", usDate(r.receivedOn)], ["Customer #", String(r.customer.number)]] as const) {
    pen.text(label, R - 120, fy, { size: z(9), color: MUTED, right: true });
    pen.text(v, R, fy, { size: z(9), right: true });
    fy += z(12);
  }
  pen.text("Amount paid", R - 120, fy + z(4), { size: z(10), bold: true, right: true });
  pen.text(formatMoney(r.totalCents), R, fy + z(2), { size: z(13), bold: true, right: true, color: accent });
  fy += z(20);

  // Who paid.
  let by = 2.1 * IN;
  pen.text(r.customer.name, 0.85 * IN, by, { size: z(10.5), bold: true }); by += z(13);
  for (const l of r.customer.billTo) { pen.text(l, 0.85 * IN, by, { size: z(10) }); by += z(12); }

  let ty = Math.max(3.45 * IN, fy + 10);
  const col = { number: L, address: L + 70, paid: R - 90, balance: R };
  const addressW = col.paid - 70 - col.address - 8;
  const hs = z(8.5);
  pen.text("Invoice", col.number, ty, { size: hs, bold: true, color: MUTED });
  pen.text("For", col.address, ty, { size: hs, bold: true, color: MUTED });
  pen.text("Paid", col.paid, ty, { size: hs, bold: true, color: MUTED, right: true });
  pen.text("Still owed", col.balance, ty, { size: hs, bold: true, color: MUTED, right: true });
  ty += z(13); pen.line(L, ty - 2, R); ty += 4;
  const step = z(12);
  // A page holds about forty invoices; a payment for more than that says how many more.
  const shown = r.parts.slice(0, 40);
  for (const part of shown) {
    const where = part.serviceAddress ? wrap(part.serviceAddress, reg, z(9.5), addressW) : [""];
    pen.text(part.number != null ? String(part.number) : "", col.number, ty, { size: z(9.5) });
    where.slice(0, 2).forEach((w, j) => pen.text(w, col.address, ty + j * step, { size: z(9.5) }));
    pen.text(formatMoney(part.amountCents), col.paid, ty, { size: z(9.5), right: true });
    pen.text(formatMoney(part.balanceCents), col.balance, ty, { size: z(9.5), right: true });
    ty += Math.min(2, where.length) * step + 3;
  }
  if (r.parts.length > shown.length) { pen.text(`and ${r.parts.length - shown.length} more invoices`, col.address, ty, { size: z(9), color: MUTED }); ty += step; }
  ty += 2; pen.line(col.paid - 110, ty, R); ty += 6;
  pen.text("Total paid", col.paid - 60, ty, { size: z(10), bold: true, right: true });
  pen.text(formatMoney(r.totalCents), col.paid, ty, { size: z(10), bold: true, right: true });
  ty += z(22);

  const notes = [
    `Paid with: ${r.method}${r.reference ? ` (${r.reference})` : ""}`,
    r.pending ? "This is a bank payment that's still on its way. It usually clears in about 4 business days." : null,
    r.refundedCents > 0 ? `Refunded since: ${formatMoney(r.refundedCents)}` : null,
    "Thank you!",
    c.phone ? `Questions? Call ${c.phone}.` : null,
  ].filter((x): x is string => !!x);
  for (const n of notes) for (const row of wrap(n, reg, z(9.5), R - L)) { pen.text(row, L, ty, { size: z(9.5) }); ty += z(13); }
  return doc.save();
}

/** The receipt's PDF with the file name to give it. `customerIds`: only a payment of one of these (the portal). */
export async function receiptFile(companyId: string, paymentId: string, customerIds?: string[]) {
  const { companyForPdf } = await import("../routes/invoices");
  const r = await receiptFor(companyId, paymentId, customerIds);
  const bytes = await receiptPdf(await companyForPdf(companyId), r, await invoiceLayoutFor(companyId));
  return { receipt: r, bytes, filename: `Receipt-${r.customer.number}-${r.receivedOn}.pdf` };
}
