/**
 * Remove test customers (and everything attached to them) from a company. For cleaning up trial entries before a
 * migration; Crewdesk otherwise never deletes customers.
 *
 *   pnpm --filter @crewdesk/api purge:customers -- --company <id|name> --numbers 1001,1002 [--properties "7615 Landsaw"] [--confirm]
 *
 * Without --confirm it only lists what would go. With it, each customer's invoices, payments, credits, estimates,
 * packages, work orders, notes and files are deleted, then their properties (when no other customer was ever
 * assigned to them), then the customer. --properties names street prefixes of properties with no customer at all.
 * Rows deleted here are gone for good; take a backup first (Settings → Backups).
 */
import { and, eq, inArray, sql } from "drizzle-orm";
import { db, pool } from "./db";
import { companies, customers, properties, propertyAssignments } from "./db/schema";

const argv = process.argv.slice(2);
const arg = (n: string) => { const i = argv.indexOf(`--${n}`); return i >= 0 ? argv[i + 1] : undefined; };
const CONFIRM = argv.includes("--confirm");
const companyArg = arg("company"); const numbers = (arg("numbers") ?? "").split(",").map((s) => Number(s.trim())).filter(Boolean);
const streets = (arg("properties") ?? "").split(",").map((s) => s.trim().toLowerCase()).filter(Boolean);
if (!companyArg || (!numbers.length && !streets.length)) { console.error("Give --company and --numbers and/or --properties"); process.exit(1); }

const [company] = /^[0-9a-f-]{36}$/i.test(companyArg) ? await db.select().from(companies).where(eq(companies.id, companyArg))
  : await db.select().from(companies).where(sql`lower(${companies.name}) = ${companyArg.toLowerCase()}`);
if (!company) { console.error(`No company "${companyArg}"`); process.exit(1); }

const custRows = numbers.length ? await db.select().from(customers).where(and(eq(customers.companyId, company.id), inArray(customers.number, numbers))) : [];
const missing = numbers.filter((n) => !custRows.some((c) => c.number === n));
if (missing.length) console.log(`No customer with number ${missing.join(", ")} in ${company.name}`);
const custIds = custRows.map((c) => c.id);

// Properties: those assigned only to these customers, plus named ones with no assignments at all.
const assigned = custIds.length ? await db.select({ propertyId: propertyAssignments.propertyId, customerId: propertyAssignments.customerId }).from(propertyAssignments)
  .where(inArray(propertyAssignments.propertyId, db.select({ id: propertyAssignments.propertyId }).from(propertyAssignments).where(inArray(propertyAssignments.customerId, custIds)))) : [];
const propIds = new Set<string>();
for (const pid of new Set(assigned.map((a) => a.propertyId))) {
  const others = assigned.filter((a) => a.propertyId === pid && !custIds.includes(a.customerId));
  if (others.length) console.log(`Property ${pid.slice(0, 8)} is kept: another customer has been assigned to it`); else propIds.add(pid);
}
if (streets.length) {
  const all = await db.select({ id: properties.id, street: properties.street }).from(properties).where(eq(properties.companyId, company.id));
  for (const p of all) if (streets.some((s) => p.street.toLowerCase().startsWith(s))) {
    const [{ n }] = await db.select({ n: sql<number>`count(*)::int` }).from(propertyAssignments).where(eq(propertyAssignments.propertyId, p.id));
    if (n === 0) propIds.add(p.id); else if (!propIds.has(p.id)) console.log(`Property "${p.street}" is kept: it has customer history (name its customer in --numbers)`);
  }
}

/** Tables with a foreign key to `table`(id): [table, column]. */
async function childrenOf(table: string): Promise<[string, string][]> {
  const rows = await db.execute<{ t: string; c: string }>(sql`
    select tc.table_name as t, kcu.column_name as c
    from information_schema.table_constraints tc
    join information_schema.key_column_usage kcu on kcu.constraint_name = tc.constraint_name and kcu.table_schema = tc.table_schema
    join information_schema.constraint_column_usage ccu on ccu.constraint_name = tc.constraint_name and ccu.table_schema = tc.table_schema
    where tc.constraint_type = 'FOREIGN KEY' and tc.table_schema = 'public' and ccu.table_name = ${table} and ccu.column_name = 'id'`);
  return (rows.rows ?? (rows as unknown as { t: string; c: string }[])).map((r) => [r.t, r.c] as [string, string]);
}
const counts: Record<string, number> = {};
/** Delete rows of `table` whose `column` is in `ids`, first removing whatever points at those rows. */
async function purge(tx: typeof db, table: string, column: string, ids: string[], depth = 0, seen = new Set<string>()): Promise<void> {
  if (!ids.length || depth > 6) return;
  const key = `${table}.${column}`; if (seen.has(key)) return; seen.add(key);
  const hasId = ((await tx.execute(sql`select 1 from information_schema.columns where table_schema = 'public' and table_name = ${table} and column_name = 'id'`)).rows ?? []).length > 0;
  const rowIds = hasId ? ((await tx.execute<{ id: string }>(sql`select id from ${sql.identifier(table)} where ${sql.identifier(column)} in (${sql.join(ids.map((i) => sql`${i}::uuid`), sql`, `)})`)).rows?.map((r) => r.id) ?? []) : [];
  if (rowIds.length && table !== "customers" && table !== "properties") for (const [ct, cc] of await childrenOf(table)) await purge(tx, ct, cc, rowIds, depth + 1, new Set(seen));
  const res = await tx.execute(sql`delete from ${sql.identifier(table)} where ${sql.identifier(column)} in (${sql.join(ids.map((i) => sql`${i}::uuid`), sql`, `)})`);
  const n = Number((res as { rowCount?: number }).rowCount ?? 0); if (n) counts[table] = (counts[table] ?? 0) + n;
}

for (const c of custRows) console.log(`Customer #${c.number} ${c.companyName ?? `${c.firstName ?? ""} ${c.lastName ?? ""}`.trim()} (${c.status})`);
console.log(`${custRows.length} customers, ${propIds.size} properties${CONFIRM ? "" : " — add --confirm to delete them and everything attached"}`);
if (CONFIRM && (custIds.length || propIds.size)) {
  await db.transaction(async (tx) => {
    const t = tx as unknown as typeof db;
    for (const [ct, cc] of await childrenOf("customers")) if (ct !== "property_assignments") await purge(t, ct, cc, custIds);
    for (const [ct, cc] of await childrenOf("properties")) await purge(t, ct, cc, [...propIds]);
    await purge(t, "properties", "id", [...propIds]);
    await purge(t, "customers", "id", custIds);
    // import_links has no foreign keys (it remembers rows across imports); drop the links whose rows are gone.
    const res = await t.execute(sql`delete from import_links where company_id = ${company.id} and (
      (kind in ('customer','client') and local_id not in (select id from customers)) or
      (kind = 'property' and local_id not in (select id from properties)) or
      (kind = 'invoice' and local_id not in (select id from invoices)) or
      (kind = 'payment' and local_id not in (select batch_id from invoice_payments where batch_id is not null)) or
      (kind in ('credit','unapplied') and local_id not in (select id from customer_credits)) or
      (kind = 'property_package' and local_id not in (select id from property_packages)))`);
    const n = Number((res as { rowCount?: number }).rowCount ?? 0); if (n) counts.import_links = n;
  });
  console.log("Deleted:", JSON.stringify(counts));
}
await pool.end();
