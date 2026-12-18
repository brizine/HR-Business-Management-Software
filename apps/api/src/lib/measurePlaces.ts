import { eq } from "drizzle-orm";
import { db } from "../db";
import { companies } from "../db/schema";
import { searchAddresses, searchStreets } from "./addresses";
import { geocode } from "./geocode";
import { suggestAddresses, type AddressSuggestion } from "./suggest";

/**
 * The shop location address suggestions are measured from: what an admin set, else the business address
 * (Company settings) looked up once and remembered.
 */
export async function shopFor(companyId: string) {
  const [c] = await db.select({ s: companies.measureImagery, address: companies.address }).from(companies).where(eq(companies.id, companyId));
  const settings = c?.s ?? {};
  if (settings.shop) return settings.shop;
  if (!c?.address || settings.shop === null) return null;
  const found = await geocode(c.address).catch(() => null);
  const shop = found ? { lat: found.lat, lng: found.lng, label: c.address, source: "company" as const } : null;
  // Remember it (null = tried and couldn't find it, so don't look it up on every keystroke).
  await db.update(companies).set({ measureImagery: { ...settings, shop } }).where(eq(companies.id, companyId));
  return shop;
}

/**
 * Address suggestions while typing (the Measure page, and measuring in the app), nearest the shop first, else
 * nearest the middle of the map (`lat`/`lng`, NaN when not known).
 */
export async function placeSuggestions(companyId: string, query: string, lat: number, lng: number): Promise<AddressSuggestion[]> {
  const q = query.trim().slice(0, 200);
  if (q.length < 3 || /^https?:/i.test(q) || /^-?\d+(\.\d+)?\s*,\s*-?\d+(\.\d+)?$/.test(q)) return [];
  // Nearest the shop first (else nearest the middle of the map).
  const shop = await shopFor(companyId);
  const near = shop ?? (Number.isFinite(lat) && Number.isFinite(lng) ? { lat, lng } : { lat: 35.22, lng: -97.44 });
  // Oklahoma's 911 addresses first (complete, including new streets): house numbers, or streets when only a name
  // is typed; then OpenStreetMap's (towns and places, and anything the 911 list doesn't have).
  const [ok911, streets, osm] = await Promise.all([
    searchAddresses(q, near, 6).catch(() => []), searchStreets(q, near, 5).catch(() => []), suggestAddresses(q, near),
  ]);
  const out: AddressSuggestion[] = [
    ...ok911.map((m) => ({ label: m.label, lat: m.lat, lng: m.lng, kind: "address" as const, lookUp: false })),
    ...streets.map((m) => ({ label: m.label, lat: m.lat, lng: m.lng, kind: "street" as const, lookUp: false, detail: `${m.addresses} address${m.addresses === 1 ? "" : "es"}` })),
  ];
  const norm = (l: string) => l.toLowerCase().replace(/\b(street|st|drive|dr|avenue|ave|road|rd)\b/g, "").replace(/[^a-z0-9]/g, "");
  const seen = new Set(out.map((s) => norm(s.label)));
  // A street-only guess from OpenStreetMap isn't needed once 911 has the real address.
  // With 911 matches, OpenStreetMap only adds towns and named places (its street guesses are less complete).
  for (const s of osm) {
    if (seen.has(norm(s.label)) || (out.length && s.kind !== "place")) continue;
    out.push(s);
    seen.add(norm(s.label));
  }
  return out.slice(0, 7);
}
