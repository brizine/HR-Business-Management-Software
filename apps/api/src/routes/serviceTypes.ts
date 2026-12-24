import type { FastifyPluginAsync } from "fastify";
import { and, asc, eq, inArray, ne, sql } from "drizzle-orm";
import { z } from "zod";
import { missingOr, serviceTypeSchema } from "@crewdesk/shared";
import { db } from "../db";
import { serviceTypes, visitLines, visits } from "../db/schema";
import { companyToday, materialSummary, serviceProductLines } from "../lib/productCosts";
import { authenticate, requireRole } from "../lib/auth";
import { HttpError, parse } from "../lib/errors";
import { binBy, binOne } from "../lib/binItems";

const AREA = "customers" as const;
type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];

/** A name as it's compared: no case, no spaces at the ends, single spaces between words. */
const nameKey = (name: string) => name.trim().replace(/\s+/g, " ").toLowerCase();

/**
 * Two services can't share a name (it would be anyone's guess which one a work order, estimate or invoice line
 * means). Checked under a lock, so two quick saves can't both get through.
 */
async function checkName(tx: Tx, companyId: string, name: string, exceptId?: string) {
  await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${`service-names:${companyId}`}))`);
  const [same] = await tx.select({ id: serviceTypes.id, name: serviceTypes.name, active: serviceTypes.active, kind: serviceTypes.kind }).from(serviceTypes)
    .where(and(eq(serviceTypes.companyId, companyId), sql`lower(regexp_replace(btrim(${serviceTypes.name}), '[[:space:]]+', ' ', 'g')) = ${nameKey(name)}`, exceptId ? ne(serviceTypes.id, exceptId) : undefined))
    .limit(1);
  if (same) {
    // Services and products share the price list, so they share names too.
    const what = same.kind === "product" ? "product" : "service";
    throw new HttpError(400, same.active
      ? `There's already a ${what} called "${same.name}". Give this one another name, or change that one`
      : `There's already a ${what} called "${same.name}" (inactive). Turn that one back on instead, or give this one another name`);
  }
}

/** The services something refers to (work orders, estimates, invoices, packages, plans, templates, forms…): those can't be deleted. */
async function servicesInUse(companyId: string) {
  const r = await db.execute(sql`
    select st.id from service_types st where st.company_id = ${companyId} and (
      exists (select 1 from visit_lines x where x.service_type_id = st.id)
      or exists (select 1 from invoice_lines x where x.service_type_id = st.id)
      or exists (select 1 from estimate_lines x where x.service_type_id = st.id)
      or exists (select 1 from package_lines x where x.service_type_id = st.id)
      or exists (select 1 from visit_products x where x.service_type_id = st.id)
      or exists (select 1 from visit_forms x where st.id = any(x.service_type_ids))
      or exists (select 1 from level_billing_agreements x, jsonb_array_elements(x.services) e where x.company_id = st.company_id and e->>'serviceTypeId' = st.id::text)
      or exists (select 1 from estimate_templates x, jsonb_array_elements(x.lines) e where x.company_id = st.company_id and e->>'serviceTypeId' = st.id::text)
      or exists (select 1 from visit_series x, jsonb_array_elements(x.template->'lines') e where x.company_id = st.company_id and e->>'serviceTypeId' = st.id::text)
      or exists (select 1 from prepayments x, jsonb_array_elements(x.lines) e where x.company_id = st.company_id and e->>'serviceTypeId' = st.id::text)
    )`);
  return new Set((r.rows as { id: string }[]).map((x) => x.id));
}

