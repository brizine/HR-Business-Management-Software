import { and, asc, desc, eq, inArray, isNotNull, isNull, ne, sql } from "drizzle-orm";
import {
  TRIP_CHARGE_LABEL, customerName, formatAddress, formatDay, lineAmount, lineSqFt, normalizeRule, packageToLines, priceFor, roundMissed, visitNumber,
  type BringBackInput, type BringBackItem, type BringBackPrices, type BringBackResult, type VisitTemplate,
} from "@crewdesk/shared";
import { cancellations, customers, packageLines, packages, properties, propertyAssignments, propertyPackageRounds, propertyPackages, serviceTypes, visitLines, visitSeries, visits } from "../db/schema";
import { inSeason, makeRoundVisits, overlaps, seasonsOn, span } from "../routes/packages";
import type { Tx } from "./crm";
import { HttpError } from "./errors";
import { companyToday } from "./payRates";
import { startAgain } from "./visitSeries";

/**
 * Bringing back what was cancelled with a customer, a property or a package (lib/cancelling.ts keeps it): the office
 * picks from a list, and each thing comes back at the price it had or at today's.
 *
 *  - A package restarts with the rounds still to come (a round whose window has passed stays cancelled). Where it can,
 *    the same package carries on. When the property has a new bill-to customer, or its season is over and the package
 *    has been renewed, it starts as a new package (the cancelled one stays, as history).
 *  - A one-off work order goes back on the waiting list as it was: lines, prices, notes, photos. Its old day isn't kept.
 *  - A repeating work order carries on: the ones that were still ahead go back on their days, or it starts again from
 *    today when none are.
 *
 * Nothing comes back by itself. A property that was inactive is made active when something at it comes back.
 */

/** A customer's own, or everything at one property (whoever it was for). */
export type BringBackScope = { companyId: string; customerId?: string; propertyId?: string };

type Customer = typeof customers.$inferSelect;
type Property = typeof properties.$inferSelect;
type Service = typeof serviceTypes.$inferSelect;
type Enrollment = typeof propertyPackages.$inferSelect;
type Round = typeof packageLines.$inferSelect;
type Visit = typeof visits.$inferSelect;
type Line = typeof visitLines.$inferSelect;
type Series = typeof visitSeries.$inferSelect;
type Why = { reason: string | null; effectiveDate: string | null };

interface Ctx {
  tx: Tx; scope: BringBackScope; today: string;
  /** Applying (not just listing): everyone it's for must really be active by now. */
  strict: boolean;
  customers: Map<string, Customer>; properties: Map<string, Property>; billTo: Map<string, string | null>; services: Map<string, Service>;
}

const uniq = <T,>(xs: (T | null | undefined)[]) => [...new Set(xs.filter((x): x is T => x != null))];

/** Loads the customers, properties (with who pays for each now) and services the items need, once. */
async function need(ctx: Ctx, o: { customerIds?: (string | null)[]; propertyIds?: (string | null)[]; serviceIds?: (string | null)[] }) {
  const { tx } = ctx;
  const props = uniq(o.propertyIds ?? []).filter((id) => !ctx.properties.has(id));
  if (props.length) {
    for (const p of await tx.select().from(properties).where(inArray(properties.id, props))) ctx.properties.set(p.id, p);
    const bills = await tx.select({ propertyId: propertyAssignments.propertyId, customerId: propertyAssignments.customerId }).from(propertyAssignments)
      .where(and(inArray(propertyAssignments.propertyId, props), eq(propertyAssignments.role, "bill_to"), isNull(propertyAssignments.endDate)));
    for (const id of props) ctx.billTo.set(id, bills.find((b) => b.propertyId === id)?.customerId ?? null);
  }
  const custs = uniq([...(o.customerIds ?? []), ...ctx.billTo.values()]).filter((id) => !ctx.customers.has(id));
  if (custs.length) for (const c of await tx.select().from(customers).where(inArray(customers.id, custs))) ctx.customers.set(c.id, c);
  const svcs = uniq(o.serviceIds ?? []).filter((id) => !ctx.services.has(id));
  if (svcs.length) for (const s of await tx.select().from(serviceTypes).where(inArray(serviceTypes.id, svcs))) ctx.services.set(s.id, s);
}

/** Active, or (while only listing) the customer being reactivated right now. */
const active = (ctx: Ctx, id: string | null | undefined) => {
  const c = id ? ctx.customers.get(id) : undefined;
  if (!c) return false;
  return c.status !== "cancelled" || (!ctx.strict && id === ctx.scope.customerId);
};
const nameOf = (ctx: Ctx, id: string | null | undefined) => { const c = id ? ctx.customers.get(id) : undefined; return c ? customerName(c) : "Its customer"; };

