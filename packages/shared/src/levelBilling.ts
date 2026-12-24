import { missingOr, z } from "./zodCompat";

/**
 * Level billing: a plan that bills a customer the same amount every month, however many visits happen
 * (Homeworks calls it a Level Billing Agreement). It covers some services from the price list, each priced
 * for the whole term (7 fert rounds for $420), spread over a number of monthly invoices. Work orders linked to
 * it don't invoice those services; anything else on them is invoiced as usual. Crewdesk keeps score of what's
 * been billed against the work done, and settles up the difference when the plan ends or is cancelled.
 */

export const LEVEL_STATUSES = ["active", "paused", "ended", "cancelled"] as const;
export type LevelStatus = (typeof LEVEL_STATUSES)[number];

/** Where a plan stands, for lists and badges (worked out from its status, invoices and dates). */
export const LEVEL_STAGES = ["active", "ending_soon", "billed", "paused", "ended", "cancelled"] as const;
export type LevelStage = (typeof LEVEL_STAGES)[number];
export const LEVEL_STAGE_LABELS: Record<LevelStage, string> = {
  active: "Active",
  ending_soon: "Ending soon",
  billed: "All invoices billed",
  paused: "Paused",
  ended: "Ended",
  cancelled: "Cancelled",
};

/** At most this many monthly invoices (five years). */
export const LEVEL_MAX_INVOICES = 60;
/** A plan whose last invoice is this close (in days) is "ending soon". */
export const LEVEL_ENDING_DAYS = 30;

export const levelNumber = (n: number | null | undefined) => (n ? `LB-${n}` : "LB");

const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Use YYYY-MM-DD");
const blankToNull = (v: unknown) => (typeof v === "string" && v.trim() === "" ? null : v);
const optText = (max: number) => z.preprocess(blankToNull, z.string().trim().max(max).nullable()).optional();

/** A service the plan covers: how many visits it plans, and the price for the whole term. */
export const levelServiceSchema = z.object({
  serviceTypeId: z.string(missingOr({ required: "Pick the service" })).guid({ message: "Pick the service" }),
  description: z.string().trim().min(1, "Name the service").max(200),
  visits: z.coerce.number().int().min(1, "Plan at least 1 visit").max(400, "That's too many visits"),
  totalCents: z.coerce.number().int().min(0, "Prices can't be negative").max(100_000_000),
});
export type LevelService = z.infer<typeof levelServiceSchema>;

const termFields = {
  propertyId: z.preprocess(blankToNull, z.string().guid().nullable()).optional(),
  /** Your own reference code (Homeworks' "Agreement Number"); Crewdesk numbers them LB-1, LB-2… too. */
  reference: optText(60),
  /** What the customer sees on each invoice ("2027 Lawn Program"). */
  name: z.string().trim().min(1, "Name the agreement (it's on the invoices)").max(120),
  services: z.array(levelServiceSchema).min(1, "Add the services it covers").max(20, "Up to 20 services"),
  /** Off the whole term (spread over the invoices like the rest). */
  discountCents: z.coerce.number().int().min(0, "The discount can't be negative").max(100_000_000).default(0),
  /** The first invoice's date; the rest come on the same day of each month after (the 31st means the month's last day). */
  firstBillDate: isoDate,
  invoiceCount: z.coerce.number().int().min(1, "At least 1 invoice").max(LEVEL_MAX_INVOICES, `Up to ${LEVEL_MAX_INVOICES} invoices`),
  /** Make each invoice on its date (else the office makes them with "Make next invoice"). */
  autoCreate: z.boolean().default(true),
  notes: optText(2000),
};

function checkTerms(v: { services?: LevelService[]; discountCents?: number }, ctx: z.RefinementCtx) {
  const seen = new Set<string>();
  (v.services ?? []).forEach((s, i) => {
    if (seen.has(s.serviceTypeId)) ctx.addIssue({ code: "custom", path: ["services", i, "serviceTypeId"], message: "Each service can only be on the agreement once" });
    seen.add(s.serviceTypeId);
  });
  const total = (v.services ?? []).reduce((s, x) => s + x.totalCents, 0);
  if ((v.discountCents ?? 0) > total) ctx.addIssue({ code: "custom", path: ["discountCents"], message: "The discount can't be more than the total" });
}

