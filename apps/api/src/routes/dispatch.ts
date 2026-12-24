import type { FastifyPluginAsync } from "fastify";
import { and, asc, eq, inArray } from "drizzle-orm";
import { z } from "zod";
import {
  MAP_AREAS_MAX, capacitySchema, crewStartSchema, dispatchAssignSchema, dispatchKeysSchema, dispatchNoteSchema, dispatchRescheduleSchema, dispatchSettingsSchema, dispatchToWaitlistSchema,
  TRAFFIC_PROVIDERS, dispatchEditPreviewSchema, dispatchEditSchema, dispatchLockSchema, hasRole, laneOrderSchema, mapAreaSchema, rainDaySchema, routePreviewSchema, routeSketchSchema, routeSaveSchema, type DispatchSettings, dispatchConfirmSchema,
  partialOf,
} from "@crewdesk/shared";
import { trackDefaults } from "../lib/companyDefaults";
import { db } from "../db";
import { dispatchRoutes, dispatchStops, employees, mapAreas } from "../db/schema";
import { authenticate, requireRole, roleIn, mayDelete } from "../lib/auth";
import { crewStartsBetween, setCrewStart } from "../lib/crewDays";
import {
  addDispatchNote, assignEvents, deleteEvents, dispatchList, dispatchPeople, dispatchSettings, duplicateEvents, editPreview, editWorkOrders, employeePoint, eventsBetween, futureWeeks, holidaysOn, locateAddress,
  learningInfo, lockStop, nextWorkingDay, previewRoute, rainDay, relearn, rescheduleEvents, retimeRoutes, routesBetween, saveDispatchSettings, saveRoute, setLane, toWaitlist, trucks, unroute, waitingCount, confirmPending } from "../lib/dispatch";
import { hasTrafficKey, testTraffic, trafficUsed } from "../lib/traffic";
import { HttpError, notFound, parse } from "../lib/errors";
import { planVsActual } from "../lib/planActual";
import { previsitMessages } from "../lib/visitNotices";
import { addDaysYmd } from "../lib/tz";
import { companyToday } from "../lib/payRates";
import { crewList } from "./crews";
import { truckDaysBetween } from "../lib/truckDays";
import { assignedTrucks } from "../lib/assignedTruck";
import { binBy, binOne } from "../lib/binItems";

const AREA = "customers" as const;
const isDay = (s?: string) => !!s && /^\d{4}-\d{2}-\d{2}$/.test(s);
const daysApart = (a: string, b: string) => Math.round((Date.parse(`${b}T12:00:00Z`) - Date.parse(`${a}T12:00:00Z`)) / 86_400_000);
const uuidParam = (id: string) => { if (!/^[0-9a-f-]{36}$/i.test(id)) notFound(); return id; };

/**
 * What the boards know of traffic timing: the service, and whether this month's limit is used up (so a board can
 * say why a route shows road times). An admin also sees the limit, the count and whether a key is saved; never the key.
 */
async function trafficInfo(companyId: string, s: DispatchSettings, admin: boolean) {
  if (s.routing !== "traffic" && !admin) return { provider: s.traffic.provider, capped: false };
  const used = await trafficUsed(companyId);
  const all = { provider: s.traffic.provider, capped: used >= s.traffic.cap };
  return admin ? { ...all, cap: s.traffic.cap, used, hasKey: await hasTrafficKey(companyId) } : all;
}

/**
 * Dispatch (both boards): the work orders and to-dos on a day or a range of days, their routes, and
 * the moves a dispatcher makes. For Customers & billing managers.
 */