/** Who a work order comes back for: its own customer, or (when they're inactive) whoever pays for the property now. */
function targetFor(ctx: Ctx, ownerId: string, propertyId: string | null): { id: string } | { blocked: string } {
  if (active(ctx, ownerId)) return { id: ownerId };
  const bill = propertyId ? ctx.billTo.get(propertyId) : null;
  if (bill && bill !== ownerId && active(ctx, bill)) return { id: bill };
  return { blocked: `${nameOf(ctx, ownerId)} is inactive. Reactivate them first.` };
}

const propertyView = (ctx: Ctx, id: string | null) => {
  const p = id ? ctx.properties.get(id) : undefined;
  return p ? { id: p.id, address: formatAddress(p), inactive: p.status === "cancelled" } : null;
};
const customerView = (ctx: Ctx, id: string) => ({ id, name: nameOf(ctx, id) });
const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

/** Today's price for one line of a work order: its service's price for the part of the lawn it covers (the old price when that can't be told). */
function todaysLinePrice(ctx: Ctx, l: { serviceTypeId: string | null; unitPriceCents: number; lawnArea?: string | null; lawnAreaSqFt?: number | null }, propertyId: string | null) {
  const s = l.serviceTypeId ? ctx.services.get(l.serviceTypeId) : undefined;
  if (!s) return l.unitPriceCents;
  const p = propertyId ? ctx.properties.get(propertyId) : undefined;
  return priceFor(s as never, lineSqFt({ lawnArea: (l.lawnArea ?? "whole") as never, lawnAreaSqFt: l.lawnAreaSqFt ?? null }, p ?? null)) ?? l.unitPriceCents;
}

/** Today's price for a package round at a property: the round's own rate, or its service's price for the lawn (the old price when that can't be told). */
function todaysRoundPrice(ctx: Ctx, round: Round, quantity: number, propertyId: string, old: number | null, lawnArea: string | null = null) {
  const s = round.serviceTypeId ? ctx.services.get(round.serviceTypeId) : undefined;
  const [line] = packageToLines([{ serviceTypeId: round.serviceTypeId, description: round.description, quantity, budgetedHours: round.budgetedHours, unitPriceCents: round.unitPriceCents, lawnArea }], s ? [s as never] : [], ctx.properties.get(propertyId) ?? null);
  return line.unitPriceCents ?? old;
}

async function whysFor(tx: Tx, ids: (string | null)[]) {
  const want = uniq(ids);
  const rows = want.length ? await tx.select().from(cancellations).where(inArray(cancellations.id, want)) : [];
  return new Map(rows.map((r) => [r.id, { reason: r.reasonLabel, effectiveDate: r.effectiveDate } as Why]));
}

/* ───────────── Packages ───────────── */

type RoundPlan = {
  round: Round; quantity: number; oldCents: number; currentCents: number; budgetedHours: number | null; treatedArea: string | null; lawnArea: string | null;
  /** Its work order that was cancelled with the package (the same package carrying on brings it back; a new one copies its notes). */
  was: { id: string; notes: string | null } | null;
};
type RoundPick = { round: Round; included: boolean; quantity: number; oldCents: number | null; currentCents: number | null; budgetedHours: number | null; treatedArea: string | null; lawnArea: string | null };
interface PackagePlan {
  item: BringBackItem; e: Enrollment;
  /** "same": the cancelled package carries on. "pending": it waits for the renewal again. "new": a new one for the bill-to now, on the package's dates now. */
  mode: "same" | "pending" | "new";
  billTo: string;
  /** The rounds that go back on the waiting list. */
  rounds: RoundPlan[];
  /** Every round of the package as this property gets it (a new one's settings). */
  picks: RoundPick[];
  pkg: typeof packages.$inferSelect | null;
}

