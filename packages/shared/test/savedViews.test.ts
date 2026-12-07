import { describe, expect, it } from "vitest";
import { COLUMN_WIDTH_MAX, COLUMN_WIDTH_MIN, PINNED_VIEWS_MAX, cleanWidths, savedViewPinSchema, savedViewSchema, savedViewUpdateSchema } from "../src";

describe("column widths", () => {
  it("keeps whole pixels inside the limits and drops what isn't a width", () => {
    expect(cleanWidths({ property: 320.4, service: 12, price: 9000, badges: "wide", due: Number.NaN, est: null })).toEqual({ property: 320, service: COLUMN_WIDTH_MIN, price: COLUMN_WIDTH_MAX });
    expect(cleanWidths(null)).toEqual({});
    expect(cleanWidths(undefined)).toEqual({});
  });
  it("can drop the widths of columns that aren't shown", () => {
    const shown = ["property", "price"];
    expect(cleanWidths({ property: 200, service: 150, price: 80 }, (k) => shown.includes(k))).toEqual({ property: 200, price: 80 });
  });
});

describe("saved views", () => {
  const config = { filters: [{ key: "priority", value: "high" }], columns: ["property", "pf:1f2e"], sort: { key: "due", dir: "asc" as const } };
  it("a view carries its filters, columns, sort and, when columns were resized, their widths", () => {
    const plain = savedViewSchema.parse({ page: "waitlist", name: " Round 3 ", config });
    expect(plain).toMatchObject({ name: "Round 3", shared: false });
    expect(plain.config.widths).toBeUndefined();
    expect(savedViewSchema.parse({ page: "dispatch", name: "North", shared: true, config: { ...config, widths: { property: 300 } } }).config.widths).toEqual({ property: 300 });
  });
  it("widths outside the limits, and pages that have no views, are refused", () => {
    expect(savedViewSchema.safeParse({ page: "waitlist", name: "x", config: { ...config, widths: { property: COLUMN_WIDTH_MAX + 1 } } }).success).toBe(false);
    expect(savedViewSchema.safeParse({ page: "waitlist", name: "x", config: { ...config, widths: { property: COLUMN_WIDTH_MIN - 1 } } }).success).toBe(false);
    expect(savedViewSchema.safeParse({ page: "waitlist", name: "x", config: { ...config, widths: { property: 120.5 } } }).success).toBe(false);
    expect(savedViewSchema.safeParse({ page: "customers", name: "x", config }).success).toBe(false);
    expect(savedViewSchema.safeParse({ page: "waitlist", name: " ", config }).success).toBe(false);
  });
  it("changing a view needs something to change", () => {
    expect(savedViewUpdateSchema.safeParse({}).success).toBe(false);
    expect(savedViewUpdateSchema.parse({ shared: true })).toEqual({ shared: true });
    expect(savedViewUpdateSchema.parse({ name: " North side " })).toEqual({ name: "North side" });
    expect(savedViewUpdateSchema.safeParse({ name: "" }).success).toBe(false);
  });
  it("pinning is yes or no, and the menu takes a handful", () => {
    expect(savedViewPinSchema.parse({ pinned: true })).toEqual({ pinned: true });
    expect(savedViewPinSchema.safeParse({}).success).toBe(false);
    expect(PINNED_VIEWS_MAX).toBeGreaterThanOrEqual(4);
    expect(PINNED_VIEWS_MAX).toBeLessThanOrEqual(12);
  });
});
