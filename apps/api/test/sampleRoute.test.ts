/**
 * Today's sample route in the test company: stops at the sample customers on the Sample truck for the person asking,
 * in driving order, so the phone app's Today has something to show. Filling again starts over and clearing takes the
 * stops away, but a stop that was started is left as it is. Never in the real company.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { FastifyInstance } from "fastify";
import { and, eq } from "drizzle-orm";
import { buildApp } from "../src/app";
import { db, pool } from "../src/db";
import { crews, properties, visits } from "../src/db/schema";
import { flushNotifications, setPushTransport } from "../src/lib/notify";
import { companyToday } from "../src/lib/payRates";
import { SAMPLE_ROUTE_STOPS, SAMPLE_TRUCK } from "../src/lib/sampleRoute";

let app: FastifyInstance;
const suffix = Date.now();
const email = (n: string) => `${n}-${suffix}@sampleroute.test`;
const T: Record<string, string> = {};
let testCompanyId = "";
let today = "";

async function call(method: string, url: string, token: string, payload?: unknown) {
  const res = await app.inject({ method: method as never, url, payload: payload as never, headers: { authorization: `Bearer ${token}` } });
  return { status: res.statusCode, body: res.json() };
}
const inAWeek = () => { const d = new Date(`${today}T12:00:00Z`); d.setUTCDate(d.getUTCDate() + 8); return d.toISOString().slice(0, 10); };
const myStops = async (token: string) => (await call("GET", `/visits?mine=true&status=active&to=${inAWeek()}`, token)).body.items as any[];

beforeAll(async () => {
  setPushTransport({ send: async (m) => m.map(() => ({ status: "ok" as const, id: "x" })) });
  app = await buildApp({ logger: false });
  const signup = await app.inject({ method: "POST", url: "/auth/signup", payload: { companyName: "Route Co", firstName: "Rita", lastName: "Owner", email: email("owner"), password: "password123" } });
  T.owner = signup.json().token;
  await call("PUT", "/auth/policy", T.owner, { twoFactorRequiredFor: "none" });
  await call("POST", "/employees", T.owner, { firstName: "Adam", lastName: "Admin", email: email("admin"), password: "password123", role: "admin" });
  T.admin = (await app.inject({ method: "POST", url: "/auth/login", payload: { email: email("admin"), password: "password123" } })).json().token;
  await call("POST", "/auth/test-company", T.owner);
  const inTest = await call("POST", "/auth/test-company/open", T.owner);
  T.testOwner = inTest.body.token;
  testCompanyId = inTest.body.company.id;
  T.testAdmin = (await call("POST", "/auth/test-company/open", T.admin)).body.token;
  today = await companyToday(testCompanyId);
});

afterAll(async () => {
  await app.close();
  await flushNotifications();
  await pool.end();
});

describe("sample route", () => {
  it("is only made in the test company", async () => {
    const r = await call("POST", "/auth/test-company/sample-route", T.owner);
    expect(r.status).toBe(400);
    expect(r.body.error).toMatch(/only made in the test company/);
    expect((await myStops(T.owner)).length).toBe(0);
  });

  it("fills today with sample stops on the Sample truck, in driving order, on the person's Today", async () => {
    const r = await call("POST", "/auth/test-company/sample-route", T.testOwner);
    expect(r.status).toBe(200);
    expect(r.body).toMatchObject({ truck: SAMPLE_TRUCK, date: today, removed: 0, kept: 0 });
    expect(r.body.stops).toBeGreaterThanOrEqual(8);
    expect(r.body.stops).toBeLessThanOrEqual(SAMPLE_ROUTE_STOPS);
    const stops = await myStops(T.testOwner);
    expect(stops.length).toBe(r.body.stops);
    expect(stops.every((v) => v.date === today && v.status === "open")).toBe(true);
    // In route order, each with its place and about when it's reached.
    expect(stops.map((v) => v.route?.stop)).toEqual(stops.map((_, i) => i + 1));
    expect(stops.every((v) => typeof v.route?.arrive === "string")).toBe(true);
    // The Customers tab's list with nothing typed: the same stops, in the same route order, with their numbers.
    const listed = (await call("GET", "/field/search?q=", T.testOwner)).body.items as { propertyId: string; stop?: number; why?: string }[];
    expect(listed.map((x) => x.propertyId)).toEqual(stops.map((v) => v.propertyId));
    expect(listed.map((x) => x.stop)).toEqual(stops.map((_, i) => i + 1));
    expect(listed.every((x) => x.why === "today")).toBe(true);
    // One stop per property, none outside the service area (the Blanchard sample).
    expect(new Set(stops.map((v) => v.propertyId)).size).toBe(stops.length);
    const [outside] = await db.select({ id: properties.id }).from(properties).where(and(eq(properties.companyId, testCompanyId), eq(properties.city, "Blanchard")));
    expect(outside).toBeTruthy();
    expect(stops.some((v) => v.propertyId === outside.id)).toBe(false);
    // The test company had no services: a sample one was made, and each stop is priced with it.
    expect(stops.every((v) => v.title === "Lawn treatment (sample)")).toBe(true);
    expect(stops.every((v) => v.totalCents === 5500)).toBe(true);
    // The truck has the person on it, and the real company has nothing new.
    const [truck] = await db.select().from(crews).where(and(eq(crews.companyId, testCompanyId), eq(crews.name, SAMPLE_TRUCK)));
    expect(truck).toBeTruthy();
    expect((await myStops(T.owner)).length).toBe(0);
  });

  it("filling again starts over, but keeps a stop that was started", async () => {
    const before = await myStops(T.testOwner);
    const started = before[2];
    await db.update(visits).set({ status: "on_site", startedAt: new Date() }).where(eq(visits.id, started.id));
    const r = await call("POST", "/auth/test-company/sample-route", T.testOwner);
    expect(r.body).toMatchObject({ removed: before.length - 1, kept: 1 });
    const after = await myStops(T.testOwner);
    expect(after.length).toBe(r.body.stops + 1);
    expect(after.filter((v) => v.id === started.id).length).toBe(1);
    // The started one's property isn't visited twice, and the new ones are new work orders.
    expect(after.filter((v) => v.propertyId === started.propertyId).length).toBe(1);
    expect(after.filter((v) => v.id !== started.id).every((v) => !before.some((b) => b.id === v.id))).toBe(true);
  });

  it("someone else filling joins the same truck and sees the day too", async () => {
    const r = await call("POST", "/auth/test-company/sample-route", T.testAdmin);
    expect(r.status).toBe(200);
    expect(r.body.kept).toBe(1);
    expect((await myStops(T.testAdmin)).length).toBe(r.body.stops + 1);
  });

  it("clearing takes the untouched stops away and leaves the started one", async () => {
    const r = await call("DELETE", "/auth/test-company/sample-route", T.testOwner);
    expect(r.status).toBe(200);
    expect(r.body).toMatchObject({ stops: 0, kept: 1 });
    expect(r.body.removed).toBeGreaterThan(0);
    const left = await myStops(T.testOwner);
    expect(left.length).toBe(1);
    expect(left[0].status).toBe("on_site");
    // Clearing again finds nothing more to take.
    expect((await call("DELETE", "/auth/test-company/sample-route", T.testOwner)).body).toMatchObject({ removed: 0, kept: 1 });
  });
});