async function packagePlans(ctx: Ctx, only?: string[]): Promise<PackagePlan[]> {
  const { tx, scope, today } = ctx;
  const where = [eq(propertyPackages.companyId, scope.companyId), eq(propertyPackages.status, "cancelled")];
  if (scope.customerId) where.push(eq(propertyPackages.customerId, scope.customerId));
  if (scope.propertyId) where.push(eq(propertyPackages.propertyId, scope.propertyId));
  if (only) where.push(inArray(propertyPackages.id, only.length ? only : ["00000000-0000-0000-0000-000000000000"]));
  let es = await tx.select().from(propertyPackages).where(and(...where)).orderBy(desc(propertyPackages.cancelledAt)).limit(200);
  if (!es.length) return [];
  // One that was brought back as a new package is history now.
  const after = await tx.select({ from: propertyPackages.renewedFromId }).from(propertyPackages).where(and(inArray(propertyPackages.renewedFromId, es.map((e) => e.id)), ne(propertyPackages.status, "cancelled")));
  es = es.filter((e) => !after.some((a) => a.from === e.id));
  if (!es.length) return [];
  const ids = es.map((e) => e.id);
  const pkgIds = uniq(es.map((e) => e.packageId));
  const pkgs = pkgIds.length ? await tx.select().from(packages).where(inArray(packages.id, pkgIds)) : [];
  const lines = pkgIds.length ? await tx.select().from(packageLines).where(inArray(packageLines.packageId, pkgIds)).orderBy(asc(packageLines.sortOrder)) : [];
  const settings = await tx.select().from(propertyPackageRounds).where(inArray(propertyPackageRounds.propertyPackageId, ids));
  const made = await tx.select({ id: visits.id, status: visits.status, notes: visits.notes, propertyPackageId: visits.propertyPackageId, packageRoundId: visits.packageRoundId })
    .from(visits).where(inArray(visits.propertyPackageId, ids)).orderBy(desc(visits.cancelledAt));
  const whyRows = await tx.select().from(cancellations).where(inArray(cancellations.propertyPackageId, ids)).orderBy(desc(cancellations.createdAt));
  await need(ctx, { customerIds: es.map((e) => e.customerId), propertyIds: es.map((e) => e.propertyId), serviceIds: lines.map((l) => l.serviceTypeId) });

  const plans: PackagePlan[] = [];
  for (const e of es) {
    const pkg = pkgs.find((p) => p.id === e.packageId) ?? null;
    const rounds = lines.filter((l) => l.packageId === e.packageId);
    const mine = settings.filter((s) => s.propertyPackageId === e.id);
    const billTo = ctx.billTo.get(e.propertyId) ?? null;
    const why = whyRows.find((w) => w.propertyPackageId === e.id);
    const visitsOf = (roundId: string) => made.filter((v) => v.propertyPackageId === e.id && v.packageRoundId === roundId);
    // Each round as this property had it: its own season's window, and what it paid.
    const own = rounds.map((round) => ({ round, s: mine.find((s) => s.roundId === round.id) })).filter((x): x is { round: Round; s: (typeof mine)[number] } => !!x.s)
      .map(({ round, s }) => ({ round: inSeason(round, s), s }));
    const years = own.flatMap((x) => [x.round.startDate, x.round.endDate]).filter((d): d is string => !!d).map((d) => d.slice(0, 4)).sort();
    const season = years.length ? (years[0] === years[years.length - 1] ? years[0] : `${years[0]}–${years[years.length - 1]}`) : null;

    let blocked: string | null = null;
    let mode: PackagePlan["mode"] = "same";
    let back: RoundPlan[] = [];
    let picks: RoundPick[] = [];
    let comes = "";
    const plan = (x: { round: Round; quantity: number; unit: number; budgetedHours: number | null; treatedArea: string | null; lawnArea: string | null }): RoundPlan => {
      const was = visitsOf(x.round.id).find((v) => v.status === "cancelled");
      return { round: x.round, quantity: x.quantity, oldCents: x.unit, currentCents: todaysRoundPrice(ctx, x.round, x.quantity, e.propertyId, x.unit, x.lawnArea) ?? x.unit, budgetedHours: x.budgetedHours, treatedArea: x.treatedArea, lawnArea: x.lawnArea, was: was ? { id: was.id, notes: was.notes } : null };
    };

    if (!pkg) blocked = "That package has been deleted. Add a package to the property instead.";
    else if (!pkg.active) blocked = `${pkg.name} is inactive now. Add a package to the property instead.`;
    else if (!billTo) blocked = "The property has no bill-to customer now.";
    else if (!active(ctx, billTo)) blocked = `${nameOf(ctx, billTo)} is inactive. Reactivate them first.`;
    else if (e.cancelledFrom === "pending") {
      // Next season's, accepted early: it waits for the package's renewal again.
      mode = "pending";
      const [queued] = await tx.select({ id: propertyPackages.id }).from(propertyPackages).where(and(eq(propertyPackages.propertyId, e.propertyId), eq(propertyPackages.packageId, pkg.id), eq(propertyPackages.status, "pending")));
      if (billTo !== e.customerId) blocked = "It hadn't started, and the property has a new bill-to customer. Add the package to the property instead.";
      else if (queued) blocked = `This property is already waiting to go on ${pkg.name} when it's renewed.`;
      else {
        back = own.filter((x) => x.s.included && x.s.unitPriceCents != null).map((x) => plan({ round: x.round, quantity: x.s.quantity, unit: x.s.unitPriceCents!, budgetedHours: x.s.budgetedHours, treatedArea: x.s.treatedArea, lawnArea: x.s.lawnArea }));
        comes = `Waits again for ${pkg.name} to be renewed, then its ${plural(back.length, "round")} go on the waiting list.`;
      }
    } else {
      const left = own.filter((x) => x.s.included && x.s.unitPriceCents != null && !roundMissed(x.round, today));
      const passed = own.filter((x) => x.s.included && x.s.unitPriceCents != null && roundMissed(x.round, today)).length;
      if (billTo === e.customerId && left.length) {
        mode = "same";
        const dup = (await seasonsOn(tx, e.propertyId, pkg.id)).find((x) => overlaps(x, span(own.map((o) => o.round))));
        if (dup) blocked = `This property is already on ${pkg.name}.`;
        // A round that kept its work order (it had a day, or it's done) carries on with that one.
        // The price it had: this season's (a temporary price it was on is kept with it).
        back = left.filter((x) => !visitsOf(x.round.id).some((v) => v.status !== "cancelled"))
          .map((x) => plan({ round: x.round, quantity: x.s.quantity, unit: (x.s.seasonPriceCents ?? x.s.unitPriceCents)!, budgetedHours: x.s.budgetedHours, treatedArea: x.s.treatedArea, lawnArea: x.s.lawnArea }));
        comes = back.length ? `${plural(back.length, "round")} back on the waiting list.` : "Runs again. Its rounds still to come already have work orders.";
        if (passed) comes += ` ${plural(passed, "round has", "rounds have")} passed and ${passed === 1 ? "stays" : "stay"} cancelled.`;
      } else {
        // A new package for whoever pays for the property now, on the package's dates now (next season's once it's renewed).
        mode = "new";
        picks = rounds.map((round) => {
          const s = mine.find((x) => x.roundId === round.id);
          if (s) return { round, included: s.included, quantity: s.quantity, oldCents: s.unitPriceCents, currentCents: todaysRoundPrice(ctx, round, s.quantity, e.propertyId, s.unitPriceCents, s.lawnArea), budgetedHours: s.budgetedHours, treatedArea: s.treatedArea, lawnArea: s.lawnArea };
          // A round added to the package since: priced for this lawn (left out when it can't be).
          const price = todaysRoundPrice(ctx, round, 1, e.propertyId, null);
          return { round, included: price != null, quantity: 1, oldCents: price, currentCents: price, budgetedHours: round.budgetedHours, treatedArea: null, lawnArea: null };
        });
        const next = picks.filter((x) => x.included && x.oldCents != null && !roundMissed(x.round, today));
        const dup = (await seasonsOn(tx, e.propertyId, pkg.id)).find((x) => overlaps(x, span(rounds)));
        if (!next.length) blocked = `Its season is over. Renew ${pkg.name} for next season first (Resources → Packages), or add a package to the property.`;
        else if (dup) blocked = `This property is already on ${pkg.name}.`;
        back = next.map((x) => plan({ round: x.round, quantity: x.quantity, unit: x.oldCents!, budgetedHours: x.budgetedHours, treatedArea: x.treatedArea, lawnArea: x.lawnArea }));
        comes = billTo !== e.customerId
          ? `Starts again for ${nameOf(ctx, billTo)}: ${plural(back.length, "round")} on the waiting list.`
          : `Starts again for the season the package is on now: ${plural(back.length, "round")} on the waiting list.`;
      }
    }

    const item: BringBackItem = {
      kind: "package", id: e.id, title: e.packageName, detail: season ? `${season} season` : null,
      property: propertyView(ctx, e.propertyId), customer: customerView(ctx, e.customerId),
      cancelled: { reason: why?.reasonLabel ?? null, effectiveDate: why?.effectiveDate ?? null, at: e.cancelledAt?.toISOString() ?? null },
      wasOn: null, notes: e.notes,
      lines: back.map((r) => ({ description: r.round.description, quantity: r.quantity, oldCents: r.oldCents, currentCents: r.currentCents })),
      oldCents: back.reduce((s, r) => s + lineAmount({ quantity: r.quantity, unitPriceCents: r.oldCents }), 0),
      currentCents: back.reduce((s, r) => s + lineAmount({ quantity: r.quantity, unitPriceCents: r.currentCents }), 0),
      comes: blocked ? "" : comes, blocked,
    };
    plans.push({ item, e, mode, billTo: billTo ?? e.customerId, rounds: back, picks, pkg });
  }
  return plans;
}

