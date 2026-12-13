import { and, eq } from "drizzle-orm";
import { mapCodeFinder, outlineBox, websiteSettings, type InstantMissing, type WebsiteSettings } from "@crewdesk/shared";
import { db } from "../db";
import { companies, estimateTemplates } from "../db/schema";
import { searchAddresses } from "./addresses";
import { findStreetAddress } from "./geocode";
import { imageryFor } from "./imagery";
import { listMapCodes } from "./mapCodes";

/**
 * The website's instant estimate: a visitor finds their address, shades their lawn on the aerial photo and sees
 * prices for the estimate template the office chose. This part answers whether it can be switched on, whether an
 * address is in the service area (inside one of the company's Map Code outlines), address suggestions, and the
 * aerial photo itself, passed through Crewdesk and only for the service area.
 */

/** The website's instant estimate page is built. Until then the site keeps the request form, whatever is chosen. */
let pageReady = false;
/** Test hook: the page as if built. */
export function setInstantPageReady(on: boolean) { pageReady = on; }

type Company = typeof companies.$inferSelect;

/** What the instant estimate still needs before visitors can use it (nothing: it can be switched on). */
export async function instantReadiness(c: Pick<Company, "id" | "websiteSettings">) {
  const s = websiteSettings(c.websiteSettings);
  const missing: InstantMissing[] = [];
  if (!pageReady) missing.push("page");
  if (!s.enabled) missing.push("enabled");
  const template = s.instantTemplateId
    ? (await db.select({ id: estimateTemplates.id, name: estimateTemplates.name, active: estimateTemplates.active }).from(estimateTemplates)
        .where(and(eq(estimateTemplates.id, s.instantTemplateId), eq(estimateTemplates.companyId, c.id))))[0] ?? null
    : null;
  if (!template?.active) missing.push("template");
  const area = await serviceArea(c.id);
  if (!area.outlines) missing.push("outlines");
  return { ready: !missing.length, missing, outlines: area.outlines, template: template ? { id: template.id, name: template.name, active: template.active } : null };
}

/** The instant estimate is what visitors get: chosen, and everything it needs is there. */
export async function instantOn(c: Pick<Company, "id" | "websiteSettings">, s: WebsiteSettings = websiteSettings(c.websiteSettings)) {
  return s.ask === "instant" && (await instantReadiness(c)).ready;
}

/** A little beyond the outlines, so a lawn at the edge of the area still has photo all round it (degrees). */
const AREA_MARGIN = 0.01;

/** The company's service area: its Map Code outlines, and the box round them all. */
export async function serviceArea(companyId: string) {
  const codes = (await listMapCodes(companyId)).filter((c) => outlineBox(c.outline));
  const find = mapCodeFinder(codes);
  let box: [number, number, number, number] | null = null;
  for (const c of codes) {
    const [s, w, n, e] = outlineBox(c.outline)!;
    box = box ? [Math.min(box[0], s), Math.min(box[1], w), Math.max(box[2], n), Math.max(box[3], e)] : [s, w, n, e];
  }
  return {
    outlines: codes.length,
    /** Inside one of the outlines. */
    serves: (lat: number, lng: number) => !!find(lat, lng),
    /** The box round every outline (south, west, north, east), widened a little. */
    box: box ? ([box[0] - AREA_MARGIN, box[1] - AREA_MARGIN, box[2] + AREA_MARGIN, box[3] + AREA_MARGIN] as [number, number, number, number]) : null,
  };
}

export interface FoundAddress { label: string; lat: number; lng: number; street: string; city: string | null; zip: string | null }

/** "1601 Zqdeskin Dr, Norman, OK 73069" → its parts, for an address found by the Census geocoder. */
function partsOf(label: string): Pick<FoundAddress, "street" | "city" | "zip"> {
  const bits = label.split(",").map((b) => b.trim()).filter(Boolean);
  const zip = label.match(/\b(\d{5})(?:-\d{4})?\s*$/)?.[1] ?? null;
  return { street: bits[0] ?? label, city: bits.length > 2 ? bits[1] : null, zip };
}

/** Finds a typed (or picked) address: Oklahoma's 911 list first, then the Census geocoder. */
export async function findAddress(typed: string, near?: { lat: number; lng: number }): Promise<FoundAddress | null> {
  const [m] = await searchAddresses(typed, near, 1, { strict: true }).catch(() => []);
  if (m) return { label: m.label, lat: m.lat, lng: m.lng, street: m.street ?? partsOf(m.label).street, city: m.city ?? null, zip: m.zip ?? null };
  const g = await findStreetAddress(typed);
  return g ? { label: g.label, lat: g.lat, lng: g.lng, ...partsOf(g.label) } : null;
}

/** Where to look first for suggestions: the middle of the service area. */
function middle(box: [number, number, number, number] | null) {
  return box ? { lat: (box[0] + box[2]) / 2, lng: (box[1] + box[3]) / 2 } : undefined;
}

