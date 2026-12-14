import { describe, expect, it } from "vitest";
import {
  DEFAULT_ESTIMATE_LAYOUT, ESTIMATE_WORDS, cleanEstimateDesign, followUpWords, clearOnPdf, clearOnPhone, designAccent, designHas, emailDesignSchema, estimateDesignSchema, estimateStarters, hasPdfSettings, hasPhoneSettings, layoutToDesign, newBlock, newEstimateBlock,
  offPdf, pdfLayerDesign, phoneDesign, renderDesign, setOnPdf, setOnPhone, standardEstimateDesign,
} from "../src";

const company = { logoUrl: "https://crew.example.test/api/public/company/0a0a0a0a-0000-4000-8000-000000000000/logo", name: "Acme Lawn", phone: "(405) 555-0100", email: "office@acme.test", color: "#204080" };

describe("estimate designs", () => {
  it("starters are whole designs that pass the schema, with every estimate block once", () => {
    for (const s of estimateStarters(company)) {
      expect(estimateDesignSchema.safeParse(s.design).success, s.key).toBe(true);
      for (const t of ["est_header", "est_program", "est_addons", "est_totals", "est_accept"] as const) expect(designHas(s.design, t), `${s.key} ${t}`).toBe(true);
    }
    const band = estimateStarters(company).find((s) => s.key === "band")!.design;
    expect(designAccent(band)).toBe("#204080");
    expect(band.rows[0].p.contentBg).toBe("#204080");
    expect(band.rows[0].columns[0].blocks[0]).toMatchObject({ type: "image", p: { src: company.logoUrl } });
  });
  it("without a logo, the starters use the company's name", () => {
    const clean = estimateStarters({ ...company, logoUrl: null }).find((s) => s.key === "clean")!.design;
    expect(clean.rows[0].columns[0].blocks[0]).toMatchObject({ type: "title", p: { html: "Acme Lawn" } });
  });
  it("a layout from before the builder becomes a design that looks the same", () => {
    const d = layoutToDesign({ ...DEFAULT_ESTIMATE_LAYOUT, accent: "#aa3300", font: "serif", logo: { show: true, place: "right", size: "large" } }, company.logoUrl);
    expect(d.p).toMatchObject({ accent: "#aa3300", font: "Georgia" });
    expect(d.rows[0].columns[0].blocks[0]).toMatchObject({ type: "image", p: { align: "right", width: 55 } });
    expect(d.rows[1].columns[0].blocks.map((b) => b.type)).toEqual(["est_header", "est_offer", "est_program", "est_addons", "est_totals", "est_notes", "est_terms", "est_accept"]);
  });
  it("reads what's saved safely: a design, older settings, or anything else as the standard design", () => {
    expect(cleanEstimateDesign(standardEstimateDesign(), null).rows).toHaveLength(1);
    expect(cleanEstimateDesign({ sections: [] }, null).rows.at(-1)!.columns[0].blocks.at(-1)!.type).toBe("est_accept");
    expect(cleanEstimateDesign("nonsense", null)).toMatchObject({ v: 1 });
    // An HTML block isn't allowed in an estimate design.
    const bad = standardEstimateDesign();
    bad.rows[0].columns[0].blocks.push({ ...newBlock("html"), p: { html: "<b>x</b>" } });
    expect(estimateDesignSchema.safeParse(bad).success).toBe(false);
  });
  it("blocks saved before a setting existed get it at its default", () => {
    const d = standardEstimateDesign();
    const accept = d.rows[0].columns[0].blocks.find((b) => b.type === "est_accept")!;
    accept.p = { padTop: 4 };
    const opened = cleanEstimateDesign(d, null).rows[0].columns[0].blocks.find((b) => b.type === "est_accept")!;
    expect(opened.p).toMatchObject({ padTop: 4, acceptText: "Accept", paygText: "Pay As We Go", otherBg: "#ffffff", choices: true, radius: 8 });
  });
  it("an email made from a design leaves the estimate's blocks out", () => {
    const html = renderDesign(standardEstimateDesign());
    expect(html).not.toContain("est_");
  });
});

