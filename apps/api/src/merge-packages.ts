/**
 * Move every property from one package onto another and remove the emptied one. For folding an imported package
 * into the Crewdesk one it duplicates ("Grub Control Program" → "Grub Control").
 *
 *   pnpm --filter @crewdesk/api merge:packages -- --company <id|name> --from "Grub Control Program" --to "Grub Control" [--confirm]
 *
 * Rounds are matched by position (first round to first round, and so on), so both packages must have the same number
 * of rounds; the preview shows the pairing. Everything that pointed at the old package or its rounds follows: property
 * packages (active, cancelled and pending alike, so history stays whole), their round prices, price changes, work
 * orders, estimate lines, estimate templates, price runs and the import links (so re-running the Service Autopilot
 * import also lands on the kept package). The old package is then deleted. Without --confirm nothing is written.
 */
import { and, eq, inArray, sql } from "drizzle-orm";
import { db, pool } from "./db";
import { companies, estimateLines, estimateTemplates, importLinks, packageLines, packagePriceRuns, packages, propertyPackagePriceChanges, propertyPackageRounds, propertyPackages, techNotes, visits } from "./db/schema";

const argv = process.argv.slice(2);
const arg = (n: string) => { const i = argv.indexOf(`--${n}`); return i >= 0 ? argv[i + 1] : undefined; };
const CONFIRM = argv.includes("--confirm");
const companyArg = arg("company"), fromName = arg("from"), toName = arg("to");
if (!companyArg || !fromName || !toName) { console.error("Usage: --company <id|name> --from <package> --to <package> [--confirm]"); process.exit(1); }

const tidy = (s: string) => s.trim().replace(/\s+/g, " ").toLowerCase();
const fmtWindow = (l: { startDate: string | null; endDate: string | null }) => l.startDate || l.endDate ? `${l.startDate ?? "?"}–${l.endDate ?? "?"}` : "no window";

