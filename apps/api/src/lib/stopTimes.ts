import { and, eq, gte, inArray, isNotNull, lte } from "drizzle-orm";
import { stopShares } from "@crewdesk/shared";
import { db } from "../db";
import { visitAssignees, visits } from "../db/schema";
import { sizeEstimates } from "./waitlist";

/**
 * The time each stop counts for in budgeted hours (visits.timedMinutes). Usually Arrived to Completed, but a crew
 * that pulls up to two neighbors' yards and taps Arrived on both would otherwise count the first yard's time in the
 * second's too. Stops of the same crew or people that were on site at overlapping times (one tech or two alike) are
 * worked out together: each is timed from the later of its Arrived and the previous Completed, and stops Completed
 * within two minutes of each other share that time by lawn size (see stopShares).
 *
 * Run after a stop is Completed or reopened, for the stops around its Arrived-to-Completed time.
 */
export async function retimeStops(companyId: string, around: { startedAt: Date; completedAt: Date }) {
  const DAY = 86_400_000;
  const rows = await db.select({ id: visits.id, propertyId: visits.propertyId, crewId: visits.crewId, finishedById: visits.finishedById, startedAt: visits.startedAt, completedAt: visits.completedAt, timedMinutes: visits.timedMinutes, resumedAt: visits.resumedAt, workedBeforeMinutes: visits.workedBeforeMinutes })
    .from(visits)
    .where(and(eq(visits.companyId, companyId), eq(visits.status, "completed"), isNotNull(visits.startedAt), isNotNull(visits.completedAt),
      gte(visits.completedAt, new Date(around.startedAt.getTime() - DAY)), lte(visits.startedAt, new Date(around.completedAt.getTime() + DAY))));
  if (!rows.length) return;
  const people = await db.select().from(visitAssignees).where(inArray(visitAssignees.visitId, rows.map((r) => r.id)));
  // Who did each stop: its crew, its people, and whoever tapped Completed.
  const who = rows.map((r) => new Set([
    ...(r.crewId ? [`crew:${r.crewId}`] : []), ...(r.finishedById ? [`emp:${r.finishedById}`] : []),
    ...people.filter((p) => p.visitId === r.id).map((p) => `emp:${p.employeeId}`),
  ]));
  // A job stopped for now and started again: its last stretch is what sits beside other stops; the stretches before
  // (workedBeforeMinutes) are added to its share.
  const span = rows.map((r) => ({ start: (r.resumedAt ?? r.startedAt!).getTime(), end: r.completedAt!.getTime() }));
  // Groups: stops on site at overlapping times that share a crew or a person (and any stop overlapping those).
  const parent = rows.map((_, i) => i);
  const root = (i: number): number => (parent[i] === i ? i : (parent[i] = root(parent[i])));
  for (let i = 0; i < rows.length; i++) {
    for (let j = i + 1; j < rows.length; j++) {
      if (!(span[i].start < span[j].end && span[j].start < span[i].end)) continue;
      if ([...who[i]].some((k) => who[j].has(k))) parent[root(i)] = root(j);
    }
  }
  // Only the groups around this stop's time are worked out again.
  const from = around.startedAt.getTime(), to = around.completedAt.getTime();
  const touched = new Set(rows.map((_, i) => i).filter((i) => span[i].start <= to && span[i].end >= from).map(root));
  const members = rows.map((_, i) => i).filter((i) => touched.has(root(i)));
  if (!members.length) return;
  const sized = await sizeEstimates(members.map((i) => rows[i]));
  const groups = new Map<number, number[]>();
  for (const i of members) groups.set(root(i), [...(groups.get(root(i)) ?? []), i]);
  for (const g of groups.values()) {
    // Lawn-size estimates to share by; the lawns' square feet when any stop has no estimate.
    const est = g.map((i) => sized.get(rows[i].id)?.size ?? null);
    const sq = g.map((i) => sized.get(rows[i].id)?.sqFt ?? null);
    const weights = est.every((x) => x != null && x > 0) ? est : sq;
    const shares = stopShares(g.map((i, k) => ({ id: rows[i].id, ...span[i], weight: weights[k] })));
    for (const i of g) {
      const m = shares.get(rows[i].id)! + (rows[i].workedBeforeMinutes ?? 0);
      if (rows[i].timedMinutes !== m) await db.update(visits).set({ timedMinutes: m }).where(eq(visits.id, rows[i].id));
    }
  }
}
