import type { FastifyPluginAsync } from "fastify";
import { and, asc, count, eq, inArray, isNull, ne, or, sql } from "drizzle-orm";
import { z } from "zod";
import {
  BACK_REASON_LABELS, DEFAULT_TWO_TECH_PERCENT, NOTIFY_BEFORE, PINNED_VIEWS_MAX, hasRole, savedViewPinSchema, savedViewSchema, savedViewUpdateSchema, waitBackSchema, waitBulkSchema, waitScheduleSchema,
} from "@crewdesk/shared";
import { trackDefaults } from "../lib/companyDefaults";
import { db } from "../db";
import { followTruckDay, truckPeopleOn } from "../lib/truckDays";
import { companies, crewMembers, crews, customers, properties, savedViewPins, savedViews, visitAssignees, visits } from "../db/schema";
import { authenticate, requireRole, roleIn } from "../lib/auth";
import { customerInCompany } from "../lib/crm";
import { HttpError, parse } from "../lib/errors";
import { billingSettings } from "../lib/invoices";
import { companyToday } from "../lib/payRates";
import { visitTeller, type VisitNotice } from "../lib/visitNotices";
import { learnedCrewFactor, waitingList, workload } from "../lib/waitlist";
import { binBy, binOne, binVisits } from "../lib/binItems";
import { refreshRoutes, unrouteIn } from "../lib/dispatch";

const AREA = "customers" as const;

