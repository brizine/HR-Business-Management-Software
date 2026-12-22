import { and, asc, desc, eq, inArray, isNull, ne, sql } from "drizzle-orm";
import { formatAddress, roundMissed, roundTiming } from "@crewdesk/shared";
import { db } from "../db";
import { summaryPhotoCounts } from "./serviceSummary";
import { customerCredits, customerPaymentMethods, invoices, prepayments, properties, propertyAssignments, visitLines, visits } from "../db/schema";

/**
 * The services side of the customer portal: what's coming and what's been done at each property the person is on
 * now (as its bill-to or as a resident), and the program (package) with its rounds. No prices and no notes: money
 * stays on invoices, which only the bill-to sees.
 */

/** A property the person is on now. `role`: bill_to when they pay for it (also when they live there too). */
export type PortalPlace = { propertyId: string; customerId: string; role: "bill_to" | "resident"; startDate: string; address: string };

export async function portalPlaces(companyId: string, customerIds: string[]): Promise<PortalPlace[]> {
  if (!customerIds.length) return [];
  const rows = await db.select({ a: propertyAssignments, p: properties }).from(propertyAssignments)
    .innerJoin(properties, eq(properties.id, propertyAssignments.propertyId))
    .where(and(eq(propertyAssignments.companyId, companyId), inArray(propertyAssignments.customerId, customerIds), isNull(propertyAssignments.endDate), ne(properties.status, "cancelled")))
    .orderBy(asc(properties.street));
  const by = new Map<string, PortalPlace>();
  for (const { a, p } of rows) {
    const was = by.get(p.id);
    // The same person as bill-to and resident (or two of their accounts on one property): the bill-to wins.
    if (was && (was.role === "bill_to" || a.role !== "bill_to")) { if (a.startDate < was.startDate && was.role === a.role) was.startDate = a.startDate; continue; }
    by.set(p.id, { propertyId: p.id, customerId: a.customerId, role: a.role as "bill_to" | "resident", startDate: a.startDate, address: formatAddress(p) });
  }
  return [...by.values()];
}

/**
 * The accounts that are here for services only: a resident (a tenant) who pays for nothing. They're on a property
 * as its resident, bill-to of none, and have no money of their own with the company (no invoice, prepayment, credit
 * or saved card). Their sign-in shows services and never a balance, a card or a way to pay.
 */
export async function servicesOnly(companyId: string, customerIds: string[]): Promise<Set<string>> {
  if (!customerIds.length) return new Set();
  const roles = await db.select({ customerId: propertyAssignments.customerId, role: propertyAssignments.role }).from(propertyAssignments)
    .where(and(eq(propertyAssignments.companyId, companyId), inArray(propertyAssignments.customerId, customerIds), isNull(propertyAssignments.endDate)));
  const residents = new Set(roles.filter((r) => r.role === "resident").map((r) => r.customerId));
  for (const r of roles) if (r.role === "bill_to") residents.delete(r.customerId);
  if (!residents.size) return residents;
  const ids = [...residents];
  const money = [
    ...(await db.selectDistinct({ id: invoices.customerId }).from(invoices).where(and(inArray(invoices.customerId, ids), ne(invoices.status, "draft")))),
    ...(await db.selectDistinct({ id: prepayments.customerId }).from(prepayments).where(and(inArray(prepayments.customerId, ids), ne(prepayments.status, "void")))),
    ...(await db.selectDistinct({ id: customerCredits.customerId }).from(customerCredits).where(and(inArray(customerCredits.customerId, ids), ne(customerCredits.status, "void")))),
    ...(await db.selectDistinct({ id: customerPaymentMethods.customerId }).from(customerPaymentMethods).where(inArray(customerPaymentMethods.customerId, ids))),
  ];
  for (const m of money) if (m.id) residents.delete(m.id);
  return residents;
}

export type PortalService = {
  id: string; propertyId: string;
  /** scheduled: has a day; waiting: to be scheduled (with the window it's due in, when it has one); done. */
  state: "scheduled" | "waiting" | "done";
  date: string | null; services: string[];
  /** For a finished one: how many photos its summary shows. */
  photos?: number;
  /** For one still to be scheduled: roughly when ("Mar to Apr"), from its window. */
  timing: string | null;
  /** The program round it is, when it's one. */
  round: string | null;
};
export type PortalProgram = {
  id: string; name: string; season: string | null; state: "active" | "paused" | "next_season";
  rounds: { name: string; timing: string | null; state: "done" | "scheduled" | "coming" | "missed" | "skipped" | "next_season"; date: string | null }[];
};
export type PortalProperty = {
  id: string; address: string; role: "bill_to" | "resident";
  next: PortalService | null; upcoming: PortalService[]; waiting: PortalService[]; past: PortalService[]; programs: PortalProgram[];
};

const PAST_LIMIT = 40;

/** What someone may see at a property: from the day they came onto it; the bill-to also sees everything billed to them. */
const maySee = (place: PortalPlace, customerIds: string[], v: { date: string | null; customerId: string }) =>
  !v.date || v.date >= place.startDate || (place.role === "bill_to" && customerIds.includes(v.customerId));

/** A finished service one of these customers may open (the same rule as the Services page's own list). Null when they may not. */
export async function portalVisit(companyId: string, customerIds: string[], visitId: string): Promise<{ id: string; propertyId: string } | null> {
  if (!/^[0-9a-f-]{36}$/i.test(visitId)) return null;
  const [v] = await db.select({ id: visits.id, propertyId: visits.propertyId, customerId: visits.customerId, date: visits.date }).from(visits)
    .where(and(eq(visits.id, visitId), eq(visits.companyId, companyId), eq(visits.status, "completed")));
  if (!v?.propertyId || !v.date) return null;
  const place = (await portalPlaces(companyId, customerIds)).find((p) => p.propertyId === v.propertyId);
  return place && maySee(place, customerIds, v) ? { id: v.id, propertyId: v.propertyId } : null;
}

