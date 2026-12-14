import { and, asc, desc, eq, gte, inArray, lt, lte, sql } from "drizzle-orm";
import { customerName, formatAddress, oddTimes, visitStopped, visitWorkedMinutes, type CloseoutCounts } from "@crewdesk/shared";
import { db } from "../db";
import { companies, crews, customers, dayCloseouts, employees, properties, visits } from "../db/schema";
import { HttpError } from "./errors";
import { billableValueSql, hasBillableSql } from "./levelBilling";
import { companyToday } from "./payRates";
import { localParts } from "./tz";

/**
 * Close Out Day: everything that was on the schedule for a day, sorted into what's still not done, what was
 * finished (with its times, flagged when they look wrong, and whether it's been invoiced) and what was skipped.
 * The office moves or finishes what's left, corrects times, invoices the day, then closes it. Closing keeps who
 * closed it, when, and the day's numbers as they stood.
 */

const plus = (d: string, n: number) => new Date(Date.parse(`${d}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);

export async function closeoutDay(companyId: string, date: string) {
  const [co] = await db.select({ tz: companies.timezone }).from(companies).where(eq(companies.id, companyId));
  const tz = co?.tz ?? "America/Chicago";
  const today = await companyToday(companyId);
  const liveInvoice = sql<boolean>`exists (select 1 from invoices i where i.id = ${visits.invoiceId} and i.status <> 'void')`;
  const rows = await db.select({
    v: visits, c: customers, p: properties, crew: crews.name, crewColor: crews.color,
    invoiced: liveInvoice, billable: sql<boolean>`${hasBillableSql}`, billableCents: sql<number>`${billableValueSql}::int`,
    finishedFirst: employees.firstName, finishedLast: employees.lastName,
  }).from(visits)
    .innerJoin(customers, eq(customers.id, visits.customerId)).leftJoin(properties, eq(properties.id, visits.propertyId))
    .leftJoin(crews, eq(crews.id, visits.crewId)).leftJoin(employees, eq(employees.id, visits.finishedById))
    .where(and(eq(visits.companyId, companyId), eq(visits.date, date), inArray(visits.status, ["open", "on_site", "completed", "skipped"])))
    .orderBy(asc(crews.name), sql`${visits.startedAt} nulls last`, asc(visits.number));
  const base = (r: (typeof rows)[number]) => ({
    id: r.v.id, number: r.v.number, title: r.v.title, kind: r.v.kind, status: r.v.status,
    customer: { id: r.c.id, name: customerName(r.c) }, address: r.p ? formatAddress(r.p) : r.v.location ?? "", propertyId: r.v.propertyId,
    crew: r.crew ?? null, crewColor: r.crewColor ?? null, totalCents: r.v.totalCents ?? 0,
  });
  const notDone = rows.filter((r) => r.v.status === "open" || r.v.status === "on_site").map((r) => ({ ...base(r), startedAt: r.v.startedAt, stopped: visitStopped(r.v), pauseReason: r.v.pauseReason }));
  const completed = rows.filter((r) => r.v.status === "completed").map((r) => {
    const budgetedMinutes = r.v.budgetedHours != null ? r.v.budgetedHours * 60 : null;
    // Time worked, leaving out any time it stood stopped ("Stop for now") before it was started again.
    const worked = r.v.startedAt && r.v.completedAt ? visitWorkedMinutes(r.v) : null;
    const minutes = worked != null ? Math.round(worked) : null;
    return {
      ...base(r), startedAt: r.v.startedAt, completedAt: r.v.completedAt, minutes, budgetedMinutes: budgetedMinutes != null ? Math.round(budgetedMinutes) : null,
      finishedBy: r.finishedFirst ? `${r.finishedFirst} ${r.finishedLast ?? ""}`.trim() : null,
      timesEdited: !!r.v.timesEditedAt,
      odd: oddTimes({ startedAt: r.v.startedAt, completedAt: r.v.completedAt, budgetedMinutes, date, finishedOn: r.v.completedAt ? localParts(r.v.completedAt, tz).date : null, workedMinutes: worked, stoppedOnce: !!r.v.resumedAt }),
      /** Has something to invoice itself, and whether it's on an invoice yet. */
      billable: r.billable && r.billableCents > 0, billableCents: r.billableCents, invoiced: r.invoiced, invoiceId: r.invoiced ? r.v.invoiceId : null,
    };
  });
  const skipped = rows.filter((r) => r.v.status === "skipped").map((r) => ({ ...base(r), reason: r.v.skipReason, skippedAt: r.v.skippedAt }));
  const toInvoice = completed.filter((c) => c.billable && !c.invoiced);
  const counts: CloseoutCounts = {
    scheduled: rows.length, completed: completed.length, skipped: skipped.length, notDone: notDone.length, callbacks: rows.filter((r) => r.v.kind === "callback").length,
    completedCents: completed.reduce((s, c) => s + c.totalCents, 0), toInvoice: toInvoice.length, toInvoiceCents: toInvoice.reduce((s, c) => s + c.billableCents, 0),
    oddTimes: completed.filter((c) => c.odd).length,
  };
  const [closed] = await db.select({ x: dayCloseouts, first: employees.firstName, last: employees.lastName }).from(dayCloseouts)
    .leftJoin(employees, eq(employees.id, dayCloseouts.closedById)).where(and(eq(dayCloseouts.companyId, companyId), eq(dayCloseouts.date, date)));
  return {
    date, today, future: date > today,
    closed: closed ? { at: closed.x.closedAt, by: closed.first ? `${closed.first} ${closed.last ?? ""}`.trim() : null, note: closed.x.note, summary: closed.x.summary } : null,
    counts, notDone, completed, skipped, toInvoiceIds: toInvoice.map((c) => c.id),
  };
}

/** Closes a day: nothing on it can be left not done. Says the day's numbers back. */
export async function closeDay(companyId: string, date: string, by: string, note: string | null) {
  const d = await closeoutDay(companyId, date);
  if (d.future) throw new HttpError(400, "That day hasn't come yet");
  if (d.closed) throw new HttpError(400, `${date} is already closed`);
  if (d.counts.notDone) throw new HttpError(400, `${d.counts.notDone} work order${d.counts.notDone === 1 ? " is" : "s are"} still not done. Finish, skip or move ${d.counts.notDone === 1 ? "it" : "them"} first`);
  await db.insert(dayCloseouts).values({ companyId, date, closedById: by, note, summary: d.counts }).onConflictDoNothing();
  return closeoutDay(companyId, date);
}

/** Opens a closed day again (something was missed). */
export async function reopenDay(companyId: string, date: string) {
  const gone = await db.delete(dayCloseouts).where(and(eq(dayCloseouts.companyId, companyId), eq(dayCloseouts.date, date))).returning({ id: dayCloseouts.id });
  if (!gone.length) throw new HttpError(404, "That day isn't closed");
  return closeoutDay(companyId, date);
}

/**
 * What still needs closing out, for My Day and the page's own list: past days (the last two weeks) with work orders
 * that were never finished, skipped or moved; and, once the company has closed a day, the days since then that had
 * work on them and haven't been closed. Newest first.
 */
export async function daysToCloseOut(companyId: string, today?: string) {
  const day = today ?? (await companyToday(companyId));
  const from = plus(day, -14);
  const rows = await db.select({
    date: visits.date,
    total: sql<number>`count(*)::int`,
    notDone: sql<number>`count(*) filter (where ${visits.status} in ('open', 'on_site'))::int`,
  }).from(visits)
    .where(and(eq(visits.companyId, companyId), gte(visits.date, from), lt(visits.date, day), inArray(visits.status, ["open", "on_site", "completed", "skipped"])))
    .groupBy(visits.date).orderBy(desc(visits.date));
  const closed = await db.select({ date: dayCloseouts.date }).from(dayCloseouts).where(and(eq(dayCloseouts.companyId, companyId), gte(dayCloseouts.date, from), lte(dayCloseouts.date, day)));
  const [first] = await db.select({ date: sql<string | null>`min(${dayCloseouts.date})::text` }).from(dayCloseouts).where(eq(dayCloseouts.companyId, companyId));
  const done = new Set(closed.map((c) => c.date));
  return rows.filter((r) => r.date && !done.has(r.date) && (r.notDone > 0 || (!!first?.date && r.date > first.date)))
    .map((r) => ({ date: r.date!, workOrders: r.total, notDone: r.notDone }));
}
