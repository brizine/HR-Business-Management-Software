import { z } from "./zodCompat";
import {
  BLOCK_DEFAULTS, BLOCK_TYPES, COLUMN_DEFAULTS, DOC_BLOCK_TYPES, ROW_DEFAULTS, designId, isDocBlock, pdfSettingsSchema, phoneSettingsSchema,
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
  est_notes: "The estimate's notes for the customer, or words typed here for every estimate.",
  est_terms: "The estimate's terms, or words typed here for every estimate.",
  est_accept: "Accept, Pay As We Go and the rest. An estimate without this block gets it at the bottom.",
};
/** Blocks the email builder has that an estimate leaves out (an HTML block can't be drawn on the PDF). */
export const ESTIMATE_HIDDEN_BLOCKS: BlockType[] = ["html"];
export const ESTIMATE_TEXT_COLOR = "#1d2230", ESTIMATE_MUTED = "#667085";

const pad = (n: number): Props => ({ padTop: n, padRight: n, padBottom: n, padLeft: n });
const heading = (text: string): Props => ({ heading: text, headingColor: ESTIMATE_TEXT_COLOR, headingSize: 18 });
export const ESTIMATE_BLOCK_DEFAULTS: Record<DocBlockType, Props> = {
  est_header: { title: "", number: true, dates: true, address: true, company: true, amount: "total", titleSize: 26, titleColor: ESTIMATE_TEXT_COLOR, color: ESTIMATE_MUTED, align: "left", ...pad(10), hideOn: "" },
  est_offer: { heading: "", bg: "", color: "", radius: 10, align: "left", ...pad(10), hideOn: "" },
  est_program: { ...heading(""), align: "left", roundPrices: true, seasonTotal: true, lineDetails: true, roundTiming: true, ...pad(10), hideOn: "" },
  est_addons: { ...heading("Add-ons"), sub: "Tick any you'd like added.", align: "left", roundPrices: true, seasonTotal: true, lineDetails: true, roundTiming: true, ...pad(10), hideOn: "" },
  est_totals: { subtotal: true, align: "full", ...pad(10), hideOn: "" },
  est_notes: { ...heading("Notes"), body: "", color: ESTIMATE_TEXT_COLOR, align: "left", ...pad(10), hideOn: "" },
  est_terms: { ...heading("Terms"), body: "", color: ESTIMATE_MUTED, align: "left", ...pad(10), hideOn: "" },
  /**
   * The answer buttons: their words, colors (blank: the design's accent, words in a color readable on it) and
   * corners; on a prepay offer, the two choices with their prices above them and the line underneath (blank: the
   * standard words, with the live saving).
   */
  est_accept: {
    acceptText: "Accept", paygText: "Pay As We Go", changesText: "Ask for changes", declineText: "Decline",
    // On a prepay offer, the prepay choice and its button (blank: "Pre Pay", or the Accept words if they were changed).
    prepayText: "",
    // Which of the other buttons show (Accept, or Pre Pay on an offer, always does).
    showChanges: true, showDecline: true, showPayg: true,
    bg: "", color: "", otherBg: "#ffffff", otherColor: "#1d2230", radius: 8, align: "left",
    choices: true, acceptSub: "", paygSub: "", note: "", ...pad(10), hideOn: "",
    // The pages after an answer: a box of formatted words on each (blank: the standard words; see ESTIMATE_PAGE_BOXES).
    cardBox: "", thanksBox: "", changesBox: "", declinedBox: "",
  },
};
export const newEstimateBlock = (type: DocBlockType, p: Props = {}): Block => ({ id: designId(), type, p: { ...ESTIMATE_BLOCK_DEFAULTS[type], ...p } });

/**
 * The fixed words in each of the estimate's blocks, which a layout can change: on the page the customer opens, on
 * the PDF, or both. Left blank, each keeps its standard words (`std`). Typed words can hold merge tags, filled in for
 * each estimate. One list for the editor, the page, the PDF and the server, so they can't drift apart.
 */
