import { z } from "zod";
import { designHasContent, emailDesignSchema } from "./emailDesign";

/**
 * Message templates (Resources → Templates), like Homeworks' email and text templates: one library
 * of emails and texts with merge tags such as {{CUSTOMER_FIRST_NAME}} (the same names Homeworks
 * uses, so imported templates work unchanged). Invoices, estimates and receipts are sent with the
 * template chosen for them; automations and the bulk Send pick from the same list.
 */

export const TEMPLATE_CHANNELS = ["email", "text"] as const;
export type TemplateChannel = (typeof TEMPLATE_CHANNELS)[number];
export const TEMPLATE_AUDIENCES = ["customer", "internal"] as const;
export type TemplateAudience = (typeof TEMPLATE_AUDIENCES)[number];
export const TEMPLATE_AUDIENCE_LABELS: Record<TemplateAudience, string> = { customer: "To customers", internal: "To your team" };

/** What a tag needs to have a value: a customer is always there; the rest only when sending about one. */
export type TagNeeds = "invoice" | "estimate" | "visit" | "payment";
export type TemplateTag = { tag: string; label: string; group: string; needs?: TagNeeds; link?: string; example: string };

/** Every merge tag, by group. `link` is the words shown for a link in an email. */
export const TEMPLATE_TAGS: TemplateTag[] = [
  { tag: "CUSTOMER_NAME", label: "Customer name", group: "Customer", example: "Jane Smith" },
  { tag: "CUSTOMER_FIRST_NAME", label: "First name", group: "Customer", example: "Jane" },
  { tag: "CUSTOMER_LAST_NAME", label: "Last name", group: "Customer", example: "Smith" },
  { tag: "CUSTOMER_COMPANY_NAME", label: "Customer's company", group: "Customer", example: "Smith Rentals LLC" },
  { tag: "CUSTOMER_NUMBER", label: "Customer #", group: "Customer", example: "1042" },
  { tag: "CUSTOMER_EMAIL", label: "Email", group: "Customer", example: "jane@example.com" },
  { tag: "CUSTOMER_PHONE", label: "Phone", group: "Customer", example: "(405) 555-0100" },
  { tag: "CUSTOMER_CELL", label: "Cell phone", group: "Customer", example: "(405) 555-0101" },
  { tag: "CUSTOMER_ADDRESS", label: "Address", group: "Customer", example: "123 Main St, Norman, OK 73069" },
  { tag: "CUSTOMER_CITY", label: "City", group: "Customer", example: "Norman" },
  { tag: "CUSTOMER_STATE", label: "State", group: "Customer", example: "OK" },
  { tag: "CUSTOMER_ZIP", label: "ZIP", group: "Customer", example: "73069" },
  { tag: "CUSTOMER_ACCOUNT_BALANCE", label: "Account balance", group: "Customer", example: "$120.00" },
  { tag: "CLIENT_PORTAL_LINK", label: "Customer portal link", group: "Links", link: "Your customer portal", example: "Your customer portal" },
  // In an email or text to one customer these two are that customer's own page, with no sign-in (see cardLinks on the server).
  { tag: "CLIENT_PORTAL_ADD_CREDIT_CARD_LINK", label: "Add a card or bank account link", group: "Links", link: "Add a card or bank account", example: "Add a card or bank account" },
  { tag: "AUTOPAY_SETUP_LINK", label: "Set up autopay link", group: "Links", link: "Set up automatic payments", example: "Set up automatic payments" },
  { tag: "REVIEW_PAGE", label: "Review link", group: "Links", link: "Leave us a review", example: "Leave us a review" },
  { tag: "UNSUBSCRIBE", label: "Unsubscribe link", group: "Links", link: "Unsubscribe", example: "Unsubscribe" },
  { tag: "COMPANY_NAME", label: "Your company name", group: "Company", example: "Pro Spray Lawn & Pest" },
  { tag: "COMPANY_PHONE", label: "Your phone", group: "Company", example: "(405) 555-0199" },
  { tag: "COMPANY_EMAIL", label: "Your email", group: "Company", example: "office@example.com" },
  { tag: "COMPANY_WEBSITE", label: "Your website", group: "Company", example: "www.example.com" },
  { tag: "COMPANY_ADDRESS", label: "Your address", group: "Company", example: "1 Main St, Norman, OK 73069" },
  { tag: "COMPANY_OWNER_FIRST_NAME", label: "Owner's first name", group: "Company", example: "Brian" },
  { tag: "COMPANY_OWNER_LAST_NAME", label: "Owner's last name", group: "Company", example: "Henderson" },
  { tag: "INVOICE_NUMBER", label: "Invoice #", group: "Invoice", needs: "invoice", example: "1042" },
  { tag: "INVOICE_TOTAL", label: "Invoice total", group: "Invoice", needs: "invoice", example: "$85.00" },
  { tag: "INVOICE_TAX", label: "Sales tax on the invoice", group: "Invoice", needs: "invoice", example: "$6.38" },
  { tag: "INVOICE_BALANCE", label: "Amount still due", group: "Invoice", needs: "invoice", example: "$85.00" },
  { tag: "INVOICE_DUE_DATE", label: "Due date", group: "Invoice", needs: "invoice", example: "December 10, 2026" },
  { tag: "INVOICES_LINKS", label: "View and pay link", group: "Invoice", needs: "invoice", link: "View and pay your invoice", example: "View and pay your invoice" },
  { tag: "FAILED_PAYMENT_METHOD", label: "Card or bank account that failed", group: "Invoice", needs: "invoice", example: "Visa ·· 4242" },
  { tag: "FAILED_PAYMENT_REASON", label: "Why the payment failed", group: "Invoice", needs: "invoice", example: "Declined by the card's bank" },
  { tag: "ESTIMATE_NUMBER", label: "Estimate #", group: "Estimate", needs: "estimate", example: "1007" },
  { tag: "ESTIMATE_TITLE", label: "Estimate title", group: "Estimate", needs: "estimate", example: "Core aeration and overseeding" },
  { tag: "ESTIMATE_NOTES", label: "Estimate's notes for the customer", group: "Estimate", needs: "estimate", example: "Thank you for choosing us! Every application is guaranteed." },
  { tag: "ESTIMATE_TERMS", label: "Estimate's terms", group: "Estimate", needs: "estimate", example: "Service renews automatically each year. To make changes or cancel, call or email us." },
  { tag: "ESTIMATE_TOTAL", label: "Estimate total", group: "Estimate", needs: "estimate", example: "$240.00" },
  { tag: "ESTIMATE_PRICES", label: "Price per application", group: "Estimate", needs: "estimate", example: "Fertilizer & weed control $65.00 per application (7 applications); Grub control $85.00 (optional)" },
  { tag: "PREPAY_SAVINGS", label: "Prepay discount", group: "Estimate", needs: "estimate", example: "5%" },
  { tag: "ESTIMATE_VALID_UNTIL", label: "Good until", group: "Estimate", needs: "estimate", example: "December 31, 2026" },
  { tag: "ESTIMATE_LINK", label: "View and accept link", group: "Estimate", needs: "estimate", link: "View and accept your estimate", example: "View and accept your estimate" },
  { tag: "ESTIMATE_CHANGES", label: "Changes the customer asked for", group: "Estimate", needs: "estimate", example: "Can you skip the back yard?" },
  { tag: "ESTIMATE_EDIT_LINK", label: "Office link to the estimate", group: "Estimate", needs: "estimate", link: "Open the estimate", example: "Open the estimate" },
  { tag: "EVENT_TITLE", label: "Work order title", group: "Work order", needs: "visit", example: "Round 3: fertilizer & weed control" },
  { tag: "EVENT_DATE", label: "Scheduled date", group: "Work order", needs: "visit", example: "Tuesday, December 1, 2026" },
  { tag: "EVENT_SCHEDULED_TIME", label: "Scheduled time", group: "Work order", needs: "visit", example: "9:00 AM" },
  { tag: "EVENT_ARRIVAL_WINDOW", label: "Arrival window (reads on after \"arriving\")", group: "Work order", needs: "visit", example: "between 10:00 AM and 12:00 PM" },
  { tag: "EVENT_PROPERTY_ADDRESS", label: "Property address", group: "Work order", needs: "visit", example: "123 Main St, Norman, OK 73069" },
  { tag: "EVENT_PROPERTY_STREET", label: "Property street (no city)", group: "Work order", needs: "visit", example: "123 Main St" },
  { tag: "EVENT_SERVICE", label: "Service, in lowercase (reads on after \"your\")", group: "Work order", needs: "visit", example: "lawn treatment" },
  { tag: "EVENT_PREVIOUS_DATE", label: "Day it was on (messages about a change of day)", group: "Work order", needs: "visit", example: "Monday, November 30, 2026" },
  { tag: "EVENT_CHANGE_REASON", label: "Why its day changed (reads on after \"because of\")", group: "Work order", needs: "visit", example: "rain" },
  { tag: "NOTES_TO_DISPATCHER", label: "Work order notes", group: "Work order", needs: "visit", example: "Back gate code 1234" },
  { tag: "EVENT_NOTES", label: "What the crew wrote when finished", group: "Work order", needs: "visit", example: "Treated front and back; gate latched" },
  { tag: "PROPERTY_NOT_SERVICED_REASON", label: "Why it was skipped", group: "Work order", needs: "visit", example: "Gate locked" },
  { tag: "SERVICE_SUMMARY_LINK", label: "Service summary link (once it's completed)", group: "Work order", needs: "visit", link: "See what we did", example: "See what we did" },
  { tag: "EMPLOYEE_FIRST_NAME", label: "Employee's first name (who did it, or who it's given to)", group: "Work order", needs: "visit", example: "Sam" },
  { tag: "EMPLOYEE_LAST_NAME", label: "Employee's last name", group: "Work order", needs: "visit", example: "Rivera" },
  { tag: "VISIT_FORM_NAME", label: "Visit form's name (in the email that sends a copy of one)", group: "Work order", needs: "visit", example: "Lawn Care Checklist" },
  { tag: "PAYMENT_AMOUNT", label: "Payment amount", group: "Payment", needs: "payment", example: "$85.00" },
  { tag: "PAYMENT_DATE", label: "Payment date", group: "Payment", needs: "payment", example: "November 25, 2026" },
  { tag: "PAYMENT_METHOD", label: "Paid by", group: "Payment", needs: "payment", example: "Visa ·· 4242" },
  { tag: "RECEIPT_LINK", label: "Receipt link (portal)", group: "Payment", needs: "payment", link: "See your payments", example: "See your payments" },
  { tag: "RECEIPT_ADMIN_LINK", label: "Office link to the invoice", group: "Payment", needs: "payment", link: "Open the invoice", example: "Open the invoice" },
  { tag: "MESSAGE", label: "Note typed when sending", group: "Other", example: "Thanks for your business this season!" },
  { tag: "CALL_NOTES", label: "Latest call note", group: "Other", example: "Called about a missed spot by the fence" },
  { tag: "TODAY", label: "Today's date", group: "Other", example: "November 25, 2026" },
  { tag: "CURRENT_MONTH", label: "This month", group: "Other", example: "November" },
  { tag: "CURRENT_YEAR", label: "This year", group: "Other", example: "2026" },
];
const TAG = new Map(TEMPLATE_TAGS.map((t) => [t.tag, t]));
export const templateTag = (tag: string) => TAG.get(tag);
export const TAG_GROUPS = [...new Set(TEMPLATE_TAGS.map((t) => t.group))];

