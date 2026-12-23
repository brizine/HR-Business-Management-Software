/**
 * Pre visit notifications: customers who asked (Text ahead, Email ahead, Call ahead on the customer, or the
 * property's own setting) hear about tomorrow's work **the day before**, not the moment it's put on the board.
 *
 * The day, in company time (Settings → Pre visit notifications):
 * - the **daily send** (3:00 PM): tomorrow's board as it stands then; every open, confirmed work order on it whose
 *   customer hasn't been told about that day is queued and sent;
 * - the office keeps adjusting; anything put on tomorrow after that shows as "not yet told" on the board, where
 *   **Send now** tells them (and marks them, so the automatic sends never repeat it);
 * - the **sweep** (7:30 PM): the safety net, same as the daily send, for what's still not told;
 * - **quiet hours** (8 PM – 8 AM): nothing goes out; what's queued waits for the morning, unless an admin sends now
 *   with the override, which is recorded. A **hold** on a day ("still working on tomorrow") skips the automatic
 *   sends until quiet hours begin, when it ends by itself.
 *
 * Moves: a customer already told about a day hears once that it moved (the office's Reschedule / Moved for the
 * weather / Moved at your request wording) or went back to the waiting list, right away outside quiet hours.
 * Customers not yet told hear nothing: the evening before the new day tells them. Work put on **today's** board
 * is told right away (outside quiet hours); there is no evening before left.
 *
 * Each notice is a row in previsit_notices (what, for which day, when sent, by whom, what happened); the visit's
 * notified_for says which day its customer was told about.
 */
import { and, asc, eq, inArray, isNull, sql } from "drizzle-orm";
import { PREVISIT_DEFAULTS, customerName, inQuietHours, previsitSettingsSchema, type PrevisitChange, type PrevisitSettings } from "@crewdesk/shared";
import { db } from "../db";
import { companies, customers, employees, previsitDays, previsitNotices, properties, visits } from "../db/schema";
import { HttpError } from "./errors";
import { eventDayText } from "./templates";
import { addDaysYmd, localParts, zonedTime } from "./tz";
import { visitTeller, type Told, type VisitNotice } from "./visitNotices";

type Tx = Pick<typeof db, "select" | "insert" | "update" | "delete">;

export async function previsitSettings(companyId: string): Promise<PrevisitSettings & { tz: string }> {
  const [co] = await db.select({ p: companies.previsit, tz: companies.timezone }).from(companies).where(eq(companies.id, companyId));
  const parsed = previsitSettingsSchema.safeParse({ ...PREVISIT_DEFAULTS, ...(co?.p ?? {}) });
  return { ...(parsed.success ? parsed.data : PREVISIT_DEFAULTS), tz: co?.tz ?? "America/Chicago" };
}

/** Whether customers may be messaged now: outside quiet hours, or by an admin's override. */
export function quietNow(s: PrevisitSettings & { tz: string }, now = new Date()) {
  return inQuietHours(s.quiet, now, s.tz);
}

/** The clock the company reads now: its date, and tomorrow. */
function clock(s: { tz: string }, now: Date) {
  const p = localParts(now, s.tz);
  const hhmm = `${String(Math.floor(p.minutes / 60)).padStart(2, "0")}:${String(p.minutes % 60).padStart(2, "0")}`;
  return { today: p.date, tomorrow: addDaysYmd(p.date, 1), time: hhmm, minutes: p.minutes };
}

/** Someone at the property asked to hear: the customer (the property's own setting first), or a contact ticked for service notifications (a tenant, say). */
const someoneAsked = sql`(coalesce((select nullif(p.notify_before, '') from properties p where p.id = ${visits.propertyId}), (select c.notify_before from customers c where c.id = ${visits.customerId}), 'none') <> 'none'
  or exists (select 1 from property_contacts pc where pc.property_id = ${visits.propertyId} and pc.notify and pc.end_date is null)
  or exists (select 1 from customer_contacts cc where cc.customer_id = ${visits.customerId} and cc.notify))`;

/**
 * The work orders on a day to send the day's notice for: open, dated, not pending dispatch, someone asked, and the
 * day's "scheduled" notice hasn't gone since it was put on the day (a "moved" notice earlier told them the date, but
 * the evening before still reminds them; moved off and back on, they're told again).
 */
