import { eq } from "drizzle-orm";
import { eventKey, routeTimeline, type Leg } from "@crewdesk/shared";
import { db } from "../db";
import { companies } from "../db/schema";
import { dispatchSettings, eventsFor, routeLookup } from "./dispatch";
import { addDaysYmd, zonedTime } from "./tz";

/**
 * The plan for a route: when the crew should reach each stop. The same sum the dispatch boards show: the route's
 * start time, loading up, the drive to each stop, each stop's estimated minutes, and lunch.
 */
export type PlannedStop = {
  routeId: string; crewId: string | null; date: string;
  /** Its place on the route (1…n) and how many stops the route has. */
  stop: number; of: number;
  /** Minutes from midnight (can pass 1440), and that as an instant in the company's time zone. */
  arrive: number; arriveAt: Date;
  /** Minutes planned at the stop, and the drive to it. */
  minutes: number; leg: Leg | null;
  /** That drive as it was measured (before anything learned from the crews' own drives was added), and how the route was measured. */
  base: number | null; measured: string | null;
};
export type PlannedRoute = { id: string; crewId: string | null; date: string; startTime: string; leaveAt: number; endAt: number; /** It ends somewhere (the shop, a home), not at its last stop. */ returns: boolean; lunch: { after: number; at: number; minutes: number } | null; keys: string[] };

/** A planned time as the crew reads it: to the nearest 5 minutes ("9:15 AM"). */
export function aboutTime(minutes: number) {
  const m = ((Math.round(minutes / 5) * 5) % 1440 + 1440) % 1440;
  const h = Math.floor(m / 60);
  return `${h % 12 === 0 ? 12 : h % 12}:${String(m % 60).padStart(2, "0")} ${h < 12 ? "AM" : "PM"}`;
}
/** A route's day in a line: "Starts 7:30 AM · leaves 7:45 AM · lunch about 12:10 PM (30 min) · back about 4:40 PM". */
export function routeDayText(r: PlannedRoute) {
  const [h, m] = r.startTime.split(":").map(Number);
  const start = h * 60 + m;
  return [
    `Starts ${aboutTime(start)}`,
    r.leaveAt > start ? `leaves ${aboutTime(r.leaveAt)}` : null,
    r.lunch ? `lunch about ${aboutTime(r.lunch.at)} (${r.lunch.minutes} min)` : null,
    r.keys.length ? `${r.returns ? "back" : "done"} about ${aboutTime(r.endAt)}` : null,
  ].filter(Boolean).join(" · ");
}

const clock = (minutes: number) => `${String(Math.floor(minutes / 60)).padStart(2, "0")}:${String(Math.floor(minutes % 60)).padStart(2, "0")}`;

/** The planned stops (by event key) on the routes holding these work orders or to-dos, or on every route in a range of days. */
export async function routePlans(companyId: string, o: { visitIds?: string[]; todoIds?: string[]; from?: string; to?: string }) {
  const stops = new Map<string, PlannedStop>();
  const plans: PlannedRoute[] = [];
  const { routes } = await routeLookup(companyId, o);
  if (!routes.length) return { stops, routes: plans };
  const [settings, [co], events] = await Promise.all([
    dispatchSettings(companyId),
    db.select({ tz: companies.timezone }).from(companies).where(eq(companies.id, companyId)),
    eventsFor(companyId, routes.flatMap((r) => r.stops.map((s) => s.key)), false),
  ]);
  const tz = co?.tz ?? "America/Chicago";
  const minutesOf = new Map(events.map((e) => [e.key, e.estMinutes ?? Math.round((e.budgetedHours ?? 0) * 60)]));
  for (const r of routes) {
    const minutes = r.stops.map((s) => minutesOf.get(s.key) ?? 0);
    const t = routeTimeline({
      day: settings.day, startTime: r.startTime, minutes, legs: r.stops.map((s) => s.leg),
      endLeg: r.endSeconds != null && r.endMeters != null ? { meters: r.endMeters, seconds: r.endSeconds } : null,
    });
    plans.push({ id: r.id, crewId: r.crewId, date: r.date, startTime: r.startTime, leaveAt: t.leaveAt, endAt: t.endAt, returns: r.endKind !== "none", lunch: t.lunch, keys: r.stops.map((s) => s.key) });
    r.stops.forEach((s, i) => stops.set(s.key, {
      routeId: r.id, crewId: r.crewId, date: r.date, stop: i + 1, of: r.stops.length,
      arrive: t.arrive[i], arriveAt: zonedTime(r.date, clock(t.arrive[i]), tz), minutes: minutes[i], leg: s.leg,
      base: s.leg ? s.base ?? s.leg.seconds : null, measured: r.measured,
    }));
  }
  return { stops, routes: plans };
}

export const plannedStops = async (companyId: string, o: Parameters<typeof routePlans>[1]) => (await routePlans(companyId, o)).stops;

/**
 * For a tech's own list of work orders: today's and tomorrow's get their place on the route and about when
 * the crew should get there, and each day is put in route order (stops on no route keep their place after).
 */
export async function withArrivals<T extends { id: string; date: string | null }>(companyId: string, today: string, items: T[]) {
  const soon = items.filter((v) => v.date && v.date >= today && v.date <= addDaysYmd(today, 1));
  const stops = soon.length ? await plannedStops(companyId, { visitIds: soon.map((v) => v.id) }).catch(() => new Map<string, PlannedStop>()) : new Map<string, PlannedStop>();
  const placed = items.map((v, i) => {
    const s = v.date ? stops.get(eventKey("visit", v.id)) : undefined;
    return { v: { ...v, route: s && s.date === v.date ? { stop: s.stop, of: s.of, arrive: aboutTime(s.arrive) } : null }, i, s: s && s.date === v.date ? s : null };
  });
  // Within a day: the route's stops in order, then the rest as they were.
  const at = (x: (typeof placed)[number]) => [x.v.date ?? "", x.s ? 0 : 1, x.s?.routeId ?? "", x.s?.stop ?? 0] as const;
  const dated = placed.filter((x) => x.s).map((x) => x.v.date);
  return placed.sort((a, b) => {
    // Only days with a route are reordered.
    if (a.v.date !== b.v.date || !dated.includes(a.v.date)) return a.i - b.i;
    const x = at(a), y = at(b);
    for (let k = 1; k < x.length; k++) if (x[k] !== y[k]) return x[k] < y[k] ? -1 : 1;
    return a.i - b.i;
  }).map((x) => x.v);
}