describe("phone-only settings (an estimate layout's Mobile view)", () => {
  const block = () => newEstimateBlock("est_header", { titleSize: 26, align: "left", hideOn: "" });

  it("a change on the Mobile view is kept for phones, and one set back to the computer's is dropped", () => {
    let b = setOnPhone(block(), { titleSize: 18, align: "center" });
    expect(b.p).toMatchObject({ titleSize: 26, align: "left" });
    expect(b.m).toEqual({ titleSize: 18, align: "center" });
    // Settings that already say which screen they're for stay one setting.
    b = setOnPhone(b, { hideOn: "mobile" });
    expect(b.p.hideOn).toBe("mobile");
    expect(b.m).not.toHaveProperty("hideOn");
    // The same as the computer's: no longer a phone setting.
    b = setOnPhone(b, { align: "left" });
    expect(b.m).toEqual({ titleSize: 18 });
    expect(clearOnPhone(b, ["titleSize"]).m).toBeUndefined();
  });

  it("a phone shows the computer's settings with the phone's over them, everywhere in the design", () => {
    const d = standardEstimateDesign();
    expect(hasPhoneSettings(d)).toBe(false);
    const b = d.rows[0].columns[0].blocks[0];
    d.rows[0].columns[0].blocks[0] = setOnPhone(b, { padLeft: 4 });
    d.rows[0].columns[0] = setOnPhone(d.rows[0].columns[0], { padRight: 2 });
    const withPhone = setOnPhone(d, { bg: "#eeeeee" });
    expect(hasPhoneSettings(withPhone)).toBe(true);
    const phone = phoneDesign(withPhone);
    expect(phone.p.bg).toBe("#eeeeee");
    expect(phone.rows[0].columns[0].p.padRight).toBe(2);
    expect(phone.rows[0].columns[0].blocks[0].p.padLeft).toBe(4);
    expect(hasPhoneSettings(phone)).toBe(false);
    // The computer's design is untouched.
    expect(withPhone.rows[0].columns[0].blocks[0].p.padLeft).toBe(b.p.padLeft);
  });

  it("a saved layout keeps its phone settings, without ones that already say which screen they're for", () => {
    const d = standardEstimateDesign();
    d.rows[0].columns[0].blocks[0] = { ...d.rows[0].columns[0].blocks[0], m: { titleSize: 18, hideOn: "mobile" } };
    d.rows[0] = { ...d.rows[0], m: { stack: false } };
    const saved = estimateDesignSchema.parse(JSON.parse(JSON.stringify(d)));
    expect(saved.rows[0].columns[0].blocks[0].m).toEqual({ titleSize: 18 });
    expect(saved.rows[0].m).toBeUndefined();
    expect(cleanEstimateDesign(saved, null).rows[0].columns[0].blocks[0].m).toEqual({ titleSize: 18 });
  });
});

