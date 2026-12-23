/** The recycle bin: what is deleted goes there with everything that went with it; the owner puts it back or deletes it for good. */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { FastifyInstance } from "fastify";
import { and, eq } from "drizzle-orm";
import { buildApp } from "../src/app";
import { db, pool } from "../src/db";
import { attendanceOverrides, crewMembers, crews, recycleBin, timeBreaks, timeEntries, todos } from "../src/db/schema";
import { BinEntry } from "../src/lib/recycleBin";
import { runScheduledChecks } from "../src/lib/jobs";

let app: FastifyInstance;
const suffix = Date.now();
const email = (n: string) => `${n}-${suffix}@bin.test`;
const T: Record<string, string> = {};
const ID: Record<string, string> = {};

async function call(method: string, url: string, who: string, payload?: unknown) {
  const res = await app.inject({ method: method as never, url, payload: payload as never, headers: { authorization: `Bearer ${T[who]}` } });
  return { status: res.statusCode, body: res.json() };
}
/** A moment on a summer day at an hour of the company's clock (Central, UTC-5 in June to August). */
const at = (day: string, h: number, m = 0) => new Date(Date.UTC(Number(day.slice(0, 4)), Number(day.slice(5, 7)) - 1, Number(day.slice(8, 10)), h + 5, m)).toISOString();
/** A published 8-to-4 shift for the crew member on a day (only published shifts count for attendance). */
const shift = async (day: string) => {
  expect((await call("POST", "/shifts", "owner", { employeeId: ID.crew, startsAt: at(day, 8), endsAt: at(day, 16) })).status).toBe(200);
  expect((await call("POST", "/shifts/publish", "owner", { from: at(day, 0), to: at(day, 23) })).status).toBe(200);
};
const bin = async (query = "") => (await call("GET", `/recycle-bin${query}`, "owner")).body as { items: any[]; kinds: { kind: string; count: number }[]; total: number; more: boolean };
const punchesOf = async (who: string) => (await call("GET", `/time/entries?employeeId=${ID[who]}`, "owner")).body as any[];
const dayOf = async (date: string) => ((await call("GET", `/attendance?from=${date}&to=${date}&employeeId=${ID.crew}`, "owner")).body.people[0]?.days as any[] | undefined)?.find((d) => d.date === date);

beforeAll(async () => {
  app = await buildApp({ logger: false });
  const signup = await app.inject({ method: "POST", url: "/auth/signup", payload: { companyName: "Bin Co", firstName: "Olive", lastName: "Owner", email: email("owner"), password: "password123" } });
  T.owner = signup.json().token;
  const me = (await call("GET", "/auth/me", "owner")).body;
  ID.owner = me.user.id;
  ID.company = me.user.companyId;
  await call("PUT", "/auth/policy", "owner", { twoFactorRequiredFor: "none" });
  // The owner's deletes need deleting switched on (Settings → Recycle Bin); these tests are about the deletes themselves.
  await call("PUT", "/recycle-bin/deleting", "owner", { on: true, autoOff: "never" });
  for (const [who, role] of [["admin", "admin"], ["lead", "manager"], ["crew", "employee"]]) {
    const e = await call("POST", "/employees", "owner", { firstName: who, lastName: "Person", email: email(who), password: "password123", role, payType: "hourly", payRateCents: 2000 });
    ID[who] = e.body.id;
    T[who] = (await app.inject({ method: "POST", url: "/auth/login", payload: { email: email(who), password: "password123" } })).json().token;
  }
  // The admin has the top level in the time clock, attendance and payroll: deleting still isn't theirs.
  expect((await call("PUT", `/permissions/${ID.admin}`, "owner", { areas: { time: "owner", payroll: "owner" } })).status).toBe(200);
});

afterAll(async () => {
  await app.close();
  await pool.end();
});

