import { describe, expect, it } from "vitest";
import {
  COMPANY_DEFAULTS, DEFAULT_SECTIONS, defaultDelivery, defaultMatches, describeDefault, isStandardDefault, sameValue, standardDefault, type DefaultSetting,
} from "../src";

describe("company defaults", () => {
  it("every setting is in a section, with a key used once and words for what a change reaches", () => {
    const keys = COMPANY_DEFAULTS.map((d) => d.key);
    expect(new Set(keys).size).toBe(keys.length);
    for (const d of COMPANY_DEFAULTS as readonly DefaultSetting[]) {
      expect(DEFAULT_SECTIONS.some((s) => s.key === d.section)).toBe(true);
      expect(d.reachWords.length).toBeGreaterThan(10);
    }
  });

  it("says each value in a line", () => {
    expect(describeDefault("terms", 0)).toBe("Due on receipt");
    expect(describeDefault("terms", 15)).toBe("Net 15: due 15 days after it's sent");
    expect(describeDefault("lateFees", { enabled: true, emailCustomer: true, rules: [{ days: 30, kind: "amount", value: 1500 }, { days: 60, kind: "percent", value: 2 }] }))
      .toBe("$15.00 30 days after the invoice is sent; 2% 60 days after the invoice is sent. The customer is emailed");
    expect(describeDefault("crewDay", { loadMinutes: 0, lunchMinutes: 0, lunchAt: "12:00" })).toBe("No loading-up time; no lunch");
    expect(describeDefault("autoSend", { enabled: true, hour: 8, invoiceWorkOrders: false, schedule: { frequency: "daily", weekdaysOnly: true, days: [], monthMode: "day", monthDay: 1, nth: 1, weekday: 1 } }))
      .toMatch(/ at 8 am$/);
    expect(describeDefault("bundleDiscount", null)).toBe("None");
    expect(describeDefault("textsNotify", { employeeIds: [], names: [] })).toMatch(/Nobody picked/);
    expect(describeDefault("paySchedule", { frequency: null, anchorDate: null, paydayOffsetDays: 0, approvers: [] })).toBe("Not set up yet");
  });

  it("knows Crewdesk's standard, and puts back only the switch", () => {
    expect(isStandardDefault("terms", 0)).toBe(true);
    expect(isStandardDefault("terms", 30)).toBe(false);
    expect(isStandardDefault("bundleDiscount", null)).toBe(true);
    expect(isStandardDefault("bundleDiscount", { minServices: 3, percent: 10 })).toBe(false);
    expect(isStandardDefault("nextInvoiceNumber", 1500)).toBeNull();
    const fees = { enabled: true, emailCustomer: false, rules: [{ days: 30, kind: "amount" as const, value: 1500 }] };
    expect(standardDefault("lateFees", fees)).toEqual({ value: { ...fees, enabled: false } });
    expect(isStandardDefault("lateFees", { ...fees, enabled: false })).toBe(true);
    expect(standardDefault("paySchedule", { frequency: "weekly", anchorDate: "2026-01-05", paydayOffsetDays: 5, approvers: [] })).toBeNull();
  });

  it("compares values whatever order their fields come in", () => {
    expect(sameValue({ a: 1, b: { c: 2, d: [1, 2] } }, { b: { d: [1, 2], c: 2 }, a: 1 })).toBe(true);
    expect(sameValue({ a: 1 }, { a: 1, b: undefined })).toBe(true);
    expect(sameValue([1, 2], [2, 1])).toBe(false);
  });

  it("finds settings by name, section, value or a word people use", () => {
    const terms = COMPANY_DEFAULTS.find((d) => d.key === "terms")!;
    expect(defaultMatches(terms, "net 30")).toBe(true);
    expect(defaultMatches(terms, "billing")).toBe(true);
    expect(defaultMatches(terms, "lunch")).toBe(false);
    expect(defaultMatches(terms, "receipt", "Due on receipt")).toBe(true);
  });

  it("gives a new customer the company's way to get invoices when they have what it needs", () => {
    const c = { phone: "405-555-0100", email: "a@b.test", billingStreet: "1 Main" };
    expect(defaultDelivery(c)).toEqual(["text"]);
    expect(defaultDelivery(c, "email")).toEqual(["email"]);
    expect(defaultDelivery(c, "paper")).toEqual(["paper"]);
    expect(defaultDelivery({ phone: "405-555-0100" }, "email")).toEqual(["text"]);
    expect(defaultDelivery({ email: "a@b.test" }, "text")).toEqual(["email"]);
    expect(defaultDelivery({ billingEmail: "bill@b.test" }, "email")).toEqual(["email"]);
  });
});
