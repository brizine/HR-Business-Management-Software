import { z } from "zod";
import {
  BLOCK_DEFAULTS, BLOCK_TYPES, COLUMN_DEFAULTS, DOC_BLOCK_TYPES, ROW_DEFAULTS, designId, isDocBlock,
  type Block, type BlockType, type DocBlockType, type EmailDesign, type Props, type Row,
} from "./emailDesign";
import { cleanEstimateLayout, type EstimateLayout } from "./estimateLayout";

/**
 * Estimate designs: what Resources → Templates → Estimate Layouts makes, in the same builder as email templates. A design is
 * rows of columns holding blocks: the email builder's (title, paragraph, image, button, divider…) and the
 * estimate's own (its header, the prepay offer box, the program, the add-ons, the totals, notes, terms and the
 * Accept buttons). The same design draws the page the customer opens and the PDF.
 *
 * Layouts saved before the builder (settings, not blocks) open as designs made from those settings.
 */

/** The estimate's own blocks, as the builder's Content tab names them. */
export const ESTIMATE_BLOCK_LABELS: Record<DocBlockType, string> = {
  est_header: "Estimate Header", est_offer: "Prepay Offer", est_program: "Program", est_addons: "Add-ons", est_totals: "Totals",
  est_notes: "Notes", est_terms: "Terms", est_accept: "Accept Buttons",
};
export const ESTIMATE_BLOCK_HELP: Record<DocBlockType, string> = {
  est_header: "The estimate's title (its own, or words typed here), number, dates and service address (and, once answered, how it was answered).",
  est_offer: "On a prepay offer: the deadline, the saving and the two prices. Not on other estimates.",
  est_program: "The packages and services that are always included.",
  est_addons: "What the customer can tick: services, and packages ticked whole.",
  est_totals: "Subtotal, discount, tax and total (and on an offer, the prepay price).",
  est_notes: "The estimate's notes for the customer.",
  est_terms: "The estimate's terms.",
  est_accept: "Accept, Pay As We Go and the rest. An estimate without this block gets it at the bottom.",
};
/** Blocks the email builder has that an estimate leaves out (an HTML block can't be drawn on the PDF). */
export const ESTIMATE_HIDDEN_BLOCKS: BlockType[] = ["html"];
export const ESTIMATE_TEXT_COLOR = "#1d2230", ESTIMATE_MUTED = "#667085";

const pad = (n: number): Props => ({ padTop: n, padRight: n, padBottom: n, padLeft: n });
const heading = (text: string): Props => ({ heading: text, headingColor: ESTIMATE_TEXT_COLOR, headingSize: 18 });
export const ESTIMATE_BLOCK_DEFAULTS: Record<DocBlockType, Props> = {
  est_header: { title: "", number: true, dates: true, address: true, company: true, amount: "total", titleSize: 26, titleColor: ESTIMATE_TEXT_COLOR, color: ESTIMATE_MUTED, align: "left", ...pad(10), hideOn: "" },
  est_offer: { heading: "", bg: "", color: "", radius: 10, ...pad(10), hideOn: "" },
  est_program: { ...heading(""), roundPrices: true, seasonTotal: true, lineDetails: true, roundTiming: true, ...pad(10), hideOn: "" },
  est_addons: { ...heading("Add-ons"), sub: "Tick any you'd like added.", roundPrices: true, seasonTotal: true, lineDetails: true, roundTiming: true, ...pad(10), hideOn: "" },
  est_totals: { subtotal: true, ...pad(10), hideOn: "" },
  est_notes: { ...heading("Notes"), color: ESTIMATE_TEXT_COLOR, ...pad(10), hideOn: "" },
  est_terms: { ...heading("Terms"), color: ESTIMATE_MUTED, ...pad(10), hideOn: "" },
  /**
   * The answer buttons: their words, colors (blank: the design's accent, words in a color readable on it) and
   * corners; on a prepay offer, the two choices with their prices above them and the line underneath (blank: the
   * standard words, with the live saving).
   */
  est_accept: {
    acceptText: "Accept", paygText: "Pay As We Go", changesText: "Ask for changes", declineText: "Decline",
    // On a prepay offer, the prepay choice and its button (blank: "Pre Pay", or the Accept words if they were changed).
    prepayText: "",
    bg: "", color: "", otherBg: "#ffffff", otherColor: "#1d2230", radius: 8,
    choices: true, acceptSub: "", paygSub: "", note: "", ...pad(10), hideOn: "",
  },
};
export const newEstimateBlock = (type: DocBlockType, p: Props = {}): Block => ({ id: designId(), type, p: { ...ESTIMATE_BLOCK_DEFAULTS[type], ...p } });

