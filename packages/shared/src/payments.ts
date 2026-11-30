import { z } from "zod";

/**
 * Taking payments (Billing → Payments, and the Add Payment box on the customer, property and invoice pages): one
 * box for every way money comes in, with the customer's preferred way picked for them.
 */

/** How a customer (or one property) usually pays. Autopay charges the card or bank account on file when an invoice is sent. */
export const PREFERRED_PAYMENTS = ["autopay", "card", "online", "check", "cash", "other"] as const;
export type PreferredPayment = (typeof PREFERRED_PAYMENTS)[number];
export const PREFERRED_PAYMENT_LABELS: Record<PreferredPayment, string> = {
  autopay: "Autopay credit card/ACH",
  card: "Credit card/ACH on file (charged by the office)",
  online: "Pays online from the invoice",
  check: "Check",
  cash: "Cash",
  other: "Other",
};
export const DEFAULT_PREFERRED_PAYMENT: PreferredPayment = "autopay";

/** The ways a payment can be taken in the Add Payment box. `onfile` charges a saved card or bank account; `newcard` is typed in. */
export const TAKE_METHODS = ["onfile", "newcard", "check", "cash", "other"] as const;
export type TakeMethod = (typeof TAKE_METHODS)[number];
export const TAKE_METHOD_LABELS: Record<TakeMethod, string> = { onfile: "Card or bank account on file", newcard: "New card", check: "Check", cash: "Cash", other: "Other" };

/**
 * The method the box starts on for a preferred payment: the card on file for card payers (a new card when there's
 * none saved), else the same. Without online payments set up, card payers start on Check.
 */
export function takeMethodFor(preferred: PreferredPayment, o: { hasCard: boolean; online: boolean }): TakeMethod {
  if (preferred === "autopay" || preferred === "card" || preferred === "online") return !o.online ? "check" : o.hasCard ? "onfile" : "newcard";
  return preferred;
}

const uuid = z.string().uuid();
const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Use YYYY-MM-DD");
const cents = (msg: string) => z.number().int().min(0, msg).max(50_000_000, "That's more than Crewdesk can take at once");

/** The Add Payment box. */
export const takePaymentSchema = z.object({
  customerId: uuid,
  /** The properties it's for (empty: any of the customer's). */
  propertyIds: z.array(uuid).max(200).default([]),
  receivedOn: isoDate.optional(),
  amountCents: z.number().int().positive("Enter the amount").max(50_000_000, "That's more than Crewdesk can take at once"),
  method: z.enum(TAKE_METHODS),
  /** For `onfile`: which saved card or bank account (blank: the property's card, else the customer's default). */
  paymentMethodId: uuid.nullable().optional(),
  /** For `newcard`: the card Stripe's form saved (a SetupIntent), and whether to keep it on file. */
  newCard: z.object({
    setupIntentId: z.string().min(3).max(200),
    /** Keep it on file (else it's used once and removed). */
    save: z.boolean().default(false),
    /** Kept on file: make it the customer's default card. */
    makeDefault: z.boolean().default(false),
    /** Kept on file: the properties that pay with it from now on. */
    propertyIds: z.array(uuid).max(200).default([]),
  }).nullable().optional(),
  /** Check number. */
  reference: z.string().trim().max(60).optional().transform((v) => v || undefined),
  memo: z.string().trim().max(500).optional().transform((v) => v || undefined),
  /** What it pays: each open invoice and how much (a regular payment). What's left stays on their account. */
  allocations: z.array(z.object({ invoiceId: uuid, amountCents: cents("Enter what goes on each invoice") })).max(200).default([]),
  /** A prepayment: only for these services and packages (at the properties above), with an optional discount. */
  prepayment: z.object({
    serviceTypeIds: z.array(uuid).max(100).default([]),
    packageIds: z.array(uuid).max(50).default([]),
    discountKind: z.enum(["none", "percent", "amount"]).default("none"),
    discountValue: z.number().min(0).max(10_000_000).default(0),
    /** Invoices dated after this don't get the discount (the prepaid money still pays them). */
    discountUntil: isoDate.nullable().optional(),
  }).nullable().optional(),
}).superRefine((v, ctx) => {
  if (v.method === "onfile" && v.newCard) ctx.addIssue({ code: "custom", path: ["newCard"], message: "Pick a card on file or a new card, not both" });
  if (v.method === "newcard" && !v.newCard) ctx.addIssue({ code: "custom", path: ["newCard"], message: "Enter the new card" });
  if (v.prepayment && v.allocations.length) ctx.addIssue({ code: "custom", path: ["allocations"], message: "A prepayment pays invoices for its services as they come; leave the invoices unpicked" });
  if (v.prepayment && !v.prepayment.serviceTypeIds.length && !v.prepayment.packageIds.length) ctx.addIssue({ code: "custom", path: ["prepayment"], message: "Tick the services or packages it's for" });
  if (v.prepayment?.discountKind === "percent" && v.prepayment.discountValue > 100) ctx.addIssue({ code: "custom", path: ["prepayment", "discountValue"], message: "A discount can't be over 100%" });
  if (v.allocations.reduce((s, a) => s + a.amountCents, 0) > v.amountCents) ctx.addIssue({ code: "custom", path: ["allocations"], message: "The invoices add up to more than the payment" });
});
export type TakePaymentInput = z.infer<typeof takePaymentSchema>;

/**
 * Fills a payment in on open invoices, oldest first (the order given), up to each one's balance. What's left over
 * stays on the account. `first` goes ahead of the rest (the invoice the box was opened from).
 */
export function allocateOldestFirst(amountCents: number, invoices: { id: string; balanceCents: number }[], first?: string | null) {
  const ordered = first ? [...invoices.filter((i) => i.id === first), ...invoices.filter((i) => i.id !== first)] : invoices;
  let left = amountCents;
  const out: { invoiceId: string; amountCents: number }[] = [];
  for (const i of ordered) {
    if (left <= 0) break;
    const take = Math.min(left, Math.max(0, i.balanceCents));
    if (take > 0) { out.push({ invoiceId: i.id, amountCents: take }); left -= take; }
  }
  return { allocations: out, leftCents: left };
}

/** A prepayment's discount for the services ticked: a percent of their value, or an amount. */
export function prepayDiscountFor(kind: "none" | "percent" | "amount", value: number, servicesValueCents: number) {
  if (kind === "percent") return Math.round((servicesValueCents * Math.min(100, Math.max(0, value))) / 100);
  if (kind === "amount") return Math.round(value * 100);
  return 0;
}

/**
 * How much of an invoice a prepayment for some services can pay: those lines' share of the invoice total (tax and
 * any invoice discount spread the same way). Every line when it's for any service.
 */
export function coveredShare(inv: { totalCents: number; lines: { serviceTypeId: string | null; amountCents: number }[] }, serviceTypeIds: string[]) {
  if (!serviceTypeIds.length) return inv.totalCents;
  const all = inv.lines.reduce((s, l) => s + l.amountCents, 0);
  if (all <= 0) return 0;
  const set = new Set(serviceTypeIds);
  const mine = inv.lines.filter((l) => l.serviceTypeId && set.has(l.serviceTypeId)).reduce((s, l) => s + l.amountCents, 0);
  return Math.round((inv.totalCents * mine) / all);
}

/** Billing → Payments: what each payment shows as. */
export const PAYMENT_ROW_STATUS_LABELS: Record<string, string> = { completed: "Paid", pending: "Clearing", refunded: "Refunded", partly_refunded: "Partly refunded", void: "Void" };
export const PAYMENT_METHOD_FILTERS = ["card", "ach", "check", "cash", "other"] as const;
