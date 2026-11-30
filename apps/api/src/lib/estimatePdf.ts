import { PDFDocument, rgb, type PDFPage, type RGB } from "pdf-lib";
import { designAccent, formatMoney, formatTaxRate, standardEstimateDesign, type Block, type EmailDesign } from "@crewdesk/shared";
import { color, drawDesign, GREY, htmlParas, INK, PAGE_H, pdfText, plainChunks, roundRect, RULE, num, str, textChunks, type Chunk, type DrawCtx } from "./designPdf";
import { companyLines, qty, usDate, type PdfCompany } from "./invoicePdf";

/**
 * An estimate as a PDF, drawn from its layout's design (Resources → Estimate Layouts): the design's own blocks
 * (logo, pictures, words, buttons…) and the estimate's (its header, the prepay offer box, the program, the
 * add-ons, the totals, notes, terms and where to accept), in the design's order and columns.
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
  prepay?: { savings: string; discountCents: number; prepaidCents: number | null; discountUntil?: string | null } | null;
  /** Its design, words filled in (Crewdesk's standard when there's none). */
  design?: EmailDesign;
  /** Reads a picture the design shows (the company's own). */
  loadImage?: (src: string) => Promise<Buffer | null>;
}

const longDay = (d: string) => new Date(`${d}T12:00:00Z`).toLocaleDateString("en-US", { month: "long", day: "numeric", year: "numeric", timeZone: "UTC" });

