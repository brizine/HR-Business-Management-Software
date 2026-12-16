import { and, asc, eq, inArray, sql } from "drizzle-orm";
import { techNoteDates, techNoteInEffect, type TechNoteScope } from "@crewdesk/shared";
import { db } from "../db";
import { employees, packageLines, propertyPackageRounds, propertyPackages, serviceTypes, techNoteViews, techNotes, visitLines, visits } from "../db/schema";
import { HttpError } from "./errors";

type Note = typeof techNotes.$inferSelect;
/** `packageRoundId`: which of its package's rounds it is (for a note on some of them). */
type VisitLike = { id: string; propertyPackageId: string | null; packageRoundId?: string | null };

/**
 * The notes for the tech on each of these work orders: its own, and its package's on that property (Master: all its
 * work orders; By service: those with one of the note's services on a line; Some of its services: those for the note's
 * rounds). With `day`, only those in effect that day. Oldest first.
 */
export async function notesForVisits(vs: VisitLike[], day?: string) {
  const out = new Map<string, Note[]>();
  if (!vs.length) return out;
  const ids = vs.map((v) => v.id);
  const pps = [...new Set(vs.map((v) => v.propertyPackageId).filter((x): x is string => !!x))];
  const rows = await db.select().from(techNotes)
    .where(sql`(${techNotes.scope} = 'visit' and ${inArray(techNotes.visitId, ids)})${pps.length ? sql` or (${techNotes.scope} in ('package', 'service', 'round') and ${inArray(techNotes.propertyPackageId, pps)})` : sql``}`)
    .orderBy(asc(techNotes.createdAt));
  if (!rows.length) return out;
  // By service: the services on each work order's lines.
  const services = rows.some((n) => n.scope === "service")
    ? await db.select({ visitId: visitLines.visitId, serviceTypeId: visitLines.serviceTypeId }).from(visitLines).where(inArray(visitLines.visitId, ids))
    : [];
  for (const v of vs) {
    const mine = rows.filter((n) => {
      if (day && !techNoteInEffect(n, day)) return false;
      if (n.scope === "visit") return n.visitId === v.id;
      if (n.propertyPackageId !== v.propertyPackageId) return false;
      if (n.scope === "round") return !!v.packageRoundId && n.packageRoundIds.includes(v.packageRoundId);
      return n.scope === "package" || services.some((s) => s.visitId === v.id && s.serviceTypeId && n.serviceTypeIds.includes(s.serviceTypeId));
    });
    if (mine.length) out.set(v.id, mine);
  }
  return out;
}

type Writer = Pick<typeof db, "select" | "insert">;
/**
 * Renewal: the notes for the tech on last season's package (Master and By service) go onto next season's, so a
 * standing instruction ("gate on the left, dog in the back yard") doesn't stop when the season does. A note whose
 * last day has passed stays behind, and one that's already on next season's (the same words, for the same work
 * orders) isn't doubled. Says how many were carried.
 */
export async function carryTechNotes(tx: Writer, o: { fromId: string; toId: string; today: string }): Promise<number> {
  if (o.fromId === o.toId) return 0;
  const old = await tx.select().from(techNotes).where(and(eq(techNotes.propertyPackageId, o.fromId), inArray(techNotes.scope, ["package", "service", "round"]))).orderBy(asc(techNotes.createdAt));
  const live = old.filter((n) => !n.endDate || n.endDate >= o.today);
  if (!live.length) return 0;
  // A note on some of the services: the renewal's rounds, matched by id, or by name when it renews into another package.
  // One whose services are all gone isn't carried.
  const roundIds = [...new Set(live.flatMap((n) => n.packageRoundIds))];
  const names = new Map((roundIds.length ? await tx.select({ id: packageLines.id, name: packageLines.description }).from(packageLines).where(inArray(packageLines.id, roundIds)) : []).map((r) => [r.id, r.name.trim().toLowerCase()]));
  const theirs = roundIds.length ? await tx.select({ id: packageLines.id, name: packageLines.description }).from(propertyPackageRounds)
    .innerJoin(packageLines, eq(packageLines.id, propertyPackageRounds.roundId)).where(eq(propertyPackageRounds.propertyPackageId, o.toId)) : [];
  const onto = (id: string) => theirs.find((r) => r.id === id)?.id ?? theirs.find((r) => r.name.trim().toLowerCase() === names.get(id))?.id;
  const mapped = live.map((n) => n.scope === "round" ? { ...n, packageRoundIds: [...new Set(n.packageRoundIds.map(onto).filter((x): x is string => !!x))] } : n)
    .filter((n) => n.scope !== "round" || n.packageRoundIds.length);
  const there = await tx.select().from(techNotes).where(eq(techNotes.propertyPackageId, o.toId));
  const same = (a: Note, b: Note) => a.scope === b.scope && a.body.trim() === b.body.trim() && [...a.serviceTypeIds].sort().join() === [...b.serviceTypeIds].sort().join()
    && [...a.packageRoundIds].sort().join() === [...b.packageRoundIds].sort().join();
  const fresh = mapped.filter((n) => !there.some((t) => same(t, n)));
  if (fresh.length) {
    await tx.insert(techNotes).values(fresh.map((n) => ({
      companyId: n.companyId, propertyId: n.propertyId, scope: n.scope, propertyPackageId: o.toId, serviceTypeIds: n.serviceTypeIds, packageRoundIds: n.packageRoundIds, body: n.body,
      startDate: n.startDate, endDate: n.endDate, createdById: n.createdById, updatedById: n.updatedById,
    })));
  }
  return fresh.length;
}