/** A new plan. From a package or a recurring work order, it's linked to it (and its open work orders) when saved. */
export const levelAgreementSchema = z.object({
  customerId: z.string(missingOr({ required: "Pick the customer" })).guid({ message: "Pick the customer" }),
  ...termFields,
  propertyPackageId: z.string().guid().optional(),
  seriesId: z.string().guid().optional(),
}).superRefine(checkTerms);
export type LevelAgreementInput = z.infer<typeof levelAgreementSchema>;

/** Editing or extending a plan: the same terms (the customer stays). */
export const levelAgreementUpdateSchema = z.object(termFields).superRefine(checkTerms);
export type LevelAgreementUpdate = z.infer<typeof levelAgreementUpdateSchema>;

export const LEVEL_SETTLE_KINDS = ["invoice", "credit", "none"] as const;
export type LevelSettleKind = (typeof LEVEL_SETTLE_KINDS)[number];
export const LEVEL_SETTLE_LABELS: Record<LevelSettleKind, string> = {
  invoice: "Bill the difference (a final invoice)",
  credit: "Give the customer credit",
  none: "Let it go",
};
export const levelSettleSchema = z.object({
  kind: z.enum(LEVEL_SETTLE_KINDS),
  amountCents: z.coerce.number().int().min(0).max(100_000_000).default(0),
  note: optText(500),
}).superRefine((v, ctx) => {
  if (v.kind !== "none" && v.amountCents <= 0) ctx.addIssue({ code: "custom", path: ["amountCents"], message: "Enter the amount" });
});
export type LevelSettleInput = z.infer<typeof levelSettleSchema>;

/** Linking a package on a property, or a recurring work order, to a plan. */
export const levelLinkSchema = z.object({
  propertyPackageId: z.string().guid().optional(),
  seriesId: z.string().guid().optional(),
}).refine((v) => !!v.propertyPackageId !== !!v.seriesId, "Pick a package or a recurring work order");

/* ───────────── Dates ───────────── */

const parts = (ymd: string) => ymd.split("-").map(Number) as [number, number, number];
const iso = (y: number, m: number, d: number) => new Date(Date.UTC(y, m - 1, d)).toISOString().slice(0, 10);

/** The billing date `months` months after `from`'s month, on `day` (a day past the month's end is its last day). */
export function levelBillDate(from: string, months: number, day: number) {
  const [y, m] = parts(from);
  const first = new Date(Date.UTC(y, m - 1 + months, 1));
  const yy = first.getUTCFullYear(), mm = first.getUTCMonth() + 1;
  const last = new Date(Date.UTC(yy, mm, 0)).getUTCDate();
  return iso(yy, mm, Math.min(Math.max(day, 1), last));
}
export const levelDay = (date: string) => parts(date)[2];

/** The invoice dates: the first, then the same day of each month after. */
export function levelSchedule(firstBillDate: string, count: number) {
  const day = levelDay(firstBillDate);
  return Array.from({ length: Math.max(0, count) }, (_, i) => levelBillDate(firstBillDate, i, day));
}

/** The first billing day on or after `today`, keeping the plan's day of the month. */
export function levelNextOnOrAfter(date: string, today: string, day: number) {
  let d = date;
  for (let i = 0; d < today && i < 1200; i++) d = levelBillDate(d, 1, day);
  return d;
}

/* ───────────── Amounts ───────────── */

export interface LevelTerms {
  services: { serviceTypeId: string; visits: number; totalCents: number }[];
  discountCents: number;
  invoiceCount: number;
}
/** What's been billed so far (on invoices that aren't void): each service's lines, the discount, and how many invoices. */
export interface LevelBilled { byService: Record<string, number>; discountCents: number; count: number }
export const NOTHING_BILLED: LevelBilled = { byService: {}, discountCents: 0, count: 0 };

export const levelGrossCents = (t: Pick<LevelTerms, "services">) => t.services.reduce((s, x) => s + x.totalCents, 0);
/** The whole term's price, after the discount (before any sales tax). */
export const levelNetCents = (t: Pick<LevelTerms, "services" | "discountCents">) => levelGrossCents(t) - t.discountCents;

/** The discount split over the services by their prices (the pennies left over go on the last one that has a price). */
export function levelDiscountShares(t: Pick<LevelTerms, "services" | "discountCents">) {
  const gross = levelGrossCents(t);
  const shares = t.services.map(() => 0);
  if (!gross || !t.discountCents) return shares;
  let given = 0;
  const lastPriced = t.services.reduce((k, s, i) => (s.totalCents > 0 ? i : k), -1);
  t.services.forEach((s, i) => {
    if (i === lastPriced) return;
    shares[i] = Math.floor((t.discountCents * s.totalCents) / gross);
    given += shares[i];
  });
  if (lastPriced >= 0) shares[lastPriced] = t.discountCents - given;
  return shares;
}

