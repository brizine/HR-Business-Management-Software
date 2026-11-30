import { describe, expect, it } from "vitest";
import { allocateOldestFirst, coveredShare, prepayDiscountFor, takeMethodFor, takePaymentSchema } from "../src";

describe("taking payments", () => {
  it("fills open invoices oldest first (the one it was opened from first); the rest is left over", () => {
    const inv = [{ id: "a", balanceCents: 5000 }, { id: "b", balanceCents: 3000 }, { id: "c", balanceCents: 2000 }];
    expect(allocateOldestFirst(6000, inv)).toEqual({ allocations: [{ invoiceId: "a", amountCents: 5000 }, { invoiceId: "b", amountCents: 1000 }], leftCents: 0 });
    expect(allocateOldestFirst(6000, inv, "c")).toEqual({ allocations: [{ invoiceId: "c", amountCents: 2000 }, { invoiceId: "a", amountCents: 4000 }], leftCents: 0 });
    expect(allocateOldestFirst(12000, inv).leftCents).toBe(2000);
  });

  it("a prepay discount: a percent of what's ticked, or dollars", () => {
    expect(prepayDiscountFor("percent", 5, 18800)).toBe(940);
    expect(prepayDiscountFor("amount", 12.5, 18800)).toBe(1250);
    expect(prepayDiscountFor("none", 5, 18800)).toBe(0);
  });

  it("a prepayment for some services pays only their share of an invoice (tax and discounts spread the same way)", () => {
    const inv = { totalCents: 10800, lines: [{ serviceTypeId: "fert", amountCents: 6000 }, { serviceTypeId: "grub", amountCents: 4000 }] };
    expect(coveredShare(inv, ["grub"])).toBe(4320);
    expect(coveredShare(inv, [])).toBe(10800);
    expect(coveredShare(inv, ["aeration"])).toBe(0);
  });

  it("the method the box starts on follows the preferred payment", () => {
    expect(takeMethodFor("autopay", { hasCard: true, online: true })).toBe("onfile");
    expect(takeMethodFor("card", { hasCard: false, online: true })).toBe("newcard");
    expect(takeMethodFor("autopay", { hasCard: true, online: false })).toBe("check");
    expect(takeMethodFor("cash", { hasCard: true, online: true })).toBe("cash");
  });

  it("checks the box: a new card needs its form, a prepayment needs what it's for, invoices can't add up to more", () => {
    const base = { customerId: "6c2f9a4e-8d1b-4c3a-9e2f-1a2b3c4d5e6f", amountCents: 5000 };
    expect(takePaymentSchema.safeParse({ ...base, method: "newcard" }).success).toBe(false);
    expect(takePaymentSchema.safeParse({ ...base, method: "check", prepayment: {} }).success).toBe(false);
    expect(takePaymentSchema.safeParse({ ...base, method: "cash", allocations: [{ invoiceId: base.customerId, amountCents: 6000 }] }).success).toBe(false);
    expect(takePaymentSchema.safeParse({ ...base, method: "check", reference: "1042" }).success).toBe(true);
  });
});
