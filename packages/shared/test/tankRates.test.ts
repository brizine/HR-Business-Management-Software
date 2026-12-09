import { describe, expect, it } from "vitest";
import { MIX_RATE, TYPED_RATE, defaultTankChoice, tankRate, tankRateChoices } from "../src/tankRates";

// A Celsius-like product: dry ounces, a label range, two saved rates and one saved for the backpack.
const celsius = {
  unit: "ounces dry",
  labelMaxPer1000: 0.113,
  rates: [
    { id: "low", name: "Low", ratePer1000: 0.057, entered: null, methodId: null },
    { id: "high", name: "High", ratePer1000: 0.113, entered: null, methodId: null },
    { id: "bp", name: "Backpack", ratePer1000: 0.085, entered: { amount: 0.085, unit: "oz" as const, per: "1000" as const }, methodId: "backpack" },
  ],
};

describe("choosing the rate a product goes into the tank at", () => {
  it("starts at the mix's rate for a product in a saved mix", () => {
    const r = tankRate(undefined, { ...celsius, mix: { ratePer1000: 0.07, entered: null } });
    expect(r).toMatchObject({ choice: MIX_RATE, ratePer1000: 0.07, over: false });
  });

  it("starts at the rate saved for the spray method picked, else the product's first rate", () => {
    expect(defaultTankChoice({ ...celsius, methodId: "backpack" })).toBe("bp");
    expect(defaultTankChoice({ ...celsius, methodId: "truck" })).toBe("low");
    expect(defaultTankChoice({ rates: [], mix: null })).toBe(TYPED_RATE);
  });

  it("uses any saved rate picked, also for a product in a mix", () => {
    const mixed = { ...celsius, mix: { ratePer1000: 0.07, entered: null } };
    expect(tankRate("high", mixed)).toMatchObject({ choice: "high", ratePer1000: 0.113, over: false });
    expect(tankRate("low", celsius).ratePer1000).toBe(0.057);
  });

  it("works out a typed rate per acre or per 1,000 in another unit of the same kind", () => {
    // 3.75 oz per acre = 0.086 oz per 1,000.
    const perAcre = tankRate(TYPED_RATE, { ...celsius, typed: { amount: 3.75, unit: "oz", per: "acre" } });
    expect(perAcre.choice).toBe(TYPED_RATE);
    expect(perAcre.ratePer1000!).toBeCloseTo(3.75 / 43.56, 6);
    expect(perAcre.entered).toEqual({ amount: 3.75, unit: "oz", per: "acre" });
    // 1 g per 1,000 sq ft of a product measured in dry ounces.
    expect(tankRate(TYPED_RATE, { ...celsius, typed: { amount: 1, unit: "g", per: "1000" } }).ratePer1000!).toBeCloseTo(0.035274, 5);
  });

  it("has no rate until something usable is typed (nothing, zero, or a liquid unit for a dry product)", () => {
    expect(tankRate(TYPED_RATE, celsius).ratePer1000).toBeNull();
    expect(tankRate(TYPED_RATE, { ...celsius, typed: { amount: 0, unit: "oz", per: "1000" } }).ratePer1000).toBeNull();
    expect(tankRate(TYPED_RATE, { ...celsius, typed: { amount: 1, unit: "fl oz", per: "1000" } }).ratePer1000).toBeNull();
  });

  it("says when a rate is over the label's maximum (compared at 3 decimals)", () => {
    expect(tankRate(TYPED_RATE, { ...celsius, typed: { amount: 0.12, unit: "oz", per: "1000" } }).over).toBe(true);
    expect(tankRate(TYPED_RATE, { ...celsius, typed: { amount: 0.1132, unit: "oz", per: "1000" } }).over).toBe(false);
    expect(tankRate("high", celsius).over).toBe(false);
    expect(tankRate(TYPED_RATE, { ...celsius, labelMaxPer1000: null, typed: { amount: 9, unit: "oz", per: "1000" } }).over).toBe(false);
  });

  it("falls back to the default when the choice no longer applies (another mix, a rate removed)", () => {
    expect(tankRate(MIX_RATE, celsius).choice).toBe("low");
    expect(tankRate("gone", { ...celsius, methodId: "backpack" }).choice).toBe("bp");
  });

  it("offers the mix's rate, each saved rate and a typed rate, with the rates spelled out", () => {
    const c = tankRateChoices({ ...celsius, mix: { ratePer1000: 0.07, entered: null } });
    expect(c.map((x) => x.value)).toEqual([MIX_RATE, "low", "high", "bp", TYPED_RATE]);
    expect(c[0].label).toBe("Mix rate · 0.07 oz dry per 1,000");
    expect(c[2].label).toBe("High · 0.113 oz dry per 1,000");
    expect(c.at(-1)!.label).toBe("Type a rate…");
    // Short labels for buttons on a phone; no mix, no mix rate.
    expect(tankRateChoices(celsius, false).map((x) => x.label)).toEqual(["Low", "High", "Backpack", "Type a rate"]);
  });
});