/** What a note is for, in words: "This work order", "Master: every work order from Eco Lawn", "By service (Eco Lawn): Aeration". */
export async function scopeLabels(notes: Note[]) {
  const pps = [...new Set(notes.map((n) => n.propertyPackageId).filter((x): x is string => !!x))];
  const names = new Map((pps.length ? await db.select({ id: propertyPackages.id, name: propertyPackages.packageName }).from(propertyPackages).where(inArray(propertyPackages.id, pps)) : []).map((p) => [p.id, p.name]));
  const svcIds = [...new Set(notes.flatMap((n) => n.serviceTypeIds))];
  const svc = new Map((svcIds.length ? await db.select({ id: serviceTypes.id, name: serviceTypes.name }).from(serviceTypes).where(inArray(serviceTypes.id, svcIds)) : []).map((s) => [s.id, s.name]));
  const roundIds = [...new Set(notes.flatMap((n) => n.packageRoundIds ?? []))];
  const rounds = new Map((roundIds.length ? await db.select({ id: packageLines.id, name: packageLines.description }).from(packageLines).where(inArray(packageLines.id, roundIds)) : []).map((r) => [r.id, r.name]));
  return (n: Note) => {
    const pkg = (n.propertyPackageId && names.get(n.propertyPackageId)) || "the package";
    const scope = n.scope as TechNoteScope;
    if (scope === "package") return `Master: every work order from ${pkg}`;
    if (scope === "service") return `By service (${pkg}): ${n.serviceTypeIds.map((id) => svc.get(id) ?? "a deleted service").join(", ")}`;
    if (scope === "round") return `${pkg}: ${n.packageRoundIds.map((id) => rounds.get(id) ?? "a removed service").join(", ")}`;
    return "This work order";
  };
}

/** What the crew sees: each note's words, what it's for and its dates. */
export async function crewNotes(vs: VisitLike[], day: string) {
  const byVisit = await notesForVisits(vs, day);
  const label = await scopeLabels([...byVisit.values()].flat());
  return new Map([...byVisit].map(([id, ns]) => [id, ns.map((n) => ({ id: n.id, body: n.body, scope: n.scope, scopeLabel: label(n), dates: techNoteDates(n) }))]));
}

/** For the office: every note on the work order (in effect today or not), with who wrote it and who has tapped Got it. */
export async function officeNotes(v: VisitLike, day: string) {
  const ns = (await notesForVisits([v])).get(v.id) ?? [];
  const label = await scopeLabels(ns);
  const who = [...new Set(ns.flatMap((n) => [n.createdById, n.updatedById]).filter((x): x is string => !!x))];
  const people = new Map((who.length ? await db.select({ id: employees.id, first: employees.firstName, last: employees.lastName }).from(employees).where(inArray(employees.id, who)) : []).map((e) => [e.id, `${e.first} ${e.last}`.trim()]));
  const seen = ns.length ? await db.select({ noteId: techNoteViews.noteId, at: techNoteViews.seenAt, first: employees.firstName, last: employees.lastName })
    .from(techNoteViews).innerJoin(employees, eq(employees.id, techNoteViews.employeeId))
    .where(and(eq(techNoteViews.visitId, v.id), inArray(techNoteViews.noteId, ns.map((n) => n.id)))).orderBy(asc(techNoteViews.seenAt)) : [];
  return ns.map((n) => ({
    id: n.id, body: n.body, scope: n.scope, serviceTypeIds: n.serviceTypeIds, roundIds: n.packageRoundIds, startDate: n.startDate, endDate: n.endDate,
    scopeLabel: label(n), dates: techNoteDates(n), inEffect: techNoteInEffect(n, day),
    createdBy: n.createdById ? people.get(n.createdById) ?? null : null, createdAt: n.createdAt, updatedAt: n.updatedAt,
    seenBy: seen.filter((s) => s.noteId === n.id).map((s) => ({ name: `${s.first} ${s.last}`.trim(), at: s.at })),
  }));
}

