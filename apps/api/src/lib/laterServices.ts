import { and, eq, notInArray, sql } from "drizzle-orm";
import { db } from "../db";
import { visitSeries, visits } from "../db/schema";
import type { Tx } from "./crm";

/**
 * "Also move their later services": a work order is moved to another day, and the services that follow it at the
 * same property are pushed by as many days, so the spacing between them stays.
 *
 * What follows it: in a recurring series, its later work orders (the ones still to be made move too); on a package,
 * the property's later rounds. A later one that's on the schedule changes its date; one still on the waiting list
 * keeps waiting, with its window (eligible from, due by) moved. Only work orders that haven't started are touched.
 */
export interface Moved {
  id: string; seriesId: string | null; propertyPackageId: string | null;
  /** Where it was before the move: its date, else the start (or end) of its window. Later ones are those after this. */
  ref: string | null;
  /** How many days it moved (later is positive). */
  days: number;
}

const plus = (d: string, n: number) => new Date(Date.parse(`${d}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);
export const dayDiff = (a: string, b: string) => Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / 86_400_000);

/**
 * How far a work order moves when it's put on `date`: from the day it was on; or, for one that was waiting, the days
 * past the end of its window (none when it's done inside its window).
 */
export function movedBy(v: { date: string | null; dueBy: string | null }, date: string): number {
  if (v.date) return dayDiff(v.date, date);
  return v.dueBy && date > v.dueBy ? dayDiff(v.dueBy, date) : 0;
}

/**
 * Moves the later services of each of these. `exclude`: work orders being moved by hand in the same change (they
 * aren't moved twice). Says which later ones moved, and which of those were on the schedule (they leave their route).
 */
export async function moveLaterServices(tx: Tx, companyId: string, moves: Moved[], exclude: string[] = []) {
  const skip = [...new Set([...exclude, ...moves.map((m) => m.id)])];
  const moved: string[] = [], dated: string[] = [];
  // One push per series and per package: the earliest of the ones moved decides.
  const first = new Map<string, Moved>();
  for (const m of [...moves].filter((x) => x.days !== 0 && x.ref && (x.seriesId || x.propertyPackageId)).sort((a, b) => a.ref!.localeCompare(b.ref!))) {
    const key = m.seriesId ? `s:${m.seriesId}` : `p:${m.propertyPackageId}`;
    if (!first.has(key)) first.set(key, m);
  }
  for (const m of first.values()) {
    const scope = m.seriesId ? eq(visits.seriesId, m.seriesId) : eq(visits.propertyPackageId, m.propertyPackageId!);
    const later = await tx.select({ id: visits.id, date: visits.date, endDate: visits.endDate, releaseOn: visits.releaseOn, dueBy: visits.dueBy }).from(visits).where(and(
      eq(visits.companyId, companyId), scope, eq(visits.status, "open"), skip.length ? notInArray(visits.id, skip) : undefined,
      sql`coalesce(${visits.date}, ${visits.releaseOn}, ${visits.dueBy}) > ${m.ref}`,
    ));
    for (const v of later) {
      await tx.update(visits).set({
        ...(v.date ? { date: plus(v.date, m.days), endDate: v.endDate ? plus(v.endDate, m.days) : null } : {}),
        // Waiting: its window moves. On the schedule: the window it was given stays behind it (it's dated now).
        ...(!v.date && v.releaseOn ? { releaseOn: plus(v.releaseOn, m.days) } : {}),
        ...(!v.date && v.dueBy ? { dueBy: plus(v.dueBy, m.days) } : {}),
        updatedAt: new Date(),
      }).where(eq(visits.id, v.id));
      moved.push(v.id);
      if (v.date) dated.push(v.id);
    }
    // The ones the series hasn't made yet follow.
    if (m.seriesId) await tx.update(visitSeries).set({ shiftDays: sql`${visitSeries.shiftDays} + ${m.days}` }).where(and(eq(visitSeries.id, m.seriesId), eq(visitSeries.companyId, companyId)));
  }
  return { moved, dated };
}

/** How many open services follow a work order (for "also move its later services (3)"). */
export async function laterCount(companyId: string, v: { id: string; seriesId: string | null; propertyPackageId: string | null; date: string | null; releaseOn: string | null; dueBy: string | null }): Promise<number> {
  const ref = v.date ?? v.releaseOn ?? v.dueBy;
  if (!ref || (!v.seriesId && !v.propertyPackageId)) return 0;
  const [r] = await db.select({ n: sql<number>`count(*)::int` }).from(visits).where(and(
    eq(visits.companyId, companyId), v.seriesId ? eq(visits.seriesId, v.seriesId) : eq(visits.propertyPackageId, v.propertyPackageId!), eq(visits.status, "open"),
    sql`${visits.id} <> ${v.id}`, sql`coalesce(${visits.date}, ${visits.releaseOn}, ${visits.dueBy}) > ${ref}`,
  ));
  return r?.n ?? 0;
}
