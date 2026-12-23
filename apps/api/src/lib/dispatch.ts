import { and, asc, eq, gte, inArray, isNotNull, isNull, lte, or, sql } from "drizzle-orm";
import {
  BACK_REASON_LABELS, BACK_REASON_PHRASES, DEFAULT_START_TIME, PREVISIT_WEATHER_REASON, DEFAULT_TWO_TECH_PERCENT, DISPATCH_ROUTE_MAX, DISPATCH_ROUTING, END, NO_DAY_PLAN, START, TRAFFIC_DEFAULT_CAP, TRAFFIC_PROVIDERS, TRAFFIC_PROVIDER_NAMES, crewFactor, customerName, eventKey, visitStopped, visitWorkedMinutes, formatAddress, holidaysBetween, laneKeyOf, optimizeOrder, parseEventKey, personColor, routeTimeline,
  type DayPlan, type DispatchEditInput, type DispatchRouting, type DispatchSettings, type DispatchSettingsInput, type DriveModel, type EventKind, type LearningInfo, type Leg, type Measured, type Pt, type RouteOrder, type RoutePointInput, type RouteSaveInput, type TrafficProvider, type DispatchConfirmInput } from "@crewdesk/shared";
import { binTodos, binVisits } from "./binItems";
import { db } from "../db";
import {
  companies, crewMembers, crews, customers, dispatchRoutes, dispatchStops, driveLearning, employees, holidays, invoices, properties, todoAssignees, todoFiles, todoNotes, todos,
  visitAssignees, visitDispatchNotes, visitFiles, visitLines, visits,
} from "../db/schema";
import { crewStart, rememberRouteStart } from "./crewDays";
import { notesByVisit, photoCountByProperty } from "./fieldNotes";
import type { Tx } from "./crm";
import { HttpError } from "./errors";
import { geocode } from "./geocode";
import { driveMatrix, measureLegs, type Step } from "./routing";
import { clearTrafficCache, sealTrafficKey, trafficTimes, type Drive } from "./traffic";
import { correctLegs, fitCompany, storedModel } from "./driveLearning";
import { nobodyTold, visitTeller, type Told, type VisitNotice } from "./visitNotices";
import { eventDayText } from "./templates";
import { moveLaterServices, movedBy } from "./laterServices";
import { billingSettings } from "./invoices";
import { agreementsById, isCovered } from "./levelBilling";
import { companyToday } from "./payRates";
import { addDaysYmd, localParts } from "./tz";
import { companyZone, dayStarts, estimateMinutes, minuteOfDay, waitingList, type WaitRow } from "./waitlist";
import { followTruckDay, truckPeopleByDate, truckPeopleOn } from "./truckDays";
import { flush as sendPrevisit, onDayChange, toldDays, type PrevisitTell } from "./previsit";

/**
 * Dispatch, for both boards: the day's (or week's) work orders and to-dos as "events", the routes
 * they're on, and everything that moves them: who does them, which day, what order.
 *
 * The rules that keep routes honest (as in Homeworks' beta board): a route belongs to one lane, so
 * a stop whose crew or people change, or whose day changes, comes off its route; the stops left
 * behind close the gap; a route left with no stops is removed.
 */

type Visit = typeof visits.$inferSelect;
type Todo = typeof todos.$inferSelect;
type Route = typeof dispatchRoutes.$inferSelect;
const addDays = (d: string, n: number) => new Date(Date.parse(`${d}T12:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);
const weekday = (d: string) => new Date(`${d}T12:00:00Z`).getUTCDay();
const longDay = (d: string) => new Date(`${d}T12:00:00Z`).toLocaleDateString("en-US", { weekday: "long", month: "long", day: "numeric", timeZone: "UTC" });

/* ───────────── Settings: how to measure, and where routes start ───────────── */

type Locator = (address: string) => Promise<{ lat: number; lng: number } | null>;
let locator: Locator = async (address) => geocode(address).catch(() => null);
/** Tests swap in their own address lookup. */
export function setDispatchLocator(fn: Locator) { locator = fn; }
export const locateAddress = (address: string) => locator(address);

/**
 * What a company has until an admin chooses otherwise: drives measured by real roads, and new
 * routes planned for curbside arrival. (DISPATCH_DEFAULTS=plain starts a company on estimates with
 * no curbside arrival instead. The tests run that way, so they never call an outside routing server.)
 */
/** What a company starts with before it has saved its own (plain estimates for test runs that ask for them). */
export const startsWith = () => (process.env.DISPATCH_DEFAULTS === "plain" ? { routing: "estimate" as const, curbside: false } : { routing: "road" as const, curbside: true });

/** The company's dispatch settings. The business address is located once and remembered. */
export async function dispatchSettings(companyId: string): Promise<DispatchSettings> {
  const [co] = await db.select({ s: companies.dispatchSettings, line1: companies.addressLine1, city: companies.city, state: companies.state, zip: companies.zip }).from(companies).where(eq(companies.id, companyId));
  const s = (co?.s ?? {}) as Partial<DispatchSettings> & { depotTried?: string };
  const address = [co?.line1, co?.city, [co?.state, co?.zip].filter(Boolean).join(" ")].filter(Boolean).join(", ");
  let depot = s.depot && s.depot.address === address ? s.depot : null;
  if (address && co?.line1 && !depot && s.depotTried !== address) {
    const at = await locator(address);
    depot = at ? { address, lat: at.lat, lng: at.lng } : null;
    await db.update(companies).set({ dispatchSettings: { ...s, depot, depotTried: address } as Partial<DispatchSettings> }).where(eq(companies.id, companyId));
  }
  const start = startsWith();
  const day = { loadMinutes: s.day?.loadMinutes ?? NO_DAY_PLAN.loadMinutes, lunchMinutes: s.day?.lunchMinutes ?? NO_DAY_PLAN.lunchMinutes, lunchAt: s.day?.lunchAt ?? NO_DAY_PLAN.lunchAt };
  const traffic = { provider: TRAFFIC_PROVIDERS.includes(s.traffic?.provider as TrafficProvider) ? s.traffic!.provider : "here" as const, cap: s.traffic?.cap ?? TRAFFIC_DEFAULT_CAP };
  return { routing: DISPATCH_ROUTING.includes(s.routing as DispatchRouting) ? s.routing! : start.routing, roadUrl: s.roadUrl ?? null, curbside: s.curbside ?? start.curbside, day, traffic, learn: s.learn === true, start: s.start ?? null, end: s.end ?? null, depot };
}

export async function saveDispatchSettings(companyId: string, b: DispatchSettingsInput) {
  const [co] = await db.select({ s: companies.dispatchSettings, k: companies.trafficKey }).from(companies).where(eq(companies.id, companyId));
  const s = (co?.s ?? {}) as Partial<DispatchSettings>;
  const place = async (address: string | null | undefined, current: DispatchSettings["start"], what: string) => {
    if (address === undefined) return current ?? null;
    if (!address) return null;
    if (current?.address === address) return current;
    const at = await locator(address);
    if (!at) throw new HttpError(400, `Couldn't find the ${what} address on the map. Check it, or leave it empty to use the business address.`);
    return { address, lat: at.lat, lng: at.lng };
  };
  // Whatever isn't said stays as it is; a first save writes down what the company started with.
  const first = startsWith();
  const day = { loadMinutes: b.loadMinutes ?? s.day?.loadMinutes ?? NO_DAY_PLAN.loadMinutes, lunchMinutes: b.lunchMinutes ?? s.day?.lunchMinutes ?? NO_DAY_PLAN.lunchMinutes, lunchAt: b.lunchAt ?? s.day?.lunchAt ?? NO_DAY_PLAN.lunchAt };
  // Traffic: a key belongs to one service, so changing the service without a new key drops the old one.
  const was = s.traffic?.provider ?? "here";
  const traffic = { provider: b.trafficProvider ?? was, cap: b.trafficCap ?? s.traffic?.cap ?? TRAFFIC_DEFAULT_CAP };
  const keyGone = traffic.provider !== was && !b.trafficKey;
  const routing = b.routing ?? s.routing ?? first.routing;
  if (routing === "traffic" && (keyGone || (!b.trafficKey && !co?.k))) throw new HttpError(400, `Enter your ${TRAFFIC_PROVIDER_NAMES[traffic.provider]} key to use traffic. Until then, pick Real roads.`);
  const next = { ...s, routing, roadUrl: b.roadUrl === undefined ? s.roadUrl ?? null : b.roadUrl, curbside: b.curbside ?? s.curbside ?? first.curbside, day, traffic, learn: b.learn ?? s.learn === true, start: await place(b.startAddress, s.start ?? null, "start"), end: await place(b.endAddress, s.end ?? null, "end") };
  await db.update(companies).set({ dispatchSettings: next, ...(b.trafficKey ? { trafficKey: sealTrafficKey(b.trafficKey) } : keyGone ? { trafficKey: null } : {}) }).where(eq(companies.id, companyId));
  if (b.trafficKey || keyGone) clearTrafficCache();
  // Turned on or off: the coming routes take the correction, or go back to the drives as measured.
  if (next.learn !== (s.learn === true)) await relearn(companyId);
  return dispatchSettings(companyId);
}

/* ───────────── Events ───────────── */

export type DispatchEvent = {
  key: string; kind: EventKind; id: string; number: number | null; title: string;
  status: "open" | "on_site" | "completed" | "skipped";
  date: string; endDate: string | null; startTime: string | null; endTime: string | null; color: string;
  crewId: string | null; assigneeIds: string[];
  customer: { id: string; name: string; phone: string | null } | null;
  propertyId: string | null;
  location: { address: string; lat: number | null; lng: number | null; mapCode: string | null } | null;
  sqFt: number | null; lastServiceOn: string | null; pets: string | null; notifyBefore: string;
  budgetedHours: number | null; estMinutes: number | null; estSource: string;
  /** The estimate for one tech, to make it another crew's (null when it doesn't change with the crew: typed hours, to-dos). */
  estOneTech: number | null;
  /** Null for people who can't see prices. */
  totalCents: number | null;
  invoiceable: boolean; invoice: { id: string; number: number | null; status: string } | null;
  /** On a level billing agreement ("LB-4"): its covered services are billed by the agreement. */
  levelBilling: string | null;
  trackedSeconds: number; runningSince: string | null; onSite: boolean; stopped?: boolean;
  finishedAt: string | null; skipReason: string | null;
  /** When the crew tapped Arrived, and the plan kept then (when the route said they'd arrive, its stop number and minutes there): minutes from midnight of its day. */
  arrived: number | null; planned: { arrive: number; stop: number | null; minutes: number | null } | null;
  /** "On my way" was tapped for it that day: minutes from midnight. */
  onTheWay: number | null;
  /** "Every 6 weeks…" for a repeating one; null for a single visit. */
  frequency: string | null; seriesId: string | null;
  services: { id: string | null; name: string; quantity: number }[];
  notes: string | null; propertyNotes: string | null;
  dispatchNotes: { id: string; body: string; by: string | null; at: string }[];
  /** Notes techs sent the office from this stop that nobody has read yet. */
  fieldNotes: { id: string; body: string; by: string | null; at: string; scope: string }[];
  /** Photos from every work order at its property. */
  propertyPhotos: number;
  fileCount: number; tagIds: string[]; /** The property's own tags. */ propertyTagIds: string[]; priority: string; windowStart: string | null; windowEnd: string | null;
  custom: Record<string, unknown>;
  route: { id: string; order: number; locked: boolean } | null;
  /** On the board as pending dispatch: off the techs' phones and silent to the customer until confirmed. */
  pending: boolean;
};

const within = (from: string, to: string, date: typeof visits.date | typeof todos.date, endDate: typeof visits.endDate | typeof todos.endDate) =>
  and(isNotNull(date), lte(date, to), gte(sql`coalesce(${endDate}, ${date})`, from));

/** Which route each event is on and where in it: stops are numbered 1…n in their saved order. */
/** Where an event sits on a route: which one, its stop number, and whether it's locked in place. */
type RouteSpot = { id: string; order: number; locked: boolean };
export async function routeLookup(companyId: string, o: { visitIds?: string[]; todoIds?: string[]; from?: string; to?: string }) {
  const where = [eq(dispatchRoutes.companyId, companyId)];
  if (o.from && o.to) where.push(gte(dispatchRoutes.date, o.from), lte(dispatchRoutes.date, o.to));
  else {
    const ors = [];
    if (o.visitIds?.length) ors.push(inArray(dispatchStops.visitId, o.visitIds));
    if (o.todoIds?.length) ors.push(inArray(dispatchStops.todoId, o.todoIds));
    if (!ors.length) return { routes: [] as (Route & { stops: { key: string; order: number; leg: Leg | null; base: number | null; locked: boolean }[] })[], byKey: new Map<string, RouteSpot>() };
    where.push(inArray(dispatchRoutes.id, db.select({ id: dispatchStops.routeId }).from(dispatchStops).where(or(...ors))));
  }
  const routes = await db.select().from(dispatchRoutes).where(and(...where)).orderBy(asc(dispatchRoutes.date), asc(dispatchRoutes.createdAt));
  const ids = routes.map((r) => r.id);
  const stops = ids.length ? await db.select().from(dispatchStops).where(inArray(dispatchStops.routeId, ids)).orderBy(asc(dispatchStops.stopOrder)) : [];
  const byKey = new Map<string, RouteSpot>();
  const out = routes.map((r) => {
    const mine = stops.filter((s) => s.routeId === r.id).map((s, i) => {
      const key = s.visitId ? eventKey("visit", s.visitId) : eventKey("todo", s.todoId!);
      byKey.set(key, { id: r.id, order: i + 1, locked: s.locked });
      return { key, order: i + 1, leg: s.driveSeconds != null && s.driveMeters != null ? { meters: s.driveMeters, seconds: s.driveSeconds } : null, base: s.baseSeconds, locked: s.locked };
    });
    return { ...r, stops: mine };
  });
  return { routes: out, byKey };
}

