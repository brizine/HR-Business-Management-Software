/** Time clock: out to lunch (unpaid) and paid breaks, the status the app and website show, and who's in. */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { FastifyInstance } from "fastify";
import { buildApp } from "../src/app";
import { pool } from "../src/db";
import { flushNotifications } from "../src/lib/notify";

let app: FastifyInstance;
const suffix = Date.now();
const email = (n: string) => `${n}-${suffix}@lunch.test`;
const T: Record<string, string> = {};
const ID: Record<string, string> = {};

async function call(method: string, url: string, who: string, payload?: unknown) {
  const res = await app.inject({ method: method as never, url, payload: payload as never, headers: { authorization: `Bearer ${T[who]}` } });
  return { status: res.statusCode, body: res.json() };
}
const status = async (who = "crew") => (await call("GET", "/time/status", who)).body;
const who = async () => (await call("GET", "/time/who-is-in", "owner")).body as any[];

beforeAll(async () => {
  app = await buildApp({ logger: false });
  const signup = await app.inject({ method: "POST", url: "/auth/signup", payload: { companyName: "Lunch Co", firstName: "Ann", lastName: "Owner", email: email("owner"), password: "password123" } });
  T.owner = signup.json().token;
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

describe("lunch and paid breaks", () => {
  it("shows clocked out, then clocked in, with the usual lunch and break lengths", async () => {
    const before = await status();
    expect(before.state.kind).toBe("out");
    expect(before.usual).toEqual({ lunchMinutes: 30, breakMinutes: 15 });
    expect((await call("POST", "/time/clock-in", "crew", {})).status).toBe(200);
    const after = await status();
    expect(after.state.kind).toBe("in");
    expect(after.openEntry).toBeTruthy();
  });

  it("takes a paid break, one at a time, shown to managers", async () => {
    expect((await call("POST", "/time/break/start", "crew")).status).toBe(200);
    expect((await call("POST", "/time/break/start", "crew")).status).toBe(409);
    expect((await status()).state.kind).toBe("break");
    const row = (await who()).find((w) => w.employeeId === ID.crew);
    expect(row.state).toBe("break");
    expect((await call("POST", "/time/break/end", "crew")).status).toBe(200);
    expect((await call("POST", "/time/break/end", "crew")).status).toBe(409);
    expect((await status()).state.kind).toBe("in");
    const [entry] = (await call("GET", "/time/entries", "crew")).body;
    expect(entry.breaks).toHaveLength(1);
    expect(entry.breaks[0].endedAt).toBeTruthy();
  });

  it("can't take a break or go to lunch when clocked out", async () => {
    expect((await call("POST", "/time/break/start", "other")).status).toBe(409);
    expect((await call("POST", "/time/clock-out", "other", { lunch: true })).status).toBe(409);
  });

  it("goes out to lunch (ending an open break), is listed as out at lunch, and comes back", async () => {
    await call("POST", "/time/break/start", "crew");
    const out = await call("POST", "/time/clock-out", "crew", { lunch: true });
    expect(out.status).toBe(200);
    expect(out.body.clockOutReason).toBe("lunch");
    const s = await status();
    expect(s.state.kind).toBe("lunch");
    expect(s.openEntry).toBeNull();
    expect(s.openBreak).toBeNull();
    const [entry] = (await call("GET", "/time/entries", "crew")).body;
    expect(entry.breaks.every((b: any) => b.endedAt)).toBe(true);
    const row = (await who()).find((w) => w.employeeId === ID.crew);
    expect(row.state).toBe("lunch");
    expect((await call("POST", "/time/clock-out", "crew", { lunch: true })).status).toBe(409);
    // Back from lunch: a new punch, and the day joins across the lunch.
    expect((await call("POST", "/time/clock-in", "crew", {})).status).toBe(200);
    const back = await status();
    expect(back.state.kind).toBe("in");
    const entries = (await call("GET", "/time/entries", "crew")).body as any[];
    expect(back.state.dayStart).toBe(new Date(entries[entries.length - 1].clockIn).toISOString());
    expect((await who()).filter((w) => w.employeeId === ID.crew).map((w) => w.state)).toEqual(["in"]);
  });

  it("ends the day from lunch: the lunch punch becomes the last one", async () => {
    await call("POST", "/time/clock-out", "crew", { lunch: true });
    const done = await call("POST", "/time/clock-out", "crew", {});
    expect(done.status).toBe(200);
    expect(done.body.clockOutReason).toBeNull();
    expect((await status()).state.kind).toBe("out");
    expect((await who()).some((w) => w.employeeId === ID.crew)).toBe(false);
    expect((await call("POST", "/time/clock-out", "crew", {})).status).toBe(409);
  });
});
