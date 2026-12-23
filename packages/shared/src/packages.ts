import { z } from "zod";
import { lineAmount, priceFor, type PricedService } from "./billing";
import { PACKAGE_YARDS, YARDS, lineSqFt, serviceLawnArea, type LawnSizes, type ServiceLawnArea, resolveLawnArea } from "./lawnArea";
import { TREATED_AREAS, asTreatedArea } from "./treatedArea";

/**
 * Packages: a season program (like Service Autopilot's master packages). A package is a list of
 * rounds, each a price-list service with the window it's done in (start to end), the fewest days
 * since the property's last service, and a default rate and hours. Putting a package on a property
 * makes one waiting-list work order per round, priced for that lawn unless the round sets a rate.
 */

const blankToNull = (v: unknown) => (typeof v === "string" && v.trim() === "" ? null : v);
const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Use a date like 2026-04-15");

export const PACKAGE_ROUNDS_MAX = 30;

export const packageRoundSchema = z.object({
  /** An existing round keeps its id, so the work orders made from it stay linked. */
  id: z.string().uuid().optional(),
  /** What the round is called on the work order ("Early Spring"). */
  name: z.string().trim().min(1, "Name the round").max(120),
  serviceTypeId: z.string({ required_error: "Pick the round's service", invalid_type_error: "Pick the round's service" }).uuid({ message: "Pick the round's service" }),
  /** The window: on the waiting list from the start, due by the end. */
  startDate: z.preprocess(blankToNull, isoDate.nullable().refine((d) => d != null, "Give the round a start date")),
  endDate: z.preprocess(blankToNull, isoDate.nullable().refine((d) => d != null, "Give the round an end date")),
  /** At least this many days after the property's last service (blank or 0: no minimum). */
  minDays: z.preprocess(blankToNull, z.coerce.number().int().min(0).max(365).nullable()).optional(),
  budgetedHours: z.preprocess(blankToNull, z.coerce.number().min(0).max(999).nullable()).optional(),
  /** Blank: the service's price for the property's lawn. */
  unitPriceCents: z.preprocess(blankToNull, z.coerce.number().int().min(0, "Prices can't be negative").max(100_000_000).nullable()).optional(),
  /** For the crew: goes on the round's work order. */
  notes: z.preprocess(blankToNull, z.string().trim().max(2000).nullable()).optional(),
});
export type PackageRoundInput = z.infer<typeof packageRoundSchema>;

export const packageSchema = z.object({
  name: z.string().trim().min(1, "Name the package").max(120),
  description: z.preprocess(blankToNull, z.string().trim().max(1000).nullable()).optional(),
  /** When the season ends and the package is renewed for the next one. */
  renewalDate: z.preprocess(blankToNull, isoDate.nullable()).optional(),
  /** Where every round is treated, whatever its service says (YARDS); blank: each round's service, then the property's master. */
  lawnArea: z.preprocess(blankToNull, z.enum(YARDS).nullable()).optional(),
  rounds: z.array(packageRoundSchema).min(1, "Add at least one round").max(PACKAGE_ROUNDS_MAX),
  active: z.boolean().default(true),
}).superRefine((p, ctx) => {
  p.rounds.forEach((r, i) => {
    if (r.startDate && r.endDate && r.endDate < r.startDate) ctx.addIssue({ code: "custom", path: ["rounds", i, "endDate"], message: `${r.name || "A round"} ends before it starts` });
  });
});
export type PackageInput = z.infer<typeof packageSchema>;

/** What happens to a property's package when the season ends. */
export const PACKAGE_RENEWALS = ["auto", "call", "none"] as const;
export type PackageRenewal = (typeof PACKAGE_RENEWALS)[number];
export const PACKAGE_RENEWAL_LABELS: Record<PackageRenewal, string> = { auto: "Auto renew", call: "Call to renew", none: "Do not renew" };

/**
 * "ended": its season is over (the package was renewed): renewed into next season's, or not. "pending": next season's,
 * accepted (a prepay offer) before the package was renewed: no dates or work orders until it's renewed.
 */
