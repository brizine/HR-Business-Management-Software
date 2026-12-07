import { describe, expect, it } from "vitest";
import {
  REPORTS, REPORT_DEFS, REPORT_MAX_DAYS, REPORT_RANGES, formatReportValue, isReport, monthLabel, monthsBetween, percentOf, reportCsv, reportQuerySchema, reportRange,
  type ReportResult,
} from "../src";

describe("which reports there are", () => {
  it("every report has a title, a line about it and at least two ways to group it", () => {
    for (const name of REPORTS) {
      const d = REPORT_DEFS[name];
      expect(d.title.length, name).toBeGreaterThan(3);
      expect(d.about.endsWith("."), name).toBe(true);
      expect(d.groups.length, name).toBeGreaterThanOrEqual(2);
      expect(new Set(d.groups.map((g) => g.key)).size, name).toBe(d.groups.length);
    }
    expect(isReport("revenue")).toBe(true);
    expect(isReport("profit")).toBe(false);
    // Only chemical use needs Chemical Tracking access; only money owed has no dates.
    expect(REPORTS.filter((r) => REPORT_DEFS[r].gate === "chemical")).toEqual(["chemicals"]);
    expect(REPORTS.filter((r) => !REPORT_DEFS[r].dated)).toEqual(["money-owed"]);
  });
});

describe("the dates", () => {
  it("ready-made ranges, counted from the company's today", () => {
    const t = "2026-03-15";
    expect(reportRange("this-month", t)).toEqual({ from: "2026-03-01", to: t });
    expect(reportRange("last-month", t)).toEqual({ from: "2026-02-01", to: "2026-02-28" });
    expect(reportRange("last-30", t)).toEqual({ from: "2026-02-14", to: t });
    expect(reportRange("last-90", t)).toEqual({ from: "2025-12-16", to: t });
    expect(reportRange("this-year", t)).toEqual({ from: "2026-01-01", to: t });
    expect(reportRange("last-year", t)).toEqual({ from: "2025-01-01", to: "2025-12-31" });
    expect(reportRange("last-12-months", t)).toEqual({ from: "2025-04-01", to: t });
  });
  it("the turns of the year and leap years", () => {
    expect(reportRange("last-month", "2026-01-10")).toEqual({ from: "2025-12-01", to: "2025-12-31" });
    expect(reportRange("last-month", "2024-03-31")).toEqual({ from: "2024-02-01", to: "2024-02-29" });
    expect(reportRange("last-12-months", "2026-12-07")).toEqual({ from: "2026-01-01", to: "2026-12-07" });
    expect(reportRange("last-12-months", "2026-01-31")).toEqual({ from: "2025-02-01", to: "2026-01-31" });
    for (const k of REPORT_RANGES) { const r = reportRange(k, "2026-07-04"); expect(r.from <= r.to, k).toBe(true); }
  });
  it("every month between two days, oldest first", () => {
    expect(monthsBetween("2025-11-20", "2026-02-03")).toEqual(["2025-11", "2025-12", "2026-01", "2026-02"]);
    expect(monthsBetween("2026-05-01", "2026-05-31")).toEqual(["2026-05"]);
    expect(monthsBetween("2026-06-01", "2026-05-01")).toEqual([]);
    expect(monthLabel("2026-03")).toBe("Mar 2026");
  });
  it("what can be asked for", () => {
    expect(reportQuerySchema.safeParse({}).success).toBe(true);
    expect(reportQuerySchema.safeParse({ from: "2026-01-01", to: "2026-03-31", by: "month" }).success).toBe(true);
    expect(reportQuerySchema.safeParse({ from: "2026-01-01" }).success).toBe(false);
    expect(reportQuerySchema.safeParse({ from: "2026-03-01", to: "2026-01-01" }).success).toBe(false);
    expect(reportQuerySchema.safeParse({ from: "1/1/2026", to: "2026-03-01" }).success).toBe(false);
    expect(reportQuerySchema.safeParse({ from: "2020-01-01", to: "2026-01-01" }).success).toBe(false);
    expect(REPORT_MAX_DAYS).toBeGreaterThan(365);
  });
});

describe("how a number is written", () => {
  it("each kind its own way, and nothing for nothing", () => {
    expect(formatReportValue("money", 123456)).toBe("$1,234.56");
    expect(formatReportValue("money", -500)).toBe("-$5.00");
    expect(formatReportValue("percent", 33.333)).toBe("33.3%");
    expect(formatReportValue("percent", 100)).toBe("100%");
    expect(formatReportValue("hours", 2.3333)).toBe("2.3");
    expect(formatReportValue("hours", 1)).toBe("1.0");
    expect(formatReportValue("days", 2)).toBe("2");
    expect(formatReportValue("number", 12.345)).toBe("12.35");
    expect(formatReportValue("count", 13000)).toBe("13,000");
    expect(formatReportValue("count", 0)).toBe("0");
    for (const v of [null, undefined, Number.NaN]) expect(formatReportValue("money", v)).toBe("");
  });
  it("a part of a whole, to one decimal; no whole, no percentage", () => {
    expect(percentOf(1, 3)).toBe(33.3);
    expect(percentOf(0, 5)).toBe(0);
    expect(percentOf(5, 5)).toBe(100);
    expect(percentOf(-1, 4)).toBe(-25);
    expect(percentOf(1, 0)).toBeNull();
  });
});

describe("the spreadsheet", () => {
  const r: ReportResult = {
    name: "job-costing", title: "Job Costing", by: "property", byLabel: "Property", from: "2026-01-01", to: "2026-03-31", today: "2026-04-02",
    columns: [{ key: "jobs", label: "Work orders", kind: "count" }, { key: "revenueCents", label: "Revenue", kind: "money" }, { key: "marginPct", label: "Margin %", kind: "percent" }],
    rows: [
      { key: "a", label: "3 Ann St", sub: "Ann Lane · Norman", values: { jobs: 2, revenueCents: 10000, marginPct: 58.3 } },
      { key: "b", label: 'The "Big" Lot, Unit 2', values: { jobs: 1, revenueCents: 123456, marginPct: null } },
    ],
    totals: { jobs: 3, revenueCents: 133456, marginPct: 61.25 }, notes: [],
  };
  it("money in dollars, blanks left blank, quotes and commas kept safe, then the totals line", () => {
    expect(reportCsv(r).split("\n")).toEqual([
      "Property,Work orders,Revenue,Margin %",
      "3 Ann St (Ann Lane · Norman),2,100.00,58.3",
      '"The ""Big"" Lot, Unit 2",1,1234.56,',
      "Total,3,1334.56,61.25",
    ]);
  });
});
