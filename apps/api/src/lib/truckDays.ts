import { and, asc, eq, gte, inArray, isNull, lte, notInArray, sql } from "drizzle-orm";
import {
  DEFAULT_TWO_TECH_PERCENT, INACTIVE_STATUSES, crewFactor, crewPeople, dayRosters, emptyTruckChange, samePeople, withTruckChange,
  type DayRoster, type TruckDayInput, type TruckDayRow, type UsualTruck,
} from "@crewdesk/shared";
import { db } from "../db";
import { assets, crewMembers, crews, dispatchRoutes, employees, properties, ptoRequests, todoAssignees, todos, truckDays, visitAssignees, visits } from "../db/schema";
import { billingSettings } from "./invoices";
import type { Tx } from "./crm";
import { HttpError } from "./errors";
import { estimateMinutes } from "./waitlist";

/**
 * Trucks and their days. A truck (a crew) has a usual vehicle and usual people; one day can have its own vehicle
 * and/or its own people (truck_days). Anyone listed on a truck's day rides that truck that day and comes off their
 * usual one; the next day is back to usual on its own. That day's open work orders follow the day's people, except
 * the ones whose people were picked by hand.
 */

type Q = typeof db | Tx;
export type TruckInfo = UsualTruck & { name: string; color: string; active: boolean; dailyHours: number };
export type TruckSetup = {
  trucks: TruckInfo[];
  /** Everyone still on the team, by id. */
  people: Map<string, { first: string; name: string }>;
  vehicles: Map<string, { name: string; status: string }>;
};

/** Every truck with its usual people (the lead first, only people still on the team) and vehicle, and the names to show. */
export async function truckSetup(q: Q, companyId: string): Promise<TruckSetup> {
  const cs = await q.select({ id: crews.id, name: crews.name, color: crews.color, leadId: crews.leadId, assetId: crews.assetId, active: crews.active, dailyHours: crews.dailyHours })
    .from(crews).where(eq(crews.companyId, companyId)).orderBy(asc(crews.name));
  const staff = await q.select({ id: employees.id, first: employees.firstName, last: employees.lastName }).from(employees)
    .where(and(eq(employees.companyId, companyId), notInArray(employees.status, INACTIVE_STATUSES))).orderBy(asc(employees.firstName), asc(employees.lastName));
  const people = new Map(staff.map((s) => [s.id, { first: s.first, name: `${s.first} ${s.last}`.trim() }]));
  const ids = cs.map((c) => c.id);
  const members = ids.length ? await q.select({ crewId: crewMembers.crewId, id: crewMembers.employeeId }).from(crewMembers).where(inArray(crewMembers.crewId, ids)) : [];
  const order = new Map(staff.map((s, i) => [s.id, i]));
  const vs = await q.select({ id: assets.id, name: assets.name, status: assets.status }).from(assets).where(eq(assets.companyId, companyId));
  return {
    trucks: cs.map((c) => {
      const memberIds = members.filter((m) => m.crewId === c.id).map((m) => m.id).sort((a, b) => (order.get(a) ?? 0) - (order.get(b) ?? 0));
      return { id: c.id, name: c.name, color: c.color, active: c.active, dailyHours: c.dailyHours, assetId: c.assetId, people: crewPeople({ leadId: c.leadId, memberIds }).filter((p) => people.has(p)) };
    }),
    people,
    vehicles: new Map(vs.map((v) => [v.id, { name: v.name, status: v.status }])),
  };
}

