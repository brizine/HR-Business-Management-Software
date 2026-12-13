/**
 * The website's instant estimate, step 2: the visitor's address, shading and details make a new lead, the property
 * with their shading as its measurement, and an estimate from the office's template priced with each service's
 * customer-measured price. Accepted, nothing goes on the waiting list until the office verifies the measurement.
 */
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import type { FastifyInstance } from "fastify";
import { eq } from "drizzle-orm";
import { onlinePriceFor, type MapOutline } from "@crewdesk/shared";
import { buildApp } from "../src/app";
import { db, pool } from "../src/db";
import { addressPoints } from "../src/db/schema";
import { toAddressRow } from "../src/lib/addresses";
import { resetImageryCache } from "../src/lib/imagery";
import { shadedSizes } from "../src/lib/instantStart";
import { flushNotifications, setPushTransport } from "../src/lib/notify";
import { setEmailTransport, type EmailMessage } from "../src/lib/channels";

let app: FastifyInstance;
const suffix = Date.now();
const email = (n: string) => `${n}-${suffix}@instantstart.test`;
const T: Record<string, string> = {};
const mails: EmailMessage[] = [];
const ID: Record<string, string> = {};
const COUNTY = "ZZSTART";
const HOME = { lat: 35.22, lng: -97.48 };

async function call(method: string, url: string, who: string | null, payload?: unknown) {
  const res = await app.inject({ method: method as never, url, payload: payload as never, headers: who ? { authorization: `Bearer ${T[who]}` } : {} });
  let body: any = null;
  try { body = res.json(); } catch { body = null; }
  return { status: res.statusCode, body };
}
const q = async (sql: string, args: unknown[] = []) => (await pool.query(sql, args)).rows;
const box = (lat: number, lng: number, h = 0.04, w = 0.04): MapOutline => [[[[lat, lng], [lat + h, lng], [lat + h, lng + w], [lat, lng + w]]]];
/** A rectangle of about `ftNorth` by `ftEast` feet whose south-west corner is `north` and `east` feet from the house. */
function rect(ftNorth: number, ftEast: number, north = 0, east = 0): [number, number][] {
  const lat = (ft: number) => ft / 365_223, lng = (ft: number) => ft / (365_223 * Math.cos((HOME.lat * Math.PI) / 180));
  const s = HOME.lat + lat(north), w = HOME.lng + lng(east);
  return [[s, w], [s + lat(ftNorth), w], [s + lat(ftNorth), w + lng(ftEast)], [s, w + lng(ftEast)]];
}
const front = { kind: "turf" as const, zone: "front" as const, points: rect(100, 60, 20, 0) };   // about 6,000 sq ft
const back = { kind: "turf" as const, zone: "back" as const, points: rect(50, 40, -80, 0) };     // about 2,000 sq ft
const visitor = (patch: Record<string, unknown> = {}) => ({
  company: ID.company, address: "1701 ZQSTART DR, NORMAN", shapes: [front, back], name: "Pat Shader", phone: "(405) 555-0171", email: "pat@example.test",
  textConsent: true, consentWording: "Text me about my estimate", elapsedMs: 60_000, page: "/instant-estimate", ...patch,
});
const start = (patch: Record<string, unknown> = {}) => call("POST", "/public/website/instant/start", null, visitor(patch));

