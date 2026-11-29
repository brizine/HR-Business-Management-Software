import { describe, expect, it } from "vitest";
import {
  DEFAULT_ESTIMATE_LAYOUT, cleanEstimateDesign, designAccent, designHas, estimateDesignSchema, estimateStarters, layoutToDesign, newBlock, renderDesign, standardEstimateDesign,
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
