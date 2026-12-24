import { missingOr, z } from "./zodCompat";
import { optionalTaxRateSchema, taxFor, taxRateSchema } from "./tax";
import { DEFAULT_SEND_SCHEDULE, autoSendSettingsSchema, lateFeeSettingsSchema } from "./billingRules";
import { formatMoney } from "./money";
import { NEW_CUSTOMER_DELIVERY } from "./customers";
import { lawnAreaFields, serviceLawnArea } from "./lawnArea";
import { TREATED_AREAS } from "./treatedArea";
import { DEFAULT_ESTIMATE_DEPOSIT, estimateDepositSettingsSchema } from "./deposits";
import { DEFAULT_ESTIMATE_REMINDERS, bundleDiscountSchema, estimateReminderSettingsSchema } from "./estimates";

export { formatMoney };

/**
 * Billing (Phase 1): the services price list, invoices and the payments recorded against them.
 * Money is whole cents everywhere. Sales tax (tax.ts) is off until the company turns it on; then
 * taxable lines carry a rate and the invoice adds up their tax.
 */

/* ───────────── Price list ───────────── */

export const PRICING_KINDS = ["flat", "per_thousand", "bracket", "tiered"] as const;
export type PricingKind = (typeof PRICING_KINDS)[number];
export const PRICING_LABELS: Record<PricingKind, string> = { flat: "Flat price", per_thousand: "Per 1,000 sq ft", bracket: "By lawn size", tiered: "Rate Matrix" };
/** Each way of pricing in a few words: shown when the pointer is over its name, and with its name where it's explained. */
export const PRICING_DEFINITIONS: Record<PricingKind, string> = {
  flat: "One price for every lawn",
  per_thousand: "Priced per 1,000 sq ft at one rate",
  bracket: "A fixed price for each lawn size range",
  tiered: "Priced per 1,000 sq ft with volume discount",
};
/**
 * The ways a service can be priced from the Priced box. One rate per 1,000 sq ft and By lawn size
 * are no longer offered; a service already priced one of those ways keeps it, and keeps pricing
 * lawns the same, until someone picks another.
 */
export const PRICING_OFFERED: readonly PricingKind[] = ["flat", "tiered"];
/** The Priced box's choices: the offered ones, plus the way this service is priced now when that one is no longer offered. */
export function pricingChoices(current?: string | null): PricingKind[] {
  const kept = PRICING_KINDS.find((k) => k === current && !PRICING_OFFERED.includes(k));
  return kept ? [...PRICING_OFFERED, kept] : [...PRICING_OFFERED];
}

/** Income accounts a service can post to (codes in the books; the same in the real and test books). */
export const INCOME_ACCOUNTS = [
  { code: "4000", name: "Lawn Treatment Programs" },
  { code: "4100", name: "Pest Control Services" },
  { code: "4200", name: "One-Time Lawn Services" },
  { code: "4950", name: "Other Income" },
] as const;

const cents = z.number().int().nonnegative().max(100_000_000);

export const bracketSchema = z.object({
  /** Lawns up to this size (sq ft) pay `priceCents`; the last bracket can leave it empty for "anything bigger". */
  upToSqFt: z.number().int().positive().max(10_000_000).nullable(),
  priceCents: cents,
});
export type Bracket = z.infer<typeof bracketSchema>;

/**
 * Volume-discount tier: square feet from `fromSqFt` up to the next tier's start are charged
 * `ratePer1000Cents` per 1,000 sq ft, like tax brackets. The minimum covers lawns up to the first tier.
 */
export const tierSchema = z.object({
  fromSqFt: z.number().int().positive().max(10_000_000),
  ratePer1000Cents: cents,
});
export type Tier = z.infer<typeof tierSchema>;

/** Where in a size band the band is priced: its start, middle or end. */
export const BAND_PRICE_POINTS = [0, 0.5, 1] as const;

/**
 * The price list holds services and products. A product is sold by the unit (a bag of mulch, a bait station, a
 * pound of seed) at one price per unit, chemical or not; it goes on work orders, estimates and invoices like a service.
 */
export const PRICE_LIST_KINDS = ["service", "product"] as const;
export type PriceListKind = (typeof PRICE_LIST_KINDS)[number];

/**
 * The instant estimate's price for a lawn a customer shaded themselves (before the office verifies it): the same as
 * the regular price, the regular price plus or minus a percent, or a rate matrix of its own. Once a price is accepted
 * it's the property's own; neither matrix changes it.
 */
