import { and, eq, gt, inArray, isNull, ne, notInArray, or, sql } from "drizzle-orm";
import { ASSIGN_TRUCK_MAX, type AssignTruckInput } from "@crewdesk/shared";
import { db } from "../db";
import { crews, properties, propertyPackages, visitAssignees, visitSeries, visits } from "../db/schema";
import { HttpError } from "./errors";
import { refreshRoutes, unrouteIn } from "./dispatch";
import { companyToday } from "./payRates";
import { truckPeopleByDate, truckPeopleOn } from "./truckDays";
import { propertyIdsMatching } from "../routes/properties";

/**
 * Setting the assigned truck on properties (one, ticked ones, or all that match the Properties list), and with it,
 * when asked: their packages (and their waiting rounds), their recurring work orders (the ones from tomorrow on, and
 * the ones made later), and their other waiting-list work orders. Work orders already on a day that aren't
 * recurring stay where they are (the board marks them). With `apply` off it only counts.
 */
export async function assignTruck(companyId: string, input: AssignTruckInput, o: { apply: boolean }) {
  let ids = [...new Set(input.propertyIds)];
  if (input.match) ids = await propertyIdsMatching(companyId, input.match, ASSIGN_TRUCK_MAX);
  if (ids.length > ASSIGN_TRUCK_MAX) throw new HttpError(400, `That's more than ${ASSIGN_TRUCK_MAX.toLocaleString()} properties. Narrow the list and do it in parts`);
  if (!ids.length) throw new HttpError(400, "Tick the properties first");
  const crewId = input.crewId ?? null;
  const allTrucks = await db.select({ id: crews.id, name: crews.name, active: crews.active }).from(crews).where(eq(crews.companyId, companyId));
  const truck = crewId ? allTrucks.find((t) => t.id === crewId) : null;
  if (crewId && !truck) throw new HttpError(400, "That truck isn't in your company");
  const props = await db.select({ id: properties.id, crewId: properties.preferredCrewId }).from(properties).where(and(eq(properties.companyId, companyId), inArray(properties.id, ids)));
  const propIds = props.map((p) => p.id);
  const nameOf = (id: string | null) => (id ? allTrucks.find((t) => t.id === id)?.name ?? "A removed truck" : "None");
  const now: Record<string, number> = {};
  for (const p of props) now[nameOf(p.crewId)] = (now[nameOf(p.crewId)] ?? 0) + 1;
  const changing = props.filter((p) => (p.crewId ?? null) !== crewId).map((p) => p.id);
  const today = await companyToday(companyId);

  // What else would move (only when a truck is set: clearing it leaves the work where it is).
  const elsewhere = crewId ? or(isNull(visits.crewId), ne(visits.crewId, crewId))! : sql`false`;
  const pkgs = crewId && propIds.length ? await db.select({ id: propertyPackages.id, crewId: propertyPackages.crewId }).from(propertyPackages)
    .where(and(eq(propertyPackages.companyId, companyId), inArray(propertyPackages.propertyId, propIds), inArray(propertyPackages.status, ["active", "paused"]))) : [];
  const pkgMoving = pkgs.filter((p) => p.crewId !== crewId).map((p) => p.id);
  const series = crewId && propIds.length ? await db.select({ id: visitSeries.id }).from(visitSeries)
    .where(and(eq(visitSeries.companyId, companyId), isNull(visitSeries.stoppedAt), inArray(sql`(${visitSeries.template}->'fields'->>'propertyId')`, propIds))) : [];
  const seriesIds = series.map((s) => s.id);
  const upcoming = seriesIds.length ? await db.select({ id: visits.id, date: visits.date }).from(visits)
    .where(and(inArray(visits.seriesId, seriesIds), eq(visits.status, "open"), gt(visits.date, today), elsewhere)) : [];
  const waiting = crewId && propIds.length ? await db.select({ id: visits.id, propertyPackageId: visits.propertyPackageId }).from(visits)
    .where(and(eq(visits.companyId, companyId), inArray(visits.propertyId, propIds), isNull(visits.date), inArray(visits.status, ["open", "held"]), elsewhere)) : [];
  const pkgRounds = waiting.filter((w) => w.propertyPackageId && pkgMoving.includes(w.propertyPackageId));
  const dated = crewId && propIds.length ? (await db.select({ n: sql<number>`count(*)::int` }).from(visits)
    .where(and(eq(visits.companyId, companyId), inArray(visits.propertyId, propIds), sql`${visits.date} is not null`, sql`${visits.date} >= ${today}`, inArray(visits.status, ["open"]), elsewhere,
      seriesIds.length ? or(isNull(visits.seriesId), notInArray(visits.seriesId, seriesIds)) : undefined)))[0]?.n ?? 0 : 0;

  const counts = {
    properties: props.length, changing: changing.length, already: props.length - changing.length, now,
    packages: pkgMoving.length, packageRounds: pkgRounds.length,
    series: seriesIds.length, seriesUpcoming: upcoming.length,
    waiting: waiting.filter((w) => !w.propertyPackageId || !pkgMoving.includes(w.propertyPackageId)).length,
    stay: dated,
  };
  if (!o.apply) return { ...counts, applied: false };

  const moved = { packages: 0, series: 0, workOrders: 0 };
  const usual = crewId ? await truckPeopleOn(db, companyId, crewId, null) : [];
  const peopleOn = crewId ? await truckPeopleByDate(db, companyId, crewId, upcoming.map((u) => u.date)) : () => [];
  const routes = await db.transaction(async (tx) => {
    if (changing.length) await tx.update(properties).set({ preferredCrewId: crewId }).where(inArray(properties.id, changing));
    if (!crewId) return [] as string[];
    const give = async (rows: { id: string; date: string | null }[]) => {
      if (!rows.length) return;
      const vIds = rows.map((r) => r.id);
      await tx.update(visits).set({ crewId, updatedAt: new Date() }).where(inArray(visits.id, vIds));
      await tx.delete(visitAssignees).where(inArray(visitAssignees.visitId, vIds));
      const ppl = rows.flatMap((r) => (r.date ? peopleOn(r.date) : usual).map((employeeId) => ({ visitId: r.id, employeeId })));
      for (let i = 0; i < ppl.length; i += 1000) await tx.insert(visitAssignees).values(ppl.slice(i, i + 1000));
      moved.workOrders += rows.length;
    };
    if (input.packages && pkgMoving.length) {
      await tx.update(propertyPackages).set({ crewId, updatedAt: new Date() }).where(inArray(propertyPackages.id, pkgMoving));
      moved.packages = pkgMoving.length;
      await give(pkgRounds.map((w) => ({ id: w.id, date: null })));
    }
    let routeIds: string[] = [];
    if (input.series && seriesIds.length) {
      // The ones made later copy the truck and its usual people.
      await tx.update(visitSeries).set({ template: sql`jsonb_set(jsonb_set(${visitSeries.template}, '{fields,crewId}', ${JSON.stringify(crewId)}::jsonb), '{assigneeIds}', ${JSON.stringify(usual)}::jsonb)` })
        .where(inArray(visitSeries.id, seriesIds));
      moved.series = seriesIds.length;
      // The upcoming ones leave their old truck's route.
      routeIds = (await unrouteIn(tx, { visitIds: upcoming.map((u) => u.id) })).routeIds;
      await give(upcoming);
    }
    if (input.waiting) await give(waiting.filter((w) => !w.propertyPackageId || !pkgMoving.includes(w.propertyPackageId) || !input.packages).map((w) => ({ id: w.id, date: null })));
    return routeIds;
  });
  await refreshRoutes(companyId, routes);
  return { ...counts, applied: true, moved };
}

/** For the boards' mark: each property's assigned truck, for the work orders shown. */
export async function assignedTrucks(propertyIds: string[]) {
  const ids = [...new Set(propertyIds.filter(Boolean))];
  if (!ids.length) return new Map<string, string | null>();
  const rows = await db.select({ id: properties.id, crewId: properties.preferredCrewId }).from(properties).where(inArray(properties.id, ids));
  return new Map(rows.map((r) => [r.id, r.crewId]));
}
