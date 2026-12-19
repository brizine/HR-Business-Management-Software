import { PDFDocument, StandardFonts, type PDFFont } from "pdf-lib";
import { H, IN, LINE, MUTED, Pen, W, safe, wrap } from "./invoicePdf";
import type { RouteSheet, RouteStop } from "./routeSheets";

const L = 0.5 * IN, R = W - 0.5 * IN;
/** Where a stop's words start (the stop number and its box sit to the left). */
const X = L + 34;
const TOP = 0.5 * IN, BOTTOM = H - 0.55 * IN;

const longDay = (d: string) => new Date(`${d}T12:00:00Z`).toLocaleDateString("en-US", { weekday: "long", month: "long", day: "numeric", year: "numeric", timeZone: "UTC" });
const sq = (n: number | null) => (n ? `${Math.round(n).toLocaleString("en-US")} sq ft` : "size not on file");

type Run = { text: string; x: number; size: number; bold?: boolean; muted?: boolean; right?: boolean };
type Row = { runs: Run[]; h: number };

/**
 * Route sheets as a PDF: each tech's day on its own pages, stops in route order with a box to tick,
 * the address, who's there and their phone numbers, each service with its size, and every note.
 */
export async function routeSheetPdf(company: string, sheets: RouteSheet[], o: { after?: (doc: PDFDocument, stopIds: string[]) => Promise<void> } = {}): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  doc.setTitle(`Route sheets ${sheets[0]?.date ?? ""} - ${company}`);
  const reg = await doc.embedFont(StandardFonts.Helvetica);
  const bold = await doc.embedFont(StandardFonts.HelveticaBold);
  if (!sheets.length) {
    const pen = new Pen(doc.addPage([W, H]), reg, bold);
    pen.text("No work orders on this day.", L, TOP, { size: 12 });
    return doc.save();
  }
  for (const s of sheets) {
    drawSheet(doc, reg, bold, company, s);
    // Anything that goes with the sheet (its door hanger bills), in its stop order.
    if (o.after) await o.after(doc, s.stops.map((x) => x.visitId));
  }
  return doc.save();
}

function drawSheet(doc: PDFDocument, reg: PDFFont, bold: PDFFont, company: string, s: RouteSheet) {
  const who = s.employee?.name ?? "Not assigned to anyone";
  let page = doc.addPage([W, H]);
  let pen = new Pen(page, reg, bold);
  let y = TOP;
  let pageNo = 1;
  const header = () => {
    pen.text(pageNo === 1 ? "Route Sheet" : "Route Sheet (continued)", L, y, { size: 16, bold: true });
    pen.text(company, R, y + 2, { size: 9, color: MUTED, right: true });
    y += 22;
    pen.text(who, L, y, { size: 12, bold: true });
    pen.text(longDay(s.date), R, y, { size: 11, right: true });
    y += 16;
    if (pageNo === 1) {
      const hours = s.budgetedHours ? ` · ${s.budgetedHours} budgeted hour${s.budgetedHours === 1 ? "" : "s"}` : "";
      pen.text(`${s.stops.length} stop${s.stops.length === 1 ? "" : "s"}${hours}`, L, y, { size: 9.5, color: MUTED });
      y += 14;
      // The day as planned; the times are estimates.
      if (s.day) { pen.text(`${s.day}. Times are estimates.`, L, y, { size: 9.5, color: MUTED }); y += 14; }
    }
    pen.line(L, y, R, { color: LINE });
    y += 10;
  };
  header();
  for (const stop of s.stops) {
    const rows = stopRows(stop, reg, bold);
    const height = rows.reduce((t, r) => t + r.h, 0) + 12;
    if (y + height > BOTTOM && y > TOP + 60) {
      page = doc.addPage([W, H]); pen = new Pen(page, reg, bold); y = TOP; pageNo++;
      header();
    }
    // The stop's number, and a box to tick when it's done.
    pen.text(String(stop.stop), L, y, { size: 15, bold: true });
    page.drawRectangle({ x: L + 1, y: H - (y + 34), width: 11, height: 11, borderColor: MUTED, borderWidth: 0.8 });
    for (const r of rows) {
      for (const run of r.runs) pen.text(run.text, run.x, y, { size: run.size, bold: run.bold, color: run.muted ? MUTED : undefined, right: run.right });
      y += r.h;
    }
    y += 4;
    pen.line(L, y, R, { color: LINE });
    y += 8;
  }
}

/** A stop as rows of words, wrapped to the page (so its height is known before it's drawn). */
function stopRows(stop: RouteStop, reg: PDFFont, bold: PDFFont): Row[] {
  const rows: Row[] = [];
  const width = R - X;
  const para = (text: string, o: { size?: number; bold?: boolean; muted?: boolean; indent?: number; label?: string } = {}) => {
    const size = o.size ?? 9.5, step = size * 1.3;
    const indent = o.indent ?? 0;
    const labelW = o.label ? bold.widthOfTextAtSize(safe(`${o.label}:`), size) + size * 0.45 : 0;
    const lines = wrap(text, o.bold ? bold : reg, size, width - indent - labelW);
    lines.forEach((t, i) => {
      const runs: Run[] = [];
      if (o.label && i === 0) runs.push({ text: `${o.label}:`, x: X + indent, size, bold: true });
      runs.push({ text: t, x: X + indent + labelW, size, bold: o.bold, muted: o.muted });
      rows.push({ runs, h: step });
    });
  };
  // Time, work order number and map code; budgeted hours at the right.
  const head = [stop.arrive ? `Arrive about ${stop.arrive}` : null, stop.time, stop.number, stop.mapCode ? `Map ${stop.mapCode}` : null, stop.status === "completed" ? "DONE" : stop.status === "on_site" ? "ON SITE" : null].filter(Boolean).join("  ·  ");
  rows.push({ runs: [{ text: head, x: X, size: 9, muted: true }, ...(stop.budgetedHours ? [{ text: `${stop.budgetedHours} h`, x: R, size: 9, muted: true, right: true }] : [])], h: 12 });
  para(stop.address + (stop.propertyName ? `  (${stop.propertyName})` : ""), { size: 11.5, bold: true });
  para([stop.customer.name, ...stop.customer.phones].filter(Boolean).join(" · "), { size: 10 });
  for (const p of stop.people) para([`${p.name} (${p.relation.toLowerCase()})`, ...p.phones, p.notes].filter(Boolean).join(" · "), { size: 9.5 });
  rows.push({ runs: [], h: 3 });
  for (const sv of stop.services) {
    para([sv.name, sv.treatedArea ? `${sq(sv.sqFt)}, ${sv.treatedArea}` : null, sv.treat].filter(Boolean).join(" · "), { size: 10, bold: true });
    if (sv.notes) para(sv.notes, { size: 9, muted: true, indent: 10 });
  }
  if (stop.notes.length) rows.push({ runs: [], h: 3 });
  for (const n of stop.notes) para(n.text, { size: 9.5, label: n.label });
  return rows;
}
