import { createHash } from "node:crypto";
import { and, eq, sql } from "drizzle-orm";
import { TRAFFIC_PROVIDER_NAMES, type DispatchSettings, type Pt, type TrafficProvider } from "@crewdesk/shared";
import { db } from "../db";
import { companies, trafficUsage } from "../db/schema";
import { decrypt, encrypt } from "./crypto";
import { addDaysYmd, localParts } from "./tz";

/**
 * Drive times that follow the hour of the day ("Real roads with traffic" under Drive times).
 *
 * The road server still measures the route (the line, the miles, the turns). Then the company's own traffic
 * service (HERE or TomTom, with the company's own key) is asked how long each drive takes at the hour the crew
 * makes it: the route's date, when the truck leaves, and how long each stop takes, so a 4:45 pm drive home is
 * timed as a 4:45 pm drive. Only map coordinates and times are sent, never names or addresses.
 *
 * Anything that goes wrong (no key, the service down, an answer that doesn't match the stops, the month's
 * limit reached) gives null, and the route keeps the road server's times.
 */

const TIMEOUT = 9000;
const KEY_PURPOSE = "traffic-key-v1";

/** One drive on a route, as it is planned from the road server's times. */
export type Drive = {
  from: Pt; to: Pt;
  /** Minutes from midnight of the route's day when this drive begins (past 1440: the next day). */
  depart: number;
  /** What the road server said this drive takes. */
  seconds: number;
};
/** A drive timed for its hour: seconds with traffic, seconds on clear roads (when the service says), and its length. */
export type Timed = { seconds: number; free: number | null; meters: number | null };

class TrafficError extends Error {}

/* ───────────── The key ───────────── */

export const sealTrafficKey = (key: string) => encrypt(key, KEY_PURPOSE);

async function trafficKey(companyId: string): Promise<string | null> {
  const [co] = await db.select({ k: companies.trafficKey }).from(companies).where(eq(companies.id, companyId));
  if (!co?.k) return null;
  try { return decrypt(co.k, KEY_PURPOSE); } catch { return null; }
}

export async function hasTrafficKey(companyId: string) {
  const [co] = await db.select({ k: companies.trafficKey }).from(companies).where(eq(companies.id, companyId));
  return !!co?.k;
}

/* ───────────── The month's count ───────────── */

const monthNow = () => new Date().toISOString().slice(0, 7);

/** How many times the company has asked its traffic service this month. */
export async function trafficUsed(companyId: string): Promise<number> {
  const [u] = await db.select({ n: trafficUsage.lookups }).from(trafficUsage).where(and(eq(trafficUsage.companyId, companyId), eq(trafficUsage.month, monthNow())));
  return u?.n ?? 0;
}

async function count(companyId: string, n: number) {
  if (n <= 0) return;
  await db.insert(trafficUsage).values({ companyId, month: monthNow(), lookups: n })
    .onConflictDoUpdate({ target: [trafficUsage.companyId, trafficUsage.month], set: { lookups: sql`${trafficUsage.lookups} + ${n}`, updatedAt: new Date() } });
}

/* ───────────── Asking ───────────── */

const at = (p: Pt) => `${p.lat.toFixed(6)},${p.lng.toFixed(6)}`;
const two = (n: number) => String(n).padStart(2, "0");

/** "2026-12-07T16:45:00" for minutes from midnight of `date`. No zone: both services read it as local time where the drive starts. */
export function localTime(date: string, minutes: number): string {
  const whole = Math.max(0, Math.round(minutes));
  const m = whole % 1440;
  return `${addDaysYmd(date, Math.floor(whole / 1440))}T${two(Math.floor(m / 60))}:${two(m % 60)}:00`;
}

/** What a service said went wrong, in its own words, cut short. */
function said(body: unknown): string {
  const b = (body ?? {}) as Record<string, any>;
  const text = [b.title, b.cause, b.error_description, b.error?.description, b.detailedError?.message, b.errorText, typeof b.error === "string" ? b.error : null, b.notices?.[0]?.title].filter((x) => typeof x === "string" && x.trim());
  return [...new Set(text.map((t: string) => t.trim().replace(/[.\s]+$/, "")))].filter(Boolean).join(". ").slice(0, 300);
}

async function ask(name: string, url: string, tally: { n: number }): Promise<any> {
  let res: Response;
  try {
    res = await fetch(url, { headers: { Accept: "application/json" }, signal: AbortSignal.timeout(TIMEOUT) });
  } catch {
    throw new TrafficError(`${name} didn't answer. Check that the server can reach it, then try again.`);
  }
  const body = await res.json().catch(() => null);
  if (!res.ok) {
    const why = said(body);
    if (res.status === 401 || res.status === 403) throw new TrafficError(`${name} didn't accept the key${why ? ` (“${why}”)` : ""}. Check that the whole key was copied, and that routing is switched on for it.`);
    if (res.status === 429) throw new TrafficError(`${name} says too many requests were made${why ? ` (“${why}”)` : ""}. Your plan's allowance may be used up.`);
    throw new TrafficError(`${name} answered ${res.status}${why ? `: “${why}”` : ""}.`);
  }
  tally.n += 1;
  return body;
}

