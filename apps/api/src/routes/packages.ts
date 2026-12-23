import type { FastifyPluginAsync } from "fastify";
import { and, asc, desc, eq, inArray, isNotNull, isNull, max, ne, or, sql } from "drizzle-orm";
import { z } from "zod";
import {
  TRIP_CHARGE_LABEL, areaNames, asTreatedArea, cancelSchema, customerName, daysToRenewal, formatAddress, isTreatedArea, lineAmount, lineTaxRate, nextSeasonDate, packageBulkPricesSchema, packageRenewSchema, packageSchema, packageToLines, packagePricesSchema, propertyPackageSchema,
  propertyPackageUpdateSchema, roundMissed, taxRateFor, visitSetAside, withAreaNote, type PropertyPackageInput, type PackageInput, type PropertyPackageStatus,
  PACKAGE_YARDS, YARDS, areaWordings, followsYard, packageAreaForYard, packageYardOf, packageYardSchema, rewordForArea, type PackageYard,
  formatDay, packageRoundsChoiceSchema, techNoteSchema, type PackageRoundsChoice, type TechNoteInput, resolveLawnArea } from "@crewdesk/shared";
import { tripChargeCents } from "../lib/mapCodes";
import { liveAgreement } from "../lib/levelBilling";
import { db } from "../db";
import { cancellations, crewMembers, crews, customers, employees, packageLines, packages, properties, propertyAssignments, propertyPackagePriceChanges, propertyPackageRounds, propertyPackages, serviceTypes, visitAssignees, visitFormEntries, visitLines, visits, techNotes } from "../db/schema";
import { assignedTruckOf, truckPeopleOn } from "../lib/truckDays";
import { authenticate, requireRole } from "../lib/auth";
import { binTechNote } from "../lib/binMessages";
import { binDelete } from "../lib/recycleBin";
import { cancelReasonFor, cancelVisits, holdVisits } from "../lib/cancelling";
import { refreshRoutes } from "../lib/dispatch";
import { propertyInCompany, propertyInService, type Tx } from "../lib/crm";
import { fieldsFor, jobSources, newRecordCustom } from "../lib/customFields";
import { retreatUpcomingWork } from "../lib/whereToTreat";
import { HttpError, notFound, parse } from "../lib/errors";
import { billingSettings } from "../lib/invoices";
import { companyToday } from "../lib/payRates";
import { autoFormIds, formsFor, syncVisitForms } from "../lib/visitForms";
import { renewalCounts } from "../lib/packageRenewal";
import { carryTechNotes, packageNotes, packageServices, roundsOfPackage } from "../lib/techNotes";
import { applyBulk, changeRoundPrices, noticePreview, planBulk, priceRuns, seasonPrice } from "../lib/packagePrices";
import { nextVisitNumber } from "./visits";

const AREA = "customers" as const;

type Round = typeof packageLines.$inferSelect;
type Enrollment = typeof propertyPackages.$inferSelect;
type RoundSetting = typeof propertyPackageRounds.$inferSelect;

/** A round as this property has it: the window of its own season (the package's dates move on when it's renewed). */
export const inSeason = (round: Round, r: Pick<RoundSetting, "startDate" | "endDate">): Round => ({ ...round, startDate: r.startDate ?? round.startDate, endDate: r.endDate ?? round.endDate });
/** This season's: running or paused (not cancelled, and not a season that's over). */
const CURRENT = ["active", "paused"] as const;

/** Two seasons share dates (one with no dates counts as overlapping anything). */
export const overlaps = (a: { start: string | null; end: string | null }, b: { startDate: string | null; endDate: string | null }) =>
  !a.start || !a.end || !b.startDate || !b.endDate || !(a.end < b.startDate || b.endDate < a.start);

/**
 * A property's packages on `packageId` that are running or paused, each with the season its rounds cover and whether
 * it's already renewed (next season's is on too, e.g. from a prepay offer accepted before the package was renewed).
 */
export async function seasonsOn(tx: Tx, propertyId: string, packageId: string) {
  const rows = await tx.select({ id: propertyPackages.id, start: sql<string | null>`min(${propertyPackageRounds.startDate})::text`, end: sql<string | null>`max(${propertyPackageRounds.endDate})::text` })
    .from(propertyPackages).leftJoin(propertyPackageRounds, eq(propertyPackageRounds.propertyPackageId, propertyPackages.id))
    .where(and(eq(propertyPackages.propertyId, propertyId), eq(propertyPackages.packageId, packageId), inArray(propertyPackages.status, CURRENT))).groupBy(propertyPackages.id);
  const next = rows.length ? await tx.select({ from: propertyPackages.renewedFromId }).from(propertyPackages).where(inArray(propertyPackages.renewedFromId, rows.map((r) => r.id))) : [];
  return rows.map((r) => ({ ...r, renewed: next.some((n) => n.from === r.id) }));
}

const roundView = (l: Round) => ({
  id: l.id, name: l.description, description: l.description, serviceTypeId: l.serviceTypeId, quantity: l.quantity, startDate: l.startDate, endDate: l.endDate,
  minDays: l.minDays, budgetedHours: l.budgetedHours, unitPriceCents: l.unitPriceCents, notes: l.notes,
});
export const span = (rounds: Round[]) => {
  const starts = rounds.map((r) => r.startDate).filter((d): d is string => !!d).sort();
  const ends = rounds.map((r) => r.endDate).filter((d): d is string => !!d).sort();
  return { startDate: starts[0] ?? null, endDate: ends[ends.length - 1] ?? null };
};

/** Packages with their rounds, the season they cover and how many properties are on each. */
async function packageList(companyId: string, all: boolean, id?: string) {
  const rows = await db.select().from(packages).where(and(eq(packages.companyId, companyId), ...(all ? [] : [eq(packages.active, true)]), ...(id ? [eq(packages.id, id)] : [])))
    .orderBy(asc(packages.sortOrder), asc(packages.name));
  const ids = rows.map((p) => p.id);
  const lines = ids.length ? await db.select().from(packageLines).where(inArray(packageLines.packageId, ids)).orderBy(asc(packageLines.sortOrder)) : [];
  const counts = ids.length ? await db.select({ packageId: propertyPackages.packageId, n: sql<number>`count(*)::int` }).from(propertyPackages)
    .where(and(inArray(propertyPackages.packageId, ids), eq(propertyPackages.status, "active"))).groupBy(propertyPackages.packageId) : [];
  const renewals = await renewalCounts(companyId, ids);
  const today = await companyToday(companyId);
  return rows.map((p) => {
    const mine = lines.filter((l) => l.packageId === p.id);
    return {
      ...p, ...span(mine), rounds: mine.map(roundView), propertyCount: counts.find((c) => c.packageId === p.id)?.n ?? 0,
      // Renewal: days to its renewal date (negative once passed) and how many properties wait on a call to renew.
      daysToRenewal: daysToRenewal(p.renewalDate, today), toCall: renewals.get(p.id)?.toCall ?? 0,
    };
  });
}

async function checkServices(companyId: string, body: PackageInput) {
  const svc = [...new Set(body.rounds.map((r) => r.serviceTypeId))];
  const found = await db.select({ id: serviceTypes.id }).from(serviceTypes).where(and(eq(serviceTypes.companyId, companyId), inArray(serviceTypes.id, svc)));
  if (found.length !== svc.length) throw new HttpError(400, "One of those services isn't on the price list");
}
const roundRow = (packageId: string, r: PackageInput["rounds"][number], i: number) => ({
  packageId, serviceTypeId: r.serviceTypeId, description: r.name, quantity: 1, startDate: r.startDate, endDate: r.endDate, minDays: r.minDays || null,
  budgetedHours: r.budgetedHours ?? null, unitPriceCents: r.unitPriceCents ?? null, notes: r.notes ?? null, sortOrder: i,
});

async function checkCrew(companyId: string, crewId: string | null | undefined) {
  if (!crewId) return;
  const [c] = await db.select({ id: crews.id }).from(crews).where(and(eq(crews.id, crewId), eq(crews.companyId, companyId)));
  if (!c) throw new HttpError(400, "That truck doesn't exist");
}

/** A property's packages (or a customer's, or everyone on one package) with each round and the work order made for it. */
/** A cancelled package's reason, as the screens show it. Null on one cancelled before reasons were asked. */
function cancelledWhy(w?: { x: typeof cancellations.$inferSelect; first: string | null; last: string | null }) {
  return w ? { reason: w.x.reasonLabel, effectiveDate: w.x.effectiveDate, comment: w.x.comment, by: [w.first, w.last].filter(Boolean).join(" ") || null } : null;
}

