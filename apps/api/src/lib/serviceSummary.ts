import { randomBytes } from "node:crypto";
import { and, asc, eq, gt, inArray, isNull, sql } from "drizzle-orm";
import { SUMMARY_PHOTO_LABELS, SUMMARY_PHOTO_TYPES, formatAddress, treatedAreaLabel, visitMessageOptions, type ServiceSummary, type VisitMessageOptions } from "@crewdesk/shared";
import { db } from "../db";
import { applicationRecordProducts, applicationRecords, companies, employees, invoices, properties, visitFiles, visitLines, visits } from "../db/schema";
import { paperPayUrl } from "./invoices";
import { stripeConfig } from "./stripe";
import { WEB_URL } from "./channels";
import { localDate } from "./tz";

/**
 * The service summary: a page a customer opens from the "your service is complete" message, with no sign-in. It
 * shows one finished work order: when, where, what was done and by whom (first name), the products applied, its
 * photos, and the next service on the calendar. No prices, and nothing the office wrote for itself. The crew's own
 * notes show only if the office chose that. The portal shows the same thing for each finished service on its
 * Services page.
 */

/** How many photos a summary shows. */
const SUMMARY_PHOTOS_MAX = 12;
/**
 * The photos a customer may see on a finished work order's summary: pictures the crew labelled Before, After or
 * Proof of service. Never a Problem photo, one nobody labelled, a document or a video.
 */
const shownPhotos = (visitId: string) => and(eq(visitFiles.visitId, visitId), inArray(visitFiles.label, [...SUMMARY_PHOTO_LABELS]), inArray(visitFiles.contentType, [...SUMMARY_PHOTO_TYPES]));

/** The office's choices for reminders, the summary page and review requests. */
export async function messageOptions(companyId: string): Promise<VisitMessageOptions> {
  const [c] = await db.select({ o: companies.visitMessageOptions }).from(companies).where(eq(companies.id, companyId));
  return visitMessageOptions(c?.o);
}

export const summaryUrl = (token: string) => `${WEB_URL}/service/${token}`;

/** A completed work order's summary link, made the first time it's asked for. Null until the work order is completed. */
export async function summaryLinkFor(v: { id: string; status: string; summaryToken: string | null }): Promise<string | null> {
  if (v.status !== "completed") return null;
  if (v.summaryToken) return summaryUrl(v.summaryToken);
  const t = await summaryTokenFor(v.id);
  return t ? summaryUrl(t) : null;
}

/**
 * A work order's summary link code, made now if it has none: also before the work is done, for the QR code on a
 * bill printed to leave on the door (the page shows the service once it's finished).
 */
export async function summaryTokenFor(visitId: string): Promise<string | null> {
  // Two at once: whichever wrote first wins, and both use that one.
  await db.update(visits).set({ summaryToken: randomBytes(12).toString("base64url") }).where(and(eq(visits.id, visitId), isNull(visits.summaryToken)));
  const [row] = await db.select({ t: visits.summaryToken }).from(visits).where(eq(visits.id, visitId));
  return row?.t ?? null;
}

/** The finished work order a summary link opens. Null for a link that isn't one, or one whose work order isn't completed (any more). */
async function visitByToken(token: string) {
  if (!/^[A-Za-z0-9_-]{12,40}$/.test(token)) return null;
  const [v] = await db.select().from(visits).where(eq(visits.summaryToken, token));
  // Opened again after it was sent (a mistake being fixed): nothing to show until it's completed again.
  return v && v.status === "completed" ? v : null;
}

/** The summary a link opens (no sign-in: the link's own code is the key). */
export async function serviceSummary(token: string): Promise<ServiceSummary | null> {
  const v = await visitByToken(token);
  const s = v ? await summaryOf(v) : null;
  return s && v ? { ...s, ...(await billOf(v)) } : null;
}

/**
 * The bill for a finished service, for its page: once its invoice is sent, what's still owed and a link to pay it
 * (the invoice's own pay page). Before that, only that it's coming, when a bill was left on the door for it.
 */
async function billOf(v: typeof visits.$inferSelect): Promise<Pick<ServiceSummary, "bill" | "billPending">> {
  const [inv] = v.invoiceId ? await db.select().from(invoices).where(eq(invoices.id, v.invoiceId)) : [];
  if (inv && inv.number != null && inv.status !== "draft" && inv.status !== "void") {
    const dueCents = Math.max(0, inv.totalCents - inv.paidCents - inv.creditedCents);
    const payUrl = dueCents > 0 && (await stripeConfig(v.companyId)) ? await paperPayUrl(inv) : null;
    return { bill: { number: inv.number, dueCents, payUrl } };
  }
  return v.doorBillPrintedAt ? { billPending: true } : {};
}

/** The same summary for a finished work order, for the portal (which has already checked the customer may see it). */
export async function visitSummary(companyId: string, visitId: string): Promise<ServiceSummary | null> {
  const [v] = await db.select().from(visits).where(and(eq(visits.id, visitId), eq(visits.companyId, companyId)));
  return v && v.status === "completed" ? summaryOf(v) : null;
}