/** One line of a work order at a new price, and the work order's total after it. */
async function repriceLines(ctx: Ctx, visitId: string, propertyId: string | null, lines?: Line[]) {
  const { tx } = ctx;
  const all = lines ?? (await tx.select().from(visitLines).where(eq(visitLines.visitId, visitId)));
  let total = 0;
  for (const l of all) {
    const unit = todaysLinePrice(ctx, l, propertyId);
    const amountCents = lineAmount({ quantity: l.quantity, unitPriceCents: unit });
    total += amountCents;
    if (unit !== l.unitPriceCents) await tx.update(visitLines).set({ unitPriceCents: unit, amountCents }).where(eq(visitLines.id, l.id));
  }
  await tx.update(visits).set({ totalCents: total }).where(eq(visits.id, visitId));
}

/** What a cancelled work order loses when it comes back. */
const UNCANCEL = { status: "open", cancelledAt: null, cancelledFromDate: null, cancellationId: null, startedAt: null } as const;

async function restartPackage(ctx: Ctx, p: PackagePlan, prices: BringBackPrices, me: string) {
  const { tx, scope, today } = ctx;
  const { e } = p;
  const now = new Date();
  const price = (r: { oldCents: number; currentCents: number }) => (prices === "current" ? r.currentCents : r.oldCents);
  let rounds = 0;
  if (p.mode === "pending") {
    await tx.update(propertyPackages).set({ status: "pending", cancelledAt: null, cancelledFrom: null, updatedAt: now }).where(eq(propertyPackages.id, e.id));
    for (const r of p.rounds) if (price(r) !== r.oldCents) await tx.update(propertyPackageRounds).set({ unitPriceCents: price(r) }).where(and(eq(propertyPackageRounds.propertyPackageId, e.id), eq(propertyPackageRounds.roundId, r.round.id)));
  } else if (p.mode === "same") {
    await tx.update(propertyPackages).set({ status: "active", pausedAt: null, cancelledAt: null, cancelledFrom: null, updatedAt: now }).where(eq(propertyPackages.id, e.id));
    const fresh: RoundPlan[] = [];
    for (const r of p.rounds) {
      // Today's price is its regular price from now on (and ends a temporary one).
      if (price(r) !== r.oldCents) await tx.update(propertyPackageRounds).set({ unitPriceCents: price(r), seasonPriceCents: null }).where(and(eq(propertyPackageRounds.propertyPackageId, e.id), eq(propertyPackageRounds.roundId, r.round.id)));
      if (!r.was) { fresh.push(r); continue; }
      // Its own work order comes back as it was, on the waiting list in the round's window.
      await tx.update(visits).set({ ...UNCANCEL, date: null, endDate: null, waitingSince: now, backReason: "Brought back", releaseOn: r.round.startDate, dueBy: r.round.endDate, updatedAt: now }).where(eq(visits.id, r.was.id));
      if (price(r) !== r.oldCents) {
        const lines = await tx.select().from(visitLines).where(eq(visitLines.visitId, r.was.id)).orderBy(asc(visitLines.sortOrder));
        const line = lines.find((l) => l.serviceTypeId === r.round.serviceTypeId && l.description !== TRIP_CHARGE_LABEL) ?? lines[0];
        if (line) {
          const amountCents = lineAmount({ quantity: line.quantity, unitPriceCents: price(r) });
          await tx.update(visitLines).set({ unitPriceCents: price(r), amountCents }).where(eq(visitLines.id, line.id));
          await tx.update(visits).set({ totalCents: lines.reduce((s, l) => s + (l.id === line.id ? amountCents : l.amountCents), 0) }).where(eq(visits.id, r.was.id));
        }
      }
      rounds += 1;
    }
    rounds += await makeRoundVisits(tx, {
      companyId: scope.companyId, me, enrollment: { ...e, status: "active" },
      items: fresh.map((r) => ({ round: r.round, quantity: r.quantity, unitPriceCents: price(r), budgetedHours: r.budgetedHours, missed: false, treatedArea: r.treatedArea, lawnArea: r.lawnArea })),
    });
  } else {
    // A new one for whoever pays for the property now, with what this one had. This one stays cancelled, as history.
    const [n] = await tx.insert(propertyPackages).values({
      companyId: scope.companyId, propertyId: e.propertyId, customerId: p.billTo, packageId: p.pkg!.id, packageName: p.pkg!.name, renewal: e.renewal, crewId: e.crewId, notes: e.notes,
      startedOn: today, createdById: me, renewedFromId: e.id,
    }).returning();
    const coming = new Map(p.rounds.map((r) => [r.round.id, r]));
    await tx.insert(propertyPackageRounds).values(p.picks.map((x) => {
      const r = coming.get(x.round.id);
      return {
        propertyPackageId: n.id, roundId: x.round.id, included: x.included, quantity: x.quantity, budgetedHours: x.budgetedHours, treatedArea: x.treatedArea, lawnArea: x.lawnArea,
        // Today's price only on the rounds still to come: the ones that have passed keep what they were.
        unitPriceCents: r ? price(r) : x.oldCents, startDate: x.round.startDate, endDate: x.round.endDate,
      };
    }));
    rounds += await makeRoundVisits(tx, {
      companyId: scope.companyId, me, enrollment: n,
      items: p.rounds.map((r) => ({ round: r.round, quantity: r.quantity, unitPriceCents: price(r), budgetedHours: r.budgetedHours, missed: false, treatedArea: r.treatedArea, lawnArea: r.lawnArea })),
    });
    // The notes on the round's cancelled work order go with the new one.
    for (const r of p.rounds) {
      if (r.was?.notes && r.was.notes !== r.round.notes) await tx.update(visits).set({ notes: r.was.notes }).where(and(eq(visits.propertyPackageId, n.id), eq(visits.packageRoundId, r.round.id)));
    }
  }
  await tx.update(cancellations).set({ reactivatedAt: now, reactivatedById: me }).where(and(eq(cancellations.propertyPackageId, e.id), isNull(cancellations.reactivatedAt)));
  return rounds;
}