beforeAll(async () => {
  process.env.WEBSITE_RATE_LIMIT = "200";
  setEmailTransport({ send: async (m) => { mails.push(m); } });
  setPushTransport({ send: async (m) => m.map(() => ({ status: "ok" as const, id: "x" })) });
  app = await buildApp({ logger: false });
  T.owner = (await app.inject({ method: "POST", url: "/auth/signup", payload: { companyName: "Shade Lawn Co", firstName: "Sky", lastName: "Owner", email: email("owner"), password: "password123" } })).json().token;
  await call("PUT", "/auth/policy", "owner", { twoFactorRequiredFor: "none" });
  ID.company = (await q("select company_id from employees where email = $1", [email("owner")]))[0].company_id;
  await call("POST", "/employees", "owner", { firstName: "Olive", lastName: "Office", email: email("office"), password: "password123", role: "manager" });
  T.office = (await app.inject({ method: "POST", url: "/auth/login", payload: { email: email("office"), password: "password123" } })).json().token;
  await db.delete(addressPoints).where(eq(addressPoints.county, COUNTY));
  await db.insert(addressPoints).values([
    toAddressRow({ geometry: { coordinates: [HOME.lng, HOME.lat] }, properties: { fulladdr: "1701 ZQSTART DR", address: 1701, street: "ZQSTART", streettype: "DRIVE", city: "NORMAN", zipcode: "73069" } }, COUNTY, "address")!,
    toAddressRow({ geometry: { coordinates: [-97.0, 35.6] }, properties: { fulladdr: "1702 ZQSTART DR", address: 1702, street: "ZQSTART", streettype: "DRIVE", city: "CHANDLER", zipcode: "74834" } }, COUNTY, "address")!,
  ]);
  resetImageryCache({ at: Date.now(), found: { leafOff: [{ year: 2025, layer: "ogi:Aerial2025_Composite" }], naip: [] }, error: null });

  // The price list: a tiered round (customer-measured: regular + 10%), a back-yard flea service, and aeration priced to 5,000 sq ft.
  const tiers = [{ fromSqFt: 3000, ratePer1000Cents: 650 }, { fromSqFt: 6000, ratePer1000Cents: 625 }];
  ID.round = (await call("POST", "/service-types", "owner", { name: "Fertilizer round", pricing: "tiered", minimumCents: 3800, tiers, bandSizeSqFt: 500, roundToCents: 50, onlinePricing: "percent", onlinePercent: 10 })).body.id;
  ID.flea = (await call("POST", "/service-types", "owner", { name: "Flea and tick", pricing: "per_thousand", priceCents: 300, minimumCents: 2500, defaultLawnArea: "back" })).body.id;
  ID.aerate = (await call("POST", "/service-types", "owner", { name: "Core aeration", pricing: "tiered", minimumCents: 6000, tiers: [{ fromSqFt: 3000, ratePer1000Cents: 900 }], maxAutoSqFt: 5000 })).body.id;
  const year = new Date().getFullYear() + 1;
  const pkg = await call("POST", "/packages", "owner", { name: "Lawn program", rounds: [
    { name: "Early Spring", serviceTypeId: ID.round, startDate: `${year}-02-01`, endDate: `${year}-03-31` },
    { name: "Late Spring", serviceTypeId: ID.round, startDate: `${year}-04-01`, endDate: `${year}-05-31` },
  ] });
  expect(pkg.status).toBe(200);
  ID.package = pkg.body.id;
  ID.template = (await call("POST", "/estimate-templates", "office", { name: "Website program", title: "Your lawn program", packageId: ID.package, lines: [
    { serviceTypeId: ID.flea, description: "Flea and tick", quantity: 1, optional: true, selected: false, recommended: false },
    { serviceTypeId: ID.aerate, description: "Core aeration", quantity: 1, optional: true, selected: false, recommended: false },
  ] })).body.id;
  expect(ID.template).toBeTruthy();
  expect((await call("POST", "/map-codes", "owner", { code: "S1", name: "Norman", color: "#2ea043", outline: box(35.2, -97.5) })).status).toBe(200);
  expect((await call("PUT", "/invoices/settings/estimates", "owner", { startPackagesOnAccept: true })).status).toBe(200);
});

afterAll(async () => {
  setEmailTransport(null);
  vi.restoreAllMocks();
  await db.delete(addressPoints).where(eq(addressPoints.county, COUNTY));
  await app.close();
  await flushNotifications();
  await pool.end();
});