/** The services price list. Managers in Customers & billing read it; admins change it. */
const routes: FastifyPluginAsync = async (app) => {
  app.addHook("preHandler", authenticate);
  app.addHook("preHandler", requireRole("manager", AREA));
  const admin = { preHandler: requireRole("admin", AREA) };

  app.get<{ Querystring: { all?: string } }>("/", async (req) => {
    const where = [eq(serviceTypes.companyId, req.user.companyId)];
    if (req.query.all !== "1") where.push(eq(serviceTypes.active, true));
    const rows = await db.select().from(serviceTypes).where(and(...where)).orderBy(asc(serviceTypes.sortOrder), asc(serviceTypes.name));
    const lines = await serviceProductLines(rows.map((r) => r.id), await companyToday(req.user.companyId));
    const used = req.query.all === "1" ? await servicesInUse(req.user.companyId) : null;
    // Each service with the products it applies and what they cost per 1,000 sq ft today.
    return rows.map((r) => ({
      ...r,
      ...(used ? { inUse: used.has(r.id) } : {}),
      products: (lines.get(r.id) ?? []).map((l) => ({
        id: l.id, productId: l.productId, productRateId: l.productRateId, startDate: l.startDate, endDate: l.endDate,
        productName: l.productName, rateName: l.rateName, amountPer1000: l.amountPer1000, unit: l.unit, costPer1000Cents: l.costPer1000Cents, applies: l.applies,
      })),
      ...materialSummary(lines.get(r.id)),
    }));
  });

  app.post("/", admin, async (req) => {
    // The application site is set in Chemical Tracking, not on the price list.
    const { applicationSite: _site, ...body } = parse(serviceTypeSchema, req.body);
    return db.transaction(async (tx) => {
      await checkName(tx, req.user.companyId, body.name);
      const [{ n }] = await tx.select({ n: sql<number>`coalesce(max(${serviceTypes.sortOrder}), -1)::int` }).from(serviceTypes).where(eq(serviceTypes.companyId, req.user.companyId));
      const [row] = await tx.insert(serviceTypes).values({ ...body, companyId: req.user.companyId, sortOrder: n + 1 }).returning();
      return row;
    });
  });

  app.put<{ Params: { id: string } }>("/:id", admin, async (req) => {
    const { applicationSite: _site, ...body } = parse(serviceTypeSchema, req.body);
    return db.transaction(async (tx) => {
      const [cur] = await tx.select({ name: serviceTypes.name, treatedArea: serviceTypes.treatedArea }).from(serviceTypes).where(and(eq(serviceTypes.id, req.params.id), eq(serviceTypes.companyId, req.user.companyId)));
      if (!cur) throw new HttpError(404, "Service not found");
      // A name kept as it was is fine (two that already share one can still be edited, to tell them apart).
      if (nameKey(cur.name) !== nameKey(body.name)) await checkName(tx, req.user.companyId, body.name, req.params.id);
      const [row] = await tx.update(serviceTypes).set(body).where(and(eq(serviceTypes.id, req.params.id), eq(serviceTypes.companyId, req.user.companyId))).returning();
      // What it treats changed: its lines on work orders not yet done follow, unless one was set to something else by hand.
      if (cur.treatedArea !== row.treatedArea) {
        await tx.update(visitLines).set({ treatedArea: row.treatedArea })
          .where(and(eq(visitLines.serviceTypeId, row.id), eq(visitLines.treatedArea, cur.treatedArea),
            inArray(visitLines.visitId, tx.select({ id: visits.id }).from(visits).where(and(eq(visits.companyId, req.user.companyId), inArray(visits.status, ["open", "on_site"]))))));
      }
      return row;
    });
  });

  /** Deletes a service nothing refers to (an extra copy made by mistake); one in use is made inactive instead. */
  app.delete<{ Params: { id: string } }>("/:id", admin, async (req) => {
    const [cur] = await db.select({ id: serviceTypes.id, name: serviceTypes.name }).from(serviceTypes).where(and(eq(serviceTypes.id, req.params.id), eq(serviceTypes.companyId, req.user.companyId)));
    if (!cur) throw new HttpError(404, "Service not found");
    if ((await servicesInUse(req.user.companyId)).has(cur.id)) throw new HttpError(400, `${cur.name} is used on work orders, estimates, invoices or packages, so it's kept. Mark it inactive instead`);
    // To the recycle bin, with the chemicals and mixes set on it.
    await binOne(binBy(req), "price_list", "service_types", cur.id, `Service: ${cur.name}`);
    return { ok: true };
  });

  /**
   * The customer-measured price (the instant estimate's) for every size-priced service at once: the same as regular, or
   * regular plus or minus a percent. A service with its own rate matrix keeps it unless `includeOwn`.
   */
  app.put("/online-pricing", admin, async (req) => {
    const b = parse(z.object({
      mode: z.enum(["same", "percent"]),
      percent: z.number(missingOr({ invalid: "Type the percent" })).min(-50, "At most 50% less").max(200, "At most 200% more").default(0),
      includeOwn: z.boolean().default(false),
    }), req.body);
    const sized = and(eq(serviceTypes.companyId, req.user.companyId), eq(serviceTypes.kind, "service"), ne(serviceTypes.pricing, "flat"));
    const rows = await db.update(serviceTypes).set({ onlinePricing: b.mode, onlinePercent: b.mode === "percent" ? b.percent : 0 })
      .where(b.includeOwn ? sized : and(sized, ne(serviceTypes.onlinePricing, "own"))).returning({ id: serviceTypes.id });
    const [{ own }] = await db.select({ own: sql<number>`count(*)::int` }).from(serviceTypes).where(and(sized, eq(serviceTypes.onlinePricing, "own")));
    return { changed: rows.length, keptOwn: own };
  });

  app.put("/order", admin, async (req) => {
    const { ids } = parse(z.object({ ids: z.array(z.string().guid()).max(500) }), req.body);
    await db.transaction(async (tx) => {
      for (const [i, id] of ids.entries()) {
        await tx.update(serviceTypes).set({ sortOrder: i }).where(and(eq(serviceTypes.id, id), eq(serviceTypes.companyId, req.user.companyId)));
      }
    });
    return { ok: true };
  });
};

export default routes;
