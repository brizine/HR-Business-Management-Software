import { describe, expect, it } from "vitest";
import {
  PAGE_DESIGN_CSS, TIP_BLOCK_DEFAULTS, TIP_FILL_INS, TIP_HIDDEN_BLOCKS, TIP_SUMMARY_MAX, atTipWidth, emptyTipDesign, newBlock, newRow, pageHref, renderPageDesign, seasonOfDay, seasonOfMonth,
  tipDesignFromHtml, tipInSeason, tipOrderSchema, tipPictureId, tipSchema, tipSeasonWords, tipSlug, tipText, tipWarnings, type Block, type BlockType, type EmailDesign,
} from "../src";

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

describe("a tip built in the builder", () => {
  const PIC = "https://crewdesk.example/api/public/email-image/0b1c2d3e-4f50-4a61-8b72-93a4b5c6d7e8";
  const block = (type: BlockType, p: Record<string, string | number | boolean> = {}): Block => ({ ...newBlock(type), p: { ...newBlock(type).p, ...(TIP_BLOCK_DEFAULTS[type] ?? {}), ...p } });
  const design = (...columns: Block[][]): EmailDesign => {
    const row = newRow(columns.map(() => 12 / columns.length), []);
    row.columns.forEach((c, i) => { c.blocks = columns[i]; });
    return { ...emptyTipDesign(), rows: [row] };
  };
  const ours = (src: string) => (src === PIC ? { src, width: 1600, height: 1200 } : null);
  const page = (d: EmailDesign) => renderPageDesign(d, { pictures: ours, topHeading: 2 });

  it("is drawn for a web page: columns that stack on a phone, headings under the tip's title, the page's own typeface", () => {
    const html = page(design(
      [block("title", { html: "Set the Deck", level: "h1" }), block("title", { html: "Then Mow", level: "h3" }), block("paragraph", { html: "<p>One.</p><p>Two.</p>" })],
      [block("list", { html: "<ul><li>Sharpen</li></ul>" }), block("divider"), block("spacer"), block("table")],
    ));
    expect(html).toMatch(/^<div class="cdp"><div class="cdp-row cdp-stack" style="align-items:flex-start">/);
    expect(html.match(/<div class="cdp-col" style="width:50%;/g)).toHaveLength(2);
    // Three columns of a third each; a narrow one beside a wide one.
    expect(page(design([block("paragraph")], [block("paragraph")], [block("paragraph")])).match(/style="width:33\.33%;/g)).toHaveLength(3);
    expect(html).toMatch(/<h2 style="margin:0;font-size:22px;font-weight:700;color:#555555;[^"]*">Set the Deck<\/h2>/);
    expect(html).toMatch(/<h4 [^>]*>Then Mow<\/h4>/);
    expect(html).toContain('<p style="margin:0 0 16px 0">One.</p><p style="margin:0">Two.</p>');
    expect(html).toContain("font-size:16px");
    expect(html).not.toContain("font-family");
    expect(html).toContain("<li>Sharpen</li>");
    expect(html).toContain("Add header text");
    // The style sheet that goes with it stacks the columns on a phone.
    expect(PAGE_DESIGN_CSS).toMatch(/max-width:700px\)\{\.cdp-stack\{display:block\}\.cdp-stack>\.cdp-col\{width:100%!important\}/);
    // A typeface picked for a block is kept.
    expect(page(design([block("paragraph", { html: "<p>x</p>", font: "Georgia" })]))).toContain("font-family:Georgia");
    // Nothing to show is nothing at all.
    expect(page(emptyTipDesign())).toBe("");
    expect(page(design([block("spacer")]))).not.toBe("");
    expect(page(design([block("html", { html: "<p>raw</p>" })]))).toBe("");
  });

  it("shows only pictures the page can vouch for, with their size, and leaves off what a web page can't use", () => {
    const html = page(design([
      block("image", { src: PIC, alt: 'A "striped" lawn', autoWidth: false, width: 50, href: "/weed-control/", fullMobile: true }),
      block("image", { src: "https://elsewhere.example/pic.jpg", alt: "Not ours" }),
      block("image", { src: "javascript:alert(1)" }),
      block("button", { text: "Get an estimate", href: "/free-estimate/" }),
      block("button", { text: "Goes nowhere", href: "" }),
      block("button", { text: "Runs", href: "javascript:alert(1)" }),
      block("html", { html: "<script>alert(1)</script>" }), block("social"), block("menu"), block("icons"),
      block("video", { url: "https://www.youtube.com/watch?v=abcdefghijk" }),
    ]));
    expect(html).toContain(`<a href="/weed-control/" style="text-decoration:none"><img src="${PIC}" alt="A &quot;striped&quot; lawn" width="1600" height="1200" loading="lazy" decoding="async" class="cd-full-m" style="display:inline-block;max-width:100%;height:auto;width:50%;border:0"></a>`);
    expect(html.match(/<img /g)).toHaveLength(1);
    expect(html).toMatch(/<a href="\/free-estimate\/" style="display:inline-block;[^"]*background:#4e7e0c;[^"]*">Get an estimate<\/a>/);
    expect(html).toContain('<a href="https://www.youtube.com/watch?v=abcdefghijk">▶ Watch the video</a>');
    expect(html).not.toMatch(/elsewhere|javascript|script|Goes nowhere|Runs|facebook|youtube\.com\/vi/);
    expect(TIP_HIDDEN_BLOCKS).toEqual(["html", "social", "icons", "menu"]);
    expect([pageHref("/weed-control/"), pageHref("https://example.com/a"), pageHref("tel:+14055550100"), pageHref("//evil.example"), pageHref("javascript:x"), pageHref("weed-control")]).toEqual(["/weed-control/", "https://example.com/a", "tel:+14055550100", "", "", ""]);
    expect(tipPictureId(PIC)).toBe("0b1c2d3e-4f50-4a61-8b72-93a4b5c6d7e8");
    expect(tipPictureId("https://elsewhere.example/pic.jpg")).toBeNull();
    expect(tipPictureId(`${PIC}/more`)).toBeNull();
  });

  it("a tip of plain formatted text opens as blocks that look like the site", () => {
    const d = tipDesignFromHtml('<h3>When</h3><p>Early. <a href="/eco-lawn-service/">Our program</a>.</p><p>Often.</p><ul><li>One</li></ul><hr><h2>Then</h2>');
    const blocks = d.rows[0].columns[0].blocks;
    expect(blocks.map((b) => b.type)).toEqual(["title", "paragraph", "list", "divider", "title"]);
    expect(blocks.map((b) => b.p.level).filter(Boolean)).toEqual(["h2", "h2"]);
    expect(blocks[1].p).toMatchObject({ html: '<p>Early. <a href="/eco-lawn-service/">Our program</a>.</p><p>Often.</p>', size: 16, lineHeight: 1.75, color: "#666666", padLeft: 0, padRight: 0 });
    expect(d.rows).toHaveLength(1);
    expect(d.p.width).toBe(900);
    // A tip built when the builder drew tips narrower opens at today's width, its blocks untouched.
    const older = { ...d, p: { ...d.p, width: 680 } };
    expect(atTipWidth(older).p.width).toBe(900);
    expect(atTipWidth(older).rows).toBe(older.rows);
    expect(atTipWidth(d)).toBe(d);
    // Drawn again, the words and the heading's place are what they were.
    const html = page(d);
    expect(html).toMatch(/<h3 [^>]*>When<\/h3>/);
    expect(html).toContain('<a style="color:#4e7e0c;text-decoration:underline" href="/eco-lawn-service/">Our program</a>');
    expect(tipDesignFromHtml(" ").rows).toEqual([]);
  });

  it("is saved as a design or as plain words, but not as nothing", () => {
    const good = { title: "How High to Mow", summary: "The mowing height that keeps Bermuda thick through an Oklahoma summer.", seasons: [] };
    expect(tipSchema.safeParse({ ...good, design: design([block("paragraph", { html: "<p>x</p>" })]) }).success).toBe(true);
    expect(tipSchema.safeParse({ ...good, body: "<p>x</p>" }).success).toBe(true);
    const none = tipSchema.safeParse(good);
    expect(none.success).toBe(false);
    expect(none.error?.issues[0].message).toBe("Write the tip");
    expect(tipSchema.safeParse({ ...good, body: " " }).success).toBe(false);
    expect(tipSchema.safeParse({ ...good, design: { v: 1, p: {}, rows: [{ id: "r", p: {}, columns: [{ id: "c", span: 12, p: {}, blocks: [{ id: "b", type: "est_header", p: {} }] }] }] } }).success).toBe(false);
  });

  it("things worth a second look in a built tip: its words, its pictures and its buttons", () => {
    const long = `<p>${"Water deeply and early in the morning. ".repeat(12)}</p>`;
    const fine = design([block("paragraph", { html: long }), block("image", { src: PIC, alt: "A sprinkler at sunrise" }), block("button", { text: "Estimate", href: "/free-estimate/" })]);
    expect(tipWarnings({ title: "Watering", summary: "When to water.", design: fine })).toEqual([]);
    const w = tipWarnings({ title: "Watering", summary: "When to water.", design: design([
      block("paragraph", { html: long.replace("Water deeply", "It is safe to water") }), block("image", { src: PIC, alt: " " }), block("image", { src: "https://elsewhere.example/pic.jpg", alt: "x" }),
      block("button", { text: "Estimate", href: "" }), block("social"),
    ]) });
    expect(w).toHaveLength(5);
    expect(w[0]).toMatch(/It says "safe"/);
    expect(w[1]).toMatch(/another website's address/);
    expect(w[2]).toMatch(/Alternate text/);
    expect(w[3]).toMatch(/button has no link/);
    expect(w[4]).toMatch(/for emails/);
    // A picture block with nothing in it yet says nothing; a tip of only a picture is short.
    expect(tipWarnings({ title: "Watering", summary: "When to water.", design: design([block("paragraph", { html: long }), block("image")]) })).toEqual([]);
    expect(tipWarnings({ title: "Watering", summary: "When to water.", design: design([block("image", { src: PIC, alt: "A lawn" })]) })).toEqual([expect.stringMatching(/short/)]);
  });
});

describe("the tips dragged into order", () => {
  it("is a list of tips, top first: at least one, and no more than a company keeps", () => {
    const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
    expect(tipOrderSchema.parse({ ids: [id(2), id(1)] }).ids).toEqual([id(2), id(1)]);
    expect(tipOrderSchema.safeParse({ ids: [] }).success).toBe(false);
    expect(tipOrderSchema.safeParse({ ids: ["first"] }).success).toBe(false);
    expect(tipOrderSchema.safeParse({ ids: Array.from({ length: 61 }, (_, i) => id(i)) }).success).toBe(false);
    expect(tipOrderSchema.safeParse({}).success).toBe(false);
  });
});

describe("a tip's phone-only settings (the builder's Mobile view)", () => {
  const own = "https://api.test/public/email-image/0a1b2c3d-0000-4000-8000-000000000001";
  const longWords = `<p>${"Water early in the morning so the grass dries before the evening. ".repeat(6)}</p>`;
  const tipOf = (...blocks: Block[]): EmailDesign => ({ ...emptyTipDesign(), rows: [newRow([12], blocks)] });
  const b = (type: BlockType, p: Record<string, string | number | boolean>, m?: Record<string, string | number | boolean>): Block => ({ ...newBlock(type), p: { ...newBlock(type).p, ...p }, ...(m ? { m } : {}) });

  it("checks the phone's own picture and words too, and counts the words once", () => {
    const design = tipOf(b("paragraph", { html: longWords }, { html: `${longWords}<p>Ask {{FIRST_NAME}}.</p>` }), b("image", { src: own, alt: "A lawn" }, { src: "https://elsewhere.test/a.jpg" }));
    const w = tipWarnings({ title: "Watering", summary: "When to water.", design });
    expect(w.some((x) => /another website's address/.test(x))).toBe(true);
    expect(w.some((x) => /\{\{FIRST_NAME\}\}/.test(x))).toBe(true);
    // A short tip isn't made long by its phone copy.
    const short = tipOf(b("paragraph", { html: "<p>Water early.</p>" }, { html: longWords }));
    expect(tipWarnings({ title: "Watering", summary: "When to water.", design: short }).some((x) => /It's short/.test(x))).toBe(true);
  });
});