export const ONLINE_PRICING = ["same", "percent", "own"] as const;
export type OnlinePricing = (typeof ONLINE_PRICING)[number];
export const onlineMatrixSchema = z.object({
  minimumCents: cents,
  tiers: z.array(tierSchema).min(1, "Add at least one tier after the minimum").max(20),
  bandSizeSqFt: z.number().int().min(10).max(100_000).nullable().default(null),
  bandPricePoint: z.union([z.literal(0), z.literal(0.5), z.literal(1)]).default(0.5),
  roundToCents: z.number().int().min(1).max(10_000).default(50),
  maxAutoSqFt: z.number().int().positive().max(10_000_000).nullable().default(null),
});
export type OnlineMatrix = z.infer<typeof onlineMatrixSchema>;

export const serviceTypeSchema = z.object({
  name: z.string().trim().min(1, "Enter the name").max(120),
  kind: z.enum(PRICE_LIST_KINDS).default("service"),
  /** A product's unit: its price is per one ("bag", "lb", "each"). */
  unit: z.preprocess((v) => (typeof v === "string" && v.trim() === "" ? null : v), z.string().trim().max(30).nullable()).optional(),
  /** Notes for the team; customers don't see them. Empty clears them. */
  description: z.preprocess((v) => (typeof v === "string" && v.trim() === "" ? null : v), z.string().trim().max(1000).nullable()).optional(),
  /** What customers read on the invoice or estimate line (the name when empty). */
  invoiceDescription: z.preprocess((v) => (typeof v === "string" && v.trim() === "" ? null : v), z.string().trim().max(500).nullable()).optional(),
  pricing: z.enum(PRICING_KINDS).default("flat"),
  /** Flat: the price. Per 1,000 sq ft: the rate per 1,000. */
  priceCents: cents.default(0),
  /** Per 1,000 sq ft: never less than this. */
  minimumCents: cents.default(0),
  brackets: z.array(bracketSchema).max(30).default([]),
  /** Volume discount: tiers after the minimum, in order of size. A later rate is usually lower, but may be higher: the price still never drops as lawns get bigger. */
  tiers: z.array(tierSchema).max(20).default([]),
  /** Volume discount: price in steps of this many sq ft (null = exact price for every square foot). */
  bandSizeSqFt: z.number().int().min(10).max(100_000).nullable().default(null),
  /** Volume discount: price each band at its start (0), middle (0.5) or end (1). */
  bandPricePoint: z.union([z.literal(0), z.literal(0.5), z.literal(1)]).default(0.5),
  /** Volume discount: round prices to this many cents (50 = nearest $0.50; 1 = to the cent). */
  roundToCents: z.number().int().min(1).max(10_000).default(50),
  /** Volume discount: lawns bigger than this need a price typed in (null = no limit). */
  maxAutoSqFt: z.number().int().positive().max(10_000_000).nullable().default(null),
  /** Profit check: target revenue per man-hour, in cents (null = none). */
  targetCentsPerHour: cents.nullable().default(null),
  incomeAccountCode: z.string().trim().regex(/^\d{3,6}$/, "Choose an income account").default("4000"),
  /** Homeworks' "This is Taxable": lines with it get the sales tax rate (once sales tax is on). */
  taxable: z.boolean().default(false),
  /** What its lines treat to start with (Lawn, Trees & Shrubs, Bare Ground); each line can change it. */
  treatedArea: z.enum(TREATED_AREAS).default("lawn"),
  active: z.boolean().default(true),
  /** Time estimate for the waiting list: setup minutes plus minutes per 1,000 sq ft. */
  setupMinutes: z.preprocess((v) => (v === "" ? null : v), z.coerce.number().int().min(0).max(600).nullable()).optional(),
  /** A chemical application: work orders with it get the weather recorded when completed. */
  chemical: z.boolean().optional(),
  /**
   * The property size its price comes from (each line can still be changed): "whole" (Total ft), "front",
   * "back", "other", or "cf:<id>" for a number field the company added to properties.
   */
  defaultLawnArea: serviceLawnArea.optional(),
  /** Chemical records: where it's applied (ODAFF item 16), e.g. "Turf – front and back lawn". */
  applicationSite: z.preprocess((v) => (typeof v === "string" && v.trim() === "" ? null : v), z.string().trim().max(200).nullable()).optional(),
  minutesPer1000: z.preprocess((v) => (v === "" ? null : v), z.coerce.number().min(0).max(120).nullable()).optional(),
  /** The instant estimate's price for a lawn the customer shaded (see ONLINE_PRICING). */
  // Optional: a save that doesn't send them leaves them as they are.
  onlinePricing: z.enum(ONLINE_PRICING).optional(),
  onlinePercent: z.number(missingOr({ invalid: "Type the percent" })).min(-50, "At most 50% less").max(200, "At most 200% more").optional(),
  onlineMatrix: onlineMatrixSchema.nullable().optional(),
}).superRefine((s, ctx) => {
  if (s.onlinePricing === "own" && !s.onlineMatrix) ctx.addIssue({ code: "custom", path: ["onlineMatrix"], message: "Fill in its own rate matrix" });
  if (s.onlineMatrix) {
    s.onlineMatrix.tiers.forEach((t, i) => {
      const prev = s.onlineMatrix!.tiers[i - 1];
      if (prev && t.fromSqFt <= prev.fromSqFt) ctx.addIssue({ code: "custom", path: ["onlineMatrix", "tiers", i, "fromSqFt"], message: "Each tier must start after the one before" });
    });
  }
  if (s.kind === "product" && s.pricing !== "flat") ctx.addIssue({ code: "custom", path: ["pricing"], message: "A product has one price per unit" });
  if (s.pricing === "bracket") {
    if (!s.brackets.length) ctx.addIssue({ code: "custom", path: ["brackets"], message: "Add at least one lawn-size bracket" });
    const sizes = s.brackets.map((b) => b.upToSqFt);
    sizes.forEach((v, i) => {
      if (v == null && i !== sizes.length - 1) ctx.addIssue({ code: "custom", path: ["brackets", i, "upToSqFt"], message: "Only the last bracket can be open-ended" });
      if (i > 0 && v != null && sizes[i - 1] != null && v <= (sizes[i - 1] as number)) ctx.addIssue({ code: "custom", path: ["brackets", i, "upToSqFt"], message: "Each bracket must be bigger than the one before" });
    });
  }
  if (s.pricing === "tiered") {
    if (!s.tiers.length) ctx.addIssue({ code: "custom", path: ["tiers"], message: "Add at least one tier after the minimum" });
    s.tiers.forEach((t, i) => {
      const prev = s.tiers[i - 1];
      if (prev && t.fromSqFt <= prev.fromSqFt) ctx.addIssue({ code: "custom", path: ["tiers", i, "fromSqFt"], message: "Each tier must start after the one before" });
    });
    if (s.maxAutoSqFt != null && s.tiers[0] && s.maxAutoSqFt <= s.tiers[0].fromSqFt) ctx.addIssue({ code: "custom", path: ["maxAutoSqFt"], message: "Must be bigger than the size the minimum covers" });
  }
});
export type ServiceTypeInput = z.infer<typeof serviceTypeSchema>;