/** Everything on the Services page, property by property. */
export async function portalServices(companyId: string, customerIds: string[], today: string): Promise<PortalProperty[]> {
  const places = await portalPlaces(companyId, customerIds);
  if (!places.length) return [];
  const propertyIds = places.map((p) => p.propertyId);
  const rows = await db.select({
    id: visits.id, propertyId: visits.propertyId, customerId: visits.customerId, status: visits.status, date: visits.date, title: visits.title,
    releaseOn: visits.releaseOn, dueBy: visits.dueBy, propertyPackageId: visits.propertyPackageId, packageRoundId: visits.packageRoundId,
  }).from(visits)
    .where(and(eq(visits.companyId, companyId), inArray(visits.propertyId, propertyIds), inArray(visits.status, ["open", "on_site", "completed"])))
    .orderBy(desc(sql`coalesce(${visits.date}, '9999-12-31')`)).limit(4000);
  const lines = rows.length ? await db.select({ visitId: visitLines.visitId, description: visitLines.description }).from(visitLines)
    .where(inArray(visitLines.visitId, rows.map((r) => r.id))).orderBy(asc(visitLines.sortOrder)) : [];
  const said = new Map<string, string[]>();
  for (const l of lines) said.set(l.visitId, [...(said.get(l.visitId) ?? []), l.description]);

  const { enrollmentViews } = await import("../routes/packages");
  const enrolled = (await Promise.all(propertyIds.map((id) => enrollmentViews(companyId, { propertyId: id })))).flat();
  const roundName = new Map<string, string>();
  for (const e of enrolled) for (const r of e.rounds) roundName.set(`${e.id}:${r.roundId}`, r.name);

  const photos = await summaryPhotoCounts(companyId, rows.filter((v) => v.status === "completed").map((v) => v.id));

  return places.map((place) => {
    const mine = rows.filter((v) => v.propertyId === place.propertyId && maySee(place, customerIds, v));
    const view = (v: (typeof rows)[number], state: PortalService["state"]): PortalService => ({
      id: v.id, propertyId: place.propertyId, state, date: state === "waiting" ? null : v.date,
      ...(state === "done" && photos.get(v.id) ? { photos: photos.get(v.id) } : {}),
      services: said.get(v.id)?.length ? said.get(v.id)! : [v.title],
      timing: state === "waiting" ? roundTiming(v.releaseOn, v.dueBy) : null,
      round: v.propertyPackageId && v.packageRoundId ? roundName.get(`${v.propertyPackageId}:${v.packageRoundId}`) ?? null : null,
    });
    const open = mine.filter((v) => v.status !== "completed");
    const upcoming = open.filter((v) => v.date && v.date >= today).sort((a, b) => a.date!.localeCompare(b.date!)).map((v) => view(v, "scheduled"));
    // No day yet (or its day went by without it being done): to be scheduled, soonest window first.
    const waiting = open.filter((v) => !v.date || v.date < today)
      .sort((a, b) => (a.releaseOn ?? a.dueBy ?? "9999").localeCompare(b.releaseOn ?? b.dueBy ?? "9999")).map((v) => view(v, "waiting"));
    const past = mine.filter((v) => v.status === "completed" && v.date).sort((a, b) => b.date!.localeCompare(a.date!)).slice(0, PAST_LIMIT).map((v) => view(v, "done"));
    const programs: PortalProgram[] = enrolled.filter((e) => e.propertyId === place.propertyId && ["active", "paused", "pending"].includes(e.status)).map((e) => ({
      id: e.id, name: e.packageName, season: e.season, state: e.status === "pending" ? "next_season" as const : e.status === "paused" ? "paused" as const : "active" as const,
      rounds: e.rounds.filter((r) => r.included).map((x) => {
        // A round whose work order stayed cancelled (its window passed while the package was cancelled) has none, to the customer.
        // (The same for one on hold while the package is paused.)
        const r = x.visit?.status === "cancelled" || x.visit?.status === "held" ? { ...x, visit: null } : x;
        const timing = roundTiming(r.startDate, r.endDate);
        if (e.status === "pending") return { name: r.name, timing, state: "next_season" as const, date: null };
        if (r.visit?.status === "completed") return { name: r.name, timing, state: "done" as const, date: r.visit.date };
        if (r.visit?.status === "skipped") return { name: r.name, timing, state: "skipped" as const, date: null };
        if (r.visit?.date && r.visit.date >= today) return { name: r.name, timing, state: "scheduled" as const, date: r.visit.date };
        if (!r.visit && roundMissed(r, today)) return { name: r.name, timing, state: "missed" as const, date: null };
        return { name: r.name, timing, state: "coming" as const, date: null };
      }),
    }));
    return { id: place.propertyId, address: place.address, role: place.role, next: upcoming[0] ?? waiting[0] ?? null, upcoming, waiting, past, programs };
  });
}

/** The one service that's next across every property (a scheduled one before one still to be scheduled). */
export function nextService(list: PortalProperty[]): (PortalService & { address: string }) | null {
  const all = list.flatMap((p) => (p.next ? [{ ...p.next, address: p.address }] : []));
  const scheduled = all.filter((s) => s.state === "scheduled").sort((a, b) => a.date!.localeCompare(b.date!));
  return scheduled[0] ?? all[0] ?? null;
}