async function untold(tx: Tx, companyId: string, date: string) {
  return tx.select({ id: visits.id }).from(visits).where(and(
    eq(visits.companyId, companyId), eq(visits.date, date), eq(visits.status, "open"), eq(visits.pendingDispatch, false),
    // Nothing waiting to go for it.
    sql`not exists (select 1 from previsit_notices n where n.visit_id = ${visits.id} and n.sent_at is null)`,
    // Not told about this day with the last thing they heard for it being the day's notice (a move's wording, even "Reschedule", isn't it: the evening before still comes).
    sql`not coalesce(${visits.notifiedFor} = ${date} and (select n.change = 'scheduled' and n.source <> 'move' from previsit_notices n where n.visit_id = ${visits.id} and n.for_date = ${date} and n.sent_at is not null and n.skipped is null order by n.sent_at desc limit 1), false)`,
    someoneAsked,
  ));
}

/**
 * Queue a notice for a work order. One waiting notice per work order: a newer change replaces an older one not yet
 * sent (moved twice before anyone heard: they hear the latest).
 */
export async function queueNotice(tx: Tx, o: { companyId: string; visitId: string; change: PrevisitChange; forDate: string | null; vars?: Record<string, string>; source: string; by?: string | null }) {
  const waiting = await tx.select({ id: previsitNotices.id }).from(previsitNotices).where(and(eq(previsitNotices.visitId, o.visitId), isNull(previsitNotices.sentAt)));
  if (waiting.length) {
    await tx.update(previsitNotices).set({ change: o.change, forDate: o.forDate, vars: o.vars ?? null, source: o.source, queuedBy: o.by ?? null, queuedAt: new Date() }).where(inArray(previsitNotices.id, waiting.map((w) => w.id)));
    return waiting[0].id;
  }
  const [n] = await tx.insert(previsitNotices).values({ companyId: o.companyId, visitId: o.visitId, change: o.change, forDate: o.forDate, vars: o.vars ?? null, source: o.source, queuedBy: o.by ?? null }).returning({ id: previsitNotices.id });
  return n.id;
}

/**
 * A work order's day changed (or it went back to the waiting list): what, if anything, its customer should hear now.
 * `wasTold`: the day they'd been told about (visits.notifiedFor before the change). Rules:
 * - they'd been told about the old day → "moved" (with the office's wording: weather, their request, plain
 *   reschedule) or "put off" (back to the waiting list), sent right away outside quiet hours;
 * - the new day is today → "scheduled" right away (no evening before is left);
 * - otherwise nothing now: the evening before the new day tells them.
 * Clears notifiedFor; a moved notice to a day further off than tomorrow still leaves them to be told the evening before.
 */
export async function onDayChange(tx: Tx, o: {
  companyId: string; by: string | null;
  rows: { visitId: string; from: string | null; to: string | null; wasTold: string | null; pending?: boolean }[];
  /** The wording for a move: scheduled (Reschedule), moved (the weather), request (at their request). */
  message?: PrevisitChange | "scheduled";
  reason?: string;
}) {
  if (!o.rows.length) return { queued: 0 };
  const s = await previsitSettings(o.companyId);
  const { today } = clock(s, new Date());
  let queued = 0;
  for (const r of o.rows) {
    if (r.to === r.from) continue;
    const vars: Record<string, string> = {};
    if (r.from) vars.EVENT_PREVIOUS_DATE = eventDayText(r.from);
    if (o.reason) vars.EVENT_CHANGE_REASON = o.reason;
    if (r.wasTold && r.wasTold === r.from && !r.pending) {
      // They were told about that day: say it moved, or that it's off for now.
      // The wording asked for ("Reschedule" unless another), or "put off" for the waiting list.
      const change: PrevisitChange = r.to ? (o.message ?? "scheduled") : "put_off";
      if (change === "moved" && !vars.EVENT_CHANGE_REASON) vars.EVENT_CHANGE_REASON = "a change to the schedule";
      await queueNotice(tx, { companyId: o.companyId, visitId: r.visitId, change, forDate: r.to, vars, source: "move", by: o.by });
      queued++;
    } else if (r.to && r.to <= today && !r.pending) {
      // On today's board: no evening before is left, so they hear now.
      await queueNotice(tx, { companyId: o.companyId, visitId: r.visitId, change: "scheduled", forDate: r.to, vars: {}, source: "same_day", by: o.by });
      queued++;
    }
    await tx.update(visits).set({ notifiedFor: null }).where(eq(visits.id, r.visitId));
  }
  return { queued };
}

