/**
 * The website's instant estimate, step 1: its settings (how visitors ask, the template, the largest lawn priced
 * online), what it still needs before it can be switched on, the service area (Map Code outlines), address
 * suggestions and lookups, and the aerial photo passed through for the service area only.
 */
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import type { FastifyInstance } from "fastify";
import { eq } from "drizzle-orm";
import type { MapOutline } from "@crewdesk/shared";
import { buildApp } from "../src/app";
import { db, pool } from "../src/db";
import { addressPoints, estimateTemplates } from "../src/db/schema";
import { toAddressRow } from "../src/lib/addresses";
import { resetImageryCache } from "../src/lib/imagery";
import { resetInstantPhotos, setInstantPageReady, tileBounds } from "../src/lib/instantEstimate";
import { flushNotifications, setPushTransport } from "../src/lib/notify";

let app: FastifyInstance;
const suffix = Date.now();
const email = (n: string) => `${n}-${suffix}@instant.test`;
const T: Record<string, string> = {};
const ID: Record<string, string> = {};
const COUNTY = "ZZINSTANT";

async function call(method: string, url: string, who: string | null, payload?: unknown) {
  const res = await app.inject({ method: method as never, url, payload: payload as never, headers: who ? { authorization: `Bearer ${T[who]}` } : {} });
  let body: any = null;
  try { body = res.json(); } catch { body = null; }
  return { status: res.statusCode, body, headers: res.headers, raw: res.rawPayload };
}
const settings = (patch: Record<string, unknown>) => call("PUT", "/website/settings", "office", patch);
const info = async () => (await call("GET", `/public/website/info?company=${ID.company}`, null)).body;
/** Which map tile (x, y) a point is in at zoom z. */
function tileAt(lat: number, lng: number, z: number) {
  const n = 2 ** z, r = (lat * Math.PI) / 180;
  return { x: Math.floor(((lng + 180) / 360) * n), y: Math.floor(((1 - Math.log(Math.tan(r) + 1 / Math.cos(r)) / Math.PI) / 2) * n) };
}
const box = (lat: number, lng: number, h = 0.04, w = 0.04): MapOutline => [[[[lat, lng], [lat + h, lng], [lat + h, lng + w], [lat, lng + w]]]];

beforeAll(async () => {
  setPushTransport({ send: async (m) => m.map(() => ({ status: "ok" as const, id: "x" })) });
  app = await buildApp({ logger: false });
  T.owner = (await app.inject({ method: "POST", url: "/auth/signup", payload: { companyName: "Instant Lawn", firstName: "Ivy", lastName: "Owner", email: email("owner"), password: "password123" } })).json().token;
  await call("PUT", "/auth/policy", "owner", { twoFactorRequiredFor: "none" });
  ID.company = (await pool.query("select company_id from employees where email = $1", [email("owner")])).rows[0].company_id;
  await call("POST", "/employees", "owner", { firstName: "Olive", lastName: "Office", email: email("office"), password: "password123", role: "manager" });
  T.office = (await app.inject({ method: "POST", url: "/auth/login", payload: { email: email("office"), password: "password123" } })).json().token;
  await call("POST", "/employees", "owner", { firstName: "Cal", lastName: "Crew", email: email("crew"), password: "password123", role: "employee" });
  T.crew = (await app.inject({ method: "POST", url: "/auth/login", payload: { email: email("crew"), password: "password123" } })).json().token;
  // Two 911 addresses: one inside the outline drawn below, one well outside it.
  await db.delete(addressPoints).where(eq(addressPoints.county, COUNTY));
  await db.insert(addressPoints).values([
    toAddressRow({ geometry: { coordinates: [-97.48, 35.22] }, properties: { fulladdr: "1601 ZQINSTANT DR", address: 1601, street: "ZQINSTANT", streettype: "DRIVE", city: "NORMAN", zipcode: "73069" } }, COUNTY, "address")!,
    toAddressRow({ geometry: { coordinates: [-97.0, 35.6] }, properties: { fulladdr: "1602 ZQINSTANT DR", address: 1602, street: "ZQINSTANT", streettype: "DRIVE", city: "CHANDLER", zipcode: "74834" } }, COUNTY, "address")!,
  ]);
  resetImageryCache({ at: Date.now(), found: { leafOff: [{ year: 2025, layer: "ogi:Aerial2025_Composite" }], naip: [] }, error: null });
});

