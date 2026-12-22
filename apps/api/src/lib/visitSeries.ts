import { and, asc, eq, gte, inArray, isNull, max, ne, or, sql } from "drizzle-orm";
import {
  TRIP_CHARGE_LABEL, VISIT_REPEAT_MAX, VISIT_REPEAT_MAX_DAYS, VISIT_SERIES_ENDING_DAYS, VISIT_SERIES_HORIZON_DAYS, customerName, describeVisitEnd, describeVisitRule,
  applySeriesSkips, holidaysBetween, legacyVisitRule, normalizeRule, parseRepeatLabel, sameCadence, seriesDates, seriesRuleProblems, visitLineHours, visitTotal,
  type SeriesSkips, type VisitRule, type VisitSeriesChange, type VisitTemplate,
} from "@crewdesk/shared";
import { db } from "../db";
import { customers, holidays, visitAssignees, visitFormEntries, visitForms, visitLines, visitSeries, visits, properties } from "../db/schema";
import { followTruckDay } from "./truckDays";
import { withTreatedAreas } from "./treatedAreas";
import { propertyInService, type Tx } from "./crm";
import { HttpError } from "./errors";
import { tripChargeCents } from "./mapCodes";
import { liveAgreement } from "./levelBilling";
import { companyToday } from "./payRates";
import { syncVisitForms } from "./visitForms";

/**
 * Recurring work order series. A series' work orders are made ahead: all of them when it ends on a date (up to
 * three years) or after N, a year ahead when it has no end date (the scheduler tops it up). Each new one copies
 * the series' template: the details, line items, people and visit forms it was made with, or last changed to
 * with "this and later". How often can be changed in place (the later open work orders are replaced), the end
 * moved (more are made, or the extra ones taken off, without touching the rest), and the series paused and
 * resumed.
 */