describe("the recycle bin", () => {
  it("belongs to the owner alone", async () => {
    for (const who of ["admin", "lead", "crew"]) {
      expect((await call("GET", "/recycle-bin", who)).status).toBe(403);
      expect((await call("POST", "/recycle-bin/purge", who, { all: true })).status).toBe(403);
      expect((await call("POST", `/recycle-bin/${ID.owner}/restore`, who, {})).status).toBe(403);
    }
    expect(await bin()).toEqual({ items: [], more: false, kinds: [], total: 0 });
    expect((await call("POST", `/recycle-bin/${ID.owner}/restore`, "owner", {})).status).toBe(404);
  });

  it("a deleted clock punch goes to the bin with its breaks, and comes back as it was", async () => {
    const added = await call("POST", "/time/entries", "admin", { employeeId: ID.crew, clockIn: at("2026-06-02", 8), clockOut: at("2026-06-02", 16) });
    expect(added.status).toBe(200);
    await db.insert(timeBreaks).values({ companyId: ID.company, employeeId: ID.crew, timeEntryId: added.body.id, startedAt: new Date(at("2026-06-02", 10)), endedAt: new Date(at("2026-06-02", 10, 15)) });
    const before = (await punchesOf("crew")).find((e) => e.id === added.body.id);

    // Deleting is the owner's alone, whatever level someone has in the time clock.
    for (const who of ["admin", "lead", "crew"]) expect((await call("DELETE", `/time/entries/${added.body.id}`, who)).status).toBe(403);
    expect((await call("DELETE", `/time/entries/${added.body.id}`, "owner")).body).toEqual({ ok: true });
    expect((await punchesOf("crew")).some((e) => e.id === added.body.id)).toBe(false);
    expect(await db.select().from(timeBreaks).where(eq(timeBreaks.timeEntryId, added.body.id))).toEqual([]);
    expect((await call("DELETE", `/time/entries/${added.body.id}`, "owner")).status).toBe(404);

    const listed = await bin();
    expect(listed.total).toBe(1);
    expect(listed.kinds).toEqual([{ kind: "punch", count: 1 }]);
    expect(listed.items[0]).toEqual({ id: expect.any(String), kind: "punch", label: "Clock punch: crew Person", detail: "Jun 2, 2026, 8:00 AM to Jun 2, 2026, 4:00 PM", deletedBy: "Olive Owner", deletedAt: expect.any(String), rows: 2 });
    // The list never carries the copies themselves.
    expect(JSON.stringify(listed)).not.toContain("payload");

    expect((await call("POST", `/recycle-bin/${listed.items[0].id}/restore`, "owner", {})).body).toEqual({ restored: true, kind: "punch", label: "Clock punch: crew Person", rows: 2 });
    expect((await punchesOf("crew")).find((e) => e.id === added.body.id)).toEqual(before);
    expect((await db.select().from(timeBreaks).where(eq(timeBreaks.timeEntryId, added.body.id))).map((b) => b.endedAt?.toISOString())).toEqual([at("2026-06-02", 10, 15)]);
    expect((await bin()).total).toBe(0);
    // Put back once: the entry is gone from the bin.
    expect((await call("POST", `/recycle-bin/${listed.items[0].id}/restore`, "owner", {})).status).toBe(404);
  });

  it("deleted extra pay goes to the bin and comes back", async () => {
    const made = await call("POST", "/extra-pay", "admin", { employeeIds: [ID.crew], date: "2026-06-03", kind: "bonus", amountCents: 12_500, note: "Spring push" });
    const id = made.body.items[0].id;
    expect((await call("DELETE", `/extra-pay/${id}`, "admin")).status).toBe(403);
    expect((await call("DELETE", `/extra-pay/${id}`, "owner")).body.ok).toBe(true);
    const list = async () => ((await call("GET", `/extra-pay?employeeId=${ID.crew}`, "owner")).body as any[]).map((x) => x.id);
    expect(await list()).not.toContain(id);
    const [entry] = (await bin("?kind=extra_pay")).items;
    expect(entry).toMatchObject({ kind: "extra_pay", label: "Extra pay: crew Person", detail: "bonus of $125.00 on Jun 3, 2026 · Spring push", rows: 1 });
    expect((await call("POST", `/recycle-bin/${entry.id}/restore`, "owner", {})).status).toBe(200);
    expect(await list()).toContain(id);
  });

  it("a deleted attendance day comes back with its punches and what the day said before", async () => {
    // A scheduled day, clocked in late, that the owner had marked excused.
    await shift("2026-06-09");
    const late = await call("POST", "/time/entries", "owner", { employeeId: ID.crew, clockIn: at("2026-06-09", 9), clockOut: at("2026-06-09", 16) });
    expect((await call("PUT", "/attendance/override", "owner", { employeeId: ID.crew, date: "2026-06-09", status: "excused", note: "Doctor" })).status).toBe(200);
    const before = await dayOf("2026-06-09");
    expect(before).toMatchObject({ status: "excused", overridden: true, auto: "tardy", note: "Doctor" });

    expect((await call("POST", "/attendance/delete-day", "admin", { employeeId: ID.crew, date: "2026-06-09" })).status).toBe(403);
    expect((await call("POST", "/attendance/delete-day", "owner", { employeeId: ID.crew, date: "2026-06-09", note: "Entered by mistake" })).body).toEqual({ deletedPunches: 1, restorable: true });
    expect(await dayOf("2026-06-09")).toBeUndefined();
    expect((await punchesOf("crew")).some((e) => e.id === late.body.id)).toBe(false);

    const [entry] = (await bin("?kind=attendance_day")).items;
    expect(entry).toMatchObject({ label: "Attendance day: crew Person", detail: "Jun 9, 2026 · 1 clock punch", rows: 2 });
    expect((await call("POST", `/recycle-bin/${entry.id}/restore`, "owner", {})).status).toBe(200);
    expect(await dayOf("2026-06-09")).toEqual(before);
    expect((await punchesOf("crew")).some((e) => e.id === late.body.id)).toBe(true);
    expect((await db.select().from(attendanceOverrides).where(and(eq(attendanceOverrides.employeeId, ID.crew), eq(attendanceOverrides.date, "2026-06-09")))).map((o) => o.status)).toEqual(["excused"]);

    // A day with no shift (punches only) goes and comes back the same way.
    const extra = await call("POST", "/time/entries", "owner", { employeeId: ID.crew, clockIn: at("2026-06-13", 9), clockOut: at("2026-06-13", 12) });
    expect((await call("POST", "/attendance/delete-day", "owner", { employeeId: ID.crew, date: "2026-06-13" })).body).toEqual({ deletedPunches: 1, restorable: true });
    expect(await dayOf("2026-06-13")).toBeUndefined();
    const [unscheduled] = (await bin("?kind=attendance_day")).items;
    await call("POST", `/recycle-bin/${unscheduled.id}/restore`, "owner", {});
    expect(await dayOf("2026-06-13")).toMatchObject({ status: "unscheduled" });
    expect((await punchesOf("crew")).some((e) => e.id === extra.body.id)).toBe(true);
  });

  it("says why something can't be put back, and leaves it in the bin", async () => {
    await shift("2026-06-10");
    await call("PUT", "/attendance/override", "owner", { employeeId: ID.crew, date: "2026-06-10", status: "sick" });
    await call("POST", "/attendance/delete-day", "owner", { employeeId: ID.crew, date: "2026-06-10" });
    // Since then the day was put back by hand and marked again: the old mark can't return beside the new one.
    await call("PUT", "/attendance/override", "owner", { employeeId: ID.crew, date: "2026-06-10", status: null });
    await call("PUT", "/attendance/override", "owner", { employeeId: ID.crew, date: "2026-06-10", status: "excused" });
    const [entry] = (await bin("?kind=attendance_day")).items;
    const r = await call("POST", `/recycle-bin/${entry.id}/restore`, "owner", {});
    expect(r.status).toBe(409);
    expect(r.body.error).toMatch(/can't be put back as it is: something else now uses the same number, name or day \(attendance overrides\)/);
    expect((await bin("?kind=attendance_day")).items.map((i) => i.id)).toEqual([entry.id]);
    expect(await dayOf("2026-06-10")).toMatchObject({ status: "excused" });
    // Deleted for good, one at a time.
    expect((await call("POST", "/recycle-bin/purge", "owner", { ids: [entry.id] })).body).toEqual({ deleted: 1 });
    expect((await bin()).total).toBe(0);
  });

  it("a pay period deleted with its hours is one item, and comes back whole", async () => {
    expect((await call("PUT", "/pay-periods/schedule", "owner", { frequency: "weekly", anchorDate: "2026-06-15", paydayOffsetDays: 5, approverIds: [ID.owner] })).status).toBe(200);
    await shift("2026-06-16");
    const worked = await call("POST", "/time/entries", "owner", { employeeId: ID.crew, clockIn: at("2026-06-16", 8), clockOut: at("2026-06-16", 16) });
    const odd = await call("POST", "/time/entries", "owner", { employeeId: ID.lead, clockIn: at("2026-06-17", 9), clockOut: at("2026-06-17", 11) });
    const bonus = await call("POST", "/extra-pay", "owner", { employeeIds: [ID.lead], date: "2026-06-18", kind: "bonus", amountCents: 5_000 });
    await runScheduledChecks(new Date("2026-06-22T18:00:00Z"));
    const periods = async () => (await call("GET", "/pay-periods", "owner")).body.periods as any[];
    const period = (await periods()).find((p) => p.periodStart === "2026-06-15");
    expect(period).toMatchObject({ status: "pending", periodEnd: "2026-06-21" });
    const linesBefore = (await call("GET", `/pay-periods/${period.id}`, "owner")).body.lines;

    expect((await call("POST", `/pay-periods/${period.id}/delete`, "admin", { hours: true })).status).toBe(403);
    expect((await call("POST", `/pay-periods/${period.id}/delete`, "owner", { hours: true })).body).toEqual({ deleted: true, punches: 2, extraPay: 1 });
    expect((await periods()).some((p) => p.id === period.id)).toBe(false);
    expect((await punchesOf("crew")).some((e) => e.id === worked.body.id)).toBe(false);
    expect((await punchesOf("lead")).some((e) => e.id === odd.body.id)).toBe(false);
    expect(await dayOf("2026-06-16")).toBeUndefined(); // marked deleted, not a no-show
    // The daily check doesn't record the period again.
    await runScheduledChecks(new Date("2026-06-22T19:00:00Z"));
    expect((await periods()).some((p) => p.periodStart === "2026-06-15")).toBe(false);

    const [entry] = (await bin("?kind=pay_period")).items;
    expect(entry).toMatchObject({ label: "Pay period Jun 15, 2026 to Jun 21, 2026", detail: "With 2 clock punches and 1 extra pay entry", deletedBy: "Olive Owner", rows: 3 });
    // Found by searching for what it says or who deleted it.
    expect((await bin("?q=jun%2015")).items.map((i) => i.id)).toEqual([entry.id]);
    expect((await bin("?q=olive")).items.map((i) => i.id)).toEqual([entry.id]);
    expect((await bin("?q=nothing-like-this")).items).toEqual([]);

    expect((await call("POST", `/recycle-bin/${entry.id}/restore`, "owner", {})).status).toBe(200);
    const back = (await periods()).find((p) => p.id === period.id);
    expect(back).toMatchObject({ status: "pending", periodStart: "2026-06-15" });
    expect((await call("GET", `/pay-periods/${period.id}`, "owner")).body.lines).toEqual(linesBefore);
    expect(await dayOf("2026-06-16")).toMatchObject({ status: "on_time" });
    expect((await punchesOf("lead")).some((e) => e.id === odd.body.id)).toBe(true);
    expect(((await call("GET", `/extra-pay?employeeId=${ID.lead}`, "owner")).body as any[]).map((x) => x.id)).toContain(bonus.body.items[0].id);

    // The pay period only: the hours stay, and it still comes back.
    expect((await call("POST", `/pay-periods/${period.id}/delete`, "owner", { hours: false })).body).toEqual({ deleted: true, punches: 0, extraPay: 0 });
    expect((await punchesOf("crew")).some((e) => e.id === worked.body.id)).toBe(true);
    const [only] = (await bin("?kind=pay_period")).items;
    expect(only).toMatchObject({ detail: "The pay period only: its hours were kept", rows: 0 });
    expect((await call("POST", `/recycle-bin/${only.id}/restore`, "owner", {})).status).toBe(200);
    expect((await periods()).find((p) => p.id === period.id)).toMatchObject({ status: "pending" });
  });

  it("deletes for good: the ticked ones, one kind, or everything", async () => {
    const ids: string[] = [];
    for (const day of ["2026-07-01", "2026-07-02", "2026-07-03"]) {
      const e = await call("POST", "/time/entries", "owner", { employeeId: ID.crew, clockIn: at(day, 8), clockOut: at(day, 9) });
      await call("DELETE", `/time/entries/${e.body.id}`, "owner");
      ids.push(e.body.id);
    }
    const pay = await call("POST", "/extra-pay", "owner", { employeeIds: [ID.crew], date: "2026-07-02", kind: "bonus", amountCents: 100 });
    await call("DELETE", `/extra-pay/${pay.body.items[0].id}`, "owner");
    let listed = await bin();
    expect(listed.kinds).toEqual([{ kind: "extra_pay", count: 1 }, { kind: "punch", count: 3 }]);
    // Newest first.
    expect(listed.items.map((i) => i.kind)).toEqual(["extra_pay", "punch", "punch", "punch"]);
    expect((await bin("?limit=2")).more).toBe(true);

    expect((await call("POST", "/recycle-bin/purge", "owner", {})).status).toBe(400);
    expect((await call("POST", "/recycle-bin/purge", "owner", { ids: [] })).status).toBe(400);
    const oldest = listed.items[3];
    expect((await call("POST", "/recycle-bin/purge", "owner", { ids: [oldest.id] })).body).toEqual({ deleted: 1 });
    expect((await call("POST", `/recycle-bin/${oldest.id}/restore`, "owner", {})).status).toBe(404);
    expect((await call("POST", "/recycle-bin/purge", "owner", { all: true, kind: "punch" })).body).toEqual({ deleted: 2 });
    listed = await bin();
    expect(listed.kinds).toEqual([{ kind: "extra_pay", count: 1 }]);
    expect((await call("POST", "/recycle-bin/purge", "owner", { all: true })).body).toEqual({ deleted: 1 });
    expect(await bin()).toEqual({ items: [], more: false, kinds: [], total: 0 });
    // Deleted for good really is gone.
    expect(await db.select({ id: timeEntries.id }).from(timeEntries).where(eq(timeEntries.id, ids[0]))).toEqual([]);
  });

  it("another company's bin is its own", async () => {
    const other = (await app.inject({ method: "POST", url: "/auth/signup", payload: { companyName: "Other Co", firstName: "Otto", lastName: "Other", email: email("other"), password: "password123" } })).json().token;
    const e = await call("POST", "/time/entries", "owner", { employeeId: ID.crew, clockIn: at("2026-07-10", 8), clockOut: at("2026-07-10", 9) });
    await call("DELETE", `/time/entries/${e.body.id}`, "owner");
    const [entry] = (await bin()).items;
    const asOther = (method: string, url: string, payload?: unknown) => app.inject({ method: method as never, url, payload: payload as never, headers: { authorization: `Bearer ${other}` } });
    expect((await asOther("GET", "/recycle-bin")).json().total).toBe(0);
    // Their own deleting switched on: what stops them is that the item isn't theirs.
    await asOther("PUT", "/recycle-bin/deleting", { on: true, autoOff: "never" });
    expect((await asOther("POST", `/recycle-bin/${entry.id}/restore`, {})).statusCode).toBe(404);
    expect((await asOther("POST", "/recycle-bin/purge", { ids: [entry.id] })).json()).toEqual({ deleted: 0 });
    expect((await asOther("POST", "/recycle-bin/purge", { all: true })).json()).toEqual({ deleted: 0 });
    expect((await bin()).total).toBe(1);
    await call("POST", "/recycle-bin/purge", "owner", { all: true });
  });

  it("keeps what the database deletes or unlinks with an item, and restores both", async () => {
    // A truck with two people on it and a to-do assigned to it: deleting the truck takes its members with it and
    // clears the to-do's truck. Both are back after a restore.
    const [crew] = await db.insert(crews).values({ companyId: ID.company, name: "Bin truck" }).returning();
    await db.insert(crewMembers).values([{ crewId: crew.id, employeeId: ID.crew }, { crewId: crew.id, employeeId: ID.lead }]);
    const [todo] = await db.insert(todos).values({ companyId: ID.company, title: "Wash the truck", date: "2026-08-01", crewId: crew.id, createdById: ID.owner }).returning();
    const entryId = await db.transaction(async (tx) => {
      const entry = new BinEntry(tx, { companyId: ID.company, kind: "truck", label: "Truck: Bin truck", byId: ID.owner });
      expect(await entry.take("crews", [crew.id])).toBe(1);
      return entry.save();
    });
    expect(await db.select().from(crews).where(eq(crews.id, crew.id))).toEqual([]);
    expect(await db.select().from(crewMembers).where(eq(crewMembers.crewId, crew.id))).toEqual([]);
    expect((await db.select().from(todos).where(eq(todos.id, todo.id)))[0].crewId).toBeNull();
    const [stored] = await db.select().from(recycleBin).where(eq(recycleBin.id, entryId!));
    expect(stored.rows).toBe(3);
    expect(stored.payload.unlinks).toEqual([{ table: "todos", column: "crew_id", ids: [todo.id], value: crew.id }]);
    // A kind this version has no name for still lists.
    expect((await bin()).items[0]).toMatchObject({ kind: "truck", label: "Truck: Bin truck" });

    expect((await call("POST", `/recycle-bin/${entryId}/restore`, "owner", {})).status).toBe(200);
    expect(await db.select().from(crews).where(eq(crews.id, crew.id))).toEqual([crew]);
    expect((await db.select().from(crewMembers).where(eq(crewMembers.crewId, crew.id))).map((m) => m.employeeId).sort()).toEqual([ID.crew, ID.lead].sort());
    expect((await db.select().from(todos).where(eq(todos.id, todo.id)))[0].crewId).toBe(crew.id);

    // Something it belonged to was deleted for good in the meantime: it says so, and stays in the bin.
    const [gone] = await db.insert(crews).values({ companyId: ID.company, name: "Sold truck" }).returning();
    await db.insert(crewMembers).values({ crewId: gone.id, employeeId: ID.crew });
    const memberEntry = await db.transaction(async (tx) => {
      const entry = new BinEntry(tx, { companyId: ID.company, kind: "truck", label: "Truck member", byId: ID.owner });
      await entry.take("crew_members", [gone.id], "crew_id");
      return entry.save();
    });
    await db.delete(crews).where(eq(crews.id, gone.id));
    const r = await call("POST", `/recycle-bin/${memberEntry}/restore`, "owner", {});
    expect(r.status).toBe(409);
    expect(r.body.error).toMatch(/something it belonged to has been deleted for good \(crew members\)/);
    expect((await bin()).items.map((i) => i.id)).toContain(memberEntry);
  });
});