export type EstimateWord = { k: string; label: string; std: string; on: "page" | "pdf" | "both"; group?: string };
export const ESTIMATE_WORDS: Record<DocBlockType, EstimateWord[]> = {
  est_header: [
    { k: "numberLine", label: "Line above the title", std: "Estimate (number) for (customer)", on: "page" },
    { k: "goodUntil", label: "Before the good-until date", std: "good until", on: "both" },
    { k: "docTitle", label: "Title at the top right", std: "ESTIMATE", on: "pdf" },
    { k: "numberLabel", label: "Estimate number", std: "Estimate #", on: "pdf" },
    { k: "dateLabel", label: "Date", std: "Date", on: "pdf" },
    { k: "customerNoLabel", label: "Customer number", std: "Customer #", on: "pdf" },
    { k: "preparedFor", label: "Above the customer", std: "Prepared for", on: "pdf" },
    { k: "amountLabel", label: "Above the amount", std: "Total", on: "pdf" },
    { k: "serviceLabel", label: "Before the service address", std: "Service address", on: "pdf" },
    // Under the header once the estimate is answered or has run out. The facts (who, when, how much) lead in; these follow.
    { k: "acceptedThanks", label: "After \"Accepted by … on …\"", std: "Thank you! We'll be in touch to schedule.", on: "page", group: "ONCE IT'S ANSWERED" },
    { k: "prepaidThanks", label: "After \"Prepaid $… on …\" (offers)", std: "Thank you!", on: "page", group: "ONCE IT'S ANSWERED" },
    { k: "cardPending", label: "After \"Accepted by … on …\", while a card is needed", std: "One more step: add a card or bank account so we can schedule your service.", on: "page", group: "ONCE IT'S ANSWERED" },
    { k: "paygAccepted", label: "After \"Accepted … on …:\" (offers, pay as we go)", std: "pay as we go, billed as each service is done. Thank you!", on: "page", group: "ONCE IT'S ANSWERED" },
    { k: "declinedNote", label: "When declined", std: "You declined this estimate. Changed your mind? Call or email us.", on: "page", group: "ONCE IT'S ANSWERED" },
    { k: "changesLead", label: "Before their message, once they've used Ask for changes", std: "You asked for changes", on: "page", group: "ONCE IT'S ANSWERED" },
    { k: "changesNote", label: "After their message", std: "We'll send an updated estimate. You can still accept this one as it is.", on: "page", group: "ONCE IT'S ANSWERED" },
    { k: "expiredNote", label: "When it has expired", std: "This estimate has expired. Call or email us for an updated one.", on: "page", group: "ONCE IT'S ANSWERED" },
    { k: "offerEndedNote", label: "After \"This offer ended on …\"", std: "Call or email us.", on: "page", group: "ONCE IT'S ANSWERED" },
  ],
  est_offer: [
    { k: "prepayRow", label: "Prepay row", std: "Prepay now", on: "both" },
    { k: "paygRow", label: "Pay as we go row", std: "Pay as we go", on: "both" },
  ],
  est_program: [
    { k: "seasonText", label: "Under a package's season total", std: "for the season", on: "page" },
    { k: "perAppText", label: "Under each application's price", std: "per application", on: "page" },
    { k: "recommendedText", label: "Recommended tag", std: "Recommended", on: "both" },
    { k: "descHead", label: "Description column", std: "Description", on: "pdf" },
    { k: "qtyHead", label: "Quantity column", std: "Qty", on: "pdf" },
    { k: "priceHead", label: "Price column", std: "Price", on: "pdf" },
    { k: "amountHead", label: "Amount column", std: "Amount", on: "pdf" },
  ],
  est_addons: [
    { k: "optionalText", label: "Optional tag", std: "optional", on: "both" },
    { k: "seasonText", label: "Under a package's season total", std: "for the season", on: "page" },
    { k: "perAppText", label: "Under each application's price", std: "per application", on: "page" },
    { k: "recommendedText", label: "Recommended tag", std: "Recommended", on: "both" },
    { k: "descHead", label: "Description column", std: "Description", on: "pdf" },
    { k: "qtyHead", label: "Quantity column", std: "Qty", on: "pdf" },
    { k: "priceHead", label: "Price column", std: "Price", on: "pdf" },
    { k: "amountHead", label: "Amount column", std: "Amount", on: "pdf" },
  ],
  est_totals: [
    { k: "subtotalLabel", label: "Subtotal", std: "Subtotal", on: "both" },
    { k: "totalLabel", label: "Total", std: "Total", on: "both" },
    { k: "prepayDiscountLabel", label: "Prepay discount", std: "Prepay discount", on: "both" },
    { k: "ifPrepayLabel", label: "Price if they prepay", std: "If you prepay", on: "both" },
    { k: "prepaidLabel", label: "Prepaid", std: "Prepaid", on: "both" },
    { k: "depositLabel", label: "Deposit to accept", std: "Deposit to accept", on: "page" },
    { k: "bracketNote", label: "Note under the totals", std: "Amounts in brackets are optional and not in the total.", on: "pdf" },
  ],
  est_notes: [],
  est_terms: [],
  est_accept: [
    { k: "acceptHeading", label: "Heading after Accept", std: "Accept the Estimate", on: "page", group: "AFTER A BUTTON IS PRESSED" },
    { k: "nameLabel", label: "Name box", std: "Your name", on: "page", group: "AFTER A BUTTON IS PRESSED" },
    { k: "noteLabel", label: "Note box", std: "Anything we should know? (optional)", on: "page", group: "AFTER A BUTTON IS PRESSED" },
    { k: "changesHeading", label: "Heading after Ask for changes", std: "Ask for Changes", on: "page", group: "AFTER A BUTTON IS PRESSED" },
    { k: "changesPrompt", label: "What to change box", std: "What would you like changed?", on: "page", group: "AFTER A BUTTON IS PRESSED" },
    { k: "sendText", label: "Send button", std: "Send", on: "page", group: "AFTER A BUTTON IS PRESSED" },
    { k: "declineHeading", label: "Heading after Decline", std: "Decline the Estimate", on: "page", group: "AFTER A BUTTON IS PRESSED" },
    { k: "declinePrompt", label: "Why box", std: "Mind telling us why? (optional)", on: "page", group: "AFTER A BUTTON IS PRESSED" },
    { k: "backText", label: "Back button", std: "Back", on: "page", group: "AFTER A BUTTON IS PRESSED" },
    { k: "acceptIntro", label: "Sentence after Accept", std: "Type your name to accept (the estimate) for (the total) and its terms.", on: "page", group: "AFTER A BUTTON IS PRESSED" },
    { k: "depositIntro", label: "Sentence after Accept, with a deposit", std: "Type your name to accept (the estimate) for (the total), then pay the (amount) deposit. It's accepted once the deposit goes through.", on: "page", group: "AFTER A BUTTON IS PRESSED" },
    { k: "prepayIntro", label: "Sentence after Pre Pay (offers)", std: "Type your name to accept (the offer), then pay (the prepay price) (you save …). It goes toward your invoices as each service is done, and it's accepted once the payment goes through.", on: "page", group: "AFTER A BUTTON IS PRESSED" },
    { k: "paygIntro", label: "Sentence after Pay As We Go (offers)", std: "Type your name to accept (the offer) for (the total), billed as each service is done.", on: "page", group: "AFTER A BUTTON IS PRESSED" },
    { k: "nameFirst", label: "Until a name is typed", std: "Type your name to continue to the payment.", on: "page", group: "AFTER A BUTTON IS PRESSED" },
    // The step after accepting when a card or bank account has to go on file (Settings → Company Defaults → Cards & Autopay).
    { k: "cardAccepted", label: "Top line", std: "Estimate (number) is accepted. Thank you!", on: "page", group: "CARD ON FILE STEP" },
    { k: "cardHeading", label: "Heading", std: "One More Step: A Card on File", on: "page", group: "CARD ON FILE STEP" },
    { k: "cardBody", label: "Why you ask", std: "We need a card or bank account on file before we can schedule your service. It's saved securely with Stripe and only used for your invoices.", on: "page", group: "CARD ON FILE STEP" },
    { k: "cardButton", label: "Save button", std: "Save", on: "page", group: "CARD ON FILE STEP" },
    { k: "cardLater", label: "Link to leave it for later", std: "I'll do this later", on: "page", group: "CARD ON FILE STEP" },
    { k: "cardThanks", label: "On the thank-you page, once it's saved", std: "Your payment method is saved.", on: "page", group: "CARD ON FILE STEP" },
    // The pages a customer goes to after answering, each at the top of the screen (a long estimate's top is out of sight).
    { k: "thanksHeading", label: "Heading", std: "Thank You!", on: "page", group: "THANK-YOU PAGE" },
    { k: "changesPageHeading", label: "Heading", std: "Thanks, We Got Your Message", on: "page", group: "MESSAGE SENT PAGE" },
    { k: "declinedPageHeading", label: "Heading", std: "Thanks for Letting Us Know", on: "page", group: "DECLINED PAGE" },
    { k: "viewEstimateText", label: "Button back to the estimate", std: "View your estimate", on: "page", group: "THE PAGES AFTER AN ANSWER" },
    { k: "acceptOnline", label: "Beside the QR code", std: "Accept online", on: "pdf", group: "ON THE PDF" },
    { k: "scanText", label: "How to use the code", std: "Scan the code with your phone's camera, or go to:", on: "pdf", group: "ON THE PDF" },
    { k: "acceptedBy", label: "Signature line", std: "Accepted by", on: "pdf", group: "ON THE PDF" },
    { k: "signDate", label: "Date line", std: "Date", on: "pdf", group: "ON THE PDF" },
  ],
};
/**
 * The standard words after a button is pressed follow the button: when the layout renames "Ask for changes" to
 * "What can we help you with?", the box it opens is headed "What can we help you with?" too, and so on. Words typed
 * for the heading itself still win. `accept`: the Accept Buttons block's settings.
 */
