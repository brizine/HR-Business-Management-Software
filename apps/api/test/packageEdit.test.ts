/**
 * Edit package: tick or untick a package's services (rounds) at one property, and the package's own notes for the
 * tech. An unticked round's work order is kept as Cancelled (not listed in Bring back: ticking the round again brings
 * the same work order back). A dated one asks first: take it off the schedule, or keep it and skip the round from next
 * season. Done, started or invoiced rounds can't be unticked. "This season only" comes back at renewal; otherwise it
 * stays off until ticked again. Notes can be for every service (Master) or some of its services (rounds), with dates.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { FastifyInstance } from "fastify";
import { sql } from "drizzle-orm";
import { buildApp } from "../src/app";
import { db, pool } from "../src/db";
import { flushNotifications, setPushTransport } from "../src/lib/notify";

let app: FastifyInstance;
const suffix = Date.now();
const email = (n: string) => `${n}-${suffix}@pkgedit.test`;
const T: Record<string, string> = {};
const ID: Record<string, string> = {};
let today = "";

async function call(method: string, url: string, who: string, payload?: unknown) {
  const res = await app.inject({ method: method as never, url, payload: payload as never, headers: { authorization: `Bearer ${T[who]}` } });
  let body: any = null;
  try { body = res.json(); } catch { body = null; }
  return { status: res.statusCode, body };
}
const iso = (d: Date) => d.toISOString().slice(0, 10);
const plus = (d: string, n: number) => iso(new Date(Date.parse(`${d}T00:00:00Z`) + n * 86_400_000));
const ok = async (r: Promise<{ status: number; body: any }>) => { const x = await r; expect(x.status, JSON.stringify(x.body)).toBe(200); return x.body; };
const addCustomer = async (first: string, street: string) => {
  const id = (await ok(call("POST", "/customers", "office", { firstName: first, lastName: "Editing", email: email(first.toLowerCase()), property: { street, city: "Norman", zip: "73069" } }))).id as string;
  const prop = (await call("GET", `/customers/${id}`, "office")).body.properties[0].id as string;
  return { id, prop };
};
const rows = async (enrollmentId: string) =>
  ((await db.execute(sql`select v.id, v.number, v.status, v.title, v.date::text as date, v.release_on::text as release, v.cancellation_id as "cancellationId"
    from visits v where v.property_package_id = ${enrollmentId} order by v.title, v.created_at`)).rows as
    { id: string; number: number; status: string; title: string; date: string | null; release: string | null; cancellationId: string | null }[]);
const byTitle = async (enrollmentId: string, title: string) => (await rows(enrollmentId)).filter((v) => v.title === title);
const ROUNDS = ["Spring", "Summer", "Fall"] as const;
const enroll = (propertyId: string) =>
  ok(call("POST", "/packages/enrollments", "office", { propertyId, packageId: ID.pkg, renewal: "call", rounds: ROUNDS.map((n) => ({ roundId: ID[n], include: true, unitPriceCents: 4500 })) }));
const waiting = async (customerId: string) => ((await call("GET", "/waitlist?upcoming=1", "office")).body.rows as any[]).filter((x) => x.customerId === customerId || x.customer?.id === customerId);
const choose = (id: string, body: unknown) => call("PUT", `/packages/enrollments/${id}/rounds`, "office", body);
const round = (view: any, name: string) => view.rounds.find((r: any) => r.name === name);

beforeAll(async () => {
  setPushTransport({ send: async (m) => m.map(() => ({ status: "ok" as const, id: "x" })) });
  app = await buildApp({ logger: false });
  const s = (await app.inject({ method: "POST", url: "/auth/signup", payload: { companyName: "Edit Co", firstName: "Pat", lastName: "Owner", email: email("owner"), password: "password123" } })).json();
  T.owner = s.token;
  await call("PUT", "/auth/policy", "owner", { twoFactorRequiredFor: "none" });
  await call("POST", "/employees", "owner", { firstName: "Olive", lastName: "Office", email: email("office"), password: "password123", role: "manager" });
  T.office = (await app.inject({ method: "POST", url: "/auth/login", payload: { email: email("office"), password: "password123" } })).json().token;
  ID.tech = (await call("POST", "/employees", "owner", { firstName: "Tess", lastName: "Tech", email: email("tech"), password: "password123", role: "employee" })).body.id;
  T.tech = (await app.inject({ method: "POST", url: "/auth/login", payload: { email: email("tech"), password: "password123" } })).json().token;
  today = (await call("GET", "/my-day", "office")).body.today;
  ID.fert = (await ok(call("POST", "/service-types", "owner", { name: "Fertilization", priceCents: 6000 }))).id;
  const r = (name: string, from: number, to: number) => ({ name, serviceTypeId: ID.fert, startDate: plus(today, from), endDate: plus(today, to), minDays: 30 });
  const pkg = await ok(call("POST", "/packages", "owner", { name: "Lawn Program", renewalDate: plus(today, 300), rounds: [r("Spring", -5, 40), r("Summer", 50, 90), r("Fall", 100, 140)] }));
  ID.pkg = pkg.id;
  for (const x of pkg.rounds) ID[x.name] = x.id;
});

afterAll(async () => {
  await app.close();
  await flushNotifications();
  await pool.end();
});

describe("ticking and unticking a package's services at a property", () => {
  const C = { id: "", prop: "" };
  let summer = { id: "", number: 0 };

  it("unticking a waiting round cancels its work order (kept), takes it off the waiting list and out of the total", async () => {
    Object.assign(C, await addCustomer("Hattie", "5 Elm St"));
    const e = await enroll(C.prop);
    ID.enr = e.id;
    expect(e.totalCents).toBe(13500);
    const [s] = await byTitle(e.id, "Summer");
    summer = { id: s.id, number: s.number };
    expect(await waiting(C.id)).toHaveLength(3);

    const r = await ok(choose(e.id, { rounds: [{ roundId: ID.Summer, included: false }] }));
    expect(r.changed).toMatchObject({ skipped: ["Summer"], back: [], takenOffSchedule: [], skippedFromNextSeason: [] });
    expect(round(r, "Summer")).toMatchObject({ included: false, renewsIncluded: null, amountCents: 0, visit: { id: summer.id, status: "cancelled" } });
    expect(r.totalCents).toBe(9000);
    expect((await byTitle(e.id, "Summer"))[0]).toMatchObject({ id: summer.id, status: "cancelled", cancellationId: null });
    expect((await waiting(C.id)).map((x) => x.title ?? x.visit?.title).sort()).toHaveLength(2);
    // Not something to bring back: ticking it again is how it comes back.
    const back = (await ok(call("GET", `/properties/${C.prop}/bring-back`, "office"))).items as any[];
    expect(back.filter((i) => i.id === summer.id)).toEqual([]);
  });

  it("ticking it again brings the same work order back to the waiting list", async () => {
    const r = await ok(choose(ID.enr, { rounds: [{ roundId: ID.Summer, included: true }] }));
    expect(r.changed).toMatchObject({ skipped: [], back: ["Summer"] });
    expect(round(r, "Summer")).toMatchObject({ included: true, renewsIncluded: null, amountCents: 4500, visit: { id: summer.id, number: summer.number, status: "open" } });
    expect(r.totalCents).toBe(13500);
    const all = await byTitle(ID.enr, "Summer");
    expect(all).toHaveLength(1);
    expect(all[0]).toMatchObject({ status: "open", release: plus(today, 50) });
    expect(await waiting(C.id)).toHaveLength(3);
  });

  it("a scheduled round asks first: take it off the schedule, or keep it and skip it from next season", async () => {
    const [spring] = await byTitle(ID.enr, "Spring");
    await ok(call("PUT", `/visits/${spring.id}`, "office", {
      title: "Spring", customerId: C.id, propertyId: C.prop, date: plus(today, 3), releaseOn: plus(today, -5), dueBy: plus(today, 40),
      lines: [{ serviceTypeId: ID.fert, description: "Fertilization", quantity: 1, unitPriceCents: 4500 }],
    }));
    const ask = await choose(ID.enr, { rounds: [{ roundId: ID.Spring, included: false }] });
    expect(ask).toMatchObject({ status: 400, body: { error: expect.stringMatching(/Spring is on the schedule for .*take it off the schedule, or keep this one/) } });
    // Keeping it and skipping it this season only changes nothing.
    expect(await choose(ID.enr, { scope: "season", rounds: [{ roundId: ID.Spring, included: false, dated: "keep" }] })).toMatchObject({ status: 400 });

    const keep = await ok(choose(ID.enr, { rounds: [{ roundId: ID.Spring, included: false, dated: "keep" }] }));
    expect(keep.changed).toMatchObject({ skipped: [], skippedFromNextSeason: ["Spring"] });
    expect(round(keep, "Spring")).toMatchObject({ included: true, renewsIncluded: false, visit: { id: spring.id, status: "open", date: plus(today, 3) } });
    // Ticking it again: next season gets it after all.
    const again = await ok(choose(ID.enr, { rounds: [{ roundId: ID.Spring, included: true }] }));
    expect(again.changed.back).toEqual(["Spring"]);
    expect(round(again, "Spring")).toMatchObject({ included: true, renewsIncluded: null });

    const off = await ok(choose(ID.enr, { rounds: [{ roundId: ID.Spring, included: false, dated: "remove" }] }));
    expect(off.changed).toMatchObject({ skipped: ["Spring"], takenOffSchedule: ["Spring"] });
    expect((await byTitle(ID.enr, "Spring"))[0]).toMatchObject({ id: spring.id, status: "cancelled", date: null });
    // Back on: on the waiting list again, with no date.
    await ok(choose(ID.enr, { rounds: [{ roundId: ID.Spring, included: true }] }));
    expect((await byTitle(ID.enr, "Spring"))[0]).toMatchObject({ id: spring.id, status: "open", date: null, release: plus(today, -5) });
  });

  it("refuses a round that's done, started or invoiced, and skipping every round", async () => {
    const [fall] = await byTitle(ID.enr, "Fall");
    await db.execute(sql`update visits set status = 'completed' where id = ${fall.id}`);
    expect(await choose(ID.enr, { rounds: [{ roundId: ID.Fall, included: false }] })).toMatchObject({ status: 400, body: { error: "Fall is done this season, so it can't be skipped" } });
    await db.execute(sql`update visits set status = 'on_site' where id = ${fall.id}`);
    expect(await choose(ID.enr, { rounds: [{ roundId: ID.Fall, included: false }] })).toMatchObject({ status: 400, body: { error: "Fall has been started, so it can't be skipped" } });
    await db.execute(sql`update visits set status = 'open' where id = ${fall.id}`);
    // Nothing changed by a refused choice, even with another round in it.
    expect(await choose(ID.enr, { rounds: [{ roundId: ID.Summer, included: false }, { roundId: ID.Fall, included: false }, { roundId: ID.Spring, included: false }] }))
      .toMatchObject({ status: 400, body: { error: "That skips every service. Pause or cancel the package instead." } });
    expect((await rows(ID.enr)).map((v) => v.status)).toEqual(["open", "open", "open"]);
    expect(await choose(ID.enr, { rounds: [{ roundId: ID.Spring, included: false }] })).toMatchObject({ status: 200 });
    expect(await choose(ID.enr, { rounds: [{ roundId: crypto.randomUUID(), included: false }] })).toMatchObject({ status: 400 });
    await ok(choose(ID.enr, { rounds: [{ roundId: ID.Spring, included: true }] }));
  });

  it("while the package is paused, a skipped round's work order is cancelled from hold and comes back on hold", async () => {
    await ok(call("POST", `/packages/enrollments/${ID.enr}/pause`, "office"));
    await ok(choose(ID.enr, { rounds: [{ roundId: ID.Summer, included: false }] }));
    expect((await byTitle(ID.enr, "Summer"))[0]).toMatchObject({ id: summer.id, status: "cancelled" });
    await ok(choose(ID.enr, { rounds: [{ roundId: ID.Summer, included: true }] }));
    expect((await byTitle(ID.enr, "Summer"))[0]).toMatchObject({ id: summer.id, status: "held" });
    const r = await ok(call("POST", `/packages/enrollments/${ID.enr}/resume`, "office"));
    expect(round(r, "Summer").visit).toMatchObject({ id: summer.id, status: "open" });
  });

  it("can't change a cancelled package's services", async () => {
    const other = await addCustomer("Ivy", "7 Oak St");
    const e = await enroll(other.prop);
    const reasons = (await call("GET", "/crm/cancel-reasons", "office")).body as { id: string; commentRequired: boolean }[];
    await ok(call("POST", `/packages/enrollments/${e.id}/cancel`, "office", { reasonId: reasons.find((x) => !x.commentRequired)!.id }));
    expect(await choose(e.id, { rounds: [{ roundId: ID.Summer, included: false }] })).toMatchObject({ status: 400, body: { error: expect.stringMatching(/cancelled/) } });
  });
});

describe("renewing after services were skipped", () => {
  it("this season only comes back; skipped from next season and until ticked again stay off", async () => {
    const C = await addCustomer("Jules", "9 Pine St");
    const e = await enroll(C.prop);
    // Spring: skipped this season only. Summer: kept now (it's scheduled), skipped from next season on. Fall: skipped until ticked again.
    const [summer] = await byTitle(e.id, "Summer");
    await ok(call("PUT", `/visits/${summer.id}`, "office", {
      title: "Summer", customerId: C.id, propertyId: C.prop, date: plus(today, 55), releaseOn: plus(today, 50), dueBy: plus(today, 90),
      lines: [{ serviceTypeId: ID.fert, description: "Fertilization", quantity: 1, unitPriceCents: 4500 }],
    }));
    await ok(choose(e.id, { scope: "season", rounds: [{ roundId: ID.Spring, included: false }] }));
    await ok(choose(e.id, { rounds: [{ roundId: ID.Summer, included: false, dated: "keep" }, { roundId: ID.Fall, included: false }] }));
    // A note for Fall only, and a Master note: both go with the renewal.
    await ok(call("POST", `/packages/enrollments/${e.id}/tech-notes`, "office", { body: "Fall: watch the new sod", scope: "round", roundIds: [ID.Fall] }));
    await ok(call("POST", `/packages/enrollments/${e.id}/tech-notes`, "office", { body: "Gate code 4321", scope: "package" }));

    await db.execute(sql`update property_packages set status = 'ended', ended_at = now() where id = ${e.id}`);
    const next = await ok(call("POST", `/packages/enrollments/${e.id}/renew`, "office"));
    expect(next.rounds.map((r: any) => [r.name, r.included, r.renewsIncluded])).toEqual([["Spring", true, null], ["Summer", false, null], ["Fall", false, null]]);
    expect((await rows(next.id)).map((v) => [v.title, v.status])).toEqual([["Spring", "open"]]);
    // Fall's note came along, still for Fall; the Master note too.
    const notes = (await ok(call("GET", `/packages/enrollments/${next.id}/tech-notes`, "office"))).notes as any[];
    expect(notes.map((n) => [n.body, n.scope, n.roundIds])).toEqual([["Fall: watch the new sod", "round", [ID.Fall]], ["Gate code 4321", "package", []]]);
    expect(next.techNotes).toBe(2);
  });
});

describe("the package's notes for the tech", () => {
  it("adds Master and some-services notes with dates, shows each on the right work orders, edits and removes them", async () => {
    const C = await addCustomer("Kit", "11 Ash St");
    const e = await enroll(C.prop);
    const [spring] = await byTitle(e.id, "Spring");
    const [summer] = await byTitle(e.id, "Summer");
    const url = `/packages/enrollments/${e.id}/tech-notes`;
    const empty = await ok(call("GET", url, "office"));
    expect(empty).toEqual({ notes: [], rounds: ROUNDS.map((n) => ({ id: ID[n], name: n })) });

    // A note on one work order belongs on the work order, not here; rounds must be this package's; dates the right way round.
    expect(await call("POST", url, "office", { body: "One stop only", scope: "visit" })).toMatchObject({ status: 400 });
    expect(await call("POST", url, "office", { body: "Summer", scope: "round", roundIds: [] })).toMatchObject({ status: 400 });
    expect(await call("POST", url, "office", { body: "Summer", scope: "round", roundIds: [crypto.randomUUID()] })).toMatchObject({ status: 400, body: { error: "Pick services from this package" } });
    expect(await call("POST", url, "office", { body: "Backwards", scope: "package", startDate: today, endDate: plus(today, -1) })).toMatchObject({ status: 400 });
    expect(await call("POST", url, "tech", { body: "Nope", scope: "package" })).toMatchObject({ status: 403 });

    const master = await ok(call("POST", url, "office", { body: "Dog in the back; use the side gate", scope: "package" }));
    const some = await ok(call("POST", url, "office", { body: "Spot-treat the clover by the drive", scope: "round", roundIds: [ID.Summer, ID.Fall], startDate: today, endDate: plus(today, 120) }));
    expect(some.notes.map((n: any) => [n.body, n.scopeLabel, n.dates, n.inEffect])).toEqual([
      ["Dog in the back; use the side gate", "Master: every work order from Lawn Program", expect.any(String), true],
      ["Spot-treat the clover by the drive", "Lawn Program: Summer, Fall", expect.stringMatching(/./), true],
    ]);

    // On the work orders: Master on every one; the other only on Summer's and Fall's.
    const on = async (id: string) => ((await ok(call("GET", `/visits/${id}`, "office"))).techNotes as any[]).map((n) => n.body);
    expect(await on(spring.id)).toEqual(["Dog in the back; use the side gate"]);
    expect(await on(summer.id)).toEqual(["Dog in the back; use the side gate", "Spot-treat the clover by the drive"]);
    // The work order's own notes box lists them, with what each is for.
    const box = (await ok(call("GET", `/visits/${summer.id}/tech-notes`, "office"))).notes as any[];
    expect(box.map((n) => n.scopeLabel)).toEqual(["Master: every work order from Lawn Program", "Lawn Program: Summer, Fall"]);

    // Edit: Spring only, ended yesterday (no longer shown).
    const edited = await ok(call("PUT", `${url}/${some.id}`, "office", { body: "Spot-treat the clover by the drive", scope: "round", roundIds: [ID.Spring], endDate: plus(today, -1) }));
    expect(edited.notes.find((n: any) => n.id === some.id)).toMatchObject({ roundIds: [ID.Spring], inEffect: false, scopeLabel: "Lawn Program: Spring" });
    expect(await on(summer.id)).toEqual(["Dog in the back; use the side gate"]);
    expect(await on(spring.id)).toEqual(["Dog in the back; use the side gate"]);
    expect((await ok(choose(e.id, { rounds: [{ roundId: ID.Summer, included: true }] }))).techNotes).toBe(1);

    // A work order's own note can't be reached through the package.
    const own = await ok(call("POST", `/visits/${spring.id}/tech-notes`, "office", { body: "This visit only" }));
    expect(await call("DELETE", `${url}/${own.id}`, "office")).toMatchObject({ status: 404 });

    const gone = await ok(call("DELETE", `${url}/${master.id}`, "office"));
    expect(gone.notes.map((n: any) => n.id)).toEqual([some.id]);
    expect(await on(summer.id)).toEqual([]);
  });
});
