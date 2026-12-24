import { missingOr, z } from "./zodCompat";
import { formatMoney } from "./money";
import { ESTIMATE_DEPOSIT_MODES, checkEstimateDeposit } from "./deposits";
import { taxFor, taxRateSchema } from "./tax";
import { lawnAreaFields, yardNoteFor } from "./lawnArea";
import { treatedAreaField } from "./treatedArea";

/**
 * Estimates, like Homeworks': a numbered quote with lines (quantity × rate × visits, tax), optional
 * lines the customer can tick, a discount, terms and notes. Sent by email and/or text with a link where the
 * customer accepts (typing their name), declines or asks for changes; then it becomes a work order, an invoice,
 * or (with a package on it) the package on the property plus a work order for each add-on.
 */

export const ESTIMATE_STATUSES = ["draft", "sent", "accepted", "declined", "changes"] as const;
export type EstimateStatus = (typeof ESTIMATE_STATUSES)[number];
export const ESTIMATE_STATUS_LABELS: Record<EstimateStatus, string> = {
  draft: "Draft", sent: "Pending", accepted: "Accepted", declined: "Declined", changes: "Changes requested",
};
/** Still waiting on the customer. */
export const OPEN_ESTIMATE_STATUSES: EstimateStatus[] = ["sent", "changes"];

export const estimateNumber = (n: number | null | undefined) => (n ? `EST-${n}` : "Estimate");

const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Use YYYY-MM-DD");
const blankToNull = (v: unknown) => (typeof v === "string" && v.trim() === "" ? null : v);
const optText = (max: number) => z.preprocess(blankToNull, z.string().trim().max(max).nullable()).optional();

export const estimateLineSchema = z.object({
  /** Kept when the estimate is saved again, so a customer's choices stay with the right line. */
  id: z.string().guid().optional(),
  serviceTypeId: z.preprocess(blankToNull, z.string().guid().nullable()).optional(),
  /** The service address this line is for (blank: the estimate's). */
  propertyId: z.preprocess(blankToNull, z.string().guid().nullable()).optional(),
  description: z.string().trim().min(1, "Describe the line").max(500),
  quantity: z.coerce.number().positive("The quantity must be more than 0").max(100_000).multipleOf(0.01),
  unitPriceCents: z.coerce.number().int().min(0, "Prices can't be negative").max(100_000_000),
  /** The part of the lawn the line is for (its price and cost are worked out from that size). */
  ...lawnAreaFields,
  /** What it treats (Lawn, Trees & Shrubs, Bare Ground); work orders made from it keep it. */
  ...treatedAreaField,
  /** How many visits it's for (e.g. 6 fertilizer rounds); the line total is quantity × price × visits. */
  visits: z.coerce.number().int().min(1).max(365).default(1),
  taxRate: taxRateSchema.default(0),
  incomeAccountCode: z.string().trim().regex(/^\d{3,6}$/).default("4000"),
  /** Internal: what it costs us per unit, and the hours budgeted per visit (never shown to the customer). */
  costCents: z.preprocess(blankToNull, z.coerce.number().int().min(0).max(100_000_000).nullable()).optional(),
  /** Cost from the service's products, kept current while the estimate is open (false when typed in). */
  costAuto: z.boolean().default(false),
  budgetedHours: z.preprocess(blankToNull, z.coerce.number().min(0).max(999).nullable()).optional(),
  /** The customer chooses whether to include it; `selected` is whether it starts ticked. */
  optional: z.boolean().default(false),
  selected: z.boolean().default(true),
  /** Marked "Recommended" for the customer. */
  recommended: z.boolean().default(false),
  /** A package's round (from "Add package" or a template): always included; the customer can't untick it. */
  packageId: z.preprocess(blankToNull, z.string().guid().nullable()).optional(),
  packageRoundId: z.preprocess(blankToNull, z.string().guid().nullable()).optional(),
});
export type EstimateLineInput = z.infer<typeof estimateLineSchema>;

