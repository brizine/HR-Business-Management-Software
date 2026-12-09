import { describeRate } from "./products";
import { overLabelMax, per1000From, type EnteredRate } from "./rateEntry";

/**
 * The rate each product goes into a tank at, on the Spray Mix Calculator. Many labels give a range (Celsius WG, say),
 * so the person mixing picks for each product: the saved mix's rate, any rate saved on the product (Low, High, a
 * spray method's own), or a rate typed for this tank, per acre or per 1,000 sq ft in any unit of the product's kind.
 * Nothing chosen here is saved; rates are kept in Chemical Tracking.
 */

/** The choice for a product in a saved mix: the mix's own rate. */
export const MIX_RATE = "mix";
/** The choice for a rate typed for this tank. */
export const TYPED_RATE = "typed";

export interface SavedTankRate { id: string; name: string; ratePer1000: number; entered: EnteredRate | null; methodId: string | null }
export interface TankRateSource {
  /** The product's unit ("Measured in"). */
  unit: string;
  /** The rate the saved mix gives it, when it comes from a mix. */
  mix?: { ratePer1000: number; entered: EnteredRate | null } | null;
  /** The rates saved on the product. */
  rates: SavedTankRate[];
  /** What was typed for this tank, if anything. */
  typed?: EnteredRate | null;
  /** The spray method picked: a rate saved for it comes first when nothing is chosen. */
  methodId?: string | null;
  /** The label's maximum per 1,000 sq ft, when known. */
  labelMaxPer1000?: number | null;
}
export interface TankRate {
  /** The choice in effect (MIX_RATE, a saved rate's id, or TYPED_RATE). */
  choice: string;
  /** Per 1,000 sq ft in the product's unit; null while nothing usable is typed. */
  ratePer1000: number | null;
  entered: EnteredRate | null;
  /** Over the label's maximum. */
  over: boolean;
}

/** What a product starts at: the mix's rate, else the rate saved for the spray method, else its first, else typed. */
export function defaultTankChoice(s: Pick<TankRateSource, "mix" | "rates" | "methodId">): string {
  if (s.mix) return MIX_RATE;
  return (s.rates.find((r) => r.methodId != null && r.methodId === s.methodId) ?? s.rates[0])?.id ?? TYPED_RATE;
}

/** The rate a product goes in at, for the choice made (or its default when the choice no longer applies). */
export function tankRate(choice: string | null | undefined, s: TankRateSource): TankRate {
  const ok = choice === TYPED_RATE || (choice === MIX_RATE && !!s.mix) || (!!choice && s.rates.some((r) => r.id === choice));
  const c = ok ? choice! : defaultTankChoice(s);
  const at = (ratePer1000: number | null, entered: EnteredRate | null): TankRate => ({ choice: c, ratePer1000, entered, over: ratePer1000 != null && overLabelMax(ratePer1000, s.labelMaxPer1000) });
  if (c === MIX_RATE && s.mix) return at(s.mix.ratePer1000, s.mix.entered);
  if (c === TYPED_RATE) return s.typed && s.typed.amount > 0 ? at(per1000From(s.typed, s.unit), s.typed) : at(null, null);
  const r = s.rates.find((x) => x.id === c)!;
  return at(r.ratePer1000, r.entered);
}

/** The choices offered for a product, for a drop-down or a row of buttons. `long` adds each rate to its name. */
export function tankRateChoices(s: Pick<TankRateSource, "unit" | "mix" | "rates">, long = true): { value: string; label: string }[] {
  const show = (r: { ratePer1000: number; entered: EnteredRate | null }) => (long ? ` · ${describeRate({ amountPer1000: r.ratePer1000, entered: r.entered }, s.unit)}` : "");
  return [
    ...(s.mix ? [{ value: MIX_RATE, label: `Mix rate${show(s.mix)}` }] : []),
    ...s.rates.map((r) => ({ value: r.id, label: `${r.name}${show(r)}` })),
    { value: TYPED_RATE, label: long ? "Type a rate…" : "Type a rate" },
  ];
}