export async function enrollmentViews(companyId: string, by: { propertyId?: string; customerId?: string; packageId?: string; id?: string }) {
  const where = [eq(propertyPackages.companyId, companyId)];
  if (by.id) where.push(eq(propertyPackages.id, by.id));
  if (by.propertyId) where.push(eq(propertyPackages.propertyId, by.propertyId));
  if (by.customerId) where.push(eq(propertyPackages.customerId, by.customerId));
  if (by.packageId) where.push(eq(propertyPackages.packageId, by.packageId));
  const rows = await db.select({ e: propertyPackages, p: properties, c: customers, crewName: crews.name, crewColor: crews.color, pkgArea: packages.lawnArea }).from(propertyPackages)
    .innerJoin(properties, eq(properties.id, propertyPackages.propertyId)).innerJoin(customers, eq(customers.id, propertyPackages.customerId))
    .leftJoin(crews, eq(crews.id, propertyPackages.crewId)).leftJoin(packages, eq(packages.id, propertyPackages.packageId))
    .where(and(...where)).orderBy(desc(propertyPackages.createdAt)).limit(2000);
  if (!rows.length) return [];
  const ids = rows.map((r) => r.e.id);
  const rounds = await db.select({ r: propertyPackageRounds, l: packageLines, service: serviceTypes.name, serviceArea: serviceTypes.defaultLawnArea }).from(propertyPackageRounds)
    .innerJoin(packageLines, eq(packageLines.id, propertyPackageRounds.roundId)).leftJoin(serviceTypes, eq(serviceTypes.id, packageLines.serviceTypeId))
    .where(inArray(propertyPackageRounds.propertyPackageId, ids)).orderBy(asc(packageLines.sortOrder));
  const today = await companyToday(companyId);
  const made = await db.select({ id: visits.id, number: visits.number, status: visits.status, date: visits.date, totalCents: visits.totalCents, invoiceId: visits.invoiceId, propertyPackageId: visits.propertyPackageId, packageRoundId: visits.packageRoundId, createdAt: visits.createdAt })
    .from(visits).where(inArray(visits.propertyPackageId, ids)).orderBy(desc(visits.createdAt));
  // Its renewal (next season's), if it has one.
  const next = await db.select({ id: propertyPackages.id, from: propertyPackages.renewedFromId }).from(propertyPackages).where(inArray(propertyPackages.renewedFromId, ids));
  // Why a cancelled one was cancelled (its own reason, or its customer's or property's when it went with them).
  const whys = await db.select({ x: cancellations, first: employees.firstName, last: employees.lastName }).from(cancellations).leftJoin(employees, eq(employees.id, cancellations.byId))
    .where(inArray(cancellations.propertyPackageId, ids)).orderBy(desc(cancellations.createdAt));
  // Notes for the tech on each (Master, By service and Some of its services) that haven't ended, counted for its card.
  const noteCounts = await db.select({ id: techNotes.propertyPackageId, n: sql<number>`count(*)::int` }).from(techNotes)
    .where(and(inArray(techNotes.propertyPackageId, ids), inArray(techNotes.scope, ["package", "service", "round"]), sql`(${techNotes.endDate} is null or ${techNotes.endDate} >= ${today})`))
    .groupBy(techNotes.propertyPackageId);
  return rows.map(({ e, p, c, crewName, crewColor, pkgArea }) => {
    const mine = rounds.filter((x) => x.r.propertyPackageId === e.id).map(({ r, l, service, serviceArea }) => {
      // Its live work order; else the one that was cancelled with the package (kept, to come back with it).
      const mine = made.filter((x) => x.propertyPackageId === e.id && x.packageRoundId === l.id);
      // (Or the one on hold while the package is paused.)
      const v = mine.find((x) => !visitSetAside(x.status)) ?? mine.find((x) => x.status === "held") ?? mine[0];
      const live = !!v && !visitSetAside(v.status);
      // Waiting for the renewal: no dates until then.
      const w = e.status === "pending" ? { ...l, startDate: null, endDate: null } : inSeason(l, r);
      const price = seasonPrice(r);
      return {
        roundId: l.id, name: l.description, service, serviceTypeId: l.serviceTypeId, startDate: w.startDate, endDate: w.endDate, minDays: l.minDays, included: r.included, quantity: r.quantity,
        // Whether next season's gets it, when that's not the same as this season (Edit package: "this season only", or kept now and skipped from next season).
        renewsIncluded: r.renewsIncluded,
        // This season's price; the regular one (what it renews at) beside it, when the two differ.
        unitPriceCents: price, regularPriceCents: r.unitPriceCents, budgetedHours: r.budgetedHours, treatedArea: r.treatedArea,
        // The size it's priced from and done on here (null: its service's own); `followsYard`: the package's yard choice applies to it.
        lawnArea: r.lawnArea, followsYard: !!l.serviceTypeId && followsYard({ defaultLawnArea: serviceArea }),
        // A round that was missed (its window ended with no work order) isn't part of this season's total.
        amountCents: r.included && price != null && (live || !roundMissed(w, today)) ? lineAmount({ quantity: r.quantity, unitPriceCents: price }) : 0,
        visit: v ? { id: v.id, number: v.number, status: v.status, date: v.date, totalCents: v.totalCents, invoiced: !!v.invoiceId } : null,
      };
    });
    // The season it covers, by its rounds' windows ("2027", or "2026–2027" for one that runs over the new year).
    const years = mine.flatMap((r) => [r.startDate, r.endDate]).filter((d): d is string => !!d).map((d) => d.slice(0, 4)).sort();
    const season = years.length ? (years[0] === years[years.length - 1] ? years[0] : `${years[0]}–${years[years.length - 1]}`) : null;
    return {
      id: e.id, propertyId: e.propertyId, packageId: e.packageId, packageName: e.packageName, renewal: e.renewal, status: e.status as PropertyPackageStatus, notes: e.notes, startedOn: e.startedOn,
      pausedAt: e.pausedAt, cancelledAt: e.cancelledAt, cancelled: e.status === "cancelled" ? cancelledWhy(whys.find((w) => w.x.propertyPackageId === e.id)) : null, endedAt: e.endedAt, callToRenew: e.callToRenew, renewedFromId: e.renewedFromId, renewedIntoId: next.find((x) => x.from === e.id)?.id ?? null, season,
      levelAgreementId: e.levelAgreementId, crew: e.crewId ? { id: e.crewId, name: crewName ?? "", color: crewColor ?? "#2563eb" } : null,
      property: { id: p.id, address: formatAddress(p), mapCode: p.mapCode }, customer: { id: c.id, name: customerName(c), phone: c.phone },
      rounds: mine, totalCents: mine.reduce((s, r) => s + r.amountCents, 0),
      // Notes for the tech on it (Master, By service and Some of its services).
      techNotes: noteCounts.find((x) => x.id === e.id)?.n ?? 0,
      // Entire lawn, front yard only or back yard only: the yard its lawn rounds are on ("mixed" when they differ).
      yard: packageYardOf(mine.filter((r) => r.included && r.followsYard).map((r) => r.lawnArea)),
      // What "Follows the property" means here: the package's own area, else the property's Where to treat.
      inherited: pkgArea && pkgArea !== "whole" ? { lawnArea: pkgArea, source: "package" as const } : { lawnArea: p.lawnArea ?? "whole", source: "property" as const },
    };
  });
}

/**
 * Makes the waiting-list work orders for a property's rounds: each is eligible from the round's
 * start, due by its end, with the round's minimum days since the last service. A round that's
 * being caught up after its window (`missed`) has no window, so it can go out right away.
 */
export async function makeRoundVisits(tx: Tx, o: {
  companyId: string; me: string | null; enrollment: Enrollment;
  /** `treatedArea`, `lawnArea`: set for this property (null: the service's). */
  items: { round: Round; quantity: number; unitPriceCents: number; budgetedHours: number | null; missed: boolean; treatedArea?: string | null; lawnArea?: string | null }[];
}) {
  if (!o.items.length) return 0;
  const { companyId, enrollment: e } = o;
  const [property] = await tx.select().from(properties).where(eq(properties.id, e.propertyId));
  const [customer] = await tx.select().from(customers).where(eq(customers.id, e.customerId));
  const [pkg] = e.packageId ? await tx.select({ lawnArea: packages.lawnArea }).from(packages).where(eq(packages.id, e.packageId)) : [];
  const svcIds = [...new Set(o.items.map((i) => i.round.serviceTypeId).filter((x): x is string => !!x))];
  const services = svcIds.length ? await tx.select().from(serviceTypes).where(inArray(serviceTypes.id, svcIds)) : [];
  const rate = taxRateFor({ settings: await billingSettings(companyId, tx), customer, property });
  const names = areaNames(await fieldsFor(companyId, "property"));
  const custom = await newRecordCustom(companyId, "workorder", undefined, await jobSources(companyId, e.propertyId, e.customerId));
  // The crew's people go on each work order, as when a crew is picked on the work order form.
  const people = e.crewId ? [...new Set([
    ...(await tx.select({ id: crews.leadId }).from(crews).where(eq(crews.id, e.crewId))).map((r) => r.id).filter((x): x is string => !!x),
    ...(await tx.select({ id: crewMembers.employeeId }).from(crewMembers).where(eq(crewMembers.crewId, e.crewId))).map((r) => r.id),
  ])] : [];
  // A property in a map code with a trip charge: every round's work order carries it, as one made by hand does.
  const trip = await tripChargeCents(companyId, property?.mapCode, tx);
  // A package billed by a level billing agreement (while it's running): its rounds' work orders go on it.
  const level = await liveAgreement(tx, e.levelAgreementId);
  let number = await nextVisitNumber(tx, companyId);
  for (const item of o.items) {
    const s = services.find((x) => x.id === item.round.serviceTypeId);
    // Priced from the part of the lawn the service covers (front, back…), and the line says so.
    const [line] = packageToLines([{ serviceTypeId: s?.id ?? null, description: s?.name ?? item.round.description, quantity: item.quantity, budgetedHours: item.budgetedHours, unitPriceCents: item.unitPriceCents, lawnArea: item.lawnArea, packageLawnArea: pkg?.lawnArea }], services as never, property);
    const areaSource = resolveLawnArea({ propertyPackage: item.lawnArea, package: pkg?.lawnArea, service: s?.defaultLawnArea, property: property?.lawnArea }).source;
    const amountCents = lineAmount({ quantity: item.quantity, unitPriceCents: item.unitPriceCents });
    const [v] = await tx.insert(visits).values({
      companyId, number: number++, title: item.round.description, customerId: e.customerId, propertyId: e.propertyId, billing: level ? "level" : "invoice", levelAgreementId: level, crewId: e.crewId,
      date: null, waitingSince: new Date(), notes: item.round.notes, budgetedHours: item.budgetedHours || null, totalCents: amountCents + trip,
      releaseOn: item.missed ? null : item.round.startDate, dueBy: item.missed ? null : item.round.endDate, minDaysAfterLast: item.round.minDays || null,
      propertyPackageId: e.id, packageRoundId: item.round.id, custom, createdById: o.me,
    }).returning({ id: visits.id });
    await tx.insert(visitLines).values({
      visitId: v.id, serviceTypeId: s?.id ?? null, description: withAreaNote(line.description, line, names), quantity: item.quantity, budgetedHours: item.budgetedHours,
      unitPriceCents: item.unitPriceCents, amountCents, taxRate: lineTaxRate(s?.taxable, rate), lawnArea: line.lawnArea, lawnAreaSqFt: null, lawnAreaSource: areaSource,
      treatedArea: isTreatedArea(item.treatedArea) ? item.treatedArea : line.treatedArea, sortOrder: 0,
    });
    if (trip > 0) await tx.insert(visitLines).values({ visitId: v.id, serviceTypeId: null, description: TRIP_CHARGE_LABEL, quantity: 1, budgetedHours: null, unitPriceCents: trip, amountCents: trip, taxRate: 0, sortOrder: 1 });
    if (people.length) await tx.insert(visitAssignees).values(people.map((employeeId) => ({ visitId: v.id, employeeId })));
    const forms = await formsFor(companyId, await autoFormIds(companyId, s ? [s.id] : []));
    if (forms.length) await syncVisitForms(tx, companyId, [v.id], forms);
  }
  return o.items.length;
}

/**
 * Edit package → Services: which of its rounds this property gets (packageRoundsChoiceSchema says what each choice
 * does). Everything is checked before anything changes. A skipped round's work order is kept as Cancelled (with no
 * cancellation of its own, so Bring back doesn't list it: ticking the round again is how it comes back, the same work
 * order, its notes and prices, on the waiting list, or on hold while the package is paused). `renewsIncluded` holds
 * a choice that differs for the renewal: true, skipped this season only; false, kept this season and skipped from
 * next season on.
 */
