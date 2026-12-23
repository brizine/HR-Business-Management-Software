import { and, eq, isNull, sql } from "drizzle-orm";
import { db } from "../db";
import { assets, crews } from "../db/schema";

type Tx = Pick<typeof db, "select" | "update" | "insert">;

/** Names match ignoring case, spaces and punctuation: "Truck 1", "truck-1" and "TRUCK1" are one truck. */
export const sameName = (a: string, b: string) => a.toLowerCase().replace(/[^a-z0-9]/g, "") === b.toLowerCase().replace(/[^a-z0-9]/g, "");

/**
 * Tie trucks (People → Trucks & Crews) to Fleet assets by name: a truck with no vehicle picked takes the Fleet
 * asset with the same name, when there is one and no other truck has it. Runs when trucks and assets are made,
 * renamed or listed, so the two pages never show "Truck 1" twice as strangers. Returns how many it linked.
 */
export async function linkCrewsToAssets(tx: Tx, companyId: string) {
  const unlinked = await tx.select({ id: crews.id, name: crews.name }).from(crews).where(and(eq(crews.companyId, companyId), isNull(crews.assetId)));
  if (!unlinked.length) return 0;
  const [all, taken] = await Promise.all([
    tx.select({ id: assets.id, name: assets.name, status: assets.status }).from(assets).where(eq(assets.companyId, companyId)),
    tx.select({ assetId: crews.assetId }).from(crews).where(and(eq(crews.companyId, companyId), sql`${crews.assetId} is not null`)),
  ]);
  const used = new Set(taken.map((t) => t.assetId));
  let n = 0;
  for (const c of unlinked) {
    const a = all.find((x) => !used.has(x.id) && x.status !== "retired" && sameName(x.name, c.name));
    if (!a) continue;
    await tx.update(crews).set({ assetId: a.id }).where(eq(crews.id, c.id));
    used.add(a.id);
    n++;
  }
  return n;
}

/**
 * The Fleet asset for a truck: the same-named one if it exists (and is free), else a new vehicle named after the
 * truck. Returns the asset id, and whether it was made.
 */
export async function assetForCrew(tx: Tx, companyId: string, crewName: string): Promise<{ id: string; created: boolean }> {
  const [all, taken] = await Promise.all([
    tx.select({ id: assets.id, name: assets.name, status: assets.status }).from(assets).where(eq(assets.companyId, companyId)),
    tx.select({ assetId: crews.assetId }).from(crews).where(and(eq(crews.companyId, companyId), sql`${crews.assetId} is not null`)),
  ]);
  const used = new Set(taken.map((t) => t.assetId));
  const found = all.find((x) => !used.has(x.id) && x.status !== "retired" && sameName(x.name, crewName));
  if (found) return { id: found.id, created: false };
  const [a] = await tx.insert(assets).values({ companyId, name: crewName.trim(), type: "vehicle", status: "active" }).returning({ id: assets.id });
  return { id: a.id, created: true };
}
