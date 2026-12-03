/**
 * The crew's day: each crew's usual start time and a day's own, loading up and lunch, about when each stop is
 * reached (boards, route sheet, the tech's own list), the plan kept at Arrived, and planned versus actual.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { FastifyInstance } from "fastify";
import { eq } from "drizzle-orm";
import { dayText, routeTimeline } from "@crewdesk/shared";
import { buildApp } from "../src/app";
import { db, pool } from "../src/db";
import { properties, visits } from "../src/db/schema";
import { setDispatchLocator } from "../src/lib/dispatch";
import { aboutTime } from "../src/lib/routePlan";
import { setEmailTransport } from "../src/lib/channels";
import { flushNotifications, setPushTransport } from "../src/lib/notify";

const suffix = Date.now();
let app: FastifyInstance;
const email = (x: string) => `${x}-${suffix}@dayplan.test`;
const T: Record<string, string> = {};
const ID: Record<string, string> = {};
let today = "";
const plus = (d: string, n: number) => new Date(Date.parse(`${d}T12:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);
async function call(method: string, url: string, who: string, payload?: unknown) {
  const res = await app.inject({ method: method as never, url, payload: payload as never, headers: { authorization: `Bearer ${T[who]}` } });
  let body: any = null;
  try { body = res.json(); } catch { body = res.rawPayload; }
  return { status: res.statusCode, body };
}
const list = async (day = today) => (await call("GET", `/dispatch/list?from=${day}&to=${day}`, "mgr")).body;
const routeOf = async (crew: string, day = today) => (await list(day)).routes.find((r: any) => r.crewId === ID[crew]);
const row = async (name: string, day = today) => (await list(day)).rows.find((r: any) => r.id === ID[name]);
const lane = (crew: string, names: string[], day = today) => call("POST", "/dispatch/lane", "mgr", { date: day, crewId: ID[crew], keys: names.map((n) => `v:${ID[n]}`) });
/** When North's stops are reached on a day, worked out the way the boards do. */
async function plan(day = today) {
  const d = await list(day);
  const r = d.routes.find((x: any) => x.crewId === ID.north);
  const minutes = r.stops.map((s: any) => d.rows.find((x: any) => `v:${x.id}` === s.key).estMinutes ?? 0);
  return { route: r, minutes, line: routeTimeline({ day: d.day, startTime: r.startTime, minutes, legs: r.stops.map((s: any) => s.leg), endLeg: r.endLeg }) };
}

beforeAll(async () => {
  setPushTransport({ send: async (m) => m.map(() => ({ status: "ok" as const, id: "x" })) });
  setEmailTransport({ send: async () => {} });
  setDispatchLocator(async () => ({ lat: 35.26, lng: -97.465 }));
  app = await buildApp({ logger: false });
  T.owner = (await app.inject({ method: "POST", url: "/auth/signup", payload: { companyName: "Day Plan Co", firstName: "Dee", lastName: "Owner", email: email("owner"), password: "password123" } })).json().token;
  await call("PUT", "/auth/policy", "owner", { twoFactorRequiredFor: "none" });
  await call("PUT", "/company", "owner", { name: "Day Plan Co", addressLine1: "1601 Deskin Dr", city: "Norman", state: "OK", zip: "73069", email: "office@dayplan.test", timezone: "America/Chicago" });
  for (const [who, first, role] of [["mgr", "Mo", "manager"], ["ann", "Ann", "employee"], ["bob", "Bob", "employee"]] as const) {
    ID[who] = (await call("POST", "/employees", "owner", { firstName: first, lastName: who === "mgr" ? "Manager" : "Tech", email: email(who), password: "password123", role })).body.id;
    T[who] = (await app.inject({ method: "POST", url: "/auth/login", payload: { email: email(who), password: "password123" } })).json().token;
  }
  today = (await call("GET", "/todos?limit=1", "owner")).body.today;
  ID.fert = (await call("POST", "/service-types", "owner", { name: "Fertilizer", priceCents: 5000, setupMinutes: 5, minutesPer1000: 3 })).body.id;
  const spots = { a: { lat: 35.222, lng: -97.445 }, b: { lat: 35.224, lng: -97.446 }, c: { lat: 35.206, lng: -97.446 } };
  const wo = async (title: string, spot: keyof typeof spots, hours: number, day = today) => {
    if (!ID[`cust${spot}`]) {
      const c = (await call("POST", "/customers", "owner", { firstName: title.split(" ")[0], lastName: "Lee", email: email(spot), property: { street: `${spot} St`, city: "Norman", zip: "73069", lawnSqFt: 10000 } })).body.id as string;
      ID[`cust${spot}`] = c;
      ID[`prop${spot}`] = (await call("GET", `/customers/${c}`, "owner")).body.properties[0].id;
      await db.update(properties).set(spots[spot]).where(eq(properties.id, ID[`prop${spot}`]));
    }
    return (await call("POST", "/visits", "owner", { title, customerId: ID[`cust${spot}`], propertyId: ID[`prop${spot}`], scheduling: "single", date: day, crewId: ID.north, assigneeIds: [ID.ann], budgetedHours: hours, lines: [{ serviceTypeId: ID.fert, description: "Fertilizer", quantity: 1, unitPriceCents: 5000 }] })).body.id as string;
  };
  ID.north = (await call("POST", "/crews", "owner", { name: "North", color: "#2563eb", memberIds: [ID.ann], dailyHours: 8, startTime: "07:30" })).body.id;
  ID.south = (await call("POST", "/crews", "owner", { name: "South", color: "#16a34a", memberIds: [ID.bob], dailyHours: 8 })).body.id;
  ID.a = await wo("Ada round", "a", 1);
  ID.b = await wo("Ben round", "b", 4);
  ID.c = await wo("Cy round", "c", 0.5);
  ID.a2 = await wo("Ada next", "a", 1, plus(today, 1));
  ID.a3 = await wo("Ada later", "a", 1, plus(today, 2));
});

