import { and, eq, inArray, isNull, sql } from "drizzle-orm";
import { areaNames, followsYard, resolveLawnArea, rewordForArea, type LawnAreaSource } from "@crewdesk/shared";
import { db } from "../db";
import { packageLines, packages, properties, propertyPackageRounds, propertyPackages, serviceTypes, visitLines, visits } from "../db/schema";
import { fieldsFor } from "./customFields";

type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];

/**
 * After "Where to treat" changes somewhere above the line (the property's master, or a package's own area): the
 * work orders still to come that inherited their area take the new one. A line somebody set by hand ("line") is
 * left alone, as is any work order already started, done or invoiced. The line's wording follows ("(front yard
 * only)") unless somebody reworded it; prices don't change here, as with a package's yard change.
 *
 * `scope`: the property whose master changed, or the package whose own area changed (every property on it).
 * Returns how many work orders changed.
 */
export async function retreatUpcomingWork(tx: Tx, companyId: string, scope: { propertyId?: string; packageId?: string }): Promise<number> {
  const where = [eq(visits.companyId, companyId), inArray(visits.status, ["open", "held"]), isNull(visits.invoiceId), isNull(visits.startedAt)];
  if (scope.propertyId) where.push(eq(visits.propertyId, scope.propertyId));
  if (scope.packageId) where.push(inArray(visits.propertyPackageId, tx.select({ id: propertyPackages.id }).from(propertyPackages).where(eq(propertyPackages.packageId, scope.packageId))));
  const upcoming = await tx.select({ id: visits.id, propertyId: visits.propertyId, propertyPackageId: visits.propertyPackageId, packageRoundId: visits.packageRoundId }).from(visits).where(and(...where));
  if (!upcoming.length) return 0;
  const lines = await tx.select().from(visitLines).where(and(inArray(visitLines.visitId, upcoming.map((v) => v.id)), sql`${visitLines.serviceTypeId} is not null`));
  if (!lines.length) return 0;
  const svcIds = [...new Set(lines.map((l) => l.serviceTypeId!))];
  const services = await tx.select().from(serviceTypes).where(inArray(serviceTypes.id, svcIds));
  const propIds = [...new Set(upcoming.map((v) => v.propertyId).filter((x): x is string => !!x))];
  const props = propIds.length ? await tx.select({ id: properties.id, lawnArea: properties.lawnArea }).from(properties).where(inArray(properties.id, propIds)) : [];
  // The round's own setting for this customer, and the package's own area, for work orders that came from a package.
  const ppIds = [...new Set(upcoming.map((v) => v.propertyPackageId).filter((x): x is string => !!x))];
  const rounds = ppIds.length ? await tx.select({ propertyPackageId: propertyPackageRounds.propertyPackageId, roundId: propertyPackageRounds.roundId, lawnArea: propertyPackageRounds.lawnArea, packageArea: packages.lawnArea })
    .from(propertyPackageRounds).innerJoin(packageLines, eq(packageLines.id, propertyPackageRounds.roundId)).innerJoin(packages, eq(packages.id, packageLines.packageId))
    .where(inArray(propertyPackageRounds.propertyPackageId, ppIds)) : [];
  const names = areaNames(await fieldsFor(companyId, "property"));
  const changed = new Set<string>();
  for (const l of lines) {
    if (l.lawnAreaSource === "line") continue;
    const v = upcoming.find((x) => x.id === l.visitId)!;
    const s = services.find((x) => x.id === l.serviceTypeId);
    if (!s || !followsYard(s)) continue;
    const round = v.packageRoundId ? rounds.find((r) => r.propertyPackageId === v.propertyPackageId && r.roundId === v.packageRoundId) : undefined;
    const now = resolveLawnArea({ propertyPackage: round?.lawnArea, package: round?.packageArea, service: s.defaultLawnArea, property: props.find((p) => p.id === v.propertyId)?.lawnArea });
    // A line from before sources were kept: inherited unless it's on a part of the lawn nothing above it asks for.
    const inherited = l.lawnAreaSource != null || l.lawnArea === "whole" || l.lawnArea === now.lawnArea || (round?.lawnArea ?? null) === l.lawnArea;
    if (!inherited) continue;
    if (l.lawnArea === now.lawnArea && l.lawnAreaSource === now.source) continue;
    const after = { lawnArea: now.lawnArea, lawnAreaSqFt: null };
    await tx.update(visitLines).set({ ...after, lawnAreaSource: now.source satisfies LawnAreaSource, description: rewordForArea(l.description, [s.name, s.invoiceDescription], l, after, names) }).where(eq(visitLines.id, l.id));
    changed.add(l.visitId);
  }
  if (changed.size) await tx.update(visits).set({ updatedAt: new Date() }).where(inArray(visits.id, [...changed]));
  return changed.size;
}
