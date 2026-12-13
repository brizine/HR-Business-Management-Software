import { and, eq, isNull, ne, sql } from "drizzle-orm";
import { customerName, formatAddress, sizeDifference, toE164 } from "@crewdesk/shared";
import { db } from "../db";
import {
  customerConsents, customerCredits, customerNotes, customers, employees, estimateLines, estimates, invoicePayments, invoices, levelBillingAgreements, measurements, customerPaymentMethods,
  prepayments, properties, propertyAssignments, propertyPackages, visits, websiteRequests,
} from "../db/schema";
import { HttpError, notFound } from "./errors";
import { billingSettings } from "./invoices";

/**
 * The website's instant estimate, the office's check: the customer's shading over the photo, the office's own
 * measurement of the lawn when they re-measure it, and Verify, which records the size checked, shows how far it is
 * from the customer's (square feet and percent), and releases the work: an accepted estimate starts its package as
 * accepting it would have (when the company starts packages on accept), or its Start / Make a work order buttons come
 * back. Moving an instant estimate's lead onto the customer who already has that phone or email is here too.
 */

type Measurement = typeof measurements.$inferSelect;

/** A measurement's sizes as the property keeps them: front, back, anything else, and the total after cut-outs. */
export function sizesOf(m: Pick<Measurement, "netSqFt" | "frontSqFt" | "backSqFt">) {
  const whole = (n: number | null) => (n == null ? null : Math.round(n));
  const front = whole(m.frontSqFt) || null, back = whole(m.backSqFt) || null, total = Math.round(m.netSqFt);
  const rest = front != null || back != null ? total - (front ?? 0) - (back ?? 0) : 0;
  return { lawnSqFt: total, frontSqFt: front, backSqFt: back, otherSqFt: rest >= 1 ? rest : null };
}

const forPicture = (m: Measurement) => ({
  id: m.id, name: m.name, address: m.address, lat: m.lat, lng: m.lng, zoom: m.zoom, imagery: m.imagery, pinLat: m.pinLat, pinLng: m.pinLng,
  shapes: m.shapes, netSqFt: m.netSqFt, frontSqFt: m.frontSqFt, backSqFt: m.backSqFt, updatedAt: m.updatedAt, drawnBy: m.drawnBy,
});

async function instantEstimate(companyId: string, estimateId: string) {
  const [e] = await db.select().from(estimates).where(and(eq(estimates.id, estimateId), eq(estimates.companyId, companyId)));
  if (!e) notFound("Estimate");
  if (!e.customerMeasured) throw new HttpError(400, "This estimate wasn't made from a customer's shading");
  const [r] = await db.select().from(websiteRequests).where(and(eq(websiteRequests.companyId, companyId), eq(websiteRequests.estimateId, e.id)));
  return { e, r: r ?? null };
}

/** The office's own measurement of the lawn: the one made with Re-measure, else the property's when someone measured it another way. */
async function officeMeasurement(e: typeof estimates.$inferSelect, customerMeasurementId: string | null) {
  if (e.checkMeasurementId) {
    const [m] = await db.select().from(measurements).where(eq(measurements.id, e.checkMeasurementId));
    if (m) return m;
  }
  if (!e.propertyId) return null;
  const [p] = await db.select({ measurementId: properties.measurementId }).from(properties).where(eq(properties.id, e.propertyId));
  if (!p?.measurementId || p.measurementId === customerMeasurementId) return null;
  const [m] = await db.select().from(measurements).where(eq(measurements.id, p.measurementId));
  return m ?? null;
}

/** What the office check shows. */
export async function measurementCheck(companyId: string, estimateId: string) {
  const { e, r } = await instantEstimate(companyId, estimateId);
  const [shading] = r?.measurementId ? await db.select().from(measurements).where(eq(measurements.id, r.measurementId)) : [];
  const office = await officeMeasurement(e, shading?.id ?? null);
  const shaded = e.shadedSqFt ?? shading?.netSqFt ?? null;
  const [by] = e.verifiedById ? await db.select({ n: sql<string>`${employees.firstName} || ' ' || ${employees.lastName}` }).from(employees).where(eq(employees.id, e.verifiedById)) : [];
  const [p] = e.propertyId ? await db.select().from(properties).where(eq(properties.id, e.propertyId)) : [];
  return {
    estimateId: e.id, status: e.status, propertyId: e.propertyId, address: p ? formatAddress(p) : null, startedAt: e.startedAt, propertyPackageId: e.propertyPackageId,
    shading: shading ? { ...forPicture(shading), sizes: sizesOf(shading) } : null,
    shadedSqFt: shaded,
    office: office ? { ...forPicture(office), sizes: sizesOf(office), difference: shaded != null ? sizeDifference(shaded, office.netSqFt) : null } : null,
    verified: e.verifiedAt ? {
      at: e.verifiedAt, by: by?.n ?? null, sqFt: e.verifiedSqFt,
      difference: shaded != null && e.verifiedSqFt != null ? sizeDifference(shaded, e.verifiedSqFt) : null,
    } : null,
  };
}

