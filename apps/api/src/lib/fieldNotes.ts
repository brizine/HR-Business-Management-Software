import { and, desc, eq, inArray, isNull, sql, type SQL } from "drizzle-orm";
import { customerName, distanceMeters, formatAddress, isImageType, isVideoType, type FieldNoteInput, type FieldNoteScope, type FieldNoteView } from "@crewdesk/shared";
import { db } from "../db";
import { customers, employees, fieldNotes, properties, visitFiles, visits } from "../db/schema";
import { notify, staffWithRole } from "./notify";

type Note = typeof fieldNotes.$inferSelect;

/** Notes as the office reads them: who wrote each, on which stop, where and for whom. */
export async function fieldNoteViews(companyId: string, where?: SQL, limit = 200): Promise<FieldNoteView[]> {
  const rows = await db.select().from(fieldNotes).where(and(eq(fieldNotes.companyId, companyId), where)).orderBy(desc(fieldNotes.createdAt)).limit(limit);
  return viewsOf(rows);
}

async function viewsOf(rows: Note[]): Promise<FieldNoteView[]> {
  if (!rows.length) return [];
  const ids = <T extends string | null>(xs: T[]) => [...new Set(xs.filter((x): x is NonNullable<T> => !!x))] as string[];
  const who = ids(rows.flatMap((r) => [r.createdById, r.reviewedById]));
  const people = new Map((who.length ? await db.select({ id: employees.id, first: employees.firstName, last: employees.lastName }).from(employees).where(inArray(employees.id, who)) : []).map((e) => [e.id, `${e.first} ${e.last}`.trim()]));
  const vIds = ids(rows.map((r) => r.visitId)), pIds = ids(rows.map((r) => r.propertyId)), cIds = ids(rows.map((r) => r.customerId));
  const vs = new Map((vIds.length ? await db.select({ id: visits.id, number: visits.number, title: visits.title, date: visits.date }).from(visits).where(inArray(visits.id, vIds)) : []).map((v) => [v.id, v]));
  const ps = new Map((pIds.length ? await db.select().from(properties).where(inArray(properties.id, pIds)) : []).map((p) => [p.id, p]));
  const cs = new Map((cIds.length ? await db.select().from(customers).where(inArray(customers.id, cIds)) : []).map((c) => [c.id, c]));
  return rows.map((r) => {
    const v = r.visitId ? vs.get(r.visitId) : undefined, p = r.propertyId ? ps.get(r.propertyId) : undefined, c = r.customerId ? cs.get(r.customerId) : undefined;
    return {
      id: r.id, body: r.body, scope: r.scope as FieldNoteScope, by: r.createdById ? people.get(r.createdById) ?? null : null, at: r.createdAt.toISOString(),
      reviewedAt: r.reviewedAt?.toISOString() ?? null, reviewedBy: r.reviewedById ? people.get(r.reviewedById) ?? null : null, sharedAt: r.sharedAt?.toISOString() ?? null,
      visit: v ? { id: v.id, number: v.number, title: v.title, date: v.date } : null,
      property: p ? { id: p.id, address: formatAddress(p) } : null,
      customer: c ? { id: c.id, name: customerName(c) } : null,
    };
  });
}

/** A tech's note from a stop: kept for the office, and the people who run the schedule are told. */
export async function addFieldNote(v: { id: string; companyId: string; number: number; title: string; propertyId: string | null; customerId: string }, input: FieldNoteInput, by: string) {
  // "Every visit here" needs a property to be about; a work order without one keeps it as a note on this visit.
  const scope: FieldNoteScope = input.scope === "property" && v.propertyId ? "property" : "visit";
  const [row] = await db.insert(fieldNotes).values({ companyId: v.companyId, visitId: v.id, propertyId: v.propertyId, customerId: v.customerId, scope, body: input.body, createdById: by }).returning();
  const [view] = await viewsOf([row]);
  notify(v.companyId, (await staffWithRole(v.companyId, "manager", "customers")).filter((id) => id !== by), {
    kind: "workorders.field_note", title: scope === "property" ? "Note from the field, for every visit there" : "Note from the field",
    body: `${[view.by, view.property?.address ?? `WO-${v.number} ${v.title}`].filter(Boolean).join(", ")}: ${input.body.slice(0, 200)}`,
    link: { screen: "field-notes" },
  });
  return view;
}

