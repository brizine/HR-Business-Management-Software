import { and, eq, inArray, isNull, ne, notInArray, or, sql, type SQL } from "drizzle-orm";
import { isAutopayPreference, type CancelEffects, type PreferredPayment } from "@crewdesk/shared";
import { cancellationReasons, cancellations, customerPaymentMethods, customers, levelBillingAgreements, properties, propertyAssignments, propertyPackages, visitSeries, visits } from "../db/schema";
import { recordConsent } from "./consents";
import { HttpError } from "./errors";
import { namedTag, tagCustomer, type Tx } from "./crm";
import { cancelAgreementIn } from "./levelBilling";
import { unrouteIn } from "./dispatch";

/**
 * What making a customer or a property inactive ends with it: the work still to come (scheduled work orders after the
 * effective date and everything on the waiting list), their packages, repeating work orders and level billing plans,
 * and automatic payments. Money already paid ahead is never refunded here: it stays on the account and is listed for
 * the office to decide (Billing → Payments → Needs attention).
 *
 * The work orders that end aren't deleted: they're marked Cancelled and kept with their prices, notes and photos, off
 * every schedule, so they can be brought back if the customer or the property signs up again (lib/bringBack.ts).
 */

/** The tag an inactive customer carries until they're reactivated (archive the tag to stop that). */
export const CANCELLED_TAG = { name: "Cancelled", color: "red", description: "Put on a customer when they're made inactive, and taken off when they're reactivated. Archive it to stop that." };

/** A cancel reason from this company's list (not retired), with its comment if it needs one. */
export async function cancelReasonFor(tx: Tx, companyId: string, body: { reasonId: string; comment?: string | null }) {
  const [reason] = await tx.select().from(cancellationReasons).where(and(eq(cancellationReasons.id, body.reasonId), eq(cancellationReasons.companyId, companyId)));
  if (!reason || reason.retired) throw new HttpError(400, "Choose a reason from the list");
  if (reason.commentRequired && !body.comment) throw new HttpError(400, `"${reason.label}" needs a comment`);
  return reason;
}

/** A customer with the properties they pay for, or one property on its own (`customerId` null). */
export type CancelScope = { companyId: string; customerId: string | null; propertyIds: string[]; effectiveDate: string };
type Reason = { id: string; label: string };

/**
 * Marks work orders Cancelled: kept whole (lines, prices, notes, photos, people), with the day they had moved aside so
 * they leave the waiting list, dispatch and every count. Returns the routes they were taken off (to re-measure once saved).
 */
export async function cancelVisits(tx: Tx, ids: string[], cancellationId: string | null): Promise<string[]> {
  if (!ids.length) return [];
  const now = new Date();
  for (let i = 0; i < ids.length; i += 500) {
    await tx.update(visits).set({
      status: "cancelled", cancelledAt: now, cancellationId, cancelledFromDate: sql`${visits.date}`, date: null, endDate: null, startedAt: null, updatedAt: now,
    }).where(inArray(visits.id, ids.slice(i, i + 500)));
  }
  return (await unrouteIn(tx, { visitIds: ids })).routeIds;
}

/**
 * Puts work orders on hold (a paused package's waiting rounds): kept whole, with their notes and prices, and off the
 * waiting list until the package is resumed. Returns the routes they were taken off.
 */
export async function holdVisits(tx: Tx, ids: string[]): Promise<string[]> {
  if (!ids.length) return [];
  for (let i = 0; i < ids.length; i += 500) await tx.update(visits).set({ status: "held", updatedAt: new Date() }).where(inArray(visits.id, ids.slice(i, i + 500)));
  return (await unrouteIn(tx, { visitIds: ids })).routeIds;
}

const onLiveInvoice = sql<boolean>`exists (select 1 from invoices i where i.id = ${visits.invoiceId} and i.status <> 'void')`;
const seriesProperty = sql<string | null>`${visitSeries.template}->'fields'->>'propertyId'`;

