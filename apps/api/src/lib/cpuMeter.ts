/**
 * How much processor time Crewdesk spends, and on what. The host (SiteGround) counts CPU seconds against a monthly
 * allowance, so the background jobs and the kinds of requests that use the most are kept here, since the server
 * started, and shown (rounded, with no customer data) on /api/health.
 *
 * Times are the whole process's CPU while the thing ran, so work that overlaps (two requests at once) is counted
 * for both: good enough to see what stands out, not an exact bill.
 */
import { recentRuns } from "./runLog";

type Tally = { runs: number; cpuMs: number; wallMs: number; lastWallMs: number; maxWallMs: number };

const startedAt = Date.now();
const jobs = new Map<string, Tally>();
const requests = new Map<string, Tally>();
/** Jobs that were still running when their next turn came, so that turn was skipped. */
const skipped = new Map<string, number>();

const cpuNow = () => { const u = process.cpuUsage(); return (u.user + u.system) / 1000; };

function add(into: Map<string, Tally>, name: string, cpuMs: number, wallMs: number) {
  const t = into.get(name) ?? { runs: 0, cpuMs: 0, wallMs: 0, lastWallMs: 0, maxWallMs: 0 };
  t.runs++; t.cpuMs += cpuMs; t.wallMs += wallMs; t.lastWallMs = wallMs; t.maxWallMs = Math.max(t.maxWallMs, wallMs);
  into.set(name, t);
  // A name made from a request's address could grow the list without end; the routes are a fixed set, but be safe.
  if (into.size > 400) into.delete(into.keys().next().value!);
}

/** Runs `fn`, counting its time under `name`. */
export async function measure<T>(name: string, fn: () => Promise<T> | T): Promise<T> {
  const cpu = cpuNow(), at = performance.now();
  try { return await fn(); } finally { add(jobs, name, cpuNow() - cpu, performance.now() - at); }
}

/** Checkpoints through a long job: each `lap(name)` counts the time since the last one (or since it started). */
export function laps() {
  let cpu = cpuNow(), at = performance.now();
  return (name: string) => {
    const c = cpuNow(), t = performance.now();
    add(jobs, name, c - cpu, t - at);
    cpu = c; at = t;
  };
}

/** A turn of a repeating job skipped because the last one was still running. */
export function countSkipped(name: string) { skipped.set(name, (skipped.get(name) ?? 0) + 1); }

/** One request's time, under its route ("GET /customers/:id") or a group ("web pages"). */
export function recordRequest(name: string, cpuMs: number, wallMs: number) { add(requests, name, cpuMs, wallMs); }
export const cpuMark = () => ({ cpu: cpuNow(), at: performance.now() });

/**
 * Wraps a repeating job so a turn that comes while the last one is still running is skipped (and counted), instead
 * of a second copy starting beside it.
 */
export function single<A extends unknown[], T>(name: string, fn: (...args: A) => Promise<T>) {
  let running: Promise<T> | null = null;
  const wrapped = (...args: A): Promise<T | undefined> => {
    if (running) { countSkipped(name); return Promise.resolve(undefined); }
    const p = measure(name, () => fn(...args));
    running = p;
    return p.finally(() => { running = null; });
  };
  wrapped.isRunning = () => running != null;
  return wrapped;
}

const round = (ms: number) => Math.round(ms / 10) / 100;
const top = (m: Map<string, Tally>, n: number) => [...m].sort((a, b) => b[1].cpuMs - a[1].cpuMs).slice(0, n)
  .map(([name, t]) => ({ name, runs: t.runs, cpuSeconds: round(t.cpuMs), lastSeconds: round(t.lastWallMs), longestSeconds: round(t.maxWallMs) }));

/** What /api/health shows: the totals and the biggest users of processor time since the server started. */
export function cpuReport(n = 12) {
  const upSeconds = Math.round((Date.now() - startedAt) / 1000);
  const cpuSeconds = round(cpuNow());
  return {
    upSeconds,
    cpuSeconds,
    /** Processor seconds per hour of running, the unit SiteGround's limit uses. */
    cpuPerHour: upSeconds > 0 ? Math.round((cpuSeconds / upSeconds) * 3600) : 0,
    memoryMb: Math.round(process.memoryUsage().heapUsed / 1_048_576),
    jobs: top(jobs, n),
    requests: top(requests, n),
    skipped: Object.fromEntries(skipped),
    /** The latest starts of the live server and how each ended (lib/runLog). */
    runs: recentRuns(),
  };
}

/** For tests. */
export function resetCpuMeter() { jobs.clear(); requests.clear(); skipped.clear(); }
