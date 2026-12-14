import { describe, expect, it } from "vitest";
import { VISIT_TIMES_MAX_HOURS, callbackSchema, closeoutSchema, oddTimes, visitTimesProblem, visitTimesSchema, waitBadges } from "../src";

const t = (hhmm: string, day = "2026-06-10") => new Date(`${day}T${hhmm}:00Z`);

describe("times that look wrong on a finished stop", () => {
  it("ordinary times are fine, and a stop that isn't finished is never flagged", () => {
    expect(oddTimes({ startedAt: t("15:00"), completedAt: t("15:40") })).toBeNull();
    expect(oddTimes({ startedAt: t("15:00"), completedAt: null })).toBeNull();
    expect(oddTimes({ startedAt: null, completedAt: null })).toBeNull();
    // Dates as text (as the server sends them) work the same.
    expect(oddTimes({ startedAt: "2026-06-10T15:00:00Z", completedAt: "2026-06-10T15:40:00Z", budgetedMinutes: 30, date: "2026-06-10", finishedOn: "2026-06-10" })).toBeNull();
  });
  it("no arrival, a stop of under two minutes, and one of over four hours are flagged", () => {
    expect(oddTimes({ startedAt: null, completedAt: t("15:40") })).toBe("No arrival was recorded");
    expect(oddTimes({ startedAt: t("15:00"), completedAt: new Date(t("15:00").getTime() + 90_000) })).toBe("Under 2 minutes on site");
    expect(oddTimes({ startedAt: t("15:00"), completedAt: t("15:02") })).toBeNull();
    expect(oddTimes({ startedAt: t("13:00"), completedAt: t("17:00") })).toBeNull();
    expect(oddTimes({ startedAt: t("13:00"), completedAt: t("17:30") })).toBe("4.5 hours on site");
  });
  it("three times the budgeted time is flagged only when the stop ran over an hour", () => {
    // 50 minutes against 10 budgeted: long for the job, but short stops vary too much to flag.
    expect(oddTimes({ startedAt: t("15:00"), completedAt: t("15:50"), budgetedMinutes: 10 })).toBeNull();
    expect(oddTimes({ startedAt: t("15:00"), completedAt: t("16:35"), budgetedMinutes: 30 })).toBe("95 minutes on site, against 30 budgeted");
    expect(oddTimes({ startedAt: t("15:00"), completedAt: t("16:30"), budgetedMinutes: 30 })).toBeNull();
    expect(oddTimes({ startedAt: t("15:00"), completedAt: t("16:35"), budgetedMinutes: null })).toBeNull();
  });
  it("a finish on a different day from the scheduled one is flagged last", () => {
    expect(oddTimes({ startedAt: t("15:00", "2026-06-11"), completedAt: t("15:30", "2026-06-11"), date: "2026-06-10", finishedOn: "2026-06-11" })).toMatch(/different day/);
    // No arrival is the more useful thing to say when both are true.
    expect(oddTimes({ startedAt: null, completedAt: t("15:30", "2026-06-11"), date: "2026-06-10", finishedOn: "2026-06-11" })).toBe("No arrival was recorded");
  });
});

describe("corrected times", () => {
  const now = t("18:00");
  it("the start and the finish can't be in the future (five minutes of slack for a clock that's off)", () => {
    expect(visitTimesProblem(t("17:00"), t("17:30"), now)).toBeNull();
    expect(visitTimesProblem(t("18:04"), null, now)).toBeNull();
    expect(visitTimesProblem(t("18:10"), null, now)).toMatch(/start can't be in the future/);
    expect(visitTimesProblem(t("17:00"), t("18:10"), now)).toMatch(/finish can't be in the future/);
  });
  it("the finish comes after the start, within a day's work", () => {
    expect(visitTimesProblem(t("17:00"), t("17:00"), now)).toMatch(/after the start/);
    expect(visitTimesProblem(t("17:00"), t("16:00"), now)).toMatch(/after the start/);
    expect(visitTimesProblem(t("01:00"), t("17:00"), now)).toBeNull();
    expect(visitTimesProblem(t("01:00"), t("17:01"), now)).toMatch(new RegExp(`more than ${VISIT_TIMES_MAX_HOURS} hours`));
  });
  it("what the office sends: times with their offset, an optional finish and note", () => {
    expect(visitTimesSchema.safeParse({ startedAt: "2026-06-10T15:00:00Z" }).success).toBe(true);
    expect(visitTimesSchema.safeParse({ startedAt: "2026-06-10T10:00:00-05:00", completedAt: "2026-06-10T10:40:00-05:00", note: " " }).data).toMatchObject({ note: null });
    expect(visitTimesSchema.safeParse({ startedAt: "2026-06-10 15:00" }).success).toBe(false);
    expect(visitTimesSchema.safeParse({ completedAt: "2026-06-10T15:00:00Z" }).success).toBe(false);
  });
});

describe("closing a day and making a callback", () => {
  it("a day is a date; the note is optional", () => {
    expect(closeoutSchema.parse({ date: "2026-06-10", note: "" })).toEqual({ date: "2026-06-10", note: null });
    expect(closeoutSchema.safeParse({ date: "June 10" }).success).toBe(false);
  });
  it("a callback needs nothing: a blank reason and date are the same as none", () => {
    expect(callbackSchema.parse({})).toEqual({});
    expect(callbackSchema.parse({ reason: "  ", date: "" })).toEqual({ reason: null, date: null });
    expect(callbackSchema.safeParse({ date: "tomorrow" }).success).toBe(false);
  });
  it("a callback on the waiting list is badged first", () => {
    const base = { today: "2026-06-10", dueBy: null, eligible: null, needsCard: false, pets: null, notify: "none" as never, priority: "high" as const };
    expect(waitBadges({ ...base, callback: true })[0]).toBe("callback");
    expect(waitBadges({ ...base })).not.toContain("callback");
  });

  it("a job stopped for now and started again: judged on the time worked, and finishing on a later day was planned", () => {
    expect(oddTimes({ startedAt: "2026-06-10T13:00:00Z", completedAt: "2026-06-10T19:00:00Z", workedMinutes: 90 })).toBeNull();
    expect(oddTimes({ startedAt: "2026-06-10T13:00:00Z", completedAt: "2026-06-10T19:00:00Z" })).toBe("6 hours on site");
    expect(oddTimes({ startedAt: "2026-06-10T15:00:00Z", completedAt: "2026-06-11T15:30:00Z", workedMinutes: 60, date: "2026-06-10", finishedOn: "2026-06-11", stoppedOnce: true })).toBeNull();
    expect(oddTimes({ startedAt: "2026-06-10T15:00:00Z", completedAt: "2026-06-10T15:30:00Z", workedMinutes: 1 })).toBe("Under 2 minutes on site");
  });
});
