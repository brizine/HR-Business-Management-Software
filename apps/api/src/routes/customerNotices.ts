import type { FastifyPluginAsync } from "fastify";
import { and, asc, desc, eq, inArray, sql } from "drizzle-orm";
import { z } from "zod";
import { REVIEW_REQUEST_AUTOMATION_KEY, SERVICE_DONE_AUTOMATION_KEY, VISIT_REMINDER_AUTOMATION_KEY, customerName, reviewSeason, visitMessageOptionsSchema, partialOf } from "@crewdesk/shared";
import { db } from "../db";
import { automations, companies, customers, reviewRequests, serviceTypes, visits } from "../db/schema";
import { authenticate, requireRole } from "../lib/auth";
import { HttpError, parse } from "../lib/errors";
import { messageOptions, serviceSummary, summaryPhoto } from "../lib/serviceSummary";
import { sendStored } from "../lib/attachments";
import { ensureSystemAutomations } from "../lib/systemAutomations";
import { localDate } from "../lib/tz";

const AREA = "customers";

/**
 * Reminders, the "service completed" summary page and review requests: the office's choices for them, and the
 * review report (who was asked, and who clicked the link).
 */
const routes: FastifyPluginAsync = async (app) => {
  app.addHook("preHandler", authenticate);
  app.addHook("preHandler", requireRole("manager", AREA));
  const admin = { preHandler: requireRole("admin", AREA) };

  /** The choices, the review link, the services to pick from, and the three ready-made automations with their switches. */
  app.get("/options", async (req) => {
    const { companyId } = req.user;
    await ensureSystemAutomations(companyId);
    const [co] = await db.select({ d: companies.templateDefaults }).from(companies).where(eq(companies.id, companyId));
    const services = await db.select({ id: serviceTypes.id, name: serviceTypes.name }).from(serviceTypes)
      .where(and(eq(serviceTypes.companyId, companyId), eq(serviceTypes.kind, "service"))).orderBy(asc(serviceTypes.name));
    const own = await db.select({ id: automations.id, name: automations.name, enabled: automations.enabled, kind: automations.kind, key: automations.systemKey }).from(automations)
      .where(and(eq(automations.companyId, companyId), inArray(automations.systemKey, [VISIT_REMINDER_AUTOMATION_KEY, SERVICE_DONE_AUTOMATION_KEY, REVIEW_REQUEST_AUTOMATION_KEY])));
    const one = (key: string) => { const a = own.find((x) => x.key === key); return a ? { id: a.id, name: a.name, enabled: a.enabled, kind: a.kind } : null; };
    return {
      options: await messageOptions(companyId), reviewUrl: co?.d?.reviewUrl ?? null, services,
      automations: { reminder: one(VISIT_REMINDER_AUTOMATION_KEY), done: one(SERVICE_DONE_AUTOMATION_KEY), review: one(REVIEW_REQUEST_AUTOMATION_KEY) },
    };
  });

  app.put("/options", admin, async (req) => {
    const { companyId } = req.user;
    const body = parse(partialOf(visitMessageOptionsSchema).extend({
      reviewUrl: z.preprocess((v) => (typeof v === "string" && !v.trim() ? null : v), z.string().trim().url("Enter the whole address, starting with https://").max(500).regex(/^https?:\/\//i, "Enter the whole address, starting with https://").nullable()).optional(),
    }), req.body);
    const { reviewUrl, ...options } = body;
    if (options.reviewServiceIds?.length) {
      const ok = await db.select({ id: serviceTypes.id }).from(serviceTypes).where(and(eq(serviceTypes.companyId, companyId), inArray(serviceTypes.id, options.reviewServiceIds)));
      options.reviewServiceIds = options.reviewServiceIds.filter((id) => ok.some((s) => s.id === id));
    }
    if (Object.keys(options).length) await db.update(companies).set({ visitMessageOptions: sql`coalesce(${companies.visitMessageOptions}, '{}'::jsonb) || ${JSON.stringify(options)}::jsonb` }).where(eq(companies.id, companyId));
    if (reviewUrl !== undefined) await db.update(companies).set({ templateDefaults: sql`coalesce(${companies.templateDefaults}, '{}'::jsonb) || ${JSON.stringify({ reviewUrl })}::jsonb` }).where(eq(companies.id, companyId));
    const [co] = await db.select({ d: companies.templateDefaults }).from(companies).where(eq(companies.id, companyId));
    return { options: await messageOptions(companyId), reviewUrl: co?.d?.reviewUrl ?? null };
  });

  /** Review requests in a season: how many were asked and how many clicked, and each one. */
  app.get<{ Querystring: { season?: string } }>("/reviews", async (req) => {
    const { companyId } = req.user;
    const [co] = await db.select({ tz: companies.timezone }).from(companies).where(eq(companies.id, companyId));
    const thisSeason = reviewSeason(localDate(new Date(), co?.tz ?? "America/Chicago"));
    const seasons = (await db.selectDistinct({ s: reviewRequests.season }).from(reviewRequests).where(eq(reviewRequests.companyId, companyId))).map((r) => r.s);
    if (!seasons.includes(thisSeason)) seasons.push(thisSeason);
    seasons.sort().reverse();
    const season = /^\d{4}$/.test(req.query.season ?? "") ? req.query.season! : thisSeason;
    const where = and(eq(reviewRequests.companyId, companyId), eq(reviewRequests.season, season));
    const [n] = await db.select({
      asked: sql<number>`count(*)::int`, clicked: sql<number>`count(${reviewRequests.clickedAt})::int`,
      byText: sql<number>`count(*) filter (where ${reviewRequests.byText})::int`, byEmail: sql<number>`count(*) filter (where ${reviewRequests.byEmail})::int`,
    }).from(reviewRequests).where(where);
    const rows = await db.select({ r: reviewRequests, c: customers, title: visits.title, date: visits.date }).from(reviewRequests)
      .innerJoin(customers, eq(customers.id, reviewRequests.customerId)).leftJoin(visits, eq(visits.id, reviewRequests.visitId))
      .where(where).orderBy(desc(reviewRequests.sentAt)).limit(500);
    return {
      season, seasons, asked: n?.asked ?? 0, clicked: n?.clicked ?? 0, byText: n?.byText ?? 0, byEmail: n?.byEmail ?? 0,
      rows: rows.map(({ r, c, title, date }) => ({
        id: r.id, customerId: c.id, customer: customerName(c), visitId: r.visitId, service: title ?? null, serviceDate: date ?? null,
        sentAt: r.sentAt, byText: r.byText, byEmail: r.byEmail, clickedAt: r.clickedAt, clicks: r.clickCount,
      })),
    };
  });
};
export default routes;

/** The service summary page's data (no sign-in: the link's own code is the key). */
export const publicServiceRoutes: FastifyPluginAsync = async (app) => {
  app.get<{ Params: { token: string } }>("/:token", async (req) => {
    const s = await serviceSummary(req.params.token);
    if (!s) throw new HttpError(404, "This service summary isn't available. Call us if you need a copy.");
    return s;
  });
  /** One of the summary's photos (only the ones the summary lists). */
  app.get<{ Params: { token: string; fileId: string } }>("/:token/photos/:fileId", async (req, reply) => {
    const f = await summaryPhoto({ token: req.params.token }, req.params.fileId);
    if (!f) throw new HttpError(404, "Photo not found");
    return sendStored(reply, f, false);
  });
};

/** The link in a review request: counts the click, then sends them on to the company's review page. Public. */
export const reviewClickRoutes: FastifyPluginAsync = async (app) => {
  app.get<{ Params: { token: string } }>("/:token", async (req, reply) => {
    const token = req.params.token;
    const [r] = /^[A-Za-z0-9_-]{8,40}$/.test(token) ? await db.select({ id: reviewRequests.id, companyId: reviewRequests.companyId }).from(reviewRequests).where(eq(reviewRequests.token, token)) : [];
    if (!r) return reply.code(404).type("text/plain").send("This link isn't working any more.");
    const [co] = await db.select({ d: companies.templateDefaults }).from(companies).where(eq(companies.id, r.companyId));
    const to = co?.d?.reviewUrl ?? "";
    if (!/^https?:\/\//i.test(to)) return reply.code(404).type("text/plain").send("This link isn't working any more.");
    await db.update(reviewRequests).set({ clickCount: sql`${reviewRequests.clickCount} + 1`, clickedAt: sql`coalesce(${reviewRequests.clickedAt}, now())` }).where(eq(reviewRequests.id, r.id)).catch(() => {});
    return reply.header("cache-control", "no-store").redirect(to, 302);
  });
};
