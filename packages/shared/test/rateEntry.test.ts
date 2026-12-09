import { describe, expect, it } from "vitest";
import {
  amountInSpray, amountOn, checkApplied, describeRate, entryUnitsFor, fmtStepAmount, fmtStepRate, methodsFor, overLabelMax, per1000From,
  perGallonOf, productSchema, sprayFor, toUseUnit,
} from "../src";

describe("rates typed as the label prints them", () => {
  it("works per acre and per 1,000 sq ft out in the product's unit", () => {
    // 2 pt per acre = 32 fl oz per 43.56 thousand sq ft.
    expect(per1000From({ amount: 2, unit: "pt", per: "acre" }, "ounces liquid")).toBeCloseTo(0.734619, 6);
    expect(per1000From({ amount: 1, unit: "qt", per: "1000" }, "ounces liquid")).toBe(32);
    expect(per1000From({ amount: 1, unit: "gal", per: "1000" }, "pints")).toBe(8);
    expect(per1000From({ amount: 4, unit: "lb", per: "1000" }, "ounces dry")).toBe(64);
    expect(per1000From({ amount: 180, unit: "lb", per: "acre" }, "pounds dry")).toBeCloseTo(4.1322, 4);
    expect(per1000From({ amount: 100, unit: "g", per: "1000" }, "ounces dry")).toBeCloseTo(3.5274, 4);
    // Volume and weight never convert into each other.
    expect(per1000From({ amount: 2, unit: "lb", per: "acre" }, "ounces liquid")).toBeNull();
    expect(toUseUnit(2.5, "gal", "ounces liquid")).toBe(320);
    expect(toUseUnit(50, "lb", "pounds dry")).toBe(50);
  });

  it("offers the product's own unit first, then the others of its kind", () => {
    expect(entryUnitsFor("ounces liquid")).toEqual(["fl oz", "pt", "qt", "gal", "mL"]);
    expect(entryUnitsFor("pounds dry")).toEqual(["lb", "oz", "g"]);
  });

  it("compares with the label max the way rates are shown, to 3 decimals", () => {
    expect(overLabelMax(per1000From({ amount: 4, unit: "pt", per: "acre" }, "ounces liquid")!, 1.469)).toBe(false);
    expect(overLabelMax(1.47, 1.469)).toBe(true);
    expect(overLabelMax(5, null)).toBe(false);
  });

  it("reads a rate back as typed, with what it comes to", () => {
    expect(describeRate({ amountPer1000: 32 / 43.56, entered: { amount: 2, unit: "pt", per: "acre" } }, "ounces liquid")).toBe("2 pt per acre = 0.735 oz liquid per 1,000");
    expect(describeRate({ amountPer1000: 1.1, entered: { amount: 1.1, unit: "fl oz", per: "1000" } }, "ounces liquid")).toBe("1.1 oz liquid per 1,000");
    expect(describeRate({ amountPer1000: 1.1 }, "ounces liquid")).toBe("1.1 oz liquid per 1,000");
  });

  it("the product schema works the numbers out from what was typed", () => {
    const p = productSchema.parse({
      name: "X", useUnit: "ounces liquid", labelMaxEntered: { amount: 4, unit: "pt", per: "acre" }, purchaseSizeEntered: { amount: 2.5, unit: "gal" },
      rates: [{ name: "Standard", entered: { amount: 2, unit: "pt", per: "acre" } }, { name: "Old", amountPer1000: 1 }],
    });
    expect(p.labelMaxPer1000).toBeCloseTo(64 / 43.56, 8);
    expect(p.purchaseUnitSize).toBe(320);
    expect(p.rates.map((r) => r.amountPer1000)).toEqual([32 / 43.56, 1]);
    expect(p.rates[1].entered).toBeNull();
    expect(productSchema.safeParse({ name: "X", useUnit: "ounces liquid", rates: [{ name: "No rate" }] }).success).toBe(false);
  });
});

describe("the tech's chemical step", () => {
  it("rounds amounts to 2 decimals (3 under 1) and rates to 3", () => {
    expect(fmtStepAmount(27.105)).toBe("27.11");
    expect(fmtStepAmount(0.0544)).toBe("0.054");
    expect(fmtStepRate(32 / 43.56)).toBe("0.735");
  });

  it("works the spray out from the amount, and the amount from gallons sprayed", () => {
    const amount = amountOn(1.1, 6500); // 7.15 oz
    expect(sprayFor(amount, 1.1, 2)).toBeCloseTo(13, 9); // 2 gal per 1,000 on 6,500 sq ft
    expect(amountInSpray(15, 1.1, 2)).toBeCloseTo(8.25, 9);
    expect(perGallonOf(1.1, 2)).toBeCloseTo(0.55, 9);
    expect(perGallonOf(1.1, 1)).toBe(1.1); // a 1 gal per 1,000 backpack: the rate per gallon
    expect(sprayFor(amount, 1.1, null)).toBeNull(); // dry
  });

  it("says what a typed amount works out to, and when it's over the label max", () => {
    expect(checkApplied({ ratePer1000: 1.1, amount: 7.15, areaSqFt: 6500, labelMaxPer1000: 1.5 })).toMatchObject({ differs: false, over: false });
    const c = checkApplied({ ratePer1000: 1.1, amount: 20, areaSqFt: 6500, labelMaxPer1000: 1.5 });
    expect(c.actual).toBeCloseTo(3.0769, 4);
    expect(c).toMatchObject({ differs: true, over: true });
    expect(checkApplied({ ratePer1000: 1.6, amount: NaN, areaSqFt: null, labelMaxPer1000: 1.5 }).over).toBe(true);
  });

  it("shows a sprayed product's spray methods first and the rest under Other", () => {
    const methods = [{ id: "a", galPer1000: 2 }, { id: "b", galPer1000: 1.5 }, { id: "c", galPer1000: 1 }, { id: "d", galPer1000: 0.2548 }, { id: "e", galPer1000: null }];
    expect(methodsFor(methods, "spray").main.map((m) => m.id)).toEqual(["a", "b", "c", "d"]);
    expect(methodsFor(methods, "spray").other.map((m) => m.id)).toEqual(["e"]);
    expect(methodsFor(methods, "dry").main.map((m) => m.id)).toEqual(["e"]);
    expect(methodsFor(methods, undefined).main).toHaveLength(5);
  });
});
