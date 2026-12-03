/**
 * Drive times with traffic: a third Drive times choice. The road server still measures the route; the company's
 * traffic service (HERE or TomTom, pretend ones here) times each drive for the hour the crew makes it. Only
 * coordinates and times go out, the key stays encrypted and never comes back, and anything that goes wrong leaves
 * the route on road times.
 */
import { createServer, type Server } from "node:http";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { FastifyInstance } from "fastify";
import { eq } from "drizzle-orm";
import { routeTimeline } from "@crewdesk/shared";
import { buildApp } from "../src/app";
import { db, pool } from "../src/db";
import { companies, properties, trafficUsage } from "../src/db/schema";
import { setDispatchLocator } from "../src/lib/dispatch";
import { clearTrafficCache, localTime } from "../src/lib/traffic";
import { setEmailTransport } from "../src/lib/channels";
import { flushNotifications, setPushTransport } from "../src/lib/notify";

const suffix = Date.now();
let app: FastifyInstance;
const email = (x: string) => `${x}-${suffix}@traffic.test`;
const T: Record<string, string> = {};
const ID: Record<string, string> = {};
let today = "";
let companyId = "";
const plus = (d: string, n: number) => new Date(Date.parse(`${d}T12:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);
async function call(method: string, url: string, who: string, payload?: unknown) {
  const res = await app.inject({ method: method as never, url, payload: payload as never, headers: { authorization: `Bearer ${T[who]}` } });
  let body: any = null;
  try { body = res.json(); } catch { body = res.rawPayload; }
  return { status: res.statusCode, body };
}
const list = async (day = today) => (await call("GET", `/dispatch/list?from=${day}&to=${day}`, "mgr")).body;
const routeOf = async (crew: string, day = today) => (await list(day)).routes.find((r: any) => r.crewId === ID[crew]);
const lane = (crew: string, names: string[], day = today) => call("POST", "/dispatch/lane", "mgr", { date: day, crewId: ID[crew], keys: names.map((n) => `v:${ID[n]}`) });
const used = async () => (await db.select().from(trafficUsage).where(eq(trafficUsage.companyId, companyId)))[0]?.lookups ?? 0;

const HERE_KEY = "here-key-good-1234567890";
const TOMTOM_KEY = "tomtom-key-good-1234567890";
/** Rush hours on the pretend roads: a drive that begins from 7 to 9 or from 4 to 6 takes twice as long. */
const driveAt = (minute: number) => { const h = Math.floor((minute % 1440) / 60); return (h >= 7 && h < 9) || (h >= 16 && h < 18) ? 600 : 300; };
const minuteOf = (iso: string) => Number(iso.slice(11, 13)) * 60 + Number(iso.slice(14, 16));

let roadServer: Server, trafficServer: Server;
let roadUrl = "";
type HereCall = { url: string; departureTime: string; origin: string; destination: string; vias: { at: string; stop: number }[]; durations: number[] };
const hereCalls: HereCall[] = [];
const tomtomCalls: { url: string; departAt: string; from: string; to: string }[] = [];
/** How the pretend traffic services misbehave: "down" answers 500, "short" leaves a drive out of the answer. */
let trouble: "none" | "down" | "short" = "none";

beforeAll(async () => {
  setPushTransport({ send: async (m) => m.map(() => ({ status: "ok" as const, id: "x" })) });
  setEmailTransport({ send: async () => {} });
  setDispatchLocator(async () => ({ lat: 35.26, lng: -97.465 }));
  // The road server (OSRM's shape): every drive is 1,000 m and 100 s.
  roadServer = createServer((req, res) => {
    const n = (req.url ?? "").split("/driving/")[1]?.split("?")[0].split(";").length ?? 0;
    res.setHeader("content-type", "application/json");
    if ((req.url ?? "").startsWith("/route/")) res.end(JSON.stringify({ code: "Ok", routes: [{ geometry: { coordinates: [[-97.465, 35.26], [-97.445, 35.222]] }, legs: Array.from({ length: n - 1 }, () => ({ distance: 1000, duration: 100, steps: [] })) }] }));
    else res.end(JSON.stringify({ code: "Ok", durations: Array.from({ length: n }, (_, i) => Array.from({ length: n }, (_, j) => Math.abs(i - j) * 100)) }));
  });
  await new Promise<void>((done) => roadServer.listen(0, "127.0.0.1", done));
  roadUrl = `http://127.0.0.1:${(roadServer.address() as { port: number }).port}`;
  // The traffic services, in the shapes their documentation gives.
  trafficServer = createServer((req, res) => {
    const u = new URL(req.url ?? "", "http://x");
    res.setHeader("content-type", "application/json");
    if (trouble === "down") { res.statusCode = 500; res.end(JSON.stringify({ title: "Internal error" })); return; }
    if (u.pathname === "/v8/routes") {
      const key = u.searchParams.get("apiKey");
      if (key !== HERE_KEY) { res.statusCode = 401; res.end(JSON.stringify({ error: "Unauthorized", error_description: `apiKey invalid. apiKey not found. (${key})` })); return; }
      const vias = u.searchParams.getAll("via").map((v) => ({ at: v.split("!")[0], stop: Number(v.split("stopDuration=")[1]) }));
      const departureTime = u.searchParams.get("departureTime") ?? "";
      let clock = minuteOf(departureTime);
      const durations: number[] = [];
      for (let k = 0; k <= vias.length; k++) { const d = driveAt(clock); durations.push(d); clock += d / 60 + (vias[k]?.stop ?? 0) / 60; }
      hereCalls.push({ url: req.url ?? "", departureTime, origin: u.searchParams.get("origin") ?? "", destination: u.searchParams.get("destination") ?? "", vias, durations });
      const sections = durations.map((d, k) => ({
        type: "vehicle", departure: { place: { type: "place", ...(k > 0 ? { waypoint: k - 1 } : {}) } }, arrival: { place: { type: "place", ...(k < vias.length ? { waypoint: k } : {}) } },
        postActions: k < vias.length ? [{ action: "wait", duration: vias[k].stop }] : [],
        summary: { duration: d + (vias[k]?.stop ?? 0), baseDuration: 300 + (vias[k]?.stop ?? 0), length: 4000 }, travelSummary: { duration: d, baseDuration: 300, length: 4000 },
      }));
      res.end(JSON.stringify({ routes: [{ id: "r", sections: trouble === "short" ? sections.slice(1) : sections }] }));
      return;
    }
    const m = u.pathname.match(/^\/routing\/1\/calculateRoute\/([^:]+):([^/]+)\/json$/);
    if (m) {
      if (u.searchParams.get("key") !== TOMTOM_KEY) { res.statusCode = 403; res.end(JSON.stringify({ detailedError: { code: "Forbidden", message: "You are not allowed to access this endpoint" } })); return; }
      const departAt = u.searchParams.get("departAt") ?? "";
      tomtomCalls.push({ url: req.url ?? "", departAt, from: m[1], to: m[2] });
      res.end(JSON.stringify({ formatVersion: "0.0.12", routes: [{ summary: { lengthInMeters: 4000, travelTimeInSeconds: driveAt(minuteOf(departAt)), trafficDelayInSeconds: 0, noTrafficTravelTimeInSeconds: 300, departureTime: departAt, arrivalTime: departAt }, legs: [] }] }));
      return;
    }
    res.statusCode = 404; res.end("{}");
  });
  await new Promise<void>((done) => trafficServer.listen(0, "127.0.0.1", done));
  process.env.HERE_ROUTING_URL = process.env.TOMTOM_ROUTING_URL = `http://127.0.0.1:${(trafficServer.address() as { port: number }).port}`;

  app = await buildApp({ logger: false });
  T.owner = (await app.inject({ method: "POST", url: "/auth/signup", payload: { companyName: "Traffic Co", firstName: "Tess", lastName: "Owner", email: email("owner"), password: "password123" } })).json().token;
  await call("PUT", "/auth/policy", "owner", { twoFactorRequiredFor: "none" });
  await call("PUT", "/company", "owner", { name: "Traffic Co", addressLine1: "1601 Deskin Dr", city: "Norman", state: "OK", zip: "73069", email: "office@traffic.test", timezone: "America/Chicago" });
  for (const [who, first, role] of [["mgr", "Mo", "manager"], ["ann", "Ann", "employee"]] as const) {
    ID[who] = (await call("POST", "/employees", "owner", { firstName: first, lastName: who === "mgr" ? "Manager" : "Tech", email: email(who), password: "password123", role })).body.id;
    T[who] = (await app.inject({ method: "POST", url: "/auth/login", payload: { email: email(who), password: "password123" } })).json().token;
  }
  today = (await call("GET", "/todos?limit=1", "owner")).body.today;
  companyId = (await db.select({ id: companies.id }).from(companies).where(eq(companies.name, "Traffic Co")).orderBy(companies.createdAt)).at(-1)!.id;
  ID.fert = (await call("POST", "/service-types", "owner", { name: "Fertilizer", priceCents: 5000, setupMinutes: 5, minutesPer1000: 3 })).body.id;
  const spots = { a: { lat: 35.222, lng: -97.445 }, b: { lat: 35.224, lng: -97.446 }, c: { lat: 35.206, lng: -97.446 } };
  const wo = async (title: string, spot: keyof typeof spots, hours: number, day = today) => {
    if (!ID[`cust${spot}`]) {
      const c = (await call("POST", "/customers", "owner", { firstName: title.split(" ")[0], lastName: "Secretname", email: email(spot), property: { street: `${spot} Hidden St`, city: "Norman", zip: "73069", lawnSqFt: 10000 } })).body.id as string;
      ID[`cust${spot}`] = c;
      ID[`prop${spot}`] = (await call("GET", `/customers/${c}`, "owner")).body.properties[0].id;
      await db.update(properties).set(spots[spot]).where(eq(properties.id, ID[`prop${spot}`]));
    }
    return (await call("POST", "/visits", "owner", { title, customerId: ID[`cust${spot}`], propertyId: ID[`prop${spot}`], scheduling: "single", date: day, crewId: ID.north, assigneeIds: [ID.ann], budgetedHours: hours, lines: [{ serviceTypeId: ID.fert, description: "Fertilizer", quantity: 1, unitPriceCents: 5000 }] })).body.id as string;
  };
  ID.north = (await call("POST", "/crews", "owner", { name: "North", color: "#2563eb", memberIds: [ID.ann], dailyHours: 8, startTime: "07:30" })).body.id;
  ID.a = await wo("Ada round", "a", 1);
  ID.b = await wo("Ben round", "b", 4);
  ID.c = await wo("Cy round", "c", 0.5);
  ID.a2 = await wo("Ada tomorrow", "a", 1, plus(today, 1));
  ID.b2 = await wo("Ben tomorrow", "b", 2, plus(today, 1));
  ID.a3 = await wo("Ada yesterday", "a", 1, plus(today, -1));
  ID.b3 = await wo("Ben yesterday", "b", 2, plus(today, -1));
});

