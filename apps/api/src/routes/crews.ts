import type { FastifyPluginAsync } from "fastify";
import { and, asc, eq, gte, inArray, isNull, notInArray, or } from "drizzle-orm";
import { INACTIVE_STATUSES, crewPeople, crewSchema, type CrewInput } from "@crewdesk/shared";
import { db } from "../db";
import { assets, crewMembers, crews, employees, visitAssignees, visits } from "../db/schema";
import { authenticate, requireRole } from "../lib/auth";
import { assetForCrew, linkCrewsToAssets } from "../lib/crewAssets";
import { crewStartChanged } from "../lib/crewDays";
import { truckPeopleByDate } from "../lib/truckDays";
import { retimeRoutes } from "../lib/dispatch";
import { HttpError, notFound, parse } from "../lib/errors";
import { companyToday } from "../lib/payRates";
import { addDaysYmd } from "../lib/tz";
import { binBy, binOne } from "../lib/binItems";

const AREA = "customers" as const;

/** Every crew with its lead, members and truck. */
export async function crewList(companyId: string, onlyActive = false) {
  const rows = await db.select({ c: crews, assetName: assets.name }).from(crews).leftJoin(assets, eq(assets.id, crews.assetId))
    .where(and(eq(crews.companyId, companyId), ...(onlyActive ? [eq(crews.active, true)] : []))).orderBy(asc(crews.name));
  const ids = rows.map((r) => r.c.id);
  const members = ids.length ? await db.select({ crewId: crewMembers.crewId, id: employees.id, firstName: employees.firstName, lastName: employees.lastName, title: employees.title, status: employees.status })
    .from(crewMembers).innerJoin(employees, eq(employees.id, crewMembers.employeeId)).where(inArray(crewMembers.crewId, ids)).orderBy(asc(employees.firstName)) : [];
  return rows.map(({ c, assetName }) => {
    const people = members.filter((m) => m.crewId === c.id).map(({ id, firstName, lastName, title, status }) => ({ id, firstName, lastName, title, status }));
    // The lead first.
    people.sort((a, b) => (a.id === c.leadId ? -1 : b.id === c.leadId ? 1 : 0));
    return { ...c, assetName, members: people, memberIds: people.map((p) => p.id) };
  });
}

async function checkPeople(companyId: string, body: CrewInput) {
  const people = crewPeople({ leadId: body.leadId ?? null, memberIds: body.memberIds });
  if (people.length) {
    const found = await db.select({ id: employees.id }).from(employees).where(and(eq(employees.companyId, companyId), inArray(employees.id, people), notInArray(employees.status, INACTIVE_STATUSES)));
    if (found.length !== people.length) throw new HttpError(400, "One of the people picked isn't on the team");
  }
  if (body.assetId) {
    const [a] = await db.select({ id: assets.id }).from(assets).where(and(eq(assets.id, body.assetId), eq(assets.companyId, companyId)));
    if (!a) throw new HttpError(400, "That vehicle isn't in Fleet");
  }
  return people;
}

/**
 * Crews (like Homeworks'): everyone can see them (they show on work orders); Customers & billing
 * managers add and change them. Changing members can also update the crew's open work orders.
 */
