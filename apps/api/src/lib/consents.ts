import type { FastifyRequest } from "fastify";
import { and, desc, eq, inArray, ne } from "drizzle-orm";
import { NEW_CUSTOMER_OFFERS_WORDING, toE164, type ConsentKind, type ConsentSource, type ConsentView } from "@crewdesk/shared";
import { db } from "../db";
import { customerConsents, customerContacts, customers, employees, properties, propertyContacts, websiteRequests } from "../db/schema";

/**
 * The record of what a customer agreed to (automatic payments, offers by text) and when they took it back:
 * the date and time, how it was done, their device when they did it themselves, and the words they agreed to.
 * Rows are only ever added.
 */

/** Who did it and from where: the customer on their own device, someone in the office, or a rule of Crewdesk's. */
export type ConsentBy = { source: ConsentSource; employeeId?: string | null; ip?: string | null; userAgent?: string | null };

/** The customer's device, from their own request (the address is the real one behind the host's proxy). */
export const deviceOf = (req: FastifyRequest) => ({ ip: req.ip || null, userAgent: String(req.headers["user-agent"] ?? "").slice(0, 300) || null });

export async function recordConsent(o: {
  companyId: string; customerId: string; propertyId?: string | null; kind: ConsentKind; granted: boolean; by: ConsentBy; wording?: string | null; method?: string | null;
  /** The number a text agreement was for, and the contact it was (when it wasn't the customer). */
  phone?: string | null; customerContactId?: string | null; propertyContactId?: string | null;
}, tx: Pick<typeof db, "insert"> = db) {
  const [row] = await tx.insert(customerConsents).values({
    companyId: o.companyId, customerId: o.customerId, propertyId: o.propertyId ?? null, kind: o.kind, granted: o.granted, source: o.by.source,
    phone: o.phone ?? null, customerContactId: o.customerContactId ?? null, propertyContactId: o.propertyContactId ?? null,
    byEmployeeId: o.by.employeeId ?? null, ip: o.by.ip ?? null, userAgent: o.by.userAgent?.slice(0, 300) ?? null, wording: o.wording?.slice(0, 1000) ?? null, method: o.method?.slice(0, 120) ?? null,
  }).returning();
  return row;
}

/**
 * A lead has become a customer: "agreed to offers by text" is ticked for them, on the company's rule that a
 * customer agrees to texts in their estimate request. Left alone when there's no mobile number to text, when the
 * number replied STOP, when it's already ticked, and when their own request on the website says they did not
 * agree to texts. True when it was ticked.
 */
export async function offersForNewCustomer(tx: Pick<typeof db, "select" | "update" | "insert">, o: { companyId: string; customerId: string }): Promise<boolean> {
  const [c] = await tx.select({ phone: customers.phone, altPhone: customers.altPhone, out: customers.textOptOutAt, at: customers.textOffersAt }).from(customers)
    .where(and(eq(customers.id, o.customerId), eq(customers.companyId, o.companyId)));
  if (!c || c.at || c.out || !(toE164(c.phone) ?? toE164(c.altPhone))) return false;
  const [asked] = await tx.select({ yes: websiteRequests.textConsent }).from(websiteRequests)
    .where(and(eq(websiteRequests.companyId, o.companyId), eq(websiteRequests.customerId, o.customerId), ne(websiteRequests.status, "spam"), ne(websiteRequests.kind, "portal"))).orderBy(desc(websiteRequests.createdAt)).limit(1);
  if (asked && !asked.yes) return false;
  await tx.update(customers).set({ textOffersAt: new Date() }).where(eq(customers.id, o.customerId));
  await recordConsent({ companyId: o.companyId, customerId: o.customerId, kind: "text_offers", granted: true, by: { source: "crewdesk" }, wording: NEW_CUSTOMER_OFFERS_WORDING,
    method: asked ? "They ticked the texts box on the website's request form" : "No request form of theirs is on file" }, tx);
  return true;
}

/** A customer's record for some kinds (their contacts' rows included), newest first. */
export async function consentsFor(companyId: string, customerId: string, kind: ConsentKind | ConsentKind[], limit = 50): Promise<ConsentView[]> {
  const kinds = Array.isArray(kind) ? kind : [kind];
  const rows = await db.select({ c: customerConsents, first: employees.firstName, last: employees.lastName, street: properties.street, ck: customerContacts.name, pk: propertyContacts.name }).from(customerConsents)
    .leftJoin(employees, eq(employees.id, customerConsents.byEmployeeId)).leftJoin(properties, eq(properties.id, customerConsents.propertyId))
    .leftJoin(customerContacts, eq(customerContacts.id, customerConsents.customerContactId)).leftJoin(propertyContacts, eq(propertyContacts.id, customerConsents.propertyContactId))
    .where(and(eq(customerConsents.companyId, companyId), eq(customerConsents.customerId, customerId), inArray(customerConsents.kind, kinds)))
    .orderBy(desc(customerConsents.createdAt), desc(customerConsents.id)).limit(limit);
  return rows.map((r) => ({
    id: r.c.id, kind: r.c.kind as ConsentKind, granted: r.c.granted, source: r.c.source as ConsentSource, at: r.c.createdAt.toISOString(),
    byName: r.first || r.last ? [r.first, r.last].filter(Boolean).join(" ") : null, ip: r.c.ip, userAgent: r.c.userAgent, wording: r.c.wording, method: r.c.method, property: r.street ?? null,
    phone: r.c.phone, contact: r.ck ?? r.pk ?? null,
  }));
}