describe("the instant estimate: making the estimate", () => {
  it("isn't there while the instant estimate is off", async () => {
    const r = await start();
    expect(r.status).toBe(404);
    expect(r.body.code).toBe("instant_off");
    expect((await call("PUT", "/website/settings", "office", { enabled: true, instantTemplateId: ID.template })).status).toBe(200);
    expect((await call("PUT", "/website/settings", "office", { ask: "instant" })).body.ask).toBe("instant");
  });

  it("checks the address, the area and the shading before making anything", async () => {
    const code = async (patch: Record<string, unknown>) => (await start(patch)).body.code;
    expect(await code({ address: "9999 NOWHERE AVE, NORMAN" })).toBe("address_not_found");
    expect(await code({ address: "1702 ZQSTART DR, CHANDLER" })).toBe("outside_area");
    expect(await code({ shapes: [{ ...front, points: rect(100, 60, 3000, 0) }] })).toBe("far_away");
    expect(await code({ shapes: [{ ...front, points: rect(5, 5) }] })).toBe("no_lawn");
    expect((await start({ shapes: [{ kind: "cut", points: rect(20, 20) }] })).status).toBe(400);
    await call("PUT", "/website/settings", "office", { instantMaxSqFt: 5000 });
    const big = await start();
    expect(big.body.code).toBe("too_big");
    expect(big.body.error).toMatch(/bigger than we price online \(5,000 sq ft\)/);
    await call("PUT", "/website/settings", "office", { instantMaxSqFt: 20000 });
    expect(Number((await q("select count(*) from customers where company_id = $1 and status = 'lead'", [ID.company]))[0].count)).toBe(0);
  });

  it("won't quote a program it can't price for that lawn", async () => {
    const own = { minimumCents: 4000, tiers: [{ fromSqFt: 3000, ratePer1000Cents: 700 }], bandSizeSqFt: null, bandPricePoint: 0.5, roundToCents: 50, maxAutoSqFt: 5000 };
    const svc = (await call("GET", "/service-types", "owner")).body.find((s: any) => s.id === ID.round);
    const { id, inUse, products, ...rest } = svc;
    const keep = Object.fromEntries(Object.entries(rest).filter(([k]) => ["name", "pricing", "minimumCents", "tiers", "bandSizeSqFt", "roundToCents"].includes(k)));
    expect((await call("PUT", `/service-types/${ID.round}`, "owner", { ...keep, onlinePricing: "own", onlineMatrix: own })).status).toBe(200);
    expect((await start()).body.code).toBe("cant_price");
    expect((await call("PUT", `/service-types/${ID.round}`, "owner", { ...keep, onlinePricing: "percent", onlinePercent: 10 })).status).toBe(200);
  });

  it("makes a new lead, the property with their shading, and an estimate priced at the customer-measured price", async () => {
    const r = await start();
    expect(r.status).toBe(200);
    expect(r.body).toMatchObject({ again: false });
    expect(r.body.link).toMatch(new RegExp(`/estimate/${r.body.token}$`));
    ID.token = r.body.token;
    const sizes = shadedSizes([front, back]);
    expect(Math.abs(sizes.lawnSqFt - 8000)).toBeLessThan(80);
    expect(Math.abs(sizes.frontSqFt! - 6000)).toBeLessThan(60);
    expect(Math.abs(sizes.backSqFt! - 2000)).toBeLessThan(20);

    const [e] = await q("select * from estimates where token = $1", [ID.token]);
    ID.estimate = e.id;
    expect(e).toMatchObject({ status: "sent", customer_measured: true, verified_at: null, title: "Your lawn program" });
    expect(e.sent_via).toEqual(["link"]);
    const [cust] = await q("select * from customers where id = $1", [e.customer_id]);
    ID.lead = cust.id;
    expect(cust).toMatchObject({ status: "lead", source: "Website", first_name: "Pat", last_name: "Shader", email: "pat@example.test", billing_street: expect.stringMatching(/^1701 zqstart dr$/i), billing_zip: "73069" });
    expect(cust.text_service_at).not.toBeNull();
    const [prop] = await q("select * from properties where id = $1", [e.property_id]);
    ID.property = prop.id;
    expect(prop.state).toBe("OK");
    expect(prop).toMatchObject({ street: expect.stringMatching(/^1701 zqstart dr$/i), city: expect.stringMatching(/^norman$/i), zip: "73069", lat: HOME.lat, lng: HOME.lng, lawn_sq_ft: sizes.lawnSqFt, front_sq_ft: sizes.frontSqFt, back_sq_ft: sizes.backSqFt });
    const [m] = await q("select * from measurements where id = $1", [prop.measurement_id]);
    expect(m).toMatchObject({ drawn_by: "customer", name: "Pat Shader" });
    expect(m.shapes).toHaveLength(2);
    expect(Math.round(m.net_sq_ft)).toBe(sizes.lawnSqFt);

    // The program's rounds at regular + 10% for the lawn; flea and tick (optional) on the back yard; aeration left off (past 5,000 sq ft).
    const svc = (await call("GET", "/service-types", "owner")).body.find((s: any) => s.id === ID.round);
    const roundPrice = onlinePriceFor(svc, sizes.lawnSqFt)!;
    expect(roundPrice).toBeGreaterThan(onlinePriceFor({ ...svc, onlinePricing: "same" }, sizes.lawnSqFt)!);
    const lines = await q("select description, unit_price_cents, optional, package_round_id, lawn_area from estimate_lines where estimate_id = $1 order by sort_order", [ID.estimate]);
    expect(lines.map((l: any) => [l.description, l.unit_price_cents, l.optional])).toEqual([
      ["Early Spring", roundPrice, false], ["Late Spring", roundPrice, false], ["Flea and tick", 2500, true],
    ]);
    expect(lines[2].lawn_area).toBe("back");
    expect(e.total_cents).toBe(roundPrice * 2);

    const [req] = await q("select * from website_requests where estimate_id = $1", [ID.estimate]);
    expect(req.details_at).not.toBeNull();
    expect(req).toMatchObject({ kind: "instant", status: "new", customer_id: ID.lead, property_id: ID.property, measurement_id: prop.measurement_id, phone_match_customer_id: null, text_consent: true });
    const [note] = await q("select body from customer_notes where id = $1", [req.note_id]);
    expect(note.body).toMatch(/instant estimate/i);
    expect(note.body).toMatch(new RegExp(`Shaded ${sizes.lawnSqFt.toLocaleString("en-US")} sq ft`));

    // The visitor's page: the estimate, open to answer.
    const page = await call("GET", `/public/estimates/${ID.token}`, null);
    expect(page.status).toBe(200);
    expect(page.body).toMatchObject({ canRespond: true, estimate: { customer: { name: "Pat Shader" }, serviceAddress: expect.stringMatching(/1701 zqstart dr/i) } });
  });

  it("re-prices the same visitor's estimate when they fix their shading a moment later", async () => {
    const r = await start({ shapes: [front], name: "pat shader" });
    expect(r.body).toMatchObject({ again: true, token: ID.token });
    const lines = await q("select description from estimate_lines where estimate_id = $1 order by sort_order", [ID.estimate]);
    // No back yard shaded now: flea and tick is left off.
    expect(lines.map((l: any) => l.description)).toEqual(["Early Spring", "Late Spring"]);
    const [prop] = await q("select lawn_sq_ft, back_sq_ft from properties where id = $1", [ID.property]);
    expect(prop.back_sq_ft).toBeNull();
    expect(Math.abs(prop.lawn_sq_ft - 6000)).toBeLessThan(60);
    expect(Number((await q("select count(*) from customers where company_id = $1 and phone = $2", [ID.company, "(405) 555-0171"]))[0].count)).toBe(1);
    // Put the back yard back for the rest.
    expect((await start()).body.token).toBe(ID.token);
  });

  it("always starts a new lead, and flags a phone that's already a customer's", async () => {
    const known = await call("POST", "/customers", "owner", { firstName: "Kim", lastName: "Known", phone: "(405) 555-0199", email: "kim@example.test" });
    expect(known.status).toBe(200);
    const r = await start({ name: "Someone Else", phone: "405-555-0199", email: "kim@example.test", textConsent: false });
    expect(r.status).toBe(200);
    const [e] = await q("select customer_id from estimates where token = $1", [r.body.token]);
    expect(e.customer_id).not.toBe(known.body.id);
    const [req] = await q("select * from website_requests where estimate_id = (select id from estimates where token = $1)", [r.body.token]);
    expect(req).toMatchObject({ phone_match_customer_id: known.body.id, email_match_customer_id: known.body.id });
    // The page shows only what this visitor typed.
    const page = await call("GET", `/public/estimates/${r.body.token}`, null);
    expect(page.body.estimate.customer.name).toBe("Someone Else");
    const [lead] = await q("select text_service_at from customers where id = $1", [e.customer_id]);
    expect(lead.text_service_at).toBeNull();
  });

  it("keeps a bot's as spam and makes no estimate", async () => {
    const r = await start({ phone: "405-555-0177", trap: "http://spam.example" });
    expect(r.body).toEqual({ held: true });
    const [req] = await q("select * from website_requests where company_id = $1 and phone = $2", [ID.company, "(405) 555-0177"]);
    expect(req).toMatchObject({ kind: "instant", status: "spam", customer_id: null, estimate_id: null });
  });
});