/** How a caller wants a move told: who did it, the wording (Reschedule, the weather, their request) and the reason phrase. */
export type PrevisitTell = { by?: string | null; message?: PrevisitChange | "scheduled"; reason?: string };

/** The notifiedFor of each work order, before a change. */
export async function toldDays(tx: Tx, visitIds: string[]) {
  if (!visitIds.length) return new Map<string, string | null>();
  const rows = await tx.select({ id: visits.id, told: visits.notifiedFor, date: visits.date, pending: visits.pendingDispatch }).from(visits).where(inArray(visits.id, visitIds));
  return new Map(rows.map((r) => [r.id, r.told]));
}

/** Send every waiting notice whose time has come. `force`: inside quiet hours too (an admin's override). Returns who heard. */
export async function flush(companyId: string, o: { by?: string | null; force?: boolean; ids?: string[]; now?: Date } = {}): Promise<Told & { sent: number; skipped: number }> {
  const s = await previsitSettings(companyId);
  const now = o.now ?? new Date();
  const quiet = quietNow(s, now);
  // Quiet hours: nothing goes, unless an admin says so; or, when emails are exempt, only the emails go.
  const onlyEmail = quiet && !o.force && !s.quietEmail;
  if (quiet && !o.force && s.quietEmail) return { texted: 0, notTexted: 0, emailed: 0, notEmailed: 0, toCall: [], sent: 0, skipped: 0 };
  const { today } = clock(s, now);
  const due = await db.select({ n: previsitNotices, v: { id: visits.id, date: visits.date, status: visits.status, customerId: visits.customerId, propertyId: visits.propertyId, pending: visits.pendingDispatch } })
    .from(previsitNotices).innerJoin(visits, eq(visits.id, previsitNotices.visitId))
    .where(and(eq(previsitNotices.companyId, companyId), isNull(previsitNotices.sentAt), ...(o.ids?.length ? [inArray(previsitNotices.id, o.ids)] : [])))
    .orderBy(asc(previsitNotices.queuedAt));
  const teller = visitTeller(companyId, o.by ?? null);
  let sent = 0, skipped = 0;
  for (const { n, v } of due) {
    // No longer worth saying: the work order is done, cancelled, or the day it tells of has passed.
    const stale = v.status !== "open" && n.change !== "put_off" ? "work order is not open" : n.forDate && n.forDate < today ? "day passed" : n.change !== "put_off" && n.forDate && v.date !== n.forDate ? "moved again" : null;
    if (stale) { await db.update(previsitNotices).set({ sentAt: now, skipped: stale }).where(eq(previsitNotices.id, n.id)); skipped++; continue; }
    const [c] = await db.select({ id: customers.id, kind: customers.kind, firstName: customers.firstName, lastName: customers.lastName, companyName: customers.companyName, notifyBefore: customers.notifyBefore }).from(customers).where(eq(customers.id, v.customerId));
    const cust = c ? { id: c.id, name: customerName(c), notifyBefore: c.notifyBefore } : null;
    const [prop] = v.propertyId ? await db.select({ p: properties.notifyBefore }).from(properties).where(eq(properties.id, v.propertyId)) : [];
    const pref = prop?.p ?? cust?.notifyBefore ?? "none";
    if (onlyEmail && pref !== "email") continue;
    const before = { ...teller.told, toCall: [...teller.told.toCall] };
    const notice: VisitNotice = { change: n.change as PrevisitChange, visitId: v.id, vars: n.vars ?? undefined };
    if (cust && pref !== "none") await teller.tell(pref, cust, notice);
    // The property's contacts ticked for service notifications hear too, each their own way, whatever the customer chose.
    await teller.tellContacts(v.propertyId, notice);
    const t = teller.told;
    const result = { texted: t.texted - before.texted, emailed: t.emailed - before.emailed, notTexted: t.notTexted - before.notTexted, notEmailed: t.notEmailed - before.notEmailed, call: t.toCall.length > before.toCall.length, pref };
    await db.update(previsitNotices).set({ sentAt: now, sentBy: o.by ?? null, override: !!(quiet && o.force), result }).where(eq(previsitNotices.id, n.id));
    // They know the day now (so a later move or put-off is told); the evening-before "scheduled" notice still comes unless this was one.
    if (n.forDate) await db.update(visits).set({ notifiedFor: n.forDate }).where(eq(visits.id, v.id));
    sent++;
  }
  return { ...teller.told, sent, skipped };
}

