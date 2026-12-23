import type { FastifyPluginAsync, FastifyRequest } from "fastify";
import { and, desc, eq, gte, inArray, lte, ne, notInArray } from "drizzle-orm";
import { z } from "zod";
import { DELETED_DAY, INACTIVE_STATUSES, hasRole, isInactive, payScheduleSchema, upcomingPeriods, type PayFrequency } from "@crewdesk/shared";
import { trackDefaults } from "../lib/companyDefaults";
import { db } from "../db";
import { accountingPostings, attendanceOverrides, companies, employees, extraPay, payPeriodApprovers, payPeriods, timeEntries } from "../db/schema";
import { computeAttendance, deleteDay } from "../lib/attendance";
import { authenticate, requireOwner, requireRole, roleIn, requireDeleting, mayDelete } from "../lib/auth";
import { BinEntry, binDay } from "../lib/recycleBin";
import { HttpError, notFound, parse } from "../lib/errors";
import { notify, staffWithRole } from "../lib/notify";
import { buildPayrollLines, linesForPayPeriod } from "../lib/payroll";
import { localParts } from "../lib/tz";
import { accountingConfig, autoPost, postPayPeriod } from "../lib/accounting";

/** Which area of the Permissions page controls access here. */
const AREA = "payroll" as const;

async function approverIds(companyId: string) {
  const rows = await db.select({ id: payPeriodApprovers.employeeId }).from(payPeriodApprovers).where(eq(payPeriodApprovers.companyId, companyId));
  return rows.map((r) => r.id);
}

/** Admins see pay periods; approvers see the ones they're asked to approve. */
async function canSeePeriods(req: FastifyRequest) {
  return hasRole(roleIn(req, AREA), "admin") || (await approverIds(req.user.companyId)).includes(req.user.sub);
}

async function schedule(companyId: string) {
  const [c] = await db.select().from(companies).where(eq(companies.id, companyId));
  const approvers = await approverIds(companyId);
  const today = localParts(new Date(), c.timezone).date;
  const s = c.payFrequency ? { frequency: c.payFrequency as PayFrequency, anchorDate: c.payPeriodAnchor, paydayOffsetDays: c.paydayOffsetDays } : null;
  return {
    frequency: c.payFrequency as PayFrequency | null,
    anchorDate: c.payPeriodAnchor,
    paydayOffsetDays: c.paydayOffsetDays,
    approverIds: approvers,
    /** Who can be picked: active owners and admins. */
    approverChoices: await db
      .select({ id: employees.id, firstName: employees.firstName, lastName: employees.lastName, role: employees.role })
      .from(employees)
      .where(and(eq(employees.companyId, companyId), inArray(employees.role, ["owner", "admin"]), notInArray(employees.status, INACTIVE_STATUSES)))
      .orderBy(employees.firstName, employees.lastName),
    timezone: c.timezone,
    upcoming: s ? upcomingPeriods(today, s, 4) : [],
  };
}

