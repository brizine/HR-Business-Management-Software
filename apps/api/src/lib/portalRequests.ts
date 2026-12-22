import { randomUUID } from "node:crypto";
import { and, asc, desc, eq, inArray, sql } from "drizzle-orm";
import {
  PORTAL_PHOTO_MAX_BYTES, PORTAL_PHOTO_TYPES, PORTAL_REQUEST_PHOTOS, TRIP_CHARGE_LABEL, asTreatedArea, lineSqFt, portalRequestOptions, priceFor, visitNumber,
  type PortalRequestOptions, type PortalRequestState, type PricedService,
} from "@crewdesk/shared";
import type { FastifyRequest } from "fastify";
import { db } from "../db";
import { companies, customerFiles, portalOffers, properties, serviceTypes, visitLines, visits, websiteRequests, visitAssignees } from "../db/schema";
import { assignedTruckOf, truckPeopleOn } from "./truckDays";
import { HttpError } from "./errors";
import { jobSources, newRecordCustom } from "./customFields";
import { billingSettings } from "./invoices";
import { tripChargeCents } from "./mapCodes";
import { billToOf } from "./paymentMethods";
import { autoFormIds, formsFor, syncVisitForms } from "./visitForms";
import { storage } from "./storage";
import { localParts } from "./tz";
import { propertyInService } from "./crm";

type Request = typeof websiteRequests.$inferSelect;
/** The same ceiling as the office's own uploads to a customer's photos and documents. */
const CUSTOMER_FILES_MAX = 200;
type ServiceType = typeof serviceTypes.$inferSelect;

/** The day a moment falls on where the company is (not where the server is), as YYYY-MM-DD, and in words. */
export async function companyDayOf(companyId: string, at: Date): Promise<string> {
  const [c] = await db.select({ tz: companies.timezone }).from(companies).where(eq(companies.id, companyId));
  return localParts(at, c?.tz ?? "America/Chicago").date;
}
const dayWords = (d: string) => new Date(`${d}T12:00:00Z`).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric", timeZone: "UTC" });

/** The office's choices for requests from the portal, filled in. */
export async function requestOptions(companyId: string): Promise<PortalRequestOptions> {
  const [c] = await db.select({ o: companies.portalRequestOptions }).from(companies).where(eq(companies.id, companyId));
  return portalRequestOptions(c?.o);
}

/** The services customers can ask for in their portal (the ones the office ticked), in the office's own order. */
export async function requestableServices(companyId: string): Promise<ServiceType[]> {
  return db.select().from(serviceTypes)
    .where(and(eq(serviceTypes.companyId, companyId), eq(serviceTypes.portalRequest, true), eq(serviceTypes.active, true), eq(serviceTypes.kind, "service")))
    .orderBy(asc(serviceTypes.sortOrder), asc(serviceTypes.name));
}

/** One visit of a service at a property: its price there (null when it depends on a lawn size nobody has measured). */
export function priceAt(t: ServiceType, p: { lawnSqFt: number | null; frontSqFt: number | null; backSqFt: number | null; otherSqFt: number | null } | null | undefined): number | null {
  return priceFor(t as unknown as PricedService, lineSqFt({ lawnArea: t.defaultLawnArea, lawnAreaSqFt: null }, p ?? null));
}

/** The last finished service at a property: what a "something isn't right" request is about. */
export async function lastServiceAt(companyId: string, propertyId: string, today: string, retreatDays: number) {
  const [v] = await db.select({ id: visits.id, title: visits.title, date: visits.date, completedAt: visits.completedAt }).from(visits)
    .where(and(eq(visits.companyId, companyId), eq(visits.propertyId, propertyId), eq(visits.status, "completed")))
    .orderBy(desc(sql`coalesce(${visits.date}, (${visits.completedAt} at time zone 'UTC')::date)`), desc(visits.completedAt)).limit(1);
  if (!v) return null;
  const doneOn = v.date ?? v.completedAt?.toISOString().slice(0, 10) ?? today;
  const daysAgo = Math.max(0, Math.round((Date.parse(`${today}T00:00:00Z`) - Date.parse(`${doneOn}T00:00:00Z`)) / 86_400_000));
  return { visitId: v.id, what: v.title, doneOn, daysAgo, guaranteed: retreatDays > 0 && daysAgo <= retreatDays };
}

