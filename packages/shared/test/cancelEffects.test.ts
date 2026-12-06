import { describe, expect, it } from "vitest";
import { NO_CANCEL_EFFECTS, addCancelEffects, cancelEffectsText, cancelSchema } from "../src/customers";
import { roundTiming } from "../src/packages";
import { bringBackResultText, bringBackSchema, priceChangeText } from "../src/bringBack";
import { VISIT_STATUSES, VISIT_STATUS_LABELS } from "../src/visits";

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

  it("says the work orders that end are kept as Cancelled", () => {
    expect(cancelEffectsText({ ...NO_CANCEL_EFFECTS, scheduled: 2, waiting: 1 }).notes).toEqual(["The work orders that end are kept as Cancelled, with their prices and notes, to bring back if they sign up again."]);
    expect(cancelEffectsText({ ...NO_CANCEL_EFFECTS, waiting: 1 }).notes).toEqual(["The work order that ends is kept as Cancelled, with its prices and notes, to bring back if they sign up again."]);
    // Nothing ended, nothing kept.
    expect(cancelEffectsText({ ...NO_CANCEL_EFFECTS, packages: 1 }).notes).toEqual([]);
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

describe("bringing back what was cancelled", () => {
  const id = "3f2c1a9e-6b7d-4e8f-9a0b-1c2d3e4f5a6b";

  it("Cancelled is a work order status of its own", () => {
    expect(VISIT_STATUSES).toContain("cancelled");
    expect(VISIT_STATUS_LABELS.cancelled).toBe("Cancelled");
  });

  it("asks for something to be ticked, and starts each on the price it had", () => {
    const none = bringBackSchema.safeParse({});
    expect(none.success ? [] : none.error.issues.map((i) => i.message)).toEqual(["Tick what to bring back"]);
    const one = bringBackSchema.parse({ workOrders: [{ id }], packages: [{ id, prices: "current" }] });
    expect(one).toEqual({ packages: [{ id, prices: "current" }], workOrders: [{ id, prices: "old" }], series: [] });
    expect(bringBackSchema.safeParse({ workOrders: [{ id, prices: "cheapest" }] }).success).toBe(false);
    expect(bringBackSchema.safeParse({ workOrders: [{ id: "WO-12" }] }).success).toBe(false);
  });

  it("shows the old price beside today's only when they differ", () => {
    expect(priceChangeText(4500, 4800)).toBe("was $45.00, now $48.00");
    expect(priceChangeText(4800, 4500)).toBe("was $48.00, now $45.00");
    expect(priceChangeText(4500, 4500)).toBeNull();
  });

  it("says what came back in a sentence", () => {
    const none = { packages: 0, rounds: 0, workOrders: 0, series: 0, seriesVisits: 0, properties: 0 };
    expect(bringBackResultText(none)).toBe("Nothing was brought back.");
    expect(bringBackResultText({ ...none, workOrders: 1 })).toBe("Brought back 1 work order on the waiting list.");
    expect(bringBackResultText({ ...none, packages: 2, rounds: 7, workOrders: 3 })).toBe("Brought back 2 packages (7 rounds on the waiting list) and 3 work orders on the waiting list.");
    expect(bringBackResultText({ ...none, packages: 1, rounds: 1, series: 1, seriesVisits: 12, workOrders: 1, properties: 2 }))
      .toBe("Brought back 1 package (1 round on the waiting list), 1 work order on the waiting list and 1 repeating work order (12 work orders scheduled). 2 properties made active again.");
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