afterAll(async () => {
  await flushNotifications();
  await app.close();
  await pool.end();
});

describe("the crew's day", () => {
  it("the rule: start, loading up, each drive and stop, and lunch after the stop that ends at or past lunch time", () => {
    const leg = { seconds: 600, meters: 5000 };
    const t = routeTimeline({ startTime: "07:30", minutes: [60, 240, 30], legs: [leg, leg, leg], endLeg: leg, day: { loadMinutes: 15, lunchMinutes: 30, lunchAt: "12:00" } });
    expect(t.leaveAt).toBe(465);
    expect(t.arrive).toEqual([475, 545, 825]);
    expect(t.lunch).toEqual({ after: 1, at: 785, minutes: 30 });
    expect(t.endAt).toBe(865);
    expect(dayText(t, "07:30")).toBe("starts 7:30 am, leaves 7:45 am, lunch 1:05 pm (30 min)");
    // No lunch on a day that starts after lunch time, nor after the last stop; with no day plan nothing is added.
    expect(routeTimeline({ startTime: "13:00", minutes: [60, 60], legs: [leg, leg], endLeg: null, day: { loadMinutes: 0, lunchMinutes: 30, lunchAt: "12:00" } }).lunch).toBeNull();
    expect(routeTimeline({ startTime: "11:30", minutes: [60], legs: [leg], endLeg: null, day: { loadMinutes: 0, lunchMinutes: 30, lunchAt: "12:00" } }).lunch).toBeNull();
    const plain = routeTimeline({ startTime: "08:00", minutes: [60], legs: [leg], endLeg: null });
    expect(plain.arrive).toEqual([490]);
    expect(dayText(plain, "08:00")).toBe("leaves 8:00 am");
  });

  it("a crew has a usual start time, and its routes start then", async () => {
    const d = await list();
    expect(d.crews.find((c: any) => c.id === ID.north).startTime).toBe("07:30");
    expect(d.crews.find((c: any) => c.id === ID.south).startTime).toBe("08:00");
    expect(d.day).toEqual({ loadMinutes: 0, lunchMinutes: 0, lunchAt: "12:00" });
    expect((await call("POST", "/crews", "owner", { name: "Bad", color: "#2563eb", memberIds: [], startTime: "7:30am" })).status).toBe(400);
    expect((await lane("north", ["b", "a", "c"])).status).toBe(200);
    expect((await routeOf("north")).startTime).toBe("07:30");
  });

  it("one day gets its own start time, on the board, and goes back to the usual one", async () => {
    expect((await call("PUT", "/dispatch/crew-start", "ann", { date: today, crewId: ID.north, startTime: "06:45" })).status).toBe(403);
    expect((await call("PUT", "/dispatch/crew-start", "mgr", { date: today, crewId: ID.north, startTime: "6:45" })).status).toBe(400);
    expect((await call("PUT", "/dispatch/crew-start", "mgr", { date: today, crewId: ID.mgr, startTime: "06:45" })).status).toBe(400);
    const set = await call("PUT", "/dispatch/crew-start", "mgr", { date: today, crewId: ID.north, startTime: "06:45" });
    expect(set.body).toMatchObject({ startTime: "06:45", own: true });
    expect((await routeOf("north")).startTime).toBe("06:45");
    expect((await list()).starts).toEqual([{ crewId: ID.north, date: today, startTime: "06:45" }]);
    // The same on the other board.
    expect((await call("GET", `/dispatch?from=${today}&to=${today}`, "mgr")).body.starts).toHaveLength(1);
    // A day with no route yet: its route starts then once there is one.
    const tomorrow = plus(today, 1);
    await call("PUT", "/dispatch/crew-start", "mgr", { date: tomorrow, crewId: ID.north, startTime: "09:15" });
    await lane("north", ["a2"], tomorrow);
    expect((await routeOf("north", tomorrow)).startTime).toBe("09:15");
    // Blank: the crew's usual time again, and nothing kept for the day.
    expect((await call("PUT", "/dispatch/crew-start", "mgr", { date: today, crewId: ID.north, startTime: "" })).body).toMatchObject({ startTime: "07:30", own: false });
    expect((await routeOf("north")).startTime).toBe("07:30");
    expect((await list()).starts).toEqual([]);
  });

  it("changing a crew's usual start moves its coming routes, but not a day with its own time", async () => {
    const later = plus(today, 2);
    await lane("north", ["a3"], later);
    expect((await routeOf("north", later)).startTime).toBe("07:30");
    expect((await call("PUT", `/crews/${ID.north}`, "owner", { name: "North", color: "#2563eb", memberIds: [ID.ann], dailyHours: 8, startTime: "07:00" })).status).toBe(200);
    expect((await routeOf("north")).startTime).toBe("07:00");
    expect((await routeOf("north", later)).startTime).toBe("07:00");
    expect((await routeOf("north", plus(today, 1))).startTime).toBe("09:15");
    // A save that doesn't say (an older app) leaves it alone.
    await call("PUT", `/crews/${ID.north}`, "owner", { name: "North", color: "#2563eb", memberIds: [ID.ann], dailyHours: 8 });
    expect((await list()).crews.find((c: any) => c.id === ID.north).startTime).toBe("07:00");
  });

  it("loading up and lunch are company settings (admins), kept apart from the routing ones", async () => {
    expect((await call("PUT", "/dispatch/settings", "mgr", { loadMinutes: 15 })).status).toBe(403);
    expect((await call("PUT", "/dispatch/settings", "owner", { lunchAt: "noon" })).status).toBe(400);
    expect((await call("PUT", "/dispatch/settings", "owner", { loadMinutes: 500 })).status).toBe(400);
    await call("PUT", "/dispatch/settings", "owner", { routing: "estimate", roadUrl: "https://roads.example.test" });
    const saved = await call("PUT", "/dispatch/settings", "owner", { loadMinutes: 15, lunchMinutes: 30, lunchAt: "11:00" });
    expect(saved.body).toMatchObject({ day: { loadMinutes: 15, lunchMinutes: 30, lunchAt: "11:00" }, roadUrl: "https://roads.example.test", routing: "estimate" });
    expect((await list()).day).toEqual({ loadMinutes: 15, lunchMinutes: 30, lunchAt: "11:00" });
    // The day now leaves at 7:15 and has lunch after the long stop.
    const p = await plan();
    expect(p.line.leaveAt).toBe(7 * 60 + 15);
    expect(p.minutes).toEqual([240, 60, 30]);
    expect(p.line.lunch).toMatchObject({ after: 0, minutes: 30 });
  });

  it("the route sheet and the tech's own list say about when each stop is reached, in route order", async () => {
    const p = await plan();
    const sheet = (await call("GET", `/visits/route-sheet?date=${today}`, "ann")).body.sheets[0];
    expect(sheet.stops.map((s: any) => s.visitId)).toEqual([ID.b, ID.a, ID.c]);
    expect(sheet.stops.map((s: any) => s.arrive)).toEqual(p.line.arrive.map(aboutTime));
    expect(sheet.day).toContain("Starts 7:00 AM · leaves 7:15 AM · lunch about");
    expect(sheet.day).toContain("back about");
    const pdf = await app.inject({ method: "GET", url: `/visits/route-sheet.pdf?date=${today}`, headers: { authorization: `Bearer ${T.ann}` } });
    expect(pdf.statusCode).toBe(200);
    const mine = (await call("GET", "/visits?mine=true&status=active", "ann")).body.items;
    const todays = mine.filter((v: any) => v.date === today);
    expect(todays.map((v: any) => v.id)).toEqual([ID.b, ID.a, ID.c]);
    expect(todays.map((v: any) => v.route)).toEqual(p.line.arrive.map((at: number, i: number) => ({ stop: i + 1, of: 3, arrive: aboutTime(at) })));
    // Later days aren't given times (they're not planned yet).
    expect(mine.find((v: any) => v.id === ID.a3).route).toBeNull();
  });

  it("Arrived keeps the plan as it stood; a stop's own time doesn't move the day's plan; reopening clears it", async () => {
    const p = await plan();
    expect((await call("POST", `/visits/${ID.b}/start`, "ann")).status).toBe(200);
    const b = await row("b");
    expect(b.planned).toEqual({ arrive: Math.round(p.line.arrive[0]), stop: 1, minutes: 240 });
    expect(b.arrived).toBeTypeOf("number");
    // It took far less than planned: today's plan still counts the planned time.
    const [vb] = await db.select().from(visits).where(eq(visits.id, ID.b));
    await call("POST", `/visits/${ID.b}/complete`, "ann", {});
    await db.update(visits).set({ startedAt: new Date(vb.plannedArriveAt!.getTime() + 10 * 60_000), completedAt: new Date(vb.plannedArriveAt!.getTime() + 110 * 60_000), timedMinutes: 100 }).where(eq(visits.id, ID.b));
    expect((await row("b")).estMinutes).toBe(240);
    expect((await plan()).line.arrive).toEqual(p.line.arrive);
    // The next stop: reached 12 minutes after the first was finished.
    await call("POST", `/visits/${ID.a}/start`, "ann");
    await db.update(visits).set({ startedAt: new Date(vb.plannedArriveAt!.getTime() + 122 * 60_000) }).where(eq(visits.id, ID.a));
    expect((await row("a")).planned).toMatchObject({ stop: 2, minutes: 60, arrive: Math.round(p.line.arrive[1]) });
    // Reopened (or skipped): the kept plan goes with the arrival.
    await call("POST", `/visits/${ID.c}/start`, "ann");
    expect((await row("c")).planned).toMatchObject({ stop: 3 });
    await call("POST", `/visits/${ID.c}/reopen`, "ann");
    expect(await row("c")).toMatchObject({ planned: null, arrived: null });
  });

  it("planned versus actual: arrivals, time at stops and time between stops, by crew and day", async () => {
    expect((await call("GET", `/dispatch/plan-vs-actual?from=${today}&to=${today}`, "ann")).status).toBe(403);
    const r = (await call("GET", `/dispatch/plan-vs-actual?from=${today}&to=${today}`, "mgr")).body;
    expect(r.days).toHaveLength(1);
    const day = r.days[0];
    expect(day).toMatchObject({ date: today, crew: "North", stops: 2, firstOff: 10 });
    const [b, a] = day.rows;
    expect(b).toMatchObject({ id: ID.b, stop: 1, off: 10, plannedMinutes: 240, actualMinutes: 100, betweenPlanned: null });
    // Between the two: planned is lunch (30) plus the drive; it took 12 minutes.
    const p = await plan();
    expect(a).toMatchObject({ id: ID.a, stop: 2, actualMinutes: null, betweenActual: 12, betweenPlanned: Math.round(p.line.arrive[1]) - Math.round(p.line.arrive[0]) - 240 });
    expect(a.off).toBe(Math.round(p.line.arrive[0]) + 122 - Math.round(p.line.arrive[1]));
    expect(r.totals).toMatchObject({ stops: 2, firstOff: 10, onSite: { planned: 240, actual: 100, stops: 1 }, between: { actual: 12, legs: 1 } });
    // One crew only, and the last two weeks when no dates are given.
    expect((await call("GET", `/dispatch/plan-vs-actual?crewId=${ID.south}`, "mgr")).body).toMatchObject({ from: plus(today, -13), to: today, days: [] });
  });
});