/** Where a request stands, as the customer reads it: from the work order it became, when there is one. */
export function requestState(r: Pick<Request, "status">, v: { status: string; date: string | null; completedAt: Date | null } | null | undefined): { state: PortalRequestState; day: string | null } {
  if (v && v.status === "completed") return { state: "done", day: v.date ?? v.completedAt?.toISOString().slice(0, 10) ?? null };
  if (v && (v.status === "open" || v.status === "on_site" || v.status === "held")) return v.date ? { state: "scheduled", day: v.date } : { state: "listed", day: null };
  return { state: r.status === "answered" || !!v ? "answered" : "received", day: null };
}

/**
 * The work order a request from the portal asks for, put on the waiting list. A re-treat copies the services of the
 * visit it's about at no charge; anything else is one line per service they ticked, at its price for that property.
 * It's the bill-to's work order even when a resident asked.
 */
export async function workOrderFromRequest(companyId: string, requestId: string, me: string | null) {
  const [r] = await db.select().from(websiteRequests).where(and(eq(websiteRequests.id, requestId), eq(websiteRequests.companyId, companyId)));
  if (!r || r.kind !== "portal") throw new HttpError(404, "Request not found");
  if (r.visitId) {
    const [was] = await db.select({ id: visits.id, number: visits.number }).from(visits).where(eq(visits.id, r.visitId));
    if (was) return { id: was.id, number: was.number, label: visitNumber(was.number), made: false };
  }
  if (!r.propertyId || !r.customerId) throw new HttpError(400, "This request has no address on it. Make the work order from the customer's page instead");
  const [p] = await db.select().from(properties).where(and(eq(properties.id, r.propertyId), eq(properties.companyId, companyId)));
  if (!p) throw new HttpError(400, "That address isn't a property any more. Make the work order from the customer's page instead");
  const customerId = (await billToOf(companyId, p.id)) ?? r.customerId;
  const settings = await billingSettings(companyId);
  const tax = (taxable: boolean) => (taxable && settings.taxEnabled ? settings.defaultTaxRate || 0 : 0);

  type Line = { serviceTypeId: string | null; description: string; quantity: number; budgetedHours: number | null; unitPriceCents: number; amountCents: number; taxRate: number; lawnArea: string; lawnAreaSqFt: number | null; treatedArea: string };
  let lines: Line[] = [];
  let title: string;
  if (r.retreatVisitId) {
    const [of] = await db.select({ title: visits.title }).from(visits).where(and(eq(visits.id, r.retreatVisitId), eq(visits.companyId, companyId)));
    const was = await db.select().from(visitLines).where(eq(visitLines.visitId, r.retreatVisitId)).orderBy(asc(visitLines.sortOrder));
    lines = was.filter((l) => l.description !== TRIP_CHARGE_LABEL).map((l) => ({
      serviceTypeId: l.serviceTypeId, description: l.description, quantity: l.quantity, budgetedHours: l.budgetedHours, unitPriceCents: 0, amountCents: 0, taxRate: 0,
      lawnArea: l.lawnArea, lawnAreaSqFt: l.lawnAreaSqFt, treatedArea: l.treatedArea,
    }));
    title = `Re-treat: ${of?.title ?? "last service"}`;
    if (!lines.length) lines = [{ serviceTypeId: null, description: title, quantity: 1, budgetedHours: null, unitPriceCents: 0, amountCents: 0, taxRate: 0, lawnArea: "whole", lawnAreaSqFt: null, treatedArea: "lawn" }];
  } else {
    const types = r.serviceTypeIds.length ? await db.select().from(serviceTypes).where(and(eq(serviceTypes.companyId, companyId), inArray(serviceTypes.id, r.serviceTypeIds))) : [];
    // In the order they were ticked.
    const picked = r.serviceTypeIds.map((id) => types.find((t) => t.id === id)).filter((t): t is ServiceType => !!t);
    if (!picked.length) throw new HttpError(400, "They didn't tick a service you offer in the portal, so there's nothing to price. Make the work order from the customer's page instead");
    lines = picked.map((t) => {
      // From an offer: the price they were shown when they added it, its discount taken off (not today's price).
      const price = r.offerId && r.offerPriceCents != null && picked.length === 1 ? r.offerPriceCents : priceAt(t, p) ?? 0;
      return {
        serviceTypeId: t.id, description: t.invoiceDescription?.trim() || t.name, quantity: 1, budgetedHours: null, unitPriceCents: price, amountCents: price, taxRate: tax(t.taxable),
        lawnArea: t.defaultLawnArea, lawnAreaSqFt: null, treatedArea: asTreatedArea(t.treatedArea),
      };
    });
    title = picked.map((t) => t.name).join(", ").slice(0, 200);
  }
  const trip = r.retreatVisitId ? 0 : await tripChargeCents(companyId, p.mapCode);
  const asked = dayWords(await companyDayOf(companyId, r.createdAt));
  const [offer] = r.offerId ? await db.select({ title: portalOffers.title }).from(portalOffers).where(eq(portalOffers.id, r.offerId)) : [];
  const dollars = (cents: number) => (cents / 100).toFixed(2);
  const notes = [
    r.offerId
      ? `Added from the portal offer${offer ? ` "${offer.title}"` : ""} on ${asked}${r.offerDiscountCents && r.offerPriceCents != null ? `: $${dollars(r.offerDiscountCents)} off the regular $${dollars(r.offerPriceCents + r.offerDiscountCents)}` : ""}.`
      : `Asked in the customer portal on ${asked}${r.customerId !== customerId ? ` by ${r.name} (the resident)` : ""}.`,
    r.offerId ? null : r.preferredDate ? `They'd like it on or after ${r.preferredDate}.` : "They'd like it as soon as possible.",
    r.message ? `They wrote: "${r.message}"` : null,
    r.photos.length ? `${r.photos.length} photo${r.photos.length === 1 ? "" : "s"} with the request (the customer's photos and documents).` : null,
  ].filter(Boolean).join("\n");
  // Loaded here: the work order routes import half the server, this file among it.
  const { nextVisitNumber } = await import("../routes/visits");
  const custom = await newRecordCustom(companyId, "workorder", undefined, await jobSources(companyId, p.id, customerId));
  const forms = await formsFor(companyId, await autoFormIds(companyId, lines.map((l) => l.serviceTypeId).filter((x): x is string => !!x)));

  return db.transaction(async (tx) => {
    // Two clicks at once make one work order.
    const [cur] = await tx.select({ visitId: websiteRequests.visitId }).from(websiteRequests).where(eq(websiteRequests.id, r.id)).for("update");
    if (cur?.visitId) {
      const [was] = await tx.select({ id: visits.id, number: visits.number }).from(visits).where(eq(visits.id, cur.visitId));
      if (was) return { id: was.id, number: was.number, label: visitNumber(was.number), made: false };
    }
    const number = await nextVisitNumber(tx, companyId);
    // Work asked for there: a Lead property is being serviced now.
    await propertyInService(tx, p.id);
    // On the property's assigned truck, with its usual people.
    const crewId = await assignedTruckOf(tx, companyId, p.id);
    const [v] = await tx.insert(visits).values({
      companyId, number, title, customerId, propertyId: p.id, billing: "invoice", date: null, waitingSince: new Date(), crewId,
      // A re-treat is a callback for the service it's about: at no charge, so never waiting to be invoiced.
      ...(r.retreatVisitId ? { kind: "callback", billing: "none", callbackOfId: r.retreatVisitId, callbackReason: r.message?.slice(0, 500) ?? "Asked for in the customer portal" } : {}),
      totalCents: lines.reduce((n, l) => n + l.amountCents, 0) + trip, notes, custom, createdById: me,
    }).returning({ id: visits.id, number: visits.number });
    await tx.insert(visitLines).values(lines.map((l, i) => ({ visitId: v.id, ...l, lawnArea: l.lawnArea as never, sortOrder: i })));
    const people = crewId ? await truckPeopleOn(tx, companyId, crewId, null) : [];
    if (people.length) await tx.insert(visitAssignees).values(people.map((employeeId) => ({ visitId: v.id, employeeId })));
    if (trip > 0) await tx.insert(visitLines).values({ visitId: v.id, serviceTypeId: null, description: TRIP_CHARGE_LABEL, quantity: 1, budgetedHours: null, unitPriceCents: trip, amountCents: trip, taxRate: 0, sortOrder: lines.length });
    if (forms.length) await syncVisitForms(tx, companyId, [v.id], forms);
    await tx.update(websiteRequests).set({ visitId: v.id }).where(eq(websiteRequests.id, r.id));
    return { id: v.id, number: v.number, label: visitNumber(v.number), made: true };
  });
}

