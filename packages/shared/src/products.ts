import { z } from "./zodCompat";
import { MIX_UNITS } from "./sprayMix";
import { describeEntered, enteredAmountSchema, enteredProblem, enteredRateSchema, overLabelMax, per1000From, round3, toUseUnit, type EnteredRate } from "./rateEntry";

/**
 * Products: the chemicals and fertilizers the company applies, each listed once with what
 * budgeting and chemical records need. (The Spray Mix Calculator stays the techs' tank tool.)
 *
 * Amounts are kept in the product's "use unit" (ounces liquid, pounds dry …). It is bought in a
 * purchase unit (a 2.5 gal jug = 320 ounces liquid) at a cost that changes over time, so:
 *   cost per use unit     = cost per purchase unit ÷ purchase unit size
 *   cost per 1,000 sq ft  = rate amount per 1,000 × cost per use unit
 */

export const PRODUCT_TYPES = ["herbicide", "insecticide", "fungicide", "fertilizer", "growth_regulator", "adjuvant", "soil_amendment", "colorant", "other"] as const;
export type ProductType = (typeof PRODUCT_TYPES)[number];
export const PRODUCT_TYPE_LABELS: Record<ProductType, string> = {
  herbicide: "Herbicide", insecticide: "Insecticide", fungicide: "Fungicide", fertilizer: "Fertilizer", growth_regulator: "Growth regulator",
  adjuvant: "Adjuvant / surfactant", soil_amendment: "Soil amendment", colorant: "Colorant / dye", other: "Other",
};

export const SIGNAL_WORDS = ["none", "caution", "warning", "danger"] as const;
export const SIGNAL_WORD_LABELS: Record<(typeof SIGNAL_WORDS)[number], string> = { none: "None", caution: "Caution", warning: "Warning", danger: "Danger" };

export const APPLICATION_METHODS = ["truck_spray", "backpack", "push_spreader", "ride_on_spreader", "other"] as const;
export type ApplicationMethod = (typeof APPLICATION_METHODS)[number];
export const APPLICATION_METHOD_LABELS: Record<ApplicationMethod, string> = {
  truck_spray: "Spray – truck", backpack: "Spray – backpack", push_spreader: "Spreader – push", ride_on_spreader: "Spreader – ride-on", other: "Other",
};

/**
 * Targets: what a product is for (weeds, pests, diseases), ticked from the company's own list, which it can add to,
 * rename and trim. Each chemical record's target pest is the product's targets, joined. A company starts with these.
 */
export const DEFAULT_PEST_TARGETS = [
  "Broadleaf weeds", "Grassy weeds", "Crabgrass", "Nutsedge", "Annual bluegrass (Poa annua)", "Grubs", "Armyworms", "Chinch bugs",
  "Fire ants", "Fleas and ticks", "Mosquitoes", "Brown patch", "Large patch", "Dollar spot", "Spring dead spot",
] as const;
export const PEST_TARGET_MAX = 60;

/** Old free text ("Broadleaf weeds, crabgrass") as a list: split at commas, semicolons and new lines. */
export const splitTargets = (text: string) => text.split(/[,;\n]+/).map((t) => t.trim()).filter(Boolean);
/** Once each (ignoring capitals), in order. */
export const uniqueTargets = (list: string[]) => list.filter((t, i) => list.findIndex((x) => x.toLowerCase() === t.toLowerCase()) === i);
/** A product's targets as the record's target pest ("Broadleaf weeds, Crabgrass"), or null with none. */
export const targetsText = (list: readonly string[] | null | undefined) => (list?.length ? list.join(", ") : null);

const targetName = z.string().trim().min(1, "Name the target").max(PEST_TARGET_MAX, `Keep a target under ${PEST_TARGET_MAX} characters`);

/** The company's list, in order; `renames` carry a target's new name onto the products that have it. */
export const pestTargetsSchema = z.object({
  targets: z.array(targetName).max(200),
  renames: z.array(z.object({ from: targetName, to: targetName })).max(200).default([]),
}).superRefine((b, ctx) => {
  const seen = new Set<string>();
  b.targets.forEach((t, i) => {
    if (seen.has(t.toLowerCase())) ctx.addIssue({ code: "custom", path: ["targets", i], message: `${t} is on the list twice` });
    seen.add(t.toLowerCase());
  });
});
export type PestTargetsInput = z.infer<typeof pestTargetsSchema>;

const text = (max: number) => z.string().trim().max(max);
const optText = (max: number) => z.string().trim().max(max).nullable().optional().transform((v) => (v ? v : null));
const amount = z.number().nonnegative().max(1_000_000);

