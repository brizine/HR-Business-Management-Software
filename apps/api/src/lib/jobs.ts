import { applyLateFees, runAutoSend } from "./billingJobs";
import { nightlyBackup } from "./backup";
import { watchBackups } from "./backupChecks";
import { countSkipped, laps, measure, single } from "./cpuMeter";
import { runLevelBilling } from "./levelBilling";
import { runEstimateReminders } from "./estimateReminders";
import { pollInboundTexts, refreshContacts, releaseScheduledTexts, resumeTextQueue } from "./texting";
import { runAutomations } from "./automations";
import { runWebhooks } from "./webhooks";
import { pruneEmailLog } from "./emailHealth";
import { runWeather } from "./weather";
import { drainCustomerMessages, releaseScheduledMessages } from "./customerMessages";
import { releaseHeldNotices } from "./heldNotices";
import { runPrevisit } from "./previsit";
import { resumePriceNotices } from "./packagePrices";
import { refreshAddresses } from "./addresses";
import { retryBillingSyncs } from "./billingSync";
import { checkPendingStripePayments, checkRecentRefunds, updateWebhookEvents } from "./stripe";
import { refreshExpiredCards } from "./paymentMethods";
import { and, eq, gt, sql, gte, inArray, isNotNull, isNull, lt, lte, ne, notInArray, or } from "drizzle-orm";
import { LOCATION_KEEP_DAYS, DEFAULT_RENEWAL_REMIND_DAYS, DEFAULT_RENEWAL_REPEAT_DAYS, INACTIVE_STATUSES, carryoverForfeit, renewalStatus, computeDue, resolveLead, workOrderDue, type FleetSettings, effectivePto, lastEndedPeriod, lastGrantDate, lastResetDate, yearsOfService, type PayFrequency, formatTodoTime } from "@crewdesk/shared";
import { db } from "../db";
import { topUpVisitSeries } from "./visitSeries";
import { fleetSettingsFor } from "./fleet";
import { syncCurrentPay } from "./payRates";
import { assets, attendanceOverrides, locationPings, companies, courseEnrollments, courses, employees, maintenanceSchedules, notificationLog, payRates, workOrders, onboardingTasks, payPeriodApprovers, payPeriods, ptoLedger, ptoPolicies, ptoRequests, shifts, timeEntries, todos, todoAssignees, properties, visits, visitAssignees } from "../db/schema";
import { attendanceRulesFor, computeAttendance } from "./attendance";
import { assignCourse, autoAssignees, companyToday, describeEnrollments, latestEnrollments } from "./training";
import { taskOwners } from "../routes/onboarding";
import { extendTodoSeries } from "../routes/todos";
import { fmtTime, localParts } from "./tz";
import { approversFor, notify, staffWithRole } from "./notify";
import { reviewSchedule } from "./reviewProgram";
import { packageRenewalReminders } from "./packageRenewal";
import { runDriveLearning } from "./dispatch";

/** Hours on the clock after which we assume someone forgot to clock out. */
export const FORGOT_CLOCK_OUT_HOURS = 12;
/** Onboarding reminders go out from this local hour, so nobody is pinged at midnight. */
export const REMINDER_HOUR = 7;

/** How far ahead of a shift the reminder goes out. */
export const SHIFT_REMINDER_MINUTES = 60;

/** Records `key` and returns true the first time only; safe across multiple API instances. */
async function firstTime(companyId: string, key: string) {
  const rows = await db.insert(notificationLog).values({ key, companyId }).onConflictDoNothing().returning();
  return rows.length > 0;
}

/**
 * Time-based alerts nothing in a request would trigger. Idempotent: each
 * condition is announced once (per service interval, expiry date or entry).
 */
let checksRunning: Promise<{ sent: number }> | null = null;
let lastChecksAt = 0;
/** The host's cron only steps in when the app's own 5-minute timer hasn't run for this long (it stopped, or is off). */
const STALLED_MS = 9 * 60_000;

/**
 * The nightly backup when it's due (lib/backup.ts nightlyBackup), then the watch: no good backup for 26 hours tells the
 * office (once a day). From the app's own 10-minute timer, and from the host's cron (routes/jobs.ts) when that timer
 * has stopped, so a server woken by the cron still makes the night's backup.
 */
export async function nightlyCheck() {
  const did = await nightlyBackup();
  if (did === "made") console.log("Nightly backup made.");
  await watchBackups();
  return did;
}

/**
 * Runs the checks below, never two at once: a turn that comes while the last is still going is skipped. With
 * `ifStalled` (the host's cron job), only when the app's own timer hasn't run them lately, so they don't run twice.
 */
export async function runScheduledChecks(now = new Date(), opts: { ifStalled?: boolean } = {}): Promise<{ sent: number; skipped?: "running" | "recent" }> {
  if (checksRunning) { countSkipped("5-minute checks"); return { sent: 0, skipped: "running" }; }
  if (opts.ifStalled && Date.now() - lastChecksAt < STALLED_MS) return { sent: 0, skipped: "recent" };
  lastChecksAt = Date.now();
  checksRunning = measure("5-minute checks (all)", () => runChecks(now));
  try { return await checksRunning; } finally { checksRunning = null; }
}