async function chooseRounds(tx: Tx, o: { companyId: string; me: string | null; e: Enrollment; choice: PackageRoundsChoice; today: string }) {
  const { e, choice, today } = o;
  const rows = await tx.select({ r: propertyPackageRounds, round: packageLines }).from(propertyPackageRounds).innerJoin(packageLines, eq(packageLines.id, propertyPackageRounds.roundId))
    .where(eq(propertyPackageRounds.propertyPackageId, e.id)).orderBy(asc(packageLines.sortOrder));
  const made = await tx.select().from(visits).where(eq(visits.propertyPackageId, e.id)).orderBy(desc(visits.createdAt));
  const out = { skipped: [] as string[], back: [] as string[], takenOffSchedule: [] as string[], skippedFromNextSeason: [] as string[], monthsPassed: [] as string[] };
  const final = new Map(rows.map(({ r }) => [r.roundId, { included: r.included, renews: r.renewsIncluded }]));
  const cancel: string[] = [];
  const restore: { id: string; w: Round }[] = [];
  const make: { w: Round; r: RoundSetting }[] = [];
  const running = e.status === "active" || e.status === "paused";
  for (const c of choice.rounds) {
    const row = rows.find((x) => x.r.roundId === c.roundId);
    if (!row) throw new HttpError(400, "One of those isn't one of this package's services");
    const { r, round } = row;
    const name = round.description;
    const mine = made.filter((v) => v.packageRoundId === round.id);
    const live = mine.find((v) => !visitSetAside(v.status));
    const held = mine.find((v) => v.status === "held");
    if (!c.included) {
      if (!r.included) {
        // Skipped already: only whether the renewal gets it back changes.
        final.set(round.id, { included: false, renews: choice.scope === "season" ? true : null });
        continue;
      }
      if (live && (live.status === "completed" || live.status === "skipped")) throw new HttpError(400, `${name} is done this season, so it can't be skipped`);
      if (live && live.status === "on_site") throw new HttpError(400, `${name} has been started, so it can't be skipped`);
      if (live?.invoiceId) throw new HttpError(400, `${name} is on an invoice, so it can't be skipped`);
      if (live?.date) {
        if (!c.dated) throw new HttpError(400, `${name} is on the schedule for ${formatDay(live.date)}: take it off the schedule, or keep this one`);
        if (c.dated === "keep") {
          if (choice.scope === "season") throw new HttpError(400, `Keeping ${name} on the schedule and skipping it this season only changes nothing: take it off the schedule instead`);
          final.set(round.id, { included: true, renews: false });
          out.skippedFromNextSeason.push(name);
          continue;
        }
        cancel.push(live.id);
        out.takenOffSchedule.push(name);
      } else if (live ?? held) cancel.push((live ?? held)!.id);
      final.set(round.id, { included: false, renews: choice.scope === "season" ? true : null });
      out.skipped.push(name);
      continue;
    }
    if (r.included) {
      // Kept this season and set to be skipped from next season: not any more.
      if (r.renewsIncluded === false) { final.set(round.id, { included: true, renews: null }); out.back.push(name); }
      continue;
    }
    if (seasonPrice(r) == null) throw new HttpError(400, `${name} has no price for this lawn. Give it one with Edit prices first.`);
    final.set(round.id, { included: true, renews: null });
    out.back.push(name);
    // Not started yet (next season's, from a prepay offer): it's on when the package starts.
    if (!running) continue;
    const w = inSeason(round, r);
    if (roundMissed(w, today)) { out.monthsPassed.push(name); continue; }
    if (live ?? held) continue;
    // The one that was skipped here (not one cancelled with the whole package) comes back; else a new one.
    const was = mine.find((v) => v.status === "cancelled" && !v.cancellationId);
    if (was) restore.push({ id: was.id, w }); else make.push({ w, r });
  }
  if (![...final.values()].some((x) => x.included || x.renews)) throw new HttpError(400, "That skips every service. Pause or cancel the package instead.");
  for (const { r } of rows) {
    const f = final.get(r.roundId)!;
    const renews = f.renews === f.included ? null : f.renews;
    if (f.included !== r.included || renews !== r.renewsIncluded) {
      await tx.update(propertyPackageRounds).set({ included: f.included, renewsIncluded: renews })
        .where(and(eq(propertyPackageRounds.propertyPackageId, e.id), eq(propertyPackageRounds.roundId, r.roundId)));
    }
  }
  const routeIds = await cancelVisits(tx, cancel, null);
  const paused = e.status === "paused";
  const level = restore.length ? await liveAgreement(tx, e.levelAgreementId) : null;
  for (const x of restore) {
    const [v] = await tx.select({ billing: visits.billing }).from(visits).where(eq(visits.id, x.id));
    const billed = v?.billing === "none" ? {} : { billing: level ? "level" : "invoice", levelAgreementId: level };
    await tx.update(visits).set({
      status: paused ? "held" : "open", cancelledAt: null, cancellationId: null, cancelledFromDate: null, date: null, endDate: null,
      releaseOn: x.w.startDate, dueBy: x.w.endDate, waitingSince: new Date(), customerId: e.customerId, ...billed, updatedAt: new Date(),
    }).where(eq(visits.id, x.id));
  }
  if (make.length) {
    await makeRoundVisits(tx, { companyId: o.companyId, me: o.me, enrollment: e, items: make.map(({ w, r }) => ({
      round: w, quantity: r.quantity, unitPriceCents: seasonPrice(r)!, budgetedHours: r.budgetedHours, missed: false, treatedArea: r.treatedArea, lawnArea: r.lawnArea,
    })) });
    // A paused package's new ones wait on hold with the rest.
    if (paused) {
      const fresh = await tx.select({ id: visits.id }).from(visits).where(and(eq(visits.propertyPackageId, e.id), eq(visits.status, "open"), isNull(visits.date),
        inArray(visits.packageRoundId, make.map((m) => m.w.id))));
      await holdVisits(tx, fresh.map((v) => v.id));
    }
  }
  return { out, routeIds };
}

/**
 * A round's new window (or minimum days): the properties on the package (running or paused) that had the old window
 * (`was`; all of them when it's not given) take it, and so do their work orders for it still on the waiting list.
 * Last season's (whose season is over), and next season's already on (prepaid early), keep theirs.
 */
async function moveRound(tx: Tx, companyId: string, packageId: string, roundId: string, w: { startDate: string | null; endDate: string | null; minDays: number | null }, was?: { startDate: string | null; endDate: string | null }) {
  const current = (await tx.select({ id: propertyPackages.id }).from(propertyPackages)
    .innerJoin(propertyPackageRounds, and(eq(propertyPackageRounds.propertyPackageId, propertyPackages.id), eq(propertyPackageRounds.roundId, roundId)))
    .where(and(eq(propertyPackages.packageId, packageId), inArray(propertyPackages.status, CURRENT),
      ...(was ? [sql`${propertyPackageRounds.startDate} is not distinct from ${was.startDate}::date`, sql`${propertyPackageRounds.endDate} is not distinct from ${was.endDate}::date`] : []))))
    .map((e) => e.id);
  if (!current.length) return [];
  await tx.update(propertyPackageRounds).set({ startDate: w.startDate, endDate: w.endDate }).where(and(eq(propertyPackageRounds.roundId, roundId), inArray(propertyPackageRounds.propertyPackageId, current)));
  // Not the ones caught up after their window (no window at all): they're due now.
  return (await tx.update(visits).set({ releaseOn: w.startDate, dueBy: w.endDate, minDaysAfterLast: w.minDays, updatedAt: new Date() })
    .where(and(eq(visits.packageRoundId, roundId), eq(visits.companyId, companyId), inArray(visits.propertyPackageId, current), inArray(visits.status, ["open", "held"]), isNull(visits.date), sql`${visits.releaseOn} is not null`))
    .returning({ id: visits.id })).map((v) => v.id);
}

/**
 * A round's new name, service, crew notes or hours: this season's work orders for it still on the waiting list (no
 * date, not invoiced) take them, as they'd be made now. What somebody changed on a work order by hand (its title,
 * notes, hours or a reworded line) is kept, and so is every price. Its service's forms come with a new service.
 * Returns the work orders changed.
 */
async function refreshRound(tx: Tx, companyId: string, packageId: string, old: Round, row: ReturnType<typeof roundRow>) {
  const changed = new Set<string>();
  const renamed = old.description !== row.description;
  const noted = (old.notes ?? null) !== (row.notes ?? null);
  const hours = (old.budgetedHours ?? null) !== (row.budgetedHours ?? null);
  const service = old.serviceTypeId !== row.serviceTypeId && !!row.serviceTypeId;
  if (!renamed && !noted && !hours && !service) return changed;
  const current = (await tx.select({ id: propertyPackages.id }).from(propertyPackages).where(and(eq(propertyPackages.packageId, packageId), inArray(propertyPackages.status, CURRENT)))).map((e) => e.id);
  if (hours && current.length) {
    // The properties' own hours for the round, where they had the round's.
    await tx.update(propertyPackageRounds).set({ budgetedHours: row.budgetedHours }).where(and(eq(propertyPackageRounds.roundId, old.id), inArray(propertyPackageRounds.propertyPackageId, current),
      sql`${propertyPackageRounds.budgetedHours} is not distinct from ${old.budgetedHours}::float8`));
  }
  const waiting = current.length ? await tx.select().from(visits).where(and(eq(visits.packageRoundId, old.id), eq(visits.companyId, companyId), inArray(visits.propertyPackageId, current),
    inArray(visits.status, ["open", "held"]), isNull(visits.date), isNull(visits.invoiceId))) : [];
  if (!waiting.length) return changed;
  const ids = waiting.map((v) => v.id);
  const now = new Date();
  for (const v of waiting) {
    const set: Partial<typeof visits.$inferInsert> = {};
    if (renamed && v.title === old.description) set.title = row.description;
    if (noted && (v.notes ?? null) === (old.notes ?? null)) set.notes = row.notes;
    if (hours && (v.budgetedHours ?? null) === (old.budgetedHours || null)) set.budgetedHours = row.budgetedHours || null;
    if (!Object.keys(set).length) continue;
    await tx.update(visits).set({ ...set, updatedAt: now }).where(eq(visits.id, v.id));
    changed.add(v.id);
  }
  if (hours) {
    const lines = await tx.update(visitLines).set({ budgetedHours: row.budgetedHours }).where(and(inArray(visitLines.visitId, ids), isNotNull(visitLines.serviceTypeId),
      sql`${visitLines.budgetedHours} is not distinct from ${old.budgetedHours}::float8`)).returning({ visitId: visitLines.visitId });
    lines.forEach((l) => changed.add(l.visitId));
  }
  if (service) {
    // The round's line takes the new service: its wording (unless reworded), tax, lawn area and treated area. Its price stays.
    const [s] = await tx.select().from(serviceTypes).where(eq(serviceTypes.id, row.serviceTypeId!));
    const [was] = old.serviceTypeId ? await tx.select({ name: serviceTypes.name }).from(serviceTypes).where(eq(serviceTypes.id, old.serviceTypeId)) : [];
    const lines = await tx.select().from(visitLines).where(and(inArray(visitLines.visitId, ids), old.serviceTypeId ? eq(visitLines.serviceTypeId, old.serviceTypeId) : isNull(visitLines.serviceTypeId), eq(visitLines.sortOrder, 0)));
    if (s && lines.length) {
      const names = areaNames(await fieldsFor(companyId, "property"));
      const settings = await billingSettings(companyId, tx);
      const custIds = [...new Set(waiting.map((v) => v.customerId))], propIds = [...new Set(waiting.map((v) => v.propertyId).filter((x): x is string => !!x))];
      const custs = await tx.select().from(customers).where(inArray(customers.id, custIds));
      const props = propIds.length ? await tx.select().from(properties).where(inArray(properties.id, propIds)) : [];
      const [pkgArea] = await tx.select({ lawnArea: packages.lawnArea }).from(packages).where(eq(packages.id, packageId));
      const own = await tx.select({ id: propertyPackageRounds.propertyPackageId, treatedArea: propertyPackageRounds.treatedArea, lawnArea: propertyPackageRounds.lawnArea }).from(propertyPackageRounds)
        .where(and(eq(propertyPackageRounds.roundId, old.id), inArray(propertyPackageRounds.propertyPackageId, current)));
      for (const l of lines) {
        const v = waiting.find((x) => x.id === l.visitId)!;
        const rate = taxRateFor({ settings, customer: custs.find((c) => c.id === v.customerId)!, property: props.find((p) => p.id === v.propertyId) ?? null });
        const automatic = !!was && areaWordings(was.name.trim(), l, names).includes(l.description.trim());
        const mine = own.find((x) => x.id === v.propertyPackageId);
        const area = mine?.treatedArea;
        // The property's own size for the round (front yard only) stays; else the package's, the new service's or the property's master.
        const resolved = resolveLawnArea({ propertyPackage: mine?.lawnArea, package: pkgArea?.lawnArea, service: s.defaultLawnArea, property: props.find((p) => p.id === v.propertyId)?.lawnArea });
        const lawnArea = resolved.lawnArea;
        await tx.update(visitLines).set({
          serviceTypeId: s.id, description: automatic ? withAreaNote(s.name, { lawnArea, lawnAreaSqFt: null }, names) : l.description, taxRate: lineTaxRate(s.taxable, rate),
          lawnArea, lawnAreaSqFt: null, lawnAreaSource: resolved.source, treatedArea: isTreatedArea(area) ? area : asTreatedArea(s.treatedArea),
        }).where(eq(visitLines.id, l.id));
        changed.add(v.id);
      }
      // Forms: the old service's automatic ones off (unless submitted), the new one's on; others stay.
      const [oldAuto, newAuto] = await Promise.all([autoFormIds(companyId, old.serviceTypeId ? [old.serviceTypeId] : []), autoFormIds(companyId, [s.id])]);
      const entries = await tx.select({ visitId: visitFormEntries.visitId, formId: visitFormEntries.formId }).from(visitFormEntries).where(inArray(visitFormEntries.visitId, ids));
      for (const id of [...new Set(lines.map((l) => l.visitId))]) {
        const keep = entries.filter((e) => e.visitId === id && e.formId && (!oldAuto.includes(e.formId) || newAuto.includes(e.formId))).map((e) => e.formId!);
        await syncVisitForms(tx, companyId, [id], await formsFor(companyId, [...new Set([...keep, ...newAuto])]));
      }
    }
  }
  return changed;
}

