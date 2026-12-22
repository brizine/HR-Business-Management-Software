import { and, asc, eq, inArray, isNull, sql } from "drizzle-orm";
import { DEFAULT_CANCEL_REASONS, dayBefore, type PropertyRole } from "@crewdesk/shared";
import { db, type DB } from "../db";
import { cancellationReasons, crmTags, customers, properties, propertyAssignments, tagEvents } from "../db/schema";
import { offersForNewCustomer } from "./consents";
import { HttpError } from "./errors";

/** A transaction or the database itself. */
export type Tx = Parameters<Parameters<DB["transaction"]>[0]>[0] | DB;

/** Customer numbers start at 1001 and go up by one per company. */
export async function nextCustomerNumber(tx: Tx, companyId: string) {
  // One number at a time per company, so two people adding customers at once don't collide.
  await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${`customers:${companyId}`}))`);
  const [{ n }] = await tx.select({ n: sql<number | null>`max(${customers.number})` }).from(customers).where(eq(customers.companyId, companyId));
  return (n ?? 1000) + 1;
}

/** The company's cancellation reasons, creating the starting list the first time. */
export async function reasonsFor(companyId: string) {
  const list = await db.select().from(cancellationReasons).where(eq(cancellationReasons.companyId, companyId)).orderBy(asc(cancellationReasons.sortOrder), asc(cancellationReasons.createdAt));
  if (list.length) return list;
  await db.insert(cancellationReasons).values(DEFAULT_CANCEL_REASONS.map((r, i) => ({ companyId, label: r.label, initiatedBy: r.initiatedBy, commentRequired: !!r.commentRequired, sortOrder: i })));
  return db.select().from(cancellationReasons).where(eq(cancellationReasons.companyId, companyId)).orderBy(asc(cancellationReasons.sortOrder));
}

/**
 * Checks tag ids belong to the company and drops duplicates. Archived tags can stay where they
 * already are, but can't be newly added.
 */
export async function checkTags(tx: Tx, companyId: string, ids: string[], keep: string[] = []) {
  const unique = [...new Set(ids)];
  if (!unique.length) return [];
  const found = await tx.select({ id: crmTags.id, archived: crmTags.archived }).from(crmTags).where(and(eq(crmTags.companyId, companyId), inArray(crmTags.id, unique)));
  if (found.length !== unique.length) throw new HttpError(400, "One of those tags doesn't exist");
  if (found.some((t) => t.archived && !keep.includes(t.id))) throw new HttpError(400, "That tag is archived");
  return unique;
}

/**
 * One of Crewdesk's own tags by name ("Cancelled", "New customer"), made the first time it's needed. Null when the
 * office archived it: that's how they say they don't want it put on anyone.
 */
export async function namedTag(tx: Tx, companyId: string, o: { name: string; color: string; description: string }): Promise<string | null> {
  const find = () => tx.select({ id: crmTags.id, archived: crmTags.archived }).from(crmTags).where(and(eq(crmTags.companyId, companyId), sql`lower(${crmTags.name}) = ${o.name.toLowerCase()}`));
  let [t] = await find();
  if (!t) {
    await tx.insert(crmTags).values({ companyId, name: o.name, color: o.color, description: o.description }).onConflictDoNothing();
    [t] = await find();
  }
  return t && !t.archived ? t.id : null;
}

/** Puts a tag on a customer or takes it off, with its line in the tag history. True when something changed. */
export async function tagCustomer(tx: Tx, o: { companyId: string; customerId: string; tagId: string; on: boolean; source: string; byId: string | null }) {
  const [c] = await tx.select({ tagIds: customers.tagIds }).from(customers).where(and(eq(customers.id, o.customerId), eq(customers.companyId, o.companyId)));
  if (!c || c.tagIds.includes(o.tagId) === o.on) return false;
  const after = o.on ? [...c.tagIds, o.tagId] : c.tagIds.filter((t) => t !== o.tagId);
  await tx.update(customers).set({ tagIds: after, updatedAt: new Date() }).where(eq(customers.id, o.customerId));
  await recordTagChanges(tx, { companyId: o.companyId, before: c.tagIds, after, customerId: o.customerId, source: o.source, byId: o.byId });
  return true;
}

export const NEW_CUSTOMER_TAG = { name: "New customer", color: "green", description: "Put on by Crewdesk when a lead accepts an estimate and becomes a customer. Take it off once they're settled in." };

/**
 * A lead who accepted an estimate is a customer now: active, and tagged "New customer" (unless the office archived
 * that tag). True when they were a lead; someone who was already a customer is left as they are.
 */
export async function leadAccepted(tx: Tx, o: { companyId: string; customerId: string; byId: string | null }): Promise<boolean> {
  const [c] = await tx.update(customers).set({ status: "active", updatedAt: new Date() })
    .where(and(eq(customers.id, o.customerId), eq(customers.companyId, o.companyId), eq(customers.status, "lead"))).returning({ id: customers.id });
  if (!c) return false;
  await propertiesFollowCustomer(tx, { customerIds: [o.customerId], to: "active" });
  await offersForNewCustomer(tx, o);
  const tagId = await namedTag(tx, o.companyId, NEW_CUSTOMER_TAG);
  if (tagId) await tagCustomer(tx, { companyId: o.companyId, customerId: o.customerId, tagId, on: true, source: "accepted estimate", byId: o.byId });
  return true;
}

/** Records each tag added or removed (the history automations will key on). */
export async function recordTagChanges(
  tx: Tx,
  o: { companyId: string; before: string[]; after: string[]; customerId?: string; propertyId?: string; source: string; byId: string | null },
) {
  const added = o.after.filter((t) => !o.before.includes(t));
  const removed = o.before.filter((t) => !o.after.includes(t));
  const rows = [
    ...added.map((tagId) => ({ tagId, action: "add" })),
    ...removed.map((tagId) => ({ tagId, action: "remove" })),
  ].map((r) => ({ ...r, companyId: o.companyId, customerId: o.customerId ?? null, propertyId: o.propertyId ?? null, source: o.source, byId: o.byId }));
  if (rows.length) await tx.insert(tagEvents).values(rows);
}

export async function customerInCompany(tx: Tx, companyId: string, id: string) {
  const [c] = await tx.select().from(customers).where(and(eq(customers.id, id), eq(customers.companyId, companyId)));
  if (!c) throw new HttpError(404, "Customer not found");
  return c;
}

export async function propertyInCompany(tx: Tx, companyId: string, id: string) {
  const [p] = await tx.select().from(properties).where(and(eq(properties.id, id), eq(properties.companyId, companyId)));
  if (!p) throw new HttpError(404, "Property not found");
  return p;
}

/**
 * Puts a customer on a property. A new bill-to replaces the current one, whose assignment ends the
 * day before (history kept); a customer already current in that role is left as is.
 *
 * When the bill-to changes, what the property kept of its own for billing goes with the old one: its
 * bill to email, the card it paid with and how it paid were theirs, and so was its "don't require a card
 * on file" switch (the office let that customer go without one). Left in place, the new bill-to's invoices
 * would go to the old one's address and their work could be scheduled with no card, so they are cleared
 * and the property follows its new customer. Automations turned off for the property (its page →
 * Automations) come back on for the same reason: the exception was made with the old bill-to in mind, and
 * left in place the new one's failed payments and reminders would be skipped without anyone deciding so.
 */
export async function assignCustomer(tx: Tx, o: { companyId: string; propertyId: string; customerId: string; role: PropertyRole; startDate: string }) {
  const current = await tx.select().from(propertyAssignments)
    .where(and(eq(propertyAssignments.propertyId, o.propertyId), eq(propertyAssignments.role, o.role), isNull(propertyAssignments.endDate)));
  const same = current.find((a) => a.customerId === o.customerId);
  if (same) return same;
  if (o.role === "bill_to") {
    for (const old of current) {
      // Never end before it started (a replacement on the same day just closes the old one that day).
      const end = dayBefore(o.startDate) < old.startDate ? old.startDate : dayBefore(o.startDate);
      await tx.update(propertyAssignments).set({ endDate: end }).where(eq(propertyAssignments.id, old.id));
    }
    if (current.length) await tx.update(properties).set({ billingEmail: null, paymentMethodId: null, preferredPayment: null, cardExemptReason: null, cardExemptById: null, cardExemptAt: null, automationOffIds: [], updatedAt: new Date() }).where(eq(properties.id, o.propertyId));
  }
  const [row] = await tx.insert(propertyAssignments).values(o).returning();
  // A lead's property isn't being serviced yet: it's a Lead too (unless it already has work on it).
  if (o.role === "bill_to") {
    const [c] = await tx.select({ status: customers.status }).from(customers).where(eq(customers.id, o.customerId));
    if (c?.status === "lead") await tx.update(properties).set({ status: "lead", updatedAt: new Date() })
      .where(and(eq(properties.id, o.propertyId), eq(properties.status, "active"), NO_OPEN_WORK));
  }
  return row;
}

/*
 * A property is Active (being serviced), a Lead (not serviced yet: an address someone asked about) or cancelled
 * (Inactive), like customers. A lead's properties are Leads; they become Active when the lead becomes a customer, or
 * when work is booked there, whoever the bill-to is.
 */

/** No work order waiting, on site or on hold at the property (finished, skipped and cancelled ones don't count). */
const NO_OPEN_WORK = sql`not exists (select 1 from visits v where v.property_id = ${properties.id} and v.status in ('open', 'on_site', 'held'))`;
const billedTo = (customerIds: string[]) =>
  inArray(properties.id, sql`(select pa.property_id from property_assignments pa where pa.customer_id in (${sql.join(customerIds.map((id) => sql`${id}`), sql`, `)}) and pa.role = 'bill_to' and pa.end_date is null)`);

/** Work was booked at these properties, so they're being serviced: any that were Leads become Active. */
export async function propertyInService(tx: Tx, propertyIds: string | null | undefined | (string | null | undefined)[]) {
  const ids = [...new Set([propertyIds].flat().filter((x): x is string => !!x))];
  if (ids.length) await tx.update(properties).set({ status: "active", updatedAt: new Date() }).where(and(inArray(properties.id, ids), eq(properties.status, "lead")));
}

/**
 * The customers turned from a lead into a customer (or back): the properties they're the bill-to for follow. A lead's
 * properties become Leads only where no work is open there; inactive (cancelled) ones stay as they are.
 */
export async function propertiesFollowCustomer(tx: Tx, o: { customerIds: string[]; to: "active" | "lead" }) {
  if (!o.customerIds.length) return;
  if (o.to === "active") await tx.update(properties).set({ status: "active", updatedAt: new Date() }).where(and(billedTo(o.customerIds), eq(properties.status, "lead")));
  else await tx.update(properties).set({ status: "lead", updatedAt: new Date() }).where(and(billedTo(o.customerIds), eq(properties.status, "active"), NO_OPEN_WORK));
}

/** After a property is made active again: a Lead if its bill-to is still a lead and nothing is booked there. */
export async function leadIfBillToIsLead(tx: Tx, propertyId: string) {
  const [c] = await tx.select({ status: customers.status }).from(propertyAssignments).innerJoin(customers, eq(customers.id, propertyAssignments.customerId))
    .where(and(eq(propertyAssignments.propertyId, propertyId), eq(propertyAssignments.role, "bill_to"), isNull(propertyAssignments.endDate)));
  if (c?.status === "lead") await tx.update(properties).set({ status: "lead", updatedAt: new Date() }).where(and(eq(properties.id, propertyId), eq(properties.status, "active"), NO_OPEN_WORK));
}