/* ───────────── One-off work orders ───────────── */

interface VisitPlan { item: BringBackItem; v: Visit; lines: Line[]; target: string | null }

async function workOrderPlans(ctx: Ctx, only?: string[]): Promise<VisitPlan[]> {
  const { tx, scope } = ctx;
  // Not a package's round (it comes back with its package) and not one of a repeating work order's.
  const where = [eq(visits.companyId, scope.companyId), eq(visits.status, "cancelled"), isNull(visits.propertyPackageId), isNull(visits.seriesId)];
  if (scope.customerId) where.push(eq(visits.customerId, scope.customerId));
  if (scope.propertyId) where.push(eq(visits.propertyId, scope.propertyId));
  if (only) where.push(inArray(visits.id, only.length ? only : ["00000000-0000-0000-0000-000000000000"]));
  const rows = await tx.select().from(visits).where(and(...where)).orderBy(desc(visits.cancelledAt), asc(visits.number)).limit(500);
  if (!rows.length) return [];
  const lines = await tx.select().from(visitLines).where(inArray(visitLines.visitId, rows.map((v) => v.id))).orderBy(asc(visitLines.sortOrder));
  const whys = await whysFor(tx, rows.map((v) => v.cancellationId));
  await need(ctx, { customerIds: rows.map((v) => v.customerId), propertyIds: rows.map((v) => v.propertyId), serviceIds: lines.map((l) => l.serviceTypeId) });
  return rows.map((v) => {
    const mine = lines.filter((l) => l.visitId === v.id);
    const t = targetFor(ctx, v.customerId, v.propertyId);
    const why = v.cancellationId ? whys.get(v.cancellationId) : undefined;
    const shown = mine.map((l) => ({ description: l.description, quantity: l.quantity, oldCents: l.unitPriceCents, currentCents: todaysLinePrice(ctx, l, v.propertyId) }));
    const item: BringBackItem = {
      kind: "workOrder", id: v.id, title: v.title, detail: visitNumber(v.number),
      property: propertyView(ctx, v.propertyId), customer: customerView(ctx, v.customerId),
      cancelled: { reason: why?.reason ?? null, effectiveDate: why?.effectiveDate ?? null, at: v.cancelledAt?.toISOString() ?? null },
      wasOn: v.cancelledFromDate, notes: v.notes, lines: shown,
      oldCents: shown.reduce((s, l) => s + lineAmount({ quantity: l.quantity, unitPriceCents: l.oldCents }), 0),
      currentCents: shown.reduce((s, l) => s + lineAmount({ quantity: l.quantity, unitPriceCents: l.currentCents }), 0),
      comes: "blocked" in t ? "" : `Back on the waiting list${t.id !== v.customerId ? `, for ${nameOf(ctx, t.id)}` : ""}.`,
      blocked: "blocked" in t ? t.blocked : null,
    };
    return { item, v, lines: mine, target: "id" in t ? t.id : null };
  });
}

