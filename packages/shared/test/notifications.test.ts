import { describe, expect, it } from "vitest";
import { NOTIFICATION_CATEGORIES, NOTIFICATION_CATEGORY_INFO, NOTIFICATION_KINDS, NOTIFICATION_KIND_KEYS, categoryOfKind, kindsIn } from "../src";

describe("notifications, one by one", () => {
  it("every group lists at least one notification, and every notification names its group", () => {
    for (const c of NOTIFICATION_CATEGORIES) {
      expect(kindsIn(c).length, c).toBeGreaterThan(0);
      expect(NOTIFICATION_CATEGORY_INFO[c].label).toBeTruthy();
    }
    for (const k of NOTIFICATION_KIND_KEYS) {
      expect(k.startsWith(`${categoryOfKind(k)}.`), k).toBe(true);
      expect(NOTIFICATION_KINDS[k].label.length, k).toBeGreaterThan(2);
      expect(NOTIFICATION_KINDS[k].description.length, k).toBeGreaterThan(10);
    }
  });

  it("names are unique within a group", () => {
    for (const c of NOTIFICATION_CATEGORIES) {
      const labels = kindsIn(c).map((k) => NOTIFICATION_KINDS[k].label);
      expect(new Set(labels).size, c).toBe(labels.length);
    }
  });

  it("the Time & attendance group breaks down into its separate alerts", () => {
    expect(kindsIn("time")).toEqual(["time.still_clocked_in", "time.forgot_clock_out", "time.you_not_clocked_in", "time.not_clocked_in", "time.off_site", "time.attendance_points"]);
  });
});