const hereUrl = () => (process.env.HERE_ROUTING_URL || "https://router.hereapi.com").replace(/\/+$/, "");
const tomtomUrl = () => (process.env.TOMTOM_ROUTING_URL || "https://api.tomtom.com").replace(/\/+$/, "");

/**
 * HERE Routing v8: the whole route in one request. Each stop is a `via` with how long the crew stays there
 * (`stopDuration`), so HERE itself works out the hour of every later drive. The answer has one section per drive
 * (more when a drive takes a ferry); `travelSummary` is the driving alone, without the waiting.
 */
async function here(key: string, date: string, drives: Drive[], tally: { n: number }): Promise<Timed[]> {
  const last = drives[drives.length - 1];
  const vias = drives.slice(0, -1).map((d, i) => {
    const wait = Math.round((drives[i + 1].depart - d.depart) * 60 - d.seconds);
    return `&via=${at(d.to)}!stopDuration=${Math.min(49999, Math.max(0, wait))}`;
  }).join("");
  const body = await ask("HERE", `${hereUrl()}/v8/routes?transportMode=car&origin=${at(drives[0].from)}&destination=${at(last.to)}${vias}&departureTime=${localTime(date, drives[0].depart)}&return=summary,travelSummary&apiKey=${encodeURIComponent(key)}`, tally);
  const sections = body?.routes?.[0]?.sections as { arrival?: { place?: { waypoint?: number } }; travelSummary?: { duration?: number; baseDuration?: number; length?: number } }[] | undefined;
  if (!sections?.length) throw new TrafficError(`HERE found no route${said(body) ? ` (“${said(body)}”)` : ""}.`);
  const timed = sections.map((s) => {
    const t = s.travelSummary;
    if (!t || typeof t.duration !== "number") throw new TrafficError("HERE's answer had no drive times in it.");
    return { seconds: t.duration, free: typeof t.baseDuration === "number" ? t.baseDuration : t.duration, meters: typeof t.length === "number" ? t.length : 0, stop: typeof s.arrival?.place?.waypoint === "number" };
  });
  // A drive ends at a stop (a place HERE marks with the via's number) or at the end of the route.
  const legs: Timed[] = [];
  let cur = { seconds: 0, free: 0, meters: 0 };
  timed.forEach((t, i) => {
    cur = { seconds: cur.seconds + t.seconds, free: cur.free + t.free, meters: cur.meters + t.meters };
    if (t.stop || i === timed.length - 1) { legs.push(cur); cur = { seconds: 0, free: 0, meters: 0 }; }
  });
  if (legs.length === drives.length) return legs;
  if (timed.length === drives.length) return timed.map(({ seconds, free, meters }) => ({ seconds, free, meters }));
  throw new TrafficError("HERE's answer didn't match the stops.");
}

/**
 * TomTom Calculate Route: it takes no waiting time at a stop, so each drive is asked on its own with the time it
 * begins (two at a time). A time already past is asked as the same weekday and time next week: its usual traffic.
 */
async function tomtom(key: string, date: string, drives: Drive[], tally: { n: number }, now: string): Promise<Timed[]> {
  const out: Timed[] = new Array(drives.length);
  let next = 0;
  const one = async (d: Drive): Promise<Timed> => {
    let when = localTime(date, d.depart);
    while (when <= now) when = `${addDaysYmd(when.slice(0, 10), 7)}${when.slice(10)}`;
    const body = await ask("TomTom", `${tomtomUrl()}/routing/1/calculateRoute/${at(d.from)}:${at(d.to)}/json?departAt=${when}&traffic=true&computeTravelTimeFor=all&routeType=fastest&travelMode=car&key=${encodeURIComponent(key)}`, tally);
    const s = body?.routes?.[0]?.summary as { travelTimeInSeconds?: number; noTrafficTravelTimeInSeconds?: number; lengthInMeters?: number } | undefined;
    if (!s || typeof s.travelTimeInSeconds !== "number") throw new TrafficError(`TomTom found no route${said(body) ? ` (“${said(body)}”)` : ""}.`);
    return { seconds: s.travelTimeInSeconds, free: typeof s.noTrafficTravelTimeInSeconds === "number" ? s.noTrafficTravelTimeInSeconds : null, meters: typeof s.lengthInMeters === "number" ? s.lengthInMeters : null };
  };
  const worker = async () => { while (next < drives.length) { const i = next++; out[i] = await one(drives[i]); } };
  await Promise.all([worker(), worker()]);
  return out;
}

/** "2026-12-03T14:05:00" now, in a time zone (to tell a time already past). */
function nowIn(tz: string): string {
  const p = localParts(new Date(Date.now() + 5 * 60_000), tz);
  return `${p.date}T${two(Math.floor(p.minutes / 60))}:${two(p.minutes % 60)}:00`;
}