/** Other names Homeworks uses for the same tag (its documents say CUSTOMER where its emails say CLIENT). */
export const TAG_ALIASES: Record<string, string> = {
  CUSTOMER_PORTAL_LINK: "CLIENT_PORTAL_LINK",
  CUSTOMER_PORTAL_ADD_CREDIT_CARD_LINK: "CLIENT_PORTAL_ADD_CREDIT_CARD_LINK",
};
const canon = (t: string) => TAG_ALIASES[t] ?? t;

const TAG_RE = /\{\{\s*([A-Z0-9_]+)\s*\}\}/g;
/** Tags used in a template (subject and body). */
export const usedTags = (...texts: (string | null | undefined)[]) => [...new Set(texts.flatMap((t) => [...(t ?? "").matchAll(TAG_RE)].map((m) => canon(m[1]))))];
/** {{WORDS}} that aren't tags (probably typos). */
export const unknownTags = (...texts: (string | null | undefined)[]) => usedTags(...texts).filter((t) => !TAG.has(t));
/** What the template needs to be sent with (an invoice, an estimate…). */
export const tagNeeds = (...texts: (string | null | undefined)[]) => [...new Set(usedTags(...texts).map((t) => TAG.get(t)?.needs ?? fieldTagNeeds(t)).filter((x): x is TagNeeds => !!x))];

/* ───────────── The company's own fields as tags ───────────── */

/**
 * A company's custom fields are merge tags too, named after the field: "Gate color" on a customer is
 * {{CUSTOMER_FIELD_GATE_COLOR}}. The customer's and the property's fill in whenever there's a customer (the property
 * is the one the message is about, else the customer's first); a work order's or an invoice's only when the message
 * is about one. Of Crewdesk's own property fields only the lawn sizes are offered: the gate code, pets and the notes
 * for the crew are not for a message that may go to many people.
 */
export const FIELD_TAG_TARGETS = ["customer", "property", "workorder", "invoice"] as const;
export type FieldTagTarget = (typeof FIELD_TAG_TARGETS)[number];
export const FIELD_TAG_GROUP = "Your fields";
const FIELD_TAG_PREFIX: Record<FieldTagTarget, string> = { customer: "CUSTOMER_FIELD_", property: "PROPERTY_FIELD_", workorder: "WORK_ORDER_FIELD_", invoice: "INVOICE_FIELD_" };
const FIELD_TAG_WORDS: Record<FieldTagTarget, string> = { customer: "customer", property: "property", workorder: "work order", invoice: "invoice" };
const FIELD_TAG_BUILTINS = new Set<string>(["frontSqFt", "backSqFt", "otherSqFt", "lawnSqFt"]);
function fieldTagNeeds(tag: string): TagNeeds | undefined {
  return tag.startsWith(FIELD_TAG_PREFIX.workorder) ? "visit" : tag.startsWith(FIELD_TAG_PREFIX.invoice) ? "invoice" : undefined;
}
const fieldSlug = (name: string) => name.normalize("NFKD").toUpperCase().replace(/[^A-Z0-9]+/g, "_").replace(/^_+|_+$/g, "").slice(0, 40).replace(/_+$/, "");
type FieldForTag = { id: string; appliesTo: string; name: string; type: string; builtin?: string | null; options?: string[] };
export type FieldTag = TemplateTag & { fieldId: string; appliesTo: FieldTagTarget; /** Every name the tag answers to: its own, and the one that stays the same if another field gets the same name. */ names: string[] };

/**
 * The merge tags for a company's fields. Two fields on the same kind of record whose names come to the same tag
 * each get a few characters of their own on the end, so neither is ever filled with the other's value.
 */
