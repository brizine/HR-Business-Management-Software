/**
 * The website's instant estimate, step 4: the office's check. The customer's shading and the office's own measurement
 * side by side, the difference in square feet and percent, Re-measure (a copy to correct), Verify (with their shading
 * or the office's measurement), which releases the work, and moving the new lead onto the customer with that phone.
 */
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import type { FastifyInstance } from "fastify";
import { eq } from "drizzle-orm";
import { sizeDifference, type MapOutline } from "@crewdesk/shared";
import { buildApp } from "../src/app";
import { db, pool } from "../src/db";
import { addressPoints } from "../src/db/schema";
import { toAddressRow } from "../src/lib/addresses";
import { resetImageryCache } from "../src/lib/imagery";
import { flushNotifications, setPushTransport } from "../src/lib/notify";
import { setEmailTransport } from "../src/lib/channels";

let app: FastifyInstance;
const suffix = Date.now();
const email = (n: string) => `${n}-${suffix}@instantcheck.test`;
const T: Record<string, string> = {};
const ID: Record<string, string> = {};
const COUNTY = "ZZCHECK";
const HOME = { lat: 35.22, lng: -97.48 };
const NEXT = { lat: 35.2205, lng: -97.48 };

async function call(method: string, url: string, who: string | null, payload?: unknown) {
  const res = await app.inject({ method: method as never, url, payload: payload as never, headers: who ? { authorization: `Bearer ${T[who]}` } : {} });
  let body: any = null;
  try { body = res.json(); } catch { body = null; }
  return { status: res.statusCode, body };
}
const q = async (sql: string, args: unknown[] = []) => (await pool.query(sql, args)).rows;
const box = (lat: number, lng: number, h = 0.04, w = 0.04): MapOutline => [[[[lat, lng], [lat + h, lng], [lat + h, lng + w], [lat, lng + w]]]];
function rect(ftNorth: number, ftEast: number, north = 0, east = 0, at = HOME): [number, number][] {
  const lat = (ft: number) => ft / 365_223, lng = (ft: number) => ft / (365_223 * Math.cos((at.lat * Math.PI) / 180));
  const s = at.lat + lat(north), w = at.lng + lng(east);
  return [[s, w], [s + lat(ftNorth), w], [s + lat(ftNorth), w + lng(ftEast)], [s, w + lng(ftEast)]];
}
const front = { kind: "turf" as const, zone: "front" as const, points: rect(100, 60, 20, 0) };   // about 6,000 sq ft
const back = { kind: "turf" as const, zone: "back" as const, points: rect(50, 40, -80, 0) };     // about 2,000 sq ft
const visitor = (patch: Record<string, unknown> = {}) => ({
  company: ID.company, address: "1701 ZQCHECK DR, NORMAN", shapes: [front, back], name: "Pat Shader", phone: "(405) 555-0171", email: "pat@example.test",
  textConsent: true, consentWording: "Text me about my estimate", elapsedMs: 60_000, page: "/instant-estimate", ...patch,
});
const start = async (patch: Record<string, unknown> = {}) => {
  const r = await call("POST", "/public/website/instant/start", null, visitor(patch));
  expect(r.status).toBe(200);
  const [e] = await q("select * from estimates where token = $1", [r.body.token]);
  const [req] = await q("select * from website_requests where estimate_id = $1", [e.id]);
  return { token: r.body.token as string, e, req };
};
const accept = async (token: string, name: string) => {
  const lines = await q("select id from estimate_lines where estimate_id = (select id from estimates where token = $1) and optional", [token]);
  const r = await call("POST", `/public/estimates/${token}/respond`, null, { action: "accept", selectedLineIds: lines.map((l: any) => l.id), name });
  expect(r.status).toBe(200);
};
const packagesOn = async (propertyId: string) => Number((await q("select count(*) from property_packages where property_id = $1", [propertyId]))[0].count);