/**
 * The text a line starts with when a service is picked. Invoices and estimates are read by the
 * customer, so they take the service's invoice description when it has one; work orders keep the
 * short name the crew knows it by.
 */
export function lineTextFor(s: { name: string; invoiceDescription?: string | null }, doc: "invoice" | "estimate" | "workorder"): string {
  return doc === "workorder" ? s.name : s.invoiceDescription?.trim() || s.name;
}

export interface PricedService {
  pricing: string; priceCents: number; minimumCents: number; brackets: Bracket[];
  tiers?: Tier[]; bandSizeSqFt?: number | null; bandPricePoint?: number; roundToCents?: number; maxAutoSqFt?: number | null;
}

export interface TierPart { fromSqFt: number; toSqFt: number | null; sqFt: number; ratePer1000Cents: number; cents: number }
export interface TieredBreakdown {
  /** The size the price was worked out at (the band's price point in band mode). */
  pricedAtSqFt: number;
  /** The size band the lawn falls in (band mode, above the minimum), else null. */
  band: { fromSqFt: number; toSqFt: number } | null;
  minimumCents: number;
  /** Tiers the lawn reaches, with the square feet charged in each. */
  parts: TierPart[];
  /** Before rounding, in cents (can have fractions). */
  exactCents: number;
  priceCents: number;
}

/**
 * Volume-discount price, step by step: the minimum covers lawns up to the first tier, then each
 * tier's rate applies only to the square feet inside it, so a bigger lawn never costs less.
 * Null when the size is unknown, or bigger than the service prices on its own.
 */
export function tieredBreakdown(s: PricedService, sqFt: number | null | undefined): TieredBreakdown | null {
  const tiers = s.tiers ?? [];
  if (!tiers.length || sqFt == null || !Number.isFinite(sqFt) || sqFt <= 0) return null;
  const size = Math.round(sqFt);
  if (s.maxAutoSqFt != null && size > s.maxAutoSqFt) return null;
  const covers = tiers[0].fromSqFt;
  let pricedAt = size;
  let band: TieredBreakdown["band"] = null;
  const step = s.bandSizeSqFt ?? null;
  if (step && size > covers) {
    // Bands run covers+1 … covers+step, then the next step, closed at both ends (3,001–3,500, 3,501–4,000 …).
    const from = covers + Math.floor((size - covers - 1) / step) * step + 1;
    const to = from + step - 1;
    band = { fromSqFt: from, toSqFt: to };
    pricedAt = from + (s.bandPricePoint ?? 0.5) * (to - from);
  } else if (step) {
    band = { fromSqFt: 0, toSqFt: covers };
  }
  const parts: TierPart[] = [];
  let exact = s.minimumCents;
  tiers.forEach((t, i) => {
    const end = tiers[i + 1]?.fromSqFt ?? null;
    const inTier = Math.max(0, (end == null ? pricedAt : Math.min(pricedAt, end)) - t.fromSqFt);
    if (inTier <= 0) return;
    const c = (t.ratePer1000Cents * inTier) / 1000;
    parts.push({ fromSqFt: t.fromSqFt, toSqFt: end, sqFt: inTier, ratePer1000Cents: t.ratePer1000Cents, cents: c });
    exact += c;
  });
  const r = Math.max(1, s.roundToCents ?? 50);
  // Round to the cent first so float dust (6549.999…) can't tip a value across a rounding step.
  const price = Math.round(Math.round(exact) / r) * r;
  return { pricedAtSqFt: pricedAt, band, minimumCents: s.minimumCents, parts, exactCents: exact, priceCents: price };
}

