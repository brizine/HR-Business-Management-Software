import pg from "pg";
import { pgConfig } from "../db";

/**
 * One copy of Crewdesk runs the timers (scheduled texts and emails, the 5-minute checks, webhooks, backups).
 *
 * A host can run two copies at once for a short while: App Platform starts the new version before it stops the old
 * one, and SiteGround can start a copy while the last is stopping. Two copies running the timers could send a
 * scheduled text twice. So the timers start only in the copy that holds a PostgreSQL advisory lock, on a connection
 * of its own kept for as long as the copy runs. The lock goes when that copy stops (or its connection drops), and the
 * waiting copy, trying every few seconds, takes over.
 */
const LOCK_KEY = 72_726_801; // "crewdesk timers"

export type LeaderState = "running" | "waiting" | "off";
let state: LeaderState = "off";
/** Whether this copy runs the timers: "running", "waiting" (another copy does), or "off" (not started here). */
export const leaderState = () => state;

/**
 * Calls `start` once this copy holds the lock (at once when no other copy does). `retryMs`: how often a waiting copy
 * tries again. Returns a stop function that releases the lock (for tests and shutdown).
 */
export function whenLeader(start: () => void, o: { retryMs?: number; onLost?: () => void } = {}) {
  let client: pg.Client | null = null;
  let timer: NodeJS.Timeout | null = null;
  let stopped = false;
  state = "waiting";
  const attempt = async () => {
    if (stopped || client) return;
    const c = new pg.Client(pgConfig());
    // A connection that fails while trying is just tried again later.
    c.on("error", () => {});
    try {
      await c.connect();
      const { rows } = await c.query<{ ok: boolean }>("SELECT pg_try_advisory_lock($1) AS ok", [LOCK_KEY]);
      if (!rows[0]?.ok || stopped) { await c.end().catch(() => {}); return; }
      client = c;
      if (timer) { clearInterval(timer); timer = null; }
      state = "running";
      // Losing the connection loses the lock: another copy may take over, so this one must stop its timers.
      c.removeAllListeners("error");
      c.on("error", (err) => {
        if (stopped) return;
        state = "off";
        console.error("✖ Lost the database connection that keeps the timers to one copy:", err.message);
        (o.onLost ?? (() => process.exit(1)))();
      });
      start();
    } catch {
      await c.end().catch(() => {});
    }
  };
  void attempt();
  timer = setInterval(() => void attempt(), o.retryMs ?? 10_000);
  timer.unref();
  return async () => {
    stopped = true;
    if (timer) clearInterval(timer);
    state = "off";
    if (client) await client.end().catch(() => {});
    client = null;
  };
}
