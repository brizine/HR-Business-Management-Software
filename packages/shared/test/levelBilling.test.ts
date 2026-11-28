import { describe, expect, it } from "vitest";
import {
  levelAgreementSchema, levelBillDate, levelDiscountShares, levelInvoicePlan, levelNextOnOrAfter, levelPreview, levelSchedule, levelSettleSuggestion, levelStanding,
  levelStandingText, levelWorkValue, nextLevelInvoice,
} from "../src/levelBilling";

const FERT = "11111111-1111-4111-8111-111111111111";
const GRUB = "22222222-2222-4222-8222-222222222222";
const fert = { serviceTypeId: FERT, visits: 7, totalCents: 42000 };

describe("level billing", () => {
  it("bills on the same day each month; the 31st is the last day of shorter months", () => {
    expect(levelSchedule("2027-01-31", 4)).toEqual(["2027-01-31", "2027-02-28", "2027-03-31", "2027-04-30"]);
    expect(levelSchedule("2027-11-01", 3)).toEqual(["2027-11-01", "2027-12-01", "2028-01-01"]);
    expect(levelBillDate("2027-03-31", -1, 31)).toBe("2027-02-28");
    expect(levelNextOnOrAfter("2027-01-15", "2027-04-02", 15)).toBe("2027-04-15");
  });

  it("spreads the price evenly; the last invoice takes the pennies", () => {
    const t = { services: [{ serviceTypeId: FERT, visits: 7, totalCents: 10000 }], discountCents: 0, invoiceCount: 3 };
    expect(levelInvoicePlan(t)).toEqual([3333, 3333, 3334]);
    expect(levelPreview({ services: [fert], discountCents: 0, invoiceCount: 12 })).toEqual({ eachCents: 3500, lastCents: 3500, totalCents: 42000, invoices: 12 });
  });

  it("takes the discount off each invoice, split over the services by price", () => {
    const t = { services: [fert, { serviceTypeId: GRUB, visits: 1, totalCents: 6000 }], discountCents: 4800, invoiceCount: 12 };
    expect(levelDiscountShares(t)).toEqual([4200, 600]);
    const first = nextLevelInvoice(t, { byService: {}, discountCents: 0, count: 0 })!;
    expect(first).toMatchObject({ index: 1, lines: [{ serviceTypeId: FERT, cents: 3500 }, { serviceTypeId: GRUB, cents: 500 }], discountCents: 400, netCents: 3600 });
    expect(levelInvoicePlan(t).reduce((s, x) => s + x, 0)).toBe(48000 - 4800);
  });

  it("evens out an invoice changed by hand over the ones left", () => {
    const t = { services: [fert], discountCents: 0, invoiceCount: 12 };
    // The first was billed at $50 instead of $35: the other 11 share the $370 left.
    const next = nextLevelInvoice(t, { byService: { [FERT]: 5000 }, discountCents: 0, count: 1 })!;
    expect(next.index).toBe(2);
    expect(next.netCents).toBe(Math.floor(37000 / 11));
    expect(nextLevelInvoice(t, { byService: { [FERT]: 42000 }, discountCents: 0, count: 12 })).toBeNull();
  });

  it("values the work done at the agreement's prices, extra visits included in the price", () => {
    const t = { services: [fert], discountCents: 0 };
    expect(levelWorkValue(t, { [FERT]: 3 }).totalCents).toBe(18000);
    expect(levelWorkValue(t, { [FERT]: 9 }).byService[0]).toMatchObject({ done: 9, extra: 2, valueCents: 42000 });
  });

  it("swings ahead and behind during the year, and settles up the difference", () => {
    // $420 over 12 months, 7 rounds at $60: February, May, October, December.
    expect(levelStanding(7000, 0)).toEqual({ diffCents: 7000, state: "ahead" });
    expect(levelStanding(17500, 18000)).toEqual({ diffCents: -500, state: "behind" });
    expect(levelStanding(42000, 42000).state).toBe("even");
    const money = (c: number) => `$${(c / 100).toFixed(2)}`;
    expect(levelStandingText(-7000, money)).toBe("Customer is $70.00 behind");
    expect(levelSettleSuggestion(7000)).toEqual({ kind: "credit", amountCents: 7000 });
    expect(levelSettleSuggestion(-7000)).toEqual({ kind: "invoice", amountCents: 7000 });
    expect(levelSettleSuggestion(0)).toEqual({ kind: "none", amountCents: 0 });
  });

  it("checks a new agreement", () => {
    const ok = { customerId: FERT, name: "2027 Lawn Program", services: [{ ...fert, description: "Fertilization" }], firstBillDate: "2027-01-01", invoiceCount: 12 };
    expect(levelAgreementSchema.safeParse(ok).success).toBe(true);
    const twice = levelAgreementSchema.safeParse({ ...ok, services: [ok.services[0], ok.services[0]] });
    expect(twice.success ? "" : twice.error.issues[0].message).toBe("Each service can only be on the agreement once");
    const big = levelAgreementSchema.safeParse({ ...ok, discountCents: 50000 });
    expect(big.success ? "" : big.error.issues[0].message).toBe("The discount can't be more than the total");
    expect(levelAgreementSchema.safeParse({ ...ok, invoiceCount: 61 }).success).toBe(false);
    expect(levelAgreementSchema.safeParse({ ...ok, services: [] }).success).toBe(false);
  });
});