/** A service with its customer-measured price (the instant estimate's). */
export interface OnlinePricedService extends PricedService {
  onlinePricing?: string | null; onlinePercent?: number | null; onlineMatrix?: OnlineMatrix | null;
}

/**
 * The instant estimate's price for a lawn the customer shaded themselves: the regular price, the regular price
 * plus or minus its percent (rounded the way the service rounds), or its own rate matrix. A flat price doesn't
 * depend on the lawn, so it's always the regular one.
 */
export function onlinePriceFor(s: OnlinePricedService, sqFt: number | null | undefined): number | null {
  if (s.pricing === "flat" || !s.onlinePricing || s.onlinePricing === "same") return priceFor(s, sqFt);
  if (s.onlinePricing === "own" && s.onlineMatrix) return priceFor({ pricing: "tiered", priceCents: 0, brackets: [], ...s.onlineMatrix }, sqFt);
  const regular = priceFor(s, sqFt);
  if (regular == null || s.onlinePricing !== "percent") return regular;
  const step = s.pricing === "tiered" ? Math.max(1, s.roundToCents ?? 50) : 1;
  return Math.max(0, Math.round(Math.round(regular * (1 + (s.onlinePercent ?? 0) / 100)) / step) * step);
}

/** The customer-measured price in a few words, for the Price List: "Same", "+8%", "Its own rate matrix". */
export function describeOnlinePricing(s: Pick<OnlinePricedService, "pricing" | "onlinePricing" | "onlinePercent">) {
  if (s.pricing === "flat" || !s.onlinePricing || s.onlinePricing === "same") return "Same as regular";
  if (s.onlinePricing === "own") return "Its own rate matrix";
  const p = s.onlinePercent ?? 0;
  return p === 0 ? "Same as regular" : `Regular ${p > 0 ? "+" : "−"}${Math.abs(p)}%`;
}

/**
 * The price of one visit of a service for a lawn of `sqFt` (null when the size is unknown and the
 * price depends on it). Per-1,000 prices are rounded to the cent and never below the minimum.
 */
export function priceFor(s: PricedService, sqFt: number | null | undefined): number | null {
  if (s.pricing === "flat") return s.priceCents;
  if (sqFt == null || !Number.isFinite(sqFt) || sqFt <= 0) return null;
  if (s.pricing === "per_thousand") return Math.max(Math.round((s.priceCents * sqFt) / 1000), s.minimumCents);
  if (s.pricing === "tiered") return tieredBreakdown(s, sqFt)?.priceCents ?? null;
  const hit = s.brackets.find((b) => b.upToSqFt == null || sqFt <= b.upToSqFt);
  return hit ? hit.priceCents : null;
}


/** How a service is priced, in words: "$45.00", "$4.25 per 1,000 sq ft (min $40.00)", "By lawn size: up to 5,000 sq ft $40.00, …". */
export function describePricing(s: PricedService): string {
  if (s.pricing === "flat") return formatMoney(s.priceCents);
  if (s.pricing === "per_thousand") return `${formatMoney(s.priceCents)} per 1,000 sq ft${s.minimumCents ? ` (min ${formatMoney(s.minimumCents)})` : ""}`;
  if (s.pricing === "tiered") {
    const tiers = s.tiers ?? [];
    if (!tiers.length) return formatMoney(s.minimumCents);
    const sq = (n: number) => n.toLocaleString("en-US");
    const steps = tiers.map((t, i) => {
      const next = tiers[i + 1];
      return `${formatMoney(t.ratePer1000Cents)} per 1,000 ${next ? `to ${sq(next.fromSqFt)}` : "after that"}`;
    });
    return `${formatMoney(s.minimumCents)} up to ${sq(tiers[0].fromSqFt)} sq ft, then ${steps.join(" · ")}`;
  }
  return s.brackets.map((b) => (b.upToSqFt == null ? `larger ${formatMoney(b.priceCents)}` : `up to ${b.upToSqFt.toLocaleString("en-US")} sq ft ${formatMoney(b.priceCents)}`)).join(" · ");
}

