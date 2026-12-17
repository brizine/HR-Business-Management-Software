/**
 * The end of the day: the office corrects when a work order was started and finished (what the phone recorded is
 * kept); a callback is its own kind of work order, at no charge, tied to the one it's for; and Close Out Day sorts a
 * day into not done, completed (with times that look wrong, and what isn't invoiced) and skipped, and closes it once
 * nothing is left.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { FastifyInstance } from "fastify";
import { eq } from "drizzle-orm";
import { buildApp } from "../src/app";
import { db, pool } from "../src/db";
import { dayCloseouts, visits } from "../src/db/schema";
import { setPushTransport } from "../src/lib/notify";

let app: FastifyInstance;
const suffix = Date.now();
const email = (n: string) => `${n}-${suffix}@stage5c.test`;
const T: Record<string, string> = {};
const ID: Record<string, string> = {};
let today = "";
const plus = (d: string, n: number) => new Date(Date.parse(`${d}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);
/** A time on a day, in the company's own time (Central): 16:00 UTC is 10 or 11 in the morning there. */
const at = (day: string, hhmm: string) => new Date(`${day}T${hhmm}:00Z`).toISOString();

async function call(method: string, url: string, who: string | null, payload?: unknown) {
  const res = await app.inject({ method: method as never, url, payload: payload as never, headers: who ? { authorization: `Bearer ${T[who]}` } : {} });
  let body: any = null;
  try { body = res.json(); } catch { body = res.rawPayload; }
  return { status: res.statusCode, body };
}
const ok = async (method: string, url: string, who: string | null, payload?: unknown) => { const r = await call(method, url, who, payload); expect(r.status, `${method} ${url}: ${JSON.stringify(r.body).slice(0, 400)}`).toBe(200); return r.body; };
const line = (description: string, cents: number, serviceTypeId?: string) => ({ ...(serviceTypeId ? { serviceTypeId } : {}), description, quantity: 1, unitPriceCents: cents });
const row = async (id: string) => (await db.select().from(visits).where(eq(visits.id, id)))[0];

/** A work order for a customer, made for today and then put on the day it's wanted (past days can't be picked on the form). */
async function workOrder(who: string, title: string, day: string | null, extra: Record<string, unknown> = {}) {
  const v = await ok("POST", "/visits", "office", { title, customerId: ID[who], propertyId: ID[`${who}Home`], date: today, lines: [line("Fertilizer", 5000, ID.fert)], ...extra });
  if (day !== today) await db.update(visits).set({ date: day }).where(eq(visits.id, v.id));
  return v.id as string;
}
/** Completed, with the times the phone would have recorded. */
async function finish(id: string, startedAt: string | null, completedAt: string, who = "tech") {
  await ok("POST", `/visits/${id}/complete`, who);
  await db.update(visits).set({ startedAt: startedAt ? new Date(startedAt) : null, completedAt: new Date(completedAt) }).where(eq(visits.id, id));
}

beforeAll(async () => {
  setPushTransport({ send: async (m) => m.map(() => ({ status: "ok" as const, id: "x" })) });
  app = await buildApp({ logger: false });
  T.owner = (await app.inject({ method: "POST", url: "/auth/signup", payload: { companyName: "Close Co", firstName: "Lee", lastName: "Owner", email: email("owner"), password: "password123" } })).json().token;
  await call("PUT", "/auth/policy", "owner", { twoFactorRequiredFor: "none" });
  await ok("PUT", "/company", "owner", { name: "Close Co", addressLine1: "1 Main", city: "Norman", state: "OK", zip: "73069", phone: "(405) 555-0913", email: "office@stage5c.test", timezone: "America/Chicago" });
  for (const [key, first, role] of [["office", "Oli", "manager"], ["tech", "Tad", "employee"]] as const) {
    ID[key] = (await ok("POST", "/employees", "owner", { firstName: first, lastName: "Field", email: email(key), password: "password123", role })).id;
    T[key] = (await app.inject({ method: "POST", url: "/auth/login", payload: { email: email(key), password: "password123" } })).json().token;
  }
  today = (await ok("GET", "/todos?limit=1", "owner")).today;
  ID.fert = (await ok("POST", "/service-types", "owner", { name: "Fertilizer", pricing: "flat", priceCents: 5000 })).id;
  for (const [k, first] of [["ann", "Ann"], ["bo", "Bo"], ["cy", "Cy"]] as const) {
    const c = await ok("POST", "/customers", "office", { firstName: first, lastName: "Lane", email: email(k), property: { street: `${first.length} ${first} St`, city: "Norman", zip: "73069" } });
    ID[k] = c.id; ID[`${k}Home`] = c.propertyId;
  }
});

