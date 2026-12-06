import type { FastifyRequest } from "fastify";
import { and, desc, eq } from "drizzle-orm";
import type { ConsentKind, ConsentSource, ConsentView } from "@crewdesk/shared";
import { db } from "../db";
import { customerConsents, employees, properties } from "../db/schema";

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
}, tx: Pick<typeof db, "insert"> = db) {
  const [row] = await tx.insert(customerConsents).values({
    companyId: o.companyId, customerId: o.customerId, propertyId: o.propertyId ?? null, kind: o.kind, granted: o.granted, source: o.by.source,
    byEmployeeId: o.by.employeeId ?? null, ip: o.by.ip ?? null, userAgent: o.by.userAgent?.slice(0, 300) ?? null, wording: o.wording?.slice(0, 1000) ?? null, method: o.method?.slice(0, 120) ?? null,
  }).returning();
  return row;
}

/** A customer's record for one kind, newest first. */
export async function consentsFor(companyId: string, customerId: string, kind: ConsentKind, limit = 50): Promise<ConsentView[]> {
  const rows = await db.select({ c: customerConsents, first: employees.firstName, last: employees.lastName, street: properties.street }).from(customerConsents)
    .leftJoin(employees, eq(employees.id, customerConsents.byEmployeeId)).leftJoin(properties, eq(properties.id, customerConsents.propertyId))
    .where(and(eq(customerConsents.companyId, companyId), eq(customerConsents.customerId, customerId), eq(customerConsents.kind, kind)))
    .orderBy(desc(customerConsents.createdAt), desc(customerConsents.id)).limit(limit);
  return rows.map((r) => ({
    id: r.c.id, kind: r.c.kind as ConsentKind, granted: r.c.granted, source: r.c.source as ConsentSource, at: r.c.createdAt.toISOString(),
    byName: r.first || r.last ? [r.first, r.last].filter(Boolean).join(" ") : null, ip: r.c.ip, userAgent: r.c.userAgent, wording: r.c.wording, method: r.c.method, property: r.street ?? null,
  }));
}
