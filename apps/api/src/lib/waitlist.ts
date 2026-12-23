import { and, desc, eq, gte, inArray, isNotNull, isNull, lte, ne, sql } from "drizzle-orm";
import {
  visitWorkedMinutes, DEFAULT_TWO_TECH_PERCENT, crewFactor, customerName, twoTechRunning, eligibleFrom, formatAddress, historyMinutes, holidaysBetween, lineSqFt, sizeMinutes, waitBadges,
  type CustomValues, type NotifyBefore, type Priority, type WaitBadge,
} from "@crewdesk/shared";
import { db } from "../db";
import { cardOnFileCheck } from "./paymentMethods";
import { companies, crewMembers, crews, customers, dispatchRoutes, employees, holidays, invoices, properties, ptoRequests, serviceTypes, visitLines, visits } from "../db/schema";
import { billingSettings } from "./invoices";
import { companyToday } from "./payRates";
import { notifyContactCounts } from "./propertyContacts";
import { localParts, zonedTime } from "./tz";

/**
 * The waiting list (Crewdesk plan): open work orders with no date yet, each with its window
 * (eligible from, due by), what it needs (card on file), how long it should take, and badges.
 */

export type EstSource = "set" | "history" | "size" | "none";

/**
 * Estimated minutes for work orders. The property's own past visits of the same services (Start to Complete) come
 * first; until there's one, the hours typed on the work order, else lawn size × the service rate. Those are the
 * first visit's guess: from the first timed visit on, the real times replace them (not blended with them).
 *
 * Crew size: past stops are turned into one-tech minutes (a two-tech stop ÷ the company's two-tech share), averaged,
 * and made the crew's again for the people on the work order (or its crew's headcount; one tech when it has
 * neither). The lawn-size estimate is one tech's too. Typed hours are taken as they are. `oneTech` is the one-tech
 * figure (null for typed hours, which don't change with the crew).
 *
 * `before` (by work order): only visits finished before then count. Work on a day is planned with the times known
 * when that day began (see dayStarts), so a stop's own time doesn't move the plan it's compared with.
 */
export async function estimateMinutes(rows: { id: string; propertyId: string | null; budgetedHours: number | null }[], before?: Map<string, Date>) {
  const out = new Map<string, { minutes: number | null; source: EstSource; used: number; leftOut: number; typed: number | null; techs: number; oneTech: number | null }>();
  if (!rows.length) return out;
  const sized = await sizeEstimates(rows);
  const crewOf = await plannedTechs(rows.map((r) => r.id));
  const propIds = [...new Set(rows.map((r) => r.propertyId).filter((x): x is string => !!x))];
  // The property's past visits, the time each counts for (side-by-side stops sorted out), newest first, with the services each did and how many were on it.
  const past = !propIds.length ? [] : await db.select({
    propertyId: visits.propertyId, startedAt: visits.startedAt, completedAt: visits.completedAt, timedMinutes: visits.timedMinutes, resumedAt: visits.resumedAt, workedBeforeMinutes: visits.workedBeforeMinutes,
    services: sql<string>`(select coalesce(string_agg(distinct l.service_type_id::text, ',' order by l.service_type_id::text), '') from visit_lines l where l.visit_id = "visits"."id")`,
    techs: sql<number>`greatest(1, (select count(*)::int from visit_assignees a where a.visit_id = "visits"."id"))`,
  })
    .from(visits).where(and(inArray(visits.propertyId, propIds), eq(visits.status, "completed"), isNotNull(visits.startedAt), isNotNull(visits.completedAt), gte(visits.completedAt, new Date(Date.now() - 2 * 365 * 86_400_000))))
    .orderBy(desc(visits.completedAt)).limit(20_000);
  for (const r of rows) {
    const typed = r.budgetedHours != null && r.budgetedHours > 0 ? Math.round(r.budgetedHours * 60) : null;
    const { size, services } = sized.get(r.id)!;
    const { techs, twoTechPercent } = crewOf.get(r.id) ?? { techs: 1, twoTechPercent: DEFAULT_TWO_TECH_PERCENT };
    const share = crewFactor(techs, twoTechPercent);
    // Past visits that did the same services (a fertilizer-and-grub visit isn't timed by fertilizer-only ones), in one-tech minutes.
    const until = before?.get(r.id);
    const durations = services ? past.filter((p) => p.propertyId === r.propertyId && p.services === services && (!until || p.completedAt! < until))
      .map((p) => (p.timedMinutes ?? visitWorkedMinutes(p) ?? 0) / crewFactor(Number(p.techs), twoTechPercent)) : [];
    // The real times take over from the first timed visit, from the typed hours or the size estimate alike.
    const h = historyMinutes(durations);
    if (h.minutes != null) out.set(r.id, { minutes: Math.round(h.minutes * share), source: "history", used: h.used, leftOut: h.leftOut, typed, techs, oneTech: h.minutes });
    else if (typed != null) out.set(r.id, { minutes: typed, source: "set", used: 0, leftOut: 0, typed, techs, oneTech: null });
    else out.set(r.id, { minutes: size != null ? Math.round(size * share) : null, source: size != null ? "size" : "none", used: 0, leftOut: 0, typed, techs, oneTech: size });
  }
  return out;
}