beforeAll(async () => {
  process.env.WEBSITE_RATE_LIMIT = "200";
  setEmailTransport({ send: async () => undefined });
  setPushTransport({ send: async (m) => m.map(() => ({ status: "ok" as const, id: "x" })) });
  app = await buildApp({ logger: false });
  T.owner = (await app.inject({ method: "POST", url: "/auth/signup", payload: { companyName: "Check Lawn Co", firstName: "Sky", lastName: "Owner", email: email("owner"), password: "password123" } })).json().token;
  await call("PUT", "/auth/policy", "owner", { twoFactorRequiredFor: "none" });
  ID.company = (await q("select company_id from employees where email = $1", [email("owner")]))[0].company_id;
  await call("POST", "/employees", "owner", { firstName: "Olive", lastName: "Office", email: email("office"), password: "password123", role: "manager" });
  T.office = (await app.inject({ method: "POST", url: "/auth/login", payload: { email: email("office"), password: "password123" } })).json().token;
  await db.delete(addressPoints).where(eq(addressPoints.county, COUNTY));
  const point = (n: number, at: typeof HOME) => toAddressRow({ geometry: { coordinates: [at.lng, at.lat] }, properties: { fulladdr: `${n} ZQCHECK DR`, address: n, street: "ZQCHECK", streettype: "DRIVE", city: "NORMAN", zipcode: "73069" } }, COUNTY, "address")!;
  await db.insert(addressPoints).values([point(1701, HOME), point(1703, NEXT), point(1705, NEXT), point(1707, NEXT)]);
  resetImageryCache({ at: Date.now(), found: { leafOff: [{ year: 2025, layer: "ogi:Aerial2025_Composite" }], naip: [] }, error: null });

  const tiers = [{ fromSqFt: 3000, ratePer1000Cents: 650 }, { fromSqFt: 6000, ratePer1000Cents: 625 }];
  ID.round = (await call("POST", "/service-types", "owner", { name: "Fertilizer round", pricing: "tiered", minimumCents: 3800, tiers, bandSizeSqFt: 500, roundToCents: 50, onlinePricing: "percent", onlinePercent: 10 })).body.id;
  ID.flea = (await call("POST", "/service-types", "owner", { name: "Flea and tick", pricing: "per_thousand", priceCents: 300, minimumCents: 2500, defaultLawnArea: "back" })).body.id;
  ID.edging = (await call("POST", "/service-types", "owner", { name: "Bed edging", pricing: "flat", priceCents: 4000 })).body.id;
  const year = new Date().getFullYear() + 1;
  ID.package = (await call("POST", "/packages", "owner", { name: "Lawn program", rounds: [
    { name: "Early Spring", serviceTypeId: ID.round, startDate: `${year}-02-01`, endDate: `${year}-03-31` },
    { name: "Late Spring", serviceTypeId: ID.round, startDate: `${year}-04-01`, endDate: `${year}-05-31` },
  ] })).body.id;
  ID.template = (await call("POST", "/estimate-templates", "office", { name: "Website program", title: "Your lawn program", packageId: ID.package, lines: [
    { serviceTypeId: ID.flea, description: "Flea and tick", quantity: 1, optional: true, selected: false, recommended: false },
    { serviceTypeId: ID.edging, description: "Bed edging", quantity: 1, optional: true, selected: false, recommended: false },
  ] })).body.id;
  expect((await call("POST", "/map-codes", "owner", { code: "S1", name: "Norman", color: "#2ea043", outline: box(35.2, -97.5) })).status).toBe(200);
  expect((await call("PUT", "/invoices/settings/estimates", "owner", { startPackagesOnAccept: true })).status).toBe(200);
  expect((await call("PUT", "/website/settings", "office", { enabled: true, instantTemplateId: ID.template })).status).toBe(200);
  expect((await call("PUT", "/website/settings", "office", { ask: "instant" })).status).toBe(200);
  ID.known = (await call("POST", "/customers", "owner", { firstName: "Kim", lastName: "Known", phone: "(405) 555-0199", email: "kim@example.test" })).body.id;
  expect(ID.known).toBeTruthy();
});

afterAll(async () => {
  setEmailTransport(null);
  vi.restoreAllMocks();
  await db.delete(addressPoints).where(eq(addressPoints.county, COUNTY));
  await app.close();
  await flushNotifications();
  await pool.end();
});

describe("the size difference", () => {
  it("says it in square feet and percent", () => {
    expect(sizeDifference(6200, 8900)).toEqual({ diff: 2700, percent: 44, words: "+2,700 sq ft (+44%)" });
    expect(sizeDifference(8000, 7200).words).toBe("−800 sq ft (−10%)");
    expect(sizeDifference(8000, 8000.4).words).toBe("no difference");
    expect(sizeDifference(8000, 8020).words).toBe("+20 sq ft");
  });
});