export const estimateSchema = z.object({
  title: optText(300),
  customerId: z.string(missingOr({ required: "Pick the customer" })).guid({ message: "Pick the customer" }),
  propertyId: z.preprocess(blankToNull, z.string().guid().nullable()).optional(),
  issueDate: isoDate.optional(),
  /** After this the customer can't accept it online (blank: no end). */
  validUntil: z.preprocess(blankToNull, isoDate.nullable()).optional(),
  /** When the customer asked for it. */
  requestedAt: z.preprocess(blankToNull, z.string().datetime({ offset: true }).nullable()).optional(),
  poNumber: optText(60),
  discountPercent: z.coerce.number().min(0).max(100).multipleOf(0.01).default(0),
  /** A discount as a dollar amount, in cents (in place of the percent, never with it). */
  discountAmountCents: z.coerce.number().int().min(0).max(100_000_000).default(0),
  /** The company's bundle discount applies to it (left out: as it was; a new estimate gets the rule when there is one). */
  bundle: z.boolean().optional(),
  lines: z.array(estimateLineSchema).min(1, "Add at least one line").max(60),
  terms: optText(5000),
  /** Shown to the customer. */
  customerNotes: optText(5000),
  /** Only the office sees these. */
  internalNotes: optText(5000),
  /** A deposit to accept it: the company's rule, none, or its own ($ in cents, or %). */
  depositMode: z.enum(ESTIMATE_DEPOSIT_MODES).default("default"),
  depositKind: z.enum(["amount", "percent"]).nullable().optional(),
  depositValue: z.coerce.number().min(0).max(100_000_000).nullable().optional(),
  /** Its look (Resources → Templates → Estimate Layouts) from an email (and the PDF), and from a text. Blank: the company default. */
  layoutId: z.preprocess(blankToNull, z.string().guid().nullable()).optional(),
  textLayoutId: z.preprocess(blankToNull, z.string().guid().nullable()).optional(),
}).superRefine((v, ctx) => {
  if (v.issueDate && v.validUntil && v.validUntil < v.issueDate) ctx.addIssue({ code: "custom", path: ["validUntil"], message: "It can't end before its date" });
  if (v.discountPercent > 0 && v.discountAmountCents > 0) ctx.addIssue({ code: "custom", path: ["discountAmountCents"], message: "Give the discount as a percent or as an amount, not both" });
  checkEstimateDeposit(v, (path, message) => ctx.addIssue({ code: "custom", path: [path], message }));
});
export type EstimateInput = z.infer<typeof estimateSchema>;

export const ESTIMATE_SEND_VIA = ["email", "text", "paper"] as const;
export type EstimateSendVia = (typeof ESTIMATE_SEND_VIA)[number];
export const sendEstimateSchema = z.object({
  /** By email (the PDF and the link), by text (the link and each service's price), on paper (it goes in the To mail pile), or any of them together. */
  via: z.array(z.enum(ESTIMATE_SEND_VIA)).min(1, "Choose email, text or paper").max(3).default(["email"]),
  emailTo: z.string().trim().toLowerCase().email("Enter a valid email").max(254).optional().or(z.literal("").transform(() => undefined)),
  /** Text this number instead of the customer's mobile. */
  textTo: z.preprocess(blankToNull, z.string().trim().max(30).nullable()).optional(),
  /** Someone asked for this copy by text at that number (a relative who called to pay, say): it goes on the record and may go. */
  textAsked: z.boolean().optional(),
  /** Added to the email (texts keep to the template). */
  message: optText(2000),
});
export type SendEstimateInput = z.infer<typeof sendEstimateSchema>;

/**
 * Each service's price per application, for a text: "Fertilizer & weed control $65.00 per application (7
 * applications); Grub control $85.00 (optional)". Lines of one service at one price are put together (a package's
 * rounds); an optional line says so. Prices are before any discount, which is named at the end.
 */