afterAll(async () => {
  setInstantPageReady(false);
  vi.restoreAllMocks();
  await db.delete(addressPoints).where(eq(addressPoints.county, COUNTY));
  await app.close();
  await flushNotifications();
  await pool.end();
});

describe("the instant estimate's settings", () => {
  it("are managers' in Customers & billing, and start on the request form with a 20,000 sq ft limit", async () => {
    expect((await call("GET", "/website/instant", "crew")).status).toBe(403);
    const { body } = await call("GET", "/website/instant", "office");
    expect(body.settings).toMatchObject({ ask: "form", instantTemplateId: null, instantMaxSqFt: 20000 });
    expect(body.ready).toBe(false);
    expect(body.missing).toEqual(["page", "enabled", "template", "outlines"]);
    expect(body.outlines).toBe(0);
  });

  it("checks the template is the company's own and the largest lawn is sensible", async () => {
    expect((await settings({ instantTemplateId: "00000000-0000-4000-8000-000000000000" })).body.error).toMatch(/Choose one of your estimate templates/);
    expect((await settings({ instantMaxSqFt: 999 })).body.issues[0].message).toMatch(/At least 1,000 sq ft/);
    expect((await settings({ instantMaxSqFt: 15000 })).body.instantMaxSqFt).toBe(15000);
  });

  it("can't be switched to the instant estimate until everything it needs is there, and the site keeps the request form", async () => {
    const r = await settings({ ask: "instant" });
    expect(r.status).toBe(400);
    expect(r.body.error).toMatch(/isn't ready yet/);
    await settings({ enabled: true });
    expect(await info()).toMatchObject({ enabled: true, ask: "form", instant: null });
  });

  it("is ready once the page is built, requests are on, a template is chosen and the area is drawn", async () => {
    setInstantPageReady(true);
    const service = (await call("POST", "/service-types", "owner", { name: "Weed control", pricing: "per_thousand", priceCents: 500, minimumCents: 4000 })).body.id;
    ID.template = (await call("POST", "/estimate-templates", "office", { name: "Lawn program", lines: [{ serviceTypeId: service, description: "Weed control", quantity: 1, optional: false, selected: true, recommended: false }] })).body.id;
    expect((await settings({ instantTemplateId: ID.template })).status).toBe(200);
    expect((await call("GET", "/website/instant", "office")).body.missing).toEqual(["outlines"]);
    expect((await call("POST", "/map-codes", "owner", { code: "N1", name: "Norman", color: "#2ea043", outline: box(35.2, -97.5) })).status).toBe(200);
    const ready = (await call("GET", "/website/instant", "office")).body;
    expect(ready).toMatchObject({ ready: true, missing: [], outlines: 1, template: { id: ID.template, name: "Lawn program", active: true } });
    expect((await settings({ ask: "instant" })).body.ask).toBe("instant");
    expect(await info()).toMatchObject({ ask: "instant", instant: { maxSqFt: 15000, photo: { minZoom: 15, maxZoom: 21 } } });
    expect((await info()).instant.photo.attribution).toMatch(/OKMaps/);
  });
});

describe("addresses and the service area", () => {
  it("suggests addresses as a visitor types, with their parts", async () => {
    const r = await call("GET", `/public/website/instant/suggest?company=${ID.company}&q=${encodeURIComponent("1601 Zqinstant")}`, null);
    expect(r.status).toBe(200);
    expect(r.body[0]).toEqual({ label: "1601 Zqinstant Dr, Norman, OK 73069", street: "1601 Zqinstant Dr", city: "Norman", zip: "73069" });
    expect((await call("GET", `/public/website/instant/suggest?company=${ID.company}&q=16`, null)).body).toEqual([]);
  });

  it("finds an address inside an outline, with where it is", async () => {
    const r = await call("POST", "/public/website/instant/locate", null, { company: ID.company, address: "1601 Zqinstant Dr, Norman" });
    expect(r.body).toEqual({ served: true, found: { label: "1601 Zqinstant Dr, Norman, OK 73069", lat: 35.22, lng: -97.48, street: "1601 Zqinstant Dr", city: "Norman", zip: "73069" } });
  });

  it("an address outside every outline gets no map, just its name", async () => {
    const r = await call("POST", "/public/website/instant/locate", null, { company: ID.company, address: "1602 Zqinstant Dr, Chandler" });
    expect(r.body).toEqual({ served: false, found: { label: "1602 Zqinstant Dr, Chandler, OK 74834" } });
    expect((await call("POST", "/public/website/instant/locate", null, { company: ID.company, address: "99999 Nowhere Rd" })).body).toEqual({ found: null, served: false });
  });

  it("the office can try an address against the area on Settings → Website", async () => {
    expect((await call("POST", "/website/instant/check-address", "office", { address: "1602 Zqinstant Dr Chandler" })).body.served).toBe(false);
    expect((await call("POST", "/website/instant/check-address", "office", { address: "1601 Zqinstant Dr Norman" })).body).toMatchObject({ served: true, found: { zip: "73069" } });
    expect((await call("POST", "/website/instant/check-address", "crew", { address: "1601 Zqinstant Dr Norman" })).status).toBe(403);
  });
});

describe("the aerial photo", () => {
  it("is passed through a tile at a time for the service area, and kept for the next visitor", async () => {
    resetInstantPhotos();
    const fetched: string[] = [];
    vi.spyOn(globalThis, "fetch").mockImplementation(async (url) => {
      fetched.push(String(url));
      return new Response(new Uint8Array([0xff, 0xd8, 0xff, 0xe0]), { status: 200, headers: { "content-type": "image/jpeg" } });
    });
    const { x, y } = tileAt(35.22, -97.48, 18);
    const r = await call("GET", `/public/website/instant/photo/18/${x}/${y}?company=${ID.company}`, null);
    expect(r.status).toBe(200);
    expect(r.headers["content-type"]).toBe("image/jpeg");
    expect(r.headers["cache-control"]).toMatch(/max-age=86400/);
    expect([...r.raw]).toEqual([0xff, 0xd8, 0xff, 0xe0]);
    const asked = new URL(fetched[0]);
    expect(asked.origin + asked.pathname).toBe("https://okmaps.org/geoserver/ogi/wms");
    expect(asked.searchParams.get("layers")).toBe("ogi:Aerial2025_Composite");
    expect(asked.searchParams.get("bbox")).toBe(tileBounds(18, x, y).meters.join(","));
    expect(asked.searchParams.get("width")).toBe("256");
    // The same tile again comes from what was kept.
    expect((await call("GET", `/public/website/instant/photo/18/${x}/${y}.jpg?company=${ID.company}`, null)).status).toBe(200);
    expect(fetched).toHaveLength(1);
  });

  it("refuses tiles outside the service area and zoomed too far out", async () => {
    const far = tileAt(35.6, -97.0, 18);
    expect((await call("GET", `/public/website/instant/photo/18/${far.x}/${far.y}?company=${ID.company}`, null)).status).toBe(404);
    const near = tileAt(35.22, -97.48, 12);
    expect((await call("GET", `/public/website/instant/photo/12/${near.x}/${near.y}?company=${ID.company}`, null)).status).toBe(400);
  });

  it("says so when the photo server doesn't answer", async () => {
    resetInstantPhotos();
    vi.spyOn(globalThis, "fetch").mockImplementation(async () => new Response("down", { status: 503, headers: { "content-type": "text/plain" } }));
    const { x, y } = tileAt(35.21, -97.49, 19);
    expect((await call("GET", `/public/website/instant/photo/19/${x}/${y}?company=${ID.company}`, null)).status).toBe(502);
    vi.restoreAllMocks();
  });
});

describe("switching it off", () => {
  it("an inactive template takes it back to the request form, and its public pieces close", async () => {
    await db.update(estimateTemplates).set({ active: false }).where(eq(estimateTemplates.id, ID.template));
    expect((await call("GET", "/website/instant", "office")).body.missing).toEqual(["template"]);
    expect(await info()).toMatchObject({ ask: "form", instant: null });
    expect((await call("POST", "/public/website/instant/locate", null, { company: ID.company, address: "1601 Zqinstant Dr" })).status).toBe(404);
    await db.update(estimateTemplates).set({ active: true }).where(eq(estimateTemplates.id, ID.template));
    expect((await info()).ask).toBe("instant");
  });

  it("back to the request form closes them too", async () => {
    expect((await settings({ ask: "form" })).body.ask).toBe("form");
    expect((await info()).ask).toBe("form");
    expect((await call("GET", `/public/website/instant/suggest?company=${ID.company}&q=1601`, null)).status).toBe(404);
  });
});
