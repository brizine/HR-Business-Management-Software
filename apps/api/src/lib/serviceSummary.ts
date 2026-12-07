import { randomBytes } from "node:crypto";
import { and, asc, eq, gt, inArray, isNull } from "drizzle-orm";
import { formatAddress, treatedAreaLabel, visitMessageOptions, type ServiceSummary, type VisitMessageOptions } from "@crewdesk/shared";
import { db } from "../db";
import { applicationRecordProducts, applicationRecords, companies, employees, properties, visitLines, visits } from "../db/schema";
import { WEB_URL } from "./channels";
import { localDate } from "./tz";

/**
 * The service summary: a page a customer opens from the "your service is complete" message, with no sign-in. It
 * shows one finished work order: when, where, what was done and by whom (first name), the products applied, and
 * the next service on the calendar. No prices, and nothing the office wrote for itself. The crew's own notes show
 * only if the office chose that.
 */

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
  // Two messages at once: whichever wrote first wins, and both use that one.
  await db.update(visits).set({ summaryToken: randomBytes(12).toString("base64url") }).where(and(eq(visits.id, v.id), isNull(visits.summaryToken)));
  const [row] = await db.select({ t: visits.summaryToken }).from(visits).where(eq(visits.id, v.id));
  return row?.t ? summaryUrl(row.t) : null;
}

export async function serviceSummary(token: string): Promise<ServiceSummary | null> {
  if (!/^[A-Za-z0-9_-]{12,40}$/.test(token)) return null;
  const [v] = await db.select().from(visits).where(eq(visits.summaryToken, token));
  // Opened again after it was sent (a mistake being fixed): nothing to show until it's completed again.
  if (!v || v.status !== "completed") return null;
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
  };
}