export function estimatePrices(lines: { serviceTypeId?: string | null; description: string; serviceName?: string | null; quantity: number; unitPriceCents: number; visits?: number | null; optional?: boolean; lawnArea?: string | null }[], discount: number | EstimateDiscount = 0) {
  const d: EstimateDiscount = typeof discount === "number" ? { percent: discount } : discount;
  const off = [
    (d.percent ?? 0) > 0 ? `${Number((d.percent ?? 0).toFixed(2))}% off` : (d.amountCents ?? 0) > 0 ? `${formatMoney(d.amountCents ?? 0)} off` : "",
    d.bundle ? `${Number(d.bundle.percent.toFixed(2))}% more off with ${d.bundle.minServices} or more services` : "",
  ].filter(Boolean);
  const groups: { key: string; name: string; cents: number; count: number; optional: boolean }[] = [];
  for (const l of lines) {
    const cents = Math.round(l.quantity * l.unitPriceCents);
    const yard = yardNoteFor({ description: l.serviceName || l.description, lawnArea: l.lawnArea });
    const name = `${(l.serviceName || l.description).trim()}${yard ? ` (${yard})` : ""}`;
    const key = `${l.serviceTypeId ?? name.toLowerCase()}|${cents}|${l.optional ? 1 : 0}|${yard ?? ""}`;
    const had = groups.find((g) => g.key === key);
    if (had) had.count += l.visits ?? 1;
    else groups.push({ key, name, cents, count: l.visits ?? 1, optional: !!l.optional });
  }
  const parts = groups.map((g) => `${g.name} ${formatMoney(g.cents)}${g.count > 1 ? ` per application (${g.count} applications)` : ""}${g.optional ? " (optional)" : ""}`);
  return [parts.join("; "), ...off].join("; ");
}

/**
 * Reminders for estimates nobody has answered (Settings → Company Defaults → Estimates): off until turned on. The first goes
 * this many days after it was sent, then one every so many days, up to a number; each goes the way(s) the estimate
 * was sent. They stop once it's answered or past its "good until" date.
 */
export const estimateReminderSettingsSchema = z.object({
  enabled: z.boolean().default(false),
  firstAfterDays: z.coerce.number().int().min(1, "At least 1 day").max(60).default(3),
  everyDays: z.coerce.number().int().min(1, "At least 1 day").max(60).default(7),
  max: z.coerce.number().int().min(1, "At least 1 reminder").max(10).default(2),
});
export type EstimateReminderSettings = z.infer<typeof estimateReminderSettingsSchema>;
export const DEFAULT_ESTIMATE_REMINDERS: EstimateReminderSettings = { enabled: false, firstAfterDays: 3, everyDays: 7, max: 2 };
/** Whether a reminder is due: sent `sentOn`, `sent` reminders so far, the last on `lastOn`. */
export function estimateReminderDue(s: EstimateReminderSettings, o: { sentOn: string; sent: number; lastOn: string | null; today: string }) {
  if (!s.enabled || o.sent >= s.max) return false;
  const days = (a: string, b: string) => Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / 86_400_000);
  return o.sent === 0 ? days(o.sentOn, o.today) >= s.firstAfterDays : !!o.lastOn && days(o.lastOn, o.today) >= s.everyDays;
}

/**
 * Estimate templates (Resources → Templates → Estimate Templates): a package and add-on services ready to quote, priced from the
 * property's lawn size when used (or at a set price). Package rounds are always included; add-ons are optional (the
 * customer ticks them) and can be marked Recommended.
 */
