/**
 * The lawn picture for the phone app as plain images: the aerial photo of the area as a link to the photo's own map
 * server, and the measured outlines as a see-through PNG of exactly the same area and size, drawn here.
 */
import { inflateSync } from "node:zlib";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { FastifyInstance } from "fastify";
import { eq } from "drizzle-orm";
import { buildApp } from "../src/app";
import { db, pool } from "../src/db";
import { measurements, properties } from "../src/db/schema";
import { resetImageryCache } from "../src/lib/imagery";
import { LAWN_IMAGE_LONG_SIDE, lawnFrame, lawnOverlayPng } from "../src/lib/lawnImage";

let app: FastifyInstance;
const suffix = Date.now();
const email = (n: string) => `${n}-${suffix}@lawnimg.test`;
const T: Record<string, string> = {};
const ID: Record<string, string> = {};

/** A PNG's size and its RGBA pixels (as written here: 8-bit RGBA, no filtering). */
function readPng(buf: Buffer) {
  expect(buf.subarray(0, 8)).toEqual(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]));
  let at = 8, w = 0, h = 0;
  const idat: Buffer[] = [];
  while (at < buf.length) {
    const len = buf.readUInt32BE(at), type = buf.toString("ascii", at + 4, at + 8), data = buf.subarray(at + 8, at + 8 + len);
    if (type === "IHDR") { w = data.readUInt32BE(0); h = data.readUInt32BE(4); expect([data[8], data[9]]).toEqual([8, 6]); }
    if (type === "IDAT") idat.push(data);
    at += 12 + len;
  }
  const raw = inflateSync(Buffer.concat(idat));
  const px = (x: number, y: number) => { const o = y * (w * 4 + 1) + 1 + x * 4; return [raw[o], raw[o + 1], raw[o + 2], raw[o + 3]]; };
  return { w, h, px };
}

// A made-up yard: a front lawn below, a back lawn above with a bed left out of it, and a measured fence line.
const lat = 35.2226, lng = -97.4395, d = 0.00012;
const sq = (cy: number, cx: number, hh: number, ww: number) => [[cy - hh, cx - ww], [cy - hh, cx + ww], [cy + hh, cx + ww], [cy + hh, cx - ww]] as [number, number][];
const SHAPES = [
  { id: "a", kind: "turf" as const, zone: "front" as const, points: sq(lat - 2 * d, lng, d * 0.8, d * 2.2) },
  { id: "b", kind: "turf" as const, zone: "back" as const, points: sq(lat + 1.6 * d, lng, d * 1.2, d * 2.4) },
  { id: "c", kind: "cut" as const, points: sq(lat + 1.6 * d, lng + d, d * 0.4, d * 0.6) },
  { id: "d", kind: "line" as const, points: [[lat + 3 * d, lng - 2.4 * d], [lat + 3 * d, lng + 2.4 * d]] as [number, number][] },
];

async function call(method: string, url: string, who: string) {
  const res = await app.inject({ method: method as never, url, headers: { authorization: `Bearer ${T[who]}` } });
  return res;
}

beforeAll(async () => {
  // OKMaps isn't reached from tests: its usual leaf-off layer stands in.
  resetImageryCache({ at: Date.now(), found: { leafOff: [{ year: 2025, layer: "ogi:Aerial2025_Composite" }], naip: [] }, error: null } as never);
  app = await buildApp({ logger: false });
  const signup = async (co: string, who: string) => {
    const r = (await app.inject({ method: "POST", url: "/auth/signup", payload: { companyName: co, firstName: "Lee", lastName: "Owner", email: email(who), password: "password123" } })).json();
    await app.inject({ method: "PUT", url: "/auth/policy", payload: { twoFactorRequiredFor: "none" }, headers: { authorization: `Bearer ${r.token}` } });
    return r;
  };
  const a = await signup("Lawn Pics Co", "owner");
  T.owner = a.token; ID.company = a.company.id;
  T.other = (await signup("Other Co", "other")).token;
  const c = (await app.inject({ method: "POST", url: "/customers", payload: { firstName: "Mo", lastName: "Measured", email: email("mo"), property: { street: "9 Elm St", city: "Norman", state: "OK", zip: "73069" } }, headers: { authorization: `Bearer ${T.owner}` } })).json();
  ID.prop = c.propertyId;
  const c2 = (await app.inject({ method: "POST", url: "/customers", payload: { firstName: "No", lastName: "Measure", email: email("no"), property: { street: "10 Elm St", city: "Norman", state: "OK", zip: "73069" } }, headers: { authorization: `Bearer ${T.owner}` } })).json();
  ID.bare = c2.propertyId;
  const [m] = await db.insert(measurements).values({ companyId: ID.company, name: "Mo Measured", lat, lng, zoom: 20, imagery: "Oklahoma 2025 leaf-off (Feb–Mar 2025 · 6-inch · Oklahoma only)", shapes: SHAPES, netSqFt: 5000 }).returning();
  await db.update(properties).set({ measurementId: m.id, frontSqFt: 1800, backSqFt: 3200, lawnSqFt: 5000 }).where(eq(properties.id, ID.prop));
});

