import type { FastifyPluginAsync } from "fastify";
import { and, eq, inArray, notInArray } from "drizzle-orm";
import { z } from "zod";
import { DELETED_DAY, INACTIVE_STATUSES, attendanceDeleteDaySchema, attendanceOverrideSchema, attendanceRulesSchema, hasRole } from "@crewdesk/shared";
import { db } from "../db";
import { attendanceOverrides, companies, employees, timeEntries } from "../db/schema";
import { authenticate, requireRole, roleIn } from "../lib/auth";
import { HttpError, notFound, parse } from "../lib/errors";
import { attendanceRulesFor, computeAttendance } from "../lib/attendance";

/** Attendance comes from the time clock, so the Time clock area controls access. */
const AREA = "time" as const;
const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);

const routes: FastifyPluginAsync = async (app) => {
  app.addHook("preHandler", authenticate);

  app.get("/rules", async (req) => attendanceRulesFor(req.user.companyId));

  /** Owners and admins set the grace periods, alerts and points. */
  app.put("/rules", { preHandler: requireRole("admin", AREA) }, async (req) => {
    const rules = parse(attendanceRulesSchema, req.body);
    rules.thresholds.sort((a, b) => a.points - b.points);
    await db.update(companies).set({ attendanceRules: rules }).where(eq(companies.id, req.user.companyId));
    return rules;
  });

  /** Day-by-day attendance and a summary for each person. Time clock admins: everyone (or one person); others: themselves. */
  app.get<{ Querystring: { from?: string; to?: string; employeeId?: string } }>("/", async (req) => {
    const q = parse(z.object({ from: isoDate, to: isoDate, employeeId: z.string().uuid().optional() }), req.query);
    if (q.to < q.from) throw new HttpError(400, "The end date is before the start date");
    if (Date.parse(q.to) - Date.parse(q.from) > 400 * 86_400_000) throw new HttpError(400, "Pick a range of up to about a year");
    let ids: string[] | null;
    if (!hasRole(roleIn(req, AREA), "admin")) ids = [req.user.sub];
    else if (q.employeeId) ids = [q.employeeId];
    else {
      // Everyone active (former staff only if asked for by id).
      const rows = await db.select({ id: employees.id }).from(employees).where(and(eq(employees.companyId, req.user.companyId), notInArray(employees.status, INACTIVE_STATUSES)));
      ids = rows.map((r) => r.id);
    }
    const data = await computeAttendance(req.user.companyId, q.from, q.to, ids);
    const canEdit = hasRole(roleIn(req, AREA), "admin");
    // Deleted days are for owners and admins (to restore one); everyone else just doesn't see them.
    return { ...data, people: canEdit ? data.people : data.people.map((p) => ({ ...p, deletedDays: [] })), canEdit };
  });

  /**
   * Owners and admins delete a day from attendance: a no-show that shouldn't count, a late mark, a day entered by
   * mistake. Its punches are deleted (their hours come off the timesheet) and a scheduled day is marked deleted, so it
   * shows no status and carries no points. Restoring it (PUT /override with status null) brings back what the
   * schedule shows; the punches stay deleted.
   */
  app.post("/delete-day", { preHandler: requireRole("admin", AREA) }, async (req) => {
    const body = parse(attendanceDeleteDaySchema, req.body);
    const { companyId, sub } = req.user;
    const [who] = await db.select().from(employees).where(and(eq(employees.id, body.employeeId), eq(employees.companyId, companyId)));
    if (!who) notFound("Employee");
    const day = (await computeAttendance(companyId, body.date, body.date, [body.employeeId])).people[0]?.days.find((d) => d.date === body.date);
    if (!day) throw new HttpError(404, "There's nothing on that day to delete");
    const punchIds = day.punches.map((p) => p.id);
    await db.transaction(async (tx) => {
      if (punchIds.length) await tx.delete(timeEntries).where(and(inArray(timeEntries.id, punchIds), eq(timeEntries.companyId, companyId), eq(timeEntries.employeeId, body.employeeId)));
      if (day.shifts.length) {
        const values = { companyId, employeeId: body.employeeId, date: body.date, status: DELETED_DAY, note: body.note || null, points: null, setById: sub, updatedAt: new Date() };
        await tx.insert(attendanceOverrides).values(values).onConflictDoUpdate({ target: [attendanceOverrides.employeeId, attendanceOverrides.date], set: values });
      } else {
        // Not scheduled: with its punches gone there's nothing left of the day.
        await tx.delete(attendanceOverrides).where(and(eq(attendanceOverrides.employeeId, body.employeeId), eq(attendanceOverrides.date, body.date)));
      }
    });
    return { deletedPunches: punchIds.length, restorable: day.shifts.length > 0 };
  });

  /** Owners and admins change a day on the calendar (or put it back to automatic). */
  app.put("/override", { preHandler: requireRole("admin", AREA) }, async (req) => {
    const body = parse(attendanceOverrideSchema, req.body);
    const [who] = await db.select().from(employees).where(and(eq(employees.id, body.employeeId), eq(employees.companyId, req.user.companyId)));
    if (!who) notFound("Employee");
    if (body.status === null) {
      await db.delete(attendanceOverrides).where(and(eq(attendanceOverrides.employeeId, body.employeeId), eq(attendanceOverrides.date, body.date)));
    } else {
      const values = { companyId: req.user.companyId, employeeId: body.employeeId, date: body.date, status: body.status, note: body.note || null, points: body.points ?? null, setById: req.user.sub, updatedAt: new Date() };
      await db.insert(attendanceOverrides).values(values).onConflictDoUpdate({ target: [attendanceOverrides.employeeId, attendanceOverrides.date], set: values });
    }
    const data = await computeAttendance(req.user.companyId, body.date, body.date, [body.employeeId]);
    return { day: data.people[0]?.days[0] ?? null, points: data.people[0]?.points ?? null };
  });
};

export default routes;