/** Theirs (the customer's own, wherever it is) or at one of the properties. */
function theirs(customer: SQL, property: (ids: string[]) => SQL, s: CancelScope): SQL {
  const at = s.propertyIds.length ? property(s.propertyIds) : null;
  if (!s.customerId) return at ?? sql`false`;
  return at ? or(customer, at)! : customer;
}

async function find(tx: Tx, s: CancelScope) {
  const open = await tx.select({ id: visits.id, date: visits.date, status: visits.status, startedAt: visits.startedAt, seriesId: visits.seriesId, invoiced: onLiveInvoice }).from(visits)
    .where(and(eq(visits.companyId, s.companyId), inArray(visits.status, ["open", "on_site"]), theirs(eq(visits.customerId, s.customerId ?? ""), (ids) => inArray(visits.propertyId, ids), s)));
  // Still to come: not started, not on an invoice, and with no date or one after the effective date.
  const goes = open.filter((v) => v.status === "open" && !v.startedAt && !v.invoiced && (!v.date || v.date > s.effectiveDate));
  // On hold with a paused package: they're cancelled with it (and come back with it, if it's brought back).
  const held = (await tx.select({ id: visits.id }).from(visits)
    .where(and(eq(visits.companyId, s.companyId), eq(visits.status, "held"), theirs(eq(visits.customerId, s.customerId ?? ""), (ids) => inArray(visits.propertyId, ids), s)))).map((v) => v.id);
  const packages = await tx.select({ id: propertyPackages.id, propertyId: propertyPackages.propertyId, customerId: propertyPackages.customerId }).from(propertyPackages)
    .where(and(eq(propertyPackages.companyId, s.companyId), inArray(propertyPackages.status, ["active", "paused", "pending"]),
      theirs(eq(propertyPackages.customerId, s.customerId ?? ""), (ids) => inArray(propertyPackages.propertyId, ids), s)));
  const series = await tx.select({ id: visitSeries.id, pausedAt: visitSeries.pausedAt, end: sql<string | null>`${visitSeries.rule}->>'end'` }).from(visitSeries)
    .where(and(eq(visitSeries.companyId, s.companyId), isNull(visitSeries.stoppedAt), theirs(eq(visitSeries.customerId, s.customerId ?? ""), (ids) => inArray(seriesProperty, ids), s)));
  const agreements = await tx.select({ id: levelBillingAgreements.id }).from(levelBillingAgreements)
    .where(and(eq(levelBillingAgreements.companyId, s.companyId), notInArray(levelBillingAgreements.status, ["cancelled", "ended"]),
      theirs(eq(levelBillingAgreements.customerId, s.customerId ?? ""), (ids) => inArray(levelBillingAgreements.propertyId, ids), s)));
  // Automatic payments: the customer's own, and any of the properties that chose it for itself.
  const [c] = s.customerId ? await tx.select({ pref: customers.preferredPayment, autopay: customers.autopay }).from(customers).where(eq(customers.id, s.customerId)) : [];
  const [saved] = s.customerId ? await tx.select({ n: sql<number>`count(*)::int` }).from(customerPaymentMethods).where(eq(customerPaymentMethods.customerId, s.customerId)) : [];
  const customerAutopay = !!c && (isAutopayPreference(c.pref as PreferredPayment) || c.autopay);
  const propertyAutopay = s.propertyIds.length ? await tx.select({ id: properties.id, pref: properties.preferredPayment }).from(properties)
    .where(and(inArray(properties.id, s.propertyIds), inArray(properties.preferredPayment, ["autopay", "autopay_ach"]))) : [];
  // (The customer's id is passed in: a column in a one-table select is written without its table, and would be read as the inner table's.)
  const money = s.customerId ? (await tx.execute(sql`select
    (select coalesce(sum(greatest(0, pp.amount_cents - pp.applied_cents - pp.refunded_cents)), 0)::int from prepayments pp where pp.customer_id = ${s.customerId} and pp.status = 'open') as prepaid,
    (select coalesce(sum(cc.amount_cents - cc.applied_cents), 0)::int from customer_credits cc where cc.customer_id = ${s.customerId} and cc.status <> 'void') as credit`)).rows[0] as { prepaid: number; credit: number } | undefined : undefined;
  const gone = new Set(goes.map((v) => v.seriesId).filter(Boolean));
  // Only the ones that had more to come: work orders that go now, a pause to come back from, or no end date.
  const live = series.filter((x) => gone.has(x.id) || x.pausedAt || x.end === "never");
  const effects: CancelEffects = {
    scheduled: goes.filter((v) => v.date).length, waiting: goes.filter((v) => !v.date).length, kept: open.length - goes.length,
    packages: packages.length,
    series: live.length,
    levelBilling: agreements.length,
    autopayOff: (customerAutopay && Number(saved?.n ?? 0) > 0) || propertyAutopay.length > 0,
    prepaidCents: Math.max(0, Number(money?.prepaid ?? 0)), creditCents: Math.max(0, Number(money?.credit ?? 0)),
  };
  return { effects, goes, held, packages, series, live, agreements, customer: c ?? null, customerAutopay, hasSaved: Number(saved?.n ?? 0) > 0, propertyAutopay };
}

