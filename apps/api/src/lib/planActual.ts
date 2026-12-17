import { and, asc, eq, gte, inArray, isNotNull, lte } from "drizzle-orm";
import { customerName, formatAddress, visitNumber, visitWorkedMinutes } from "@crewdesk/shared";
import { db } from "../db";
import { crews, customers, properties, visits } from "../db/schema";
import { companyZone, minuteOfDay } from "./waitlist";

/**
 * Planned versus actual: how each day went against its route's plan. When a tech taps Arrived the plan as it stood
 * is kept on the work order (when the route said they'd arrive, the minutes planned there, the drive to it); this
 * sets that beside what happened, so it shows which part of the estimate is off: the start of the day, the time
 * at each stop, or the time between stops (driving and anything else).
 */
export type PlanSummary = {
  /** Stops with a plan and an arrival. */
  stops: number;
  /** Average minutes late on arrival (negative: early), and the share that arrived within 15 minutes of the plan. */
  arriveOff: number | null; within15: number | null;
  /** How late the day's first stop was reached (averaged over days in a total). */
  firstOff: number | null;
  /** Minutes at the stops that were finished: planned and actual. */
  onSite: { planned: number; actual: number; stops: number };
  /** Minutes between one stop's Completed and the next one's Arrived, for stops next to each other on the route: planned and actual. */
  between: { planned: number; actual: number; legs: number };
};
export type PlanStop = {
  id: string; number: string; title: string; customer: string; address: string; status: string;
  stop: number | null;
  /** Minutes from midnight of its day. */
  planned: number; arrived: number; off: number;
  plannedMinutes: number | null; actualMinutes: number | null;
  betweenPlanned: number | null; betweenActual: number | null;
};
export type PlanDay = PlanSummary & { date: string; crewId: string | null; crew: string; color: string | null; rows: PlanStop[] };

const mins = (ms: number) => Math.round(ms / 60_000);
const avg = (xs: number[]) => (xs.length ? Math.round((xs.reduce((s, x) => s + x, 0) / xs.length) * 10) / 10 : null);

function summarize(rows: PlanStop[], firsts: number[]): PlanSummary {
  const timed = rows.filter((r) => r.plannedMinutes != null && r.actualMinutes != null);
  const legs = rows.filter((r) => r.betweenPlanned != null && r.betweenActual != null);
  return {
    stops: rows.length,
    arriveOff: avg(rows.map((r) => r.off)),
    within15: rows.length ? Math.round((rows.filter((r) => Math.abs(r.off) <= 15).length / rows.length) * 100) / 100 : null,
    firstOff: avg(firsts),
    onSite: { planned: timed.reduce((s, r) => s + r.plannedMinutes!, 0), actual: timed.reduce((s, r) => s + r.actualMinutes!, 0), stops: timed.length },
    between: { planned: legs.reduce((s, r) => s + r.betweenPlanned!, 0), actual: legs.reduce((s, r) => s + r.betweenActual!, 0), legs: legs.length },
  };
}

export async function planVsActual(companyId: string, o: { from: string; to: string; crewId?: string | null }) {
  const tz = await companyZone(companyId);
  const vs = await db.select({
    id: visits.id, number: visits.number, title: visits.title, status: visits.status, date: visits.date, crewId: visits.crewId, customerId: visits.customerId, propertyId: visits.propertyId, location: visits.location,
    startedAt: visits.startedAt, completedAt: visits.completedAt, timedMinutes: visits.timedMinutes, resumedAt: visits.resumedAt, workedBeforeMinutes: visits.workedBeforeMinutes,
    plannedArriveAt: visits.plannedArriveAt, plannedStop: visits.plannedStop, plannedMinutes: visits.plannedMinutes,
  }).from(visits).where(and(
    eq(visits.companyId, companyId), gte(visits.date, o.from), lte(visits.date, o.to), isNotNull(visits.startedAt), isNotNull(visits.plannedArriveAt),
    inArray(visits.status, ["on_site", "completed"]), ...(o.crewId ? [eq(visits.crewId, o.crewId)] : []),
  )).orderBy(asc(visits.date), asc(visits.startedAt)).limit(10_000);
  const crewRows = await db.select({ id: crews.id, name: crews.name, color: crews.color }).from(crews).where(eq(crews.companyId, companyId)).orderBy(asc(crews.name));
  const custIds = [...new Set(vs.map((v) => v.customerId))];
  const propIds = [...new Set(vs.map((v) => v.propertyId).filter((x): x is string => !!x))];
  const cs = new Map((custIds.length ? await db.select().from(customers).where(inArray(customers.id, custIds)) : []).map((c) => [c.id, c]));
  const ps = new Map((propIds.length ? await db.select().from(properties).where(inArray(properties.id, propIds)) : []).map((p) => [p.id, p]));

  // Each crew's day, its stops in the order they were reached.
  const groups = new Map<string, typeof vs>();
  for (const v of vs) {
    const k = `${v.date}|${v.crewId ?? ""}`;
    groups.set(k, [...(groups.get(k) ?? []), v]);
  }
  const days: PlanDay[] = [];
  for (const list of groups.values()) {
    const rows = list.map((v, i): PlanStop => {
      const prev = i > 0 ? list[i - 1] : null;
      // The stop before it on the route, finished before this one was reached: the time between them, planned and actual.
      const next = !!prev && prev.plannedStop != null && v.plannedStop === prev.plannedStop + 1 && prev.plannedMinutes != null && !!prev.completedAt && prev.completedAt <= v.startedAt!;
      const p = v.propertyId ? ps.get(v.propertyId) : undefined;
      const c = cs.get(v.customerId);
      const planned = minuteOfDay(v.plannedArriveAt!, v.date!, tz), arrived = minuteOfDay(v.startedAt!, v.date!, tz);
      return {
        id: v.id, number: visitNumber(v.number), title: v.title, customer: c ? customerName(c) : "", address: p ? formatAddress(p) : v.location ?? "", status: v.status,
        stop: v.plannedStop, planned, arrived, off: arrived - planned,
        plannedMinutes: v.plannedMinutes,
        actualMinutes: v.status === "completed" && v.completedAt ? Math.round(v.timedMinutes ?? visitWorkedMinutes(v) ?? 0) : null,
        betweenPlanned: next ? mins(v.plannedArriveAt!.getTime() - prev!.plannedArriveAt!.getTime()) - prev!.plannedMinutes! : null,
        betweenActual: next ? mins(v.startedAt!.getTime() - prev!.completedAt!.getTime()) : null,
      };
    });
    const first = rows.find((r) => r.stop === 1);
    const crew = crewRows.find((c) => c.id === list[0].crewId);
    days.push({ date: list[0].date!, crewId: list[0].crewId, crew: crew?.name ?? "No truck", color: crew?.color ?? null, rows, ...summarize(rows, first ? [first.off] : []) });
  }
  days.sort((a, b) => b.date.localeCompare(a.date) || a.crew.localeCompare(b.crew));
  return {
    from: o.from, to: o.to, crews: crewRows,
    totals: summarize(days.flatMap((d) => d.rows), days.map((d) => d.firstOff).filter((x): x is number => x != null)),
    days,
  };
}