describe("PDF-only settings (an estimate layout's PDF view)", () => {
  it("a change on the PDF view is kept for the PDF, apart from the computer's and the phone's", () => {
    let b = newEstimateBlock("est_header", { title: "TITLE" });
    b = setOnPhone(b, { titleSize: 18 });
    b = setOnPdf(b, { title: "PDF TITLE", padTop: 30 });
    expect(b.p.title).toBe("TITLE");
    expect(b.pdf).toEqual({ title: "PDF TITLE", padTop: 30 });
    expect(b.m).toEqual({ titleSize: 18 });
    // The same as the computer's: no longer the PDF's own; put back one at a time.
    b = setOnPdf(b, { padTop: b.p.padTop as number });
    expect(b.pdf).toEqual({ title: "PDF TITLE" });
    expect(clearOnPdf(b, ["title"]).pdf).toBeUndefined();
    // Settings only phones use stay the computer's.
    const r = setOnPdf({ p: { stack: true, bg: "#ffffff" } }, { stack: false, bg: "#eeeeee" });
    expect(r.p.stack).toBe(false);
    expect(r.pdf).toEqual({ bg: "#eeeeee" });
  });

  it("a block can be left off the PDF only, or put on it though hidden on computers", () => {
    let b = setOnPdf(newBlock("paragraph"), { hideOn: "pdf" });
    expect(b.p.hideOn).toBe("");
    expect(b.pdf).toEqual({ hideOn: "pdf" });
    expect(offPdf(pdfLayerDesign({ v: 1, p: {}, rows: [{ id: "r", p: {}, columns: [{ id: "c", span: 12, p: {}, blocks: [b] }] }] }).rows[0].columns[0].blocks[0].p)).toBe(true);
    b = setOnPdf(b, { hideOn: "" });
    expect(b.pdf).toBeUndefined();
    // Hidden on computers (which the PDF follows) but wanted on the PDF.
    let d = { ...newBlock("paragraph"), p: { ...newBlock("paragraph").p, hideOn: "desktop" } };
    expect(offPdf(d.p)).toBe(true);
    d = setOnPdf(d, { hideOn: "" });
    expect(d.pdf).toEqual({ hideOn: "" });
    expect(offPdf({ ...d.p, ...d.pdf })).toBe(false);
    expect(setOnPdf(d, { hideOn: "pdf" }).pdf).toBeUndefined();
  });

  it("the PDF shows the computer's settings with the PDF's over them; phones never see them", () => {
    const d = standardEstimateDesign();
    expect(hasPdfSettings(d)).toBe(false);
    const b = d.rows[0].columns[0].blocks[0];
    d.rows[0].columns[0].blocks[0] = setOnPhone(setOnPdf(b, { padLeft: 40 }), { padLeft: 4 });
    const withPdf = setOnPdf(d, { accent: "#123456" });
    expect(hasPdfSettings(withPdf)).toBe(true);
    const onPaper = pdfLayerDesign(withPdf);
    expect(onPaper.p.accent).toBe("#123456");
    expect(onPaper.rows[0].columns[0].blocks[0].p.padLeft).toBe(40);
    expect(hasPdfSettings(onPaper)).toBe(false);
    expect(onPaper.rows[0].columns[0].blocks[0].m).toBeUndefined();
    const phone = phoneDesign(withPdf);
    expect(phone.rows[0].columns[0].blocks[0].p.padLeft).toBe(4);
    expect(phone.p.accent).not.toBe("#123456");
  });

  it("a saved layout keeps its PDF settings, without phone-only ones or made-up hiding; email templates have none", () => {
    const d = standardEstimateDesign();
    d.rows[0].columns[0].blocks[0] = { ...d.rows[0].columns[0].blocks[0], pdf: { titleSize: 30, fullMobile: true } };
    d.rows[0] = { ...d.rows[0], pdf: { stack: false, hideOn: "mobile" } };
    d.rows[0].columns[0] = { ...d.rows[0].columns[0], pdf: { hideOn: "pdf" } };
    const saved = estimateDesignSchema.parse(JSON.parse(JSON.stringify(d)));
    expect(saved.rows[0].columns[0].blocks[0].pdf).toEqual({ titleSize: 30 });
    expect(saved.rows[0].pdf).toBeUndefined();
    expect(saved.rows[0].columns[0].pdf).toEqual({ hideOn: "pdf" });
    expect(cleanEstimateDesign(saved, null).rows[0].columns[0].blocks[0].pdf).toEqual({ titleSize: 30 });
    const email = emailDesignSchema.parse({ v: 1, p: {}, pdf: { bg: "#000000" }, rows: [] });
    expect(email).not.toHaveProperty("pdf");
  });
});

describe("the words after a button is pressed follow the button", () => {
  it("keeps the standard headings while the buttons keep theirs", () => {
    expect(followUpWords({})).toMatchObject({ acceptHeading: "Accept the Estimate", changesHeading: "Ask for Changes", declineHeading: "Decline the Estimate", changesLead: "You asked for changes", changesPrompt: "What would you like changed?" });
    expect(followUpWords({}).changesNote).toMatch(/updated estimate/);
    // The standard words typed in again (any case) are not a rename.
    expect(followUpWords({ changesText: "ask for changes", acceptText: "Accept" }).changesHeading).toBe("Ask for Changes");
  });
  it("heads each box with its button's new words", () => {
    const f = followUpWords({ changesText: "What can we help you with?", acceptText: "Sign me up", declineText: "<b>No thanks</b>" });
    expect(f.changesHeading).toBe("What can we help you with?");
    expect(f.acceptHeading).toBe("Sign me up");
    expect(f.declineHeading).toBe("No thanks");
    expect(f.changesLead).toBe("Your message");
    expect(f.changesPrompt).toBe("Your message");
    expect(f.changesNote).not.toMatch(/updated estimate/);
  });
  it("has a word for the lead-in once changes were asked for", () => {
    expect(ESTIMATE_WORDS.est_header.map((w) => w.k)).toEqual(expect.arrayContaining(["changesLead", "changesNote"]));
  });
});