describe("the instant estimate: the visitor's estimate page", () => {
  it("says it's priced from their shading, and emails them a copy once when they ask", async () => {
    let page = await call("GET", `/public/estimates/${ID.token}`, null);
    expect(page.body.instant).toEqual({ verified: false, canEmail: true, emailed: false });
    const before = mails.length;
    const r = await call("POST", `/public/estimates/${ID.token}/email-me`, null);
    expect(r.status).toBe(200);
    expect(r.body.instant).toMatchObject({ emailed: true });
    expect(mails.length).toBe(before + 1);
    expect(mails[mails.length - 1].to).toBe("pat@example.test");
    // Asked again a moment later: nothing more is sent.
    expect((await call("POST", `/public/estimates/${ID.token}/email-me`, null)).status).toBe(200);
    expect(mails.length).toBe(before + 1);
    const [e] = await q("select emailed_to, sent_via, status from estimates where id = $1", [ID.estimate]);
    expect(e).toMatchObject({ emailed_to: "pat@example.test", status: "sent" });
    expect(e.sent_via).toEqual(["email"]);
    // An estimate the office made can't be emailed from its page this way.
    const office = await q("select token from estimates where company_id = $1 and not customer_measured and token is not null limit 1", [ID.company]);
    if (office[0]) expect((await call("POST", `/public/estimates/${office[0].token}/email-me`, null)).status).toBe(400);
    page = await call("GET", `/public/estimates/${ID.token}`, null);
    expect(page.body.instant.emailed).toBe(true);
  });
});