export const productRateSchema = z.object({
  /** Kept when editing so links to this rate (services, records) survive. */
  id: z.string().guid().optional(),
  name: text(60).min(1, "Name the rate (e.g. High, Round 1)"),
  /** Product per 1,000 sq ft, in the product's use unit. Worked out from `entered` when that's sent. */
  amountPer1000: amount.optional(),
  /** The rate as typed, per acre or per 1,000 sq ft in any unit of the product's kind ("2 pt per acre"). */
  entered: enteredRateSchema.nullable().optional(),
  method: z.enum(APPLICATION_METHODS).default("truck_spray"),
  /** Spray volume (water + product) per 1,000 sq ft, in gallons; null for dry products. */
  carrierGalPer1000: amount.nullable().default(null),
  /** The method it's usually applied with (its spray volume becomes the carrier); none: any method, same rate. */
  applicationMethodId: z.string().guid().nullable().default(null),
}).refine((r) => !!r.entered || (r.amountPer1000 ?? 0) > 0, { message: "Enter the rate per 1,000 sq ft or per acre", path: ["amountPer1000"] });
export type ProductRateInput = z.infer<typeof productRateSchema>;

export const productSchema = z
  .object({
    /** The complete trade name (chemical records, item 11). */
    name: text(120).min(1, "Name the product"),
    productType: z.enum(PRODUCT_TYPES).default("other"),
    epaRegNo: optText(40),
    restrictedUse: z.boolean().default(false),
    signalWord: z.enum(SIGNAL_WORDS).default("none"),
    /** Re-entry interval, in hours ("until dry" products: 0, with the customer note saying so). */
    reiHours: z.number().nonnegative().max(1000).nullable().default(null),
    /** Weeds, pests or diseases it controls, ticked from the company's list (text is split into one). */
    targets: z.preprocess((v) => (typeof v === "string" ? splitTargets(v) : v ?? []), z.array(targetName).max(40)).transform(uniqueTargets),
    /** The unit rates, costs and amounts used are kept in. */
    useUnit: z.enum(MIX_UNITS),
    /** What it's bought in, e.g. "2.5 gal jug", and how many use units that holds (320). */
    purchaseUnitName: optText(60),
    purchaseUnitSize: amount.refine((n) => n > 0, "Enter how much one purchase unit holds").nullable().default(null),
    /** Label maximum per application, per 1,000 sq ft, in the use unit (worked out from labelMaxEntered when sent). */
    labelMaxPer1000: amount.nullable().default(null),
    /** The label maximum as typed ("4 pt per acre"). */
    labelMaxEntered: enteredRateSchema.nullable().default(null),
    /** What one purchase unit holds, as typed ("2.5 gal"); purchaseUnitSize is worked out from it. */
    purchaseSizeEntered: enteredAmountSchema.nullable().default(null),
    /** In the after-application notice (email, text or printed): watering-in, keep pets off … */
    customerNote: optText(2000),
    /** Record every application of it (state chemical records). */
    trackRecords: z.boolean().default(true),
    /** When the label requires a specific adjuvant or drift agent, its name (it must be on the same application). */
    requiredAdjuvant: optText(120),
    requiredDriftAgent: optText(120),
    active: z.boolean().default(true),
    rates: z.array(productRateSchema).max(20).default([]),
  })
  .superRefine((p, ctx) => {
    const names = new Set<string>();
    const max = p.labelMaxEntered ? per1000From(p.labelMaxEntered, p.useUnit) : p.labelMaxPer1000;
    if (p.labelMaxEntered && max == null) ctx.addIssue({ code: "custom", path: ["labelMaxEntered"], message: `Label max: ${enteredProblem(p.labelMaxEntered, p.useUnit)}` });
    if (p.purchaseSizeEntered && toUseUnit(p.purchaseSizeEntered.amount, p.purchaseSizeEntered.unit, p.useUnit) == null) {
      ctx.addIssue({ code: "custom", path: ["purchaseSizeEntered"], message: `What it holds: ${enteredProblem(p.purchaseSizeEntered, p.useUnit)}` });
    }
    p.rates.forEach((r, i) => {
      const key = r.name.toLowerCase();
      if (names.has(key)) ctx.addIssue({ code: "custom", path: ["rates", i, "name"], message: "Two rates have the same name" });
      names.add(key);
      const rate = r.entered ? per1000From(r.entered, p.useUnit) : r.amountPer1000 ?? null;
      if (r.entered && rate == null) ctx.addIssue({ code: "custom", path: ["rates", i, "entered"], message: `${r.name}: ${enteredProblem(r.entered, p.useUnit)}` });
      else if (rate != null && overLabelMax(rate, max)) ctx.addIssue({ code: "custom", path: ["rates", i, "amountPer1000"], message: `${r.name}: above the label maximum per application` });
    });
  })
  // What was typed per acre or in another unit is kept as typed; the numbers Crewdesk works with come from it.
  .transform((p) => ({
    ...p,
    labelMaxPer1000: p.labelMaxEntered ? per1000From(p.labelMaxEntered, p.useUnit) : p.labelMaxPer1000,
    purchaseUnitSize: p.purchaseSizeEntered ? toUseUnit(p.purchaseSizeEntered.amount, p.purchaseSizeEntered.unit, p.useUnit) : p.purchaseUnitSize,
    rates: p.rates.map((r) => ({ ...r, entered: r.entered ?? null, amountPer1000: (r.entered ? per1000From(r.entered, p.useUnit) : r.amountPer1000) ?? 0 })),
  }));
