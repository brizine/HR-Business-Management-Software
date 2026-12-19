import { and, asc, eq, inArray, isNotNull, isNull, ne } from "drizzle-orm";
import { eventKey, priceFor, visitTotal, type PricedService } from "@crewdesk/shared";
import { db } from "../db";
import { companies, crewMembers, crews, crmTags, properties, propertyAssignments, serviceTypes, truckDays, visitAssignees, visitLines, visits } from "../db/schema";
import { setLane } from "./dispatch";
import { HttpError } from "./errors";
import { companyToday } from "./payRates";
import { serviceProductLines } from "./productCosts";
import { nextVisitNumber } from "../routes/visits";

/**
 * Today's route in the test company, made from the sample customers, so the phone app's Today (its stops, the map,
 * the stop buttons) and the dispatch board have something to show. Only ever in a test company.
 *
 * The stops go on a truck called "Sample truck" with the person asking on it, in driving order, using the test
 * company's own first service (its price for each lawn). Filling again starts the day over; clearing takes the stops
 * away. Either way a stop that's been started (on the way, arrived, stopped for now, completed or skipped) is left
 * as it is, so trying the buttons is never undone behind your back.
 */
export const SAMPLE_TRUCK = "Sample truck";
/** Enough for a full day on a tablet without being a wall of stops. */
export const SAMPLE_ROUTE_STOPS = 10;
const OUTSIDE = "Outside service area";
/** Used when the test company has no services yet. */
const FALLBACK_SERVICE = { name: "Lawn treatment (sample)", priceCents: 5500, setupMinutes: 10, minutesPer1000: 1.5 };

export type SampleRouteResult = { stops: number; removed: number; kept: number; truck: string; date: string };

async function testCompany(companyId: string) {
  const [c] = await db.select({ testOf: companies.testOfCompanyId }).from(companies).where(eq(companies.id, companyId));
  if (!c?.testOf) throw new HttpError(400, "Sample routes are only made in the test company, so your real schedule is never touched");
}

/** The Sample truck, made the first time, with this person on it (as its lead if it has none) for today. */
async function sampleTruck(companyId: string, employeeId: string, today: string) {
  let [truck] = await db.select().from(crews).where(and(eq(crews.companyId, companyId), eq(crews.name, SAMPLE_TRUCK)));
  if (!truck) [truck] = await db.insert(crews).values({ companyId, name: SAMPLE_TRUCK, color: "#ca8a04", leadId: employeeId, startTime: "08:00" }).returning();
  else if (!truck.active) [truck] = await db.update(crews).set({ active: true }).where(eq(crews.id, truck.id)).returning();
  if (truck.leadId !== employeeId) {
    if (!truck.leadId) [truck] = await db.update(crews).set({ leadId: employeeId }).where(eq(crews.id, truck.id)).returning();
    else await db.insert(crewMembers).values({ crewId: truck.id, employeeId }).onConflictDoNothing();
  }
  // A day roster for today would decide who rides it instead; this truck's day is its usual people.
  await db.delete(truckDays).where(and(eq(truckDays.crewId, truck.id), eq(truckDays.date, today)));
  return truck;
}

/** Today's stops on the Sample truck, split into the ones nobody has touched and the ones that were started. */
async function todaysStops(companyId: string, crewId: string, today: string) {
  const rows = await db.select({ id: visits.id, status: visits.status, onTheWayAt: visits.onTheWayAt, startedAt: visits.startedAt, pausedAt: visits.pausedAt })
    .from(visits).where(and(eq(visits.companyId, companyId), eq(visits.crewId, crewId), eq(visits.date, today), ne(visits.status, "cancelled")));
  const untouched = rows.filter((v) => v.status === "open" && !v.onTheWayAt && !v.startedAt && !v.pausedAt).map((v) => v.id);
  const started = rows.filter((v) => !untouched.includes(v.id)).map((v) => v.id);
  return { untouched, started };
}

/** Takes away the untouched stops; says how many went and how many were kept. */
async function removeUntouched(companyId: string, crewId: string, today: string) {
  const { untouched, started } = await todaysStops(companyId, crewId, today);
  if (untouched.length) await db.delete(visits).where(and(eq(visits.companyId, companyId), inArray(visits.id, untouched)));
  return { removed: untouched.length, started };
}