export const PROPERTY_PACKAGE_STATUSES = ["active", "paused", "cancelled", "ended", "pending"] as const;
export type PropertyPackageStatus = (typeof PROPERTY_PACKAGE_STATUSES)[number];
export const PROPERTY_PACKAGE_STATUS_LABELS: Record<PropertyPackageStatus, string> = { active: "Running", paused: "Paused", cancelled: "Cancelled", ended: "Season over", pending: "Starts at renewal" };

/** A package whose renewal date is this close (or past) is due for renewal: the office is told, and it's flagged. */
export const PACKAGE_RENEW_WARNING_DAYS = 30;

/** The same day a year on (Feb 29 → Feb 28): next season's date for a round or a renewal date. */
export function nextSeasonDate(ymd: string) {
  const [y, m, d] = ymd.split("-").map(Number);
  const last = new Date(Date.UTC(y + 1, m, 0)).getUTCDate();
  return `${y + 1}-${String(m).padStart(2, "0")}-${String(Math.min(d, last)).padStart(2, "0")}`;
}

/** Days from `today` to the package's renewal date (negative once it's passed); null with no renewal date. */
export function daysToRenewal(renewalDate: string | null | undefined, today: string) {
  if (!renewalDate) return null;
  return Math.round((Date.parse(`${renewalDate}T12:00:00Z`) - Date.parse(`${today}T12:00:00Z`)) / 86_400_000);
}

/** Due for renewal: its renewal date is within the warning days, or has passed. */
export const renewalDue = (renewalDate: string | null | undefined, today: string) => {
  const n = daysToRenewal(renewalDate, today);
  return n != null && n <= PACKAGE_RENEW_WARNING_DAYS;
};

/**
 * Renewing a package: next season's dates for each of its rounds and its next renewal date. Everyone on Auto renew is renewed at once; Call to renew (and paused) ones go
 * on a list to call; Do not renew ones end with the season.
 */
export const packageRenewSchema = z.object({
  renewalDate: z.preprocess(blankToNull, isoDate.nullable()).optional(),
  rounds: z.array(z.object({
    id: z.string().uuid(),
    startDate: z.string({ required_error: "Give every round a start date" }).regex(/^\d{4}-\d{2}-\d{2}$/, "Give every round a start date"),
    endDate: z.string({ required_error: "Give every round an end date" }).regex(/^\d{4}-\d{2}-\d{2}$/, "Give every round an end date"),
  })).min(1).max(PACKAGE_ROUNDS_MAX),
}).superRefine((p, ctx) => {
  p.rounds.forEach((r, i) => {
    if (r.endDate < r.startDate) ctx.addIssue({ code: "custom", path: ["rounds", i, "endDate"], message: "A round ends before it starts" });
  });
});
export type PackageRenewInput = z.infer<typeof packageRenewSchema>;

export const propertyPackageRoundSchema = z.object({
  roundId: z.string().uuid(),
  /** Unticked: this property doesn't get the round. */
  include: z.boolean().default(true),
  quantity: z.coerce.number().positive("The quantity must be more than 0").max(100_000).multipleOf(0.01).default(1),
  unitPriceCents: z.preprocess(blankToNull, z.coerce.number().int().min(0, "Prices can't be negative").max(100_000_000).nullable()).optional(),
  budgetedHours: z.preprocess(blankToNull, z.coerce.number().min(0).max(999).nullable()).optional(),
  /** What the round treats at this property (left out: its service's). */
  treatedArea: z.enum(TREATED_AREAS).nullable().optional(),
  /** Which size it's priced from and done on at this property (left out: its service's own): "front" for front yard only. */
  lawnArea: serviceLawnArea.nullable().optional(),
  /** A round whose window has already ended is left out unless this is ticked ("Schedule anyway"). */
  scheduleMissed: z.boolean().default(false),
});

