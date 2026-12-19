/**
 * "Stop for now" and "Start again": a started job that can't be finished stays on the crew's list as Not finished,
 * keeps the time worked so far, and is carried on later (the same day or another). The time it stood stopped is never
 * counted: not on the work order, not on the boards, not in the reports.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { FastifyInstance } from "fastify";
import { eq } from "drizzle-orm";
import { buildApp } from "../src/app";
import { db, pool } from "../src/db";
import { fieldActions, visits } from "../src/db/schema";

let app: FastifyInstance;
const suffix = Date.now();
const email = (n: string) => `${n}-${suffix}@visitpause.test`;
const T: Record<string, string> = {};
const ID: Record<string, string> = {};
let today = "";

async function call(method: string, url: string, who: string, payload?: unknown) {
  const res = await app.inject({ method: method as never, url, payload: payload as never, headers: { authorization: `Bearer ${T[who]}` } });
  let body: any = null;
  try { body = res.json(); } catch { body = res.rawPayload; }
  return { status: res.statusCode, body };
}
const ago = (minutes: number) => new Date(Date.now() - minutes * 60_000).toISOString();
const workOrder = async (title: string, more: Record<string, unknown> = {}) => {
  const v = await call("POST", "/visits", "office", { title, customerId: ID.cal, propertyId: ID.home, date: today, assigneeIds: [ID.tech], lines: [{ description: title, quantity: 1, unitPriceCents: 5000 }], ...more });
  expect(v.status, JSON.stringify(v.body)).toBe(200);
  return v.body.id as string;
};
const row = async (id: string) => (await db.select().from(visits).where(eq(visits.id, id)))[0];
const near = (a: Date | string | null | undefined, iso: string) => expect(Math.abs(new Date(a ?? 0).getTime() - Date.parse(iso))).toBeLessThan(1000);
const about = (n: number | null | undefined, want: number) => expect(Math.abs((n ?? -999) - want)).toBeLessThan(0.1);
const plusDays = (d: string, n: number) => new Date(Date.parse(`${d}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);

beforeAll(async () => {
  app = await buildApp({ logger: false });
  const s = (await app.inject({ method: "POST", url: "/auth/signup", payload: { companyName: "Pause Co", firstName: "Pat", lastName: "Owner", email: email("owner"), password: "password123" } })).json();
  T.owner = s.token;
  await call("PUT", "/auth/policy", "owner", { twoFactorRequiredFor: "none" });
  for (const [key, first, role] of [["office", "Olive", "manager"], ["tech", "Tad", "employee"]] as const) {
    const e = await call("POST", "/employees", "owner", { firstName: first, lastName: "Field", email: email(key), password: "password123", role });
    expect(e.status, JSON.stringify(e.body)).toBe(200);
    ID[key] = e.body.id;
    T[key] = (await app.inject({ method: "POST", url: "/auth/login", payload: { email: email(key), password: "password123" } })).json().token;
  }
  today = (await call("GET", "/my-day", "office")).body.today;
  const c = await call("POST", "/customers", "office", { firstName: "Cal", lastName: "Customer", email: email("cal"), property: { street: "5 Elm St", city: "Norman", zip: "73069" } });
  ID.cal = c.body.id; ID.home = c.body.propertyId;
});

afterAll(async () => {
  await app.close();
  await pool.end();
});

describe("Stop for now and Start again", () => {
  it("keeps the time worked, leaves out the time it stood stopped, and reads Not finished meanwhile", async () => {
    const id = await workOrder("Aeration");
    expect((await call("POST", `/visits/${id}/start`, "tech", { clientId: "arrive-pause-0001", at: ago(120) })).status).toBe(200);
    // Stopped after 30 minutes, with a reason.
    const p = await call("POST", `/visits/${id}/pause`, "tech", { clientId: "pause-pause-0001", at: ago(90), reason: "Ran out of product" });
    expect(p.status, JSON.stringify(p.body)).toBe(200);
    expect(p.body).toMatchObject({ status: "on_site", statusLabel: "Not finished", pauseReason: "Ran out of product" });
    about(p.body.workedMinutes, 30);
    let r = await row(id);
    near(r.pausedAt, ago(90));
    about(r.workedBeforeMinutes, 30);
    // The phone sends it again (its answer was lost): nothing changes.
    const again = await call("POST", `/visits/${id}/pause`, "tech", { clientId: "pause-pause-0001", at: ago(80) });
    expect(again.status).toBe(200);
    near((await row(id)).pausedAt, ago(90));
    // Stop for now on one already stopped: left as it is.
    expect((await call("POST", `/visits/${id}/pause`, "tech", {})).status).toBe(200);
    about((await row(id)).workedBeforeMinutes, 30);
    // The time worked doesn't grow while it's stopped.
    about((await call("GET", `/visits/${id}`, "office")).body.workedMinutes, 30);

    // Start again 60 minutes later; Completed 20 minutes after that: 50 minutes worked, not 110.
    const s = await call("POST", `/visits/${id}/start`, "tech", { clientId: "arrive-pause-0002", at: ago(30) });
    expect(s.status, JSON.stringify(s.body)).toBe(200);
    expect(s.body.statusLabel).not.toBe("Not finished");
    r = await row(id);
    expect(r.pausedAt).toBeNull();
    near(r.resumedAt, ago(30));
    near(r.startedAt, ago(120));
    const done = await call("POST", `/visits/${id}/complete`, "tech", { clientId: "complete-pause-0001", at: ago(10) });
    expect(done.status, JSON.stringify(done.body)).toBe(200);
    expect(done.body.status).toBe("completed");
    expect(done.body.trackedMinutes).toBe(50);
    about(done.body.workedMinutes, 50);
    const kinds = (await db.select({ kind: fieldActions.kind }).from(fieldActions).where(eq(fieldActions.visitId, id))).map((a) => a.kind).sort();
    expect(kinds).toEqual(["arrive", "arrive", "complete", "pause"]);
  });

  it("Start again sent later with a time before the stop counts from the stop", async () => {
    const id = await workOrder("Cleanup");
    await call("POST", `/visits/${id}/start`, "tech", { at: ago(60) });
    await call("POST", `/visits/${id}/pause`, "tech", { at: ago(40) });
    await call("POST", `/visits/${id}/start`, "tech", { clientId: "arrive-early-0001", at: ago(50) });
    const r = await row(id);
    near(r.resumedAt, ago(40));
    about(r.workedBeforeMinutes, 20);
  });

  it("only a started job can be stopped; a finished one says so, or is let be when the phone sends it late", async () => {
    const id = await workOrder("Grub control");
    const early = await call("POST", `/visits/${id}/pause`, "tech", {});
    expect(early.status).toBe(400);
    expect(early.body.error).toMatch(/Tap Arrived first/);
    await call("POST", `/visits/${id}/start`, "tech", { at: ago(30) });
    await call("POST", `/visits/${id}/complete`, "tech", {});
    const late = await call("POST", `/visits/${id}/pause`, "tech", {});
    expect(late.status).toBe(400);
    expect(late.body.code).toBe("already_finished");
    // Tapped on a phone with no signal before someone else finished it: recorded, nothing changed.
    const queued = await call("POST", `/visits/${id}/pause`, "tech", { clientId: "pause-late-0001", at: ago(5) });
    expect(queued.status).toBe(200);
    expect((await row(id)).status).toBe("completed");
    expect((await row(id)).pausedAt).toBeNull();
  });

  it("Completed while stopped counts only the time worked; the stop ends there", async () => {
    const id = await workOrder("Overseed");
    await call("POST", `/visits/${id}/start`, "tech", { at: ago(60) });
    await call("POST", `/visits/${id}/pause`, "tech", { at: ago(40) });
    const done = await call("POST", `/visits/${id}/complete`, "office", {});
    expect(done.status, JSON.stringify(done.body)).toBe(200);
    expect(done.body.trackedMinutes).toBe(20);
    const r = await row(id);
    expect(r.pausedAt).toBeNull();
    expect(r.status).toBe("completed");
  });

  it("Skip and Undo clear the stop; the office can't correct times while it's stopped", async () => {
    const id = await workOrder("Edging");
    await call("POST", `/visits/${id}/start`, "tech", { at: ago(60) });
    await call("POST", `/visits/${id}/pause`, "tech", { at: ago(45), reason: "Rain" });
    const t = await call("PUT", `/visits/${id}/times`, "office", { startedAt: ago(60) });
    expect(t.status).toBe(400);
    expect(t.body.error).toMatch(/stopped for now/);
    const sk = await call("POST", `/visits/${id}/skip`, "tech", { reason: "Rain all day" });
    expect(sk.status, JSON.stringify(sk.body)).toBe(200);
    let r = await row(id);
    expect([r.status, r.pausedAt, r.resumedAt, r.workedBeforeMinutes, r.pauseReason]).toEqual(["skipped", null, null, 0, null]);
    expect((await call("POST", `/visits/${id}/reopen`, "office", {})).status).toBe(200);
    r = await row(id);
    expect([r.status, r.pausedAt, r.workedBeforeMinutes]).toEqual(["open", null, 0]);
  });

  it("the boards show it as Not finished with the time worked, and moving it to another day keeps that time", async () => {
    const id = await workOrder("Dethatch");
    await call("POST", `/visits/${id}/start`, "tech", { at: ago(50) });
    await call("POST", `/visits/${id}/pause`, "tech", { at: ago(35) });
    const board = await call("GET", `/dispatch?from=${today}&to=${today}`, "office");
    expect(board.status, JSON.stringify(board.body)).toBe(200);
    const e = board.body.events.find((x: any) => x.id === id);
    expect(e).toMatchObject({ status: "on_site", onSite: true, stopped: true, runningSince: null });
    expect(Math.abs(e.trackedSeconds - 15 * 60)).toBeLessThan(2);
    const list = await call("GET", `/dispatch/list?from=${today}&to=${today}`, "office");
    expect(list.status, JSON.stringify(list.body)).toBe(200);
    expect(list.body.rows.find((x: any) => x.id === id)?.stopped).toBe(true);
    const close = await call("GET", `/closeout?date=${today}`, "office");
    expect(close.status, JSON.stringify(close.body)).toBe(200);
    expect(close.body.notDone.find((x: any) => x.id === id)).toMatchObject({ stopped: true });

    // Moved to tomorrow: not started there, with the 15 minutes already worked kept.
    const tomorrow = plusDays(today, 1);
    const mv = await call("POST", "/dispatch/reschedule", "office", { keys: [`v:${id}`], date: tomorrow });
    expect(mv.status, JSON.stringify(mv.body)).toBe(200);
    let r = await row(id);
    expect([r.status, r.date, r.startedAt, r.pausedAt, r.resumedAt]).toEqual(["open", tomorrow, null, null, null]);
    about(r.workedBeforeMinutes, 15);
    // Arrived there and Completed 10 minutes later: 25 minutes in all.
    await call("POST", `/visits/${id}/start`, "tech", { at: ago(12) });
    const done = await call("POST", `/visits/${id}/complete`, "tech", { at: ago(2) });
    expect(done.body.trackedMinutes).toBe(25);
    r = await row(id);
    about(r.workedBeforeMinutes, 15);
  });

  it("Edit work orders and dragging to another day move a started job to any day, keeping the time worked; done ones can't", async () => {
    // Edit work orders (the dispatch board's Edit window) used to refuse a started job.
    const a = await workOrder("Aerate");
    await call("POST", `/visits/${a}/start`, "tech", { at: ago(60) });
    await call("POST", `/visits/${a}/pause`, "tech", { at: ago(40) });
    const later = plusDays(today, 5);
    const ed = await call("POST", "/dispatch/edit", "office", { visitIds: [a], to: "board", date: later, routeOrder: "keep" });
    expect(ed.status, JSON.stringify(ed.body)).toBe(200);
    let r = await row(a);
    expect([r.status, r.date, r.startedAt, r.pausedAt, r.pauseReason]).toEqual(["open", later, null, null, null]);
    about(r.workedBeforeMinutes, 20);
    // Same day, only the window changes: a started one stays started.
    const b = await workOrder("Seed");
    await call("POST", `/visits/${b}/start`, "tech", { at: ago(15) });
    const same = await call("POST", "/dispatch/edit", "office", { visitIds: [b], to: "board", date: today, windowStart: "13:00", routeOrder: "keep" });
    expect(same.status, JSON.stringify(same.body)).toBe(200);
    expect((await row(b)).status).toBe("on_site");
    // Dragged to another day (a truck's lane): the same, and a skipped one re-opens.
    const lane = await call("POST", "/dispatch/lane", "office", { date: plusDays(today, 2), crewId: null, keys: [`v:${b}`] });
    expect(lane.status, JSON.stringify(lane.body)).toBe(200);
    r = await row(b);
    expect([r.status, r.date, r.startedAt]).toEqual(["open", plusDays(today, 2), null]);
    expect(r.workedBeforeMinutes).toBeGreaterThan(14);
    const c = await workOrder("Lime");
    await call("POST", `/visits/${c}/skip`, "tech", { reason: "Locked gate" });
    expect((await row(c)).status).toBe("skipped");
    const ed2 = await call("POST", "/dispatch/edit", "office", { visitIds: [c], to: "board", date: plusDays(today, 3), routeOrder: "keep" });
    expect(ed2.status, JSON.stringify(ed2.body)).toBe(200);
    r = await row(c);
    expect([r.status, r.skipReason, r.date]).toEqual(["open", null, plusDays(today, 3)]);
    // A completed one still can't change day.
    const d = await workOrder("Fertilize");
    await call("POST", `/visits/${d}/start`, "tech", { at: ago(20) });
    await call("POST", `/visits/${d}/complete`, "tech", { at: ago(5) });
    const no = await call("POST", "/dispatch/edit", "office", { visitIds: [d], to: "board", date: later, routeOrder: "keep" });
    expect(no.status).toBe(400);
    expect(no.body.error ?? no.body.message).toMatch(/already done/);
  });

  it("back to the waiting list (from the list or the board) keeps the time worked and clears the stop", async () => {
    const a = await workOrder("Mulch");
    await call("POST", `/visits/${a}/start`, "tech", { at: ago(40) });
    await call("POST", `/visits/${a}/pause`, "tech", { at: ago(30) });
    const back = await call("POST", "/waitlist/back", "office", { visitIds: [a], reason: "rain" });
    expect(back.status, JSON.stringify(back.body)).toBe(200);
    let r = await row(a);
    expect([r.status, r.date, r.startedAt, r.pausedAt, r.pauseReason]).toEqual(["open", null, null, null, null]);
    about(r.workedBeforeMinutes, 10);
    // Being worked when it goes back: the time up to now counts.
    const b = await workOrder("Pruning");
    await call("POST", `/visits/${b}/start`, "tech", { at: ago(25) });
    const mv = await call("POST", "/dispatch/waitlist", "office", { keys: [`v:${b}`], dueBy: "keep" });
    expect(mv.status, JSON.stringify(mv.body)).toBe(200);
    r = await row(b);
    expect([r.status, r.date, r.startedAt, r.pausedAt]).toEqual(["open", null, null, null]);
    expect(Math.abs(r.workedBeforeMinutes - 25)).toBeLessThan(0.2);
  });

  it("a job being worked counts up on the board; to start it isn't stopped", async () => {
    const id = await workOrder("Fertilizer");
    await call("POST", `/visits/${id}/start`, "tech", { at: ago(20) });
    const board = await call("GET", `/dispatch?from=${today}&to=${today}`, "office");
    const e = board.body.events.find((x: any) => x.id === id);
    expect(e).toMatchObject({ stopped: false, onSite: true });
    near(e.runningSince, ago(20));
    expect(Math.abs(e.trackedSeconds - 20 * 60)).toBeLessThan(5);
  });
});
