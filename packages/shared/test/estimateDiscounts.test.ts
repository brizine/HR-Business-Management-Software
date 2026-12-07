import { describe, expect, it } from "vitest";
import { bundleCount, bundleDiscountLabel, customFieldTags, estimateDiscountLabel, estimateDiscountOf, estimatePrices, estimateTotals, tagNeeds, unknownTagsWith } from "../src";

const A = "11111111-1111-4111-8111-111111111111", B = "22222222-2222-4222-8222-222222222222", C = "33333333-3333-4333-8333-333333333333";
const P = "44444444-4444-4444-8444-444444444444";
const line = (serviceTypeId: string | null, cents: number, more: Record<string, unknown> = {}) => ({ serviceTypeId, description: "A line", quantity: 1, unitPriceCents: cents, ...more });

describe("an estimate's discounts", () => {
  it("a number is still a percent, as before", () => {
    expect(estimateTotals([line(A, 10000)], 10)).toMatchObject({ subtotalCents: 10000, discountCents: 1000, ownDiscountCents: 1000, bundleCents: 0, bundle: null, totalCents: 9000 });
    expect(estimateTotals([line(A, 10000)], 0)).toMatchObject({ discountCents: 0, totalCents: 10000 });
  });

  it("a dollar amount comes off the subtotal, never more than the subtotal", () => {
    expect(estimateTotals([line(A, 10000)], { amountCents: 2500 })).toMatchObject({ discountCents: 2500, totalCents: 7500 });
    expect(estimateTotals([line(A, 10000)], { amountCents: 99900 })).toMatchObject({ discountCents: 10000, totalCents: 0 });
    expect(estimateTotals([line(A, 10000)], { amountCents: -5 })).toMatchObject({ discountCents: 0 });
    // A percent wins when both are somehow there (the form and the server only ever keep one).
    expect(estimateTotals([line(A, 10000)], { percent: 10, amountCents: 2500 })).toMatchObject({ discountCents: 1000 });
  });

  it("counts services for the bundle: a package once, each other service once, a line with no service by its words", () => {
    expect(bundleCount([line(A, 1), line(A, 1), line(B, 1)])).toBe(2);
    expect(bundleCount([line(A, 1, { packageId: P, packageRoundId: A }), line(B, 1, { packageId: P, packageRoundId: B }), line(C, 1)])).toBe(2);
    expect(bundleCount([line(null, 1, { description: "Haul away" }), line(null, 1, { description: "haul away " }), line(null, 1, { description: "Edging" })])).toBe(2);
    expect(bundleCount([])).toBe(0);
  });

  it("the bundle discount comes on with enough services ticked, and says how many more are needed until then", () => {
    const bundle = { minServices: 3, percent: 10 };
    const lines = [line(A, 10000), line(B, 5000), line(C, 5000, { optional: true, selected: false })];
    expect(estimateTotals(lines, { bundle })).toMatchObject({ subtotalCents: 15000, bundleCents: 0, discountCents: 0, bundle: { services: 2, applies: false, more: 1 } });
    expect(estimateTotals(lines.map((l) => ({ ...l, selected: true })), { bundle })).toMatchObject({ subtotalCents: 20000, bundleCents: 2000, discountCents: 2000, totalCents: 18000, bundle: { services: 3, applies: true, more: 0 } });
    // With the estimate's own discount: each is worked out on the subtotal, and together they stop at the subtotal.
    expect(estimateTotals(lines.map((l) => ({ ...l, selected: true })), { percent: 5, bundle })).toMatchObject({ ownDiscountCents: 1000, bundleCents: 2000, discountCents: 3000 });
    expect(estimateTotals(lines.map((l) => ({ ...l, selected: true })), { amountCents: 19500, bundle })).toMatchObject({ ownDiscountCents: 19500, bundleCents: 500, discountCents: 20000, totalCents: 0 });
    // No rule: nothing about a bundle at all.
    expect(estimateTotals(lines, { bundle: null }).bundle).toBeNull();
  });

  it("reads the discounts off a saved estimate, and names them", () => {
    expect(estimateDiscountOf({ discountPercent: 5, discountAmountCents: 0, bundleMin: 3, bundlePercent: 10 })).toEqual({ percent: 5, amountCents: 0, bundle: { minServices: 3, percent: 10 } });
    expect(estimateDiscountOf({ discountPercent: 0, bundleMin: null, bundlePercent: null })).toEqual({ percent: 0, amountCents: 0, bundle: null });
    expect(estimateDiscountLabel({ percent: 7.5 })).toBe("Discount (7.5%)");
    expect(estimateDiscountLabel({ amountCents: 2500 })).toBe("Discount");
    expect(bundleDiscountLabel({ minServices: 3, percent: 10 })).toBe("Bundle discount (10%, 3 or more services)");
    expect(estimatePrices([{ description: "Fertilizer", quantity: 1, unitPriceCents: 6500 }], { amountCents: 2500, bundle: { minServices: 2, percent: 10 } })).toBe("Fertilizer $65.00; $25.00 off; 10% more off with 2 or more services");
    expect(estimatePrices([{ description: "Fertilizer", quantity: 1, unitPriceCents: 6500 }], 10)).toBe("Fertilizer $65.00; 10% off");
    expect(estimatePrices([{ description: "Fertilizer", quantity: 1, unitPriceCents: 6500 }])).toBe("Fertilizer $65.00");
  });
});