/** The services on a work order's package (for By service), with their names. */
export async function packageServices(propertyPackageId: string) {
  const [pp] = await db.select({ id: propertyPackages.id, name: propertyPackages.packageName, packageId: propertyPackages.packageId }).from(propertyPackages).where(eq(propertyPackages.id, propertyPackageId));
  if (!pp) return null;
  // The services its work orders do: the package's rounds, and any on its work orders' lines.
  const rows = await db.selectDistinct({ id: serviceTypes.id, name: serviceTypes.name }).from(visitLines)
    .innerJoin(visits, eq(visits.id, visitLines.visitId)).innerJoin(serviceTypes, eq(serviceTypes.id, visitLines.serviceTypeId))
    .where(eq(visits.propertyPackageId, pp.id));
  const rounds = pp.packageId ? await db.execute(sql`select distinct st.id, st.name from package_lines pl join service_types st on st.id = pl.service_type_id where pl.package_id = ${pp.packageId}`) : { rows: [] };
  const all = new Map<string, string>([...rows.map((r) => [r.id, r.name] as const), ...(rounds.rows as { id: string; name: string }[]).map((r) => [r.id, r.name] as const)]);
  return { id: pp.id, name: pp.name, services: [...all].map(([id, name]) => ({ id, name })).sort((a, b) => a.name.localeCompare(b.name)) };
}

/**
 * Edit package → Notes for the tech: the package's own notes on this property (Master and By service), in effect today
 * or not, oldest first, with who wrote each and who has tapped Got it (on which work order).
 */
export async function packageNotes(propertyPackageId: string, day: string) {
  const ns = await db.select().from(techNotes)
    .where(and(eq(techNotes.propertyPackageId, propertyPackageId), inArray(techNotes.scope, ["package", "service", "round"]))).orderBy(asc(techNotes.createdAt));
  const label = await scopeLabels(ns);
  const who = [...new Set(ns.flatMap((n) => [n.createdById, n.updatedById]).filter((x): x is string => !!x))];
  const people = new Map((who.length ? await db.select({ id: employees.id, first: employees.firstName, last: employees.lastName }).from(employees).where(inArray(employees.id, who)) : [])
    .map((e) => [e.id, `${e.first} ${e.last}`.trim()]));
  const seen = ns.length ? await db.select({ noteId: techNoteViews.noteId, at: techNoteViews.seenAt, first: employees.firstName, last: employees.lastName, number: visits.number })
    .from(techNoteViews).innerJoin(employees, eq(employees.id, techNoteViews.employeeId)).innerJoin(visits, eq(visits.id, techNoteViews.visitId))
    .where(inArray(techNoteViews.noteId, ns.map((n) => n.id))).orderBy(asc(techNoteViews.seenAt)) : [];
  return ns.map((n) => ({
    id: n.id, body: n.body, scope: n.scope, serviceTypeIds: n.serviceTypeIds, roundIds: n.packageRoundIds, startDate: n.startDate, endDate: n.endDate,
    scopeLabel: label(n), dates: techNoteDates(n), inEffect: techNoteInEffect(n, day),
    createdBy: n.createdById ? people.get(n.createdById) ?? null : null, createdAt: n.createdAt, updatedAt: n.updatedAt,
    seenBy: seen.filter((s) => s.noteId === n.id).map((s) => ({ name: `${s.first} ${s.last}`.trim(), at: s.at, workOrder: s.number })),
  }));
}

/** The rounds a note on some of a package's services is for, checked against the package on the property (in its order). */
export async function roundsOfPackage(propertyPackageId: string, roundIds: string[]) {
  const wanted = new Set(roundIds);
  const ok = await db.select({ id: propertyPackageRounds.roundId }).from(propertyPackageRounds).where(eq(propertyPackageRounds.propertyPackageId, propertyPackageId));
  const have = new Set(ok.map((r) => r.id));
  if ([...wanted].some((id) => !have.has(id))) throw new HttpError(400, "Pick services from this package");
  return [...wanted];
}