/** The saved routes for the days given, each with its numbered stops. */
export async function routesBetween(companyId: string, from: string, to: string) {
  const { routes } = await routeLookup(companyId, { from, to });
  return routes.map((r) => ({
    id: r.id, date: r.date, crewId: r.crewId, startTime: r.startTime, pinnedFirst: r.pinnedFirst, curbside: r.curbside,
    start: { kind: r.startKind, label: r.startLabel, lat: r.startLat, lng: r.startLng },
    end: { kind: r.endKind, label: r.endLabel, lat: r.endLat, lng: r.endLng },
    totalMeters: r.totalMeters ?? 0, totalDriveSeconds: r.totalDriveSeconds ?? 0,
    endLeg: r.endSeconds != null && r.endMeters != null ? { meters: r.endMeters, seconds: r.endSeconds } : null,
    measured: (r.measured ?? "estimate") as Measured, trafficSeconds: r.trafficSeconds ?? null, learnedSeconds: r.learnedSeconds ?? null, geometry: r.geometry ?? null, stops: r.stops.map(({ base: _b, ...st }) => st),
  }));
}

/** Work orders and to-dos, by row, as events. */
async function asEvents(o: { visitRows: Visit[]; todoRows: Todo[]; showPrices: boolean; routeOf: Map<string, RouteSpot> }): Promise<DispatchEvent[]> {
  const { visitRows, todoRows } = o;
  const visitIds = visitRows.map((v) => v.id);
  const todoIds = todoRows.map((t) => t.id);
  const out: DispatchEvent[] = [];
  const propIds = [...new Set([...visitRows.map((v) => v.propertyId), ...todoRows.map((t) => t.propertyId)].filter((x): x is string => !!x))];
  const custIds = [...new Set([...visitRows.map((v) => v.customerId), ...todoRows.map((t) => t.customerId)].filter((x): x is string => !!x))];
  const props = new Map((propIds.length ? await db.select().from(properties).where(inArray(properties.id, propIds)) : []).map((p) => [p.id, p]));
  const custs = new Map((custIds.length ? await db.select({ id: customers.id, kind: customers.kind, firstName: customers.firstName, lastName: customers.lastName, companyName: customers.companyName, phone: customers.phone, notifyBefore: customers.notifyBefore }).from(customers).where(inArray(customers.id, custIds)) : []).map((c) => [c.id, c]));

  if (visitRows.length) {
    const lines = await db.select().from(visitLines).where(inArray(visitLines.visitId, visitIds)).orderBy(asc(visitLines.sortOrder));
    const people = await db.select().from(visitAssignees).where(inArray(visitAssignees.visitId, visitIds));
    const invIds = [...new Set(visitRows.map((v) => v.invoiceId).filter((x): x is string => !!x))];
    const invs = new Map((invIds.length ? await db.select({ id: invoices.id, number: invoices.number, status: invoices.status }).from(invoices).where(inArray(invoices.id, invIds)) : []).map((i) => [i.id, i]));
    // A day's work is planned with the times known when the day began.
    const tz = await companyZone(visitRows[0].companyId);
    const est = await estimateMinutes(visitRows.map((v) => ({ id: v.id, propertyId: v.propertyId, budgetedHours: v.budgetedHours })), dayStarts(tz, visitRows));
    const levels = await agreementsById(visitRows.map((v) => (v.billing === "level" ? v.levelAgreementId : null)));
    const last = new Map((propIds.length ? await db.select({ propertyId: visits.propertyId, on: sql<string>`max(coalesce(${visits.date}, (${visits.completedAt} at time zone 'UTC')::date))::text` })
      .from(visits).where(and(inArray(visits.propertyId, propIds), eq(visits.status, "completed"))).groupBy(visits.propertyId) : []).map((r) => [r.propertyId, r.on]));
    const notes = await db.select({ n: visitDispatchNotes, firstName: employees.firstName, lastName: employees.lastName }).from(visitDispatchNotes).leftJoin(employees, eq(employees.id, visitDispatchNotes.authorId))
      .where(inArray(visitDispatchNotes.visitId, visitIds)).orderBy(asc(visitDispatchNotes.createdAt));
    const files = new Map((await db.select({ id: visitFiles.visitId, n: sql<number>`count(*)::int` }).from(visitFiles).where(inArray(visitFiles.visitId, visitIds)).groupBy(visitFiles.visitId)).map((r) => [r.id, r.n]));
    const fromField = await notesByVisit(visitIds);
    const galleries = await photoCountByProperty(propIds);
    for (const v of visitRows) {
      const p = v.propertyId ? props.get(v.propertyId) : undefined;
      const c = custs.get(v.customerId);
      const inv = v.invoiceId ? invs.get(v.invoiceId) : undefined;
      const e = est.get(v.id);
      const key = eventKey("visit", v.id);
      // Time worked so far: every stretch between Arrived (or Start again) and Stop for now or Completed, up to now for
      // the one being worked (as to-dos count theirs); never the time it stood stopped.
      const tracked = v.status === "completed" || v.status === "on_site" ? Math.round((visitWorkedMinutes(v) ?? 0) * 60) : 0;
      out.push({
        key, kind: "visit", id: v.id, number: v.number, title: v.title, status: v.status as DispatchEvent["status"],
        date: v.date!, endDate: v.endDate, startTime: v.startTime, endTime: v.endTime, color: v.color,
        crewId: v.crewId, assigneeIds: people.filter((x) => x.visitId === v.id).map((x) => x.employeeId),
        customer: c ? { id: c.id, name: customerName(c), phone: c.phone } : null,
        propertyId: v.propertyId,
        location: p ? { address: formatAddress(p), lat: p.lat, lng: p.lng, mapCode: p.mapCode } : v.location ? { address: v.location, lat: null, lng: null, mapCode: null } : null,
        sqFt: p?.lawnSqFt ?? null, lastServiceOn: (p && last.get(p.id)) || null, pets: p?.pets ?? null, notifyBefore: (p?.notifyBefore ?? c?.notifyBefore) || "none",
        budgetedHours: v.budgetedHours, estMinutes: e?.minutes ?? null, estSource: e?.source ?? "none", estOneTech: e?.oneTech ?? null,
        totalCents: o.showPrices ? v.totalCents : null,
        invoiceable: v.billing === "invoice" || (v.billing === "level" && lines.some((l) => l.visitId === v.id && !isCovered(v, l, levels))), invoice: inv && inv.status !== "void" ? inv : null,
        levelBilling: v.billing === "level" && v.levelAgreementId && levels.has(v.levelAgreementId) ? `LB-${levels.get(v.levelAgreementId)!.number}` : null,
        trackedSeconds: tracked, runningSince: v.status === "on_site" && !v.pausedAt && v.startedAt ? (v.resumedAt ?? v.startedAt).toISOString() : null, onSite: v.status === "on_site", stopped: visitStopped(v),
        finishedAt: (v.completedAt ?? v.skippedAt)?.toISOString() ?? null, skipReason: v.skipReason,
        arrived: v.startedAt && v.date ? minuteOfDay(v.startedAt, v.date, tz) : null,
        onTheWay: v.onTheWayAt && v.date ? ((m) => (m >= 0 && m < 1440 ? m : null))(minuteOfDay(v.onTheWayAt, v.date, tz)) : null,
        planned: v.plannedArriveAt && v.date ? { arrive: minuteOfDay(v.plannedArriveAt, v.date, tz), stop: v.plannedStop, minutes: v.plannedMinutes } : null,
        frequency: v.seriesId ? v.repeatLabel ?? "Repeats" : null, seriesId: v.seriesId,
        services: lines.filter((l) => l.visitId === v.id).map((l) => ({ id: l.serviceTypeId, name: l.description, quantity: l.quantity })),
        notes: v.notes, propertyNotes: [p?.gateCode ? `Gate code: ${p.gateCode}` : null, p?.accessNotes, p?.notes].filter(Boolean).join("\n") || null,
        dispatchNotes: notes.filter((n) => n.n.visitId === v.id).map((n) => ({ id: n.n.id, body: n.n.body, by: n.firstName ? `${n.firstName} ${n.lastName}` : null, at: n.n.createdAt.toISOString() })),
        fieldNotes: (fromField.get(v.id) ?? []).filter((n) => !n.reviewed).map((n) => ({ id: n.id, body: n.body, by: n.by, at: n.at, scope: n.scope })),
        propertyPhotos: p ? galleries.get(p.id) ?? 0 : 0,
        fileCount: files.get(v.id) ?? 0, tagIds: v.tagIds ?? [], propertyTagIds: p?.tagIds ?? [], priority: v.priority, windowStart: v.windowStart, windowEnd: v.windowEnd,
        custom: (v.custom ?? {}) as Record<string, unknown>,
        route: o.routeOf.get(key) ?? null,
        pending: v.pendingDispatch,
      });
    }
  }

  if (todoRows.length) {
    const people = await db.select().from(todoAssignees).where(inArray(todoAssignees.todoId, todoIds));
    const notes = await db.select({ n: todoNotes, firstName: employees.firstName, lastName: employees.lastName }).from(todoNotes).leftJoin(employees, eq(employees.id, todoNotes.authorId))
      .where(inArray(todoNotes.todoId, todoIds)).orderBy(asc(todoNotes.createdAt));
    const files = new Map((await db.select({ id: todoFiles.todoId, n: sql<number>`count(*)::int` }).from(todoFiles).where(inArray(todoFiles.todoId, todoIds)).groupBy(todoFiles.todoId)).map((r) => [r.id, r.n]));
    const now = Date.now();
    for (const t of todoRows) {
      const p = t.propertyId ? props.get(t.propertyId) : undefined;
      const c = t.customerId ? custs.get(t.customerId) : undefined;
      const key = eventKey("todo", t.id);
      out.push({
        key, kind: "todo", id: t.id, number: null, title: t.title, status: t.doneAt ? "completed" : t.startedAt ? "on_site" : "open",
        date: t.date, endDate: t.endDate, startTime: t.startTime, endTime: t.endTime, color: t.color,
        crewId: t.crewId, assigneeIds: people.filter((x) => x.todoId === t.id).map((x) => x.employeeId),
        customer: c ? { id: c.id, name: customerName(c), phone: c.phone } : null,
        propertyId: t.propertyId,
        location: p ? { address: formatAddress(p), lat: p.lat, lng: p.lng, mapCode: p.mapCode } : t.location ? { address: t.location, lat: null, lng: null, mapCode: null } : null,
        sqFt: p?.lawnSqFt ?? null, lastServiceOn: null, pets: p?.pets ?? null, notifyBefore: "none",
        budgetedHours: t.budgetedHours, estOneTech: null, estMinutes: t.budgetedHours != null ? Math.round(t.budgetedHours * 60) : null, estSource: t.budgetedHours != null ? "set" : "none",
        totalCents: o.showPrices ? 0 : null, invoiceable: false, invoice: null, levelBilling: null,
        trackedSeconds: t.trackedSeconds + (t.startedAt ? Math.max(0, Math.round((now - t.startedAt.getTime()) / 1000)) : 0),
        runningSince: t.startedAt?.toISOString() ?? null, onSite: !!t.startedAt && !t.doneAt,
        finishedAt: t.doneAt?.toISOString() ?? null, skipReason: null, arrived: null, planned: null, onTheWay: null,
        frequency: t.seriesId ? "Repeats" : null, seriesId: t.seriesId,
        services: [], notes: t.notes, propertyNotes: [p?.gateCode ? `Gate code: ${p.gateCode}` : null, p?.accessNotes, p?.notes].filter(Boolean).join("\n") || null,
        dispatchNotes: notes.filter((n) => n.n.todoId === t.id).map((n) => ({ id: n.n.id, body: n.n.body, by: n.firstName ? `${n.firstName} ${n.lastName}` : null, at: n.n.createdAt.toISOString() })),
        fieldNotes: [], propertyPhotos: 0,
        fileCount: files.get(t.id) ?? 0, tagIds: [], propertyTagIds: [], priority: "normal", windowStart: null, windowEnd: null,
        custom: (t.custom ?? {}) as Record<string, unknown>,
        route: o.routeOf.get(key) ?? null,
        pending: false,
      });
    }
  }
  return out;
}

/** Every work order and to-do on the days given. */
export async function eventsBetween(companyId: string, from: string, to: string, showPrices: boolean) {
  const visitRows = await db.select().from(visits).where(and(eq(visits.companyId, companyId), within(from, to, visits.date, visits.endDate))).orderBy(asc(visits.date), sql`${visits.startTime} nulls last`, asc(visits.number)).limit(5000);
  const todoRows = await db.select().from(todos).where(and(eq(todos.companyId, companyId), within(from, to, todos.date, todos.endDate))).orderBy(asc(todos.date), sql`${todos.startTime} nulls last`, asc(todos.createdAt)).limit(5000);
  const { byKey } = await routeLookup(companyId, { visitIds: visitRows.map((v) => v.id), todoIds: todoRows.map((t) => t.id) });
  return asEvents({ visitRows, todoRows, showPrices, routeOf: byKey });
}