/** Putting a package on a property. */
export const propertyPackageSchema = z.object({
  propertyId: z.string({ required_error: "Pick the property" }).uuid({ message: "Pick the property" }),
  packageId: z.string({ required_error: "Pick the package" }).uuid({ message: "Pick the package" }),
  renewal: z.enum(PACKAGE_RENEWALS).default("auto"),
  crewId: z.preprocess(blankToNull, z.string().uuid().nullable()).optional(),
  notes: z.preprocess(blankToNull, z.string().trim().max(2000).nullable()).optional(),
  rounds: z.array(propertyPackageRoundSchema).min(1).max(PACKAGE_ROUNDS_MAX),
}).superRefine((p, ctx) => {
  if (!p.rounds.some((r) => r.include)) ctx.addIssue({ code: "custom", path: ["rounds"], message: "Include at least one round" });
  p.rounds.forEach((r, i) => {
    if (r.include && r.unitPriceCents == null) ctx.addIssue({ code: "custom", path: ["rounds", i, "unitPriceCents"], message: "Give every included round a rate" });
  });
});
export type PropertyPackageInput = z.infer<typeof propertyPackageSchema>;

/** Changing a property's package afterwards: how it renews, who does it, its notes. */
export const propertyPackageUpdateSchema = z.object({
  renewal: z.enum(PACKAGE_RENEWALS),
  crewId: z.preprocess(blankToNull, z.string().uuid().nullable()).optional(),
  notes: z.preprocess(blankToNull, z.string().trim().max(2000).nullable()).optional(),
});

/**
 * Edit package → Services: which of the package's rounds this property gets. Unticking one skips it here: its work
 * order on the waiting list comes off (kept as Cancelled); one with a date on the schedule needs `dated` ("remove": take
 * it off the schedule too; "keep": this one still happens, and it's skipped from next season on). A round that's done,
 * started or invoiced can't be skipped. Ticking one gets it back: its work order goes on the waiting list again.
 * "renewals": the choice holds for the renewal too, until it's changed. "season": this season only (a skipped round
 * comes back when the package renews).
 */
export const PACKAGE_SKIP_SCOPES = ["renewals", "season"] as const;
export type PackageSkipScope = (typeof PACKAGE_SKIP_SCOPES)[number];
export const packageRoundsChoiceSchema = z.object({
  scope: z.enum(PACKAGE_SKIP_SCOPES).default("renewals"),
  rounds: z.array(z.object({
    roundId: z.string().uuid(),
    included: z.boolean(),
    dated: z.enum(["remove", "keep"]).optional(),
  })).min(1).max(PACKAGE_ROUNDS_MAX),
});
export type PackageRoundsChoice = z.infer<typeof packageRoundsChoiceSchema>;

/**
 * Changing what a property pays for its package's rounds, once the package is on. "permanent": the regular price from
 * now on (this season's rounds still to come, and every renewal). "renewal": from next season (this season stays as it
 * is; the package renews at the new price). "temporary": this season only; the package renews at the regular price.
 */
export const PACKAGE_PRICE_CHANGES = ["permanent", "renewal", "temporary"] as const;
export type PackagePriceChange = (typeof PACKAGE_PRICE_CHANGES)[number];
export const PACKAGE_PRICE_CHANGE_LABELS: Record<PackagePriceChange, string> = { permanent: "From now on", renewal: "From next season", temporary: "This season only" };
const priceKind = z.enum(PACKAGE_PRICE_CHANGES, { errorMap: () => ({ message: "Say when the change starts: from now on, from next season, or this season only" }) });

/** What a price is rounded to after a change, in cents. */
export const PRICE_ROUNDINGS = [1, 25, 50, 100] as const;
export const PRICE_ROUNDING_LABELS: Record<number, string> = { 1: "the cent", 25: "the nearest 25¢", 50: "the nearest 50¢", 100: "the nearest dollar" };
export type PriceChangeBy = { by: "percent" | "amount"; /** A percentage (5, or -10 to lower), or cents a round (200 is $2.00). */ value: number };
/**
 * A price after a change by a percentage or by an amount, rounded. A round priced at nothing stays at nothing, and a
 * price never goes below zero.
 */
