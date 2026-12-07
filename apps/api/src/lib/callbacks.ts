import { and, asc, desc, eq, inArray } from "drizzle-orm";
import { TRIP_CHARGE_LABEL, visitNumber, type CallbackInput } from "@crewdesk/shared";
import { db } from "../db";
import { visitAssignees, visitLines, visits } from "../db/schema";
import { HttpError } from "./errors";
import { jobSources, newRecordCustom } from "./customFields";
import { companyToday } from "./payRates";
import { autoFormIds, formsFor, syncVisitForms } from "./visitForms";

/**
 * Callbacks: a return visit to put right a service already done, as its own kind of work order. It copies the
 * services of the work order it's for at no charge (no trip charge either, and set to "Don't invoice"), names that
 * work order and why, and is high priority. It goes on the waiting list, or on a day when one is given, with the crew that did the first visit.
 * A customer's re-treat request from the portal makes one too (lib/portalRequests.ts).
 */
export async function makeCallback(companyId: string, visitId: string, o: CallbackInput & { me: string | null }) {
  const [of] = await db.select().from(visits).where(and(eq(visits.id, visitId), eq(visits.companyId, companyId)));
  if (!of) throw new HttpError(404, "Work order not found");
  if (of.status !== "completed") throw new HttpError(400, "A callback is for a work order that's been completed");
  if (of.kind === "callback") throw new HttpError(400, "This is a callback itself. Make another from the work order it's for");
  const today = await companyToday(companyId);
  if (o.date && o.date < today) throw new HttpError(400, "Pick today or a later day for the callback");
  const was = await db.select().from(visitLines).where(eq(visitLines.visitId, of.id)).orderBy(asc(visitLines.sortOrder));
  const title = `Callback: ${of.title}`.slice(0, 200);
  const lines = was.filter((l) => l.description !== TRIP_CHARGE_LABEL).map((l) => ({
    serviceTypeId: l.serviceTypeId, description: l.description, quantity: l.quantity, budgetedHours: l.budgetedHours, unitPriceCents: 0, amountCents: 0, taxRate: 0,
    lawnArea: l.lawnArea, lawnAreaSqFt: l.lawnAreaSqFt, treatedArea: l.treatedArea,
  }));
  const done = of.completedAt ? new Date(of.completedAt).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" }) : null;
  const notes = [`Callback for ${visitNumber(of.number)}${done ? `, done on ${done}` : ""}.`, o.reason ? `Why: ${o.reason}` : null].filter(Boolean).join("\n");
  // Loaded here: the work order routes import half the server, this file among it.
  const { nextVisitNumber } = await import("../routes/visits");
  const custom = await newRecordCustom(companyId, "workorder", undefined, await jobSources(companyId, of.propertyId, of.customerId));
  const forms = await formsFor(companyId, await autoFormIds(companyId, lines.map((l) => l.serviceTypeId).filter((x): x is string => !!x)));
  // The people who did it go back, when it's given a day now.
  const people = o.date ? await db.select({ employeeId: visitAssignees.employeeId }).from(visitAssignees).where(eq(visitAssignees.visitId, of.id)) : [];
  return db.transaction(async (tx) => {
    const number = await nextVisitNumber(tx, companyId);
    const [v] = await tx.insert(visits).values({
      companyId, number, title, customerId: of.customerId, propertyId: of.propertyId, color: of.color, location: of.location, billing: "none",
      kind: "callback", callbackOfId: of.id, callbackReason: o.reason ?? null, priority: "high", crewId: of.crewId,
      date: o.date ?? null, waitingSince: o.date ? null : new Date(), releaseOn: o.date ? null : today, totalCents: 0, notes, custom, createdById: o.me,
    }).returning();
    if (lines.length) await tx.insert(visitLines).values(lines.map((l, i) => ({ visitId: v.id, ...l, lawnArea: l.lawnArea as never, sortOrder: i })));
    else await tx.insert(visitLines).values({ visitId: v.id, serviceTypeId: null, description: title, quantity: 1, budgetedHours: null, unitPriceCents: 0, amountCents: 0, taxRate: 0, sortOrder: 0 });
    if (people.length) await tx.insert(visitAssignees).values(people.map((p) => ({ visitId: v.id, employeeId: p.employeeId })));
    if (forms.length) await syncVisitForms(tx, companyId, [v.id], forms);
    return v;
  });
}

/** The callbacks made for these work orders (newest first), and for callbacks, the work order each is for. */
export async function callbackLinks(companyId: string, rows: { id: string; callbackOfId: string | null }[]) {
  const ids = rows.map((r) => r.id);
  const made = ids.length ? await db.select({ id: visits.id, number: visits.number, status: visits.status, date: visits.date, of: visits.callbackOfId, reason: visits.callbackReason }).from(visits)
    .where(and(eq(visits.companyId, companyId), inArray(visits.callbackOfId, ids))).orderBy(desc(visits.createdAt)) : [];
  const ofIds = [...new Set(rows.map((r) => r.callbackOfId).filter((x): x is string => !!x))];
  const origin = ofIds.length ? await db.select({ id: visits.id, number: visits.number, title: visits.title, completedAt: visits.completedAt }).from(visits).where(and(eq(visits.companyId, companyId), inArray(visits.id, ofIds))) : [];
  return {
    callbacks: (id: string) => made.filter((m) => m.of === id).map(({ of: _of, ...m }) => m),
    callbackOf: (id: string | null) => origin.find((x) => x.id === id) ?? null,
  };
}