/* ───────────── Invoices ───────────── */

export const INVOICE_STATUSES = ["draft", "sent", "partial", "paid", "void"] as const;
export type InvoiceStatus = (typeof INVOICE_STATUSES)[number];
export const INVOICE_STATUS_LABELS: Record<InvoiceStatus, string> = { draft: "Draft", sent: "Unpaid", partial: "Partly paid", paid: "Paid", void: "Void" };

/** "prepaid" = paid from a customer's prepayment. */
export const PAYMENT_METHODS = ["cash", "check", "card", "ach", "other", "prepaid"] as const;
export type PaymentMethod = (typeof PAYMENT_METHODS)[number];
export const PAYMENT_METHOD_LABELS: Record<PaymentMethod, string> = { cash: "Cash", check: "Check", card: "Card", ach: "Bank (ACH)", other: "Other", prepaid: "Prepaid" };
/** Recorded by hand in Phase 1; card and bank payments come through the portal (Stripe). */
export const MANUAL_PAYMENT_METHODS = ["cash", "check", "other"] as const;

const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Use YYYY-MM-DD");

export const invoiceLineSchema = z.object({
  serviceTypeId: z.string().guid().nullable().optional(),
  description: z.string().trim().min(1, "Describe the line").max(500),
  /** Up to 2 decimals (e.g. 1.5 hours). */
  quantity: z.number().positive().max(100_000).multipleOf(0.01),
  unitPriceCents: z.number().int().min(-100_000_000).max(100_000_000),
  incomeAccountCode: z.string().trim().regex(/^\d{3,6}$/).default("4000"),
  /** Sales tax on this line, in percent (0 = not taxed). */
  taxRate: taxRateSchema.default(0),
  /** A late fee Crewdesk added (not discounted or taxed). */
  isLateFee: z.boolean().default(false),
  /** When the work was done (the work order's date); blank for a line that isn't a service on a day. */
  serviceDate: z.preprocess((v) => (v === "" ? null : v), isoDate.nullable()).optional(),
  /** The part of the lawn the line was priced from. */
  ...lawnAreaFields,
});
export type InvoiceLineInput = z.infer<typeof invoiceLineSchema>;

export const DISCOUNT_KINDS = ["none", "amount", "percent"] as const;

export const invoiceSchema = z.object({
  customerId: z.string().guid({ message: "Choose a customer" }),
  propertyId: z.string().guid().nullable().optional(),
  issueDate: isoDate.optional(),
  dueDate: isoDate.optional(),
  poNumber: z.string().trim().max(60).optional().transform((v) => v || undefined),
  /** Shown on the invoice. */
  notes: z.string().trim().max(2000).optional().transform((v) => v || undefined),
  discountKind: z.enum(DISCOUNT_KINDS).default("none"),
  /** Cents for "amount"; percent (0–100, up to 2 decimals) for "percent". */
  discountValue: z.number().nonnegative().max(100_000_000).default(0),
  lines: z.array(invoiceLineSchema).min(1, "Add at least one line").max(100),
}).superRefine((v, ctx) => {
  if (v.discountKind === "percent" && v.discountValue > 100) ctx.addIssue({ code: "custom", path: ["discountValue"], message: "A percent discount can't be over 100" });
  if (v.issueDate && v.dueDate && v.dueDate < v.issueDate) ctx.addIssue({ code: "custom", path: ["dueDate"], message: "The due date is before the invoice date" });
});
export type InvoiceInput = z.infer<typeof invoiceSchema>;

export interface InvoiceTotals { subtotalCents: number; discountCents: number; taxCents: number; totalCents: number }

/**
 * Line amounts, the discount (never more than the subtotal), the sales tax and the total. Late fee
 * lines are left out of the discount and the tax: a 10% discount doesn't shrink a late fee.
 */
export function invoiceTotals(lines: { quantity: number; unitPriceCents: number; taxRate?: number | null; isLateFee?: boolean | null }[], discountKind: string, discountValue: number): InvoiceTotals {
  const subtotalCents = lines.reduce((s, l) => s + lineAmount(l), 0);
  const work = lines.filter((l) => !l.isLateFee);
  const workCents = work.reduce((s, l) => s + lineAmount(l), 0);
  let discountCents = 0;
  if (discountKind === "amount") discountCents = Math.round(discountValue);
  else if (discountKind === "percent") discountCents = Math.round((workCents * discountValue) / 100);
  discountCents = Math.max(0, Math.min(discountCents, Math.max(workCents, 0)));
  const taxCents = taxFor(work, discountCents);
  return { subtotalCents, discountCents, taxCents, totalCents: subtotalCents - discountCents + taxCents };
}

