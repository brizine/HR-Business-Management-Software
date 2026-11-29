import { PDFDocument, StandardFonts, rgb } from "pdf-lib";
import { DEFAULT_ESTIMATE_LAYOUT, ESTIMATE_LOGO_BOX, OFFER_LINE, fillLayoutText, formatMoney, formatTaxRate, sectionHeading, type EstimateLayout } from "@crewdesk/shared";
import { H, IN, MUTED, Pen, W, companyLines, embedLogo, qty, usDate, wrap, type PdfCompany } from "./invoicePdf";

/**
 * An estimate as a PDF, in its layout (Resources → Estimate Layouts): the logo where it says, the header, then its
 * sections in order (the prepay offer box, the program, the add-ons, the totals, notes, terms and the company's own
 * text), and where to accept.
 */
export interface PdfEstimate {
  number: number; status: string; issueDate: string; validUntil: string | null; poNumber: string | null; title: string | null;
  customerName: string; customerNumber: number; billTo: string[]; serviceAddress: string | null;
  lines: {
    description: string; quantity: number; unitPriceCents: number; visits: number; taxRate: number; amountCents: number; optional: boolean; included: boolean; recommended: boolean;
    packageId?: string | null; packageName?: string | null;
  }[];
  subtotalCents: number; discountCents: number; discountPercent: number; taxCents: number; totalCents: number; taxName: string;
  customerNotes: string | null; terms: string | null;
  acceptUrl: string | null; accepted: { name: string | null; at: string } | null;
  /** A prepay offer: the saving, the discount on what's chosen, and what was prepaid (once it is). */
  prepay?: { savings: string; discountCents: number; prepaidCents: number | null } | null;
  /** Its layout, words filled in (Crewdesk's standard when there's none). */
  layout?: EstimateLayout;
}

const hexColor = (h: string) => rgb(parseInt(h.slice(1, 3), 16) / 255, parseInt(h.slice(3, 5), 16) / 255, parseInt(h.slice(5, 7), 16) / 255);

