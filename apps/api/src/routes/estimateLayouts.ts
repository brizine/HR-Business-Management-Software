import type { FastifyPluginAsync } from "fastify";
import { and, asc, eq, ne, sql } from "drizzle-orm";
import { z } from "zod";
import { cleanEstimateLayout, estimateLayoutSaveSchema, estimateLayoutSchema, fillLayoutText, type EstimateLayout } from "@crewdesk/shared";
import { db } from "../db";
import { estimateLayouts } from "../db/schema";
import { authenticate, requireRole } from "../lib/auth";
import { HttpError, notFound, parse } from "../lib/errors";
import { estimatePdf, type PdfEstimate } from "../lib/estimatePdf";
import { companyForPdf, sendPdf } from "./invoices";

/**
 * Resources → Estimate Layouts (see packages/shared/src/estimateLayout.ts): how estimates look, picked for email and
 * text on templates, estimates and prepay offers; one is the default for each. Customers & billing managers.
 */
type Row = typeof estimateLayouts.$inferSelect;
const uses = sql<number>`(
  (select count(*) from estimate_templates t where t.layout_id = estimate_layouts.id or t.text_layout_id = estimate_layouts.id)
  + (select count(*) from prepay_offers o where o.layout_id = estimate_layouts.id or o.text_layout_id = estimate_layouts.id)
  + (select count(*) from estimates e where (e.layout_id = estimate_layouts.id or e.text_layout_id = estimate_layouts.id) and e.status in ('draft','sent','changes'))
)::int`;
const view = (r: Row, n?: number) => ({ id: r.id, name: r.name, layout: cleanEstimateLayout(r.layout), isDefault: r.isDefault, isTextDefault: r.isTextDefault, updatedAt: r.updatedAt, uses: n ?? 0 });

/** A made-up estimate to preview a layout with: a season program, an add-on package and an add-on service. */
function sample(layout: EstimateLayout, offer: boolean, companyName: string): PdfEstimate {
  const round = (d: string) => ({ description: d, quantity: 1, unitPriceCents: 5200, visits: 1, taxRate: 0, amountCents: 5200, optional: false, included: true, recommended: false, packageId: "p1", packageName: "Eco Lawn Program" });
  const shrub = (d: string) => ({ description: d, quantity: 1, unitPriceCents: 6500, visits: 1, taxRate: 0, amountCents: 6500, optional: true, included: false, recommended: true, packageId: "p2", packageName: "Tree & Shrub Program" });
  const year = new Date().getFullYear() + 1;
  const values = { CUSTOMER_FIRST_NAME: "Pat", CUSTOMER_NAME: "Pat Sample", COMPANY_NAME: companyName, COMPANY_PHONE: "(405) 555-0100", ESTIMATE_VALID_UNTIL: `January 31, ${year}`, PREPAY_SAVINGS: "5%" };
  return {
    number: 1001, status: "sent", issueDate: `${year - 1}-11-30`, validUntil: `${year}-01-31`, poNumber: null, title: `Your ${year} Lawn Program`,
    customerName: "Pat Sample", customerNumber: 1042, billTo: ["12 Elm St", "Norman, OK 73069"], serviceAddress: "12 Elm St, Norman, OK 73069",
    lines: [
      round("Early Spring"), round("Late Spring"), round("Summer"), round("Fall"),
      shrub("Spring shrubs"), shrub("Summer shrubs"), shrub("Fall shrubs"),
      { description: "Grub control", quantity: 1, unitPriceCents: 8500, visits: 1, taxRate: 0, amountCents: 8500, optional: true, included: false, recommended: false },
    ],
    subtotalCents: 20800, discountCents: 0, discountPercent: 0, taxCents: 0, totalCents: 20800, taxName: "Sales tax",
    customerNotes: "Thank you for choosing us! Every application is guaranteed.", terms: "Service renews automatically each year. To make changes or cancel, call or email us.",
    acceptUrl: "https://example.com/estimate/sample", accepted: null,
    prepay: offer ? { savings: "5%", discountCents: 1040, prepaidCents: null } : null,
    layout: { ...layout, sections: layout.sections.map((s) => ({ ...s, heading: fillLayoutText(s.heading, values), body: fillLayoutText(s.body, values) })) },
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
    return rows.map(({ r, n }) => view(r, Number(n)));
  });
  app.get<{ Params: { id: string } }>("/:id", async (req) => view(await find(req.user.companyId, req.params.id)));

  app.post("/", async (req) => {
    const b = parse(estimateLayoutSaveSchema, req.body);
    const [r] = await db.insert(estimateLayouts).values({ companyId: req.user.companyId, name: b.name, layout: cleanEstimateLayout(b.layout), createdById: req.user.sub }).returning();
    return view(r);
  });
  app.put<{ Params: { id: string } }>("/:id", async (req) => {
    const b = parse(estimateLayoutSaveSchema, req.body);
    const r = await find(req.user.companyId, req.params.id);
    const [u] = await db.update(estimateLayouts).set({ name: b.name, layout: cleanEstimateLayout(b.layout), updatedAt: new Date() }).where(eq(estimateLayouts.id, r.id)).returning();
    return view(u);
  });
  app.post<{ Params: { id: string } }>("/:id/copy", async (req) => {
    const r = await find(req.user.companyId, req.params.id);
    const [c] = await db.insert(estimateLayouts).values({ companyId: r.companyId, name: `${r.name} (copy)`.slice(0, 80), layout: r.layout, createdById: req.user.sub }).returning();
    return view(c);
  });
  /** Gone: anything that used it uses the company's default instead. */
  app.delete<{ Params: { id: string } }>("/:id", async (req) => {
    const r = await find(req.user.companyId, req.params.id);
    await db.delete(estimateLayouts).where(eq(estimateLayouts.id, r.id));
    return { ok: true };
  });
  /** Makes it the company's default for email (and PDFs) or for text, or stops it being. */
  app.put<{ Params: { id: string } }>("/:id/default", async (req) => {
    const b = parse(z.object({ for: z.enum(["email", "text"]), on: z.boolean() }), req.body);
    const r = await find(req.user.companyId, req.params.id);
    const col = b.for === "email" ? "isDefault" : "isTextDefault";
    await db.transaction(async (tx) => {
      if (b.on) await tx.update(estimateLayouts).set({ [col]: false }).where(and(eq(estimateLayouts.companyId, r.companyId), ne(estimateLayouts.id, r.id)));
      await tx.update(estimateLayouts).set({ [col]: b.on, updatedAt: new Date() }).where(eq(estimateLayouts.id, r.id));
    });
    return view(await find(req.user.companyId, r.id));
  });

  /** A sample estimate's PDF in a layout (saved or not), for the editor's preview. */
  app.post("/preview-pdf", async (req, reply) => {
    const b = parse(z.object({ layout: estimateLayoutSchema, offer: z.boolean().default(true) }), req.body);
    const c = await companyForPdf(req.user.companyId);
    if (!c) throw new HttpError(404, "Company not found");
    return sendPdf(reply, await estimatePdf(c, sample(cleanEstimateLayout(b.layout), b.offer, c.name)), "Estimate-sample.pdf");
  });
};

export default routes;
