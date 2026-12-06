import { describe, expect, it } from "vitest";
import { NO_CANCEL_EFFECTS, addCancelEffects, cancelEffectsText, cancelSchema } from "../src/customers";
import { roundTiming } from "../src/packages";

describe("what making a customer inactive ends, in words", () => {
  it("says nothing when nothing ends", () => {
    expect(cancelEffectsText(NO_CANCEL_EFFECTS)).toEqual({ ended: [], notes: [] });
  });

  it("lists what goes, with one and many said right", () => {
    const one = cancelEffectsText({ ...NO_CANCEL_EFFECTS, scheduled: 1, waiting: 1, packages: 1, series: 1, levelBilling: 1, autopayOff: true });
    expect(one.ended).toEqual([
      "1 scheduled work order (dated after the effective date)", "1 work order on the waiting list", "1 package", "1 repeating work order (no more are made)",
      "1 level billing plan (no more invoices; it goes to settle up)", "Automatic payments (autopay is turned off)",
    ]);
    const many = cancelEffectsText({ ...NO_CANCEL_EFFECTS, scheduled: 3, waiting: 2, packages: 2 });
    expect(many.ended).toEqual(["3 scheduled work orders (dated after the effective date)", "2 work orders on the waiting list", "2 packages"]);
  });

  it("says what stays: open work orders that are kept, and money that is never refunded automatically", () => {
    const t = cancelEffectsText({ ...NO_CANCEL_EFFECTS, kept: 2, prepaidCents: 12000, creditCents: 500 });
    expect(t.ended).toEqual([]);
    expect(t.notes[0]).toBe("2 open work orders stay: started, dated on or before the effective date, or on an invoice.");
    expect(t.notes[1]).toMatch(/^\$120\.00 prepaid and \$5\.00 credit stay on their account\. Nothing is refunded automatically/);
    expect(cancelEffectsText({ ...NO_CANCEL_EFFECTS, kept: 1, prepaidCents: 12000 }).notes).toEqual([
      "1 open work order stays: started, dated on or before the effective date, or on an invoice.",
      "$120.00 prepaid stays on their account. Nothing is refunded automatically: it's listed under Billing → Payments → Needs attention for you to decide.",
    ]);
  });

  it("adds several up (a bulk change)", () => {
    const a = { ...NO_CANCEL_EFFECTS, scheduled: 2, packages: 1, prepaidCents: 1000 };
    const b = { ...NO_CANCEL_EFFECTS, scheduled: 1, waiting: 4, autopayOff: true, creditCents: 250 };
    expect(addCancelEffects(a, b)).toEqual({ ...NO_CANCEL_EFFECTS, scheduled: 3, waiting: 4, packages: 1, autopayOff: true, prepaidCents: 1000, creditCents: 250 });
  });

  it("always asks for a reason", () => {
    const r = cancelSchema.safeParse({});
    expect(r.success).toBe(false);
    expect(r.success ? [] : r.error.issues.map((i) => i.message)).toContain("Choose a reason");
    expect(cancelSchema.safeParse({ reasonId: "not-an-id" }).success).toBe(false);
  });
});

describe("roughly when a round is", () => {
  it("names the months, never a day", () => {
    expect(roundTiming("2027-02-15", "2027-03-31")).toBe("Feb to Mar");
    expect(roundTiming("2027-04-01", "2027-04-30")).toBe("Apr");
    expect(roundTiming("2027-11-20", "2028-01-10")).toBe("Nov to Jan");
  });

  it("makes do with one date, and says nothing with none", () => {
    expect(roundTiming("2027-05-10", null)).toBe("May");
    expect(roundTiming(null, "2027-06-10")).toBe("Jun");
    expect(roundTiming(null, undefined)).toBeNull();
    expect(roundTiming("soon", "")).toBeNull();
  });
});
