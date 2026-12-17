import { and, eq, gte, lte, notInArray } from "drizzle-orm";
import { DEFAULT_START_TIME } from "@crewdesk/shared";
import { db } from "../db";
import { crewDayStarts, crews, dispatchRoutes } from "../db/schema";
import type { Tx } from "./crm";
import { HttpError } from "./errors";

/**
 * When a crew's day starts. Each crew has a usual start time; one day can have its own (crew_day_starts). The crew's
 * route for a day carries the time it starts at, so the boards read it from the route; the day's own time is kept
 * apart so a day with no route yet can have one, and a route that's rebuilt starts when the day does.
 */

/** When a crew's day starts on a date: the time chosen for that day, else the crew's usual start. */
export async function crewStart(companyId: string, crewId: string, date: string): Promise<string> {
  const [own] = await db.select({ t: crewDayStarts.startTime }).from(crewDayStarts).where(and(eq(crewDayStarts.companyId, companyId), eq(crewDayStarts.crewId, crewId), eq(crewDayStarts.date, date)));
  if (own) return own.t;
  const [c] = await db.select({ t: crews.startTime }).from(crews).where(and(eq(crews.id, crewId), eq(crews.companyId, companyId)));
  return c?.t ?? DEFAULT_START_TIME;
}

/** The crew days in a range that have a start time of their own. */
export const crewStartsBetween = (companyId: string, from: string, to: string) =>
  db.select({ crewId: crewDayStarts.crewId, date: crewDayStarts.date, startTime: crewDayStarts.startTime }).from(crewDayStarts)
    .where(and(eq(crewDayStarts.companyId, companyId), gte(crewDayStarts.date, from), lte(crewDayStarts.date, to)));

/** Writes down a day's own start time (the crew's usual time needs no row). */
async function remember(tx: Tx, companyId: string, crew: { id: string; startTime: string }, date: string, startTime: string | null) {
  const own = startTime && startTime !== crew.startTime ? startTime : null;
  await tx.delete(crewDayStarts).where(and(eq(crewDayStarts.crewId, crew.id), eq(crewDayStarts.date, date)));
  if (own) await tx.insert(crewDayStarts).values({ companyId, crewId: crew.id, date, startTime: own });
  return own;
}

/** Gives a crew's day its own start time (null: back to the crew's usual), and the crew's route for that day with it. */
export async function setCrewStart(companyId: string, b: { crewId: string; date: string; startTime: string | null }) {
  const [crew] = await db.select({ id: crews.id, startTime: crews.startTime }).from(crews).where(and(eq(crews.id, b.crewId), eq(crews.companyId, companyId)));
  if (!crew) throw new HttpError(400, "That truck isn't in your company");
  const own = await db.transaction(async (tx) => {
    const own = await remember(tx, companyId, crew, b.date, b.startTime);
    await tx.update(dispatchRoutes).set({ startTime: own ?? crew.startTime, updatedAt: new Date() }).where(and(eq(dispatchRoutes.companyId, companyId), eq(dispatchRoutes.crewId, crew.id), eq(dispatchRoutes.date, b.date)));
    return own;
  });
  return { crewId: crew.id, date: b.date, startTime: own ?? crew.startTime, own: !!own };
}

/**
 * A route was saved with a start time (New Dispatch sets one on each route): the crew's day remembers it, when
 * this is the crew's only route that day (two routes on a day can start at different times).
 */
export async function rememberRouteStart(companyId: string, crewId: string | null, date: string, startTime: string) {
  if (!crewId) return;
  const [crew] = await db.select({ id: crews.id, startTime: crews.startTime }).from(crews).where(and(eq(crews.id, crewId), eq(crews.companyId, companyId)));
  if (!crew) return;
  const routes = await db.select({ id: dispatchRoutes.id }).from(dispatchRoutes).where(and(eq(dispatchRoutes.companyId, companyId), eq(dispatchRoutes.crewId, crewId), eq(dispatchRoutes.date, date)));
  if (routes.length !== 1) return;
  await db.transaction((tx) => remember(tx, companyId, crew, date, startTime));
}

/**
 * A crew's usual start changed: its routes from today on that started at the old time move to the new one, except
 * on days with a start of their own.
 */
export async function crewStartChanged(tx: Tx, companyId: string, crewId: string, o: { from: string; to: string; today: string }) {
  if (o.from === o.to) return;
  const own = tx.select({ date: crewDayStarts.date }).from(crewDayStarts).where(eq(crewDayStarts.crewId, crewId));
  await tx.update(dispatchRoutes).set({ startTime: o.to, updatedAt: new Date() })
    .where(and(eq(dispatchRoutes.companyId, companyId), eq(dispatchRoutes.crewId, crewId), gte(dispatchRoutes.date, o.today), eq(dispatchRoutes.startTime, o.from), notInArray(dispatchRoutes.date, own)));
  // A day whose own time is now the usual time needs no row.
  await tx.delete(crewDayStarts).where(and(eq(crewDayStarts.crewId, crewId), eq(crewDayStarts.startTime, o.to)));
}