export async function companyZone(companyId: string) {
  const [c] = await db.select({ tz: companies.timezone }).from(companies).where(eq(companies.id, companyId));
  return c?.tz ?? "America/Chicago";
}
/** When each dated work order's day began, in its company's time zone (for estimateMinutes' `before`). */
export function dayStarts(tz: string, rows: { id: string; date: string | null }[]) {
  const out = new Map<string, Date>();
  const at = new Map<string, Date>();
  for (const r of rows) {
    if (!r.date) continue;
    if (!at.has(r.date)) at.set(r.date, zonedTime(r.date, "00:00", tz));
    out.set(r.id, at.get(r.date)!);
  }
  return out;
}
/** An instant as minutes from midnight of a day, on the clock in the time zone (past 1440 on the next day). */
export function minuteOfDay(at: Date, date: string, tz: string) {
  const p = localParts(at, tz);
  return p.minutes + Math.round((Date.parse(`${p.date}T12:00:00Z`) - Date.parse(`${date}T12:00:00Z`)) / 86_400_000) * 1440;
}

/** How many techs each work order is planned for (its people, else its crew's headcount, else one), and its company's two-tech share. */
export async function plannedTechs(ids: string[]) {
  const out = new Map<string, { techs: number; twoTechPercent: number }>();
  if (!ids.length) return out;
  const meta = await db.select({ id: visits.id, companyId: visits.companyId, crewId: visits.crewId, people: sql<number>`(select count(*)::int from visit_assignees a where a.visit_id = "visits"."id")` })
    .from(visits).where(inArray(visits.id, ids));
  const crewIds = [...new Set(meta.map((m) => m.crewId).filter((x): x is string => !!x))];
  const heads = new Map((crewIds.length ? await db.select({ crewId: crewMembers.crewId, n: sql<number>`count(*)::int` }).from(crewMembers).where(inArray(crewMembers.crewId, crewIds)).groupBy(crewMembers.crewId) : []).map((r) => [r.crewId, Number(r.n)]));
  const pct = new Map<string, number>();
  for (const c of new Set(meta.map((m) => m.companyId))) pct.set(c, (await billingSettings(c)).twoTechPercent ?? DEFAULT_TWO_TECH_PERCENT);
  for (const m of meta) out.set(m.id, { techs: Number(m.people) || (m.crewId ? heads.get(m.crewId) ?? 0 : 0) || 1, twoTechPercent: pct.get(m.companyId)! });
  return out;
}

/**
 * The running two-tech figure from the company's own stops of the last 12 months (see twoTechRunning): each
 * two-tech stop against what one tech takes there. Side-by-side stops are left out (a crew that split up to do two
 * yards at once had one tech on each), and so are stops with three or more techs.
 */
export async function learnedCrewFactor(companyId: string) {
  const rows = await db.select({
    id: visits.id, propertyId: visits.propertyId, timedMinutes: visits.timedMinutes, startedAt: visits.startedAt, completedAt: visits.completedAt, resumedAt: visits.resumedAt, workedBeforeMinutes: visits.workedBeforeMinutes,
    techs: sql<number>`greatest(1, (select count(*)::int from visit_assignees a where a.visit_id = "visits"."id"))`,
  }).from(visits).where(and(eq(visits.companyId, companyId), eq(visits.status, "completed"), isNotNull(visits.propertyId), isNotNull(visits.startedAt), isNotNull(visits.completedAt), gte(visits.completedAt, new Date(Date.now() - 366 * 86_400_000))))
    .orderBy(desc(visits.completedAt)).limit(30_000);
  const kept = rows.filter((r) => {
    const raw = visitWorkedMinutes(r) ?? 0;
    return Number(r.techs) <= 2 && !(r.timedMinutes != null && r.timedMinutes < raw - 1);
  });
  const sized = new Map<string, { size: number | null; services: string }>();
  for (let i = 0; i < kept.length; i += 2000) for (const [k, v] of await sizeEstimates(kept.slice(i, i + 2000))) sized.set(k, v);
  const periods = twoTechRunning(kept.map((r) => ({
    property: r.propertyId!, services: sized.get(r.id)?.services ?? "", techs: Number(r.techs), size: sized.get(r.id)?.size ?? null, at: r.completedAt!.getTime(),
    minutes: r.timedMinutes ?? visitWorkedMinutes(r) ?? 0,
  })), Date.now());
  const settings = await billingSettings(companyId);
  return { periods, current: settings.twoTechPercent ?? DEFAULT_TWO_TECH_PERCENT };
}