/** The rounds' work orders that haven't been given a date yet (and aren't invoiced): the ones a pause or a cancel takes back. */
const waitingOnly = (enrollmentId: string) => and(eq(visits.propertyPackageId, enrollmentId), eq(visits.status, "open"), isNull(visits.date), isNull(visits.invoiceId));
/** Its rounds on hold (the package is paused, or was when their months passed). */
const onHold = (enrollmentId: string) => and(eq(visits.propertyPackageId, enrollmentId), eq(visits.status, "held"));

/**
 * Puts a package on a property (its bill-to customer's) and makes a waiting-list work order for each round it gets,
 * each in its window. A round whose window has passed is left out unless `scheduleMissed` asks for it. Used by the
 * property page and by an accepted estimate.
 */
export async function enrollPackage(companyId: string, me: string | null, body: PropertyPackageInput, o: {
  tx?: Tx;
  /**
   * Next season's, accepted before the package is renewed (a prepay offer): it waits ("pending"), with its rounds and
   * prices but no dates or work orders, until the package is renewed. This season's work stays on its own till then.
   */
  pending?: boolean;
  /** Already on the package for that season: leave it as it is (and say so) instead of refusing. */
  keepIfOn?: boolean;
} = {}) {
  const run = async (tx: Tx) => {
    const property = await propertyInCompany(tx, companyId, body.propertyId);
    if (property.status === "cancelled") throw new HttpError(400, "That property is inactive");
    const [billTo] = await tx.select({ customerId: propertyAssignments.customerId }).from(propertyAssignments)
      .where(and(eq(propertyAssignments.propertyId, property.id), eq(propertyAssignments.role, "bill_to"), isNull(propertyAssignments.endDate)));
    if (!billTo) throw new HttpError(400, "This property has no bill-to customer yet. Add one first, so the rounds can be invoiced.");
    const [pkg] = await tx.select().from(packages).where(and(eq(packages.id, body.packageId), eq(packages.companyId, companyId)));
    if (!pkg) notFound("Package");
    if (!pkg.active) throw new HttpError(400, "That package is inactive");
    // No truck given: the property's assigned truck.
    if (body.crewId === undefined) body = { ...body, crewId: await assignedTruckOf(tx, companyId, property.id) };
    await checkCrew(companyId, body.crewId);
    const rounds = await tx.select().from(packageLines).where(eq(packageLines.packageId, pkg.id)).orderBy(asc(packageLines.sortOrder));
    if (body.rounds.some((r) => !rounds.some((x) => x.id === r.roundId))) throw new HttpError(400, "The package's rounds have changed. Reload and try again.");
    let from: string | null = null;
    let waiting: { id: string } | undefined;
    if (o.pending) {
      // One waiting per property and package.
      const [queued] = await tx.select({ id: propertyPackages.id }).from(propertyPackages)
        .where(and(eq(propertyPackages.propertyId, property.id), eq(propertyPackages.packageId, pkg.id), eq(propertyPackages.status, "pending")));
      if (queued && o.keepIfOn) return { id: queued.id, name: pkg.name, propertyId: property.id, created: 0, missed: 0, kept: true, pending: true };
      if (queued) throw new HttpError(400, `This property is already waiting to go on ${pkg.name} when it's renewed`);
      // This season's on this package: the waiting one is its renewal.
      const [now] = await tx.select({ id: propertyPackages.id }).from(propertyPackages)
        .where(and(eq(propertyPackages.propertyId, property.id), inArray(propertyPackages.status, CURRENT), eq(propertyPackages.packageId, pkg.id)))
        .orderBy(desc(propertyPackages.createdAt)).limit(1);
      from = now?.id ?? null;
    } else {
      // One package per season: already on it for these dates?
      const dup = (await seasonsOn(tx, property.id, pkg.id)).find((x) => overlaps(x, span(rounds)));
      if (dup && o.keepIfOn) return { id: dup.id, name: pkg.name, propertyId: property.id, created: 0, missed: 0, kept: true, pending: false };
      if (dup) throw new HttpError(400, `This property is already on ${pkg.name}`);
      // Last season's, over and waiting on a call to renew: this is its renewal.
      [waiting] = await tx.select({ id: propertyPackages.id }).from(propertyPackages)
        .where(and(eq(propertyPackages.propertyId, property.id), eq(propertyPackages.callToRenew, true), eq(propertyPackages.packageId, pkg.id)))
        .orderBy(desc(propertyPackages.createdAt)).limit(1);
      from = waiting?.id ?? null;
    }
    const today = await companyToday(companyId);
    const picks = rounds.map((round) => ({ round, pick: body.rounds.find((r) => r.roundId === round.id) }));
    const [e] = await tx.insert(propertyPackages).values({
      companyId, propertyId: property.id, customerId: billTo.customerId, packageId: pkg.id, packageName: pkg.name, renewal: body.renewal, crewId: body.crewId ?? null,
      notes: body.notes ?? null, startedOn: today, createdById: me, renewedFromId: from, status: o.pending ? "pending" : "active",
    }).returning();
    // A package started there: a Lead property is being serviced now.
    await propertyInService(tx, property.id);
    if (waiting) await tx.update(propertyPackages).set({ callToRenew: false, updatedAt: new Date() }).where(eq(propertyPackages.id, waiting.id));
    await tx.insert(propertyPackageRounds).values(picks.map(({ round, pick }) => ({
      propertyPackageId: e.id, roundId: round.id, included: !!pick?.include, quantity: pick?.quantity ?? 1, unitPriceCents: pick?.unitPriceCents ?? null, budgetedHours: pick?.budgetedHours ?? round.budgetedHours ?? null,
      // Waiting for the renewal: its dates are next season's, set then.
      treatedArea: pick?.treatedArea ?? null, lawnArea: pick?.lawnArea ?? null, startDate: o.pending ? null : round.startDate, endDate: o.pending ? null : round.endDate,
    })));
    if (o.pending) return { id: e.id, name: pkg.name, propertyId: property.id, created: 0, missed: 0, kept: false, pending: true };
    const wanted = picks.filter(({ pick }) => pick?.include);
    const items = wanted.filter(({ round, pick }) => !roundMissed(round, today) || pick!.scheduleMissed)
      .map(({ round, pick }) => ({ round, quantity: pick!.quantity, unitPriceCents: pick!.unitPriceCents!, budgetedHours: pick!.budgetedHours ?? round.budgetedHours ?? null, missed: roundMissed(round, today), treatedArea: pick!.treatedArea ?? null, lawnArea: pick!.lawnArea ?? null }));
    return { id: e.id, name: pkg.name, propertyId: property.id, created: await makeRoundVisits(tx, { companyId, me, enrollment: e, items }), missed: wanted.length - items.length, kept: false, pending: false };
  };
  return o.tx ? run(o.tx) : db.transaction(run);
}

// ---- Renewal ----

type Pkg = typeof packages.$inferSelect;

/** What renewing the package does to a property on it this season. */
function planFor(e: Enrollment, propertyActive: boolean): "auto" | "call" | "end" {
  if (!propertyActive || e.renewal === "none") return "end";
  return e.status === "paused" || e.renewal === "call" ? "call" : "auto";
}

/**
 * Who's on a package this season (running or paused, with rounds no later than its season, `lastEnd`) and what
 * renewing does to each: "renewed" when next season's is already waiting (a prepay offer accepted early).
 */
async function seasonPlans(tx: Tx, packageId: string, lastEnd: string | null) {
  const on = await tx.select({
    e: propertyPackages, propertyStatus: properties.status,
    end: sql<string | null>`(select max(r.end_date)::text from property_package_rounds r where r.property_package_id = ${propertyPackages.id})`,
  }).from(propertyPackages).innerJoin(properties, eq(properties.id, propertyPackages.propertyId))
    .where(and(eq(propertyPackages.packageId, packageId), inArray(propertyPackages.status, CURRENT)));
  const mine = on.filter((x) => !lastEnd || !x.end || x.end <= lastEnd);
  const next = mine.length ? await tx.select({ from: propertyPackages.renewedFromId }).from(propertyPackages)
    .where(and(inArray(propertyPackages.renewedFromId, mine.map((x) => x.e.id)), ne(propertyPackages.status, "cancelled"))) : [];
  return mine.map(({ e, propertyStatus }) => ({
    e, inactive: propertyStatus === "cancelled",
    what: next.some((n) => n.from === e.id) ? ("renewed" as const) : planFor(e, propertyStatus !== "cancelled"),
  }));
}

/**
 * Next season's waiting for the renewal (a prepay offer accepted before it): on now, its rounds with next season's
 * dates and each on the waiting list, at the prices accepted.
 */
async function startPending(tx: Tx, o: { companyId: string; me: string | null; e: Enrollment; rounds: Round[]; today: string }) {
  const settings = await tx.select().from(propertyPackageRounds).where(eq(propertyPackageRounds.propertyPackageId, o.e.id));
  for (const r of o.rounds) {
    await tx.update(propertyPackageRounds).set({ startDate: r.startDate, endDate: r.endDate }).where(and(eq(propertyPackageRounds.propertyPackageId, o.e.id), eq(propertyPackageRounds.roundId, r.id)));
  }
  await tx.update(propertyPackages).set({ status: "active", startedOn: o.today, updatedAt: new Date() }).where(eq(propertyPackages.id, o.e.id));
  const items = o.rounds.map((round) => ({ round, s: settings.find((x) => x.roundId === round.id) }))
    .filter(({ round, s }) => !!s?.included && s.unitPriceCents != null && !roundMissed(round, o.today))
    .map(({ round, s }) => ({ round, quantity: s!.quantity, unitPriceCents: s!.unitPriceCents!, budgetedHours: s!.budgetedHours, missed: false, treatedArea: s!.treatedArea, lawnArea: s!.lawnArea }));
  return makeRoundVisits(tx, { companyId: o.companyId, me: o.me, enrollment: { ...o.e, status: "active" }, items });
}

/**
 * One property's package renewed for next season: the rounds it got (a round new to the package is added, priced for
 * the lawn), at the same quantities, rates, hours and treated areas, with the same crew, notes, renewal choice and
 * level billing. Each round goes on the waiting list in its new window. Last season's ends.
 */