export const estimateTemplateLineSchema = z.object({
  serviceTypeId: z.preprocess(blankToNull, z.string().guid().nullable()).optional(),
  description: z.string().trim().min(1, "Describe the line").max(500),
  quantity: z.coerce.number().positive().max(100_000).multipleOf(0.01).default(1),
  /** Blank: priced from the property's lawn size when the template is used. */
  unitPriceCents: z.preprocess(blankToNull, z.coerce.number().int().min(0).max(100_000_000).nullable()).optional(),
  visits: z.coerce.number().int().min(1).max(365).default(1),
  /** An add-on package: its rounds go on the estimate, ticked as a whole (the description is the package's name). */
  packageId: z.preprocess(blankToNull, z.string().guid().nullable()).optional(),
  optional: z.boolean().default(true),
  selected: z.boolean().default(false),
  recommended: z.boolean().default(false),
});
export const estimateTemplateSchema = z.object({
  name: z.string().trim().min(1, "Name the template").max(120),
  /** The estimate's title (what the customer sees). */
  title: optText(300),
  /** Its rounds go on the estimate, always included. */
  packageId: z.preprocess(blankToNull, z.string().guid().nullable()).optional(),
  lines: z.array(estimateTemplateLineSchema).max(40).default([]),
  customerNotes: optText(5000),
  terms: optText(5000),
  /** Days the estimate is good for (blank: no end). */
  validDays: z.preprocess(blankToNull, z.coerce.number().int().min(1).max(365).nullable()).optional(),
  depositMode: z.enum(ESTIMATE_DEPOSIT_MODES).default("default"),
  depositKind: z.enum(["amount", "percent"]).nullable().optional(),
  depositValue: z.coerce.number().min(0).max(100_000_000).nullable().optional(),
  /** Its look (Resources → Templates → Estimate Layouts) from an email (and the PDF), and from a text. Blank: the company default. */
  layoutId: z.preprocess(blankToNull, z.string().guid().nullable()).optional(),
  textLayoutId: z.preprocess(blankToNull, z.string().guid().nullable()).optional(),
  active: z.boolean().default(true),
}).superRefine((v, ctx) => {
  if (!v.packageId && !v.lines.length) ctx.addIssue({ code: "custom", path: ["lines"], message: "Add a package or at least one service" });
  checkEstimateDeposit(v, (path, message) => ctx.addIssue({ code: "custom", path: [path], message }));
});
export type EstimateTemplateInput = z.infer<typeof estimateTemplateSchema>;

/** The customer's answer (online), or the office recording one taken by phone. */
export const estimateResponseSchema = z.object({
  action: z.enum(["accept", "decline", "changes"]),
  /** The optional lines they ticked (lines that aren't optional are always in). */
  selectedLineIds: z.array(z.string().guid()).max(60).default([]),
  /** Typed as their signature when accepting online. */
  name: optText(120),
  comment: optText(2000),
}).superRefine((v, ctx) => {
  if (v.action === "changes" && !v.comment) ctx.addIssue({ code: "custom", path: ["comment"], message: "Say what you'd like changed" });
});
export type EstimateResponse = z.infer<typeof estimateResponseSchema>;

type TotalLine = {
  id?: string; quantity: number; unitPriceCents: number; visits?: number | null; taxRate?: number | null; costCents?: number | null; budgetedHours?: number | null; optional?: boolean; selected?: boolean;
  /** For the bundle discount: what the line is (a package's rounds are one thing). */
  serviceTypeId?: string | null; packageId?: string | null; packageRoundId?: string | null; description?: string | null;
};

/* ───────────── Discounts ───────────── */

/**
 * The bundle discount (Settings → Company Defaults → Estimates): a percent off when the customer takes this many
 * different services or more. There is no rule until the office sets one. An estimate keeps the rule it was made
 * under, so changing the rule later never changes an estimate that's already with a customer.
 */