const routes: FastifyPluginAsync = async (app) => {
  app.addHook("preHandler", authenticate);

  app.get("/schedule", { preHandler: requireRole("admin", AREA) }, async (req) => schedule(req.user.companyId));

  /** The owner sets how often people are paid, when payday is, and who approves each period. */
  app.put("/schedule", { preHandler: requireRole("owner", AREA) }, async (req) => trackDefaults(req.user, "Payroll", ["paySchedule"], async () => {
    const body = parse(payScheduleSchema, req.body);
    const ids = [...new Set(body.approverIds)];
    const valid = ids.length
      ? await db.select({ id: employees.id, status: employees.status, role: employees.role }).from(employees).where(and(eq(employees.companyId, req.user.companyId), inArray(employees.id, ids)))
      : [];
    if (valid.length !== ids.length) notFound("Employee");
    if (valid.some((v) => isInactive(v.status))) throw new HttpError(400, "Inactive or terminated people can't approve pay periods");
    if (valid.some((v) => v.role !== "owner" && v.role !== "admin")) throw new HttpError(400, "Only owners and admins can approve payroll");
    await db.transaction(async (tx) => {
      await tx
        .update(companies)
        .set({ payFrequency: body.frequency, payPeriodAnchor: body.frequency === "weekly" || body.frequency === "biweekly" ? body.anchorDate ?? null : null, paydayOffsetDays: body.paydayOffsetDays })
        .where(eq(companies.id, req.user.companyId));
      await tx.delete(payPeriodApprovers).where(eq(payPeriodApprovers.companyId, req.user.companyId));
      if (ids.length) await tx.insert(payPeriodApprovers).values(ids.map((employeeId) => ({ companyId: req.user.companyId, employeeId })));
    });
    return schedule(req.user.companyId);
  }));

  /** For the sidebar: is this person an approver, and how many periods are waiting. */
  app.get("/me", async (req) => {
    const isApprover = (await approverIds(req.user.companyId)).includes(req.user.sub);
    if (!isApprover && !hasRole(roleIn(req, AREA), "owner")) return { isApprover: false, pending: 0 };
    const waiting = await db.select({ id: payPeriods.id }).from(payPeriods).where(and(eq(payPeriods.companyId, req.user.companyId), eq(payPeriods.status, "pending")));
    return { isApprover, pending: waiting.length };
  });

  /** Recent pay periods (newest first), and whether this person can approve them. */
  app.get("/", async (req) => {
    if (!(await canSeePeriods(req))) throw new HttpError(403, "You don't approve pay periods");
    const rows = await db
      .select({ period: payPeriods, approver: { firstName: employees.firstName, lastName: employees.lastName } })
      .from(payPeriods)
      .leftJoin(employees, eq(employees.id, payPeriods.approvedById))
      .where(and(eq(payPeriods.companyId, req.user.companyId), ne(payPeriods.status, "removed")))
      .orderBy(desc(payPeriods.periodStart))
      .limit(26);
    const isApprover = (await approverIds(req.user.companyId)).includes(req.user.sub);
    const [c] = await db.select({ frequency: companies.payFrequency, anchorDate: companies.payPeriodAnchor, paydayOffsetDays: companies.paydayOffsetDays }).from(companies).where(eq(companies.id, req.user.companyId));
    return {
      canApprove: isApprover || hasRole(roleIn(req, AREA), "owner"),
      /** Only the owner deletes a pay period entered by mistake (see POST /:id/delete). */
      canDelete: await mayDelete(req),
      /** For the calendar that shades each pay period. */
      schedule: { frequency: c.frequency as PayFrequency | null, anchorDate: c.anchorDate, paydayOffsetDays: c.paydayOffsetDays },
      // The saved figures stay out of the list (the period's own page shows them).
      periods: rows.map(({ period: { approvedLines, ...period }, approver }) => ({
        ...period,
        locked: !!approvedLines,
        approvedBy: approver?.firstName ? `${approver.firstName} ${approver.lastName}` : null,
      })),
    };
  });

  /** One period with everyone's hours and estimated pay, for the approval page. */
  app.get<{ Params: { id: string } }>("/:id", async (req) => {
    if (!(await canSeePeriods(req))) throw new HttpError(403, "You don't approve pay periods");
    const [row] = await db
      .select({ period: payPeriods, approver: { firstName: employees.firstName, lastName: employees.lastName } })
      .from(payPeriods)
      .leftJoin(employees, eq(employees.id, payPeriods.approvedById))
      .where(and(eq(payPeriods.id, req.params.id), eq(payPeriods.companyId, req.user.companyId)));
    if (!row || row.period.status === "removed") notFound("Pay period");
    const lines = await linesForPayPeriod(db, req.user.companyId, row.period);
    const isApprover = (await approverIds(req.user.companyId)).includes(req.user.sub);
    const { approvedLines, ...periodInfo } = row.period;
    return {
      ...periodInfo,
      canDelete: await mayDelete(req),
      /** Approved periods show the figures saved at approval. */
      locked: row.period.status === "approved" && !!approvedLines,
      approvedBy: row.approver?.firstName ? `${row.approver.firstName} ${row.approver.lastName}` : null,
      canApprove: isApprover || hasRole(roleIn(req, AREA), "owner"),
      lines: lines.filter((l) => l.totalHours > 0 || l.ptoHours > 0 || l.holidayHours > 0 || l.holidayNotes.length > 0 || l.payType === "salary" || (l.extraPay ?? []).length > 0),
    };
  });

  /** An approver (or the owner) signs off on the period's hours; admins are told. */
  app.post<{ Params: { id: string } }>("/:id/approve", async (req) => {
    const { note } = parse(z.object({ note: z.string().trim().max(1000).optional() }), req.body ?? {});
    const isApprover = (await approverIds(req.user.companyId)).includes(req.user.sub);
    if (!isApprover && !hasRole(roleIn(req, AREA), "owner")) throw new HttpError(403, "You aren't an approver for pay periods");
    const [period] = await db.select().from(payPeriods).where(and(eq(payPeriods.id, req.params.id), eq(payPeriods.companyId, req.user.companyId)));
    if (!period || period.status === "removed") notFound("Pay period");
    if (period.status === "approved") throw new HttpError(409, "This pay period is already approved");
    // Save the figures as approved, so a later raise or rate correction can't change them.
    const approvedLines = await buildPayrollLines(db, req.user.companyId, { periodStart: period.periodStart, periodEnd: period.periodEnd });
    const [updated] = await db
      .update(payPeriods)
      .set({ status: "approved", approvedById: req.user.sub, approvedAt: new Date(), approvalNote: note || null, approvedLines })
      .where(and(eq(payPeriods.id, period.id), eq(payPeriods.status, "pending")))
      .returning();
    if (!updated) throw new HttpError(409, "This pay period is already approved");
    const [me] = await db.select({ f: employees.firstName, l: employees.lastName }).from(employees).where(eq(employees.id, req.user.sub));
    notify(req.user.companyId, (await staffWithRole(req.user.companyId, "admin", AREA)).filter((id) => id !== req.user.sub), {
      kind: "payroll.approved",
      title: `Pay period ${period.periodStart} – ${period.periodEnd} approved`,
      body: `${me.f} ${me.l} approved it${note ? `: "${note}"` : ""}. Payday is ${period.payday}.`,
      link: { screen: "pay-period", id: period.id },
    });
    // Send it to Bigcapital if the company asked for that.
    const acct = await accountingConfig(req.user.companyId);
    if (acct.settings.enabled && acct.settings.autoPostPayroll && acct.hasKey) autoPost(() => postPayPeriod(req.user.companyId, period.id, req.user.sub));
    const { approvedLines: _saved, ...result } = updated;
    return { ...result, locked: true };
  });

  /** Admins can reopen an approved period (e.g. hours were corrected) so it's approved again. */
  app.post<{ Params: { id: string } }>("/:id/reopen", { preHandler: requireRole("admin", AREA) }, async (req) => {
    const [updated] = await db
      .update(payPeriods)
      .set({ status: "pending", approvedById: null, approvedAt: null, approvalNote: null, approvedLines: null })
      .where(and(eq(payPeriods.id, req.params.id), eq(payPeriods.companyId, req.user.companyId), ne(payPeriods.status, "removed")))
      .returning();
    if (!updated) notFound("Pay period");
    notify(req.user.companyId, (await approverIds(req.user.companyId)).filter((id) => id !== req.user.sub), {
      kind: "payroll.reopened",
      title: `Pay period ${updated.periodStart} – ${updated.periodEnd} needs approval again`,
      body: "It was reopened, e.g. because hours were corrected.",
      link: { screen: "pay-period", id: updated.id },
    });
    return updated;
  });

  /* ── Deleting a pay period entered by mistake (left over from testing, say). The owner only; to the recycle bin. ── */

  /** A pay period that can still be deleted: there, and not approved. */
  const deletable = async (companyId: string, id: string) => {
    const [period] = await db.select().from(payPeriods).where(and(eq(payPeriods.id, id), eq(payPeriods.companyId, companyId)));
    if (!period || period.status === "removed") notFound("Pay period");
    if (period.status === "approved") throw new HttpError(409, "This pay period is approved. Reopen it first, then delete it");
    const [sent] = await db.select({ id: accountingPostings.id }).from(accountingPostings)
      .where(and(eq(accountingPostings.companyId, companyId), eq(accountingPostings.kind, "payroll"), eq(accountingPostings.sourceId, id), eq(accountingPostings.status, "posted")));
    if (sent) throw new HttpError(409, "This pay period's payroll was sent to the books. Take it out of the books first, then delete it here");
    return period;
  };
  /** The hours and extra pay inside a period, person by person: what "delete the hours too" would take. */
  const contentsOf = async (companyId: string, period: { periodStart: string; periodEnd: string }) => {
    const attendance = await computeAttendance(companyId, period.periodStart, period.periodEnd, null);
    const hoursOf = (p: { clockIn: string; clockOut: string | null }) => (p.clockOut ? (Date.parse(p.clockOut) - Date.parse(p.clockIn)) / 3_600_000 : 0);
    const punches = attendance.people.map((who) => {
      const days = who.days.filter((d) => d.punches.length);
      const all = days.flatMap((d) => d.punches);
      return { employeeId: who.employee.id, name: `${who.employee.firstName} ${who.employee.lastName}`, days: days.map((d) => ({ date: d.date, scheduled: d.shifts.length > 0, punchIds: d.punches.map((p) => p.id) })), punches: all.length, hours: Math.round(all.reduce((s, p) => s + hoursOf(p), 0) * 100) / 100 };
    }).filter((p) => p.punches > 0);
    const extras = await db.select({ id: extraPay.id, employeeId: extraPay.employeeId, amountCents: extraPay.amountCents, first: employees.firstName, last: employees.lastName })
      .from(extraPay).innerJoin(employees, eq(employees.id, extraPay.employeeId))
      .where(and(eq(extraPay.companyId, companyId), gte(extraPay.date, period.periodStart), lte(extraPay.date, period.periodEnd)));
    return { punches, extras };
  };

  /** What deleting this pay period would take with it, for the owner to read before deciding. */
  app.get<{ Params: { id: string } }>("/:id/contents", { preHandler: requireOwner }, async (req) => {
    const period = await deletable(req.user.companyId, req.params.id);
    const { punches, extras } = await contentsOf(req.user.companyId, period);
    const byPerson = new Map<string, { name: string; entries: number; cents: number }>();
    for (const x of extras) { const p = byPerson.get(x.employeeId) ?? { name: `${x.first} ${x.last}`, entries: 0, cents: 0 }; p.entries++; p.cents += x.amountCents; byPerson.set(x.employeeId, p); }
    return {
      periodStart: period.periodStart, periodEnd: period.periodEnd,
      hours: punches.map(({ name, punches: count, hours, days }) => ({ name, punches: count, hours, days: days.length })),
      extraPay: [...byPerson.values()],
    };
  });

  /**
   * Deletes a pay period: it leaves every list, count and report, and the daily check doesn't record it again (its
   * dates are kept, hidden, for that). With `hours`, the clock punches and extra pay dated in it are deleted too, for
   * everyone: a scheduled day whose punches go is marked deleted in attendance, so it doesn't read as a no-show.
   * Approved time off and holidays are left alone. An approved period is reopened first. It all goes to the recycle
   * bin as one entry: putting that back returns the pay period, waiting for approval, and the hours with it.
   */
  app.post<{ Params: { id: string } }>("/:id/delete", { preHandler: requireDeleting }, async (req) => {
    const { hours } = parse(z.object({ hours: z.boolean() }), req.body);
    const { companyId, sub } = req.user;
    const period = await deletable(companyId, req.params.id);
    const inside = hours ? await contentsOf(companyId, period) : { punches: [], extras: [] };
    let punches = 0;
    await db.transaction(async (tx) => {
      const bin = new BinEntry(tx, { companyId, kind: "pay_period", byId: sub, label: `Pay period ${binDay(period.periodStart)} to ${binDay(period.periodEnd)}` });
      for (const who of inside.punches) {
        for (const day of who.days) {
          punches += day.punchIds.length;
          await deleteDay(tx, bin, { companyId, employeeId: who.employeeId, date: day.date, punchIds: day.punchIds, scheduled: day.scheduled, note: "Deleted with its pay period", byId: sub });
        }
      }
      await bin.take("extra_pay", inside.extras.map((x) => x.id));
      bin.changed("pay_periods", period.id, { status: "pending", removed_by_id: null, removed_at: null });
      await tx.update(payPeriods).set({ status: "removed", removedById: sub, removedAt: new Date(), approvedById: null, approvedAt: null, approvalNote: null, approvedLines: null }).where(eq(payPeriods.id, period.id));
      const count = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;
      bin.describe(!hours ? "The pay period only: its hours were kept"
        : punches || inside.extras.length ? `With ${[punches ? count(punches, "clock punch", "clock punches") : null, inside.extras.length ? count(inside.extras.length, "extra pay entry", "extra pay entries") : null].filter(Boolean).join(" and ")}`
        : "Nothing was dated in it");
      await bin.save();
    });
    return { deleted: true, punches, extraPay: inside.extras.length };
  });
};

export default routes;