/** The page settings an estimate design starts with. `accent`: buttons, checkboxes, the offer box. */
export const ESTIMATE_DESIGN_DEFAULTS: Props = { width: 680, align: "center", bg: "#f2f4f7", contentBg: "#ffffff", font: "Helvetica", linkColor: "#1f7a3a", accent: "#1f7a3a" };

/** Saving a design: the email builder's shape, with the estimate's blocks allowed (and no HTML block). */
const prop = z.union([z.string().max(60_000), z.number().finite(), z.boolean()]);
const props = z.record(z.string().regex(/^[a-zA-Z]{1,24}$/), prop).refine((o) => Object.keys(o).length <= 60, "Too many settings");
const id = z.string().regex(/^[a-zA-Z0-9_-]{1,40}$/);
const item = z.record(z.string().regex(/^[a-z]{1,12}$/), z.string().max(2000));
const ESTIMATE_DESIGN_BLOCKS = [...BLOCK_TYPES.filter((t) => !ESTIMATE_HIDDEN_BLOCKS.includes(t)), ...DOC_BLOCK_TYPES] as unknown as [string, ...string[]];
export const estimateDesignSchema = z.object({
  v: z.literal(1),
  p: props,
  rows: z.array(z.object({
    id, p: props,
    columns: z.array(z.object({
      id, span: z.number().int().min(1).max(12), p: props,
      blocks: z.array(z.object({ id, type: z.enum(ESTIMATE_DESIGN_BLOCKS), p: props, items: z.array(item).max(30).optional(), cells: z.array(z.array(z.string().max(2000)).max(8)).max(60).optional() })).max(60),
    })).min(1).max(6),
  })).max(60),
}).transform((d) => d as unknown as EmailDesign);
export const estimateLayoutDesignSaveSchema = z.object({
  name: z.string().trim().min(1, "Name the layout").max(80),
  design: estimateDesignSchema,
});

/* ───────────── Building designs ───────────── */

const row = (blocks: Block[][], p: Props = {}, spans?: number[], colP: Props[] = []): Row => {
  const s = spans ?? blocks.map(() => Math.floor(12 / blocks.length));
  return { id: designId(), p: { ...ROW_DEFAULTS, ...p }, columns: blocks.map((b, i) => ({ id: designId(), span: s[i], p: { ...COLUMN_DEFAULTS, ...(colP[i] ?? {}) }, blocks: b })) };
};
const block = (type: BlockType, p: Props, extra: Partial<Block> = {}): Block => ({ id: designId(), type, p: { ...BLOCK_DEFAULTS[type].p, ...p }, ...extra });
const est = newEstimateBlock;
const design = (rows: Row[], p: Props = {}): EmailDesign => ({ v: 1, p: { ...ESTIMATE_DESIGN_DEFAULTS, ...p }, rows });
/** The estimate's blocks one under another, in their usual order. */
const standardBlocks = () => [est("est_header"), est("est_offer"), est("est_program"), est("est_addons"), est("est_totals"), est("est_notes"), est("est_terms"), est("est_accept")];

/** How an estimate looks when no layout is picked: Crewdesk's standard, one block under another. */
export function standardEstimateDesign(): EmailDesign {
  return design([row([standardBlocks()], {}, [12], [{ padTop: 10, padBottom: 10, padLeft: 14, padRight: 14 }])]);
}

