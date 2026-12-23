/**
 * Front yard only: an estimate for the front yard keeps it once accepted. The property's package remembers each lawn
 * round's yard, so its work orders, renewals and prepay offers are for the front yard; the office can change it later
 * (entire lawn ↔ front yard only), and the work orders still to come follow. Prices only change with Edit prices.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { FastifyInstance } from "fastify";
import { sql } from "drizzle-orm";
import { nextSeasonDate, priceFor, yardOf } from "@crewdesk/shared";
import { buildApp } from "../src/app";
import { db, pool } from "../src/db";
import { flushNotifications, setPushTransport } from "../src/lib/notify";

let app: FastifyInstance;
const suffix = Date.now();
const email = (n: string) => `${n}-${suffix}@frontyard.test`;
const T: Record<string, string> = {};
const ID: Record<string, string> = {};
let today = "";
let rounds: { id: string; name: string; startDate: string; endDate: string }[] = [];
let svc: any;

async function call(method: string, url: string, who: string | null, payload?: unknown) {
  const res = await app.inject({ method: method as never, url, payload: payload as never, headers: who ? { authorization: `Bearer ${T[who]}` } : {} });
  let body: any = null;
  try { body = res.json(); } catch { body = null; }
  return { status: res.statusCode, body };
}
const ok = async (r: Promise<{ status: number; body: any }>) => { const x = await r; expect(x.status, JSON.stringify(x.body)).toBe(200); return x.body; };
const iso = (d: Date) => d.toISOString().slice(0, 10);
const plus = (d: string, n: number) => iso(new Date(Date.parse(`${d}T00:00:00Z`) + n * 86_400_000));
const q = async (text: string) => (await db.execute(sql.raw(text))).rows as any[];
const addProperty = async (first: string, street: string, sizes: { lawn: number; front: number | null; back: number | null }) => {
  const id = (await ok(call("POST", "/customers", "office", { firstName: first, lastName: "Yard", email: email(first.toLowerCase()), property: { street, city: "Norman", zip: "73069" } }))).id as string;
  const prop = (await call("GET", `/customers/${id}`, "office")).body.properties[0].id as string;
  await q(`update properties set lawn_sq_ft = ${sizes.lawn}, front_sq_ft = ${sizes.front ?? "null"}, back_sq_ft = ${sizes.back ?? "null"} where id = '${prop}'`);
  return { id, prop };
};
const roundLines = (enrollmentId: string) => q(`select v.package_round_id as round, v.status, l.lawn_area as area, l.description, l.unit_price_cents as price from visits v
  join visit_lines l on l.visit_id = v.id and l.service_type_id is not null where v.property_package_id = '${enrollmentId}' and v.status <> 'cancelled' order by v.release_on`);
const enrollmentOf = async (propertyId: string, status = "active") =>
  ((await call("GET", `/packages/enrollments?propertyId=${propertyId}`, "office")).body.items as any[]).find((e) => e.status === status);

beforeAll(async () => {
  setPushTransport({ send: async (m) => m.map(() => ({ status: "ok" as const, id: "x" })) });
  app = await buildApp({ logger: false });
  T.owner = (await app.inject({ method: "POST", url: "/auth/signup", payload: { companyName: "Front Yard Co", firstName: "Pat", lastName: "Owner", email: email("owner"), password: "password123" } })).json().token;
  await call("PUT", "/auth/policy", "owner", { twoFactorRequiredFor: "none" });
  await call("POST", "/employees", "owner", { firstName: "Olive", lastName: "Office", email: email("office"), password: "password123", role: "manager" });
  T.office = (await app.inject({ method: "POST", url: "/auth/login", payload: { email: email("office"), password: "password123" } })).json().token;
  today = (await call("GET", "/my-day", "office")).body.today;
  ID.round = (await ok(call("POST", "/service-types", "owner", { name: "Lawn round", pricing: "per_thousand", priceCents: 650, minimumCents: 2500 }))).id;
  ID.flea = (await ok(call("POST", "/service-types", "owner", { name: "Flea and tick", pricing: "per_thousand", priceCents: 300, minimumCents: 2000, defaultLawnArea: "back" }))).id;
  svc = (await call("GET", "/service-types", "owner")).body.find((s: any) => s.id === ID.round);
  const round = (name: string, from: number, to: number, serviceTypeId = ID.round) => ({ name, serviceTypeId, startDate: plus(today, from), endDate: plus(today, to), minDays: 20 });
  const pkg = await ok(call("POST", "/packages", "owner", { name: "Lawn program", renewalDate: plus(today, 200), rounds: [round("Spring", 5, 40), round("Summer", 50, 90), round("Flea", 60, 100, ID.flea)] }));
  ID.pkg = pkg.id;
  rounds = pkg.rounds;
  const a = await addProperty("Fran", "1 Front St", { lawn: 8000, front: 5000, back: 3000 });
  Object.assign(ID, { fran: a.id, franProp: a.prop });
});

afterAll(async () => {
  await app.close();
  await flushNotifications();
  await pool.end();
});

describe("front yard only", () => {
  it("an accepted front-yard estimate puts the package on the property front yard only, round by round", async () => {
    const front = priceFor(svc, 5000)!;
    const e = await ok(call("POST", "/estimates", "office", { customerId: ID.fran, propertyId: ID.franProp, lines: [
      { serviceTypeId: ID.round, description: "Spring (front yard only)", quantity: 1, unitPriceCents: front, packageId: ID.pkg, packageRoundId: rounds[0].id, lawnArea: "front" },
      { serviceTypeId: ID.round, description: "Summer (front yard only)", quantity: 1, unitPriceCents: front, packageId: ID.pkg, packageRoundId: rounds[1].id, lawnArea: "front" },
      // Flea and tick is for the back yard already: it keeps its own.
      { serviceTypeId: ID.flea, description: "Flea", quantity: 1, unitPriceCents: 2000, packageId: ID.pkg, packageRoundId: rounds[2].id, lawnArea: "back" },
    ] }));
    expect(e.lines.map((l: any) => l.yard)).toEqual([null, null, "back yard only"]);
    await ok(call("POST", `/estimates/${e.id}/respond`, "office", { action: "accept", name: "Fran Yard", selectedLineIds: [] }));
    await ok(call("POST", `/estimates/${e.id}/start`, "office"));
    const pp = await enrollmentOf(ID.franProp);
    ID.franPp = pp.id;
    expect(pp.yard).toBe("front");
    expect(pp.rounds.map((r: any) => [r.name, r.lawnArea, r.followsYard, r.unitPriceCents])).toEqual([["Spring", "front", true, front], ["Summer", "front", true, front], ["Flea", null, false, 2000]]);
    // The work orders are done on the front yard, and say so; the flea round on the back.
    expect((await roundLines(pp.id)).map((x) => [x.area, x.description])).toEqual([
      ["front", "Lawn round (front yard only)"], ["front", "Lawn round (front yard only)"], ["back", "Flea and tick (back yard only)"],
    ]);
  });

  it("offers the price list's prices for another yard, and changes the yard without touching the prices", async () => {
    const whole = priceFor(svc, 8000)!;
    const list = await ok(call("GET", `/packages/enrollments/${ID.franPp}/yard-prices?yard=whole`, "office"));
    const flea = (await call("GET", "/service-types", "owner")).body.find((s: any) => s.id === ID.flea);
    // Flea and tick doesn't follow the yard: its price stays the back yard's.
    expect(list.rounds.map((r: any) => [r.name, r.follows, r.priceListCents])).toEqual([["Spring", true, whole], ["Summer", true, whole], ["Flea", false, priceFor(flea, 3000)]]);

    const r = await ok(call("PUT", `/packages/enrollments/${ID.franPp}/yard`, "office", { yard: "whole" }));
    expect(r).toMatchObject({ yard: "whole", workOrdersChanged: 2 });
    // "Entire lawn" chosen here is a real choice (whatever the property's Where to treat says); flea and tick keeps its own.
    expect(r.rounds.map((x: any) => x.lawnArea)).toEqual(["whole", "whole", null]);
    expect((await roundLines(ID.franPp)).map((x) => [x.area, x.description, x.price])).toEqual([
      ["whole", "Lawn round", priceFor(svc, 5000)], ["whole", "Lawn round", priceFor(svc, 5000)], ["back", "Flea and tick (back yard only)", 2000],
    ]);
    // And back to the front yard.
    const back = await ok(call("PUT", `/packages/enrollments/${ID.franPp}/yard`, "office", { yard: "front" }));
    expect(back.yard).toBe("front");
    expect((await roundLines(ID.franPp)).slice(0, 2).map((x) => [x.area, x.description])).toEqual([["front", "Lawn round (front yard only)"], ["front", "Lawn round (front yard only)"]]);
    // Asked for a yard the property has no size for: refused.
    const g = await addProperty("Gus", "2 Front St", { lawn: 6000, front: null, back: null });
    const pp = await ok(call("POST", "/packages/enrollments", "office", { propertyId: g.prop, packageId: ID.pkg, renewal: "auto", rounds: rounds.map((x) => ({ roundId: x.id, include: true, unitPriceCents: 4000 })) }));
    expect(pp.yard).toBe("inherit");
    const no = await call("PUT", `/packages/enrollments/${pp.id}/yard`, "office", { yard: "front" });
    expect(no.status).toBe(400);
    expect(no.body.error).toMatch(/no Front Lawn ft/);
  });

  it("renews front yard only: next season's rounds and work orders are for the front yard", async () => {
    const next = rounds.map((r) => ({ id: r.id, startDate: nextSeasonDate(r.startDate), endDate: nextSeasonDate(r.endDate) }));
    await ok(call("POST", `/packages/${ID.pkg}/renew`, "owner", { renewalDate: nextSeasonDate(plus(today, 200)), rounds: next }));
    const fresh = (await call("GET", `/packages/enrollments?propertyId=${ID.franProp}`, "office")).body.items.find((e: any) => e.renewedFromId === ID.franPp);
    expect(fresh).toBeTruthy();
    expect(fresh.yard).toBe("front");
    expect(fresh.rounds.map((r: any) => r.lawnArea)).toEqual(["front", "front", null]);
    expect((await roundLines(fresh.id)).map((x) => x.area)).toEqual(["front", "front", "back"]);
  });

  it("reads the yard of a set of rounds", () => {
    expect(yardOf(["front", "front"])).toBe("front");
    expect(yardOf([null, "whole"])).toBe("whole");
    expect(yardOf(["front", null])).toBe("mixed");
    expect(yardOf([])).toBeNull();
  });
});

describe("where to treat: the property's master and the package's own area", () => {
  it("a property set to the front yard puts its package's whole-lawn rounds there, and a master change reaches the work still to come", async () => {
    const h = await addProperty("Hal", "9 Master Ave", { lawn: 9000, front: 4000, back: 5000 });
    await ok(call("PUT", `/properties/${h.prop}/lawn-area`, "office", { lawnArea: "front" }));
    const pp = await ok(call("POST", "/packages/enrollments", "office", { propertyId: h.prop, packageId: ID.pkg, renewal: "auto", rounds: rounds.map((x) => ({ roundId: x.id, include: true, unitPriceCents: 4000 })) }));
    // Nothing chosen on this customer's package: it follows the property (front yard); flea and tick keeps the back yard.
    expect(pp.yard).toBe("inherit");
    expect(pp.inherited).toEqual({ lawnArea: "front", source: "property" });
    expect((await roundLines(pp.id)).map((x) => [x.area, x.description])).toEqual([
      ["front", "Lawn round (front yard only)"], ["front", "Lawn round (front yard only)"], ["back", "Flea and tick (back yard only)"],
    ]);
    expect((await q(`select distinct l.lawn_area_source as s from visit_lines l join visits v on v.id = l.visit_id where v.property_package_id = '${pp.id}' and l.service_type_id = '${ID.round}'`)).map((r) => r.s)).toEqual(["property"]);
    // One line set by hand to the back yard stays put when the master moves back to the entire lawn.
    const [first] = await q(`select l.id from visit_lines l join visits v on v.id = l.visit_id where v.property_package_id = '${pp.id}' and l.service_type_id = '${ID.round}' order by v.release_on limit 1`);
    await q(`update visit_lines set lawn_area = 'back', lawn_area_source = 'line' where id = '${first.id}'`);
    const r = await ok(call("PUT", `/properties/${h.prop}/lawn-area`, "office", { lawnArea: "whole" }));
    expect(r.workOrders).toBe(1);
    expect((await roundLines(pp.id)).map((x) => x.area)).toEqual(["back", "whole", "back"]);
    // A front yard the property has no size for is refused, as on a package.
    const g = await addProperty("Gail", "10 Master Ave", { lawn: 6000, front: null, back: null });
    expect((await call("PUT", `/properties/${g.prop}/lawn-area`, "office", { lawnArea: "front" })).status).toBe(400);
    // Part of the lawn: priced from the total, and the tech is told to read the notes.
    await ok(call("PUT", `/properties/${g.prop}/lawn-area`, "office", { lawnArea: "partial" }));
    const gp = await ok(call("POST", "/packages/enrollments", "office", { propertyId: g.prop, packageId: ID.pkg, renewal: "auto", rounds: rounds.slice(0, 1).map((x) => ({ roundId: x.id, include: true, unitPriceCents: 4000 })) }));
    expect((await roundLines(gp.id)).map((x) => [x.area, x.description])).toEqual([["partial", "Lawn round (part of the lawn, see notes)"]]);
  });

  it("a package's own area beats the service and the property; changing it reaches the work still to come", async () => {
    const b = await addProperty("Bea", "11 Master Ave", { lawn: 7000, front: 3000, back: 4000 });
    const pkg = await ok(call("POST", "/packages", "owner", { name: "Back yard program", lawnArea: "back", renewalDate: plus(today, 200), rounds: [{ name: "Only round", serviceTypeId: ID.round, startDate: plus(today, 5), endDate: plus(today, 40), minDays: 20 }] }));
    expect(pkg.lawnArea).toBe("back");
    const pp = await ok(call("POST", "/packages/enrollments", "office", { propertyId: b.prop, packageId: pkg.id, renewal: "auto", rounds: pkg.rounds.map((x: any) => ({ roundId: x.id, include: true, unitPriceCents: 3000 })) }));
    expect(pp.inherited).toEqual({ lawnArea: "back", source: "package" });
    expect((await roundLines(pp.id)).map((x) => x.area)).toEqual(["back"]);
    // The package drops its own area: the round goes by the property (entire lawn here).
    const r = await ok(call("PUT", `/packages/${pkg.id}`, "owner", { name: pkg.name, lawnArea: null, renewalDate: pkg.renewalDate, active: true, rounds: pkg.rounds.map((x: any) => ({ id: x.id, name: x.name, serviceTypeId: x.serviceTypeId, startDate: x.startDate, endDate: x.endDate, minDays: x.minDays })) }));
    expect(r.retreatedWorkOrders).toBe(1);
    expect((await roundLines(pp.id)).map((x) => x.area)).toEqual(["whole"]);
  });
});
