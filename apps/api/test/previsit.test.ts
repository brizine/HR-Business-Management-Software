/** Pre visit notifications: the evening-before send, the sweep, holds, quiet hours, Send now and its admin override, moves. */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { FastifyInstance } from "fastify";
import { eq } from "drizzle-orm";
import { buildApp } from "../src/app";
import { db, pool } from "../src/db";
import { customers, visits } from "../src/db/schema";
import { setPushTransport } from "../src/lib/notify";
import { setEmailTransport, type EmailMessage } from "../src/lib/channels";
import { runPrevisit } from "../src/lib/previsit";
import { zonedTime } from "../src/lib/tz";

let app: FastifyInstance;
const suffix = Date.now();
const email = (n: string) => `${n}-${suffix}@previsit.test`;
const T: Record<string, string> = {};
const ID: Record<string, string> = {};
let today = "", tomorrow = "", companyId = "";
const TZ = "America/Chicago";
const plus = (d: string, n: number) => new Date(Date.parse(`${d}T12:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);
const call = async (method: "GET" | "POST" | "PUT" | "DELETE", url: string, who: string, payload?: unknown) => {
  const r = await app.inject({ method, url, payload: payload as never, headers: { authorization: `Bearer ${T[who]}` } });
  let body: any = null; try { body = r.json(); } catch { body = r.body; }
  return { status: r.statusCode, body };
};
const sent: EmailMessage[] = [];
/** The clock at a company time today. */
const at = (time: string, day = today) => zonedTime(day, time, TZ);
const wo = async (title: string, extra: Record<string, unknown> = {}) =>
  (await call("POST", "/visits", "owner", { title, customerId: ID.cust, propertyId: ID.prop, scheduling: "waitlist", lines: [{ serviceTypeId: ID.fert, description: "Fertilizer", quantity: 1, unitPriceCents: 5000 }], ...extra })).body.id as string;
const told = async (id: string) => (await db.select({ t: visits.notifiedFor }).from(visits).where(eq(visits.id, id)))[0].t;

beforeAll(async () => {
  setPushTransport({ send: async (m) => m.map(() => ({ status: "ok" as const, id: "x" })) });
  setEmailTransport({ send: async (m) => { sent.push(m); } });
  app = await buildApp({ logger: false });
  T.owner = (await app.inject({ method: "POST", url: "/auth/signup", payload: { companyName: "Ahead Co", firstName: "Ava", lastName: "Owner", email: email("owner"), password: "password123" } })).json().token;
  await call("PUT", "/auth/policy", "owner", { twoFactorRequiredFor: "none" });
  await call("PUT", "/company", "owner", { name: "Ahead Co", addressLine1: "1 Main", city: "Norman", state: "OK", zip: "73069", email: "office@previsit.test", timezone: TZ });
  ID.mgr = (await call("POST", "/employees", "owner", { firstName: "Mo", lastName: "Manager", email: email("mgr"), password: "password123", role: "manager" })).body.id;
  T.mgr = (await app.inject({ method: "POST", url: "/auth/login", payload: { email: email("mgr"), password: "password123" } })).json().token;
  today = (await call("GET", "/todos?limit=1", "owner")).body.today;
  tomorrow = plus(today, 1);
  ID.fert = (await call("POST", "/service-types", "owner", { name: "Fertilizer", priceCents: 5000 })).body.id;
  ID.crew = (await call("POST", "/crews", "owner", { name: "Truck 1", color: "#2563eb" })).body.id;
  ID.cust = (await call("POST", "/customers", "owner", { firstName: "Eve", lastName: "Lee", email: email("eve"), notifyBefore: "email", property: { street: "5 Pine St", city: "Norman", zip: "73069", lawnSqFt: 5000 } })).body.id;
  ID.prop = (await call("GET", `/customers/${ID.cust}`, "owner")).body.properties[0].id;
  await db.update(customers).set({ notifyBefore: "email" }).where(eq(customers.id, ID.cust));
  companyId = (await db.select({ c: customers.companyId }).from(customers).where(eq(customers.id, ID.cust)))[0].c;
  // Quiet hours far from any clock the tests use, so only the explicit quiet-hours test is inside them.
  await call("PUT", "/previsit/settings", "owner", { enabled: true, sendAt: "15:00", sweepAt: "19:30", quiet: { start: "23:30", end: "23:40" }, quietEmail: true });
});

afterAll(async () => {
  await app.close();
  await pool.end();
});

describe("pre visit notifications", () => {
  it("settings: defaults, saved, and refused inside quiet hours", async () => {
    const s = (await call("GET", "/previsit/settings", "owner")).body;
    expect(s).toMatchObject({ enabled: true, sendAt: "15:00", sweepAt: "19:30", tz: TZ });
    expect((await call("PUT", "/previsit/settings", "owner", { sendAt: "21:00", sweepAt: "22:00", quiet: { start: "20:00", end: "08:00" } })).status).toBe(400);
    expect((await call("PUT", "/previsit/settings", "owner", { sendAt: "15:00", sweepAt: "14:00", quiet: { start: "20:00", end: "08:00" } })).status).toBe(400);
    // A manager can read, not change.
    expect((await call("PUT", "/previsit/settings", "mgr", { sendAt: "16:00" })).status).toBe(403);
  });

  it("scheduling tomorrow sends nothing; the daily send tells them at its time, once", async () => {
    const id = await wo("Round 1");
    sent.length = 0;
    const r = await call("POST", "/dispatch/edit", "owner", { visitIds: [id], to: "board", date: tomorrow, crewId: ID.crew, routeOrder: "keep", notify: true });
    expect(r.status).toBe(200);
    expect(r.body).toMatchObject({ emailed: 0, queued: 0 });
    expect(sent).toHaveLength(0);
    // Before the send time: nothing.
    await runPrevisit(at("14:59"), companyId);
    expect(sent).toHaveLength(0);
    const panel = (await call("GET", `/previsit/day?date=${tomorrow}`, "owner")).body;
    expect(panel).toMatchObject({ isTomorrow: true, wantTold: 1, told: 0, untold: 1, autoAt: null, held: false });
    // At it: the scheduled notice, the way they asked.
    await runPrevisit(at("15:00"), companyId);
    expect(sent).toHaveLength(1);
    expect(sent[0].subject).toMatch(/^Ahead Co: your fertilizer is scheduled for/);
    expect(await told(id)).toBe(tomorrow);
    // Running again, and the sweep, don't repeat it.
    await runPrevisit(at("15:05"), companyId);
    await runPrevisit(at("19:30"), companyId);
    expect(sent).toHaveLength(1);
    const after = (await call("GET", `/previsit/day?date=${tomorrow}`, "owner")).body;
    expect(after).toMatchObject({ told: 1, untold: 0, emailed: 1 });
    expect(after.autoAt).toBeTruthy();
    expect(after.sweepAt).toBeTruthy();
    ID.r1 = id;
  });

  it("put on tomorrow after the daily send: Send now tells them, and the sweep catches what's left", async () => {
    const a = await wo("Late one"), b = await wo("Later one");
    await call("POST", "/dispatch/edit", "owner", { visitIds: [a, b], to: "board", date: tomorrow, crewId: ID.crew, routeOrder: "keep" });
    sent.length = 0;
    expect((await call("GET", `/previsit/day?date=${tomorrow}`, "owner")).body).toMatchObject({ wantTold: 3, told: 1, untold: 2 });
    // The daily send already ran today: nothing more from it.
    await runPrevisit(at("15:10"), companyId);
    expect(sent).toHaveLength(0);
    // Send now: the untold hear; the one told earlier isn't told twice.
    const now = await call("POST", "/previsit/send", "mgr", { date: tomorrow });
    expect(now.body).toMatchObject({ queued: 2, sent: 2, emailed: 2, quiet: false });
    expect(sent).toHaveLength(2);
    // Another put on later still: the sweep's.
    const c = await wo("Last one");
    await call("POST", "/dispatch/edit", "owner", { visitIds: [c], to: "board", date: tomorrow, crewId: ID.crew, routeOrder: "keep" });
    // The sweep ran already in the earlier test today, so it won't again; clear its mark to play the evening through.
    await db.execute(`update previsit_days set sweep_at = null where date = '${tomorrow}' and company_id = '${companyId}'`);
    await runPrevisit(at("19:29"), companyId);
    expect(sent).toHaveLength(2);
    await runPrevisit(at("19:31"), companyId);
    expect(sent).toHaveLength(3);
    for (const id of [a, b, c]) expect(await told(id)).toBe(tomorrow);
  });

  it("a held day skips the automatic sends until it's released", async () => {
    const d = plus(today, 1);
    const id = await wo("Held one");
    await call("POST", "/dispatch/edit", "owner", { visitIds: [id], to: "board", date: d, crewId: ID.crew, routeOrder: "keep" });
    await db.execute(`update previsit_days set auto_at = null, sweep_at = null where date = '${d}' and company_id = '${companyId}'`);
    sent.length = 0;
    expect((await call("POST", "/previsit/hold", "mgr", { date: d, held: true })).body.held).toBe(true);
    await runPrevisit(at("15:00"), companyId);
    await runPrevisit(at("19:30"), companyId);
    expect(sent).toHaveLength(0);
    expect((await call("GET", `/previsit/day?date=${d}`, "owner")).body).toMatchObject({ held: true, untold: 1 });
    await call("POST", "/previsit/hold", "mgr", { date: d, held: false });
    await runPrevisit(at("19:32"), companyId);
    expect(sent).toHaveLength(1);
  });

  it("quiet hours: nothing goes out; only an admin's override sends, and it's recorded", async () => {
    const id = await wo("Quiet one");
    await call("POST", "/dispatch/edit", "owner", { visitIds: [id], to: "board", date: tomorrow, crewId: ID.crew, routeOrder: "keep" });
    // Quiet hours around the clock right now (an hour each side), with the daily send and sweep just before them.
    const hhmm = (m: number) => `${String(Math.floor(((m % 1440) + 1440) % 1440 / 60)).padStart(2, "0")}:${String(((m % 1440) + 1440) % 1440 % 60).padStart(2, "0")}`;
    const nowMin = (() => { const p = new Intl.DateTimeFormat("en-US", { timeZone: TZ, hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).formatToParts(new Date()); return Number(p.find((x) => x.type === "hour")!.value) * 60 + Number(p.find((x) => x.type === "minute")!.value); })();
    const quiet = { start: hhmm(nowMin - 60), end: hhmm(nowMin + 60) };
    const sendAt = hhmm(nowMin - 120), sweepAt = hhmm(nowMin - 90);
    const ok = sendAt < sweepAt; // not wrapping past midnight (the settings form insists the sweep follow the send)
    const put = await call("PUT", "/previsit/settings", "owner", { sendAt: ok ? sendAt : "00:01", sweepAt: ok ? sweepAt : "00:02", quiet });
    expect(put.status).toBe(200);
    sent.length = 0;
    // The clockwork at a quiet-hours minute after the send time: queues, sends nothing.
    await db.execute(`update previsit_days set auto_at = null, sweep_at = null where date = '${tomorrow}' and company_id = '${companyId}'`);
    await runPrevisit(at(hhmm(nowMin - 30)), companyId);
    expect(sent).toHaveLength(0);
    expect((await call("GET", `/previsit/day?date=${tomorrow}`, "owner")).body).toMatchObject({ quietNow: true, waiting: 1, untold: 1 });
    // A manager may not; an admin may, with the override, and it's logged.
    expect((await call("POST", "/previsit/send", "mgr", { date: tomorrow })).status).toBe(409);
    expect((await call("POST", "/previsit/send", "mgr", { date: tomorrow, override: true })).status).toBe(403);
    expect((await call("POST", "/previsit/send", "owner", { date: tomorrow })).status).toBe(409);
    const r = await call("POST", "/previsit/send", "owner", { date: tomorrow, override: true });
    expect(r.body).toMatchObject({ sent: 1, emailed: 1, quiet: true });
    expect(sent).toHaveLength(1);
    const panel = (await call("GET", `/previsit/day?date=${tomorrow}`, "owner")).body;
    expect(panel.lastSent).toMatchObject({ override: true, by: "Ava Owner" });
    await call("PUT", "/previsit/settings", "owner", { sendAt: "15:00", sweepAt: "19:30", quiet: { start: "23:30", end: "23:40" } });
  });

  it("moves: a customer already told hears it moved (or put off) once; one not yet told hears nothing until the evening before", async () => {
    // Told about tomorrow (from the first test).
    sent.length = 0;
    const far = plus(today, 5);
    const r = await call("POST", "/dispatch/edit", "owner", { visitIds: [ID.r1], to: "board", date: far, routeOrder: "keep", message: "moved" });
    expect(r.body).toMatchObject({ queued: 1, emailed: 1 });
    expect(sent).toHaveLength(1);
    expect(sent[0].text).toMatch(/weather/i);
    // They know the new day now, so a further move tells them again; but the evening before still brings the day's notice.
    expect(await told(ID.r1)).toBe(far);
    expect((await call("GET", `/previsit/day?date=${far}`, "owner")).body).toMatchObject({ told: 1, toSend: 1 });
    await call("POST", "/dispatch/edit", "owner", { visitIds: [ID.r1], to: "board", date: plus(today, 6), routeOrder: "keep" });
    expect(sent).toHaveLength(2);
    // Send now for that day: the day's notice, once; after it, nothing more to send.
    expect((await call("POST", "/previsit/send", "owner", { date: plus(today, 6) })).body).toMatchObject({ sent: 1 });
    expect((await call("GET", `/previsit/day?date=${plus(today, 6)}`, "owner")).body).toMatchObject({ told: 1, toSend: 0 });
    sent.length = 0;
    // A customer told about a day, sent back to the waiting list for rain: told once.
    const id = await wo("Rained out");
    await call("POST", "/dispatch/edit", "owner", { visitIds: [id], to: "board", date: tomorrow, crewId: ID.crew, routeOrder: "keep" });
    await call("POST", "/previsit/send", "owner", { date: tomorrow });
    expect(sent).toHaveLength(1);
    expect(await told(id)).toBe(tomorrow);
    const back = await call("POST", "/dispatch/edit", "owner", { visitIds: [id], to: "waitlist", reason: "rain" });
    expect(back.body).toMatchObject({ queued: 1, emailed: 1 });
    expect(sent).toHaveLength(2);
    expect(sent[1].text).toMatch(/Because of rain/);
    // Back on the same day later: told again (the put-off cleared what they knew).
    await call("POST", "/dispatch/edit", "owner", { visitIds: [id], to: "board", date: tomorrow, crewId: ID.crew, routeOrder: "keep" });
    expect((await call("POST", "/previsit/send", "owner", { date: tomorrow })).body).toMatchObject({ sent: 1 });
    expect(sent).toHaveLength(3);
    // Put on today's board: no evening before is left, so they hear right away.
    const now = await wo("Same day");
    const sd = await call("POST", "/dispatch/edit", "owner", { visitIds: [now], to: "board", date: today, crewId: ID.crew, routeOrder: "keep" });
    expect(sd.body).toMatchObject({ queued: 1, emailed: 1 });
    expect(sent).toHaveLength(4);
  });

  it("Call ahead customers are listed for the office, never messaged; No notice customers hear nothing", async () => {
    await db.update(customers).set({ notifyBefore: "call" }).where(eq(customers.id, ID.cust));
    const id = await wo("Call me");
    await call("POST", "/dispatch/edit", "owner", { visitIds: [id], to: "board", date: tomorrow, crewId: ID.crew, routeOrder: "keep" });
    sent.length = 0;
    const r = await call("POST", "/previsit/send", "owner", { date: tomorrow });
    expect(r.body.toCall).toEqual(["Eve Lee"]);
    expect(sent).toHaveLength(0);
    const panel = (await call("GET", `/previsit/day?date=${tomorrow}`, "owner")).body;
    expect(panel.toCall).toEqual(expect.arrayContaining([expect.objectContaining({ visitId: id, name: "Eve Lee", address: "5 Pine St", told: true })]));
    await db.update(customers).set({ notifyBefore: "none" }).where(eq(customers.id, ID.cust));
    const quiet = await wo("Nobody");
    await call("POST", "/dispatch/edit", "owner", { visitIds: [quiet], to: "board", date: tomorrow, crewId: ID.crew, routeOrder: "keep" });
    expect((await call("POST", "/previsit/send", "owner", { date: tomorrow })).body).toMatchObject({ queued: 0, sent: 0, emailed: 0, toCall: [] });
    expect((await call("GET", `/previsit/day?date=${tomorrow}`, "owner")).body.noNotice).toBeGreaterThanOrEqual(1);
    await db.update(customers).set({ notifyBefore: "email" }).where(eq(customers.id, ID.cust));
  });
});
