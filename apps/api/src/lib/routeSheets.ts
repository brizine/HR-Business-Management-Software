import { and, asc, eq, gte, inArray, isNull, lte, ne, or, sql } from "drizzle-orm";
import { TREATED_AREA_LABELS, areaNames, asTreatedArea, customerName, eventKey, formatAddress, formatPhone, formatTodoTime, lineSqFt, treatWords, visitNumber } from "@crewdesk/shared";
import { db } from "../db";
import {
  customers, dispatchRoutes, dispatchStops, employees, properties, propertyAssignments, propertyContacts, serviceTypes, visitAssignees, visitLines, visits,
} from "../db/schema";
import { aboutTime, routeDayText, routePlans } from "./routePlan";
import { crewNotes } from "./techNotes";
import { fieldsFor } from "./customFields";

/** One stop on a tech's route sheet: where, who (and how to call them), what's being done, and every note for it. */
export interface RouteStop {
  visitId: string; stop: number; number: string; title: string; status: string;
  /** "8:00 AM", "8:00 – 9:30 AM", "after 1:00 PM" (blank when it has no time). */
  time: string;
  /** About when the crew should get there, from its route ("9:15 AM"); null when it's on no route. */
  arrive: string | null;
  address: string; propertyName: string | null; mapCode: string | null; lat: number | null; lng: number | null;
  customer: { name: string; phones: string[] };
  /** Tenants and other people at the property (and residents with their own customer record). */
  people: { name: string; relation: string; phones: string[]; notes: string | null }[];
  lawnSqFt: number | null;
  /** treat: which part of the lawn ("Entire lawn", "Front lawn only", "Back lawn only", a company size, a typed size). */
  services: { name: string; sqFt: number | null; treatedArea: string | null; treat: string | null; notes: string | null; hours: number | null }[];
  budgetedHours: number | null;
  /** Everything the tech should read first: notes for the tech, the work order's notes, access, gate code, pets, property notes. */
  notes: { label: string; text: string }[];
}
export interface RouteSheet {
  employee: { id: string; name: string } | null; date: string; stops: RouteStop[]; budgetedHours: number;
  /** The day in a line, when its stops are on one route: "Starts 7:30 AM · leaves 7:45 AM · lunch about 12:10 PM (30 min) · back about 4:40 PM". */
  day: string | null;
}

const phones = (...xs: (string | null | undefined)[]) => [...new Set(xs.map((x) => formatPhone(x)).filter(Boolean))];
const ampm = (hhmm: string) => {
  const [h, m] = hhmm.split(":").map(Number);
  return `${((h + 11) % 12) + 1}:${String(m).padStart(2, "0")} ${h < 12 ? "AM" : "PM"}`;
};
function timeText(v: { startTime: string | null; endTime: string | null; windowStart: string | null; windowEnd: string | null }) {
  if (v.startTime) return formatTodoTime(v.startTime, v.endTime);
  if (v.windowStart && v.windowEnd) return `${ampm(v.windowStart)} – ${ampm(v.windowEnd)}`;
  if (v.windowStart) return `after ${ampm(v.windowStart)}`;
  if (v.windowEnd) return `before ${ampm(v.windowEnd)}`;
  return "";
}

/**
 * The route sheets for a day: one per tech with work that day (the people on each work order), its stops in the
 * order the dispatch board's route puts them (else by time, then number). `employeeIds`: only theirs.
 * `unassigned`: also a sheet of the day's work orders nobody is on. Skipped ones are left off.
 */