type StoredRow = TruckDayRow & { id: string; date: string; note: string | null };
async function rowsBetween(q: Q, companyId: string, from: string, to: string): Promise<StoredRow[]> {
  return q.select({ id: truckDays.id, date: truckDays.date, crewId: truckDays.crewId, vehicleSet: truckDays.vehicleSet, assetId: truckDays.assetId, peopleSet: truckDays.peopleSet, employeeIds: truckDays.employeeIds, note: truckDays.note })
    .from(truckDays).where(and(eq(truckDays.companyId, companyId), gte(truckDays.date, from), lte(truckDays.date, to)));
}
async function rowsOn(q: Q, companyId: string, dates: string[]): Promise<StoredRow[]> {
  if (!dates.length) return [];
  return q.select({ id: truckDays.id, date: truckDays.date, crewId: truckDays.crewId, vehicleSet: truckDays.vehicleSet, assetId: truckDays.assetId, peopleSet: truckDays.peopleSet, employeeIds: truckDays.employeeIds, note: truckDays.note })
    .from(truckDays).where(and(eq(truckDays.companyId, companyId), inArray(truckDays.date, dates)));
}

/** Who rides each truck on each of these days, and in what. */
export async function rostersOn(q: Q, companyId: string, dates: string[], setup?: TruckSetup) {
  const s = setup ?? (await truckSetup(q, companyId));
  const rows = await rowsOn(q, companyId, [...new Set(dates)]);
  const out = new Map<string, Map<string, DayRoster>>();
  for (const d of new Set(dates)) out.set(d, dayRosters(s.trucks, rows.filter((r) => r.date === d)));
  return out;
}

/** The people a truck's work goes to: on a day, that day's people; with no day (the waiting list), its usual people. */
export async function truckPeopleOn(q: Q, companyId: string, crewId: string, date: string | null): Promise<string[]> {
  const s = await truckSetup(q, companyId);
  const usual = s.trucks.find((t) => t.id === crewId)?.people ?? [];
  if (!date) return usual;
  return (await rostersOn(q, companyId, [date], s)).get(date)?.get(crewId)?.people ?? usual;
}

/** A truck's people for each of these days (null: no day, its usual people). */
export async function truckPeopleByDate(q: Q, companyId: string, crewId: string, dates: (string | null)[]) {
  const s = await truckSetup(q, companyId);
  const usual = s.trucks.find((t) => t.id === crewId)?.people ?? [];
  const days = [...new Set(dates.filter((d): d is string => !!d))];
  const r = await rostersOn(q, companyId, days, s);
  return (date: string | null) => (date ? r.get(date)?.get(crewId)?.people ?? usual : usual);
}

/**
 * Work orders that moved to another day on the same truck: the ones that had the truck's people for the day they
 * left take the truck's people for the day they land on (a helper added that day, someone off). Ones whose people
 * were picked by hand, and ones with nobody, are left as they are. `from` null: the waiting list (the usual people).
 */
export async function followTruckDay(tx: Tx, companyId: string, moves: { visitId: string; crewId: string | null; from: string | null; to: string | null }[]) {
  const ms = moves.filter((m): m is { visitId: string; crewId: string; from: string | null; to: string } => !!m.crewId && !!m.to && m.from !== m.to);
  if (!ms.length) return 0;
  const dates = [...new Set(ms.flatMap((m) => [m.from, m.to]).filter((d): d is string => !!d))];
  // With no truck changed on any of these days, the people are the same everywhere: nothing to do.
  if (!(await rowsOn(tx, companyId, dates)).length) return 0;
  const s = await truckSetup(tx, companyId);
  const r = await rostersOn(tx, companyId, dates, s);
  const usual = new Map(s.trucks.map((t) => [t.id, t.people]));
  const cur = await tx.select({ visitId: visitAssignees.visitId, id: visitAssignees.employeeId }).from(visitAssignees).where(inArray(visitAssignees.visitId, ms.map((m) => m.visitId)));
  let changed = 0;
  for (const m of ms) {
    const has = cur.filter((c) => c.visitId === m.visitId).map((c) => c.id);
    const before = m.from ? r.get(m.from)?.get(m.crewId)?.people ?? usual.get(m.crewId) ?? [] : usual.get(m.crewId) ?? [];
    const after = r.get(m.to)?.get(m.crewId)?.people ?? usual.get(m.crewId) ?? [];
    if (!has.length || !samePeople(has, before) || samePeople(has, after)) continue;
    await tx.delete(visitAssignees).where(eq(visitAssignees.visitId, m.visitId));
    if (after.length) await tx.insert(visitAssignees).values(after.map((employeeId) => ({ visitId: m.visitId, employeeId })));
    changed++;
  }
  return changed;
}

