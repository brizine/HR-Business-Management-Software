/** Truck tablets: someone on the clock signs in with a short PIN on a tablet a Time clock admin set up. */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { FastifyInstance } from "fastify";
import { buildApp } from "../src/app";
import { pool } from "../src/db";
import { flushNotifications } from "../src/lib/notify";

let app: FastifyInstance;
const suffix = Date.now();
const email = (n: string) => `${n}-${suffix}@tablet.test`;
const T: Record<string, string> = {};
const ID: Record<string, string> = {};
let tablet = "";

async function call(method: string, url: string, who: string | null, payload?: unknown, headers: Record<string, string> = {}) {
  const res = await app.inject({ method: method as never, url, payload: payload as never, headers: { ...(who ? { authorization: `Bearer ${T[who]}` } : {}), ...headers } });
  let body: any = null;
  try { body = res.json(); } catch { body = res.body; }
  return { status: res.statusCode, body };
}
const here = () => call("GET", "/tablets/here", null, undefined, { "x-tablet-token": tablet });
const pinIn = (who: string, pin: string) => call("POST", "/tablets/sign-in", null, { token: tablet, employeeId: ID[who], pin });

beforeAll(async () => {
  app = await buildApp({ logger: false });
  const signup = (await app.inject({ method: "POST", url: "/auth/signup", payload: { companyName: "Tablet Co", firstName: "Ann", lastName: "Owner", email: email("owner"), password: "password123" } })).json();
  T.owner = signup.token; ID.owner = signup.user.id;
  for (const name of ["crew", "other"]) {
    const e = await call("POST", "/employees", "owner", { firstName: name, lastName: "Person", email: email(name), password: "password123", role: "employee" });
    ID[name] = e.body.id;
    T[name] = (await app.inject({ method: "POST", url: "/auth/login", payload: { email: email(name), password: "password123" } })).json().token;
  }
});

afterAll(async () => {
  await app.close();
  await flushNotifications();
  await pool.end();
});

describe("truck tablets and PINs", () => {
  it("sets your own PIN, refusing ones anyone would guess, and never sends the PIN back", async () => {
    expect((await call("GET", "/tablets/my-pin", "crew")).body.hasPin).toBe(false);
    for (const weak of ["1234", "0000", "987654", "12", "abcd"]) expect((await call("PUT", "/tablets/my-pin", "crew", { pin: weak })).status).toBe(400);
    expect((await call("PUT", "/tablets/my-pin", "crew", { pin: "2580" })).status).toBe(200);
    expect((await call("GET", "/tablets/my-pin", "crew")).body.hasPin).toBe(true);
    const person = (await call("GET", `/employees/${ID.crew}`, "owner")).body;
    expect(person.hasPin).toBe(true);
    expect(person).not.toHaveProperty("pinHash");
    expect(JSON.stringify((await call("GET", "/employees", "owner")).body)).not.toContain("pinHash");
  });

  it("only Time clock admins set tablets up; the token comes back once", async () => {
    expect((await call("POST", "/tablets", "crew", { name: "Truck 7" })).status).toBe(403);
    const made = await call("POST", "/tablets", "owner", { name: "Truck 7" });
    expect(made.status).toBe(200);
    tablet = made.body.token;
    expect(tablet.length).toBeGreaterThan(20);
    const list = (await call("GET", "/tablets", "owner")).body;
    expect(list.map((t: any) => t.name)).toEqual(["Truck 7"]);
    expect(JSON.stringify(list)).not.toContain(tablet);
  });

  it("lists nobody until someone with a PIN is on the clock, and won't sign in someone who isn't", async () => {
    expect((await call("GET", "/tablets/here", null)).status).toBe(401);
    const h = await here();
    expect(h.body.tablet.name).toBe("Truck 7");
    expect(h.body.people).toEqual([]);
    const r = await pinIn("crew", "2580");
    expect(r.status).toBe(403);
    expect(r.body.code ?? r.body.error).toBeTruthy();
  });

  it("signs in someone on the clock with the right PIN, for a working day", async () => {
    expect((await call("POST", "/time/clock-in", "crew", {})).status).toBe(200);
    // On the clock but without a PIN: not listed.
    expect((await call("POST", "/time/clock-in", "other", {})).status).toBe(200);
    expect((await here()).body.people.map((p: any) => p.name)).toEqual(["crew Person"]);
    expect((await pinIn("crew", "1111")).status).toBe(401);
    const ok = await pinIn("crew", "2580");
    expect(ok.status).toBe(200);
    const me = await app.inject({ method: "GET", url: "/auth/me", headers: { authorization: `Bearer ${ok.body.token}` } });
    expect(me.json().user.id).toBe(ID.crew);
    const exp = JSON.parse(Buffer.from(ok.body.token.split(".")[1], "base64url").toString()).exp;
    expect(exp * 1000 - Date.now()).toBeLessThan(15 * 3_600_000);
    expect((await call("GET", "/tablets", "owner")).body[0].lastUsedAt).toBeTruthy();
  });

  it("still lets them in while out at lunch", async () => {
    expect((await call("POST", "/time/clock-out", "crew", { lunch: true })).status).toBe(200);
    expect((await here()).body.people.map((p: any) => p.name)).toEqual(["crew Person"]);
    expect((await pinIn("crew", "2580")).status).toBe(200);
    await call("POST", "/time/clock-in", "crew", {});
  });

  it("locks PIN sign-in after five wrong PINs", async () => {
    for (let i = 0; i < 5; i++) expect((await pinIn("crew", "9876")).status).toBe(401);
    expect((await pinIn("crew", "2580")).status).toBe(429);
  });

  it("won't sign in by PIN someone whose role needs two-factor", async () => {
    expect((await call("PUT", "/tablets/my-pin", "owner", { pin: "4826" })).status).toBe(200);
    expect((await call("POST", "/time/clock-in", "owner", {})).status).toBe(200);
    const r = await pinIn("owner", "4826");
    expect(r.status).toBe(403);
  });

  it("stops working at once when the tablet is removed", async () => {
    const [t] = (await call("GET", "/tablets", "owner")).body;
    expect((await call("DELETE", `/tablets/${t.id}`, "owner")).status).toBe(200);
    expect((await here()).status).toBe(401);
    expect((await call("GET", "/tablets", "owner")).body).toEqual([]);
  });
});