/** Address suggestions while a visitor types (Oklahoma's 911 list), nearest the service area first. */
export async function suggestAddresses(companyId: string, typed: string) {
  const q = typed.trim().slice(0, 200);
  if (q.length < 3 || /^https?:/i.test(q)) return [];
  const area = await serviceArea(companyId);
  const found = await searchAddresses(q, middle(area.box), 6).catch(() => []);
  return found.map((m) => ({ label: m.label, street: m.street ?? m.label, city: m.city ?? null, zip: m.zip ?? null }));
}

/** An address and whether it's in the service area. Nothing about who lives there or what Crewdesk knows of it. */
export async function locateAddress(companyId: string, typed: string) {
  const area = await serviceArea(companyId);
  const found = await findAddress(typed, middle(area.box));
  if (!found) return { found: null, served: false };
  return { found, served: area.serves(found.lat, found.lng) };
}

/* ───────────── The aerial photo, passed through for the service area only ───────────── */

/** Zoom levels the photo is served at: close enough to shade a lawn, never a whole county in one image. */
export const PHOTO_MIN_ZOOM = 15;
export const PHOTO_MAX_ZOOM = 21;
const EARTH = 20037508.342789244;

/** A map tile's edges: in web-mercator meters (for the photo server) and in degrees (for the area check). */
export function tileBounds(z: number, x: number, y: number) {
  const n = 2 ** z, size = (2 * EARTH) / n;
  const minX = -EARTH + x * size, maxY = EARTH - y * size;
  const lat = (row: number) => (Math.atan(Math.sinh(Math.PI * (1 - (2 * row) / n))) * 180) / Math.PI;
  return {
    meters: [minX, maxY - size, minX + size, maxY] as const,
    south: lat(y + 1), north: lat(y), west: (x / n) * 360 - 180, east: ((x + 1) / n) * 360 - 180,
  };
}

/** The photo the instant estimate shows: the newest Oklahoma leaf-off year, re-read every half hour. */
const sourceCache = new Map<string, { at: number; source: { url: string; layers: string; attribution: string } | null }>();
export async function instantPhotoSource(companyId: string) {
  const kept = sourceCache.get(companyId);
  if (kept && Date.now() - kept.at < 30 * 60_000) return kept.source;
  const { sources } = await imageryFor(companyId);
  const s = sources.find((x) => x.origin === "okmaps" && x.kind === "wms" && x.leafOff && x.layers);
  const source = s ? { url: s.url, layers: s.layers!, attribution: s.attribution ?? "" } : null;
  sourceCache.set(companyId, { at: Date.now(), source });
  return source;
}

/** Recently sent photo tiles, so a visitor panning back and forth doesn't fetch them again. */
const tiles = new Map<string, { type: string; body: Buffer }>();
const KEEP_TILES = 600;

/** Test hook. */
export function resetInstantPhotos() { tiles.clear(); sourceCache.clear(); }

/**
 * One 256-pixel photo tile for the instant estimate's map, or why not: outside the zoom levels, outside the
 * service area (with a margin), or the photo server didn't answer.
 */
export async function instantPhotoTile(companyId: string, z: number, x: number, y: number): Promise<{ type: string; body: Buffer } | { error: 400 | 404 | 502 }> {
  if (![z, x, y].every(Number.isInteger) || z < PHOTO_MIN_ZOOM || z > PHOTO_MAX_ZOOM || x < 0 || y < 0 || x >= 2 ** z || y >= 2 ** z) return { error: 400 };
  const area = await serviceArea(companyId);
  const b = tileBounds(z, x, y);
  // Only photo of the area served: Crewdesk isn't a free photo service for the rest of the state.
  if (!area.box || b.north < area.box[0] || b.south > area.box[2] || b.east < area.box[1] || b.west > area.box[3]) return { error: 404 };
  const source = await instantPhotoSource(companyId);
  if (!source) return { error: 502 };
  const key = `${source.layers}/${z}/${x}/${y}`;
  const kept = tiles.get(key);
  if (kept) return kept;
  const url = new URL(source.url);
  for (const [k, v] of Object.entries({
    service: "WMS", version: "1.1.1", request: "GetMap", layers: source.layers, styles: "", srs: "EPSG:3857",
    bbox: b.meters.join(","), width: "256", height: "256", format: "image/jpeg",
  })) url.searchParams.set(k, v);
  const res = await fetch(url, { headers: { "User-Agent": "Crewdesk/1.0 (self-hosted HR and fleet software)" }, signal: AbortSignal.timeout(20_000) }).catch(() => null);
  const type = res?.headers.get("content-type") ?? "";
  if (!res?.ok || !type.startsWith("image/")) return { error: 502 };
  const tile = { type, body: Buffer.from(await res.arrayBuffer()) };
  tiles.set(key, tile);
  if (tiles.size > KEEP_TILES) tiles.delete(tiles.keys().next().value!);
  return tile;
}
