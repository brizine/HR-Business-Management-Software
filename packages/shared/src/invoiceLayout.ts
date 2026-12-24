import { z } from "./zodCompat";
import { TEMPLATE_TAGS, usedTags, type TemplateTag } from "./templates";

/**
 * The invoice layout: what the invoice layout editor changes. It says which parts of the invoice
 * show, what they're called, the order of the middle sections and the look. It never moves the two
 * address blocks: they stay where a #10 double-window envelope shows them, and the tear-off stub
 * stays on the bottom third of the first page.
 *
 * `DEFAULT_INVOICE_LAYOUT` is the invoice exactly as it was before the editor existed. Anything
 * saved is cleaned by `cleanInvoiceLayout`, so a layout can only ever hold its own words, colours
 * and choices, and a layout saved by an older version gains whatever was added since.
 */

export const LAYOUT_FONTS = ["helvetica", "times", "courier"] as const;
export type LayoutFont = (typeof LAYOUT_FONTS)[number];
export const LAYOUT_FONT_LABELS: Record<LayoutFont, string> = { helvetica: "Helvetica (plain, modern)", times: "Times (classic)", courier: "Courier (typewriter)" };

export const LAYOUT_SIZES = ["small", "normal", "large"] as const;
export type LayoutSize = (typeof LAYOUT_SIZES)[number];
export const LAYOUT_SIZE_LABELS: Record<LayoutSize, string> = { small: "Small", normal: "Normal", large: "Large" };
/** How much the invoice's words grow or shrink. */
export const LAYOUT_SIZE_SCALE: Record<LayoutSize, number> = { small: 0.92, normal: 1, large: 1.08 };

export const LOGO_PLACES = ["left", "right"] as const;
export type LogoPlace = (typeof LOGO_PLACES)[number];
export const LOGO_PLACE_LABELS: Record<LogoPlace, string> = { left: "Left, above your address", right: "Right, above the title" };
/** The most room a logo gets, in points (72 to the inch). */
export const LOGO_BOX: Record<LayoutSize, { w: number; h: number }> = { small: { w: 130, h: 24 }, normal: { w: 187.2, h: 34 }, large: { w: 216, h: 46 } };

/** The facts at the top right. Custom fields are added as `cf:<field id>`. */
export const DETAIL_KEYS = ["number", "date", "due", "terms", "customerNumber", "po", "serviceDate"] as const;
export type DetailKey = (typeof DETAIL_KEYS)[number];
export const DETAIL_LABELS: Record<DetailKey, string> = { number: "Invoice #", date: "Date", due: "Due", terms: "Terms", customerNumber: "Customer #", po: "PO #", serviceDate: "Service date" };
/** What each detail is, for the editor. */
export const DETAIL_HELP: Record<DetailKey, string> = {
  number: "The invoice number (\"Draft\" until it's sent).",
  date: "The invoice date.",
  due: "The due date. The terms follow it in brackets unless Terms has its own line.",
  terms: "Due on receipt, Net 30 and so on, on its own line.",
  customerNumber: "The customer's number.",
  po: "The customer's PO number. Left off invoices that have none.",
  serviceDate: "When the work was done: the dates of the work orders on the invoice. Left off invoices made by hand. (Each line has its own Service Date column too.)",
};
export const isFieldKey = (key: string) => /^cf:[0-9a-f-]{36}$/i.test(key);

export const COLUMN_KEYS = ["date", "description", "qty", "price", "tax", "amount"] as const;
export type ColumnKey = (typeof COLUMN_KEYS)[number];
export const COLUMN_LABELS: Record<ColumnKey, string> = { date: "Service Date", description: "Description", qty: "Qty", price: "Price", tax: "Tax", amount: "Amount" };
/**
 * The Service Date (each line's day) comes first when shown, then the Description; Amount is always there; the rest
 * can be hidden and put in any order.
 */
export const COLUMN_LOCKED: readonly ColumnKey[] = ["description", "amount"];

export const TOTAL_KEYS = ["subtotal", "discount", "tax", "total", "credit", "paid", "due"] as const;
export type TotalKey = (typeof TOTAL_KEYS)[number];
/** Tax is blank: it uses the name sales tax has in Settings unless one is typed here. */
export const TOTAL_LABELS: Record<TotalKey, string> = { subtotal: "Subtotal", discount: "Discount", tax: "", total: "Total", credit: "Credit", paid: "Paid", due: "Amount due" };
export const TOTAL_NAMES: Record<TotalKey, string> = { subtotal: "Subtotal", discount: "Discount", tax: "Sales tax", total: "Total", credit: "Credit used", paid: "Paid", due: "Amount due" };
/** Rows that can be left off. The others show whenever they apply. */
export const TOTAL_HIDEABLE: readonly TotalKey[] = ["subtotal", "credit", "paid"];
/**
 * Whether a totals row can be left off in this layout. The invoice's own Total can go once the
 * previous balance lines are on, since "Today's Amount" under it says what the invoice comes to.
 */
