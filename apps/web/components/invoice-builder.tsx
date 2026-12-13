"use client";
import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type DragEvent, type ReactNode } from "react";
import {
  BALANCE_PLACES, BALANCE_PLACE_LABELS, COLUMN_LOCKED, CUSTOM_FIELD_TARGET_LABELS, DEFAULT_INVOICE_LAYOUT, DETAIL_HELP, DETAIL_VALUE_WIDTH, INVOICE_LAYOUT_TAGS, LAYOUT_FONTS, LAYOUT_FONT_LABELS, LAYOUT_INK, LAYOUT_SIZES, LAYOUT_SIZE_LABELS,
  LAYOUT_SIZE_SCALE, LOGO_BOX, LOGO_PLACES, LOGO_PLACE_LABELS, MAX_DETAILS, MAX_TEXT_BLOCKS, NOTE_PLACES, NOTE_PLACE_LABELS, PAGE_FOOTER_LINES, PAGE_FOOTER_PAGES, PAGE_FOOTER_GAP, PAGE_FOOTER_QR, PAGE_FOOTER_PAGE_LABELS, SECTION_NAMES,
  PHONE_TEXT_SIZES, PHONE_TEXT_SIZE_LABELS, STUB_INCHES, TABLE_HEADS, TABLE_HEAD_LABELS, TEXT_ALIGNS, TOTAL_KEYS, TOTAL_NAMES, cleanInvoiceLayout, fillTags, formatMoney, formatTaxRate, invoicePageWords, invoicePhoneWords, isFieldKey, layoutTerms, newTextBlock, pageWordAt, sameLayout,
  stubPlan, termsLines, totalHideable, wrapToWidth, unknownLayoutTags, type CustomFieldTarget, type InvoiceLayout, type InvoicePageWords, type LayoutTextBlock,
} from "@crewdesk/shared";
import { API_URL, api, apiBlob, fmtDateTime } from "@/lib/api";
import { useAction, useApi } from "@/lib/hooks";
import { ColorInput, Glyph, Segmented, Stepper } from "./email-builder";
import { Grip, useDragOrder } from "./drag-order";
import { InvoiceView, type PortalInvoice } from "./portal";
import { QrCode } from "./qr";
import { ErrorBox } from "./ui";

/**
 * The invoice layout editor, in the same builder as email templates and estimate layouts: a dark bar on top, Content /
 * Order / Settings on the left, and the invoice on the right. Click any part of the page (or its tile) to change it on
 * the left; drag the middle parts into order; switch to PDF for the real thing. The two addresses and the stub can't
 * move: they're where a #10 double-window envelope and the fold need them. Work is a draft that nothing uses until
 * Publish.
 */

type Version = { id: string; publishedAt: string; by: string | null };
type CustomField = { key: string; name: string; appliesTo: CustomFieldTarget };
type State = {
  published: InvoiceLayout; draft: InvoiceLayout | null; draftAt: string | null; draftBy: string | null;
  everPublished: boolean; publishedAt: string | null; publishedBy: string | null; versions: Version[]; fields: CustomField[];
};
type InvoiceRow = { id: string; number: number | null; customerName: string; totalCents: number };
type Line = { description: string; quantity: number; unitPriceCents: number; amountCents: number; taxRate?: number; serviceDate?: string | null };
/** What the page view draws: the company, and the made-up invoice or a picked one, with everything a layout can show. */
type Data = {
  company: { name: string; legalName: string | null; lines: string[]; phone: string | null; email: string | null; website: string | null; hasLogo: boolean };
  invoice: {
    number: number | null; issueDate: string; dueDate: string; poNumber: string | null; notes: string | null; subtotalCents: number; discountCents: number; totalCents: number; paidCents: number;
    termsDays: number; taxCents?: number; taxName?: string; customerName: string; billTo: string[]; serviceAddress: string | null; customerNumber: number; lines: Line[];
    creditedCents?: number; credits?: { number: number; amountCents: number }[]; payOnline?: string | null; payUrl?: string | null; previousBalanceCents?: number; serviceDates?: string[];
    fields?: Record<string, string>; vars?: Record<string, string>;
  };
};

/* ───────────── The parts of the invoice ───────────── */

type Fixed = "top" | "details" | "billto" | "service" | "lines" | "totals" | "balance" | "notes" | "footer" | "stub" | "pageFooter";
type Part = Fixed | `text:${string}`;
const PARTS: { key: Fixed; label: string; icon: string; help: string; locked?: boolean }[] = [
  { key: "top", label: "Top of the Page", icon: "M3 4h18v16H3zM6 7h5v3H6zM6 13h7M15 7h3", locked: true, help: "Your logo, your name and address, and the title. Your address stays where the top window of a #10 double-window envelope shows it." },
  { key: "details", label: "Details", icon: "M4 5h6M14 5h6M4 10h6M14 10h6M4 15h6M14 15h6M14 20h6", help: "The facts at the top right (invoice number, dates, terms, your custom fields), then the amount due." },
  { key: "billto", label: "Customer Address", icon: "M3 5h18v14H3zM6 10h9M6 13h6", locked: true, help: "The customer's name and billing address, where the envelope's bottom window shows them. It always prints, and it can't be moved." },
  { key: "service", label: "Service Address", icon: "M12 21s-6-5.3-6-10a6 6 0 0 1 12 0c0 4.7-6 10-6 10zM12 13a2 2 0 1 0 0-4 2 2 0 0 0 0 4z", help: "The property the work was done at, above the lines." },
  { key: "lines", label: "Lines", icon: "M3 5h18v14H3zM3 9h18M3 13h18M3 17h18M9 5v14", help: "What was done: the columns, their headings, and how the table looks." },
  { key: "totals", label: "Totals", icon: "M5 3h14v18H5zM8 7h8M8 11h8M8 15h4M14 15h2M8 18h8", help: "Subtotal, discount, tax, total, credit, paid and amount due. Each row shows only on invoices that have it." },
  { key: "balance", label: "Previous Balance", icon: "M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18zM12 7v5l3 3", help: "What the customer still owes on earlier invoices, this invoice, and the two together. Off until turned on." },
  { key: "notes", label: "Notes", icon: "M6 3h9l4 4v14H6zM9 10h7M9 14h7M9 18h4", help: "The notes typed on each invoice, beside or under the totals." },
  { key: "footer", label: "Footer", icon: "M4 3h16v18H4zM7 15h10M7 18h7", help: "Wording after the totals on every invoice: a thank-you, your guarantee, how to reach you." },
  { key: "stub", label: "Payment Stub", icon: "M4 4h16v16H4zM4 13h2M8 13h2M12 13h2M16 13h2M7 16h5M14 16h3", locked: true, help: "The tear-off part at the bottom of the first page, to mail back with a check. It stays on the bottom third, where the page folds." },
  { key: "pageFooter", label: "Bottom Footer", icon: "M4 3h16v18H4zM7 18h10", help: "Wording pinned to the very bottom of the page, in the stub's place, and if you like how to pay online as the stub says it, with its QR code in the bottom left corner and your wording to the right. It prints only while the payment stub is off." },
];
const TEXT_ICON = "M5 5h14M12 5v15M9 20h6";

/* ───────────── The Mobile view: the invoice page online, on a phone ───────────── */

type PhonePart = "look" | "summary" | "facts" | "lines" | "totals" | "notes" | "buttons";
const PHONE_PARTS: { key: PhonePart; label: string; help: string }[] = [
  { key: "look", label: "Colors and Text Size", help: "The amount's color, the pay button's color, the words and the cards, and how big everything is. Left alone, phones get the portal's own colors and size, as computers do." },
  { key: "summary", label: "Amount and Title", help: "The title above the amount due, and what shows under the amount once the invoice is paid or cancelled." },
  { key: "facts", label: "Details", help: "The customer, the service address, the date and the PO number." },
  { key: "lines", label: "Lines", help: "The headings over the lines." },
  { key: "totals", label: "Totals", help: "The rows under the lines. Each shows only on invoices that have it." },
  { key: "notes", label: "Notes", help: "The notes typed on each invoice." },
  { key: "buttons", label: "Buttons", help: "The pay button and the Download PDF button." },
];
/** Which of the online page's words each part of it holds (see PHONE_PAGE_FIELDS). */
/** The portal's own colours, which a phone has until the Mobile view gives it others (globals.css, .pt-page). */
const PORTAL_LOOK: Record<string, string> = { "look.amount": "#3a3a3a", "look.button": "#99c93b", "look.text": "#3a3a3a", "look.card": "#ffffff" };
const inPhonePart = (part: PhonePart, key: string) => (part === "totals" ? key.startsWith("totals.") : part === "look" ? key.startsWith("look.") : ({
  summary: ["title", "paidNote", "voidNote"], facts: ["customer", "customerNumber", "date", "po", "service.show", "service.label"], lines: ["description", "amount"],
  notes: ["notes.show", "notes.label", "notes.align"], buttons: ["pay", "pdf.show", "pdf.label"],
} as Record<string, string[]>)[part]?.includes(key) ?? false);
/** The invoice the page view draws, as the page customers open online has it (one made-up payment for what's been paid). */
function onlineInvoice(d: Data, words: InvoicePageWords, wordsPhone: InvoicePageWords): PortalInvoice {
  const i = d.invoice;
  const credited = i.creditedCents ?? (i.credits ?? []).reduce((sum, c) => sum + c.amountCents, 0);
  const balance = Math.max(0, i.totalCents - i.paidCents - credited);
  return {
    id: "sample", number: i.number ?? 1001, status: balance === 0 ? "paid" : i.paidCents > 0 ? "partial" : "open", issueDate: i.issueDate, dueDate: i.dueDate, poNumber: i.poNumber, notes: i.notes,
    subtotalCents: i.subtotalCents, discountCents: i.discountCents, taxCents: i.taxCents, taxName: i.taxName, totalCents: i.totalCents, paidCents: i.paidCents, balanceCents: balance, pendingCents: 0, overdue: false,
    customer: { id: "sample", number: i.customerNumber, name: i.customerName }, serviceAddress: i.serviceAddress,
    lines: i.lines.map((x) => ({ description: x.description, quantity: x.quantity, unitPriceCents: x.unitPriceCents, amountCents: x.amountCents, serviceDate: x.serviceDate ?? null })),
    payments: i.paidCents > 0 ? [{ id: "paid", amountCents: i.paidCents, refundedCents: 0, method: "card", methodDetail: "Visa ending 4242", receivedOn: i.issueDate, status: "completed" }] : [],
    credits: (i.credits ?? []).map((c) => ({ id: `credit-${c.number}`, number: c.number, description: `Credit memo ${c.number}`, amountCents: c.amountCents })),
    words, wordsPhone,
  };
}
const LOCK = "M6 11h12v10H6zM8 11V7a4 4 0 0 1 8 0v4";
/** A pin: a part that stays in place (it can't be dragged), though everything in it can still be changed. */
const PIN = "M12 17v5M9 3h6l-1 6 3 3H7l3-3z";
const ICON = {
  content: "M4 4h7v7H4zM13 4h7v7h-7zM4 13h7v7H4zM13 13h7v7h-7z", order: "M3 5h18v5H3zM3 14h18v5H3z", settings: "M4 4h16v16H4zM7 8h10M7 12h10M7 16h6",
  eye: "M2 12s4-7 10-7 10 7 10 7-4 7-10 7S2 12 2 12zM12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6z", trash: "M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13M10 11v6M14 11v6", copy: "M8 8h11v12H8zM5 16V4h10",
  close: "M5 5l14 14M19 5L5 19", move: "M12 3v18M3 12h18M12 3l-3 3M12 3l3 3M12 21l-3-3M12 21l3-3M3 12l3-3M3 12l3 3M21 12l-3-3M21 12l-3 3",
  undo: "M9 7L4 12l5 5M4 12h10a6 6 0 0 1 0 12", redo: "M15 7l5 5-5 5M20 12H10a6 6 0 0 0 0 12",
};
const isText = (p: Part | null): p is `text:${string}` => !!p && p.startsWith("text:");
/** The middle section a part belongs to (what moves when it's dragged). */
const sectionOf = (p: Part | null): string | null => (!p ? null : isText(p) ? p : p === "service" || p === "lines" ? "lines" : p === "totals" || p === "notes" ? "totals" : p === "footer" ? "footer" : p === "balance" ? "totals" : null);
const ALIGN_LABELS: Record<(typeof TEXT_ALIGNS)[number], string> = { left: "Left", center: "Centered", right: "Right" };
const alignIcon = (kind: string) => (
  <svg width="18" height="14" viewBox="0 0 18 14" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" aria-hidden="true">
    <path d={kind === "left" ? "M1 2h16M1 7h10M1 12h14" : kind === "center" ? "M1 2h16M4 7h10M2 12h14" : "M1 2h16M7 7h10M3 12h14"} />
  </svg>
);
const blockName = (b: LayoutTextBlock) => `Text: ${b.text.trim().split("\n")[0].slice(0, 30) || "(no words yet)"}`;
const sectionName = (l: InvoiceLayout, s: string) => {
  const b = s.startsWith("text:") ? l.blocks.find((x) => x.id === s.slice(5)) : null;
  return b ? blockName(b) : (SECTION_NAMES as Record<string, string>)[s] ?? s;
};