/** What would end, without ending anything (shown before the office confirms). */
export async function cancelPreview(tx: Tx, s: CancelScope): Promise<CancelEffects> {
  return (await find(tx, s)).effects;
}

/** The properties a customer is the current bill-to for and that aren't inactive yet (Active or Lead): they go inactive with them. */
export async function billedProperties(tx: Tx, customerId: string) {
  const rows = await tx.select({ id: properties.id }).from(propertyAssignments).innerJoin(properties, eq(properties.id, propertyAssignments.propertyId))
    .where(and(eq(propertyAssignments.customerId, customerId), eq(propertyAssignments.role, "bill_to"), isNull(propertyAssignments.endDate), ne(properties.status, "cancelled")));
  return rows.map((r) => r.id);
}

const onFile = (pref: string | null): PreferredPayment => (pref === "autopay_ach" ? "ach" : pref === "autopay" ? "card" : ((pref ?? "card") as PreferredPayment));

/** Ends it all (see the top of this file) and says what ended, and the routes that lost a stop. */
async function endWork(tx: Tx, s: CancelScope, o: { reason: Reason; comment: string | null; byId: string; cancellationId: string }): Promise<{ effects: CancelEffects; routeIds: string[] }> {
  const f = await find(tx, s);
  // Level billing first: its open work orders go back to ordinary invoicing, then the ones still to come are removed below.
  for (const a of f.agreements) await cancelAgreementIn(tx, s.companyId, a.id);
  if (f.packages.length) {
    await tx.update(propertyPackages).set({ cancelledFrom: sql`${propertyPackages.status}`, status: "cancelled", cancelledAt: new Date(), updatedAt: new Date() }).where(inArray(propertyPackages.id, f.packages.map((p) => p.id)));
    await tx.insert(cancellations).values(f.packages.map((p) => ({
      companyId: s.companyId, customerId: p.customerId, propertyId: p.propertyId, propertyPackageId: p.id, reasonId: o.reason.id, reasonLabel: o.reason.label, effectiveDate: s.effectiveDate, comment: o.comment, byId: o.byId,
    })));
  }
  if (f.series.length) await tx.update(visitSeries).set({ stoppedAt: new Date() }).where(inArray(visitSeries.id, f.series.map((x) => x.id)));
  // The ones with more to come can be brought back: they remember this cancellation.
  if (f.live.length) await tx.update(visitSeries).set({ cancellationId: o.cancellationId }).where(inArray(visitSeries.id, f.live.map((x) => x.id)));
  // The work still to come is kept, marked Cancelled (to bring back if they return).
  const routeIds = await cancelVisits(tx, [...f.goes.map((v) => v.id), ...f.held], o.cancellationId);
  // Automatic payments off. The customer's record keeps a line when a card or bank account was really being charged.
  const wording = `Automatic payments stopped: made inactive (${o.reason.label}).`;
  const by = { source: "office" as const, employeeId: o.byId };
  if (s.customerId && f.customer && f.customerAutopay) {
    await tx.update(customers).set({ autopay: false, preferredPayment: onFile(f.customer.pref), updatedAt: new Date() }).where(eq(customers.id, s.customerId));
    if (f.hasSaved) await recordConsent({ companyId: s.companyId, customerId: s.customerId, kind: "autopay", granted: false, by, wording }, tx);
  }
  for (const p of f.propertyAutopay) {
    await tx.update(properties).set({ preferredPayment: onFile(p.pref), updatedAt: new Date() }).where(eq(properties.id, p.id));
    const [bill] = s.customerId ? [{ id: s.customerId }] : await tx.select({ id: propertyAssignments.customerId }).from(propertyAssignments)
      .where(and(eq(propertyAssignments.propertyId, p.id), eq(propertyAssignments.role, "bill_to"), isNull(propertyAssignments.endDate)));
    if (bill) await recordConsent({ companyId: s.companyId, customerId: bill.id, propertyId: p.id, kind: "autopay", granted: false, by, wording }, tx);
  }
  return { effects: f.effects, routeIds };
}