export const totalHideable = (l: { totals: { balance: { show: boolean; place: string } } }, key: TotalKey) =>
  TOTAL_HIDEABLE.includes(key) || (key === "total" && l.totals.balance.show && l.totals.balance.place === "totals");

/** Where the previous balance lines print. */
export const BALANCE_PLACES = ["top", "totals"] as const;
export const BALANCE_PLACE_LABELS: Record<(typeof BALANCE_PLACES)[number], string> = { top: "At the top right, where the amount due is", totals: "Under the totals" };

/**
 * The stub's height: how far the tear-off line is from the bottom of the page, in inches. 3.5 for
 * paper perforated at 3½ inches; 3.67 is a letter page folded in thirds.
 */
export const STUB_INCHES = { min: 2.75, max: 4.5, usual: 3.5, thirds: 3.67 } as const;

export const TABLE_HEADS = ["line", "bar"] as const;
export const TABLE_HEAD_LABELS: Record<(typeof TABLE_HEADS)[number], string> = { line: "A line under the headings", bar: "A colored bar" };
export const NOTE_PLACES = ["beside", "below"] as const;
export const NOTE_PLACE_LABELS: Record<(typeof NOTE_PLACES)[number], string> = { beside: "Beside the totals", below: "Under the totals" };
export const TEXT_ALIGNS = ["left", "center", "right"] as const;
export type TextAlign = (typeof TEXT_ALIGNS)[number];

export const MAX_TEXT_BLOCKS = 6;
/** Without the payment stub, a footer can sit at the very bottom of the page instead: on every page or the first only. */
export const PAGE_FOOTER_PAGES = ["every", "first"] as const;
export const PAGE_FOOTER_PAGE_LABELS: Record<(typeof PAGE_FOOTER_PAGES)[number], string> = { every: "Every page", first: "The first page only" };
/** The most lines the bottom-of-page footer prints, so it can't take more room than the stub did. */
export const PAGE_FOOTER_LINES = 8;
/** The bottom footer's QR code: its size in points (72 to the inch), big enough for any phone to read, as on the stub. */
export const PAGE_FOOTER_QR = 64;
/** The gap between the bottom footer's pay-online wording and its own wording to the right of it. */
export const PAGE_FOOTER_GAP = 18;
export const MAX_DETAILS = 16;
/** The ink the invoice was always printed in: the accent until another colour is picked. */
export const LAYOUT_INK = "#1a1f29";

