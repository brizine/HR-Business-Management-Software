import { and, asc, eq, inArray, sql } from "drizzle-orm";
import { TRIP_CHARGE_LABEL, asTreatedArea, lineAmount, lineIncluded, visitNumber } from "@crewdesk/shared";
import { db } from "../db";
import { estimateLines, estimates, packageLines, packages, prepayOffers, properties, propertyPackageRounds, propertyPackages, serviceTypes, visitLines, visits, visitAssignees } from "../db/schema";
import { assignedTruckOf, truckPeopleOn } from "./truckDays";
import { HttpError } from "./errors";
import { jobSources, newRecordCustom } from "./customFields";
import { tripChargeCents } from "./mapCodes";
import { autoFormIds, formsFor, syncVisitForms } from "./visitForms";
import { companyToday } from "./payRates";
import { VERIFY_FIRST, waitsForVerifying } from "./instantStart";
import { propertyInService } from "./crm";

/**
 * An accepted estimate with a package on it, started: the property goes on the package at the quoted prices (each
 * round a waiting-list work order in its window), and each add-on the customer took becomes a one-time work order on
 * the waiting list (one per visit). Started by the office, or automatically when the customer accepts if the company
 * set that up (Settings → Company Defaults → Estimates).
 */
export async function startFromEstimate(companyId: string, estimateId: string, me: string | null) {
  const { enrollPackage } = await import("../routes/packages");
  const { nextVisitNumber } = await import("../routes/visits");
  return db.transaction(async (tx) => {
    const [e] = await tx.select().from(estimates).where(and(eq(estimates.id, estimateId), eq(estimates.companyId, companyId))).for("update");
    if (!e) throw new HttpError(404, "Estimate not found");
    if (e.status !== "accepted") throw new HttpError(400, "Only an accepted estimate can be started");
    if (e.startedAt) throw new HttpError(400, "It's started already");
    if (waitsForVerifying(e)) throw new HttpError(400, VERIFY_FIRST);
    const chosen = e.chosenLineIds ? new Set(e.chosenLineIds) : null;
    const lines = (await tx.select().from(estimateLines).where(eq(estimateLines.estimateId, e.id)).orderBy(asc(estimateLines.sortOrder))).filter((l) => lineIncluded(l, chosen));
    const pkgLines = lines.filter((l) => l.packageId && l.packageRoundId);
    if (!pkgLines.length) throw new HttpError(400, "It has no package on it. Make a work order from it instead");
    const addOns = lines.filter((l) => !l.packageRoundId);
    // A prepay offer is for next season: accepted before the package is renewed, it waits for the renewal (so next
    // season's work isn't mixed in with this season's while it's cleaned up).
    const [offer] = e.prepayOfferId ? await tx.select({ seasonYear: prepayOffers.seasonYear }).from(prepayOffers).where(eq(prepayOffers.id, e.prepayOfferId)) : [];

    // The package(s): the rounds quoted, at the quoted prices, at the line's address (else the estimate's).
    const started: { id: string; name: string; created: number; missed: number; kept?: boolean; waitsFor?: number }[] = [];
    for (const packageId of [...new Set(pkgLines.map((l) => l.packageId!))]) {
      const mine = pkgLines.filter((l) => l.packageId === packageId);
      const propertyId = mine.find((l) => l.propertyId)?.propertyId ?? e.propertyId;
      if (!propertyId) throw new HttpError(400, "Pick the estimate's service address first, so the package knows which property it's for");
      const [pkg] = await tx.select({ id: packages.id }).from(packages).where(and(eq(packages.id, packageId), eq(packages.companyId, companyId)));
      if (!pkg) throw new HttpError(400, "A package on this estimate has been deleted");
      const rounds = await tx.select({ id: packageLines.id, endDate: packageLines.endDate }).from(packageLines).where(eq(packageLines.packageId, packageId));
      const svcIds = [...new Set(mine.map((l) => l.serviceTypeId).filter((x): x is string => !!x))];
      const areaOf = new Map((svcIds.length ? await tx.select({ id: serviceTypes.id, area: serviceTypes.defaultLawnArea }).from(serviceTypes).where(inArray(serviceTypes.id, svcIds)) : []).map((s) => [s.id, s.area ?? "whole"]));
      let pending = false;
      if (offer) {
        const seasonStart = `${offer.seasonYear}-01-01`;
        const lastEnd = rounds.map((r) => r.endDate).filter((d): d is string => !!d).sort().at(-1);
        // Not renewed yet: the package's dates are still this season's, or the property's on it for a season before
        // the offer's.
        const [mine] = await tx.select({ end: sql<string | null>`max(${propertyPackageRounds.endDate})::text` })
          .from(propertyPackages).innerJoin(propertyPackageRounds, eq(propertyPackageRounds.propertyPackageId, propertyPackages.id))
          .where(and(eq(propertyPackages.propertyId, propertyId), inArray(propertyPackages.status, ["active", "paused"]), eq(propertyPackages.packageId, packageId)));
        pending = (!!lastEnd && lastEnd < seasonStart) || (!!mine?.end && mine.end < seasonStart);
      }
      // Already on it for that season (or already waiting for it): left as it is.
      const r = await enrollPackage(companyId, me, {
        // On the property's assigned truck (none: no truck yet).
        propertyId, packageId, renewal: "auto", notes: `From estimate ${e.number}`,
        rounds: rounds.map((round) => {
          const l = mine.find((x) => x.packageRoundId === round.id);
          return { roundId: round.id, include: !!l, quantity: l?.quantity ?? 1, unitPriceCents: l?.unitPriceCents ?? null, budgetedHours: l?.budgetedHours ?? null, scheduleMissed: false, treatedArea: asTreatedArea(l?.treatedArea),
            // Quoted for another part of the yard than its service's own (front yard only): the property keeps that.
            lawnArea: l && l.lawnArea !== "custom" && l.lawnArea !== (areaOf.get(l.serviceTypeId ?? "") ?? "whole") ? l.lawnArea : null };
        }),
      }, { tx, pending, keepIfOn: true });
      started.push({ id: r.id, name: r.name, created: r.created, missed: r.missed, kept: r.kept, waitsFor: r.pending ? offer?.seasonYear : undefined });
    }

    // The add-ons: a one-time work order each (one per visit), on the waiting list. From a prepay offer for a season
    // still to come, they're eligible from its start, so they stay off this season's waiting list.
    const nextSeason = offer && `${offer.seasonYear}-01-01` > (await companyToday(companyId)) ? `${offer.seasonYear}-01-01` : null;
    const made: { id: string; number: number }[] = [];
    if (addOns.length) {
      let number = await nextVisitNumber(tx, companyId);
      for (const l of addOns) {
        const propertyId = l.propertyId ?? e.propertyId;
        if (!propertyId) throw new HttpError(400, "Pick the estimate's service address first, so its add-ons know which property they're for");
        const [prop] = await tx.select({ mapCode: properties.mapCode }).from(properties).where(eq(properties.id, propertyId));
        // On the property's assigned truck, with its usual people.
        const crewId = await assignedTruckOf(tx, companyId, propertyId);
        const people = crewId ? await truckPeopleOn(tx, companyId, crewId, null) : [];
        const trip = await tripChargeCents(companyId, prop?.mapCode, tx);
        const amount = lineAmount(l);
        const custom = await newRecordCustom(companyId, "workorder", undefined, await jobSources(companyId, propertyId, e.customerId));
        const forms = await formsFor(companyId, await autoFormIds(companyId, l.serviceTypeId ? [l.serviceTypeId] : []));
        await propertyInService(tx, propertyId);
        for (let k = 0; k < Math.max(1, l.visits); k++) {
          const [v] = await tx.insert(visits).values({
            companyId, number: number++, title: l.visits > 1 ? `${l.description} (${k + 1} of ${l.visits})` : l.description, customerId: e.customerId, propertyId,
            billing: "invoice", date: null, waitingSince: new Date(), releaseOn: nextSeason, budgetedHours: l.budgetedHours ?? null, totalCents: amount + trip,
            notes: `From estimate ${e.number}`, estimateId: e.id, custom, createdById: me, crewId,
          }).returning({ id: visits.id, number: visits.number });
          if (people.length) await tx.insert(visitAssignees).values(people.map((employeeId) => ({ visitId: v.id, employeeId })));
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
  const pk = r.packages.map((p) => p.waitsFor ? `${p.name}: ${p.kept ? "already waiting" : "waiting"} to go on for ${p.waitsFor} when you renew the package (at these prices)`
    : p.kept ? `${p.name}: the property is already on it for the season, so it was left as it is`
    : `${p.name}: ${p.created} round${p.created === 1 ? "" : "s"} on the waiting list${p.missed ? ` (${p.missed} past their window left out)` : ""}`);
  const wo = r.workOrders.length ? [`${r.workOrders.length} add-on work order${r.workOrders.length === 1 ? "" : "s"} on the waiting list`] : [];
  return [...pk, ...wo].join("; ");
}