/* ───────────── Changing a truck for a day ───────────── */

const shortDay = (d: string) => new Date(`${d}T12:00:00Z`).toLocaleDateString("en-US", { weekday: "short", month: "short", day: "numeric", timeZone: "UTC" });
const list = (xs: string[]) => (xs.length <= 1 ? xs.join("") : `${xs.slice(0, -1).join(", ")} and ${xs[xs.length - 1]}`);
const OFF_ROAD = new Set(["in_shop", "out_of_service", "retired"]);
const STATUS_WORD: Record<string, string> = { in_shop: "In shop", out_of_service: "Out of service", retired: "Retired" };

/** Approved time off on these days, by day: who is off. */
async function offOn(q: Q, companyId: string, from: string, to: string) {
  const reqs = await q.select({ employeeId: ptoRequests.employeeId, startDate: ptoRequests.startDate, endDate: ptoRequests.endDate }).from(ptoRequests)
    .where(and(eq(ptoRequests.companyId, companyId), eq(ptoRequests.status, "approved"), lte(ptoRequests.startDate, to), gte(ptoRequests.endDate, from)));
  return (date: string) => new Set(reqs.filter((r) => r.startDate <= date && r.endDate >= date).map((r) => r.employeeId));
}

/** What's wrong with a day's trucks: nobody on a truck with work, people with the day off, a vehicle off the road or on two trucks. */
function dayWarnings(o: { date: string; setup: TruckSetup; rosters: Map<string, DayRoster>; off: Set<string>; busy: Set<string>; only?: Set<string> }) {
  const out: { crewId: string | null; text: string }[] = [];
  const name = (id: string) => o.setup.trucks.find((t) => t.id === id)?.name ?? "A truck";
  const first = (id: string) => o.setup.people.get(id)?.first ?? "Someone";
  const day = shortDay(o.date);
  for (const t of o.setup.trucks) {
    if (o.only && !o.only.has(t.id)) continue;
    const r = o.rosters.get(t.id);
    if (!r) continue;
    const off = r.people.filter((p) => o.off.has(p));
    const working = r.people.filter((p) => !o.off.has(p));
    if (o.busy.has(t.id) && !working.length) {
      out.push({ crewId: t.id, text: off.length ? `Nobody on ${t.name} ${day}: ${list(off.map(first))} ${off.length === 1 ? "has" : "have"} the day off.` : `Nobody on ${t.name} ${day}.` });
    } else if (off.length) {
      out.push({ crewId: t.id, text: `${t.name}: ${list(off.map(first))} ${off.length === 1 ? "has" : "have"} the day off ${day}.` });
    }
    const v = r.vehicleId ? o.setup.vehicles.get(r.vehicleId) : null;
    if (v && OFF_ROAD.has(v.status) && (o.busy.has(t.id) || r.vehicleChanged)) out.push({ crewId: t.id, text: `${t.name}'s vehicle, ${v.name}, is marked ${STATUS_WORD[v.status]} in Fleet.` });
  }
  // A vehicle on two trucks that day.
  const byVehicle = new Map<string, string[]>();
  for (const r of o.rosters.values()) if (r.vehicleId && (o.busy.has(r.crewId) || r.vehicleChanged)) byVehicle.set(r.vehicleId, [...(byVehicle.get(r.vehicleId) ?? []), r.crewId]);
  for (const [v, ids] of byVehicle) {
    if (ids.length < 2 || (o.only && !ids.some((id) => o.only!.has(id)))) continue;
    out.push({ crewId: null, text: `${o.setup.vehicles.get(v)?.name ?? "A vehicle"} is on ${ids.length === 2 ? "two" : ids.length} trucks ${day}: ${list(ids.map(name))}.` });
  }
  return out;
}