afterAll(async () => {
  await app.close();
  await pool.end();
});

describe("stage 5C: correcting times, callbacks and Close Out Day", () => {
  it("the office corrects a finished work order's times; what the phone recorded is kept, and only the first time", async () => {
    const day = plus(today, -3);
    const id = await workOrder("ann", "Round 1", day, { assigneeIds: [ID.tech] });
    // Nothing to correct until it's been started.
    expect((await call("PUT", `/visits/${id}/times`, "office", { startedAt: at(day, "16:00"), completedAt: at(day, "16:30") })).status).toBe(400);
    // The tech never tapped Arrived, and tapped Completed that evening.
    await finish(id, null, at(day, "23:40"));
    const body = { startedAt: at(day, "16:00"), completedAt: at(day, "16:35"), note: "Forgot to tap Arrived" };
    expect((await call("PUT", `/visits/${id}/times`, "tech", body)).status).toBe(403);
    // A finish before the start, one in the future, and a stop longer than a day's work are all refused.
    expect((await call("PUT", `/visits/${id}/times`, "office", { ...body, completedAt: at(day, "15:00") })).body.error).toMatch(/after the start/);
    expect((await call("PUT", `/visits/${id}/times`, "office", { startedAt: at(plus(today, 2), "16:00"), completedAt: at(plus(today, 2), "17:00") })).body.error).toMatch(/future/);
    expect((await call("PUT", `/visits/${id}/times`, "office", { ...body, startedAt: at(plus(day, -1), "10:00") })).body.error).toMatch(/hours on one stop/);
    expect((await call("PUT", `/visits/${id}/times`, "office", { startedAt: body.startedAt })).body.error).toMatch(/finished/);

    const fixed = await ok("PUT", `/visits/${id}/times`, "office", body);
    expect(fixed).toMatchObject({ changed: true, startedAt: body.startedAt, completedAt: body.completedAt, timesNote: "Forgot to tap Arrived", timesEditedBy: "Oli Field", recordedStartedAt: null, recordedCompletedAt: at(day, "23:40") });
    expect(fixed.timesEditedAt).toBeTruthy();
    // The same times again change nothing.
    expect((await ok("PUT", `/visits/${id}/times`, "office", body)).changed).toBe(false);
    // A second correction keeps what the phone first recorded, not the first correction.
    const again = await ok("PUT", `/visits/${id}/times`, "office", { startedAt: at(day, "16:05"), completedAt: at(day, "16:35") });
    expect(again).toMatchObject({ changed: true, startedAt: at(day, "16:05"), recordedStartedAt: null, recordedCompletedAt: at(day, "23:40"), timesNote: null });

    // One that's on site has only its arrival to correct.
    const live = await workOrder("bo", "On site now", today, { assigneeIds: [ID.tech] });
    await ok("POST", `/visits/${live}/start`, "tech");
    const earlier = new Date(Date.now() - 45 * 60_000).toISOString();
    const moved = await ok("PUT", `/visits/${live}/times`, "office", { startedAt: earlier, completedAt: new Date().toISOString() });
    expect(moved).toMatchObject({ changed: true, status: "on_site", startedAt: earlier, completedAt: null });

    // Reopening a work order takes its corrected times with it.
    await ok("POST", `/visits/${id}/reopen`, "office");
    expect(await row(id)).toMatchObject({ status: "open", timesEditedAt: null, timesEditedById: null, timesNote: null, recordedStartedAt: null, recordedCompletedAt: null });
    await ok("DELETE", `/visits/${id}`, "office");
    await ok("DELETE", `/visits/${live}`, "office");
  });

  it("a callback is its own kind of work order: no charge, tied to the one it's for, high priority on the waiting list", async () => {
    const day = plus(today, -5);
    const of = await workOrder("bo", "Weed control", day, { assigneeIds: [ID.tech] });
    // Only for work that's been done.
    expect((await call("POST", `/visits/${of}/callback`, "office", {})).body.error).toMatch(/completed/);
    await finish(of, at(day, "15:00"), at(day, "15:40"));
    expect((await call("POST", `/visits/${of}/callback`, "tech", {})).status).toBe(403);
    expect((await call("POST", `/visits/${of}/callback`, "office", { date: plus(today, -1) })).body.error).toMatch(/today or a later day/);

    const cb = await ok("POST", `/visits/${of}/callback`, "office", { reason: "Weeds along the fence came back" });
    expect(cb).toMatchObject({ kind: "callback", title: "Callback: Weed control", status: "open", date: null, totalCents: 0, billing: "none", priority: "high", callbackReason: "Weeds along the fence came back" });
    expect(cb.callbackOf).toMatchObject({ id: of, title: "Weed control" });
    expect(cb.lines.map((l: any) => [l.description, l.serviceTypeId, l.amountCents])).toEqual([["Fertilizer", ID.fert, 0]]);
    expect(cb.notes).toMatch(/^Callback for WO-\d+, done on /);
    // The work order it's for lists it; and it can't have a callback of its own.
    const origin = await ok("GET", `/visits/${of}`, "office");
    expect(origin.callbacks).toEqual([expect.objectContaining({ id: cb.id, status: "open", date: null, reason: "Weeds along the fence came back" })]);
    expect(origin.kind).toBe("service");
    await ok("POST", `/visits/${cb.id}/complete`, "office");
    expect((await call("POST", `/visits/${cb.id}/callback`, "office", {})).body.error).toMatch(/callback itself/);

    // Given a day, it goes on that day with the people who did the first visit.
    const dated = await ok("POST", `/visits/${of}/callback`, "office", { date: plus(today, 2) });
    expect(dated).toMatchObject({ kind: "callback", date: plus(today, 2), priority: "high" });
    expect(dated.assignees.map((a: any) => a.id)).toEqual([ID.tech]);
    expect((await ok("GET", `/visits/${of}`, "office")).callbacks.map((c: any) => c.id).sort()).toEqual([cb.id, dated.id].sort());

    // A third waits on the waiting list, badged as a callback. The work orders list can show callbacks alone.
    const waiting = await ok("POST", `/visits/${of}/callback`, "office", {});
    const wl = await ok("GET", "/waitlist", "office");
    const mine = wl.rows.find((r: any) => r.id === waiting.id);
    expect(mine.badges).toEqual(expect.arrayContaining(["callback", "high"]));
    expect(wl.rows.find((r: any) => r.id === dated.id)).toBeUndefined();
    const only = await ok("GET", "/visits?kind=callback&order=recent", "office");
    expect(only.items.map((v: any) => v.id).sort()).toEqual([cb.id, dated.id, waiting.id].sort());
    expect((await ok("GET", "/visits?kind=service&order=recent", "office")).items.map((v: any) => v.id)).toEqual([of]);
    // A callback has nothing to invoice.
    expect((await ok("GET", "/visits?invoiceable=true", "office")).items.map((v: any) => v.id)).toEqual([of]);
    for (const id of [cb.id, dated.id, waiting.id, of]) await db.delete(visits).where(eq(visits.id, id));
  });

  it("Close Out Day sorts a day into not done, completed and skipped, flags odd times, and closes only when nothing is left", async () => {
    const day = plus(today, -1);
    const done = await workOrder("ann", "Round 2", day, { assigneeIds: [ID.tech] });
    const quick = await workOrder("bo", "Round 2", day, { assigneeIds: [ID.tech] });
    const skip = await workOrder("cy", "Round 2", day, { assigneeIds: [ID.tech] });
    const left = await workOrder("cy", "Aeration", day);
    await finish(done, at(day, "15:00"), at(day, "15:42"));
    // No Arrived tap, and Completed tapped the next day.
    await finish(quick, null, at(today, "14:00"));
    await ok("POST", `/visits/${skip}/skip`, "tech", { reason: "Gate locked" });

    expect((await call("GET", `/closeout?date=${day}`, "tech")).status).toBe(403);
    const d = await ok("GET", `/closeout?date=${day}`, "office");
    expect(d).toMatchObject({ date: day, today, future: false, closed: null });
    expect(d.counts).toEqual({ scheduled: 4, completed: 2, skipped: 1, notDone: 1, callbacks: 0, completedCents: 10000, toInvoice: 2, toInvoiceCents: 10000, oddTimes: 1 });
    expect(d.notDone.map((r: any) => r.id)).toEqual([left]);
    expect(d.skipped).toEqual([expect.objectContaining({ id: skip, reason: "Gate locked" })]);
    const byId = Object.fromEntries(d.completed.map((r: any) => [r.id, r]));
    expect(byId[done]).toMatchObject({ minutes: 42, odd: null, billable: true, billableCents: 5000, invoiced: false, finishedBy: "Tad Field", timesEdited: false });
    expect(byId[quick]).toMatchObject({ minutes: null, odd: "No arrival was recorded", invoiced: false });
    expect(d.toInvoiceIds.sort()).toEqual([done, quick].sort());
    // It's on the list of days to close out (and on My Day), because something on it was never finished.
    expect(d.waiting).toEqual([{ date: day, workOrders: 4, notDone: 1 }]);
    expect((await ok("GET", "/my-day", "office")).toCloseOut).toEqual([{ date: day, workOrders: 4, notDone: 1 }]);

    // It can't be closed with one still not done; nor can a day that hasn't come.
    expect((await call("POST", "/closeout", "office", { date: day })).body.error).toMatch(/1 work order is still not done/);
    expect((await call("POST", "/closeout", "office", { date: plus(today, 1) })).body.error).toMatch(/hasn't come/);
    expect((await call("POST", "/closeout", "tech", { date: day })).status).toBe(403);

    // The times are corrected: the flag goes. A finish on the wrong day is flagged too, until it's put right.
    // A few minutes ago: today, the day after it (a fixed time of day would be in the future before it comes, and refused).
    // Finished a minute ago, so it's today's even just after midnight (ten minutes ago could still be yesterday).
    await ok("PUT", `/visits/${quick}/times`, "office", { startedAt: new Date(Date.now() - 4 * 60_000).toISOString(), completedAt: new Date(Date.now() - 60_000).toISOString() });
    expect((await ok("GET", `/closeout?date=${day}`, "office")).completed.find((r: any) => r.id === quick).odd).toMatch(/different day/);
    await ok("PUT", `/visits/${quick}/times`, "office", { startedAt: at(day, "17:00"), completedAt: at(day, "17:30") });
    // The finished work is invoiced from the page's own list.
    const made = await ok("POST", "/visits/invoice", "office", { ids: d.toInvoiceIds });
    expect(made.invoices).toHaveLength(2);
    // What's left moves to another day (it keeps nothing of the old day).
    await ok("POST", "/dispatch/reschedule", "office", { keys: [`v:${left}`], date: plus(today, 1) });
    const ready = await ok("GET", `/closeout?date=${day}`, "office");
    expect(ready.counts).toMatchObject({ scheduled: 3, completed: 2, skipped: 1, notDone: 0, toInvoice: 0, toInvoiceCents: 0, oddTimes: 0 });
    expect(ready.completed.find((r: any) => r.id === quick)).toMatchObject({ minutes: 30, odd: null, timesEdited: true, invoiced: true });
    expect(ready.waiting).toEqual([]);

    const closed = await ok("POST", "/closeout", "office", { date: day, note: "Gate at Cy's was locked" });
    expect(closed.closed).toMatchObject({ by: "Oli Field", note: "Gate at Cy's was locked", summary: { scheduled: 3, completed: 2, skipped: 1, notDone: 0, completedCents: 10000 } });
    expect(closed.closed.at).toBeTruthy();
    expect((await call("POST", "/closeout", "office", { date: day })).body.error).toMatch(/already closed/);

    // Once days are being closed, a later day with work on it is listed until it's closed too, even with nothing left on it.
    const dayBefore = plus(today, -2);
    const older = await workOrder("ann", "Round 1", dayBefore);
    await finish(older, at(dayBefore, "15:00"), at(dayBefore, "15:30"), "office");
    expect((await ok("GET", `/closeout?date=${today}`, "office")).waiting).toEqual([]);
    await db.update(dayCloseouts).set({ date: plus(today, -6) }).where(eq(dayCloseouts.date, day));
    expect((await ok("GET", `/closeout?date=${today}`, "office")).waiting).toEqual([{ date: day, workOrders: 3, notDone: 0 }, { date: dayBefore, workOrders: 1, notDone: 0 }]);
    await db.update(dayCloseouts).set({ date: day }).where(eq(dayCloseouts.date, plus(today, -6)));

    // A closed day can be opened again (once).
    const open = await ok("DELETE", `/closeout/${day}`, "office");
    expect(open.closed).toBeNull();
    expect((await call("DELETE", `/closeout/${day}`, "office")).status).toBe(404);
    expect((await call("DELETE", "/closeout/yesterday", "office")).status).toBe(400);
  });

  it("a day counts its callbacks, and a callback finished at no charge has nothing to invoice", async () => {
    const day = plus(today, -4);
    const of = await workOrder("ann", "Grub control", day);
    await finish(of, at(day, "15:00"), at(day, "15:30"), "office");
    const cb = await ok("POST", `/visits/${of}/callback`, "office", { reason: "Grubs still there", date: today });
    expect(cb.billing).toBe("none");
    await ok("POST", `/visits/${cb.id}/start`, "office");
    await ok("POST", `/visits/${cb.id}/complete`, "office");
    const d = await ok("GET", "/closeout", "office");
    expect(d.date).toBe(today);
    const mine = d.completed.find((r: any) => r.id === cb.id);
    expect(mine).toMatchObject({ kind: "callback", billable: false, invoiced: false, totalCents: 0 });
    expect(d.counts.callbacks).toBe(1);
    expect(d.toInvoiceIds).not.toContain(cb.id);
  });
});
