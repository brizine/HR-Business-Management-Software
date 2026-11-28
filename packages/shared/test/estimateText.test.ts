import { describe, expect, it } from "vitest";
import { estimatePrices, estimateReminderDue } from "../src/estimates";

const FERT = "11111111-1111-4111-8111-111111111111";

describe("estimate texts and reminders", () => {
  it("lists each service's price per application, a package's rounds put together", () => {
    const rounds = ["Spring", "Summer", "Fall"].map((d) => ({ serviceTypeId: FERT, description: d, serviceName: "Fertilizer & weed control", quantity: 1, unitPriceCents: 6500 }));
    expect(estimatePrices([...rounds, { description: "Grub control", quantity: 1, unitPriceCents: 8500, optional: true }]))
      .toBe("Fertilizer & weed control $65.00 per application (3 applications); Grub control $85.00 (optional)");
    // A line of several visits counts each; a discount is named.
    expect(estimatePrices([{ description: "Mosquito", quantity: 1, unitPriceCents: 4000, visits: 5 }], 10)).toBe("Mosquito $40.00 per application (5 applications); 10% off");
  });

  it("reminds after the first wait, then every so many days, up to the most", () => {
    const s = { enabled: true, firstAfterDays: 3, everyDays: 7, max: 2 };
    expect(estimateReminderDue(s, { sentOn: "2027-03-01", sent: 0, lastOn: null, today: "2027-03-03" })).toBe(false);
    expect(estimateReminderDue(s, { sentOn: "2027-03-01", sent: 0, lastOn: null, today: "2027-03-04" })).toBe(true);
    expect(estimateReminderDue(s, { sentOn: "2027-03-01", sent: 1, lastOn: "2027-03-04", today: "2027-03-10" })).toBe(false);
    expect(estimateReminderDue(s, { sentOn: "2027-03-01", sent: 1, lastOn: "2027-03-04", today: "2027-03-11" })).toBe(true);
    expect(estimateReminderDue(s, { sentOn: "2027-03-01", sent: 2, lastOn: "2027-03-11", today: "2027-04-30" })).toBe(false);
    expect(estimateReminderDue({ ...s, enabled: false }, { sentOn: "2027-03-01", sent: 0, lastOn: null, today: "2027-03-30" })).toBe(false);
  });
});