/** The trucks with work on these days (open work orders or to-dos), as "crewId|date". */
async function busyOn(q: Q, companyId: string, from: string, to: string) {
  const v = await q.selectDistinct({ crewId: visits.crewId, date: visits.date }).from(visits)
    .where(and(eq(visits.companyId, companyId), gte(visits.date, from), lte(visits.date, to), inArray(visits.status, ["open", "on_site"]), sql`${visits.crewId} is not null`));
  const t = await q.selectDistinct({ crewId: todos.crewId, date: todos.date }).from(todos)
    .where(and(eq(todos.companyId, companyId), gte(todos.date, from), lte(todos.date, to), isNull(todos.doneAt), sql`${todos.crewId} is not null`));
  return new Set([...v, ...t].map((x) => `${x.crewId}|${x.date}`));
}

export type TruckDayView = {
  date: string; crewId: string; people: string[]; vehicleId: string | null; vehicleName: string | null;
  peopleChanged: boolean; vehicleChanged: boolean; changed: boolean; note: string | null;
  lent: { employeeId: string; crewId: string }[]; off: string[]; warnings: string[];
};

/**
 * Each truck's day on the boards from `from` to `to`: who rides it and in what, what's changed from usual, and
 * warnings. Only the truck days that differ from usual or have a warning are listed (the rest are the usual).
 */
export async function truckDaysBetween(companyId: string, from: string, to: string): Promise<TruckDayView[]> {
  const setup = await truckSetup(db, companyId);
  const rows = await rowsBetween(db, companyId, from, to);
  const busy = await busyOn(db, companyId, from, to);
  const offFor = await offOn(db, companyId, from, to);
  const out: TruckDayView[] = [];
  const days: string[] = [];
  for (let d = from, i = 0; d <= to && i < 62; d = new Date(Date.parse(`${d}T12:00:00Z`) + 86_400_000).toISOString().slice(0, 10), i++) days.push(d);
  for (const date of days) {
    const rosters = dayRosters(setup.trucks, rows.filter((r) => r.date === date));
    const off = offFor(date);
    const busyHere = new Set(setup.trucks.filter((t) => busy.has(`${t.id}|${date}`)).map((t) => t.id));
    const warns = dayWarnings({ date, setup, rosters, off, busy: busyHere });
    for (const t of setup.trucks) {
      const r = rosters.get(t.id)!;
      const w = warns.filter((x) => x.crewId === t.id || (x.crewId === null && r.vehicleId && x.text.startsWith(setup.vehicles.get(r.vehicleId)?.name ?? "\0"))).map((x) => x.text);
      const changed = r.peopleChanged || r.vehicleChanged || !!r.note;
      if (!changed && !w.length && !r.people.some((p) => off.has(p))) continue;
      if (!t.active && !busyHere.has(t.id) && !changed) continue;
      out.push({
        date, crewId: t.id, people: r.people, vehicleId: r.vehicleId, vehicleName: r.vehicleId ? setup.vehicles.get(r.vehicleId)?.name ?? null : null,
        peopleChanged: r.peopleChanged, vehicleChanged: r.vehicleChanged, changed, note: r.note, lent: r.lent, off: r.people.filter((p) => off.has(p)), warnings: w,
      });
    }
  }
  return out;
}

type HandPicked = { id: string; number: number; title: string; customer: string | null; people: string[] };
export type TruckDaySummary = {
  dates: {
    date: string;
    trucks: {
      crewId: string; name: string; color: string;
      before: { people: string[]; vehicle: string | null }; after: { people: string[]; vehicle: string | null };
      workOrders: number; following: number; handPicked: HandPicked[];
      hours: { before: number; after: number; capacity: number };
    }[];
    warnings: string[];
  }[];
  /** The (truck, day) routes whose stops' times changed (to time again with traffic). */
  retime: { crewId: string; date: string }[];
};

