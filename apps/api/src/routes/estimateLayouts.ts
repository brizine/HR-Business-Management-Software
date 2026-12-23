import type { FastifyPluginAsync } from "fastify";
import { and, asc, eq, ne, sql } from "drizzle-orm";
import { z } from "zod";
import { SAMPLE_TEMPLATE_VARS, estimateDesignSchema, estimateLayoutDesignSaveSchema, type EmailDesign } from "@crewdesk/shared";
import { db } from "../db";
import { estimateLayouts } from "../db/schema";
import { authenticate, requireRole } from "../lib/auth";
import { HttpError, notFound, parse } from "../lib/errors";
import { cleanEstimateDesignForSave, designOf, imageLoader, pdfDesign } from "../lib/estimateLayouts";
import { estimatePdf, type PdfEstimate } from "../lib/estimatePdf";
import { templateVars } from "../lib/templates";
import { companyForPdf, sendPdf } from "./invoices";
import { binBy, binWith } from "../lib/binItems";

/**
 * Resources → Estimate Layouts (see packages/shared/src/estimateDesign.ts): designs made in the email template
 * builder with the estimate's own blocks, picked for email and text on templates, estimates and prepay offers; one is
 * the default for each. Customers & billing managers.
 */
type Row = typeof estimateLayouts.$inferSelect;
const uses = sql<number>`(
  (select count(*) from estimate_templates t where t.layout_id = estimate_layouts.id or t.text_layout_id = estimate_layouts.id)
  + (select count(*) from prepay_offers o where o.layout_id = estimate_layouts.id or o.text_layout_id = estimate_layouts.id)
  + (select count(*) from estimates e where (e.layout_id = estimate_layouts.id or e.text_layout_id = estimate_layouts.id) and e.status in ('draft','sent','changes'))
)::int`;
const view = async (r: Row, n?: number) => ({
  id: r.id, name: r.name, design: await designOf(r), isDefault: r.isDefault, isTextDefault: r.isTextDefault,
  isOfferDefault: r.isOfferDefault, isOfferTextDefault: r.isOfferTextDefault, updatedAt: r.updatedAt, uses: n ?? 0,
});
/** Which default a tick sets: estimates (email, text) or the estimates a prepay offer makes (email, text). */
const DEFAULT_COLS = { email: "isDefault", text: "isTextDefault", offerEmail: "isOfferDefault", offerText: "isOfferTextDefault" } as const;

/** A made-up estimate to preview a design with: a season program, an add-on package and an add-on service. */
const SAMPLE_NOTES = "Thank you for choosing us! Every application is guaranteed.";
const SAMPLE_TERMS = "Service renews automatically each year. To make changes or cancel, call or email us.";
function sample(design: EmailDesign, offer: boolean): PdfEstimate {
  const round = (d: string, timing: string) => ({ description: d, quantity: 1, unitPriceCents: 5200, visits: 1, taxRate: 0, amountCents: 5200, optional: false, included: true, recommended: false, packageId: "p1", packageName: "Eco Lawn Program", timing });
  const shrub = (d: string, timing: string) => ({ description: d, quantity: 1, unitPriceCents: 6500, visits: 1, taxRate: 0, amountCents: 6500, optional: true, included: false, recommended: true, packageId: "p2", packageName: "Tree & Shrub Program", timing });
  const year = new Date().getFullYear() + 1;
  return {
    number: 1001, status: "sent", issueDate: `${year - 1}-11-30`, validUntil: `${year}-01-31`, poNumber: null, title: `Your ${year} Lawn Program`,
    customerName: "Pat Sample", customerNumber: 1042, billTo: ["12 Elm St", "Norman, OK 73069"], serviceAddress: "12 Elm St, Norman, OK 73069",
    lines: [
      round("Early Spring", "Feb to Mar"), round("Late Spring", "Apr to May"), round("Summer", "Jun to Jul"), round("Fall", "Sep to Oct"),
      shrub("Spring shrubs", "Mar to Apr"), shrub("Summer shrubs", "Jun to Jul"), shrub("Fall shrubs", "Sep to Oct"),
      { description: "Grub control", quantity: 1, unitPriceCents: 8500, visits: 1, taxRate: 0, amountCents: 8500, optional: true, included: false, recommended: false },
    ],
    subtotalCents: 20800, discountCents: 0, discountPercent: 0, taxCents: 0, totalCents: 20800, taxName: "Sales tax",
    customerNotes: SAMPLE_NOTES, terms: SAMPLE_TERMS,
    acceptUrl: "https://example.com/estimate/sample", accepted: null,
    prepay: offer ? { savings: "5%", discountCents: 1040, prepaidCents: null } : null,
    design,
  };
}