/**
 * Whether a request can go on the waiting list without the office copying it there: a re-treat inside the guarantee;
 * or services the office offers, each with a price for that property, asked by the one who pays, who is a customer
 * (not a lead, not inactive). Everything else waits for someone to read it.
 */
export async function straightToWaitlist(companyId: string, r: Request, o: { pays: boolean; customerStatus: string; guaranteed: boolean }): Promise<boolean> {
  if (!r.propertyId) return false;
  if (r.retreatVisitId) return o.guaranteed;
  if (!o.pays || o.customerStatus !== "active" || !r.serviceTypeIds.length || r.services.length !== r.serviceTypeIds.length) return false;
  const [p] = await db.select().from(properties).where(eq(properties.id, r.propertyId));
  const types = await db.select().from(serviceTypes).where(and(eq(serviceTypes.companyId, companyId), inArray(serviceTypes.id, r.serviceTypeIds)));
  return types.length === r.serviceTypeIds.length && types.every((t) => t.portalRequest && t.active && priceAt(t, p) != null);
}

/** A photo sent with a request: kept with the customer's photos and documents, and named on the request. */
export async function addRequestPhoto(req: FastifyRequest, r: Request) {
  if (!r.customerId) throw new HttpError(400, "This request can't take photos");
  if (r.photos.length >= PORTAL_REQUEST_PHOTOS) throw new HttpError(400, `A request can have up to ${PORTAL_REQUEST_PHOTOS} photos`);
  const [{ n }] = await db.select({ n: sql<number>`count(*)::int` }).from(customerFiles).where(eq(customerFiles.customerId, r.customerId));
  if (n >= CUSTOMER_FILES_MAX) throw new HttpError(400, "We can't take more photos on your account here. Please text or email them to us");
  const file = await req.file();
  if (!file) throw new HttpError(400, "No photo was sent");
  if (!(PORTAL_PHOTO_TYPES as readonly string[]).includes(file.mimetype)) throw new HttpError(400, "Send a photo (JPG, PNG, HEIC, WebP or GIF)");
  let buf: Buffer;
  try { buf = await file.toBuffer(); } catch { throw new HttpError(400, "That photo is over 10 MB"); }
  if (!buf.length || buf.length > PORTAL_PHOTO_MAX_BYTES || file.file.truncated) throw new HttpError(400, "That photo is over 10 MB");
  const fileName = (file.filename || "photo").replace(/[^\w.\- ]/g, "_").slice(0, 120);
  const storageKey = `${r.companyId}/customers/${r.customerId}/${randomUUID()}-${fileName.replace(/\s+/g, "_")}`;
  await storage.put(storageKey, buf);
  const caption = `Sent with a request in the portal, ${dayWords(await companyDayOf(r.companyId, r.createdAt))}`;
  return db.transaction(async (tx) => {
    const [cur] = await tx.select({ photos: websiteRequests.photos }).from(websiteRequests).where(eq(websiteRequests.id, r.id)).for("update");
    if ((cur?.photos.length ?? 0) >= PORTAL_REQUEST_PHOTOS) throw new HttpError(400, `A request can have up to ${PORTAL_REQUEST_PHOTOS} photos`);
    const [f] = await tx.insert(customerFiles).values({ companyId: r.companyId, customerId: r.customerId!, fileName, contentType: file.mimetype, sizeBytes: buf.length, storageKey, caption }).returning({ id: customerFiles.id });
    const photos = [...(cur?.photos ?? []), { id: f.id, name: fileName }];
    await tx.update(websiteRequests).set({ photos }).where(eq(websiteRequests.id, r.id));
    return { photos: photos.length };
  });
}