async function runChecks(now: Date) {
  let sent = 0;
  // Each step's processor time, for /api/health (lib/cpuMeter).
  const lap = laps();

  // Customer emails written to go later whose time has come, and ones left unsent by a restart.
  await releaseScheduledMessages(now).catch((err) => console.error("scheduled customer emails failed", err));
  await releaseHeldNotices(now).catch((err) => console.error("held office notices failed", err));
  await drainCustomerMessages().catch((err) => console.error("customer emails failed", err));
  await resumePriceNotices().catch((err) => console.error("price change notices failed", err));
  lap("checks: customer emails, price notices");
  // Late fees that have come due, and invoices to send on today's auto-send schedules.
  await applyLateFees(now).catch((err) => console.error("late fees failed", err));
  lap("checks: late fees");
  // Level billing agreements' monthly invoices that came due (before auto-send, so they can go out today).
  await runLevelBilling(now).catch((err) => console.error("level billing failed", err));
  lap("checks: level billing");
  await runAutoSend(now).catch((err) => console.error("auto-send failed", err));
  lap("checks: auto-send invoices");
  // Estimates nobody has answered: reminders, where the company turned them on.
  await runEstimateReminders(now).catch((err) => console.error("estimate reminders failed", err));
  lap("checks: estimate reminders");
  await pollInboundTexts().catch((err) => console.error("checking texts failed", err));
  lap("checks: texts received");
  await runPrevisit(now).catch((err) => console.error("pre visit notifications failed", err));
  lap("checks: pre visit notifications");
  // Texts lined up in a send to many that a restart left waiting (not waited for: they go out a few a minute).
  await releaseScheduledTexts(now).catch((err) => console.error("scheduled texts failed", err));
  await resumeTextQueue().catch((err) => console.error("sending queued texts failed", err));
  lap("checks: texts to send");
  // New customers go into the texting service's contacts, for companies that copy them (once a day).
  await refreshContacts().catch((err) => console.error("copying customers to the texting service failed", err));
  lap("checks: texting contacts");
  await runAutomations(now).catch((err) => console.error("automations failed", err));
  lap("checks: automations");
  await pruneEmailLog(now).catch((err) => console.error("email log prune failed", err));
  // What the crews' own drives show, worked out again each night for the companies that correct drive times with it.
  await runDriveLearning(now).catch((err) => console.error("drive learning failed", err));
  lap("checks: email log, drive learning");
  // Weather for chemical applications whose station hadn't reported yet.
  await runWeather(now).catch((err) => console.error("weather lookups failed", err));
  lap("checks: weather");

  // Preventive maintenance coming due or overdue: tell fleet managers and the assigned driver.
  const scheduleRows = await db
    .select({ schedule: maintenanceSchedules, asset: assets })
    .from(maintenanceSchedules)
    .innerJoin(assets, eq(assets.id, maintenanceSchedules.assetId));
  const fleetSettings = new Map<string, FleetSettings>();
  const settingsFor = async (companyId: string) => {
    if (!fleetSettings.has(companyId)) fleetSettings.set(companyId, await fleetSettingsFor(companyId));
    return fleetSettings.get(companyId)!;
  };
  /** While still overdue, a new reminder every `repeatOverdueDays` (if the company set it). */
  const repeatBucket = (settings: FleetSettings) => (settings.repeatOverdueDays ? `:r${Math.floor(now.getTime() / (settings.repeatOverdueDays * 86_400_000))}` : "");
  for (const { schedule: s, asset } of scheduleRows) {
    if (asset.status === "retired") continue;
    const settings = await settingsFor(s.companyId);
    const due = computeDue(s, asset, now, resolveLead(s, settings));
    if (due.status === "ok") continue;
    // Keyed on the last service so the alert re-arms after the next service.
    const key = `maint:${s.id}:${due.status}:${s.lastServiceDate}:${s.lastServiceOdometer}:${s.lastServiceHours}${due.status === "overdue" ? repeatBucket(settings) : ""}`;
    if (!(await firstTime(s.companyId, key))) continue;
    const managers = await staffWithRole(s.companyId, "manager", "fleet");
    notify(s.companyId, [...managers, asset.assignedEmployeeId, s.assignedToId], {
      kind: "fleet.maintenance_due",
      title: `${asset.name}: ${s.name} ${due.status === "overdue" ? "overdue" : "due soon"}`,
      body: due.reasons.join(", "),
      link: { screen: "asset", id: asset.id },
    });
    sent++;
  }

  lap("checks: fleet maintenance");
  // Repair orders scheduled by mileage or engine hours: tell the assignee and fleet managers when
  // they're getting close and again when they're reached (once each, re-armed if rescheduled).
  const woRows = await db
    .select({ wo: workOrders, asset: assets })
    .from(workOrders)
    .innerJoin(assets, eq(assets.id, workOrders.assetId))
    .where(and(inArray(workOrders.status, ["open", "in_progress", "waiting_parts"]), or(isNotNull(workOrders.dueOdometer), isNotNull(workOrders.dueHours))));
  for (const { wo, asset } of woRows) {
    if (asset.status === "retired") continue;
    const settings = await settingsFor(wo.companyId);
    const due = workOrderDue(wo, asset, now, resolveLead({}, settings));
    if (!due || due.status === "upcoming") continue;
    if (!(await firstTime(wo.companyId, `wodue:${wo.id}:${due.status}:${wo.dueOdometer}:${wo.dueHours}:${wo.dueDate}${due.status === "overdue" ? repeatBucket(settings) : ""}`))) continue;
    const managers = await staffWithRole(wo.companyId, "manager", "fleet");
    notify(wo.companyId, [...managers, wo.assignedToId], {
      kind: "fleet.repair_due",
      title: `${asset.name}: repair order #${wo.number} ${due.status === "overdue" ? "is due now" : "is coming due"}`,
      body: `${wo.title}. ${due.notes.join("; ")}.`,
      link: { screen: "work-order", id: wo.id, assetId: asset.id },
    });
    sent++;
  }

  lap("checks: fleet repair orders");
  // Raises dated for today (or a missed day this week) become everyone's current pay.
  for (const c of await db.select({ id: companies.id, tz: companies.timezone }).from(companies)) {
    const today = localParts(now, c.tz).date;
    const weekAgo = new Date(Date.parse(`${today}T00:00:00Z`) - 7 * 86_400_000).toISOString().slice(0, 10);
    const recent = await db.selectDistinct({ employeeId: payRates.employeeId }).from(payRates)
      .where(and(eq(payRates.companyId, c.id), gt(payRates.effectiveDate, weekAgo), lte(payRates.effectiveDate, today)));
    for (const r of recent) await syncCurrentPay(db, r.employeeId, today);
  }

  lap("checks: pay raises");
  // Registration and insurance: reminders to renew as each date nears, and while expired.
  sent += await renewalReminders(now, settingsFor);
  lap("checks: registration and insurance");
  // Packages coming up for renewal (30 days ahead), and renewal dates that pass before they're renewed.
  sent += await packageRenewalReminders(now, REMINDER_HOUR).catch((err) => { console.error("package renewal reminders failed", err); return 0; });

  lap("checks: package renewals");
  // To-dos and work orders: a reminder to each person the morning one starts.
  sent += await todoReminders(now);
  sent += await workOrderReminders(now);
  lap("checks: to-do and work order reminders");
  // Repeating to-dos are made a year ahead; this tops them up.
  // (On the real clock: it tops up to a year from today, whatever date the checks run for.)
  await extendTodoSeries().catch((e) => console.error("to-do series top-up failed", e));
  lap("checks: to-do series");
  // Recurring work orders with no end date are made a year ahead; this tops them up too.
  await topUpVisitSeries().catch((e) => console.error("work order series top-up failed", e));

  lap("checks: work order series");
  // Forgotten clock-outs: remind the employee and let the Time clock admins (their manager, if they're one) know.
  const stale = await db
    .select({ entry: timeEntries, employee: employees })
    .from(timeEntries)
    .innerJoin(employees, eq(employees.id, timeEntries.employeeId))
    .where(and(isNull(timeEntries.clockOut), lt(timeEntries.clockIn, new Date(now.getTime() - FORGOT_CLOCK_OUT_HOURS * 3_600_000))));
  for (const { entry, employee } of stale) {
    if (!(await firstTime(entry.companyId, `clock:${entry.id}`))) continue;
    notify(entry.companyId, [employee.id], {
      kind: "time.still_clocked_in",
      title: "Still clocked in?",
      body: `You've been on the clock for over ${FORGOT_CLOCK_OUT_HOURS} hours. Clock out, or ask an admin to fix your time.`,
      link: { screen: "time" },
    });
    notify(entry.companyId, await approversFor(entry.companyId, employee.id, "time", "admin"), {
      kind: "time.forgot_clock_out",
      title: `${employee.firstName} ${employee.lastName} may have forgotten to clock out`,
      body: `Clocked in for over ${FORGOT_CLOCK_OUT_HOURS} hours.`,
      link: { screen: "time" },
    });
    sent++;
  }

  lap("checks: forgotten clock-outs");
  // Shift reminders. Keyed on the start time so a rescheduled shift gets a fresh reminder.
  const upcoming = await db
    .select({ shift: shifts, tz: companies.timezone })
    .from(shifts)
    .innerJoin(companies, eq(companies.id, shifts.companyId))
    .where(
      and(
        eq(shifts.status, "published"),
        isNotNull(shifts.employeeId),
        gt(shifts.startsAt, now),
        lte(shifts.startsAt, new Date(now.getTime() + SHIFT_REMINDER_MINUTES * 60_000)),
      ),
    );
  for (const { shift, tz } of upcoming) {
    if (!(await firstTime(shift.companyId, `shift:${shift.id}:${shift.employeeId}:${shift.startsAt.toISOString()}`))) continue;
    notify(shift.companyId, [shift.employeeId], {
      kind: "schedule.shift_reminder",
      title: `Your shift starts at ${fmtTime(shift.startsAt, tz)}`,
      body: [shift.position, shift.location].filter(Boolean).join(" · ") || "Don't forget to clock in.",
      link: { screen: "time" },
    });
    sent++;
  }

  lap("checks: shift reminders");
  // Onboarding tasks due today or overdue: one message per person listing theirs.
  const open = await db
    .select({ task: onboardingTasks, employee: employees, tz: companies.timezone })
    .from(onboardingTasks)
    .innerJoin(employees, eq(employees.id, onboardingTasks.employeeId))
    .innerJoin(companies, eq(companies.id, onboardingTasks.companyId))
    .where(and(isNull(onboardingTasks.completedAt), isNotNull(onboardingTasks.dueDate), notInArray(employees.status, INACTIVE_STATUSES)));
  const digests = new Map<string, { companyId: string; due: string[]; overdue: string[] }>();
  for (const { task, employee, tz } of open) {
    const local = localParts(now, tz);
    if (task.dueDate! > local.date || local.minutes < REMINDER_HOUR * 60) continue;
    const state = task.dueDate === local.date ? "due" : "overdue";
    if (!(await firstTime(task.companyId, `onboarding:${task.id}:${state}:${task.dueDate}`))) continue;
    const label = task.assignee === "employee" ? task.title : `${task.title} (${employee.firstName} ${employee.lastName})`;
    for (const owner of await taskOwners(task, employee)) {
      const d = digests.get(owner) ?? { companyId: task.companyId, due: [], overdue: [] };
      d[state].push(label);
      digests.set(owner, d);
    }
  }
  for (const [personId, d] of digests) {
    const count = d.due.length + d.overdue.length;
    notify(d.companyId, [personId], {
      kind: "onboarding.tasks_due",
      title: d.overdue.length
        ? `${count} onboarding task${count > 1 ? "s" : ""} need${count > 1 ? "" : "s"} attention`
        : `Onboarding task${count > 1 ? "s" : ""} due today`,
      body: [...d.overdue.map((t) => `Overdue: ${t}`), ...d.due.map((t) => `Due today: ${t}`)].join("\n"),
      link: { screen: "onboarding" },
    });
    sent++;
  }

  lap("checks: onboarding");
  // Carryover limits: when a policy year resets, hours above the limit are removed quietly (keeping
  // hours held by pending requests; the balance history shows it). Runs before awards, so an award on
  // the reset date is added afterwards.
  const limited = await db
    .select({ policy: ptoPolicies, tz: companies.timezone })
    .from(ptoPolicies)
    .innerJoin(companies, eq(companies.id, ptoPolicies.companyId))
    .where(isNotNull(ptoPolicies.carryoverLimitHours));
  for (const { policy, tz } of limited) {
    const today = localParts(now, tz).date;
    const since = localParts(policy.carryoverRulesSince, tz).date;
    const staff = await db
      .select()
      .from(employees)
      .where(and(eq(employees.companyId, policy.companyId), notInArray(employees.status, INACTIVE_STATUSES)));
    for (const emp of staff) {
      const date = lastResetDate(policy, emp.startDate, today);
      if (!date || date < since) continue;
      if (!(await firstTime(policy.companyId, `ptocarry:${policy.id}:${emp.id}:${date}`))) continue;
      const balance = (await db.select({ hours: ptoLedger.hours }).from(ptoLedger).where(and(eq(ptoLedger.employeeId, emp.id), eq(ptoLedger.policyId, policy.id)))).reduce((s, r) => s + r.hours, 0);
      const pending = (await db.select({ hours: ptoRequests.hours }).from(ptoRequests).where(and(eq(ptoRequests.employeeId, emp.id), eq(ptoRequests.policyId, policy.id), eq(ptoRequests.status, "pending")))).reduce((s, r) => s + r.hours, 0);
      const forfeit = carryoverForfeit(balance, pending, policy.carryoverLimitHours!);
      if (forfeit <= 0) continue;
      await db.insert(ptoLedger).values({ companyId: policy.companyId, employeeId: emp.id, policyId: policy.id, hours: -forfeit, reason: `carryover limit (${policy.carryoverLimitHours}h) on ${date}` });
    }
  }

  lap("checks: time off carryover");
  // Time off awarded by date (yearly on a date, each hire anniversary, or monthly). Each award date is
  // given once per person, using the rate for their years of service on that date, up to the cap.
  // Award dates before the award settings were last changed aren't back-filled.
  const awarding = await db
    .select({ policy: ptoPolicies, tz: companies.timezone })
    .from(ptoPolicies)
    .innerJoin(companies, eq(companies.id, ptoPolicies.companyId))
    .where(ne(ptoPolicies.grantSchedule, "none"));
  for (const { policy, tz } of awarding) {
    const today = localParts(now, tz).date;
    const since = localParts(policy.grantRulesSince, tz).date;
    const staff = await db
      .select()
      .from(employees)
      .where(and(eq(employees.companyId, policy.companyId), notInArray(employees.status, INACTIVE_STATUSES)));
    for (const emp of staff) {
      const date = lastGrantDate(policy, emp.startDate, today);
      if (!date || date < since || (emp.startDate && emp.startDate > date)) continue;
      const years = yearsOfService(emp.startDate, date);
      let hours = effectivePto(policy, years).grantHours;
      if (hours <= 0) continue;
      if (!(await firstTime(policy.companyId, `ptogrant:${policy.id}:${emp.id}:${date}`))) continue;
      if (policy.maxBalanceHours != null) {
        const rows = await db.select({ hours: ptoLedger.hours }).from(ptoLedger).where(and(eq(ptoLedger.employeeId, emp.id), eq(ptoLedger.policyId, policy.id)));
        hours = Math.min(hours, Math.max(0, policy.maxBalanceHours - rows.reduce((s, r) => s + r.hours, 0)));
        if (hours <= 0) continue;
      }
      const why = policy.grantSchedule === "anniversary" ? `${years}-year anniversary` : `award for ${date}`;
      await db.insert(ptoLedger).values({ companyId: policy.companyId, employeeId: emp.id, policyId: policy.id, hours, reason: `grant (${why})` });
      notify(policy.companyId, [emp.id], {
        kind: "pto.award",
        title: `You received ${Math.round(hours * 100) / 100}h of ${policy.name}`,
        body: policy.grantSchedule === "anniversary" ? `Happy ${years}-year anniversary!` : `Your ${policy.name} for ${date} has been added to your balance.`,
        link: { screen: "pto" },
      });
      sent++;
    }
  }

  lap("checks: time off awards");
  // Pay periods: once one ends, record it and ask the approvers (or, if none are picked, admins) to approve it.
  for (const c of await db.select().from(companies).where(isNotNull(companies.payFrequency))) {
    const local = localParts(now, c.timezone);
    if (local.minutes < REMINDER_HOUR * 60) continue;
    const period = lastEndedPeriod(local.date, { frequency: c.payFrequency as PayFrequency, anchorDate: c.payPeriodAnchor, paydayOffsetDays: c.paydayOffsetDays });
    const [created] = await db
      .insert(payPeriods)
      .values({ companyId: c.id, periodStart: period.start, periodEnd: period.end, payday: period.payday })
      .onConflictDoNothing()
      .returning();
    if (!created) continue;
    const approvers = (await db.select({ id: payPeriodApprovers.employeeId }).from(payPeriodApprovers).where(eq(payPeriodApprovers.companyId, c.id))).map((r) => r.id);
    notify(c.id, approvers.length ? approvers : await staffWithRole(c.id, "admin", "payroll"), {
      kind: "payroll.ready",
      title: `Pay period ${period.start} – ${period.end} is ready to approve`,
      body: `Review everyone's hours and approve them before payday on ${period.payday}.`,
      link: { screen: "pay-period", id: created.id },
    });
    sent++;
  }

  lap("checks: pay periods");
  sent += await attendanceAlerts(now);
  lap("checks: attendance");
  sent += await trainingChecks(now);
  lap("checks: training");
  sent += await reviewChecks(now);
  lap("checks: reviews");
  // Location points are only kept for LOCATION_KEEP_DAYS.
  await db.delete(locationPings).where(lt(locationPings.recordedAt, new Date(now.getTime() - LOCATION_KEEP_DAYS * 86_400_000)));
  lap("checks: location points");
  // Invoices and payments that didn't reach Bigcapital yet (it was down, or not connected then).
  try { await retryBillingSyncs(); } catch (e) { console.error("Bigcapital retry failed:", (e as Error).message); }
  lap("checks: Bigcapital retries");
  return { sent };
}