export const bundleDiscountSchema = z.object({
  minServices: z.coerce.number().int().min(2, "A bundle is at least 2 services").max(20),
  percent: z.coerce.number().positive("Give the percent off").max(100).multipleOf(0.01),
});
export type BundleDiscount = z.infer<typeof bundleDiscountSchema>;
/** An estimate's discounts: its own (a percent, or a dollar amount) and the bundle rule on it, if any. */
export type EstimateDiscount = { percent?: number | null; amountCents?: number | null; bundle?: BundleDiscount | null };
export const estimateDiscountOf = (e: { discountPercent?: number | null; discountAmountCents?: number | null; bundleMin?: number | null; bundlePercent?: number | null }): EstimateDiscount => ({
  percent: e.discountPercent ?? 0, amountCents: e.discountAmountCents ?? 0, bundle: e.bundleMin && e.bundlePercent ? { minServices: e.bundleMin, percent: e.bundlePercent } : null,
});
/** How many different services these lines are: each package is one, each other service one, and a line with no service is its own. */
export function bundleCount(lines: Pick<TotalLine, "serviceTypeId" | "packageId" | "packageRoundId" | "description">[]): number {
  return new Set(lines.map((l, i) => (l.packageRoundId && l.packageId ? `p:${l.packageId}` : l.serviceTypeId ? `s:${l.serviceTypeId}` : `l:${(l.description ?? "").trim().toLowerCase() || i}`))).size;
}
/** "Discount (10%)" or "Discount": the row's name for the estimate's own discount. */
export const estimateDiscountLabel = (d: EstimateDiscount) => ((d.percent ?? 0) > 0 ? `Discount (${Number((d.percent ?? 0).toFixed(2))}%)` : "Discount");
/** "Bundle discount (10%, 3 or more services)". */
export const bundleDiscountLabel = (b: BundleDiscount) => `Bundle discount (${Number(b.percent.toFixed(2))}%, ${b.minServices} or more services)`;

/** quantity × price × visits, in cents. */
export const estimateLineAmount = (l: TotalLine) => Math.round(l.quantity * l.unitPriceCents * (l.visits ?? 1));
/**
 * A package on an estimate is one choice: its rounds share whether it's optional, starts ticked and is recommended
 * (the first round's say), so the customer takes the whole package or none of it.
 */
export function packageGroupFlags<T extends { packageId?: string | null; packageRoundId?: string | null; optional: boolean; selected: boolean; recommended: boolean }>(lines: T[]): T[] {
  const first = new Map<string, T>();
  return lines.map((l) => {
    if (!l.packageRoundId || !l.packageId) return l;
    if (!first.has(l.packageId)) first.set(l.packageId, l);
    const f = first.get(l.packageId)!;
    return { ...l, optional: f.optional, selected: f.optional ? f.selected : true, recommended: f.recommended };
  });
}
/** What the customer picked, with every round of an optional package they picked any of. */
export function wholePackages(lines: { id: string; optional: boolean; packageId?: string | null; packageRoundId?: string | null }[], chosen: Iterable<string>) {
  const set = new Set(chosen);
  const picked = new Set(lines.filter((l) => l.packageRoundId && l.optional && set.has(l.id)).map((l) => l.packageId));
  for (const l of lines) if (l.packageRoundId && l.optional && picked.has(l.packageId)) set.add(l.id);
  return [...set];
}

/** Whether a line counts: not optional, or optional and ticked (by the customer's choice when given). */
export const lineIncluded = (l: TotalLine, chosen?: Set<string> | null) => !l.optional || (chosen && l.id ? chosen.has(l.id) : !!l.selected);

/**
 * What the estimate comes to with the lines that count: subtotal, discount, tax and total, plus
 * (for the office) the cost, profit, margin and budgeted hours. The discount is the estimate's own (a percent of the
 * subtotal, or a dollar amount) plus the bundle discount when enough different services are being taken; together
 * they're never more than the subtotal.
 */
