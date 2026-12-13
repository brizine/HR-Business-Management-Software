import { drizzle } from "drizzle-orm/node-postgres";
import pg from "pg";
import * as schema from "./schema";

export const DATABASE_URL = process.env.DATABASE_URL ?? "postgres://crewdesk:crewdesk@localhost:5432/crewdesk";

// Idle connections are kept for 5 minutes (pg's own default is 10 seconds), so the jobs that run every 30 to 60
// seconds reuse one instead of opening a new connection, which on the host starts a new database process each time.
// allowExitOnIdle: scripts and tests can still end while one is kept.
export const pool = new pg.Pool({ connectionString: DATABASE_URL, idleTimeoutMillis: 5 * 60_000, allowExitOnIdle: true });

export const db = drizzle(pool, { schema });
export type DB = typeof db;
export { schema };