export const lineAmount = (l: { quantity: number; unitPriceCents: number }) => Math.round(l.quantity * l.unitPriceCents);

/**
 * How an invoice can go: a text with the pay link, an email with the PDF and pay link, paper (the print queue), or
 * "door": its bill was already left on the customer's door at the service (printed with the route sheets), so it
 * counts as delivered and isn't mailed.
 */
export const INVOICE_SEND_VIA = ["text", "email", "paper", "door"] as const;
export type InvoiceSendVia = (typeof INVOICE_SEND_VIA)[number];
export const sendInvoiceSchema = z.object({
  /** How to deliver it this time (the Send box ticks text when the customer can get texts). */
  via: z.array(z.enum(INVOICE_SEND_VIA)).min(1, "Choose text, email or paper").max(4),
  /** Text this number instead of the customer's mobile. */
  textTo: z.preprocess((v) => (typeof v === "string" && !v.trim() ? null : v), z.string().trim().max(30).nullable()).optional(),
  /** Someone asked for this copy by text at that number (a relative who called to pay, say): it goes on the record and may go. */
  textAsked: z.boolean().optional(),
  /** Send the email to this address instead of the customer's (contacts marked "copy on invoices" still get it). */
  emailTo: z.string().trim().toLowerCase().email().max(254).optional().or(z.literal("").transform(() => undefined)),
  message: z.string().trim().max(2000).optional().transform((v) => v || undefined),
});

export const paymentSchema = z.object({
  amountCents: z.number().int().positive("Enter the amount").max(100_000_000),
  method: z.enum(MANUAL_PAYMENT_METHODS),
  receivedOn: isoDate.optional(),
  /** Check number or other reference. */
  reference: z.string().trim().max(60).optional().transform((v) => v || undefined),
  note: z.string().trim().max(500).optional().transform((v) => v || undefined),
});
export type PaymentInput = z.infer<typeof paymentSchema>;

export const voidSchema = z.object({ reason: z.string().trim().min(1, "Say why it's being voided").max(500) });

/** Company billing settings (Settings → Billing). */
export const billingSettingsSchema = z.object({
  /** The number the next invoice gets (continue from Service Autopilot at switch-over). */
  nextInvoiceNumber: z.number().int().positive().max(99_999_999),
  /** 0 = due on receipt. */
  termsDays: z.number().int().min(0).max(120),
  /** Printed at the bottom of every invoice (thank-you, guarantee, how to pay). */
  footer: z.string().trim().max(1000).default(""),
  /** "Make checks payable to" (defaults to the company name). */
  payableTo: z.string().trim().max(160).default(""),
  /** Use a customer's credit on their invoices automatically when the invoices are sent. */
  autoApplyCredits: z.boolean().default(true),
  /** Sales tax: off until turned on; what it's called; the rate when the property and customer have none. */
  taxEnabled: z.boolean().default(false),
  taxName: z.string().trim().min(1, "Name the tax").max(40).default("Sales tax"),
  defaultTaxRate: taxRateSchema.default(0),
  /** Saved from their own cards (left out, the saved ones are kept). */
  lateFees: lateFeeSettingsSchema.optional(),
  autoSend: autoSendSettingsSchema.optional(),
  estimateDeposit: estimateDepositSettingsSchema.optional(),
  /** Card on file required before scheduling (properties without one wait on the waiting list as "Needs card"). */
  requireCardOnFile: z.boolean().optional(),
  /** An accepted estimate with a package: start the package (and the add-ons' work orders) right away, or wait for the office. */
  startPackagesOnAccept: z.boolean().optional(),
  /** Reminders for estimates nobody has answered. */
  estimateReminders: estimateReminderSettingsSchema.optional(),
  /** Two techs on one stop take this percent of one tech's time (budgeted hours). */
  twoTechPercent: z.number().int().min(20).max(100).optional(),
  /** The bundle discount on estimates: nothing until the office sets it. */
  bundleDiscount: bundleDiscountSchema.nullable().optional(),
  /** How a new customer gets invoices unless someone chooses (see NEW_CUSTOMER_DELIVERY). */
  newCustomerDelivery: z.enum(NEW_CUSTOMER_DELIVERY).optional(),
});
export type BillingSettings = z.infer<typeof billingSettingsSchema>;
export const DEFAULT_BILLING_SETTINGS: BillingSettings = {
  nextInvoiceNumber: 1001, termsDays: 0, footer: "", payableTo: "", autoApplyCredits: true, taxEnabled: false, taxName: "Sales tax", defaultTaxRate: 0,
  lateFees: { enabled: false, rules: [], emailCustomer: true },
  autoSend: { enabled: false, schedule: DEFAULT_SEND_SCHEDULE, hour: 8, invoiceWorkOrders: true },
  estimateDeposit: DEFAULT_ESTIMATE_DEPOSIT,
  requireCardOnFile: false,
  startPackagesOnAccept: false,
  estimateReminders: DEFAULT_ESTIMATE_REMINDERS,
  twoTechPercent: 60,
};

