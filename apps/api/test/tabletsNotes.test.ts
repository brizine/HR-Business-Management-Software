/** Tablets as assets (a protected passcode, what's assigned to a person) and the office's notes about an employee. */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { FastifyInstance } from "fastify";
import { eq } from "drizzle-orm";
import { buildApp } from "../src/app";
import { db, pool } from "../src/db";
import { assetPasscodes, sensitiveAccessLog } from "../src/db/schema";
import { flushNotifications, setPushTransport } from "../src/lib/notify";

let app: FastifyInstance;
const suffix = Date.now();
const email = (n: string) => `${n}-${suffix}@tablets.test`;
const T: Record<string, string> = {};
const ID: Record<string, string> = {};

async function call(method: string, url: string, who: string, payload?: unknown) {
  const res = await app.inject({ method: method as never, url, payload: payload as never, headers: { authorization: `Bearer ${T[who]}` } });
  let body: any = null;
  try { body = res.json(); } catch { body = null; }
  return { status: res.statusCode, body, raw: res.body, headers: res.headers };
}

beforeAll(async () => {
  setPushTransport({ send: async (m) => m.map(() => ({ status: "ok" as const, id: "x" })) });
  app = await buildApp({ logger: false });
  T.owner = (await app.inject({ method: "POST", url: "/auth/signup", payload: { companyName: "Tablet Co", firstName: "Olive", lastName: "Owner", email: email("owner"), password: "password123" } })).json().token;
  await call("PUT", "/auth/policy", "owner", { twoFactorRequiredFor: "none" });
  for (const [who, role] of [["admin", "admin"], ["office", "manager"], ["tech", "employee"], ["hand", "employee"]] as const) {
    ID[who] = (await call("POST", "/employees", "owner", { firstName: who, lastName: "Person", email: email(who), password: "password123", role })).body.id;
    T[who] = (await app.inject({ method: "POST", url: "/auth/login", payload: { email: email(who), password: "password123" } })).json().token;
  }
  T.rival = (await app.inject({ method: "POST", url: "/auth/signup", payload: { companyName: "Rival Co", firstName: "Rae", lastName: "Rival", email: email("rival"), password: "password123" } })).json().token;
});

afterAll(async () => {
  await app.close();
  await flushNotifications();
  await pool.end();
});

describe("tablets as assets", () => {
  it("Tablet is an asset type, and a tablet is an asset assigned to a person", async () => {
    expect(JSON.stringify((await call("GET", "/employees/menus", "owner")).body)).toContain('"tablet"');
    const made = await call("POST", "/assets", "office", { name: "iPad 3", type: "tablet", make: "Apple", model: "iPad 10", serialNumber: "DMP123", assignedEmployeeId: ID.tech });
    expect(made.status).toBe(200);
    expect(made.body).toMatchObject({ name: "iPad 3", type: "tablet", assignedEmployeeId: ID.tech });
    ID.ipad = made.body.id;
    ID.truck = (await call("POST", "/assets", "office", { name: "Spray Truck 2", type: "vehicle", assignedEmployeeId: ID.tech })).body.id;
  });

  it("only owners and admins set a passcode; it is stored encrypted and never rides along with the asset", async () => {
    for (const who of ["office", "tech"]) {
      expect((await call("PUT", `/assets/${ID.ipad}/passcode`, who, { passcode: "4821" })).status).toBe(403);
      expect((await call("GET", `/assets/${ID.ipad}/passcode`, who)).status).toBe(403);
      expect((await call("POST", `/assets/${ID.ipad}/passcode/show`, who)).status).toBe(403);
      expect((await call("DELETE", `/assets/${ID.ipad}/passcode`, who)).status).toBe(403);
    }
    expect((await call("GET", `/assets/${ID.ipad}/passcode`, "admin")).body).toEqual({ has: false, setAt: null, setBy: null, lastShownAt: null, lastShownBy: null });
    expect((await call("PUT", `/assets/${ID.ipad}/passcode`, "admin", { passcode: "  " })).status).toBe(400);
    const set = await call("PUT", `/assets/${ID.ipad}/passcode`, "admin", { passcode: "4821" });
    expect(set.status).toBe(200);
    expect(set.body).toMatchObject({ has: true, setBy: "admin Person", lastShownAt: null });
    expect(JSON.stringify(set.body)).not.toContain("4821");
    // In the database it's encrypted.
    const [row] = await db.select().from(assetPasscodes).where(eq(assetPasscodes.assetId, ID.ipad));
    expect(row.secret).toMatch(/^v1\./);
    expect(row.secret).not.toContain("4821");
    // The asset itself, the list of assets and the person's equipment say nothing of it.
    for (const url of [`/assets/${ID.ipad}`, "/assets", `/assets/assigned/${ID.tech}`]) {
      const seen = await call("GET", url, "office");
      expect(seen.status).toBe(200);
      expect(seen.raw).not.toContain("4821");
      expect(seen.raw).not.toContain(row.secret);
      expect(seen.raw).not.toMatch(/passcode|secret/i);
    }
  });

  it("showing it is for owners and admins, and it is written down who looked", async () => {
    const shown = await call("POST", `/assets/${ID.ipad}/passcode/show`, "owner");
    expect(shown.body).toEqual({ passcode: "4821" });
    expect(shown.headers["cache-control"]).toBe("no-store");
    expect((await call("GET", `/assets/${ID.ipad}/passcode`, "admin")).body).toMatchObject({ has: true, setBy: "admin Person", lastShownBy: "Olive Owner" });
    const log = await db.select().from(sensitiveAccessLog).where(eq(sensitiveAccessLog.assetId, ID.ipad));
    expect(log.map((l) => l.action).sort()).toEqual(["passcode_set", "passcode_shown"]);
    // Changed, then removed.
    await call("PUT", `/assets/${ID.ipad}/passcode`, "owner", { passcode: "Blue-Lawn-77" });
    expect((await call("POST", `/assets/${ID.ipad}/passcode/show`, "admin")).body).toEqual({ passcode: "Blue-Lawn-77" });
    expect((await call("DELETE", `/assets/${ID.ipad}/passcode`, "admin")).body).toMatchObject({ has: false, lastShownAt: null });
    expect((await call("POST", `/assets/${ID.ipad}/passcode/show`, "admin")).status).toBe(404);
    // Another company can't reach it at all.
    await call("PUT", `/assets/${ID.ipad}/passcode`, "owner", { passcode: "4821" });
    expect((await call("GET", `/assets/${ID.ipad}/passcode`, "rival")).status).toBe(404);
    expect((await call("POST", `/assets/${ID.ipad}/passcode/show`, "rival")).status).toBe(404);
    expect((await call("PUT", `/assets/${ID.ipad}/passcode`, "rival", { passcode: "0000" })).status).toBe(404);
    expect((await call("POST", `/assets/${ID.ipad}/passcode/show`, "owner")).body).toEqual({ passcode: "4821" });
  });

  it("a person's page lists what's assigned to them: theirs to see, and people and fleet managers'", async () => {
    const mine = await call("GET", `/assets/assigned/${ID.tech}`, "tech");
    expect(mine.body.map((a: any) => [a.name, a.type, a.serialNumber])).toEqual([["iPad 3", "tablet", "DMP123"], ["Spray Truck 2", "vehicle", null]]);
    expect(mine.body[0]).not.toHaveProperty("hasPasscode");
    expect((await call("GET", `/assets/assigned/${ID.tech}`, "hand")).status).toBe(403);
    expect((await call("GET", `/assets/assigned/${ID.tech}`, "office")).body[0]).not.toHaveProperty("hasPasscode");
    // Someone who could open the passcode is told which have one.
    expect((await call("GET", `/assets/assigned/${ID.tech}`, "admin")).body.map((a: any) => [a.name, a.hasPasscode])).toEqual([["iPad 3", true], ["Spray Truck 2", false]]);
    expect((await call("GET", `/assets/assigned/${ID.hand}`, "owner")).body).toEqual([]);
    expect((await call("GET", `/assets/assigned/${ID.tech}`, "rival")).body).toEqual([]);
  });
});