async function restoreWorkOrder(ctx: Ctx, p: VisitPlan, prices: BringBackPrices) {
  const { tx, today } = ctx;
  const { v } = p;
  const now = new Date();
  await tx.update(visits).set({
    ...UNCANCEL, customerId: p.target!, date: null, endDate: null, startTime: null, endTime: null, waitingSince: now, backReason: "Brought back",
    // A window that's over would only make it late the moment it's back.
    releaseOn: v.releaseOn && v.releaseOn < today ? null : v.releaseOn, dueBy: v.dueBy && v.dueBy < today ? null : v.dueBy, updatedAt: now,
  }).where(eq(visits.id, v.id));
  if (prices === "current") await repriceLines(ctx, v.id, v.propertyId, p.lines);
}

/* ───────────── Repeating work orders ───────────── */

interface SeriesPlan {
  item: BringBackItem; s: Series; target: string | null;
  /** Its cancelled work orders whose day is still ahead: they go back on those days. */
  ahead: { id: string; date: string }[];
}

const seriesPropertyId = sql<string | null>`${visitSeries.template}->'fields'->>'propertyId'`;

async function seriesPlans(ctx: Ctx, only?: string[]): Promise<SeriesPlan[]> {
  const { tx, scope, today } = ctx;
  const where = [eq(visitSeries.companyId, scope.companyId), isNotNull(visitSeries.stoppedAt), isNotNull(visitSeries.cancellationId)];
  if (scope.customerId) where.push(eq(visitSeries.customerId, scope.customerId));
  if (scope.propertyId) where.push(sql`${seriesPropertyId} = ${scope.propertyId}`);
  if (only) where.push(inArray(visitSeries.id, only.length ? only : ["00000000-0000-0000-0000-000000000000"]));
  const rows = await tx.select().from(visitSeries).where(and(...where)).orderBy(desc(visitSeries.stoppedAt)).limit(200);
  if (!rows.length) return [];
  const ids = rows.map((s) => s.id);
  const occ = await tx.select({ id: visits.id, seriesId: visits.seriesId, status: visits.status, was: visits.cancelledFromDate }).from(visits).where(and(eq(visits.companyId, scope.companyId), inArray(visits.seriesId, ids)));
  const whys = await whysFor(tx, rows.map((s) => s.cancellationId));
  await need(ctx, {
    customerIds: rows.map((s) => s.customerId ?? s.template.fields.customerId), propertyIds: rows.map((s) => s.template.fields.propertyId),
    serviceIds: rows.flatMap((s) => s.template.lines.map((l) => l.serviceTypeId)),
  });
  return rows.map((s) => {
    const owner = s.customerId ?? s.template.fields.customerId;
    const propertyId = s.template.fields.propertyId;
    const t = targetFor(ctx, owner, propertyId);
    const mine = occ.filter((v) => v.seriesId === s.id);
    const ahead = mine.filter((v) => v.status === "cancelled" && v.was && v.was >= today).map((v) => ({ id: v.id, date: v.was! })).sort((a, b) => a.date.localeCompare(b.date));
    const rule = normalizeRule(s.startDate, s.rule);
    const left = rule.end === "count" ? Math.max(0, (rule.count ?? 0) - mine.filter((v) => v.status !== "cancelled").length) : null;
    let blocked: string | null = "blocked" in t ? t.blocked : null;
    let comes = "";
    if (ahead.length) comes = `${plural(ahead.length, "work order")} back on ${ahead.length === 1 ? "its day" : "their days"}, from ${formatDay(ahead[0].date!)}.`;
    else if (s.pausedAt) comes = "Stays paused. Resume it when they're ready.";
    else if (rule.end === "date" && rule.until && rule.until < today) blocked ??= `It ended on ${rule.until}. Make a new repeating work order instead.`;
    else if (left === 0) blocked ??= "All of its work orders were done. Make a new repeating work order instead.";
    else comes = `Starts again from today (${s.label}).`;
    const why = s.cancellationId ? whys.get(s.cancellationId) : undefined;
    const shown = s.template.lines.filter((l) => !(l.serviceTypeId == null && l.description === TRIP_CHARGE_LABEL))
      .map((l) => ({ description: l.description, quantity: l.quantity, oldCents: l.unitPriceCents, currentCents: todaysLinePrice(ctx, l, propertyId) }));
    const item: BringBackItem = {
      kind: "series", id: s.id, title: s.template.fields.title, detail: `${s.label} · each`,
      property: propertyView(ctx, propertyId), customer: customerView(ctx, owner),
      cancelled: { reason: why?.reason ?? null, effectiveDate: why?.effectiveDate ?? null, at: s.stoppedAt?.toISOString() ?? null },
      wasOn: null, notes: s.template.fields.notes, lines: shown,
      oldCents: shown.reduce((sum, l) => sum + lineAmount({ quantity: l.quantity, unitPriceCents: l.oldCents }), 0),
      currentCents: shown.reduce((sum, l) => sum + lineAmount({ quantity: l.quantity, unitPriceCents: l.currentCents }), 0),
      comes: blocked ? "" : `${comes}${"id" in t && t.id !== owner ? ` For ${nameOf(ctx, t.id)}.` : ""}`, blocked,
    };
    return { item, s, target: "id" in t ? t.id : null, ahead };
  });
}

