import { z } from "./zodCompat";
import type { PortalRequestState } from "./website";

/**
 * Offers on the customer portal's Home: a service the office puts in front of the customers who don't have it yet,
 * for a few weeks, at the price for their own lawn. One tap (and one confirm) adds it. The office decides, offer by
 * offer, whether that goes straight onto the waiting list or waits for its approval, and whether it carries a
 * discount. An offer is off until it's switched on, and nothing is emailed or texted by one.
 */

/** What a customer's "Add it" does: a work order on the waiting list at once, or a request the office approves first. */
export const OFFER_MODES = ["waitlist", "approval"] as const;
export type OfferMode = (typeof OFFER_MODES)[number];
export const OFFER_MODE_LABELS: Record<OfferMode, string> = { waitlist: "Put it straight on the waiting list", approval: "Hold it for our approval first" };

export const OFFER_DISCOUNTS = ["none", "amount", "percent"] as const;
export type OfferDiscountKind = (typeof OFFER_DISCOUNTS)[number];
export const OFFER_DISCOUNT_LABELS: Record<OfferDiscountKind, string> = { none: "No discount", amount: "Dollars off", percent: "Percent off" };

const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Pick a day");
export const portalOfferSchema = z.object({
  /** The headline on the card ("Fall aeration"). */
  title: z.string().trim().min(3, "Give the offer a headline").max(80),
  /** A sentence under it. */
  blurb: z.string().trim().max(300).nullable().optional().transform((v) => v || null),
  serviceTypeId: z.string().guid("Pick the service it offers"),
  /** The first and last day it shows. */
  startsOn: day,
  endsOn: day,
  mode: z.enum(OFFER_MODES),
  discountKind: z.enum(OFFER_DISCOUNTS).default("none"),
  /** Cents off, or a whole percent, by kind. */
  discountValue: z.number().int().min(0).max(1_000_000).default(0),
  /** The discount's own last day (blank: as long as the offer shows). */
  discountUntil: day.nullable().optional().transform((v) => v || null),
  /** Who sees it, narrowed: properties with any of these tags, in any of these Map Codes, on any of these packages. Empty: no narrowing. */
  tagIds: z.array(z.string().guid()).max(100).default([]),
  mapCodes: z.array(z.string().trim().min(1).max(20)).max(200).default([]),
  packageIds: z.array(z.string().guid()).max(100).default([]),
}).superRefine((o, ctx) => {
  if (o.endsOn < o.startsOn) ctx.addIssue({ code: z.ZodIssueCode.custom, path: ["endsOn"], message: "The last day has to be on or after the first day" });
  if (o.discountKind === "percent" && (o.discountValue < 1 || o.discountValue > 100)) ctx.addIssue({ code: z.ZodIssueCode.custom, path: ["discountValue"], message: "A percent off is between 1 and 100" });
  if (o.discountKind === "amount" && o.discountValue < 1) ctx.addIssue({ code: z.ZodIssueCode.custom, path: ["discountValue"], message: "Enter how many dollars come off" });
  if (o.discountKind !== "none" && o.discountUntil && (o.discountUntil < o.startsOn || o.discountUntil > o.endsOn)) ctx.addIssue({ code: z.ZodIssueCode.custom, path: ["discountUntil"], message: "The discount's last day has to be inside the offer's days" });
});
export type PortalOfferInput = z.infer<typeof portalOfferSchema>;

type Discount = { discountKind: string; discountValue: number; discountUntil: string | null };
/** What an offer takes off a price today: nothing when it has no discount or the discount's last day has passed; never more than the price. */
export function offerDiscountCents(o: Discount, priceCents: number | null, today: string): number {
  if (!priceCents || priceCents <= 0 || o.discountKind === "none") return 0;
  if (o.discountUntil && today > o.discountUntil) return 0;
  const off = o.discountKind === "percent" ? Math.round((priceCents * o.discountValue) / 100) : o.discountValue;
  return Math.max(0, Math.min(priceCents, off));
}
const dollarsOff = (cents: number) => "$" + (cents / 100).toFixed(cents % 100 ? 2 : 0);
/** "10% off" or "$15 off"; blank with no discount. */
export const offerDiscountWords = (o: Pick<Discount, "discountKind" | "discountValue">) =>
  o.discountKind === "percent" ? o.discountValue + "% off" : o.discountKind === "amount" ? dollarsOff(o.discountValue) + " off" : "";

/** Whether an offer shows on a day: switched on, and inside its days. */
export const offerRunning = (o: { enabled: boolean; startsOn: string; endsOn: string }, today: string) => o.enabled && o.startsOn <= today && today <= o.endsOn;

/** One offer at one of a customer's properties, as the portal's Home shows it. */
export interface PortalOfferCard {
  id: string; title: string; blurb: string | null; service: string; propertyId: string; address: string;
  /** The service's price there before any discount (null: its lawn isn't measured, so they ask for a price). */
  regularCents: number | null;
  /** What the offer takes off today, its own last day when it has one, and how it's said ("10% off"). */
  discountCents: number; discountUntil: string | null; discountWords: string | null;
  /** The Map Code's trip charge, when there is one. */
  tripCents: number;
  /** What they'd pay: the price less the discount, plus the trip charge (null with no price). */
  totalCents: number | null;
  /** Sales tax is added on top. */
  taxed: boolean;
  mode: OfferMode; endsOn: string;
  /** "open" until they add it; then where their request stands. */
  state: "open" | PortalRequestState; day: string | null;
}