/**
 * The next invoice: each service's share of what's left of its price, and the discount's share, spread evenly over
 * the invoices left (the last one takes whatever is left, so the pennies come out even). Worked out from what was
 * really billed, so an invoice changed or voided by hand evens out over the rest.
 */
export function nextLevelInvoice(t: LevelTerms, billed: LevelBilled) {
  const left = t.invoiceCount - billed.count;
  if (left <= 0) return null;
  const share = (rest: number) => Math.max(0, left === 1 ? rest : Math.floor(rest / left));
  const lines = t.services.map((s) => ({ serviceTypeId: s.serviceTypeId, cents: share(s.totalCents - (billed.byService[s.serviceTypeId] ?? 0)) }));
  const linesCents = lines.reduce((s, l) => s + l.cents, 0);
  const discountCents = Math.min(linesCents, share(t.discountCents - billed.discountCents));
  return { index: billed.count + 1, lines, discountCents, netCents: linesCents - discountCents };
}

/** Each invoice's amount (after the discount, before tax) from here on, if every one is billed as planned. */
export function levelInvoicePlan(t: LevelTerms, billed: LevelBilled = NOTHING_BILLED) {
  const out: number[] = [];
  let b: LevelBilled = { byService: { ...billed.byService }, discountCents: billed.discountCents, count: billed.count };
  for (let i = 0; i < LEVEL_MAX_INVOICES + 1; i++) {
    const next = nextLevelInvoice(t, b);
    if (!next) break;
    out.push(next.netCents);
    const byService = { ...b.byService };
    for (const l of next.lines) byService[l.serviceTypeId] = (byService[l.serviceTypeId] ?? 0) + l.cents;
    b = { byService, discountCents: b.discountCents + next.discountCents, count: b.count + 1 };
  }
  return out;
}

/** "Each Invoice" and "Total of All Invoices" for a new plan (the last can differ by a few pennies). */
export function levelPreview(t: LevelTerms) {
  const plan = levelInvoicePlan(t);
  return { eachCents: plan[0] ?? 0, lastCents: plan[plan.length - 1] ?? 0, totalCents: levelNetCents(t), invoices: plan.length };
}

/**
 * The value of the covered work done so far, at the plan's prices: each planned visit of a service is worth its
 * share of the service's price (after its share of the discount). Visits past the planned number are included in
 * the price (they add nothing), so once every planned visit is done the work is worth the whole term.
 */
export function levelWorkValue(t: Pick<LevelTerms, "services" | "discountCents">, done: Record<string, number>) {
  const shares = levelDiscountShares(t);
  const byService = t.services.map((s, i) => {
    const count = done[s.serviceTypeId] ?? 0;
    const net = s.totalCents - shares[i];
    return { serviceTypeId: s.serviceTypeId, planned: s.visits, done: count, extra: Math.max(0, count - s.visits), valueCents: Math.round((net * Math.min(count, s.visits)) / s.visits) };
  });
  return { byService, totalCents: byService.reduce((s, x) => s + x.valueCents, 0) };
}

/**
 * Billed against work done: ahead (billed for work not done yet) or behind (more work done than billed so far).
 * On a plan this swings during the year by design; only the office sees it.
 */
export function levelStanding(billedCents: number, workCents: number) {
  const diffCents = billedCents - workCents;
  return { diffCents, state: diffCents > 0 ? ("ahead" as const) : diffCents < 0 ? ("behind" as const) : ("even" as const) };
}
export function levelStandingText(diffCents: number, money: (c: number) => string) {
  if (diffCents > 0) return `Customer is ${money(diffCents)} ahead`;
  if (diffCents < 0) return `Customer is ${money(-diffCents)} behind`;
  return "Even";
}

/** What settling up suggests: credit what was billed for work not done, or bill the work done beyond what was billed. */
export function levelSettleSuggestion(diffCents: number): { kind: LevelSettleKind; amountCents: number } {
  if (diffCents > 0) return { kind: "credit", amountCents: diffCents };
  if (diffCents < 0) return { kind: "invoice", amountCents: -diffCents };
  return { kind: "none", amountCents: 0 };
}