/**
 * Makes one customer inactive with a reason, and the properties they're the current bill-to for (nobody would be
 * billed for them). Everything still to come for them ends with it, and they get the "Cancelled" tag.
 */
export async function cancelCustomer(tx: Tx, o: { companyId: string; byId: string; customerId: string; reason: Reason; effectiveDate: string; comment: string | null }) {
  const base = { companyId: o.companyId, reasonId: o.reason.id, reasonLabel: o.reason.label, effectiveDate: o.effectiveDate, comment: o.comment, byId: o.byId };
  const billed = await billedProperties(tx, o.customerId);
  // The customer's own row first: the work orders that end with them point at it.
  const [row] = await tx.insert(cancellations).values({ ...base, customerId: o.customerId }).returning({ id: cancellations.id });
  const { effects, routeIds } = await endWork(tx, { companyId: o.companyId, customerId: o.customerId, propertyIds: billed, effectiveDate: o.effectiveDate }, { reason: o.reason, comment: o.comment, byId: o.byId, cancellationId: row.id });
  await tx.update(cancellations).set({ effects }).where(eq(cancellations.id, row.id));
  await tx.update(customers).set({ status: "cancelled", updatedAt: new Date() }).where(eq(customers.id, o.customerId));
  for (const id of billed) {
    await tx.update(properties).set({ status: "cancelled", updatedAt: new Date() }).where(eq(properties.id, id));
    await tx.insert(cancellations).values({ ...base, customerId: o.customerId, propertyId: id });
  }
  const tagId = await namedTag(tx, o.companyId, CANCELLED_TAG);
  if (tagId) await tagCustomer(tx, { companyId: o.companyId, customerId: o.customerId, tagId, on: true, source: "cancelled", byId: o.byId });
  return { properties: billed.length, effects, routeIds };
}

