/**
 * Trucks: a truck's change for a day (another vehicle, a helper, someone off), and the assigned truck. Someone put
 * on another truck for the day comes off their usual one; the day's open work orders follow the day's people,
 * except ones whose people were picked by hand. Moving a work order to another day on the same truck takes that
 * day's people. The phone shows a tech the truck they ride that day. Setting the assigned truck on properties can
 * move their packages, recurring and waiting-list work orders with it; new packages start on it.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { FastifyInstance } from "fastify";
import { sql } from "drizzle-orm";
import { buildApp } from "../src/app";
import { db, pool } from "../src/db";
import { flushNotifications, setPushTransport } from "../src/lib/notify";

let app: FastifyInstance;
const suffix = Date.now();
const email = (n: string) => `${n}-${suffix}@trucks.test`;
const T: Record<string, string> = {};
const ID: Record<string, string> = {};
let today = "";
let D = "";

async function call(method: string, url: string, who: string, payload?: unknown) {
  const res = await app.inject({ method: method as never, url, payload: payload as never, headers: { authorization: `Bearer ${T[who]}` } });
  let body: any = null;
  try { body = res.json(); } catch { body = null; }
  return { status: res.statusCode, body };
}
const iso = (d: Date) => d.toISOString().slice(0, 10);
const plus = (d: string, n: number) => iso(new Date(Date.parse(`${d}T00:00:00Z`) + n * 86_400_000));
const ok = async (r: Promise<{ status: number; body: any }>) => { const x = await r; expect(x.status, JSON.stringify(x.body)).toBe(200); return x.body; };
const people = async (visitId: string) => ((await db.execute(sql`select employee_id as id from visit_assignees where visit_id = ${visitId}`)).rows as { id: string }[]).map((r) => r.id).sort();
const sorted = (...ids: string[]) => [...ids].sort();
const addCustomer = async (first: string, street: string) => {
  const id = (await ok(call("POST", "/customers", "office", { firstName: first, lastName: "Trucks", email: email(first.toLowerCase()), property: { street, city: "Norman", zip: "73069" } }))).id as string;
  const prop = (await call("GET", `/customers/${id}`, "office")).body.properties[0].id as string;
  return { id, prop };
};
const wo = async (title: string, c: { id: string; prop: string }, extra: Record<string, unknown>) =>
  (await ok(call("POST", "/visits", "office", { title, customerId: c.id, propertyId: c.prop, scheduling: extra.date === null ? "waitlist" : "single", date: D, lines: [{ serviceTypeId: ID.fert, description: "Fertilizer", quantity: 1, unitPriceCents: 5000 }], ...extra }))).id as string;
const staff = async (first: string) => {
  const id = (await ok(call("POST", "/employees", "owner", { firstName: first, lastName: "Tech", email: email(first.toLowerCase()), password: "password123", role: "employee" }))).id as string;
  T[first] = (await app.inject({ method: "POST", url: "/auth/login", payload: { email: email(first.toLowerCase()), password: "password123" } })).json().token;
  return id;
};

beforeAll(async () => {
  setPushTransport({ send: async (m) => m.map(() => ({ status: "ok" as const, id: "x" })) });
  app = await buildApp({ logger: false });
  const s = (await app.inject({ method: "POST", url: "/auth/signup", payload: { companyName: "Truck Co", firstName: "Pat", lastName: "Owner", email: email("owner"), password: "password123" } })).json();
  T.owner = s.token;
  await call("PUT", "/auth/policy", "owner", { twoFactorRequiredFor: "none" });
  await call("POST", "/employees", "owner", { firstName: "Olive", lastName: "Office", email: email("office"), password: "password123", role: "manager" });
  T.office = (await app.inject({ method: "POST", url: "/auth/login", payload: { email: email("office"), password: "password123" } })).json().token;
  for (const n of ["Jose", "Luis", "Carlos", "Mike"]) ID[n] = await staff(n);
  today = (await call("GET", "/my-day", "office")).body.today;
  D = plus(today, 3);
  ID.fert = (await ok(call("POST", "/service-types", "owner", { name: "Fertilization", priceCents: 6000 }))).id;
  ID.f250 = (await ok(call("POST", "/assets", "owner", { name: "F-250 #2", type: "truck" }))).id;
  ID.spare = (await ok(call("POST", "/assets", "owner", { name: "Spare F-150", type: "truck" }))).id;
  ID.f350 = (await ok(call("POST", "/assets", "owner", { name: "F-350 #3", type: "truck" }))).id;
  ID.t1 = (await ok(call("POST", "/crews", "office", { name: "Truck 1", leadId: ID.Mike, memberIds: [] }))).id;
  ID.t2 = (await ok(call("POST", "/crews", "office", { name: "Truck 2", leadId: ID.Jose, memberIds: [], assetId: ID.f250 }))).id;
  ID.t3 = (await ok(call("POST", "/crews", "office", { name: "Truck 3", leadId: ID.Carlos, memberIds: [ID.Luis], assetId: ID.f350 }))).id;
});

afterAll(async () => {
  await app.close();
  await flushNotifications();
  await pool.end();
});

describe("a truck's change for a day", () => {
  const C: Record<string, { id: string; prop: string }> = {};
  beforeAll(async () => {
    C.evans = await addCustomer("Evans", "1 Oak St");
    C.harper = await addCustomer("Harper", "2 Oak St");
    C.irwin = await addCustomer("Irwin", "3 Oak St");
    C.moore = await addCustomer("Moore", "4 Oak St");
    ID.evans = await wo("Evans fert", C.evans, { crewId: ID.t2, assigneeIds: [ID.Jose] });
    ID.harper = await wo("Harper aeration", C.harper, { crewId: ID.t2, assigneeIds: [ID.Mike] });
    ID.irwin = await wo("Irwin fert", C.irwin, { crewId: ID.t3, assigneeIds: [ID.Carlos, ID.Luis] });
    ID.moore = await wo("Moore fert", C.moore, { crewId: ID.t1, assigneeIds: [ID.Mike] });
  });

  const change = { crewId: "", dates: [] as string[], vehicle: { set: true, assetId: "" }, people: { set: true, employeeIds: [] as string[] }, note: "F-250 at Ford for brakes" };
  beforeAll(() => { Object.assign(change, { crewId: ID.t2, dates: [D], vehicle: { set: true, assetId: ID.spare }, people: { set: true, employeeIds: [ID.Jose, ID.Luis] } }); });

  it("is only for managers, and a preview saves nothing", async () => {
    expect((await call("POST", "/trucks/days/preview", "Jose", change)).status).toBe(403);
    const p = await ok(call("POST", "/trucks/days/preview", "office", change));
    const day = p.dates[0];
    const t2 = day.trucks.find((t: any) => t.crewId === ID.t2);
    expect(t2).toMatchObject({ before: { people: ["Jose"], vehicle: "F-250 #2" }, after: { people: ["Jose", "Luis"], vehicle: "Spare F-150" }, workOrders: 2, following: 1 });
    expect(t2.handPicked).toEqual([expect.objectContaining({ id: ID.harper, people: ["Mike"] })]);
    const t3 = day.trucks.find((t: any) => t.crewId === ID.t3);
    expect(t3).toMatchObject({ before: { people: ["Carlos", "Luis"] }, after: { people: ["Carlos"] }, following: 1 });
    expect(day.trucks.some((t: any) => t.crewId === ID.t1)).toBe(false);
    expect(await people(ID.evans)).toEqual([ID.Jose]);
    expect((await db.execute(sql`select count(*)::int as n from truck_days where crew_id = ${ID.t2}`)).rows[0]).toMatchObject({ n: 0 });
  });

  it("saving moves the day's work orders to the day's people, except the hand-picked one", async () => {
    await ok(call("PUT", "/trucks/days", "office", change));
    expect(await people(ID.evans)).toEqual(sorted(ID.Jose, ID.Luis));
    expect(await people(ID.harper)).toEqual([ID.Mike]);
    expect(await people(ID.irwin)).toEqual([ID.Carlos]);
    expect(await people(ID.moore)).toEqual([ID.Mike]);
  });

  it("the boards show each truck's day: Truck 2 in the spare with Luis, Truck 3 without him", async () => {
    const b = await ok(call("GET", `/dispatch?from=${D}&to=${D}`, "office"));
    const t2 = b.truckDays.find((d: any) => d.crewId === ID.t2);
    expect(t2).toMatchObject({ date: D, people: [ID.Jose, ID.Luis], vehicleName: "Spare F-150", vehicleChanged: true, peopleChanged: true, note: "F-250 at Ford for brakes" });
    expect(b.truckDays.find((d: any) => d.crewId === ID.t3)).toMatchObject({ people: [ID.Carlos], lent: [{ employeeId: ID.Luis, crewId: ID.t2 }] });
    const list = await ok(call("GET", `/dispatch/list?from=${D}&to=${D}`, "office"));
    expect(list.truckDays.some((d: any) => d.crewId === ID.t2 && d.changed)).toBe(true);
    // The day before is usual: nothing listed.
    expect((await ok(call("GET", `/trucks/days?from=${plus(D, -1)}&to=${plus(D, -1)}`, "office"))).days.filter((d: any) => d.changed)).toEqual([]);
  });

  it("Luis's phone has Truck 2's stops that day (the hand-picked one too) and not Truck 3's; it says which truck", async () => {
    const mine = await ok(call("GET", `/visits?mine=true&from=${D}&to=${D}`, "Luis"));
    const ids = mine.items.map((v: any) => v.id);
    expect(ids).toEqual(expect.arrayContaining([ID.evans, ID.harper]));
    expect(ids).not.toContain(ID.irwin);
    // Carlos still has Truck 3's; Jose still has Truck 2's.
    expect((await ok(call("GET", `/visits?mine=true&from=${D}&to=${D}`, "Carlos"))).items.map((v: any) => v.id)).toContain(ID.irwin);
    expect((await ok(call("GET", `/visits?mine=true&from=${D}&to=${D}`, "Jose"))).items.map((v: any) => v.id)).toContain(ID.harper);
    // Today is usual: Luis rides Truck 3.
    expect((await ok(call("GET", "/visits?mine=true", "Luis"))).truck).toMatchObject({ name: "Truck 3", changed: false });
  });

  it("moving a work order to another day on the same truck takes that day's people (and back)", async () => {
    await ok(call("POST", "/dispatch/reschedule", "office", { keys: [`v:${ID.evans}`], date: plus(D, 1) }));
    expect(await people(ID.evans)).toEqual([ID.Jose]);
    await ok(call("POST", "/dispatch/reschedule", "office", { keys: [`v:${ID.evans}`], date: D }));
    expect(await people(ID.evans)).toEqual(sorted(ID.Jose, ID.Luis));
    // Given to Truck 2 that day from another truck: the day's people.
    await ok(call("POST", "/dispatch/assign", "office", { keys: [`v:${ID.moore}`], crewId: ID.t2, employeeIds: [] }));
    expect(await people(ID.moore)).toEqual(sorted(ID.Jose, ID.Luis));
    await ok(call("POST", "/dispatch/assign", "office", { keys: [`v:${ID.moore}`], crewId: ID.t1, employeeIds: [] }));
    expect(await people(ID.moore)).toEqual([ID.Mike]);
  });

  it("warns about a vehicle on two trucks, a truck with nobody, and a vehicle in the shop", async () => {
    const two = await ok(call("POST", "/trucks/days/preview", "office", { crewId: ID.t3, dates: [D], vehicle: { set: true, assetId: ID.spare } }));
    expect(two.dates[0].warnings.join(" ")).toMatch(/Spare F-150 is on two trucks .*Truck 2 and Truck 3/);
    const none = await ok(call("POST", "/trucks/days/preview", "office", { crewId: ID.t1, dates: [D], people: { set: true, employeeIds: [] } }));
    expect(none.dates[0].warnings.join(" ")).toMatch(/Nobody on Truck 1/);
    await ok(call("PATCH", `/assets/${ID.f250}`, "owner", { status: "in_shop" }));
    const b = await ok(call("GET", `/trucks/days?from=${plus(D, 1)}&to=${plus(D, 1)}`, "office"));
    // The next day Truck 2 has no work, so its usual vehicle in the shop is only worth saying when it does.
    expect(b.days.find((d: any) => d.crewId === ID.t2)?.warnings ?? []).toEqual([]);
    await wo("Kim fert", await addCustomer("Kim", "5 Oak St"), { crewId: ID.t2, assigneeIds: [ID.Jose], date: plus(D, 1) });
    const b2 = await ok(call("GET", `/trucks/days?from=${plus(D, 1)}&to=${plus(D, 1)}`, "office"));
    expect(b2.days.find((d: any) => d.crewId === ID.t2).warnings.join(" ")).toMatch(/F-250 #2, is marked In shop in Fleet/);
  });

  it("a helper's time off that day is a warning", async () => {
    const policy = await ok(call("POST", "/pto/policies", "owner", { name: "PTO" }));
    await call("POST", "/pto/adjustments", "owner", { employeeId: ID.Carlos, policyId: policy.id, hours: 40 });
    const r = await ok(call("POST", "/pto/requests", "office", { policyId: policy.id, startDate: D, endDate: D, hours: 8, employeeId: ID.Carlos }));
    await ok(call("POST", `/pto/requests/${r.id}/decide`, "owner", { status: "approved" }));
    const b = await ok(call("GET", `/trucks/days?from=${D}&to=${D}`, "office"));
    expect(b.days.find((d: any) => d.crewId === ID.t3)).toMatchObject({ off: [ID.Carlos] });
    expect(b.days.find((d: any) => d.crewId === ID.t3).warnings.join(" ")).toMatch(/Nobody on Truck 3 .*Carlos has the day off/);
  });

  it("a change can cover several days; putting it back returns the usual people, and Luis to Truck 3", async () => {
    await ok(call("PUT", "/trucks/days", "office", { ...change, dates: [plus(D, 1), plus(D, 2)] }));
    expect((await db.execute(sql`select count(*)::int as n from truck_days where crew_id = ${ID.t2}`)).rows[0]).toMatchObject({ n: 3 });
    await ok(call("POST", "/trucks/days/back", "office", { crewId: ID.t2, dates: [D, plus(D, 1), plus(D, 2)] }));
    expect((await db.execute(sql`select count(*)::int as n from truck_days where crew_id = ${ID.t2}`)).rows[0]).toMatchObject({ n: 0 });
    expect(await people(ID.evans)).toEqual([ID.Jose]);
    expect(await people(ID.irwin)).toEqual(sorted(ID.Carlos, ID.Luis));
    expect(await people(ID.harper)).toEqual([ID.Mike]);
  });

  it("listing a hand-picked work order lets it take the day's people too", async () => {
    await ok(call("PUT", "/trucks/days", "office", { ...change, alsoVisitIds: [ID.harper] }));
    expect(await people(ID.harper)).toEqual(sorted(ID.Jose, ID.Luis));
    await ok(call("POST", "/trucks/days/back", "office", { crewId: ID.t2, dates: [D] }));
  });

  it("the day setup for the pop-up lists each truck's usual and day's people, the vehicles and the team", async () => {
    const s = await ok(call("GET", `/trucks/day-setup?date=${D}`, "office"));
    expect(s.trucks.find((t: any) => t.id === ID.t3)).toMatchObject({ usualPeople: [ID.Carlos, ID.Luis], people: [ID.Carlos, ID.Luis], usualVehicleId: ID.f350 });
    expect(s.vehicles.map((v: any) => v.name)).toEqual(expect.arrayContaining(["F-250 #2", "Spare F-150"]));
    expect((await ok(call("GET", `/trucks/people?crewId=${ID.t3}&date=${D}`, "office"))).people).toEqual([ID.Carlos, ID.Luis]);
  });
});

describe("the assigned truck", () => {
  const C: Record<string, { id: string; prop: string }> = {};
  beforeAll(async () => {
    C.a = await addCustomer("Abbott", "10 Elm St");
    C.b = await addCustomer("Birch", "11 Elm St");
    ID.waitA = await wo("Abbott weed", C.a, { date: null });
    ID.datedB = await wo("Birch weed", C.b, { crewId: ID.t1, assigneeIds: [ID.Mike] });
  });

  it("bulk: counts first, then sets it and moves the waiting work; work on a day stays", async () => {
    const body = { crewId: ID.t2, propertyIds: [C.a.prop, C.b.prop] };
    const p = await ok(call("POST", "/trucks/assign-properties/preview", "office", body));
    expect(p).toMatchObject({ properties: 2, changing: 2, already: 0, waiting: 1, stay: 1, applied: false });
    const r = await ok(call("POST", "/trucks/assign-properties", "office", body));
    expect(r).toMatchObject({ applied: true, moved: { workOrders: 1 } });
    const props = (await db.execute(sql`select preferred_crew_id as c from properties where id in (${C.a.prop}, ${C.b.prop})`)).rows as { c: string }[];
    expect(props.every((x) => x.c === ID.t2)).toBe(true);
    expect((await db.execute(sql`select crew_id as c from visits where id = ${ID.waitA}`)).rows[0]).toMatchObject({ c: ID.t2 });
    expect(await people(ID.waitA)).toEqual([ID.Jose]);
    expect((await db.execute(sql`select crew_id as c from visits where id = ${ID.datedB}`)).rows[0]).toMatchObject({ c: ID.t1 });
    // The board marks the dated one as off its assigned truck.
    const b = await ok(call("GET", `/dispatch?from=${D}&to=${D}`, "office"));
    expect(b.events.find((e: any) => e.id === ID.datedB)).toMatchObject({ crewId: ID.t1, assignedCrewId: ID.t2 });
    // The Properties list shows and filters by it.
    const list = await ok(call("GET", `/properties?truck=${ID.t2}&q=Elm`, "office"));
    expect(list.rows.map((x: any) => x.id).sort()).toEqual([C.a.prop, C.b.prop].sort());
    expect(list.rows[0].assignedCrewId).toBe(ID.t2);
  });

  it("a package started with no truck picked goes on the property's assigned truck", async () => {
    const r = (name: string, from: number, to: number) => ({ name, serviceTypeId: ID.fert, startDate: plus(today, from), endDate: plus(today, to), minDays: 30 });
    const pkg = await ok(call("POST", "/packages", "owner", { name: "Lawn Program", renewalDate: plus(today, 300), rounds: [r("Spring", -5, 40)] }));
    const e = await ok(call("POST", "/packages/enrollments", "office", { propertyId: C.a.prop, packageId: pkg.id, renewal: "call", rounds: [{ roundId: pkg.rounds[0].id, include: true, unitPriceCents: 4500 }] }));
    expect((await db.execute(sql`select crew_id as c from property_packages where id = ${e.id}`)).rows[0]).toMatchObject({ c: ID.t2 });
    const v = (await db.execute(sql`select id, crew_id as c from visits where property_package_id = ${e.id}`)).rows as { id: string; c: string }[];
    expect(v[0].c).toBe(ID.t2);
    expect(await people(v[0].id)).toEqual([ID.Jose]);
  });

  it("clearing it leaves the work where it is", async () => {
    await ok(call("POST", "/trucks/assign-properties", "office", { crewId: null, propertyIds: [C.a.prop] }));
    expect((await db.execute(sql`select preferred_crew_id as c from properties where id = ${C.a.prop}`)).rows[0]).toMatchObject({ c: null });
    expect((await db.execute(sql`select crew_id as c from visits where id = ${ID.waitA}`)).rows[0]).toMatchObject({ c: ID.t2 });
  });
});