/** The notes on each work order, oldest first, with whether the office has read each. */
export async function notesByVisit(visitIds: string[]) {
  const out = new Map<string, { id: string; body: string; scope: FieldNoteScope; by: string | null; byId: string | null; at: string; reviewed: boolean; shared: boolean }[]>();
  if (!visitIds.length) return out;
  const rows = await db.select({ n: fieldNotes, first: employees.firstName, last: employees.lastName }).from(fieldNotes).leftJoin(employees, eq(employees.id, fieldNotes.createdById))
    .where(inArray(fieldNotes.visitId, visitIds)).orderBy(fieldNotes.createdAt);
  for (const { n, first, last } of rows) {
    const list = out.get(n.visitId!) ?? [];
    list.push({ id: n.id, body: n.body, scope: n.scope as FieldNoteScope, by: first ? `${first} ${last}`.trim() : null, byId: n.createdById, at: n.createdAt.toISOString(), reviewed: !!n.reviewedAt, shared: !!n.sharedAt });
    out.set(n.visitId!, list);
  }
  return out;
}

/** How many notes still wait for the office. */
export async function unreviewedCount(companyId: string) {
  const [r] = await db.select({ n: sql<number>`count(*)::int` }).from(fieldNotes).where(and(eq(fieldNotes.companyId, companyId), isNull(fieldNotes.reviewedAt)));
  return r?.n ?? 0;
}

/** What counts as a photo in a property's gallery: pictures and short videos (not PDFs). */
export const isGalleryType = (t: string) => isImageType(t) || isVideoType(t);
const GALLERY = sql`(${visitFiles.contentType} like 'image/%' or ${visitFiles.contentType} like 'video/%')`;

/** How many photos each property has across all its work orders. */
export async function photoCountByProperty(propertyIds: string[]) {
  if (!propertyIds.length) return new Map<string, number>();
  const rows = await db.select({ propertyId: visits.propertyId, n: sql<number>`count(*)::int` }).from(visitFiles).innerJoin(visits, eq(visits.id, visitFiles.visitId))
    .where(and(inArray(visits.propertyId, propertyIds), GALLERY)).groupBy(visits.propertyId);
  return new Map(rows.map((r) => [r.propertyId!, r.n]));
}

/** A property's photos from every work order there, newest first. */
export async function propertyPhotos(companyId: string, propertyId: string, limit: number) {
  const rows = await db.select({ f: visitFiles, v: { id: visits.id, number: visits.number, title: visits.title, date: visits.date, completedAt: visits.completedAt }, first: employees.firstName, last: employees.lastName })
    .from(visitFiles).innerJoin(visits, eq(visits.id, visitFiles.visitId)).leftJoin(employees, eq(employees.id, visitFiles.uploadedById))
    .where(and(eq(visits.companyId, companyId), eq(visits.propertyId, propertyId), GALLERY)).orderBy(desc(visitFiles.createdAt)).limit(limit);
  const [{ n }] = await db.select({ n: sql<number>`count(*)::int` }).from(visitFiles).innerJoin(visits, eq(visits.id, visitFiles.visitId))
    .where(and(eq(visits.companyId, companyId), eq(visits.propertyId, propertyId), GALLERY));
  const [place] = await db.select({ lat: properties.lat, lng: properties.lng }).from(properties).where(eq(properties.id, propertyId));
  const pin = place?.lat != null && place.lng != null ? { lat: place.lat, lng: place.lng } : null;
  return {
    total: n,
    photos: rows.map(({ f, v, first, last }) => ({
      id: f.id, fileName: f.fileName, contentType: f.contentType, sizeBytes: f.sizeBytes, caption: f.caption, label: f.label, createdAt: f.createdAt.toISOString(),
      takenAt: f.takenAt?.toISOString() ?? null,
      location: f.lat != null && f.lng != null ? { lat: f.lat, lng: f.lng, accuracy: f.accuracyM, away: pin ? Math.round(distanceMeters({ lat: f.lat, lng: f.lng }, pin)) : null } : null,
      uploadedBy: first ? `${first} ${last}`.trim() : null,
      visit: { id: v.id, number: v.number, title: v.title, date: v.date ?? v.completedAt?.toISOString().slice(0, 10) ?? null },
    })),
  };
}