export function followUpWords(accept: Props = {}) {
  const renamed = (k: string, std: string) => {
    const v = typeof accept[k] === "string" ? (accept[k] as string).replace(/<[^>]*>/g, "").trim() : "";
    return v && v.toLowerCase() !== std.toLowerCase() ? v : null;
  };
  const acceptBtn = renamed("acceptText", "Accept"), changes = renamed("changesText", "Ask for changes"), decline = renamed("declineText", "Decline");
  return {
    acceptHeading: acceptBtn ?? "Accept the Estimate",
    changesHeading: changes ?? "Ask for Changes",
    declineHeading: decline ?? "Decline the Estimate",
    /** The box for their words: once the button is a general question, a general prompt. */
    changesPrompt: changes ? "Your message" : "What would you like changed?",
    /** Before the customer's own words, under the header, once they've sent them, and after them. */
    changesLead: changes ? "Your message" : "You asked for changes",
    changesNote: changes ? "We'll be in touch soon. You can still accept this one as it is." : "We'll send an updated estimate. You can still accept this one as it is.",
  };
}

/**
 * The boxes of formatted words on the pages a customer goes to after answering (the Accept Buttons block's): bold,
 * colors, links, lists and merge tags. Blank: the standard words here (the card page's box falls back to the layout's
 * older one-line "Why you ask" words, when those were typed).
 */