/** The rows behind a set of event keys, all in this company (or it's an error). */
async function rowsFor(companyId: string, keys: string[]) {
  const parsed = [...new Set(keys)].map(parseEventKey);
  const visitIds = parsed.filter((k) => k.kind === "visit").map((k) => k.id);
  const todoIds = parsed.filter((k) => k.kind === "todo").map((k) => k.id);
  const visitRows = visitIds.length ? await db.select().from(visits).where(and(eq(visits.companyId, companyId), inArray(visits.id, visitIds))) : [];
  const todoRows = todoIds.length ? await db.select().from(todos).where(and(eq(todos.companyId, companyId), inArray(todos.id, todoIds))) : [];
  if (visitRows.length !== visitIds.length || todoRows.length !== todoIds.length) throw new HttpError(404, "Some of those weren't found. They may have been deleted; reload the board.");
  if (visitRows.some((v) => v.status === "cancelled")) throw new HttpError(400, "One of those was cancelled since. Reload the board.");
  if (visitRows.some((v) => v.status === "held")) throw new HttpError(400, "One of those was put on hold since (its package was paused). Reload the board.");
  return { visitIds, todoIds, visitRows, todoRows };
}

export async function eventsFor(companyId: string, keys: string[], showPrices = true) {
  const r = await rowsFor(companyId, keys);
  const { byKey } = await routeLookup(companyId, { visitIds: r.visitIds, todoIds: r.todoIds });
  const events = await asEvents({ visitRows: r.visitRows, todoRows: r.todoRows, showPrices, routeOf: byKey });
  const by = new Map(events.map((e) => [e.key, e]));
  return keys.map((k) => by.get(k)!).filter(Boolean);
}

/* ───────────── Measuring a route ───────────── */

type Point = { kind: string; label: string | null; lat: number; lng: number };

/** Where a route starts or ends: the company's place (or the business address), someone's home, a picked spot, or nowhere (open-ended). */
async function resolvePoint(settings: DispatchSettings, p: RoutePointInput, which: "start" | "end"): Promise<Point | null> {
  if (p.kind === "none") return null;
  if (p.kind === "company") {
    const at = (which === "start" ? settings.start : settings.end) ?? settings.depot;
    return at ? { kind: "company", label: at.address, lat: at.lat, lng: at.lng } : null;
  }
  if (p.lat == null || p.lng == null) {
    if (p.kind === "custom" && p.label) {
      const at = await locator(p.label);
      if (!at) throw new HttpError(400, "Couldn't find that address.");
      return { kind: "custom", label: p.label, lat: at.lat, lng: at.lng };
    }
    throw new HttpError(400, p.kind === "crew" ? "This truck has no address set for where its routes begin and end." : p.kind === "employee" ? "No address on file for this employee." : `Pick the ${which} location.`);
  }
  return { kind: p.kind, label: p.label ?? null, lat: p.lat, lng: p.lng };
}

/**
 * The drive into each stop, back to the end, and the totals. Stops with no location add no drive.
 * With `curbside`, each stop is reached on its own side of the street (the start and end, the shop
 * or a home, from either side).
 */
/** What timing a drive for its hour needs to know of a route: its day, when it starts, and how long each stop takes. */
type When = { companyId: string; date: string; startTime: string; minutes: (number | null)[]; day: DayPlan };
type How = Pick<DispatchSettings, "routing" | "roadUrl"> & { traffic?: DispatchSettings["traffic"]; learn?: boolean };
const BY_ESTIMATE: How = { routing: "estimate", roadUrl: null };
/** Whether measuring this way needs the route's day and hours. */
const timed = (how: How, noTraffic?: boolean) => (how.routing === "traffic" && !noTraffic) || !!how.learn;

async function measure(settings: How, start: Pt | null, stops: (Pt | null)[], end: Pt | null, o: { steps?: boolean; curbside?: boolean; when?: When | null; noTraffic?: boolean } = {}) {
  const located = stops.map((p, i) => ({ p, i })).filter((x): x is { p: Pt; i: number } => !!x.p);
  const closes = !!end && located.length > 0;
  const chain: Pt[] = [...(start ? [start] : []), ...located.map((x) => x.p), ...(closes ? [end!] : [])];
  const curb = o.curbside ? [...(start ? [false] : []), ...located.map(() => true), ...(closes ? [false] : [])] : undefined;
  const m = await measureLegs(settings, chain, { steps: o.steps, curb });
  const legs: (Leg | null)[] = stops.map(() => null);
  const steps: (Step[] | null)[] = stops.map(() => null);
  located.forEach((x, n) => {
    const at = n + (start ? 1 : 0);
    if (at > 0) { legs[x.i] = m.legs[at - 1] ?? null; steps[x.i] = m.steps?.[at - 1] ?? null; }
  });
  let endLeg = end && located.length ? m.legs[m.legs.length - 1] ?? null : null;
  // With traffic on, each drive is timed again for the hour the crew makes it. The line, the miles and the turns stay the road server's.
  let measured: Measured = m.measured, trafficSeconds: number | null = null;
  if (settings.routing === "traffic" && settings.traffic && o.when && !o.noTraffic) {
    const t = routeTimeline({ startTime: o.when.startTime, minutes: o.when.minutes, legs, endLeg, day: o.when.day });
    const drives: Drive[] = [], into: (number | "end")[] = [];
    let from = start;
    stops.forEach((p, i) => {
      if (!p) return;
      const leg = legs[i];
      if (leg && from) { drives.push({ from, to: p, depart: t.arrive[i] - leg.seconds / 60, seconds: leg.seconds }); into.push(i); }
      from = p;
    });
    if (endLeg && from && end) { drives.push({ from, to: end, depart: t.endAt - endLeg.seconds / 60, seconds: endLeg.seconds }); into.push("end"); }
    const timed = await trafficTimes(o.when.companyId, { routing: settings.routing, traffic: settings.traffic }, { date: o.when.date, drives, tz: await companyZone(o.when.companyId) });
    if (timed) {
      timed.forEach((d, k) => {
        const i = into[k];
        if (i === "end") endLeg = { meters: endLeg!.meters, seconds: d.seconds };
        else legs[i] = { meters: legs[i]!.meters, seconds: d.seconds };
      });
      measured = "traffic";
      trafficSeconds = timed.some((d) => d.free != null) ? timed.reduce((sum, d) => sum + (d.free == null ? 0 : Math.max(0, d.seconds - d.free)), 0) : null;
    }
  }
  // What the crews' own drives have shown goes on top (when the company uses it and there is enough history): the
  // drives as measured are kept beside it, so the learning always compares the real drive with the measured one.
  let base: (number | null)[] = stops.map(() => null), endBase: number | null = null, learnedSeconds: number | null = null;
  if (settings.learn && o.when) {
    const c = correctLegs((await storedModel(o.when.companyId, measured))?.model ?? null, o.when, legs, endLeg, !!start);
    if (c) {
      base = legs.map((l) => (l ? Math.round(l.seconds) : null));
      endBase = endLeg ? Math.round(endLeg.seconds) : null;
      c.legs.forEach((l, i) => { legs[i] = l; });
      endLeg = c.endLeg;
      learnedSeconds = c.learnedSeconds;
    }
  }
  const all = [...legs.filter((l): l is Leg => !!l), ...(endLeg ? [endLeg] : [])];
  return {
    legs, endLeg, base, endBase, learnedSeconds, steps, endSteps: end && located.length ? m.steps?.[m.legs.length - 1] ?? null : null,
    totalMeters: all.reduce((s, l) => s + l.meters, 0), totalDriveSeconds: all.reduce((s, l) => s + l.seconds, 0),
    // With no stop on the map there is no drive to bring in curbside, so nothing was refused.
    geometry: m.geometry, measured, trafficSeconds, curbside: m.curbside || (!!o.curbside && located.length === 0 && m.measured === "road"),
  };
}

const onDay = (e: { date: string; endDate: string | null }, date: string) => e.date <= date && (e.endDate ?? e.date) >= date;

/** A route before it's saved: the order (optimized when asked), each drive, the totals and the line to draw. */
/**
 * `startTime` is when the route starts, for drive times that follow the hour of the day (left out: the crew's start).
 * `noTraffic` leaves the drives at the road server's times: a route still being built is measured over and over, and
 * the traffic service is asked once, when it is saved.
 */
export async function previewRoute(companyId: string, b: { date: string; keys: string[]; start: RoutePointInput; end: RoutePointInput; optimize?: boolean; pinnedFirst?: boolean; locked?: string[]; steps?: boolean; curbside?: boolean; startTime?: string }, o: { estimateOnly?: boolean; anyDay?: boolean; noTraffic?: boolean } = {}) {
  const settings = await dispatchSettings(companyId);
  // Left unsaid, the company's own choice for new routes.
  const curbside = b.curbside ?? settings.curbside;
  const how: How = o.estimateOnly ? { ...BY_ESTIMATE, learn: settings.learn } : settings;
  const events = await eventsFor(companyId, b.keys);
  // "What if these went on that day": work orders still on the waiting list or another day are fine to measure.
  const missing = o.anyDay ? undefined : events.find((e) => !onDay(e, b.date));
  if (missing) throw new HttpError(409, `“${missing.title}” isn't scheduled on ${longDay(b.date)} any more. Take it off the route, then save again.`);
  const start = await resolvePoint(settings, b.start, "start");
  const end = await resolvePoint(settings, b.end, "end");
  const at = (e: (typeof events)[number]): Pt | null => (e.location?.lat != null && e.location.lng != null ? { lat: e.location.lat, lng: e.location.lng } : null);
  let order = events;
  if (b.optimize && events.length > 1) {
    const pts = events.map(at);
    const located = pts.map((p, i) => ({ p, i })).filter((x): x is { p: Pt; i: number } => !!x.p);
    const all: Pt[] = [...(start ? [start] : []), ...located.map((x) => x.p), ...(end ? [end] : [])];
    const matrix = await driveMatrix(how, all, curbside ? [...(start ? [false] : []), ...located.map(() => true), ...(end ? [false] : [])] : undefined);
    const col = new Map(located.map((x, n) => [x.i, n + (start ? 1 : 0)]));
    const idx = (i: number) => (i === START ? 0 : i === END ? all.length - 1 : col.get(i)!);
    const held = new Set(b.locked ?? []);
    const seq = optimizeOrder(events.length, (a, c) => matrix[idx(a)][idx(c)], {
      hasStart: !!start, hasEnd: !!end,
      first: b.pinnedFirst && pts[0] ? 0 : null,
      last: pts.map((p, i) => (p ? -1 : i)).filter((i) => i >= 0),
      // Locked stops keep the place they have in the list; the rest are ordered around them.
      fixed: events.map((e, i) => (held.has(e.key) ? i : -1)).filter((i) => i >= 0),
    });
    order = seq.map((i) => events[i]);
  }
  const crew = commonCrew(order);
  const when: When | null = timed(how, o.noTraffic)
    ? { companyId, date: b.date, startTime: b.startTime ?? (crew ? await crewStart(companyId, crew, b.date) : DEFAULT_START_TIME), minutes: order.map((e) => e.estMinutes), day: settings.day } : null;
  const m = await measure(how, start, order.map(at), end, { steps: b.steps, curbside, when, noTraffic: o.noTraffic });
  return {
    date: b.date, keys: order.map((e) => e.key), start, end,
    // What was asked for, and whether the drives really arrive that way (not on estimates, or where the server couldn't).
    curbside, curbsideMeasured: m.curbside,
    stops: order.map((e, i) => ({ key: e.key, leg: m.legs[i], base: m.base[i], minutes: e.estMinutes, located: !!at(e), steps: m.steps[i] })),
    endLeg: m.endLeg, endBase: m.endBase, endSteps: m.endSteps, totalMeters: m.totalMeters, totalDriveSeconds: m.totalDriveSeconds, geometry: m.geometry, measured: m.measured, trafficSeconds: m.trafficSeconds, learnedSeconds: m.learnedSeconds,
    optimized: !!b.optimize, events: order,
  };
}

/* ───────────── Keeping routes in step ───────────── */

/** Takes events off whatever routes they're on. Returns the routes that still have stops (to re-measure); empty ones are removed. */
export async function unrouteIn(tx: Tx, o: { visitIds?: string[]; todoIds?: string[] }) {
  const ors = [];
  if (o.visitIds?.length) ors.push(inArray(dispatchStops.visitId, o.visitIds));
  if (o.todoIds?.length) ors.push(inArray(dispatchStops.todoId, o.todoIds));
  if (!ors.length) return { removed: 0, routeIds: [] as string[] };
  const gone = await tx.delete(dispatchStops).where(or(...ors)).returning({ routeId: dispatchStops.routeId });
  const routeIds = [...new Set(gone.map((g) => g.routeId))];
  if (!routeIds.length) return { removed: 0, routeIds };
  const left = await tx.select({ routeId: dispatchStops.routeId }).from(dispatchStops).where(inArray(dispatchStops.routeId, routeIds));
  const alive = new Set(left.map((l) => l.routeId));
  const empty = routeIds.filter((id) => !alive.has(id));
  if (empty.length) await tx.delete(dispatchRoutes).where(inArray(dispatchRoutes.id, empty));
  return { removed: gone.length, routeIds: routeIds.filter((id) => alive.has(id)) };
}