async function renewEnrollment(tx: Tx, o: { companyId: string; me: string | null; old: Enrollment; target: Pkg; targetRounds: Round[]; today: string }) {
  const { companyId, old, target, today } = o;
  const [property] = await tx.select().from(properties).where(eq(properties.id, old.propertyId));
  if (!property || property.status === "cancelled") throw new HttpError(400, "The property is inactive");
  const [billTo] = await tx.select({ customerId: propertyAssignments.customerId }).from(propertyAssignments)
    .where(and(eq(propertyAssignments.propertyId, property.id), eq(propertyAssignments.role, "bill_to"), isNull(propertyAssignments.endDate)));
  if (!billTo) throw new HttpError(400, "The property has no bill-to customer");
  // Next season's waiting for the renewal (a prepay offer accepted): that's its renewal, started now.
  const [queued] = await tx.select().from(propertyPackages).where(and(eq(propertyPackages.propertyId, property.id), eq(propertyPackages.packageId, target.id), eq(propertyPackages.status, "pending")));
  if (queued) {
    const created = await startPending(tx, { companyId, me: o.me, e: queued, rounds: o.targetRounds, today });
    await tx.update(propertyPackages).set({ renewedFromId: old.id }).where(and(eq(propertyPackages.id, queued.id), isNull(propertyPackages.renewedFromId)));
    await tx.update(propertyPackages).set({ status: "ended", endedAt: old.endedAt ?? new Date(), callToRenew: false, updatedAt: new Date() }).where(eq(propertyPackages.id, old.id));
    await carryTechNotes(tx, { fromId: old.id, toId: queued.id, today });
    return { id: queued.id, created, missed: 0 };
  }
  // Next season's already on (renewed some other way): that's its renewal.
  const already = (await seasonsOn(tx, property.id, target.id)).find((x) => x.id !== old.id && overlaps(x, span(o.targetRounds)));
  if (already) {
    await tx.update(propertyPackages).set({ renewedFromId: old.id }).where(and(eq(propertyPackages.id, already.id), isNull(propertyPackages.renewedFromId)));
    await tx.update(propertyPackages).set({ status: "ended", endedAt: old.endedAt ?? new Date(), callToRenew: false, updatedAt: new Date() }).where(eq(propertyPackages.id, old.id));
    await carryTechNotes(tx, { fromId: old.id, toId: already.id, today });
    return { id: already.id, created: 0, missed: 0 };
  }
  const settings = await tx.select().from(propertyPackageRounds).where(eq(propertyPackageRounds.propertyPackageId, old.id));
  // A round new to the package: priced for this lawn (or at the round's own rate).
  const svcIds = [...new Set(o.targetRounds.map((r) => r.serviceTypeId).filter((x): x is string => !!x))];
  const services = svcIds.length ? await tx.select().from(serviceTypes).where(inArray(serviceTypes.id, svcIds)) : [];
  const priced = packageToLines(o.targetRounds.map((r) => ({ serviceTypeId: r.serviceTypeId, description: r.description, quantity: r.quantity, budgetedHours: r.budgetedHours, unitPriceCents: r.unitPriceCents, packageLawnArea: target.lawnArea })), services as never, property);
  const yard = packageYardOf(settings.filter((x) => x.included || x.renewsIncluded).map((x) => x.lawnArea));
  const yardArea = yard && yard !== "inherit" && yard !== "mixed" ? yard : null;
  const picks = o.targetRounds.map((round, i) => {
    const s = settings.find((x) => x.roundId === round.id);
    // Skipped this season only (Edit package) comes back; skipped from next season on stays off.
    if (s) return { round, included: s.renewsIncluded ?? s.included, quantity: s.quantity, unitPriceCents: s.unitPriceCents, budgetedHours: s.budgetedHours, treatedArea: s.treatedArea, lawnArea: s.lawnArea };
    // A new round follows the yard the property has its other rounds on (front yard only stays front yard only).
    const lawnArea = followsYard(services.find((x) => x.id === round.serviceTypeId)) ? yardArea : null;
    const [mine] = lawnArea ? packageToLines([{ serviceTypeId: round.serviceTypeId, description: round.description, quantity: round.quantity, budgetedHours: round.budgetedHours, unitPriceCents: round.unitPriceCents, lawnArea, packageLawnArea: target.lawnArea }], services as never, property) : [priced[i]];
    return { round, included: true, quantity: 1, unitPriceCents: mine.unitPriceCents, budgetedHours: round.budgetedHours, treatedArea: null, lawnArea };
  });
  const unpriced = picks.find((x) => x.included && x.unitPriceCents == null);
  if (unpriced) throw new HttpError(400, `${unpriced.round.description} is new this season and has no rate for this lawn (no lawn size)`);
  if (!picks.some((x) => x.included)) throw new HttpError(400, "It gets none of next season's rounds");
  const [e] = await tx.insert(propertyPackages).values({
    companyId, propertyId: property.id, customerId: billTo.customerId, packageId: target.id, packageName: target.name, renewal: old.renewal, crewId: old.crewId,
    notes: old.notes, levelAgreementId: old.levelAgreementId, startedOn: today, createdById: o.me, renewedFromId: old.id,
  }).returning();
  await tx.insert(propertyPackageRounds).values(picks.map((x) => ({
    propertyPackageId: e.id, roundId: x.round.id, included: x.included, quantity: x.quantity, unitPriceCents: x.unitPriceCents, budgetedHours: x.budgetedHours, treatedArea: x.treatedArea,
    lawnArea: x.lawnArea, startDate: x.round.startDate, endDate: x.round.endDate,
  })));
  await tx.update(propertyPackages).set({ status: "ended", endedAt: old.endedAt ?? new Date(), callToRenew: false, updatedAt: new Date() }).where(eq(propertyPackages.id, old.id));
  // The notes for the tech on last season's package come along.
  await carryTechNotes(tx, { fromId: old.id, toId: e.id, today });
  const wanted = picks.filter((x) => x.included);
  const items = wanted.filter((x) => !roundMissed(x.round, today))
    .map((x) => ({ round: x.round, quantity: x.quantity, unitPriceCents: x.unitPriceCents!, budgetedHours: x.budgetedHours, missed: false, treatedArea: x.treatedArea, lawnArea: x.lawnArea }));
  return { id: e.id, created: await makeRoundVisits(tx, { companyId, me: o.me, enrollment: e, items }), missed: wanted.length - items.length };
}

/**
 * Packages: season programs. Customers & billing managers put them on properties; admins (who keep
 * the price list) change the packages themselves.
 */
