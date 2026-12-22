/**
 * Remove from Bigcapital what was sent there from the Service Autopilot import by mistake (see lib/unpostImported).
 *
 *   pnpm unpost:imported                 preview: counts and totals, nothing changed
 *   pnpm unpost:imported -- --confirm    remove them (safe to run again; it carries on where it stopped)
 *
 * --company <id|name> picks the company when more than one is connected to Bigcapital; --limit <n> stops after n.
 */
import { eq, isNull, sql } from "drizzle-orm";
import { db, pool } from "./db";
import { companies } from "./db/schema";
import { unpostImported } from "./lib/unpostImported";

const argv = process.argv.slice(2);
const arg = (n: string) => { const i = argv.indexOf(`--${n}`); return i >= 0 ? argv[i + 1] : undefined; };

async function main() {
  const want = arg("company");
  const found = want
    ? await db.select().from(companies).where(/^[0-9a-f-]{36}$/i.test(want) ? eq(companies.id, want) : eq(companies.name, want))
    : await db.select().from(companies).where(sql`${isNull(companies.testOfCompanyId)} and ${companies.accounting}->>'enabled' = 'true'`);
  if (found.length !== 1) { console.error(found.length ? `Several companies match: add --company "<name>" (${found.map((c) => c.name).join(", ")})` : "No company connected to Bigcapital was found."); process.exit(1); }
  console.log(`${found[0].name}${argv.includes("--confirm") ? "" : " (preview)"}`);
  const limit = arg("limit") ? Number(arg("limit")) : undefined;
  await unpostImported(found[0].id, { confirm: argv.includes("--confirm"), limit, log: (l) => console.log(l) });
}
main().then(() => pool.end(), (e) => { console.error(e instanceof Error ? e.message : e); process.exit(1); });