const routes: FastifyPluginAsync = async (app) => {
  app.addHook("preHandler", authenticate);
  app.addHook("preHandler", requireRole("manager", AREA));
  const admin = { preHandler: requireRole("admin", AREA) };

  app.get<{ Querystring: { from?: string; to?: string } }>("/", async (req) => {
    const { companyId } = req.user;
    const today = await companyToday(companyId);
    const from = isDay(req.query.from) ? req.query.from! : today;
    const to = isDay(req.query.to) && req.query.to! >= from ? req.query.to! : from;
    if (daysApart(from, to) > 62) throw new HttpError(400, "Pick a range of two months or less");
    const settings = await dispatchSettings(companyId);
    const [events, routeRows, crews, people, holidays, waiting, starts, truckDays] = await Promise.all([
      eventsBetween(companyId, from, to, true), routesBetween(companyId, from, to), crewList(companyId, true), dispatchPeople(companyId), holidaysOn(companyId, from, to), waitingCount(companyId, today), crewStartsBetween(companyId, from, to),
      truckDaysBetween(companyId, from, to),
    ]);
    // Each work order's property's assigned truck (the board marks one on another truck).
    const assigned = await assignedTrucks(events.map((e) => e.propertyId).filter((x): x is string => !!x));
    return {
      today, from, to, events: events.map((e) => ({ ...e, assignedCrewId: e.propertyId ? assigned.get(e.propertyId) ?? null : null })), routes: routeRows, holidays, waiting, starts, day: settings.day, truckDays,
      crews: crews.map((c) => ({ id: c.id, name: c.name, color: c.color, dailyHours: c.dailyHours, startTime: c.startTime, memberIds: c.memberIds, truck: c.assetName })),
      people,
      // The routing server's address is for admins only: a hosted one can carry a key.
      settings: { routing: settings.routing, curbside: settings.curbside, roadUrl: hasRole(roleIn(req, AREA), "admin") ? settings.roadUrl : null, startAddress: settings.start?.address ?? null, endAddress: settings.end?.address ?? null, traffic: await trafficInfo(companyId, settings, hasRole(roleIn(req, AREA), "admin")), learning: await learningInfo(companyId, settings, hasRole(roleIn(req, AREA), "admin")) },
      start: settings.start ?? settings.depot, end: settings.end ?? settings.depot, depot: settings.depot,
    };
  });

  /* ── Moves ── */

  app.post("/assign", async (req) => assignEvents(req.user.companyId, parse(dispatchAssignSchema, req.body)));
  app.post("/reschedule", async (req) => rescheduleEvents(req.user.companyId, parse(dispatchRescheduleSchema, req.body)));
  app.post("/waitlist", async (req) => toWaitlist(req.user.companyId, parse(dispatchToWaitlistSchema, req.body)));
  app.post("/duplicate", async (req) => duplicateEvents(req.user.companyId, req.user.sub, parse(dispatchKeysSchema, req.body).keys));
  app.post("/delete", async (req) => deleteEvents(req.user.companyId, parse(dispatchKeysSchema, req.body).keys, { id: req.user.sub, owner: await mayDelete(req) }));
  app.post("/unroute", async (req) => unroute(req.user.companyId, parse(dispatchKeysSchema, req.body).keys));

  /* ── The Dispatch board (the Crewdesk plan's): the scheduled work as a list, like the waiting list ── */

  /** The work orders scheduled on a day (or a range), with the crews, their routes and where routes start. */
  app.get<{ Querystring: { from?: string; to?: string } }>("/list", async (req) => {
    const { companyId } = req.user;
    const today = await companyToday(companyId);
    const from = isDay(req.query.from) ? req.query.from! : today;
    const to = isDay(req.query.to) && req.query.to! >= from ? req.query.to! : from;
    if (daysApart(from, to) > 62) throw new HttpError(400, "Pick a range of two months or less");
    const settings = await dispatchSettings(companyId);
    const [list, routeRows, crews, people, holidays, waiting, starts, truckDays] = await Promise.all([
      dispatchList(companyId, from, to), routesBetween(companyId, from, to), crewList(companyId, true), dispatchPeople(companyId), holidaysOn(companyId, from, to), waitingCount(companyId, today), crewStartsBetween(companyId, from, to),
      truckDaysBetween(companyId, from, to),
    ]);
    return {
      ...list, from, to, routes: routeRows.filter((r) => r.crewId), holidays, waiting, starts, day: settings.day, truckDays,
      crews: crews.map((c) => ({ id: c.id, name: c.name, color: c.color, dailyHours: c.dailyHours, startTime: c.startTime, memberIds: c.memberIds, truck: c.assetName })),
      people: people.map((p) => ({ id: p.id, firstName: p.firstName, name: p.name, color: p.color })),
      routing: settings.routing, curbside: settings.curbside, start: settings.start ?? settings.depot, traffic: await trafficInfo(companyId, settings, false), learning: await learningInfo(companyId, settings, hasRole(roleIn(req, AREA), "admin")),
    };
  });
  /** Edit work orders: onto a day (crew, window, place in the route), or back to the waiting list. */
  app.post("/edit", async (req) => editWorkOrders(req.user.companyId, req.user.sub, parse(dispatchEditSchema, req.body)));
  /** Confirm work orders held as pending dispatch (a day and truck, or named ones); tells the customers when asked. */
  app.post("/confirm", async (req) => confirmPending(req.user.companyId, req.user.sub, parse(dispatchConfirmSchema, req.body)));
  app.post("/edit/preview", async (req) => editPreview(req.user.companyId, parse(dispatchEditPreviewSchema, req.body)));
  /** The prebuilt Previsit notification messages to pick from, with this company's wording of each text. */
  app.get("/edit/messages", async (req) => previsitMessages(req.user.companyId));

  /* ── Routes ── */

  /** A route before it's saved: each drive, the totals and the line (and the best order, when asked). */
  app.post("/routes/preview", async (req) => {
    // A route being built is measured again with every change: its drives stay at road times, and traffic is worked in when it's saved.
    const { events: _events, ...p } = await previewRoute(req.user.companyId, parse(routePreviewSchema, req.body), { noTraffic: true });
    return p;
  });
  // Route stops → Group stops: the picked stops (waiting list or any day) as one shortest-drive route from the shop and
  // back, to look at on the map. Nothing is saved.
  app.post("/routes/sketch", async (req) => {
    const b = parse(routeSketchSchema, req.body);
    const { events: _events, ...p } = await previewRoute(req.user.companyId, { date: b.date, keys: b.keys, start: { kind: "company" }, end: { kind: "company" }, optimize: true }, { anyDay: true, noTraffic: true });
    return p;
  });
  app.post("/routes", async (req) => saveRoute(req.user.companyId, req.user.sub, parse(routeSaveSchema, req.body)));
  /** Which future days would take this order, and how many visits there already have someone else on them. */
  app.post("/routes/future", async (req) => {
    const b = parse(routePreviewSchema.pick({ date: true, keys: true }).extend({ everyWeeks: z.coerce.number().int().min(1).max(52) }), req.body);
    const plan = await futureWeeks(req.user.companyId, b);
    return { days: plan.days.map((d) => ({ date: d.date, stops: d.keys.length, different: d.different })), repeating: plan.repeating };
  });
  /** A saved route with turn-by-turn steps, for printing. */
  app.get<{ Params: { id: string } }>("/routes/:id/directions", async (req) => {
    const [r] = await db.select().from(dispatchRoutes).where(and(eq(dispatchRoutes.id, uuidParam(req.params.id)), eq(dispatchRoutes.companyId, req.user.companyId)));
    if (!r) notFound("Route");
    const stops = await db.select().from(dispatchStops).where(eq(dispatchStops.routeId, r.id)).orderBy(asc(dispatchStops.stopOrder));
    const point = (kind: string, label: string | null, lat: number | null, lng: number | null) => (kind === "none" ? { kind: "none" as const } : lat != null && lng != null ? { kind: "custom" as const, label, lat, lng } : { kind: "company" as const });
    const { events: _events, ...p } = await previewRoute(req.user.companyId, {
      date: r.date, keys: stops.map((s) => (s.visitId ? `v:${s.visitId}` : `t:${s.todoId}`)), start: point(r.startKind, r.startLabel, r.startLat, r.startLng), end: point(r.endKind, r.endLabel, r.endLat, r.endLng), steps: true, curbside: r.curbside, startTime: r.startTime,
    });
    return p;
  });

  /* ── The plan's board ── */

  app.post("/lane", async (req) => setLane(req.user.companyId, req.user.sub, parse(laneOrderSchema, req.body)));
  /** Planned versus actual: how each crew's day went against its route's plan (arrivals, time at stops, time between them). */
  app.get<{ Querystring: { from?: string; to?: string; days?: string; crewId?: string } }>("/plan-vs-actual", async (req) => {
    const { companyId } = req.user;
    const today = await companyToday(companyId);
    const to = isDay(req.query.to) ? req.query.to! : today;
    // No dates: the last `days` days (two weeks unless said).
    const days = Math.min(Math.max(Math.round(Number(req.query.days)) || 14, 1), 92);
    const from = isDay(req.query.from) && req.query.from! <= to ? req.query.from! : addDaysYmd(to, -(days - 1));
    if (daysApart(from, to) > 92) throw new HttpError(400, "Pick a range of three months or less");
    return { today, learning: await learningInfo(companyId, await dispatchSettings(companyId), hasRole(roleIn(req, AREA), "admin")), ...(await planVsActual(companyId, { from, to, crewId: req.query.crewId && /^[0-9a-f-]{36}$/i.test(req.query.crewId) ? req.query.crewId : null })) };
  });
  /** When a crew's day starts: its own time for that day, or (blank) back to the crew's usual start. */
  app.put("/crew-start", async (req) => {
    const b = parse(crewStartSchema, req.body);
    const done = await setCrewStart(req.user.companyId, b);
    // With traffic on, the same drives take a different time at a different hour.
    await retimeRoutes(req.user.companyId, { from: b.date, to: b.date, crewId: b.crewId, onlyTraffic: true });
    return done;
  });
  /** Measures a day's saved routes again: real roads for ones copied from another week on estimates, and traffic for the hours they're now planned at. */
  app.post("/retime", async (req) => {
    const b = parse(z.object({ date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/), crewId: z.string().guid().optional() }), req.body);
    return retimeRoutes(req.user.companyId, { from: b.date, to: b.date, crewId: b.crewId });
  });
  app.post("/lock", async (req) => lockStop(req.user.companyId, parse(dispatchLockSchema, req.body)));
  app.post("/rain", async (req) => {
    const b = parse(rainDaySchema.extend({ toDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional() }), req.body);
    return rainDay(req.user.companyId, req.user.sub, b);
  });
  app.get<{ Querystring: { after?: string } }>("/next-working-day", async (req) => {
    const after = isDay(req.query.after) ? req.query.after! : await companyToday(req.user.companyId);
    return { date: await nextWorkingDay(req.user.companyId, after) };
  });

  /* ── Notes, trucks, map lookups ── */

  app.post("/notes", async (req) => addDispatchNote(req.user.companyId, req.user.sub, parse(dispatchNoteSchema, req.body)));
  app.get("/trucks", async (req) => ({ trucks: await trucks(req.user.companyId) }));
  app.get<{ Querystring: { q?: string } }>("/locate", async (req) => {
    const q = (req.query.q ?? "").trim();
    if (q.length < 3) throw new HttpError(400, "Type more of the address");
    const at = await locateAddress(q);
    if (!at) throw new HttpError(404, "Couldn't find that address.");
    return { label: q, ...at };
  });
  app.get<{ Params: { id: string } }>("/employee-point/:id", async (req) => employeePoint(req.user.companyId, uuidParam(req.params.id)));

  /* ── Custom areas: shapes on the map, shared by everyone ── */

  const areaRows = (companyId: string) => db.select().from(mapAreas).where(eq(mapAreas.companyId, companyId)).orderBy(asc(mapAreas.sortOrder), asc(mapAreas.createdAt));
  app.get("/areas", async (req) => ({ areas: (await areaRows(req.user.companyId)).map(({ id, name, color, points }) => ({ id, name, color, points })) }));
  app.post("/areas", async (req) => {
    const b = parse(mapAreaSchema, req.body);
    const have = await areaRows(req.user.companyId);
    if (have.length >= MAP_AREAS_MAX) throw new HttpError(400, `A company can have up to ${MAP_AREAS_MAX} areas`);
    const [a] = await db.insert(mapAreas).values({ companyId: req.user.companyId, name: b.name, color: b.color, points: b.points, sortOrder: have.length, createdById: req.user.sub }).returning();
    return { id: a.id, name: a.name, color: a.color, points: a.points };
  });
  app.put<{ Params: { id: string } }>("/areas/:id", async (req) => {
    const b = parse(partialOf(mapAreaSchema), req.body);
    const [a] = await db.update(mapAreas).set({ ...(b.name !== undefined ? { name: b.name } : {}), ...(b.color !== undefined ? { color: b.color } : {}), ...(b.points !== undefined ? { points: b.points } : {}) })
      .where(and(eq(mapAreas.id, uuidParam(req.params.id)), eq(mapAreas.companyId, req.user.companyId))).returning();
    if (!a) notFound("Area");
    return { id: a.id, name: a.name, color: a.color, points: a.points };
  });
  app.delete<{ Params: { id: string } }>("/areas/:id", async (req) => {
    const [area] = await db.select({ id: mapAreas.id, name: mapAreas.name }).from(mapAreas).where(and(eq(mapAreas.id, uuidParam(req.params.id)), eq(mapAreas.companyId, req.user.companyId)));
    if (!area) notFound("Area");
    await binOne(binBy(req), "setup", "map_areas", area.id, `Map area: ${area.name}`);
    return { ok: true };
  });
  /** The order areas are listed in, for everyone. */
  app.put("/areas", async (req) => {
    const { ids } = parse(z.object({ ids: z.array(z.string().guid()).max(MAP_AREAS_MAX) }), req.body);
    await db.transaction(async (tx) => {
      for (const [i, id] of ids.entries()) await tx.update(mapAreas).set({ sortOrder: i }).where(and(eq(mapAreas.id, id), eq(mapAreas.companyId, req.user.companyId)));
    });
    return { ok: true };
  });

  /* ── Settings ── */

  app.put("/settings", admin, async (req) => trackDefaults(req.user, "Dispatch board", ["crewDay", "routeEnds", "driveTimes", "curbside", "learnDriveTimes"], async () => {
    const s = await saveDispatchSettings(req.user.companyId, parse(dispatchSettingsSchema, req.body));
    return { routing: s.routing, curbside: s.curbside, roadUrl: s.roadUrl, startAddress: s.start?.address ?? null, endAddress: s.end?.address ?? null, day: s.day, traffic: await trafficInfo(req.user.companyId, s, true), learning: await learningInfo(req.user.companyId, s, true) };
  }));
  /** Works out again, now, what the crews' own drives show (it is otherwise done each night), and brings the coming routes in line. */
  app.post("/settings/learn", admin, async (req) => {
    const fit = await relearn(req.user.companyId);
    return { routes: fit.routes, learning: await learningInfo(req.user.companyId, await dispatchSettings(req.user.companyId), true) };
  });
  /** Tries a traffic key (the one typed, or the one saved) with one small request between two public places, and says what came back. */
  app.post("/settings/traffic-test", admin, async (req) => {
    const b = parse(z.object({ provider: z.enum(TRAFFIC_PROVIDERS), key: z.string().trim().max(300).optional() }), req.body);
    return testTraffic(req.user.companyId, { ...b, saved: (await dispatchSettings(req.user.companyId)).traffic.provider });
  });
  /** Each person's daily (and weekly) budgeted-hour capacity, and who doesn't count toward a crew's. */
  app.put("/capacity", admin, async (req) => {
    const b = parse(capacitySchema, req.body);
    const ids = b.employees.map((e) => e.id);
    const found = ids.length ? await db.select({ id: employees.id }).from(employees).where(and(eq(employees.companyId, req.user.companyId), inArray(employees.id, ids))) : [];
    if (found.length !== new Set(ids).size) throw new HttpError(400, "One of those people isn't on the team");
    await db.transaction(async (tx) => {
      for (const e of b.employees) await tx.update(employees).set({ dailyCapacityHours: e.dailyHours, weeklyCapacityHours: e.weeklyHours ?? null, capacityExcluded: e.excluded }).where(eq(employees.id, e.id));
    });
    return { people: await dispatchPeople(req.user.companyId) };
  });
};

export default routes;
