import { and, asc, desc, eq, inArray } from "drizzle-orm";
import { TRIP_CHARGE_LABEL, asTreatedArea, lineAmount, lineIncluded, visitNumber } from "@crewdesk/shared";
import { db } from "../db";
import { estimateLines, estimates, packageLines, packages, properties, propertyPackages, visitLines, visits } from "../db/schema";
import { HttpError } from "./errors";
import { jobSources, newRecordCustom } from "./customFields";
import { tripChargeCents } from "./mapCodes";
import { autoFormIds, formsFor, syncVisitForms } from "./visitForms";

/**
 * An accepted estimate with a package on it, started: the property goes on the package at the quoted prices (each
 * round a waiting-list work order in its window), and each add-on the customer took becomes a one-time work order on
 * the waiting list (one per visit). Started by the office, or automatically when the customer accepts if the company
 * set that up (Settings → Customers & billing).
 */
export async function startFromEstimate(companyId: string, estimateId: string, me: string | null) {
  const { enrollPackage } = await import("../routes/packages");
  const { nextVisitNumber } = await import("../routes/visits");
  return db.transaction(async (tx) => {
    const [e] = await tx.select().from(estimates).where(and(eq(estimates.id, estimateId), eq(estimates.companyId, companyId))).for("update");
    if (!e) throw new HttpError(404, "Estimate not found");
    if (e.status !== "accepted") throw new HttpError(400, "Only an accepted estimate can be started");
    if (e.startedAt) throw new HttpError(400, "It's started already");
    const chosen = e.chosenLineIds ? new Set(e.chosenLineIds) : null;
    const lines = (await tx.select().from(estimateLines).where(eq(estimateLines.estimateId, e.id)).orderBy(asc(estimateLines.sortOrder))).filter((l) => lineIncluded(l, chosen));
    const pkgLines = lines.filter((l) => l.packageId && l.packageRoundId);
    if (!pkgLines.length) throw new HttpError(400, "It has no package on it. Make a work order from it instead");
    const addOns = lines.filter((l) => !l.packageRoundId);

    // The package(s): the rounds quoted, at the quoted prices, at the line's address (else the estimate's).
    const started: { id: string; name: string; created: number; missed: number; kept?: boolean }[] = [];
    for (const packageId of [...new Set(pkgLines.map((l) => l.packageId!))]) {
      const mine = pkgLines.filter((l) => l.packageId === packageId);
      const propertyId = mine.find((l) => l.propertyId)?.propertyId ?? e.propertyId;
      if (!propertyId) throw new HttpError(400, "Pick the estimate's service address first, so the package knows which property it's for");
      const [pkg] = await tx.select({ id: packages.id, name: packages.name }).from(packages).where(and(eq(packages.id, packageId), eq(packages.companyId, companyId)));
      if (!pkg) throw new HttpError(400, "A package on this estimate has been deleted");
      // Already on it this season (renewed automatically, say, before a prepay offer was accepted): that's the one.
      const [on] = await tx.select({ id: propertyPackages.id }).from(propertyPackages)
        .where(and(eq(propertyPackages.propertyId, propertyId), eq(propertyPackages.packageId, packageId), inArray(propertyPackages.status, ["active", "paused"]))).orderBy(desc(propertyPackages.createdAt)).limit(1);
      if (on) { started.push({ id: on.id, name: pkg.name, created: 0, missed: 0, kept: true }); continue; }
      const rounds = await tx.select({ id: packageLines.id }).from(packageLines).where(eq(packageLines.packageId, packageId));
      const r = await enrollPackage(companyId, me, {
        propertyId, packageId, renewal: "auto", crewId: null, notes: `From estimate ${e.number}`,
        rounds: rounds.map((round) => {
          const l = mine.find((x) => x.packageRoundId === round.id);
          return { roundId: round.id, include: !!l, quantity: l?.quantity ?? 1, unitPriceCents: l?.unitPriceCents ?? null, budgetedHours: l?.budgetedHours ?? null, scheduleMissed: false, treatedArea: asTreatedArea(l?.treatedArea) };
        }),
      }, { tx });
      started.push({ id: r.id, name: r.name, created: r.created, missed: r.missed });
    }

    // The add-ons: a one-time work order each (one per visit), on the waiting list.
    const made: { id: string; number: number }[] = [];
    if (addOns.length) {
      let number = await nextVisitNumber(tx, companyId);
      for (const l of addOns) {
        const propertyId = l.propertyId ?? e.propertyId;
        if (!propertyId) throw new HttpError(400, "Pick the estimate's service address first, so its add-ons know which property they're for");
        const [prop] = await tx.select({ mapCode: properties.mapCode }).from(properties).where(eq(properties.id, propertyId));
        const trip = await tripChargeCents(companyId, prop?.mapCode, tx);
        const amount = lineAmount(l);
        const custom = await newRecordCustom(companyId, "workorder", undefined, await jobSources(companyId, propertyId, e.customerId));
        const forms = await formsFor(companyId, await autoFormIds(companyId, l.serviceTypeId ? [l.serviceTypeId] : []));
        for (let k = 0; k < Math.max(1, l.visits); k++) {
          const [v] = await tx.insert(visits).values({
            companyId, number: number++, title: l.visits > 1 ? `${l.description} (${k + 1} of ${l.visits})` : l.description, customerId: e.customerId, propertyId,
            billing: "invoice", date: null, waitingSince: new Date(), budgetedHours: l.budgetedHours ?? null, totalCents: amount + trip,
            notes: `From estimate ${e.number}`, estimateId: e.id, custom, createdById: me,
          }).returning({ id: visits.id, number: visits.number });
          await tx.insert(visitLines).values({
            visitId: v.id, serviceTypeId: l.serviceTypeId, description: l.description, quantity: l.quantity, budgetedHours: l.budgetedHours, unitPriceCents: l.unitPriceCents,
            amountCents: amount, taxRate: l.taxRate, lawnArea: l.lawnArea, lawnAreaSqFt: l.lawnAreaSqFt, treatedArea: asTreatedArea(l.treatedArea), sortOrder: 0,
          });
          if (trip > 0) await tx.insert(visitLines).values({ visitId: v.id, serviceTypeId: null, description: TRIP_CHARGE_LABEL, quantity: 1, budgetedHours: null, unitPriceCents: trip, amountCents: trip, taxRate: 0, sortOrder: 1 });
          if (forms.length) await syncVisitForms(tx, companyId, [v.id], forms);
          made.push(v);
        }
      }
    }
    await tx.update(estimates).set({ propertyPackageId: started[0]?.id ?? null, startedAt: new Date(), visitId: e.visitId ?? made[0]?.id ?? null, updatedAt: new Date() }).where(eq(estimates.id, e.id));
    return { packages: started, workOrders: made.map((v) => ({ id: v.id, number: v.number, label: visitNumber(v.number) })) };
  });
}

/** Words for the office: what starting it made. */
export function startedText(r: Awaited<ReturnType<typeof startFromEstimate>>) {
  const pk = r.packages.map((p) => p.kept ? `${p.name}: the property is already on it for the season, so it was left as it is`
    : `${p.name}: ${p.created} round${p.created === 1 ? "" : "s"} on the waiting list${p.missed ? ` (${p.missed} past their window left out)` : ""}`);
  const wo = r.workOrders.length ? [`${r.workOrders.length} add-on work order${r.workOrders.length === 1 ? "" : "s"} on the waiting list`] : [];
  return [...pk, ...wo].join("; ");
}
