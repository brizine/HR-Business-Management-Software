import { describe, expect, it } from "vitest";
import { crewFactor, eligibleFrom, historyMinutes, learnedTwoTechPercent, sizeMinutes, stopShares, waitBadges, waitBulkSchema, waitScheduleSchema } from "../src";

describe("waiting list rules", () => {
  it("eligible from: the release date or the last service plus the minimum days, whichever is later", () => {
    expect(eligibleFrom({ releaseOn: null, minDaysAfterLast: null, lastServiceOn: "2026-04-01" })).toBeNull();
    expect(eligibleFrom({ releaseOn: "2026-04-15", minDaysAfterLast: null, lastServiceOn: null })).toBe("2026-04-15");
    expect(eligibleFrom({ releaseOn: "2026-04-15", minDaysAfterLast: 21, lastServiceOn: "2026-04-10" })).toBe("2026-05-01");
    expect(eligibleFrom({ releaseOn: "2026-05-15", minDaysAfterLast: 21, lastServiceOn: "2026-04-10" })).toBe("2026-05-15");
    expect(eligibleFrom({ releaseOn: null, minDaysAfterLast: 21, lastServiceOn: "2026-04-10" })).toBe("2026-05-01");
  });

  it("badges: missed, closing, too early, needs card, dog, notify and priority", () => {
    const base = { today: "2026-05-01", dueBy: null, eligible: null, needsCard: false, pets: null, notify: "none" as const, priority: "normal" as const };
    expect(waitBadges(base)).toEqual([]);
    expect(waitBadges({ ...base, dueBy: "2026-04-30" })).toEqual(["missed"]);
    expect(waitBadges({ ...base, dueBy: "2026-05-08" })).toEqual(["closing"]);
    expect(waitBadges({ ...base, dueBy: "2026-05-09" })).toEqual([]);
    expect(waitBadges({ ...base, eligible: "2026-05-03", needsCard: true, pets: "2 dogs, friendly", notify: "text", priority: "high" }))
      .toEqual(["early", "needs_card", "high", "dog", "text_ahead"]);
    expect(waitBadges({ ...base, pets: "cat" })).toEqual([]);
  });

  it("time estimates: from size, then the property's history", () => {
    expect(sizeMinutes({ setupMinutes: 5, minutesPer1000: 3 }, 10000)).toBe(35);
    expect(sizeMinutes({ setupMinutes: null, minutesPer1000: null }, 10000)).toBeNull();
    // One visit: half and half with the size estimate.
    expect(historyMinutes([45])).toEqual({ minutes: 45, used: 1, leftOut: 0 });
    // Three or more: the history alone, recent ones counting more.
    expect(historyMinutes([40, 30, 30]).minutes).toBe(35);
    // A breakdown (200 min) is left out.
    expect(historyMinutes([30, 200, 30, 32])).toMatchObject({ used: 3, leftOut: 1 });
    expect(historyMinutes([]).minutes).toBeNull();
  });

  it("side-by-side stops: each timed from the previous Completed, or sharing by lawn size when Completed together", () => {
    const at = (h: number, m: number) => Date.UTC(2026, 4, 1, h, m);
    // Arrived on both at 9:00; one Completed at 9:30, the other at 10:00.
    expect(Object.fromEntries(stopShares([{ id: "a", start: at(9, 0), end: at(9, 30), weight: 35 }, { id: "b", start: at(9, 0), end: at(10, 0), weight: 20 }]))).toEqual({ a: 30, b: 30 });
    // Both Completed at 10:00 (a minute apart): 60 minutes shared 35 : 20.
    expect(Object.fromEntries(stopShares([{ id: "a", start: at(9, 0), end: at(10, 0), weight: 35 }, { id: "b", start: at(9, 0), end: at(10, 1), weight: 20 }]))).toEqual({ a: 38.8, b: 22.2 });
    // No lawn sizes: shared evenly.
    expect(Object.fromEntries(stopShares([{ id: "a", start: at(9, 0), end: at(10, 0), weight: null }, { id: "b", start: at(9, 0), end: at(10, 0), weight: 20 }]))).toEqual({ a: 30, b: 30 });
    // A third stop begun after the first was Completed counts from its own Arrived.
    expect(stopShares([{ id: "a", start: at(9, 0), end: at(9, 30), weight: 1 }, { id: "b", start: at(9, 0), end: at(10, 0), weight: 1 }, { id: "c", start: at(9, 35), end: at(9, 50), weight: 1 }]).get("c")).toBe(15);
    // On its own, a stop is just Arrived to Completed.
    expect(stopShares([{ id: "a", start: at(9, 0), end: at(9, 45), weight: 9 }]).get("a")).toBe(45);
  });

  it("crew size: two techs take the company's share of one tech's time; the figure from its own stops", () => {
    expect(crewFactor(1)).toBe(1);
    expect(crewFactor(2)).toBe(0.6);
    expect(crewFactor(3, 50)).toBe(0.5);
    // One property done both ways (40 alone, 24 with two) and one at 30 / 21: 60% and 70%, so 65% from 2 properties.
    expect(learnedTwoTechPercent([{ one: [40, 42, 38], two: [24] }, { one: [30], two: [21, 21] }, { one: [50], two: [] }])).toEqual({ percent: 65, properties: 2 });
    expect(learnedTwoTechPercent([{ one: [40], two: [] }])).toEqual({ percent: null, properties: 0 });
  });

  it("schedule and bulk requests", () => {
    const id = "8b0c5a3e-2f6b-4b7a-9d55-1c2e3f4a5b6c";
    expect(waitScheduleSchema.safeParse({ visitIds: [], date: "2026-05-02" }).success).toBe(false);
    expect(waitScheduleSchema.parse({ visitIds: [id], date: "2026-05-02", crewId: "" })).toMatchObject({ crewId: null, notify: false });
    expect(waitBulkSchema.safeParse({ visitIds: [id], action: "skip" }).success).toBe(false);
    expect(waitBulkSchema.safeParse({ visitIds: [id], action: "priority", priority: "high" }).success).toBe(true);
  });
});