afterAll(async () => {
  resetImageryCache();
  await app.close();
  await pool.end();
});

describe("the lawn picture as images", () => {
  it("frames the outlines with room around them, 1024 pixels on the long side, never thinner than 3:4", () => {
    const f = lawnFrame({ lat, lng, shapes: SHAPES });
    expect(Math.max(f.width, f.height)).toBe(LAWN_IMAGE_LONG_SIDE);
    expect(Math.min(f.width, f.height) / Math.max(f.width, f.height)).toBeGreaterThanOrEqual(0.75 - 0.002);
    // A lone pin (nothing drawn): a small square around it.
    const pin = lawnFrame({ lat, lng, shapes: [] });
    expect([pin.width, pin.height]).toEqual([1024, 1024]);
    expect(pin.maxX - pin.minX).toBeGreaterThan(40);
  });

  it("draws the areas lightly in their colors, the edges solid, and leaves the rest clear", () => {
    const f = lawnFrame({ lat, lng, shapes: SHAPES });
    const { w, h, px } = readPng(lawnOverlayPng(SHAPES, f));
    expect([w, h]).toEqual([f.width, f.height]);
    expect(px(2, 2)[3]).toBe(0); // a corner, outside every outline
    // The middle of the front lawn (lower part of the picture): blue at a quarter strength.
    const front = px(Math.round(w / 2), Math.round(h * 0.78));
    expect(front.slice(0, 3)).toEqual([0x2f, 0x81, 0xf7]);
    expect(front[3]).toBeGreaterThan(55); expect(front[3]).toBeLessThan(75);
    // The bed left out of the back lawn: red over the purple, stronger than either alone.
    const bed = px(Math.round(w * 0.64), Math.round(h * 0.3));
    expect(bed[0]).toBeGreaterThan(bed[2]);
    expect(bed[3]).toBeGreaterThan(front[3]);
  });

  it("gives the app the photo link, the overlay, the sizes and the color key; the overlay is the same size", async () => {
    const r = await call("GET", `/lawn-picture/${ID.prop}/image`, "owner");
    expect(r.statusCode, r.body).toBe(200);
    const j = r.json();
    expect(j).toMatchObject({ address: expect.stringContaining("9 Elm St"), sizes: { front: 1800, back: 3200, total: 5000 }, photo: expect.stringMatching(/2025/) });
    expect(j.key.map((k: any) => k.label)).toEqual(["Front lawn", "Back lawn", "Left out (beds, the house, a pool)", "A measured line"]);
    const base = new URL(j.base);
    expect(base.origin + base.pathname).toBe("https://okmaps.org/geoserver/ogi/wms");
    expect(Object.fromEntries(base.searchParams)).toMatchObject({ REQUEST: "GetMap", LAYERS: "ogi:Aerial2025_Composite", SRS: "EPSG:3857", WIDTH: String(j.width), HEIGHT: String(j.height) });
    expect(base.searchParams.get("BBOX")!.split(",")).toHaveLength(4);
    // The outlines come from a plain signed link (no sign-in header needed).
    expect(j.overlay).toMatch(/^\/public\/lawn\/overlay\.png\?t=/);
    const o = await app.inject({ method: "GET", url: j.overlay });
    expect(o.statusCode).toBe(200);
    expect(o.headers["content-type"]).toBe("image/png");
    expect(o.headers["cache-control"]).toMatch(/max-age/);
    const png = readPng(o.rawPayload);
    expect([png.w, png.h]).toEqual([j.width, j.height]);
  });

  it("says so for a property with no measurement, and another company can't see it", async () => {
    const none = await call("GET", `/lawn-picture/${ID.bare}/image`, "owner");
    expect(none.statusCode).toBe(404);
    expect(none.json().error).toMatch(/no lawn picture yet/);
    expect((await call("GET", `/lawn-picture/${ID.prop}/image`, "other")).statusCode).toBe(404);
    expect((await app.inject({ method: "GET", url: `/lawn-picture/${ID.prop}/image` })).statusCode).toBe(401);
    // The outlines' link works only as given: altered, or a sign-in token in its place, it's refused.
    const { overlay } = (await call("GET", `/lawn-picture/${ID.prop}/image`, "owner")).json();
    expect((await app.inject({ method: "GET", url: overlay.replace(/t=(.)/, (_m: string, c: string) => `t=${c === "A" ? "B" : "A"}`) })).statusCode).toBe(404);
    expect((await app.inject({ method: "GET", url: `/public/lawn/overlay.png?t=${T.owner}` })).statusCode).toBe(404);
    // Nor can the link be used to sign in.
    const t = new URL(overlay, "http://x").searchParams.get("t")!;
    expect((await app.inject({ method: "GET", url: `/lawn-picture/${ID.prop}/image`, headers: { authorization: `Bearer ${t}` } })).statusCode).toBe(401);
  });
});
