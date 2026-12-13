import { describe, expect, it } from "vitest";
import { INSTANT_MAX_SQFT_DEFAULT, INSTANT_MISSING_WORDS, websiteSettings, websiteSettingsSchema } from "../src/website";

describe("the website's settings: how visitors ask for service", () => {
  it("start on the request form, with no template and a 20,000 sq ft limit", () => {
    expect(websiteSettings(null)).toMatchObject({ ask: "form", instantTemplateId: null, instantMaxSqFt: 20000 });
    expect(INSTANT_MAX_SQFT_DEFAULT).toBe(20000);
  });

  it("keep what was saved, and mend what makes no sense", () => {
    expect(websiteSettings({ ask: "instant", instantTemplateId: "t1", instantMaxSqFt: 12500.4 })).toMatchObject({ ask: "instant", instantTemplateId: "t1", instantMaxSqFt: 12500 });
    expect(websiteSettings({ ask: "other" as never, instantMaxSqFt: -5 })).toMatchObject({ ask: "form", instantMaxSqFt: 20000 });
  });

  it("check what the office types", () => {
    expect(websiteSettingsSchema.safeParse({ instantMaxSqFt: 999 }).success).toBe(false);
    expect(websiteSettingsSchema.safeParse({ instantMaxSqFt: 500001 }).success).toBe(false);
    expect(websiteSettingsSchema.safeParse({ instantMaxSqFt: 30000, ask: "instant", instantTemplateId: "" }).data).toMatchObject({ instantMaxSqFt: 30000, ask: "instant", instantTemplateId: null });
    expect(websiteSettingsSchema.safeParse({ instantTemplateId: "not-an-id" }).success).toBe(false);
  });

  it("say in words what the instant estimate still needs", () => {
    expect(Object.keys(INSTANT_MISSING_WORDS).sort()).toEqual(["enabled", "outlines", "page", "template"]);
    expect(INSTANT_MISSING_WORDS.outlines).toMatch(/Map Code outlines/);
  });
});
