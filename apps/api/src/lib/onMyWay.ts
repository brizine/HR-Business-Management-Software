import { and, asc, eq, inArray, isNull, lt, ne, or } from "drizzle-orm";
import { ON_MY_WAY_TRIGGER, VISIT_STATUS_LABELS, contactWays, customerName, formatPhone, type VisitStatus } from "@crewdesk/shared";
import { db } from "../db";
import { automationRuns, automationSteps, companies, customers, visitAssignees, visits } from "../db/schema";
import { runTriggerNow } from "./automations";
import { HttpError } from "./errors";
import { onMyWayOn } from "./systemAutomations";
import { localParts, zonedTime } from "./tz";

type Visit = typeof visits.$inferSelect;
/** The time now. Tests set it: what goes out depends on the hour, and a tap counts for its day. */
export const ON_MY_WAY_CLOCK = { now: () => new Date() };

/**
 * Whether a work order's "on the way" still counts: it was said on the day the work order is on now. One
 * moved to another day can be said again there.
 */
export const onTheWayFor = (v: Pick<Visit, "onTheWayAt" | "date">, tz: string) => !!v.onTheWayAt && !!v.date && localParts(v.onTheWayAt, tz).date === v.date;

const longDay = (ymd: string) => new Date(`${ymd}T12:00:00Z`).toLocaleDateString("en-US", { weekday: "long", month: "long", day: "numeric", timeZone: "UTC" });

/**
 * The tech (or the office) says they're on the way to a stop. It's kept on the work order, and the automations
 * that start on it (Crewdesk's own "On my way") run at once, so the customer hears now, not at the next check.
 * Other work orders at the same address on the same day with the same crew are the same stop: they're marked
 * too and the customer hears once. `told`: what happened, in words for whoever tapped it.
 */
export async function markOnTheWay(v: Visit, by: string): Promise<{ at: Date; told: string[] }> {
  const companyId = v.companyId;
  if (v.status !== "open") throw new HttpError(400, `This work order is ${(VISIT_STATUS_LABELS[v.status as VisitStatus] ?? v.status).toLowerCase()}`);
  if (!v.date) throw new HttpError(400, "This work order isn't on a day yet");
  const [co] = await db.select({ tz: companies.timezone }).from(companies).where(eq(companies.id, companyId));
  const at = ON_MY_WAY_CLOCK.now();
  const today = localParts(at, co.tz).date;
  if (v.date !== today) throw new HttpError(400, `On my way is for today's stops. This one is on ${longDay(v.date)}`);
  if (onTheWayFor(v, co.tz)) throw new HttpError(400, "On my way was already tapped for this stop");
  if (!(await onMyWayOn(companyId))) throw new HttpError(400, "On my way isn't switched on. An admin can switch it on in Resources → Automations → Sequence Automations");
  const dayStart = zonedTime(today, "00:00", co.tz);
  const notYet = or(isNull(visits.onTheWayAt), lt(visits.onTheWayAt, dayStart));
  // Two taps at once: only the first one counts.
  const [mine] = await db.update(visits).set({ onTheWayAt: at, onTheWayById: by, updatedAt: at }).where(and(eq(visits.id, v.id), eq(visits.status, "open"), notYet)).returning({ id: visits.id });
  if (!mine) throw new HttpError(400, "On my way was already tapped for this stop");
  // The same stop: other open work orders at this address today with this crew (or, with no crew, sharing someone it's given to).
  if (v.propertyId) {
    let same = await db.select({ id: visits.id }).from(visits).where(and(
      eq(visits.companyId, companyId), eq(visits.propertyId, v.propertyId), eq(visits.date, v.date), eq(visits.status, "open"), ne(visits.id, v.id), notYet,
      v.crewId ? eq(visits.crewId, v.crewId) : isNull(visits.crewId),
    ));
    if (!v.crewId && same.length) {
      const given = await db.select({ visitId: visitAssignees.visitId, employeeId: visitAssignees.employeeId }).from(visitAssignees).where(inArray(visitAssignees.visitId, [v.id, ...same.map((s) => s.id)]));
      const me = new Set(given.filter((g) => g.visitId === v.id).map((g) => g.employeeId));
      same = same.filter((s) => { const theirs = given.filter((g) => g.visitId === s.id); return (!me.size && !theirs.length) || theirs.some((g) => me.has(g.employeeId)); });
    }
    if (same.length) await db.update(visits).set({ onTheWayAt: at, onTheWayById: by, updatedAt: at }).where(inArray(visits.id, same.map((s) => s.id)));
  }
  await runTriggerNow(companyId, ON_MY_WAY_TRIGGER, at);

  // What happened, for whoever tapped it.
  const runs = await db.select().from(automationRuns).where(and(eq(automationRuns.companyId, companyId), eq(automationRuns.dedupeKey, `ontheway:${v.propertyId ?? v.id}:${at.getTime()}`)));
  const steps = runs.length ? await db.select().from(automationSteps).where(and(inArray(automationSteps.runId, runs.map((r) => r.id)), eq(automationSteps.kind, "action"))).orderBy(asc(automationSteps.idx)) : [];
  const told: string[] = [];
  for (const r of runs) {
    if (r.status === "skipped") { told.push(`Nothing was sent: ${(r.reason ?? "it was skipped").replace(/^[A-Z]/, (c) => c.toLowerCase())}`); continue; }
    for (const s of steps.filter((x) => x.runId === r.id)) {
      told.push(s.status === "review" ? "It's waiting for the office to approve it (Resources → Automations → Review)" : s.status === "waiting" ? "It will go out shortly" : s.detail ?? "Done");
    }
  }
  if (!told.length) told.push("Nothing was sent");
  // Someone who'd rather be phoned gets nothing: say so, with the number.
  const [cust] = await db.select().from(customers).where(eq(customers.id, v.customerId));
  const ways = cust ? contactWays(cust) : null;
  if (cust && ways?.call && !ways.text && !ways.email && (cust.phone || cust.altPhone)) told.push(`Call ahead: ${customerName(cust)} at ${formatPhone((cust.phone || cust.altPhone)!)}`);
  return { at, told: [...new Set(told)] };
}