const routes: FastifyPluginAsync = async (app) => {
  app.addHook("preHandler", authenticate);
  app.addHook("preHandler", requireRole("manager", AREA));
  const admin = { preHandler: requireRole("admin", AREA) };

  app.get<{ Querystring: { all?: string } }>("/", async (req) => packageList(req.user.companyId, req.query.all === "1"));

  /** One package with the properties on it. */
  app.get<{ Params: { id: string } }>("/:id", async (req) => {
    const [p] = await packageList(req.user.companyId, true, req.params.id);
    if (!p) notFound("Package");
    const on = await enrollmentViews(req.user.companyId, { packageId: p.id });
    return {
      ...p, properties: on.map((e) => ({
        id: e.id, status: e.status, renewal: e.renewal, property: e.property, customer: e.customer, crew: e.crew, totalCents: e.totalCents,
        callToRenew: e.callToRenew, season: e.season, endedAt: e.endedAt, renewedIntoId: e.renewedIntoId,
      })),
    };
  });

  /**
   * Before renewing: each round's dates now and the suggested new ones (a year on), the next renewal date, and what
   * happens to who's on it.
   */
  app.get<{ Params: { id: string } }>("/:id/renewal", admin, async (req) => {
    const { companyId } = req.user;
    const [pkg] = await db.select().from(packages).where(and(eq(packages.id, req.params.id), eq(packages.companyId, companyId)));
    if (!pkg) notFound("Package");
    const rounds = await db.select({ l: packageLines, service: serviceTypes.name }).from(packageLines).leftJoin(serviceTypes, eq(serviceTypes.id, packageLines.serviceTypeId))
      .where(eq(packageLines.packageId, pkg.id)).orderBy(asc(packageLines.sortOrder));
    const move = (d: string | null) => (d ? nextSeasonDate(d) : d);
    const plans = await seasonPlans(db, pkg.id, span(rounds.map((x) => x.l)).endDate);
    return {
      today: await companyToday(companyId),
      package: { id: pkg.id, name: pkg.name, renewalDate: pkg.renewalDate, active: pkg.active },
      renewalDate: move(pkg.renewalDate),
      rounds: rounds.map(({ l, service }) => ({ id: l.id, name: l.description, service, startDate: l.startDate, endDate: l.endDate, nextStart: move(l.startDate), nextEnd: move(l.endDate) })),
      counts: {
        renewed: plans.filter((x) => x.what === "renewed").length,
        // Waiting for this renewal (prepay offers accepted): started with the new dates.
        prepaid: (await db.select({ id: propertyPackages.id }).from(propertyPackages).where(and(eq(propertyPackages.packageId, pkg.id), eq(propertyPackages.status, "pending")))).length,
        auto: plans.filter((x) => x.what === "auto").length,
        call: plans.filter((x) => x.what === "call" && x.e.status === "active").length,
        paused: plans.filter((x) => x.what === "call" && x.e.status === "paused").length,
        none: plans.filter((x) => x.what === "end" && !x.inactive).length,
        inactive: plans.filter((x) => x.inactive).length,
      },
    };
  });

  /**
   * Renew the package: its rounds take next season's dates, and it takes the next renewal date. Everyone on it this season: Auto renew is renewed now (the same rounds and prices, each round on the
   * waiting list in its new window); Call to renew and paused ones wait on a call (their list is on the package);
   * Do not renew ones, and inactive properties, end with the season. An Auto renew one that can't be renewed (no
   * bill-to, say) waits on a call too, with the reason.
   */
  app.post<{ Params: { id: string } }>("/:id/renew", admin, async (req) => {
    const body = parse(packageRenewSchema, req.body);
    const { companyId, sub: me } = req.user;
    const today = await companyToday(companyId);
    const out = await db.transaction(async (tx) => {
      const [pkg] = await tx.select().from(packages).where(and(eq(packages.id, req.params.id), eq(packages.companyId, companyId))).for("update");
      if (!pkg) notFound("Package");
      const rounds = await tx.select().from(packageLines).where(eq(packageLines.packageId, pkg.id)).orderBy(asc(packageLines.sortOrder));
      if (rounds.length !== body.rounds.length || rounds.some((r) => !body.rounds.some((b) => b.id === r.id))) throw new HttpError(400, "The package's rounds have changed. Reload and try again.");
      // This season's: each one's season ends. Call to renew and paused ones wait on a call; ones with next season's
      // waiting (a prepay offer accepted) start below.
      const plans = await seasonPlans(tx, pkg.id, span(rounds).endDate);
      const now = new Date();
      if (plans.length) {
        for (const what of ["auto", "call", "end", "renewed"] as const) {
          const ids = plans.filter((x) => x.what === what).map((x) => x.e.id);
          if (ids.length) await tx.update(propertyPackages).set({ status: "ended", endedAt: now, callToRenew: what === "call", updatedAt: now }).where(inArray(propertyPackages.id, ids));
        }
      }
      // Next season's dates.
      const fresh: Round[] = [];
      for (const r of rounds) {
        const b = body.rounds.find((x) => x.id === r.id)!;
        fresh.push({ ...r, startDate: b.startDate, endDate: b.endDate });
        if (b.startDate === r.startDate && b.endDate === r.endDate) continue;
        await tx.update(packageLines).set({ startDate: b.startDate, endDate: b.endDate }).where(eq(packageLines.id, r.id));
        await moveRound(tx, companyId, pkg.id, r.id, { startDate: b.startDate, endDate: b.endDate, minDays: r.minDays });
      }
      await tx.update(packages).set({ renewalDate: body.renewalDate ?? null, renewedAt: now }).where(eq(packages.id, pkg.id));
      // The ones waiting for this (prepay offers accepted before it): on now, with the new dates.
      let workOrders = 0, prepaid = 0;
      for (const e of await tx.select().from(propertyPackages).where(and(eq(propertyPackages.packageId, pkg.id), eq(propertyPackages.status, "pending")))) {
        workOrders += await startPending(tx, { companyId, me, e, rounds: fresh, today });
        prepaid++;
      }
      let renewed = 0;
      const problems: { id: string; problem: string }[] = [];
      for (const { e, what } of plans) {
        if (what !== "auto") continue;
        try {
          // Its own savepoint: one that can't be renewed doesn't stop the rest.
          const r = await tx.transaction((sp) => renewEnrollment(sp, { companyId, me, old: { ...e, status: "ended", endedAt: now }, target: pkg, targetRounds: fresh, today }));
          renewed++;
          workOrders += r.created;
        } catch (err) {
          if (!(err instanceof HttpError)) throw err;
          await tx.update(propertyPackages).set({ callToRenew: true }).where(eq(propertyPackages.id, e.id));
          problems.push({ id: e.id, problem: err.message });
        }
      }
      return {
        renewed, workOrders, problems, prepaid,
        toCall: plans.filter((x) => x.what === "call").length + problems.length, ended: plans.filter((x) => x.what === "end").length,
      };
    });
    const named = out.problems.length ? await enrollmentViews(companyId, { packageId: req.params.id }) : [];
    return {
      ...out, package: (await packageList(companyId, true, req.params.id))[0],
      problems: out.problems.map((p) => { const v = named.find((x) => x.id === p.id); return { ...p, customer: v?.customer ?? null, property: v?.property ?? null }; }),
    };
  });

  app.post("/", admin, async (req) => {
    const body = parse(packageSchema, req.body);
    await checkServices(req.user.companyId, body);
    const id = await db.transaction(async (tx) => {
      const [{ n }] = await tx.select({ n: max(packages.sortOrder) }).from(packages).where(eq(packages.companyId, req.user.companyId));
      const [p] = await tx.insert(packages).values({ companyId: req.user.companyId, name: body.name, description: body.description ?? null, renewalDate: body.renewalDate ?? null, lawnArea: body.lawnArea && body.lawnArea !== "whole" ? body.lawnArea : null, active: body.active, sortOrder: (n ?? -1) + 1 }).returning();
      await tx.insert(packageLines).values(body.rounds.map((r, i) => roundRow(p.id, r, i)));
      return p.id;
    });
    return (await packageList(req.user.companyId, true, id))[0];
  });

  /**
   * Rounds keep their ids, so work orders already made stay linked. This season's work orders still on the waiting
   * list take a round's changes (window, minimum days, name, service, crew notes, hours); ones with a date, done or
   * invoiced, and every price, are left alone.
   */
  app.put<{ Params: { id: string } }>("/:id", admin, async (req) => {
    const body = parse(packageSchema, req.body);
    const [p] = await db.select().from(packages).where(and(eq(packages.id, req.params.id), eq(packages.companyId, req.user.companyId)));
    if (!p) notFound("Package");
    await checkServices(req.user.companyId, body);
    let retreated = 0;
    const moved = await db.transaction(async (tx) => {
      const areaBefore = p.lawnArea ?? null, areaAfter = body.lawnArea && body.lawnArea !== "whole" ? body.lawnArea : null;
      await tx.update(packages).set({ name: body.name, description: body.description ?? null, renewalDate: body.renewalDate ?? null, lawnArea: areaAfter, active: body.active }).where(eq(packages.id, p.id));
      // Where its rounds are treated changed: the work orders still to come on every property follow, unless set by hand.
      if (areaBefore !== areaAfter) retreated = await retreatUpcomingWork(tx, req.user.companyId, { packageId: p.id });
      const have = await tx.select().from(packageLines).where(eq(packageLines.packageId, p.id));
      const kept = new Set(body.rounds.map((r) => r.id).filter((x): x is string => !!x && have.some((h) => h.id === x)));
      const gone = have.filter((h) => !kept.has(h.id)).map((h) => h.id);
      if (gone.length) await tx.delete(packageLines).where(inArray(packageLines.id, gone));
      const moved = new Set<string>();
      const updated = new Set<string>();
      for (const [i, r] of body.rounds.entries()) {
        const row = roundRow(p.id, r, i);
        const old = r.id ? have.find((h) => h.id === r.id) : undefined;
        if (!old) { await tx.insert(packageLines).values(row); continue; }
        await tx.update(packageLines).set(row).where(eq(packageLines.id, old.id));
        if (old.startDate !== row.startDate || old.endDate !== row.endDate || (old.minDays ?? null) !== row.minDays) {
          const ids = await moveRound(tx, req.user.companyId, p.id, old.id, row, old);
          ids.forEach((id) => { moved.add(id); updated.add(id); });
        }
        (await refreshRound(tx, req.user.companyId, p.id, old, row)).forEach((id) => updated.add(id));
      }
      if (body.name !== p.name) await tx.update(propertyPackages).set({ packageName: body.name }).where(and(eq(propertyPackages.packageId, p.id), ne(propertyPackages.status, "cancelled")));
      // A paused package's rounds on hold take the changes too; the counts are of the waiting list.
      const held = new Set((await tx.select({ id: visits.id }).from(visits).innerJoin(propertyPackages, eq(propertyPackages.id, visits.propertyPackageId))
        .where(and(eq(propertyPackages.packageId, p.id), eq(visits.status, "held")))).map((v) => v.id));
      const waiting = (ids: Set<string>) => [...ids].filter((id) => !held.has(id)).length;
      return { moved: waiting(moved), updated: waiting(updated) };
    });
    // How many of this season's work orders on the waiting list took the changes (`movedWorkOrders`: new dates).
    return { ...(await packageList(req.user.companyId, true, p.id))[0], movedWorkOrders: moved.moved, updatedWorkOrders: moved.updated, retreatedWorkOrders: retreated };
  });

  /** A new package with the same rounds, to change into another program. */
  /**
   * One price change for every property on the package: what it would do to each (nothing is changed), and, with the
   * notice's wording, how each customer would be told and what the first of them would get.
   */
  app.post<{ Params: { id: string } }>("/:id/prices/preview", admin, async (req) => {
    const body = parse(packageBulkPricesSchema, req.body);
    const { companyId } = req.user;
    const [pkg] = await db.select().from(packages).where(and(eq(packages.id, req.params.id), eq(packages.companyId, companyId)));
    if (!pkg) notFound("Package");
    const plan = await planBulk(db, companyId, pkg, body);
    const mine = body.enrollmentIds ? plan.rows.filter((r) => body.enrollmentIds!.includes(r.enrollmentId)) : plan.rows;
    return { ...plan, notice: await noticePreview(companyId, pkg, body.kind, body.notify ?? null, mine) };
  });

  /** Makes it, for the properties ticked (all or none of them), and lines up the notices when the office asked for them. */
  app.post<{ Params: { id: string } }>("/:id/prices", admin, async (req) => {
    const body = parse(packageBulkPricesSchema, req.body);
    const { companyId, sub: me } = req.user;
    const [pkg] = await db.select().from(packages).where(and(eq(packages.id, req.params.id), eq(packages.companyId, companyId)));
    if (!pkg) notFound("Package");
    const run = await applyBulk(companyId, me, pkg, body);
    return { id: run.id, properties: run.properties, rounds: run.rounds, workOrders: run.workOrders, notifying: !!run.notice };
  });

  /** The changes made across the package so far, newest first, with how each one's notices went. */
  app.get<{ Params: { id: string } }>("/:id/price-runs", admin, async (req) => {
    const [pkg] = await db.select({ id: packages.id }).from(packages).where(and(eq(packages.id, req.params.id), eq(packages.companyId, req.user.companyId)));
    if (!pkg) notFound("Package");
    return { items: await priceRuns(req.user.companyId, pkg.id) };
  });

  app.post<{ Params: { id: string } }>("/:id/copy", admin, async (req) => {
    const [p] = await db.select().from(packages).where(and(eq(packages.id, req.params.id), eq(packages.companyId, req.user.companyId)));
    if (!p) notFound("Package");
    const id = await db.transaction(async (tx) => {
      const [{ n }] = await tx.select({ n: max(packages.sortOrder) }).from(packages).where(eq(packages.companyId, req.user.companyId));
      const [copy] = await tx.insert(packages).values({ companyId: p.companyId, name: `${p.name} (copy)`.slice(0, 120), description: p.description, renewalDate: p.renewalDate, active: p.active, sortOrder: (n ?? -1) + 1 }).returning();
      const lines = await tx.select().from(packageLines).where(eq(packageLines.packageId, p.id)).orderBy(asc(packageLines.sortOrder));
      if (lines.length) await tx.insert(packageLines).values(lines.map(({ id: _id, packageId: _p, ...l }) => ({ ...l, packageId: copy.id })));
      return copy.id;
    });
    return (await packageList(req.user.companyId, true, id))[0];
  });

  /** Only a package no property is on: otherwise make it inactive, which keeps what's running. */
  app.delete<{ Params: { id: string } }>("/:id", admin, async (req) => {
    const [p] = await db.select().from(packages).where(and(eq(packages.id, req.params.id), eq(packages.companyId, req.user.companyId)));
    if (!p) notFound("Package");
    const [{ n }] = await db.select({ n: sql<number>`count(*)::int` }).from(propertyPackages).where(and(eq(propertyPackages.packageId, p.id), ne(propertyPackages.status, "cancelled")));
    if (n) throw new HttpError(400, `${n} ${n === 1 ? "property is" : "properties are"} on this package. Make it inactive instead, or cancel it on ${n === 1 ? "that property" : "those properties"} first.`);
    // To the recycle bin, with its services, rounds and notes.
    await db.transaction((tx) => binDelete(tx, { companyId: req.user.companyId, byId: req.user.sub, kind: "package", label: `Package: ${p.name}`, detail: p.active ? null : "Inactive" }, "packages", [p.id]));
    return { ok: true };
  });

  app.put("/order", admin, async (req) => {
    const { ids } = parse(z.object({ ids: z.array(z.string().uuid()).max(500) }), req.body);
    await db.transaction(async (tx) => {
      for (const [i, id] of ids.entries()) await tx.update(packages).set({ sortOrder: i }).where(and(eq(packages.id, id), eq(packages.companyId, req.user.companyId)));
    });
    return { ok: true };
  });

  // ---- Packages on properties ----

  app.get<{ Querystring: { propertyId?: string; customerId?: string } }>("/enrollments", async (req) => {
    const { propertyId, customerId } = req.query;
    if (!propertyId && !customerId) throw new HttpError(400, "Say which property or customer");
    return { today: await companyToday(req.user.companyId), items: await enrollmentViews(req.user.companyId, { propertyId, customerId }) };
  });

  /** Puts a package on a property and makes a waiting-list work order for each round it gets. */
  app.post("/enrollments", async (req) => {
    const body = parse(propertyPackageSchema, req.body);
    const { companyId, sub: me } = req.user;
    const result = await enrollPackage(companyId, me, body);
    return { ...(await enrollmentViews(companyId, { id: result.id }))[0], created: result.created };
  });

  async function findEnrollment(companyId: string, id: string) {
    const [e] = await db.select().from(propertyPackages).where(and(eq(propertyPackages.id, id), eq(propertyPackages.companyId, companyId)));
    if (!e) notFound("Package");
    return e;
  }

  /** How it renews, the crew and the notes. A new crew also goes on its work orders still on the waiting list. */
  app.put<{ Params: { id: string } }>("/enrollments/:id", async (req) => {
    const body = parse(propertyPackageUpdateSchema, req.body);
    const { companyId } = req.user;
    const e = await findEnrollment(companyId, req.params.id);
    await checkCrew(companyId, body.crewId);
    const crewId = body.crewId ?? null;
    await db.transaction(async (tx) => {
      await tx.update(propertyPackages).set({ renewal: body.renewal, crewId, notes: body.notes ?? null, updatedAt: new Date() }).where(eq(propertyPackages.id, e.id));
      if (crewId === e.crewId) return;
      const open = (await tx.update(visits).set({ crewId, updatedAt: new Date() }).where(or(waitingOnly(e.id), onHold(e.id))).returning({ id: visits.id })).map((v) => v.id);
      if (!open.length) return;
      const people = crewId ? [...new Set([
        ...(await tx.select({ id: crews.leadId }).from(crews).where(eq(crews.id, crewId))).map((r) => r.id).filter((x): x is string => !!x),
        ...(await tx.select({ id: crewMembers.employeeId }).from(crewMembers).where(eq(crewMembers.crewId, crewId))).map((r) => r.id),
      ])] : [];
      await tx.delete(visitAssignees).where(inArray(visitAssignees.visitId, open));
      if (people.length) await tx.insert(visitAssignees).values(open.flatMap((visitId) => people.map((employeeId) => ({ visitId, employeeId }))));
    });
    return (await enrollmentViews(companyId, { id: e.id }))[0];
  });

  /** Edit package → Services: tick or untick its rounds at this property (chooseRounds). Says what changed. */
  app.put<{ Params: { id: string } }>("/enrollments/:id/rounds", async (req) => {
    const choice = parse(packageRoundsChoiceSchema, req.body);
    const { companyId, sub: me } = req.user;
    const e = await findEnrollment(companyId, req.params.id);
    if (e.status === "cancelled") throw new HttpError(400, "This package is cancelled. Bring it back, then change its services.");
    if (e.status === "ended") throw new HttpError(400, "This package's season is over. Change the renewal's services instead.");
    const today = await companyToday(companyId);
    const { out: changed, routeIds } = await db.transaction((tx) => chooseRounds(tx, { companyId, me, e, choice, today }));
    // A work order taken off the schedule leaves its route a stop shorter.
    if (routeIds.length) await refreshRoutes(companyId, routeIds).catch((err) => req.log.error({ err }, "routes after skipping a service"));
    return { ...(await enrollmentViews(companyId, { id: e.id }))[0], changed };
  });

  /* ── Edit package → Notes for the tech: the package's own (Master, or some of its services), shown on Arrived ── */

  const notesOf = async (companyId: string, e: Enrollment) => {
    const rounds = await db.select({ id: packageLines.id, name: packageLines.description }).from(propertyPackageRounds).innerJoin(packageLines, eq(packageLines.id, propertyPackageRounds.roundId))
      .where(eq(propertyPackageRounds.propertyPackageId, e.id)).orderBy(asc(packageLines.sortOrder));
    return { notes: await packageNotes(e.id, await companyToday(companyId)), rounds };
  };
  /** A note on the package: Master (every work order from it) or Some of its services (those rounds'); By service stays as it was written. */
  const packageNoteValues = async (e: Enrollment, body: TechNoteInput) => {
    if (body.scope === "visit") throw new HttpError(400, "A note here is for every service in the package, or some of them");
    let serviceTypeIds: string[] = [];
    if (body.scope === "service") {
      const pkg = await packageServices(e.id);
      const ok = new Set(pkg?.services.map((x) => x.id));
      serviceTypeIds = [...new Set(body.serviceTypeIds)];
      if (serviceTypeIds.some((id) => !ok.has(id))) throw new HttpError(400, "Pick services from this package");
    }
    const packageRoundIds = body.scope === "round" ? await roundsOfPackage(e.id, body.roundIds) : [];
    return { scope: body.scope, body: body.body, serviceTypeIds, packageRoundIds, startDate: body.startDate ?? null, endDate: body.endDate ?? null, propertyId: e.propertyId, visitId: null, propertyPackageId: e.id };
  };
  const findPackageNote = async (e: Enrollment, noteId: string) => {
    const [n] = /^[0-9a-f-]{36}$/i.test(noteId) ? await db.select({ id: techNotes.id }).from(techNotes)
      .where(and(eq(techNotes.id, noteId), eq(techNotes.propertyPackageId, e.id), inArray(techNotes.scope, ["package", "service", "round"]))) : [];
    if (!n) notFound("Note");
    return n;
  };
  app.get<{ Params: { id: string } }>("/enrollments/:id/tech-notes", async (req) => {
    const e = await findEnrollment(req.user.companyId, req.params.id);
    return notesOf(req.user.companyId, e);
  });
  app.post<{ Params: { id: string } }>("/enrollments/:id/tech-notes", async (req) => {
    const e = await findEnrollment(req.user.companyId, req.params.id);
    const values = await packageNoteValues(e, parse(techNoteSchema, req.body));
    const [n] = await db.insert(techNotes).values({ ...values, companyId: req.user.companyId, createdById: req.user.sub, updatedById: req.user.sub }).returning({ id: techNotes.id });
    return { id: n.id, ...(await notesOf(req.user.companyId, e)) };
  });
  app.put<{ Params: { id: string; noteId: string } }>("/enrollments/:id/tech-notes/:noteId", async (req) => {
    const e = await findEnrollment(req.user.companyId, req.params.id);
    const n = await findPackageNote(e, req.params.noteId);
    const values = await packageNoteValues(e, parse(techNoteSchema, req.body));
    await db.update(techNotes).set({ ...values, updatedById: req.user.sub, updatedAt: new Date() }).where(eq(techNotes.id, n.id));
    return notesOf(req.user.companyId, e);
  });
  app.delete<{ Params: { id: string; noteId: string } }>("/enrollments/:id/tech-notes/:noteId", async (req) => {
    const e = await findEnrollment(req.user.companyId, req.params.id);
    const n = await findPackageNote(e, req.params.noteId);
    await binTechNote({ companyId: req.user.companyId, byId: req.user.sub }, n.id);
    return notesOf(req.user.companyId, e);
  });

  /**
   * What the property pays for its rounds, changed once the package is on. "permanent": the regular price from now on
   * (this season's rounds still to come, and every renewal). "renewal": from next season (this season stays as it is).
   * "temporary": this season only; it renews at the regular price. A round's work order that isn't started, done or
   * invoiced takes a new price for this season. A round that's already done keeps what it was charged; a permanent
   * change still sets what it renews at.
   */
  app.put<{ Params: { id: string } }>("/enrollments/:id/prices", async (req) => {
    const body = parse(packagePricesSchema, req.body);
    const { companyId, sub: me } = req.user;
    const e = await findEnrollment(companyId, req.params.id);
    if (e.status === "pending") throw new HttpError(400, "It hasn't started yet: its prices are the ones that were accepted. Change them once the package is renewed and it's running.");
    if (e.status === "ended") throw new HttpError(400, "This package's season is over. Renew it, then change its prices.");
    if (e.status === "cancelled") throw new HttpError(400, "This package is cancelled. Bring it back, then change its prices.");
    const result = await db.transaction((tx) => changeRoundPrices(tx, { companyId, me, enrollmentId: e.id, kind: body.kind, wants: body.rounds }));
    // `changed`: rounds whose price changed, the work orders that took it, and the rounds already done (left as charged).
    return { ...(await enrollmentViews(companyId, { id: e.id }))[0], changed: result };
  });

  /**
   * What the property's lawn rounds would cost on another yard (the entire lawn, the front yard only or the back yard
   * only), from the price list for this property's sizes: offered beside today's prices when the yard is changed.
   */
  app.get<{ Params: { id: string }; Querystring: { yard?: string } }>("/enrollments/:id/yard-prices", async (req) => {
    const yard = (PACKAGE_YARDS as readonly string[]).includes(req.query.yard ?? "") ? (req.query.yard as PackageYard) : "inherit";
    const e = await findEnrollment(req.user.companyId, req.params.id);
    const [property] = await db.select().from(properties).where(eq(properties.id, e.propertyId));
    const [tpl] = e.packageId ? await db.select({ lawnArea: packages.lawnArea }).from(packages).where(eq(packages.id, e.packageId)) : [];
    const rows = await db.select({ r: propertyPackageRounds, l: packageLines }).from(propertyPackageRounds).innerJoin(packageLines, eq(packageLines.id, propertyPackageRounds.roundId))
      .where(eq(propertyPackageRounds.propertyPackageId, e.id)).orderBy(asc(packageLines.sortOrder));
    const svcIds = [...new Set(rows.map((x) => x.l.serviceTypeId).filter((x): x is string => !!x))];
    const services = svcIds.length ? await db.select().from(serviceTypes).where(inArray(serviceTypes.id, svcIds)) : [];
    const rounds = rows.filter((x) => x.r.included).map(({ r, l }) => {
      const s = services.find((x) => x.id === l.serviceTypeId);
      const lawnArea = followsYard(s) ? packageAreaForYard(yard) : r.lawnArea;
      const [line] = packageToLines([{ serviceTypeId: l.serviceTypeId, description: l.description, quantity: r.quantity, unitPriceCents: l.unitPriceCents, lawnArea, packageLawnArea: tpl?.lawnArea }], services as never, property ?? null);
      return { roundId: l.id, name: l.description, follows: followsYard(s), currentCents: seasonPrice(r), priceListCents: line.unitPriceCents };
    });
    // What the rounds follow when this package doesn't choose: the package's own area, else the property's master.
    const inherited = tpl?.lawnArea && tpl.lawnArea !== "whole" ? { lawnArea: tpl.lawnArea, source: "package" as const } : { lawnArea: property?.lawnArea ?? "whole", source: "property" as const };
    return { yard, inherited, sizes: { lawnSqFt: property?.lawnSqFt ?? null, frontSqFt: property?.frontSqFt ?? null, backSqFt: property?.backSqFt ?? null }, rounds };
  });

  /**
   * Changes the yard a property has its package on: the entire lawn, the front yard only or the back yard only. Its
   * lawn rounds (a round for the back yard already, like flea & tick, keeps its own) take it from now on and at every
   * renewal, and so do their work orders still to come (not done or invoiced): the size they're done on, the product
   * amounts and time worked out from it, and the wording ("(front yard only)") unless somebody reworded it. Prices
   * don't change here: they change with Edit prices, where the price list's prices for the new yard are offered.
   */
  app.put<{ Params: { id: string } }>("/enrollments/:id/yard", async (req) => {
    const { yard } = parse(packageYardSchema, req.body);
    const { companyId } = req.user;
    const e = await findEnrollment(companyId, req.params.id);
    if (e.status === "ended") throw new HttpError(400, "This package's season is over. Renew it, then change its yard.");
    if (e.status === "cancelled") throw new HttpError(400, "This package is cancelled. Bring it back, then change its yard.");
    const [property] = await db.select().from(properties).where(eq(properties.id, e.propertyId));
    if ((yard === "front" || yard === "back") && property && (yard === "front" ? property.frontSqFt : property.backSqFt) == null) {
      throw new HttpError(400, `This property has no ${yard === "front" ? "Front" : "Back"} Lawn ft yet. Measure it (or fill it in on the property) first, so the work is sized for that yard.`);
    }
    const [tpl] = e.packageId ? await db.select({ lawnArea: packages.lawnArea }).from(packages).where(eq(packages.id, e.packageId)) : [];
    const changed = await db.transaction(async (tx) => {
      const rows = await tx.select({ r: propertyPackageRounds, l: packageLines }).from(propertyPackageRounds).innerJoin(packageLines, eq(packageLines.id, propertyPackageRounds.roundId))
        .where(eq(propertyPackageRounds.propertyPackageId, e.id));
      const svcIds = [...new Set(rows.map((x) => x.l.serviceTypeId).filter((x): x is string => !!x))];
      const services = svcIds.length ? await tx.select().from(serviceTypes).where(inArray(serviceTypes.id, svcIds)) : [];
      const names = areaNames(await fieldsFor(companyId, "property"));
      let workOrders = 0;
      for (const { r, l } of rows) {
        const s = services.find((x) => x.id === l.serviceTypeId);
        if (!s || !followsYard(s)) continue;
        const want = packageAreaForYard(yard);
        if ((r.lawnArea ?? null) === want) continue;
        await tx.update(propertyPackageRounds).set({ lawnArea: want }).where(and(eq(propertyPackageRounds.propertyPackageId, e.id), eq(propertyPackageRounds.roundId, l.id)));
        // Its work orders still to come: the round's line takes the new size and wording.
        const open = await tx.select({ id: visits.id }).from(visits).where(and(eq(visits.propertyPackageId, e.id), eq(visits.packageRoundId, l.id), inArray(visits.status, ["open", "held"]), isNull(visits.invoiceId)));
        for (const v of open) {
          const [line] = await tx.select().from(visitLines).where(and(eq(visitLines.visitId, v.id), eq(visitLines.serviceTypeId, s.id))).orderBy(asc(visitLines.sortOrder)).limit(1);
          if (!line) continue;
          const resolved = resolveLawnArea({ propertyPackage: want, package: tpl?.lawnArea, service: s.defaultLawnArea, property: property?.lawnArea });
          const after = { lawnArea: resolved.lawnArea, lawnAreaSqFt: null };
          await tx.update(visitLines).set({ ...after, lawnAreaSource: resolved.source, description: rewordForArea(line.description, [s.name, s.invoiceDescription], line, after, names) }).where(eq(visitLines.id, line.id));
          await tx.update(visits).set({ updatedAt: new Date() }).where(eq(visits.id, v.id));
          workOrders += 1;
        }
      }
      await tx.update(propertyPackages).set({ updatedAt: new Date() }).where(eq(propertyPackages.id, e.id));
      return workOrders;
    });
    return { ...(await enrollmentViews(companyId, { id: e.id }))[0], workOrdersChanged: changed };
  });

  /** The price changes made on a property's package, newest first. */
  app.get<{ Params: { id: string } }>("/enrollments/:id/price-changes", async (req) => {
    const e = await findEnrollment(req.user.companyId, req.params.id);
    const rows = await db.select({ x: propertyPackagePriceChanges, first: employees.firstName, last: employees.lastName }).from(propertyPackagePriceChanges)
      .leftJoin(employees, eq(employees.id, propertyPackagePriceChanges.byId))
      .where(eq(propertyPackagePriceChanges.propertyPackageId, e.id)).orderBy(desc(propertyPackagePriceChanges.createdAt), asc(propertyPackagePriceChanges.roundName)).limit(200);
    return { items: rows.map(({ x, first, last }) => ({ id: x.id, round: x.roundName, kind: x.kind, fromCents: x.fromCents, toCents: x.toCents, regularFromCents: x.regularFromCents, regularToCents: x.regularToCents, everyone: !!x.runId, by: first ? `${first} ${last ?? ""}`.trim() : null, at: x.createdAt })) };
  });

  /**
   * Pause or cancel: the rounds still on the waiting list are taken off it, and kept. A pause puts them on hold, to go
   * back on the list when it's resumed; a cancel marks them Cancelled (with any that were on hold), to come back if the
   * package is brought back. Work orders that already have a date (or are done, or invoiced) stay; `stillScheduled`
   * says how many are left to look at.
   */
  const stop = (status: "paused" | "cancelled") => async (req: { user: { companyId: string; sub: string }; params: { id: string }; body?: unknown }) => {
    const { companyId, sub } = req.user;
    const e = await findEnrollment(companyId, req.params.id);
    if (e.status === "cancelled") throw new HttpError(400, "This package is already cancelled");
    if (e.status === "ended") throw new HttpError(400, "This package's season is over");
    if (e.status === "pending" && status === "paused") throw new HttpError(400, "It hasn't started: it goes on when the package is renewed. Cancel it instead if they're not coming back.");
    if (e.status === status) throw new HttpError(400, "This package is already paused");
    // Cancelling always says why (the same reasons as making a customer inactive), from when, and anything to add.
    const why = status === "cancelled" ? parse(cancelSchema, req.body ?? {}) : null;
    const effectiveDate = why ? why.effectiveDate ?? (await companyToday(companyId)) : null;
    const removed = await db.transaction(async (tx) => {
      if (why) {
        const reason = await cancelReasonFor(tx, companyId, why);
        const [row] = await tx.insert(cancellations).values({
          companyId, customerId: e.customerId, propertyId: e.propertyId, propertyPackageId: e.id, reasonId: reason.id, reasonLabel: reason.label, effectiveDate: effectiveDate!, comment: why.comment ?? null, byId: sub,
        }).returning({ id: cancellations.id });
        await tx.update(propertyPackages).set({ status, cancelledFrom: e.status, cancelledAt: new Date(), updatedAt: new Date() }).where(eq(propertyPackages.id, e.id));
        // Its waiting rounds are kept, marked Cancelled, to come back with the package if it's brought back.
        const waiting = (await tx.select({ id: visits.id }).from(visits).where(or(waitingOnly(e.id), onHold(e.id)))).map((v) => v.id);
        await cancelVisits(tx, waiting, row.id);
        return waiting.length;
      }
      await tx.update(propertyPackages).set({ status, pausedAt: new Date(), updatedAt: new Date() }).where(eq(propertyPackages.id, e.id));
      // Its waiting rounds are kept on hold: the same work orders, notes and prices, go back on the list when it's resumed.
      const waiting = (await tx.select({ id: visits.id }).from(visits).where(waitingOnly(e.id))).map((v) => v.id);
      await holdVisits(tx, waiting);
      return waiting.length;
    });
    const [{ n }] = await db.select({ n: sql<number>`count(*)::int` }).from(visits).where(and(eq(visits.propertyPackageId, e.id), inArray(visits.status, ["open", "on_site"])));
    return { ...(await enrollmentViews(companyId, { id: e.id }))[0], removed, stillScheduled: n };
  };
  app.post<{ Params: { id: string } }>("/enrollments/:id/pause", stop("paused"));
  app.post<{ Params: { id: string } }>("/enrollments/:id/cancel", stop("cancelled"));

  /**
   * Back on. The rounds put on hold by the pause go back on the waiting list as they were: the same work orders, with
   * their notes, prices and numbers. A round whose months ended while it was paused stays on hold (it isn't done late
   * unless somebody asks: "Put on the waiting list" on the work order). An included round with no work order at all
   * (one paused before work orders were kept) gets a new one, as long as its months haven't ended.
   */
  app.post<{ Params: { id: string } }>("/enrollments/:id/resume", async (req) => {
    const { companyId, sub: me } = req.user;
    const e = await findEnrollment(companyId, req.params.id);
    if (e.status !== "paused") throw new HttpError(400, "Only a paused package can be resumed");
    const today = await companyToday(companyId);
    const created = await db.transaction(async (tx) => {
      await tx.update(propertyPackages).set({ status: "active", pausedAt: null, updatedAt: new Date() }).where(eq(propertyPackages.id, e.id));
      const rounds = await tx.select({ r: propertyPackageRounds, round: packageLines }).from(propertyPackageRounds).innerJoin(packageLines, eq(packageLines.id, propertyPackageRounds.roundId))
        .where(and(eq(propertyPackageRounds.propertyPackageId, e.id), eq(propertyPackageRounds.included, true))).orderBy(asc(packageLines.sortOrder));
      const mine = await tx.select({ id: visits.id, roundId: visits.packageRoundId, status: visits.status, billing: visits.billing, releaseOn: visits.releaseOn, dueBy: visits.dueBy }).from(visits).where(and(eq(visits.propertyPackageId, e.id), ne(visits.status, "cancelled")));
      // Billed by a level billing agreement only while that's running (as a round made new would be).
      const level = await liveAgreement(tx, e.levelAgreementId);
      const windows = new Map(rounds.map(({ r, round }) => [round.id, inSeason(round, r)]));
      let restored = 0, stillHeld = 0;
      for (const v of mine.filter((x) => x.status === "held")) {
        const w = v.roundId ? windows.get(v.roundId) : undefined;
        // One being done late when the package was paused (no window, due now) goes back the same way.
        const late = !v.releaseOn && !v.dueBy;
        // Its months are over (or the round isn't this property's any more): it stays on hold, for the office to decide.
        if (!w || (!late && roundMissed(w, today))) { stillHeld++; continue; }
        // Back as it was. Its window and who it's for follow the package as it is now (dates or the bill-to may have changed meanwhile).
        const billed = v.billing === "none" ? {} : { billing: level ? "level" : "invoice", levelAgreementId: level };
        await tx.update(visits).set({ status: "open", customerId: e.customerId, ...(late ? {} : { releaseOn: w.startDate, dueBy: w.endDate }), ...billed, updatedAt: new Date() }).where(eq(visits.id, v.id));
        restored++;
      }
      const have = new Set(mine.map((v) => v.roundId));
      const items = rounds.map(({ r, round }) => ({ r, round: inSeason(round, r) })).filter(({ r, round }) => !have.has(round.id) && !roundMissed(round, today) && seasonPrice(r) != null)
        .map(({ r, round }) => ({ round, quantity: r.quantity, unitPriceCents: seasonPrice(r)!, budgetedHours: r.budgetedHours, missed: false, treatedArea: r.treatedArea }));
      const made = await makeRoundVisits(tx, { companyId, me, enrollment: { ...e, status: "active" }, items });
      return { created: restored + made, restored, stillHeld };
    });
    // `created`: rounds back on the waiting list (the ones held, and any made new). `stillHeld`: left on hold, their months over.
    return { ...(await enrollmentViews(companyId, { id: e.id }))[0], ...created };
  });

  /**
   * Renew one whose season is over (from the Call to renew list, or any not renewed): next season's, with the same
   * rounds and prices, each round on the waiting list.
   */
  app.post<{ Params: { id: string } }>("/enrollments/:id/renew", async (req) => {
    const { companyId, sub: me } = req.user;
    const old = await findEnrollment(companyId, req.params.id);
    if (old.status !== "ended") throw new HttpError(400, "Only a package whose season is over can be renewed");
    const [after] = await db.select({ id: propertyPackages.id }).from(propertyPackages).where(eq(propertyPackages.renewedFromId, old.id));
    if (after) throw new HttpError(400, "It's renewed already");
    const [pkg] = old.packageId ? await db.select().from(packages).where(eq(packages.id, old.packageId)) : [];
    if (!pkg) throw new HttpError(400, "That package has been deleted. Add a package to the property instead.");
    const today = await companyToday(companyId);
    const r = await db.transaction(async (tx) => {
      const rounds = await tx.select().from(packageLines).where(eq(packageLines.packageId, pkg.id)).orderBy(asc(packageLines.sortOrder));
      return renewEnrollment(tx, { companyId, me, old, target: pkg, targetRounds: rounds, today });
    });
    return { ...(await enrollmentViews(companyId, { id: r.id }))[0], created: r.created, missed: r.missed };
  });

  /** Called, and they're not renewing: off the list (and set to Do not renew). */
  app.post<{ Params: { id: string } }>("/enrollments/:id/no-renew", async (req) => {
    const { companyId } = req.user;
    const e = await findEnrollment(companyId, req.params.id);
    if (e.status !== "ended") throw new HttpError(400, "Its season isn't over");
    await db.update(propertyPackages).set({ callToRenew: false, renewal: "none", updatedAt: new Date() }).where(eq(propertyPackages.id, e.id));
    return (await enrollmentViews(companyId, { id: e.id }))[0];
  });
};

export default routes;
