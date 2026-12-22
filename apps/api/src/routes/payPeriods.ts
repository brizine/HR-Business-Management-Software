import type { FastifyPluginAsync, FastifyRequest } from "fastify";
import { and, desc, eq, inArray, ne, notInArray } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import { z } from "zod";
import { INACTIVE_STATUSES, hasRole, isInactive, payScheduleSchema, upcomingPeriods, type PayFrequency } from "@crewdesk/shared";
import { trackDefaults } from "../lib/companyDefaults";
import { db } from "../db";
import { companies, employees, payPeriodApprovers, payPeriods } from "../db/schema";
import { authenticate, requireRole, roleIn } from "../lib/auth";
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
    // Periods taken off the list (left over from testing, say), for putting back.
    const remover = alias(employees, "remover");
    const gone = await db
      .select({ id: payPeriods.id, periodStart: payPeriods.periodStart, periodEnd: payPeriods.periodEnd, payday: payPeriods.payday, removedAt: payPeriods.removedAt, first: remover.firstName, last: remover.lastName })
      .from(payPeriods)
      .leftJoin(remover, eq(remover.id, payPeriods.removedById))
      .where(and(eq(payPeriods.companyId, req.user.companyId), eq(payPeriods.status, "removed")))
      .orderBy(desc(payPeriods.periodStart))
      .limit(52);
    const isApprover = (await approverIds(req.user.companyId)).includes(req.user.sub);
    const [c] = await db.select({ frequency: companies.payFrequency, anchorDate: companies.payPeriodAnchor, paydayOffsetDays: companies.paydayOffsetDays }).from(companies).where(eq(companies.id, req.user.companyId));
    return {
      canApprove: isApprover || hasRole(roleIn(req, AREA), "owner"),
      /** Payroll admins can take a pending period off the list, and put it back. */
      canRemove: hasRole(roleIn(req, AREA), "admin"),
      removed: gone.map(({ first, last, ...g }) => ({ ...g, removedBy: first ? `${first} ${last}` : null })),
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
    if (!row) notFound("Pay period");
    const lines = await linesForPayPeriod(db, req.user.companyId, row.period);
    const isApprover = (await approverIds(req.user.companyId)).includes(req.user.sub);
    const { approvedLines, ...periodInfo } = row.period;
    const [remover] = row.period.removedById ? await db.select({ first: employees.firstName, last: employees.lastName }).from(employees).where(eq(employees.id, row.period.removedById)) : [];
    return {
      ...periodInfo,
      removedBy: remover ? `${remover.first} ${remover.last}` : null,
      canRemove: hasRole(roleIn(req, AREA), "admin"),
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
    if (!period) notFound("Pay period");
    if (period.status === "approved") throw new HttpError(409, "This pay period is already approved");
    if (period.status === "removed") throw new HttpError(409, "This pay period was removed. Put it back before approving it");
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
    if (!updated) {
      const [there] = await db.select({ id: payPeriods.id }).from(payPeriods).where(and(eq(payPeriods.id, req.params.id), eq(payPeriods.companyId, req.user.companyId)));
      if (there) throw new HttpError(409, "This pay period was removed. Put it back first");
      notFound("Pay period");
    }
    notify(req.user.companyId, (await approverIds(req.user.companyId)).filter((id) => id !== req.user.sub), {
      kind: "payroll.reopened",
      title: `Pay period ${updated.periodStart} – ${updated.periodEnd} needs approval again`,
      body: "It was reopened, e.g. because hours were corrected.",
      link: { screen: "pay-period", id: updated.id },
    });
    return updated;
  });

  /**
   * Takes a pending pay period off the lists: one left over from testing, or recorded before the schedule was right.
   * Nobody's hours or time entries are touched, and it can be put back. An approved one is reopened first.
   */
  app.post<{ Params: { id: string } }>("/:id/remove", { preHandler: requireRole("admin", AREA) }, async (req) => {
    const mine = and(eq(payPeriods.id, req.params.id), eq(payPeriods.companyId, req.user.companyId));
    const [updated] = await db.update(payPeriods).set({ status: "removed", removedById: req.user.sub, removedAt: new Date() }).where(and(mine, eq(payPeriods.status, "pending"))).returning();
    if (updated) return { id: updated.id, status: updated.status };
    const [there] = await db.select({ status: payPeriods.status }).from(payPeriods).where(mine);
    if (!there) notFound("Pay period");
    if (there.status === "approved") throw new HttpError(409, "This pay period is approved. Reopen it first, then remove it");
    return { id: req.params.id, status: there.status };
  });

  /** Puts a removed pay period back, waiting for approval. */
  app.post<{ Params: { id: string } }>("/:id/restore", { preHandler: requireRole("admin", AREA) }, async (req) => {
    const [updated] = await db.update(payPeriods).set({ status: "pending", removedById: null, removedAt: null })
      .where(and(eq(payPeriods.id, req.params.id), eq(payPeriods.companyId, req.user.companyId), eq(payPeriods.status, "removed"))).returning();
    if (!updated) notFound("Removed pay period");
    return { id: updated.id, status: updated.status };
  });
};

export default routes;