/**
 * Hourly, on its own timer so a slow or unreachable Stripe never holds up the other checks: bank
 * payments still clearing and refunds made in Stripe (in case Stripe's update didn't arrive), and
 * webhooks set up before refunds were handled get the refund events added.
 */
export async function runStripeChecks(now = new Date()) {
  try { await updateWebhookEvents(); } catch (e) { console.error("Stripe webhook update failed:", (e as Error).message); }
  try { await checkPendingStripePayments(now); } catch (e) { console.error("Stripe pending check failed:", (e as Error).message); }
  try { await checkRecentRefunds(now); } catch (e) { console.error("Stripe refund check failed:", (e as Error).message); }
  // Once a day (the first run after midnight UTC): cards that look expired are read back from Stripe, in case their bank replaced them.
  if (now.getUTCHours() === 0) {
    try { await refreshExpiredCards(now.toISOString().slice(0, 10)); } catch (e) { console.error("Stripe card refresh failed:", (e as Error).message); }
  }
}

/**
 * Training: assigns auto-assigned courses to new matches, reassigns expired completions, and
 * reminds people about due dates and upcoming expiry.
 */
async function trainingChecks(now: Date) {
  let sent = 0;
  const all = await db.select().from(courses).where(eq(courses.published, true));
  for (const course of all) {
    const today = await companyToday(course.companyId, now);
    // Auto-assigned courses go to everyone who matches (and again once a completion expires).
    sent += (await assignCourse(course, await autoAssignees(course), { id: null, source: "auto" }, undefined, now)).length;
    const latest = await describeEnrollments(await latestEnrollments(eq(courseEnrollments.courseId, course.id)), today);
    const active = new Set((await db.select({ id: employees.id }).from(employees).where(and(eq(employees.companyId, course.companyId), notInArray(employees.status, INACTIVE_STATUSES)))).map((e) => e.id));
    for (const e of latest) {
      if (!active.has(e.employeeId)) continue;
      const link = { screen: "training" as const, courseId: course.id };
      if (!e.completedAt && e.dueDate) {
        const soon = new Date(Date.parse(`${today}T00:00:00Z`) + 3 * 86_400_000).toISOString().slice(0, 10);
        if (e.dueDate >= today && e.dueDate <= soon && (await firstTime(course.companyId, `traindue:${e.id}`))) {
          notify(course.companyId, [e.employeeId], { kind: "training.due_soon", title: `Training due ${e.dueDate}: ${course.title}`, body: `You're ${e.percent}% done.`, link });
          sent++;
        }
        if (e.dueDate < today && (await firstTime(course.companyId, `trainoverdue:${e.id}`))) {
          notify(course.companyId, [e.employeeId], { kind: "training.overdue", title: `Training overdue: ${course.title}`, body: `It was due ${e.dueDate}. Please finish it as soon as you can.`, link });
          notify(course.companyId, [e.assignedById], { kind: "training.overdue_assigned", title: `Training overdue: ${course.title}`, body: `Someone you assigned it to hasn't finished it (due ${e.dueDate}).`, link });
          sent++;
        }
      }
      if (e.completedAt && e.expiresAt) {
        const warn = new Date(Date.parse(`${today}T00:00:00Z`) + 30 * 86_400_000).toISOString().slice(0, 10);
        if (e.expiresAt > today && e.expiresAt <= warn && (await firstTime(course.companyId, `trainexpiring:${e.id}`))) {
          notify(course.companyId, [e.employeeId], { kind: "training.expiring", title: `Training expires ${e.expiresAt}: ${course.title}`, body: "You'll be asked to take it again then.", link });
          sent++;
        }
        // Expired: assign it again (auto-assigned courses were handled above).
        if (e.expiresAt <= today) sent += (await assignCourse(course, [e.employeeId], { id: e.assignedById, source: "auto" }, undefined, now)).length;
      }
    }
  }
  return sent;
}