describe("the office's check of an instant estimate", () => {
  it("keeps the size they shaded and marks the lines priced from the online price list", async () => {
    const { token, e, req } = await start();
    Object.assign(ID, { token, estimate: e.id, lead: e.customer_id, property: e.property_id, shading: req.measurement_id });
    expect(Math.abs(e.shaded_sq_ft - 8000)).toBeLessThan(80);
    const lines = await q("select description, online_priced from estimate_lines where estimate_id = $1 order by sort_order", [e.id]);
    // The rounds and flea and tick are priced by size; bed edging is a flat price, the same however it's measured.
    expect(lines.map((l: any) => [l.description, l.online_priced])).toEqual([["Early Spring", true], ["Late Spring", true], ["Flea and tick", true], ["Bed edging", false]]);
    const view = await call("GET", `/estimates/${e.id}`, "office");
    expect(view.body.lines.map((l: any) => l.onlinePriced)).toEqual([true, true, true, false]);
    // Flea and tick is priced from the back yard, and the customer's estimate says so (without the size).
    const theirs = await call("GET", `/public/estimates/${token}`, null);
    expect(theirs.body.estimate.lines.map((l: any) => l.yard)).toEqual([null, null, "back yard only", null]);
    expect(view.body.lines.map((l: any) => l.yard)).toEqual([null, null, "back yard only", null]);
    expect(view.body).toMatchObject({ customerMeasured: true, verifiedAt: null });
  });

  it("shows their shading, and nothing of the office's yet", async () => {
    const r = await call("GET", `/estimates/${ID.estimate}/measurement-check`, "office");
    expect(r.status).toBe(200);
    expect(r.body).toMatchObject({ status: "sent", office: null, verified: null, shading: { id: ID.shading, drawnBy: "customer" } });
    expect(Math.abs(r.body.shading.sizes.lawnSqFt - 8000)).toBeLessThan(80);
    expect(r.body.shading.sizes.frontSqFt).toBeGreaterThan(5900);
    expect(r.body.shadedSqFt).toBe(r.body.shading.sizes.lawnSqFt);
    // Only for an estimate made from a customer's shading.
    const own = await call("POST", "/estimates", "office", { customerId: ID.known, lines: [{ description: "Lawn round", quantity: 1, unitPriceCents: 5000 }] });
    expect(own.status).toBe(200);
    expect((await call("GET", `/estimates/${own.body.id}/measurement-check`, "office")).status).toBe(400);
  });

  it("re-measure makes the office's own copy to correct, and the same copy when asked again", async () => {
    const r = await call("POST", `/estimates/${ID.estimate}/remeasure`, "office");
    expect(r.status).toBe(200);
    ID.check = r.body.measurementId;
    expect(ID.check).not.toBe(ID.shading);
    const [m] = await q("select * from measurements where id = $1", [ID.check]);
    expect(m).toMatchObject({ drawn_by: "office", name: "Pat Shader (checked)" });
    expect(m.shapes).toHaveLength(2);
    expect((await call("POST", `/estimates/${ID.estimate}/remeasure`, "office")).body.measurementId).toBe(ID.check);
    // The customer's shading stays as they drew it, and still the property's until verified.
    expect((await q("select measurement_id from properties where id = $1", [ID.property]))[0].measurement_id).toBe(ID.shading);
  });

  it("shows the difference once the office's measurement is corrected", async () => {
    const shaded = (await q("select shaded_sq_ft from estimates where id = $1", [ID.estimate]))[0].shaded_sq_ft;
    ID.checked = String(Math.round(shaded) + 2700);
    await q("update measurements set net_sq_ft = $2, front_sq_ft = $3, back_sq_ft = 2000 where id = $1", [ID.check, Number(ID.checked), Number(ID.checked) - 2000]);
    const r = await call("GET", `/estimates/${ID.estimate}/measurement-check`, "office");
    expect(r.body.office).toMatchObject({ id: ID.check, drawnBy: "office", sizes: { lawnSqFt: Number(ID.checked), backSqFt: 2000 } });
    expect(r.body.office.difference).toEqual(sizeDifference(shaded, Number(ID.checked)));
    expect(r.body.office.difference.words).toMatch(/^\+2,700 sq ft \(\+3[34]%\)$/);
  });

  it("accepted, nothing is scheduled; verifying with the office's measurement starts the package", async () => {
    await accept(ID.token, "Pat Shader");
    expect(await packagesOn(ID.property)).toBe(0);
    const r = await call("POST", `/estimates/${ID.estimate}/verify`, "office", { use: "office" });
    expect(r.status).toBe(200);
    expect(r.body.started).toMatch(/Lawn program/);
    expect(r.body.startError).toBeNull();
    expect(r.body.verified).toMatchObject({ by: "Olive Office", sqFt: Number(ID.checked) });
    expect(r.body.verified.difference.words).toMatch(/^\+2,700 sq ft/);
    expect(await packagesOn(ID.property)).toBe(1);
    const [p] = await q("select measurement_id, lawn_sq_ft, front_sq_ft, back_sq_ft from properties where id = $1", [ID.property]);
    expect(p).toEqual({ measurement_id: ID.check, lawn_sq_ft: Number(ID.checked), front_sq_ft: Number(ID.checked) - 2000, back_sq_ft: 2000 });
    const [e] = await q("select verified_at, verified_sq_ft, verified_by_id, started_at from estimates where id = $1", [ID.estimate]);
    expect(e.verified_at).not.toBeNull();
    expect(e.started_at).not.toBeNull();
    expect(e.verified_sq_ft).toBe(Number(ID.checked));
    // The price stays as accepted: the office changes it with Edit prices when it should.
    const kept = await q("select unit_price_cents from property_package_rounds where property_package_id = (select property_package_id from estimates where id = $1)", [ID.estimate]);
    const quoted = await q("select unit_price_cents from estimate_lines where estimate_id = $1 and package_round_id is not null", [ID.estimate]);
    expect(kept).toHaveLength(2);
    expect(kept.map((l: any) => l.unit_price_cents)).toEqual(quoted.map((l: any) => l.unit_price_cents));
    // Once verified, it can't be verified or re-measured again.
    expect((await call("POST", `/estimates/${ID.estimate}/verify`, "office", { use: "shading" })).status).toBe(400);
    expect((await call("POST", `/estimates/${ID.estimate}/remeasure`, "office")).status).toBe(400);
    // The request card shows the difference.
    const reqs = await call("GET", "/website/requests?status=new", "office");
    const card = reqs.body.find((x: any) => x.estimateId === ID.estimate);
    expect(card.estimate.difference).toMatch(/^\+2,700 sq ft/);
    expect(card.estimate.verifiedSqFt).toBe(Number(ID.checked));
  });

  it("signing off their shading before they answer: accepting then starts the package as usual", async () => {
    const { token, e } = await start({ address: "1703 ZQCHECK DR, NORMAN", name: "Lee Lawn", phone: "(405) 555-0172", email: "lee@example.test",
      shapes: [{ ...front, points: rect(100, 60, 20, 0, NEXT) }] });
    // Edit prices on the estimate: the line whose price changed isn't from the online price list any more.
    const view = (await call("GET", `/estimates/${e.id}`, "office")).body;
    const lines = view.lines.map((l: any, k: number) => (k === 0 ? { ...l, unitPriceCents: l.unitPriceCents + 500 } : l));
    const put = await call("PUT", `/estimates/${e.id}`, "office", { customerId: view.customer.id, propertyId: view.propertyId, title: view.title, lines });
    expect(put.status).toBe(200);
    expect(put.body.lines.map((l: any) => l.onlinePriced)).toEqual([false, true, false]);
    // No back yard: flea and tick was left off; bed edging is flat.
    expect(put.body.lines.map((l: any) => l.description)).toEqual(["Early Spring", "Late Spring", "Bed edging"]);

    const v = await call("POST", `/estimates/${e.id}/verify`, "office", { use: "shading" });
    expect(v.status).toBe(200);
    expect(v.body.started).toBeNull();
    expect(v.body.verified.difference.words).toBe("no difference");
    expect(v.body.verified.sqFt).toBe(Math.round(e.shaded_sq_ft));
    expect((await call("POST", `/estimates/${e.id}/verify`, "office", { use: "office" })).status).toBe(400);
    expect(await packagesOn(e.property_id)).toBe(0);
    await accept(token, "Lee Lawn");
    expect(await packagesOn(e.property_id)).toBe(1);
    // Verifying with a measurement of the office's own needs one first.
    const third = await start({ address: "1707 ZQCHECK DR, NORMAN", name: "Ray Nomeasure", phone: "(405) 555-0174", email: "ray@example.test", shapes: [{ ...front, points: rect(100, 60, 20, 0, NEXT) }] });
    const none = await call("POST", `/estimates/${third.e.id}/verify`, "office", { use: "office" });
    expect(none.status).toBe(400);
    expect(none.body.error).toMatch(/re-measure the lawn first/);
  });
});