async function restartSeries(ctx: Ctx, p: SeriesPlan, prices: BringBackPrices, me: string) {
  const { tx, today } = ctx;
  const propertyId = p.s.template.fields.propertyId;
  // What it makes from now on: today's prices if asked, and whoever it's for now.
  const template: VisitTemplate = {
    ...p.s.template, fields: { ...p.s.template.fields, customerId: p.target! },
    lines: prices === "current" ? p.s.template.lines.map((l) => ({ ...l, unitPriceCents: todaysLinePrice(ctx, l, propertyId) })) : p.s.template.lines,
  };
  await tx.update(visitSeries).set({ template, customerId: p.target!, stoppedAt: null, cancellationId: null }).where(eq(visitSeries.id, p.s.id));
  if (p.ahead.length) {
    const now = new Date();
    for (const v of p.ahead) {
      await tx.update(visits).set({ ...UNCANCEL, customerId: p.target!, date: v.date, updatedAt: now }).where(eq(visits.id, v.id));
      if (prices === "current") await repriceLines(ctx, v.id, propertyId);
    }
    return p.ahead.length;
  }
  if (p.s.pausedAt) return 0;
  return (await startAgain(tx, { ...p.s, template, customerId: p.target! }, today, me)).made;
}

/* ───────────── The list, and bringing back ───────────── */