/**
 * Each work order's lawn-size estimate in minutes (setup plus minutes per 1,000 sq ft, each line for the part of the
 * lawn it covers), the services it does (sorted ids, joined), and the property's lawn size.
 */
export async function sizeEstimates(rows: { id: string; propertyId: string | null }[]) {
  const out = new Map<string, { size: number | null; services: string; sqFt: number | null }>();
  if (!rows.length) return out;
  const lines = await db.select({ visitId: visitLines.visitId, serviceTypeId: visitLines.serviceTypeId, sortOrder: visitLines.sortOrder, lawnArea: visitLines.lawnArea, lawnAreaSqFt: visitLines.lawnAreaSqFt }).from(visitLines).where(inArray(visitLines.visitId, rows.map((r) => r.id)));
  const typeIds = [...new Set(lines.map((l) => l.serviceTypeId).filter((x): x is string => !!x))];
  const rates = new Map((typeIds.length ? await db.select({ id: serviceTypes.id, setupMinutes: serviceTypes.setupMinutes, minutesPer1000: serviceTypes.minutesPer1000 }).from(serviceTypes).where(inArray(serviceTypes.id, typeIds)) : []).map((r) => [r.id, r]));
  const propIds = [...new Set(rows.map((r) => r.propertyId).filter((x): x is string => !!x))];
  const sizes = new Map((propIds.length ? await db.select({ id: properties.id, lawnSqFt: properties.lawnSqFt, frontSqFt: properties.frontSqFt, backSqFt: properties.backSqFt, otherSqFt: properties.otherSqFt, custom: properties.custom }).from(properties).where(inArray(properties.id, propIds)) : []).map((p) => [p.id, p]));
  const byVisit = new Map<string, typeof lines>();
  for (const l of lines) byVisit.set(l.visitId, [...(byVisit.get(l.visitId) ?? []), l]);
  for (const r of rows) {
    const ls = (byVisit.get(r.id) ?? []).sort((a, b) => a.sortOrder - b.sortOrder);
    // Each line's time is for the part of the lawn it covers (a back-yard-only line takes less).
    const lawn = r.propertyId ? sizes.get(r.propertyId) ?? null : null;
    const parts = ls.map((l) => (l.serviceTypeId && rates.get(l.serviceTypeId) ? sizeMinutes(rates.get(l.serviceTypeId)!, lineSqFt(l, lawn)) : null)).filter((m): m is number => m != null);
    out.set(r.id, {
      size: parts.length ? parts.reduce((a, b) => a + b, 0) : null,
      services: [...new Set(ls.map((l) => l.serviceTypeId).filter((x): x is string => !!x))].sort().join(","),
      sqFt: lawn?.lawnSqFt ?? null,
    });
  }
  return out;
}

export type WaitRow = {
  id: string; number: number; title: string; status: string; date: string | null; priority: Priority; releaseOn: string | null; dueBy: string | null; minDaysAfterLast: number | null;
  eligible: string | null; lastServiceOn: string | null; waitingDays: number; windowStart: string | null; windowEnd: string | null; backReason: string | null;
  estMinutes: number | null; estSource: EstSource; estUsed: number; estLeftOut: number; estTyped: number | null; estTechs: number; estOneTech: number | null; totalCents: number; crewId: string | null; preferredCrewId: string | null;
  /** The recurring series or the property's package it's part of: what "also move their later services" follows. */
  seriesId: string | null; propertyPackageId: string | null;
  service: { id: string | null; name: string }; serviceTypeIds: string[]; tagIds: string[];
  /** How the work order is billed: "invoice", "level" (a level billing agreement) or "none". */
  billing: string;
  /** `balanceCents`: what the customer owes on invoices that have been sent. `source`: how they found the company. `custom`: their custom field values. */
  customer: { id: string; name: string; notifyBefore: NotifyBefore; tagIds: string[]; balanceCents: number; source: string | null; custom: CustomValues };
  /** `notifyContacts`: how many contacts on the property (tenants and the like) get its service notifications. `preferredPayment`: the property's own, else its customer's. */
  property: { id: string; address: string; street: string; city: string | null; zip: string | null; lat: number | null; lng: number | null; mapCode: string | null; sqFt: number | null; pets: string | null; tagIds: string[]; notifyContacts: number; preferredPayment: string; custom: CustomValues };
  needsCard: boolean; badges: WaitBadge[];
  /** The day the customer was told about (their pre visit notification went out for it), if any. */
  notifiedFor: string | null;
};