export function changedPrice(cents: number, change: PriceChangeBy, roundTo: number = 1): number {
  if (cents <= 0) return cents;
  const step = PRICE_ROUNDINGS.includes(roundTo as never) ? roundTo : 1;
  // Whole numbers throughout (a percentage to two places), so $42.50 + 3% is the same every time.
  const top = change.by === "percent" ? cents * (10_000 + Math.round(change.value * 100)) : (cents + Math.round(change.value)) * 10_000;
  return Math.max(0, Math.round(top / (10_000 * step)) * step);
}

/**
 * The notice to the customers about a price change, when the office chooses to send one. The email is `intro`, then
 * each of their properties with its prices before and after, then `outro`. The text is `text`, then a line for each
 * property. The tags are the ones in Resources → Templates, plus PACKAGE_NAME and PRICE_STARTS.
 */
export const priceNoticeSchema = z.object({
  subject: z.string().trim().min(1, "The notice needs a subject").max(200),
  intro: z.string().trim().max(4000).default(""),
  outro: z.string().trim().max(4000).default(""),
  text: z.string().trim().min(1, "The notice needs its wording for a text").max(600),
});
export type PriceNotice = z.infer<typeof priceNoticeSchema>;
/** The tags it's worth showing next to the notice's boxes (the rest of the template tags work too). */
export const PRICE_NOTICE_TAGS = ["CUSTOMER_FIRST_NAME", "PACKAGE_NAME", "PRICE_STARTS", "COMPANY_NAME", "COMPANY_PHONE"] as const;
/** When the new price starts, as the notice says it. */
export const PRICE_STARTS_TEXT: Record<PackagePriceChange, string> = { permanent: "starting with your next service", renewal: "starting next season", temporary: "for the rest of this season" };
export const defaultPriceNotice = (kind: PackagePriceChange): PriceNotice => ({
  subject: kind === "temporary" ? "A change to your {{PACKAGE_NAME}} price this season" : "A change to your {{PACKAGE_NAME}} price",
  intro: `Hi {{CUSTOMER_FIRST_NAME}},\n\nThe price of your {{PACKAGE_NAME}} is changing {{PRICE_STARTS}}. Here is what changes:`,
  outro: "If you have any questions, call us at {{COMPANY_PHONE}} or reply to this email.\n\nThank you,\n{{COMPANY_NAME}}",
  text: "{{COMPANY_NAME}}: the price of your {{PACKAGE_NAME}} is changing {{PRICE_STARTS}}.",
});

/**
 * One price change for every property on a package: by a percentage or an amount a round, on the rounds chosen.
 * `enrollmentIds` (when it's applied): the properties ticked, from the preview. `notify`: tell their customers.
 */
export const packageBulkPricesSchema = z.object({
  kind: priceKind,
  by: z.enum(["percent", "amount"], { errorMap: () => ({ message: "Change by a percentage or by an amount" }) }),
  value: z.coerce.number({ invalid_type_error: "Say how much to change the prices by" }).finite("Say how much to change the prices by"),
  roundTo: z.coerce.number().refine((n) => PRICE_ROUNDINGS.includes(n as never), "Pick what to round to").default(1),
  /** The rounds to change (none given: every round). */
  roundIds: z.array(z.string().uuid()).max(PACKAGE_ROUNDS_MAX).optional(),
  enrollmentIds: z.array(z.string().uuid()).max(5000).optional(),
  notify: priceNoticeSchema.nullish(),
}).superRefine((v, ctx) => {
  const bad = (message: string) => ctx.addIssue({ code: z.ZodIssueCode.custom, path: ["value"], message });
  if (v.value === 0) bad("Say how much to change the prices by");
  else if (v.by === "percent" && (v.value < -100 || v.value > 500)) bad("Raise by up to 500%, or lower by up to 100%");
  else if (v.by === "percent" && Math.round(v.value * 100) !== v.value * 100 && Math.abs(Math.round(v.value * 100) - v.value * 100) > 1e-6) bad("A percentage to two decimal places at most");
  else if (v.by === "amount" && (!Number.isInteger(v.value) || Math.abs(v.value) > 1_000_000)) bad("Check the amount");
});
export type PackageBulkPricesInput = z.infer<typeof packageBulkPricesSchema>;

