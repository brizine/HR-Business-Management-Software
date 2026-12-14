/** Lunch and paid breaks: where someone is on the clock, and lunches don't count as leaving early. */
import { describe, expect, it } from "vitest";
import { LUNCH_LIMIT_HOURS, clockDuration, clockState, hoursLabel } from "../src/time";
import { classifyShift } from "../src/attendance";

const t = (hhmm: string) => new Date(`2026-10-12T${hhmm}:00.000Z`);

describe("clock state", () => {
  it("is clocked out with no punches, or after a normal clock-out", () => {
    expect(clockState([], null, t("09:00")).kind).toBe("out");
    expect(clockState([{ clockIn: t("08:00"), clockOut: t("12:00") }], null, t("13:00"))).toEqual({ kind: "out", since: null, dayStart: null, hoursToday: 0 });
  });

  it("is clocked in, with the day's hours", () => {
    const s = clockState([{ clockIn: t("08:00"), clockOut: null }], null, t("10:30"));
    expect(s).toEqual({ kind: "in", since: t("08:00").toISOString(), dayStart: t("08:00").toISOString(), hoursToday: 2.5 });
  });

  it("is on a paid break, which still counts as worked", () => {
    const s = clockState([{ clockIn: t("08:00"), clockOut: null }], { startedAt: t("10:00") }, t("10:10"));
    expect(s.kind).toBe("break");
    expect(s.since).toBe(t("10:00").toISOString());
    expect(s.hoursToday).toBeCloseTo(2.17, 2);
  });

  it("is out at lunch, then back, and the day joins across the lunch", () => {
    const morning = { clockIn: t("08:00"), clockOut: t("12:00"), clockOutReason: "lunch" };
    const lunch = clockState([morning], null, t("12:20"));
    expect(lunch).toEqual({ kind: "lunch", since: t("12:00").toISOString(), dayStart: t("08:00").toISOString(), hoursToday: 4 });
    const back = clockState([{ clockIn: t("12:30"), clockOut: null }, morning], null, t("14:30"));
    expect(back).toEqual({ kind: "in", since: t("12:30").toISOString(), dayStart: t("08:00").toISOString(), hoursToday: 6 });
  });

  it("treats a lunch that never ended as clocked out after the limit", () => {
    const morning = { clockIn: t("08:00"), clockOut: t("12:00"), clockOutReason: "lunch" };
    const later = new Date(t("12:00").getTime() + (LUNCH_LIMIT_HOURS * 60 + 1) * 60_000);
    expect(clockState([morning], null, later).kind).toBe("out");
  });

  it("doesn't join yesterday's punches to today's", () => {
    const yesterday = { clockIn: new Date("2026-10-11T08:00:00Z"), clockOut: new Date("2026-10-11T16:00:00Z") };
    const s = clockState([{ clockIn: t("08:00"), clockOut: null }, yesterday], null, t("09:00"));
    expect(s.dayStart).toBe(t("08:00").toISOString());
    expect(s.hoursToday).toBe(1);
  });

  it("words durations", () => {
    expect(clockDuration(t("12:00").toISOString(), t("12:07"))).toBe("7m");
    expect(clockDuration(t("08:00").toISOString(), t("09:05"))).toBe("1h 05m");
    expect(hoursLabel(6.5)).toBe("6h 30m");
  });
});

describe("attendance and lunch", () => {
  const shift = { start: t("08:00").getTime(), end: t("16:00").getTime() };
  const rules = { graceMinutes: 5, earlyLeaveGraceMinutes: 5, noShowMinutes: 30 };
  const morning = { clockIn: t("08:00").getTime(), clockOut: t("12:00").getTime(), lunch: true };

  it("out at lunch during the shift isn't leaving early", () => {
    expect(classifyShift(shift, [morning], rules, t("12:15").getTime()).status).toBe("on_time");
  });

  it("back from lunch and out at the end is on time", () => {
    const afternoon = { clockIn: t("12:30").getTime(), clockOut: t("16:00").getTime() };
    expect(classifyShift(shift, [morning, afternoon], rules, t("17:00").getTime()).status).toBe("on_time");
  });

  it("never back from lunch counts as leaving early once the shift is over", () => {
    const r = classifyShift(shift, [morning], rules, t("17:00").getTime());
    expect(r.status).toBe("early_leave");
    expect(r.minutesEarly).toBe(240);
  });
});
