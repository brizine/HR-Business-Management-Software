import { z } from "./zodCompat";
import { MIX_UNITS, SQFT_PER_ACRE } from "./sprayMix";

/**
 * Typing a rate the way the label prints it. Labels give rates per acre (the industry's way) or per 1,000 sq ft,
 * in pints, quarts, ounces or pounds; Crewdesk keeps every rate as product per 1,000 sq ft in the product's own
 * unit ("Measured in"), because that's what techs use in the field (a backpack holds a gallon or two). What was
 * typed is kept beside the number so it reads back the same way.
 *
 * Units come in two families that never convert into each other: volume (based on fluid ounces) and weight (based
 * on ounces by weight).
 */
export const ENTRY_UNITS = {
  "fl oz": { family: "volume", base: 1, name: "fl oz" },
  pt: { family: "volume", base: 16, name: "pints" },
  qt: { family: "volume", base: 32, name: "quarts" },
  gal: { family: "volume", base: 128, name: "gallons" },
  mL: { family: "volume", base: 1 / 29.5735295625, name: "mL" },
  oz: { family: "weight", base: 1, name: "oz" },
  lb: { family: "weight", base: 16, name: "lb" },
  g: { family: "weight", base: 1 / 28.349523125, name: "grams" },
} as const;
export type EntryUnit = keyof typeof ENTRY_UNITS;
export const ENTRY_UNIT_LIST = Object.keys(ENTRY_UNITS) as EntryUnit[];
export type UnitFamily = "volume" | "weight";

/** Each "Measured in" unit as its family, its size in the family's base, and the unit it's typed as. */
const USE_UNITS: Record<(typeof MIX_UNITS)[number], { family: UnitFamily; base: number; entry: EntryUnit }> = {
  "ounces liquid": { family: "volume", base: 1, entry: "fl oz" },
  gallons: { family: "volume", base: 128, entry: "gal" },
  quarts: { family: "volume", base: 32, entry: "qt" },
  pints: { family: "volume", base: 16, entry: "pt" },
  milliliters: { family: "volume", base: 1 / 29.5735295625, entry: "mL" },
  "ounces dry": { family: "weight", base: 1, entry: "oz" },
  "pounds dry": { family: "weight", base: 16, entry: "lb" },
  "pounds liquid": { family: "weight", base: 16, entry: "lb" },
  grams: { family: "weight", base: 1 / 28.349523125, entry: "g" },
};
const useUnit = (u: string) => USE_UNITS[u as keyof typeof USE_UNITS] ?? null;

export const RATE_PER = ["1000", "acre"] as const;
export type RatePer = (typeof RATE_PER)[number];
/** 43.56: thousands of square feet in an acre. */
export const THOUSANDS_PER_ACRE = SQFT_PER_ACRE / 1000;

/** A rate as typed: "2 pt per acre", "1.1 fl oz per 1,000 sq ft". */
export const enteredRateSchema = z.object({
  amount: z.number().positive("Enter the rate").max(1_000_000),
  unit: z.enum(ENTRY_UNIT_LIST as [EntryUnit, ...EntryUnit[]]),
  per: z.enum(RATE_PER),
});
export type EnteredRate = z.infer<typeof enteredRateSchema>;
/** An amount as typed: "2.5 gal" (what a jug holds). */
export const enteredAmountSchema = z.object({
  amount: z.number().positive("Enter how much it holds").max(1_000_000),
  unit: z.enum(ENTRY_UNIT_LIST as [EntryUnit, ...EntryUnit[]]),
});
export type EnteredAmount = z.infer<typeof enteredAmountSchema>;

/** The family a "Measured in" unit belongs to (null for one Crewdesk doesn't know). */
export const familyOf = (unit: string): UnitFamily | null => useUnit(unit)?.family ?? ENTRY_UNITS[unit as EntryUnit]?.family ?? null;
/** The units a product measured in `unit` can be typed in, its own first. */
export function entryUnitsFor(unit: string): EntryUnit[] {
  const u = useUnit(unit);
  if (!u) return ENTRY_UNIT_LIST;
  return [u.entry, ...ENTRY_UNIT_LIST.filter((e) => e !== u.entry && ENTRY_UNITS[e].family === u.family)];
}
/** The unit a product measured in `unit` is typed in by default (ounces liquid → fl oz). */
export const entryUnitOf = (unit: string): EntryUnit => useUnit(unit)?.entry ?? "fl oz";

/** An amount typed in one unit, in a product's "Measured in" unit; null when the two can't convert (pints into pounds). */
export function toUseUnit(amount: number, from: EntryUnit, unit: string): number | null {
  const e = ENTRY_UNITS[from], u = useUnit(unit);
  if (!e || !u || e.family !== u.family) return null;
  return (amount * e.base) / u.base;
}
/** A typed rate as product per 1,000 sq ft in the product's unit (per acre ÷ 43.56); null when the units don't convert. */
export function per1000From(r: EnteredRate, unit: string): number | null {
  const v = toUseUnit(r.amount, r.unit, unit);
  return v == null ? null : r.per === "acre" ? v / THOUSANDS_PER_ACRE : v;
}
/** A rate per 1,000 sq ft as the same product per acre (in the same unit). */
export const perAcreOf = (per1000: number) => per1000 * THOUSANDS_PER_ACRE;

const num = (n: number, d = 3) => n.toLocaleString("en-US", { maximumFractionDigits: d });
/** "2 pt per acre", "1.1 fl oz per 1,000 sq ft". */
export const describeEntered = (r: EnteredRate) => `${num(r.amount)} ${r.unit} per ${r.per === "acre" ? "acre" : "1,000 sq ft"}`;

/**
 * Rates are compared the way they're shown, to 3 decimals, so a rate typed per acre isn't refused against a label
 * maximum typed per 1,000 sq ft for a rounding crumb (4 pt per acre is 1.46923… oz; the label says 1.469).
 */
export const round3 = (n: number) => Math.round(n * 1000) / 1000;
export const overLabelMax = (rate: number, max: number | null | undefined) => max != null && round3(rate) > round3(max);

/** Why a typed rate can't be used for a product measured in `unit`, or null when it can. */
export function enteredProblem(r: { unit: EntryUnit }, unit: string): string | null {
  if (toUseUnit(1, r.unit, unit) != null) return null;
  const fam = familyOf(unit);
  return fam ? `This product is measured by ${fam}: enter it in ${entryUnitsFor(unit).join(", ")}` : "Pick what the product is measured in";
}
