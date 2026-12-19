/**
 * Truck tablets: sign in the usual way, clock in, and the app reopens with a short PIN until you clock out. A session
 * reopened with a PIN reaches field work only; the rest asks you to confirm with your two-factor code or password.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { FastifyInstance } from "fastify";
import { eq } from "drizzle-orm";
import { buildApp } from "../src/app";
import { db, pool } from "../src/db";
import { passwordResets } from "../src/db/schema";
import { sha256 } from "../src/lib/crypto";
import { pinCanReach } from "../src/lib/appLock";
import { flushNotifications } from "../src/lib/notify";

let app: FastifyInstance;
const suffix = Date.now();
const email = (n: string) => `${n}-${suffix}@tablet.test`;
const T: Record<string, string> = {};
const ID: Record<string, string> = {};

async function call(method: string, url: string, who: string | null, payload?: unknown) {
  const res = await app.inject({ method: method as never, url, payload: payload as never, headers: who ? { authorization: `Bearer ${T[who] ?? who}` } : {} });
  let body: any = null;
  try { body = res.json(); } catch { body = res.body; }
  return { status: res.statusCode, body };
}
const claims = (token: string) => JSON.parse(Buffer.from(token.split(".")[1], "base64url").toString());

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

describe("what a session reopened with a PIN reaches", () => {
  it("field work yes; personal, pay and office things no", () => {
    for (const [m, u] of [["GET", "/api/visits?mine=true"], ["POST", "/visits/abc/arrive"], ["POST", "/time/clock-out"], ["POST", "/time/break/start"], ["GET", "/texting/threads"], ["POST", "/fuel"], ["GET", "/documents?mine=true"], ["GET", "/pto/requests?mine=true&status=approved"], ["GET", "/time/entries?employeeId=x"], ["POST", "/app-lock/confirm"], ["GET", "/api/company/forecast"]]) {
      expect(pinCanReach(m, u), `${m} ${u}`).toBe(true);
    }
    for (const [m, u] of [["GET", "/employees/abc"], ["PATCH", "/employees/me/profile"], ["POST", "/documents/abc/link"], ["GET", "/tax-forms/w4"], ["GET", "/reviews"], ["POST", "/pto/requests"], ["PATCH", "/time/entries/abc"], ["POST", "/time/entries/approve"], ["PUT", "/app-lock/pin"], ["GET", "/customers"], ["GET", "/payroll"], ["GET", "/documents"], ["GET", "/visitsx"], ["PUT", "/company/weather-links"], ["GET", "/company/settings"]]) {
      expect(pinCanReach(m, u), `${m} ${u}`).toBe(false);
    }
  });
});

describe("truck tablets: reopening with a PIN while on the clock", () => {
  it("sets your own PIN, refusing ones anyone would guess, and never sends the PIN back", async () => {
    expect((await call("GET", "/app-lock/status", "crew")).body).toMatchObject({ hasPin: false, onTheClock: false, confirmWith: "password", lockMinutes: 5 });
    for (const weak of ["1234", "0000", "987654", "12", "abcd"]) expect((await call("PUT", "/app-lock/pin", "crew", { pin: weak })).status).toBe(400);
    expect((await call("PUT", "/app-lock/pin", "crew", { pin: "2580" })).status).toBe(200);
    expect((await call("GET", "/app-lock/status", "crew")).body.hasPin).toBe(true);
    const person = (await call("GET", `/employees/${ID.crew}`, "owner")).body;
    expect(person.hasPin).toBe(true);
    expect(person).not.toHaveProperty("pinHash");
    expect(JSON.stringify((await call("GET", "/employees", "owner")).body)).not.toContain("pinHash");
  });

  it("won't reopen with a PIN once you're clocked out: sign in the usual way", async () => {
    const r = await call("POST", "/app-lock/unlock", "crew", { pin: "2580" });
    expect(r.status).toBe(409);
    expect(r.body.code).toBe("clocked_out");
  });

  it("reopens with the right PIN while on the clock, for field work only, for a working day at most", async () => {
    expect((await call("POST", "/time/clock-in", "crew", {})).status).toBe(200);
    const wrong = await call("POST", "/app-lock/unlock", "crew", { pin: "1111" });
    expect(wrong.status).toBe(403);
    expect(wrong.body.code).toBe("wrong_pin");
    const ok = await call("POST", "/app-lock/unlock", "crew", { pin: "2580" });
    expect(ok.status).toBe(200);
    T.crewPin = ok.body.token;
    expect(claims(T.crewPin).via).toBe("pin");
    expect(claims(T.crewPin).exp * 1000 - Date.now()).toBeLessThan(17 * 3_600_000);
    expect((await call("GET", "/auth/me", "crewPin")).body.user.id).toBe(ID.crew);
    expect((await call("GET", "/visits?mine=true", "crewPin")).status).toBe(200);
    expect((await call("GET", "/time/status", "crewPin")).status).toBe(200);
    // My Info, and changing the PIN, ask first.
    const info = await call("GET", `/employees/${ID.crew}`, "crewPin");
    expect(info.status).toBe(403);
    expect(info.body.code).toBe("confirm_needed");
    expect((await call("PUT", "/app-lock/pin", "crewPin", { pin: "3691" })).body.code).toBe("confirm_needed");
  });

  it("confirming with your password (no two-factor for your role) opens the rest for a few minutes", async () => {
    expect((await call("GET", "/app-lock/status", "crewPin")).body).toMatchObject({ confirmWith: "password", reopenedWithPin: true, onTheClock: true });
    const bad = await call("POST", "/app-lock/confirm", "crewPin", { password: "nope-nope" });
    expect(bad.status).toBe(403);
    const ok = await call("POST", "/app-lock/confirm", "crewPin", { password: "password123" });
    expect(ok.status).toBe(200);
    expect(claims(ok.body.token).via).toBeUndefined();
    expect(claims(ok.body.token).exp * 1000 - Date.now()).toBeLessThan(16 * 60_000);
    T.crewFull = ok.body.token;
    expect((await call("GET", `/employees/${ID.crew}`, "crewFull")).status).toBe(200);
  });

  it("still reopens while out at lunch", async () => {
    expect((await call("POST", "/time/clock-out", "crew", { lunch: true })).status).toBe(200);
    expect((await call("POST", "/app-lock/unlock", "crewPin", { pin: "2580" })).status).toBe(200);
    expect((await call("POST", "/time/clock-in", "crewPin", {})).status).toBe(200);
  });

  it("five wrong PINs lock the PIN and send you back to the usual sign-in", async () => {
    for (let i = 0; i < 4; i++) expect((await call("POST", "/app-lock/unlock", "crew", { pin: "9876" })).status).toBe(403);
    const fifth = await call("POST", "/app-lock/unlock", "crew", { pin: "9876" });
    expect(fifth.status).toBe(429);
    expect(fifth.body.code).toBe("pin_locked");
    expect((await call("POST", "/app-lock/unlock", "crew", { pin: "2580" })).body.code).toBe("pin_locked");
  });

  it("without a PIN, your password reopens it (a full session when your role has no two-factor)", async () => {
    expect((await call("POST", "/time/clock-in", "other", {})).status).toBe(200);
    expect((await call("POST", "/app-lock/unlock", "other", { pin: "2580" })).body.code).toBe("no_pin");
    const r = await call("POST", "/app-lock/unlock", "other", { password: "password123" });
    expect(r.status).toBe(200);
    expect(claims(r.body.token).via).toBeUndefined();
  });

  it("owners and admins use a PIN too; the rest needs their two-factor code", async () => {
    expect((await call("PUT", "/app-lock/pin", "owner", { pin: "4826" })).status).toBe(200);
    expect((await call("POST", "/time/clock-in", "owner", {})).status).toBe(200);
    const r = await call("POST", "/app-lock/unlock", "owner", { pin: "4826" });
    expect(r.status).toBe(200);
    T.ownerPin = r.body.token;
    expect((await call("GET", "/visits?mine=true", "ownerPin")).status).toBe(200);
    expect((await call("GET", "/customers", "ownerPin")).body.code).toBe("confirm_needed");
    expect((await call("GET", "/payroll/settings", "ownerPin")).body.code).toBe("confirm_needed");
    // Their role needs two-factor: a password unlock is a PIN-level session, and confirming takes a code, not the password.
    const pw = await call("POST", "/app-lock/unlock", "owner", { password: "password123" });
    expect(claims(pw.body.token).via).toBe("pin");
    expect((await call("GET", "/app-lock/status", "ownerPin")).body.confirmWith).toBe("email");
    expect((await call("POST", "/app-lock/confirm", "ownerPin", { password: "password123" })).status).toBe(403);
    // An emailed code (made here as if sent) confirms.
    await db.delete(passwordResets).where(eq(passwordResets.employeeId, ID.owner));
    await db.insert(passwordResets).values({ purpose: "login-code", employeeId: ID.owner, tokenHash: sha256(`login-code:${ID.owner}:135790`), expiresAt: new Date(Date.now() + 600_000) });
    const ok = await call("POST", "/app-lock/confirm", "ownerPin", { code: "135790" });
    expect(ok.status).toBe(200);
    T.ownerFull = ok.body.token;
    expect((await call("GET", "/customers", "ownerFull")).status).toBe(200);
  });

  it("signing out everywhere ends a tablet's PIN session too", async () => {
    expect((await call("POST", `/employees/${ID.crew}/sign-out-everywhere`, "owner")).status).toBe(200);
    expect((await call("GET", "/visits?mine=true", "crewPin")).status).toBe(401);
  });
});