/**
 * Saves (or, with `apply` off, only works out) a truck's change for its days: the change is written, its people
 * come off any other truck's change those days, and each truck whose people changed has its open work orders that
 * day follow, except ones whose people were picked by hand (unless listed in `alsoVisitIds`). Says what changed:
 * per day and truck, the people before and after, the work orders that follow and the ones left alone, planned
 * hours, and warnings.
 */
export async function changeTruckDays(companyId: string, by: string | null, input: TruckDayInput, o: { apply: boolean }): Promise<TruckDaySummary> {
  const setup = await truckSetup(db, companyId);
  const truck = setup.trucks.find((t) => t.id === input.crewId);
  if (!truck) throw new HttpError(400, "That truck isn't in your company");
  if (input.vehicle.set && input.vehicle.assetId && !setup.vehicles.has(input.vehicle.assetId)) throw new HttpError(400, "That vehicle isn't in Fleet");
  const people = [...new Set(input.people.employeeIds)];
  if (input.people.set && people.some((p) => !setup.people.has(p))) throw new HttpError(400, "One of the people picked isn't on the team");
  const dates = [...new Set(input.dates)].sort();
  const also = new Set(input.alsoVisitIds);
  const offFor = await offOn(db, companyId, dates[0], dates[dates.length - 1]);
  const busy = await busyOn(db, companyId, dates[0], dates[dates.length - 1]);
  const pct = (await billingSettings(companyId)).twoTechPercent ?? DEFAULT_TWO_TECH_PERCENT;
  const nameOf = (id: string) => setup.people.get(id)?.first ?? "Someone no longer on the team";
  const vehicleName = (id: string | null) => (id ? setup.vehicles.get(id)?.name ?? null : null);
  const summary: TruckDaySummary = { dates: [], retime: [] };

  const work = async (tx: Tx) => {
    for (const date of dates) {
      const rowsNow = await rowsOn(tx, companyId, [date]);
      const before = dayRosters(setup.trucks, rowsNow);
      // A change that only repeats the truck's usual vehicle or people isn't one (unless one of its people is on another truck's change that day).
      const takenElsewhere = rowsNow.some((r) => r.crewId !== truck.id && r.peopleSet && r.employeeIds.some((e) => people.includes(e)));
      const sameAsUsual = people.length === truck.people.length && people.every((p, i) => p === truck.people[i]);
      const change: TruckDayRow = {
        crewId: truck.id,
        vehicleSet: input.vehicle.set && input.vehicle.assetId !== truck.assetId, assetId: input.vehicle.set ? input.vehicle.assetId : null,
        peopleSet: input.people.set && (!sameAsUsual || takenElsewhere), employeeIds: input.people.set ? people : [],
        note: input.note,
      };
      if (!change.vehicleSet) change.assetId = null;
      if (!change.peopleSet) change.employeeIds = [];
      const rowsAfter = withTruckChange(rowsNow, emptyTruckChange(change) ? null : change, truck.id);
      const after = dayRosters(setup.trucks, rowsAfter);

      if (o.apply) {
        await tx.delete(truckDays).where(and(eq(truckDays.companyId, companyId), eq(truckDays.crewId, truck.id), eq(truckDays.date, date)));
        if (!emptyTruckChange(change)) {
          await tx.insert(truckDays).values({ companyId, crewId: truck.id, date, vehicleSet: change.vehicleSet, assetId: change.assetId, peopleSet: change.peopleSet, employeeIds: change.employeeIds, note: change.note ?? null, updatedById: by });
        }
        // Its people come off any other truck's change that day (a change left with nothing in it goes).
        // (A truck whose own change listed only them is left with nobody that day, and its warning says so.)
        for (const r of rowsNow) {
          if (r.crewId === truck.id) continue;
          const now = rowsAfter.find((x) => x.crewId === r.crewId)!;
          if (now.employeeIds.length !== r.employeeIds.length) await tx.update(truckDays).set({ employeeIds: now.employeeIds, updatedById: by, updatedAt: new Date() }).where(eq(truckDays.id, r.id));
        }
      }

      // The trucks whose people or vehicle change that day (always the truck being changed).
      const touched = setup.trucks.filter((t) => {
        const b = before.get(t.id)!, a = after.get(t.id)!;
        return t.id === truck.id || !samePeople(b.people, a.people) || b.people[0] !== a.people[0] || b.vehicleId !== a.vehicleId;
      });
      const day: TruckDaySummary["dates"][number] = { date, trucks: [], warnings: [] };
      for (const t of touched) {
        const b = before.get(t.id)!, a = after.get(t.id)!;
        const peopleMove = !samePeople(b.people, a.people) || b.people[0] !== a.people[0];
        const vs = await tx.select({ id: visits.id, number: visits.number, title: visits.title, propertyId: visits.propertyId, budgetedHours: visits.budgetedHours, customer: sql<string | null>`(select coalesce(nullif(c.company_name, ''), trim(concat(c.first_name, ' ', c.last_name))) from customers c where c.id = ${visits.customerId})` })
          .from(visits).where(and(eq(visits.companyId, companyId), eq(visits.crewId, t.id), eq(visits.date, date), eq(visits.status, "open")));
        const ppl = vs.length ? await tx.select({ visitId: visitAssignees.visitId, id: visitAssignees.employeeId }).from(visitAssignees).where(inArray(visitAssignees.visitId, vs.map((v) => v.id))) : [];
        const following: string[] = [];
        const handPicked: HandPicked[] = [];
        for (const v of vs) {
          const has = ppl.filter((p) => p.visitId === v.id).map((p) => p.id);
          if (!peopleMove) continue;
          if (!has.length || samePeople(has, b.people) || also.has(v.id)) following.push(v.id);
          else handPicked.push({ id: v.id, number: v.number, title: v.title, customer: v.customer, people: has.map(nameOf) });
        }
        // Planned hours that day, before and after (time on site for the people on each, plus the route's driving).
        const est = await estimateMinutes(vs.map((v) => ({ id: v.id, propertyId: v.propertyId, budgetedHours: v.budgetedHours })));
        const techsAfter = Math.max(1, a.people.length);
        let beforeMin = 0, afterMin = 0;
        for (const v of vs) {
          const e = est.get(v.id);
          const m = e?.minutes ?? Math.round((v.budgetedHours ?? 0) * 60);
          beforeMin += m;
          afterMin += following.includes(v.id) && e?.oneTech != null ? Math.round(e.oneTech * crewFactor(techsAfter, pct)) : m;
        }
        const drive = (await tx.select({ s: sql<number>`coalesce(sum(${dispatchRoutes.totalDriveSeconds}), 0)::int` }).from(dispatchRoutes)
          .where(and(eq(dispatchRoutes.companyId, companyId), eq(dispatchRoutes.crewId, t.id), eq(dispatchRoutes.date, date))))[0]?.s ?? 0;
        const h = (min: number) => Math.round(((min + drive / 60) / 60) * 10) / 10;
        if (o.apply && peopleMove) {
          if (following.length) {
            await tx.delete(visitAssignees).where(inArray(visitAssignees.visitId, following));
            if (a.people.length) await tx.insert(visitAssignees).values(following.flatMap((visitId) => a.people.map((employeeId) => ({ visitId, employeeId }))));
          }
          // The truck's to-dos that day follow the same way.
          const ts = await tx.select({ id: todos.id }).from(todos).where(and(eq(todos.companyId, companyId), eq(todos.crewId, t.id), eq(todos.date, date), isNull(todos.doneAt)));
          if (ts.length) {
            const tp = await tx.select({ todoId: todoAssignees.todoId, id: todoAssignees.employeeId }).from(todoAssignees).where(inArray(todoAssignees.todoId, ts.map((x) => x.id)));
            const go = ts.map((x) => x.id).filter((id) => { const has = tp.filter((p) => p.todoId === id).map((p) => p.id); return !has.length || samePeople(has, b.people); });
            if (go.length) {
              await tx.delete(todoAssignees).where(inArray(todoAssignees.todoId, go));
              if (a.people.length) await tx.insert(todoAssignees).values(go.flatMap((todoId) => a.people.map((employeeId) => ({ todoId, employeeId }))));
            }
          }
          if (following.length) summary.retime.push({ crewId: t.id, date });
        }
        day.trucks.push({
          crewId: t.id, name: t.name, color: t.color,
          before: { people: b.people.map(nameOf), vehicle: vehicleName(b.vehicleId) }, after: { people: a.people.map(nameOf), vehicle: vehicleName(a.vehicleId) },
          workOrders: vs.length, following: following.length, handPicked,
          hours: { before: h(beforeMin), after: h(afterMin), capacity: t.dailyHours },
        });
      }
      const busyHere = new Set(setup.trucks.filter((t) => busy.has(`${t.id}|${date}`)).map((t) => t.id));
      day.warnings = dayWarnings({ date, setup, rosters: after, off: offFor(date), busy: busyHere, only: new Set(touched.map((t) => t.id)) }).map((w) => w.text);
      for (const t of day.trucks) if (t.hours.after > t.hours.capacity + 0.05 && t.hours.after > t.hours.before) day.warnings.push(`${t.name} goes over its ${t.hours.capacity} hours ${shortDay(date)} (${t.hours.after} h planned).`);
      summary.dates.push(day);
    }
  };
  // Without `apply` nothing is written: the same steps only read.
  if (o.apply) await db.transaction(work);
  else await work(db as unknown as Tx);
  return summary;
}