describe("a company's own fields as merge tags", () => {
  const f = (id: string, appliesTo: string, name: string, more: Record<string, unknown> = {}) => ({ id, appliesTo, name, type: "text", ...more });
  it("names each after its field, by the kind of record it's on", () => {
    const tags = customFieldTags([f(A, "customer", "Gate color"), f(B, "property", "Dog's  name!"), f(C, "workorder", "Truck"), f(P, "invoice", "Job #", { type: "integer" })]);
    expect(tags.map((t) => [t.tag, t.needs ?? null])).toEqual([["CUSTOMER_FIELD_GATE_COLOR", null], ["PROPERTY_FIELD_DOG_S_NAME", null], ["WORK_ORDER_FIELD_TRUCK", "visit"], ["INVOICE_FIELD_JOB", "invoice"]]);
    expect(tags[3]).toMatchObject({ label: "Job # (invoice)", example: "4,200", group: "Your fields" });
    // Each also answers to a name that never changes, in case another field later gets the same one.
    expect(tags[0].names).toEqual(["CUSTOMER_FIELD_GATE_COLOR", "CUSTOMER_FIELD_GATE_COLOR_1111"]);
    expect(tagNeeds("{{WORK_ORDER_FIELD_TRUCK}} {{INVOICE_FIELD_JOB}} {{CUSTOMER_FIELD_GATE_COLOR}}").sort()).toEqual(["invoice", "visit"]);
    expect(unknownTagsWith(tags, "{{CUSTOMER_FIELD_GATE_COLOR}} {{CUSTOMER_FIELD_GATE_COLOR_1111}} {{CUSTOMER_FIELD_GARAGE}} {{CUSTOMER_NAME}}")).toEqual(["CUSTOMER_FIELD_GARAGE"]);
  });
  it("leaves out to-dos, equipment and Crewdesk's private property fields; keeps the lawn sizes; skips a name with no letters", () => {
    const tags = customFieldTags([
      f(A, "todo", "Priority"), f(B, "asset", "Tank"), f(C, "property", "Gate Code", { builtin: "gateCode" }), f(P, "property", "Total ft", { builtin: "lawnSqFt", type: "decimal" }),
      f("55555555-5555-4555-8555-555555555555", "customer", "—"),
    ]);
    expect(tags.map((t) => t.tag)).toEqual(["PROPERTY_FIELD_TOTAL_FT"]);
  });
  it("two fields that come to the same tag each get their own ending", () => {
    const tags = customFieldTags([f(A, "customer", "Gate color"), f(B, "customer", "Gate-Color"), f(C, "property", "Gate color")]);
    expect(tags.map((t) => t.tag)).toEqual(["CUSTOMER_FIELD_GATE_COLOR_1111", "CUSTOMER_FIELD_GATE_COLOR_2222", "PROPERTY_FIELD_GATE_COLOR"]);
    expect(tags[0].names).toEqual(["CUSTOMER_FIELD_GATE_COLOR_1111"]);
  });
});