export function termsLabel(days: number) {
  return days === 0 ? "Due on receipt" : `Net ${days}`;
}

/** An unpaid invoice past its due date. */
export const isOverdue = (i: { status: string; dueDate: string }, today: string) => (i.status === "sent" || i.status === "partial") && i.dueDate < today;

/* ── Statements ── */

/** How late what's owed is: the columns of a statement's aging line. */
export const AGING_BUCKETS = [
  { key: "current", label: "Not yet due" },
  { key: "d30", label: "1 to 30 days late" },
  { key: "d60", label: "31 to 60 days late" },
  { key: "d90", label: "61 to 90 days late" },
  { key: "over", label: "Over 90 days late" },
] as const;
export type AgingKey = (typeof AGING_BUCKETS)[number]["key"];
/** Whole days past the due date (0 on the due date and before it). */
export const daysPastDue = (dueDate: string, today: string) => Math.max(0, Math.round((Date.parse(`${today}T12:00:00Z`) - Date.parse(`${dueDate}T12:00:00Z`)) / 86_400_000));
export const agingBucket = (days: number): AgingKey => (days <= 0 ? "current" : days <= 30 ? "d30" : days <= 60 ? "d60" : days <= 90 ? "d90" : "over");

/* ── Credits ── */

/** Why a customer was given credit (goes on reports; the description is what the customer sees). */
export const CREDIT_REASONS = ["service_issue", "goodwill", "billing_correction", "referral", "prepay_discount", "refund_writeoff", "other"] as const;
export type CreditReason = (typeof CREDIT_REASONS)[number];
export const CREDIT_REASON_LABELS: Record<CreditReason, string> = {
  service_issue: "Missed or incomplete service",
  goodwill: "Goodwill / customer satisfaction",
  billing_correction: "Billing correction",
  referral: "Referral reward",
  prepay_discount: "Prepay or promotion discount",
  refund_writeoff: "Refund written off",
  other: "Other",
};

export const creditSchema = z.object({
  customerId: z.string().guid(),
  /** Only for this property's invoices (empty: any of the customer's invoices). */
  propertyId: z.string().guid().nullable().optional(),
  amountCents: z.number().int().positive("Enter the credit amount").max(10_000_000),
  reason: z.enum(CREDIT_REASONS),
  /** Shown to the customer on invoices and in the portal, e.g. "Missed back yard on 5/12". */
  description: z.string().trim().min(1, "Describe the credit for the customer").max(200),
  /** For the office only. */
  note: z.string().trim().max(500).optional().transform((v) => v || undefined),
  /** "open": use it on open invoices now (oldest first); "none": keep it for the next invoice; or one invoice's id. */
  applyTo: z.union([z.literal("open"), z.literal("none"), z.string().guid()]).default("open"),
});
export type CreditInput = z.infer<typeof creditSchema>;

export const applyCreditSchema = z.object({
  invoiceId: z.string().guid(),
  /** Defaults to as much as the credit and the invoice allow. */
  amountCents: z.number().int().positive().max(10_000_000).optional(),
});

export const voidCreditSchema = z.object({ reason: z.string().trim().min(1, "Give a reason").max(300) });

/** What's still owed on an invoice: the total, less payments and credits. */
export const invoiceBalance = (i: { totalCents: number; paidCents: number; creditedCents?: number | null }) => i.totalCents - i.paidCents - (i.creditedCents ?? 0);

/* ── Prepayments ── */

/**
 * A prepayment: money paid ahead (a season, some services, or any amount), with an optional
 * discount. It pays the customer's invoices as they're sent; each invoice gets its share of the
 * discount, so revenue by service stays accurate.
 */
export const PREPAY_HOW = ["cash", "check", "other", "link"] as const;
export type PrepayHow = (typeof PREPAY_HOW)[number];
export const PREPAY_HOW_LABELS: Record<PrepayHow, string> = { cash: "Cash (received now)", check: "Check (received now)", other: "Other (received now)", link: "Send a pay link (card or bank account)" };
export const PREPAYMENT_STATUS_LABELS: Record<string, string> = { requested: "Waiting for payment", pending: "Bank payment clearing", open: "Paid", closed: "Closed", void: "Void" };

export const prepaymentLineSchema = z.object({
  serviceTypeId: z.string().guid().nullable().optional(),
  description: z.string().trim().min(1).max(200),
  quantity: z.number().positive().max(1000),
  unitPriceCents: z.number().int().min(0).max(10_000_000),
});

