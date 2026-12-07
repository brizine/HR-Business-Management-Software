import { describe, expect, it } from "vitest";
import { applySeriesSkips, describeSeriesSkips, seriesSkipSchema } from "../src";

// 2027-03-01 is a Monday.
const off = (...days: string[]) => { const s = new Set(days); return (d: string) => s.has(d); };

describe("a series' days off", () => {
  it("moves a visit that lands on one to the next working day", () => {
    const r = applySeriesSkips(["2027-03-01", "2027-03-08", "2027-03-15"], off("2027-03-08"), true);
    expect(r).toEqual({ dates: ["2027-03-01", "2027-03-09", "2027-03-15"], moved: [{ from: "2027-03-08", to: "2027-03-09" }], dropped: [] });
  });
  it("leaves it out when the series says so", () => {
    expect(applySeriesSkips(["2027-03-01", "2027-03-08"], off("2027-03-08"), false)).toEqual({ dates: ["2027-03-01"], moved: [], dropped: ["2027-03-08"] });
  });
  it("skips past more days off, and a weekday visit doesn't move onto a weekend", () => {
    // Thursday and Friday off: the Thursday visit goes to Monday, not Saturday.
    expect(applySeriesSkips(["2027-03-04"], off("2027-03-04", "2027-03-05"), true).dates).toEqual(["2027-03-08"]);
    // A Saturday visit moves to Sunday: it was a weekend visit already.
    expect(applySeriesSkips(["2027-03-06"], off("2027-03-06"), true).dates).toEqual(["2027-03-07"]);
  });
  it("never puts two of the series on one day", () => {
    // Daily: Monday is off, Tuesday and Wednesday have their own; Monday's goes to Thursday.
    expect(applySeriesSkips(["2027-03-01", "2027-03-02", "2027-03-03"], off("2027-03-01"), true).dates).toEqual(["2027-03-02", "2027-03-03", "2027-03-04"]);
    // A day a work order is already on is taken.
    expect(applySeriesSkips(["2027-03-01"], off("2027-03-01"), true, ["2027-03-02"]).dates).toEqual(["2027-03-03"]);
    // Two that are off don't both move to the same day.
    expect(applySeriesSkips(["2027-03-01", "2027-03-02"], off("2027-03-01", "2027-03-02"), true).dates).toEqual(["2027-03-03", "2027-03-04"]);
  });
  it("gives up after two weeks with nowhere to go", () => {
    const all = (d: string) => d >= "2027-03-01";
    expect(applySeriesSkips(["2027-03-01"], all, true)).toEqual({ dates: [], moved: [], dropped: ["2027-03-01"] });
  });
  it("changes nothing when nothing is off", () => {
    expect(applySeriesSkips(["2027-03-08", "2027-03-01"], () => false, true)).toEqual({ dates: ["2027-03-01", "2027-03-08"], moved: [], dropped: [] });
  });
  it("says what it skips in words, and takes sensible settings", () => {
    expect(describeSeriesSkips({ skipDates: [], skipHolidays: false })).toBe("");
    expect(describeSeriesSkips({ skipDates: ["2027-03-01"], skipHolidays: true, skipMove: true })).toBe("Skips holidays and 1 date; a visit that lands on one moves to the next working day");
    expect(describeSeriesSkips({ skipDates: ["2027-03-01", "2027-03-02"], skipHolidays: false, skipMove: false })).toBe("Skips 2 dates; a visit that lands on one is left out");
    expect(seriesSkipSchema.parse({})).toEqual({ skipDates: [], skipHolidays: false, skipMove: true });
    expect(seriesSkipSchema.safeParse({ skipDates: ["tomorrow"] }).success).toBe(false);
  });
});
