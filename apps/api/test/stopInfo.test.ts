/**
 * What the phone app's Open stop needs from each of the tech's stops: whether the customer wants a notice before the
 * visit (the property's own choice, else the customer's), whether the work order applies chemicals (the Chemicals
 * button, and no completing without them), and each line's part of the lawn (what to treat).
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { FastifyInstance } from "fastify";
import { eq } from "drizzle-orm";
import { buildApp } from "../src/app";
import { db, pool } from "../src/db";
import { customers, properties } from "../src/db/schema";
import { flushNotifications, setPushTransport } from "../src/lib/notify";

const suffix = Date.now();
let app: FastifyInstance;
const email = (x: string) => `${x}-${suffix}@stopinfo.test`;
const T: Record<string, string> = {};
const ID: Record<string, string> = {};
let today = "";
async function call(method: string, url: string, who: string, payload?: unknown) {
  const res = await app.inject({ method: method as never, url, payload: payload as never, headers: { authorization: `Bearer ${T[who]}` } });
  return { status: res.statusCode, body: res.json() };
}
const plus = (d: string, n: number) => new Date(Date.parse(`${d}T12:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);
const mine = async () => (await call("GET", `/visits?mine=true&status=active&to=${plus(today, 8)}`, "ann")).body.items as any[];

beforeAll(async () => {
  setPushTransport({ send: async (m) => m.map(() => ({ status: "ok" as const, id: "x" })) });
  app = await buildApp({ logger: false });
  T.owner = (await app.inject({ method: "POST", url: "/auth/signup", payload: { companyName: "Stop Info Co", firstName: "Sue", lastName: "Owner", email: email("owner"), password: "password123" } })).json().token;
  await call("PUT", "/auth/policy", "owner", { twoFactorRequiredFor: "none" });
  ID.ann = (await call("POST", "/employees", "owner", { firstName: "Ann", lastName: "Tech", email: email("ann"), password: "password123", role: "employee" })).body.id;
  T.ann = (await app.inject({ method: "POST", url: "/auth/login", payload: { email: email("ann"), password: "password123" } })).json().token;
  today = (await call("GET", "/todos?limit=1", "owner")).body.today;
  ID.fert = (await call("POST", "/service-types", "owner", { name: "Fertilizer", priceCents: 5000, chemical: true })).body.id;
  ID.mow = (await call("POST", "/service-types", "owner", { name: "Mowing", priceCents: 4000 })).body.id;
  for (const k of ["a", "b"]) {
    ID[`c${k}`] = (await call("POST", "/customers", "owner", { firstName: k.toUpperCase(), lastName: "Lee", email: email(k), property: { street: `${k} St`, city: "Norman", zip: "73069", lawnSqFt: 10000 } })).body.id;
    ID[`p${k}`] = (await call("GET", `/customers/${ID[`c${k}`]}`, "owner")).body.properties[0].id;
  }
  const wo = async (k: string, lines: unknown[]) => (await call("POST", "/visits", "owner", { title: `Visit ${k}`, customerId: ID[`c${k}`], propertyId: ID[`p${k}`], scheduling: "single", date: today, assigneeIds: [ID.ann], lines })).body.id as string;
  ID.va = await wo("a", [{ serviceTypeId: ID.fert, description: "Fertilizer", quantity: 1, unitPriceCents: 5000, lawnArea: "front" }]);
  ID.vb = await wo("b", [{ serviceTypeId: ID.mow, description: "Mowing", quantity: 1, unitPriceCents: 4000 }]);
});

afterAll(async () => {
  await app.close();
  await flushNotifications();
  await pool.end();
});

describe("what the Open stop shows", () => {
  it("says which stops apply chemicals, and each line's part of the lawn", async () => {
    const stops = await mine();
    const a = stops.find((v) => v.id === ID.va);
    const b = stops.find((v) => v.id === ID.vb);
    expect(a.chemical).toBe(true);
    expect(b.chemical).toBe(false);
    expect(a.lines[0]).toMatchObject({ description: "Fertilizer", lawnArea: "front" });
    expect(b.lines[0].lawnArea).toBe("whole");
  });

  it("gives the pre-visit notice: the property's own choice, else the customer's, else none", async () => {
    expect((await mine()).find((v) => v.id === ID.va).notifyBefore).toBe("none");
    await db.update(customers).set({ notifyBefore: "text" }).where(eq(customers.id, ID.ca));
    expect((await mine()).find((v) => v.id === ID.va).notifyBefore).toBe("text");
    await db.update(properties).set({ notifyBefore: "call" }).where(eq(properties.id, ID.pa));
    const stops = await mine();
    expect(stops.find((v) => v.id === ID.va).notifyBefore).toBe("call");
    expect(stops.find((v) => v.id === ID.vb).notifyBefore).toBe("none");
  });
});