/** Renumbers a route's stops from 1 and measures its drives again (after stops left it, or its order changed). */
export async function refreshRoutes(companyId: string, routeIds: string[], o: { estimateOnly?: boolean } = {}) {
  if (!routeIds.length) return;
  const settings = await dispatchSettings(companyId);
  const how: How = o.estimateOnly ? { ...BY_ESTIMATE, learn: settings.learn } : settings;
  const routes = await db.select().from(dispatchRoutes).where(and(eq(dispatchRoutes.companyId, companyId), inArray(dispatchRoutes.id, routeIds)));
  for (const r of routes) {
    const stops = await db.select().from(dispatchStops).where(eq(dispatchStops.routeId, r.id)).orderBy(asc(dispatchStops.stopOrder));
    if (!stops.length) { await db.delete(dispatchRoutes).where(eq(dispatchRoutes.id, r.id)); continue; }
    const vIds = stops.map((s) => s.visitId).filter((x): x is string => !!x);
    const tIds = stops.map((s) => s.todoId).filter((x): x is string => !!x);
    const where = new Map<string, Pt | null>();
    if (vIds.length) for (const x of await db.select({ id: visits.id, lat: properties.lat, lng: properties.lng }).from(visits).leftJoin(properties, eq(properties.id, visits.propertyId)).where(inArray(visits.id, vIds))) where.set(x.id, x.lat != null && x.lng != null ? { lat: x.lat, lng: x.lng } : null);
    if (tIds.length) for (const x of await db.select({ id: todos.id, lat: properties.lat, lng: properties.lng }).from(todos).leftJoin(properties, eq(properties.id, todos.propertyId)).where(inArray(todos.id, tIds))) where.set(x.id, x.lat != null && x.lng != null ? { lat: x.lat, lng: x.lng } : null);
    const start = r.startKind !== "none" && r.startLat != null && r.startLng != null ? { lat: r.startLat, lng: r.startLng } : null;
    const end = r.endKind !== "none" && r.endLat != null && r.endLng != null ? { lat: r.endLat, lng: r.endLng } : null;
    // Timing a drive for its hour needs how long each stop takes.
    let when: When | null = null;
    if (timed(how)) {
      const est = new Map((await eventsFor(companyId, stops.map((s) => (s.visitId ? eventKey("visit", s.visitId) : eventKey("todo", s.todoId!))), false)).map((e) => [e.id, e.estMinutes]));
      when = { companyId, date: r.date, startTime: r.startTime, minutes: stops.map((s) => est.get((s.visitId ?? s.todoId)!) ?? null), day: settings.day };
    }
    const m = await measure(how, start, stops.map((s) => where.get((s.visitId ?? s.todoId)!) ?? null), end, { curbside: r.curbside, when });
    await db.transaction(async (tx) => {
      for (const [i, s] of stops.entries()) await tx.update(dispatchStops).set({ stopOrder: i + 1, driveSeconds: m.legs[i]?.seconds ?? null, driveMeters: m.legs[i]?.meters ?? null, baseSeconds: m.base[i] }).where(eq(dispatchStops.id, s.id));
      await tx.update(dispatchRoutes).set({ totalMeters: m.totalMeters, totalDriveSeconds: m.totalDriveSeconds, endMeters: m.endLeg?.meters ?? null, endSeconds: m.endLeg?.seconds ?? null, geometry: m.geometry, measured: m.measured, trafficSeconds: m.trafficSeconds, learnedSeconds: m.learnedSeconds, endBaseSeconds: m.endBase, updatedAt: new Date() }).where(eq(dispatchRoutes.id, r.id));
    });
  }
}

/**
 * Measures a day's saved routes again (one crew's, or everyone's): after a start time changes, or when a dispatcher
 * asks. Routes copied to later weeks are saved on estimates; this is what gives them real roads (and traffic).
 */
export async function retimeRoutes(companyId: string, o: { from: string; to: string; crewId?: string | null; onlyTraffic?: boolean }) {
  if (o.onlyTraffic && (await dispatchSettings(companyId)).routing !== "traffic") return { routes: 0, traffic: 0 };
  const where = and(eq(dispatchRoutes.companyId, companyId), gte(dispatchRoutes.date, o.from), lte(dispatchRoutes.date, o.to), o.crewId ? eq(dispatchRoutes.crewId, o.crewId) : undefined);
  const ids = (await db.select({ id: dispatchRoutes.id }).from(dispatchRoutes).where(where)).map((r) => r.id);
  if (!ids.length) return { routes: 0, traffic: 0 };
  await refreshRoutes(companyId, ids);
  const after = await db.select({ measured: dispatchRoutes.measured }).from(dispatchRoutes).where(inArray(dispatchRoutes.id, ids));
  return { routes: after.length, traffic: after.filter((r) => r.measured === "traffic").length };
}

/* ───────────── Learning from the crews' own drives ───────────── */

/**
 * Puts what was learned onto the saved routes from today on (or takes it off, when the company doesn't use it or
 * there isn't enough history). No road server or traffic service is asked: each drive's measured time is kept, so
 * this is arithmetic.
 */
export async function applyLearning(companyId: string) {
  const settings = await dispatchSettings(companyId);
  const today = await companyToday(companyId);
  const { routes } = await routeLookup(companyId, { from: today, to: addDaysYmd(today, 400) });
  if (!routes.length) return 0;
  const events = await eventsFor(companyId, routes.flatMap((r) => r.stops.map((s) => s.key)), false);
  const minutesOf = new Map(events.map((e) => [e.key, e.estMinutes]));
  const models = new Map<string, DriveModel | null>();
  let changed = 0;
  for (const r of routes) {
    const method = (r.measured ?? "estimate") as Measured;
    if (settings.learn && !models.has(method)) models.set(method, (await storedModel(companyId, method))?.model ?? null);
    const measuredLegs = r.stops.map((s) => (s.leg ? { meters: s.leg.meters, seconds: s.base ?? s.leg.seconds } : null));
    const measuredEnd = r.endSeconds != null && r.endMeters != null ? { meters: r.endMeters, seconds: r.endBaseSeconds ?? r.endSeconds } : null;
    const c = settings.learn ? correctLegs(models.get(method) ?? null, { date: r.date, startTime: r.startTime, minutes: r.stops.map((s) => minutesOf.get(s.key) ?? null), day: settings.day }, measuredLegs, measuredEnd, r.startKind !== "none" && r.startLat != null) : null;
    const legs = c?.legs ?? measuredLegs, endLeg = c ? c.endLeg : measuredEnd;
    const same = r.stops.every((s, i) => (s.leg?.seconds ?? null) === (legs[i]?.seconds ?? null) && s.base === (c && measuredLegs[i] ? measuredLegs[i]!.seconds : null))
      && (r.endSeconds ?? null) === (endLeg?.seconds ?? null) && (r.learnedSeconds ?? null) === (c?.learnedSeconds ?? null);
    if (same) continue;
    const total = [...legs, endLeg].reduce((sum, l) => sum + (l?.seconds ?? 0), 0);
    const rows = await db.select({ id: dispatchStops.id }).from(dispatchStops).where(eq(dispatchStops.routeId, r.id)).orderBy(asc(dispatchStops.stopOrder));
    await db.transaction(async (tx) => {
      for (const [i, row] of rows.entries()) await tx.update(dispatchStops).set({ driveSeconds: legs[i]?.seconds ?? null, baseSeconds: c && measuredLegs[i] ? measuredLegs[i]!.seconds : null }).where(eq(dispatchStops.id, row.id));
      await tx.update(dispatchRoutes).set({ endSeconds: endLeg?.seconds ?? null, endBaseSeconds: c && measuredEnd ? measuredEnd.seconds : null, totalDriveSeconds: total, learnedSeconds: c?.learnedSeconds ?? null, updatedAt: new Date() }).where(eq(dispatchRoutes.id, r.id));
    });
    changed += 1;
  }
  return changed;
}

/** Works out again what the crews' drives show, and brings the coming routes in line with it. */
export async function relearn(companyId: string) {
  const settings = await dispatchSettings(companyId);
  const fit = await fitCompany(companyId, { today: await companyToday(companyId), tz: await companyZone(companyId), current: settings.routing });
  const routes = await applyLearning(companyId);
  return { ...fit, routes };
}

/** Each night, for the companies that use it: what the crews' drives show is worked out again, and the coming routes brought in line. */
export async function runDriveLearning(now = new Date()) {
  const rows = await db.select({ id: companies.id, tz: companies.timezone }).from(companies).where(sql`${companies.dispatchSettings} ->> 'learn' = 'true'`);
  let done = 0;
  for (const c of rows) {
    const tz = c.tz ?? "America/Chicago";
    const local = localParts(now, tz);
    // After 2 am, so yesterday is whole and nobody's day shifts under them.
    if (local.minutes < 120) continue;
    const [last] = await db.select({ at: sql<string | null>`max(${driveLearning.fittedAt})` }).from(driveLearning).where(eq(driveLearning.companyId, c.id));
    if (last?.at && localParts(new Date(last.at), tz).date >= local.date) continue;
    await relearn(c.id).then(() => { done += 1; }).catch((err) => console.error("drive learning failed", err));
  }
  return done;
}

/**
 * What the boards know of the learning: whether it's on and in use. Admins also get what was learned. In use, it is
 * worked out each night (so a day's plan doesn't shift under the crew); not in use, it is worked out when an admin
 * looks and it is hours old, so they see what turning it on would do.
 */
export async function learningInfo(companyId: string, settings: DispatchSettings, admin: boolean): Promise<LearningInfo> {
  let kept = await storedModel(companyId, settings.routing);
  if (admin && (!kept || (!settings.learn && Date.now() - kept.fittedAt.getTime() > 6 * 3600_000))) {
    const fit = await relearn(companyId);
    const model = fit.models.get(settings.routing);
    kept = model ? { model, fittedAt: fit.fittedAt } : null;
  }
  const info: LearningInfo = { on: settings.learn, ready: !!kept?.model.ready };
  return admin ? { ...info, model: kept?.model ?? null, fittedAt: kept?.fittedAt.toISOString() ?? null } : info;
}

/** Locks a routed stop in place (or frees it): Optimize orders the other stops around the locked ones. */
export async function lockStop(companyId: string, b: { key: string; locked: boolean }) {
  const k = parseEventKey(b.key);
  await rowsFor(companyId, [b.key]);
  const done = await db.update(dispatchStops).set({ locked: b.locked }).where(k.kind === "visit" ? eq(dispatchStops.visitId, k.id) : eq(dispatchStops.todoId, k.id)).returning({ id: dispatchStops.id });
  if (!done.length) throw new HttpError(400, "Put it on a route first: only a stop with a place in the order can be locked there.");
  return { key: b.key, locked: b.locked };
}

export async function unroute(companyId: string, keys: string[]) {
  const r = await rowsFor(companyId, keys);
  const done = await db.transaction((tx) => unrouteIn(tx, r));
  await refreshRoutes(companyId, done.routeIds);
  return { unrouted: done.removed };
}

/* ───────────── Who does it ───────────── */

async function checkAssignment(companyId: string, a: { crewId?: string | null; employeeIds: string[] }) {
  if (a.crewId) {
    const [c] = await db.select({ id: crews.id }).from(crews).where(and(eq(crews.id, a.crewId), eq(crews.companyId, companyId)));
    if (!c) throw new HttpError(400, "That truck isn't in your company");
    return { crewId: a.crewId, people: await truckPeopleOn(db, companyId, a.crewId, null) };
  }
  const people = [...new Set(a.employeeIds)];
  if (people.length) {
    const found = await db.select({ id: employees.id }).from(employees).where(and(eq(employees.companyId, companyId), inArray(employees.id, people)));
    if (found.length !== people.length) throw new HttpError(400, "One of the people picked isn't on the team");
  }
  return { crewId: null, people };
}

/**
 * Gives events to a truck (or people). A truck's work gets the truck's people for its day (`peopleOn`: a helper added
 * that day, someone off), else `people`.
 */
async function assignIn(tx: Tx, r: { visitIds: string[]; todoIds: string[]; visitRows?: { id: string; date: string | null }[]; todoRows?: { id: string; date: string | null }[] }, to: { crewId: string | null; people: string[]; peopleOn?: (date: string | null) => string[] }) {
  const who = (rows: { id: string; date: string | null }[] | undefined, id: string) => (to.peopleOn ? to.peopleOn(rows?.find((x) => x.id === id)?.date ?? null) : to.people);
  if (r.visitIds.length) {
    await tx.update(visits).set({ crewId: to.crewId, updatedAt: new Date() }).where(inArray(visits.id, r.visitIds));
    await tx.delete(visitAssignees).where(inArray(visitAssignees.visitId, r.visitIds));
    const rows = r.visitIds.flatMap((visitId) => who(r.visitRows, visitId).map((employeeId) => ({ visitId, employeeId })));
    if (rows.length) await tx.insert(visitAssignees).values(rows);
  }
  if (r.todoIds.length) {
    await tx.update(todos).set({ crewId: to.crewId, updatedAt: new Date() }).where(inArray(todos.id, r.todoIds));
    await tx.delete(todoAssignees).where(inArray(todoAssignees.todoId, r.todoIds));
    const rows = r.todoIds.flatMap((todoId) => who(r.todoRows, todoId).map((employeeId) => ({ todoId, employeeId })));
    if (rows.length) await tx.insert(todoAssignees).values(rows);
  }
}