async function main() {
  const [company] = await db.select().from(companies).where(/^[0-9a-f-]{36}$/i.test(companyArg!) ? eq(companies.id, companyArg!) : eq(companies.name, companyArg!));
  if (!company) { console.error(`Company not found: ${companyArg}`); process.exit(1); }
  const all = await db.select().from(packages).where(eq(packages.companyId, company.id));
  const pick = (name: string) => { const m = all.filter((p) => tidy(p.name) === tidy(name)); if (m.length !== 1) { console.error(`${m.length ? "Several packages" : "No package"} named "${name}"`); process.exit(1); } return m[0]; };
  const from = pick(fromName!), to = pick(toName!);
  if (from.id === to.id) { console.error("--from and --to are the same package"); process.exit(1); }

  const lines = await db.select().from(packageLines).where(inArray(packageLines.packageId, [from.id, to.id])).orderBy(packageLines.sortOrder, packageLines.startDate, packageLines.id);
  const fromLines = lines.filter((l) => l.packageId === from.id), toLines = lines.filter((l) => l.packageId === to.id);
  console.log(`From: ${from.name} (${fromLines.length} rounds${from.active ? "" : ", inactive"})\nTo:   ${to.name} (${toLines.length} rounds${to.active ? "" : ", inactive"})`);
  if (fromLines.length !== toLines.length) { console.error("The packages have different numbers of rounds, so the rounds can't be paired up. Edit one of them first."); process.exit(1); }
  const roundMap = new Map(fromLines.map((l, i) => [l.id, toLines[i].id]));
  console.log("Round pairing:");
  fromLines.forEach((l, i) => console.log(`  ${i + 1}. ${l.description} (${fmtWindow(l)})  →  ${toLines[i].description} (${fmtWindow(toLines[i])})`));

  const pps = await db.select({ id: propertyPackages.id, status: propertyPackages.status }).from(propertyPackages).where(eq(propertyPackages.packageId, from.id));
  const byStatus: Record<string, number> = {};
  for (const p of pps) byStatus[p.status] = (byStatus[p.status] ?? 0) + 1;
  const ppIds = pps.map((p) => p.id);
  const count = async (q: Promise<{ n: number }[]>) => (await q)[0]?.n ?? 0;
  const n = {
    propertyPackages: pps.length,
    rounds: ppIds.length ? await count(db.select({ n: sql<number>`count(*)::int` }).from(propertyPackageRounds).where(inArray(propertyPackageRounds.propertyPackageId, ppIds))) : 0,
    priceChanges: await count(db.select({ n: sql<number>`count(*)::int` }).from(propertyPackagePriceChanges).where(inArray(propertyPackagePriceChanges.roundId, fromLines.map((l) => l.id)))),
    techNotes: await count(db.select({ n: sql<number>`count(*)::int` }).from(techNotes).where(and(eq(techNotes.companyId, company.id), sql`${techNotes.packageRoundIds} && ${sql.raw(`ARRAY[${fromLines.map((l) => `'${l.id}'`).join(",") || "NULL::uuid"}]::uuid[]`)}`))),
    visits: await count(db.select({ n: sql<number>`count(*)::int` }).from(visits).where(inArray(visits.packageRoundId, fromLines.map((l) => l.id)))),
    estimateLines: await count(db.select({ n: sql<number>`count(*)::int` }).from(estimateLines).where(eq(estimateLines.packageId, from.id))),
    estimateTemplates: await count(db.select({ n: sql<number>`count(*)::int` }).from(estimateTemplates).where(eq(estimateTemplates.packageId, from.id))),
    priceRuns: await count(db.select({ n: sql<number>`count(*)::int` }).from(packagePriceRuns).where(eq(packagePriceRuns.packageId, from.id))),
  };
  console.log(`Property packages to move: ${pps.length} (${Object.entries(byStatus).map(([k, v]) => `${v} ${k}`).join(", ") || "none"}); ${n.rounds} round rows, ${n.priceChanges} price changes, ${n.techNotes} round-specific tech notes, ${n.visits} work orders, ${n.estimateLines} estimate lines, ${n.estimateTemplates} estimate templates, ${n.priceRuns} price runs`);
  if (!CONFIRM) { console.log(`Dry run: nothing written. Add --confirm to move them onto "${to.name}" and delete "${from.name}".`); return; }

  await db.transaction(async (tx) => {
    for (const [oldId, newId] of roundMap) {
      if (ppIds.length) await tx.update(propertyPackageRounds).set({ roundId: newId }).where(and(eq(propertyPackageRounds.roundId, oldId), inArray(propertyPackageRounds.propertyPackageId, ppIds)));
      await tx.update(propertyPackagePriceChanges).set({ roundId: newId }).where(eq(propertyPackagePriceChanges.roundId, oldId));
      await tx.update(visits).set({ packageRoundId: newId }).where(eq(visits.packageRoundId, oldId));
      await tx.update(estimateLines).set({ packageRoundId: newId }).where(eq(estimateLines.packageRoundId, oldId));
      await tx.update(importLinks).set({ localId: newId }).where(and(eq(importLinks.companyId, company.id), eq(importLinks.kind, "package_line"), eq(importLinks.localId, oldId)));
      await tx.execute(sql`update tech_notes set package_round_ids = array_replace(package_round_ids, ${oldId}::uuid, ${newId}::uuid) where company_id = ${company.id} and ${oldId}::uuid = any(package_round_ids)`);
    }
    await tx.update(propertyPackages).set({ packageId: to.id, updatedAt: new Date() }).where(eq(propertyPackages.packageId, from.id));
    await tx.update(estimateLines).set({ packageId: to.id }).where(eq(estimateLines.packageId, from.id));
    await tx.update(estimateTemplates).set({ packageId: to.id }).where(eq(estimateTemplates.packageId, from.id));
    await tx.update(packagePriceRuns).set({ packageId: to.id }).where(eq(packagePriceRuns.packageId, from.id));
    await tx.update(importLinks).set({ localId: to.id }).where(and(eq(importLinks.companyId, company.id), eq(importLinks.kind, "package"), eq(importLinks.localId, from.id)));
    const [left] = await tx.select({ n: sql<number>`count(*)::int` }).from(propertyPackages).where(eq(propertyPackages.packageId, from.id));
    if (left.n) throw new Error(`${left.n} property packages still on the old package; rolled back`);
    await tx.delete(packages).where(eq(packages.id, from.id));
  });
  const [{ n: now }] = await db.select({ n: sql<number>`count(*)::int` }).from(propertyPackages).where(eq(propertyPackages.packageId, to.id));
  console.log(`Done. "${to.name}" now has ${now} property packages; "${from.name}" is deleted.`);
}

main().catch((e) => { console.error(e); process.exitCode = 1; }).finally(() => pool.end());