/** The waiting list (open work orders with no date): released ones, or all with `upcoming`. Also any open work orders by id (for Edit work orders). */
export async function waitingList(companyId: string, o: { upcoming?: boolean; ids?: string[] } = {}): Promise<{ today: string; requireCard: boolean; rows: WaitRow[] }> {
  const today = await companyToday(companyId);
  const settings = await billingSettings(companyId);
  const requireCard = !!settings.requireCardOnFile;
  const where = o.ids
    ? and(eq(visits.companyId, companyId), inArray(visits.id, o.ids))
    : and(eq(visits.companyId, companyId), isNull(visits.date), eq(visits.status, "open"), o.upcoming ? undefined : sql`(${visits.releaseOn} is null or ${visits.releaseOn} <= ${today})`);
  const rows = await db.select({ v: visits, p: properties, c: customers }).from(visits)
    .innerJoin(properties, eq(properties.id, visits.propertyId)).innerJoin(customers, eq(customers.id, visits.customerId))
    .where(where).limit(5000);
  if (!rows.length) return { today, requireCard, rows: [] };
  const ids = rows.map((r) => r.v.id);
  const lines = await db.select({ visitId: visitLines.visitId, serviceTypeId: visitLines.serviceTypeId, description: visitLines.description, sortOrder: visitLines.sortOrder, name: serviceTypes.name })
    .from(visitLines).leftJoin(serviceTypes, eq(serviceTypes.id, visitLines.serviceTypeId)).where(inArray(visitLines.visitId, ids));
  const propIds = [...new Set(rows.map((r) => r.p.id))];
  const last = new Map((await db.select({ propertyId: visits.propertyId, on: sql<string>`max(coalesce(${visits.date}, (${visits.completedAt} at time zone 'UTC')::date))::text` })
    .from(visits).where(and(inArray(visits.propertyId, propIds), eq(visits.status, "completed"))).groupBy(visits.propertyId)).map((r) => [r.propertyId, r.on]));
  // Work that has a day (the Dispatch Board's rows) is planned with the times known when that day began.
  const dated = rows.filter((r) => r.v.date).map((r) => ({ id: r.v.id, date: r.v.date }));
  const est = await estimateMinutes(rows.map((r) => ({ id: r.v.id, propertyId: r.v.propertyId, budgetedHours: r.v.budgetedHours })), dated.length ? dayStarts(await companyZone(companyId), dated) : undefined);
  // Card on file is the property's own business: its own card when it has one (see cardOnFileCheck).
  const noCard = requireCard ? await cardOnFileCheck(companyId, rows.map((r) => ({ customerId: r.c.id, propertyId: r.p.id })), today) : () => null;
  const contacts = await notifyContactCounts(companyId, propIds);
  // What each customer owes on sent invoices (the Balance column).
  const custIds = [...new Set(rows.map((r) => r.c.id))];
  const owed = new Map((await db.select({ id: invoices.customerId, cents: sql<number>`coalesce(sum(${invoices.totalCents} - ${invoices.paidCents} - ${invoices.creditedCents}), 0)::int` }).from(invoices)
    .where(and(eq(invoices.companyId, companyId), inArray(invoices.customerId, custIds), inArray(invoices.status, ["sent", "partial"]))).groupBy(invoices.customerId)).map((r) => [r.id, r.cents]));
  const now = Date.now();
  return {
    today, requireCard,
    rows: rows.map(({ v, p, c }) => {
      const ls = lines.filter((l) => l.visitId === v.id).sort((a, b) => a.sortOrder - b.sortOrder);
      const main = ls.find((l) => l.serviceTypeId) ?? ls[0];
      const lastOn = last.get(p.id) ?? null;
      const eligible = eligibleFrom({ releaseOn: v.releaseOn, minDaysAfterLast: v.minDaysAfterLast, lastServiceOn: lastOn });
      const notify = ((p.notifyBefore ?? c.notifyBefore) || "none") as NotifyBefore;
      const needsCard = requireCard && !c.cardExemptAt && !p.cardExemptAt && !!noCard(c.id, p.id);
      const e = est.get(v.id)!;
      return {
        id: v.id, number: v.number, title: v.title, status: v.status, date: v.date, priority: (v.priority || "normal") as Priority, releaseOn: v.releaseOn, dueBy: v.dueBy, minDaysAfterLast: v.minDaysAfterLast,
        eligible, lastServiceOn: lastOn, waitingDays: Math.max(0, Math.floor((now - (v.waitingSince ?? v.createdAt).getTime()) / 86_400_000)),
        windowStart: v.windowStart, windowEnd: v.windowEnd, backReason: v.backReason, estMinutes: e.minutes, estSource: e.source, estUsed: e.used, estLeftOut: e.leftOut, estTyped: e.typed, estTechs: e.techs, estOneTech: e.oneTech, totalCents: v.totalCents ?? 0,
        crewId: v.crewId, preferredCrewId: p.preferredCrewId, seriesId: v.seriesId, propertyPackageId: v.propertyPackageId,
        service: { id: main?.serviceTypeId ?? null, name: main?.name ?? main?.description ?? v.title }, serviceTypeIds: [...new Set(ls.map((l) => l.serviceTypeId).filter((x): x is string => !!x))], tagIds: v.tagIds,
        billing: v.billing,
        customer: { id: c.id, name: customerName(c), notifyBefore: (c.notifyBefore || "none") as NotifyBefore, tagIds: c.tagIds, balanceCents: owed.get(c.id) ?? 0, source: c.source, custom: c.custom ?? {} },
        property: { id: p.id, address: formatAddress(p), street: p.street, city: p.city, zip: p.zip, lat: p.lat, lng: p.lng, mapCode: p.mapCode, sqFt: p.lawnSqFt, pets: p.pets, tagIds: p.tagIds, notifyContacts: contacts.get(p.id) ?? 0, preferredPayment: p.preferredPayment ?? c.preferredPayment, custom: p.custom ?? {} },
        needsCard, badges: waitBadges({ today, dueBy: v.dueBy, eligible, needsCard, pets: p.pets, notify, priority: (v.priority || "normal") as Priority, callback: v.kind === "callback" }),
        notifiedFor: v.notifiedFor,
      };
    }),
  };
}