/* ───────────── The side panel's inputs, in the builder's style ───────────── */

const Section = ({ children }: { children: ReactNode }) => <div className="eb-section">{children}</div>;
const Note = ({ children, warn }: { children: ReactNode; warn?: boolean }) => <p className={`eb-note ib-note${warn ? " warn" : ""}`}>{children}</p>;
function Toggle({ label, checked, onChange, disabled, title }: { label: ReactNode; checked: boolean; onChange: (v: boolean) => void; disabled?: boolean; title?: string }) {
  return <label className="eb-field" title={title}><span>{label}</span><input type="checkbox" className="eb-toggle" checked={checked} disabled={disabled} onChange={(e) => onChange(e.target.checked)} /></label>;
}
function Pick<T extends string>({ label, value, options, labels, onChange }: { label: string; value: T; options: readonly T[]; labels: Record<T, string>; onChange: (v: T) => void }) {
  return <div className="eb-field"><span>{label}</span><select aria-label={label} value={value} onChange={(e) => onChange(e.target.value as T)}>{options.map((o) => <option key={o} value={o}>{labels[o]}</option>)}</select></div>;
}
/** `peek`: while the box is being typed in, the stage shows the invoice as those words are seen (paid, cancelled, a copy). */
function Words({ label, value, onChange, max, placeholder, hint, peek }: { label: string; value: string; onChange: (v: string) => void; max: number; placeholder?: string; hint?: ReactNode; peek?: (on: boolean) => void }) {
  return (
    <div className="eb-field col">
      <label className="eb-addon"><span>{label}</span><input type="text" aria-label={label} maxLength={max} value={value} placeholder={placeholder} onChange={(e) => onChange(e.target.value)}
        onFocus={peek ? () => peek(true) : undefined} onBlur={peek ? () => peek(false) : undefined} /></label>
      {hint && <small>{hint}</small>}
    </div>
  );
}
function Align({ label, value, onChange }: { label: string; value: string; onChange: (v: (typeof TEXT_ALIGNS)[number]) => void }) {
  return <div className="eb-field"><span>{label}</span><Segmented label={label} value={value} onChange={(v) => onChange(v as (typeof TEXT_ALIGNS)[number])} options={TEXT_ALIGNS.map((a) => [a, alignIcon(a), ALIGN_LABELS[a]] as [string, ReactNode, string])} /></div>;
}
/** Wording with the fill-ins an invoice can fill ("Thank you, {{CUSTOMER_FIRST_NAME}}!"). */
function FillIn({ label, value, onChange, max, rows = 4, placeholder }: { label: string; value: string; onChange: (v: string) => void; max: number; rows?: number; placeholder?: string }) {
  const box = useRef<HTMLTextAreaElement>(null);
  const insert = (tag: string) => {
    const el = box.current;
    const at = el ? el.selectionStart ?? value.length : value.length, end = el ? el.selectionEnd ?? at : at;
    onChange(`${value.slice(0, at)}{{${tag}}}${value.slice(end)}`.slice(0, max));
    el?.focus();
  };
  const groups = [...new Set(INVOICE_LAYOUT_TAGS.map((t) => t.group))];
  const bad = unknownLayoutTags(cleanInvoiceLayout({ footer: { show: true, text: value } }));
  return (
    <div className="eb-field col">
      <span>{label}</span>
      <textarea ref={box} className="ib-area" aria-label={label} rows={rows} maxLength={max} value={value} placeholder={placeholder} onChange={(e) => onChange(e.target.value)} />
      <select className="eb-tagpick" aria-label={`Put a fill-in in ${label.toLowerCase()}`} title="Put a fill-in where the cursor is. It becomes the customer's name, the invoice number and so on when the invoice is made." value="" onChange={(e) => { if (e.target.value) insert(e.target.value); }}>
        <option value="">Fill-ins…</option>
        {groups.map((g) => <optgroup key={g} label={g}>{INVOICE_LAYOUT_TAGS.filter((t) => t.group === g).map((t) => <option key={t.tag} value={t.tag}>{t.label}</option>)}</optgroup>)}
      </select>
      {bad.length > 0 && <small className="ib-warn" role="alert">An invoice can&apos;t fill {bad.map((t) => `{{${t}}}`).join(", ")}: {bad.length === 1 ? "it" : "they"} will print as nothing. Pick from Fill-ins instead.</small>}
    </div>
  );
}
/** A list in the panel whose rows are dragged into order. */
function DragList<T>({ items, keyOf, nameOf, onOrder, children }: { items: T[]; keyOf: (x: T) => string; nameOf: (x: T) => string; onOrder: (keys: string[]) => void; children: (x: T) => ReactNode }) {
  const drag = useDragOrder(items.map(keyOf), (next) => onOrder(next));
  return (
    <ul className="ib-list" ref={drag.box}>
      {drag.sorted(items, keyOf).map((x) => <li key={keyOf(x)} {...drag.row(keyOf(x), "ib-li")}><Grip drag={drag} id={keyOf(x)} name={nameOf(x)} />{children(x)}</li>)}
    </ul>
  );
}

/* ───────────── The page, drawn the way the PDF draws it ───────────── */

/** Letter paper in points (72 to the inch), the margins, and the ink the PDF uses. */
const W = 612, H = 792, IN = 72, L = 0.5 * IN, R = W - 0.5 * IN;
const INK = "#1a1f29", MUTED = "#6b7280", RULE = "#d1d6dd", STRIPE = "#f3f5f7";
const FONT_CSS: Record<(typeof LAYOUT_FONTS)[number], string> = { helvetica: "Helvetica, Arial, sans-serif", times: "\"Times New Roman\", Times, serif", courier: "\"Courier New\", Courier, monospace" };
const TEXT_SIZE = { small: 8.5, normal: 10, large: 12 } as const;
const usDate = (iso: string) => { const [y, m, d] = iso.split("-"); return `${Number(m)}/${Number(d)}/${y}`; };
/** How wide text runs at a size (in the same units as the size), measured in the browser with the page's typeface. */
let measureCtx: CanvasRenderingContext2D | null | undefined;
function textWidth(s: string, size: number, family: string, bold = false) {
  if (measureCtx === undefined) measureCtx = typeof document === "undefined" ? null : document.createElement("canvas").getContext("2d");
  if (!measureCtx) return s.length * size * 0.5;
  measureCtx.font = `${bold ? "700 " : ""}${size}px ${family}`;
  return measureCtx.measureText(s).width;
}
const qty = (n: number) => (Number.isInteger(n) ? String(n) : n.toFixed(2));

/** How many lines `text` takes at this size and width (for the bottom footer, which is pinned to the bottom of the page). */
function countLines(text: string, font: string, sizePx: number, widthPx: number, bold = false) {
  if (typeof document === "undefined") return text.split("\n").length;
  const ctx = document.createElement("canvas").getContext("2d");
  if (!ctx) return text.split("\n").length;
  ctx.font = `${bold ? "700 " : ""}${sizePx}px ${font}`;
  let n = 0;
  for (const para of text.split("\n")) {
    let line = "";
    n++;
    for (const word of para.split(/\s+/)) {
      const next = line ? `${line} ${word}` : word;
      if (ctx.measureText(next).width > widthPx && line) { n++; line = word; } else line = next;
    }
  }
  return n;
}

/** One part of the page: picked by a click, outlined while picked, named in a tag. */
function PagePart({ id, sel, pick, label, locked, style, className, children }: { id: Part; sel: Part | null; pick: (p: Part) => void; label: string; locked?: boolean; style: CSSProperties; className?: string; children: ReactNode }) {
  const on = sel === id;
  return (
    <div data-part={id} className={`ib-part${on ? " on" : ""}${className ? ` ${className}` : ""}`} style={style} onClick={(e) => { e.stopPropagation(); pick(id); }}>
      {children}
      <span className="ib-tag" title={locked ? "Stays in place for the envelope window or the fold; its words and settings can still be changed" : undefined}>{locked && <Glyph d={PIN} size={10} />} {label}</span>
    </div>
  );
}

type Drop = number | null;
type Drag = { kind: "move"; section: string } | { kind: "new" } | null;