export const packagePricesSchema = z.object({
  kind: priceKind,
  rounds: z.array(z.object({
    roundId: z.string().uuid(),
    unitPriceCents: z.coerce.number({ invalid_type_error: "Check the prices" }).int("Check the prices").min(0, "Prices can't be negative").max(100_000_000),
  })).min(1, "Change at least one round's price").max(PACKAGE_ROUNDS_MAX),
});
export type PackagePricesInput = z.infer<typeof packagePricesSchema>;

/** A property's package changed to the front yard only, the back yard only, or the entire lawn (from its rounds still to come). */
export const packageYardSchema = z.object({ yard: z.enum(PACKAGE_YARDS, { errorMap: () => ({ message: "Pick what the property follows, the entire lawn, the front yard only, the back yard only or part of the lawn" }) }) });

/** A round is missed once its window has ended: it isn't made unless somebody asks for it. */
export const roundMissed = (round: { endDate: string | null }, today: string) => !!round.endDate && round.endDate < today;

const MONTH_NAMES = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
/**
 * Roughly when a round is done, from its window: "Feb to Mar", or "Mar" when it starts and ends in the same month.
 * Null with no dates. For customers (an estimate, their portal): the months, never a promised day.
 */
export function roundTiming(startDate: string | null | undefined, endDate: string | null | undefined): string | null {
  const month = (d: string | null | undefined) => (d && /^\d{4}-\d{2}/.test(d) ? MONTH_NAMES[Number(d.slice(5, 7)) - 1] ?? null : null);
  const a = month(startDate), b = month(endDate);
  if (!a || !b || a === b) return a ?? b;
  return `${a} to ${b}`;
}

/**
 * A package's rounds (or any saved lines) as work order line items for a lawn: a set price wins,
 * otherwise the service's price for that lawn (null when it can't be worked out, e.g. no lawn size
 * yet). Give the property's sizes (not just a number) and each line is priced from the part of the
 * lawn its service covers.
 */
export function packageToLines(
  /** `lawnArea`: the size a line is priced from at this property, when it isn't its service's own (front yard only). */
  lines: { serviceTypeId?: string | null; description: string; quantity: number; budgetedHours?: number | null; unitPriceCents?: number | null; lawnArea?: string | null; packageLawnArea?: string | null }[],
  services: (PricedService & { id: string; defaultLawnArea?: string | null; treatedArea?: string | null })[],
  /** The property's sizes, with its master `lawnArea` ("Where to treat") when it has one. */
  lawn: number | (LawnSizes & { lawnArea?: string | null }) | null | undefined,
  /** How a service is priced for a size: the regular price, or the customer-measured one (onlinePriceFor). */
  price: (s: PricedService, sqFt: number | null) => number | null = priceFor,
) {
  const sizes: LawnSizes | null = typeof lawn === "number" ? { lawnSqFt: lawn } : lawn ?? null;
  return lines.map((l) => {
    const s = l.serviceTypeId ? services.find((x) => x.id === l.serviceTypeId) : undefined;
    // Only a whole property's sizes can say what "front" or "back" is; a bare number is the whole lawn.
    const lawnArea = (typeof lawn === "number" ? "whole"
      : resolveLawnArea({ propertyPackage: l.lawnArea, package: l.packageLawnArea, service: s?.defaultLawnArea, property: lawn?.lawnArea }).lawnArea) as ServiceLawnArea;
    const unit = l.unitPriceCents ?? (s ? price(s, lineSqFt({ lawnArea }, sizes)) : null);
    return { serviceTypeId: l.serviceTypeId ?? null, description: l.description, quantity: l.quantity, budgetedHours: l.budgetedHours ?? null, unitPriceCents: unit, lawnArea, treatedArea: asTreatedArea(s?.treatedArea) };
  });
}

/** What a package comes to for a lawn (null if any line can't be priced). */
export function packageTotal(lines: { quantity: number; unitPriceCents: number | null }[]) {
  return lines.some((l) => l.unitPriceCents == null) ? null : lines.reduce((s, l) => s + lineAmount({ quantity: l.quantity, unitPriceCents: l.unitPriceCents! }), 0);
}