/** Queue "scheduled" for everyone on a day not yet told about it. */
async function queueDay(companyId: string, date: string, source: string, by: string | null) {
  const rows = await untold(db, companyId, date);
  for (const r of rows) await queueNotice(db, { companyId, visitId: r.id, change: "scheduled", forDate: date, vars: {}, source, by });
  return rows.length;
}

/**
 * The clockwork, every minute: for each company, the daily send and the sweep for tomorrow when their time has
 * come (unless the day is held), then everything due goes out, outside quiet hours.
 */
export async function runPrevisit(now = new Date(), onlyCompany?: string) {
  const cos = await db.select({ id: companies.id }).from(companies).where(onlyCompany ? eq(companies.id, onlyCompany) : undefined);
  for (const co of cos) {
    try {
      const s = await previsitSettings(co.id);
      if (s.enabled) {
        const c = clock(s, now);
        const [day] = await db.select().from(previsitDays).where(and(eq(previsitDays.companyId, co.id), eq(previsitDays.date, c.tomorrow)));
        const held = !!day?.heldUntil && day.heldUntil > now;
        if (!held && c.time >= s.sendAt && !day?.autoAt) {
          await queueDay(co.id, c.tomorrow, "auto", null);
          await db.insert(previsitDays).values({ companyId: co.id, date: c.tomorrow, autoAt: now }).onConflictDoUpdate({ target: [previsitDays.companyId, previsitDays.date], set: { autoAt: now } });
        }
        if (!held && c.time >= s.sweepAt && !day?.sweepAt && !quietNow(s, now)) {
          await queueDay(co.id, c.tomorrow, "sweep", null);
          await db.insert(previsitDays).values({ companyId: co.id, date: c.tomorrow, sweepAt: now }).onConflictDoUpdate({ target: [previsitDays.companyId, previsitDays.date], set: { sweepAt: now } });
        }
      }
      await flush(co.id, { now });
    } catch (err) {
      console.error("pre visit notifications failed", co.id, err);
    }
  }
}

/** Send now: the day's notices to everyone not yet told, right away. Inside quiet hours only with `override` (an admin). */
export async function sendNow(companyId: string, by: string, o: { date: string; override: boolean; admin: boolean; now?: Date }) {
  const s = await previsitSettings(companyId);
  const now = o.now ?? new Date();
  const quiet = quietNow(s, now);
  if (quiet && !o.override) throw new HttpError(409, `It's quiet hours (${fmtClock(s.quiet.start)} – ${fmtClock(s.quiet.end)}). An admin can send anyway.`);
  if (quiet && !o.admin) throw new HttpError(403, "Only an admin can send during quiet hours");
  const queued = await queueDay(companyId, o.date, "now", by);
  const told = await flush(companyId, { by, force: quiet && o.override, now });
  return { queued, ...told, quiet };
}

/** Hold a day: the automatic sends skip it until quiet hours begin (when the hold ends by itself), or until released. */
export async function holdDay(companyId: string, by: string, date: string, held: boolean) {
  const s = await previsitSettings(companyId);
  const until = held ? zonedTime(clock(s, new Date()).today, s.quiet.start, s.tz) : null;
  const heldUntil = until && until < new Date() ? zonedTime(addDaysYmd(clock(s, new Date()).today, 1), s.quiet.start, s.tz) : until;
  await db.insert(previsitDays).values({ companyId, date, heldUntil, heldBy: held ? by : null })
    .onConflictDoUpdate({ target: [previsitDays.companyId, previsitDays.date], set: { heldUntil, heldBy: held ? by : null } });
  return { held, heldUntil };
}

const fmtClock = (t: string) => { const [h, m] = t.split(":").map(Number); return `${((h + 11) % 12) + 1}:${String(m).padStart(2, "0")} ${h < 12 ? "AM" : "PM"}`; };