/**
 * Attendance: people who haven't clocked in a while after their shift started (no approved time
 * off and no calendar change for that day), and people who reach an attendance point level.
 */
async function attendanceAlerts(now: Date) {
  let sent = 0;
  for (const c of await db.select().from(companies)) {
    const rules = await attendanceRulesFor(c.id);
    if (rules.alertsEnabled) {
      const late = await db.select({ shift: shifts, employee: employees }).from(shifts)
        .innerJoin(employees, eq(employees.id, shifts.employeeId))
        .where(and(
          eq(shifts.companyId, c.id), eq(shifts.status, "published"), isNotNull(shifts.employeeId),
          lte(shifts.startsAt, new Date(now.getTime() - rules.noShowMinutes * 60_000)),
          gt(shifts.startsAt, new Date(now.getTime() - 12 * 3_600_000)),
          gt(shifts.endsAt, new Date(now.getTime() - 60 * 60_000)),
          notInArray(employees.status, INACTIVE_STATUSES),
        ));
      for (const { shift, employee } of late) {
        const day = localParts(shift.startsAt, c.timezone).date;
        const punched = await db.select({ id: timeEntries.id }).from(timeEntries).where(and(
          eq(timeEntries.employeeId, employee.id),
          gte(timeEntries.clockIn, new Date(shift.startsAt.getTime() - 3 * 3_600_000)),
          lt(timeEntries.clockIn, shift.endsAt),
        )).limit(1);
        if (punched.length) continue;
        const off = await db.select({ id: ptoRequests.id }).from(ptoRequests).where(and(eq(ptoRequests.employeeId, employee.id), eq(ptoRequests.status, "approved"), lte(ptoRequests.startDate, day), gte(ptoRequests.endDate, day))).limit(1);
        if (off.length) continue;
        const marked = await db.select({ id: attendanceOverrides.id }).from(attendanceOverrides).where(and(eq(attendanceOverrides.employeeId, employee.id), eq(attendanceOverrides.date, day))).limit(1);
        if (marked.length) continue;
        if (!(await firstTime(c.id, `noshow:${shift.id}:${shift.startsAt.toISOString()}`))) continue;
        const when = fmtTime(shift.startsAt, c.timezone);
        notify(c.id, (await staffWithRole(c.id, "admin", "time")).filter((id) => id !== employee.id), {
          kind: "time.not_clocked_in",
          title: `${employee.firstName} ${employee.lastName} hasn't clocked in`,
          body: `Their shift started at ${when}. Call them, or mark the day on the attendance calendar (e.g. called in sick).`,
          link: { screen: "attendance", employeeId: employee.id },
        });
        notify(c.id, [employee.id], {
          kind: "time.you_not_clocked_in",
          title: "You haven't clocked in",
          body: `Your shift started at ${when}. Clock in now, or let your manager know if you can't make it.`,
          link: { screen: "time" },
        });
        sent++;
      }
    }

    // Point levels: checked once an hour per company.
    if (rules.pointsEnabled && rules.thresholds.length) {
      const hour = localParts(now, c.timezone);
      if (!(await firstTime(c.id, `pointscheck:${c.id}:${hour.date}:${Math.floor(hour.minutes / 60)}`))) continue;
      const data = await computeAttendance(c.id, hour.date, hour.date, null, now);
      for (const p of data.people) {
        if (!p.employee.active) continue;
        for (const level of p.points.reached) {
          if (!(await firstTime(c.id, `points:${p.employee.id}:${level.points}:${level.crossedOn}`))) continue;
          notify(c.id, (await staffWithRole(c.id, "admin", "time")).filter((id) => id !== p.employee.id), {
            kind: "time.attendance_points",
            title: `${p.employee.firstName} ${p.employee.lastName} reached ${level.points} attendance points`,
            body: `That's the "${level.label}" level (${p.points.total} points now). Consider a write-up in Reviews & discipline.`,
            link: { screen: "attendance", employeeId: p.employee.id },
          });
          sent++;
        }
      }
    }
  }
  return sent;
}