/**
 * Gives events to one crew (its members come along) or to people (which clears the crew), or to
 * nobody. A stop that moves to a different lane comes off its route; one that stays put stays on.
 */
export async function assignEvents(companyId: string, b: { keys: string[]; crewId?: string | null; employeeIds: string[] }) {
  const to = await checkAssignment(companyId, b);
  const r = await rowsFor(companyId, b.keys);
  const before = await eventsFor(companyId, b.keys, false);
  const lane = laneKeyOf({ crewId: to.crewId, assigneeIds: to.people });
  const moved = before.filter((e) => laneKeyOf(e) !== lane);
  const movedVisits = moved.filter((e) => e.kind === "visit").map((e) => e.id);
  const movedTodos = moved.filter((e) => e.kind === "todo").map((e) => e.id);
  // Each one gets the truck's people for its own day.
  const peopleOn = to.crewId ? await truckPeopleByDate(db, companyId, to.crewId, [...r.visitRows.map((v) => v.date), ...r.todoRows.map((t) => t.date)]) : undefined;
  const done = await db.transaction(async (tx) => {
    await assignIn(tx, r, { ...to, peopleOn });
    return unrouteIn(tx, { visitIds: movedVisits, todoIds: movedTodos });
  });
  await refreshRoutes(companyId, done.routeIds);
  return { assigned: b.keys.length, unrouted: done.removed, crewId: to.crewId, people: to.people.length };
}

/* ───────────── Which day ───────────── */

/**
 * What a work order changing day resets, wherever it's moved from (Edit work orders, dragging it to another day,
 * Reschedule): a started one (Stop for now, or left running) goes back to not started, keeping the minutes already
 * worked on it; a skipped one re-opens. A completed one never gets here: it can't change day.
 */
export function newDayFields(v: Pick<Visit, "status" | "startedAt" | "completedAt" | "pausedAt" | "resumedAt" | "workedBeforeMinutes">) {
  if (v.status === "on_site") return { status: "open", startedAt: null, pausedAt: null, resumedAt: null, pauseReason: null, workedBeforeMinutes: visitWorkedMinutes(v) ?? 0 };
  if (v.status === "skipped") return { status: "open", skippedAt: null, skipReason: null, finishedById: null };
  return {};
}

/** Moves events to another day, keeping who does them (and a multi-day one's length). Skipped ones re-open; completed ones can't move. */
export async function rescheduleEvents(companyId: string, b: { keys: string[]; date: string }, tell: PrevisitTell = {}) {
  const r = await rowsFor(companyId, b.keys);
  if (r.visitRows.some((v) => v.status === "completed") || r.todoRows.some((t) => t.doneAt)) throw new HttpError(400, "Completed ones can't be rescheduled. Take them out of the selection.");
  if (r.visitRows.some((v) => !v.date)) throw new HttpError(400, "One of those is on the waiting list; schedule it from there.");
  let reopened = 0;
  const done = await db.transaction(async (tx) => {
    for (const v of r.visitRows) {
      if (v.status === "skipped") reopened++;
      const length = v.endDate && v.date ? Math.round((Date.parse(v.endDate) - Date.parse(v.date)) / 86_400_000) : 0;
      await tx.update(visits).set({
        date: b.date, endDate: length > 0 ? addDays(b.date, length) : null,
        ...(v.date !== b.date ? newDayFields(v) : {}),
        updatedAt: new Date(),
      }).where(eq(visits.id, v.id));
    }
    for (const t of r.todoRows) {
      const length = t.endDate ? Math.round((Date.parse(t.endDate) - Date.parse(t.date)) / 86_400_000) : 0;
      await tx.update(todos).set({ date: b.date, endDate: length > 0 ? addDays(b.date, length) : null, updatedAt: new Date() }).where(eq(todos.id, t.id));
    }
    // Ones that had their truck's people for the old day take the truck's people for the new one.
    await followTruckDay(tx, companyId, r.visitRows.map((v) => ({ visitId: v.id, crewId: v.crewId, from: v.date, to: b.date })));
    // Customers already told about the old day hear it moved; the rest hear the evening before the new day.
    const q = await onDayChange(tx, { companyId, by: tell.by ?? null, message: tell.message, reason: tell.reason, rows: r.visitRows.map((v) => ({ visitId: v.id, from: v.date, to: b.date, wasTold: v.notifiedFor, pending: v.pendingDispatch })) });
    return { ...(await unrouteIn(tx, r)), queued: q.queued };
  });
  await refreshRoutes(companyId, done.routeIds);
  // What's queued goes now (outside quiet hours).
  const told = done.queued ? await sendPrevisit(companyId, { by: tell.by ?? null }) : nobodyTold();
  return { rescheduled: b.keys.length, reopened, unrouted: done.removed, queued: done.queued, ...told };
}

/** Back to the waiting list: the scheduled day becomes the earliest date; the latest is kept, set, or left empty. */
export async function toWaitlist(companyId: string, b: { keys: string[]; dueBy: "keep" | string | null }, reason = "Moved from dispatch", tell: PrevisitTell = {}) {
  const r = await rowsFor(companyId, b.keys);
  if (r.todoRows.length) throw new HttpError(400, "To-dos can't go on the waiting list; only work orders can. Take the to-dos out of the selection.");
  if (r.visitRows.some((v) => v.status === "completed")) throw new HttpError(400, "Completed work orders can't go back to the waiting list");
  const done = await db.transaction(async (tx) => {
    for (const v of r.visitRows) {
      const dueBy = b.dueBy === "keep" ? v.dueBy : b.dueBy;
      await tx.update(visits).set({
        date: null, endDate: null, startTime: null, endTime: null, status: "open", startedAt: null, skippedAt: null, skipReason: null,
        // A started job goes back not started, keeping the minutes already worked on it.
        pausedAt: null, resumedAt: null, pauseReason: null, ...(v.status === "on_site" ? { workedBeforeMinutes: visitWorkedMinutes(v) ?? 0 } : {}),
        releaseOn: v.date ?? v.releaseOn, dueBy: dueBy && v.date && dueBy < v.date ? null : dueBy,
        waitingSince: new Date(), backReason: reason, updatedAt: new Date(),
      }).where(eq(visits.id, v.id));
    }
    // Customers already told about the day hear it's off for now.
    const q = await onDayChange(tx, { companyId, by: tell.by ?? null, reason: tell.reason, rows: r.visitRows.map((v) => ({ visitId: v.id, from: v.date, to: null, wasTold: v.notifiedFor, pending: v.pendingDispatch })) });
    return { ...(await unrouteIn(tx, r)), queued: q.queued };
  });
  await refreshRoutes(companyId, done.routeIds);
  const told = done.queued ? await sendPrevisit(companyId, { by: tell.by ?? null }) : nobodyTold();
  return { moved: r.visitRows.length, unrouted: done.removed, queued: done.queued, ...told };
}

/** A copy of each (same day, people and services), open and not on a route or an invoice. */
export async function duplicateEvents(companyId: string, by: string, keys: string[]) {
  const r = await rowsFor(companyId, keys);
  const made: string[] = [];
  await db.transaction(async (tx) => {
    let [{ n }] = await tx.select({ n: sql<number>`coalesce(max(${visits.number}), 1000)` }).from(visits).where(eq(visits.companyId, companyId));
    for (const v of r.visitRows) {
      const { id: _id, number: _n, createdAt: _c, updatedAt: _u, status: _s, startedAt: _st, completedAt: _co, completedLat: _la, completedLng: _ln, completedAccuracy: _ac, skippedAt: _sk, finishedById: _f, skipReason: _sr, completionNotes: _cn, invoiceId: _i, seriesId: _se, repeatLabel: _r, earlyReason: _er, earlyById: _eb, earlyAt: _ea, waitingSince: _w, backReason: _b, timedMinutes: _tm, plannedArriveAt: _pa, plannedStop: _ps, plannedMinutes: _pm, plannedDriveSeconds: _pd, plannedBaseSeconds: _pb, plannedMeasured: _pme, pausedAt: _pz, resumedAt: _rz, workedBeforeMinutes: _wb, pauseReason: _pr, ...copy } = v;
      const [row] = await tx.insert(visits).values({ ...copy, number: ++n, createdById: by }).returning({ id: visits.id });
      const lines = await tx.select().from(visitLines).where(eq(visitLines.visitId, v.id));
      if (lines.length) await tx.insert(visitLines).values(lines.map(({ id: _l, ...l }) => ({ ...l, visitId: row.id })));
      const people = await tx.select().from(visitAssignees).where(eq(visitAssignees.visitId, v.id));
      if (people.length) await tx.insert(visitAssignees).values(people.map((p) => ({ visitId: row.id, employeeId: p.employeeId })));
      made.push(eventKey("visit", row.id));
    }
    for (const t of r.todoRows) {
      const { id: _id, createdAt: _c, updatedAt: _u, doneAt: _d, doneById: _db, startedAt: _s, trackedSeconds: _t, seriesId: _se, repeat: _r, ...copy } = t;
      const [row] = await tx.insert(todos).values({ ...copy, createdById: by }).returning({ id: todos.id });
      const people = await tx.select().from(todoAssignees).where(eq(todoAssignees.todoId, t.id));
      if (people.length) await tx.insert(todoAssignees).values(people.map((p) => ({ todoId: row.id, employeeId: p.employeeId })));
      made.push(eventKey("todo", row.id));
    }
  });
  return { duplicated: made.length, keys: made };
}

/**
 * Deletes events, each to the recycle bin as its own item. A work order on a live invoice stays (`kept`), and so does
 * a finished one unless the owner is deleting (`keptFinished`). Their stops go with them and the routes close up.
 */
export async function deleteEvents(companyId: string, keys: string[], by: { id: string; owner: boolean }) {
  const r = await rowsFor(companyId, keys);
  const invIds = r.visitRows.map((v) => v.invoiceId).filter((x): x is string => !!x);
  const live = new Set((invIds.length ? await db.select({ id: invoices.id }).from(invoices).where(and(inArray(invoices.id, invIds), sql`${invoices.status} <> 'void'`)) : []).map((i) => i.id));
  const free = r.visitRows.filter((v) => !v.invoiceId || !live.has(v.invoiceId));
  const visitIds = free.filter((v) => by.owner || v.status !== "completed").map((v) => v.id);
  const done = await db.transaction(async (tx) => {
    const res = await unrouteIn(tx, { visitIds, todoIds: r.todoIds });
    await binVisits(tx, { companyId, byId: by.id }, visitIds);
    await binTodos(tx, { companyId, byId: by.id }, r.todoIds);
    return res;
  });
  await refreshRoutes(companyId, done.routeIds);
  return { deleted: visitIds.length + r.todoIds.length, kept: r.visitRows.length - free.length, keptFinished: free.length - visitIds.length };
}

/* ───────────── Saving a route ───────────── */

async function writeRoute(tx: Tx, o: {
  companyId: string; by: string | null; id?: string; date: string; crewId: string | null; start: Point | null; end: Point | null; startKind: string; endKind: string;
  startTime: string; pinnedFirst: boolean; curbside: boolean; keys: string[]; legs: (Leg | null)[]; endLeg: Leg | null; totalMeters: number; totalDriveSeconds: number; geometry: [number, number][] | null; measured: string; trafficSeconds: number | null;
  /** The drives as measured, where what the crews' own drives have shown was added (see measure). */
  base: (number | null)[]; endBase: number | null; learnedSeconds: number | null;
}) {
  const parsed = o.keys.map(parseEventKey);
  // Stops that were on other routes leave them.
  const elsewhere = await unrouteOthers(tx, parsed, o.id);
  const values = {
    date: o.date, crewId: o.crewId, startKind: o.startKind, startLabel: o.start?.label ?? null, startLat: o.start?.lat ?? null, startLng: o.start?.lng ?? null,
    endKind: o.endKind, endLabel: o.end?.label ?? null, endLat: o.end?.lat ?? null, endLng: o.end?.lng ?? null, startTime: o.startTime, pinnedFirst: o.pinnedFirst, curbside: o.curbside,
    totalMeters: o.totalMeters, totalDriveSeconds: o.totalDriveSeconds, endMeters: o.endLeg?.meters ?? null, endSeconds: o.endLeg?.seconds ?? null, geometry: o.geometry, measured: o.measured, trafficSeconds: o.trafficSeconds, learnedSeconds: o.learnedSeconds, endBaseSeconds: o.endBase, updatedAt: new Date(),
  };
  let id = o.id;
  // Stops that were locked on this route stay locked through a reorder.
  const locked = new Set<string>();
  if (id) {
    await tx.update(dispatchRoutes).set(values).where(eq(dispatchRoutes.id, id));
    const gone = await tx.delete(dispatchStops).where(eq(dispatchStops.routeId, id)).returning({ visitId: dispatchStops.visitId, todoId: dispatchStops.todoId, locked: dispatchStops.locked });
    for (const g of gone) if (g.locked) locked.add((g.visitId ?? g.todoId)!);
  } else {
    [{ id }] = await tx.insert(dispatchRoutes).values({ ...values, companyId: o.companyId, createdById: o.by }).returning({ id: dispatchRoutes.id });
  }
  await tx.insert(dispatchStops).values(parsed.map((k, i) => ({
    routeId: id!, visitId: k.kind === "visit" ? k.id : null, todoId: k.kind === "todo" ? k.id : null, stopOrder: i + 1,
    driveSeconds: o.legs[i]?.seconds ?? null, driveMeters: o.legs[i]?.meters ?? null, baseSeconds: o.base[i] ?? null, locked: locked.has(k.id),
  })));
  return { id: id!, elsewhere };
}