async function lookup(provider: TrafficProvider, key: string, date: string, drives: Drive[], tz: string, tally: { n: number }): Promise<Timed[]> {
  try {
    const legs = provider === "here" ? await here(key, date, drives, tally) : await tomtom(key, date, drives, tally, nowIn(tz));
    if (legs.length !== drives.length || legs.some((l) => !Number.isFinite(l.seconds) || l.seconds < 0 || l.seconds > 43_200)) throw new TrafficError(`${TRAFFIC_PROVIDER_NAMES[provider]}'s answer didn't make sense for these stops.`);
    return legs.map((l) => ({ seconds: Math.round(l.seconds), free: l.free == null ? null : Math.round(l.free), meters: l.meters == null ? null : Math.round(l.meters) }));
  } catch (e) {
    // The key is part of the address asked: it must never come back in a message.
    const text = e instanceof TrafficError ? e.message : "The traffic service's answer couldn't be read.";
    throw new TrafficError(text.split(key).join("•••"));
  }
}

/* ───────────── Answers kept for a while ───────────── */

// The same route asked again (a preview, then its save; a board redrawn) costs nothing: a far day's usual traffic
// holds for hours, a near day's for a few minutes.
const kept = new Map<string, { until: number; legs: Timed[] }>();
const KEEP_MAX = 500;
export function clearTrafficCache() { kept.clear(); }

function cacheKey(companyId: string, provider: TrafficProvider, date: string, drives: Drive[]) {
  const h = createHash("sha256");
  h.update(JSON.stringify([companyId, provider, date, drives.map((d) => [at(d.from), at(d.to), Math.round(d.depart), Math.round(d.seconds / 30)])]));
  return h.digest("hex");
}

/** Each drive timed for its hour, or null when it can't be had (so the route keeps the road server's times). */
export async function trafficTimes(companyId: string, settings: Pick<DispatchSettings, "routing" | "traffic">, o: { date: string; drives: Drive[]; tz: string }): Promise<Timed[] | null> {
  if (settings.routing !== "traffic" || !o.drives.length) return null;
  const { provider, cap } = settings.traffic;
  const id = cacheKey(companyId, provider, o.date, o.drives);
  const had = kept.get(id);
  if (had && had.until > Date.now()) return had.legs;
  const key = await trafficKey(companyId);
  if (!key) return null;
  const needs = provider === "here" ? 1 : o.drives.length;
  if ((await trafficUsed(companyId)) + needs > cap) return null;
  const tally = { n: 0 };
  try {
    const legs = await lookup(provider, key, o.date, o.drives, o.tz, tally);
    const soon = o.date <= addDaysYmd(new Date().toISOString().slice(0, 10), 1);
    if (kept.size >= KEEP_MAX) kept.delete(kept.keys().next().value!);
    kept.set(id, { until: Date.now() + (soon ? 20 : 360) * 60_000, legs });
    return legs;
  } catch {
    return null;
  } finally {
    await count(companyId, tally.n).catch(() => undefined);
  }
}

/* ───────────── Trying a key ───────────── */

// Two public places a short drive apart (Oklahoma's State Capitol and Will Rogers World Airport): nothing of the
// company's is sent to try a key.
const TEST_FROM: Pt = { lat: 35.4922, lng: -97.5033 };
const TEST_TO: Pt = { lat: 35.3931, lng: -97.6007 };

/**
 * Makes one small request with a key (the one typed, or the one saved) and says what came back.
 * `saved` is the service the saved key belongs to: one service's key is never tried on the other.
 */
export async function testTraffic(companyId: string, o: { provider: TrafficProvider; key?: string; saved: TrafficProvider }): Promise<{ ok: boolean; message: string }> {
  const name = TRAFFIC_PROVIDER_NAMES[o.provider];
  const key = o.key?.trim() || (o.saved === o.provider ? await trafficKey(companyId) : null);
  if (!key) return { ok: false, message: `Enter your ${name} key first.` };
  const date = addDaysYmd(new Date().toISOString().slice(0, 10), 2);
  const tally = { n: 0 };
  try {
    const [leg] = await lookup(o.provider, key, date, [{ from: TEST_FROM, to: TEST_TO, depart: 17 * 60, seconds: 1200 }], "America/Chicago", tally);
    const min = (s: number) => `${Math.max(1, Math.round(s / 60))} min`;
    const clear = leg.free != null && leg.free !== leg.seconds ? ` (${min(leg.free)} on clear roads)` : "";
    return { ok: true, message: `${name} answered: a test drive across Oklahoma City at 5:00 pm takes ${min(leg.seconds)}${clear}.` };
  } catch (e) {
    return { ok: false, message: e instanceof Error ? e.message : `${name} couldn't be asked.` };
  } finally {
    await count(companyId, tally.n).catch(() => undefined);
  }
}