/** Runs the checks on an interval inside the API process. */
export function startScheduler(intervalMs = 5 * 60_000) {
  const tick = () => runScheduledChecks().catch((err) => console.error("scheduled checks failed", err));
  tick();
  // Each repeating job below runs one copy at a time: a turn that comes while the last is still going is skipped
  // (and counted on /api/health), so a slow day can't stack copies up and keep the processor busy.
  // Oklahoma 911 address points for address search: download missing counties and refresh monthly (hourly check).
  // These timers don't keep the process running at shutdown.
  const addresses = single("address points", () => refreshAddresses());
  const run = (job: () => Promise<unknown>, what: string) => () => { job().catch((err) => console.error(`${what} failed`, err)); };
  setTimeout(run(addresses, "address refresh"), 60_000).unref();
  // Texts written to go later leave within half a minute of their time.
  setInterval(run(single("scheduled texts (30 s)", () => releaseScheduledTexts()), "scheduled texts"), 30_000).unref();
  // Emails written to go later leave within a minute of their time.
  setInterval(run(single("scheduled emails (1 min)", () => releaseScheduledMessages()), "scheduled customer emails"), 60_000).unref();
  // Office notices held for a moment (an accepted estimate waiting for its card, a card just saved) go when due.
  setInterval(run(single("held notices (1 min)", () => releaseHeldNotices()), "held office notices"), 60_000).unref();
  // Pre visit notifications: the daily send and sweep for tomorrow at their times, and what's queued, outside quiet hours.
  setInterval(run(single("pre visit notifications (1 min)", () => runPrevisit()), "pre visit notifications"), 60_000).unref();
  setInterval(run(addresses, "address refresh"), 3_600_000).unref();
  const stripe = run(single("Stripe checks (hourly)", () => runStripeChecks()), "Stripe checks");
  setTimeout(stripe, 90_000).unref();
  setInterval(stripe, 3_600_000).unref();
  // Webhooks: new events found and deliveries sent (and retried) every minute.
  setInterval(run(single("webhooks (1 min)", () => runWebhooks()), "webhooks"), 60_000).unref();
  // The nightly encrypted backup, made here so no host cron is needed (lib/backup.ts nightlyBackup): checked every
  // 10 minutes, made at the first check from its hour on that finds no good backup since.
  const backup = single("nightly backup", nightlyCheck);
  setInterval(run(backup, "nightly backup"), 10 * 60_000).unref();
  return setInterval(tick, intervalMs);
}