const hex = z.string().regex(/^#[0-9a-fA-F]{6}$/).transform((v) => v.toLowerCase());
/**
 * The bottom footer's first QR code (Dec 10, a day's life): a switch for it and wording of its own beside it. Its
 * switch now turns on the pay-online row the stub has, and its wording joins the footer's own.
 */
function firstFooterQr(v: unknown) {
  if (!v || typeof v !== "object" || !("qrText" in v)) return v;
  const { qrText, ...o } = v as Record<string, unknown>;
  if (o.payOnline === undefined) o.payOnline = o.qr === true;
  if (o.payOnline) o.qr = true;
  const extra = typeof qrText === "string" ? qrText.trim() : "";
  if (extra) o.text = [typeof o.text === "string" ? o.text.trim() : "", extra].filter(Boolean).join("\n");
  return o;
}
/** A label or a line of wording: one line, trimmed. */
const word = (max: number, fallback: string) => z.string().max(5000).transform((v) => v.replace(/\s+/g, " ").trim().slice(0, max)).catch(fallback).default(fallback);
const flag = (fallback: boolean) => z.boolean().catch(fallback).default(fallback);
const pick = <T extends readonly [string, ...string[]]>(values: T, fallback: T[number]) => z.enum(values).catch(fallback).default(fallback);
const para = (max: number) => z.string().max(50_000).transform((v) => v.replace(/\r\n?/g, "\n").replace(/[ \t]+\n/g, "\n").trim().slice(0, max)).catch("").default("");

/* ───────────── The online page on a phone ───────────── */

/**
 * What the layout editor's Mobile view can change for phones only: the words and switches of the invoice page
 * customers open from a link or the portal, by where they sit in `invoicePageWords`. The PDF never uses them.
 */
/** The invoice page's text size on a phone: how much everything on it grows or shrinks. */
export const PHONE_TEXT_SIZES = ["small", "normal", "large", "larger"] as const;
export type PhoneTextSize = (typeof PHONE_TEXT_SIZES)[number];
export const PHONE_TEXT_SIZE_LABELS: Record<PhoneTextSize, string> = { small: "Small", normal: "Normal", large: "Large", larger: "Extra large" };
export const PHONE_TEXT_SCALE: Record<PhoneTextSize, number> = { small: 0.9, normal: 1, large: 1.12, larger: 1.25 };
export const PHONE_PAGE_FIELDS: readonly { key: string; kind: "word" | "flag" | "align" | "color" | "size"; max?: number }[] = [
  { key: "title", kind: "word", max: 30 }, { key: "paidNote", kind: "word", max: 80 }, { key: "voidNote", kind: "word", max: 80 },
  { key: "customer", kind: "word", max: 40 }, { key: "customerNumber", kind: "word", max: 40 }, { key: "date", kind: "word", max: 40 }, { key: "po", kind: "word", max: 40 },
  { key: "service.show", kind: "flag" }, { key: "service.label", kind: "word", max: 40 },
  { key: "description", kind: "word", max: 24 }, { key: "amount", kind: "word", max: 24 },
  ...TOTAL_KEYS.flatMap((k) => [{ key: `totals.${k}.show`, kind: "flag" as const }, { key: `totals.${k}.label`, kind: "word" as const, max: 40 }]),
  { key: "notes.show", kind: "flag" }, { key: "notes.label", kind: "word", max: 40 }, { key: "notes.align", kind: "align" },
  { key: "pdf.show", kind: "flag" }, { key: "pdf.label", kind: "word", max: 40 }, { key: "pay", kind: "word", max: 30 },
  // The look: blank on a computer (the portal's own colours and size).
  { key: "look.amount", kind: "color" }, { key: "look.button", kind: "color" }, { key: "look.text", kind: "color" }, { key: "look.card", kind: "color" }, { key: "look.size", kind: "size" },
];
export type PhonePageWords = Record<string, string | boolean>;
/** Words that may be left blank on a phone: no notes heading, or the tax's own name. Any other blank word is the computer's. */
const PHONE_BLANK_OK = new Set(["notes.label", "totals.tax.label"]);
/** Phone-only page words as saved: only the ones the page has, each the right kind, one line, trimmed. */
function cleanPhoneWords(v: unknown): PhonePageWords | undefined {
  if (!v || typeof v !== "object" || Array.isArray(v)) return undefined;
  const out: PhonePageWords = {};
  for (const f of PHONE_PAGE_FIELDS) {
    const x = (v as Record<string, unknown>)[f.key];
    if (f.kind === "flag" && typeof x === "boolean") out[f.key] = x;
    else if (f.kind === "align" && (TEXT_ALIGNS as readonly unknown[]).includes(x)) out[f.key] = x as string;
    else if (f.kind === "color" && typeof x === "string" && /^#[0-9a-f]{6}$/i.test(x.trim())) out[f.key] = x.trim().toLowerCase();
    else if (f.kind === "size" && (PHONE_TEXT_SIZES as readonly unknown[]).includes(x)) out[f.key] = x as string;
    else if (f.kind === "word" && typeof x === "string") {
      const w = x.replace(/\s+/g, " ").trim().slice(0, f.max);
      if (w || PHONE_BLANK_OK.has(f.key)) out[f.key] = w;
    }
  }
  return Object.keys(out).length ? out : undefined;
}

/** A list that keeps its good entries: one that isn't right is dropped, not the whole list. */
const listOf = <S extends z.ZodTypeAny>(item: S) => z.array(z.unknown()).max(200).catch([]).default([])
  .transform((list) => list.flatMap((x) => { const r = item.safeParse(x); return r.success ? [r.data as z.infer<S>] : []; }));

const detailSchema = z.object({ key: z.string().max(40), label: word(40, ""), show: flag(true) });
const columnSchema = z.object({ key: z.enum(COLUMN_KEYS), label: word(24, ""), show: flag(true) });
const totalSchema = z.object({ key: z.enum(TOTAL_KEYS), label: word(40, ""), show: flag(true) });
const textBlockSchema = z.object({
  id: z.string().regex(/^[a-z0-9]{4,16}$/),
  text: para(1500),
  align: pick(TEXT_ALIGNS, "left"),
  size: pick(LAYOUT_SIZES, "normal"),
  bold: flag(false),
  /** A thin box around it. */
  box: flag(false),
});
export type LayoutTextBlock = z.infer<typeof textBlockSchema>;

const layoutSchema = z.object({
  v: z.literal(1).catch(1).default(1),
  page: z.object({
    /** The title, the amount due and the table's heading bar. */
    accent: hex.catch(LAYOUT_INK).default(LAYOUT_INK),
    font: pick(LAYOUT_FONTS, "helvetica"),
    size: pick(LAYOUT_SIZES, "normal"),
  }).prefault({}),
  header: z.object({
    logo: z.object({ show: flag(true), size: pick(LAYOUT_SIZES, "normal"), place: pick(LOGO_PLACES, "left") }).prefault({}),
    /** Which of the company's own lines show at the top left. */
    company: z.object({ address: flag(true), phone: flag(true), email: flag(true), website: flag(false) }).prefault({}),
    title: word(30, "INVOICE"),
    /** After the title on a copy: "INVOICE (COPY)". */
    copyWord: word(20, "COPY"),
    /** In place of a number on an invoice that hasn't been sent. */
    draftWord: word(20, "Draft"),
    /** The terms: when it's due on receipt, and with days to pay ({days} is the number). */
    termsReceipt: word(40, "Due on receipt"),
    termsNet: word(40, "Net {days}"),
    details: listOf(detailSchema),
    amountDue: z.object({ show: flag(true), label: word(30, "Amount due") }).prefault({}),
  }).prefault({}),
  serviceAddress: z.object({ show: flag(true), label: word(40, "Service address"), align: pick(TEXT_ALIGNS, "left") }).prefault({}),
  table: z.object({
    columns: listOf(columnSchema),
    head: pick(TABLE_HEADS, "line"),
    /** Every other line lightly shaded. */
    stripes: flag(false),
    /** At the top of the lines on a later page: "Invoice 1001 continued". */
    continuedWord: word(30, "continued"),
  }).prefault({}),
  totals: z.object({
    rows: listOf(totalSchema),
    /**
     * Three lines under the invoice's own totals: what the customer still owes on earlier invoices,
     * what this one comes to, and the two together. Off until turned on.
     */
    balance: z.object({
      show: flag(false),
      place: pick(BALANCE_PLACES, "top"),
      previousLabel: word(40, "Previous Balance"),
      todayLabel: word(40, "Today's Amount"),
      totalLabel: word(40, "Total Amount Due"),
      /** The amount due at the top and on the stub is the two together (else this invoice alone). */
      payTotal: flag(true),
    }).prefault({}),
  }).prefault({}),
  notes: z.object({ show: flag(true), label: word(40, ""), place: pick(NOTE_PLACES, "beside"), align: pick(TEXT_ALIGNS, "left") }).prefault({}),
  footer: z.object({ show: flag(true), text: para(1000), align: pick(TEXT_ALIGNS, "left") }).prefault({}),
  blocks: listOf(textBlockSchema),
  /** The middle sections, top to bottom: "lines", "totals", "footer" and each text block as "text:<id>". */
  order: listOf(z.string().max(30)),
  /**
   * Wording pinned to the bottom of the page, where the stub would be. It prints only while the
   * stub is off. Off until turned on.
   */
  pageFooter: z.preprocess(firstFooterQr, z.object({
    show: flag(false),
    text: para(800),
    align: pick(TEXT_ALIGNS, "center"),
    size: pick(LAYOUT_SIZES, "small"),
    pages: pick(PAGE_FOOTER_PAGES, "every"),
    /** A thin line above it. */
    rule: flag(true),
    /**
     * How to pay online, as the stub says it: the portal's address under its own wording, with the QR code that opens
     * the invoice's own pay page in the bottom left corner and its wording beside it. It all sits in one row at the
     * very bottom, and the footer's own wording goes to the right of it. Off until turned on.
     */
    payOnline: flag(false),
    payOnlineLabel: word(60, "Or pay online (card or bank account)"),
    qr: flag(true),
    qrLabel: word(60, "Scan to pay this invoice"),
  })).prefault({}),
  stub: z.object({
    show: flag(true),
    /** How far up from the bottom of the page the tear-off line is, in inches (where the paper is perforated). */
    fromBottom: z.number().min(STUB_INCHES.min).max(STUB_INCHES.max).transform((v) => Math.round(v * 100) / 100).catch(STUB_INCHES.usual).default(STUB_INCHES.usual),
    detach: word(90, "Please detach and return this part with your payment"),
    payableLabel: word(40, "Make checks payable to"),
    /** Blank: the company's legal name, else its name. */
    payableTo: word(160, ""),
    mailLabel: word(40, "Mail to"),
    payOnline: flag(true),
    payOnlineLabel: word(60, "Or pay online (card or bank account)"),
    /** A QR code beside it that opens this invoice's own pay page. */
    qr: flag(true),
    qrLabel: word(60, "Scan to pay this invoice"),
    enclosed: flag(true),
    enclosedLabel: word(40, "Amount enclosed"),
    /** The stub's right-hand column. */
    customerLabel: word(30, "Customer"),
    customerNoLabel: word(30, "Customer #"),
    invoiceNoLabel: word(30, "Invoice #"),
    dueLabel: word(30, "Due date"),
    amountLabel: word(30, "Amount due"),
  }).prefault({}),
  /** The invoice page customers open from a link or the portal: its buttons. Its labels follow the rest of the layout. */
  web: z.object({
    pdfButton: flag(true),
    pdfLabel: word(40, "Download PDF"),
    /** The pay button's word, before the amount ("Pay $120.00"). */
    payLabel: word(30, "Pay"),
    /** Under the amount once it's paid, or cancelled. */
    paidNote: word(80, "Paid in full. Thank you!"),
    voidNote: word(80, "This invoice was cancelled."),
  }).prefault({}),
  /** The online page's own words and switches on a phone (the editor's Mobile view), over the ones above. */
  m: z.unknown().optional().transform(cleanPhoneWords),
});
export type InvoiceLayout = z.infer<typeof layoutSchema>;
export type LayoutDetail = InvoiceLayout["header"]["details"][number];
export type LayoutColumn = InvoiceLayout["table"]["columns"][number];
export type LayoutTotal = InvoiceLayout["totals"]["rows"][number];

const FIXED_SECTIONS = ["lines", "totals", "footer"] as const;
export const SECTION_NAMES: Record<(typeof FIXED_SECTIONS)[number], string> = { lines: "The lines (what was done)", totals: "Totals and notes", footer: "Footer" };

/**
 * Puts the lists right: every detail, column and total row there once (new ones added hidden, or
 * shown when they always were), Description first, each text block in the order once.
 */
function tidy(l: InvoiceLayout): InvoiceLayout {
  const seen = new Set<string>();
  const once = <T extends { key: string }>(list: T[], ok: (k: string) => boolean) => list.filter((x) => ok(x.key) && !seen.has(x.key) && !!seen.add(x.key));

  const details = once(l.header.details, (k) => (DETAIL_KEYS as readonly string[]).includes(k) || isFieldKey(k)).slice(0, MAX_DETAILS);
  for (const k of DETAIL_KEYS) if (!details.some((d) => d.key === k)) details.push({ key: k, label: DETAIL_LABELS[k], show: k !== "terms" && k !== "serviceDate" });
  for (const d of details) if (!d.label) d.label = (DETAIL_LABELS as Record<string, string>)[d.key] ?? "Field";

  seen.clear();
  const cols = once(l.table.columns, () => true);
  for (const k of COLUMN_KEYS) if (!cols.some((c) => c.key === k)) cols.push({ key: k, label: COLUMN_LABELS[k], show: true });
  for (const c of cols) { if (!c.label) c.label = COLUMN_LABELS[c.key]; if (COLUMN_LOCKED.includes(c.key)) c.show = true; }
  const columns = [...cols.filter((c) => c.key === "date"), ...cols.filter((c) => c.key === "description"), ...cols.filter((c) => c.key !== "description" && c.key !== "date")];

  // Totals keep their own order: a total before its subtotal would be wrong on any invoice.
  const rows = TOTAL_KEYS.map((k) => {
    const mine = l.totals.rows.find((r) => r.key === k);
    return { key: k, label: mine?.label || TOTAL_LABELS[k], show: totalHideable(l, k) ? mine?.show ?? true : true };
  });

  seen.clear();
  const blocks = l.blocks.filter((b) => !seen.has(b.id) && !!seen.add(b.id)).slice(0, MAX_TEXT_BLOCKS);
  const sections = new Set<string>([...FIXED_SECTIONS, ...blocks.map((b) => `text:${b.id}`)]);
  seen.clear();
  const order = l.order.filter((s) => sections.has(s) && !seen.has(s) && !!seen.add(s));
  for (const s of sections) if (!seen.has(s)) order.push(s);

  const bal = l.totals.balance;
  const balance = { ...bal, previousLabel: bal.previousLabel || "Previous Balance", todayLabel: bal.todayLabel || "Today's Amount", totalLabel: bal.totalLabel || "Total Amount Due" };
  return { ...l, header: { ...l.header, details, title: l.header.title || "INVOICE" }, table: { ...l.table, columns }, totals: { rows, balance }, blocks, order };
}

/** Anything saved or sent as a layout, made safe and whole. Something that isn't a layout at all comes back as the default. */
export function cleanInvoiceLayout(raw: unknown): InvoiceLayout {
  const r = layoutSchema.safeParse(raw ?? {});
  return tidy(r.success ? r.data : layoutSchema.parse({}));
}
/** For what the editor sends: cleaned the same way. Left out altogether, it is the layout as Crewdesk has always printed it. */
export const invoiceLayoutSchema = z.unknown().optional().transform((v) => cleanInvoiceLayout(v));

/** The invoice as Crewdesk has always printed it. */
export const DEFAULT_INVOICE_LAYOUT: InvoiceLayout = cleanInvoiceLayout({});

/**
 * The layout an invoice uses: the published one, or (until one is published) the default with the
 * footer and "payable to" the company typed in its billing settings before the editor existed.
 */
export function resolveInvoiceLayout(published: unknown, settings: { footer?: string | null; payableTo?: string | null } = {}): InvoiceLayout {
  if (published) return cleanInvoiceLayout(published);
  const l = cleanInvoiceLayout({});
  return { ...l, footer: { ...l.footer, text: settings.footer ?? "" }, stub: { ...l.stub, payableTo: settings.payableTo ?? "" } };
}

export const newTextBlock = (): LayoutTextBlock => ({ id: Math.random().toString(36).slice(2, 10).padEnd(8, "0"), text: "", align: "left", size: "normal", bold: false, box: false });

/** Whether two layouts print the same (the editor's "you have changes"). */
export const sameLayout = (a: unknown, b: unknown) => JSON.stringify(cleanInvoiceLayout(a)) === JSON.stringify(cleanInvoiceLayout(b));

/* ───────────── Fill-ins in the footer and text blocks ───────────── */

/**
 * The fill-ins that mean something on a printed invoice: not the estimate, work order or payment ones, no unsubscribe
 * link, nothing typed when sending, no call notes, and not the failed-payment pair (they belong in the failed-payment
 * message, not on the bill).
 */
export const INVOICE_LAYOUT_TAGS: TemplateTag[] = TEMPLATE_TAGS.filter((t) => (!t.needs || t.needs === "invoice")
  && !["UNSUBSCRIBE", "MESSAGE", "CALL_NOTES", "FAILED_PAYMENT_METHOD", "FAILED_PAYMENT_REASON"].includes(t.tag));
/** The fill-ins a layout uses, so their values are only looked up when needed. */
export const layoutTags = (l: InvoiceLayout) =>
  usedTags(l.footer.show ? l.footer.text : "", !l.stub.show && l.pageFooter.show ? l.pageFooter.text : "", ...l.blocks.map((b) => b.text));
/** Fill-ins typed into a layout that an invoice can't fill (they'd print as nothing). */
export function unknownLayoutTags(l: InvoiceLayout): string[] {
  const ok = new Set(INVOICE_LAYOUT_TAGS.map((t) => t.tag));
  return layoutTags(l).filter((t) => !ok.has(t));
}

/** The custom-field details a layout shows, by field id. */
export const layoutFieldIds = (l: InvoiceLayout) => l.header.details.filter((d) => d.show && isFieldKey(d.key)).map((d) => d.key.slice(3));

/**
 * The words the invoice page customers open (from a link or the portal) shows, from the published layout: the same
 * title, labels, columns and totals rows as the PDF, and its buttons. Rows switched off in the layout are left off
 * the page too.
 */
export function invoicePageWords(l: InvoiceLayout) {
  const detail = (k: DetailKey) => l.header.details.find((d) => d.key === k);
  const col = (k: ColumnKey) => l.table.columns.find((c) => c.key === k);
  const tot = (k: TotalKey) => l.totals.rows.find((t) => t.key === k);
  const label = (x: { label: string } | undefined, std: string) => x?.label || std;
  const title = l.header.title.trim() ? l.header.title.trim()[0].toUpperCase() + l.header.title.trim().slice(1).toLowerCase() : "Invoice";
  return {
    title,
    customer: label(detail("customerNumber"), "Customer #").replace(/\s*#\s*$/, "") || "Customer",
    customerNumber: label(detail("customerNumber"), "Customer #"),
    date: label(detail("date"), "Date"),
    po: label(detail("po"), "PO #"),
    service: { show: l.serviceAddress.show, label: l.serviceAddress.label || "Service address" },
    description: label(col("description"), "Description"),
    amount: label(col("amount"), "Amount"),
    totals: Object.fromEntries(TOTAL_KEYS.map((k) => [k, { show: tot(k)?.show !== false, label: label(tot(k), TOTAL_LABELS[k]) }])) as Record<TotalKey, { show: boolean; label: string }>,
    notes: { show: l.notes.show, label: l.notes.label, align: l.notes.align },
    pdf: { show: l.web.pdfButton, label: l.web.pdfLabel || "Download PDF" },
    pay: l.web.payLabel || "Pay",
    paidNote: l.web.paidNote || "Paid in full. Thank you!",
    voidNote: l.web.voidNote || "This invoice was cancelled.",
    /** Colours and text size of its own: only a phone's can have them (the Mobile view); blank is the portal's own. */
    look: { amount: "", button: "", text: "", card: "", size: "normal" as string },
  };
}
export type InvoicePageWords = ReturnType<typeof invoicePageWords>;

/** One of the page's words or switches, by its key in `PHONE_PAGE_FIELDS` ("totals.due.label"). */
export function pageWordAt(w: InvoicePageWords, key: string): string | boolean | undefined {
  let at: unknown = w;
  for (const part of key.split(".")) at = at && typeof at === "object" ? (at as Record<string, unknown>)[part] : undefined;
  return typeof at === "string" || typeof at === "boolean" ? at : undefined;
}
/**
 * The page's words on a phone: the computer's, with the Mobile view's own over them. Null when the layout has no
 * phone-only words (a phone shows the computer's).
 */
export function invoicePhoneWords(l: InvoiceLayout): InvoicePageWords | null {
  const own = l.m && Object.keys(l.m).length ? l.m : null;
  if (!own) return null;
  const w = JSON.parse(JSON.stringify(invoicePageWords(l))) as InvoicePageWords;
  for (const [key, value] of Object.entries(own)) {
    const parts = key.split(".");
    let at = w as unknown as Record<string, unknown>;
    for (const part of parts.slice(0, -1)) at = at[part] as Record<string, unknown>;
    if (at && typeof at === "object") at[parts[parts.length - 1]] = value;
  }
  return w;
}

/** How wide (in points) a detail's value may run on the page: the column right of the labels. */
export const DETAIL_VALUE_WIDTH = 114;

/**
 * Lines no wider than `width`, as `measure` reckons it: broken between words, and inside a word only when that word
 * alone is wider than the room. Nothing is dropped or cut short.
 */
export function wrapToWidth(text: string, width: number, measure: (s: string) => number): string[] {
  const out: string[] = [];
  const breakWord = (word: string) => {
    let cur = "";
    for (const ch of word) {
      if (cur && measure(cur + ch) > width) { out.push(cur); cur = ch; } else cur += ch;
    }
    return cur;
  };
  let line = "";
  for (const word of text.trim().split(/\s+/)) {
    const next = line ? `${line} ${word}` : word;
    if (measure(next) <= width) { line = next; continue; }
    if (line) out.push(line);
    line = measure(word) <= width ? word : breakWord(word);
  }
  out.push(line);
  return out;
}

/**
 * The lines of a detail that holds the terms, never cut short. With a due date: "12/20/2026 (Net 30)" when it fits on
 * one line, otherwise the date, then the terms in brackets on the lines under it. Without (Terms on its own line):
 * the terms, wrapped as far as they need.
 */
export function termsLines(dueDate: string | null, terms: string, width: number, measure: (s: string) => number): string[] {
  if (dueDate == null) return wrapToWidth(terms, width, measure);
  const one = `${dueDate} (${terms})`;
  return measure(one) <= width ? [one] : [dueDate, ...wrapToWidth(`(${terms})`, width, measure)];
}

/**
 * A label and its value side by side across a column `width` wide (label at the left, value at the right), neither
 * cut short. When they don't fit on one line, whichever is shorter keeps its line and the other wraps in the room
 * left beside it; when both are long, each wraps in half the column.
 */
export function labelValueLines(
  label: string, value: string, width: number, measureLabel: (s: string) => number, measureValue: (s: string) => number, gap = 8,
): { label: string[]; value: string[] } {
  const lw = measureLabel(label), vw = measureValue(value), half = (width - gap) / 2;
  if (lw + gap + vw <= width) return { label: [label], value: [value] };
  if (vw <= half) return { label: wrapToWidth(label, width - gap - vw, measureLabel), value: [value] };
  if (lw <= half) return { label: [label], value: wrapToWidth(value, width - gap - lw, measureValue) };
  return { label: wrapToWidth(label, half, measureLabel), value: wrapToWidth(value, half, measureValue) };
}

/** One thing drawn on the payment stub, in points from the top left of the page. */
export type StubOp =
  | { kind: "text"; text: string; x: number; y: number; size: number; bold?: boolean; muted?: boolean; right?: boolean; center?: boolean }
  | { kind: "qr"; x: number; y: number; size: number }
  | { kind: "rule"; x1: number; x2: number; y: number };
export type StubInput = {
  stub: InvoiceLayout["stub"];
  payableTo: string; companyName: string; companyLines: string[];
  /** "Pay online at …" (null: not offered), and this invoice's own pay page for the QR code. */
  payOnline: string | null; payUrl: string | null; toPayCents: number;
  /** The right-hand column, top to bottom; the strong row is the amount due. */
  rows: { label: string; value: string; strong?: boolean }[];
  /** The page in points: its width and height, the left and right margins, an inch, and where the stub starts. */
  page: { W: number; H: number; L: number; R: number; IN: number; st: number };
};

/**
 * Where everything on the tear-off stub goes, the same for the PDF and the editor's sample page. Nothing is cut
 * short: a long name, address, label or value wraps onto the lines under it, in its own column. When everything fits
 * it's drawn exactly where it always was.
 */
export function stubPlan(input: StubInput, measure: (s: string, size: number, bold: boolean) => number): StubOp[] {
  const { stub, page: { W, H, L, R, IN, st } } = input;
  const ops: StubOp[] = [];
  const put = (text: string, x: number, y: number, size: number, o: { bold?: boolean; muted?: boolean; right?: boolean; center?: boolean } = {}) => ops.push({ kind: "text", text, x, y, size, ...o });
  if (stub.detach) put(stub.detach, W / 2, st + 4, 7.5, { muted: true, center: true });

  // Left: who to pay and where to mail it, then how to pay online. The column runs to the middle of the page.
  let sy = st + 26;
  const para = (text: string, x: number, size: number, o: { bold?: boolean; muted?: boolean }, advance: number) => {
    const lines = wrapToWidth(text, W / 2 - x, (t) => measure(t, size, !!o.bold));
    lines.forEach((line, i) => { put(line, x, sy, size, o); sy += i < lines.length - 1 ? size + 2 : advance; });
  };
  para(stub.payableLabel, L, 8.5, { muted: true }, 11);
  para(input.payableTo, L, 10.5, { bold: true }, 14);
  para(stub.mailLabel, L, 8.5, { muted: true }, 11);
  para(input.companyName, L, 10, {}, 12);
  for (const line of input.companyLines) para(line, L, 10, {}, 12);
  if (stub.payOnline && input.payOnline) {
    sy += 8;
    // A QR code that opens this invoice's pay page, when there's room for one a phone can read.
    const room = H - 0.35 * IN - sy;
    const qr = stub.qr && input.payUrl && input.toPayCents > 0 && room >= 46 ? Math.min(64, room) : 0;
    if (qr) ops.push({ kind: "qr", x: L - 4, y: sy - 2, size: qr });
    const tx = qr ? L + qr + 4 : L;
    para(stub.payOnlineLabel, tx, 8.5, { muted: true }, 11);
    para(input.payOnline, tx, 10, { bold: true }, 14);
    if (qr) para(stub.qrLabel, tx, 8.5, { muted: true }, 11);
  }

  // Right: the customer and the invoice, label at the left of the column and value at the right.
  const sx = W / 2 + 20, width = R - sx;
  let ry = st + 26;
  for (const r of input.rows) {
    const size = r.strong ? 12 : 10;
    const { label, value } = labelValueLines(r.label, r.value, width, (t) => measure(t, 9, false), (t) => measure(t, size, !!r.strong));
    label.forEach((line, i) => put(line, sx, ry + i * 11, 9, { muted: true }));
    value.forEach((line, i) => put(line, R, ry + i * (size + 2), size, { bold: r.strong, right: true }));
    ry += (r.strong ? 18 : 14) + Math.max((label.length - 1) * 11, (value.length - 1) * (size + 2));
  }
  if (stub.enclosed) {
    // "Amount enclosed" and a line to write it on, at least 60 points long.
    const lines = wrapToWidth(stub.enclosedLabel, width - 66, (t) => measure(t, 9, false));
    lines.forEach((line, i) => put(line, sx, ry + 6 + i * 11, 9, { muted: true }));
    const widest = Math.max(...lines.map((t) => measure(t, 9, false)));
    ops.push({ kind: "rule", x1: sx + Math.max(85, widest + 6), x2: R, y: ry + 18 + (lines.length - 1) * 11 });
  }
  return ops;
}

/** The terms in the layout's words: "Due on receipt", or "Net 30" ({days} is the number of days). */
export function layoutTerms(l: InvoiceLayout, days: number) {
  return days === 0 ? l.header.termsReceipt || "Due on receipt" : (l.header.termsNet || "Net {days}").replace(/\{days\}/g, String(days));
}