const routes: FastifyPluginAsync = async (app) => {
  app.addHook("preHandler", authenticate);
  const manager = { preHandler: requireRole("manager", AREA) };

  app.get<{ Querystring: { all?: string } }>("/", async (req) => {
    // Trucks named like a Fleet asset take it, so the two pages agree.
    await linkCrewsToAssets(db, req.user.companyId);
    return crewList(req.user.companyId, req.query.all !== "1");
  });

  app.post("/", manager, async (req) => {
    const body = parse(crewSchema, req.body);
    const people = await checkPeople(req.user.companyId, body);
    const crew = await db.transaction(async (tx) => {
      // No vehicle picked: the same-named Fleet asset, or (when asked) a new vehicle named after the truck.
      const vehicle = body.assetId ? { id: body.assetId, created: false } : body.createVehicle ? await assetForCrew(tx, req.user.companyId, body.name) : null;
      const [c] = await tx.insert(crews).values({ companyId: req.user.companyId, name: body.name, color: body.color, leadId: body.leadId ?? null, assetId: vehicle?.id ?? null, notes: body.notes ?? null, active: body.active, dailyHours: body.dailyHours, ...(body.startTime ? { startTime: body.startTime } : {}) }).returning();
      if (people.length) await tx.insert(crewMembers).values(people.map((employeeId) => ({ crewId: c.id, employeeId })));
      return c;
    });
    if (!crew.assetId) await linkCrewsToAssets(db, req.user.companyId);
    return (await crewList(req.user.companyId)).find((c) => c.id === crew.id);
  });

  /** Tie a truck to Fleet: the same-named asset, or a new vehicle named after it. */
  app.post<{ Params: { id: string } }>("/:id/vehicle", manager, async (req) => {
    const { companyId } = req.user;
    const [crew] = await db.select().from(crews).where(and(eq(crews.id, req.params.id), eq(crews.companyId, companyId)));
    if (!crew) notFound("Truck");
    if (crew.assetId) return { ...(await crewList(companyId)).find((c) => c.id === crew.id), created: false };
    const v = await db.transaction(async (tx) => {
      const v = await assetForCrew(tx, companyId, crew.name);
      await tx.update(crews).set({ assetId: v.id }).where(eq(crews.id, crew.id));
      return v;
    });
    return { ...(await crewList(companyId)).find((c) => c.id === crew.id), created: v.created };
  });

  app.put<{ Params: { id: string } }>("/:id", manager, async (req) => {
    const body = parse(crewSchema, req.body);
    const { companyId } = req.user;
    const [crew] = await db.select().from(crews).where(and(eq(crews.id, req.params.id), eq(crews.companyId, companyId)));
    if (!crew) notFound("Truck");
    const people = await checkPeople(companyId, body);
    let updated = 0;
    await db.transaction(async (tx) => {
      const vehicle = body.assetId ? { id: body.assetId } : body.createVehicle ? await assetForCrew(tx, companyId, body.name) : null;
      await tx.update(crews).set({ name: body.name, color: body.color, leadId: body.leadId ?? null, assetId: vehicle?.id ?? null, notes: body.notes ?? null, active: body.active, dailyHours: body.dailyHours, ...(body.startTime ? { startTime: body.startTime } : {}) }).where(eq(crews.id, crew.id));
      // Its routes from today on start at the new time (days with a time of their own keep it).
      if (body.startTime && body.startTime !== crew.startTime) await crewStartChanged(tx, companyId, crew.id, { from: crew.startTime, to: body.startTime, today: await companyToday(companyId) });
      await tx.delete(crewMembers).where(eq(crewMembers.crewId, crew.id));
      if (people.length) await tx.insert(crewMembers).values(people.map((employeeId) => ({ crewId: crew.id, employeeId })));
      if (body.updateOpenWorkOrders) {
        // The crew's open work orders from today on (and on the waitlist) get the new people.
        const today = await companyToday(companyId);
        const open = await tx.select({ id: visits.id, date: visits.date }).from(visits)
          .where(and(eq(visits.companyId, companyId), eq(visits.crewId, crew.id), eq(visits.status, "open"), or(isNull(visits.date), gte(visits.date, today))));
        const ids = open.map((v) => v.id);
        if (ids.length) {
          // Each gets the truck's people for its own day (a day changed for the truck keeps its change).
          const peopleOn = await truckPeopleByDate(tx, companyId, crew.id, open.map((v) => v.date));
          await tx.delete(visitAssignees).where(inArray(visitAssignees.visitId, ids));
          const rows = open.flatMap((v) => peopleOn(v.date).map((employeeId) => ({ visitId: v.id, employeeId })));
          if (rows.length) await tx.insert(visitAssignees).values(rows);
        }
        updated = ids.length;
      }
    });
    // With traffic on, the same drives take a different time at a different hour: the next two weeks' routes are timed again.
    if (body.startTime && body.startTime !== crew.startTime) {
      const today = await companyToday(companyId);
      await retimeRoutes(companyId, { from: today, to: addDaysYmd(today, 14), crewId: crew.id, onlyTraffic: true });
    }
    // Renamed with no vehicle: a same-named Fleet asset takes it.
    if (!body.assetId && !body.createVehicle) await linkCrewsToAssets(db, companyId);
    return { ...(await crewList(companyId)).find((c) => c.id === crew.id), workOrdersUpdated: updated };
  });

  /** Deleting a crew leaves its work orders (and their people) as they are. */
  app.delete<{ Params: { id: string } }>("/:id", manager, async (req) => {
    const [crew] = await db.select({ id: crews.id, name: crews.name }).from(crews).where(and(eq(crews.id, req.params.id), eq(crews.companyId, req.user.companyId)));
    if (!crew) notFound("Truck");
    // To the recycle bin, with who was on it: put back, the work orders it had are its again.
    await binOne(binBy(req), "setup", "crews", crew.id, `Truck: ${crew.name}`);
    return { ok: true };
  });
};

export default routes;