/**
 * Approved time off on these days for the people on these crews: who is off each day, and for how many hours. A
 * request's hours are spread evenly over its days (a week off is each day in full; four hours on one day is half
 * of an eight-hour day).
 */
async function crewTimeOff(companyId: string, crewIds: string[], from: string, to: string) {
  const out = new Map<string, { employeeId: string; name: string; hours: number }[]>();
  if (!crewIds.length) return { off: out, size: new Map<string, number>() };
  const members = await db.select({ crewId: crewMembers.crewId, employeeId: crewMembers.employeeId, first: employees.firstName, last: employees.lastName }).from(crewMembers)
    .innerJoin(employees, eq(employees.id, crewMembers.employeeId)).where(and(inArray(crewMembers.crewId, crewIds), eq(employees.status, "active")));
  const size = new Map<string, number>();
  for (const m of members) size.set(m.crewId, (size.get(m.crewId) ?? 0) + 1);
  const ids = [...new Set(members.map((m) => m.employeeId))];
  const reqs = ids.length ? await db.select({ employeeId: ptoRequests.employeeId, startDate: ptoRequests.startDate, endDate: ptoRequests.endDate, hours: ptoRequests.hours }).from(ptoRequests)
    .where(and(eq(ptoRequests.companyId, companyId), eq(ptoRequests.status, "approved"), inArray(ptoRequests.employeeId, ids), lte(ptoRequests.startDate, to), gte(ptoRequests.endDate, from))) : [];
  for (const r of reqs) {
    const span = Math.max(1, Math.round((Date.parse(`${r.endDate}T12:00:00Z`) - Date.parse(`${r.startDate}T12:00:00Z`)) / 86_400_000) + 1);
    const perDay = Math.round((r.hours / span) * 10) / 10;
    for (let i = 0; i < span; i++) {
      const d = new Date(Date.parse(`${r.startDate}T12:00:00Z`) + i * 86_400_000).toISOString().slice(0, 10);
      if (d < from || d > to) continue;
      for (const m of members.filter((x) => x.employeeId === r.employeeId)) {
        const key = `${m.crewId}|${d}`;
        const list = out.get(key) ?? [];
        const had = list.find((x) => x.employeeId === m.employeeId);
        if (had) had.hours = Math.round((had.hours + perDay) * 10) / 10;
        else list.push({ employeeId: m.employeeId, name: `${m.first} ${m.last}`.trim(), hours: perDay });
        out.set(key, list);
      }
    }
  }
  return { off: out, size };
}