function Paper({ l, d, scale, sel, pick, structure, logo, drop, setDrop, canDrop, onDropAt, startMove, endDrag, copy }: {
  l: InvoiceLayout; d: Data; scale: number; sel: Part | null; pick: (p: Part) => void; structure: boolean; logo: { w: number; h: number } | null;
  drop: Drop; setDrop: (d: Drop) => void; canDrop: () => boolean; onDropAt: (index: number) => void; startMove: (section: string) => (e: DragEvent) => void; endDrag: () => void;
  /** The title as on a copy (while "On a copy" is being typed in). */
  copy?: boolean;
}) {
  const u = (pt: number) => pt * scale;
  const k = LAYOUT_SIZE_SCALE[l.page.size];
  const z = (n: number) => n * k;
  const inv = d.invoice, c = d.company;
  const font = FONT_CSS[l.page.font];
  const accent = l.page.accent;
  const fill = (t: string) => fillTags(t, inv.vars ?? {});
  const text = (size: number, o: { bold?: boolean; color?: string } = {}): CSSProperties => ({ fontSize: u(size), fontWeight: o.bold ? 700 : 400, color: o.color ?? INK, lineHeight: 1, whiteSpace: "nowrap" });
  const at = (x: number, y: number, more: CSSProperties = {}): CSSProperties => ({ position: "absolute", left: u(x), top: u(y), ...more });
  const atRight = (y: number, more: CSSProperties = {}): CSSProperties => ({ position: "absolute", right: u(W - R), top: u(y), ...more });
  const P = { sel, pick };

  const due = inv.totalCents - inv.paidCents - (inv.creditedCents ?? 0);
  const bal = l.totals.balance;
  const previous = bal.show ? Math.max(0, inv.previousBalanceCents ?? 0) : 0;
  const toPay = bal.show && bal.payTotal ? previous + due : due;
  const balTop = bal.show && bal.place === "top", balTotals = bal.show && bal.place === "totals";

  // The logo, the size the PDF gives it.
  const box = LOGO_BOX[l.header.logo.size];
  const ls = logo ? Math.min(box.w / logo.w, box.h / logo.h) : 0;
  const logoW = logo ? logo.w * ls : 0, logoH = logo ? logo.h * ls : 0;
  const showLogo = l.header.logo.show && c.hasLogo && !!logo;
  const logoImg = <img src={`${API_URL}/company/logo?size=full`} alt="" style={{ width: u(logoW), height: u(logoH), display: "block" }} />;

  // The top right: the title, the details, then the amount due (or the previous balance lines).
  let top = 0.45 * IN;
  if (showLogo && l.header.logo.place === "right") top += logoH + 8;
  const termsOwnLine = l.header.details.some((x) => x.key === "terms" && x.show);
  const serviceDates = [...new Set(inv.serviceDates ?? [])].sort();
  const detail = (key: string): string | null => {
    switch (key) {
      case "number": return inv.number != null ? String(inv.number) : l.header.draftWord || "Draft";
      case "date": return usDate(inv.issueDate);
      case "due": return termsOwnLine ? usDate(inv.dueDate) : `${usDate(inv.dueDate)} (${layoutTerms(l, inv.termsDays)})`;
      case "terms": return layoutTerms(l, inv.termsDays);
      case "customerNumber": return String(inv.customerNumber);
      case "po": return inv.poNumber || null;
      case "serviceDate": return serviceDates.length ? (serviceDates.length === 1 ? usDate(serviceDates[0]) : `${usDate(serviceDates[0])} - ${usDate(serviceDates[serviceDates.length - 1])}`) : null;
      default: return inv.fields?.[key]?.trim() || null;
    }
  };
  // Nothing in the details is cut short: the same rule as the PDF wraps a value too wide for its column, and puts the
  // terms under the due date when they don't fit beside it (measured with the page's typeface, as the PDF does).
  const width9 = (s: string) => textWidth(s, z(9), font);
  const valueLines = (key: string, v: string): string[] =>
    key === "terms" ? termsLines(null, layoutTerms(l, inv.termsDays), DETAIL_VALUE_WIDTH, width9)
    : key === "due" && !termsOwnLine ? termsLines(usDate(inv.dueDate), layoutTerms(l, inv.termsDays), DETAIL_VALUE_WIDTH, width9)
    : wrapToWidth(v, DETAIL_VALUE_WIDTH, width9);
  const details = l.header.details.filter((x) => x.show).map((x) => ({ ...x, value: detail(x.key) }))
    .flatMap((x) => (x.value == null ? [] : [{ ...x, lines: valueLines(x.key, x.value) }]));
  const fy = top + z(26);
  let fyEnd = fy + details.reduce((h, x) => h + z(12) + (x.lines.length - 1) * z(11), 0);
  const amountTop = fyEnd;
  if (balTop) fyEnd += z(4) + 2 * z(13) + z(19); else if (l.header.amountDue.show) fyEnd += z(20);

  // The middle runs from under the windows to just above the stub (or the bottom footer).
  const midTop = Math.max(3.45 * IN, fyEnd + 10);
  const st = H - l.stub.fromBottom * IN;
  const pf = l.pageFooter;
  const pfSize = z(TEXT_SIZE[pf.size]), pfStep = pfSize * 1.3;
  const pfOn = !l.stub.show && pf.show;
  const pfText = pfOn ? fill(pf.text).replace(/\s+$/, "") : "";
  // How to pay online, as the stub says it, in one row at the very bottom with the footer's own wording to its right (as the PDF sets them).
  const pay = pfOn && pf.payOnline && inv.payOnline;
  const pfQr = pay && pf.qr && inv.payUrl ? PAGE_FOOTER_QR : 0;
  const rowH = pay ? (pf.qr ? PAGE_FOOTER_QR : 27) : 0;
  const pfLines = pfText ? (pay ? Math.max(1, Math.floor((rowH + 2) / pfStep)) : Math.min(PAGE_FOOTER_LINES, countLines(pfText, font, u(pfSize), u(R - L)))) : 0;
  const pfTop = H - 0.5 * IN - (pay ? rowH : pfLines * pfStep);
  const footed = pfLines > 0 || !!pay;
  const limit = l.stub.show ? st - 0.28 * IN : footed ? Math.min(H - 0.8 * IN, pfTop - (pf.rule ? 8 : 0) - 0.2 * IN) : H - 0.8 * IN;

  // The lines' columns, from the right edge in, as the PDF sets them.
  const taxed = inv.lines.some((x) => (x.taxRate ?? 0) > 0);
  const dateCol = inv.lines.some((x) => x.serviceDate) ? l.table.columns.find((col) => col.key === "date" && col.show) ?? null : null;
  const shown = l.table.columns.filter((col) => col.show && col.key !== "description" && col.key !== "date" && (col.key !== "tax" || taxed));
  const hasTax = shown.some((col) => col.key === "tax");
  const widths: Record<string, number> = hasTax ? { qty: 40, price: 80, tax: 57, amount: 78 } : { qty: 40, price: 85, tax: 57, amount: 85 };
  const descLabel = l.table.columns.find((col) => col.key === "description")?.label ?? "Description";
  const priceEdge = R - (hasTax ? 135 : 85);
  const bar = l.table.head === "bar";
  const cell = (key: string, x: Line) => (key === "qty" ? qty(x.quantity) : key === "price" ? formatMoney(x.unitPriceCents) : key === "tax" ? (x.taxRate ? formatTaxRate(x.taxRate) : "-") : formatMoney(x.amountCents));
  const th: CSSProperties = { ...text(z(8.5), { bold: true, color: bar ? "#fff" : MUTED }), padding: `${u(3)}px 0 ${u(bar ? 3.5 : 4)}px`, textAlign: "left" };

  const cfg = Object.fromEntries(l.totals.rows.map((x) => [x.key, x]));
  const totals: [string, string, boolean][] = [];
  if (cfg.subtotal.show) totals.push([cfg.subtotal.label, formatMoney(inv.subtotalCents), false]);
  if (inv.discountCents) totals.push([cfg.discount.label, `-${formatMoney(inv.discountCents)}`, false]);
  if (inv.taxCents) {
    const rates = [...new Set(inv.lines.map((x) => x.taxRate ?? 0).filter((x) => x > 0))];
    totals.push([`${cfg.tax.label || inv.taxName || "Sales tax"}${rates.length === 1 ? ` (${formatTaxRate(rates[0])})` : ""}`, formatMoney(inv.taxCents), false]);
  }
  if (cfg.total.show || !balTotals) totals.push([cfg.total.label, formatMoney(inv.totalCents), true]);
  if (cfg.credit.show) for (const cr of inv.credits ?? []) totals.push([`${cfg.credit.label} CR-${cr.number}`, `-${formatMoney(cr.amountCents)}`, false]);
  if (cfg.paid.show && inv.paidCents) totals.push([cfg.paid.label, `-${formatMoney(inv.paidCents)}`, false]);
  if (!balTotals && (inv.paidCents || inv.credits?.length)) totals.push([cfg.due.label, formatMoney(due), true]);
  const balance: [string, string, boolean][] = balTotals ? [[bal.previousLabel, formatMoney(previous), false], [bal.todayLabel, formatMoney(due), false], [bal.totalLabel, formatMoney(previous + due), true]] : [];
  const totalRow = ([label, v, strong]: [string, string, boolean], i: number) => (
    <div key={i} style={{ position: "relative", height: u(z(13)) }}>
      <span style={{ ...text(z(9.5), { bold: strong }), position: "absolute", right: u(R - priceEdge) }}>{label}</span>
      <span style={{ ...text(z(9.5), { bold: strong }), position: "absolute", right: 0 }}>{v}</span>
    </div>
  );
  const notesOn = l.notes.show && !!inv.notes;
  const beside = l.notes.place === "beside";
  const noteWidth = beside ? priceEdge - 115 - L : R - L;

  // Each middle section, or nothing when it has nothing to print (then it takes no room, as on the invoice).
  const ghost = (label: string) => (structure ? <div className="ib-ghost">{label}</div> : null);
  const sections: Record<string, () => ReactNode> = {
    lines: () => (
      <>
        {l.serviceAddress.show && inv.serviceAddress
          ? <PagePart id="service" {...P} label="Service Address" style={{ position: "relative", height: u(z(16)) }}><div style={{ ...text(z(9), { color: MUTED }), textAlign: l.serviceAddress.align }}>{[l.serviceAddress.label, inv.serviceAddress].filter(Boolean).join(": ")}</div></PagePart>
          : ghost("Service address (off)")}
        <PagePart id="lines" {...P} label="Lines" style={{ position: "relative" }}>
          <table className="ib-table" style={{ width: `calc(100% + ${u(8)}px)`, margin: `0 ${-u(4)}px` }}>
            <colgroup>{dateCol && <col style={{ width: u(62 + 4) }} />}<col />{shown.map((col, i) => <col key={col.key} style={{ width: u(widths[col.key] + (i === shown.length - 1 ? 4 : 0)) }} />)}</colgroup>
            <thead>
              <tr style={{ background: bar ? accent : undefined, borderBottom: bar ? undefined : `${u(0.7)}px solid ${RULE}` }}>
                {dateCol && <th style={{ ...th, paddingLeft: u(4) }}>{dateCol.label}</th>}
                <th style={{ ...th, paddingLeft: dateCol ? 0 : u(4) }}>{descLabel}</th>
                {shown.map((col, i) => <th key={col.key} style={{ ...th, textAlign: "right", paddingRight: i === shown.length - 1 ? u(4) : 0 }}>{col.label}</th>)}
              </tr>
            </thead>
            <tbody>
              {inv.lines.map((x, i) => {
                const td: CSSProperties = { ...text(z(9.5)), lineHeight: `${u(z(12))}px`, padding: `${u(i ? 0 : 4)}px 0 ${u(4)}px`, verticalAlign: "top" };
                return (
                  <tr key={i} style={{ background: l.table.stripes && i % 2 === 1 ? STRIPE : undefined }}>
                    {dateCol && <td style={{ ...td, paddingLeft: u(4) }}>{x.serviceDate ? usDate(x.serviceDate) : ""}</td>}
                    <td style={{ ...td, whiteSpace: "pre-line", overflowWrap: "anywhere", paddingLeft: dateCol ? 0 : u(4), paddingRight: u(shown[0]?.key === "qty" ? 0 : 12) }}>{x.description}</td>
                    {shown.map((col, j) => <td key={col.key} style={{ ...td, textAlign: "right", paddingRight: j === shown.length - 1 ? u(4) : 0 }}>{cell(col.key, x)}</td>)}
                  </tr>
                );
              })}
            </tbody>
          </table>
        </PagePart>
      </>
    ),
    totals: () => {
      const rows = (
        <PagePart id="totals" {...P} label="Totals" style={{ position: "relative" }}>
          <div style={{ marginLeft: u(priceEdge - 60 - (beside && notesOn ? L + noteWidth : L)), borderTop: `${u(0.7)}px solid ${RULE}`, height: u(6) }} />
          {totals.map(totalRow)}
        </PagePart>
      );
      const balanceRows = balance.length > 0 && (
        <PagePart id="balance" {...P} label="Previous Balance" style={{ position: "relative" }}>
          {totals.length > 0 && <div style={{ marginLeft: u(priceEdge - 60 - (beside && notesOn ? L + noteWidth : L)), marginTop: u(3), borderTop: `${u(0.7)}px solid ${RULE}`, height: u(6) }} />}
          {balance.map(totalRow)}
        </PagePart>
      );
      const notes = notesOn ? (
        <PagePart id="notes" {...P} label="Notes" style={{ position: "relative", textAlign: l.notes.align, ...(beside ? { paddingTop: u(6) } : { marginTop: u(6) }) }}>
          {l.notes.label && <div style={{ ...text(z(9), { bold: true }), lineHeight: `${u(z(11))}px` }}>{l.notes.label}</div>}
          <div style={{ ...text(z(9)), whiteSpace: "pre-wrap", overflowWrap: "anywhere", lineHeight: `${u(z(11))}px` }}>{inv.notes}</div>
        </PagePart>
      ) : l.notes.show ? null : ghost("Notes (off)");
      return beside && notesOn
        ? <div style={{ display: "grid", gridTemplateColumns: `${u(noteWidth)}px minmax(0, 1fr)`, alignItems: "start" }}>{notes}<div>{rows}{balanceRows}</div></div>
        : <>{rows}{balanceRows}{notes}</>;
    },
    footer: () => {
      const words = l.footer.show ? fill(l.footer.text).trim() : "";
      if (!words) return ghost(l.footer.show ? "Footer (no words yet)" : "Footer (off)");
      return <PagePart id="footer" {...P} label="Footer" style={{ position: "relative" }}><div style={{ ...text(z(8.5), { color: MUTED }), whiteSpace: "pre-wrap", overflowWrap: "anywhere", lineHeight: `${u(z(10))}px`, textAlign: l.footer.align }}>{words}</div></PagePart>;
    },
  };
  const textBlock = (b: LayoutTextBlock) => {
    const size = z(TEXT_SIZE[b.size]), words = fill(b.text).replace(/\s+$/, "");
    const id: Part = `text:${b.id}`;
    // A block with no words yet still shows where it is, so it can be picked and typed into.
    if (!words) return <PagePart id={id} {...P} label="Text" style={{ position: "relative" }}><div className="ib-ghost">Text: type its words on the left</div></PagePart>;
    return (
      <PagePart id={id} {...P} label="Text" style={{ position: "relative" }}>
        <div style={{ ...text(size, { bold: b.bold }), whiteSpace: "pre-wrap", overflowWrap: "anywhere", lineHeight: `${u(size * 1.3)}px`, textAlign: b.align, padding: b.box ? u(8) : 0, border: b.box ? `${u(0.8)}px solid ${RULE}` : undefined }}>{words}</div>
      </PagePart>
    );
  };

  // The middle, top to bottom, with the air the PDF puts between sections.
  const mid = useRef<HTMLDivElement>(null);
  const [overflow, setOverflow] = useState(false);
  useLayoutEffect(() => { const el = mid.current; if (el) setOverflow(el.scrollHeight > el.clientHeight + 2); });
  let before = "";
  const drawn = l.order.map((s) => {
    const b = s.startsWith("text:") ? l.blocks.find((x) => x.id === s.slice(5)) : null;
    const body = b ? textBlock(b) : sections[s]?.();
    if (!body) return { s, el: null, gap: 0 };
    const gap = before && !(before === "lines" && s === "totals") ? 10 : 0;
    before = s;
    return { s, el: body, gap };
  });
  const movable = sectionOf(sel);
  const over = (e: DragEvent<HTMLDivElement>) => {
    if (!canDrop()) return;
    e.preventDefault();
    const kids = [...e.currentTarget.querySelectorAll<HTMLElement>(":scope > [data-sec]")];
    let i = kids.findIndex((x) => { const r = x.getBoundingClientRect(); return e.clientY < r.top + r.height / 2; });
    if (i < 0) i = kids.length;
    const index = Number(kids[i]?.dataset.index ?? l.order.length);
    if (drop !== index) setDrop(index);
  };
  const line = <div className="eb-dropline"><span>Drop it here</span></div>;

  const contact = [l.header.company.phone && c.phone, l.header.company.email && c.email, l.header.company.website && c.website].filter(Boolean).join(" · ");
  return (
    <div className="ib-paper" style={{ width: u(W), height: u(H), fontFamily: font }}>
      {/* Top left: who it's from, in the envelope's top window. */}
      <PagePart id="top" {...P} label="Top of the Page" locked style={at(L, 0.45 * IN)}>
        {showLogo && l.header.logo.place === "left" && <div style={{ marginBottom: u(4) }}>{logoImg}</div>}
        <div style={{ ...text(z(11), { bold: true }), height: u(z(13)) }}>{c.name}</div>
        {l.header.company.address && c.lines.map((x) => <div key={x} style={{ ...text(z(9)), height: u(z(11)) }}>{x}</div>)}
        {contact && <div style={text(z(8.5), { color: MUTED })}>{contact}</div>}
      </PagePart>
      {/* Top right: the title (and the logo, when it sits there). */}
      <PagePart id="top" {...P} label="Top of the Page" locked style={atRight(0.45 * IN, { textAlign: "right" })}>
        {showLogo && l.header.logo.place === "right" && <div style={{ display: "flex", justifyContent: "flex-end", marginBottom: u(8) }}>{logoImg}</div>}
        <div style={{ ...text(z(18), { bold: true, color: accent }), height: u(z(26)) }}>{l.header.title.trim() || "INVOICE"}{copy ? ` (${l.header.copyWord.trim() || "COPY"})` : ""}</div>
      </PagePart>
      <PagePart id="details" {...P} label="Details" style={atRight(fy)}>
        {details.map((x) => (
          <div key={x.key} style={{ display: "flex", justifyContent: "flex-end", height: u(z(12) + (x.lines.length - 1) * z(11)) }}>
            <span style={{ ...text(z(9), { color: MUTED }), marginRight: u(6) }}>{x.label}</span>
            <span style={{ width: u(DETAIL_VALUE_WIDTH), textAlign: "right" }}>
              {x.lines.map((line, i) => (
                <div key={i} style={{ ...text(z(9)), height: i < x.lines.length - 1 ? u(z(11)) : undefined }}>{line}</div>
              ))}
            </span>
          </div>
        ))}
        {!balTop && l.header.amountDue.show && (
          <div style={{ display: "flex", justifyContent: "flex-end", alignItems: "center", height: u(z(20)) }}>
            <span style={{ ...text(z(10), { bold: true }), marginRight: u(6) }}>{l.header.amountDue.label}</span>
            <span style={{ ...text(z(13), { bold: true, color: accent }), width: u(114), textAlign: "right" }}>{formatMoney(toPay)}</span>
          </div>
        )}
        {!details.length && !l.header.amountDue.show && !balTop && <div className="ib-ghost">Details (all off)</div>}
      </PagePart>
      {balTop && (
        <PagePart id="balance" {...P} label="Previous Balance" style={atRight(amountTop + z(4))}>
          {([[bal.previousLabel, previous], [bal.todayLabel, due]] as const).map(([label, cents]) => (
            <div key={label} style={{ display: "flex", justifyContent: "flex-end", height: u(z(13)) }}>
              <span style={{ ...text(z(9.5)), marginRight: u(6) }}>{label}</span><span style={{ ...text(z(9.5)), width: u(114), textAlign: "right" }}>{formatMoney(cents)}</span>
            </div>
          ))}
          <div style={{ display: "flex", justifyContent: "flex-end", alignItems: "center", height: u(z(19)) }}>
            <span style={{ ...text(z(10), { bold: true }), marginRight: u(6) }}>{bal.totalLabel}</span>
            <span style={{ ...text(z(13), { bold: true, color: accent }), width: u(114), textAlign: "right" }}>{formatMoney(previous + due)}</span>
          </div>
        </PagePart>
      )}
      {/* Who it's for, in the envelope's bottom window. */}
      <PagePart id="billto" {...P} label="Customer Address" locked style={at(0.85 * IN, 2.1 * IN)}>
        <div style={{ ...text(z(10.5), { bold: true }), height: u(z(13)) }}>{inv.customerName}</div>
        {inv.billTo.map((x) => <div key={x} style={{ ...text(z(10)), height: u(z(12)) }}>{x}</div>)}
      </PagePart>
      {structure && <div className="ib-zone" style={at(L - 6, midTop - 6, { width: u(R - L + 12), height: u(limit - midTop + 6) })}><span>The middle: drag these into any order</span></div>}
      <div ref={mid} className="ib-mid" style={at(L, midTop, { width: u(R - L), height: u(limit - midTop) })} onDragOver={over} onDragLeave={(e) => { if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setDrop(null); }} onDrop={(e) => { e.preventDefault(); if (drop != null) onDropAt(drop); }}>
        {drawn.map(({ s, el, gap }, i) => (el || drop != null ? (
          <div key={s} data-sec={s} data-index={i} className="ib-sec" style={{ paddingTop: el ? u(gap ?? 0) : 0 }}>
            {drop === i && line}
            {el}
            {el && movable === s && <span className="eb-handle" draggable onDragStart={startMove(s)} onDragEnd={endDrag} title="Drag to move it up or down the page" aria-label="Drag to move"><Glyph d={ICON.move} size={16} /></span>}
          </div>
        ) : null))}
        {drop === l.order.length && line}
      </div>
      {overflow && <div className="ib-more" style={{ top: u(limit - 16) }}>Runs onto a second page: switch to PDF to see it</div>}
      {/* The bottom footer, in the stub's place. */}
      {footed ? (
        <PagePart id="pageFooter" {...P} label="Bottom Footer" style={at(L, pfTop - (pf.rule ? 6 : 0), { width: u(R - L) })}>
          <div style={{ borderTop: pf.rule ? `${u(0.7)}px solid ${RULE}` : undefined, paddingTop: pf.rule ? u(6) : 0 }}>
            {pay ? (
              // One row: the code and the stub's pay-online wording, then the footer's own wording to the right of it.
              <div data-footer-qr style={{ display: "flex", alignItems: "flex-start", height: u(rowH), marginLeft: pfQr ? u(-4) : 0 }}>
                {pfQr > 0 && <QrCode value={inv.payUrl!} size={u(pfQr)} />}
                <div style={{ flex: "none", marginLeft: pfQr ? u(4) : 0, paddingTop: u(2) }} data-footer-pay>
                  <div style={{ ...text(8.5, { color: MUTED }), height: u(11) }}>{pf.payOnlineLabel}</div>
                  <div style={{ ...text(10, { bold: true }), height: u(14) }}>{inv.payOnline}</div>
                  {pfQr > 0 && <div style={text(8.5, { color: MUTED })}>{pf.qrLabel}</div>}
                </div>
                {pfLines > 0 && <div data-footer-words style={{ ...text(pfSize, { color: MUTED }), flex: 1, minWidth: 0, marginLeft: u(PAGE_FOOTER_GAP), paddingTop: u(2), whiteSpace: "pre-wrap", lineHeight: `${u(pfStep)}px`, textAlign: pf.align, maxHeight: u(pfStep * pfLines + 2), overflow: "hidden" }}>{pfText}</div>}
              </div>
            ) : pfLines > 0 && <div style={{ ...text(pfSize, { color: MUTED }), whiteSpace: "pre-wrap", lineHeight: `${u(pfStep)}px`, textAlign: pf.align, maxHeight: u(pfStep * PAGE_FOOTER_LINES + 1), overflow: "hidden" }}>{pfText}</div>}
          </div>
        </PagePart>
      ) : !l.stub.show && structure ? <div className="ib-ghost" style={at(L, H - 0.9 * IN, { width: u(R - L) })}>Bottom footer (off)</div> : null}
      {/* The tear-off stub, on the bottom third of the first page. */}
      {l.stub.show && (
        <PagePart id="stub" {...P} label="Payment Stub" locked style={at(L - 10, st, { width: u(R - L + 20), height: u(H - st - 0.3 * IN) })}>
          <div style={{ borderTop: `${u(0.7)}px dashed ${MUTED}` }} />
          {/* Laid out by the same plan as the PDF: long names, addresses and values wrap, never cut short. */}
          {stubPlan({
            stub: l.stub,
            payableTo: l.stub.payableTo.trim() || c.legalName || c.name, companyName: c.name, companyLines: c.lines,
            payOnline: inv.payOnline ?? null, payUrl: inv.payUrl ?? null, toPayCents: toPay,
            rows: [
              { label: l.stub.customerLabel || "Customer", value: inv.customerName },
              { label: l.stub.customerNoLabel || "Customer #", value: String(inv.customerNumber) },
              { label: l.stub.invoiceNoLabel || "Invoice #", value: inv.number != null ? String(inv.number) : l.header.draftWord || "Draft" },
              { label: l.stub.dueLabel || "Due date", value: usDate(inv.dueDate) },
              { label: l.stub.amountLabel || "Amount due", value: formatMoney(toPay), strong: true },
            ],
            page: { W, H, L, R, IN, st },
          }, (t, size, b) => textWidth(t, size, font, b)).map((op, i) => {
            // The part starts 10 points left of the margin, at the tear-off line.
            const x = (n: number) => u(n - (L - 10)), y = (n: number) => u(n - st);
            if (op.kind === "qr") return <div key={i} style={{ position: "absolute", left: x(op.x), top: y(op.y) }} data-stub-qr="1"><QrCode value={inv.payUrl!} size={u(op.size)} /></div>;
            if (op.kind === "rule") return <div key={i} style={{ position: "absolute", left: x(op.x1), top: y(op.y), width: u(op.x2 - op.x1), borderTop: `${u(0.7)}px solid ${RULE}` }} />;
            const place: CSSProperties = op.right ? { right: u(R + 10 - op.x) } : op.center ? { left: x(op.x), transform: "translateX(-50%)" } : { left: x(op.x) };
            return <div key={i} style={{ ...text(op.size, { bold: op.bold, color: op.muted ? MUTED : undefined }), position: "absolute", top: y(op.y), ...place }}>{op.text}</div>;
          })}
        </PagePart>
      )}
    </div>
  );
}