export function customFieldTags(fields: FieldForTag[]): FieldTag[] {
  const mine = fields.filter((f): f is FieldForTag & { appliesTo: FieldTagTarget } => (FIELD_TAG_TARGETS as readonly string[]).includes(f.appliesTo) && (!f.builtin || FIELD_TAG_BUILTINS.has(f.builtin)) && !!fieldSlug(f.name));
  const count = new Map<string, number>();
  const base = (f: FieldForTag & { appliesTo: FieldTagTarget }) => FIELD_TAG_PREFIX[f.appliesTo] + fieldSlug(f.name);
  for (const f of mine) count.set(base(f), (count.get(base(f)) ?? 0) + 1);
  return mine.map((f) => {
    const own = `${base(f)}_${f.id.replace(/-/g, "").slice(0, 4).toUpperCase()}`;
    const shared = (count.get(base(f)) ?? 0) > 1 || TAG.has(base(f));
    const example = f.type === "checkbox" ? "Yes" : f.type === "date" ? "Nov 23, 2026" : f.type === "decimal" || f.type === "integer" ? "4,200" : f.type === "select" ? f.options?.[0] ?? "A choice" : "What's typed in it";
    return {
      tag: shared ? own : base(f), names: shared ? [own] : [base(f), own], label: `${f.name} (${FIELD_TAG_WORDS[f.appliesTo]})`, group: FIELD_TAG_GROUP,
      needs: f.appliesTo === "workorder" ? "visit" : f.appliesTo === "invoice" ? "invoice" : undefined, example, fieldId: f.id, appliesTo: f.appliesTo,
    };
  });
}
/** {{WORDS}} that are neither Crewdesk's tags nor one of the company's fields. */
export const unknownTagsWith = (fieldTags: Pick<FieldTag, "names">[], ...texts: (string | null | undefined)[]) => {
  const known = new Set(fieldTags.flatMap((t) => t.names));
  return unknownTags(...texts).filter((t) => !known.has(t));
};

/**
 * The tags an estimate's own page and PDF fill in, which is all the estimate layouts offer: the customer's, the
 * company's and the estimate's, today's date, the portal and review links, and the customer's and property's own
 * fields. Left out: invoice, work order and payment tags and those fields (blank on an estimate), and what belongs in
 * a message rather than on the estimate itself: the note typed when sending, the latest call note, unsubscribe, the
 * office's own link to the estimate, and the card and autopay links (only an email or text gives those a link
 * straight to the customer's page; on an estimate they'd just be the portal's sign-in).
 */
const OFF_ESTIMATES = new Set(["MESSAGE", "CALL_NOTES", "UNSUBSCRIBE", "ESTIMATE_EDIT_LINK", "CLIENT_PORTAL_ADD_CREDIT_CARD_LINK", "AUTOPAY_SETUP_LINK"]);
export const estimateLayoutTags = <T extends Pick<TemplateTag, "tag" | "needs">>(tags: T[]): T[] =>
  tags.filter((t) => (!t.needs || t.needs === "estimate") && !OFF_ESTIMATES.has(t.tag));

export type TemplateVars = Record<string, string>;
const escHtml = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

/**
 * Fills the tags in. In an email body (`html`), values are escaped and link tags become links with
 * friendly words ("View and pay your invoice"); a link tag used as an href gives the bare address.
 * Tags with no value (or unknown ones) become nothing.
 */
