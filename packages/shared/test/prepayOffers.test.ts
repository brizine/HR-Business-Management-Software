import { describe, expect, it } from "vitest";
import { defaultPrepayWording, prepayDiscountCents, prepayOfferSchema, prepayRecipientsSchema, prepaySavingsText } from "../src";

describe("prepay offers", () => {
  it("works out the discount, never more than what they chose", () => {
    expect(prepayDiscountCents("percent", 5, 18500)).toBe(925);
    expect(prepayDiscountCents("percent", 7.5, 10001)).toBe(750);
    expect(prepayDiscountCents("amount", 2500, 12000)).toBe(2500);
    expect(prepayDiscountCents("amount", 2500, 1800)).toBe(1800);
    expect(prepayDiscountCents(null, 5, 10000)).toBe(0);
    expect(prepayDiscountCents("percent", 5, 0)).toBe(0);
  });
  it("words the savings", () => {
    expect(prepaySavingsText("percent", 5)).toBe("5%");
    expect(prepaySavingsText("percent", 7.5)).toBe("7.5%");
    expect(prepaySavingsText("amount", 2500)).toBe("$25.00");
    expect(prepaySavingsText(null, null)).toBe("");
  });
  it("starts with wording for the season", () => {
    const w = defaultPrepayWording(2027);
    expect(w.emailSubject).toContain("2027");
    expect(w.textBody).toContain("{{ESTIMATE_PRICES}}");
    expect(w.textBody).toContain("{{PREPAY_SAVINGS}}");
    expect(w.emailBody).toContain("{{ESTIMATE_LINK}}");
  });
  it("checks an offer", () => {
    const base = { name: "2027 Prepay", seasonYear: 2027, templateId: "8a1f3c2e-1111-4a4a-9b9b-000000000001", discountValue: 5, deadline: "2027-01-31", tagName: "PrePay2027", ...defaultPrepayWording(2027) };
    expect(prepayOfferSchema.safeParse(base).success).toBe(true);
    expect(prepayOfferSchema.parse(base)).toMatchObject({ discountKind: "percent", via: ["email"] });
    expect(prepayOfferSchema.safeParse({ ...base, discountValue: 101 }).success).toBe(false);
    expect(prepayOfferSchema.safeParse({ ...base, discountKind: "amount", discountValue: 50000 }).success).toBe(true);
    expect(prepayOfferSchema.safeParse({ ...base, via: [] }).success).toBe(false);
    expect(prepayRecipientsSchema.safeParse({ tagIds: [] }).success).toBe(false);
    expect(prepayRecipientsSchema.safeParse({ tagIds: [], packageId: "8a1f3c2e-1111-4a4a-9b9b-000000000001" }).success).toBe(true);
  });
});