/** What the starters need to know about the company. */
export type StarterCompany = { logoUrl: string | null; name: string; phone: string | null; email: string | null; /** The company's color for emails. */ color?: string | null };
export type EstimateStarter = { key: string; name: string; description: string; design: EmailDesign };

/** Finished designs a new layout can start from. */
export function estimateStarters(c: StarterCompany): EstimateStarter[] {
  const brand = c.color && /^#[0-9a-f]{6}$/i.test(c.color) ? c.color : "#1f7a3a";
  const logo = (p: Props = {}) => (c.logoUrl ? [block("image", { src: c.logoUrl, alt: c.name, autoWidth: false, width: 45, align: "center", ...p })] : [block("title", { html: c.name, size: 24, color: "#1d2230", align: "center", ...p })]);
  const contact = [c.phone, c.email].filter(Boolean).join(" · ");
  const footer = (color: string, bg: string) => row([[block("paragraph", { html: `<p><strong>${esc(c.name)}</strong>${contact ? `<br>${esc(contact)}` : ""}</p>`, color, size: 13, align: "center", lineHeight: 1.5 })]], { contentBg: bg }, [12], [{ padTop: 14, padBottom: 14 }]);
  const card = { padTop: 6, padBottom: 6, padLeft: 18, padRight: 18 };
  return [
    {
      key: "clean", name: "Clean", description: "Your logo on top, then the estimate on a white page.",
      design: design([
        row([logo({ padTop: 24, padBottom: 8 })], {}, [12], [card]),
        row([[est("est_header", { align: "center" }), est("est_offer"), est("est_program"), est("est_addons"), est("est_totals"), est("est_notes"), est("est_terms"), est("est_accept")]], {}, [12], [card]),
        footer("#667085", "transparent"),
      ], { accent: brand, linkColor: brand }),
    },
    {
      key: "band", name: "Brand Band", description: "A colored band with your logo and a welcome line, the estimate below, and your details at the foot.",
      design: design([
        row([logo({ padTop: 18, padBottom: 18, width: 70 }), [block("paragraph", { html: `<p><strong>Thank you for choosing ${esc(c.name)}!</strong></p><p>Here's your program for the season.</p>`, color: "#ffffff", size: 15, align: "right", lineHeight: 1.4, padTop: 20 })]], { contentBg: brand }, [5, 7], [{ padLeft: 18, padTop: 6, padBottom: 6 }, { padRight: 18 }]),
        row([[est("est_header"), est("est_offer"), est("est_program"), est("est_addons", { heading: "Add More to Your Season" }), est("est_totals")]], {}, [12], [{ ...card, padTop: 16 }]),
        row([[est("est_notes"), est("est_terms"), est("est_accept")]], {}, [12], [card]),
        footer("#ffffff", "#1d2230"),
      ], { accent: brand, linkColor: brand }),
    },
    {
      key: "letter", name: "Letter", description: "Reads like a letter: a greeting, the offer and program, then a thank-you.",
      design: design([
        row([logo({ align: "left", width: 40, padTop: 22 })], {}, [12], [card]),
        row([[
          est("est_header", { amount: "none", titleSize: 22 }),
          block("paragraph", { html: "<p>Hi {{CUSTOMER_FIRST_NAME}},</p><p>Thank you for another season with us. Here's your program, priced for your lawn, with a few extras you might like.</p>", size: 15, color: "#1d2230", lineHeight: 1.5 }),
          est("est_offer"), est("est_program", { heading: "Your Program" }), est("est_addons"), est("est_totals"),
          block("paragraph", { html: `<p>Thank you,<br><strong>${esc(c.name)}</strong></p>`, size: 15, color: "#1d2230", lineHeight: 1.5 }),
          est("est_accept"), est("est_notes"), est("est_terms"),
        ]], {}, [12], [card]),
      ], { font: "Georgia", bg: "#f6f3ee", accent: brand, linkColor: brand }),
    },
    {
      key: "standard", name: "Standard", description: "Crewdesk's standard look: the estimate, one part under another.",
      design: standardEstimateDesign(),
    },
  ];
}
const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