export function fillTags(text: string, vars: TemplateVars, o: { html?: boolean; /** On paper a link is its address, not friendly words. */ plainLinks?: boolean } = {}): string {
  if (!o.html) return text.replace(TAG_RE, (_, t: string) => vars[canon(t)] ?? "");
  const hrefFilled = text.replace(/href=(["'])\s*\{\{\s*([A-Z0-9_]+)\s*\}\}\s*\1/g, (_, q: string, t: string) => `href=${q}${escHtml(vars[canon(t)] ?? "")}${q}`);
  return hrefFilled.replace(TAG_RE, (_, raw: string) => {
    const t = canon(raw);
    const v = vars[t];
    if (!v) return "";
    const def = TAG.get(t);
    return def?.link && !o.plainLinks && /^https?:\/\//.test(v) ? `<a href="${escHtml(v)}" data-cd-link="1">${escHtml(def.link)}</a>` : escHtml(v).replace(/\n/g, "<br>");
  });
}

/** Example values, for previews before a customer is picked. */
export const SAMPLE_TEMPLATE_VARS: TemplateVars = Object.fromEntries(TEMPLATE_TAGS.map((t) => [t.tag, t.link ? "https://example.com" : t.example]));

/* ───────────── Text messages ───────────── */

const GSM = "@£$¥èéùìòÇ\nØø\rÅåΔ_ΦΓΛΩΠΨΣΘΞÆæßÉ !\"#¤%&'()*+,-./0123456789:;<=>?¡ABCDEFGHIJKLMNOPQRSTUVWXYZÄÖÑÜ§¿abcdefghijklmnopqrstuvwxyzäöñüà";
const GSM_EXT = "^{}\\[~]|€\f";
/**
 * How many text segments a message takes: plain characters fit 160 in one (153 each when split);
 * one emoji or other special character switches the whole text to 70 (67 each when split).
 */
export function smsSegments(text: string): { encoding: "GSM-7" | "Unicode"; units: number; segments: number; perSegment: number } {
  let units = 0;
  let unicode = false;
  for (const ch of text) {
    if (GSM.includes(ch)) units += 1;
    else if (GSM_EXT.includes(ch)) units += 2;
    else { unicode = true; break; }
  }
  if (unicode) {
    const n = [...text].reduce((s, ch) => s + (ch.codePointAt(0)! > 0xffff ? 2 : 1), 0);
    return { encoding: "Unicode", units: n, segments: n === 0 ? 0 : n <= 70 ? 1 : Math.ceil(n / 67), perSegment: n <= 70 ? 70 : 67 };
  }
  return { encoding: "GSM-7", units, segments: units === 0 ? 0 : units <= 160 ? 1 : Math.ceil(units / 153), perSegment: units <= 160 ? 160 : 153 };
}

/** An email body as plain text (the text part of an email, and imported texts). */
export function htmlToText(html: string): string {
  return html
    .replace(/\r/g, "")
    .replace(/<a\s[^>]*href="([^"]*)"[^>]*>([\s\S]*?)<\/a>/gi, (_, href: string, label: string) => {
      const l = label.replace(/<[^>]+>/g, "").trim();
      return l && l !== href ? `${l}: ${href}` : href;
    })
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<\/(p|h[1-6]|div|ul|ol)>\s*/gi, "\n\n")
    .replace(/<li[^>]*>/gi, "• ")
    .replace(/<\/li>/gi, "\n")
    .replace(/<[^>]+>/g, "")
    .replace(/&nbsp;/g, " ").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&amp;/g, "&")
    .replace(/[ \t]+\n/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

/* ───────────── Saving and sending ───────────── */

const blankToNull = (v: unknown) => (typeof v === "string" && v.trim() === "" ? null : v);
export const TEMPLATE_TEXT_MAX = 1600;

export const templateSchema = z.object({
  channel: z.enum(TEMPLATE_CHANNELS),
  audience: z.enum(TEMPLATE_AUDIENCES).default("customer"),
  name: z.string().trim().min(1, "Name the template").max(120),
  subject: z.preprocess(blankToNull, z.string().trim().max(250).nullable()).optional(),
  body: z.string().max(400_000).default(""),
  /** An email made in the builder: its rows, columns and blocks (the body is made from it). */
  design: emailDesignSchema.nullable().optional(),
}).superRefine((v, ctx) => {
  if (v.channel === "email" && !v.subject) ctx.addIssue({ code: "custom", path: ["subject"], message: "Enter the subject" });
  if (v.channel === "email" && v.design) {
    if (!designHasContent(v.design)) ctx.addIssue({ code: "custom", path: ["design"], message: "This template has no content. Add text or an image before saving." });
    return;
  }
  const empty = v.channel === "email" ? !htmlToText(v.body).trim() : !v.body.trim();
  if (empty) ctx.addIssue({ code: "custom", path: ["body"], message: "Write the message" });
  if (v.channel === "text" && v.body.length > TEMPLATE_TEXT_MAX) ctx.addIssue({ code: "custom", path: ["body"], message: `Keep texts under ${TEMPLATE_TEXT_MAX} characters` });
});
export type TemplateInput = z.infer<typeof templateSchema>;

/** Preview or test: the template as typed, filled in for a customer (and an invoice, estimate…). */
export const templatePreviewSchema = z.object({
  channel: z.enum(TEMPLATE_CHANNELS),
  subject: z.string().max(250).nullable().optional(),
  body: z.string().max(400_000).default(""),
  /** An email being made in the builder (shown as designed). */
  design: emailDesignSchema.nullable().optional(),
  /** A test email: where to send it (yourself when left out). */
  to: z.preprocess(blankToNull, z.string().trim().email("Invalid email format.").max(200).nullable()).optional(),
  customerId: z.string().uuid().nullable().optional(),
  invoiceId: z.string().uuid().nullable().optional(),
  estimateId: z.string().uuid().nullable().optional(),
  visitId: z.string().uuid().nullable().optional(),
  paymentId: z.string().uuid().nullable().optional(),
});

/** The messages Crewdesk sends that use a chosen template (like Homeworks' default invoice, estimate and receipt templates). */
export const MESSAGE_KINDS = ["invoice", "estimate", "estimate_reminder", "receipt"] as const;
export type MessageKind = (typeof MESSAGE_KINDS)[number];
export const MESSAGE_KIND_LABELS: Record<MessageKind, string> = { invoice: "Invoices", estimate: "Estimates", estimate_reminder: "Estimate reminders", receipt: "Payment receipts" };
export const MESSAGE_KIND_NEEDS: Record<MessageKind, TagNeeds[]> = { invoice: ["invoice"], estimate: ["estimate"], estimate_reminder: ["estimate"], receipt: ["invoice", "payment"] };

const uuidOrNull = z.preprocess(blankToNull, z.string().uuid().nullable());
const kindDefaults = z.object({ email: uuidOrNull, text: uuidOrNull, attachPdf: z.boolean().default(true) });
export const templateDefaultsSchema = z.object({
  invoice: kindDefaults, estimate: kindDefaults, receipt: kindDefaults,
  estimate_reminder: kindDefaults.default({ email: null, text: null, attachPdf: false }),
  /** For {{REVIEW_PAGE}}: your Google (or other) review page. */
  reviewUrl: z.preprocess(blankToNull, z.string().trim().url("Enter the whole address, starting with https://").max(500).nullable()).optional(),
});
export type TemplateDefaults = z.infer<typeof templateDefaultsSchema>;

/** Templates from another system (Homeworks), as Crewdesk's import file has them. */
export const templateImportSchema = z.object({
  source: z.string().max(40).default("homeworks"),
  templates: z.array(z.object({
    channel: z.enum(TEMPLATE_CHANNELS),
    name: z.string().trim().min(1).max(120),
    audience: z.enum(TEMPLATE_AUDIENCES).default("customer"),
    subject: z.string().max(250).nullable().optional(),
    body: z.string().max(400_000).default(""),
    /** An email's design from Homeworks' builder, as Homeworks saved it. */
    bee: z.unknown().optional(),
    system: z.boolean().optional(),
    homeworksId: z.union([z.number(), z.string()]).optional(),
  })).min(1, "The file has no templates").max(1000),
});

/**
 * Crewdesk's own templates for what it sends (one per kind and channel). Every company gets a
 * copy it can change; "Reset" puts this wording back.
 */
export type SystemTemplate = { key: string; kind: MessageKind | "visitform" | "prepay_offer" | "payment_failed" | "statement" | "card_link" | "on_my_way" | "visit_reminder" | "service_done" | "review_request" | "card_needed" | "day_change"; channel: TemplateChannel; name: string; subject?: string; body: string };
/**
 * What a customer hears when a work order's day changes and the office ticks "Tell customers" (the way each asked:
 * a text or an email): put on a day (Edit work orders, scheduling from the waiting list), moved for the weather (Rain
 * or wind day), or sent back to the waiting list.
 */
export const DAY_CHANGE_TEMPLATE_KEYS = {
  scheduled: { email: "day_scheduled_email", text: "day_scheduled_text" },
  moved: { email: "day_moved_email", text: "day_moved_text" },
  put_off: { email: "day_put_off_email", text: "day_put_off_text" },
  request: { email: "day_request_email", text: "day_request_text" },
  behind: { email: "day_behind_email", text: "day_behind_text" },
  sooner: { email: "day_sooner_email", text: "day_sooner_text" },
  timing: { email: "day_timing_email", text: "day_timing_text" },
} as const;
export type DayChange = keyof typeof DAY_CHANGE_TEMPLATE_KEYS;
/**
 * The prebuilt messages Edit work orders offers for its Previsit notification when work is put on a day, in the
 * menu's order. "Moved for the weather" there says "because of the weather".
 */
export const PREVISIT_MESSAGES = [
  { key: "scheduled", label: "Reschedule" },
  { key: "moved", label: "Moved for the weather" },
  { key: "request", label: "Moved at your request" },
  { key: "behind", label: "We're running behind" },
  { key: "sooner", label: "Coming sooner" },
  { key: "timing", label: "Better timing for your lawn" },
] as const satisfies readonly { key: DayChange; label: string }[];
export type PrevisitMessage = (typeof PREVISIT_MESSAGES)[number]["key"];
export const PREVISIT_MESSAGE_KEYS = PREVISIT_MESSAGES.map((m) => m.key) as [PrevisitMessage, ...PrevisitMessage[]];
/** What "Moved for the weather" says is the reason when it's picked in Edit work orders (Rain day says rain, wind…). */
export const PREVISIT_WEATHER_REASON = "the weather";
/** When each day-change message goes out, for the template editor. */
export const DAY_CHANGE_SENT_WHEN: Record<DayChange, string> = {
  scheduled: "Goes out when work is scheduled from the waiting list, or moved to another day in Edit work orders with Previsit notification ticked (it's the message picked unless you choose another). Each customer gets the text or the email, the way they asked.",
  moved: "Goes out when Rain day moves a truck's work to another day with the box to tell customers ticked, or when it's the message picked for a Previsit notification in Edit work orders (there it says \"because of the weather\"). Each customer gets the text or the email, the way they asked.",
  request: "One of the messages to pick for a Previsit notification when you move work to another day in Edit work orders: for a customer who asked for a different day. Each customer gets the text or the email, the way they asked.",
  behind: "One of the messages to pick for a Previsit notification when you move work to another day in Edit work orders: when you're behind schedule. Each customer gets the text or the email, the way they asked.",
  sooner: "One of the messages to pick for a Previsit notification when you move work to another day in Edit work orders: when you can come earlier than planned. Each customer gets the text or the email, the way they asked.",
  timing: "One of the messages to pick for a Previsit notification when you move work to another day in Edit work orders: when the day moves so the treatment works best (weather, season, growth). Each customer gets the text or the email, the way they asked.",
  put_off: "Goes out when work is sent back to the waiting list (Rain day, or Edit work orders → Waiting list), with the box to tell customers ticked. Each customer gets the text or the email, the way they asked.",
};
/** The change a Crewdesk template is for, from its key ("day_moved_text" → "moved"). */
export const dayChangeOf = (key: string | null | undefined): DayChange | null =>
  (Object.keys(DAY_CHANGE_TEMPLATE_KEYS) as DayChange[]).find((c) => DAY_CHANGE_TEMPLATE_KEYS[c].email === key || DAY_CHANGE_TEMPLATE_KEYS[c].text === key) ?? null;
/** Crewdesk's own email and text for a prepay offer (Billing → Prepay Offers picks these unless others are chosen). */
export const PREPAY_OFFER_TEMPLATE_KEYS = { email: "prepay_offer_email", text: "prepay_offer_text" } as const;
/** The email that sends a customer a copy of a submitted visit form (when the form is set to). */
export const VISIT_FORM_TEMPLATE_KEY = "visitform_email";
/** The email a statement goes out with (a customer's page → Statement → Email it). */
export const STATEMENT_TEMPLATE_KEY = "statement_email";
/** What a "set up autopay" or "add a card" link goes out with (a customer's page → Set up autopay). */
export const CARD_LINK_TEMPLATE_KEYS = {
  autopay: { email: "autopay_setup_email", text: "autopay_setup_text" },
  card: { email: "card_link_email", text: "card_link_text" },
} as const;
export type CardLinkPurpose = keyof typeof CARD_LINK_TEMPLATE_KEYS;
/** How long one of those links works. */
export const CARD_LINK_DAYS = 30;
export const SYSTEM_TEMPLATES: SystemTemplate[] = [
  {
    key: "invoice_email", kind: "invoice", channel: "email", name: "Invoice (Crewdesk)",
    subject: "Invoice {{INVOICE_NUMBER}} from {{COMPANY_NAME}}: {{INVOICE_BALANCE}} due {{INVOICE_DUE_DATE}}",
    body: `<p>Hello {{CUSTOMER_NAME}},</p>
<p>{{MESSAGE}}</p>
<p>Your invoice <strong>{{INVOICE_NUMBER}}</strong> from {{COMPANY_NAME}} is attached.</p>
<p>Amount due: <strong>{{INVOICE_BALANCE}}</strong><br>Due: {{INVOICE_DUE_DATE}}</p>
<p>{{INVOICES_LINKS}}</p>
<p>To pay by check, mail it with the bottom part of the invoice. Questions? Just reply to this email or call {{COMPANY_PHONE}}.</p>
<p>Thank you,<br>{{COMPANY_NAME}}</p>`,
  },
  { key: "invoice_text", kind: "invoice", channel: "text", name: "Invoice text (Crewdesk)", body: "Hi {{CUSTOMER_FIRST_NAME}}, your invoice {{INVOICE_NUMBER}} from {{COMPANY_NAME}} for {{INVOICE_BALANCE}} is ready: {{INVOICES_LINKS}}" },
  {
    key: "estimate_email", kind: "estimate", channel: "email", name: "Estimate (Crewdesk)",
    subject: "Estimate {{ESTIMATE_NUMBER}} from {{COMPANY_NAME}}",
    body: `<p>Hello {{CUSTOMER_NAME}},</p>
<p>{{MESSAGE}}</p>
<p>Here's your estimate {{ESTIMATE_NUMBER}} ({{ESTIMATE_TITLE}}) from {{COMPANY_NAME}}: <strong>{{ESTIMATE_TOTAL}}</strong>.</p>
<p>{{ESTIMATE_LINK}}</p>
<p>See it, choose any options, and accept it online. The PDF is attached too. Questions? Just reply to this email or call {{COMPANY_PHONE}}.</p>
<p>Thank you,<br>{{COMPANY_NAME}}</p>`,
  },
  { key: "estimate_text", kind: "estimate", channel: "text", name: "Estimate text (Crewdesk)", body: "Hi {{CUSTOMER_FIRST_NAME}}, here's your estimate from {{COMPANY_NAME}}: {{ESTIMATE_PRICES}}. See it and accept it here: {{ESTIMATE_LINK}}" },
  {
    key: "estimate_reminder_email", kind: "estimate_reminder", channel: "email", name: "Estimate reminder (Crewdesk)",
    subject: "Reminder: your estimate from {{COMPANY_NAME}}",
    body: `<p>Hi {{CUSTOMER_FIRST_NAME}},</p>
<p>Just a reminder that your estimate {{ESTIMATE_NUMBER}} from {{COMPANY_NAME}} is ready whenever you are: {{ESTIMATE_PRICES}}.</p>
<p>{{ESTIMATE_LINK}}</p>
<p>Questions? Reply to this email or give us a call.</p>
<p>{{COMPANY_NAME}}</p>`,
  },
  { key: "estimate_reminder_text", kind: "estimate_reminder", channel: "text", name: "Estimate reminder text (Crewdesk)", body: "Hi {{CUSTOMER_FIRST_NAME}}, a reminder from {{COMPANY_NAME}}: your estimate is ready ({{ESTIMATE_PRICES}}). See it and accept it here: {{ESTIMATE_LINK}}" },
  {
    key: "receipt_email", kind: "receipt", channel: "email", name: "Payment receipt (Crewdesk)",
    subject: "Payment received: invoice {{INVOICE_NUMBER}} from {{COMPANY_NAME}}",
    body: `<p>Thank you, {{CUSTOMER_NAME}}.</p>
<p>We received your payment of <strong>{{PAYMENT_AMOUNT}}</strong> for invoice {{INVOICE_NUMBER}} ({{PAYMENT_METHOD}}).</p>
<p>Remaining balance on this invoice: {{INVOICE_BALANCE}}</p>
<p>{{COMPANY_NAME}}</p>`,
  },
  { key: "receipt_text", kind: "receipt", channel: "text", name: "Payment receipt text (Crewdesk)", body: "Thank you, {{CUSTOMER_FIRST_NAME}}! We received your payment of {{PAYMENT_AMOUNT}} for invoice {{INVOICE_NUMBER}}. - {{COMPANY_NAME}}" },
  {
    key: "prepay_offer_email", kind: "prepay_offer", channel: "email", name: "Prepay offer (Crewdesk)",
    subject: "Renew with {{COMPANY_NAME}} and save {{PREPAY_SAVINGS}}",
    body: `<p>Hi {{CUSTOMER_FIRST_NAME}},</p>
<p>It's time to renew your lawn program. Prepay by {{ESTIMATE_VALID_UNTIL}} and save {{PREPAY_SAVINGS}}, or choose to pay as we go.</p>
<p>Your program: {{ESTIMATE_PRICES}}</p>
<p>You can also add services on the same page.</p>
<p>{{ESTIMATE_LINK}}</p>
<p>Thank you,<br>{{COMPANY_NAME}}</p>`,
  },
  { key: "prepay_offer_text", kind: "prepay_offer", channel: "text", name: "Prepay offer text (Crewdesk)", body: "Hi {{CUSTOMER_FIRST_NAME}}, it's time to renew with {{COMPANY_NAME}}: {{ESTIMATE_PRICES}}. Prepay by {{ESTIMATE_VALID_UNTIL}} and save {{PREPAY_SAVINGS}}: {{ESTIMATE_LINK}}" },
  {
    key: VISIT_FORM_TEMPLATE_KEY, kind: "visitform", channel: "email", name: "Visit form copy (Crewdesk)",
    subject: "{{VISIT_FORM_NAME}} from {{COMPANY_NAME}}",
    body: `<p>Hello {{CUSTOMER_NAME}},</p>
<p>Attached is a copy of the {{VISIT_FORM_NAME}} from our visit to {{EVENT_PROPERTY_ADDRESS}}.</p>
<p>Questions? Just reply to this email or call {{COMPANY_PHONE}}.</p>
<p>Thank you,<br>{{COMPANY_NAME}}</p>`,
  },
  {
    // What the ready-made "Failed payment" automation sends (Resources → Automations).
    key: "payment_failed_email", kind: "payment_failed", channel: "email", name: "Failed payment (Crewdesk)",
    subject: "Your payment to {{COMPANY_NAME}} didn't go through",
    body: `<p>Hello {{CUSTOMER_NAME}},</p>
<p>We tried to charge {{FAILED_PAYMENT_METHOD}} for invoice {{INVOICE_NUMBER}} and the payment didn't go through. The amount still due is <strong>{{INVOICE_BALANCE}}</strong>.</p>
<p>{{INVOICES_LINKS}}</p>
<p>You can pay there with another card or bank account. To change the one we keep on file: {{CLIENT_PORTAL_ADD_CREDIT_CARD_LINK}}.</p>
<p>If nothing changes we'll try the payment again in a few days. Questions? Just reply to this email or call {{COMPANY_PHONE}}.</p>
<p>Thank you,<br>{{COMPANY_NAME}}</p>`,
  },
  {
    // What goes with a statement (the customer's unpaid invoices on one page, attached as a PDF).
    key: STATEMENT_TEMPLATE_KEY, kind: "statement", channel: "email", name: "Statement (Crewdesk)",
    subject: "Your statement from {{COMPANY_NAME}}",
    body: `<p>Hello {{CUSTOMER_NAME}},</p>
<p>{{MESSAGE}}</p>
<p>Your statement from {{COMPANY_NAME}} is attached. It lists every invoice that is still unpaid.</p>
<p>Amount due: <strong>{{CUSTOMER_ACCOUNT_BALANCE}}</strong></p>
<p>{{INVOICES_LINKS}}</p>
<p>Questions? Just reply to this email or call {{COMPANY_PHONE}}.</p>
<p>Thank you,<br>{{COMPANY_NAME}}</p>`,
  },
  {
    // The office's "Set up autopay" link: the customer adds a card or bank account and agrees to automatic payments.
    key: CARD_LINK_TEMPLATE_KEYS.autopay.email, kind: "card_link", channel: "email", name: "Set up autopay (Crewdesk)",
    subject: "Set up automatic payments with {{COMPANY_NAME}}",
    body: `<p>Hello {{CUSTOMER_NAME}},</p>
<p>{{MESSAGE}}</p>
<p>You can have your invoices from {{COMPANY_NAME}} paid automatically, by card or from your bank account. It takes about a minute and there is nothing to sign in to.</p>
<p>{{AUTOPAY_SETUP_LINK}}</p>
<p>The link works for 30 days. Your card or bank details go straight to Stripe, the company that handles our payments.</p>
<p>Questions? Just reply to this email or call {{COMPANY_PHONE}}.</p>
<p>Thank you,<br>{{COMPANY_NAME}}</p>`,
  },
  { key: CARD_LINK_TEMPLATE_KEYS.autopay.text, kind: "card_link", channel: "text", name: "Set up autopay text (Crewdesk)", body: "Hi {{CUSTOMER_FIRST_NAME}}, here's the link to set up automatic payments with {{COMPANY_NAME}}. It takes about a minute: {{AUTOPAY_SETUP_LINK}}" },
  {
    // The same page without the question about automatic payments: it only puts a card or bank account on file.
    key: CARD_LINK_TEMPLATE_KEYS.card.email, kind: "card_link", channel: "email", name: "Add a card on file (Crewdesk)",
    subject: "Add a card or bank account for {{COMPANY_NAME}}",
    body: `<p>Hello {{CUSTOMER_NAME}},</p>
<p>{{MESSAGE}}</p>
<p>Please add a card or bank account for your account with {{COMPANY_NAME}}. It takes about a minute and there is nothing to sign in to.</p>
<p>{{CLIENT_PORTAL_ADD_CREDIT_CARD_LINK}}</p>
<p>The link works for 30 days. Your card or bank details go straight to Stripe, the company that handles our payments.</p>
<p>Questions? Just reply to this email or call {{COMPANY_PHONE}}.</p>
<p>Thank you,<br>{{COMPANY_NAME}}</p>`,
  },
  { key: CARD_LINK_TEMPLATE_KEYS.card.text, kind: "card_link", channel: "text", name: "Add a card on file text (Crewdesk)", body: "Hi {{CUSTOMER_FIRST_NAME}}, here's the link to add a card or bank account for {{COMPANY_NAME}}. It takes about a minute: {{CLIENT_PORTAL_ADD_CREDIT_CARD_LINK}}" },
  { key: "payment_failed_text", kind: "payment_failed", channel: "text", name: "Failed payment text (Crewdesk)", body: "Hi {{CUSTOMER_FIRST_NAME}}, your payment to {{COMPANY_NAME}} for invoice {{INVOICE_NUMBER}} ({{INVOICE_BALANCE}}) didn't go through. You can pay or update your card here: {{INVOICES_LINKS}}" },
  {
    key: "on_my_way_email", kind: "on_my_way", channel: "email", name: "On my way (Crewdesk)",
    subject: "{{COMPANY_NAME}} is on the way",
    body: `<p>Hi {{CUSTOMER_FIRST_NAME}},</p>
<p>{{EMPLOYEE_FIRST_NAME}} from {{COMPANY_NAME}} is on the way to {{EVENT_PROPERTY_ADDRESS}}.</p>
<p>Questions? Call us at {{COMPANY_PHONE}}.</p>
<p>Thank you,<br>{{COMPANY_NAME}}</p>`,
  },
  {
    key: "card_needed_email", kind: "card_needed", channel: "email", name: "Card on file needed (Crewdesk)",
    subject: "One more step to schedule your service with {{COMPANY_NAME}}",
    body: `<p>Hi {{CUSTOMER_FIRST_NAME}},</p>
<p>Thank you for accepting estimate {{ESTIMATE_NUMBER}}! There's one more step before we can schedule your service: a card or bank account on file. It's saved securely and only used for your invoices.</p>
<p><a href="{{ESTIMATE_LINK}}" data-cd-link="1">Add a card or bank account</a></p>
<p>Questions? Call us at {{COMPANY_PHONE}}.</p>
<p>Thank you,<br>{{COMPANY_NAME}}</p>`,
  },
  { key: "card_needed_text", kind: "card_needed", channel: "text", name: "Card on file needed text (Crewdesk)", body: "Hi {{CUSTOMER_FIRST_NAME}}, thanks for accepting your estimate from {{COMPANY_NAME}}! One more step before we can schedule: add a card or bank account here: {{ESTIMATE_LINK}}" },
  { key: "on_my_way_text", kind: "on_my_way", channel: "text", name: "On my way text (Crewdesk)", body: "Hi {{CUSTOMER_FIRST_NAME}}, {{EMPLOYEE_FIRST_NAME}} from {{COMPANY_NAME}} is on the way to {{EVENT_PROPERTY_ADDRESS}}." },
  {
    key: "visit_reminder_email", kind: "visit_reminder", channel: "email", name: "Service reminder (Crewdesk)",
    subject: "Reminder: {{COMPANY_NAME}} is coming {{EVENT_DATE}}",
    body: `<p>Hi {{CUSTOMER_FIRST_NAME}},</p>
<p>This is a reminder that we're scheduled to service {{EVENT_PROPERTY_ADDRESS}} on {{EVENT_DATE}}, arriving {{EVENT_ARRIVAL_WINDOW}}.</p>
<p>What's scheduled: {{EVENT_TITLE}}</p>
<p>You don't need to be home. Please unlock any gates and keep pets inside while we're there.</p>
<p>Need to change something? Call us at {{COMPANY_PHONE}}.</p>
<p>Thank you,<br>{{COMPANY_NAME}}</p>`,
  },
  { key: "visit_reminder_text", kind: "visit_reminder", channel: "text", name: "Service reminder text (Crewdesk)", body: "Hi {{CUSTOMER_FIRST_NAME}}, a reminder from {{COMPANY_NAME}}: we're scheduled to service {{EVENT_PROPERTY_ADDRESS}} on {{EVENT_DATE}}, arriving {{EVENT_ARRIVAL_WINDOW}}. Please unlock any gates and keep pets inside. Questions? {{COMPANY_PHONE}}" },
  {
    key: "service_done_email", kind: "service_done", channel: "email", name: "Service completed (Crewdesk)",
    subject: "Your service is complete",
    body: `<p>Hi {{CUSTOMER_FIRST_NAME}},</p>
<p>{{COMPANY_NAME}} has completed your service at {{EVENT_PROPERTY_ADDRESS}}: {{EVENT_TITLE}}.</p>
<p>{{SERVICE_SUMMARY_LINK}}</p>
<p>Questions? Call us at {{COMPANY_PHONE}}.</p>
<p>Thank you,<br>{{COMPANY_NAME}}</p>`,
  },
  { key: "service_done_text", kind: "service_done", channel: "text", name: "Service completed text (Crewdesk)", body: "Hi {{CUSTOMER_FIRST_NAME}}, {{COMPANY_NAME}} has completed your service at {{EVENT_PROPERTY_ADDRESS}}. See what we did: {{SERVICE_SUMMARY_LINK}}" },
  {
    key: "review_request_email", kind: "review_request", channel: "email", name: "Review request (Crewdesk)",
    subject: "How did we do?",
    body: `<p>Hi {{CUSTOMER_FIRST_NAME}},</p>
<p>Thank you for choosing {{COMPANY_NAME}}. Would you take a minute to leave us a review? It helps your neighbors find us.</p>
<p>{{REVIEW_PAGE}}</p>
<p>If anything wasn't right, please call us at {{COMPANY_PHONE}} and we'll make it right.</p>
<p>Thank you,<br>{{COMPANY_NAME}}</p>`,
  },
  { key: "review_request_text", kind: "review_request", channel: "text", name: "Review request text (Crewdesk)", body: "Hi {{CUSTOMER_FIRST_NAME}}, thank you for choosing {{COMPANY_NAME}}! Would you take a minute to leave us a review? {{REVIEW_PAGE}} If anything wasn't right, call us at {{COMPANY_PHONE}} and we'll make it right." },
  {
    key: DAY_CHANGE_TEMPLATE_KEYS.scheduled.email, kind: "day_change", channel: "email", name: "Reschedule (Crewdesk)",
    subject: "{{COMPANY_NAME}}: your {{EVENT_SERVICE}} is scheduled for {{EVENT_DATE}}",
    body: `<p>Hello {{CUSTOMER_FIRST_NAME}},</p>
<p>We're scheduled for {{EVENT_SERVICE}} at {{EVENT_PROPERTY_STREET}} on {{EVENT_DATE}}, arriving {{EVENT_ARRIVAL_WINDOW}}.</p>
<p>Thank you,<br>{{COMPANY_NAME}}</p>`,
  },
  { key: DAY_CHANGE_TEMPLATE_KEYS.scheduled.text, kind: "day_change", channel: "text", name: "Reschedule text (Crewdesk)", body: "{{COMPANY_NAME}}: we're scheduled for {{EVENT_SERVICE}} at {{EVENT_PROPERTY_STREET}} on {{EVENT_DATE}}, arriving {{EVENT_ARRIVAL_WINDOW}}. Reply STOP to opt out." },
  {
    key: DAY_CHANGE_TEMPLATE_KEYS.moved.email, kind: "day_change", channel: "email", name: "Moved for the weather (Crewdesk)",
    subject: "{{COMPANY_NAME}}: your {{EVENT_SERVICE}} is moving to {{EVENT_DATE}}",
    body: `<p>Hello {{CUSTOMER_FIRST_NAME}},</p>
<p>Because of {{EVENT_CHANGE_REASON}}, your {{EVENT_SERVICE}} is moving to {{EVENT_DATE}}.</p>
<p>Thank you,<br>{{COMPANY_NAME}}</p>`,
  },
  { key: DAY_CHANGE_TEMPLATE_KEYS.moved.text, kind: "day_change", channel: "text", name: "Moved for the weather text (Crewdesk)", body: "{{COMPANY_NAME}}: because of {{EVENT_CHANGE_REASON}}, your {{EVENT_SERVICE}} is moving to {{EVENT_DATE}}. Reply STOP to opt out." },
  {
    key: DAY_CHANGE_TEMPLATE_KEYS.put_off.email, kind: "day_change", channel: "email", name: "Back to the waiting list (Crewdesk)",
    subject: "{{COMPANY_NAME}}: your {{EVENT_SERVICE}} on {{EVENT_PREVIOUS_DATE}}",
    body: `<p>Hello {{CUSTOMER_FIRST_NAME}},</p>
<p>Because of {{EVENT_CHANGE_REASON}}, we couldn't get to your {{EVENT_SERVICE}} on {{EVENT_PREVIOUS_DATE}}. We'll be in touch with a new day.</p>
<p>Thank you,<br>{{COMPANY_NAME}}</p>`,
  },
  { key: DAY_CHANGE_TEMPLATE_KEYS.put_off.text, kind: "day_change", channel: "text", name: "Back to the waiting list text (Crewdesk)", body: "{{COMPANY_NAME}}: because of {{EVENT_CHANGE_REASON}}, we couldn't get to your {{EVENT_SERVICE}} on {{EVENT_PREVIOUS_DATE}}. We'll be in touch with a new day. Reply STOP to opt out." },
  {
    key: DAY_CHANGE_TEMPLATE_KEYS.request.email, kind: "day_change", channel: "email", name: "Moved at your request (Crewdesk)",
    subject: "{{COMPANY_NAME}}: your {{EVENT_SERVICE}} is now on {{EVENT_DATE}}",
    body: `<p>Hello {{CUSTOMER_FIRST_NAME}},</p>
<p>As you asked, we've moved your {{EVENT_SERVICE}} at {{EVENT_PROPERTY_STREET}} to {{EVENT_DATE}}, arriving {{EVENT_ARRIVAL_WINDOW}}.</p>
<p>Thank you,<br>{{COMPANY_NAME}}</p>`,
  },
  { key: DAY_CHANGE_TEMPLATE_KEYS.request.text, kind: "day_change", channel: "text", name: "Moved at your request text (Crewdesk)", body: "{{COMPANY_NAME}}: as you asked, we've moved your {{EVENT_SERVICE}} at {{EVENT_PROPERTY_STREET}} to {{EVENT_DATE}}, arriving {{EVENT_ARRIVAL_WINDOW}}. Reply STOP to opt out." },
  {
    key: DAY_CHANGE_TEMPLATE_KEYS.behind.email, kind: "day_change", channel: "email", name: "We're running behind (Crewdesk)",
    subject: "{{COMPANY_NAME}}: your {{EVENT_SERVICE}} is moving to {{EVENT_DATE}}",
    body: `<p>Hello {{CUSTOMER_FIRST_NAME}},</p>
<p>We're running behind schedule, so your {{EVENT_SERVICE}} at {{EVENT_PROPERTY_STREET}} is moving to {{EVENT_DATE}}, arriving {{EVENT_ARRIVAL_WINDOW}}. We're sorry for the change.</p>
<p>Thank you,<br>{{COMPANY_NAME}}</p>`,
  },
  { key: DAY_CHANGE_TEMPLATE_KEYS.behind.text, kind: "day_change", channel: "text", name: "We're running behind text (Crewdesk)", body: "{{COMPANY_NAME}}: we're running behind schedule, so your {{EVENT_SERVICE}} at {{EVENT_PROPERTY_STREET}} is moving to {{EVENT_DATE}}, arriving {{EVENT_ARRIVAL_WINDOW}}. Sorry for the change. Reply STOP to opt out." },
  {
    key: DAY_CHANGE_TEMPLATE_KEYS.sooner.email, kind: "day_change", channel: "email", name: "Coming sooner (Crewdesk)",
    subject: "{{COMPANY_NAME}}: your {{EVENT_SERVICE}} is coming sooner, on {{EVENT_DATE}}",
    body: `<p>Hello {{CUSTOMER_FIRST_NAME}},</p>
<p>Good news: we can get to your {{EVENT_SERVICE}} at {{EVENT_PROPERTY_STREET}} sooner than planned. We're now scheduled for {{EVENT_DATE}}, arriving {{EVENT_ARRIVAL_WINDOW}}.</p>
<p>Thank you,<br>{{COMPANY_NAME}}</p>`,
  },
  { key: DAY_CHANGE_TEMPLATE_KEYS.sooner.text, kind: "day_change", channel: "text", name: "Coming sooner text (Crewdesk)", body: "{{COMPANY_NAME}}: good news, we can get to your {{EVENT_SERVICE}} at {{EVENT_PROPERTY_STREET}} sooner. We're now scheduled for {{EVENT_DATE}}, arriving {{EVENT_ARRIVAL_WINDOW}}. Reply STOP to opt out." },
  {
    key: DAY_CHANGE_TEMPLATE_KEYS.timing.email, kind: "day_change", channel: "email", name: "Better timing for your lawn (Crewdesk)",
    subject: "{{COMPANY_NAME}}: your {{EVENT_SERVICE}} is moving to {{EVENT_DATE}}",
    body: `<p>Hello {{CUSTOMER_FIRST_NAME}},</p>
<p>To time your {{EVENT_SERVICE}} at {{EVENT_PROPERTY_STREET}} for the best results, we've moved it to {{EVENT_DATE}}, arriving {{EVENT_ARRIVAL_WINDOW}}.</p>
<p>Thank you,<br>{{COMPANY_NAME}}</p>`,
  },
  { key: DAY_CHANGE_TEMPLATE_KEYS.timing.text, kind: "day_change", channel: "text", name: "Better timing for your lawn text (Crewdesk)", body: "{{COMPANY_NAME}}: to time your {{EVENT_SERVICE}} at {{EVENT_PROPERTY_STREET}} for the best results, we've moved it to {{EVENT_DATE}}, arriving {{EVENT_ARRIVAL_WINDOW}}. Reply STOP to opt out." },
];
export const systemTemplate = (key: string) => SYSTEM_TEMPLATES.find((t) => t.key === key);

/** Out of the box: Crewdesk's own templates, PDFs attached, no review link yet (template ids are filled in per company). */
export const EMPTY_TEMPLATE_DEFAULTS: TemplateDefaults = {
  invoice: { email: null, text: null, attachPdf: true },
  estimate: { email: null, text: null, attachPdf: true },
  estimate_reminder: { email: null, text: null, attachPdf: false },
  receipt: { email: null, text: null, attachPdf: false },
  reviewUrl: null,
};

/* ───────────── Reminders, the service summary and review requests ───────────── */

const noticeClock = (hhmm: string) => { const [h, m] = hhmm.split(":").map(Number); return `${h % 12 === 0 ? 12 : h % 12}:${String(m).padStart(2, "0")} ${h < 12 ? "AM" : "PM"}`; };
/** How wide the arrival window drawn from a planned route is, in minutes. */
export const ARRIVAL_WINDOW_MINUTES = 120;
/**
 * When a reminder says the crew will arrive, written to read on after "arriving": the work order's own
 * appointment window when it has one ("between 1:00 PM and 3:00 PM", "after 1:00 PM", "before 3:00 PM"); else,
 * when the office chose it and the stop is on a planned route, a two-hour window holding the planned arrival
 * (minutes from midnight); else "during the day".
 */
export function arrivalWindowText(o: { windowStart?: string | null; windowEnd?: string | null; plannedMinutes?: number | null }): string {
  const ok = (t?: string | null): t is string => !!t && /^\d{2}:\d{2}$/.test(t);
  if (ok(o.windowStart) && ok(o.windowEnd)) return `between ${noticeClock(o.windowStart)} and ${noticeClock(o.windowEnd)}`;
  if (ok(o.windowStart)) return `after ${noticeClock(o.windowStart)}`;
  if (ok(o.windowEnd)) return `before ${noticeClock(o.windowEnd)}`;
  if (o.plannedMinutes != null && Number.isFinite(o.plannedMinutes) && o.plannedMinutes >= 0 && o.plannedMinutes < 1440) {
    const from = Math.floor(o.plannedMinutes / 60) * 60, to = Math.min(from + ARRIVAL_WINDOW_MINUTES, 1439);
    const t = (m: number) => noticeClock(`${String(Math.floor(m / 60)).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`);
    return `between ${t(from)} and ${t(to)}`;
  }
  return "during the day";
}

/** The office's choices for reminders, the service summary page and review requests. */
export const visitMessageOptionsSchema = z.object({
  /** Reminders: when a work order has no appointment window, give a two-hour window from the planned route. */
  arrivalFromRoute: z.boolean().default(false),
  /** The service summary page lists the products applied. */
  summaryProducts: z.boolean().default(true),
  /** The service summary page shows what the crew wrote when they finished. */
  summaryNotes: z.boolean().default(false),
  /** The service summary shows the work order's photos labelled Before, After or Proof of service (never Problem ones, or ones with no label). */
  summaryPhotos: z.boolean().default(true),
  /** Review requests go only after these services (none picked: after any service). */
  reviewServiceIds: z.array(z.string().uuid()).max(300).default([]),
});
export type VisitMessageOptions = z.infer<typeof visitMessageOptionsSchema>;
export const DEFAULT_VISIT_MESSAGE_OPTIONS: VisitMessageOptions = { arrivalFromRoute: false, summaryProducts: true, summaryNotes: false, summaryPhotos: true, reviewServiceIds: [] };
export const visitMessageOptions = (o: Partial<VisitMessageOptions> | null | undefined): VisitMessageOptions => ({ ...DEFAULT_VISIT_MESSAGE_OPTIONS, ...(o ?? {}) });

/** A review request's season: the calendar year of the day it's asked, in the company's time zone. One request per customer per season. */
export const reviewSeason = (localDate: string) => localDate.slice(0, 4);

/** What the service summary page is given (no sign-in: only what a customer may see about one finished service). */
export interface ServiceSummary {
  company: { id: string; name: string; phone: string | null; hasLogo: boolean; canText: boolean };
  completedOn: string; /** "2:35 PM", in the company's time zone. */ completedTime: string | null; address: string; title: string; services: string[];
  by: string | null; products: { name: string; area: string | null; targets: string | null }[] | null; notes: string | null;
  next: { date: string; title: string } | null;
  /** The photos a customer may see: the ones labelled Before, After or Proof of service, when the office shows photos. */
  photos: { id: string; label: "before" | "after" | "proof"; caption: string | null }[];
  /**
   * Its bill, on the page a link or the QR code on a bill left at the door opens: what's still owed and the link to pay
   * it online (none when online payments aren't set up, or nothing is owed).
   */
  bill?: { number: number; dueCents: number; payUrl: string | null } | null;
  /** A bill was left on the door for it, but the invoice hasn't been sent yet: it can be paid here once it is. */
  billPending?: boolean;
}