/** The waiting list (Crewdesk plan): everything that needs doing with no date yet, and scheduling it. */
const routes: FastifyPluginAsync = async (app) => {
  app.addHook("preHandler", authenticate);
  app.addHook("preHandler", requireRole("manager", AREA));

  app.get<{ Querystring: { upcoming?: string } }>("/", async (req) => {
    const list = await waitingList(req.user.companyId, { upcoming: req.query.upcoming === "1" });
    const crewRows = await db.select({ id: crews.id, name: crews.name, color: crews.color, dailyHours: crews.dailyHours }).from(crews)
      .where(and(eq(crews.companyId, req.user.companyId), eq(crews.active, true))).orderBy(crews.name);
    return { ...list, crews: crewRows };
  });

  /** Hours booked per crew for each day from `from` (7 days), against their hours. */
  app.get<{ Querystring: { from?: string; days?: string } }>("/workload", async (req) => {
    const from = req.query.from && /^\d{4}-\d{2}-\d{2}$/.test(req.query.from) ? req.query.from : await companyToday(req.user.companyId);
    return workload(req.user.companyId, from, Math.min(14, Math.max(1, Number(req.query.days) || 7)));
  });

  /**
   * Edit work orders: puts the selection on a date (and crew, window). Refuses ones that need a card
   * on file, and ones before their eligible-from date unless a reason is given (it's recorded).
   */
  app.post("/schedule", async (req) => {
    const b = parse(waitScheduleSchema, req.body);
    const { companyId, sub } = req.user;
    if (b.crewId) {
      const [c] = await db.select({ id: crews.id }).from(crews).where(and(eq(crews.id, b.crewId), eq(crews.companyId, companyId)));
      if (!c) throw new HttpError(400, "That truck isn't in your company");
    }
    const { rows } = await waitingList(companyId, { ids: b.visitIds });
    if (rows.length !== b.visitIds.length) throw new HttpError(404, "Some of those work orders weren't found");
    const closed = rows.filter((r) => r.status !== "open");
    if (closed.length) throw new HttpError(400, `${closed.length} of those ${closed.length === 1 ? "is" : "are"} already done or skipped`);
    const needCard = rows.filter((r) => r.needsCard);
    if (needCard.length) throw new HttpError(409, `No card on file for ${[...new Set(needCard.map((r) => r.customer.name))].slice(0, 5).join(", ")}${needCard.length > 5 ? "…" : ""}. Add one, or turn the requirement off for them, first`);
    const early = rows.filter((r) => r.eligible && b.date < r.eligible);
    if (early.length && !b.earlyReason) {
      throw new HttpError(400, `${early.length} ${early.length === 1 ? "isn't" : "aren't"} eligible until later (minimum days since the last service). Give a reason to schedule ${early.length === 1 ? "it" : "them"} early`);
    }
    // The truck's people that day (a helper added, someone off).
    const members = b.crewId ? await truckPeopleOn(db, companyId, b.crewId, b.date) : [];
    await db.transaction(async (tx) => {
      for (const r of rows) {
        const isEarly = early.some((e) => e.id === r.id);
        await tx.update(visits).set({
          date: b.date, endDate: null, waitingSince: null, backReason: null, pendingDispatch: b.pending,
          ...(b.crewId !== undefined ? { crewId: b.crewId ?? null } : {}),
          ...(b.windowStart !== undefined ? { windowStart: b.windowStart ?? null, windowEnd: b.windowStart ? b.windowEnd ?? null : null } : {}),
          ...(isEarly ? { earlyReason: b.earlyReason!, earlyById: sub, earlyAt: new Date() } : {}),
          updatedAt: new Date(),
        }).where(eq(visits.id, r.id));
        // A new crew's people do it (as on the dispatch board); with the same crew, its people fill in only when nobody was picked.
        const crewChanged = !!b.crewId && b.crewId !== r.crewId;
        if (crewChanged) await tx.delete(visitAssignees).where(eq(visitAssignees.visitId, r.id));
        if (members.length) {
          const has = crewChanged ? [] : await tx.select({ id: visitAssignees.employeeId }).from(visitAssignees).where(eq(visitAssignees.visitId, r.id));
          if (!has.length) await tx.insert(visitAssignees).values(members.map((employeeId) => ({ visitId: r.id, employeeId }))).onConflictDoNothing();
        }
        if (b.makePreferred && b.crewId) await tx.update(properties).set({ preferredCrewId: b.crewId }).where(eq(properties.id, r.property.id));
      }
      // Kept on the same truck with its usual people: that day's people instead.
      await followTruckDay(tx, companyId, rows.filter((r) => !(b.crewId && b.crewId !== r.crewId)).map((r) => ({ visitId: r.id, crewId: b.crewId ?? r.crewId, from: r.date ?? null, to: b.date })));
    });
    // Each customer hears the way they asked: a text or an email for each work order; the ones to call are listed.
    const teller = visitTeller(companyId, sub);
    // Pending dispatch: nobody hears yet; confirming the day sends the notices.
    if (b.notify && !b.pending) {
      for (const r of rows) {
        const pref = (await db.select({ p: properties.notifyBefore }).from(properties).where(eq(properties.id, r.property.id)))[0]?.p ?? r.customer.notifyBefore;
        // The company's "Reschedule" templates; the work order's new day and arrival window fill them in.
        const notice: VisitNotice = { change: "scheduled", visitId: r.id };
        await teller.tell(pref, r.customer, notice);
        await teller.tellContacts(r.property.id, notice);
      }
    }
    return { scheduled: rows.length, early: early.length, ...teller.told };
  });

  /** Back to the waiting list (rain, no access…), with the reason. */
  app.post("/back", async (req) => {
    const b = parse(waitBackSchema, req.body);
    const rows = await db.select({ id: visits.id, status: visits.status }).from(visits).where(and(eq(visits.companyId, req.user.companyId), inArray(visits.id, b.visitIds)));
    if (rows.length !== b.visitIds.length) throw new HttpError(404, "Some of those work orders weren't found");
    if (rows.some((r) => r.status === "completed")) throw new HttpError(400, "Completed work orders can't go back to the waiting list");
    if (rows.some((r) => r.status === "cancelled")) throw new HttpError(400, "Cancelled work orders come back with Bring back, on the customer's page");
    if (rows.some((r) => r.status === "held")) throw new HttpError(400, "Work orders on hold come back when their package is resumed");
    const reason = `${BACK_REASON_LABELS[b.reason]}${b.note ? `: ${b.note}` : ""}`;
    await db.update(visits).set({
      date: null, endDate: null, startTime: null, endTime: null, status: "open", startedAt: null, waitingSince: new Date(), backReason: reason, updatedAt: new Date(),
      // A started job goes back not started, keeping the minutes already worked on it (not the time it stood stopped).
      workedBeforeMinutes: sql`case when ${visits.status} = 'on_site' and ${visits.pausedAt} is null and ${visits.startedAt} is not null
        then ${visits.workedBeforeMinutes} + greatest(0, extract(epoch from now() - coalesce(${visits.resumedAt}, ${visits.startedAt})) / 60) else ${visits.workedBeforeMinutes} end`,
      pausedAt: null, resumedAt: null, pauseReason: null,
    })
      .where(and(eq(visits.companyId, req.user.companyId), inArray(visits.id, b.visitIds)));
    return { moved: rows.length };
  });

  /** Skip, delete or set the priority of the selection. */
  app.post("/bulk", async (req) => {
    const b = parse(waitBulkSchema, req.body);
    const { companyId, sub } = req.user;
    const rows = await db.select({ id: visits.id, status: visits.status, invoiceId: visits.invoiceId }).from(visits).where(and(eq(visits.companyId, companyId), inArray(visits.id, b.visitIds)));
    if (rows.length !== b.visitIds.length) throw new HttpError(404, "Some of those work orders weren't found");
    const open = rows.filter((r) => r.status === "open").map((r) => r.id);
    if (b.action === "priority") await db.update(visits).set({ priority: b.priority!, updatedAt: new Date() }).where(inArray(visits.id, b.visitIds));
    if (b.action === "skip") await db.update(visits).set({ status: "skipped", skippedAt: new Date(), finishedById: sub, skipReason: b.reason!, updatedAt: new Date() }).where(inArray(visits.id, open));
    if (b.action === "delete") {
      if (!hasRole(roleIn(req, AREA), "admin")) throw new HttpError(403, "Only admins can delete work orders");
      const deletable = rows.filter((r) => r.status === "open" && !r.invoiceId).map((r) => r.id);
      // To the recycle bin, each its own item, so one can be put back without the rest. Off their routes first.
      if (deletable.length) {
        const routeIds = await db.transaction(async (tx) => {
          const off = await unrouteIn(tx, { visitIds: deletable });
          await binVisits(tx, binBy(req), deletable);
          return off.routeIds;
        });
        await refreshRoutes(companyId, routeIds);
      }
      return { done: deletable.length, kept: rows.length - deletable.length };
    }
    return { done: b.action === "priority" ? rows.length : open.length, kept: b.action === "priority" ? 0 : rows.length - open.length };
  });

  /* ── Preferences: notify-before, preferred crew, card on file ── */

  app.put<{ Params: { id: string } }>("/customer/:id", async (req) => {
    const b = parse(z.object({ notifyBefore: z.enum(NOTIFY_BEFORE) }), req.body);
    const c = await customerInCompany(db, req.user.companyId, req.params.id);
    await db.update(customers).set({ notifyBefore: b.notifyBefore, updatedAt: new Date() }).where(eq(customers.id, c.id));
    return { ok: true };
  });

  app.put<{ Params: { id: string } }>("/property/:id", async (req) => {
    const b = parse(z.object({ notifyBefore: z.enum(NOTIFY_BEFORE).nullable(), preferredCrewId: z.string().uuid().nullable() }), req.body);
    const [p] = await db.select({ id: properties.id }).from(properties).where(and(eq(properties.id, req.params.id), eq(properties.companyId, req.user.companyId)));
    if (!p) throw new HttpError(404, "Property not found");
    if (b.preferredCrewId) {
      const [c] = await db.select({ id: crews.id }).from(crews).where(and(eq(crews.id, b.preferredCrewId), eq(crews.companyId, req.user.companyId)));
      if (!c) throw new HttpError(400, "That truck isn't in your company");
    }
    await db.update(properties).set({ notifyBefore: b.notifyBefore, preferredCrewId: b.preferredCrewId, updatedAt: new Date() }).where(eq(properties.id, p.id));
    return { ok: true };
  });

  /** Turn the card-on-file requirement off (with why) or back on, for a customer or one property. */
  app.put("/card-exempt", async (req) => {
    const b = parse(z.object({ customerId: z.string().uuid().optional(), propertyId: z.string().uuid().optional(), exempt: z.boolean(), reason: z.string().trim().max(300).optional() })
      .refine((v) => !!v.customerId !== !!v.propertyId, "Pick a customer or a property").refine((v) => !v.exempt || !!v.reason, { message: "Say why (e.g. net 30, pays by check)", path: ["reason"] }), req.body);
    const set = b.exempt ? { cardExemptReason: b.reason!, cardExemptById: req.user.sub, cardExemptAt: new Date() } : { cardExemptReason: null, cardExemptById: null, cardExemptAt: null };
    if (b.customerId) {
      const c = await customerInCompany(db, req.user.companyId, b.customerId);
      await db.update(customers).set({ ...set, updatedAt: new Date() }).where(eq(customers.id, c.id));
    } else {
      const [p] = await db.update(properties).set({ ...set, updatedAt: new Date() }).where(and(eq(properties.id, b.propertyId!), eq(properties.companyId, req.user.companyId))).returning({ id: properties.id });
      if (!p) throw new HttpError(404, "Property not found");
    }
    return { ok: true };
  });

  /** The company settings: card on file required before scheduling; the share of one tech's time two techs take. */
  app.put("/settings", { preHandler: requireRole("admin", AREA) }, async (req) => trackDefaults(req.user, "Waiting list", ["requireCardOnFile", "twoTechPercent"], async () => {
    const b = parse(z.object({ requireCardOnFile: z.boolean().optional(), twoTechPercent: z.number().int().min(20, "Two techs take at least 20% of one tech's time").max(100, "Two techs take at most 100% of one tech's time").optional() }), req.body);
    const current = await billingSettings(req.user.companyId);
    const next = { ...current, ...(b.requireCardOnFile !== undefined ? { requireCardOnFile: b.requireCardOnFile } : {}), ...(b.twoTechPercent !== undefined ? { twoTechPercent: b.twoTechPercent } : {}) };
    await db.update(companies).set({ billing: next }).where(eq(companies.id, req.user.companyId));
    return { requireCardOnFile: !!next.requireCardOnFile, twoTechPercent: next.twoTechPercent ?? DEFAULT_TWO_TECH_PERCENT };
  }));

  /** The running two-tech figure from the company's own stops (last 30 days, 90 days, 12 months), to compare with the setting. */
  app.get("/crew-factor", async (req) => learnedCrewFactor(req.user.companyId));

  /* ── Saved views ── */

  /** The views this person can see: everyone's, and their own. */
  const canSee = (req: { user: { companyId: string; sub: string } }) => and(eq(savedViews.companyId, req.user.companyId), or(isNull(savedViews.ownerId), eq(savedViews.ownerId, req.user.sub)));
  const myPins = async (me: string) => new Set((await db.select({ id: savedViewPins.viewId }).from(savedViewPins).where(eq(savedViewPins.employeeId, me))).map((p) => p.id));

  app.get<{ Querystring: { page?: string } }>("/views", async (req) => {
    const page = req.query.page ?? "waitlist";
    const rows = await db.select().from(savedViews).where(and(canSee(req), eq(savedViews.page, page))).orderBy(savedViews.name);
    const pins = await myPins(req.user.sub);
    return rows.map((v) => ({ id: v.id, name: v.name, shared: !v.ownerId, mine: v.ownerId === req.user.sub, pinned: pins.has(v.id), config: v.config }));
  });

  /** The views this person pinned to their side menu (the waiting list's and the dispatch board's), in the order they pinned them. */
  app.get("/views/pinned", async (req) => {
    const rows = await db.select({ id: savedViews.id, name: savedViews.name, page: savedViews.page, ownerId: savedViews.ownerId }).from(savedViewPins)
      .innerJoin(savedViews, eq(savedViews.id, savedViewPins.viewId))
      .where(and(eq(savedViewPins.employeeId, req.user.sub), canSee(req))).orderBy(asc(savedViewPins.createdAt));
    return rows.map((v) => ({ id: v.id, name: v.name, page: v.page, shared: !v.ownerId }));
  });

  app.post("/views", async (req) => {
    const b = parse(savedViewSchema, req.body);
    const [v] = await db.insert(savedViews).values({ companyId: req.user.companyId, page: b.page, name: b.name, ownerId: b.shared ? null : req.user.sub, config: b.config }).returning();
    return { id: v.id, name: v.name, shared: !v.ownerId, mine: true, pinned: false, config: v.config };
  });

  /**
   * Renames a view, or shares it: its owner shares their own with everyone; an admin renames a shared one, or takes
   * it back as their own (it then leaves everyone else's menu).
   */
  app.put<{ Params: { id: string } }>("/views/:id", async (req) => {
    const b = parse(savedViewUpdateSchema, req.body);
    const [v] = await db.select().from(savedViews).where(and(eq(savedViews.id, req.params.id), canSee(req)));
    if (!v) throw new HttpError(404, "View not found");
    const admin = hasRole(roleIn(req, AREA), "admin");
    if (!v.ownerId && !admin) throw new HttpError(403, "Only admins can change a view that's shared with everyone");
    const ownerId = b.shared === undefined ? v.ownerId : b.shared ? null : req.user.sub;
    await db.transaction(async (tx) => {
      await tx.update(savedViews).set({ name: b.name ?? v.name, ownerId }).where(eq(savedViews.id, v.id));
      // No longer shared: only its owner keeps it on their menu.
      if (!v.ownerId && ownerId) await tx.delete(savedViewPins).where(and(eq(savedViewPins.viewId, v.id), ne(savedViewPins.employeeId, ownerId)));
    });
    const pins = await myPins(req.user.sub);
    return { id: v.id, name: b.name ?? v.name, shared: !ownerId, mine: ownerId === req.user.sub, pinned: pins.has(v.id), config: v.config };
  });

  /** Pins a view to this person's side menu (under Schedule), or takes it off. */
  app.put<{ Params: { id: string } }>("/views/:id/pin", async (req) => {
    const b = parse(savedViewPinSchema, req.body);
    const [v] = await db.select({ id: savedViews.id }).from(savedViews).where(and(eq(savedViews.id, req.params.id), canSee(req)));
    if (!v) throw new HttpError(404, "View not found");
    if (b.pinned) {
      const [{ n }] = await db.select({ n: count() }).from(savedViewPins).where(eq(savedViewPins.employeeId, req.user.sub));
      const [has] = await db.select({ id: savedViewPins.id }).from(savedViewPins).where(and(eq(savedViewPins.viewId, v.id), eq(savedViewPins.employeeId, req.user.sub)));
      if (!has && n >= PINNED_VIEWS_MAX) throw new HttpError(400, `You can pin up to ${PINNED_VIEWS_MAX} views. Take one off the menu first`);
      await db.insert(savedViewPins).values({ viewId: v.id, employeeId: req.user.sub }).onConflictDoNothing();
    } else {
      await db.delete(savedViewPins).where(and(eq(savedViewPins.viewId, v.id), eq(savedViewPins.employeeId, req.user.sub)));
    }
    return { id: v.id, pinned: b.pinned };
  });

  app.delete<{ Params: { id: string } }>("/views/:id", async (req) => {
    const [v] = await db.select().from(savedViews).where(and(eq(savedViews.id, req.params.id), eq(savedViews.companyId, req.user.companyId)));
    if (!v) throw new HttpError(404, "View not found");
    if (v.ownerId ? v.ownerId !== req.user.sub : !hasRole(roleIn(req, AREA), "admin")) throw new HttpError(403, v.ownerId ? "That's someone else's view" : "Only admins can delete a shared view");
    await binOne(binBy(req), "setup", "saved_views", v.id, `Saved view: ${v.name}`, v.ownerId ? "One person's own" : "Shared with everyone");
    return { ok: true };
  });
};

export default routes;
