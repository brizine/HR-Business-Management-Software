import { drizzle } from "drizzle-orm/node-postgres";
import pg from "pg";
import * as schema from "./schema";

export const DATABASE_URL = process.env.DATABASE_URL ?? "postgres://crewdesk:crewdesk@localhost:5432/crewdesk";

/**
 * How to reach the database. A managed database (DigitalOcean's) signs its connections with its own certificate:
 * DATABASE_CA_CERT holds it (on App Platform, the database's ${db.CA_CERT}), and the connection is checked against
 * it. The address's own sslmode is then left out, because node-postgres would let it replace that check.
 */
export function pgConfig(url = DATABASE_URL): pg.ClientConfig {
  const ca = process.env.DATABASE_CA_CERT?.trim().replace(/\\n/g, "\n");
  if (!ca) return { connectionString: url };
  let plain = url;
  try {
    const u = new URL(url);
    for (const k of ["sslmode", "sslrootcert", "sslcert", "sslkey", "ssl"]) u.searchParams.delete(k);
    plain = u.toString();
  } catch { /* not a URL: pg reports it */ }
  return { connectionString: plain, ssl: { ca, rejectUnauthorized: true } };
}

// Idle connections are kept for 5 minutes (pg's own default is 10 seconds), so the jobs that run every 30 to 60
// seconds reuse one instead of opening a new connection, which on the host starts a new database process each time.
// allowExitOnIdle: scripts and tests can still end while one is kept.
export const pool = new pg.Pool({ ...pgConfig(), idleTimeoutMillis: 5 * 60_000, allowExitOnIdle: true });

export const db = drizzle(pool, { schema });
export type DB = typeof db;
export { schema };
