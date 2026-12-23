/**
 * The owner's switch for deleting. Off (as it is unless the owner has just turned it on), every delete that is the
 * owner's alone is refused, so nothing is deleted by a slip of the mouse; the small everyday removes staff make are
 * not touched by it. On, it turns itself off again after an hour, at midnight, or not until the owner does.
 */
import { eq } from "drizzle-orm";
import { DELETING_OFF, deletingIsOn, type DeletingAutoOff } from "@crewdesk/shared";
import { db } from "../db";
import { companies, employees } from "../db/schema";
import { HttpError } from "./errors";
import { addDaysYmd, localParts, zonedTime } from "./tz";

const HOUR = 3_600_000;
const columns = { deletingOn: companies.deletingOn, deletingOffAt: companies.deletingOffAt, deletingAutoOff: companies.deletingAutoOff, deletingByName: companies.deletingByName, deletingSince: companies.deletingSince, tz: companies.timezone };

/** The switch as the Recycle Bin page shows it. */
export async function deletingState(companyId: string, now = new Date()) {
  const [c] = await db.select(columns).from(companies).where(eq(companies.id, companyId));
  const on = deletingIsOn(c, now);
  return { on, offAt: on ? c.deletingOffAt : null, autoOff: c.deletingAutoOff as DeletingAutoOff, by: on ? c.deletingByName : null, since: on ? c.deletingSince : null };
}

/** Whether the owner has deleting switched on right now. */
export const deletingOn = async (companyId: string, now = new Date()) => (await deletingState(companyId, now)).on;

/** Refuses a delete that is the owner's alone while the switch is off. (Whether it is the owner asking is checked first, by the caller.) */
export async function mustBeDeleting(companyId: string) {
  if (!(await deletingOn(companyId))) throw new HttpError(403, DELETING_OFF);
}

/** Turns the switch on or off. On, it remembers how it turns itself off; that choice is kept for next time. */
export async function setDeleting(companyId: string, byId: string, on: boolean, autoOff?: DeletingAutoOff, now = new Date()) {
  const [c] = await db.select(columns).from(companies).where(eq(companies.id, companyId));
  const how = autoOff ?? (c.deletingAutoOff as DeletingAutoOff);
  if (!on) {
    await db.update(companies).set({ deletingOn: false, deletingOffAt: null, deletingAutoOff: how }).where(eq(companies.id, companyId));
    return deletingState(companyId, now);
  }
  const tz = c.tz ?? "America/Chicago";
  const offAt = how === "hour" ? new Date(now.getTime() + HOUR) : how === "midnight" ? zonedTime(addDaysYmd(localParts(now, tz).date, 1), "00:00", tz) : null;
  const [who] = await db.select({ first: employees.firstName, last: employees.lastName }).from(employees).where(eq(employees.id, byId));
  await db.update(companies).set({ deletingOn: true, deletingOffAt: offAt, deletingAutoOff: how, deletingByName: who ? `${who.first} ${who.last}` : null, deletingSince: now }).where(eq(companies.id, companyId));
  return deletingState(companyId, now);
}