async function unrouteOthers(tx: Tx, parsed: { kind: EventKind; id: string }[], keepRouteId?: string) {
  const visitIds = parsed.filter((k) => k.kind === "visit").map((k) => k.id);
  const todoIds = parsed.filter((k) => k.kind === "todo").map((k) => k.id);
  const ors = [];
  if (visitIds.length) ors.push(inArray(dispatchStops.visitId, visitIds));
  if (todoIds.length) ors.push(inArray(dispatchStops.todoId, todoIds));
  if (!ors.length) return [] as string[];
  const gone = await tx.delete(dispatchStops).where(and(or(...ors), keepRouteId ? sql`${dispatchStops.routeId} <> ${keepRouteId}` : undefined)).returning({ routeId: dispatchStops.routeId });
  const routeIds = [...new Set(gone.map((g) => g.routeId))];
  if (!routeIds.length) return routeIds;
  const alive = new Set((await tx.select({ routeId: dispatchStops.routeId }).from(dispatchStops).where(inArray(dispatchStops.routeId, routeIds))).map((l) => l.routeId));
  const empty = routeIds.filter((id) => !alive.has(id));
  if (empty.length) await tx.delete(dispatchRoutes).where(inArray(dispatchRoutes.id, empty));
  return routeIds.filter((id) => alive.has(id));
}

/** The one crew every stop shares, if there is one (a route belongs to one lane). */
const commonCrew = (events: { crewId: string | null }[]) => (events.length && events.every((e) => e.crewId && e.crewId === events[0].crewId) ? events[0].crewId : null);

/**
 * Saves a route for a day: a new one, or (with `id`) the same one again with its changes. "Assign
 * all" gives every stop a crew or people as it saves; `future` copies the order to the same weekday
 * in later weeks for the stops that repeat.
 */
export async function saveRoute(companyId: string, by: string, b: RouteSaveInput) {
  if (b.keys.length > DISPATCH_ROUTE_MAX) throw new HttpError(400, `A route is limited to ${DISPATCH_ROUTE_MAX} stops. Split it into smaller routes.`);
  if (new Set(b.keys).size !== b.keys.length) throw new HttpError(400, "A stop is on the route twice");
  // Curbside arrival: what was chosen now; else what the saved route had; else the company's choice for new routes.
  let curbside = b.curbside;
  if (b.id) {
    const [r] = await db.select({ id: dispatchRoutes.id, date: dispatchRoutes.date, curbside: dispatchRoutes.curbside }).from(dispatchRoutes).where(and(eq(dispatchRoutes.id, b.id), eq(dispatchRoutes.companyId, companyId)));
    if (!r) throw new HttpError(404, "That route isn't there any more. Someone may have changed it; reload the board.");
    curbside ??= r.curbside;
  }
  const to = b.assign ? await checkAssignment(companyId, { crewId: b.assign.crewId, employeeIds: b.assign.employeeIds }) : null;
  const p = await previewRoute(companyId, { date: b.date, keys: b.keys, start: b.start, end: b.end, curbside, startTime: b.startTime });
  const rows = await rowsFor(companyId, b.keys);
  const saved = await db.transaction(async (tx) => {
    if (to) await assignIn(tx, rows, to);
    return writeRoute(tx, {
      companyId, by, id: b.id, date: b.date, crewId: to ? to.crewId : commonCrew(p.events), start: p.start, end: p.end, startKind: b.start.kind, endKind: b.end.kind,
      startTime: b.startTime, pinnedFirst: b.pinnedFirst, curbside: p.curbside, keys: p.keys, legs: p.stops.map((s) => s.leg), endLeg: p.endLeg,
      totalMeters: p.totalMeters, totalDriveSeconds: p.totalDriveSeconds, geometry: p.geometry, measured: p.measured, trafficSeconds: p.trafficSeconds,
      base: p.stops.map((s) => s.base), endBase: p.endBase, learnedSeconds: p.learnedSeconds,
    });
  });
  await refreshRoutes(companyId, saved.elsewhere);
  // The crew's day starts when its route does.
  await rememberRouteStart(companyId, to ? to.crewId : commonCrew(p.events), b.date, b.startTime);
  const future = b.future ? await applyToFutureWeeks(companyId, by, { routeId: saved.id, everyWeeks: b.future.everyWeeks, assignments: b.future.assignments }) : null;
  return { id: saved.id, stops: p.keys.length, future };
}

/** The future days a route's order would be copied to, and how many visits there already have someone else on them. */
export async function futureWeeks(companyId: string, b: { date: string; keys: string[]; everyWeeks: number }) {
  const events = await eventsFor(companyId, b.keys, false);
  const days: { date: string; keys: string[]; different: number }[] = [];
  const vSeries = [...new Set(events.filter((e) => e.kind === "visit" && e.seriesId).map((e) => e.seriesId!))];
  const tSeries = [...new Set(events.filter((e) => e.kind === "todo" && e.seriesId).map((e) => e.seriesId!))];
  if (!vSeries.length && !tSeries.length) return { days, repeating: 0 };
  const laneOf = new Map(events.filter((e) => e.seriesId).map((e) => [`${e.kind}:${e.seriesId}`, laneKeyOf(e)]));
  const rank = new Map(events.filter((e) => e.seriesId).map((e, i) => [`${e.kind}:${e.seriesId}`, i]));
  for (let k = 1; k * b.everyWeeks <= 52; k++) {
    const d = addDays(b.date, 7 * b.everyWeeks * k);
    const vs = vSeries.length ? await db.select().from(visits).where(and(eq(visits.companyId, companyId), inArray(visits.seriesId, vSeries), eq(visits.date, d), inArray(visits.status, ["open", "on_site"]))) : [];
    const ts = tSeries.length ? await db.select().from(todos).where(and(eq(todos.companyId, companyId), inArray(todos.seriesId, tSeries), eq(todos.date, d), isNull(todos.doneAt))) : [];
    if (!vs.length && !ts.length) continue;
    const found = await asEvents({ visitRows: vs, todoRows: ts, showPrices: false, routeOf: new Map() });
    found.sort((a, c) => (rank.get(`${a.kind}:${a.seriesId}`) ?? 0) - (rank.get(`${c.kind}:${c.seriesId}`) ?? 0));
    days.push({
      date: d, keys: found.map((e) => e.key),
      different: found.filter((e) => laneKeyOf(e) !== "unassigned" && laneKeyOf(e) !== laneOf.get(`${e.kind}:${e.seriesId}`)).length,
    });
  }
  return { days, repeating: vSeries.length + tSeries.length };
}

/** Copies a saved route's order to the same weekday in later weeks, for the stops that repeat. No visits are made. */
async function applyToFutureWeeks(companyId: string, by: string, o: { routeId: string; everyWeeks: number; assignments: "none" | "keep" | "replace" }) {
  const [route] = await db.select().from(dispatchRoutes).where(eq(dispatchRoutes.id, o.routeId));
  const stops = await db.select().from(dispatchStops).where(eq(dispatchStops.routeId, o.routeId)).orderBy(asc(dispatchStops.stopOrder));
  const keys = stops.map((s) => (s.visitId ? eventKey("visit", s.visitId) : eventKey("todo", s.todoId!)));
  const base = await eventsFor(companyId, keys, false);
  const source = new Map(base.filter((e) => e.seriesId).map((e) => [`${e.kind}:${e.seriesId}`, e]));
  const plan = await futureWeeks(companyId, { date: route.date, keys, everyWeeks: o.everyWeeks });
  let stopsSaved = 0;
  for (const day of plan.days) {
    const events = await eventsFor(companyId, day.keys, false);
    if (o.assignments !== "none") {
      await db.transaction(async (tx) => {
        for (const e of events) {
          const from = source.get(`${e.kind}:${e.seriesId}`);
          if (!from) continue;
          const has = laneKeyOf(e) !== "unassigned";
          if (o.assignments === "keep" && has) continue;
          await assignIn(tx, { visitIds: e.kind === "visit" ? [e.id] : [], todoIds: e.kind === "todo" ? [e.id] : [] }, { crewId: from.crewId, people: from.assigneeIds });
          // The copied week's people for that truck's day there.
          if (e.kind === "visit") await followTruckDay(tx, companyId, [{ visitId: e.id, crewId: from.crewId, from: route.date, to: day.date }]);
        }
      });
    }
    const start = route.startKind !== "none" && route.startLat != null && route.startLng != null ? { kind: route.startKind as "custom", label: route.startLabel, lat: route.startLat, lng: route.startLng } : { kind: route.startKind === "none" ? "none" as const : "company" as const };
    const end = route.endKind !== "none" && route.endLat != null && route.endLng != null ? { kind: route.endKind as "custom", label: route.endLabel, lat: route.endLat, lng: route.endLng } : { kind: route.endKind === "none" ? "none" as const : "company" as const };
    const p = await previewRoute(companyId, { date: day.date, keys: day.keys, start, end, curbside: route.curbside }, { estimateOnly: true });
    const again = await eventsFor(companyId, day.keys, false);
    const res = await db.transaction((tx) => writeRoute(tx, {
      companyId, by, date: day.date, crewId: commonCrew(again), start: p.start, end: p.end, startKind: route.startKind, endKind: route.endKind, startTime: route.startTime, pinnedFirst: route.pinnedFirst, curbside: route.curbside,
      keys: p.keys, legs: p.stops.map((s) => s.leg), endLeg: p.endLeg, totalMeters: p.totalMeters, totalDriveSeconds: p.totalDriveSeconds, geometry: p.geometry, measured: p.measured, trafficSeconds: p.trafficSeconds,
      base: p.stops.map((s) => s.base), endBase: p.endBase, learnedSeconds: p.learnedSeconds,
    }));
    await refreshRoutes(companyId, res.elsewhere, { estimateOnly: true });
    await rememberRouteStart(companyId, commonCrew(again), day.date, route.startTime);
    stopsSaved += p.keys.length;
  }
  return { days: plan.days.length, stops: stopsSaved };
}

/* ───────────── The plan's board: a lane is a crew's day, in order ───────────── */

/**
 * Sets a lane to exactly these work orders in this order: each joins the crew (and the day), and
 * the crew's route for the day becomes this order. With no crew, they lose their crew and come off
 * their routes ("No crew yet").
 */
export async function setLane(companyId: string, by: string, b: { date: string; crewId: string | null; keys: string[]; curbside?: boolean }) {
  if (!b.keys.length && !b.crewId) return { stops: 0 };
  const r = b.keys.length ? await rowsFor(companyId, b.keys) : { visitIds: [], todoIds: [], visitRows: [] as Visit[], todoRows: [] as Todo[] };
  if (r.todoRows.length) throw new HttpError(400, "Only work orders go in a truck's lane");
  if (r.visitRows.some((v) => !v.date)) throw new HttpError(400, "One of those is still on the waiting list; schedule it first.");
  if (r.visitRows.some((v) => v.status === "completed" && v.date !== b.date)) throw new HttpError(400, "Completed work orders can't move to another day");
  const to = b.crewId ? await checkAssignment(companyId, { crewId: b.crewId, employeeIds: [] }) : { crewId: null, people: [] as string[] };
  // The truck's people that day (a helper added, someone off).
  if (to.crewId) to.people = await truckPeopleOn(db, companyId, to.crewId, b.date);
  const before = b.keys.length ? await eventsFor(companyId, b.keys, false) : [];
  const moved = await db.transaction(async (tx) => {
    const follow: { visitId: string; crewId: string | null; from: string | null; to: string }[] = [];
    const rowOf = new Map(r.visitRows.map((v) => [v.id, v]));
    for (const e of before) {
      const changed = e.crewId !== to.crewId || e.date !== b.date;
      if (!changed) continue;
      const v = rowOf.get(e.id);
      await tx.update(visits).set({
        crewId: to.crewId, date: b.date, endDate: null, waitingSince: null, backReason: null,
        ...(v && e.date !== b.date ? newDayFields(v) : {}), updatedAt: new Date(),
      }).where(eq(visits.id, e.id));
      // The new truck's people do it now; on the same truck, another day's people.
      if (e.crewId !== to.crewId) {
        await tx.delete(visitAssignees).where(eq(visitAssignees.visitId, e.id));
        if (to.people.length) await tx.insert(visitAssignees).values(to.people.map((employeeId) => ({ visitId: e.id, employeeId })));
      } else follow.push({ visitId: e.id, crewId: e.crewId, from: e.date, to: b.date });
    }
    await followTruckDay(tx, companyId, follow);
    if (!b.crewId) return unrouteIn(tx, r);
    return { removed: 0, routeIds: [] as string[] };
  });
  if (!b.crewId) { await refreshRoutes(companyId, moved.routeIds); return { stops: 0 }; }
  // One route per crew per day: this order replaces whatever it had.
  const existing = await db.select().from(dispatchRoutes).where(and(eq(dispatchRoutes.companyId, companyId), eq(dispatchRoutes.date, b.date), eq(dispatchRoutes.crewId, b.crewId))).orderBy(asc(dispatchRoutes.createdAt));
  const keep = existing[0];
  if (!b.keys.length) {
    if (existing.length) await db.delete(dispatchRoutes).where(inArray(dispatchRoutes.id, existing.map((x) => x.id)));
    return { stops: 0 };
  }
  const start = keep && keep.startKind !== "company" ? { kind: keep.startKind as "custom", label: keep.startLabel, lat: keep.startLat, lng: keep.startLng } : { kind: "company" as const };
  const end = keep && keep.endKind !== "company" ? { kind: keep.endKind as "custom", label: keep.endLabel, lat: keep.endLat, lng: keep.endLng } : { kind: "company" as const };
  // Curbside arrival: what was chosen now; else what the crew's route had; else the company's choice for new routes.
  // A new route starts when the crew's day does.
  const startsAt = await crewStart(companyId, b.crewId, b.date);
  const p = await previewRoute(companyId, { date: b.date, keys: b.keys, start, end, curbside: b.curbside ?? keep?.curbside, startTime: keep?.startTime ?? startsAt });
  const saved = await db.transaction(async (tx) => {
    if (existing.length > 1) await tx.delete(dispatchRoutes).where(inArray(dispatchRoutes.id, existing.slice(1).map((x) => x.id)));
    return writeRoute(tx, {
      companyId, by, id: keep?.id, date: b.date, crewId: b.crewId, start: p.start, end: p.end, startKind: start.kind, endKind: end.kind, startTime: keep?.startTime ?? startsAt, pinnedFirst: keep?.pinnedFirst ?? false, curbside: p.curbside,
      keys: p.keys, legs: p.stops.map((s) => s.leg), endLeg: p.endLeg, totalMeters: p.totalMeters, totalDriveSeconds: p.totalDriveSeconds, geometry: p.geometry, measured: p.measured, trafficSeconds: p.trafficSeconds,
      base: p.stops.map((s) => s.base), endBase: p.endBase, learnedSeconds: p.learnedSeconds,
    });
  });
  await refreshRoutes(companyId, saved.elsewhere);
  return { stops: p.keys.length, routeId: saved.id, totalDriveSeconds: p.totalDriveSeconds, totalMeters: p.totalMeters, measured: p.measured, curbside: p.curbside, curbsideMeasured: p.curbsideMeasured };
}