/**
 * Re-measure: a copy of the customer's shading as the office's own measurement, to correct in Property Measure.
 * The customer's stays as they drew it, for the comparison. Asked again, the same copy.
 */
export async function remeasure(companyId: string, estimateId: string, me: string) {
  const { e, r } = await instantEstimate(companyId, estimateId);
  if (e.verifiedAt) throw new HttpError(400, "This measurement is already verified");
  if (e.checkMeasurementId) {
    const [have] = await db.select({ id: measurements.id }).from(measurements).where(eq(measurements.id, e.checkMeasurementId));
    if (have) return { measurementId: have.id };
  }
  const [src] = r?.measurementId ? await db.select().from(measurements).where(eq(measurements.id, r.measurementId)) : [];
  if (!src) throw new HttpError(400, "The customer's shading isn't there any more. Measure the lawn from the property instead");
  const [copy] = await db.insert(measurements).values({
    companyId, name: `${src.name} (checked)`.slice(0, 120), address: src.address, notes: "The office's check of the lawn the customer shaded on the website.",
    lat: src.lat, lng: src.lng, zoom: src.zoom, imagery: src.imagery, pinLat: src.pinLat, pinLng: src.pinLng, shapes: src.shapes,
    netSqFt: src.netSqFt, frontSqFt: src.frontSqFt, backSqFt: src.backSqFt, drawnBy: "office", createdById: me, updatedById: me,
  }).returning({ id: measurements.id });
  await db.update(estimates).set({ checkMeasurementId: copy.id, updatedAt: new Date() }).where(eq(estimates.id, e.id));
  return { measurementId: copy.id };
}

/**
 * Verify: with the customer's shading as it is (signed off), or with the office's own measurement. The property takes
 * that measurement and its sizes; the estimate keeps the size checked. The price isn't changed: when the shading was
 * wrong, the office corrects the price (and tells the customer) with Edit prices.
 */
export async function verifyMeasurement(companyId: string, estimateId: string, me: string, use: "shading" | "office") {
  const { e, r } = await instantEstimate(companyId, estimateId);
  if (e.verifiedAt) throw new HttpError(400, "This measurement is already verified");
  const [shading] = r?.measurementId ? await db.select().from(measurements).where(eq(measurements.id, r.measurementId)) : [];
  const m = use === "office" ? await officeMeasurement(e, shading?.id ?? null) : shading;
  if (!m) throw new HttpError(400, use === "office" ? "There's no measurement of your own yet: re-measure the lawn first" : "The customer's shading isn't there any more. Measure the lawn instead");
  const sizes = sizesOf(m);
  await db.transaction(async (tx) => {
    if (e.propertyId) await tx.update(properties).set({ measurementId: m.id, ...sizes, updatedAt: new Date() }).where(and(eq(properties.id, e.propertyId), eq(properties.companyId, companyId)));
    await tx.update(estimates).set({ verifiedAt: new Date(), verifiedById: me, verifiedSqFt: sizes.lawnSqFt, updatedAt: new Date() }).where(eq(estimates.id, e.id));
  });
  // Accepted already: its work goes on the waiting list now, as accepting would have done.
  let started: string | null = null, startError: string | null = null;
  const lines = await db.select({ packageRoundId: estimateLines.packageRoundId }).from(estimateLines).where(eq(estimateLines.estimateId, e.id));
  if (e.status === "accepted" && !e.startedAt && lines.some((l) => l.packageRoundId) && (await billingSettings(companyId)).startPackagesOnAccept) {
    const { startFromEstimate, startedText } = await import("./estimateStart");
    try { started = startedText(await startFromEstimate(companyId, e.id, me)); } catch (err) { startError = (err as Error).message; }
  }
  return { ...(await measurementCheck(companyId, e.id)), started, startError };
}

/** Records about the lead (besides its property, estimate, notes and text agreement) that move with it. */
const MOVES_WITH_THE_LEAD = [
  "customer_emails", "customer_texts", "text_threads", "email_log", "phone_calls", "todos", "customer_files", "field_notes",
  "chemical_notices", "application_records", "customer_message_recipients", "tag_events",
] as const;

/**
 * Moves an instant estimate's new lead onto the customer who already has the phone or email they gave (the office
 * decides they're the same person): the property, the estimate, the timeline notes, the text agreement, anything
 * sent or said to them so far and their tags go to that customer, and the lead (now empty) is deleted. Only while the lead has nothing else: no invoices, payments, credits,
 * work orders, packages or cards, and no other property or estimate.
 */