const mdy = (ymd: string) => { const [y, m, d] = ymd.split("-"); return `${m}/${d}/${y}`; };

/**
 * Review program: remind each person's manager and reviews admins when a review comes due
 * (inside the rule's reminder window) and when it's overdue (again every repeatOverdueDays).
 */
async function reviewChecks(now: Date) {
  let sent = 0;
  const enabled = await db.select({ id: companies.id, tz: companies.timezone, program: companies.reviewProgram }).from(companies)
    .where(sql`(${companies.reviewProgram}->>'enabled')::boolean`);
  for (const c of enabled) {
    if (!c.program?.enabled) continue;
    if (localParts(now, c.tz).minutes < REMINDER_HOUR * 60) continue;
    const { program, due } = await reviewSchedule(c.id, now);
    const actionable = due.filter((d) => d.status !== "upcoming");
    if (!actionable.length) continue;
    const admins = await staffWithRole(c.id, "admin", "reviews");
    const activeIds = new Set((await db.select({ id: employees.id }).from(employees)
      .where(and(eq(employees.companyId, c.id), notInArray(employees.status, INACTIVE_STATUSES)))).map((e) => e.id));
    const repeat = program.repeatOverdueDays ? `:r${Math.floor(now.getTime() / (program.repeatOverdueDays * 86_400_000))}` : "";
    for (const d of actionable) {
      const key = `revdue:${d.employeeId}:${d.ruleId}:${d.dueDate}:${d.status === "overdue" ? `over${repeat}` : "soon"}`;
      if (!(await firstTime(c.id, key))) continue;
      const to = [...new Set([...(d.managerId && activeIds.has(d.managerId) ? [d.managerId] : []), ...admins])].filter((id) => id !== d.employeeId);
      if (!to.length) continue;
      const name = `${d.firstName} ${d.lastName}`;
      notify(c.id, to, {
        kind: "reviews.due",
        title: d.status === "overdue" ? `${d.ruleName} overdue: ${name}` : `${d.ruleName} due soon: ${name}`,
        body: d.status === "overdue"
          ? `${name}'s ${d.ruleName.toLowerCase()} was due ${mdy(d.dueDate)} (${-d.daysLeft} day${d.daysLeft === -1 ? "" : "s"} ago).`
          : `${name}'s ${d.ruleName.toLowerCase()} is due ${mdy(d.dueDate)}${d.daysLeft === 0 ? " (today)" : ` (in ${d.daysLeft} day${d.daysLeft === 1 ? "" : "s"})`}.`,
        link: { screen: "review-due", employeeId: d.employeeId, reviewType: d.reviewType },
      });
      sent++;
    }
  }
  return sent;
}

