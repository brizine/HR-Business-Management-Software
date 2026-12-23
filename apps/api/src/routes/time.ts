import type { FastifyPluginAsync, FastifyRequest } from "fastify";
import { and, asc, desc, eq, gt, gte, inArray, isNull, lt, lte, or } from "drizzle-orm";
import { LUNCH_LIMIT_HOURS, clockInSchema, clockOutSchema, clockState, hasRole, locationPingsSchema, periodContaining, type PayFrequency, effectivePto, entryHours, formatDistance, locationPolicySchema, summarizeHours, timeEntryEditSchema, yearsOfService } from "@crewdesk/shared";
import { z } from "zod";
import { trackDefaults } from "../lib/companyDefaults";
import { db } from "../db";
import { companies, employees, jobSites, locationPings, ptoLedger, ptoPolicies, shifts, timeBreaks, timeEntries } from "../db/schema";
import { authenticate, requireRole, roleIn, requireDeleting } from "../lib/auth";
import { binDelete, binWhen } from "../lib/recycleBin";
import { HttpError, notFound, parse } from "../lib/errors";
import { activeSites, checkPunch, locationPolicies, type PunchCheck } from "../lib/geofence";
import { approversFor, except, notify } from "../lib/notify";
import { addDaysYmd, fmtTime, localParts, zonedTime } from "../lib/tz";
import { attendanceRulesFor } from "../lib/attendance";

/** Which area of the Permissions page controls access here. */
const AREA = "time" as const;
/** Everything beyond your own punches (everyone's timesheets, fixing punches, location trails) takes admin in Time clock. */
const timeAdmin = (req: FastifyRequest) => hasRole(roleIn(req, AREA), "admin");

const rangeQuery = z.object({
  employeeId: z.string().uuid().optional(),
  from: z.string().optional(),
  to: z.string().optional(),
});