export async function estimatePdf(c: PdfCompany, e: PdfEstimate): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  doc.setTitle(`Estimate ${e.number}`);
  const design = e.design ?? standardEstimateDesign();
  const accent = color(designAccent(design)) ?? rgb(0.12, 0.48, 0.23);
  const openOffer = !!e.prepay && !e.accepted;
  const prepayCents = e.prepay ? e.totalCents - e.prepay.discountCents : 0;
  // The company's logo drawn from its own file (the design shows it by address).
  const load = async (src: string) => (e.loadImage ? e.loadImage(src) : null);
  await drawDesign(doc, design, { load, title: `Estimate ${e.number}`, doc: (b, width, ctx) => estimateBlock(b, width, ctx) });
  return doc.save();

  function estimateBlock(b: Block, width: number, ctx: DrawCtx): Chunk[] {
    const p = b.p, k = ctx.scale, fonts = ctx.fonts, fam = ctx.family;
    const reg = fonts.get(fam), bold = fonts.get(fam, true);
    const size = 10.5;
    const text = (t: string, o: { size?: number; bold?: boolean; color?: RGB; align?: string; w?: number; lh?: number } = {}) =>
      plainChunks(t, { fonts, family: fam, size: o.size ?? size, color: o.color ?? INK, lineHeight: o.lh ?? 1.35, align: o.align ?? "left", width: o.w ?? width, gap: 4, bold: o.bold });
    /** Formatted words (bold, italic, colors, links) from a block's settings. */
    const rich = (html: string, o: { size?: number; bold?: boolean; color?: RGB; w?: number; lh?: number } = {}) =>
      textChunks(htmlParas(html, { bold: o.bold, linkColor: accent }), { fonts, family: fam, size: o.size ?? size, color: o.color ?? INK, lineHeight: o.lh ?? 1.3, align: "left", width: o.w ?? width, gap: 4 });
    const hasWords = (html: unknown) => str(html).replace(/<[^>]*>/g, "").replace(/&nbsp;/g, " ").trim() !== "";
    const head = (t: unknown): Chunk[] => (hasWords(t) ? [...rich(str(t), { size: num(p.headingSize, 18, 10, 40) * k, bold: true, color: color(p.headingColor) ?? INK, lh: 1.25 }), { h: 4, draw: () => {} }] : []);
    const put = (page: PDFPage, s: string, x: number, y: number, o: { size?: number; bold?: boolean; color?: RGB; right?: boolean } = {}) => {
      const f = o.bold ? bold : reg, t = pdfText(s), sz = o.size ?? size;
      page.drawText(t, { x: o.right ? x - f.widthOfTextAtSize(t, sz) : x, y: PAGE_H - y - sz, size: sz, font: f, color: o.color ?? INK });
    };
    switch (b.type) {
      case "est_header": {
        const out: Chunk[] = [];
        const facts: [string, string][] = [
          ...(p.number !== false ? [["Estimate #", String(e.number)] as [string, string]] : []),
          ...(p.dates !== false ? [["Date", usDate(e.issueDate)] as [string, string], ...(e.validUntil ? [["Good until", usDate(e.validUntil)] as [string, string]] : [])] : []),
          ...(p.number !== false ? [["Customer #", String(e.customerNumber)] as [string, string]] : []),
          ...(e.poNumber ? [["PO #", e.poNumber] as [string, string]] : []),
        ];
        // Who it's from (left) and the estimate's numbers (right).
        if (p.company !== false) {
          const left = [c.name, ...companyLines(c), [c.phone, c.email].filter(Boolean).join(" · ")].filter(Boolean);
          const h = Math.max(left.length * 12 + 4, 24 + facts.length * 12);
          out.push({ h: h + 10, draw: (page, x, y) => {
            left.forEach((l, i) => put(page, l, x, y + i * 12, { size: i === 0 ? 11 : 9, bold: i === 0, color: i === left.length - 1 && (c.phone || c.email) ? GREY : INK }));
            put(page, "ESTIMATE", x + width, y, { size: 18, bold: true, color: accent, right: true });
            facts.forEach(([kk, v], i) => { put(page, kk, x + width - 90, y + 26 + i * 12, { size: 9, color: GREY, right: true }); put(page, v, x + width, y + 26 + i * 12, { size: 9, right: true }); });
          } });
        } else if (facts.length) {
          out.push({ h: facts.length * 12 + 6, draw: (page, x, y) => facts.forEach(([kk, v], i) => { put(page, `${kk}  ${v}`, x + width, y + i * 12, { size: 9, color: GREY, right: true }); }) });
        }
        // Who it's for.
        out.push({ h: 14 + 13 + e.billTo.length * 12 + 8, draw: (page, x, y) => {
          put(page, "Prepared for", x, y, { size: 8.5, color: GREY });
          put(page, e.customerName, x, y + 11, { size: 10.5, bold: true });
          e.billTo.forEach((l, i) => put(page, l, x, y + 25 + i * 12, { size: 10 }));
          if (p.amount !== "none" && !openOffer) {
            put(page, e.prepay?.prepaidCents != null ? "Prepaid" : "Total", x + width, y, { size: 9, color: GREY, right: true });
            put(page, formatMoney(e.prepay?.prepaidCents ?? e.totalCents), x + width, y + 11, { size: 15, bold: true, right: true });
          }
        } });
        const align = str(p.align) || "left";
        if (e.title) out.push(...text(e.title, { size: num(p.titleSize, 26, 14, 48) * k, bold: true, color: color(p.titleColor) ?? INK, align, lh: 1.2 }));
        if (p.address !== false && e.serviceAddress) out.push(...text(`Service address: ${e.serviceAddress}`, { size: 9, color: color(p.color) ?? GREY, align }));
        if (e.accepted) out.push({ h: 4, draw: () => {} }, ...text(`Accepted${e.accepted.name ? ` by ${e.accepted.name}` : ""} on ${longDay(e.accepted.at.slice(0, 10))}${e.prepay?.prepaidCents != null ? `, prepaid ${formatMoney(e.prepay.prepaidCents)}` : ""}.`, { bold: true, color: accent, align }));
        return out;
      }
      case "est_offer": {
        if (!openOffer) return [];
        const fg = color(p.color) ?? accent;
        const bg = color(p.bg);
        const lines = hasWords(p.heading) ? rich(str(p.heading), { bold: true, color: fg, w: width - 24, size: 11 })
          : text(`Prepay by ${e.validUntil ? longDay(e.validUntil) : "the deadline"} and save ${e.prepay!.savings}.`, { bold: true, color: fg, w: width - 24, size: 11 });
        const ends = e.prepay?.discountUntil ? `The discount covers services done by ${longDay(e.prepay.discountUntil)}.` : null;
        const h = lines.reduce((s, x) => s + x.h, 0) + 44 + (ends ? 14 : 0);
        return [{ h, draw: (page, x, y) => {
          roundRect(page, x, y, width, h, num(p.radius, 10, 0, 30) * k, { fill: bg ?? rgb(1, 1, 1), border: fg, borderWidth: 1 });
          let ly = y + 10;
          for (const l of lines) { l.draw(page, x + 12, ly); ly += l.h; }
          put(page, "Prepay now", x + 12, ly + 4, { color: fg }); put(page, formatMoney(prepayCents), x + width - 12, ly + 4, { bold: true, right: true, color: fg });
          put(page, "Pay as we go", x + 12, ly + 18, { color: fg }); put(page, formatMoney(e.totalCents), x + width - 12, ly + 18, { bold: true, right: true, color: fg });
          if (ends) put(page, ends, x + 12, ly + 32, { size: 8, color: GREY });
        } }];
      }
      case "est_program": case "est_addons": {
        const add = b.type === "est_addons";
        const lines = e.lines.filter((l) => (add ? l.optional : !l.optional));
        if (!lines.length) return [];
        const roundPrices = p.roundPrices !== false, seasonTotal = p.seasonTotal !== false, details = p.lineDetails !== false;
        const taxed = e.lines.some((l) => l.taxRate > 0);
        const R = width;
        const COL = taxed ? { qty: R - 215, price: R - 135, tax: R - 78, amount: R } : { qty: R - 170, price: R - 85, tax: 0, amount: R };
        const out: Chunk[] = [...head(p.heading)];
        if (add && hasWords(p.sub) && !e.accepted) out.push(...rich(str(p.sub), { size: 9, color: GREY }));
        out.push({ h: 17, draw: (page, x, y) => {
          put(page, "Description", x, y, { size: 8.5, bold: true, color: GREY });
          if (roundPrices || lines.some((l) => !l.packageId)) {
            put(page, "Qty", x + COL.qty, y, { size: 8.5, bold: true, color: GREY, right: true });
            put(page, "Price", x + COL.price, y, { size: 8.5, bold: true, color: GREY, right: true });
            if (taxed) put(page, "Tax", x + COL.tax, y, { size: 8.5, bold: true, color: GREY, right: true });
          }
          put(page, "Amount", x + COL.amount, y, { size: 8.5, bold: true, color: GREY, right: true });
          page.drawLine({ start: { x, y: PAGE_H - y - 12 }, end: { x: x + R, y: PAGE_H - y - 12 }, thickness: 0.8, color: accent });
        } });
        lines.forEach((l, i) => {
          const prev = lines[i - 1];
          const muted = l.included ? INK : GREY;
          if (l.packageId && (!prev || prev.packageId !== l.packageId)) {
            const mine = lines.filter((x) => x.packageId === l.packageId);
            const total = mine.reduce((s, x) => s + x.amountCents, 0);
            const tag = [l.recommended ? "Recommended" : "", l.optional ? (l.included ? "Optional, included" : "Optional, not included") : ""].filter(Boolean).join(" · ");
            out.push({ h: 16, draw: (page, x, y) => {
              put(page, `${l.packageName ?? "Package"}: ${mine.length} application${mine.length === 1 ? "" : "s"}${tag ? ` (${tag})` : ""}`, x, y + 2, { bold: true, color: muted, size: 9.5 });
              if (seasonTotal || !roundPrices) put(page, l.included ? formatMoney(total) : `(${formatMoney(total)})`, x + COL.amount, y + 2, { bold: true, right: true, color: muted, size: 9.5 });
            } });
          }
          const tags = l.packageId || !details ? "" : [l.recommended ? "Recommended" : "", l.optional ? (l.included ? "Optional, included" : "Optional, not included") : "", l.visits > 1 ? `${l.visits} visits` : ""].filter(Boolean).join(" · ");
          const indent = l.packageId ? 12 : 0;
          const desc = text(l.description, { size: 9.5, color: muted, w: COL.qty - 40 - indent, lh: 1.25 });
          const dh = desc.reduce((s, x) => s + x.h, 0);
          out.push({ h: dh + (tags ? 11 : 0) + 5, draw: (page, x, y) => {
            let dy = y + 2;
            for (const d of desc) { d.draw(page, x + indent, dy); dy += d.h; }
            if (!l.packageId || roundPrices) {
              put(page, qty(l.quantity), x + COL.qty, y + 2, { size: 9.5, right: true, color: muted });
              put(page, formatMoney(l.unitPriceCents), x + COL.price, y + 2, { size: 9.5, right: true, color: muted });
              if (taxed) put(page, l.taxRate ? formatTaxRate(l.taxRate) : "-", x + COL.tax, y + 2, { size: 9.5, right: true, color: muted });
              put(page, l.included ? formatMoney(l.amountCents) : `(${formatMoney(l.amountCents)})`, x + COL.amount, y + 2, { size: 9.5, right: true, color: muted });
            }
            if (tags) put(page, tags, x, dy, { size: 8, color: GREY });
          } });
        });
        out.push({ h: 6, draw: () => {} });
        return out;
      }
      case "est_totals": {
        const rows: [string, string, boolean][] = [];
        if (p.subtotal !== false) rows.push(["Subtotal", formatMoney(e.subtotalCents), false]);
        if (e.discountCents) rows.push([`Discount (${e.discountPercent}%)`, `-${formatMoney(e.discountCents)}`, false]);
        if (e.taxCents) rows.push([e.taxName || "Sales tax", formatMoney(e.taxCents), false]);
        rows.push(["Total", formatMoney(e.totalCents), true]);
        if (openOffer) { rows.push([`Prepay discount (${e.prepay!.savings})`, `-${formatMoney(e.prepay!.discountCents)}`, false]); rows.push(["If you prepay", formatMoney(prepayCents), true]); }
        if (e.prepay?.prepaidCents != null) rows.push(["Prepaid", formatMoney(e.prepay.prepaidCents), true]);
        const note = e.lines.some((l) => l.optional && !l.included);
        return [{ h: rows.length * 13 + 10 + (note ? 12 : 0), draw: (page, x, y) => {
          page.drawLine({ start: { x: x + width - 220, y: PAGE_H - y - 2 }, end: { x: x + width, y: PAGE_H - y - 2 }, thickness: 0.7, color: RULE });
          rows.forEach(([kk, v, strong], i) => { put(page, kk, x + width - 90, y + 8 + i * 13, { size: 9.5, bold: strong, right: true }); put(page, v, x + width, y + 8 + i * 13, { size: 9.5, bold: strong, right: true }); });
          if (note) put(page, "Amounts in brackets are optional and not in the total.", x + width, y + 10 + rows.length * 13, { size: 8, color: GREY, right: true });
        } }];
      }
      case "est_notes": case "est_terms": {
        const body = b.type === "est_notes" ? e.customerNotes : e.terms;
        if (!body?.trim()) return [];
        return [...head(p.heading), ...text(body, { size: 9.5, color: color(p.color) ?? (b.type === "est_terms" ? GREY : INK) })];
      }
      case "est_accept": {
        if (e.accepted) return [];
        const link = color(p.bg) ?? accent;
        return [{ h: (e.acceptUrl ? 22 : 0) + 34, draw: (page, x, y) => {
          let ay = y;
          if (e.acceptUrl) { put(page, "Accept online:", x, ay, { size: 9, color: GREY }); put(page, e.acceptUrl, x + 68, ay, { size: 9, bold: true, color: link }); ay += 22; }
          put(page, "Accepted by", x, ay + 14, { size: 9, color: GREY });
          page.drawLine({ start: { x: x + 60, y: PAGE_H - ay - 24 }, end: { x: x + Math.min(300, width * 0.55), y: PAGE_H - ay - 24 }, thickness: 0.7, color: RULE });
          put(page, "Date", x + Math.min(320, width * 0.6), ay + 14, { size: 9, color: GREY });
          page.drawLine({ start: { x: x + Math.min(345, width * 0.65), y: PAGE_H - ay - 24 }, end: { x: x + width, y: PAGE_H - ay - 24 }, thickness: 0.7, color: RULE });
        } }];
      }
      default: return [];
    }
  }
}