describe("the instant estimate: accepted, it waits for the office to verify the measurement", () => {
  it("accepting makes them a customer but puts nothing on the waiting list", async () => {
    const lines = await q("select id from estimate_lines where estimate_id = $1 and optional", [ID.estimate]);
    const r = await call("POST", `/public/estimates/${ID.token}/respond`, null, { action: "accept", selectedLineIds: lines.map((l: any) => l.id), name: "Pat Shader" });
    expect(r.status).toBe(200);
    const [e] = await q("select status, started_at, property_package_id from estimates where id = $1", [ID.estimate]);
    expect(e).toMatchObject({ status: "accepted", started_at: null, property_package_id: null });
    expect((await q("select status from customers where id = $1", [ID.lead]))[0].status).toBe("active");
    expect(Number((await q("select count(*) from property_packages where property_id = $1", [ID.property]))[0].count)).toBe(0);
    expect(Number((await q("select count(*) from visits where property_id = $1", [ID.property]))[0].count)).toBe(0);
    await flushNotifications();
    const [n] = await q("select body from notifications where company_id = $1 and title like '%accepted (%' order by created_at desc limit 1", [ID.company]);
    expect(n.body).toMatch(/verify the measurement/);
  });

  it("can't be started or made a work order by hand until it's verified", async () => {
    const s = await call("POST", `/estimates/${ID.estimate}/start`, "office");
    expect(s.status).toBe(400);
    expect(s.body.error).toMatch(/Verify the measurement first/);
    const wo = await call("POST", "/visits", "office", {
      title: "Lawn round", customerId: ID.lead, propertyId: ID.property, date: null, estimateId: ID.estimate,
      lines: [{ serviceTypeId: ID.round, description: "Lawn round", quantity: 1, unitPriceCents: 6500 }],
    });
    expect(wo.status).toBe(400);
    expect(wo.body.error).toMatch(/Verify the measurement first/);
    // Once verified (the office check itself is tested in instantCheck.test.ts), it starts as any accepted estimate does.
    await q("update estimates set verified_at = now() where id = $1", [ID.estimate]);
    const ok = await call("POST", `/estimates/${ID.estimate}/start`, "office");
    expect(ok.status).toBe(200);
    expect(Number((await q("select count(*) from property_packages where property_id = $1", [ID.property]))[0].count)).toBe(1);
  });
});
