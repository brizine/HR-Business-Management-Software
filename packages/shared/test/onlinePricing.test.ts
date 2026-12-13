import { describe, expect, it } from "vitest";
import { describeOnlinePricing, onlinePriceFor, priceFor, serviceTypeSchema, type OnlineMatrix } from "../src/billing";

// The rate card from the billing tests: $38 to 3,000 sq ft, then per-1,000 tiers, 500 sq ft bands, nearest $0.50.
const card = {
  pricing: "tiered", priceCents: 0, brackets: [], minimumCents: 3800,
  tiers: [{ fromSqFt: 3000, ratePer1000Cents: 650 }, { fromSqFt: 6000, ratePer1000Cents: 625 }, { fromSqFt: 10000, ratePer1000Cents: 575 }, { fromSqFt: 20000, ratePer1000Cents: 500 }],
  bandSizeSqFt: 500, bandPricePoint: 0.5 as const, roundToCents: 50, maxAutoSqFt: null,
};
// Its own matrix for customer-measured lawns: $45 to 3,000 sq ft, then $7 per 1,000, nearest dollar, up to 20,000.
const own: OnlineMatrix = { minimumCents: 4500, tiers: [{ fromSqFt: 3000, ratePer1000Cents: 700 }], bandSizeSqFt: null, bandPricePoint: 0.5, roundToCents: 100, maxAutoSqFt: 20000 };

describe("customer-measured price (the instant estimate's)", () => {
  it("is the regular price when it's set to the same, or nothing is set", () => {
    for (const sqFt of [3000, 5000, 12000]) {
      expect(onlinePriceFor({ ...card, onlinePricing: "same", onlinePercent: 10 }, sqFt)).toBe(priceFor(card, sqFt));
      expect(onlinePriceFor(card, sqFt)).toBe(priceFor(card, sqFt));
    }
  });

  it("adds or takes off a percent, rounded the way the service rounds", () => {
    expect(priceFor(card, 5000)).toBe(4950);
    // $49.50 + 8% = $53.46, nearest $0.50 = $53.50; − 5% = $47.03, nearest $0.50 = $47.00.
    expect(onlinePriceFor({ ...card, onlinePricing: "percent", onlinePercent: 8 }, 5000)).toBe(5350);
    expect(onlinePriceFor({ ...card, onlinePricing: "percent", onlinePercent: -5 }, 5000)).toBe(4700);
    // $92.50 + 8% = $99.90, nearest $0.50 = $100.00.
    expect(onlinePriceFor({ ...card, onlinePricing: "percent", onlinePercent: 8 }, 12000)).toBe(10000);
    // A per-1,000 price rounds to the cent: $46.75 + 20% = $56.10.
    const per = { pricing: "per_thousand", priceCents: 425, minimumCents: 4000, brackets: [], onlinePricing: "percent", onlinePercent: 20 };
    expect(onlinePriceFor(per, 11000)).toBe(5610);
  });

  it("uses its own rate matrix, with its own largest lawn", () => {
    const s = { ...card, onlinePricing: "own", onlineMatrix: own };
    expect(onlinePriceFor(s, 2500)).toBe(4500);
    expect(onlinePriceFor(s, 5000)).toBe(5900);
    expect(onlinePriceFor(s, 20000)).toBe(16400);
    expect(onlinePriceFor(s, 20001)).toBeNull();
    // Set to its own but with no matrix saved: the regular price.
    expect(onlinePriceFor({ ...card, onlinePricing: "own", onlineMatrix: null }, 5000)).toBe(4950);
  });

  it("leaves a flat price alone, and needs a size like the regular price does", () => {
    const flat = { pricing: "flat", priceCents: 4500, minimumCents: 0, brackets: [], onlinePricing: "percent", onlinePercent: 25 };
    expect(onlinePriceFor(flat, 5000)).toBe(4500);
    expect(onlinePriceFor({ ...card, onlinePricing: "percent", onlinePercent: 8 }, null)).toBeNull();
    expect(onlinePriceFor({ ...card, onlinePricing: "own", onlineMatrix: own }, null)).toBeNull();
  });

  it("is described in a few words for the Price List", () => {
    expect(describeOnlinePricing({ pricing: "tiered", onlinePricing: "same", onlinePercent: 0 })).toBe("Same as regular");
    expect(describeOnlinePricing({ pricing: "tiered", onlinePricing: "percent", onlinePercent: 8 })).toBe("Regular +8%");
    expect(describeOnlinePricing({ pricing: "tiered", onlinePricing: "percent", onlinePercent: -5 })).toBe("Regular −5%");
    expect(describeOnlinePricing({ pricing: "tiered", onlinePricing: "percent", onlinePercent: 0 })).toBe("Same as regular");
    expect(describeOnlinePricing({ pricing: "tiered", onlinePricing: "own" })).toBe("Its own rate matrix");
    expect(describeOnlinePricing({ pricing: "flat", onlinePricing: "own" })).toBe("Same as regular");
  });

  it("checks what's saved, and leaves it as it is when a save doesn't send it", () => {
    const base = { name: "Early Spring", pricing: "tiered", minimumCents: 3800, tiers: card.tiers };
    const plain = serviceTypeSchema.parse(base);
    expect(plain.onlinePricing).toBeUndefined();
    expect(plain.onlinePercent).toBeUndefined();
    expect(plain.onlineMatrix).toBeUndefined();
    expect(serviceTypeSchema.safeParse({ ...base, onlinePricing: "percent", onlinePercent: 8 }).success).toBe(true);
    expect(serviceTypeSchema.safeParse({ ...base, onlinePricing: "percent", onlinePercent: -60 }).success).toBe(false);
    expect(serviceTypeSchema.safeParse({ ...base, onlinePricing: "percent", onlinePercent: 250 }).success).toBe(false);
    const noMatrix = serviceTypeSchema.safeParse({ ...base, onlinePricing: "own", onlineMatrix: null });
    expect(noMatrix.success).toBe(false);
    expect(noMatrix.error?.issues[0]).toMatchObject({ path: ["onlineMatrix"], message: "Fill in its own rate matrix" });
    expect(serviceTypeSchema.safeParse({ ...base, onlinePricing: "own", onlineMatrix: own }).success).toBe(true);
    const backwards = serviceTypeSchema.safeParse({ ...base, onlinePricing: "own", onlineMatrix: { ...own, tiers: [{ fromSqFt: 6000, ratePer1000Cents: 600 }, { fromSqFt: 3000, ratePer1000Cents: 500 }] } });
    expect(backwards.success).toBe(false);
    expect(backwards.error?.issues[0].message).toBe("Each tier must start after the one before");
    expect(serviceTypeSchema.safeParse({ ...base, onlinePricing: "own", onlineMatrix: { ...own, tiers: [] } }).success).toBe(false);
  });
});