describe("notes about an employee", () => {
  it("people admins keep notes about an employee; the employee, and managers, never see them", async () => {
    expect((await call("GET", `/employees/${ID.tech}/notes`, "admin")).body).toEqual([]);
    expect((await call("POST", `/employees/${ID.tech}/notes`, "admin", { body: " " })).status).toBe(400);
    const added = await call("POST", `/employees/${ID.tech}/notes`, "admin", { body: "Asked to switch to the north route in March." });
    expect(added.status).toBe(200);
    expect(added.body).toEqual([expect.objectContaining({ body: "Asked to switch to the north route in March.", author: "admin Person", editedAt: null })]);
    ID.note = added.body[0].id;
    for (const who of ["tech", "hand", "office"]) {
      expect((await call("GET", `/employees/${ID.tech}/notes`, who)).status).toBe(403);
      expect((await call("POST", `/employees/${ID.tech}/notes`, who, { body: "x" })).status).toBe(403);
      expect((await call("DELETE", `/employees/${ID.tech}/notes/${ID.note}`, who)).status).toBe(403);
    }
    // Nothing of them on the employee's own view of their page, or on a manager's.
    expect((await call("GET", `/employees/${ID.tech}`, "tech")).raw).not.toContain("north route");
    expect((await call("GET", `/employees/${ID.tech}`, "office")).raw).not.toContain("north route");
  });

  it("notes about you aren't shown to you, admin or not; the owner sees all", async () => {
    await call("POST", `/employees/${ID.admin}/notes`, "owner", { body: "Review due in June." });
    const own = await call("GET", `/employees/${ID.admin}/notes`, "admin");
    expect(own.status).toBe(403);
    expect(own.body.error).toMatch(/aren't shown to you/);
    expect((await call("GET", `/employees/${ID.admin}/notes`, "owner")).body.map((n: any) => n.body)).toEqual(["Review due in June."]);
  });

  it("a note can be reworded or removed; another company can't reach it", async () => {
    const edited = await call("PUT", `/employees/${ID.tech}/notes/${ID.note}`, "owner", { body: "Asked to switch to the north route in April." });
    expect(edited.body[0]).toMatchObject({ body: "Asked to switch to the north route in April.", author: "admin Person" });
    expect(edited.body[0].editedAt).not.toBeNull();
    expect((await call("GET", `/employees/${ID.tech}/notes`, "rival")).status).toBe(404);
    expect((await call("PUT", `/employees/${ID.tech}/notes/${ID.note}`, "rival", { body: "x" })).status).toBe(404);
    // The note belongs to the person it was written about.
    expect((await call("PUT", `/employees/${ID.hand}/notes/${ID.note}`, "admin", { body: "x" })).status).toBe(404);
    expect((await call("DELETE", `/employees/${ID.tech}/notes/${ID.note}`, "admin")).body).toEqual([]);
    expect((await call("DELETE", `/employees/${ID.tech}/notes/${ID.note}`, "admin")).status).toBe(404);
  });
});