/** The next day that's a weekday and not one of the company's holidays. */
export async function nextWorkingDay(companyId: string, after: string) {
  const hol = new Set(holidaysBetween((await db.select().from(holidays).where(eq(holidays.companyId, companyId))).map((h) => ({ ...h, observe: h.observe as "none" | "nearest" })), after, addDays(after, 21)).map((h) => h.date));
  for (let i = 1; i <= 21; i++) {
    const d = addDays(after, i);
    if (weekday(d) !== 0 && weekday(d) !== 6 && !hol.has(d)) return d;
  }
  return addDays(after, 1);
}

/**
 * Rain or wind day: a crew's, or the whole day's, open work orders go back to the waiting list or to
 * the next working day in one step. Customers who asked for a text ahead can be told.
 */
export async function rainDay(companyId: string, by: string, b: { date: string; crewId: string; to: "waitlist" | "next"; toDate?: string; reason: keyof typeof BACK_REASON_LABELS; note?: string | null; notify: boolean }) {
  const rows = await db.select().from(visits).where(and(
    eq(visits.companyId, companyId), eq(visits.date, b.date), eq(visits.status, "open"),
    b.crewId === "all" ? undefined : b.crewId === "none" ? isNull(visits.crewId) : eq(visits.crewId, b.crewId),
  ));
  if (!rows.length) return { moved: 0, to: null as string | null, ...nobodyTold() };
  const keys = rows.map((v) => eventKey("visit", v.id));
  const why = `${BACK_REASON_LABELS[b.reason]}${b.note ? `: ${b.note}` : ""}`;
  const toDate = b.to === "next" ? b.toDate ?? (await nextWorkingDay(companyId, b.date)) : null;
  if (toDate && toDate <= b.date) throw new HttpError(400, "Pick a later day to move them to");
  // Customers already told about the day hear it moved (the company's "Moved for the weather" or "Back to the
  // waiting list" words), right away outside quiet hours; the rest hear the evening before the new day.
  const tell: PrevisitTell = { by, message: "moved", reason: BACK_REASON_PHRASES[b.reason] };
  const done: Partial<Told & { queued: number }> = toDate ? await rescheduleEvents(companyId, { keys, date: toDate }, tell) : await toWaitlist(companyId, { keys, dueBy: "keep" }, why, tell);
  return { moved: rows.length, to: toDate, ...nobodyTold(), queued: 0, ...done };
}

/* ───────────── The dispatch board's list, and Edit work orders ───────────── */

/** A scheduled work order as the dispatch board lists it: the waiting list's row, plus who does it, its place in the route and how it's going. */
export type BoardRow = Omit<WaitRow, "status"> & {
  status: DispatchEvent["status"]; assigneeIds: string[]; route: RouteSpot | null; startTime: string | null; pending: boolean;
  finishedAt: string | null; skipReason: string | null; notes: DispatchEvent["dispatchNotes"];
  arrived: number | null; planned: DispatchEvent["planned"]; onTheWay: number | null;
  /** Started, then stopped for now (not finished). */
  stopped: boolean;
};

/** The work orders scheduled on the days given (every status), in the waiting list's shape so both pages share their columns, filters and totals. */
export async function dispatchList(companyId: string, from: string, to: string): Promise<{ today: string; requireCard: boolean; rows: BoardRow[] }> {
  const ids = (await db.select({ id: visits.id }).from(visits).where(and(eq(visits.companyId, companyId), gte(visits.date, from), lte(visits.date, to))).limit(5000)).map((r) => r.id);
  if (!ids.length) return { today: await companyToday(companyId), requireCard: !!(await billingSettings(companyId)).requireCardOnFile, rows: [] };
  const base = await waitingList(companyId, { ids });
  const events = new Map((await eventsFor(companyId, base.rows.map((r) => eventKey("visit", r.id)), false)).map((e) => [e.id, e]));
  return {
    today: base.today, requireCard: base.requireCard,
    rows: base.rows.map((r) => {
      const e = events.get(r.id);
      return { ...r, status: e?.status ?? (r.status as BoardRow["status"]), assigneeIds: e?.assigneeIds ?? [], route: e?.route ?? null, startTime: e?.startTime ?? null, pending: e?.pending ?? false, finishedAt: e?.finishedAt ?? null, skipReason: e?.skipReason ?? null, notes: e?.dispatchNotes ?? [], arrived: e?.arrived ?? null, planned: e?.planned ?? null, onTheWay: e?.onTheWay ?? null, stopped: !!e?.stopped };
    }),
  };
}


/** A crew's work orders on a day, in the order the board shows them: the route's stops in order, then the rest by time. */
async function laneEvents(companyId: string, date: string, crewId: string) {
  const all = (await eventsBetween(companyId, date, date, false)).filter((e) => e.kind === "visit" && e.crewId === crewId && e.date === date);
  return all.sort((a, b) => (a.route && b.route ? a.route.id.localeCompare(b.route.id) || a.route.order - b.route.order : a.route ? -1 : b.route ? 1 : (a.startTime ?? "99").localeCompare(b.startTime ?? "99") || (a.number ?? 0) - (b.number ?? 0)));
}
const laneEnds = (r: Route | undefined) => ({
  start: r && r.startKind !== "company" ? { kind: r.startKind as "custom", label: r.startLabel, lat: r.startLat, lng: r.startLng } : { kind: "company" as const },
  end: r && r.endKind !== "company" ? { kind: r.endKind as "custom", label: r.endLabel, lat: r.endLat, lng: r.endLng } : { kind: "company" as const },
});
const laneRoute = async (companyId: string, date: string, crewId: string) =>
  (await db.select().from(dispatchRoutes).where(and(eq(dispatchRoutes.companyId, companyId), eq(dispatchRoutes.date, date), eq(dispatchRoutes.crewId, crewId))).orderBy(asc(dispatchRoutes.createdAt)))[0];

/** The order a crew's day would have with these work orders put in: optimized around the locked stops, added to the end, or left as it is. */
/** `noTraffic`: only the order is wanted (the save that follows times the route), so the traffic service isn't asked twice. */
async function orderWith(companyId: string, o: { date: string; crewId: string; keys: string[]; routeOrder: RouteOrder; noTraffic?: boolean }) {
  const lane = await laneEvents(companyId, o.date, o.crewId);
  const route = await laneRoute(companyId, o.date, o.crewId);
  const picked = new Set(o.keys);
  const laneKeys = lane.map((e) => e.key);
  const there = new Set(laneKeys);
  const joining = o.keys.filter((k) => !there.has(k));
  if (o.routeOrder === "keep") return { keys: lane.filter((e) => e.route).map((e) => e.key), lane, route, preview: null };
  // Stops already on the crew's day stay in the order they have (so a locked one keeps its place when the rest are
  // optimized); "Add to the end" moves the picked ones behind the others. Newcomers start at the end either way.
  // "In the order picked": the picked ones go behind the others in exactly the order given, wherever they were before.
  const keys = o.routeOrder === "picked" ? [...laneKeys.filter((k) => !picked.has(k)), ...o.keys]
    : o.routeOrder === "end" ? [...laneKeys.filter((k) => !picked.has(k)), ...laneKeys.filter((k) => picked.has(k)), ...joining] : [...laneKeys, ...joining];
  if (keys.length > DISPATCH_ROUTE_MAX) throw new HttpError(400, `A route is limited to ${DISPATCH_ROUTE_MAX} stops. Split the day between trucks.`);
  const preview = await previewRoute(companyId, { date: o.date, keys, ...laneEnds(route), optimize: o.routeOrder === "optimize", locked: lane.filter((e) => e.route?.locked).map((e) => e.key), curbside: route?.curbside, startTime: route?.startTime ?? (await crewStart(companyId, o.crewId, o.date)) }, { anyDay: true, noTraffic: o.noTraffic });
  return { keys: preview.keys, lane, route, preview };
}

/** Before an edit is saved: what it adds to the crew's day (time on site and driving), how full the day gets, and who would be reached after their time window. */
export async function editPreview(companyId: string, b: { visitIds: string[]; date: string; crewId: string; routeOrder: RouteOrder }) {
  const [crew] = await db.select({ id: crews.id, name: crews.name, dailyHours: crews.dailyHours }).from(crews).where(and(eq(crews.id, b.crewId), eq(crews.companyId, companyId)));
  if (!crew) throw new HttpError(400, "That truck isn't in your company");
  const keys = b.visitIds.map((id) => eventKey("visit", id));
  const picked = await eventsFor(companyId, keys, false);
  const w = await orderWith(companyId, { date: b.date, crewId: b.crewId, keys, routeOrder: b.routeOrder });
  const there = new Set(w.lane.map((e) => e.key));
  // Joining this crew from another crew (or with nobody on it), a work order gets the crew's people: its time is for that many techs.
  const heads = (await truckPeopleOn(db, companyId, crew.id, b.date)).length;
  const twoTechPercent = (await billingSettings(companyId)).twoTechPercent ?? DEFAULT_TWO_TECH_PERCENT;
  const asJoining = (e: DispatchEvent): DispatchEvent => (e.estOneTech != null && (e.crewId !== crew.id || !e.assigneeIds.length) && heads > 0
    ? { ...e, estMinutes: Math.round(e.estOneTech * crewFactor(Number(heads), twoTechPercent)) } : e);
  const joining = picked.filter((e) => !there.has(e.key)).map(asJoining);
  const joiningKeys = new Set(joining.map((e) => e.key));
  const minutes = (es: { estMinutes: number | null; budgetedHours: number | null }[]) => es.reduce((s, e) => s + (e.estMinutes ?? Math.round((e.budgetedHours ?? 0) * 60)), 0);
  const driveBefore = w.route?.totalDriveSeconds ?? 0;
  const driveAfter = w.preview ? w.preview.totalDriveSeconds : driveBefore;
  const late: { name: string; at: number; windowEnd: string }[] = [];
  if (w.preview) {
    const day = (await dispatchSettings(companyId)).day;
    const t = routeTimeline({ day, startTime: w.route?.startTime ?? (await crewStart(companyId, crew.id, b.date)), minutes: w.preview.events.map((e) => (joiningKeys.has(e.key) ? asJoining(e) : e)).map((e) => e.estMinutes ?? Math.round((e.budgetedHours ?? 0) * 60)), legs: w.preview.stops.map((s) => s.leg), endLeg: w.preview.endLeg });
    w.preview.events.forEach((e, i) => {
      if (e.status !== "open" || !e.windowEnd) return;
      const [h, m] = e.windowEnd.split(":").map(Number);
      if (t.arrive[i] > h * 60 + m) late.push({ name: e.customer?.name ?? e.title, at: Math.round(t.arrive[i]), windowEnd: e.windowEnd });
    });
  }
  return {
    crew: crew.name, capacityHours: crew.dailyHours, addsMinutes: minutes(joining), addsDriveSeconds: Math.max(0, Math.round(driveAfter - driveBefore)),
    beforeMinutes: minutes(w.lane) + Math.round(driveBefore / 60), afterMinutes: minutes(w.lane) + minutes(joining) + Math.round(driveAfter / 60),
    driveSeconds: Math.round(driveAfter), stops: w.lane.length + joining.length, measured: w.preview?.measured ?? (w.route?.measured ?? "estimate"), late,
  };
}