export function estimateTotals(lines: TotalLine[], discount: number | EstimateDiscount, chosen?: Set<string> | null) {
  const d: EstimateDiscount = typeof discount === "number" ? { percent: discount } : discount ?? {};
  const inc = lines.filter((l) => lineIncluded(l, chosen));
  const subtotalCents = inc.reduce((s, l) => s + estimateLineAmount(l), 0);
  const ownDiscountCents = Math.min(subtotalCents, (d.percent ?? 0) > 0 ? Math.round((subtotalCents * (d.percent ?? 0)) / 100) : Math.max(0, Math.round(d.amountCents ?? 0)));
  const bundleServices = d.bundle ? bundleCount(inc) : 0;
  const bundleApplies = !!d.bundle && bundleServices >= d.bundle.minServices;
  const bundleCents = bundleApplies ? Math.min(subtotalCents - ownDiscountCents, Math.round((subtotalCents * d.bundle!.percent) / 100)) : 0;
  const discountCents = ownDiscountCents + bundleCents;
  const taxCents = taxFor(inc.map((l) => ({ quantity: l.quantity * (l.visits ?? 1), unitPriceCents: l.unitPriceCents, taxRate: l.taxRate ?? 0 })), discountCents);
  const totalCents = subtotalCents - discountCents + taxCents;
  const costCents = inc.reduce((s, l) => s + Math.round((l.costCents ?? 0) * l.quantity * (l.visits ?? 1)), 0);
  const profitCents = subtotalCents - discountCents - costCents;
  const hours = Math.round(inc.reduce((s, l) => s + (l.budgetedHours ?? 0) * (l.visits ?? 1), 0) * 100) / 100;
  const visitsRevenueCents = inc.reduce((s, l) => s + Math.round(l.quantity * l.unitPriceCents), 0);
  return {
    subtotalCents, discountCents, taxCents, totalCents, costCents, profitCents, hours, visitsRevenueCents,
    /** The two parts of the discount, and how the bundle rule stands: how many services are in, and how many more would earn it. */
    ownDiscountCents, bundleCents,
    bundle: d.bundle ? { ...d.bundle, services: bundleServices, applies: bundleApplies, more: Math.max(0, d.bundle.minServices - bundleServices) } : null,
    marginPercent: subtotalCents - discountCents > 0 ? Math.round((profitCents / (subtotalCents - discountCents)) * 1000) / 10 : 0,
    optionalCount: lines.filter((l) => l.optional).length,
  };
}

/** "6 visits × $45.00" for a line with more than one visit. */
export const visitsText = (l: { visits?: number | null; quantity: number; unitPriceCents: number }) =>
  (l.visits ?? 1) > 1 ? `${l.visits} visits × ${formatMoney(Math.round(l.quantity * l.unitPriceCents))}` : "";

/** For the Customers list filter "Estimates". */
export const ESTIMATE_FILTER_OPTIONS = [
  ["sent", "Pending (waiting for an answer)"], ["accepted", "Accepted"], ["declined", "Declined"], ["changes", "Changes requested"], ["none", "No estimates"],
] as const;

/* ───────────── Prepay offers ───────────── */

/**
 * Prepay offers (Billing → Prepay Offers): next season's program sent to many customers at once at year end, each as
 * their own estimate priced for their lawn, from an estimate template (the package plus upsell add-ons). The customer
 * chooses Accept (prepay now with the discount, which covers any add-ons too) or Pay As We Go (full price, billed as
 * the work is done). There's no Decline: service renews every year, and cancelling goes through the office. The whole
 * offer ends at its deadline. Prepaying adds the offer's tag (e.g. PrePay2027) so next year's offer can find them.
 */
