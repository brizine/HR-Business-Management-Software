/**
 * Chemical treated areas (Lawn, Trees & Shrubs, Bare Ground): each service has one, every line
 * added for a property can change it, and a completed work order makes one chemical record per
 * treated area. And notes for the tech: on a work order, or on its package (Master or By service),
 * with optional dates; they pop up when the tech taps Arrived, and "Got it" is kept.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { FastifyInstance } from "fastify";
import { buildApp } from "../src/app";
import { pool } from "../src/db";
import { buildNotice } from "../src/lib/chemicalNotices";
import { flushNotifications, setPushTransport } from "../src/lib/notify";
import { flushWeather } from "../src/lib/weather";

let app: FastifyInstance;
const suffix = Date.now();
const email = (n: string) => `${n}-${suffix}@treated.test`;
const T: Record<string, string> = {};
const ID: Record<string, string> = {};
let today = "", yesterday = "", tomorrow = "", lawn = 0;

async function call(method: string, url: string, who: string, payload?: unknown) {
  const res = await app.inject({ method: method as never, url, payload: payload as never, headers: { authorization: `Bearer ${T[who]}` } });
  let body: any = null;
  try { body = res.json(); } catch { body = res.body; }
  return { status: res.statusCode, body };
}
const dayOff = (d: string, n: number) => new Date(Date.parse(`${d}T12:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);
const service = (name: string, treatedArea?: string) => ({ name, pricing: "flat", priceCents: 5000, incomeAccountCode: "4000", chemical: true, ...(treatedArea ? { treatedArea } : {}) });
const line = (serviceTypeId: string, extra: object = {}) => ({ serviceTypeId, description: "Line", quantity: 1, unitPriceCents: 5000, ...extra });
const workOrder = (lines: object[]) => ({ title: "Treatment", customerId: ID.jane, propertyId: ID.janeProp, date: today, startTime: "08:00", lines, assigneeIds: [ID.tech] });

beforeAll(async () => {
  setPushTransport({ send: async (m) => m.map(() => ({ status: "ok" as const, id: "x" })) });
  app = await buildApp({ logger: false });
  T.owner = (await app.inject({ method: "POST", url: "/auth/signup", payload: { companyName: "Treated Co", firstName: "Tess", lastName: "Owner", email: email("owner"), password: "password123" } })).json().token;
  await call("PUT", "/auth/policy", "owner", { twoFactorRequiredFor: "none" });
  ID.tech = (await call("POST", "/employees", "owner", { firstName: "Tom", lastName: "Tech", email: email("tech"), password: "password123", role: "employee" })).body.id;
  T.tech = (await app.inject({ method: "POST", url: "/auth/login", payload: { email: email("tech"), password: "password123" } })).json().token;
  await call("POST", "/crm/sample-customers", "owner", {});
  ID.jane = (await call("GET", "/customers?q=jane", "owner")).body.rows[0].id;
  const jane = (await call("GET", `/customers/${ID.jane}`, "owner")).body;
  ID.janeProp = jane.properties[0].id;
  lawn = jane.properties[0].lawnSqFt;
  today = (await call("GET", "/todos?limit=1", "owner")).body.today;
  yesterday = dayOff(today, -1); tomorrow = dayOff(today, 1);
  await call("PUT", "/weather/settings", "owner", { mode: "off" });

  const methods = (await call("GET", "/chemical-tracking/methods", "owner")).body as { id: string; name: string }[];
  ID.truck = methods[0].id; ID.pack = methods[2].id;
  const turf = (await call("POST", "/products", "owner", { name: "Turf Herbicide", productType: "herbicide", epaRegNo: "0000-11", useUnit: "ounces liquid", rates: [{ name: "Truck", amountPer1000: 1, applicationMethodId: ID.truck }] })).body;
  const shrub = (await call("POST", "/products", "owner", { name: "Shrub Insecticide", productType: "insecticide", epaRegNo: "0000-12", useUnit: "ounces liquid", rates: [{ name: "Pack", amountPer1000: 2, applicationMethodId: ID.pack }] })).body;
  ID.turf = turf.id; ID.shrub = shrub.id;

  ID.lawnSvc = (await call("POST", "/service-types", "owner", service("Lawn Round"))).body.id;
  ID.shrubSvc = (await call("POST", "/service-types", "owner", service("Shrub Spray", "trees_shrubs"))).body.id;
  ID.fenceSvc = (await call("POST", "/service-types", "owner", service("Fence Line", "bare_ground"))).body.id;
  await call("PUT", `/chemical-tracking/services/${ID.lawnSvc}`, "owner", { applicationSite: "Turf – front and back lawn" });
  // A lawn service's site wording isn't used when one of its lines treats something else.
  await call("PUT", `/chemical-tracking/services/${ID.fenceSvc}`, "owner", { applicationSite: "Gravel along the fence" });
  await call("PUT", `/chemical-tracking/services/${ID.lawnSvc}/products`, "owner", { products: [{ productId: turf.id, productRateId: turf.rates[0].id }] });
  await call("PUT", `/chemical-tracking/services/${ID.shrubSvc}/products`, "owner", { products: [{ productId: shrub.id, productRateId: shrub.rates[0].id }] });
});

afterAll(async () => {
  await app.close();
  await flushWeather();
  await flushNotifications();
  await pool.end();
});

describe("chemical treated area", () => {
  it("each service has one (Lawn unless set), and a line starts on its service's unless one is picked", async () => {
    const svcs = (await call("GET", "/service-types", "owner")).body;
    expect(Object.fromEntries(svcs.filter((s: any) => s.id === ID.lawnSvc || s.id === ID.shrubSvc || s.id === ID.fenceSvc).map((s: any) => [s.name, s.treatedArea])))
      .toEqual({ "Lawn Round": "lawn", "Shrub Spray": "trees_shrubs", "Fence Line": "bare_ground" });
    expect((await call("POST", "/service-types", "owner", service("Bad", "patio"))).status).toBe(400);
    const wo = (await call("POST", "/visits", "owner", workOrder([line(ID.lawnSvc), line(ID.shrubSvc), line(ID.fenceSvc, { treatedArea: "lawn" })]))).body;
    expect(wo.lines.map((l: any) => l.treatedArea)).toEqual(["lawn", "trees_shrubs", "lawn"]);
    ID.openWo = wo.id;
  });

  it("changing a service's treated area moves its lines on open work orders (not ones picked by hand)", async () => {
    const body = { ...service("Shrub Spray", "bare_ground") };
    expect((await call("PUT", `/service-types/${ID.shrubSvc}`, "owner", body)).status).toBe(200);
    let wo = (await call("GET", `/visits/${ID.openWo}`, "owner")).body;
    expect(wo.lines.map((l: any) => l.treatedArea)).toEqual(["lawn", "bare_ground", "lawn"]);
    await call("PUT", `/service-types/${ID.shrubSvc}`, "owner", service("Shrub Spray", "trees_shrubs"));
    wo = (await call("GET", `/visits/${ID.openWo}`, "owner")).body;
    expect(wo.lines.map((l: any) => l.treatedArea)).toEqual(["lawn", "trees_shrubs", "lawn"]);
  });

  it("the chemicals step lists each treated area with its size and site, and each product's area", async () => {
    ID.two = (await call("POST", "/visits", "owner", workOrder([line(ID.lawnSvc), line(ID.shrubSvc, { lawnArea: "custom", lawnAreaSqFt: 800 })]))).body.id;
    const o = (await call("GET", `/visits/${ID.two}/chemicals`, "tech")).body;
    expect(o.areas).toEqual([
      { treatedArea: "lawn", label: "Lawn", areaSqFt: lawn, site: "Turf – front and back lawn" },
      { treatedArea: "trees_shrubs", label: "Trees & Shrubs", areaSqFt: 800, site: null },
    ]);
    // Older phone apps still get one size and site: the first area's.
    expect([o.areaSqFt, o.site]).toEqual([lawn, "Turf – front and back lawn"]);
    expect(o.items.map((i: any) => [i.productName, i.treatedArea, Math.round(i.amount * 1000) / 1000])).toEqual([
      ["Turf Herbicide", "lawn", Math.round(lawn) / 1000],
      ["Shrub Insecticide", "trees_shrubs", 1.6],
    ]);
  });

  it("completing makes one record per treated area, each with its own site, size and products; one notice covers both", async () => {
    await call("POST", `/visits/${ID.two}/start`, "tech");
    const done = await call("POST", `/visits/${ID.two}/complete`, "tech", {
      chemicals: {
        areas: [{ treatedArea: "lawn", areaSqFt: 6000, site: null }, { treatedArea: "trees_shrubs", areaSqFt: 900, site: "Foundation beds" }],
        items: [
          { productId: ID.turf, used: true, methodId: ID.truck, ratePer1000: 1, amount: 6, treatedArea: "lawn" },
          { productId: ID.shrub, used: true, methodId: ID.pack, ratePer1000: 2, amount: 1.8, treatedArea: "trees_shrubs" },
        ],
      },
    });
    expect(done.status).toBe(200);
    const recs = (await call("GET", `/chemical-records?visitId=${ID.two}`, "owner")).body;
    const full = await Promise.all(recs.map(async (r: any) => (await call("GET", `/chemical-records/${r.id}`, "owner")).body));
    const byArea = Object.fromEntries(full.map((r: any) => [r.treatedArea, r]));
    expect(Object.keys(byArea).sort()).toEqual(["lawn", "trees_shrubs"]);
    expect(byArea.lawn).toMatchObject({ site: "Turf – front and back lawn", areaSqFt: 6000 });
    expect(byArea.lawn.products.map((p: any) => p.tradeName)).toEqual(["Turf Herbicide"]);
    expect(byArea.trees_shrubs).toMatchObject({ site: "Foundation beds", areaSqFt: 900 });
    expect(byArea.trees_shrubs.products.map((p: any) => [p.tradeName, p.amount])).toEqual([["Shrub Insecticide", 1.8]]);
    // The log filters by treated area.
    const shrubsOnly = (await call("GET", `/chemical-records?treatedArea=trees_shrubs&visitId=${ID.two}`, "owner")).body;
    expect(shrubsOnly.map((r: any) => r.id)).toEqual([byArea.trees_shrubs.id]);
    // The customer's notice lists what went down on both.
    const first = [...full].sort((a: any, b: any) => (a.createdAt < b.createdAt ? -1 : a.createdAt > b.createdAt ? 1 : a.id < b.id ? -1 : 1))[0];
    const n = await buildNotice(first.id);
    expect(n.body).toContain("Turf Herbicide");
    expect(n.body).toContain("Shrub Insecticide");
    // Reopened: every record of the work order is voided.
    await call("POST", `/visits/${ID.two}/reopen`, "owner");
    expect((await call("GET", `/chemical-records?visitId=${ID.two}`, "owner")).body).toHaveLength(0);
    expect((await call("GET", `/chemical-records?visitId=${ID.two}&status=voided`, "owner")).body).toHaveLength(2);
  });

  it("without the step, the service's products go on their lines' areas; a site not set is the area's name", async () => {
    const wo = (await call("POST", "/visits", "owner", workOrder([line(ID.shrubSvc, { lawnArea: "custom", lawnAreaSqFt: 500 }), line(ID.fenceSvc)]))).body.id;
    await call("POST", `/visits/${wo}/complete`, "owner", {});
    const recs = (await call("GET", `/chemical-records?visitId=${wo}`, "owner")).body;
    const full = await Promise.all(recs.map(async (r: any) => (await call("GET", `/chemical-records/${r.id}`, "owner")).body));
    expect(full.map((r: any) => [r.treatedArea, r.site, r.areaSqFt, r.products.map((p: any) => p.tradeName)]).sort()).toEqual([
      ["bare_ground", "Gravel along the fence", lawn, []],
      ["trees_shrubs", "Trees & Shrubs", 500, ["Shrub Insecticide"]],
    ]);
  });

  it("a package on a property: each round starts on its service's area, and can be changed for that property", async () => {
    const pkg = (await call("POST", "/packages", "owner", {
      name: "Full Program", rounds: [
        { name: "Spring lawn", serviceTypeId: ID.lawnSvc, startDate: today, endDate: dayOff(today, 30) },
        { name: "Shrubs", serviceTypeId: ID.shrubSvc, startDate: today, endDate: dayOff(today, 30) },
        { name: "Fence", serviceTypeId: ID.fenceSvc, startDate: today, endDate: dayOff(today, 30) },
      ],
    })).body;
    ID.pkg = pkg.id;
    const [r1, r2, r3] = pkg.rounds;
    const e = await call("POST", "/packages/enrollments", "owner", {
      propertyId: ID.janeProp, packageId: pkg.id, rounds: [
        { roundId: r1.id, include: true, unitPriceCents: 5000 },
        { roundId: r2.id, include: true, unitPriceCents: 5000, treatedArea: "bare_ground" },
        { roundId: r3.id, include: true, unitPriceCents: 5000 },
      ],
    });
    expect(e.status).toBe(200);
    ID.pp = e.body.id;
    expect(e.body.rounds.map((r: any) => r.treatedArea)).toEqual([null, "bare_ground", null]);
    const wos = (await call("GET", `/visits?propertyPackageId=${ID.pp}&status=active`, "owner")).body;
    const list = (wos.items ?? wos.rows ?? wos) as any[];
    const made = await Promise.all(list.filter((v) => v.propertyPackageId === ID.pp).map(async (v) => (await call("GET", `/visits/${v.id}`, "owner")).body));
    const byTitle = Object.fromEntries(made.map((v: any) => [v.title, v]));
    expect(byTitle["Spring lawn"].lines[0].treatedArea).toBe("lawn");
    expect(byTitle.Shrubs.lines[0].treatedArea).toBe("bare_ground");
    expect(byTitle.Fence.lines[0].treatedArea).toBe("bare_ground");
    ID.pkgLawnWo = byTitle["Spring lawn"].id; ID.pkgShrubWo = byTitle.Shrubs.id; ID.pkgFenceWo = byTitle.Fence.id;
  });

  it("estimate lines keep a treated area, their service's unless picked", async () => {
    const est = await call("POST", "/estimates", "owner", {
      customerId: ID.jane, propertyId: ID.janeProp,
      lines: [{ serviceTypeId: ID.shrubSvc, description: "Shrubs", quantity: 1, unitPriceCents: 5000 }, { serviceTypeId: ID.lawnSvc, description: "Lawn", quantity: 1, unitPriceCents: 5000, treatedArea: "bare_ground" }],
    });
    expect(est.status).toBe(200);
    const got = (await call("GET", `/estimates/${est.body.id}`, "owner")).body;
    expect(got.lines.map((l: any) => l.treatedArea)).toEqual(["trees_shrubs", "bare_ground"]);
  });
});

describe("notes for the tech", () => {
  it("the office adds one to a work order; the tech gets it when they tap Arrived, and Got it is kept", async () => {
    const wo = (await call("POST", "/visits", "owner", workOrder([line(ID.lawnSvc)]))).body.id;
    expect((await call("POST", `/visits/${wo}/tech-notes`, "tech", { body: "Nope" })).status).toBe(403);
    expect((await call("POST", `/visits/${wo}/tech-notes`, "owner", { body: "  " })).status).toBe(400);
    expect((await call("POST", `/visits/${wo}/tech-notes`, "owner", { body: "Dog in the back; use the side gate", scope: "package" })).status).toBe(400);
    const added = await call("POST", `/visits/${wo}/tech-notes`, "owner", { body: "Dog in the back; use the side gate" });
    expect(added.status).toBe(200);
    // Ended yesterday, or not started yet: kept for the office, not shown to the tech today.
    await call("POST", `/visits/${wo}/tech-notes`, "owner", { body: "Old gate code", endDate: yesterday });
    await call("POST", `/visits/${wo}/tech-notes`, "owner", { body: "Starting tomorrow", startDate: tomorrow });
    expect((await call("POST", `/visits/${wo}/tech-notes`, "owner", { body: "Backwards", startDate: today, endDate: yesterday })).status).toBe(400);
    const seenByTech = (await call("GET", `/visits/${wo}`, "tech")).body.techNotes;
    expect(seenByTech.map((n: any) => [n.body, n.scopeLabel])).toEqual([["Dog in the back; use the side gate", "This work order"]]);

    const arrived = await call("POST", `/visits/${wo}/start`, "tech");
    expect(arrived.body.techNotes.map((n: any) => n.body)).toEqual(["Dog in the back; use the side gate"]);
    expect((await call("POST", `/visits/${wo}/tech-notes/seen`, "tech", { ids: arrived.body.techNotes.map((n: any) => n.id) })).body).toEqual({ ok: true, seen: 1 });
    const office = (await call("GET", `/visits/${wo}/tech-notes`, "owner")).body;
    expect(office.package).toBeNull();
    expect(office.notes.map((n: any) => [n.body, n.inEffect, n.seenBy.map((s: any) => s.name)])).toEqual([
      ["Dog in the back; use the side gate", true, ["Tom Tech"]],
      ["Old gate code", false, []],
      ["Starting tomorrow", false, []],
    ]);
    expect(office.notes[1].dates).toMatch(/^Through /);
  });

  it("on a package's work order: Master goes on every one of its work orders; By service on those for the services picked", async () => {
    const office = (await call("GET", `/visits/${ID.pkgShrubWo}/tech-notes`, "owner")).body;
    expect(office.package.services.map((s: any) => s.name)).toEqual(["Fence Line", "Lawn Round", "Shrub Spray"]);
    const master = await call("POST", `/visits/${ID.pkgShrubWo}/tech-notes`, "owner", { body: "Call before arriving", scope: "package" });
    expect(master.status).toBe(200);
    expect((await call("POST", `/visits/${ID.pkgShrubWo}/tech-notes`, "owner", { body: "Bad", scope: "service", serviceTypeIds: [] })).status).toBe(400);
    const other = (await call("POST", "/service-types", "owner", service("Not In It"))).body.id;
    expect((await call("POST", `/visits/${ID.pkgShrubWo}/tech-notes`, "owner", { body: "Bad", scope: "service", serviceTypeIds: [other] })).status).toBe(400);
    const bySvc = await call("POST", `/visits/${ID.pkgShrubWo}/tech-notes`, "owner", { body: "Skip the roses", scope: "service", serviceTypeIds: [ID.shrubSvc], endDate: dayOff(today, 10) });
    expect(bySvc.status).toBe(200);
    const notesOn = async (id: string) => (await call("GET", `/visits/${id}`, "owner")).body.techNotes.map((n: any) => n.body);
    expect(await notesOn(ID.pkgShrubWo)).toEqual(["Call before arriving", "Skip the roses"]);
    expect(await notesOn(ID.pkgLawnWo)).toEqual(["Call before arriving"]);
    expect(await notesOn(ID.pkgFenceWo)).toEqual(["Call before arriving"]);
    const labels = (await call("GET", `/visits/${ID.pkgLawnWo}/tech-notes`, "owner")).body.notes.map((n: any) => n.scopeLabel);
    expect(labels).toEqual(["Master: every work order from Full Program"]);
    // Changed from another of the package's work orders, to By service for the lawn: it moves.
    expect((await call("PUT", `/visits/${ID.pkgFenceWo}/tech-notes/${master.body.id}`, "owner", { body: "Call before arriving", scope: "service", serviceTypeIds: [ID.lawnSvc] })).status).toBe(200);
    expect(await notesOn(ID.pkgLawnWo)).toEqual(["Call before arriving"]);
    expect(await notesOn(ID.pkgFenceWo)).toEqual([]);
    // A note another work order doesn't show can't be changed or deleted from it.
    expect((await call("DELETE", `/visits/${ID.pkgFenceWo}/tech-notes/${bySvc.body.id}`, "owner")).status).toBe(404);
    expect((await call("DELETE", `/visits/${ID.pkgShrubWo}/tech-notes/${bySvc.body.id}`, "owner")).status).toBe(200);
    expect(await notesOn(ID.pkgShrubWo)).toEqual([]);
  });
});