export async function moveToCustomer(companyId: string, requestId: string, toId: string) {
  const [r] = await db.select().from(websiteRequests).where(and(eq(websiteRequests.id, requestId), eq(websiteRequests.companyId, companyId)));
  if (!r || r.kind !== "instant" || !r.customerId) throw new HttpError(404, "Instant estimate request not found");
  if (toId !== r.phoneMatchCustomerId && toId !== r.emailMatchCustomerId) throw new HttpError(400, "It can only be moved to the customer with the same phone or email");
  const leadId = r.customerId;
  const [lead] = await db.select().from(customers).where(and(eq(customers.id, leadId), eq(customers.companyId, companyId)));
  const [to] = await db.select().from(customers).where(and(eq(customers.id, toId), eq(customers.companyId, companyId)));
  if (!lead || !to) throw new HttpError(404, "Customer not found");
  const count = async (q: Promise<{ n: number }[]>) => (await q)[0]?.n ?? 0;
  const n = sql<number>`count(*)::int`;
  const blockers = [
    [await count(db.select({ n }).from(invoices).where(eq(invoices.customerId, leadId))), "an invoice"],
    [await count(db.select({ n }).from(invoicePayments).where(eq(invoicePayments.customerId, leadId))), "a payment"],
    [await count(db.select({ n }).from(prepayments).where(eq(prepayments.customerId, leadId))), "a prepayment"],
    [await count(db.select({ n }).from(customerCredits).where(eq(customerCredits.customerId, leadId))), "a credit"],
    [await count(db.select({ n }).from(levelBillingAgreements).where(eq(levelBillingAgreements.customerId, leadId))), "level billing"],
    [await count(db.select({ n }).from(visits).where(eq(visits.customerId, leadId))), "a work order"],
    [await count(db.select({ n }).from(customerPaymentMethods).where(eq(customerPaymentMethods.customerId, leadId))), "a card or bank account"],
    [await count(db.select({ n }).from(estimates).where(and(eq(estimates.customerId, leadId), r.estimateId ? ne(estimates.id, r.estimateId) : undefined))), "another estimate"],
    [await count(db.select({ n }).from(propertyAssignments).where(and(eq(propertyAssignments.customerId, leadId), r.propertyId ? ne(propertyAssignments.propertyId, r.propertyId) : undefined))), "another property"],
    [r.propertyId ? await count(db.select({ n }).from(propertyPackages).where(eq(propertyPackages.propertyId, r.propertyId))) : 0, "a package started"],
  ] as const;
  const found = blockers.filter(([k]) => k > 0).map(([, what]) => what);
  if (found.length) throw new HttpError(400, `${customerName(lead)} already has ${found.join(", ")}, so it can't be moved. Move it by hand`);
  await db.transaction(async (tx) => {
    if (r.propertyId) {
      // The property is the existing customer's now (they keep the lead's role on it).
      const [theirs] = await tx.select({ id: propertyAssignments.id }).from(propertyAssignments)
        .where(and(eq(propertyAssignments.propertyId, r.propertyId), eq(propertyAssignments.customerId, toId), isNull(propertyAssignments.endDate)));
      if (theirs) await tx.delete(propertyAssignments).where(and(eq(propertyAssignments.propertyId, r.propertyId), eq(propertyAssignments.customerId, leadId)));
      else await tx.update(propertyAssignments).set({ customerId: toId }).where(and(eq(propertyAssignments.propertyId, r.propertyId), eq(propertyAssignments.customerId, leadId)));
    }
    await tx.update(estimates).set({ customerId: toId, updatedAt: new Date() }).where(eq(estimates.customerId, leadId));
    await tx.update(customerNotes).set({ customerId: toId }).where(eq(customerNotes.customerId, leadId));
    await tx.update(customerConsents).set({ customerId: toId }).where(eq(customerConsents.customerId, leadId));
    // What's been said to them so far (the estimate emailed or texted, calls, to-dos, files, tag history) goes along,
    // rather than being left with no customer or deleted with the lead.
    for (const t of MOVES_WITH_THE_LEAD) await tx.execute(sql`update ${sql.identifier(t)} set customer_id = ${toId} where customer_id = ${leadId}`);
    if (lead.tagIds.length) {
      await tx.update(customers).set({ tagIds: [...new Set([...to.tagIds, ...lead.tagIds])], updatedAt: new Date() }).where(eq(customers.id, toId));
    }
    // They agreed to texts at the number they typed: that counts for the customer when it's their number.
    const typed = toE164(r.phone);
    if (lead.textServiceAt && !to.textServiceAt && !to.textOptOutAt && typed && (typed === toE164(to.phone) || typed === toE164(to.altPhone))) {
      await tx.update(customers).set({ textServiceAt: lead.textServiceAt, updatedAt: new Date() }).where(eq(customers.id, toId));
    }
    await tx.update(websiteRequests).set({ customerId: toId, matchedExisting: true, phoneMatchCustomerId: null, emailMatchCustomerId: null })
      .where(and(eq(websiteRequests.companyId, companyId), eq(websiteRequests.customerId, leadId)));
    await tx.delete(customers).where(and(eq(customers.id, leadId), eq(customers.companyId, companyId)));
  });
  return { customerId: toId, name: customerName(to), number: to.number };
}
