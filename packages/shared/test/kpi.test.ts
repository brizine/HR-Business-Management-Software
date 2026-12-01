import { describe, expect, it } from "vitest";
import { bookedOutUntilSchema, kpiDetailSchema, kpiFiltersSchema, kpiMonthLabel, kpiMonths, kpiRangeLabel, kpiTrend, milesBetween, monthEnd, yearEarlier } from "../src/kpi";

describe("KPI Cockpit helpers", () => {
  it("the 12 months ending with this one, oldest first, across a new year", () => {
    expect(kpiMonths("2026-11-30")).toEqual(["2025-12", "2026-01", "2026-02", "2026-03", "2026-04", "2026-05", "2026-06", "2026-07", "2026-08", "2026-09", "2026-10", "2026-11"]);
    expect(kpiMonths("2027-01-01")[0]).toBe("2026-02");
    expect(kpiMonthLabel("2026-11")).toBe("Nov 2026");
    expect(kpiMonthLabel("2026-11", true)).toBe("Nov");
  });

  it("the trend: this month against last, and which way is good", () => {
    expect(kpiTrend([1, 2, 3], "up")).toBe("good");
    expect(kpiTrend([1, 3, 2], "up")).toBe("bad");
    expect(kpiTrend([1, 3, 2], "down")).toBe("good");
    expect(kpiTrend([1, 2, 2], "down")).toBe("flat");
    expect(kpiTrend([1, null, 2], "up")).toBe("none");
    expect(kpiTrend([2], "up")).toBe("none");
  });

  it("miles, and the Booked Out Until date", () => {
    expect(milesBetween({ lat: 35.2226, lng: -97.4395 }, { lat: 35.3226, lng: -97.4395 })).toBeCloseTo(6.9, 1);
    expect(bookedOutUntilSchema.parse({ until: "2027-01-09" }).until).toBe("2027-01-09");
    expect(bookedOutUntilSchema.parse({ until: "" }).until).toBe("");
    expect(bookedOutUntilSchema.safeParse({ until: "Jan 9" }).success).toBe(false);
  });

  it("dates: a year earlier, a month's end, and a range in words", () => {
    expect(yearEarlier("2026-11-30")).toBe("2025-11-30");
    expect(yearEarlier("2028-02-29")).toBe("2027-02-28");
    expect(yearEarlier("2026-01")).toBe("2025-01");
    expect(monthEnd("2026-02")).toBe("2026-02-28");
    expect(monthEnd("2028-02")).toBe("2028-02-29");
    expect(kpiRangeLabel({ from: "2026-11-01", to: "2026-11-30" })).toBe("Nov 1 – Nov 30, 2026");
    expect(kpiRangeLabel({ from: "2025-12-28", to: "2026-01-03" })).toBe("Dec 28, 2025 – Jan 3, 2026");
    expect(kpiRangeLabel({ from: "2026-11-30", to: "2026-11-30" })).toBe("Nov 30, 2026");
  });

  it("filters from a link: blanks are none; both dates or neither, in order", () => {
    expect(kpiFiltersSchema.parse({ from: "", to: "", tagId: "", mapCode: "N1" })).toEqual({ mapCode: "N1" });
    expect(kpiFiltersSchema.safeParse({ from: "2026-11-01" }).success).toBe(false);
    expect(kpiFiltersSchema.safeParse({ from: "2026-11-30", to: "2026-11-01" }).success).toBe(false);
    expect(kpiFiltersSchema.safeParse({ tagId: "not-an-id" }).success).toBe(false);
    expect(kpiDetailSchema.parse({ metric: "closeRatio", lastYear: "1" })).toMatchObject({ metric: "closeRatio", lastYear: true });
    expect(kpiDetailSchema.safeParse({ metric: "nope" }).success).toBe(false);
  });
});