/** The board's panel for a day: who's told, who isn't, who to call, and when the automatic sends run. */
export async function previsitDay(companyId: string, date: string) {
  const s = await previsitSettings(companyId);
  const now = new Date();
  const c = clock(s, now);
  const onDay = await db.select({ id: visits.id, told: visits.notifiedFor, pending: visits.pendingDispatch, customerId: visits.customerId, propertyId: visits.propertyId }).from(visits)
    .where(and(eq(visits.companyId, companyId), eq(visits.date, date), eq(visits.status, "open")));
  const ids = onDay.map((v) => v.id);
  const notices = ids.length ? await db.select({ n: previsitNotices, by: employees.firstName, byLast: employees.lastName }).from(previsitNotices).leftJoin(employees, eq(employees.id, previsitNotices.sentBy))
    .where(and(inArray(previsitNotices.visitId, ids), eq(previsitNotices.forDate, date))).orderBy(asc(previsitNotices.queuedAt)) : [];
  const custIds = [...new Set(onDay.map((v) => v.customerId))];
  const custs = custIds.length ? (await db.select({ id: customers.id, kind: customers.kind, firstName: customers.firstName, lastName: customers.lastName, companyName: customers.companyName, pref: customers.notifyBefore }).from(customers).where(inArray(customers.id, custIds))).map((x) => ({ id: x.id, name: customerName(x), pref: x.pref })) : [];
  const propIds = onDay.map((v) => v.propertyId).filter((x): x is string => !!x);
  const props = propIds.length ? await db.select({ id: properties.id, pref: properties.notifyBefore, line: properties.street }).from(properties).where(inArray(properties.id, propIds)) : [];
  const custOf = new Map(custs.map((x) => [x.id, x])), propOf = new Map(props.map((x) => [x.id, x]));
  const prefOf = (v: typeof onDay[number]) => (v.propertyId && propOf.get(v.propertyId)?.pref) || custOf.get(v.customerId)?.pref || "none";
  const asked = new Set((ids.length ? await db.select({ id: visits.id }).from(visits).where(and(inArray(visits.id, ids), someoneAsked)) : []).map((x) => x.id));
  const wantTold = onDay.filter((v) => !v.pending && asked.has(v.id));
  const told = wantTold.filter((v) => v.told === date);
  const toSend = (await untold(db, companyId, date)).length;
  const sentFor = notices.filter((x) => x.n.sentAt && !x.n.skipped);
  const sum = (k: "texted" | "emailed" | "notTexted" | "notEmailed") => sentFor.reduce((a, x) => a + (x.n.result?.[k] ?? 0), 0);
  const toCall = wantTold.filter((v) => prefOf(v) === "call").map((v) => ({ visitId: v.id, name: custOf.get(v.customerId)?.name ?? "—", address: v.propertyId ? propOf.get(v.propertyId)?.line ?? null : null, told: v.told === date }));
  const [day] = await db.select().from(previsitDays).where(and(eq(previsitDays.companyId, companyId), eq(previsitDays.date, date)));
  const lastSent = sentFor.at(-1);
  return {
    date, settings: { enabled: s.enabled, sendAt: s.sendAt, sweepAt: s.sweepAt, quiet: s.quiet }, quietNow: quietNow(s, now), today: c.today, isTomorrow: date === c.tomorrow,
    onDay: onDay.length, pending: onDay.filter((v) => v.pending).length, noNotice: onDay.filter((v) => !v.pending && !asked.has(v.id)).length,
    wantTold: wantTold.length, told: told.length, untold: wantTold.length - told.length, toSend,
    texted: sum("texted"), emailed: sum("emailed"), notTexted: sum("notTexted"), notEmailed: sum("notEmailed"), waiting: notices.filter((x) => !x.n.sentAt).length,
    toCall,
    autoAt: day?.autoAt ?? null, sweepAt: day?.sweepAt ?? null, held: !!day?.heldUntil && day.heldUntil > now, heldUntil: day?.heldUntil ?? null,
    lastSent: lastSent ? { at: lastSent.n.sentAt, by: lastSent.by ? `${lastSent.by} ${lastSent.byLast ?? ""}`.trim() : null, override: lastSent.n.override, source: lastSent.n.source } : null,
  };
}
