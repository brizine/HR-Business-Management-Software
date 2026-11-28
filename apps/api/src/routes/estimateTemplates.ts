import type { FastifyPluginAsync } from "fastify";
import { and, asc, eq, inArray } from "drizzle-orm";
import { z } from "zod";
import { estimateTemplateSchema, lineIncluded, type EstimateTemplateInput } from "@crewdesk/shared";
import { db } from "../db";
import { estimateLines, estimateTemplates, estimates, packages, serviceTypes } from "../db/schema";
import { authenticate, requireRole } from "../lib/auth";
import { HttpError, notFound, parse } from "../lib/errors";

type Row = typeof estimateTemplates.$inferSelect;

/**
 * Estimate templates (Resources → Estimate Templates): a package and add-on services ready to quote. Used on a new
 * estimate ("Start from template"), priced from the property's lawn size; or saved from an estimate.
 */
async function check(companyId: string, b: EstimateTemplateInput) {
  if (b.packageId) {
    const [p] = await db.select({ id: packages.id }).from(packages).where(and(eq(packages.id, b.packageId), eq(packages.companyId, companyId)));
    if (!p) throw new HttpError(400, "That package doesn't exist");
  }
  const ids = [...new Set(b.lines.map((l) => l.serviceTypeId).filter((x): x is string => !!x))];
  if (ids.length) {
    const found = await db.select({ id: serviceTypes.id }).from(serviceTypes).where(and(eq(serviceTypes.companyId, companyId), inArray(serviceTypes.id, ids)));
    if (found.length !== ids.length) throw new HttpError(400, "One of those services isn't on the price list");
  }
}
const values = (b: EstimateTemplateInput) => ({
  name: b.name, title: b.title ?? null, packageId: b.packageId ?? null,
  lines: b.lines.map((l) => ({ serviceTypeId: l.serviceTypeId ?? null, description: l.description, quantity: l.quantity, unitPriceCents: l.unitPriceCents ?? null, visits: l.visits, optional: l.optional, selected: l.optional ? l.selected : true, recommended: l.recommended })),
  customerNotes: b.customerNotes ?? null, terms: b.terms ?? null, validDays: b.validDays ?? null,
  depositMode: b.depositMode, depositKind: b.depositMode === "custom" ? b.depositKind ?? null : null, depositValue: b.depositMode === "custom" ? b.depositValue ?? null : null, active: b.active,
});
async function views(companyId: string, rows: Row[]) {
  const pk = await db.select({ id: packages.id, name: packages.name, active: packages.active }).from(packages).where(eq(packages.companyId, companyId));
  return rows.map((t) => ({ ...t, package: t.packageId ? pk.find((p) => p.id === t.packageId) ?? null : null }));
}

const routes: FastifyPluginAsync = async (app) => {
  app.addHook("preHandler", authenticate);
  app.addHook("preHandler", requireRole("manager", "customers"));

  app.get<{ Querystring: { active?: string } }>("/", async (req) => {
    const rows = await db.select().from(estimateTemplates)
      .where(and(eq(estimateTemplates.companyId, req.user.companyId), req.query.active === "1" ? eq(estimateTemplates.active, true) : undefined))
      .orderBy(asc(estimateTemplates.sortOrder), asc(estimateTemplates.name));
    return views(req.user.companyId, rows);
  });

  app.post("/", async (req) => {
    const b = parse(estimateTemplateSchema, req.body);
    await check(req.user.companyId, b);
    const [t] = await db.insert(estimateTemplates).values({ companyId: req.user.companyId, ...values(b), createdById: req.user.sub }).returning();
    return (await views(req.user.companyId, [t]))[0];
  });

  app.put<{ Params: { id: string } }>("/:id", async (req) => {
    const b = parse(estimateTemplateSchema, req.body);
    await check(req.user.companyId, b);
    const [t] = await db.update(estimateTemplates).set({ ...values(b), updatedAt: new Date() })
      .where(and(eq(estimateTemplates.id, req.params.id), eq(estimateTemplates.companyId, req.user.companyId))).returning();
    if (!t) notFound("Template");
    return (await views(req.user.companyId, [t]))[0];
  });

  app.delete<{ Params: { id: string } }>("/:id", async (req) => {
    const r = await db.delete(estimateTemplates).where(and(eq(estimateTemplates.id, req.params.id), eq(estimateTemplates.companyId, req.user.companyId))).returning({ id: estimateTemplates.id });
    if (!r.length) notFound("Template");
    return { ok: true };
  });

  /**
   * An estimate saved as a template: its title, package, notes, terms, deposit and days good for; its other lines as
   * add-ons. A line from the price list is priced from each property's lawn size when used; a custom line keeps its price.
   */
  app.post<{ Params: { estimateId: string } }>("/from-estimate/:estimateId", async (req) => {
    const { name } = parse(z.object({ name: z.string().trim().min(1, "Name the template").max(120) }), req.body);
    const [e] = await db.select().from(estimates).where(and(eq(estimates.id, req.params.estimateId), eq(estimates.companyId, req.user.companyId)));
    if (!e) notFound("Estimate");
    const lines = await db.select().from(estimateLines).where(eq(estimateLines.estimateId, e.id)).orderBy(asc(estimateLines.sortOrder));
    const packageId = lines.find((l) => l.packageId)?.packageId ?? null;
    const validDays = e.validUntil ? Math.max(1, Math.round((Date.parse(e.validUntil) - Date.parse(e.issueDate)) / 86_400_000)) : null;
    const body = parse(estimateTemplateSchema, {
      name, title: e.title, packageId, customerNotes: e.customerNotes, terms: e.terms, validDays: validDays && validDays <= 365 ? validDays : null,
      depositMode: e.depositMode, depositKind: e.depositKind, depositValue: e.depositValue,
      lines: lines.filter((l) => !l.packageRoundId).map((l) => ({
        serviceTypeId: l.serviceTypeId, description: l.description, quantity: l.quantity, unitPriceCents: l.serviceTypeId ? null : l.unitPriceCents, visits: l.visits,
        optional: l.optional, selected: lineIncluded(l, null), recommended: l.recommended,
      })),
    });
    const [t] = await db.insert(estimateTemplates).values({ companyId: req.user.companyId, ...values(body), createdById: req.user.sub }).returning();
    return (await views(req.user.companyId, [t]))[0];
  });
};

export default routes;