afterAll(async () => {
  delete process.env.HERE_ROUTING_URL;
  delete process.env.TOMTOM_ROUTING_URL;
  await flushNotifications();
  await app.close();
  await pool.end();
  await new Promise((done) => roadServer.close(done));
  await new Promise((done) => trafficServer.close(done));
});

describe("drive times with traffic", () => {
  it("minutes from midnight become a local date and time, rolling into the next day", () => {
    expect(localTime("2026-12-07", 465)).toBe("2026-12-07T07:45:00");
    expect(localTime("2026-12-31", 1440 + 61.4)).toBe("2027-01-01T01:01:00");
  });

  it("traffic can't be picked without a key; the key is encrypted, and no board ever gets it back", async () => {
    const no = await call("PUT", "/dispatch/settings", "owner", { routing: "traffic", roadUrl });
    expect(no.status).toBe(400);
    expect(no.body.error).toMatch(/HERE key/);
    expect((await call("PUT", "/dispatch/settings", "mgr", { routing: "traffic", trafficKey: HERE_KEY })).status).toBe(403);
    const ok = await call("PUT", "/dispatch/settings", "owner", { routing: "traffic", roadUrl, trafficProvider: "here", trafficKey: HERE_KEY, loadMinutes: 15, lunchMinutes: 30, lunchAt: "11:00" });
    expect(ok.status).toBe(200);
    expect(ok.body).toMatchObject({ routing: "traffic", traffic: { provider: "here", hasKey: true, cap: 5000, used: 0, capped: false } });
    const [co] = await db.select({ k: companies.trafficKey }).from(companies).where(eq(companies.id, companyId));
    expect(co.k).toMatch(/^v1\./);
    expect(co.k).not.toContain(HERE_KEY);
    const owner = await call("GET", `/dispatch?from=${today}&to=${today}`, "owner");
    expect(owner.body.settings).toMatchObject({ routing: "traffic", traffic: { provider: "here", hasKey: true, cap: 5000 } });
    const mgr = await call("GET", `/dispatch?from=${today}&to=${today}`, "mgr");
    expect(mgr.body.settings.traffic).toEqual({ provider: "here", capped: false });
    // Nor does it ride along, even encrypted, with a signed-in person's company details.
    const me = (await call("GET", "/auth/me", "owner")).body;
    expect(Object.keys(me.company).filter((k) => /traffic/i.test(k))).toEqual([]);
    for (const body of [ok.body, owner.body, mgr.body, await list(), me]) {
      expect(JSON.stringify(body)).not.toContain(HERE_KEY);
      expect(JSON.stringify(body)).not.toContain(co.k);
    }
  });

  it("the Test button says what the service answered, never repeats the key, and counts as a lookup", async () => {
    const bad = await call("POST", "/dispatch/settings/traffic-test", "owner", { provider: "here", key: "wrong-key-123456" });
    expect(bad.body.ok).toBe(false);
    expect(bad.body.message).toMatch(/HERE didn't accept the key/);
    expect(bad.body.message).toContain("apiKey invalid");
    expect(bad.body.message).not.toContain("wrong-key-123456");
    expect(await used()).toBe(0);
    // With nothing typed, the saved key is tried. Nothing of the company's goes out: two public places.
    const before = hereCalls.length;
    const good = await call("POST", "/dispatch/settings/traffic-test", "owner", { provider: "here" });
    expect(good.body).toMatchObject({ ok: true });
    expect(good.body.message).toMatch(/HERE answered: a test drive across Oklahoma City at 5:00 pm takes 10 min \(5 min on clear roads\)/);
    expect(hereCalls.length).toBe(before + 1);
    expect(hereCalls.at(-1)).toMatchObject({ origin: "35.492200,-97.503300", destination: "35.393100,-97.600700", vias: [] });
    expect(await used()).toBe(1);
    expect((await call("POST", "/dispatch/settings/traffic-test", "mgr", { provider: "here" })).status).toBe(403);
  });

  it("a saved route is timed for its own day and hours: when the truck leaves, how long each stop takes, lunch", async () => {
    const before = hereCalls.length;
    expect((await lane("north", ["a", "b", "c"])).status).toBe(200);
    expect(hereCalls.length).toBe(before + 1);
    const asked = hereCalls.at(-1)!;
    const d = await list();
    const r = d.routes.find((x: any) => x.crewId === ID.north);
    const minutes = r.stops.map((s: any) => d.rows.find((x: any) => `v:${x.id}` === s.key).estMinutes ?? 0);
    // The plan by the road server's times (100 s a drive) says when each drive begins.
    const road = { meters: 1000, seconds: 100 };
    const t = routeTimeline({ startTime: "07:30", minutes, legs: [road, road, road], endLeg: road, day: d.day });
    expect(t.lunch?.after).toBe(1);
    // The truck leaves at 7:45 (7:30 and 15 minutes loading up); each stop is a via with its minutes, and lunch waits at the stop it follows.
    expect(asked.departureTime).toBe(`${today}T07:45:00`);
    expect(asked.origin).toBe("35.260000,-97.465000");
    expect(asked.destination).toBe("35.260000,-97.465000");
    expect(asked.vias.map((v) => v.at)).toEqual(["35.222000,-97.445000", "35.224000,-97.446000", "35.206000,-97.446000"]);
    expect(asked.vias.map((v) => v.stop)).toEqual([minutes[0] * 60, minutes[1] * 60 + 1800, minutes[2] * 60]);
    // Only coordinates and times went out: no names, no addresses.
    expect(asked.url).not.toMatch(/Secretname|Hidden|Ada|Deskin|Traffic%20Co|North/i);
    // Each drive takes what HERE said for its hour; the miles and the line are still the road server's.
    expect(r.measured).toBe("traffic");
    expect(r.stops.map((s: any) => s.leg.seconds)).toEqual(asked.durations.slice(0, 3));
    expect(r.endLeg.seconds).toBe(asked.durations[3]);
    expect(asked.durations[0]).toBe(600);
    expect(r.stops.every((s: any) => s.leg.meters === 1000)).toBe(true);
    expect(r.totalDriveSeconds).toBe(asked.durations.reduce((a, b) => a + b, 0));
    expect(r.trafficSeconds).toBe(asked.durations.reduce((a, b) => a + (b - 300), 0));
    expect(r.geometry.length).toBe(2);
    expect(await used()).toBe(2);
  });

  it("a different start time is a different hour: the day's route is timed again", async () => {
    const before = hereCalls.length;
    expect((await call("PUT", "/dispatch/crew-start", "mgr", { crewId: ID.north, date: today, startTime: "09:15" })).status).toBe(200);
    expect(hereCalls.length).toBe(before + 1);
    expect(hereCalls.at(-1)!.departureTime).toBe(`${today}T09:30:00`);
    const r = await routeOf("north");
    expect(r.startTime).toBe("09:15");
    // Leaving at 9:30 misses the morning rush.
    expect(r.stops[0].leg.seconds).toBe(300);
    expect(r.totalDriveSeconds).toBe(hereCalls.at(-1)!.durations.reduce((a, b) => a + b, 0));
    expect(await used()).toBe(3);
  });

  it("a route still being built stays on road times, and the same route asked twice costs one lookup", async () => {
    const calls = hereCalls.length, count = await used();
    const p = await call("POST", "/dispatch/routes/preview", "mgr", { date: today, keys: ["a", "b", "c"].map((n) => `v:${ID[n]}`) });
    expect(p.body.measured).toBe("road");
    expect(p.body.totalDriveSeconds).toBe(400);
    expect(hereCalls.length).toBe(calls);
    // Update drive times on a day whose routes haven't changed: answered from what was just learned.
    const again = await call("POST", "/dispatch/retime", "mgr", { date: today });
    expect(again.body).toEqual({ routes: 1, traffic: 1 });
    expect(hereCalls.length).toBe(calls);
    expect(await used()).toBe(count);
  });

  it("when the service is down or its answer doesn't fit the stops, the route keeps the road server's times", async () => {
    for (const how of ["down", "short"] as const) {
      trouble = how;
      clearTrafficCache();
      try {
        expect((await lane("north", ["c", "b", "a"])).status).toBe(200);
        const r = await routeOf("north");
        expect(r.measured).toBe("road");
        expect(r.trafficSeconds).toBeNull();
        expect(r.totalDriveSeconds).toBe(400);
        expect(r.stops.map((s: any) => s.key)).toEqual(["c", "b", "a"].map((n) => `v:${ID[n]}`));
      } finally { trouble = "none"; }
    }
    // Asked again once the service is back, the same day is timed with traffic.
    clearTrafficCache();
    expect((await call("POST", "/dispatch/retime", "mgr", { date: today })).body).toEqual({ routes: 1, traffic: 1 });
    expect((await routeOf("north")).measured).toBe("traffic");
  });

  it("at the month's limit Crewdesk stops asking, says so, and uses road times", async () => {
    const count = await used();
    expect((await call("PUT", "/dispatch/settings", "owner", { trafficCap: count })).body.traffic).toMatchObject({ cap: count, used: count, capped: true, hasKey: true });
    clearTrafficCache();
    const calls = hereCalls.length;
    expect((await lane("north", ["a", "b", "c"])).status).toBe(200);
    expect(hereCalls.length).toBe(calls);
    expect((await routeOf("north")).measured).toBe("road");
    expect((await list()).traffic).toEqual({ provider: "here", capped: true });
    expect(await used()).toBe(count);
    expect((await call("PUT", "/dispatch/settings", "owner", { trafficCap: 5000 })).body.traffic).toMatchObject({ cap: 5000, capped: false });
    expect((await call("POST", "/dispatch/retime", "mgr", { date: today })).body).toEqual({ routes: 1, traffic: 1 });
  });

  it("fitting a work order onto a crew's day: the look-ahead asks once, and the move that follows costs nothing more", async () => {
    const day = plus(today, 2), count = await used(), from = hereCalls.length;
    const forDay = () => hereCalls.slice(from).filter((c) => c.departureTime.startsWith(day));
    const pre = await call("POST", "/dispatch/edit/preview", "mgr", { visitIds: [ID.c], date: day, crewId: ID.north, routeOrder: "optimize" });
    expect(pre.body).toMatchObject({ crew: "North", stops: 1, measured: "traffic" });
    expect(forDay().length).toBe(1);
    expect(forDay()[0].departureTime).toBe(`${day}T07:45:00`);
    // Out and back are both in the morning rush: 10 minutes each, where clear roads take 5.
    expect(pre.body.driveSeconds).toBe(1200);
    const moved = await call("POST", "/dispatch/edit", "mgr", { visitIds: [ID.c], to: "board", date: day, crewId: ID.north, routeOrder: "optimize" });
    expect(moved.body).toMatchObject({ to: "board", moved: 1 });
    expect(forDay().length).toBe(1);
    expect(await routeOf("north", day)).toMatchObject({ measured: "traffic", totalDriveSeconds: 1200, trafficSeconds: 600 });
    // The day it left is timed again without it.
    const left = await routeOf("north");
    expect(left.stops.map((s: any) => s.key)).toEqual(["a", "b"].map((n) => `v:${ID[n]}`));
    expect(left.measured).toBe("traffic");
    expect(await used()).toBe(count + 2);
  });

  it("TomTom: a key of its own, one request for each drive at the time it begins, a past time asked as next week's", async () => {
    // Changing the service drops the other service's key, so traffic needs the new one.
    const no = await call("PUT", "/dispatch/settings", "owner", { trafficProvider: "tomtom" });
    expect(no.status).toBe(400);
    expect(no.body.error).toMatch(/TomTom key/);
    // Testing TomTom with nothing typed never tries the saved HERE key on it.
    expect((await call("POST", "/dispatch/settings/traffic-test", "owner", { provider: "tomtom" })).body).toEqual({ ok: false, message: "Enter your TomTom key first." });
    expect((await call("PUT", "/dispatch/settings", "owner", { trafficProvider: "tomtom", trafficKey: TOMTOM_KEY })).body.traffic).toMatchObject({ provider: "tomtom", hasKey: true });
    const bad = await call("POST", "/dispatch/settings/traffic-test", "owner", { provider: "tomtom", key: "wrong-key-123456" });
    expect(bad.body).toMatchObject({ ok: false });
    expect(bad.body.message).toMatch(/TomTom didn't accept the key \(“You are not allowed to access this endpoint”\)/);
    // Tomorrow's route: three drives (shop, two stops, shop), each asked with the time it begins.
    const count = await used(), calls = tomtomCalls.length, day = plus(today, 1);
    expect((await lane("north", ["a2", "b2"], day)).status).toBe(200);
    const mine = tomtomCalls.slice(calls);
    expect(mine.length).toBe(3);
    const d = await list(day);
    const r = d.routes.find((x: any) => x.crewId === ID.north);
    const minutes = r.stops.map((s: any) => d.rows.find((x: any) => `v:${x.id}` === s.key).estMinutes ?? 0);
    const road = { meters: 1000, seconds: 100 };
    const t = routeTimeline({ startTime: "07:30", minutes, legs: [road, road], endLeg: road, day: d.day });
    expect(mine.map((c) => c.departAt).sort()).toEqual([localTime(day, 465), localTime(day, t.arrive[1] - 100 / 60), localTime(day, t.endAt - 100 / 60)].sort());
    expect(mine.map((c) => `${c.from}:${c.to}`).sort()).toEqual(["35.260000,-97.465000:35.222000,-97.445000", "35.222000,-97.445000:35.224000,-97.446000", "35.224000,-97.446000:35.260000,-97.465000"].sort());
    for (const c of mine) expect(c.url).not.toMatch(/Secretname|Hidden|Ada|Deskin|North/i);
    expect(r.measured).toBe("traffic");
    expect(r.stops[0].leg.seconds).toBe(600);
    expect(r.trafficSeconds).toBe(r.totalDriveSeconds - 900);
    expect(await used()).toBe(count + 3);
    // Yesterday's route: its times are past, so each is asked as the same weekday and time next week.
    const past = tomtomCalls.length, yesterday = plus(today, -1);
    expect((await lane("north", ["a3", "b3"], yesterday)).status).toBe(200);
    const old = tomtomCalls.slice(past);
    expect(old.length).toBe(3);
    expect(old.every((c) => c.departAt.slice(0, 10) === plus(today, 6))).toBe(true);
    expect((await routeOf("north", yesterday)).measured).toBe("traffic");
  });

  it("a crew's new usual start times its coming routes again; switching traffic off goes back to road times", async () => {
    const calls = tomtomCalls.length, day = plus(today, 1);
    expect((await call("PUT", `/crews/${ID.north}`, "owner", { name: "North", color: "#2563eb", memberIds: [ID.ann], dailyHours: 8, startTime: "10:00" })).status).toBe(200);
    const r = await routeOf("north", day);
    expect(r.startTime).toBe("10:00");
    expect(tomtomCalls.length).toBeGreaterThan(calls);
    expect(tomtomCalls.slice(calls).some((c) => c.departAt === localTime(day, 615))).toBe(true);
    expect(r.stops[0].leg.seconds).toBe(300);
    // Back on Real roads, nothing more is asked and a re-measured route shows road times. The key stays for next time.
    expect((await call("PUT", "/dispatch/settings", "owner", { routing: "road" })).body).toMatchObject({ routing: "road", traffic: { provider: "tomtom", hasKey: true } });
    const quiet = tomtomCalls.length;
    expect((await call("POST", "/dispatch/retime", "mgr", { date: day })).body).toEqual({ routes: 1, traffic: 0 });
    expect(tomtomCalls.length).toBe(quiet);
    expect(await routeOf("north", day)).toMatchObject({ measured: "road", trafficSeconds: null, totalDriveSeconds: 300 });
  });
});