/** A layout saved before the builder (settings), as a design that looks the same. */
export function layoutToDesign(l: EstimateLayout, logoUrl: string | null): EmailDesign {
  const blocks: Block[] = [];
  const out: Row[] = [];
  if (l.logo.show && logoUrl) {
    const width = l.logo.size === "small" ? 25 : l.logo.size === "large" ? 55 : 40;
    out.push(row([[block("image", { src: logoUrl, alt: "", autoWidth: false, width, align: l.logo.place, padTop: 16 })]], {}, [12], [{ padLeft: 14, padRight: 14 }]));
  }
  blocks.push(est("est_header", { number: l.header.number, dates: l.header.dates, address: l.header.address, amount: l.header.amount }));
  const prices = { roundPrices: l.program.roundPrices, seasonTotal: l.program.seasonTotal, lineDetails: l.program.lineDetails };
  for (const s of l.sections) {
    if (!s.show) continue;
    if (s.key === "offer") blocks.push(est("est_offer", { heading: s.heading }));
    else if (s.key === "program") blocks.push(est("est_program", { heading: s.heading, ...prices }));
    else if (s.key === "addons") blocks.push(est("est_addons", { heading: s.heading.trim() || "Add-ons", sub: s.body.trim() || "Tick any you'd like added.", ...prices }));
    else if (s.key === "totals") blocks.push(est("est_totals", { subtotal: l.totals.subtotal }));
    else if (s.key === "notes") blocks.push(est("est_notes", { heading: s.heading.trim() || "Notes" }));
    else if (s.key === "terms") blocks.push(est("est_terms", { heading: s.heading.trim() || "Terms" }));
    else if (s.key === "text") {
      if (s.heading.trim()) blocks.push(block("title", { level: "h3", html: esc(s.heading.trim()), size: 18, color: ESTIMATE_TEXT_COLOR }));
      if (s.body.trim()) blocks.push(block("paragraph", { html: s.body.trim().split(/\n{2,}/).map((p) => `<p>${esc(p).replace(/\n/g, "<br>")}</p>`).join(""), size: 15, color: ESTIMATE_TEXT_COLOR, lineHeight: 1.5 }));
    }
  }
  blocks.push(est("est_accept"));
  out.push(row([blocks], {}, [12], [{ padTop: 10, padBottom: 10, padLeft: 14, padRight: 14 }]));
  return design(out, { accent: l.accent, linkColor: l.accent, font: l.font === "serif" ? "Georgia" : "Helvetica" });
}

/** What's saved, as a design: a design as it is (when it's whole), or a layout from before the builder made into one. */
export function cleanEstimateDesign(raw: unknown, logoUrl: string | null): EmailDesign {
  if (raw && typeof raw === "object" && Array.isArray((raw as { rows?: unknown }).rows)) {
    const parsed = estimateDesignSchema.safeParse(raw);
    if (parsed.success) return withBlockDefaults(parsed.data);
  }
  if (raw && typeof raw === "object" && Array.isArray((raw as { sections?: unknown }).sections)) return layoutToDesign(cleanEstimateLayout(raw), logoUrl);
  return standardEstimateDesign();
}

/** The estimate's blocks with any setting added since they were saved (a new button color…) at its default. */
function withBlockDefaults(d: EmailDesign): EmailDesign {
  return { ...d, rows: d.rows.map((r) => ({ ...r, columns: r.columns.map((c) => ({ ...c, blocks: c.blocks.map((b) => (isDocBlock(b.type) ? { ...b, p: { ...ESTIMATE_BLOCK_DEFAULTS[b.type], ...b.p } } : b)) })) })) };
}

/** The design's accent (buttons, checkboxes, the offer box). */
export const designAccent = (d: EmailDesign) => (typeof d.p.accent === "string" && /^#[0-9a-f]{6}$/i.test(d.p.accent) ? d.p.accent : ESTIMATE_DESIGN_DEFAULTS.accent as string);
/** Whether the design has a block of this kind anywhere. */
export const designHas = (d: EmailDesign, type: DocBlockType) => d.rows.some((r) => r.columns.some((c) => c.blocks.some((b) => b.type === type)));
export { isDocBlock };
