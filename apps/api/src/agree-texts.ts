/**
 * Record that the customers brought over from Service Autopilot agreed to texts about their service there, so
 * Crewdesk can text them (reminders, invoices, estimates) without asking again.
 *
 *   pnpm --filter @crewdesk/api agree:texts -- --company <id|name> [--offers] [--any-number] [--confirm]
 *
 * Covers every customer with an import link whose Cell Phone is filled (--any-number: Other Phone too), skipping
 * anyone who already agreed or who replied STOP. Each gets a "text_service" consent row (by the office, with the
 * wording below) exactly as if the office had ticked it; --offers also ticks offers by text, for when the SA
 * agreement covered marketing. Preview by default; --confirm writes.
 */
import { and, eq, isNotNull } from "drizzle-orm";
import { db, pool } from "./db";
import { companies, customers, importLinks } from "./db/schema";
import { setTextOffers, setTextService } from "./lib/texting";

const argv = process.argv.slice(2);
const arg = (n: string) => { const i = argv.indexOf(`--${n}`); return i >= 0 ? argv[i + 1] : undefined; };
const CONFIRM = argv.includes("--confirm"), OFFERS = argv.includes("--offers"), ANY = argv.includes("--any-number");
const companyArg = arg("company");
if (!companyArg) { console.error("Usage: --company <id|name> [--offers] [--any-number] [--confirm]"); process.exit(1); }

const WORDING = "Agreed to texts about their service with us in Service Autopilot, before the move to Crewdesk; carried over at the migration.";

async function main() {
  const [company] = await db.select().from(companies).where(/^[0-9a-f-]{36}$/i.test(companyArg!) ? eq(companies.id, companyArg!) : eq(companies.name, companyArg!));
  if (!company) { console.error(`Company not found: ${companyArg}`); process.exit(1); }
  const rows = await db.select({ c: customers }).from(customers)
    .innerJoin(importLinks, and(eq(importLinks.localId, customers.id), eq(importLinks.kind, "customer"), eq(importLinks.companyId, company.id)))
    .where(and(eq(customers.companyId, company.id), isNotNull(customers.id)));
  const n = { imported: rows.length, noNumber: 0, optedOut: 0, already: 0, cancelled: 0, agreed: 0, offers: 0 };
  const todo: typeof rows = [];
  for (const { c } of rows) {
    if (c.status === "cancelled") { n.cancelled++; continue; }
    if (!(c.phone || (ANY && c.altPhone))) { n.noNumber++; continue; }
    if (c.textOptOutAt) { n.optedOut++; continue; }
    if (c.textServiceAt && (!OFFERS || c.textOffersAt)) { n.already++; continue; }
    todo.push({ c });
  }
  console.log(`${company.name}: ${n.imported} imported customers; ${n.cancelled} inactive (left alone), ${n.noNumber} with no ${ANY ? "number" : "cell phone"}, ${n.optedOut} replied STOP, ${n.already} already agreed; ${todo.length} to record.`);
  if (!CONFIRM) { console.log(`Dry run: nothing written. Add --confirm to record "agreed to service texts"${OFFERS ? " and offers" : ""} for them.`); return; }
  for (const { c } of todo) {
    try {
      if (!c.textServiceAt) { await setTextService(company.id, c.id, true, { source: "office" }, { wording: WORDING, method: "Agreed in Service Autopilot" }); n.agreed++; }
      if (OFFERS && !c.textOffersAt) { await setTextOffers(company.id, c.id, true, { source: "office" }); n.offers++; }
    } catch (e) { console.warn(`#${c.number} ${[c.firstName, c.lastName].filter(Boolean).join(" ") || c.companyName}: ${(e as Error).message}`); }
  }
  console.log(`Done. Service texts agreed for ${n.agreed}${OFFERS ? `, offers for ${n.offers}` : ""}.`);
}

main().catch((e) => { console.error(e); process.exitCode = 1; }).finally(() => pool.end());