/**
 * Edit work orders: puts the selection on a day (keeping or changing the crew, with an appointment
 * window and a place in the crew's route), or sends it back to the waiting list with why. Refuses
 * ones that need a card on file, and ones before their eligible date unless a reason is given.
 */
export async function editWorkOrders(companyId: string, by: string, b: DispatchEditInput) {
  const wasTold = await toldDays(db, b.visitIds);
  // Work orders already held as pending dispatch: the customer isn't told about moves until they're confirmed.
  const pendingIds = new Set((await db.select({ id: visits.id }).from(visits).where(and(eq(visits.companyId, companyId), inArray(visits.id, b.visitIds), eq(visits.pendingDispatch, true)))).map((r) => r.id));
  const base = await waitingList(companyId, { ids: b.visitIds });
  if (base.rows.length !== new Set(b.visitIds).size) throw new HttpError(404, "Some of those work orders weren't found. Reload the page.");
  const rows = base.rows;

  if (b.to === "waitlist") {
    const scheduled = rows.filter((r) => r.date);
    if (!scheduled.length) throw new HttpError(400, "Those are on the waiting list already");
    const why = `${BACK_REASON_LABELS[b.reason!]}${b.note ? `: ${b.note}` : ""}`;
    const done = await toWaitlist(companyId, { keys: scheduled.map((r) => eventKey("visit", r.id)), dueBy: "keep" }, why, { by, reason: BACK_REASON_PHRASES[b.reason!] });
    const { moved: n, unrouted: _u, ...told } = done;
    return { to: "waitlist" as const, moved: n, scheduled: 0, early: 0, ...told };
  }

  const date = b.date!;
  // Done ones stay where they are; a started or skipped one can move to another day (newDayFields).
  const closed = rows.filter((r) => r.status === "completed");
  if (closed.length) throw new HttpError(400, `${closed.length} of those ${closed.length === 1 ? "is" : "are"} already done. Take ${closed.length === 1 ? "it" : "them"} out of the selection.`);
  const fullRows = new Map((await db.select().from(visits).where(inArray(visits.id, rows.map((r) => r.id)))).map((v) => [v.id, v]));
  const needCard = rows.filter((r) => r.needsCard && r.date !== date);
  if (needCard.length) throw new HttpError(409, `No card on file for ${[...new Set(needCard.map((r) => r.customer.name))].slice(0, 5).join(", ")}${needCard.length > 5 ? "…" : ""}. Add one, or turn the requirement off for them, first`);
  // Only a change of day needs the reason again: one already on the board early was explained when it was put there.
  const early = rows.filter((r) => r.eligible && date < r.eligible && r.date !== date);
  if (early.length && !b.earlyReason) {
    throw new HttpError(400, `${early.length} ${early.length === 1 ? "isn't" : "aren't"} eligible until later (minimum days since the last service). Give a reason to schedule ${early.length === 1 ? "it" : "them"} early`);
  }
  const to = b.crewId ? await checkAssignment(companyId, { crewId: b.crewId, employeeIds: [] }) : null;
  // The truck's people that day (a helper added, someone off).
  if (to?.crewId) to.people = await truckPeopleOn(db, companyId, to.crewId, date);
  const crewAfter = (r: WaitRow) => (b.crewId !== undefined ? b.crewId ?? null : r.crewId);
  const moved = rows.filter((r) => r.date !== date || crewAfter(r) !== r.crewId);
  let later = 0, laterDated: string[] = [];
  const done = await db.transaction(async (tx) => {
    for (const r of rows) {
      const crewChanged = crewAfter(r) !== r.crewId;
      const full = fullRows.get(r.id);
      await tx.update(visits).set({
        date, ...(r.date !== date ? { endDate: null, ...(full ? newDayFields(full) : {}) } : {}), waitingSince: null, backReason: null,
        // Held as pending dispatch when asked; a work order already confirmed stays confirmed on a plain move.
        ...(b.pending ? { pendingDispatch: true } : {}),
        ...(b.crewId !== undefined ? { crewId: b.crewId ?? null } : {}),
        ...(b.windowStart !== undefined ? { windowStart: b.windowStart ?? null, windowEnd: b.windowStart ? b.windowEnd ?? null : null } : {}),
        ...(early.some((e) => e.id === r.id) ? { earlyReason: b.earlyReason!, earlyById: by, earlyAt: new Date() } : {}),
        updatedAt: new Date(),
      }).where(eq(visits.id, r.id));
      // A new crew's people do it now; with the same crew, its people fill in only when nobody was picked.
      if (crewChanged) await tx.delete(visitAssignees).where(eq(visitAssignees.visitId, r.id));
      if (to?.people.length) {
        const has = crewChanged ? [] : await tx.select({ id: visitAssignees.employeeId }).from(visitAssignees).where(eq(visitAssignees.visitId, r.id));
        if (!has.length) await tx.insert(visitAssignees).values(to.people.map((employeeId) => ({ visitId: r.id, employeeId }))).onConflictDoNothing();
      }
      if (b.makePreferred && b.crewId) await tx.update(properties).set({ preferredCrewId: b.crewId }).where(eq(properties.id, r.property.id));
    }
    // Same truck, another day: the ones with the truck's people for the old day take the new day's.
    await followTruckDay(tx, companyId, rows.filter((r) => crewAfter(r) === r.crewId && r.date !== date).map((r) => ({ visitId: r.id, crewId: r.crewId, from: r.date, to: date })));
    // "Also move their later services": what follows each one moves by as many days as it did.
    if (b.moveLater) {
      const pushed = await moveLaterServices(tx, companyId, rows.map((r) => ({ id: r.id, seriesId: r.seriesId ?? null, propertyPackageId: r.propertyPackageId ?? null, ref: r.date ?? r.releaseOn ?? r.dueBy, days: movedBy(r, date) })), rows.map((r) => r.id));
      later = pushed.moved.length;
      laterDated = pushed.dated;
    }
    // One that changes day or crew leaves the route it was on (a later one pushed to another day too).
    return unrouteIn(tx, { visitIds: [...moved.map((r) => r.id), ...laterDated] });
  });
  await refreshRoutes(companyId, done.routeIds);
  // Then each crew's route for the day takes them in, the way that was asked.
  if (b.routeOrder !== "keep") {
    const byCrew = new Map<string, string[]>();
    // In the order they were given (the order picked), not the order they were read in.
    const given = new Map(b.visitIds.map((id, i) => [id, i]));
    for (const r of [...rows].sort((x, y) => (given.get(x.id) ?? 0) - (given.get(y.id) ?? 0))) { const c = crewAfter(r); if (c) byCrew.set(c, [...(byCrew.get(c) ?? []), eventKey("visit", r.id)]); }
    for (const [crewId, keys] of byCrew) {
      const w = await orderWith(companyId, { date, crewId, keys, routeOrder: b.routeOrder, noTraffic: true });
      await setLane(companyId, by, { date, crewId, keys: w.keys });
    }
  }
  // Customers already told about the old day hear it moved now, in the wording picked ("Reschedule" unless another);
  // everyone else hears the evening before the new day (or now, for today's board).
  const message = (b.message ?? "scheduled") as PrevisitTell["message"];
  const q = await onDayChange(db, {
    companyId, by, message, reason: message === "moved" ? PREVISIT_WEATHER_REASON : undefined,
    rows: rows.map((r) => ({ visitId: r.id, from: r.date, to: date, wasTold: wasTold.get(r.id) ?? null, pending: b.pending || pendingIds.has(r.id) })),
  });
  const told = q.queued ? await sendPrevisit(companyId, { by }) : nobodyTold();
  return { to: "board" as const, moved: moved.length, scheduled: rows.length, early: early.length, later, ...told, queued: q.queued };
}

/* ───────────── Notes, trucks, people ───────────── */

/** A dispatch note: a short message on an event between the office and the field. Notes are never edited or deleted. */
export async function addDispatchNote(companyId: string, by: string, b: { key: string; body: string }) {
  const k = parseEventKey(b.key);
  await rowsFor(companyId, [b.key]);
  if (k.kind === "visit") await db.insert(visitDispatchNotes).values({ companyId, visitId: k.id, body: b.body, authorId: by });
  else await db.insert(todoNotes).values({ companyId, todoId: k.id, body: b.body, authorId: by });
  const [e] = await eventsFor(companyId, [b.key], false);
  return { key: b.key, dispatchNotes: e.dispatchNotes };
}

/** Where each person was last seen in the past 6 hours (from the phone app's location while clocked in). */
export async function trucks(companyId: string) {
  const since = new Date(Date.now() - 6 * 3600_000);
  const rows = await db.execute<{ employee_id: string; lat: number; lng: number; recorded_at: Date; first_name: string; last_name: string }>(sql`
    select distinct on (p.employee_id) p.employee_id, p.lat, p.lng, p.recorded_at, e.first_name, e.last_name
    from location_pings p join employees e on e.id = p.employee_id
    where p.company_id = ${companyId} and p.recorded_at > ${since.toISOString()}::timestamptz
    order by p.employee_id, p.recorded_at desc`);
  return rows.rows.map((r) => ({ employeeId: r.employee_id, name: `${r.first_name} ${r.last_name}`, color: personColor(r.employee_id), lat: Number(r.lat), lng: Number(r.lng), at: new Date(r.recorded_at).toISOString() }));
}

/** Everyone who can be given work, with their dispatch capacity. */
export async function dispatchPeople(companyId: string) {
  const rows = await db.select({
    id: employees.id, firstName: employees.firstName, lastName: employees.lastName, status: employees.status,
    dailyHours: employees.dailyCapacityHours, weeklyHours: employees.weeklyCapacityHours, excluded: employees.capacityExcluded,
    address: sql<string | null>`nullif(concat_ws(', ', ${employees.addressLine1}, ${employees.city}, nullif(concat_ws(' ', ${employees.state}, ${employees.zip}), '')), '')`,
  }).from(employees).where(and(eq(employees.companyId, companyId), sql`${employees.status} not in ('inactive', 'terminated')`)).orderBy(asc(employees.firstName), asc(employees.lastName));
  return rows.map((e) => ({ ...e, name: `${e.firstName} ${e.lastName}`, color: personColor(e.id), hasAddress: !!e.address, address: undefined }));
}

/** Where someone starts from (their home address on file), for a route that begins or ends there. */
export async function employeePoint(companyId: string, employeeId: string) {
  const [e] = await db.select({ line1: employees.addressLine1, city: employees.city, state: employees.state, zip: employees.zip }).from(employees).where(and(eq(employees.id, employeeId), eq(employees.companyId, companyId)));
  const address = e?.line1 ? [e.line1, e.city, [e.state, e.zip].filter(Boolean).join(" ")].filter(Boolean).join(", ") : "";
  if (!address) throw new HttpError(400, "No address on file for this employee.");
  const at = await locator(address);
  if (!at) throw new HttpError(400, "This employee's address couldn't be found on the map.");
  return { label: address, lat: at.lat, lng: at.lng };
}

/** Holidays on the days given, by date. */
export async function holidaysOn(companyId: string, from: string, to: string) {
  const hol = holidaysBetween((await db.select().from(holidays).where(eq(holidays.companyId, companyId))).map((h) => ({ ...h, observe: h.observe as "none" | "nearest" })), from, to);
  return Object.fromEntries(hol.map((h) => [h.date, h.holiday.name]));
}

/** How many work orders are waiting with no date (and released). */
export async function waitingCount(companyId: string, today: string) {
  const [{ n }] = await db.select({ n: sql<number>`count(*)::int` }).from(visits).where(and(eq(visits.companyId, companyId), isNull(visits.date), eq(visits.status, "open"), sql`(${visits.releaseOn} is null or ${visits.releaseOn} <= ${today})`));
  return n;
}

/**
 * Confirm work orders held as pending dispatch: a day (one truck or all), or named ones. They go on the techs'
 * phones and route sheets, "before a work order" automations see them, and, when asked, each customer hears the
 * way they asked (the scheduled notice), as if they'd been scheduled now.
 */
export async function confirmPending(companyId: string, by: string, b: DispatchConfirmInput) {
  const where = [eq(visits.companyId, companyId), eq(visits.pendingDispatch, true), eq(visits.status, "open")];
  if (b.visitIds?.length) where.push(inArray(visits.id, b.visitIds));
  if (b.date) where.push(eq(visits.date, b.date));
  if (b.crewId !== undefined) where.push(b.crewId === null ? isNull(visits.crewId) : eq(visits.crewId, b.crewId));
  const ids = (await db.select({ id: visits.id }).from(visits).where(and(...where))).map((r) => r.id);
  if (!ids.length) return { confirmed: 0, told: 0, toCall: [] as string[] };
  const dated = await db.select({ id: visits.id, date: visits.date }).from(visits).where(inArray(visits.id, ids));
  await db.update(visits).set({ pendingDispatch: false, updatedAt: new Date() }).where(inArray(visits.id, ids));
  // Confirmed: the customers hear the evening before (or now, for today's board); the daily send and sweep pick them up.
  const q = await onDayChange(db, { companyId, by, rows: dated.map((v) => ({ visitId: v.id, from: null, to: v.date, wasTold: null })) });
  const told = q.queued ? await sendPrevisit(companyId, { by }) : nobodyTold();
  return { confirmed: ids.length, ...told, queued: q.queued };
}
