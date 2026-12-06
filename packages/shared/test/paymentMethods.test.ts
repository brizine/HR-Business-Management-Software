import { describe, expect, it } from "vitest";
import { cardExpired, cardExpiry, methodCounts, noCardReason, paymentMethodLabel } from "../src/paymentMethods";

describe("saved payment methods", () => {
  it("labels cards and bank accounts", () => {
    expect(paymentMethodLabel({ type: "card", brand: "visa", last4: "4242" })).toBe("Visa ·· 4242");
    expect(paymentMethodLabel({ type: "card", brand: "cartes_bancaires", last4: "1111" })).toBe("Cartes_bancaires ·· 1111");
    expect(paymentMethodLabel({ type: "ach", bankName: "Arvest Bank", accountType: "checking", last4: "6789" })).toBe("Arvest Bank checking ·· 6789");
    expect(paymentMethodLabel({ type: "ach", last4: "1" })).toBe("Bank account ·· 1");
  });
  it("expiry, and expired only after the month ends", () => {
    expect(cardExpiry({ type: "card", expMonth: 4, expYear: 2028 })).toBe("04/28");
    expect(cardExpiry({ type: "ach" })).toBe("");
    expect(cardExpired({ type: "card", expMonth: 11, expYear: 2026 }, "2026-11-30")).toBe(false);
    expect(cardExpired({ type: "card", expMonth: 10, expYear: 2026 }, "2026-11-01")).toBe(true);
    expect(cardExpired({ type: "card", expMonth: 1, expYear: 2027 }, "2026-12-31")).toBe(false);
    expect(cardExpired({ type: "ach" }, "2030-01-01")).toBe(false);
  });

  it("says whether a property has a card on file that counts, and why not", () => {
    const today = "2026-12-06";
    const visa = { id: "visa", type: "card", brand: "visa", last4: "4242", expMonth: 4, expYear: 2029 };
    const old = { id: "old", type: "card", brand: "visa", last4: "1881", expMonth: 10, expYear: 2026 };
    const bounced = { id: "bank", type: "ach", bankName: "Arvest Bank", last4: "6789", lastFailedAt: "2026-12-01T10:00:00Z" };
    expect(methodCounts(visa, today)).toBe(true);
    expect(methodCounts(old, today)).toBe(false);
    expect(methodCounts(bounced, today)).toBe(false);
    // A card good through this month still counts.
    expect(methodCounts({ ...old, expMonth: 12 }, today)).toBe(true);

    // No property, or one with nothing of its own: any of the customer's that counts.
    expect(noCardReason([visa, old], null, today)).toBeNull();
    expect(noCardReason([old, visa], { paymentMethodId: null, billingEmail: "" }, today)).toBeNull();
    expect(noCardReason([], {}, today)).toBe("none");
    expect(noCardReason([old], {}, today)).toBe("expired");
    expect(noCardReason([bounced], {}, today)).toBe("failed");
    expect(noCardReason([old, bounced], {}, today)).toBe("failed");

    // A property that pays with its own: that one, whatever else the customer has.
    expect(noCardReason([visa, old], { paymentMethodId: "visa" }, today)).toBeNull();
    expect(noCardReason([visa, old], { paymentMethodId: "old" }, today)).toBe("own_expired");
    expect(noCardReason([visa, bounced], { paymentMethodId: "bank" }, today)).toBe("own_failed");
    expect(noCardReason([visa], { paymentMethodId: "gone" }, today)).toBe("own_missing");

    // Its invoices go to someone else: the customer's card doesn't cover it; its own does.
    expect(noCardReason([visa], { billingEmail: "tenant@example.com" }, today)).toBe("billed_elsewhere");
    expect(noCardReason([visa], { billingEmail: "tenant@example.com", paymentMethodId: "visa" }, today)).toBeNull();
  });
});