const routes: FastifyPluginAsync = async (app) => {
  app.addHook("preHandler", authenticate);
  app.addHook("preHandler", requireRole("manager", "customers"));
  const find = async (companyId: string, id: string) => {
    if (!/^[0-9a-f-]{36}$/i.test(id)) notFound("Layout");
    const [r] = await db.select().from(estimateLayouts).where(and(eq(estimateLayouts.id, id), eq(estimateLayouts.companyId, companyId)));
    if (!r) notFound("Layout");
    return r;
  };

  app.get("/", async (req) => {
    const rows = await db.select({ r: estimateLayouts, n: uses }).from(estimateLayouts).where(eq(estimateLayouts.companyId, req.user.companyId)).orderBy(asc(sql`lower(${estimateLayouts.name})`));
    return Promise.all(rows.map(({ r, n }) => view(r, Number(n))));
  });
  app.get<{ Params: { id: string } }>("/:id", async (req) => view(await find(req.user.companyId, req.params.id)));

  app.post("/", async (req) => {
    const b = parse(estimateLayoutDesignSaveSchema, req.body);
    const [r] = await db.insert(estimateLayouts).values({ companyId: req.user.companyId, name: b.name, layout: cleanEstimateDesignForSave(b.design), createdById: req.user.sub }).returning();
    return view(r);
  });
  app.put<{ Params: { id: string } }>("/:id", async (req) => {
    const b = parse(estimateLayoutDesignSaveSchema, req.body);
    const r = await find(req.user.companyId, req.params.id);
    const [u] = await db.update(estimateLayouts).set({ name: b.name, layout: cleanEstimateDesignForSave(b.design), updatedAt: new Date() }).where(eq(estimateLayouts.id, r.id)).returning();
    return view(u);
  });
  app.post<{ Params: { id: string } }>("/:id/copy", async (req) => {
    const r = await find(req.user.companyId, req.params.id);
    const [c] = await db.insert(estimateLayouts).values({ companyId: r.companyId, name: `${r.name} (copy)`.slice(0, 80), layout: r.layout, createdById: req.user.sub }).returning();
    return view(c);
  });
  /**
   * To the recycle bin: anything that used it uses the company's default instead. One that was a default is kept as
   * an ordinary layout, so putting it back can't leave two defaults.
   */
  app.delete<{ Params: { id: string } }>("/:id", async (req) => {
    const r = await find(req.user.companyId, req.params.id);
    const wasDefault = r.isDefault || r.isTextDefault || r.isOfferDefault || r.isOfferTextDefault;
    await binWith(binBy(req), "template", `Estimate layout: ${r.name}`, wasDefault ? "Was a default: it comes back as an ordinary layout" : null, async (entry, tx) => {
      if (wasDefault) await tx.update(estimateLayouts).set({ isDefault: false, isTextDefault: false, isOfferDefault: false, isOfferTextDefault: false }).where(eq(estimateLayouts.id, r.id));
      await entry.take("estimate_layouts", [r.id]);
    });
    return { ok: true };
  });
  /** Makes it the company's default for email (and PDFs) or for text, or stops it being. */
  app.put<{ Params: { id: string } }>("/:id/default", async (req) => {
    const b = parse(z.object({ for: z.enum(["email", "text", "offerEmail", "offerText"]), on: z.boolean() }), req.body);
    const r = await find(req.user.companyId, req.params.id);
    const col = DEFAULT_COLS[b.for];
    await db.transaction(async (tx) => {
      if (b.on) await tx.update(estimateLayouts).set({ [col]: false }).where(and(eq(estimateLayouts.companyId, r.companyId), ne(estimateLayouts.id, r.id)));
      await tx.update(estimateLayouts).set({ [col]: b.on, updatedAt: new Date() }).where(eq(estimateLayouts.id, r.id));
    });
    return view(await find(req.user.companyId, r.id));
  });

  /** The sample estimate's PDF in a design (saved or not), for the builder's PDF view. */
  app.post("/preview-pdf", async (req, reply) => {
    const b = parse(z.object({ design: estimateDesignSchema, offer: z.boolean().default(true) }), req.body);
    const c = await companyForPdf(req.user.companyId);
    if (!c) throw new HttpError(404, "Company not found");
    // The company's own details, and made-up ones for the customer and the estimate.
    const vars = { ...SAMPLE_TEMPLATE_VARS, ...(await templateVars(req.user.companyId, {})), CUSTOMER_FIRST_NAME: "Pat", CUSTOMER_NAME: "Pat Sample", ESTIMATE_VALID_UNTIL: `January 31, ${new Date().getFullYear() + 1}`, PREPAY_SAVINGS: "5%",
      ESTIMATE_NUMBER: "1001", ESTIMATE_TITLE: `Your ${new Date().getFullYear() + 1} Lawn Program`, ESTIMATE_NOTES: SAMPLE_NOTES, ESTIMATE_TERMS: SAMPLE_TERMS };
    const design = pdfDesign(cleanEstimateDesignForSave(b.design), vars);
    return sendPdf(reply, await estimatePdf(c, { ...sample(design, b.offer), loadImage: imageLoader(req.user.companyId) }), "Estimate-sample.pdf");
  });
};

export default routes;