export type Series = typeof visitSeries.$inferSelect;
type Visit = typeof visits.$inferSelect;
const plusDays = (d: string, n: number) => new Date(Date.parse(`${d}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);
const daysBetween = (a: string, b: string) => Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / 86_400_000);
const FAR = "9999-12-31";

/** A work order that's still to happen and can be taken off or replaced: open (not started), dated, not on a live invoice. */
const replaceable = (seriesId: string, companyId: string) => and(
  eq(visits.seriesId, seriesId), eq(visits.companyId, companyId), eq(visits.status, "open"), sql`${visits.date} is not null`,
  sql`not exists (select 1 from invoices i where i.id = ${visits.invoiceId} and i.status <> 'void')`,
);

/** A work order's details as a template for more like it. */
export async function templateFromVisit(tx: Tx, visitId: string): Promise<VisitTemplate> {
  const [v] = await tx.select().from(visits).where(eq(visits.id, visitId));
  const lines = await tx.select().from(visitLines).where(eq(visitLines.visitId, visitId)).orderBy(asc(visitLines.sortOrder));
  const people = await tx.select({ id: visitAssignees.employeeId }).from(visitAssignees).where(eq(visitAssignees.visitId, visitId));
  const forms = await tx.select({ formId: visitFormEntries.formId }).from(visitFormEntries).where(eq(visitFormEntries.visitId, visitId));
  return {
    fields: {
      title: v.title, customerId: v.customerId, propertyId: v.propertyId, color: v.color, location: v.location, billing: v.billing as VisitTemplate["fields"]["billing"], crewId: v.crewId,
      levelAgreementId: v.billing === "level" ? v.levelAgreementId : null,
      tagIds: v.tagIds, startTime: v.startTime, endTime: v.endTime, notes: v.notes, budgetedHours: v.budgetedHours, priority: v.priority, windowStart: v.windowStart, windowEnd: v.windowEnd,
      custom: v.custom as Record<string, unknown>,
    },
    lines: lines.map((l) => ({ serviceTypeId: l.serviceTypeId, description: l.description, quantity: l.quantity, budgetedHours: l.budgetedHours, unitPriceCents: l.unitPriceCents, taxRate: l.taxRate, lawnArea: l.lawnArea, lawnAreaSqFt: l.lawnAreaSqFt, treatedArea: l.treatedArea })),
    assigneeIds: people.map((p) => p.id),
    formIds: [...new Set(forms.map((f) => f.formId).filter((x): x is string => !!x))],
  };
}

/**
 * Which days a series doesn't work, for the stretch these dates cover: the dates the office picked and, when it
 * skips holidays, the days the company's holidays are observed on.
 */
export async function seriesBlocked(tx: Tx, companyId: string, skips: SeriesSkips, dates: readonly string[]): Promise<(d: string) => boolean> {
  const off = new Set(skips.skipDates);
  if (skips.skipHolidays && dates.length) {
    const sorted = [...dates].sort();
    const list = (await tx.select().from(holidays).where(eq(holidays.companyId, companyId))).map((h) => ({ ...h, observe: h.observe as "none" | "nearest" }));
    // A little past the last date: a visit moved off one holiday mustn't land on the next.
    for (const h of holidaysBetween(list, sorted[0], plusDays(sorted[sorted.length - 1], 21))) off.add(h.observed);
  }
  return (d) => off.has(d);
}
/** These dates with the series' skipped days dealt with (see applySeriesSkips). Nothing changes for a series that skips nothing. */
export async function skipAdjusted(tx: Tx, companyId: string, skips: SeriesSkips | null | undefined, dates: string[], taken: Iterable<string> = []) {
  if (!skips || !dates.length || (!skips.skipDates.length && !skips.skipHolidays)) return { dates, moved: [] as { from: string; to: string }[], dropped: [] as string[] };
  return applySeriesSkips(dates, await seriesBlocked(tx, companyId, skips, dates), skips.skipMove, taken);
}

/**
 * Makes a series' work orders for these dates from its template. The trip charge is as things stand now (on or
 * off, the property's map code), whatever the template had. The series' days off are honoured here, so every way
 * more are made (the yearly top-up, a later end, a new frequency, resuming) skips them the same way.
 */
export async function makeFromTemplate(tx: Tx, o: { companyId: string; seriesId: string; label: string; template: VisitTemplate; dates: string[]; me: string | null }) {
  if (!o.dates.length) return [] as Visit[];
  const [own] = await tx.select({ skipDates: visitSeries.skipDates, skipHolidays: visitSeries.skipHolidays, skipMove: visitSeries.skipMove }).from(visitSeries).where(eq(visitSeries.id, o.seriesId));
  if (own && (own.skipDates.length || own.skipHolidays)) {
    const have = await tx.select({ date: visits.date }).from(visits).where(and(eq(visits.seriesId, o.seriesId), ne(visits.status, "cancelled"), sql`${visits.date} is not null`));
    o = { ...o, dates: (await skipAdjusted(tx, o.companyId, own, o.dates, have.map((v) => v.date!))).dates };
    if (!o.dates.length) return [] as Visit[];
  }
  const t = o.template;
  const [prop] = t.fields.propertyId ? await tx.select({ mapCode: properties.mapCode }).from(properties).where(eq(properties.id, t.fields.propertyId)) : [];
  const trip = await tripChargeCents(o.companyId, prop?.mapCode, tx);
  // Older templates' lines have no treated area: they take their service's.
  const lines = [
    ...(await withTreatedAreas(o.companyId, t.lines.filter((l) => !(l.serviceTypeId == null && l.description === TRIP_CHARGE_LABEL)), tx)),
    ...(trip > 0 ? [{ serviceTypeId: null, description: TRIP_CHARGE_LABEL, quantity: 1, budgetedHours: null, unitPriceCents: trip, taxRate: 0, lawnArea: "whole", lawnAreaSqFt: null, treatedArea: "lawn" as const }] : []),
  ];
  // On a level billing agreement only while it's running (one that ended or was cancelled bills them as usual).
  const level = t.fields.billing === "level" ? await liveAgreement(tx, t.fields.levelAgreementId) : null;
  const billing = { billing: t.fields.billing === "level" && !level ? "invoice" : t.fields.billing, levelAgreementId: level };
  const [{ n }] = await tx.select({ n: max(visits.number) }).from(visits).where(eq(visits.companyId, o.companyId));
  let number = (n ?? 1000) + 1;
  if (o.dates.length) await propertyInService(tx, t.fields.propertyId);
  const rows: Visit[] = [];
  for (const date of o.dates) {
    const [v] = await tx.insert(visits).values({
      ...t.fields, ...billing, custom: t.fields.custom as Visit["custom"], companyId: o.companyId, number: number++, date, endDate: null, seriesId: o.seriesId, repeatLabel: o.label,
      budgetedHours: t.fields.budgetedHours ?? (visitLineHours(lines) || null), totalCents: visitTotal(lines), createdById: o.me,
    }).returning();
    rows.push(v);
  }
  const lineRows = rows.flatMap((v) => lines.map((l, i) => ({
    visitId: v.id, serviceTypeId: l.serviceTypeId, description: l.description, quantity: l.quantity, budgetedHours: l.budgetedHours, unitPriceCents: l.unitPriceCents,
    amountCents: Math.round(l.quantity * l.unitPriceCents), taxRate: l.taxRate, lawnArea: l.lawnArea as "whole", lawnAreaSqFt: l.lawnAreaSqFt, treatedArea: l.treatedArea, sortOrder: i,
  })));
  for (let i = 0; i < lineRows.length; i += 1000) await tx.insert(visitLines).values(lineRows.slice(i, i + 1000));
  const people = rows.flatMap((v) => t.assigneeIds.map((employeeId) => ({ visitId: v.id, employeeId })));
  for (let i = 0; i < people.length; i += 1000) await tx.insert(visitAssignees).values(people.slice(i, i + 1000));
  // With its truck's usual people, each one takes the truck's people for its own day (a helper added, someone off).
  await followTruckDay(tx, o.companyId, rows.map((v) => ({ visitId: v.id, crewId: v.crewId, from: null, to: v.date })));
  // The forms still offered (a form deleted since is left off).
  const forms = t.formIds.length ? await tx.select().from(visitForms).where(and(eq(visitForms.companyId, o.companyId), inArray(visitForms.id, t.formIds))) : [];
  if (forms.length) await syncVisitForms(tx, o.companyId, rows.map((v) => v.id), forms);
  return rows;
}

/** How far a series' work orders are made when they're made from `start` on: the end date, a year ahead, or the last one made. */
function madeThrough(start: string, rule: VisitRule, dates: string[]) {
  if (rule.end === "count") return dates[dates.length - 1] ?? start;
  if (dates.length >= VISIT_REPEAT_MAX) return dates[dates.length - 1];
  return rule.end === "date" && rule.until ? rule.until : plusDays(start, VISIT_SERIES_HORIZON_DAYS);
}

/** A new series' row, once its work orders are made. */
export async function createSeriesRow(tx: Tx, o: { companyId: string; seriesId: string; customerId: string; start: string; rule: VisitRule; offMonths: number[]; dates: string[]; template: VisitTemplate; label: string; skips?: SeriesSkips | null }) {
  await tx.insert(visitSeries).values({
    id: o.seriesId, companyId: o.companyId, customerId: o.customerId, rule: o.rule, offMonths: o.offMonths, startDate: o.start,
    generatedThrough: madeThrough(o.start, o.rule, o.dates), template: o.template, label: o.label,
    ...(o.skips ? { skipDates: [...new Set(o.skips.skipDates)].sort(), skipHolidays: o.skips.skipHolidays, skipMove: o.skips.skipMove } : {}),
  });
}

/**
 * Sets the days a series doesn't work, and deals with the open work orders already made that land on one: each
 * moves to the next working day, or is taken off, as the series says. Work orders started, done, skipped or on an
 * invoice stay as they are. With `apply` off it only says what would happen.
 */
export async function setSeriesSkips(companyId: string, seriesId: string, skips: SeriesSkips, opts: { apply: boolean }) {
  return db.transaction(async (tx) => {
    await ensureSeries(tx, companyId, seriesId);
    const today = await companyToday(companyId);
    const clean: SeriesSkips = { skipDates: [...new Set(skips.skipDates)].sort(), skipHolidays: skips.skipHolidays, skipMove: skips.skipMove };
    const open = await tx.select({ id: visits.id, date: visits.date, crewId: visits.crewId }).from(visits).where(and(replaceable(seriesId, companyId), gte(visits.date, today))).orderBy(asc(visits.date));
    const all = await tx.select({ id: visits.id, date: visits.date }).from(visits).where(and(eq(visits.seriesId, seriesId), eq(visits.companyId, companyId), ne(visits.status, "cancelled"), sql`${visits.date} is not null`));
    const dates = open.map((v) => v.date!);
    const blocked = await seriesBlocked(tx, companyId, clean, dates);
    const hit = open.filter((v) => blocked(v.date!));
    // Where each one that's hit goes: the rest of the series' dates are taken already.
    const r = applySeriesSkips(hit.map((v) => v.date!), blocked, clean.skipMove, all.filter((v) => !hit.some((h) => h.id === v.id)).map((v) => v.date!));
    const to = new Map(r.moved.map((m) => [m.from, m.to]));
    const moved = hit.filter((v) => to.has(v.date!)).map((v) => ({ id: v.id, crewId: v.crewId, from: v.date!, to: to.get(v.date!)! }));
    const removed = hit.filter((v) => !to.has(v.date!)).map((v) => ({ id: v.id, date: v.date! }));
    if (opts.apply) {
      for (const m of moved) await tx.update(visits).set({ date: m.to, updatedAt: new Date() }).where(eq(visits.id, m.id));
      await followTruckDay(tx, companyId, moved.map((m) => ({ visitId: m.id, crewId: m.crewId, from: m.from, to: m.to })));
      if (removed.length) await tx.delete(visits).where(inArray(visits.id, removed.map((x) => x.id)));
      await tx.update(visitSeries).set(clean).where(eq(visitSeries.id, seriesId));
    }
    return { moved: moved.map(({ from, to: t }) => ({ from, to: t })), removed: removed.map((x) => x.date), ...clean };
  });
}

/**
 * A series' row. One made before series had rows gets one now, worked out from its work orders: how often from
 * the label they carry, ending on its last date, copying its latest work order.
 */
export async function ensureSeries(tx: Tx, companyId: string, seriesId: string): Promise<Series> {
  const [s] = await tx.select().from(visitSeries).where(and(eq(visitSeries.id, seriesId), eq(visitSeries.companyId, companyId)));
  if (s) return s;
  const vs = await tx.select().from(visits).where(and(eq(visits.seriesId, seriesId), eq(visits.companyId, companyId))).orderBy(asc(visits.date));
  if (!vs.length) throw new HttpError(404, "That series isn't there any more");
  const dated = vs.filter((v) => v.date);
  const start = dated[0]?.date ?? (await companyToday(companyId));
  const last = dated[dated.length - 1]?.date ?? start;
  const was = parseRepeatLabel(vs[0].repeatLabel);
  const rule = legacyVisitRule(start, was?.unit ?? "week", was?.every ?? 1, last > start ? last : plusDays(start, 1));
  const template = await templateFromVisit(tx, (dated[dated.length - 1] ?? vs[vs.length - 1]).id);
  await tx.insert(visitSeries).values({
    id: seriesId, companyId, customerId: vs[0].customerId, rule, offMonths: was?.offMonths ?? [], startDate: start, generatedThrough: last, template,
    label: vs[0].repeatLabel ?? describeVisitRule(start, rule, was?.offMonths ?? []),
  }).onConflictDoNothing();
  const [made] = await tx.select().from(visitSeries).where(eq(visitSeries.id, seriesId));
  return made;
}

/* ───────────── Top-up ───────────── */

/**
 * Makes the next stretch of series with no end date (and long ones ending on a date): their work orders are kept
 * made a year ahead. Run by the scheduler; cheap when nothing is due. Paused and stopped series are left alone.
 */
export async function topUpVisitSeries(now = new Date()) {
  const due = await db.select().from(visitSeries).where(and(
    isNull(visitSeries.stoppedAt), isNull(visitSeries.pausedAt),
    sql`${visitSeries.rule}->>'end' <> 'count'`,
    sql`${visitSeries.generatedThrough} < (${now.toISOString().slice(0, 10)}::date + 335)`,
  )).limit(200);
  let made = 0;
  for (const s of due) {
    const today = await companyToday(s.companyId);
    const r = normalizeRule(s.startDate, s.rule);
    const horizon = plusDays(today, VISIT_SERIES_HORIZON_DAYS);
    const through = r.end === "date" && r.until ? (r.until < horizon ? r.until : horizon) : horizon;
    if (through <= s.generatedThrough) {
      if (r.end === "date") await db.update(visitSeries).set({ stoppedAt: now }).where(eq(visitSeries.id, s.id));
      continue;
    }
    const dates = seriesDates(s.startDate, r, s.offMonths, { through, after: s.generatedThrough });
    const next = dates.length >= VISIT_REPEAT_MAX ? dates[dates.length - 1] : through;
    await db.transaction(async (tx) => {
      const rows = await makeFromTemplate(tx, { companyId: s.companyId, seriesId: s.id, label: s.label, template: s.template, dates: dates.map((d) => plusDays(d, s.shiftDays)), me: null });
      made += rows.length;
      await tx.update(visitSeries).set({ generatedThrough: next }).where(eq(visitSeries.id, s.id));
    });
  }
  return made;
}

/* ───────────── Changing a series ───────────── */

export interface ChangeResult {
  /** "end": only how it ends changed (more made, or extras taken off); "replace": how often changed, from a date. */
  mode: "end" | "replace" | "same";
  removed: number; made: number;
  /** The first and last work orders the series will have from now (after the change). */
  first: string | null; last: string | null;
  label: string; end: string;
}

/** Whether two off-season lists are the same months. */
const sameMonths = (a: number[], b: number[]) => [...a].sort().join() === [...b].sort().join();

/**
 * What changing a series would do (`apply` false), or does it. Only the end changed: more work orders are made
 * after the last one, or the ones past the new end taken off; the rest are untouched. How often changed: the
 * open work orders from `from` on are replaced by new ones on the new dates.
 */
export async function changeSeries(companyId: string, seriesId: string, change: VisitSeriesChange, opts: { apply: boolean; me: string }): Promise<ChangeResult> {
  return db.transaction(async (tx) => {
    const s = await ensureSeries(tx, companyId, seriesId);
    const today = await companyToday(companyId);
    const rule = normalizeRule(s.startDate, change.rule);
    const cadenceSame = sameCadence(s.startDate, s.rule, rule) && sameMonths(s.offMonths, change.offMonths) && !s.pausedAt;
    const all = await tx.select({ id: visits.id, date: visits.date, status: visits.status }).from(visits).where(and(eq(visits.seriesId, seriesId), eq(visits.companyId, companyId), ne(visits.status, "cancelled"))).orderBy(asc(visits.date));
    const open = await tx.select({ id: visits.id, date: visits.date }).from(visits).where(replaceable(seriesId, companyId)).orderBy(asc(visits.date));
    if (rule.end === "date" && rule.until && daysBetween(today, rule.until) > VISIT_REPEAT_MAX_DAYS) throw new HttpError(400, "A series with an end date can end up to three years from today. Pick no end date for longer");
    if (rule.end === "count" && (!rule.count || rule.count > VISIT_REPEAT_MAX)) throw new HttpError(400, `Pick between 1 and ${VISIT_REPEAT_MAX} work orders`);

    if (cadenceSame) {
      let remove: string[] = [];
      let dates: string[] = [];
      let through = s.generatedThrough;
      const lastActual = all.filter((v) => v.date).map((v) => v.date!).pop() ?? null;
      if (rule.end === "date") {
        if (!rule.until) throw new HttpError(400, "Pick the last date it repeats");
        if (rule.until < s.startDate) throw new HttpError(400, "Pick a last date after the series started");
        remove = open.filter((v) => v.date! > rule.until!).map((v) => v.id);
        dates = seriesDates(s.startDate, rule, s.offMonths, { through: rule.until, after: s.generatedThrough }).map((d) => plusDays(d, s.shiftDays)).filter((d) => d <= rule.until! && (!lastActual || d > lastActual));
        through = dates.length >= VISIT_REPEAT_MAX ? dates[dates.length - 1] : rule.until > s.generatedThrough ? rule.until : rule.until;
      } else if (rule.end === "never") {
        const target = plusDays(today, VISIT_SERIES_HORIZON_DAYS);
        if (target > s.generatedThrough) {
          dates = seriesDates(s.startDate, rule, s.offMonths, { through: target, after: s.generatedThrough }).map((d) => plusDays(d, s.shiftDays)).filter((d) => !lastActual || d > lastActual);
          through = dates.length >= VISIT_REPEAT_MAX ? dates[dates.length - 1] : target;
        }
      } else {
        const have = all.length;
        const want = rule.count!;
        if (want < have) remove = open.slice(-(have - want)).map((v) => v.id).slice(0, have - want);
        else if (want > have) {
          dates = seriesDates(s.startDate, { ...rule, end: "never" }, s.offMonths, { through: FAR, after: s.generatedThrough, max: want - have }).map((d) => plusDays(d, s.shiftDays)).filter((d) => !lastActual || d > lastActual);
          through = dates[dates.length - 1] ?? s.generatedThrough;
        }
      }
      const keptDates = all.filter((v) => v.date && !remove.includes(v.id)).map((v) => v.date!);
      const future = [...keptDates, ...dates].filter((d) => d >= today).sort();
      const label = describeVisitRule(s.startDate, rule, s.offMonths);
      if (opts.apply) {
        if (remove.length) await tx.delete(visits).where(inArray(visits.id, remove));
        await makeFromTemplate(tx, { companyId, seriesId, label: s.label, template: s.template, dates, me: opts.me });
        await tx.update(visitSeries).set({ rule, generatedThrough: through, stoppedAt: null }).where(eq(visitSeries.id, seriesId));
      }
      return { mode: remove.length || dates.length ? "end" : "same", removed: remove.length, made: dates.length, first: future[0] ?? null, last: future[future.length - 1] ?? null, label, end: describeVisitEnd(rule) };
    }

    // How often changed (or a paused series changed): from `from` on, the open work orders make way for new ones.
    if (change.from < today) throw new HttpError(400, "Pick today or a later date for the change to start");
    const fresh = normalizeRule(change.from, change.rule);
    const problems = seriesRuleProblems(change.from, fresh, change.offMonths);
    if (problems.length) throw new HttpError(400, problems[0].message);
    const remove = open.filter((v) => v.date! >= change.from).map((v) => v.id);
    const dates = seriesDates(change.from, fresh, change.offMonths);
    const label = describeVisitRule(change.from, fresh, change.offMonths);
    let template = s.template;
    if (change.templateVisitId) {
      const [mine] = await tx.select({ id: visits.id }).from(visits).where(and(eq(visits.id, change.templateVisitId), eq(visits.seriesId, seriesId)));
      if (!mine) throw new HttpError(400, "That work order isn't in this series");
      template = await templateFromVisit(tx, mine.id);
    }
    const kept = all.filter((v) => v.date && v.date >= today && !remove.includes(v.id) && (v.status === "open" || v.status === "on_site")).map((v) => v.date!);
    const future = [...kept, ...dates].sort();
    if (opts.apply) {
      if (remove.length) await tx.delete(visits).where(inArray(visits.id, remove));
      await makeFromTemplate(tx, { companyId, seriesId, label, template, dates, me: opts.me });
      await tx.update(visitSeries).set({
        rule: fresh, offMonths: change.offMonths, startDate: change.from, shiftDays: 0, generatedThrough: madeThrough(change.from, fresh, dates), template, label,
        pausedAt: null, pausedFrom: null, stoppedAt: null,
      }).where(eq(visitSeries.id, seriesId));
    }
    return { mode: "replace", removed: remove.length, made: dates.length, first: future[0] ?? null, last: future[future.length - 1] ?? null, label, end: describeVisitEnd(fresh) };
  });
}

/** Pauses a series from a date: its open work orders from then on are taken off, and no more are made until it's resumed. */
export async function pauseSeries(companyId: string, seriesId: string, from: string) {
  return db.transaction(async (tx) => {
    const s = await ensureSeries(tx, companyId, seriesId);
    if (s.pausedAt) throw new HttpError(400, "This series is already paused");
    if (from < (await companyToday(companyId))) throw new HttpError(400, "Pick today or a later date to pause from");
    const gone = await tx.delete(visits).where(and(replaceable(seriesId, companyId), gte(visits.date, from))).returning({ id: visits.id });
    await tx.update(visitSeries).set({ pausedAt: new Date(), pausedFrom: from }).where(eq(visitSeries.id, seriesId));
    return { removed: gone.length };
  });
}

/** Resumes a paused series from a date: its work orders are made again from then, the way it repeats. */
export async function resumeSeries(companyId: string, seriesId: string, from: string, me: string) {
  return db.transaction(async (tx) => {
    const s = await ensureSeries(tx, companyId, seriesId);
    if (!s.pausedAt) throw new HttpError(400, "This series isn't paused");
    if (from < (await companyToday(companyId))) throw new HttpError(400, "Pick today or a later date to start again");
    return startAgain(tx, s, from, me);
  });
}

/**
 * A series' work orders made again from a date, the way it repeats (a series of N makes the ones it still has to make).
 * It's running again afterwards: not paused, not stopped. Used to resume a paused one, and to bring back one that was
 * stopped when its customer or property was cancelled.
 */
export async function startAgain(tx: Tx, s: Series, from: string, me: string | null) {
  const base = normalizeRule(s.startDate, s.rule);
  if (base.end === "date" && base.until && base.until < from) throw new HttpError(400, `This series ended on ${base.until}. Change how it ends (for example, no end date) to carry on`);
  const have = (await tx.select({ n: sql<number>`count(*)::int` }).from(visits).where(and(eq(visits.seriesId, s.id), eq(visits.companyId, s.companyId), ne(visits.status, "cancelled"))))[0].n;
  const rule = base.end === "count" ? { ...base, count: Math.max(0, (base.count ?? 0) - have) } : base;
  const dates = rule.end === "count" && !rule.count ? [] : seriesDates(from, rule, s.offMonths);
  await makeFromTemplate(tx, { companyId: s.companyId, seriesId: s.id, label: s.label, template: s.template, dates, me });
  await tx.update(visitSeries).set({ startDate: from, shiftDays: 0, rule: base, generatedThrough: madeThrough(from, rule, dates), pausedAt: null, pausedFrom: null, stoppedAt: null, cancellationId: null }).where(eq(visitSeries.id, s.id));
  return { made: dates.length, first: dates[0] ?? null };
}

/**
 * "This and later" changed the series' work orders: new ones copy that change, and a moved date moves the dates
 * still to be made by as many days.
 */
export async function seriesEdited(tx: Tx, companyId: string, seriesId: string, visitId: string, shift: number) {
  const s = await ensureSeries(tx, companyId, seriesId);
  await tx.update(visitSeries).set({ template: await templateFromVisit(tx, visitId), shiftDays: s.shiftDays + shift }).where(eq(visitSeries.id, seriesId));
}

/** "Delete this and later": nothing more is made. */
export async function seriesStopped(companyId: string, seriesId: string) {
  await db.update(visitSeries).set({ stoppedAt: new Date() }).where(and(eq(visitSeries.id, seriesId), eq(visitSeries.companyId, companyId)));
}

/* ───────────── Looking at series ───────────── */

export interface SeriesInfo {
  id: string; label: string; rule: VisitRule; offMonths: number[]; startDate: string; end: string;
  customer: { id: string; name: string } | null; title: string; propertyId: string | null;
  lines: { serviceTypeId: string | null; description: string; quantity: number; unitPriceCents: number }[];
  levelAgreementId: string | null;
  paused: { at: string; from: string | null } | null; stopped: boolean;
  /** Its open work orders from today on. */
  left: number; next: { id: string; number: number; date: string } | null; lastDate: string | null;
  /** Ends within 30 days and makes no more; or has ended. */
  endingSoon: boolean; ended: boolean;
  /** The days it doesn't work. */
  skipDates: string[]; skipHolidays: boolean; skipMove: boolean;
}

/** One series, as the work order page and the customer page show it. */
export async function seriesInfo(companyId: string, seriesId: string, today?: string): Promise<SeriesInfo> {
  const s = await db.transaction((tx) => ensureSeries(tx, companyId, seriesId));
  const day = today ?? (await companyToday(companyId));
  const rows = await db.select({ id: visits.id, number: visits.number, date: visits.date, status: visits.status, title: visits.title, customerId: visits.customerId })
    .from(visits).where(and(eq(visits.seriesId, seriesId), eq(visits.companyId, companyId))).orderBy(asc(visits.date));
  const upcoming = rows.filter((v) => v.date && v.date >= day && (v.status === "open" || v.status === "on_site"));
  const r = normalizeRule(s.startDate, s.rule);
  const [c] = s.customerId ? await db.select().from(customers).where(eq(customers.id, s.customerId)) : [];
  const last = upcoming[upcoming.length - 1]?.date ?? null;
  // More still to come: a series with no end date, or one ending on a date that isn't all made yet.
  const moreToCome = !s.stoppedAt && !s.pausedAt && (r.end === "never" || (r.end === "date" && !!r.until && s.generatedThrough < r.until));
  const ended = !s.pausedAt && !upcoming.length && !moreToCome;
  return {
    id: s.id, label: s.label, rule: r, offMonths: s.offMonths, startDate: s.startDate, end: describeVisitEnd(r),
    customer: c ? { id: c.id, name: customerName(c) } : null, title: s.template.fields.title, propertyId: s.template.fields.propertyId,
    /** What each one does (for "Bill With Level Billing"), and the agreement it's billed by. */
    lines: s.template.lines.map((l) => ({ serviceTypeId: l.serviceTypeId, description: l.description, quantity: l.quantity, unitPriceCents: l.unitPriceCents })),
    levelAgreementId: s.template.fields.billing === "level" ? s.template.fields.levelAgreementId ?? null : null,
    paused: s.pausedAt ? { at: s.pausedAt.toISOString(), from: s.pausedFrom } : null, stopped: !!s.stoppedAt,
    left: upcoming.length, next: upcoming[0]?.date ? { id: upcoming[0].id, number: upcoming[0].number, date: upcoming[0].date } : null, lastDate: last,
    endingSoon: !s.pausedAt && !moreToCome && !!last && daysBetween(day, last) <= VISIT_SERIES_ENDING_DAYS, ended,
    skipDates: s.skipDates, skipHolidays: s.skipHolidays, skipMove: s.skipMove,
  };
}

/** A customer's series: the ones still running, paused, or ending; ones long over are left out. */
export async function customerSeries(companyId: string, customerId: string, o: { propertyId?: string } = {}) {
  const today = await companyToday(companyId);
  // A property's: the series made for it (whoever pays), by the property on its template.
  const mine = o.propertyId ? sql`${visitSeries.template}->'fields'->>'propertyId' = ${o.propertyId}` : eq(visitSeries.customerId, customerId);
  const ids = new Set((await db.select({ id: visitSeries.id }).from(visitSeries).where(and(eq(visitSeries.companyId, companyId), mine))).map((r) => r.id));
  // Older series (no row yet) that still have work orders coming.
  const theirs = o.propertyId ? eq(visits.propertyId, o.propertyId) : eq(visits.customerId, customerId);
  for (const r of await db.selectDistinct({ id: visits.seriesId }).from(visits).where(and(eq(visits.companyId, companyId), theirs, sql`${visits.seriesId} is not null`, gte(visits.date, today)))) if (r.id) ids.add(r.id);
  const out: SeriesInfo[] = [];
  for (const id of ids) {
    const info = await seriesInfo(companyId, id, today).catch(() => null);
    if (info && (info.left || info.paused || !info.ended)) out.push(info);
  }
  return out.sort((a, b) => (a.next?.date ?? "9999").localeCompare(b.next?.date ?? "9999"));
}

/** Series whose last work order is within 30 days and that make no more (for My Day). */
export async function seriesEndingSoon(companyId: string) {
  const today = await companyToday(companyId);
  const soon = plusDays(today, VISIT_SERIES_ENDING_DAYS);
  const rows = await db.select({ id: visits.seriesId, last: sql<string>`max(${visits.date})` }).from(visits)
    .where(and(eq(visits.companyId, companyId), sql`${visits.seriesId} is not null`, or(eq(visits.status, "open"), eq(visits.status, "on_site")), gte(visits.date, today)))
    .groupBy(visits.seriesId).having(sql`max(${visits.date}) <= ${soon}`);
  const out: SeriesInfo[] = [];
  for (const r of rows) {
    if (!r.id) continue;
    const info = await seriesInfo(companyId, r.id, today).catch(() => null);
    if (info?.endingSoon) out.push(info);
  }
  return out.sort((a, b) => (a.lastDate ?? "").localeCompare(b.lastDate ?? ""));
}