const routes: FastifyPluginAsync = async (app) => {
  app.addHook("preHandler", authenticate);

  async function openEntry(employeeId: string) {
    const [row] = await db
      .select()
      .from(timeEntries)
      .where(and(eq(timeEntries.employeeId, employeeId), isNull(timeEntries.clockOut)));
    return row;
  }

  /** Someone's latest punches (enough to join a working day across lunches) and their open paid break. */
  async function recentPunches(employeeId: string) {
    const punches = await db.select().from(timeEntries).where(eq(timeEntries.employeeId, employeeId)).orderBy(desc(timeEntries.clockIn)).limit(8);
    const open = punches.find((p) => !p.clockOut);
    const [openBreak] = open
      ? await db.select().from(timeBreaks).where(and(eq(timeBreaks.timeEntryId, open.id), isNull(timeBreaks.endedAt))).limit(1)
      : [];
    return { punches, open: open ?? null, openBreak: openBreak ?? null, state: clockState(punches, openBreak ?? null) };
  }

  /**
   * Current punch plus the company's location rules, so the app knows whether to insist on location. `state` says
   * whether they're clocked in, on a paid break, out at lunch or clocked out, since when, and their hours today;
   * `usual` is the usual lunch and break length in minutes.
   */
  app.get("/status", async (req) => {
    const { open, openBreak, state } = await recentPunches(req.user.sub);
    const rules = await attendanceRulesFor(req.user.companyId);
    return {
      openEntry: open,
      openBreak,
      state,
      usual: { lunchMinutes: rules.lunchMinutes, breakMinutes: rules.breakMinutes },
      locationPolicy: await locationPolicies(req.user.companyId),
    };
  });

  /**
   * The company's current pay period (for "This pay period" in the phone app), with its start and
   * end as moments in the company's time zone. null when no pay schedule is set up.
   */
  app.get("/pay-period", async (req) => {
    const [c] = await db.select({ tz: companies.timezone, frequency: companies.payFrequency, anchorDate: companies.payPeriodAnchor, paydayOffsetDays: companies.paydayOffsetDays })
      .from(companies).where(eq(companies.id, req.user.companyId));
    if (!c?.frequency) return { period: null };
    const today = localParts(new Date(), c.tz).date;
    const p = periodContaining(today, { frequency: c.frequency as PayFrequency, anchorDate: c.anchorDate, paydayOffsetDays: c.paydayOffsetDays });
    return { period: { ...p, startsAt: zonedTime(p.start, "00:00", c.tz).toISOString(), endsAt: zonedTime(addDaysYmd(p.end, 1), "00:00", c.tz).toISOString() } };
  });

  app.get("/location-policy", async (req) => {
    const sites = await activeSites(req.user.companyId);
    return { ...(await locationPolicies(req.user.companyId)), activeSites: sites.length };
  });

  app.put("/location-policy", { preHandler: requireRole("admin", AREA) }, async (req) => trackDefaults(req.user, "Job Sites", ["clockLocation"], async () => {
    const body = parse(locationPolicySchema, req.body);
    await db
      .update(companies)
      .set({ clockInLocation: body.clockIn, clockOutLocation: body.clockOut })
      .where(eq(companies.id, req.user.companyId));
    return body;
  }));

  /** Tells the Time clock admins (the employee's manager, if they're one) about a punch flagged as away from every job site. */
  async function reportOffSite(req: FastifyRequest, action: "in" | "out", check: PunchCheck) {
    if (!check.flag) return;
    const [me] = await db.select().from(employees).where(eq(employees.id, req.user.sub));
    notify(req.user.companyId, except(await approversFor(req.user.companyId, req.user.sub, AREA, "admin"), req.user.sub), {
      kind: "time.off_site",
      title: `${me.firstName} ${me.lastName} clocked ${action} away from a job site`,
      body: check.distance !== null ? `${formatDistance(check.distance)} from the nearest job site. Review it on the timesheet.` : "Review it on the timesheet.",
      link: { screen: "time" },
    });
  }

  /**
   * When the attendance rules say not to allow early clock-ins: refuse clocking in more than the
   * early buffer before a published shift starting in the next 12 hours (if they're not already
   * inside a shift). People without a shift coming up can clock in as usual.
   */
  async function assertNotTooEarly(companyId: string, employeeId: string) {
    const rules = await attendanceRulesFor(companyId);
    if (rules.earlyClockInAction !== "block" || rules.earlyClockInMinutes <= 0) return;
    const now = new Date();
    const [current] = await db.select({ id: shifts.id }).from(shifts).where(and(
      eq(shifts.employeeId, employeeId), eq(shifts.status, "published"), lte(shifts.startsAt, new Date(now.getTime() + rules.earlyClockInMinutes * 60_000)), gt(shifts.endsAt, now),
    )).limit(1);
    if (current) return;
    const [next] = await db.select({ startsAt: shifts.startsAt }).from(shifts).where(and(
      eq(shifts.employeeId, employeeId), eq(shifts.status, "published"), gt(shifts.startsAt, now), lt(shifts.startsAt, new Date(now.getTime() + 12 * 3_600_000)),
    )).orderBy(asc(shifts.startsAt)).limit(1);
    if (!next) return;
    const tz = (await db.select({ tz: companies.timezone }).from(companies).where(eq(companies.id, companyId)))[0].tz;
    const opens = new Date(next.startsAt.getTime() - rules.earlyClockInMinutes * 60_000);
    throw new HttpError(400, `Your shift starts at ${fmtTime(next.startsAt, tz)}. You can clock in from ${fmtTime(opens, tz)}.`, "too_early");
  }

  app.post("/clock-in", async (req) => {
    const body = parse(clockInSchema, req.body ?? {});
    if (await openEntry(req.user.sub)) throw new HttpError(409, "Already clocked in");
    // Back from lunch: the shift has started already, so the early clock-in rule doesn't apply.
    const back = (await recentPunches(req.user.sub)).state.kind === "lunch";
    if (!back) await assertNotTooEarly(req.user.companyId, req.user.sub);
    const check = await checkPunch(req.user.companyId, (await locationPolicies(req.user.companyId)).clockIn, body, "in");
    const [row] = await db
      .insert(timeEntries)
      .values({
        companyId: req.user.companyId,
        employeeId: req.user.sub,
        clockIn: new Date(),
        clockInLat: body.lat,
        clockInLng: body.lng,
        clockInAccuracy: body.accuracy,
        clockInSiteId: check.siteId,
        clockInDistance: check.distance,
        clockInFlag: check.flag,
        note: body.note,
      })
      .returning();
    await reportOffSite(req, "in", check);
    return { ...row, siteName: check.siteName };
  });

  /**
   * Clocking out, or out to lunch (`lunch: true`: unpaid, and clocking in again is the return from it). An open paid
   * break ends with it. Clocking out while out at lunch ends the day there: the lunch punch becomes the day's last.
   */
  app.post("/clock-out", async (req) => {
    const body = parse(clockOutSchema, req.body ?? {});
    const now = new Date();
    const recent = await recentPunches(req.user.sub);
    const open = recent.open;
    if (!open && recent.state.kind === "lunch" && !body.lunch) {
      const last = recent.punches[0];
      const [row] = await db.update(timeEntries).set({ clockOutReason: null }).where(eq(timeEntries.id, last.id)).returning();
      return { ...row, siteName: null, endedAtLunch: true };
    }
    if (!open) throw new HttpError(409, recent.state.kind === "lunch" ? "Already out at lunch" : "Not clocked in");
    const check = await checkPunch(req.user.companyId, (await locationPolicies(req.user.companyId)).clockOut, body, "out");
    if (recent.openBreak) await db.update(timeBreaks).set({ endedAt: now }).where(eq(timeBreaks.id, recent.openBreak.id));
    const [row] = await db
      .update(timeEntries)
      .set({
        clockOutReason: body.lunch ? "lunch" : null,
        clockOut: now,
        clockOutLat: body.lat,
        clockOutLng: body.lng,
        clockOutAccuracy: body.accuracy,
        clockOutSiteId: check.siteId,
        clockOutDistance: check.distance,
        clockOutFlag: check.flag,
        note: body.note ?? open.note,
      })
      .where(eq(timeEntries.id, open.id))
      .returning();
    await accruePto(req.user.companyId, req.user.sub, entryHours(row));
    await reportOffSite(req, "out", check);
    return { ...row, siteName: check.siteName };
  });

  /** A paid break: kept for the record, it doesn't change the hours. Only while clocked in, one at a time. */
  app.post("/break/start", async (req) => {
    const { open, openBreak } = await recentPunches(req.user.sub);
    if (!open) throw new HttpError(409, "Clock in first");
    if (openBreak) throw new HttpError(409, "Already on a break");
    const [row] = await db.insert(timeBreaks).values({ companyId: req.user.companyId, employeeId: req.user.sub, timeEntryId: open.id, startedAt: new Date() }).returning();
    return row;
  });

  app.post("/break/end", async (req) => {
    const { openBreak } = await recentPunches(req.user.sub);
    if (!openBreak) throw new HttpError(409, "Not on a break");
    const [row] = await db.update(timeBreaks).set({ endedAt: new Date() }).where(eq(timeBreaks.id, openBreak.id)).returning();
    return row;
  });

  /**
   * The phone app's location points while clocked in. Points outside the current shift (before
   * clocking in, in the future) or within 2 minutes of the last one are skipped. Not clocked in:
   * nothing is saved.
   */
  app.post("/locations", async (req) => {
    const body = parse(locationPingsSchema, req.body);
    const open = await openEntry(req.user.sub);
    if (!open) return { recorded: 0, clockedIn: false };
    const [last] = await db.select({ at: locationPings.recordedAt }).from(locationPings)
      .where(eq(locationPings.timeEntryId, open.id)).orderBy(desc(locationPings.recordedAt)).limit(1);
    let lastAt = last?.at.getTime() ?? 0;
    const now = Date.now();
    const rows = [];
    for (const p of [...body.points].sort((a, b) => a.at.localeCompare(b.at))) {
      const at = Date.parse(p.at);
      if (at < open.clockIn.getTime() - 60_000 || at > now + 5 * 60_000 || at - lastAt < 2 * 60_000) continue;
      rows.push({ companyId: req.user.companyId, employeeId: req.user.sub, timeEntryId: open.id, lat: p.lat, lng: p.lng, accuracy: p.accuracy ?? null, recordedAt: new Date(at) });
      lastAt = at;
    }
    if (rows.length) await db.insert(locationPings).values(rows);
    return { recorded: rows.length, clockedIn: true };
  });

  /**
   * Someone's location trail for a day (in the company's time zone): their punches with where they
   * clocked in and out, and the points recorded in between. Managers (time area) or yourself.
   */
  app.get<{ Querystring: { employeeId?: string; date?: string } }>("/locations", async (req) => {
    const employeeId = req.query.employeeId ?? req.user.sub;
    const date = req.query.date;
    if (!date || !/^\d{4}-\d{2}-\d{2}$/.test(date)) throw new HttpError(400, "Pick a day");
    if (employeeId !== req.user.sub && !timeAdmin(req)) throw new HttpError(403, "You can only see your own locations");
    const [emp] = await db.select({ id: employees.id }).from(employees).where(and(eq(employees.id, employeeId), eq(employees.companyId, req.user.companyId)));
    if (!emp) notFound("Employee");
    const [c] = await db.select({ tz: companies.timezone }).from(companies).where(eq(companies.id, req.user.companyId));
    const start = zonedTime(date, "00:00", c.tz);
    const end = zonedTime(addDaysYmd(date, 1), "00:00", c.tz);
    const entries = await db.select().from(timeEntries).where(and(
      eq(timeEntries.employeeId, employeeId), lt(timeEntries.clockIn, end), or(isNull(timeEntries.clockOut), gte(timeEntries.clockOut, start)),
    )).orderBy(asc(timeEntries.clockIn));
    const points = await db.select({ lat: locationPings.lat, lng: locationPings.lng, accuracy: locationPings.accuracy, at: locationPings.recordedAt, timeEntryId: locationPings.timeEntryId })
      .from(locationPings).where(and(eq(locationPings.employeeId, employeeId), gte(locationPings.recordedAt, start), lt(locationPings.recordedAt, end)))
      .orderBy(asc(locationPings.recordedAt));
    return {
      date,
      timeZone: c.tz,
      entries: entries.map((e) => ({
        id: e.id, clockIn: e.clockIn, clockOut: e.clockOut,
        clockInLat: e.clockInLat, clockInLng: e.clockInLng, clockOutLat: e.clockOutLat, clockOutLng: e.clockOutLng,
        clockInFlag: e.clockInFlag, clockOutFlag: e.clockOutFlag,
      })),
      points,
    };
  });

  /** Adds hours-worked based accrual for every accruing policy, respecting caps. */
  async function accruePto(companyId: string, employeeId: string, hoursWorked: number) {
    const policies = await db.select().from(ptoPolicies).where(eq(ptoPolicies.companyId, companyId));
    const [emp] = await db
      .select({ startDate: employees.startDate, tz: companies.timezone })
      .from(employees)
      .innerJoin(companies, eq(companies.id, employees.companyId))
      .where(eq(employees.id, employeeId));
    const years = yearsOfService(emp?.startDate, localParts(new Date(), emp?.tz ?? "America/Chicago").date);
    for (const p of policies) {
      // The rate for their years of service (e.g. more after their 5-year anniversary).
      const rate = effectivePto(p, years).accrualRate;
      if (rate <= 0) continue;
      let hours = hoursWorked * rate;
      if (p.maxBalanceHours != null) {
        const rows = await db
          .select()
          .from(ptoLedger)
          .where(and(eq(ptoLedger.employeeId, employeeId), eq(ptoLedger.policyId, p.id)));
        const balance = rows.reduce((s, r) => s + r.hours, 0);
        hours = Math.min(hours, Math.max(0, p.maxBalanceHours - balance));
      }
      if (hours > 0) {
        await db.insert(ptoLedger).values({ companyId, employeeId, policyId: p.id, hours, reason: "accrual" });
      }
    }
  }

  /** Entries in a date range. Employees only ever see their own. */
  app.get("/entries", async (req) => {
    const q = parse(rangeQuery, req.query);
    const filters = [eq(timeEntries.companyId, req.user.companyId)];
    const employeeId = timeAdmin(req) ? q.employeeId : req.user.sub;
    if (employeeId) filters.push(eq(timeEntries.employeeId, employeeId));
    if (q.from) filters.push(gte(timeEntries.clockIn, new Date(q.from)));
    if (q.to) filters.push(lt(timeEntries.clockIn, new Date(q.to)));
    const rows = await db
      .select()
      .from(timeEntries)
      .where(and(...filters))
      .orderBy(desc(timeEntries.clockIn))
      .limit(500);
    return withBreaks(await withSiteNames(req.user.companyId, rows));
  });

  /** Adds each punch's paid breaks and how many minutes they came to. */
  async function withBreaks<T extends { id: string }>(rows: T[]) {
    const breaks = rows.length ? await db.select().from(timeBreaks).where(inArray(timeBreaks.timeEntryId, rows.map((r) => r.id))).orderBy(asc(timeBreaks.startedAt)) : [];
    const now = Date.now();
    return rows.map((r) => {
      const mine = breaks.filter((b) => b.timeEntryId === r.id);
      const minutes = Math.round(mine.reduce((m, b) => m + ((b.endedAt?.getTime() ?? now) - b.startedAt.getTime()) / 60_000, 0));
      return { ...r, breaks: mine.map((b) => ({ id: b.id, startedAt: b.startedAt, endedAt: b.endedAt })), breakMinutes: minutes };
    });
  }

  /** Adds the job site names for each punch. */
  async function withSiteNames<T extends { clockInSiteId: string | null; clockOutSiteId: string | null }>(companyId: string, rows: T[]) {
    const sites = await db.select({ id: jobSites.id, name: jobSites.name }).from(jobSites).where(eq(jobSites.companyId, companyId));
    const name = (id: string | null) => (id ? sites.find((x) => x.id === id)?.name ?? null : null);
    return rows.map((r) => ({ ...r, clockInSite: name(r.clockInSiteId), clockOutSite: name(r.clockOutSiteId) }));
  }

  /** Per-employee regular/overtime totals for a range (timesheet view). */
  app.get("/timesheets", { preHandler: requireRole("admin", AREA) }, async (req) => {
    const q = parse(rangeQuery, req.query);
    const filters = [eq(timeEntries.companyId, req.user.companyId)];
    if (q.from) filters.push(gte(timeEntries.clockIn, new Date(q.from)));
    if (q.to) filters.push(lt(timeEntries.clockIn, new Date(q.to)));
    const entries = await db
      .select()
      .from(timeEntries)
      .where(and(...filters));
    const staff = await db.select().from(employees).where(eq(employees.companyId, req.user.companyId));
    const shiftFilters = [eq(shifts.companyId, req.user.companyId), eq(shifts.status, "published")];
    if (q.from) shiftFilters.push(gte(shifts.startsAt, new Date(q.from)));
    if (q.to) shiftFilters.push(lt(shifts.startsAt, new Date(q.to)));
    const scheduled = await db.select().from(shifts).where(and(...shiftFilters));
    return staff
      .map((e) => {
        const mine = entries.filter((t) => t.employeeId === e.id);
        const myShifts = scheduled.filter((s) => s.employeeId === e.id);
        return {
          employeeId: e.id,
          name: `${e.firstName} ${e.lastName}`,
          entries: mine.length,
          unapproved: mine.filter((t) => !t.approvedAt).length,
          flagged: mine.filter((t) => t.clockInFlag || t.clockOutFlag).length,
          clockedIn: mine.some((t) => !t.clockOut),
          ...summarizeHours(mine),
          scheduledHours: Math.round(myShifts.reduce((h, s) => h + entryHours({ clockIn: s.startsAt, clockOut: s.endsAt }), 0) * 100) / 100,
        };
      })
      .filter((r) => r.entries > 0 || r.scheduledHours > 0);
  });

  /** Managers correct missed punches. Editing clears prior approval. */
  app.patch<{ Params: { id: string } }>("/entries/:id", { preHandler: requireRole("admin", AREA) }, async (req) => {
    const body = parse(timeEntryEditSchema, req.body);
    if (body.clockOut && new Date(body.clockOut) <= new Date(body.clockIn)) {
      throw new HttpError(400, "Clock-out must be after clock-in");
    }
    const [row] = await db
      .update(timeEntries)
      .set({
        clockIn: new Date(body.clockIn),
        clockOut: body.clockOut ? new Date(body.clockOut) : null,
        note: body.note,
        approvedAt: null,
        approvedById: null,
      })
      .where(and(eq(timeEntries.id, req.params.id), eq(timeEntries.companyId, req.user.companyId)))
      .returning();
    if (!row) notFound("Time entry");
    return row;
  });

  /** A manager adds a punch someone missed (e.g. forgot to clock in), from the timesheet or attendance calendar. */
  app.post("/entries", { preHandler: requireRole("admin", AREA) }, async (req) => {
    const body = parse(timeEntryEditSchema.extend({ employeeId: z.string().uuid() }), req.body);
    if (body.clockOut && new Date(body.clockOut) <= new Date(body.clockIn)) throw new HttpError(400, "Clock-out must be after clock-in");
    const [who] = await db.select({ id: employees.id }).from(employees).where(and(eq(employees.id, body.employeeId), eq(employees.companyId, req.user.companyId)));
    if (!who) notFound("Employee");
    const end = body.clockOut ? new Date(body.clockOut) : new Date(new Date(body.clockIn).getTime() + 1);
    const [clash] = await db.select({ id: timeEntries.id }).from(timeEntries).where(and(
      eq(timeEntries.employeeId, body.employeeId), lt(timeEntries.clockIn, end), or(isNull(timeEntries.clockOut), gt(timeEntries.clockOut, new Date(body.clockIn))),
    )).limit(1);
    if (clash) throw new HttpError(409, "That overlaps a punch they already have. Change that one instead.");
    const [row] = await db.insert(timeEntries).values({
      companyId: req.user.companyId, employeeId: body.employeeId, clockIn: new Date(body.clockIn), clockOut: body.clockOut ? new Date(body.clockOut) : null, note: body.note || "Added by a manager",
    }).returning();
    return row;
  });

  /** The owner deletes a punch made by mistake (e.g. a duplicate). It goes to the recycle bin. */
  app.delete<{ Params: { id: string } }>("/entries/:id", { preHandler: requireDeleting }, async (req) => {
    const { companyId, sub } = req.user;
    const [row] = await db.select({ e: timeEntries, first: employees.firstName, last: employees.lastName, tz: companies.timezone }).from(timeEntries)
      .innerJoin(employees, eq(employees.id, timeEntries.employeeId)).innerJoin(companies, eq(companies.id, timeEntries.companyId))
      .where(and(eq(timeEntries.id, req.params.id), eq(timeEntries.companyId, companyId)));
    if (!row) notFound("Time entry");
    await db.transaction((tx) => binDelete(tx, {
      companyId, kind: "punch", byId: sub, label: `Clock punch: ${row.first} ${row.last}`,
      detail: `${binWhen(row.e.clockIn, row.tz)} to ${row.e.clockOut ? binWhen(row.e.clockOut, row.tz) : "still clocked in"}`,
    }, "time_entries", [row.e.id]));
    return { ok: true };
  });

  app.post("/entries/approve", { preHandler: requireRole("admin", AREA) }, async (req) => {
    const { ids } = parse(z.object({ ids: z.array(z.string().uuid()).min(1) }), req.body);
    const rows = await db
      .update(timeEntries)
      .set({ approvedAt: new Date(), approvedById: req.user.sub })
      .where(and(inArray(timeEntries.id, ids), eq(timeEntries.companyId, req.user.companyId)))
      .returning();
    return { approved: rows.length };
  });

  /**
   * Who is on the clock right now, each with `state` "in" or "break" (`since`: when the break began). People out at
   * lunch follow with state "lunch" (`since`: when they went).
   */
  app.get("/who-is-in", { preHandler: requireRole("admin", AREA) }, async (req) => {
    const working = await db
      .select({
        entryId: timeEntries.id,
        employeeId: employees.id,
        firstName: employees.firstName,
        lastName: employees.lastName,
        clockIn: timeEntries.clockIn,
        lat: timeEntries.clockInLat,
        lng: timeEntries.clockInLng,
        site: jobSites.name,
        flag: timeEntries.clockInFlag,
        distance: timeEntries.clockInDistance,
      })
      .from(timeEntries)
      .innerJoin(employees, eq(employees.id, timeEntries.employeeId))
      .leftJoin(jobSites, eq(jobSites.id, timeEntries.clockInSiteId))
      .where(and(eq(timeEntries.companyId, req.user.companyId), isNull(timeEntries.clockOut)));
    const breaks = working.length
      ? await db.select().from(timeBreaks).where(and(inArray(timeBreaks.timeEntryId, working.map((w) => w.entryId)), isNull(timeBreaks.endedAt)))
      : [];
    const inNow = working.map((w) => {
      const b = breaks.find((x) => x.timeEntryId === w.entryId);
      return { ...w, state: b ? "break" : "in", since: b ? b.startedAt : w.clockIn };
    });
    // Out at lunch: their latest punch ended for lunch a short while ago, and they're not back yet.
    const since = new Date(Date.now() - LUNCH_LIMIT_HOURS * 3_600_000);
    const lunchRows = await db
      .select({ entryId: timeEntries.id, employeeId: employees.id, firstName: employees.firstName, lastName: employees.lastName, clockIn: timeEntries.clockIn, clockOut: timeEntries.clockOut })
      .from(timeEntries)
      .innerJoin(employees, eq(employees.id, timeEntries.employeeId))
      .where(and(eq(timeEntries.companyId, req.user.companyId), eq(timeEntries.clockOutReason, "lunch"), gte(timeEntries.clockOut, since)));
    // Only when that lunch punch is their latest: a later punch means they came back (or worked again since).
    const later = lunchRows.length
      ? await db.select({ employeeId: timeEntries.employeeId, clockIn: timeEntries.clockIn }).from(timeEntries)
        .where(and(inArray(timeEntries.employeeId, [...new Set(lunchRows.map((l) => l.employeeId))]), gte(timeEntries.clockIn, since)))
      : [];
    const atLunch = lunchRows
      .filter((l) => !later.some((p) => p.employeeId === l.employeeId && p.clockIn > l.clockIn))
      .map((l) => ({ entryId: l.entryId, employeeId: l.employeeId, firstName: l.firstName, lastName: l.lastName, clockIn: l.clockIn, lat: null, lng: null, site: null, flag: null, distance: null, state: "lunch", since: l.clockOut }));
    return [...inNow, ...atLunch];
  });
};

export default routes;