export type ProductInput = z.infer<typeof productSchema>;

/**
 * A rate as the office reads it: as typed, with what it comes to per 1,000 sq ft when that's different
 * ("2 pt per acre = 0.735 oz liquid per 1,000"), else just "1.1 oz liquid per 1,000".
 */
export function describeRate(r: { amountPer1000: number; entered?: EnteredRate | null }, unit: string) {
  const per1000 = `${formatRateAmount(r.amountPer1000, unit)} per 1,000`;
  const e = r.entered;
  if (!e) return per1000;
  const same = e.per === "1000" && toUseUnit(1, e.unit, unit) === 1;
  return same ? per1000 : `${describeEntered(e).replace("per 1,000 sq ft", "per 1,000")} = ${per1000}`;
}
/** A rate's amount per 1,000 sq ft, shown to 3 decimals the way it's compared. */
export const ratePer1000Text = (n: number) => String(round3(n));

export const productCostSchema = z.object({
  /** What one purchase unit costs, in cents. */
  costPerPurchaseUnitCents: z.number().int().nonnegative().max(100_000_000),
  vendor: optText(120),
  effectiveFrom: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Use YYYY-MM-DD"),
});
export type ProductCostInput = z.infer<typeof productCostSchema>;

/** The cost in force on a day: the latest one that started on or before it. */
export function costOn<C extends { effectiveFrom: string }>(costs: C[], day: string): C | null {
  let best: C | null = null;
  for (const c of costs) if (c.effectiveFrom <= day && (!best || c.effectiveFrom > best.effectiveFrom)) best = c;
  return best;
}

/** Cents per use unit (can have fractions), or null without a cost or a purchase size. */
export function costPerUseUnitCents(costPerPurchaseUnitCents: number | null | undefined, purchaseUnitSize: number | null | undefined) {
  if (costPerPurchaseUnitCents == null || !purchaseUnitSize || purchaseUnitSize <= 0) return null;
  return costPerPurchaseUnitCents / purchaseUnitSize;
}

/** Cents of product per 1,000 sq ft at a rate (can have fractions), or null without a unit cost. */
export function rateCostPer1000Cents(amountPer1000: number, perUseUnitCents: number | null) {
  return perUseUnitCents == null ? null : amountPer1000 * perUseUnitCents;
}

/** "1.17 oz liquid" style: amounts with up to 3 decimals and a short unit. */
export function formatRateAmount(n: number, unit: string) {
  const short = unit.replace(/^ounces/, "oz").replace(/^pounds/, "lb").replace(/^gallons$/, "gal").replace(/^quarts$/, "qt").replace(/^pints$/, "pt").replace(/^grams$/, "g").replace(/^milliliters$/, "mL");
  return `${n.toLocaleString("en-US", { maximumFractionDigits: 3 })} ${short}`;
}

/** A product a service applies, at one of its rates, optionally only between two dates (a seasonal swap). */
export const serviceProductSchema = z
  .object({
    productId: z.string().guid(),
    productRateId: z.string().guid(),
    startDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable().default(null),
    endDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable().default(null),
  })
  .refine((s) => !s.startDate || !s.endDate || s.startDate <= s.endDate, { message: "The end date is before the start date", path: ["endDate"] });
export const serviceProductsSchema = z.object({ products: z.array(serviceProductSchema).max(30) });
export type ServiceProductInput = z.infer<typeof serviceProductSchema>;

/** Whether a service's product applies on a day (no dates = always). */
export const appliesOn = (s: { startDate: string | null; endDate: string | null }, day: string) =>
  (!s.startDate || s.startDate <= day) && (!s.endDate || day <= s.endDate);

/**
 * Budgeted material (product cost) for a line, from the service's products and the lawn, rounded to
 * the cent; null when the service has no products or the lawn has no size. Budgeted hours are not
 * worked out here: they come from the service and the property's own clock history (waiting list).
 */
export function lineMaterialCents(s: { materialPer1000Cents?: number | null }, sqFt: number | null | undefined, quantity = 1) {
  const size = sqFt != null && Number.isFinite(sqFt) && sqFt > 0 ? sqFt : null;
  return size != null && s.materialPer1000Cents != null ? Math.round((s.materialPer1000Cents * size * quantity) / 1000) : null;
}