describe("moving an instant estimate onto the customer with the same phone", () => {
  it("moves the property, estimate, notes and what was sent them, and deletes the new lead", async () => {
    const { token, e, req } = await start({ address: "1705 ZQCHECK DR, NORMAN", name: "Kimberly Known", phone: "405-555-0199", email: "kim@example.test", shapes: [{ ...front, points: rect(100, 60, 20, 0, NEXT) }] });
    expect(req.phone_match_customer_id).toBe(ID.known);
    const lead = e.customer_id;
    // They had a copy of the estimate emailed to them: it's kept with the lead's emails.
    expect((await call("POST", `/public/estimates/${token}/email-me`, null)).status).toBe(200);
    const sent = Number((await q("select count(*) from customer_emails where customer_id = $1", [lead]))[0].count);
    expect(sent).toBeGreaterThan(0);
    const knownEmails = Number((await q("select count(*) from customer_emails where customer_id = $1", [ID.known]))[0].count);
    // Only to the customer it matched.
    expect((await call("POST", `/website/requests/${req.id}/move`, "office", { customerId: ID.lead })).status).toBe(400);
    const r = await call("POST", `/website/requests/${req.id}/move`, "office", { customerId: ID.known });
    expect(r.status).toBe(200);
    expect(r.body).toMatchObject({ customerId: ID.known, name: "Kim Known" });
    expect(await q("select id from customers where id = $1", [lead])).toHaveLength(0);
    expect((await q("select customer_id from estimates where id = $1", [e.id]))[0].customer_id).toBe(ID.known);
    const who = await q("select customer_id, role from property_assignments where property_id = $1", [e.property_id]);
    expect(who.map((x: any) => x.customer_id)).toEqual([ID.known]);
    const [after] = await q("select * from website_requests where id = $1", [req.id]);
    expect(after).toMatchObject({ customer_id: ID.known, matched_existing: true, phone_match_customer_id: null, email_match_customer_id: null });
    expect(Number((await q("select count(*) from customer_notes where customer_id = $1 and body ilike '%instant estimate%'", [ID.known]))[0].count)).toBeGreaterThan(0);
    // They agreed to texts at the number that's Kim's: Kim's agreement now.
    expect((await q("select text_service_at from customers where id = $1", [ID.known]))[0].text_service_at).not.toBeNull();
    // The emailed copy is the customer's now (not left with no customer).
    expect(Number((await q("select count(*) from customer_emails where customer_id = $1", [ID.known]))[0].count)).toBe(knownEmails + sent);
    // The estimate's page works as before.
    const page = await call("GET", `/estimates/${e.id}`, "office");
    expect(page.body.customer.id).toBe(ID.known);
  });

  it("won't move a lead that has anything else, like an invoice", async () => {
    const { e, req } = await start({ address: "1707 ZQCHECK DR, NORMAN", name: "Kip Known", phone: "405-555-0199", email: "kip@example.test", shapes: [{ ...front, points: rect(100, 60, 20, 0, NEXT) }] });
    const inv = await call("POST", "/invoices", "owner", { customerId: e.customer_id, lines: [{ description: "Visit", quantity: 1, unitPriceCents: 1000 }] });
    expect(inv.status).toBe(200);
    const r = await call("POST", `/website/requests/${req.id}/move`, "office", { customerId: ID.known });
    expect(r.status).toBe(400);
    expect(r.body.error).toMatch(/already has an invoice/);
    expect(await q("select id from customers where id = $1", [e.customer_id])).toHaveLength(1);
  });
});