export const PREPAY_DISCOUNT_KINDS = ["percent", "amount"] as const;
export const prepayOfferSchema = z.object({
  name: z.string().trim().min(1, "Name the offer").max(120),
  /** The season it's for (the tag and the wording use it). */
  seasonYear: z.coerce.number().int().min(2000).max(2100),
  templateId: z.string(missingOr({ required: "Pick the estimate template" })).guid({ message: "Pick the estimate template" }),
  discountKind: z.enum(PREPAY_DISCOUNT_KINDS).default("percent"),
  /** Percent, or cents off each estimate. */
  discountValue: z.coerce.number().positive("Enter the prepay discount").max(100_000_000),
  /** The offer ends after this day (accept or pay as you go). */
  deadline: isoDate,
  via: z.array(z.enum(ESTIMATE_SEND_VIA)).min(1, "Choose email, text or both").max(2).default(["email"]),
  /** Added to customers who prepay. */
  tagName: z.string().trim().min(1, "Name the tag").max(60),
  /** The email and the text it's sent with (Resources → Templates); blank: Crewdesk's own prepay offer ones. */
  emailTemplateId: z.preprocess(blankToNull, z.string().guid().nullable()).optional(),
  textTemplateId: z.preprocess(blankToNull, z.string().guid().nullable()).optional(),
  /** Offers made before templates: their own words (used when no template is picked). */
  emailSubject: z.string().trim().max(250).optional(),
  emailBody: z.string().trim().max(5000).optional(),
  textBody: z.string().trim().max(640).optional(),
  /** Its look (Resources → Templates → Estimate Layouts) from an email (and the PDF), and from a text. Blank: the company default. */
  layoutId: z.preprocess(blankToNull, z.string().guid().nullable()).optional(),
  textLayoutId: z.preprocess(blankToNull, z.string().guid().nullable()).optional(),
}).superRefine((v, ctx) => {
  if (v.discountKind === "percent" && v.discountValue > 100) ctx.addIssue({ code: "custom", path: ["discountValue"], message: "A percent can't be over 100" });
});
export type PrepayOfferInput = z.infer<typeof prepayOfferSchema>;

/** Who gets it: customers with any of these tags, and/or properties on this package. */
export const prepayRecipientsSchema = z.object({
  tagIds: z.array(z.string().guid()).max(20).default([]),
  packageId: z.preprocess(blankToNull, z.string().guid().nullable()).optional(),
}).refine((v) => v.tagIds.length > 0 || !!v.packageId, "Pick a tag or a package");
export const prepaySendSchema = z.object({
  recipients: z.array(z.object({ customerId: z.string().guid(), propertyId: z.string().guid() })).min(1, "Pick who gets it").max(2000),
});

/** The prepay discount on what they chose (before tax), never more than it. */
export function prepayDiscountCents(kind: string | null | undefined, value: number | null | undefined, cents: number) {
  if (!kind || !value || cents <= 0) return 0;
  const d = kind === "percent" ? Math.round((cents * value) / 100) : Math.round(value);
  return Math.max(0, Math.min(cents, d));
}
/** "5%" or "$25.00". */
export const prepaySavingsText = (kind: string | null | undefined, value: number | null | undefined) =>
  !kind || !value ? "" : kind === "percent" ? `${Number(value.toFixed(2))}%` : formatMoney(Math.round(value));

/** The wording an offer starts with (the office can change it). */
export function defaultPrepayWording(year: number) {
  return {
    emailSubject: `Renew for ${year} with {{COMPANY_NAME}} and save {{PREPAY_SAVINGS}}`,
    emailBody: [
      "Hi {{CUSTOMER_FIRST_NAME}},",
      `It's time to renew your lawn program for ${year}. Prepay by {{ESTIMATE_VALID_UNTIL}} and save {{PREPAY_SAVINGS}}, or choose to pay as we go.`,
      "Your program: {{ESTIMATE_PRICES}}",
      `You can also add services for ${year} on the same page.`,
      "{{ESTIMATE_LINK}}",
      "Thank you,\n{{COMPANY_NAME}}",
    ].join("\n\n"),
    textBody: `Hi {{CUSTOMER_FIRST_NAME}}, it's time to renew with {{COMPANY_NAME}} for ${year}: {{ESTIMATE_PRICES}}. Prepay by {{ESTIMATE_VALID_UNTIL}} and save {{PREPAY_SAVINGS}}: {{ESTIMATE_LINK}}`,
  };
}