/* ───────────── The builder ───────────── */

export function InvoiceBuilder() {
  const saved = useApi<State>("/invoice-layout");
  const recent = useApi<{ rows: InvoiceRow[] }>("/invoices?status=all&limit=12");
  const [layout, setLayout] = useState<InvoiceLayout | null>(null);
  const [tab, setTab] = useState<"content" | "order" | "settings">("content");
  const [sel, setSel] = useState<Part | null>(null);
  const [mode, setMode] = useState<"page" | "mobile" | "pdf">("page");
  // While a box whose words only show in one state is typed in, the stage shows that state: a copy's title, or the
  // invoice page online once it's paid or if it's cancelled.
  const [peek, setPeek] = useState<null | "copy" | "paid" | "void">(null);
  const peekOn = (state: "copy" | "paid" | "void") => (on: boolean) => setPeek(on ? state : null);
  /** The part of the online page picked on the Mobile view. */
  const [phonePart, setPhonePart] = useState<PhonePart | null>(null);
  const [structure, setStructure] = useState(false);
  const [previewWith, setPreviewWith] = useState("");
  const [data, setData] = useState<Data | null>(null);
  const [dataError, setDataError] = useState<string | null>(null);
  const [logo, setLogo] = useState<{ w: number; h: number } | null>(null);
  const [pdf, setPdf] = useState<string | null>(null);
  const [drawing, setDrawing] = useState(false);
  const [pdfError, setPdfError] = useState<string | null>(null);
  const [draftNote, setDraftNote] = useState<"" | "saving" | "saved" | "failed">("");
  const [drop, setDrop] = useState<Drop>(null);
  const [scale, setScale] = useState(1.2);
  const act = useAction();
  const drag = useRef<Drag>(null);
  const past = useRef<InvoiceLayout[]>([]);
  const future = useRef<InvoiceLayout[]>([]);
  const [, tick] = useState(0);
  /** What the server last heard, so the same work isn't saved twice. */
  const lastSaved = useRef("");
  /** A draft save on its way, so Publish and Discard can wait for it instead of being overtaken by it. */
  const saving = useRef<Promise<unknown> | null>(null);
  const seq = useRef(0);
  const stage = useRef<HTMLDivElement>(null);

  // Open with the draft if there is one, else what's published.
  useEffect(() => {
    if (!saved.data || layout) return;
    const first = cleanInvoiceLayout(saved.data.draft ?? saved.data.published);
    lastSaved.current = JSON.stringify(first);
    setLayout(first);
  }, [saved.data, layout]);

  // The invoice the page shows: the made-up one, or the one picked.
  useEffect(() => {
    let live = true;
    api<Data>("/invoice-layout/data", { body: { invoiceId: previewWith || null } }).then((x) => { if (live) { setData(x); setDataError(null); } }, (e) => { if (live) setDataError((e as Error).message); });
    return () => { live = false; };
  }, [previewWith]);
  // The logo's own size, so the page gives it the room the PDF does.
  useEffect(() => {
    if (!data?.company.hasLogo) { setLogo(null); return; }
    const img = new Image();
    img.onload = () => setLogo({ w: img.naturalWidth, h: img.naturalHeight });
    img.src = `${API_URL}/company/logo?size=full`;
  }, [data?.company.hasLogo]);

  // The page fits the room it has.
  useEffect(() => {
    const el = stage.current;
    if (!el) return;
    const fit = () => setScale(Math.max(0.75, Math.min(1.5, (el.clientWidth - 56) / W)));
    fit();
    const ro = new ResizeObserver(fit);
    ro.observe(el);
    return () => ro.disconnect();
  }, [layout === null]); // eslint-disable-line react-hooks/exhaustive-deps

  // The PDF: drawn by the same code as every invoice, a moment after the last change, while it's being looked at.
  useEffect(() => {
    if (!layout || mode !== "pdf") return;
    const mine = ++seq.current;
    const t = setTimeout(async () => {
      setDrawing(true);
      try {
        const { blob } = await apiBlob("/invoice-layout/preview", { layout, invoiceId: previewWith || null });
        if (mine !== seq.current) return;
        setPdf((old) => { if (old) URL.revokeObjectURL(old); return URL.createObjectURL(blob); });
        setPdfError(null);
      } catch (e) {
        if (mine === seq.current) setPdfError((e as Error).message);
      } finally {
        if (mine === seq.current) setDrawing(false);
      }
    }, 450);
    return () => clearTimeout(t);
  }, [layout, previewWith, mode]);

  // The draft: kept on the server a little after the typing stops, so nothing is lost by leaving the page.
  useEffect(() => {
    if (!layout) return;
    const text = JSON.stringify(layout);
    if (text === lastSaved.current) return;
    const t = setTimeout(() => {
      setDraftNote("saving");
      saving.current = api<State>("/invoice-layout/draft", { method: "PUT", body: { layout } }).then((next) => {
        lastSaved.current = text;
        saved.setData(next);
        setDraftNote("saved");
      }, () => setDraftNote("failed"));
    }, 1200);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [layout]);

  if (saved.error) return <ErrorBox error={saved.error} />;
  if (!saved.data || !layout) return <p className="muted">Loading…</p>;
  const s = saved.data, l = layout;
  const changed = !sameLayout(l, s.published);

  /** A change, kept for Undo. Words being typed are kept as typed (tidying them would eat the space after a word); the rest is tidied. */
  const apply = (next: InvoiceLayout, tidy = true) => { past.current = [...past.current.slice(-79), l]; future.current = []; setLayout(tidy ? cleanInvoiceLayout(next) : next); };
  const typed = (next: InvoiceLayout) => apply(next, false);
  const undo = () => { const prev = past.current.pop(); if (prev) { future.current.push(l); setLayout(prev); tick((x) => x + 1); } };
  const redo = () => { const next = future.current.pop(); if (next) { past.current.push(l); setLayout(next); tick((x) => x + 1); } };
  /** Loads a layout into the editor, as work in progress. */
  const open = (next: InvoiceLayout) => { apply(next); setSel(null); };

  const pick = (p: Part | null) => {
    setSel(p);
    if (p) setTab("content");
    if (p) requestAnimationFrame(() => stage.current?.querySelector(`[data-part="${p}"]`)?.scrollIntoView({ block: "nearest", behavior: "smooth" }));
  };
  const addText = (index = l.order.length) => {
    if (l.blocks.length >= MAX_TEXT_BLOCKS) return;
    const b = newTextBlock();
    const order = [...l.order];
    order.splice(index, 0, `text:${b.id}`);
    apply({ ...l, blocks: [...l.blocks, b], order });
    pick(`text:${b.id}`);
  };
  const moveSection = (section: string, index: number) => {
    const from = l.order.indexOf(section);
    if (from < 0) return;
    const rest = l.order.filter((x) => x !== section);
    const to = from < index ? index - 1 : index;
    rest.splice(to, 0, section);
    if (rest.join() !== l.order.join()) apply({ ...l, order: rest });
  };
  const endDrag = () => { drag.current = null; setDrop(null); };
  const onDropAt = (index: number) => {
    const d = drag.current;
    endDrag();
    if (d?.kind === "new") addText(index);
    else if (d?.kind === "move") moveSection(d.section, index);
  };
  const startMove = (section: string) => (e: DragEvent) => { drag.current = { kind: "move", section }; e.dataTransfer.effectAllowed = "move"; e.dataTransfer.setData("text/plain", section); e.stopPropagation(); };

  const publish = () => act.run(async () => {
    await saving.current;
    const next = await api<State>("/invoice-layout/publish", { body: { layout: l } });
    lastSaved.current = JSON.stringify(cleanInvoiceLayout(next.published));
    saved.setData(next);
    setLayout(cleanInvoiceLayout(next.published));
    setDraftNote("");
  });
  const discard = () => confirm("Throw away the changes that aren't on invoices yet?") && act.run(async () => {
    await saving.current;
    const next = await api<State>("/invoice-layout/draft", { method: "DELETE" });
    lastSaved.current = JSON.stringify(cleanInvoiceLayout(next.published));
    saved.setData(next);
    past.current = []; future.current = [];
    setLayout(cleanInvoiceLayout(next.published));
    setSel(null);
    setDraftNote("");
  });
  const startFrom = (value: string) => {
    if (value === "crewdesk") {
      if (!confirm("Start again from Crewdesk's own layout? Your footer and \"payable to\" are kept. Nothing changes on invoices until you publish.")) return;
      const base = cleanInvoiceLayout({});
      open({ ...base, footer: { ...base.footer, text: l.footer.text }, stub: { ...base.stub, payableTo: l.stub.payableTo } });
      return;
    }
    const v = s.versions.find((x) => x.id === value);
    if (v && confirm("Open this layout in the editor? What's on the page now is replaced. Invoices don't change until you publish.")) act.run(async () => open((await api<{ layout: InvoiceLayout }>(`/invoice-layout/versions/${v.id}`)).layout));
  };

  /* What's on, for the tiles */
  const on: Record<Fixed, boolean> = {
    top: true, details: l.header.details.some((x) => x.show) || l.header.amountDue.show, billto: true, service: l.serviceAddress.show, lines: true, totals: true,
    balance: l.totals.balance.show, notes: l.notes.show, footer: l.footer.show && !!l.footer.text.trim(), stub: l.stub.show, pageFooter: !l.stub.show && l.pageFooter.show && (!!l.pageFooter.text.trim() || l.pageFooter.payOnline),
  };
  const badTags = unknownLayoutTags(cleanInvoiceLayout(l));

  /* The properties of the picked part */
  const fieldName = (key: string) => s.fields.find((f) => f.key === key);
  const unused = s.fields.filter((f) => !l.header.details.some((x) => x.key === f.key));
  const setBlock = (id: string, patch: Partial<LayoutTextBlock>, tidy = false) => apply({ ...l, blocks: l.blocks.map((b) => (b.id === id ? { ...b, ...patch } : b)) }, tidy);
  const numbers = l.table.columns.filter((col) => col.key !== "description" && col.key !== "date");
  const description = l.table.columns.find((col) => col.key === "description")!;
  const dateCol = l.table.columns.find((col) => col.key === "date")!;
  const setCol = (key: string, patch: { show?: boolean; label?: string }, tidy = true) => apply({ ...l, table: { ...l.table, columns: l.table.columns.map((col) => (col.key === key ? { ...col, ...patch } : col)) } }, tidy);

  /* The Mobile view: the online page's words and switches for phones only, over the computer's. */
  const pageWords = invoicePageWords(l);
  const phoneWords = invoicePhoneWords(l) ?? pageWords;
  const own = l.m ?? {};
  const setPhone = (key: string, value: string | boolean, tidy = true) => {
    const m = { ...own };
    if (pageWordAt(pageWords, key) === value) delete m[key]; else m[key] = value;
    apply({ ...l, m: Object.keys(m).length ? m : undefined }, tidy);
  };
  const resetPhone = (keys: string[]) => {
    const m = { ...own };
    for (const k of keys) delete m[k];
    apply({ ...l, m: Object.keys(m).length ? m : undefined });
  };
  /** A setting with a phone value of its own says so, with the way back to the computer's. */
  const phoneMark = (keys: string[], el: ReactNode, key: string) => {
    const mine = keys.filter((k) => k in own);
    return mine.length ? (
      <div key={key} className="eb-phone-own">
        {el}
        <div className="eb-phone-mark"><span>Phones only</span><button type="button" onClick={() => resetPhone(mine)}>Use the computer&apos;s</button></div>
      </div>
    ) : <div key={key}>{el}</div>;
  };
  const phoneWord = (key: string, label: string, max: number, hint?: ReactNode, placeholder?: string) =>
    phoneMark([key], <Words label={label} max={max} value={String(pageWordAt(phoneWords, key) ?? "")} placeholder={placeholder} hint={hint} onChange={(v) => setPhone(key, v, false)}
      peek={key === "paidNote" ? peekOn("paid") : key === "voidNote" ? peekOn("void") : undefined} />, key);
  const phoneFlag = (key: string, label: string) => phoneMark([key], <Toggle label={label} checked={pageWordAt(phoneWords, key) === true} onChange={(v) => setPhone(key, v)} />, key);
  const phoneColor = (key: string, label: string) => phoneMark([key], (
    <div className="eb-field"><span>{label}</span><ColorInput label={label} solid value={String(pageWordAt(phoneWords, key) || PORTAL_LOOK[key])} onChange={(v) => { if (/^#[0-9a-f]{6}$/i.test(v)) setPhone(key, v.toLowerCase()); }} /></div>
  ), key);
  const phoneProperties = (p: PhonePart): ReactNode => {
    switch (p) {
      case "look": return <>
        <Section>COLORS</Section>
        {phoneColor("look.amount", "Amount due")}
        {phoneColor("look.button", "Pay button")}
        <Note>The button&apos;s words turn black or white, whichever reads on it.</Note>
        {phoneColor("look.text", "Words")}
        {phoneColor("look.card", "Cards")}
        <Section>TEXT SIZE</Section>
        {phoneMark(["look.size"], <Pick label="Text size" value={(phoneWords.look.size || "normal") as (typeof PHONE_TEXT_SIZES)[number]} options={PHONE_TEXT_SIZES} labels={PHONE_TEXT_SIZE_LABELS} onChange={(v) => setPhone("look.size", v)} />, "look.size")}
        <Note>Everything on the invoice grows or shrinks with it: the amount, the lines and the buttons.</Note>
      </>;
      case "summary": return <>
        {phoneWord("title", "Title", 30, `Above the amount: "${phoneWords.title} 1001".`)}
        {phoneWord("paidNote", "Once it's paid", 80, undefined, "Paid in full. Thank you!")}
        {phoneWord("voidNote", "If it's cancelled", 80, undefined, "This invoice was cancelled.")}
      </>;
      case "facts": return <>
        {phoneWord("customer", "Customer", 40)}
        {phoneWord("customerNumber", "Customer number", 40, "After the customer's name.")}
        {phoneWord("date", "Date", 40)}
        {phoneWord("po", "PO number", 40, "On invoices that have one.")}
        {phoneFlag("service.show", "Service address")}
        {phoneWords.service.show && phoneWord("service.label", "Called", 40)}
      </>;
      case "lines": return <>
        {phoneWord("description", "Description heading", 24)}
        {phoneWord("amount", "Amount heading", 24)}
      </>;
      case "totals": return <>
        {TOTAL_KEYS.map((k) => (
          <div key={k}>
            <Section>{TOTAL_NAMES[k].toUpperCase()}</Section>
            {totalHideable(l, k) && phoneFlag(`totals.${k}.show`, "Show this row")}
            {phoneWord(`totals.${k}.label`, "Called", 40, k === "tax" ? "Left blank, it's the name sales tax has in Settings." : undefined)}
          </div>
        ))}
      </>;
      case "notes": return <>
        {phoneFlag("notes.show", "Show the notes")}
        {phoneWords.notes.show && <>
          {phoneWord("notes.label", "Heading", 40, "Left blank, there's no heading.")}
          {phoneMark(["notes.align"], <Align label="Align" value={phoneWords.notes.align} onChange={(v) => setPhone("notes.align", v)} />, "notes.align")}
        </>}
      </>;
      case "buttons": return <>
        {phoneWord("pay", "Pay button", 30, `Before the amount: "${phoneWords.pay} $120.00".`)}
        {phoneFlag("pdf.show", "Download PDF button")}
        {phoneWords.pdf.show && phoneWord("pdf.label", "Called", 40)}
      </>;
    }
  };
  const phonePartInfo = phonePart ? PHONE_PARTS.find((x) => x.key === phonePart) : null;
  const phoneCount = Object.keys(own).length;
  const asIs = data ? onlineInvoice(data, pageWords, phoneWords) : null;
  const online = asIs && (peek === "paid" || peek === "void")
    ? { ...asIs, status: peek, ...(peek === "paid" ? { paidCents: asIs.totalCents, balanceCents: 0 } : {}) }
    : asIs;

  const properties = (p: Part): ReactNode => {
    if (isText(p)) {
      const b = l.blocks.find((x) => x.id === p.slice(5));
      if (!b) return null;
      return (
        <>
          <FillIn label="Words" value={b.text} max={1500} rows={5} onChange={(text) => setBlock(b.id, { text })} placeholder="A guarantee, a seasonal offer, how to reach you…" />
          <Section>LOOK</Section>
          <Align label="Align" value={b.align} onChange={(align) => setBlock(b.id, { align }, true)} />
          <Pick label="Size" value={b.size} options={LAYOUT_SIZES} labels={LAYOUT_SIZE_LABELS} onChange={(size) => setBlock(b.id, { size }, true)} />
          <Toggle label="Bold" checked={b.bold} onChange={(bold) => setBlock(b.id, { bold }, true)} />
          <Toggle label="In a box" checked={b.box} onChange={(box) => setBlock(b.id, { box }, true)} />
        </>
      );
    }
    switch (p) {
      case "top": return (
        <>
          <Section>LOGO</Section>
          <Toggle label="Show your logo" checked={l.header.logo.show} onChange={(show) => apply({ ...l, header: { ...l.header, logo: { ...l.header.logo, show } } })} />
          {l.header.logo.show && <>
            <Pick label="Logo size" value={l.header.logo.size} options={LAYOUT_SIZES} labels={LAYOUT_SIZE_LABELS} onChange={(size) => apply({ ...l, header: { ...l.header, logo: { ...l.header.logo, size } } })} />
            <Pick label="Logo sits" value={l.header.logo.place} options={LOGO_PLACES} labels={LOGO_PLACE_LABELS} onChange={(place) => apply({ ...l, header: { ...l.header, logo: { ...l.header.logo, place } } })} />
            {data && !data.company.hasLogo && <Note>There&apos;s no logo yet: add one in Settings → Company Info.</Note>}
            {l.header.logo.place === "left" && l.header.logo.size === "large" && <Note warn>A large logo above your address can push the address below the envelope&apos;s window. Put it on the right, or check the PDF against an envelope.</Note>}
          </>}
          <Section>YOUR LINES (TOP LEFT)</Section>
          <Note>Your name always shows.</Note>
          {(["address", "phone", "email", "website"] as const).map((key) => (
            <Toggle key={key} label={key.charAt(0).toUpperCase() + key.slice(1)} checked={l.header.company[key]} onChange={(v) => apply({ ...l, header: { ...l.header, company: { ...l.header.company, [key]: v } } })} />
          ))}
          <Section>TITLE</Section>
          <Words label="Title" max={30} value={l.header.title} placeholder="INVOICE" onChange={(title) => typed({ ...l, header: { ...l.header, title } })} hint="The accent color (Settings) colors it." />
          <Words label="On a copy" max={20} value={l.header.copyWord} placeholder="COPY" peek={peekOn("copy")} onChange={(copyWord) => typed({ ...l, header: { ...l.header, copyWord } })} hint={`After the title on a copy: "${l.header.title || "INVOICE"} (${l.header.copyWord || "COPY"})".`} />
        </>
      );
      case "details": return (
        <>
          <Section>DETAILS</Section>
          <Note>Switch each on or off, rename it, and drag it into order. A detail with nothing to show is left off that invoice.</Note>
          <div className="eb-field col">
            <DragList items={l.header.details} keyOf={(x) => x.key} nameOf={(x) => x.label} onOrder={(keys) => apply({ ...l, header: { ...l.header, details: keys.map((key) => l.header.details.find((x) => x.key === key)!) } })}>
              {(x) => {
                const f = isFieldKey(x.key) ? fieldName(x.key) : null;
                const what = f ? `Your custom field "${f.name}" (${CUSTOM_FIELD_TARGET_LABELS[f.appliesTo].toLowerCase()})` : (DETAIL_HELP as Record<string, string>)[x.key] ?? "";
                const change = (patch: Partial<typeof x>, tidy = true) => apply({ ...l, header: { ...l.header, details: l.header.details.map((y) => (y.key === x.key ? { ...y, ...patch } : y)) } }, tidy);
                return (
                  <>
                    <input type="checkbox" className="eb-toggle" checked={x.show} onChange={(e) => change({ show: e.target.checked })} aria-label={`Show ${x.label}`} title={what} />
                    <input type="text" value={x.label} maxLength={40} onChange={(e) => change({ label: e.target.value }, false)} aria-label={`Label for ${x.label}`} title={what} />
                    {f ? <button type="button" className="eb-x" title="Take this field off the invoice" aria-label={`Remove ${x.label}`} onClick={() => apply({ ...l, header: { ...l.header, details: l.header.details.filter((y) => y.key !== x.key) } })}>×</button> : <span className="ib-x-pad" />}
                  </>
                );
              }}
            </DragList>
            {unused.length > 0 && l.header.details.length < MAX_DETAILS && (
              <select aria-label="Add one of your custom fields" value="" onChange={(e) => { const f = s.fields.find((x) => x.key === e.target.value); if (f) apply({ ...l, header: { ...l.header, details: [...l.header.details, { key: f.key, label: f.name, show: true }] } }); }}>
                <option value="">Add one of your custom fields…</option>
                {(["invoice", "customer", "property"] as const).map((t) => {
                  const mine = unused.filter((f) => f.appliesTo === t);
                  return mine.length ? <optgroup key={t} label={CUSTOM_FIELD_TARGET_LABELS[t]}>{mine.map((f) => <option key={f.key} value={f.key}>{f.name}</option>)}</optgroup> : null;
                })}
              </select>
            )}
          </div>
          <Section>WORDS IN THE DETAILS</Section>
          <Words label="Terms, due on receipt" max={40} value={l.header.termsReceipt} placeholder="Due on receipt" onChange={(termsReceipt) => typed({ ...l, header: { ...l.header, termsReceipt } })} />
          <Words label="Terms, with days to pay" max={40} value={l.header.termsNet} placeholder="Net {days}" onChange={(termsNet) => typed({ ...l, header: { ...l.header, termsNet } })} hint={`{days} is the number of days: "${layoutTerms(l, 30)}". They print in brackets after the due date, on the lines under it when they don't fit beside it.`} />
          <Words label="In place of a draft's number" max={20} value={l.header.draftWord} placeholder="Draft" onChange={(draftWord) => typed({ ...l, header: { ...l.header, draftWord } })} />
          <Section>AMOUNT DUE</Section>
          {l.totals.balance.show && l.totals.balance.place === "top" ? <Note>The previous balance lines print here instead. Change that under Previous Balance.</Note> : <>
            <Toggle label="Show the amount due" checked={l.header.amountDue.show} onChange={(show) => apply({ ...l, header: { ...l.header, amountDue: { ...l.header.amountDue, show } } })} />
            {l.header.amountDue.show && <Words label="Called" max={30} value={l.header.amountDue.label} onChange={(label) => typed({ ...l, header: { ...l.header, amountDue: { ...l.header.amountDue, label } } })} />}
          </>}
        </>
      );
      case "billto": return <Note>Nothing to change here: the customer&apos;s name and billing address (or the service address when there&apos;s no billing address) always print where the envelope&apos;s bottom window shows them.</Note>;
      case "service": return (
        <>
          <Toggle label="Show the service address" checked={l.serviceAddress.show} onChange={(show) => apply({ ...l, serviceAddress: { ...l.serviceAddress, show } })} />
          {l.serviceAddress.show && <Words label="Called" max={40} value={l.serviceAddress.label} onChange={(label) => typed({ ...l, serviceAddress: { ...l.serviceAddress, label } })} hint="Blank: just the address." />}
          {l.serviceAddress.show && <Align label="Align" value={l.serviceAddress.align} onChange={(align) => apply({ ...l, serviceAddress: { ...l.serviceAddress, align } })} />}
        </>
      );
      case "lines": return (
        <>
          <Section>COLUMNS</Section>
          <Note>The service date and the description come first; drag the rest into order. Amount always shows; Tax shows only on invoices with a taxed line.</Note>
          <div className="eb-field col">
            <ul className="ib-list">
              <li className="ib-li"><span className="ib-x-pad" /><input type="checkbox" className="eb-toggle" checked={dateCol.show} onChange={(e) => setCol("date", { show: e.target.checked })} aria-label={`Show ${dateCol.label}`} title="Each line's day: when its work order was done" /><input type="text" value={dateCol.label} maxLength={24} onChange={(e) => setCol("date", { label: e.target.value }, false)} aria-label="Heading for the service date" /></li>
              <li className="ib-li"><span className="ib-x-pad" /><input type="checkbox" className="eb-toggle" checked disabled aria-label="The description always shows" /><input type="text" value={description.label} maxLength={24} onChange={(e) => setCol("description", { label: e.target.value }, false)} aria-label="Heading for the description" /></li>
            </ul>
            <DragList items={numbers} keyOf={(x) => x.key} nameOf={(x) => x.label} onOrder={(keys) => apply({ ...l, table: { ...l.table, columns: [dateCol, description, ...keys.map((key) => numbers.find((x) => x.key === key)!)] } })}>
              {(x) => (
                <>
                  <input type="checkbox" className="eb-toggle" checked={x.show} disabled={COLUMN_LOCKED.includes(x.key)} onChange={(e) => setCol(x.key, { show: e.target.checked })} aria-label={`Show ${x.label}`} title={COLUMN_LOCKED.includes(x.key) ? "The amount always shows" : undefined} />
                  <input type="text" value={x.label} maxLength={24} onChange={(e) => setCol(x.key, { label: e.target.value }, false)} aria-label={`Heading for ${x.label}`} />
                </>
              )}
            </DragList>
          </div>
          <Section>LOOK</Section>
          <Pick label="Headings" value={l.table.head} options={TABLE_HEADS} labels={TABLE_HEAD_LABELS} onChange={(head) => apply({ ...l, table: { ...l.table, head } })} />
          <Toggle label="Shade every other line" checked={l.table.stripes} onChange={(stripes) => apply({ ...l, table: { ...l.table, stripes } })} />
          <Words label="On a later page" max={30} value={l.table.continuedWord} placeholder="continued" onChange={(continuedWord) => typed({ ...l, table: { ...l.table, continuedWord } })} hint={`Above the lines when they run onto another page: "${l.header.title ? l.header.title[0] + l.header.title.slice(1).toLowerCase() : "Invoice"} 1001 ${l.table.continuedWord || "continued"}".`} />
          <Note>The colored bar uses the accent color (Settings). The service address above the lines is its own part: click it on the page.</Note>
        </>
      );
      case "totals": return (
        <>
          <Section>ROWS</Section>
          <Note>Discount, tax, credit and paid only show on invoices that have them. {l.totals.balance.show && l.totals.balance.place === "totals" ? "With the previous balance lines under the totals, Today's Amount takes the place of Amount due, and Total can be left off." : "Total and Amount due always show."}</Note>
          <div className="eb-field col">
            <ul className="ib-list">
              {l.totals.rows.map((x) => {
                const hideable = totalHideable(l, x.key);
                return (
                  <li key={x.key} className="ib-li">
                    <input type="checkbox" className="eb-toggle" checked={x.show} disabled={!hideable} aria-label={`Show ${TOTAL_NAMES[x.key]}`} title={hideable ? undefined : "Always shows when the invoice has it"}
                      onChange={(e) => apply({ ...l, totals: { ...l.totals, rows: l.totals.rows.map((y) => (y.key === x.key ? { ...y, show: e.target.checked } : y)) } })} />
                    <span className="ib-name">{TOTAL_NAMES[x.key]}</span>
                    <input type="text" value={x.label} maxLength={40} aria-label={`Label for ${TOTAL_NAMES[x.key]}`} placeholder={x.key === "tax" ? "Its name in billing settings" : undefined}
                      onChange={(e) => typed({ ...l, totals: { ...l.totals, rows: l.totals.rows.map((y) => (y.key === x.key ? { ...y, label: e.target.value } : y)) } })} />
                  </li>
                );
              })}
            </ul>
          </div>
          <Note>The previous balance and the notes are their own parts: click them on the page, or their tiles.</Note>
        </>
      );
      case "balance": {
        const b = l.totals.balance;
        const setBal = (patch: Partial<typeof b>, tidy = true) => apply({ ...l, totals: { ...l.totals, balance: { ...b, ...patch } } }, tidy);
        return (
          <>
            <Toggle label="Show the previous balance" checked={b.show} onChange={(show) => setBal({ show })} />
            <Note>What the customer still owes on their earlier sent invoices when this one is printed (so it goes down as they pay), this invoice&apos;s amount, and the two together.</Note>
            {b.show && <>
              <Section>WORDING</Section>
              <Words label="Owed from before" max={40} value={b.previousLabel} onChange={(previousLabel) => setBal({ previousLabel }, false)} />
              <Words label="This invoice" max={40} value={b.todayLabel} onChange={(todayLabel) => setBal({ todayLabel }, false)} />
              <Words label="The two together" max={40} value={b.totalLabel} onChange={(totalLabel) => setBal({ totalLabel }, false)} />
              <Section>WHERE</Section>
              <Pick label="These lines print" value={b.place} options={BALANCE_PLACES} labels={BALANCE_PLACE_LABELS} onChange={(place) => setBal({ place })} />
              <Toggle label={b.place === "top" ? "The stub asks for the total due" : "The amount due (top and stub) is the total due"} checked={b.payTotal} onChange={(payTotal) => setBal({ payTotal })} title="Off: this invoice's amount alone" />
            </>}
          </>
        );
      }
      case "notes": return (
        <>
          <Toggle label="Show the notes typed on the invoice" checked={l.notes.show} onChange={(show) => apply({ ...l, notes: { ...l.notes, show } })} />
          {l.notes.show && <>
            <Words label="Heading" max={40} value={l.notes.label} placeholder="None" onChange={(label) => typed({ ...l, notes: { ...l.notes, label } })} hint="Optional: a word or two above the notes." />
            <Pick label="Notes sit" value={l.notes.place} options={NOTE_PLACES} labels={NOTE_PLACE_LABELS} onChange={(place) => apply({ ...l, notes: { ...l.notes, place } })} />
            <Align label="Align" value={l.notes.align} onChange={(align) => apply({ ...l, notes: { ...l.notes, align } })} />
          </>}
          <Note>Invoices with no notes typed leave this out.</Note>
        </>
      );
      case "footer": return (
        <>
          <Toggle label="Show a footer on every invoice" checked={l.footer.show} onChange={(show) => apply({ ...l, footer: { ...l.footer, show } })} />
          {l.footer.show && <>
            <FillIn label="Footer" value={l.footer.text} max={1000} onChange={(text) => typed({ ...l, footer: { ...l.footer, text } })} placeholder="Thank you! All program applications are guaranteed…" />
            <Align label="Align" value={l.footer.align} onChange={(align) => apply({ ...l, footer: { ...l.footer, align } })} />
          </>}
          <Note>It follows the totals; drag it to another place on the page, or use Order. A footer pinned to the very bottom of the page is the Bottom Footer.</Note>
        </>
      );
      case "stub": {
        const st = l.stub;
        const setStub = (patch: Partial<typeof st>, tidy = true) => apply({ ...l, stub: { ...st, ...patch } }, tidy);
        return (
          <>
            <Toggle label="Print the tear-off stub" checked={st.show} onChange={(show) => setStub({ show })} />
            {st.show ? <>
              <Section>WHERE IT TEARS</Section>
              <div className="eb-field"><span>Tear-off line, inches from the bottom</span><Stepper label="Tear-off line in inches" value={st.fromBottom} min={STUB_INCHES.min} max={STUB_INCHES.max} step={0.05} onChange={(fromBottom) => setStub({ fromBottom })} /></div>
              <div className="eb-field col">
                <div className="eb-row" style={{ justifyContent: "flex-start" }}>
                  <button type="button" className="eb-plain" onClick={() => setStub({ fromBottom: STUB_INCHES.usual })}>3½ inch stub ({STUB_INCHES.usual})</button>
                  <button type="button" className="eb-plain" onClick={() => setStub({ fromBottom: STUB_INCHES.thirds })}>Folded in thirds ({STUB_INCHES.thirds})</button>
                </div>
                <small>Where your paper is perforated. A shorter stub leaves more room for the lines.</small>
              </div>
              <Section>WORDING</Section>
              <Words label="Line above it" max={90} value={st.detach} onChange={(detach) => setStub({ detach }, false)} />
              <Words label={'"Payable to"'} max={40} value={st.payableLabel} onChange={(payableLabel) => setStub({ payableLabel }, false)} />
              <Words label="Checks payable to" max={160} value={st.payableTo} placeholder="Your company's legal name" onChange={(payableTo) => setStub({ payableTo }, false)} />
              <Words label={'"Mail to"'} max={40} value={st.mailLabel} onChange={(mailLabel) => setStub({ mailLabel }, false)} />
              <Toggle label="Say how to pay online" checked={st.payOnline} onChange={(payOnline) => setStub({ payOnline })} title="Shows your portal's address when online payments are connected" />
              {st.payOnline && <Words label="As" max={60} value={st.payOnlineLabel} onChange={(payOnlineLabel) => setStub({ payOnlineLabel }, false)} />}
              {st.payOnline && <Toggle label="A QR code to pay this invoice" checked={st.qr} onChange={(qr) => setStub({ qr })} title="A phone's camera opens the invoice's own pay page. It prints on invoices that are sent and still owed, when online payments are connected and the stub has room for it" />}
              {st.payOnline && st.qr && <Words label="Beside it" max={60} value={st.qrLabel} onChange={(qrLabel) => setStub({ qrLabel }, false)} />}
              <Toggle label="A line to write the amount on" checked={st.enclosed} onChange={(enclosed) => setStub({ enclosed })} />
              {st.enclosed && <Words label="Called" max={40} value={st.enclosedLabel} onChange={(enclosedLabel) => setStub({ enclosedLabel }, false)} />}
              <Section>RIGHT-HAND COLUMN</Section>
              <Words label="Customer" max={30} value={st.customerLabel} onChange={(customerLabel) => setStub({ customerLabel }, false)} />
              <Words label="Customer number" max={30} value={st.customerNoLabel} onChange={(customerNoLabel) => setStub({ customerNoLabel }, false)} />
              <Words label="Invoice number" max={30} value={st.invoiceNoLabel} onChange={(invoiceNoLabel) => setStub({ invoiceNoLabel }, false)} />
              <Words label="Due date" max={30} value={st.dueLabel} onChange={(dueLabel) => setStub({ dueLabel }, false)} />
              <Words label="Amount due" max={30} value={st.amountLabel} onChange={(amountLabel) => setStub({ amountLabel }, false)} />
            </> : <>
              <Note>Without it, the lines can use the whole first page.</Note>
              <div className="eb-field col"><button type="button" className="eb-primary" onClick={() => pick("pageFooter")}>Put a Bottom Footer in its place…</button></div>
            </>}
          </>
        );
      }
      case "pageFooter": {
        const pf = l.pageFooter;
        const setPf = (patch: Partial<typeof pf>, tidy = true) => apply({ ...l, pageFooter: { ...pf, ...patch } }, tidy);
        if (l.stub.show) return <><Note>The bottom footer goes where the payment stub is, so it prints only while the stub is off.</Note><div className="eb-field col"><button type="button" className="eb-primary" onClick={() => pick("stub")}>Go to the Payment Stub…</button></div></>;
        return (
          <>
            <Toggle label="Print a footer at the bottom of the page" checked={pf.show} onChange={(show) => setPf({ show })} />
            {pf.show && <>
              <FillIn label="Bottom footer" value={pf.text} max={800} onChange={(text) => setPf({ text }, false)} placeholder="Thank you for your business! Questions? Call {{COMPANY_PHONE}}" />
              <Section>PAY ONLINE</Section>
              <Toggle label="Say how to pay online" checked={pf.payOnline} title="Shows your portal's address when online payments are connected, as the stub does, in the bottom left corner"
                onChange={(payOnline) => setPf(payOnline && !pf.payOnline && pf.payOnlineLabel === DEFAULT_INVOICE_LAYOUT.pageFooter.payOnlineLabel && pf.qrLabel === DEFAULT_INVOICE_LAYOUT.pageFooter.qrLabel
                  // Turned on for the first time: in the stub's own wording.
                  ? { payOnline, payOnlineLabel: l.stub.payOnlineLabel, qrLabel: l.stub.qrLabel } : { payOnline })} />
              {pf.payOnline && <Words label="As" max={60} value={pf.payOnlineLabel} onChange={(payOnlineLabel) => setPf({ payOnlineLabel }, false)} />}
              {pf.payOnline && <Toggle label="A QR code to pay this invoice" checked={pf.qr} onChange={(qr) => setPf({ qr })} title="A phone's camera opens the invoice's own pay page. It prints on invoices that are sent and still owed, when online payments are connected" />}
              {pf.payOnline && pf.qr && <Words label="Beside it" max={60} value={pf.qrLabel} onChange={(qrLabel) => setPf({ qrLabel }, false)} />}
              {pf.payOnline && <Note>It all sits in one row at the very bottom, as on the stub, and the bottom footer&apos;s own wording goes to the right of it: as many lines as fit beside the code, so it takes no more room up the page.</Note>}
              <Section>LOOK</Section>
              <Align label="Align" value={pf.align} onChange={(align) => setPf({ align })} />
              <Pick label="Size" value={pf.size} options={LAYOUT_SIZES} labels={LAYOUT_SIZE_LABELS} onChange={(size) => setPf({ size })} />
              <Pick label="Prints on" value={pf.pages} options={PAGE_FOOTER_PAGES} labels={PAGE_FOOTER_PAGE_LABELS} onChange={(pages) => setPf({ pages })} />
              <Toggle label="A thin line above it" checked={pf.rule} onChange={(rule) => setPf({ rule })} />
              <Note>Half an inch from the bottom of the paper, up to {PAGE_FOOTER_LINES} lines; the lines above stop short of it.</Note>
            </>}
          </>
        );
      }
    }
  };
  const partInfo = sel && !isText(sel) ? PARTS.find((x) => x.key === sel) : null;
  const selName = isText(sel) ? "TEXT" : partInfo?.label.toUpperCase() ?? "";
  const removeText = () => { if (isText(sel)) { apply({ ...l, blocks: l.blocks.filter((b) => `text:${b.id}` !== sel) }); setSel(null); } };
  const copyText = () => {
    if (!isText(sel) || l.blocks.length >= MAX_TEXT_BLOCKS) return;
    const from = l.blocks.find((b) => `text:${b.id}` === sel);
    if (!from) return;
    const b = { ...from, id: newTextBlock().id };
    const order = [...l.order];
    order.splice(order.indexOf(sel) + 1, 0, `text:${b.id}`);
    apply({ ...l, blocks: [...l.blocks, b], order });
    pick(`text:${b.id}`);
  };

  return (
    <div className="stack">
      <div className="card ib-bar">
        <div className="ib-status" role="status">
          {changed
            ? <><strong>You have changes that aren&apos;t on invoices yet.</strong> <span className="muted">{draftNote === "saving" ? "Saving the draft…" : draftNote === "failed" ? "The draft couldn't be saved; check your connection." : "They're kept as a draft until you publish."}</span></>
            : s.everPublished
              ? <>Invoices print in this layout. <span className="muted">Published {fmtDateTime(s.publishedAt)}{s.publishedBy ? ` by ${s.publishedBy}` : ""}.</span></>
              : <>Invoices print in Crewdesk&apos;s own layout. <span className="muted">Change anything and the page shows it; nothing reaches invoices until you publish.</span></>}
          {badTags.length > 0 && <span className="ib-warn"> An invoice can&apos;t fill {badTags.map((t) => `{{${t}}}`).join(", ")}: {badTags.length === 1 ? "it" : "they"} will print as nothing.</span>}
        </div>
        <label>Start from
          <select value="" onChange={(e) => startFrom(e.target.value)}>
            <option value="">A layout to start again from…</option>
            <option value="crewdesk">Crewdesk&apos;s own layout</option>
            {s.versions.length > 0 && <optgroup label="Published before">
              {s.versions.map((v, i) => <option key={v.id} value={v.id}>{v.by ? `${fmtDateTime(v.publishedAt)}, ${v.by}` : "As invoices were before the first publish"}{i === 0 && s.everPublished ? " (on invoices now)" : ""}</option>)}
            </optgroup>}
          </select>
        </label>
        <label>Show it with
          <select value={previewWith} onChange={(e) => setPreviewWith(e.target.value)}>
            <option value="">A made-up invoice (uses every part of the page)</option>
            {(recent.data?.rows ?? []).map((i) => <option key={i.id} value={i.id}>{i.number != null ? `#${i.number}` : "Draft"} · {i.customerName} · {formatMoney(i.totalCents)}</option>)}
          </select>
        </label>
        <div className="row" style={{ alignSelf: "end" }}>
          <button type="button" className="btn primary" disabled={!changed || act.busy} onClick={publish} title="Every invoice prints in this layout from now on: new ones, and old ones when they're opened or sent again">{act.busy ? "Working…" : "Publish"}</button>
          {changed && <button type="button" className="btn" disabled={act.busy} onClick={discard} title="Go back to the layout invoices print in now">Discard changes</button>}
        </div>
        <ErrorBox error={act.error} />
      </div>

      <div className={`eb ib${structure ? " structure" : ""}`} onDragEnd={endDrag}>
        <div className="eb-top">
          <button type="button" aria-pressed={structure} onClick={() => setStructure(!structure)}><Glyph d={ICON.eye} size={16} /> {structure ? "Hide structure" : "Show structure"}</button>
          <a href="/help" target="_blank" rel="noreferrer" className="eb-help">? Help</a>
        </div>
        <div className="eb-main">
          <aside className="eb-side">
            <div className="eb-tabs" role="tablist" aria-label="Builder">
              {([["content", "CONTENT", ICON.content], ["order", "ORDER", ICON.order], ["settings", "SETTINGS", ICON.settings]] as const).map(([key, label, icon]) => (
                <button key={key} type="button" role="tab" aria-selected={tab === key && !sel} className={tab === key ? "on" : ""} onClick={() => { setTab(key); setSel(null); }}><Glyph d={icon} size={20} /> {label}</button>
              ))}
            </div>
            <div className="eb-panel">
              {mode === "mobile" ? (phonePartInfo ? (
                <>
                  <div className="eb-prop-head">
                    <strong>{phonePartInfo.label.toUpperCase()}</strong>
                    <span><button type="button" title="Close" aria-label="Close properties" onClick={() => setPhonePart(null)}><Glyph d={ICON.close} size={18} /></button></span>
                  </div>
                  <p className="eb-note ib-note">{phonePartInfo.help} What you change here is for phones only.</p>
                  {phoneProperties(phonePartInfo.key)}
                </>
              ) : (
                <div className="eb-rows ib-order">
                  <p className="eb-note"><strong>Mobile view.</strong> This is the invoice page customers open from an invoice&apos;s link or the portal, as a phone shows it. Click a part of it to change its words and what shows, or the page around it for its colors and text size, for phones only: a change is marked <strong>Phones only</strong>, with <strong>Use the computer&apos;s</strong> to put it back. Computers keep the page as the layout has it, and the PDF and printed invoices don&apos;t change.</p>
                  {phoneCount > 0 && <p className="eb-note">{phoneCount} setting{phoneCount === 1 ? " is" : "s are"} for phones only. <button type="button" className="eb-plain" onClick={() => apply({ ...l, m: undefined })}>Use the computer&apos;s for all</button></p>}
                  {PHONE_PARTS.map((x) => {
                    const mine = Object.keys(own).filter((k) => inPhonePart(x.key, k)).length;
                    return <button key={x.key} type="button" className="eb-savedtile" onClick={() => setPhonePart(x.key)}><span className="eb-savedname"><strong>{x.label}</strong><small>{mine ? `${mine} for phones only` : "As on a computer"}</small></span></button>;
                  })}
                </div>
              )) : sel ? (
                <>
                  <div className="eb-prop-head">
                    <strong>{selName}</strong>
                    <span>
                      {isText(sel) && <><button type="button" title="Delete" aria-label="Delete this text" onClick={removeText}><Glyph d={ICON.trash} size={18} /></button><button type="button" title="Duplicate" aria-label="Duplicate this text" disabled={l.blocks.length >= MAX_TEXT_BLOCKS} onClick={copyText}><Glyph d={ICON.copy} size={18} /></button></>}
                      <button type="button" title="Close" aria-label="Close properties" onClick={() => setSel(null)}><Glyph d={ICON.close} size={18} /></button>
                    </span>
                  </div>
                  <p className="eb-note ib-note">{isText(sel) ? "Your own wording, anywhere in the middle of the page. Fill-ins become the customer's name, the invoice number and so on." : partInfo?.help}</p>
                  {properties(sel)}
                </>
              ) : tab === "content" ? (
                <div className="eb-tiles">
                  <div className="eb-tiles-head">INVOICE</div>
                  {PARTS.map((x) => (
                    <button key={x.key} type="button" className={`eb-tile kit ib-tile${on[x.key] ? "" : " off"}`} onClick={() => pick(x.key)} title={`${x.help} Click to change it.`}>
                      <Glyph d={x.icon} /><span>{x.label.toUpperCase()}</span>
                      {!on[x.key] ? <i className="ib-badge">OFF</i> : x.locked && <i className="ib-badge" title="Can't be moved (it stays where the envelope or fold needs it), but its words and settings can be changed"><Glyph d={PIN} size={11} /></i>}
                    </button>
                  ))}
                  <div className="eb-tiles-head">YOUR OWN</div>
                  <button type="button" className="eb-tile" disabled={l.blocks.length >= MAX_TEXT_BLOCKS} draggable={l.blocks.length < MAX_TEXT_BLOCKS} onDragStart={(e) => { drag.current = { kind: "new" }; e.dataTransfer.effectAllowed = "copy"; e.dataTransfer.setData("text/plain", "text"); }} onDragEnd={endDrag}
                    onClick={() => addText()} title={l.blocks.length >= MAX_TEXT_BLOCKS ? `Up to ${MAX_TEXT_BLOCKS} text blocks` : "Your own wording: a guarantee, an offer, how to reach you. Drag it onto the page, or click to add it at the end."}>
                    <Glyph d={TEXT_ICON} /><span>TEXT</span>
                  </button>
                </div>
              ) : tab === "order" ? (
                <div className="eb-rows ib-order">
                  <p className="eb-note">The invoice from top to bottom. Drag the middle parts into order here or on the page; the top and the stub stay where the envelope and the fold need them.</p>
                  <button type="button" className="eb-savedtile locked" onClick={() => pick("top")}><Glyph d={PIN} size={14} /><span className="eb-savedname"><strong>Top of the page and the addresses</strong><small>Logo, your address, title, details, customer&apos;s address</small></span></button>
                  <OrderList l={l} onOrder={(order) => apply({ ...l, order })} pick={(x) => pick(x as Part)} on={on} />
                  <button type="button" className="eb-savedtile locked" onClick={() => pick(l.stub.show ? "stub" : "pageFooter")}><Glyph d={PIN} size={14} /><span className="eb-savedname"><strong>{l.stub.show ? "Payment stub" : on.pageFooter ? "Bottom footer" : "The bottom of the page"}</strong><small>{l.stub.show ? "The bottom third of the first page" : on.pageFooter ? (l.pageFooter.pages === "every" ? "Pinned to the bottom of every page" : "Pinned to the bottom of the first page") : "Nothing pinned here"}</small></span></button>
                  {l.blocks.length < MAX_TEXT_BLOCKS && <button type="button" className="eb-primary" onClick={() => addText()}>Add a text block</button>}
                </div>
              ) : (
                <>
                  <Section>DESIGN SETTINGS</Section>
                  <div className="eb-field"><span>Accent color</span><ColorInput label="Accent color" solid value={l.page.accent} onChange={(accent) => { if (/^#[0-9a-f]{6}$/i.test(accent)) apply({ ...l, page: { ...l.page, accent } }); }} /></div>
                  {l.page.accent !== LAYOUT_INK && <div className="eb-field col"><button type="button" className="eb-plain" onClick={() => apply({ ...l, page: { ...l.page, accent: LAYOUT_INK } })}>Back to black</button></div>}
                  <Note>The title, the amount due and the lines&apos; heading bar.</Note>
                  <Pick label="Typeface" value={l.page.font} options={LAYOUT_FONTS} labels={LAYOUT_FONT_LABELS} onChange={(font) => apply({ ...l, page: { ...l.page, font } })} />
                  <Pick label="Text size" value={l.page.size} options={LAYOUT_SIZES} labels={LAYOUT_SIZE_LABELS} onChange={(size) => apply({ ...l, page: { ...l.page, size } })} />
                  <Note>The same layout is used for emailed invoices, the ones you print to mail, and the copies customers download.</Note>
                  <Section>THE INVOICE PAGE ONLINE</Section>
                  <Note>The page customers open from an invoice&apos;s link or the portal uses this layout&apos;s title, labels, columns and totals rows (rows switched off here are left off it too). The Mobile view above the page changes its words and rows for phones only.</Note>
                  <Toggle label="Download PDF button" checked={l.web.pdfButton} onChange={(pdfButton) => apply({ ...l, web: { ...l.web, pdfButton } })} />
                  {l.web.pdfButton && <Words label="Called" max={40} value={l.web.pdfLabel} onChange={(pdfLabel) => typed({ ...l, web: { ...l.web, pdfLabel } })} />}
                  <Words label="Pay button" max={30} value={l.web.payLabel} onChange={(payLabel) => typed({ ...l, web: { ...l.web, payLabel } })} hint={`Before the amount: "${l.web.payLabel || "Pay"} $120.00".`} />
                  <Words label="Once it's paid" max={80} value={l.web.paidNote} placeholder="Paid in full. Thank you!" peek={peekOn("paid")} onChange={(paidNote) => typed({ ...l, web: { ...l.web, paidNote } })} />
                  <Words label="If it's cancelled" max={80} value={l.web.voidNote} placeholder="This invoice was cancelled." peek={peekOn("void")} onChange={(voidNote) => typed({ ...l, web: { ...l.web, voidNote } })} />
                </>
              )}
            </div>
          </aside>
          <div ref={stage} className="eb-stage ib-stage" onClick={() => { setSel(null); setPhonePart(null); }}>
            <div className="eb-modes"><Segmented label="Show" value={mode} onChange={(v) => { setMode(v as "page" | "mobile" | "pdf"); setSel(null); setPhonePart(null); }} options={[["page", <span key="p" className="eb-mode-word">Page</span>, "The page: click a part to change it"], ["mobile", <span key="m" className="eb-mode-word">Mobile</span>, "The invoice page online, on a phone: changes here are for phones only"], ["pdf", <span key="f" className="eb-mode-word">PDF</span>, "The real PDF, as customers get it"]]} /></div>
            {mode === "mobile" ? (dataError ? <ErrorBox error={dataError} /> : !online ? <p className="muted" style={{ paddingTop: 40 }}>Getting the invoice…</p> : (
              <div className="ib-phone-wrap">
                <div className="eb-phone-banner" onClick={(e) => e.stopPropagation()}>Changes on this view are for <strong>phones only</strong>: the invoice page customers open on a phone. The Page view, the PDF and printed invoices stay as they are.</div>
                {phonePart && <style>{`.ib-phone [data-phone-part="${phonePart}"]{outline:2px solid #3aaee0;outline-offset:3px}`}</style>}
                <div className="ib-phone" onClickCapture={(e) => {
                  e.preventDefault(); e.stopPropagation();
                  const part = (e.target as HTMLElement).closest("[data-phone-part]")?.getAttribute("data-phone-part") as PhonePart | null;
                  setSel(null); setPhonePart(part ?? null); setTab("content");
                }}>
                  <div className="pt-page ib-phone-page"><main className="pt-main" data-phone-part="look">
                    <InvoiceView phone inv={online} pdfHref="#"
                      pay={online.balanceCents > 0 ? <div className="pt-card pt-pay" data-phone-part="buttons"><button type="button" className="pt-btn primary big">{phoneWords.pay || "Pay"} {formatMoney(online.balanceCents)}</button></div> : null} />
                  </main></div>
                </div>
              </div>
            )) : mode === "pdf" ? (
              <div className="eb-view" onClick={(e) => e.stopPropagation()}>
                <div className="el-pdf">
                  <ErrorBox error={pdfError} />
                  {pdf ? <iframe className="inv-frame" title="Invoice PDF preview" src={`${pdf}#toolbar=0&navpanes=0&view=FitH`} /> : <p className="muted">Drawing the PDF…</p>}
                  <div className="row">{pdf && <a className="btn" href={pdf} target="_blank" rel="noreferrer" title="On its own, to zoom in or print a test page for your envelope">Open the PDF in a new tab</a>}<span className="muted" aria-live="polite">{drawing ? "Updating…" : ""}</span></div>
                </div>
              </div>
            ) : dataError ? <ErrorBox error={dataError} /> : !data ? <p className="muted" style={{ paddingTop: 40 }}>Getting the invoice…</p> : (
              (peek === "paid" || peek === "void") && online ? (
                <div className="ib-peek" data-invoice-peek={peek}>
                  <div className="eb-phone-banner">The invoice page online, {peek === "paid" ? "once it's paid" : "if it's cancelled"}: shown while you change these words.</div>
                  <div className="pt-page ib-peek-page"><main className="pt-main"><InvoiceView inv={online} pdfHref="#" /></main></div>
                </div>
              ) : <Paper l={l} d={data} scale={scale} sel={sel} pick={pick} structure={structure} logo={logo} drop={drop} setDrop={setDrop} canDrop={() => !!drag.current} onDropAt={onDropAt} startMove={startMove} endDrag={endDrag} copy={peek === "copy"} />
            )}
            <div className="eb-history"><button type="button" title="Undo" aria-label="Undo" disabled={!past.current.length} onClick={(e) => { e.stopPropagation(); undo(); }}><Glyph d={ICON.undo} size={16} /></button><button type="button" title="Redo" aria-label="Redo" disabled={!future.current.length} onClick={(e) => { e.stopPropagation(); redo(); }}><Glyph d={ICON.redo} size={16} /></button></div>
          </div>
        </div>
      </div>
    </div>
  );
}

/** The middle parts, top to bottom, dragged into order (Order tab). */
function OrderList({ l, onOrder, pick, on }: { l: InvoiceLayout; onOrder: (order: string[]) => void; pick: (p: string) => void; on: Record<Fixed, boolean> }) {
  const drag = useDragOrder(l.order, (next) => onOrder(next));
  const hint = (x: string) => {
    if (x.startsWith("text:")) return l.blocks.find((b) => `text:${b.id}` === x)?.text.trim() ? "Your own text" : "No words yet";
    if (x === "lines") return on.service ? "With the service address above" : "What was done";
    if (x === "totals") return [on.notes && "notes", on.balance && l.totals.balance.place === "totals" && "previous balance"].filter(Boolean).join(" and ").replace(/^./, (ch) => `With the ${ch}`) || "The invoice's totals";
    return on.footer ? "After the totals" : "Off: nothing prints";
  };
  return (
    <ul className="ib-list" ref={drag.box}>
      {drag.sorted(l.order, (x) => x).map((x) => (
        <li key={x} {...drag.row(x, "eb-savedtile ib-orderrow")}>
          <Grip drag={drag} id={x} name={sectionName(l, x)} />
          <button type="button" className="eb-savedname" onClick={() => pick(x === "lines" ? "lines" : x === "totals" ? "totals" : x)}><strong>{sectionName(l, x)}</strong><small>{hint(x)}</small></button>
        </li>
      ))}
    </ul>
  );
}