/** Makes one property inactive with a reason: its work still to come, its packages and its own autopay end with it. The customer carries on. */
export async function cancelProperty(tx: Tx, o: { companyId: string; byId: string; propertyId: string; reason: Reason; effectiveDate: string; comment: string | null }) {
  const [bill] = await tx.select({ customerId: propertyAssignments.customerId }).from(propertyAssignments)
    .where(and(eq(propertyAssignments.propertyId, o.propertyId), eq(propertyAssignments.role, "bill_to"), isNull(propertyAssignments.endDate)));
  const [row] = await tx.insert(cancellations).values({
    companyId: o.companyId, propertyId: o.propertyId, customerId: bill?.customerId ?? null, reasonId: o.reason.id, reasonLabel: o.reason.label, effectiveDate: o.effectiveDate, comment: o.comment, byId: o.byId,
  }).returning({ id: cancellations.id });
  const { effects, routeIds } = await endWork(tx, { companyId: o.companyId, customerId: null, propertyIds: [o.propertyId], effectiveDate: o.effectiveDate }, { reason: o.reason, comment: o.comment, byId: o.byId, cancellationId: row.id });
  await tx.update(cancellations).set({ effects }).where(eq(cancellations.id, row.id));
  await tx.update(properties).set({ status: "cancelled", updatedAt: new Date() }).where(eq(properties.id, o.propertyId));
  return { effects, routeIds };
}

/** A customer made active again: the "Cancelled" tag comes off. (What was cancelled comes back only when the office picks it: lib/bringBack.ts.) */
export async function customerReactivated(tx: Tx, o: { companyId: string; customerId: string; byId: string }) {
  const tagId = await namedTag(tx, o.companyId, CANCELLED_TAG);
  if (tagId) await tagCustomer(tx, { companyId: o.companyId, customerId: o.customerId, tagId, on: false, source: "reactivated", byId: o.byId });
}

/**
 * Inactive customers with money still on their account (prepaid or credit) that nobody has decided about yet: the
 * office refunds it, or leaves it for when they come back. Nothing is refunded by itself.
 */
export async function cancelledWithMoney(companyId: string, tx: Tx, o: { limit?: number } = {}) {
  const prepaid = sql<number>`(select coalesce(sum(greatest(0, pp.amount_cents - pp.applied_cents - pp.refunded_cents)), 0)::int from prepayments pp where pp.customer_id = ${customers.id} and pp.status = 'open')`;
  const credit = sql<number>`(select coalesce(sum(cc.amount_cents - cc.applied_cents), 0)::int from customer_credits cc where cc.customer_id = ${customers.id} and cc.status <> 'void')`;
  const rows = await tx.select({
    cancellationId: cancellations.id, customerId: customers.id, number: customers.number, firstName: customers.firstName, lastName: customers.lastName, companyName: customers.companyName,
    reason: cancellations.reasonLabel, effectiveDate: cancellations.effectiveDate, prepaidCents: prepaid, creditCents: credit,
  }).from(cancellations).innerJoin(customers, eq(customers.id, cancellations.customerId))
    .where(and(eq(cancellations.companyId, companyId), eq(customers.status, "cancelled"), isNull(cancellations.propertyId), isNull(cancellations.propertyPackageId),
      isNull(cancellations.reactivatedAt), isNull(cancellations.moneyHandledAt), sql`(${prepaid} > 0 or ${credit} > 0)`))
    .orderBy(sql`${cancellations.effectiveDate} desc`, sql`${cancellations.createdAt} desc`).limit(o.limit ?? 200);
  // One line per customer (the newest cancellation), should an older one never have been closed.
  const seen = new Set<string>();
  return rows.filter((r) => (seen.has(r.customerId) ? false : (seen.add(r.customerId), true)));
}

/** The office decided about the money (or takes that back): off the list. False when there's no such cancellation. */
export async function setCancelMoneyHandled(tx: Tx, companyId: string, customerId: string, byId: string, handled: boolean) {
  const rows = await tx.update(cancellations).set({ moneyHandledAt: handled ? new Date() : null, moneyHandledById: handled ? byId : null })
    .where(and(eq(cancellations.companyId, companyId), eq(cancellations.customerId, customerId), isNull(cancellations.propertyId), isNull(cancellations.propertyPackageId), isNull(cancellations.reactivatedAt)))
    .returning({ id: cancellations.id });
  return rows.length > 0;
}