/**
 * Hours booked per crew per day (and with no crew) for the days given, against each crew's daily hours. A day when
 * someone on the crew has approved time off says who, and the crew's day is shorter by their share of it: a one-person
 * crew whose tech is off has no hours that day; with one of two off, half.
 */
export async function workload(companyId: string, from: string, days: number) {
  const to = new Date(Date.parse(`${from}T12:00:00Z`) + (days - 1) * 86_400_000).toISOString().slice(0, 10);
  const crewRows = await db.select({ id: crews.id, name: crews.name, color: crews.color, dailyHours: crews.dailyHours }).from(crews).where(and(eq(crews.companyId, companyId), eq(crews.active, true))).orderBy(crews.name);
  const booked = await db.select({ id: visits.id, date: visits.date, crewId: visits.crewId, propertyId: visits.propertyId, budgetedHours: visits.budgetedHours }).from(visits)
    .where(and(eq(visits.companyId, companyId), gte(visits.date, from), lte(visits.date, to), ne(visits.status, "skipped")));
  const est = await estimateMinutes(booked.map((b) => ({ id: b.id, propertyId: b.propertyId, budgetedHours: b.budgetedHours })), dayStarts(await companyZone(companyId), booked));
  const dates = Array.from({ length: days }, (_, i) => new Date(Date.parse(`${from}T12:00:00Z`) + i * 86_400_000).toISOString().slice(0, 10));
  // The drive on each crew's route that day (from the shop, between stops and back).
  const drives = await db.select({ date: dispatchRoutes.date, crewId: dispatchRoutes.crewId, seconds: dispatchRoutes.totalDriveSeconds }).from(dispatchRoutes)
    .where(and(eq(dispatchRoutes.companyId, companyId), gte(dispatchRoutes.date, from), lte(dispatchRoutes.date, to), isNotNull(dispatchRoutes.crewId)));
  const away = await crewTimeOff(companyId, crewRows.map((c) => c.id), from, to);
  const cell = (crewId: string | null, d: string, dailyHours: number | null = null) => {
    const vs = booked.filter((b) => b.date === d && (b.crewId ?? null) === crewId);
    const drive = crewId ? drives.filter((r) => r.date === d && r.crewId === crewId).reduce((s, r) => s + (r.seconds ?? 0), 0) / 3600 : 0;
    // Who on the crew is off that day, and the hours the crew has left with them away.
    const off = crewId ? (away.off.get(`${crewId}|${d}`) ?? []).map((o) => ({ name: o.name, hours: o.hours })) : [];
    const people = crewId ? away.size.get(crewId) ?? 0 : 0;
    const gone = off.reduce((s, o) => s + (dailyHours ? Math.min(1, o.hours / dailyHours) : 1), 0);
    const availableHours = dailyHours != null && off.length && people ? Math.max(0, Math.round(dailyHours * (1 - Math.min(people, gone) / people) * 10) / 10) : dailyHours;
    // hours: on site. drive: on the road. A crew's day is the two together.
    return { count: vs.length, hours: Math.round((vs.reduce((s, b) => s + (est.get(b.id)?.minutes ?? 0), 0) / 60) * 10) / 10, drive: Math.round(drive * 10) / 10, ...(off.length ? { off, availableHours } : {}) };
  };
  const hol = holidaysBetween((await db.select().from(holidays).where(eq(holidays.companyId, companyId))).map((h) => ({ ...h, observe: h.observe as "none" | "nearest" })), from, to);
  return {
    dates,
    holidays: Object.fromEntries(hol.map((h) => [h.date, h.holiday.name])),
    crews: [
      ...crewRows.map((c) => ({ id: c.id, name: c.name, color: c.color, dailyHours: c.dailyHours, days: dates.map((d) => cell(c.id, d, c.dailyHours)) })),
      { id: null, name: "No truck yet", color: "#94a3b8", dailyHours: null, days: dates.map((d) => cell(null, d)) },
    ],
  };
}
