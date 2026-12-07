import { describe, expect, it } from "vitest";
import { TIP_FILL_INS, TIP_SUMMARY_MAX, seasonOfDay, seasonOfMonth, tipInSeason, tipSchema, tipSeasonWords, tipSlug, tipText, tipWarnings } from "../src";

describe("seasons", () => {
  it("spring is March to May, summer June to August, fall September to November, winter the rest", () => {
    expect([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12].map(seasonOfMonth)).toEqual(["winter", "winter", "spring", "spring", "spring", "summer", "summer", "summer", "fall", "fall", "fall", "winter"]);
    expect(seasonOfDay("2026-12-07")).toBe("winter");
    expect(seasonOfDay("2027-03-01")).toBe("spring");
    expect(seasonOfDay("2027-08-31")).toBe("summer");
  });
  it("a tip is in season when its season is ticked; one for all year is never put first", () => {
    expect(tipInSeason(["spring", "fall"], "fall")).toBe(true);
    expect(tipInSeason(["spring", "fall"], "summer")).toBe(false);
    expect(tipInSeason([], "summer")).toBe(false);
  });
  it("said in words, in the order of the year", () => {
    expect(tipSeasonWords([])).toBe("All year");
    expect(tipSeasonWords(["spring", "summer", "fall", "winter"])).toBe("All year");
    expect(tipSeasonWords(["fall"])).toBe("Fall");
    expect(tipSeasonWords(["fall", "spring"])).toBe("Spring and fall");
    expect(tipSeasonWords(["winter", "summer", "spring"])).toBe("Spring, summer and winter");
  });
});

describe("a tip's address", () => {
  it("is made from its title: small letters, numbers and dashes", () => {
    expect(tipSlug("When to Water in July?")).toBe("when-to-water-in-july");
    expect(tipSlug("  Grubs & Moles: What's the Difference?  ")).toBe("grubs-moles-what-s-the-difference");
    expect(tipSlug("Crème de la crème")).toBe("creme-de-la-creme");
    expect(tipSlug("!!!")).toBe("");
    expect(tipSlug("a".repeat(80)).length).toBe(60);
    expect(tipSlug(`${"word ".repeat(11)}tail-end`).endsWith("-")).toBe(false);
  });
});

describe("what a tip must have", () => {
  const good = { title: "Watering in the Heat", summary: "How much water a lawn needs in the heat of July, and when to give it.", body: "<p>About an inch a week.</p>" };
  it("a title, a summary Google can use, and something written", () => {
    expect(tipSchema.parse(good)).toMatchObject({ seasons: [], published: true });
    expect(tipSchema.safeParse({ ...good, title: "Hi" }).success).toBe(false);
    expect(tipSchema.safeParse({ ...good, summary: "Short." }).success).toBe(false);
    expect(tipSchema.safeParse({ ...good, summary: "x".repeat(TIP_SUMMARY_MAX + 1) }).success).toBe(false);
    expect(tipSchema.safeParse({ ...good, body: " " }).success).toBe(false);
  });
  it("seasons come back in the order of the year; a blank service or address is none", () => {
    expect(tipSchema.parse({ ...good, seasons: ["winter", "spring", "winter"] }).seasons).toEqual(["spring", "winter"]);
    expect(tipSchema.parse({ ...good, service: "", slug: "" })).toMatchObject({ service: null, slug: null });
    expect(tipSchema.parse({ ...good, service: "grub-control", slug: "Watering-Well" })).toMatchObject({ service: "grub-control", slug: "watering-well" });
    expect(tipSchema.safeParse({ ...good, slug: "two words" }).success).toBe(false);
    expect(tipSchema.safeParse({ ...good, slug: "-leading" }).success).toBe(false);
    expect(tipSchema.safeParse({ ...good, seasons: ["autumn"] }).success).toBe(false);
  });
});

describe("things worth a second look", () => {
  const long = `<p>${"Water deeply and early in the morning. ".repeat(12)}</p>`;
  it("nothing to say about an ordinary tip", () => {
    expect(tipWarnings({ title: "Watering", summary: "When to water.", body: `${long}<p>Call {{PHONE}}{{OR_TEXT}}. We serve {{TOWNS}}.</p>` })).toEqual([]);
  });
  it("calling a treatment safe, a blank the site doesn't know, and a tip that's very short", () => {
    const w = tipWarnings({ title: "Is It Safe?", summary: "Our products are harmless.", body: "<p>Totally non-toxic. Ask {{FIRST_NAME}}.</p>" });
    expect(w).toHaveLength(3);
    expect(w[0]).toMatch(/It says "Safe"/);
    expect(w[1]).toMatch(/\{\{FIRST_NAME\}\} isn't a blank the site fills in/);
    expect(w[2]).toMatch(/short/);
    expect(tipWarnings({ title: "Watering", summary: "x", body: long.replace("Water deeply", "Safely water") })[0]).toMatch(/"Safely"/);
    // Words that only contain "safe" are fine.
    expect(tipWarnings({ title: "Keep a safeguard", summary: "x", body: long })).toEqual([]);
  });
  it("the blanks and the plain words of a tip", () => {
    expect(TIP_FILL_INS.map((f) => f.tag)).toEqual(["TOWNS", "PHONE", "OR_TEXT"]);
    expect(tipText("<h3>When</h3><p>Early &amp; often.&nbsp;</p>")).toBe("When Early & often.");
  });
});