async function context(tx: Tx, scope: BringBackScope, strict: boolean): Promise<Ctx> {
  if (!scope.customerId === !scope.propertyId) throw new Error("bring back: a customer or a property");
  const ctx: Ctx = { tx, scope, strict, today: await companyToday(scope.companyId), customers: new Map(), properties: new Map(), billTo: new Map(), services: new Map() };
  await need(ctx, { customerIds: [scope.customerId ?? null], propertyIds: [scope.propertyId ?? null] });
  return ctx;
}

/** What was cancelled for a customer (or at a property) and hasn't come back: packages, then repeating work orders, then one-off work orders. */
export async function bringBackList(tx: Tx, scope: BringBackScope): Promise<BringBackItem[]> {
  const ctx = await context(tx, scope, false);
  return [...(await packagePlans(ctx)).map((p) => p.item), ...(await seriesPlans(ctx)).map((p) => p.item), ...(await workOrderPlans(ctx)).map((p) => p.item)];
}

/** Brings back what was picked. Anything that can't come back stops it all, saying why. */
export async function bringBack(tx: Tx, scope: BringBackScope, body: BringBackInput, me: string): Promise<BringBackResult> {
  const ctx = await context(tx, scope, true);
  const result: BringBackResult = { packages: 0, rounds: 0, workOrders: 0, series: 0, seriesVisits: 0, properties: 0 };
  const gone = "isn't there to bring back any more. Reload and try again.";
  const check = (item: BringBackItem | undefined, what: string) => {
    if (!item) throw new HttpError(400, `${what} ${gone}`);
    if (item.blocked) throw new HttpError(400, `${item.title}: ${item.blocked}`);
  };
  const reopened = new Set<string>();
  /** Something's coming back at an inactive property: it's active again. */
  const reopen = async (propertyId: string | null | undefined) => {
    const p = propertyId ? ctx.properties.get(propertyId) : undefined;
    if (!p || p.status !== "cancelled" || reopened.has(p.id)) return;
    reopened.add(p.id);
    await tx.update(properties).set({ status: "active", updatedAt: new Date() }).where(eq(properties.id, p.id));
    await tx.update(cancellations).set({ reactivatedAt: new Date(), reactivatedById: me }).where(and(eq(cancellations.propertyId, p.id), isNull(cancellations.propertyPackageId), isNull(cancellations.reactivatedAt)));
    result.properties += 1;
  };

  // Packages one at a time: bringing one back can rule out the next (the same package twice on a property).
  for (const pick of body.packages) {
    const [p] = await packagePlans(ctx, [pick.id]);
    check(p?.item, "That package");
    await reopen(p.e.propertyId);
    result.rounds += await restartPackage(ctx, p, pick.prices, me);
    result.packages += 1;
  }
  if (body.series.length) {
    const plans = await seriesPlans(ctx, body.series.map((x) => x.id));
    for (const pick of body.series) {
      const p = plans.find((x) => x.s.id === pick.id);
      check(p?.item, "That repeating work order");
      await reopen(p!.s.template.fields.propertyId);
      result.seriesVisits += await restartSeries(ctx, p!, pick.prices, me);
      result.series += 1;
    }
  }
  if (body.workOrders.length) {
    const plans = await workOrderPlans(ctx, body.workOrders.map((x) => x.id));
    for (const pick of body.workOrders) {
      const p = plans.find((x) => x.v.id === pick.id);
      check(p?.item, "That work order");
      await reopen(p!.v.propertyId);
      await restoreWorkOrder(ctx, p!, pick.prices);
      result.workOrders += 1;
    }
  }
  return result;
}
