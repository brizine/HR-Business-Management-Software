import { describe, expect, it } from "vitest";
import {
  PREFERRED_PAYMENTS, PREFERRED_PAYMENT_LABELS, allocateOldestFirst, coveredShare, isAutopayPreference, methodKindFor, pickMethod, preferenceFor, prepayDiscountFor,
  takeMethodFor, takePaymentSchema,
} from "../src";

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

  it("the method the box starts on follows the preferred payment, card or ACH", () => {
    expect(takeMethodFor("autopay", { cards: 1, banks: 0, online: true })).toBe("onfile");
    expect(takeMethodFor("card", { cards: 0, banks: 1, online: true })).toBe("newcard");
    expect(takeMethodFor("autopay", { cards: 1, banks: 0, online: false })).toBe("check");
    expect(takeMethodFor("cash", { cards: 1, banks: 1, online: true })).toBe("cash");
    // ACH payers: their bank account; with none saved (one can't be typed in here), Check.
    expect(takeMethodFor("autopay_ach", { cards: 0, banks: 1, online: true })).toBe("onfile");
    expect(takeMethodFor("ach", { cards: 1, banks: 0, online: true })).toBe("check");
    expect(takeMethodFor("online", { cards: 0, banks: 1, online: true })).toBe("onfile");
  });

  it("card and ACH are separate choices, and each pays with its own kind of saved method", () => {
    expect(PREFERRED_PAYMENTS).toEqual(["autopay", "autopay_ach", "card", "ach", "online", "check", "cash", "other"]);
    expect(PREFERRED_PAYMENT_LABELS.autopay).toBe("Autopay credit card");
    expect(PREFERRED_PAYMENT_LABELS.autopay_ach).toBe("Autopay ACH (bank account)");
    expect([isAutopayPreference("autopay"), isAutopayPreference("autopay_ach"), isAutopayPreference("card")]).toEqual([true, true, false]);
    expect([methodKindFor("autopay"), methodKindFor("ach"), methodKindFor("online")]).toEqual(["card", "ach", null]);
    expect([preferenceFor("autopay", "ach"), preferenceFor("ach", "card"), preferenceFor("check", "ach")]).toEqual(["autopay_ach", "card", "check"]);
    const methods = [
      { id: "card1", type: "card", isDefault: true }, { id: "bank1", type: "ach", isDefault: false }, { id: "bank2", type: "ach", isDefault: false },
    ];
    expect(pickMethod(methods, { kind: "ach" })?.id).toBe("bank1");
    expect(pickMethod(methods, { kind: "ach", propertyMethodId: "bank2" })?.id).toBe("bank2");
    // The property's own method is used only when it's the right kind.
    expect(pickMethod(methods, { kind: "card", propertyMethodId: "bank2" })?.id).toBe("card1");
    expect(pickMethod(methods, { kind: null, propertyMethodId: "bank2" })?.id).toBe("bank2");
    expect(pickMethod(methods.slice(1), { kind: "card" })).toBeNull();
  });

  it("checks the box: a new card needs its form, a prepayment needs what it's for, invoices can't add up to more", () => {
    const base = { customerId: "6c2f9a4e-8d1b-4c3a-9e2f-1a2b3c4d5e6f", amountCents: 5000 };
    expect(takePaymentSchema.safeParse({ ...base, method: "newcard" }).success).toBe(false);
    expect(takePaymentSchema.safeParse({ ...base, method: "check", prepayment: {} }).success).toBe(false);
    expect(takePaymentSchema.safeParse({ ...base, method: "cash", allocations: [{ invoiceId: base.customerId, amountCents: 6000 }] }).success).toBe(false);
    expect(takePaymentSchema.safeParse({ ...base, method: "check", reference: "1042" }).success).toBe(true);
  });
});