/** The morning a to-do starts (after REMINDER_HOUR local time), remind the people it's for, once. */
export async function todoReminders(now: Date) {
  let sent = 0;
  // Only companies with an open to-do around today (every time zone's "today" is within a day of UTC's).
  const utc = now.toISOString().slice(0, 10);
  const near = [-1, 0, 1].map((n) => new Date(Date.parse(`${utc}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10));
  const withTodos = await db.selectDistinct({ id: companies.id, tz: companies.timezone }).from(companies)
    .innerJoin(todos, eq(todos.companyId, companies.id)).where(and(isNull(todos.doneAt), inArray(todos.date, near)));
  for (const c of withTodos) {
    const local = localParts(now, c.tz);
    if (local.minutes < REMINDER_HOUR * 60) continue;
    const due = await db.select({ t: todos, street: properties.street, city: properties.city }).from(todos)
      .leftJoin(properties, eq(properties.id, todos.propertyId))
      .where(and(eq(todos.companyId, c.id), eq(todos.date, local.date), isNull(todos.doneAt)));
    if (!due.length) continue;
    const people = await db.select().from(todoAssignees).where(inArray(todoAssignees.todoId, due.map((d) => d.t.id)));
    for (const { t, street, city } of due) {
      const to = people.filter((p) => p.todoId === t.id).map((p) => p.employeeId);
      if (!to.length || !(await firstTime(c.id, `todo:${t.id}:${t.date}`))) continue;
      const place = street ? [street, city].filter(Boolean).join(", ") : t.location;
      notify(c.id, to, {
        kind: "todos.today",
        title: `To-do today: ${t.title}`,
        body: [formatTodoTime(t.startTime, t.endTime) || (t.endDate ? `Through ${t.endDate.slice(5).replace("-", "/")}` : "Today"), place].filter(Boolean).join(" · "),
        link: { screen: "todos", id: t.id },
      });
      sent++;
    }
  }
  return sent;
}

/** The morning a work order is scheduled (after REMINDER_HOUR local time), remind its crew, once. */
export async function workOrderReminders(now: Date) {
  let sent = 0;
  const utc = now.toISOString().slice(0, 10);
  const near = [-1, 0, 1].map((n) => new Date(Date.parse(`${utc}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10));
  const withWork = await db.selectDistinct({ id: companies.id, tz: companies.timezone }).from(companies)
    .innerJoin(visits, eq(visits.companyId, companies.id)).where(and(eq(visits.status, "open"), inArray(visits.date, near)));
  for (const c of withWork) {
    const local = localParts(now, c.tz);
    if (local.minutes < REMINDER_HOUR * 60) continue;
    const due = await db.select({ v: visits, street: properties.street, city: properties.city }).from(visits)
      .leftJoin(properties, eq(properties.id, visits.propertyId))
      .where(and(eq(visits.companyId, c.id), eq(visits.date, local.date), eq(visits.status, "open")));
    if (!due.length) continue;
    const crew = await db.select().from(visitAssignees).where(inArray(visitAssignees.visitId, due.map((d) => d.v.id)));
    for (const { v, street, city } of due) {
      const to = crew.filter((p) => p.visitId === v.id).map((p) => p.employeeId);
      if (!to.length || !(await firstTime(c.id, `visit:${v.id}:${v.date}`))) continue;
      notify(c.id, to, {
        kind: "workorders.today",
        title: `Work order today: ${v.title}`,
        body: [`WO-${v.number}`, formatTodoTime(v.startTime, v.endTime), street ? [street, city].filter(Boolean).join(", ") : v.location].filter(Boolean).join(" · "),
        link: { screen: "workorder", id: v.id },
      });
      sent++;
    }
  }
  return sent;
}

/**
 * Registration and insurance renewals: a reminder at each "days before" the company set
 * (default 30 and 7), then while expired every few days (default 7), after REMINDER_HOUR local
 * time. Changing the expiry date (renewing) starts over for the new date.
 */
async function renewalReminders(now: Date, settingsFor: (companyId: string) => Promise<FleetSettings>) {
  let sent = 0;
  const rows = await db.select({ asset: assets, tz: companies.timezone }).from(assets).innerJoin(companies, eq(companies.id, assets.companyId))
    .where(and(ne(assets.status, "retired"), or(isNotNull(assets.registrationExpires), isNotNull(assets.insuranceExpires))));
  const recipients = new Map<string, string[]>();
  for (const { asset, tz } of rows) {
    const local = localParts(now, tz);
    if (local.minutes < REMINDER_HOUR * 60) continue;
    const settings = await settingsFor(asset.companyId);
    const days = settings.renewalRemindDays?.length ? settings.renewalRemindDays : DEFAULT_RENEWAL_REMIND_DAYS;
    const repeat = settings.renewalRepeatDays === undefined ? DEFAULT_RENEWAL_REPEAT_DAYS : settings.renewalRepeatDays;
    for (const [label, date] of [["Registration", asset.registrationExpires], ["Insurance", asset.insuranceExpires]] as const) {
      if (!date) continue;
      const r = renewalStatus(date, local.date, days);
      if (r.status === "ok") continue;
      const stage = r.status === "expired" ? `expired${repeat ? `:r${Math.floor(-r.daysLeft / repeat)}` : ""}` : `d${r.threshold}`;
      if (!(await firstTime(asset.companyId, `renew:${asset.id}:${label}:${date}:${stage}`))) continue;
      if (!recipients.has(asset.companyId)) {
        const picked = settings.renewalNotifyIds?.length
          ? (await db.select({ id: employees.id }).from(employees)
              .where(and(eq(employees.companyId, asset.companyId), inArray(employees.id, settings.renewalNotifyIds), notInArray(employees.status, INACTIVE_STATUSES)))).map((e) => e.id)
          : [];
        recipients.set(asset.companyId, picked.length ? picked : await staffWithRole(asset.companyId, "manager", "fleet"));
      }
      const [y, m, d] = date.split("-");
      const when = `${m}/${d}/${y}`;
      const left = r.daysLeft === 0 ? "today" : `in ${r.daysLeft} day${r.daysLeft === 1 ? "" : "s"}`;
      notify(asset.companyId, recipients.get(asset.companyId)!, {
        kind: "fleet.renewal",
        title: r.status === "expired" ? `Renew now: ${asset.name} ${label.toLowerCase()} expired` : `Renew soon: ${asset.name} ${label.toLowerCase()} expires ${left}`,
        body: r.status === "expired"
          ? `${asset.name}'s ${label.toLowerCase()} expired on ${when}. Renew it, then update the date on the asset.`
          : `${asset.name}'s ${label.toLowerCase()} expires on ${when}. Renew it, then update the date on the asset.`,
        link: { screen: "asset", id: asset.id },
      });
      sent++;
    }
  }
  return sent;
}