/** The sample properties a route can use (inside the service area, with a map position), nearest first from the north. */
async function sampleStops(companyId: string, skip: Set<string>) {
  const outside = await db.select({ id: crmTags.id }).from(crmTags).where(and(eq(crmTags.companyId, companyId), eq(crmTags.name, OUTSIDE)));
  const rows = await db.select({ id: properties.id, lat: properties.lat, lng: properties.lng, lawnSqFt: properties.lawnSqFt, tagIds: properties.tagIds, street: properties.street, name: properties.name, customerId: propertyAssignments.customerId })
    .from(properties)
    .innerJoin(propertyAssignments, and(eq(propertyAssignments.propertyId, properties.id), eq(propertyAssignments.role, "bill_to"), isNull(propertyAssignments.endDate)))
    .where(and(eq(properties.companyId, companyId), eq(properties.sample, true), eq(properties.status, "active"), isNotNull(properties.lat), isNotNull(properties.lng)))
    .orderBy(asc(properties.street));
  const usable = rows.filter((p) => !skip.has(p.id) && !p.tagIds.some((t) => outside.some((o) => o.id === t)));
  // Driving order: start at the northernmost and always go to the nearest one left.
  const left = [...usable].sort((a, b) => b.lat! - a.lat!);
  const order: typeof usable = [];
  let at = left.shift();
  while (at && order.length < SAMPLE_ROUTE_STOPS) {
    order.push(at);
    const here = at;
    left.sort((a, b) => ((a.lat! - here.lat!) ** 2 + (a.lng! - here.lng!) ** 2) - ((b.lat! - here.lat!) ** 2 + (b.lng! - here.lng!) ** 2));
    at = left.shift();
  }
  return order;
}

/**
 * The test company's service for the sample stops: the first (as the Price List orders it) with products or a mix
 * attached for today, so the stops' Chemicals step has something to bring in; else the first chemical service; else
 * the first service; else a sample one made for this.
 */
async function sampleService(companyId: string, today: string) {
  const list = await db.select().from(serviceTypes).where(and(eq(serviceTypes.companyId, companyId), eq(serviceTypes.active, true), eq(serviceTypes.kind, "service"))).orderBy(asc(serviceTypes.sortOrder), asc(serviceTypes.name));
  if (list.length) {
    const attached = await serviceProductLines(list.map((x) => x.id), today);
    return list.find((x) => (attached.get(x.id) ?? []).some((p) => p.applies)) ?? list.find((x) => x.chemical) ?? list[0];
  }
  const [made] = await db.insert(serviceTypes).values({ companyId, ...FALLBACK_SERVICE }).returning();
  return made;
}

/** Fills today's route with sample stops for this person (see above). */
export async function fillSampleRoute(companyId: string, employeeId: string): Promise<SampleRouteResult> {
  await testCompany(companyId);
  const today = await companyToday(companyId);
  const truck = await sampleTruck(companyId, employeeId, today);
  const { removed, started } = await removeUntouched(companyId, truck.id, today);
  // A property that already has a started stop today keeps just that one.
  const startedProps = started.length ? await db.select({ propertyId: visits.propertyId }).from(visits).where(inArray(visits.id, started)) : [];
  const stops = await sampleStops(companyId, new Set(startedProps.map((r) => r.propertyId).filter((x): x is string => !!x)));
  if (!stops.length) throw new HttpError(400, "The test company has no sample customers with a map position to visit. Add them from Settings → Customers (Add sample customers) on the website.");
  const service = await sampleService(companyId, today);
  const made = await db.transaction(async (tx) => {
    const ids: string[] = [];
    for (const p of stops) {
      const price = priceFor(service as unknown as PricedService, p.lawnSqFt) ?? service.priceCents ?? 0;
      const line = { quantity: 1, unitPriceCents: price };
      const number = await nextVisitNumber(tx, companyId);
      const [v] = await tx.insert(visits).values({
        companyId, number, title: service.name, customerId: p.customerId, propertyId: p.id, date: today, status: "open",
        crewId: truck.id, totalCents: visitTotal([line]), notes: "Sample stop: made by Fill today's route in the test company.", createdById: employeeId,
      }).returning({ id: visits.id });
      await tx.insert(visitLines).values({ visitId: v.id, serviceTypeId: service.id, description: service.name, quantity: 1, unitPriceCents: price, amountCents: visitTotal([line]), sortOrder: 0 });
      await tx.insert(visitAssignees).values({ visitId: v.id, employeeId });
      ids.push(v.id);
    }
    return ids;
  });
  // The truck's route for the day in this order (started stops first, where they were), with arrival times.
  await setLane(companyId, employeeId, { date: today, crewId: truck.id, keys: [...started, ...made].map((id) => eventKey("visit", id)) });
  return { stops: made.length, removed, kept: started.length, truck: truck.name, date: today };
}

/** Takes today's untouched sample stops away again. */
export async function clearSampleRoute(companyId: string, employeeId: string): Promise<SampleRouteResult> {
  await testCompany(companyId);
  const today = await companyToday(companyId);
  const [truck] = await db.select().from(crews).where(and(eq(crews.companyId, companyId), eq(crews.name, SAMPLE_TRUCK)));
  if (!truck) return { stops: 0, removed: 0, kept: 0, truck: SAMPLE_TRUCK, date: today };
  const { removed, started } = await removeUntouched(companyId, truck.id, today);
  await setLane(companyId, employeeId, { date: today, crewId: truck.id, keys: started.map((id) => eventKey("visit", id)) });
  return { stops: 0, removed, kept: started.length, truck: truck.name, date: today };
}