/** The truck someone rides today (for the phone app's Today): its name, vehicle, who's on it, and whether that's not their usual. */
export async function myTruckOn(companyId: string, employeeId: string, date: string) {
  const setup = await truckSetup(db, companyId);
  const r = (await rostersOn(db, companyId, [date], setup)).get(date)!;
  const mine = setup.trucks.find((t) => r.get(t.id)?.people.includes(employeeId));
  if (!mine) {
    const usual = setup.trucks.find((t) => t.people.includes(employeeId));
    // Taken off their usual truck that day and not put on another: say so.
    return usual && r.get(usual.id) && !r.get(usual.id)!.people.includes(employeeId) ? { crewId: null, name: null, color: null, vehicle: null, people: [], changed: true, usual: usual.name, offToday: true } : null;
  }
  const day = r.get(mine.id)!;
  const usual = setup.trucks.find((t) => t.people.includes(employeeId));
  return {
    crewId: mine.id, name: mine.name, color: mine.color, vehicle: day.vehicleId ? setup.vehicles.get(day.vehicleId)?.name ?? null : null,
    people: day.people.map((p) => setup.people.get(p)?.first ?? "").filter(Boolean),
    changed: day.peopleChanged || day.vehicleChanged || usual?.id !== mine.id,
    usual: usual && usual.id !== mine.id ? usual.name : null, offToday: false,
    note: day.note,
  };
}

/** For a truck's page or form: its usual people and vehicle, and its day's, between two days. */
export async function truckDayRows(companyId: string, crewId: string, from: string, to: string) {
  return (await rowsBetween(db, companyId, from, to)).filter((r) => r.crewId === crewId);
}


/* ───────────── The assigned truck: the truck a property's work goes to unless picked otherwise ───────────── */

/** A property's assigned truck, when it still runs (an inactive or removed truck counts as none). */
export async function assignedTruckOf(q: Q, companyId: string, propertyId: string | null | undefined): Promise<string | null> {
  if (!propertyId) return null;
  const [r] = await q.select({ id: crews.id }).from(properties).innerJoin(crews, eq(crews.id, properties.preferredCrewId))
    .where(and(eq(properties.id, propertyId), eq(properties.companyId, companyId), eq(crews.active, true)));
  return r?.id ?? null;
}