export async function routeSheets(companyId: string, date: string, o: { employeeIds?: string[]; unassigned?: boolean } = {}): Promise<RouteSheet[]> {
  // The day's work orders, including ones that run over several days.
  // Not the ones held as pending dispatch: they're not the crew's until confirmed.
  const vs = await db.select().from(visits).where(and(
    eq(visits.companyId, companyId), ne(visits.status, "skipped"), eq(visits.pendingDispatch, false), lte(visits.date, date),
    or(gte(visits.endDate, date), and(isNull(visits.endDate), eq(visits.date, date))),
  ));
  if (!vs.length) return [];
  const ids = vs.map((v) => v.id);
  const crew = await db.select({ visitId: visitAssignees.visitId, id: employees.id, first: employees.firstName, last: employees.lastName })
    .from(visitAssignees).innerJoin(employees, eq(employees.id, visitAssignees.employeeId)).where(inArray(visitAssignees.visitId, ids));
  const wanted = o.employeeIds ? new Set(o.employeeIds) : null;
  const techs = new Map<string, string>();
  for (const c of crew) if (!wanted || wanted.has(c.id)) techs.set(c.id, `${c.first} ${c.last}`.trim());
  const nobody = o.unassigned ? vs.filter((v) => !crew.some((c) => c.visitId === v.id)) : [];
  const onSheets = vs.filter((v) => crew.some((c) => c.visitId === v.id && techs.has(c.id)) || nobody.includes(v));
  if (!onSheets.length) return [];
  const used = onSheets.map((v) => v.id);

  // Where each sits on the day's routes (dispatch board): the route's start, then its stop order.
  const routed = await db.select({ visitId: dispatchStops.visitId, order: dispatchStops.stopOrder, start: dispatchRoutes.startTime })
    .from(dispatchStops).innerJoin(dispatchRoutes, eq(dispatchRoutes.id, dispatchStops.routeId))
    .where(and(eq(dispatchRoutes.companyId, companyId), eq(dispatchRoutes.date, date), inArray(dispatchStops.visitId, used)));
  const place = new Map(routed.map((r) => [r.visitId!, r]));
  const sortKey = (v: (typeof vs)[number]) => {
    const r = place.get(v.id);
    return [r ? 0 : 1, r?.start ?? "", r?.order ?? 0, v.startTime ?? v.windowStart ?? "99:99", v.number] as const;
  };
  const byOrder = (a: (typeof vs)[number], b: (typeof vs)[number]) => {
    const x = sortKey(a), y = sortKey(b);
    for (let i = 0; i < x.length; i++) if (x[i] !== y[i]) return x[i] < y[i] ? -1 : 1;
    return 0;
  };

  const lines = await db.select({ l: visitLines, name: serviceTypes.name, teamNotes: serviceTypes.description })
    .from(visitLines).leftJoin(serviceTypes, eq(serviceTypes.id, visitLines.serviceTypeId)).where(inArray(visitLines.visitId, used)).orderBy(asc(visitLines.sortOrder));
  const custIds = [...new Set(onSheets.map((v) => v.customerId))];
  const cs = await db.select().from(customers).where(inArray(customers.id, custIds));
  const propIds = [...new Set(onSheets.map((v) => v.propertyId).filter((x): x is string => !!x))];
  const ps = propIds.length ? await db.select().from(properties).where(inArray(properties.id, propIds)) : [];
  // People at the property that day: its contacts (tenants and the like) and residents with their own customer record.
  const contacts = propIds.length ? await db.select().from(propertyContacts)
    .where(and(inArray(propertyContacts.propertyId, propIds), or(isNull(propertyContacts.endDate), gte(propertyContacts.endDate, date)), or(isNull(propertyContacts.startDate), lte(propertyContacts.startDate, date))))
    .orderBy(asc(propertyContacts.sortOrder), asc(propertyContacts.createdAt)) : [];
  const residents = propIds.length ? await db.select({ propertyId: propertyAssignments.propertyId, c: customers }).from(propertyAssignments)
    .innerJoin(customers, eq(customers.id, propertyAssignments.customerId))
    .where(and(inArray(propertyAssignments.propertyId, propIds), eq(propertyAssignments.role, "resident"), lte(propertyAssignments.startDate, date), or(isNull(propertyAssignments.endDate), gte(propertyAssignments.endDate, date)))) : [];
  const notes = await crewNotes(onSheets, date);
  // A company's own lawn sizes ("Side Yard") name a line set to one of them.
  const sizeNames = lines.some((x) => x.l.lawnArea.startsWith("cf:")) ? areaNames(await fieldsFor(companyId, "property")) : null;
  // About when each stop is reached, from the day's routes (the dispatch boards' arrival times).
  const plan = await routePlans(companyId, { from: date, to: date }).catch(() => ({ stops: new Map(), routes: [] }) as Awaited<ReturnType<typeof routePlans>>);

  const stopFor = (v: (typeof vs)[number], n: number): RouteStop => {
    const c = cs.find((x) => x.id === v.customerId);
    const p = ps.find((x) => x.id === v.propertyId);
    const mine = lines.filter((x) => x.l.visitId === v.id);
    const people = [
      ...residents.filter((r) => r.propertyId === v.propertyId && r.c.id !== v.customerId).map((r) => ({ name: customerName(r.c), relation: "Resident", phones: phones(r.c.phone, r.c.altPhone), notes: null })),
      ...contacts.filter((x) => x.propertyId === v.propertyId).map((x) => ({
        name: x.name, relation: x.relation, phones: phones(x.cellPhone, x.phone, x.homePhone, x.workPhone, x.otherPhone), notes: x.notes,
      })),
    ];
    const said: RouteStop["notes"] = [
      ...(notes.get(v.id) ?? []).map((t) => ({ label: "For the tech", text: t.dates ? `${t.body} (${t.dates})` : t.body })),
      ...(v.notes ? [{ label: "Work order", text: v.notes }] : []),
      ...(p?.accessNotes ? [{ label: "Access", text: p.accessNotes }] : []),
      ...(p?.gateCode ? [{ label: "Gate code", text: p.gateCode }] : []),
      ...(p?.pets ? [{ label: "Pets", text: p.pets }] : []),
      ...(p?.notes ? [{ label: "Property", text: p.notes }] : []),
    ];
    return {
      visitId: v.id, stop: n, number: visitNumber(v.number), title: v.title, status: v.status, time: timeText(v),
      arrive: plan.stops.has(eventKey("visit", v.id)) ? aboutTime(plan.stops.get(eventKey("visit", v.id))!.arrive) : null,
      address: p ? formatAddress(p) : v.location ?? "", propertyName: p?.name ?? null, mapCode: p?.mapCode ?? null, lat: p?.lat ?? null, lng: p?.lng ?? null,
      customer: { name: c ? customerName(c) : "", phones: phones(c?.phone, c?.altPhone) },
      people,
      lawnSqFt: p?.lawnSqFt ?? null,
      services: mine.map(({ l, name, teamNotes }) => ({
        name: l.description || name || "Service", sqFt: l.serviceTypeId ? lineSqFt(l, p) : null,
        treatedArea: l.serviceTypeId ? TREATED_AREA_LABELS[asTreatedArea(l.treatedArea)] : null,
        treat: l.serviceTypeId ? treatWords(l, sizeNames).words : null, notes: teamNotes ?? null, hours: l.budgetedHours,
      })),
      budgetedHours: v.budgetedHours,
      notes: said,
    };
  };
  const sheet = (employee: RouteSheet["employee"], list: (typeof vs)[number][]): RouteSheet => {
    const stops = [...list].sort(byOrder).map((v, i) => stopFor(v, i + 1));
    const on = plan.routes.filter((r) => list.some((v) => r.keys.includes(eventKey("visit", v.id))));
    return { employee, date, stops, budgetedHours: Math.round(stops.reduce((s, x) => s + (x.budgetedHours ?? 0), 0) * 100) / 100, day: on.length === 1 ? routeDayText(on[0]) : null };
  };
  const out = [...techs].sort((a, b) => a[1].localeCompare(b[1]))
    .map(([id, name]) => sheet({ id, name }, onSheets.filter((v) => crew.some((c) => c.visitId === v.id && c.id === id))))
    .filter((s) => s.stops.length);
  if (nobody.length) out.push(sheet(null, nobody));
  return out;
}

/** The people with work on a day (for choosing whose sheets to print). */
export async function techsWithWork(companyId: string, date: string) {
  const rows = await db.selectDistinct({ id: employees.id, first: employees.firstName, last: employees.lastName })
    .from(visitAssignees).innerJoin(visits, eq(visits.id, visitAssignees.visitId)).innerJoin(employees, eq(employees.id, visitAssignees.employeeId))
    .where(and(eq(visits.companyId, companyId), ne(visits.status, "skipped"), lte(visits.date, date), or(gte(visits.endDate, date), and(isNull(visits.endDate), eq(visits.date, date)))));
  const [{ n }] = await db.select({ n: sql<number>`count(*)::int` }).from(visits)
    .where(and(eq(visits.companyId, companyId), ne(visits.status, "skipped"), eq(visits.date, date),
      sql`not exists (select 1 from visit_assignees a where a.visit_id = ${visits.id})`));
  return { people: rows.map((r) => ({ id: r.id, name: `${r.first} ${r.last}`.trim() })).sort((a, b) => a.name.localeCompare(b.name)), unassigned: n };
}