export const ESTIMATE_PAGE_BOXES: { k: "cardBox" | "thanksBox" | "changesBox" | "declinedBox"; label: string; std: string }[] = [
  { k: "cardBox", label: "Instructions above the card form", std: "<p>We need a card or bank account on file before we can schedule your service. It's saved securely with Stripe and only used for your invoices.</p>" },
  { k: "thanksBox", label: "Next steps", std: "<p>Your estimate is accepted. We'll be in touch soon to schedule your service.</p>" },
  { k: "changesBox", label: "Next steps", std: "<p>We'll look at your message and get back to you soon. Your estimate is still here, and you can accept it as it is any time.</p>" },
  { k: "declinedBox", label: "Next steps", std: "<p>Changed your mind? Call or email us any time.</p>" },
];

/** Every word key a block can hold (for cleaning and filling in merge tags). */
export const ESTIMATE_WORD_KEYS = [...new Set(Object.values(ESTIMATE_WORDS).flatMap((ws) => ws.map((w) => w.k)))];
/** A block's word: what the layout typed, else the standard words (which can depend on the estimate). */
export const estimateWord = (p: Props, k: string, std: string): string => (typeof p[k] === "string" && (p[k] as string).trim() ? (p[k] as string).trim() : std);
/** Text alignment of a block: left, center or right. */
export const blockAlign = (p: Props, d: "left" | "center" | "right" = "left"): "left" | "center" | "right" =>
  p.align === "center" || p.align === "right" || p.align === "left" ? p.align : d;

/** The page settings an estimate design starts with. `accent`: buttons, checkboxes, the offer box. */
export const ESTIMATE_DESIGN_DEFAULTS: Props = { width: 680, align: "center", bg: "#f2f4f7", contentBg: "#ffffff", font: "Helvetica", linkColor: "#1f7a3a", accent: "#1f7a3a" };

/** Saving a design: the email builder's shape, with the estimate's blocks allowed (and no HTML block). */
const prop = z.union([z.string().max(60_000), z.number().finite(), z.boolean()]);
// The Accept Buttons hold the most: their buttons, colors, every word after a button is pressed and the pages after.
const props = z.record(z.string().regex(/^[a-zA-Z]{1,24}$/), prop).refine((o) => Object.keys(o).length <= 90, "Too many settings");
const id = z.string().regex(/^[a-zA-Z0-9_-]{1,40}$/);
const item = z.record(z.string().regex(/^[a-z]{1,12}$/), z.string().max(2000));
const ESTIMATE_DESIGN_BLOCKS = [...BLOCK_TYPES.filter((t) => !ESTIMATE_HIDDEN_BLOCKS.includes(t)), ...DOC_BLOCK_TYPES] as unknown as [string, ...string[]];
const phone = phoneSettingsSchema;
/** The PDF view's own settings (the PDF only). */
const pdf = pdfSettingsSchema;
export const estimateDesignSchema = z.object({
  v: z.literal(1),
  p: props, m: phone, pdf,
  rows: z.array(z.object({
    id, p: props, m: phone, pdf,
    columns: z.array(z.object({
      id, span: z.number().int().min(1).max(12), p: props, m: phone, pdf,
      blocks: z.array(z.object({ id, type: z.enum(ESTIMATE_DESIGN_BLOCKS), p: props, m: phone, pdf, items: z.array(item).max(30).optional(), cells: z.array(z.array(z.string().max(2000)).max(8)).max(60).optional() })).max(60),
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