/** One of a summary's photos, to show: by the link's code, or by the work order. Null when it isn't one a customer may see. */
export async function summaryPhoto(by: { token: string } | { companyId: string; visitId: string }, fileId: string) {
  if (!/^[0-9a-f-]{36}$/i.test(fileId)) return null;
  const v = "token" in by ? await visitByToken(by.token) : (await db.select().from(visits).where(and(eq(visits.id, by.visitId), eq(visits.companyId, by.companyId), eq(visits.status, "completed"))))[0];
  if (!v || !(await messageOptions(v.companyId)).summaryPhotos) return null;
  const [f] = await db.select().from(visitFiles).where(and(shownPhotos(v.id), eq(visitFiles.id, fileId)));
  return f ?? null;
}

/** How many photos each of these finished work orders shows a customer (none listed when the office doesn't show photos). */
export async function summaryPhotoCounts(companyId: string, visitIds: string[]): Promise<Map<string, number>> {
  if (!visitIds.length || !(await messageOptions(companyId)).summaryPhotos) return new Map();
  const rows = await db.select({ visitId: visitFiles.visitId, n: sql<number>`count(*)::int` }).from(visitFiles)
    .where(and(eq(visitFiles.companyId, companyId), inArray(visitFiles.visitId, visitIds), inArray(visitFiles.label, [...SUMMARY_PHOTO_LABELS]), inArray(visitFiles.contentType, [...SUMMARY_PHOTO_TYPES])))
    .groupBy(visitFiles.visitId);
  return new Map(rows.map((r) => [r.visitId, Math.min(r.n, SUMMARY_PHOTOS_MAX)]));
}

async function summaryOf(v: typeof visits.$inferSelect): Promise<ServiceSummary | null> {
  const [co] = await db.select().from(companies).where(eq(companies.id, v.companyId));
  if (!co) return null;
  const opts = visitMessageOptions(co.visitMessageOptions);
  const [p] = v.propertyId ? await db.select().from(properties).where(eq(properties.id, v.propertyId)) : [];
  const lines = await db.select({ d: visitLines.description }).from(visitLines).where(eq(visitLines.visitId, v.id)).orderBy(asc(visitLines.sortOrder));
  const [who] = v.finishedById ? await db.select({ first: employees.firstName }).from(employees).where(eq(employees.id, v.finishedById)) : [];
  let products: ServiceSummary["products"] = null;
  if (opts.summaryProducts) {
    const records = await db.select({ id: applicationRecords.id, area: applicationRecords.treatedArea }).from(applicationRecords)
      .where(and(eq(applicationRecords.visitId, v.id), isNull(applicationRecords.voidedAt)));
    const rows = records.length ? await db.select({ recordId: applicationRecordProducts.recordId, name: applicationRecordProducts.tradeName, targets: applicationRecordProducts.targets })
      .from(applicationRecordProducts).where(inArray(applicationRecordProducts.recordId, records.map((r) => r.id))).orderBy(asc(applicationRecordProducts.sortOrder)) : [];
    const areaOf = new Map(records.map((r) => [r.id, treatedAreaLabel(r.area) || null]));
    const seen = new Set<string>();
    products = [];
    for (const r of rows) {
      const area = areaOf.get(r.recordId) ?? null, key = `${r.name}|${area ?? ""}`;
      if (seen.has(key)) continue;
      seen.add(key);
      products.push({ name: r.name, area, targets: r.targets?.trim() || null });
    }
  }
  // Before first, then after, then proof; each in the order they were taken.
  const photos = opts.summaryPhotos ? await db.select({ id: visitFiles.id, label: visitFiles.label, caption: visitFiles.caption }).from(visitFiles).where(shownPhotos(v.id))
    .orderBy(sql`array_position(array['before','after','proof'], ${visitFiles.label})`, sql`coalesce(${visitFiles.takenAt}, ${visitFiles.createdAt})`).limit(SUMMARY_PHOTOS_MAX) : [];
  const tz = co.timezone ?? "America/Chicago";
  const today = localDate(new Date(), tz);
  const [next] = v.propertyId ? await db.select({ date: visits.date, title: visits.title }).from(visits)
    .where(and(eq(visits.companyId, v.companyId), eq(visits.propertyId, v.propertyId), eq(visits.status, "open"), gt(visits.date, today))).orderBy(asc(visits.date)).limit(1) : [];
  return {
    company: { id: co.id, name: co.name, phone: co.phone ?? null, hasLogo: !!co.logoKey, canText: !!co.texting },
    completedOn: v.completedAt ? localDate(v.completedAt, tz) : v.date ?? today, completedTime: v.completedAt ? v.completedAt.toLocaleTimeString("en-US", { timeZone: tz, hour: "numeric", minute: "2-digit" }) : null,
    address: p ? formatAddress(p) : v.location ?? "", title: v.title, services: lines.map((l) => l.d).filter(Boolean),
    by: who?.first ?? null, products, notes: opts.summaryNotes ? v.completionNotes?.trim() || null : null,
    next: next?.date ? { date: next.date, title: next.title } : null,
    photos: photos.map((f) => ({ id: f.id, label: f.label as ServiceSummary["photos"][number]["label"], caption: f.caption?.trim() || null })),
  };
}