export const prepaymentSchema = z.object({
  customerId: z.string().guid(),
  /** Only for this property's invoices (empty: any of the customer's invoices). */
  propertyId: z.string().guid().nullable().optional(),
  /** What it covers, as the customer sees it ("2027 season: rounds 1-7"). */
  description: z.string().trim().min(1, "Say what the prepayment covers").max(200),
  /** The services it covers (to work out the amount); empty: the amount is entered directly. */
  lines: z.array(prepaymentLineSchema).max(30).default([]),
  /** Value of what it covers, before the discount (entered directly when there are no lines). */
  coversCents: z.number().int().positive("Enter the amount").max(50_000_000),
  /**
   * Which income account it's for: an entered amount, and lines that aren't price-list services (price-list
   * services use their own). Kept with the prepayment; the books hold it in 2400 and count income on the invoices.
   */
  incomeAccountCode: z.enum(INCOME_ACCOUNTS.map((a) => a.code) as [string, ...string[]]).default("4000"),
  discountKind: z.enum(["none", "percent", "amount"]).default("none"),
  discountValue: z.number().min(0).max(10_000_000).default(0),
  how: z.enum(PREPAY_HOW),
  /** Check number or other reference (cash, check, other). */
  reference: z.string().trim().max(60).optional().transform((v) => v || undefined),
  note: z.string().trim().max(500).optional().transform((v) => v || undefined),
  /** Also pay the customer's open invoices with it now (otherwise it waits for the next invoices). */
  useNow: z.boolean().default(false),
  /** For a pay link: send it to this address instead of the customer's. */
  emailTo: z.string().trim().toLowerCase().email().max(254).optional().or(z.literal("").transform(() => undefined)),
}).superRefine((v, ctx) => {
  if (v.discountKind === "percent" && v.discountValue > 50) ctx.addIssue({ code: "custom", path: ["discountValue"], message: "A prepay discount over 50% isn't allowed" });
  if (v.discountKind === "amount" && Math.round(v.discountValue) >= v.coversCents) ctx.addIssue({ code: "custom", path: ["discountValue"], message: "The discount must be less than the amount" });
});
export type PrepaymentInput = z.infer<typeof prepaymentSchema>;

/** What the customer pays: what it covers, less the discount (percent, or a set amount in cents). */
export function prepayTotals(coversCents: number, discountKind: "none" | "percent" | "amount", discountValue: number) {
  const discountCents = discountKind === "percent" ? Math.round((coversCents * discountValue) / 100) : discountKind === "amount" ? Math.round(discountValue) : 0;
  const d = Math.max(0, Math.min(discountCents, coversCents - 1));
  return { coversCents, discountCents: d, amountCents: coversCents - d };
}

/** Splits part of a prepayment's value into the cash and discount that pay it, in the prepayment's proportions. */
export function prepaySplit(valueCents: number, cashLeftCents: number, discountLeftCents: number) {
  const total = cashLeftCents + discountLeftCents;
  if (total <= 0 || valueCents <= 0) return { cashCents: 0, discountCents: 0 };
  const v = Math.min(valueCents, total);
  let discountCents = discountLeftCents > 0 ? Math.round((v * discountLeftCents) / total) : 0;
  let cashCents = v - discountCents;
  if (cashCents > cashLeftCents) { cashCents = cashLeftCents; discountCents = v - cashCents; }
  if (discountCents > discountLeftCents) { discountCents = discountLeftCents; cashCents = v - discountCents; }
  return { cashCents, discountCents };
}

/**
 * Splits money received across income accounts in proportion to what each account's lines are worth
 * (largest remainder, so the parts add up exactly). Lines are [account code, value in cents].
 */
export function splitIncome(totalCents: number, lines: [string, number][]): { code: string; cents: number }[] {
  const byCode = new Map<string, number>();
  for (const [code, v] of lines) byCode.set(code, (byCode.get(code) ?? 0) + Math.max(0, v));
  const worth = [...byCode.values()].reduce((s, v) => s + v, 0);
  if (!byCode.size || worth <= 0) return [{ code: lines[0]?.[0] ?? "4000", cents: totalCents }];
  const parts = [...byCode].map(([code, v]) => ({ code, exact: (totalCents * v) / worth }));
  const out = parts.map((p) => ({ code: p.code, cents: Math.floor(p.exact) }));
  let left = totalCents - out.reduce((s, p) => s + p.cents, 0);
  for (const i of parts.map((p, i) => ({ i, r: p.exact - Math.floor(p.exact) })).sort((a, b) => b.r - a.r).map((x) => x.i)) {
    if (left <= 0) break;
    out[i].cents += 1; left -= 1;
  }
  return out.filter((p) => p.cents > 0);
}