export async function estimatePdf(c: PdfCompany, e: PdfEstimate): Promise<Uint8Array> {
  const L0 = e.layout ?? DEFAULT_ESTIMATE_LAYOUT;
  const doc = await PDFDocument.create();
  doc.setTitle(`Estimate ${e.number}`);
  const serif = L0.font === "serif";
  const reg = await doc.embedFont(serif ? StandardFonts.TimesRoman : StandardFonts.Helvetica);
  const bold = await doc.embedFont(serif ? StandardFonts.TimesRomanBold : StandardFonts.HelveticaBold);
  const accent = hexColor(L0.accent);
  const logo = L0.logo.show ? await embedLogo(doc, c.logo) : null;
  let page = doc.addPage([W, H]);
  let pen = new Pen(page, reg, bold);
  const L = 0.5 * IN, R = W - 0.5 * IN;
  const limit = H - 0.8 * IN;
  const newPage = () => { page = doc.addPage([W, H]); pen = new Pen(page, reg, bold); return 0.6 * IN; };

  // The logo: left above the company, centered above everything, or right above the title.
  let y = 0.45 * IN, ry = 0.45 * IN;
  if (logo) {
    const box = ESTIMATE_LOGO_BOX[L0.logo.size];
    const s = Math.min((box.w * 0.75) / logo.width, (box.h * 0.75) / logo.height);
    const w = logo.width * s, h = logo.height * s;
    const x = L0.logo.place === "left" ? L : L0.logo.place === "right" ? R - w : (W - w) / 2;
    page.drawImage(logo, { x, y: H - 0.45 * IN - h, width: w, height: h });
    if (L0.logo.place === "left") y += h + 6;
    else if (L0.logo.place === "right") ry += h + 6;
    else { y += h + 10; ry += h + 10; }
  }
  pen.text(c.name, L, y, { bold: true, size: 11 }); y += 13;
  for (const l of companyLines(c)) { pen.text(l, L, y, { size: 9 }); y += 11; }
  const contact = [c.phone, c.email].filter(Boolean).join(" · ");
  if (contact) { pen.text(contact, L, y, { size: 8.5, color: MUTED }); y += 11; }

  pen.text("ESTIMATE", R, ry, { bold: true, size: 18, right: true, color: accent });
  const facts: [string, string][] = [
    ...(L0.header.number ? [["Estimate #", String(e.number)] as [string, string]] : []),
    ...(L0.header.dates ? [["Date", usDate(e.issueDate)] as [string, string], ...(e.validUntil ? [["Good until", usDate(e.validUntil)] as [string, string]] : [])] : []),
    ...(L0.header.number ? [["Customer #", String(e.customerNumber)] as [string, string]] : []),
    ...(e.poNumber ? [["PO #", e.poNumber] as [string, string]] : []),
  ];
  let fy = ry + 26;
  for (const [k, v] of facts) { pen.text(k, R - 120, fy, { size: 9, color: MUTED, right: true }); pen.text(v, R, fy, { size: 9, right: true }); fy += 12; }
  const openOffer = !!e.prepay && !e.accepted;
  if (L0.header.amount === "total" && !openOffer) {
    pen.text(e.prepay?.prepaidCents != null ? "Prepaid" : "Total", R - 120, fy + 4, { size: 10, bold: true, right: true });
    pen.text(formatMoney(e.prepay?.prepaidCents ?? e.totalCents), R, fy + 2, { size: 13, bold: true, right: true });
    fy += 16;
  }

  let by = Math.max(y, fy + 4) + 14;
  pen.text("Prepared for", L, by, { size: 8.5, color: MUTED }); by += 11;
  pen.text(e.customerName, L, by, { size: 10.5, bold: true }); by += 13;
  for (const l of e.billTo) { pen.text(l, L, by, { size: 10 }); by += 12; }
  let ty = by + 12;
  if (e.title) { for (const t of wrap(e.title, bold, 12, R - L)) { pen.text(t, L, ty, { size: 12, bold: true }); ty += 15; } ty += 2; }
  if (L0.header.address && e.serviceAddress) { pen.text(`Service address: ${e.serviceAddress}`, L, ty, { size: 9, color: MUTED }); ty += 16; }
  ty += 4;

  const taxed = e.lines.some((l) => l.taxRate > 0);
  const COL = taxed ? { qty: R - 215, price: R - 135, tax: R - 78, amount: R } : { qty: R - 170, price: R - 85, tax: 0, amount: R };
  const room = (h: number) => { if (ty + h > limit) { ty = newPage(); pen.text(`Estimate ${e.number} continued`, L, ty, { size: 9, color: MUTED }); ty += 18; return true; } return false; };
  const heading = (text: string) => { if (!text) return; room(30); pen.text(text, L, ty, { size: 11, bold: true, color: accent }); ty += 15; };
  const header = () => {
    pen.text("Description", L, ty, { size: 8.5, bold: true, color: MUTED });
    pen.text("Qty", COL.qty, ty, { size: 8.5, bold: true, color: MUTED, right: true });
    pen.text("Price", COL.price, ty, { size: 8.5, bold: true, color: MUTED, right: true });
    if (taxed) pen.text("Tax", COL.tax, ty, { size: 8.5, bold: true, color: MUTED, right: true });
    pen.text("Amount", COL.amount, ty, { size: 8.5, bold: true, color: MUTED, right: true });
    ty += 13; pen.line(L, ty - 2, R, { color: accent }); ty += 4;
  };
  /** A table of lines: each package under its name (its season total, and each round's price if the layout says). */
  const table = (lines: PdfEstimate["lines"]) => {
    if (!lines.length) return;
    room(40); header();
    lines.forEach((l, k) => {
      const prev = lines[k - 1];
      const color = l.included ? undefined : MUTED;
      if (l.packageId && (!prev || prev.packageId !== l.packageId)) {
        const mine = lines.filter((x) => x.packageId === l.packageId);
        const total = mine.reduce((s, x) => s + x.amountCents, 0);
        if (room(16)) header();
        const tag = [l.recommended ? "Recommended" : "", l.optional ? (l.included ? "Optional, included" : "Optional, not included") : ""].filter(Boolean).join(" · ");
        pen.text(`${l.packageName ?? "Package"}: ${mine.length} application${mine.length === 1 ? "" : "s"}${tag ? ` (${tag})` : ""}`, L, ty, { size: 9.5, bold: true, color });
        if (L0.program.seasonTotal || !L0.program.roundPrices) pen.text(l.included ? formatMoney(total) : `(${formatMoney(total)})`, COL.amount, ty, { size: 9.5, bold: true, right: true, color });
        ty += 14;
      }
      const tags = l.packageId ? "" : [l.recommended ? "Recommended" : "", l.optional ? (l.included ? "Optional, included" : "Optional, not included") : "", l.visits > 1 ? `${l.visits} visits` : ""].filter(Boolean).join(" · ");
      const indent = l.packageId ? 12 : 0;
      const rows = wrap(l.description, reg, 9.5, COL.qty - L - 40 - indent);
      const height = rows.length * 12 + (tags ? 11 : 0);
      if (room(height)) header();
      rows.forEach((r, i) => pen.text(r, L + indent, ty + i * 12, { size: 9.5, color }));
      if (!l.packageId || L0.program.roundPrices) {
        pen.text(qty(l.quantity), COL.qty, ty, { size: 9.5, right: true, color });
        pen.text(formatMoney(l.unitPriceCents), COL.price, ty, { size: 9.5, right: true, color });
        if (taxed) pen.text(l.taxRate ? formatTaxRate(l.taxRate) : "-", COL.tax, ty, { size: 9.5, right: true, color });
        pen.text(l.included ? formatMoney(l.amountCents) : `(${formatMoney(l.amountCents)})`, COL.amount, ty, { size: 9.5, right: true, color });
      }
      if (tags) pen.text(tags, L, ty + rows.length * 12, { size: 8, color: MUTED });
      ty += height + 5;
    });
    ty += 6;
  };
  const block = (title: string, text: string | null) => {
    if (!text?.trim()) return;
    const rows = wrap(text, reg, 9, R - L);
    room(14 + Math.min(rows.length, 6) * 11);
    if (title) { pen.text(title, L, ty, { size: 9.5, bold: true, color: accent }); ty += 12; }
    for (const r of rows) { if (ty > limit) ty = newPage(); pen.text(r, L, ty, { size: 9 }); ty += 11; }
    ty += 8;
  };
  const prepayCents = e.prepay ? e.totalCents - e.prepay.discountCents : 0;

  for (const s of L0.sections) {
    if (!s.show) continue;
    const head = sectionHeading(s);
    if (s.key === "offer") {
      if (!openOffer) continue;
      // Its own first line, else the standard one with the deadline and the saving filled in.
      const until = e.validUntil ? new Date(`${e.validUntil}T12:00:00Z`).toLocaleDateString("en-US", { month: "long", day: "numeric", year: "numeric", timeZone: "UTC" }) : "the deadline";
      const line = (head || fillLayoutText(OFFER_LINE, { ESTIMATE_VALID_UNTIL: until, PREPAY_SAVINGS: e.prepay!.savings })).trim();
      const rows = wrap(line, bold, 10, R - L - 20);
      const h = rows.length * 13 + 38;
      room(h + 8);
      page.drawRectangle({ x: L, y: H - ty - h, width: R - L, height: h, borderColor: accent, borderWidth: 1, color: rgb(1, 1, 1) });
      let oy = ty + 8;
      for (const r of rows) { pen.text(r, L + 10, oy, { size: 10, bold: true, color: accent }); oy += 13; }
      pen.text("Prepay now", L + 10, oy + 2, { size: 9.5 }); pen.text(formatMoney(prepayCents), R - 10, oy + 2, { size: 9.5, bold: true, right: true }); oy += 13;
      pen.text("Pay as we go", L + 10, oy + 2, { size: 9.5 }); pen.text(formatMoney(e.totalCents), R - 10, oy + 2, { size: 9.5, bold: true, right: true });
      ty += h + 12;
    } else if (s.key === "program") {
      const lines = e.lines.filter((l) => !l.optional);
      if (!lines.length) continue;
      heading(head);
      table(lines);
    } else if (s.key === "addons") {
      const lines = e.lines.filter((l) => l.optional);
      if (!lines.length) continue;
      heading(head);
      if (s.body.trim()) { pen.text(s.body.trim(), L, ty, { size: 9, color: MUTED }); ty += 13; }
      table(lines);
    } else if (s.key === "totals") {
      const totals: [string, string, boolean][] = [];
      if (L0.totals.subtotal) totals.push(["Subtotal", formatMoney(e.subtotalCents), false]);
      if (e.discountCents) totals.push([`Discount (${e.discountPercent}%)`, `-${formatMoney(e.discountCents)}`, false]);
      if (e.taxCents) totals.push([e.taxName || "Sales tax", formatMoney(e.taxCents), false]);
      totals.push(["Total", formatMoney(e.totalCents), true]);
      if (openOffer) { totals.push([`Prepay discount (${e.prepay!.savings})`, `-${formatMoney(e.prepay!.discountCents)}`, false]); totals.push(["If you prepay", formatMoney(prepayCents), true]); }
      if (e.prepay?.prepaidCents != null) totals.push(["Prepaid", formatMoney(e.prepay.prepaidCents), true]);
      room(totals.length * 13 + 24);
      if (head) heading(head);
      pen.line(COL.price - 60, ty, R); ty += 6;
      for (const [k, v, strong] of totals) { pen.text(k, COL.price, ty, { size: 9.5, bold: strong, right: true }); pen.text(v, COL.amount, ty, { size: 9.5, bold: strong, right: true }); ty += 13; }
      if (e.lines.some((l) => l.optional && !l.included)) { pen.text("Amounts in brackets are optional and not in the total.", R, ty + 2, { size: 8, color: MUTED, right: true }); ty += 12; }
      ty += 10;
    } else if (s.key === "notes") block(head, e.customerNotes);
    else if (s.key === "terms") block(head, e.terms);
    else if (s.key === "text") block(head, s.body);
  }

  if (ty + 60 > limit) ty = newPage();
  ty += 6;
  if (e.accepted) {
    pen.text(`Accepted${e.accepted.name ? ` by ${e.accepted.name}` : ""} on ${new Date(e.accepted.at).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" })}`, L, ty, { size: 10, bold: true });
  } else {
    if (e.acceptUrl) { pen.text("Accept online:", L, ty, { size: 9, color: MUTED }); pen.text(e.acceptUrl, L + 68, ty, { size: 9, bold: true }); ty += 22; }
    pen.text("Accepted by", L, ty + 14, { size: 9, color: MUTED }); pen.line(L + 60, ty + 24, L + 300);
    pen.text("Date", L + 320, ty + 14, { size: 9, color: MUTED }); pen.line(L + 345, ty + 24, R);
  }
  return doc.save();
}
