import { hasChemicalAccess } from "../lib/chemicalAccess";
import { noticeAfterComplete } from "../lib/chemicalNotices";
import { randomUUID } from "node:crypto";
import { fileView, sendStored, storeUploadWith } from "../lib/attachments";
import { addFieldNote, notesByVisit, photoCountByProperty } from "../lib/fieldNotes";
import type { FastifyPluginAsync, FastifyRequest } from "fastify";
import { and, asc, desc, eq, exists, gte, ilike, inArray, isNull, lte, max, ne, notInArray, or, sql, type SQL } from "drizzle-orm";
import { z } from "zod";
import {
  INACTIVE_STATUSES, PHOTO_LABELS, VISIT_FILES_MAX, VISIT_STATUS_LABELS, distanceMeters, fieldNoteSchema, isPhotoLabel, contactWays, customerName, eventKey, formatAddress, formatMoney, formatTodoTime, invoiceTotals, lineAmount,
  cleanFormAnswers, cleanFormSignatures, formAnswersSchema, formChanges, formFields, isImageType, isSigned, missingRequired,
  callbackSchema, visitCompleteSchema, visitLineHours, visitNumber, visitSchema, visitPauseSchema, visitSkipSchema, visitTimesProblem, visitWorkedMinutes, VISIT_STOPPED_LABEL, visitTimesSchema, visitTotal, visitUpdateSchema,
  describeVisitRule, legacyVisitRule, normalizeRule, seriesDates, seriesSkipSchema, visitSeriesChangeSchema, visitSeriesDateSchema, type VisitTemplate,
  areaNames, areaWordings, asTreatedArea, lineAreaValues, techNoteSchema, withAreaNote, type TechNoteInput,
  visitSetAside, type VisitStatus, type VisitUpdate,
  type NotifyBefore,
} from "@crewdesk/shared";
import { db } from "../db";
import { propertyInService, type Tx } from "../lib/crm";
import { cancellations, companies, techNoteViews, techNotes, crewMembers, crews, crmTags, customers, employees, estimates, invoiceLines, invoicePayments, invoices, properties, propertyAssignments, propertyContacts, propertyPackages, serviceTypes, visitAssignees, visitFiles, visitFormEntries, visitLines, visitProducts, visitWeather, visits, visitSeries } from "../db/schema";
import { followTruckDay, myTruckOn } from "../lib/truckDays";
import { addFormHistory, applyFlags, autoFormIds, emailCopiesAfter, emailEntry, entryPdf, formHistory, formsByVisit, formsFor, formsLocked, formsStillNeeded, syncVisitForms } from "../lib/visitForms";
import { authenticate, isManager } from "../lib/auth";
import { binOne, binVisits, fileWord } from "../lib/binItems";
import { binTechNote } from "../lib/binMessages";
import { mustBeDeleting } from "../lib/deleting";
import { HttpError, notFound, parse } from "../lib/errors";
import { retimeStops } from "../lib/stopTimes";
import { callbackLinks, makeCallback } from "../lib/callbacks";
import { withTreatedAreas } from "../lib/treatedAreas";
import { crewNotes, notesForVisits, officeNotes, packageServices, roundsOfPackage } from "../lib/techNotes";
import { routeSheets, techsWithWork } from "../lib/routeSheets";
import { plannedStops, withArrivals } from "../lib/routePlan";
import { routeSheetPdf } from "../lib/routeSheetPdf";
import { doorBillFor, doorBillPages, doorBillsFor } from "../lib/doorBills";
import { addDays, billingSettings } from "../lib/invoices";
import { fieldsFor, jobSources, newRecordCustom, updatedCustom } from "../lib/customFields";
import { companyToday } from "../lib/payRates";
import { markOnTheWay, onTheWayFor } from "../lib/onMyWay";
import { onMyWayOn } from "../lib/systemAutomations";
import { serviceProductLines, snapshotVisitProducts, visitProductRows } from "../lib/productCosts";
import { createApplicationRecord, voidApplicationRecords } from "../lib/chemicalRecords";
import { chemicalOptions, snapshotFromTech } from "../lib/techChemicals";
import { except, notify } from "../lib/notify";
import { weatherAfterComplete } from "../lib/weather";
import { refreshRoutes, unrouteIn } from "../lib/dispatch";
import { moveLaterServices, movedBy } from "../lib/laterServices";
import { changeSeries, createSeriesRow, customerSeries, pauseSeries, resumeSeries, seriesEdited, seriesInfo, setSeriesSkips, skipAdjusted } from "../lib/visitSeries";
import { agreementsById, checkLevelLink, hasBillableSql, isCovered } from "../lib/levelBilling";
import { VERIFY_FIRST, waitsForVerifying } from "../lib/instantStart";
import { actionTime, alreadyDone, fieldActionMeta, recordAction } from "../lib/fieldActions";

type Visit = typeof visits.$inferSelect;
/** Customers & billing managers schedule, see and invoice every work order; the crew sees theirs. */
export const canManageVisits = (req: FastifyRequest) => isManager(req, "customers");

/**
 * The crews someone is on (as its leader or a member, set on the Crews page): their stops are theirs too, so whoever is
 * put on Crew 1 sees Crew 1's route when they sign in, including stops given to the crew before they joined it.
 */
export function myCrewIds(companyId: string, employeeId: string) {
  return db.select({ id: crews.id }).from(crews).where(and(
    eq(crews.companyId, companyId),
    or(eq(crews.leadId, employeeId), exists(db.select({ x: sql`1` }).from(crewMembers).where(and(eq(crewMembers.crewId, crews.id), eq(crewMembers.employeeId, employeeId))))),
  ));
}

/**
 * Work orders on a truck someone rides: their usual truck (except on a day they're moved to another one, or taken off
 * it), and a truck they're put on for a day.
 */
export function onMyTruck(companyId: string, employeeId: string): SQL {
  return sql`((${inArray(visits.crewId, myCrewIds(companyId, employeeId))} and (${visits.date} is null or not exists (
      select 1 from truck_days td where td.company_id = ${companyId} and td.date = ${visits.date} and td.people_set
        and ((td.crew_id = ${visits.crewId} and not (${employeeId}::uuid = any(td.employee_ids))) or (td.crew_id <> ${visits.crewId} and ${employeeId}::uuid = any(td.employee_ids))))))
    or exists (select 1 from truck_days td where td.company_id = ${companyId} and td.crew_id = ${visits.crewId} and td.date = ${visits.date} and td.people_set and ${employeeId}::uuid = any(td.employee_ids)))`;
}

/** Work orders someone without Work orders access sees: the ones they're on, and every one on a truck they ride that day. */
export function visitVisibility(req: FastifyRequest): SQL | undefined {
  if (canManageVisits(req)) return undefined;
  // Not the ones held as pending dispatch: those are the office's until confirmed.
  return and(eq(visits.pendingDispatch, false), or(
    exists(db.select({ x: sql`1` }).from(visitAssignees).where(and(eq(visitAssignees.visitId, visits.id), eq(visitAssignees.employeeId, req.user.sub)))),
    onMyTruck(req.user.companyId, req.user.sub),
  ));
}

export async function nextVisitNumber(tx: Tx, companyId: string) {
  const [{ n }] = await tx.select({ n: max(visits.number) }).from(visits).where(eq(visits.companyId, companyId));
  return (n ?? 1000) + 1;
}

const minutesBetween = (a: Date | null, b: Date | null) => (a && b ? Math.max(0, Math.round((b.getTime() - a.getTime()) / 60_000)) : null);

/** Work orders with their lines, crew, customer, property and invoice, ready to show (prices only for managers). */
export async function presentVisits(req: FastifyRequest, rows: Visit[]) {
  if (!rows.length) return [];
  const showPrices = canManageVisits(req);
  const ids = rows.map((v) => v.id);
  const lines = await db.select().from(visitLines).where(inArray(visitLines.visitId, ids)).orderBy(asc(visitLines.sortOrder));
  const crew = await db.select({ visitId: visitAssignees.visitId, id: employees.id, firstName: employees.firstName, lastName: employees.lastName })
    .from(visitAssignees).innerJoin(employees, eq(employees.id, visitAssignees.employeeId)).where(inArray(visitAssignees.visitId, ids)).orderBy(asc(employees.firstName));
  const custIds = [...new Set(rows.map((v) => v.customerId))];
  const propIds = [...new Set(rows.map((v) => v.propertyId).filter((x): x is string => !!x))];
  const invIds = [...new Set(rows.map((v) => v.invoiceId).filter((x): x is string => !!x))];
  const people = [...new Set(rows.flatMap((v) => [v.finishedById, v.createdById, v.onTheWayById, v.timesEditedById]).filter((x): x is string => !!x))];
  // Callbacks: the work order each is for, and the callbacks made for each.
  const links = await callbackLinks(req.user.companyId, rows);
  const cs = await db.select({ id: customers.id, kind: customers.kind, firstName: customers.firstName, lastName: customers.lastName, companyName: customers.companyName, phone: customers.phone, altPhone: customers.altPhone, tagIds: customers.tagIds, preferredContact: customers.preferredContact, delivery: customers.delivery, notifyBefore: customers.notifyBefore })
    .from(customers).where(inArray(customers.id, custIds));
  const ps = propIds.length ? await db.select({ id: properties.id, name: properties.name, street: properties.street, city: properties.city, state: properties.state, zip: properties.zip, gateCode: properties.gateCode, pets: properties.pets, accessNotes: properties.accessNotes, lawnSqFt: properties.lawnSqFt, frontSqFt: properties.frontSqFt, backSqFt: properties.backSqFt, otherSqFt: properties.otherSqFt, lat: properties.lat, lng: properties.lng, custom: properties.custom, tagIds: properties.tagIds, measurementId: properties.measurementId, notifyBefore: properties.notifyBefore })
    .from(properties).where(inArray(properties.id, propIds)) : [];
  // Tenants and other contacts on the properties who aren't customers (the ones there now).
  const contacts = propIds.length ? await db.select({
    propertyId: propertyContacts.propertyId, name: propertyContacts.name, nickname: propertyContacts.nickname, relation: propertyContacts.relation, phone: propertyContacts.phone,
    cellPhone: propertyContacts.cellPhone, homePhone: propertyContacts.homePhone, workPhone: propertyContacts.workPhone, otherPhone: propertyContacts.otherPhone,
    email: propertyContacts.email, formOfContact: propertyContacts.formOfContact, notes: propertyContacts.notes,
  })
    .from(propertyContacts).where(and(inArray(propertyContacts.propertyId, propIds), isNull(propertyContacts.endDate))).orderBy(asc(propertyContacts.sortOrder), asc(propertyContacts.createdAt)) : [];
  const inv = invIds.length ? await db.select({ id: invoices.id, number: invoices.number, status: invoices.status, customerId: invoices.customerId, kind: customers.kind, firstName: customers.firstName, lastName: customers.lastName, companyName: customers.companyName,
    totalCents: invoices.totalCents, paidCents: invoices.paidCents, creditedCents: invoices.creditedCents })
    .from(invoices).innerJoin(customers, eq(customers.id, invoices.customerId)).where(inArray(invoices.id, invIds)) : [];
  // Invoices a prepayment paid towards (their work orders show as prepaid).
  const prepaidInv = showPrices && invIds.length ? new Set((await db.selectDistinct({ id: invoicePayments.invoiceId }).from(invoicePayments)
    .where(and(inArray(invoicePayments.invoiceId, invIds), eq(invoicePayments.method, "prepaid"), eq(invoicePayments.status, "completed")))).map((x) => x.id)) : new Set<string>();
  const es = people.length ? await db.select({ id: employees.id, firstName: employees.firstName, lastName: employees.lastName }).from(employees).where(inArray(employees.id, people)) : [];
  // The work orders' own tags, and their properties' (a stop shows both).
  const tagIdsAll = [...new Set([...rows.flatMap((v) => v.tagIds ?? []), ...ps.flatMap((p) => p.tagIds ?? [])])];
  const tagRows = tagIdsAll.length ? await db.select({ id: crmTags.id, name: crmTags.name, color: crmTags.color }).from(crmTags).where(inArray(crmTags.id, tagIdsAll)) : [];
  const fileCounts = await db.select({ visitId: visitFiles.visitId, n: sql<number>`count(*)::int` }).from(visitFiles).where(inArray(visitFiles.visitId, ids)).groupBy(visitFiles.visitId);
  const crewIds = [...new Set(rows.map((v) => v.crewId).filter((x): x is string => !!x))];
  const cr = crewIds.length ? await db.select({ id: crews.id, name: crews.name, color: crews.color }).from(crews).where(inArray(crews.id, crewIds)) : [];
  const forms = await formsByVisit(ids);
  const levels = await agreementsById(rows.map((v) => (v.billing === "level" ? v.levelAgreementId : null)));
  // Notes for the tech in effect today: shown when they tap Arrived, and on the work order.
  const today = await companyToday(req.user.companyId);
  // On my way: whether its master switch is on (an automation that starts on it), and the company's clock for "said today".
  const omwOn = rows.some((v) => v.status === "open" && v.date === today) ? await onMyWayOn(req.user.companyId) : false;
  const [{ tz }] = await db.select({ tz: companies.timezone }).from(companies).where(eq(companies.id, req.user.companyId));
  const notes = await crewNotes(rows, today);
  // Which work orders apply chemicals (a chemical service, or one whose service applies products): the app shows them
  // a Chemicals button, and won't complete them without the chemicals step.
  const lineServiceIds = [...new Set(lines.map((l) => l.serviceTypeId).filter((x): x is string => !!x))];
  const chemicalService = new Set<string>();
  if (lineServiceIds.length) {
    for (const s of await db.select({ id: serviceTypes.id }).from(serviceTypes).where(and(inArray(serviceTypes.id, lineServiceIds), eq(serviceTypes.chemical, true)))) chemicalService.add(s.id);
    for (const [id, ps] of await serviceProductLines(lineServiceIds, today)) if (ps.some((p) => p.applies)) chemicalService.add(id);
  }
  // Notes from the field: the office sees every one on a work order; a tech sees their own (so they know it went).
  const fromField = await notesByVisit(ids);
  const seesAllNotes = canManageVisits(req);
  const photoCounts = await photoCountByProperty(propIds);
  // The packages of the ones on hold: whether each is still paused.
  const heldOf = [...new Set(rows.map((v) => (v.status === "held" ? v.propertyPackageId : null)).filter((x): x is string => !!x))];
  const heldWith = heldOf.length ? await db.select({ id: propertyPackages.id, name: propertyPackages.packageName, status: propertyPackages.status }).from(propertyPackages).where(inArray(propertyPackages.id, heldOf)) : [];
  const name = (id: string | null) => { const e = es.find((x) => x.id === id); return e ? `${e.firstName} ${e.lastName}` : null; };
  // Why the cancelled ones were cancelled (the customer's, the property's or the package's cancellation they went with).
  const whyIds = [...new Set(rows.map((v) => (v.status === "cancelled" ? v.cancellationId : null)).filter((x): x is string => !!x))];
  const whys = whyIds.length ? await db.select({ x: cancellations, first: employees.firstName, last: employees.lastName }).from(cancellations).leftJoin(employees, eq(employees.id, cancellations.byId))
    .where(inArray(cancellations.id, whyIds)) : [];
  return rows.map((v) => {
    const c = cs.find((x) => x.id === v.customerId)!;
    const p = ps.find((x) => x.id === v.propertyId);
    const i = inv.find((x) => x.id === v.invoiceId);
    const mine = lines.filter((l) => l.visitId === v.id).map((l) => ({ ...l, covered: isCovered(v, l, levels) }));
    const level = v.billing === "level" && v.levelAgreementId ? levels.get(v.levelAgreementId) : undefined;
    // What the work order invoices itself: everything, or (on level billing) the lines its agreement doesn't cover.
    const billable = v.billing === "none" ? 0 : mine.filter((l) => !l.covered).reduce((sum, l) => sum + l.amountCents, 0);
    const invoicesItself = v.billing === "invoice" || (v.billing === "level" && mine.some((l) => !l.covered));
    return {
      ...v,
      totalCents: showPrices ? v.totalCents : null,
      billableCents: showPrices ? billable : null,
      levelAgreement: level ? { id: level.id, number: level.number, label: `LB-${level.number}`, name: level.name, status: level.status } : null,
      lines: mine.map((l) => ({ ...l, unitPriceCents: showPrices ? l.unitPriceCents : null, amountCents: showPrices ? l.amountCents : null })),
      assignees: crew.filter((x) => x.visitId === v.id).map(({ id, firstName, lastName }) => ({ id, firstName, lastName })),
      customer: { id: c.id, name: customerName(c), phone: c.phone, tagIds: c.tagIds, /** They'd rather be phoned than sent a message. */ prefersCall: ((w) => w.call && !w.text && !w.email)(contactWays(c)) },
      /** Before the visit: "text", "email" or "call" ahead (the property's own choice, else the customer's), or "none". */
      notifyBefore: ((p?.notifyBefore ?? c.notifyBefore) || "none") as NotifyBefore,
      chemical: mine.some((l) => !!l.serviceTypeId && chemicalService.has(l.serviceTypeId)),
      /** "On my way": when it was said today and by whom; and whether the button is offered (switched on, a stop of today's still open, not said yet). */
      onTheWay: onTheWayFor(v, tz) ? { at: v.onTheWayAt, by: name(v.onTheWayById) } : null,
      canOnMyWay: omwOn && v.status === "open" && v.date === today && !onTheWayFor(v, tz),
      property: p ? { id: p.id, name: p.name, address: formatAddress(p), gateCode: p.gateCode, pets: p.pets, accessNotes: p.accessNotes, lawnSqFt: p.lawnSqFt, frontSqFt: p.frontSqFt, backSqFt: p.backSqFt, otherSqFt: p.otherSqFt, lat: p.lat, lng: p.lng, custom: p.custom, contacts: contacts.filter((k) => k.propertyId === p.id).map(({ propertyId: _p, ...k }) => k),
        /** The property's own tags (beside the work order's), and whether it has a measured picture of its lawn to open. */
        tags: (p.tagIds ?? []).map((id) => tagRows.find((t) => t.id === id)).filter((t): t is { id: string; name: string; color: string } => !!t), hasLawnPicture: !!p.measurementId,
        /** Photos from every work order at this property (its gallery). */
        photoCount: photoCounts.get(p.id) ?? 0 } : null,
      // `billedTo`: who the invoice went to when that isn't the work order's customer (the bill-to on the service date).
      invoice: i ? {
        id: i.id, number: i.number, status: i.status, billedTo: showPrices && i.status !== "void" && i.customerId !== v.customerId ? { id: i.customerId, name: customerName(i) } : null,
        /** What's still owed on it, and whether a prepayment paid towards it (managers only). */
        balanceCents: showPrices ? Math.max(0, i.totalCents - i.paidCents - i.creditedCents) : null,
        prepaid: prepaidInv.has(i.id),
      } : null,
      crew: cr.find((x) => x.id === v.crewId) ?? null,
      fileCount: fileCounts.find((x) => x.visitId === v.id)?.n ?? 0,
      /** Its visit forms, and whether each has been submitted. */
      forms: forms.get(v.id) ?? [],
      techNotes: notes.get(v.id) ?? [],
      fieldNotes: (fromField.get(v.id) ?? []).filter((n) => seesAllNotes || n.byId === req.user.sub).map(({ byId: _b, ...n }) => n),
      tags: (v.tagIds ?? []).map((id) => tagRows.find((t) => t.id === id)).filter((t): t is { id: string; name: string; color: string } => !!t),
      invoiced: invoicesItself ? !!i && i.status !== "void" : null,
      // Time on site, leaving out any time it stood stopped for now before it was started again.
      trackedMinutes: v.startedAt && v.completedAt ? Math.round(visitWorkedMinutes(v) ?? 0) : null,
      /** What it counts for in budgeted hours (less than the time on site when it was side by side with another stop). */
      timedMinutes: v.timedMinutes != null ? Math.round(v.timedMinutes) : null,
      /** The office corrected its start or finish: who, and what the phone first recorded. */
      timesEditedBy: name(v.timesEditedById),
      callbackOf: links.callbackOf(v.callbackOfId), callbacks: links.callbacks(v.id),
      finishedBy: name(v.finishedById),
      createdBy: name(v.createdById),
      // A started job stopped for now reads "Not finished"; workedMinutes: its time worked so far, without the gaps.
      statusLabel: v.status === "on_site" && v.pausedAt ? VISIT_STOPPED_LABEL : VISIT_STATUS_LABELS[v.status as VisitStatus] ?? v.status,
      workedMinutes: v.status === "on_site" || v.status === "completed" || v.workedBeforeMinutes ? visitWorkedMinutes(v) : null,
      /** A cancelled one: why, from when, the day it had, and what it comes back with (its package, its repeating work order, or by itself). */
      cancelled: v.status === "cancelled" ? (() => {
        const w = whys.find((x) => x.x.id === v.cancellationId);
        return {
          at: v.cancelledAt, wasOn: v.cancelledFromDate, reason: w?.x.reasonLabel ?? null, effectiveDate: w?.x.effectiveDate ?? null, comment: w?.x.comment ?? null,
          by: w ? [w.first, w.last].filter(Boolean).join(" ") || null : null,
          with: v.propertyPackageId ? ("package" as const) : v.seriesId ? ("series" as const) : null,
        };
      })() : null,
      /** One on hold: its package, whether that's still paused (Resume puts it back), and whether its months have gone by. */
      held: v.status === "held" ? (() => {
        const p = heldWith.find((x) => x.id === v.propertyPackageId);
        return { packageName: p?.name ?? null, paused: p?.status === "paused", passed: !!v.dueBy && v.dueBy < today };
      })() : null,
    };
  });
}

/**
 * A work order photo as the screens show it: what it shows, when it was taken (when that's known), and where, with
 * how far that is from the property's pin.
 */
export function photoView(f: typeof visitFiles.$inferSelect, by?: string | null, place?: { lat: number | null; lng: number | null } | null) {
  const at = f.lat != null && f.lng != null ? { lat: f.lat, lng: f.lng } : null;
  return {
    ...fileView(f, by), label: f.label, takenAt: f.takenAt,
    location: at ? { ...at, accuracy: f.accuracyM, away: place?.lat != null && place.lng != null ? Math.round(distanceMeters(at, { lat: place.lat, lng: place.lng })) : null } : null,
  };
}

async function findVisit(req: FastifyRequest, id: string) {
  const [v] = await db.select().from(visits).where(and(eq(visits.id, id), eq(visits.companyId, req.user.companyId), visitVisibility(req)));
  if (!v) notFound("Work order");
  return v;
}
const isCrew = async (visitId: string, employeeId: string) =>
  (await db.select({ x: visitAssignees.visitId }).from(visitAssignees).where(and(eq(visitAssignees.visitId, visitId), eq(visitAssignees.employeeId, employeeId)))).length > 0;
/** A series id from the address (a malformed one is "not found", not a database error). */
function seriesUuid(id: string) {
  if (!/^[0-9a-f-]{36}$/i.test(id)) throw new HttpError(404, "That series isn't there any more");
  return id;
}

/** A cancelled work order is history until it's brought back, and one on hold waits for its package: nothing is done to either. */
function notCancelled(v: Visit) {
  if (v.status === "cancelled") throw new HttpError(400, "This work order was cancelled. Bring it back first (Bring back, on the work order or the customer's page).");
  if (v.status === "held") throw new HttpError(400, "This work order is on hold. Resume its package first (on the property's page), or put it on the waiting list from the work order.");
}

function requireManager(req: FastifyRequest) {
  if (!canManageVisits(req)) throw new HttpError(403, "Scheduling work orders needs Customers & billing access");
}

/** Checks the customer, property, services, crew and level billing agreement before saving. */
async function checkInput(companyId: string, body: VisitUpdate, current?: string | null) {
  if (body.billing === "level") await checkLevelLink(companyId, { customerId: body.customerId, propertyId: body.propertyId, agreementId: body.levelAgreementId!, current });
  const [c] = await db.select({ id: customers.id }).from(customers).where(and(eq(customers.id, body.customerId), eq(customers.companyId, companyId)));
  if (!c) throw new HttpError(404, "Customer not found");
  const [p] = await db.select({ id: properties.id }).from(properties).innerJoin(propertyAssignments, eq(propertyAssignments.propertyId, properties.id))
    .where(and(eq(properties.id, body.propertyId), eq(properties.companyId, companyId), eq(propertyAssignments.customerId, body.customerId))).limit(1);
  if (!p) throw new HttpError(400, "That property isn't one of this customer's");
  const svc = [...new Set(body.lines.map((l) => l.serviceTypeId).filter((x): x is string => !!x))];
  if (svc.length) {
    const found = await db.select({ id: serviceTypes.id }).from(serviceTypes).where(and(eq(serviceTypes.companyId, companyId), inArray(serviceTypes.id, svc)));
    if (found.length !== svc.length) throw new HttpError(400, "One of those services isn't on the price list");
  }
  const tags = [...new Set(body.tagIds)];
  if (tags.length) {
    const found = await db.select({ id: crmTags.id }).from(crmTags).where(and(eq(crmTags.companyId, companyId), inArray(crmTags.id, tags)));
    if (found.length !== tags.length) throw new HttpError(400, "One of those tags doesn't exist");
  }
  if (body.crewId) {
    const [c] = await db.select({ id: crews.id }).from(crews).where(and(eq(crews.id, body.crewId), eq(crews.companyId, companyId)));
    if (!c) throw new HttpError(400, "That truck doesn't exist");
  }
  const crew = [...new Set(body.assigneeIds)];
  if (crew.length) {
    const found = await db.select({ id: employees.id }).from(employees).where(and(eq(employees.companyId, companyId), inArray(employees.id, crew), notInArray(employees.status, INACTIVE_STATUSES)));
    if (found.length !== crew.length) throw new HttpError(400, "One of the people picked isn't on the team");
  }
  return crew;
}

const fields = (b: VisitUpdate) => ({
  title: b.title, customerId: b.customerId, propertyId: b.propertyId, color: b.color, location: b.location ?? null, billing: b.billing, crewId: b.crewId ?? null,
  levelAgreementId: b.billing === "level" ? b.levelAgreementId ?? null : null,
  tagIds: [...new Set(b.tagIds)],
  startTime: b.startTime ?? null, endTime: b.startTime ? b.endTime ?? null : null, notes: b.notes ?? null,
  budgetedHours: b.budgetedHours ?? (b.lines.length ? visitLineHours(b.lines) || null : null),
  totalCents: visitTotal(b.lines),
  // The waiting list window.
  releaseOn: b.releaseOn ?? null, dueBy: b.dueBy ?? null, minDaysAfterLast: b.minDaysAfterLast ?? null, priority: b.priority ?? "normal",
  windowStart: b.windowStart ?? null, windowEnd: b.windowStart ? b.windowEnd ?? null : null,
});
const lineRows = (visitId: string, b: VisitUpdate) => b.lines.map((l, i) => ({
  visitId, serviceTypeId: l.serviceTypeId ?? null, description: l.description, quantity: l.quantity, budgetedHours: l.budgetedHours ?? null,
  unitPriceCents: l.unitPriceCents, amountCents: lineAmount(l), taxRate: l.taxRate ?? 0, ...lineAreaValues(l), lawnAreaSource: l.lawnAreaSource ?? null, treatedArea: asTreatedArea(l.treatedArea), sortOrder: i,
}));

const fmtDay = (d: string) => new Date(`${d}T12:00:00Z`).toLocaleDateString("en-US", { weekday: "short", month: "short", day: "numeric", timeZone: "UTC" });
async function whenWhere(v: Visit) {
  const [p] = v.propertyId ? await db.select({ street: properties.street, city: properties.city }).from(properties).where(eq(properties.id, v.propertyId)) : [];
  return [visitNumber(v.number), v.date ? fmtDay(v.date) : "Waitlist", formatTodoTime(v.startTime, v.endTime), p ? [p.street, p.city].filter(Boolean).join(", ") : v.location].filter(Boolean).join(" · ");
}

/**
 * Makes draft invoices for work orders: one per customer and property, with each work order's line
 * items, each with its work order's date (the Service Date column). Skipped, "don't invoice" and already-invoiced ones are refused.
 */
async function invoiceVisits(req: FastifyRequest, ids: string[]) {
  return invoiceVisitsFor(req.user.companyId, req.user.sub, ids);
}

/** The day a work order's service was done (or is set for). */
const serviceDay = (v: Visit) => v.date ?? (v.completedAt ? v.completedAt.toISOString().slice(0, 10) : null);

/**
 * Who each work order is billed to: whoever was the property's bill-to on the service date. A property's bill-to
 * can change while work is open (a sale, a new landlord), and the work order keeps the customer it was made for, so
 * the invoice follows the bill-to history instead. It only does that for a work order made for one of the property's
 * bill-tos: one made for someone else (a resident paying for their own extra) stays theirs. With no bill-to on record
 * for that day, the work order's own customer pays.
 */
export async function payersFor(companyId: string, rows: Visit[]): Promise<Map<string, string>> {
  const propIds = [...new Set(rows.map((v) => v.propertyId).filter((x): x is string => !!x))];
  const history = propIds.length ? await db.select().from(propertyAssignments)
    .where(and(eq(propertyAssignments.companyId, companyId), inArray(propertyAssignments.propertyId, propIds), eq(propertyAssignments.role, "bill_to")))
    .orderBy(desc(propertyAssignments.startDate)) : [];
  const out = new Map<string, string>();
  for (const v of rows) {
    const day = serviceDay(v);
    const theirs = history.filter((a) => a.propertyId === v.propertyId);
    const on = day && theirs.some((a) => a.customerId === v.customerId) ? theirs.find((a) => a.startDate <= day && (!a.endDate || a.endDate >= day)) : undefined;
    out.set(v.id, on?.customerId ?? v.customerId);
  }
  return out;
}

/**
 * What invoicing these work orders would make, worked out without making it: one invoice per payer and property, with
 * each work order's line items (the ones its level billing agreement doesn't cover), worded as invoices word them, and
 * the totals with the payer's own discount. Invoicing uses it, and so does the bill printed to hang on the door before
 * the service (so the bill and the invoice made afterwards come to the same). `billable`: the work orders that have
 * something left to invoice.
 */
export async function plannedInvoices(companyId: string, rows: Visit[], o: { each?: boolean } = {}) {
  const ids = rows.map((v) => v.id);
  // On level billing, the lines its agreement covers are billed by the agreement's monthly invoices, not here.
  const levels = await agreementsById(rows.map((v) => (v.billing === "level" ? v.levelAgreementId : null)));
  const lines = ids.length ? (await db.select({ l: visitLines, account: serviceTypes.incomeAccountCode, name: serviceTypes.name, invoiceText: serviceTypes.invoiceDescription }).from(visitLines).leftJoin(serviceTypes, eq(serviceTypes.id, visitLines.serviceTypeId))
    .where(inArray(visitLines.visitId, ids)).orderBy(asc(visitLines.sortOrder)))
    .filter((x) => !isCovered(rows.find((v) => v.id === x.l.visitId)!, x.l, levels)) : [];
  const billable = new Set(lines.map((x) => x.l.visitId));
  // The names of the company's own size fields, for a line's "(side yard only)" note.
  const sizeNames = lines.some((x) => x.l.lawnArea.startsWith("cf:")) ? areaNames(await fieldsFor(companyId, "property")) : null;
  const payers = await payersFor(companyId, rows);
  const groups = new Map<string, Visit[]>();
  for (const v of [...rows].filter((r) => billable.has(r.id)).sort((a, b) => (a.date ?? "").localeCompare(b.date ?? ""))) {
    // `each`: a bill for each work order on its own (a door bill), not one for all of a payer's at a property.
    const key = o.each ? v.id : `${payers.get(v.id)}:${v.propertyId ?? ""}`;
    groups.set(key, [...(groups.get(key) ?? []), v]);
  }
  const payerRows = new Map((payers.size ? await db.select().from(customers).where(inArray(customers.id, [...new Set(payers.values())])) : []).map((c) => [c.id, c]));
  // A line still carrying the service's plain name (with its "back yard only" note, if any) gets the service's invoice
  // description with the same note; one that was reworded keeps its words.
  const worded = (l: typeof visitLines.$inferSelect, name: string | null, invoiceText: string | null) =>
    (invoiceText?.trim() && name && areaWordings(name.trim(), l, sizeNames).includes(l.description.trim()) ? withAreaNote(invoiceText.trim(), l, sizeNames) : l.description);
  const planned = [...groups.values()].map((group) => {
    // Each line carries its work order's date (the invoice's Service Date column).
    const items = group.flatMap((v) => lines.filter((x) => x.l.visitId === v.id).map(({ l, account, name, invoiceText }) => ({
      serviceTypeId: l.serviceTypeId, description: worded(l, name, invoiceText), serviceDate: serviceDay(v),
      quantity: l.quantity, unitPriceCents: l.unitPriceCents, incomeAccountCode: account ?? "4000", taxRate: l.taxRate, lawnArea: l.lawnArea, lawnAreaSqFt: l.lawnAreaSqFt,
    })));
    const payerId = payers.get(group[0].id)!;
    const payer = payerRows.get(payerId);
    // The customer's own defaults (discount %, days to pay, notes on invoices), else the company's.
    const pct = payer?.discountPercent ?? 0;
    const totals = invoiceTotals(items, pct > 0 ? "percent" : "none", pct);
    const woNote = `Work order${group.length > 1 ? "s" : ""} ${group.map((v) => visitNumber(v.number)).join(", ")}`;
    return { visits: group, items, payerId, payer, pct, totals, woNote, notes: payer?.invoiceNotes ? `${woNote}\n${payer.invoiceNotes}`.slice(0, 2000) : woNote };
  });
  return { planned, billable };
}

/**
 * Draft invoices for finished work orders: one per payer and property (the auto-send schedule uses this too, with no
 * `sub`). The payer is the property's bill-to on the service date (see payersFor); `billedTo` names them when that
 * isn't the work order's own customer.
 */
export async function invoiceVisitsFor(companyId: string, sub: string | null, ids: string[]) {
  const rows = await db.select().from(visits).where(and(eq(visits.companyId, companyId), inArray(visits.id, ids)));
  if (rows.length !== ids.length) notFound("Work order");
  const invIds = rows.map((v) => v.invoiceId).filter((x): x is string => !!x);
  const live = invIds.length ? await db.select({ id: invoices.id }).from(invoices).where(and(inArray(invoices.id, invIds), sql`${invoices.status} <> 'void'`)) : [];
  for (const v of rows) {
    if (v.status === "skipped") throw new HttpError(400, `${visitNumber(v.number)} was skipped, so there's nothing to invoice`);
    if (v.status === "cancelled") throw new HttpError(400, `${visitNumber(v.number)} was cancelled, so there's nothing to invoice`);
    if (v.status === "held") throw new HttpError(400, `${visitNumber(v.number)} is on hold, so there's nothing to invoice`);
    if (v.billing === "none") throw new HttpError(400, `${visitNumber(v.number)} is set to "Don't invoice"`);
    if (v.invoiceId && live.some((x) => x.id === v.invoiceId)) throw new HttpError(400, `${visitNumber(v.number)} is already on an invoice`);
  }
  const { planned, billable } = await plannedInvoices(companyId, rows);
  for (const v of rows) {
    if (!billable.has(v.id)) {
      throw new HttpError(400, v.billing === "level" ? `${visitNumber(v.number)}'s services are all billed by its level billing agreement` : `${visitNumber(v.number)} has no line items to invoice`);
    }
  }
  const today = await companyToday(companyId);
  const settings = await billingSettings(companyId);
  return db.transaction(async (tx) => {
    const made: { id: string; visits: number; totalCents: number; customerId: string; billedTo: string | null }[] = [];
    for (const { visits: group, items, payerId, payer, pct, totals, notes } of planned) {
      const custom = await newRecordCustom(companyId, "invoice", undefined, [{ target: "workorder", values: group[0].custom }, { target: "customer", values: payer?.custom }]);
      const [inv] = await tx.insert(invoices).values({
        custom, companyId, customerId: payerId, propertyId: group[0].propertyId, issueDate: today, dueDate: addDays(today, payer?.termsDays ?? settings.termsDays),
        notes, discountKind: pct > 0 ? "percent" : "none", discountValue: pct, ...totals, createdById: sub,
      }).returning();
      await tx.insert(invoiceLines).values(items.map((l, i) => ({ ...l, invoiceId: inv.id, amountCents: lineAmount(l), sortOrder: i })));
      await tx.update(visits).set({ invoiceId: inv.id, updatedAt: new Date() }).where(inArray(visits.id, group.map((v) => v.id)));
      made.push({ id: inv.id, visits: group.length, totalCents: totals.totalCents, customerId: payerId, billedTo: payer && group.some((v) => v.customerId !== payerId) ? customerName(payer) : null });
    }
    return made;
  });
}

/**
 * A form's photo answers can name photos by the phone's own id ("phone:<id>"): ones taken while it had no signal, sent
 * with the work order's photos before the form. Each becomes that photo's id (one that hasn't arrived is left off).
 */
async function phonePhotoIds(visitId: string, answers: Record<string, unknown>) {
  const refs = Object.values(answers).flatMap((a) => (Array.isArray(a) ? a : [])).filter((x): x is string => typeof x === "string" && /^phone:[\w-]{8,64}$/.test(x));
  if (!refs.length) return;
  const rows = await db.select({ id: visitFiles.id, clientId: visitFiles.clientId }).from(visitFiles)
    .where(and(eq(visitFiles.visitId, visitId), inArray(visitFiles.clientId, refs.map((r) => r.slice(6)))));
  const byClient = new Map(rows.map((r) => [`phone:${r.clientId}`, r.id]));
  for (const [k, a] of Object.entries(answers)) {
    if (Array.isArray(a)) answers[k] = a.map((x) => (typeof x === "string" && x.startsWith("phone:") ? byClient.get(x) ?? null : x)).filter((x) => x !== null);
  }
}

const routes: FastifyPluginAsync = async (app) => {
  app.addHook("preHandler", authenticate);

  app.get<{ Querystring: Record<string, string | undefined> }>("/", async (req) => {
    const q = req.query;
    const { companyId, sub: me } = req.user;
    const where: (SQL | undefined)[] = [eq(visits.companyId, companyId), visitVisibility(req)];
    const day = (s?: string) => (s && /^\d{4}-\d{2}-\d{2}$/.test(s) ? s : null);
    if (q.waitlist === "true") where.push(isNull(visits.date));
    if (day(q.from)) where.push(gte(sql`coalesce(${visits.endDate}, ${visits.date})`, day(q.from)!));
    if (day(q.to)) where.push(lte(visits.date, day(q.to)!));
    if (q.status && ["open", "on_site", "completed", "skipped", "cancelled", "held"].includes(q.status)) where.push(eq(visits.status, q.status));
    // Cancelled work orders are kept for their history, and ones on hold wait for their package: each is listed only when asked for.
    if (q.status !== "cancelled") where.push(ne(visits.status, "cancelled"));
    if (q.status !== "held") where.push(ne(visits.status, "held"));
    if (q.status === "active") where.push(inArray(visits.status, ["open", "on_site"]));
    // Done: finished or skipped (a History list, newest first with order=recent).
    if (q.status === "done") where.push(inArray(visits.status, ["completed", "skipped"]));
    if (q.customerId) where.push(eq(visits.customerId, q.customerId));
    if (q.crewId) where.push(q.crewId === "none" ? isNull(visits.crewId) : eq(visits.crewId, q.crewId));
    if (q.tagId && /^[0-9a-f-]{36}$/i.test(q.tagId)) where.push(sql`${q.tagId}::uuid = any(${visits.tagIds})`);
    if (q.kind === "callback" || q.kind === "service") where.push(eq(visits.kind, q.kind));
    if (q.propertyId) where.push(eq(visits.propertyId, q.propertyId));
    const who = q.mine === "true" ? me : q.assigneeId;
    const assigned = (id: string) => exists(db.select({ x: sql`1` }).from(visitAssignees).where(and(eq(visitAssignees.visitId, visits.id), eq(visitAssignees.employeeId, id))));
    if (who === "none") where.push(sql`not exists (select 1 from visit_assignees va where va.visit_id = ${visits.id})`);
    // Your own list also has every stop of a crew you're on (its leader runs the truck's tablet).
    else if (q.mine === "true") where.push(eq(visits.pendingDispatch, false), or(assigned(me), onMyTruck(companyId, me)));
    else if (who) where.push(assigned(who));
    // Ready to invoice: completed, billed, not on a live invoice.
    if (q.invoiceable === "true") {
      where.push(eq(visits.status, "completed"), hasBillableSql);
      where.push(or(isNull(visits.invoiceId), sql`exists (select 1 from invoices i where i.id = ${visits.invoiceId} and i.status = 'void')`));
    }
    if (q.q?.trim()) {
      const t = q.q.trim();
      const n = /^(wo-?\s*)?(\d+)$/i.exec(t);
      where.push(or(ilike(visits.title, `%${t}%`), ilike(visits.notes, `%${t}%`), ...(n ? [eq(visits.number, Number(n[2]))] : [])));
    }
    const limit = Math.min(Math.max(Number(q.limit) || 300, 1), 500);
    const order = q.order === "recent" ? [desc(visits.date), desc(visits.number)] : [sql`${visits.date} nulls first`, sql`${visits.startTime} nulls last`, asc(visits.number)];
    const rows = await db.select().from(visits).where(and(...where)).orderBy(...order).limit(limit + 1);
    const today = await companyToday(companyId);
    const items = await presentVisits(req, rows.slice(0, limit));
    // A tech's own list: today's and tomorrow's in route order, with about when they'll reach each stop.
    // A tech's own list also says which truck they ride today (and when that isn't their usual one).
    const truck = q.mine === "true" ? await myTruckOn(companyId, me, today).catch(() => null) : undefined;
    return { today, items: q.mine === "true" && q.order !== "recent" ? await withArrivals(companyId, today, items) : items, more: rows.length > limit, canManage: canManageVisits(req), ...(truck !== undefined ? { truck } : {}) };
  });

  app.get<{ Params: { id: string } }>("/:id", async (req) => {
    const v = await findVisit(req, req.params.id);
    const [shown] = await presentVisits(req, [v]);
    const seriesLeft = v.seriesId && v.date
      ? (await db.select({ n: sql<number>`count(*)::int` }).from(visits).where(and(eq(visits.seriesId, v.seriesId), gte(visits.date, v.date), inArray(visits.status, ["open", "on_site"]))))[0].n : 0;
    const series = v.seriesId && canManageVisits(req) ? await seriesInfo(req.user.companyId, v.seriesId).catch(() => null) : null;
    return { ...shown, seriesLeft, series, today: await companyToday(req.user.companyId), canManage: canManageVisits(req), isCrew: await isCrew(v.id, req.user.sub) };
  });

  /* ───────────── Series ───────────── */

  /** A customer's recurring series (running, paused or ending soon), or a property's (`propertyId`). */
  app.get<{ Querystring: { customerId?: string; propertyId?: string } }>("/series", async (req) => {
    requireManager(req);
    const uuid = /^[0-9a-f-]{36}$/i;
    const { customerId = "", propertyId } = req.query;
    if (propertyId && uuid.test(propertyId)) return { series: await customerSeries(req.user.companyId, "", { propertyId }) };
    if (!uuid.test(customerId)) throw new HttpError(400, "Pick the customer");
    return { series: await customerSeries(req.user.companyId, customerId) };
  });
  app.get<{ Params: { seriesId: string } }>("/series/:seriesId", async (req) => {
    requireManager(req);
    return seriesInfo(req.user.companyId, seriesUuid(req.params.seriesId));
  });
  /** What changing how often, or how it ends, would do: how many work orders are taken off and made. Changes nothing. */
  app.post<{ Params: { seriesId: string } }>("/series/:seriesId/check", async (req) => {
    requireManager(req);
    return changeSeries(req.user.companyId, seriesUuid(req.params.seriesId), parse(visitSeriesChangeSchema, req.body), { apply: false, me: req.user.sub });
  });
  app.put<{ Params: { seriesId: string } }>("/series/:seriesId", async (req) => {
    requireManager(req);
    return changeSeries(req.user.companyId, seriesUuid(req.params.seriesId), parse(visitSeriesChangeSchema, req.body), { apply: true, me: req.user.sub });
  });
  /** What setting these days off would do to the work orders already made (moved, taken off). Changes nothing. */
  app.post<{ Params: { seriesId: string } }>("/series/:seriesId/skips/check", async (req) => {
    requireManager(req);
    return setSeriesSkips(req.user.companyId, seriesUuid(req.params.seriesId), parse(seriesSkipSchema, req.body), { apply: false });
  });
  /** The days the series doesn't work: dates picked, and holidays. Open work orders already on one move or come off. */
  app.put<{ Params: { seriesId: string } }>("/series/:seriesId/skips", async (req) => {
    requireManager(req);
    return setSeriesSkips(req.user.companyId, seriesUuid(req.params.seriesId), parse(seriesSkipSchema, req.body), { apply: true });
  });
  app.post<{ Params: { seriesId: string } }>("/series/:seriesId/pause", async (req) => {
    requireManager(req);
    return pauseSeries(req.user.companyId, seriesUuid(req.params.seriesId), parse(visitSeriesDateSchema, req.body).from);
  });
  app.post<{ Params: { seriesId: string } }>("/series/:seriesId/resume", async (req) => {
    requireManager(req);
    return resumeSeries(req.user.companyId, seriesUuid(req.params.seriesId), parse(visitSeriesDateSchema, req.body).from, req.user.sub);
  });

  app.post("/", async (req) => {
    requireManager(req);
    // Made from an instant estimate whose lawn the customer shaded: not before the office verifies the measurement.
    const fromEstimate = (req.body as { estimateId?: unknown })?.estimateId;
    if (typeof fromEstimate === "string" && /^[0-9a-f-]{36}$/i.test(fromEstimate)) {
      const [src] = await db.select({ customerMeasured: estimates.customerMeasured, verifiedAt: estimates.verifiedAt }).from(estimates).where(and(eq(estimates.id, fromEstimate), eq(estimates.companyId, req.user.companyId)));
      if (src && waitsForVerifying(src)) throw new HttpError(400, VERIFY_FIRST);
    }
    const body = parse(visitSchema, req.body);
    const { companyId, sub: me } = req.user;
    // Each line treats what was picked on it, else what its service treats.
    body.lines = await withTreatedAreas(companyId, body.lines);
    const crew = await checkInput(companyId, body);
    // The forms picked for it; when the form isn't asked (not from the work order form), the ones set to attach to every new work order.
    // (Automatic ones: set for every work order, or tied to one of its services.)
    const forms = await formsFor(companyId, body.formIds ?? await autoFormIds(companyId, body.lines.map((l) => l.serviceTypeId).filter((x): x is string => !!x)));
    // A series: its rule (or the older every-N-units repeat as one), and its dates.
    const rule = body.scheduling === "repeat" ? normalizeRule(body.date!, body.rule ?? legacyVisitRule(body.date!, body.repeatUnit, body.repeatEvery, body.repeatUntil)) : null;
    // A series' days off (chosen dates, holidays): a work order that lands on one moves to the next working day, or is left out.
    const skips = rule && (body.skipDates?.length || body.skipHolidays) ? { skipDates: body.skipDates ?? [], skipHolidays: !!body.skipHolidays, skipMove: body.skipMove ?? true } : null;
    const ruleDates = rule ? seriesDates(body.date!, rule, body.offMonths) : [];
    const dates: (string | null)[] = body.scheduling === "waitlist" ? [null] : rule ? (await skipAdjusted(db, companyId, skips, ruleDates)).dates : [body.date!];
    if (!dates.length) throw new HttpError(400, skips && ruleDates.length ? "Every date in that series is one it skips" : "Every date in that series falls in the off-season");
    // A rule that makes one work order now (no end date, the next one a year off) is still a series.
    const series = !!rule && (dates.length > 1 || rule.end === "never");
    const label = rule ? describeVisitRule(body.date!, rule, body.offMonths) : null;
    const custom = await newRecordCustom(companyId, "workorder", (req.body as { custom?: unknown })?.custom, await jobSources(companyId, body.propertyId, body.customerId));
    const created = await db.transaction(async (tx) => {
      let number = await nextVisitNumber(tx, companyId);
      // Work booked there: a Lead property is being serviced now.
      await propertyInService(tx, body.propertyId);
      const rows: Visit[] = [];
      for (const date of dates) {
        const [v] = await tx.insert(visits).values({
          ...fields(body), custom, companyId, number: number++, date, endDate: !series && body.endDate && body.endDate !== body.date ? body.endDate : null, waitingSince: date ? null : new Date(),
          repeatLabel: series ? label : null, createdById: me,
        }).returning();
        rows.push(v);
      }
      if (series) {
        const seriesId = randomUUID();
        await tx.update(visits).set({ seriesId }).where(inArray(visits.id, rows.map((v) => v.id)));
        for (const v of rows) v.seriesId = seriesId;
        // What the next ones copy when more are made (no end date), and how it repeats.
        const template: VisitTemplate = {
          fields: {
            title: body.title, customerId: body.customerId, propertyId: body.propertyId, color: body.color, location: body.location ?? null, billing: body.billing, crewId: body.crewId ?? null,
            levelAgreementId: body.billing === "level" ? body.levelAgreementId ?? null : null,
            tagIds: [...new Set(body.tagIds)], startTime: body.startTime ?? null, endTime: body.startTime ? body.endTime ?? null : null, notes: body.notes ?? null,
            budgetedHours: body.budgetedHours ?? null, priority: body.priority ?? "normal", windowStart: body.windowStart ?? null, windowEnd: body.windowStart ? body.windowEnd ?? null : null,
            custom: custom as Record<string, unknown>,
          },
          lines: body.lines.map((l) => ({ serviceTypeId: l.serviceTypeId ?? null, description: l.description, quantity: l.quantity, budgetedHours: l.budgetedHours ?? null, unitPriceCents: l.unitPriceCents, taxRate: l.taxRate ?? 0, ...lineAreaValues(l), treatedArea: asTreatedArea(l.treatedArea) })),
          assigneeIds: crew, formIds: forms.map((f) => f.id),
        };
        await createSeriesRow(tx, { companyId, seriesId, customerId: body.customerId, start: body.date!, rule: rule!, offMonths: body.offMonths, dates: ruleDates.length ? ruleDates : (dates as string[]), template, label: label!, skips });
      }
      const ls = rows.flatMap((v) => lineRows(v.id, body));
      if (ls.length) await tx.insert(visitLines).values(ls);
      if (crew.length) await tx.insert(visitAssignees).values(rows.flatMap((v) => crew.map((employeeId) => ({ visitId: v.id, employeeId }))));
      // A recurring one: the people picked are for its first day; each later one with them takes its truck's people for its own day.
      if (rows.length > 1) await followTruckDay(tx, companyId, rows.slice(1).map((v) => ({ visitId: v.id, crewId: v.crewId, from: rows[0].date, to: v.date })));
      await syncVisitForms(tx, companyId, rows.map((v) => v.id), forms);
      // Made from an accepted estimate: link it, so the estimate shows its work order.
      const estimateId = (req.body as { estimateId?: unknown })?.estimateId;
      if (typeof estimateId === "string" && /^[0-9a-f-]{36}$/i.test(estimateId)) {
        await tx.update(estimates).set({ visitId: rows[0].id, updatedAt: new Date() })
          .where(and(eq(estimates.id, estimateId), eq(estimates.companyId, companyId), eq(estimates.status, "accepted"), isNull(estimates.visitId)));
      }
      return rows;
    });
    const first = created[0];
    notify(companyId, except(crew, me), {
      kind: "workorders.assigned", title: `New work order: ${first.title}`,
      body: (await whenWhere(first)) + (series ? ` · ${first.repeatLabel?.toLowerCase()}, ${created.length} in all` : ""),
      link: { screen: "workorder", id: first.id },
    });
    const [shown] = await presentVisits(req, [first]);
    return { ...shown, created: created.length };
  });

  /** Edit one, or (applyTo=following) this one and the later open ones in its series. Moving the date moves them all by as many days. */
  app.put<{ Params: { id: string }; Querystring: { applyTo?: string } }>("/:id", async (req) => {
    requireManager(req);
    const v = await findVisit(req, req.params.id);
    notCancelled(v);
    const body = parse(visitUpdateSchema, req.body);
    const { companyId, sub: me } = req.user;
    body.lines = await withTreatedAreas(companyId, body.lines);
    const crew = await checkInput(companyId, body, v.levelAgreementId);
    const forms = body.formIds ? await formsFor(companyId, body.formIds) : null;
    const before = new Set((await db.select({ id: visitAssignees.employeeId }).from(visitAssignees).where(eq(visitAssignees.visitId, v.id))).map((r) => r.id));
    const shift = v.date && body.date ? Math.round((Date.parse(body.date) - Date.parse(v.date)) / 86_400_000) : 0;
    const custom = await updatedCustom(companyId, "workorder", (req.body as { custom?: unknown })?.custom, v.custom);
    let laterMoved = 0, laterRoutes: string[] = [];
    const targets = req.query.applyTo === "following" && v.seriesId && v.date
      ? await db.select().from(visits).where(and(eq(visits.seriesId, v.seriesId), eq(visits.companyId, companyId), gte(visits.date, v.date), or(inArray(visits.status, ["open", "on_site"]), eq(visits.id, v.id))))
      : [v];
    await db.transaction(async (tx) => {
      for (const row of targets) {
        const date = row.id === v.id ? body.date ?? null : row.date ? addDays(row.date, shift) : null;
        const endDate = row.id === v.id ? (body.endDate && body.endDate !== body.date ? body.endDate : null) : row.endDate;
        // Taken off its date: it's waiting again from now.
        const backOnList = !date && row.date ? { waitingSince: new Date() } : {};
        await tx.update(visits).set({ ...fields(body), ...(custom ? { custom } : {}), ...backOnList, date, endDate, updatedAt: new Date() }).where(eq(visits.id, row.id));
        await tx.delete(visitLines).where(eq(visitLines.visitId, row.id));
        const ls = lineRows(row.id, body);
        if (ls.length) await tx.insert(visitLines).values(ls);
        await tx.delete(visitAssignees).where(eq(visitAssignees.visitId, row.id));
        if (crew.length) await tx.insert(visitAssignees).values(crew.map((employeeId) => ({ visitId: row.id, employeeId })));
      }
      // "This and later": the people picked are for this one's day; the later ones take their truck's people for their own days.
      if (targets.length > 1) await followTruckDay(tx, companyId, targets.filter((t) => t.id !== v.id).map((t) => ({ visitId: t.id, crewId: body.crewId ?? null, from: body.date ?? null, to: t.date ? addDays(t.date, shift) : null })));
      // Forms taken off go, unless they've been submitted; new ones are added.
      if (forms) await syncVisitForms(tx, companyId, targets.map((t) => t.id), forms);
      // "This and later": the work orders the series makes from now on copy this change (and a moved date).
      if (req.query.applyTo === "following" && v.seriesId && v.date && body.date) await seriesEdited(tx, companyId, v.seriesId, v.id, shift);
      // A package round moved, with "also move its later rounds": they're pushed by as many days (or their windows are, while they wait).
      if (req.query.applyTo === "following" && !v.seriesId && v.propertyPackageId && body.date) {
        const pushed = await moveLaterServices(tx, companyId, [{ id: v.id, seriesId: null, propertyPackageId: v.propertyPackageId, ref: v.date ?? v.releaseOn ?? v.dueBy, days: movedBy(v, body.date) }]);
        laterMoved = pushed.moved.length;
        if (pushed.dated.length) laterRoutes = (await unrouteIn(tx, { visitIds: pushed.dated })).routeIds;
      }
    });
    if (laterRoutes.length) await refreshRoutes(companyId, laterRoutes);
    const [after] = await db.select().from(visits).where(eq(visits.id, v.id));
    notify(companyId, except(crew.filter((id) => !before.has(id)), me), {
      kind: "workorders.assigned", title: `New work order: ${after.title}`,
      body: (await whenWhere(after)) + (targets.length > 1 ? ` · and ${targets.length - 1} later` : ""), link: { screen: "workorder", id: after.id },
    });
    const [shown] = await presentVisits(req, [after]);
    return { ...shown, changed: targets.length, laterMoved };
  });

  /** Stopped-for-now times go when the work does (skipped, reopened). */
  const NO_PAUSE = { pausedAt: null, resumedAt: null, workedBeforeMinutes: 0, pauseReason: null };
  /** The plan kept at Arrived goes when the arrival does. */
  const NO_PLAN = { plannedArriveAt: null, plannedStop: null, plannedMinutes: null, plannedDriveSeconds: null, plannedBaseSeconds: null, plannedMeasured: null };
  /** The crew: arrived (on site), finished, or skipped it; or undo that. */
  const crewAction = async (req: FastifyRequest, id: string) => {
    const v = await findVisit(req, id);
    if (!canManageVisits(req) && !(await isCrew(v.id, req.user.sub))) throw new HttpError(403, "Only the crew on this work order or a manager can do that");
    return v;
  };
  const reply = async (req: FastifyRequest, id: string) => (await presentVisits(req, await db.select().from(visits).where(eq(visits.id, id))))[0];

  app.post<{ Params: { id: string } }>("/:id/start", async (req) => {
    const v = await crewAction(req, req.params.id);
    // From the phone (which may have kept it while it had no signal): its id, and when Arrived was tapped.
    const meta = parse(fieldActionMeta, req.body ?? {});
    if (await alreadyDone(v.companyId, meta.clientId)) return reply(req, v.id);
    // Start again: a job stopped for now is worked again from when this was tapped (never before it was stopped).
    if (v.status === "on_site" && v.pausedAt) {
      const resumedAt = new Date(Math.max(actionTime(meta.at).getTime(), v.pausedAt.getTime()));
      await db.transaction(async (tx) => {
        await tx.update(visits).set({ pausedAt: null, resumedAt, updatedAt: new Date() }).where(eq(visits.id, v.id));
        await recordAction(tx, { companyId: v.companyId, meta, employeeId: req.user.sub, visitId: v.id, kind: "arrive", tappedAt: resumedAt });
      });
      return reply(req, v.id);
    }
    // Sent later from the phone and already on site (or finished meanwhile): there's nothing more to do.
    if (meta.clientId && v.status !== "open") {
      await recordAction(db, { companyId: v.companyId, meta, employeeId: req.user.sub, visitId: v.id, kind: "arrive", tappedAt: actionTime(meta.at) });
      return reply(req, v.id);
    }
    if (v.status !== "open") throw new HttpError(400, `This work order is ${VISIT_STATUS_LABELS[v.status as VisitStatus].toLowerCase()}`);
    const arrivedAt = actionTime(meta.at);
    // The plan as it stands (when its route says the crew should get here), kept to compare with when they did.
    const plan = await plannedStops(v.companyId, { visitIds: [v.id] }).then((m) => m.get(eventKey("visit", v.id)) ?? null).catch((err) => { req.log.error({ err }, "route plan"); return null; });
    await recordAction(db, { companyId: v.companyId, meta, employeeId: req.user.sub, visitId: v.id, kind: "arrive", tappedAt: arrivedAt });
    await db.update(visits).set({
      status: "on_site", startedAt: arrivedAt, pausedAt: null, resumedAt: null, updatedAt: new Date(),
      plannedArriveAt: plan?.arriveAt ?? null, plannedStop: plan?.stop ?? null, plannedMinutes: plan?.minutes ?? null, plannedDriveSeconds: plan?.leg ? Math.round(plan.leg.seconds) : null,
      // The drive as measured, and how: what the learning from the crews' own drives compares the real drive with.
      plannedBaseSeconds: plan?.base != null ? Math.round(plan.base) : null, plannedMeasured: plan?.leg ? plan.measured : null,
    }).where(eq(visits.id, v.id));
    return reply(req, v.id);
  });
  /**
   * "Stop for now": a started job that isn't finished, left to come back to (later today or another day). It stays on
   * site but stopped; the time worked so far is kept, and Arrived ("Start again" on the phone) carries on from it.
   */
  app.post<{ Params: { id: string } }>("/:id/pause", async (req) => {
    const v = await crewAction(req, req.params.id);
    const { reason } = parse(visitPauseSchema, req.body ?? {});
    const meta = parse(fieldActionMeta, req.body ?? {});
    if (await alreadyDone(v.companyId, meta.clientId)) return reply(req, v.id);
    notCancelled(v);
    // Sent later from the phone and finished (or stopped) meanwhile: there's nothing more to do.
    if (meta.clientId && (v.status !== "on_site" || v.pausedAt)) {
      await recordAction(db, { companyId: v.companyId, meta, employeeId: req.user.sub, visitId: v.id, kind: "pause", tappedAt: actionTime(meta.at) });
      return reply(req, v.id);
    }
    if (v.status === "open") throw new HttpError(400, "Tap Arrived first: this work order hasn't been started");
    if (v.status !== "on_site") throw new HttpError(400, `This work order is already ${VISIT_STATUS_LABELS[v.status as VisitStatus].toLowerCase()}`, "already_finished");
    if (v.pausedAt) return reply(req, v.id);
    const from = v.resumedAt ?? v.startedAt!;
    const pausedAt = new Date(Math.max(actionTime(meta.at).getTime(), from.getTime()));
    await db.transaction(async (tx) => {
      await tx.update(visits).set({
        pausedAt, workedBeforeMinutes: (v.workedBeforeMinutes ?? 0) + (pausedAt.getTime() - from.getTime()) / 60_000, pauseReason: reason || null, updatedAt: new Date(),
      }).where(eq(visits.id, v.id));
      await recordAction(tx, { companyId: v.companyId, meta, employeeId: req.user.sub, visitId: v.id, kind: "pause", tappedAt: pausedAt });
    });
    return reply(req, v.id);
  });
  /** "On my way": the crew (or the office) is heading to this stop. The customer is told at once, when that's switched on. */
  app.post<{ Params: { id: string } }>("/:id/on-my-way", async (req) => {
    const v = await crewAction(req, req.params.id);
    notCancelled(v);
    const r = await markOnTheWay(v, req.user.sub);
    return { ...(await reply(req, v.id)), told: r.told };
  });
  app.post<{ Params: { id: string } }>("/:id/complete", async (req) => {
    const v = await crewAction(req, req.params.id);
    const { notes, lat, lng, accuracy, chemicals } = parse(visitCompleteSchema, req.body ?? {});
    const meta = parse(fieldActionMeta, req.body ?? {});
    if (await alreadyDone(v.companyId, meta.clientId)) return reply(req, v.id);
    notCancelled(v);
    if (v.status === "completed" || v.status === "skipped") throw new HttpError(400, `This work order is already ${VISIT_STATUS_LABELS[v.status as VisitStatus].toLowerCase()}`, "already_finished");
    // When Completed was tapped (it may reach here later, from a phone that had no signal); never before Arrived (or
    // before it was stopped or started again).
    const tapped = actionTime(meta.at);
    const floor = v.pausedAt ?? v.resumedAt ?? v.startedAt;
    const completedAt = floor && tapped < floor ? floor : tapped;
    // Forms marked "must be submitted" come first.
    const needed = await formsStillNeeded(v.id);
    if (needed.length) throw new HttpError(400, `Submit ${needed.length === 1 ? "the form" : "these forms"} before marking it Completed: ${needed.join(", ")}`);
    const gps = lat != null && lng != null ? { completedLat: lat, completedLng: lng, completedAccuracy: accuracy ?? null } : { completedLat: null, completedLng: null, completedAccuracy: null };
    await db.transaction(async (tx) => {
      await tx.update(visits).set({
        status: "completed", completedAt, finishedById: req.user.sub, completionNotes: notes ?? null, ...gps,
        // Completed while stopped for now: the time it stood stopped isn't worked time.
        ...(v.pausedAt ? { pausedAt: null, resumedAt: completedAt } : {}), updatedAt: new Date(),
      }).where(eq(visits.id, v.id));
      await recordAction(tx, { companyId: v.companyId, meta, employeeId: req.user.sub, visitId: v.id, kind: "complete", tappedAt: tapped });
      // What it applied, at the cost in force on its day (kept as is when prices change later).
      // What the tech confirmed (how each product was applied, and amounts), or else the service's products.
      if (chemicals) await snapshotFromTech(tx, v.id, req.user.companyId, chemicals);
      else await snapshotVisitProducts(tx, v.id, req.user.companyId);
      // The chemical application record (ODAFF), from what it applied and who, where and when.
      await createApplicationRecord(tx, v.id, req.user.companyId, chemicals);
    });
    // The time it counts for in budgeted hours, with any side-by-side stops sorted out.
    if (v.startedAt) await retimeStops(v.companyId, { startedAt: v.startedAt, completedAt }).catch((err) => req.log.error({ err }, "stop times"));
    // Chemical applications get the weather (in the background).
    weatherAfterComplete(v.id, v.companyId);
    // And the customer's after-application notice, the way their property chooses.
    noticeAfterComplete(v.id, v.companyId);
    // Forms set to email the customer a copy send it now.
    emailCopiesAfter(v.id);
    return reply(req, v.id);
  });
  app.post<{ Params: { id: string } }>("/:id/skip", async (req) => {
    const v = await crewAction(req, req.params.id);
    const { reason } = parse(visitSkipSchema, req.body ?? {});
    const meta = parse(fieldActionMeta, req.body ?? {});
    if (await alreadyDone(v.companyId, meta.clientId)) return reply(req, v.id);
    notCancelled(v);
    if (v.status === "completed" || v.status === "skipped") throw new HttpError(400, `This work order is already ${VISIT_STATUS_LABELS[v.status as VisitStatus].toLowerCase()}`, "already_finished");
    const skippedAt = actionTime(meta.at);
    await db.transaction(async (tx) => {
      await tx.update(visits).set({ status: "skipped", skippedAt, finishedById: req.user.sub, skipReason: reason, startedAt: null, ...NO_PAUSE, ...NO_PLAN, updatedAt: new Date() }).where(eq(visits.id, v.id));
      await recordAction(tx, { companyId: v.companyId, meta, employeeId: req.user.sub, visitId: v.id, kind: "skip", tappedAt: skippedAt });
    });
    return reply(req, v.id);
  });
  /**
   * Off hold by hand: a round left on hold when its package was resumed (its months had gone by), put on the waiting
   * list anyway. While the package is still paused, Resume on the package is the way back.
   */
  app.post<{ Params: { id: string } }>("/:id/unhold", async (req) => {
    requireManager(req);
    const v = await findVisit(req, req.params.id);
    if (v.status !== "held") throw new HttpError(400, "This work order isn't on hold");
    const [p] = v.propertyPackageId ? await db.select({ status: propertyPackages.status, name: propertyPackages.packageName }).from(propertyPackages).where(eq(propertyPackages.id, v.propertyPackageId)) : [];
    if (p?.status === "paused") throw new HttpError(400, `${p.name} is paused. Resume the package (on the property's page) and this goes back on the waiting list with it.`);
    const today = await companyToday(req.user.companyId);
    // Its months are over: it waits with no window, like a missed round scheduled anyway.
    const late = !!v.dueBy && v.dueBy < today;
    await db.update(visits).set({ status: "open", waitingSince: new Date(), backReason: "Taken off hold", ...(late ? { releaseOn: null, dueBy: null } : {}), updatedAt: new Date() }).where(eq(visits.id, v.id));
    return reply(req, v.id);
  });
  /**
   * The office corrects when it was started and finished (a tech forgot to tap Arrived, or tapped Completed hours
   * later). What the phone first recorded is kept beside it, with who changed it and why, and the time the stop
   * counts for is worked out again. Its chemical record keeps its own start and stop times: those are changed on
   * the record.
   */
  app.put<{ Params: { id: string } }>("/:id/times", async (req) => {
    requireManager(req);
    const v = await findVisit(req, req.params.id);
    const b = parse(visitTimesSchema, req.body);
    if (v.status !== "completed" && v.status !== "on_site") throw new HttpError(400, "Only a work order that's been started or completed has times to correct");
    if (v.pausedAt) throw new HttpError(400, "It's stopped for now: correct its times once it's started again or completed");
    const startedAt = new Date(b.startedAt);
    const completedAt = v.status === "completed" ? (b.completedAt ? new Date(b.completedAt) : null) : null;
    if (v.status === "completed" && !completedAt) throw new HttpError(400, "Give the time it was finished");
    const problem = visitTimesProblem(startedAt, completedAt);
    if (problem) throw new HttpError(400, problem);
    const same = v.startedAt?.getTime() === startedAt.getTime() && (v.completedAt?.getTime() ?? null) === (completedAt?.getTime() ?? null);
    if (!same) {
      await db.update(visits).set({
        // The corrected times are one stretch of work: any stops for now before are left out.
        startedAt, ...(v.status === "completed" ? { completedAt } : {}), timedMinutes: null, resumedAt: null, workedBeforeMinutes: 0,
        timesEditedAt: new Date(), timesEditedById: req.user.sub, timesNote: b.note ?? null,
        // What the phone recorded is kept from the first correction on.
        ...(v.timesEditedAt ? {} : { recordedStartedAt: v.startedAt, recordedCompletedAt: v.completedAt }),
        updatedAt: new Date(),
      }).where(eq(visits.id, v.id));
      // The stops around where it was, and around where it is now, are timed again.
      if (v.status === "completed") {
        if (v.startedAt && v.completedAt) await retimeStops(v.companyId, { startedAt: v.startedAt, completedAt: v.completedAt }).catch((err) => req.log.error({ err }, "stop times"));
        await retimeStops(v.companyId, { startedAt, completedAt: completedAt! }).catch((err) => req.log.error({ err }, "stop times"));
      }
    }
    return { ...(await reply(req, v.id)), changed: !same };
  });

  /** A callback for a completed work order: a return visit at no charge, on the waiting list or on a day. */
  app.post<{ Params: { id: string } }>("/:id/callback", async (req) => {
    requireManager(req);
    const v = await findVisit(req, req.params.id);
    const made = await makeCallback(req.user.companyId, v.id, { ...parse(callbackSchema, req.body ?? {}), me: req.user.sub });
    return reply(req, made.id);
  });

  app.post<{ Params: { id: string } }>("/:id/reopen", async (req) => {
    const v = await crewAction(req, req.params.id);
    notCancelled(v);
    if (v.invoiceId && (await db.select({ id: invoices.id }).from(invoices).where(and(eq(invoices.id, v.invoiceId), sql`${invoices.status} <> 'void'`))).length) {
      throw new HttpError(400, "This work order is on an invoice; void the invoice first");
    }
    await db.transaction(async (tx) => {
      await tx.update(visits).set({ status: "open", startedAt: null, completedAt: null, timedMinutes: null, ...NO_PAUSE, timesEditedAt: null, timesEditedById: null, timesNote: null, recordedStartedAt: null, recordedCompletedAt: null, ...NO_PLAN, skippedAt: null, finishedById: null, skipReason: null, completedLat: null, completedLng: null, completedAccuracy: null, updatedAt: new Date() }).where(eq(visits.id, v.id));
      // Its weather and products were for the completion being undone.
      await tx.delete(visitWeather).where(eq(visitWeather.visitId, v.id));
      await tx.delete(visitProducts).where(eq(visitProducts.visitId, v.id));
      // Chemical records are never deleted: this completion's record is voided instead.
      await voidApplicationRecords(tx, v.id, "Work order reopened");
    });
    // Stops it was side by side with are timed again without it.
    if (v.status === "completed" && v.startedAt && v.completedAt) await retimeStops(v.companyId, { startedAt: v.startedAt, completedAt: v.completedAt }).catch((err) => req.log.error({ err }, "stop times"));
    return reply(req, v.id);
  });

  /* ── Route sheets: each tech's stops for a day, with everything to read before heading out ── */

  /** Whose sheets: a tech gets their own; the office anyone's (`employeeId`, comma-separated), or everyone's and the work nobody is on. */
  const sheetsAsked = async (req: FastifyRequest<{ Querystring: { date?: string; employeeId?: string } }>) => {
    const date = /^\d{4}-\d{2}-\d{2}$/.test(req.query.date ?? "") ? req.query.date! : await companyToday(req.user.companyId);
    if (!canManageVisits(req)) return { date, employeeIds: [req.user.sub], unassigned: false, office: false };
    const ids = (req.query.employeeId ?? "").split(",").filter((x) => /^[0-9a-f-]{36}$/i.test(x));
    return { date, employeeIds: ids.length ? ids : undefined, unassigned: !ids.length, office: true };
  };
  app.get<{ Querystring: { date?: string; employeeId?: string } }>("/route-sheet", async (req) => {
    const o = await sheetsAsked(req);
    const sheets = await routeSheets(req.user.companyId, o.date, o);
    // The office also sees the day's door hanger bills (and who has no cell phone or email but gets none).
    return { date: o.date, sheets, ...(o.office ? { techs: await techsWithWork(req.user.companyId, o.date), doorBills: await doorBillsFor(req.user.companyId, o.date) } : {}) };
  });
  /** `doorBills`: the work orders (comma-separated) whose door hanger bill prints after their tech's sheet (the office only). */
  app.get<{ Querystring: { date?: string; employeeId?: string; doorBills?: string } }>("/route-sheet.pdf", async (req, reply) => {
    const o = await sheetsAsked(req);
    const [co] = await db.select({ name: companies.name }).from(companies).where(eq(companies.id, req.user.companyId));
    const billIds = o.office ? (req.query.doorBills ?? "").split(",").filter((x) => /^[0-9a-f-]{36}$/i.test(x)) : [];
    const { companyForPdf } = await import("./invoices");
    const after = billIds.length ? await doorBillPages(req.user.companyId, await companyForPdf(req.user.companyId), o.date, billIds) : undefined;
    const pdf = await routeSheetPdf(co?.name ?? "", await routeSheets(req.user.companyId, o.date, o), { after });
    reply.header("Content-Type", "application/pdf");
    reply.header("Content-Disposition", `inline; filename="route-sheets-${o.date}.pdf"`);
    return Buffer.from(pdf);
  });
  /** One work order's door hanger bill, printed from its page (the office only; marked printed). */
  app.get<{ Params: { id: string } }>("/:id/door-bill.pdf", async (req, reply) => {
    if (!canManageVisits(req)) throw new HttpError(403, "Only the office can print bills");
    const v = await findVisit(req, req.params.id);
    const made = await doorBillFor(req.user.companyId, v.id);
    if ("error" in made) throw new HttpError(400, made.error!);
    const { companyForPdf } = await import("./invoices");
    const { PDFDocument } = await import("pdf-lib");
    const doc = await PDFDocument.create();
    doc.setTitle(`Bill for ${visitNumber(v.number)}`);
    await made.addTo(doc, await companyForPdf(req.user.companyId));
    reply.header("Content-Type", "application/pdf");
    reply.header("Content-Disposition", `inline; filename="door-bill-${visitNumber(v.number)}.pdf"`);
    return Buffer.from(await doc.save());
  });

  /* ── Notes for the tech: shown when they tap Arrived ── */

  /** Every note on the work order (in effect today or not), and its package's services for By service. */
  app.get<{ Params: { id: string } }>("/:id/tech-notes", async (req) => {
    const v = await findVisit(req, req.params.id);
    const today = await companyToday(req.user.companyId);
    return { notes: await officeNotes(v, today), package: v.propertyPackageId ? await packageServices(v.propertyPackageId) : null, canEdit: canManageVisits(req) };
  });
  /** A note's saved form: on this work order, or on its package on the property (all of it, or some of its services). */
  const noteValues = async (v: Visit, body: TechNoteInput) => {
    if (body.scope !== "visit" && !v.propertyPackageId) throw new HttpError(400, "Only a work order from a package can have a Master or By service note");
    let serviceTypeIds: string[] = [];
    if (body.scope === "service") {
      const pkg = await packageServices(v.propertyPackageId!);
      const ok = new Set(pkg?.services.map((x) => x.id));
      serviceTypeIds = [...new Set(body.serviceTypeIds)];
      if (serviceTypeIds.some((id) => !ok.has(id))) throw new HttpError(400, "Pick services from this work order's package");
    }
    // Some of its services (set in Edit package): the package's rounds it's for.
    const packageRoundIds = body.scope === "round" ? await roundsOfPackage(v.propertyPackageId!, body.roundIds) : [];
    return {
      scope: body.scope, body: body.body, serviceTypeIds, packageRoundIds, startDate: body.startDate ?? null, endDate: body.endDate ?? null, propertyId: v.propertyId,
      visitId: body.scope === "visit" ? v.id : null, propertyPackageId: body.scope === "visit" ? null : v.propertyPackageId,
    };
  };
  /** A note this work order shows (its own or its package's), or 404. */
  const findNote = async (v: Visit, noteId: string) => {
    const n = ((await notesForVisits([v])).get(v.id) ?? []).find((x) => x.id === noteId);
    if (!n) notFound("Note");
    return n;
  };
  app.post<{ Params: { id: string } }>("/:id/tech-notes", async (req) => {
    requireManager(req);
    const v = await findVisit(req, req.params.id);
    const values = await noteValues(v, parse(techNoteSchema, req.body));
    const [n] = await db.insert(techNotes).values({ ...values, companyId: req.user.companyId, createdById: req.user.sub, updatedById: req.user.sub }).returning({ id: techNotes.id });
    return { id: n.id, notes: await officeNotes(v, await companyToday(req.user.companyId)) };
  });
  app.put<{ Params: { id: string; noteId: string } }>("/:id/tech-notes/:noteId", async (req) => {
    requireManager(req);
    const v = await findVisit(req, req.params.id);
    const n = await findNote(v, req.params.noteId);
    const values = await noteValues(v, parse(techNoteSchema, req.body));
    await db.update(techNotes).set({ ...values, updatedById: req.user.sub, updatedAt: new Date() }).where(eq(techNotes.id, n.id));
    return { notes: await officeNotes(v, await companyToday(req.user.companyId)) };
  });
  app.delete<{ Params: { id: string; noteId: string } }>("/:id/tech-notes/:noteId", async (req) => {
    requireManager(req);
    const v = await findVisit(req, req.params.id);
    const n = await findNote(v, req.params.noteId);
    await binTechNote({ companyId: req.user.companyId, byId: req.user.sub }, n.id);
    return { notes: await officeNotes(v, await companyToday(req.user.companyId)) };
  });
  /** The tech tapped "Got it": kept, so the office can see who read which note on which work order. */
  app.post<{ Params: { id: string } }>("/:id/tech-notes/seen", async (req) => {
    const v = await crewAction(req, req.params.id);
    const { ids } = parse(z.object({ ids: z.array(z.string().guid()).max(50) }), req.body ?? {});
    const mine = new Set(((await notesForVisits([v])).get(v.id) ?? []).map((n) => n.id));
    const rows = [...new Set(ids)].filter((id) => mine.has(id)).map((noteId) => ({ noteId, visitId: v.id, employeeId: req.user.sub }));
    if (rows.length) await db.insert(techNoteViews).values(rows).onConflictDoNothing();
    return { ok: true, seen: rows.length };
  });

  /* ── Visit forms on the work order ── */

  const findEntry = async (visitId: string, entryId: string) => {
    const [e] = /^[0-9a-f-]{36}$/i.test(entryId) ? await db.select().from(visitFormEntries).where(and(eq(visitFormEntries.id, entryId), eq(visitFormEntries.visitId, visitId))) : [];
    if (!e) notFound("Form");
    return e;
  };
  const showEntry = async (req: FastifyRequest, v: Visit, e: typeof visitFormEntries.$inferSelect) => {
    const who = [e.submittedById, e.updatedById].filter((x): x is string => !!x);
    const es = who.length ? await db.select({ id: employees.id, firstName: employees.firstName, lastName: employees.lastName }).from(employees).where(inArray(employees.id, who)) : [];
    const nameOf = (id: string | null) => { const p = es.find((x) => x.id === id); return p ? `${p.firstName} ${p.lastName}` : null; };
    const manager = canManageVisits(req);
    const locked = await formsLocked(v);
    return {
      id: e.id, formId: e.formId, name: e.name, def: e.def, answers: e.answers ?? {}, signature: e.signature ?? null, signatures: e.signatures ?? {},
      submitted: !!e.submittedAt, submittedAt: e.submittedAt, submittedBy: nameOf(e.submittedById),
      updatedAt: e.submittedAt ? e.updatedAt : null, updatedBy: e.submittedAt ? nameOf(e.updatedById) : null,
      /** Locked once the work order is on an invoice. */
      locked, canFill: !locked && (manager || await isCrew(v.id, req.user.sub)),
      emailedAt: e.emailedAt, emailedTo: manager ? e.emailedTo : null, canEmail: manager && !!e.submittedAt,
      history: await formHistory(e.id),
    };
  };

  /** One of its forms, with what's been answered so far and what's happened to it. */
  app.get<{ Params: { id: string; entryId: string } }>("/:id/forms/:entryId", async (req) => {
    const v = await findVisit(req, req.params.id);
    return showEntry(req, v, await findEntry(v.id, req.params.entryId));
  });

  /**
   * Submit a form, or change what was submitted (the crew on the work order, or a manager).
   * Required questions must be answered; once the work order is invoiced its forms are locked.
   */
  app.put<{ Params: { id: string; entryId: string } }>("/:id/forms/:entryId", async (req) => {
    const v = await crewAction(req, req.params.id);
    const e = await findEntry(v.id, req.params.entryId);
    if (await formsLocked(v)) throw new HttpError(400, "This work order is on an invoice, so its forms are locked. Void the invoice to change them.");
    const b = parse(formAnswersSchema, req.body);
    const meta = parse(fieldActionMeta, req.body ?? {});
    // A photo the phone took for this form while it had no signal is named by the phone's own id ("phone:<id>"); it
    // went up with the work order's photos first, so it's the photo with that id.
    await phonePhotoIds(v.id, b.answers as Record<string, unknown>);
    // A photo question's pictures are the work order's own photos.
    const photoIds = formFields(e.def).some((f) => f.type === "photo")
      ? new Set((await db.select({ id: visitFiles.id, contentType: visitFiles.contentType }).from(visitFiles).where(eq(visitFiles.visitId, v.id))).filter((f) => isImageType(f.contentType)).map((f) => f.id)) : new Set<string>();
    const answers = cleanFormAnswers(e.def, b.answers, photoIds);
    const signature = e.def.signature && isSigned(b.signature) ? b.signature : null;
    const signatures = cleanFormSignatures(e.def, b.signatures);
    const missing = missingRequired(e.def, answers, signature, signatures);
    if (missing.length) throw new HttpError(400, `Still needed: ${missing.join(", ")}`);
    const changes = e.submittedAt ? formChanges(e.def, { answers: e.answers ?? {}, signature: e.signature, signatures: e.signatures }, { answers, signature, signatures }) : [];
    const now = new Date();
    const saved = await db.transaction(async (tx) => {
      const [row] = await tx.update(visitFormEntries).set({
        answers, signature, signatures,
        submittedAt: e.submittedAt ?? actionTime(meta.at, now), submittedById: e.submittedById ?? req.user.sub, updatedAt: now, updatedById: req.user.sub,
      }).where(eq(visitFormEntries.id, e.id)).returning();
      if (!e.submittedAt) await addFormHistory(tx, { companyId: e.companyId, entryId: e.id, action: "submitted", byId: req.user.sub });
      else if (changes.length) await addFormHistory(tx, { companyId: e.companyId, entryId: e.id, action: "updated", byId: req.user.sub, changes });
      return row;
    });
    // Flagged answers: their tag, their to-do (once each).
    const flagged = await applyFlags(saved, v, answers, req.user.sub);
    // Submitted after the work order was already completed: the customer's copy goes now.
    if (v.status === "completed") emailCopiesAfter(v.id);
    const [fresh] = await db.select().from(visitFormEntries).where(eq(visitFormEntries.id, e.id));
    return { ...(await showEntry(req, v, fresh)), flagged };
  });

  /** The form as a PDF (blank until it's submitted). */
  app.get<{ Params: { id: string; entryId: string }; Querystring: { download?: string } }>("/:id/forms/:entryId/pdf", async (req, reply) => {
    const v = await findVisit(req, req.params.id);
    const { pdf, fileName } = await entryPdf(await findEntry(v.id, req.params.entryId));
    reply.header("Content-Type", "application/pdf");
    reply.header("Content-Disposition", `${req.query.download ? "attachment" : "inline"}; filename="${fileName}"`);
    return reply.send(Buffer.from(pdf));
  });

  /** Email the customer a copy now (the office; forms set to do it by themselves send when the work order is completed). */
  app.post<{ Params: { id: string; entryId: string } }>("/:id/forms/:entryId/email", async (req) => {
    requireManager(req);
    const v = await findVisit(req, req.params.id);
    const e = await findEntry(v.id, req.params.entryId);
    const r = await emailEntry(e.id, req.user.sub);
    if (!r.sent) throw new HttpError(400, r.reason ?? "It couldn't be emailed");
    return r;
  });

  /** For the tech completing it: the products to confirm, how they can be applied, and any product to add. */
  app.get<{ Params: { id: string } }>("/:id/chemicals", async (req) => {
    const v = await findVisit(req, req.params.id);
    return chemicalOptions(v.id, req.user.companyId);
  });

  /** What a completed work order applied, and what it cost on its day. */
  app.get<{ Params: { id: string } }>("/:id/products", async (req) => {
    const v = await findVisit(req, req.params.id);
    const rows = await visitProductRows(v.id);
    // Crews see what was applied; costs only for Chemical Tracking (admins and the people they add).
    return (await hasChemicalAccess(req)) ? rows : rows.map(({ costPerUseUnitCents: _c, costCents: _t, productCostId: _p, ...r }) => r);
  });

  /** A draft invoice from this work order. */
  app.post<{ Params: { id: string } }>("/:id/invoice", async (req) => {
    requireManager(req);
    await findVisit(req, req.params.id);
    const [inv] = await invoiceVisits(req, [req.params.id]);
    return { invoiceId: inv.id, totalCents: inv.totalCents, billedTo: inv.billedTo };
  });
  /** Draft invoices for several work orders at once: one per customer and property. */
  app.post("/invoice", async (req) => {
    requireManager(req);
    const { ids } = parse(z.object({ ids: z.array(z.string().guid()).min(1, "Pick the work orders to invoice").max(200) }), req.body);
    const made = await invoiceVisits(req, [...new Set(ids)]);
    // Said back when an invoice went to someone other than the work order's customer (the bill-to on the service date).
    const moved = made.filter((i) => i.billedTo);
    const note = moved.length ? `. ${moved.length === 1 ? `One went to ${moved[0].billedTo}` : `${moved.length} went to someone else`}, the bill-to on the service date` : "";
    return { invoices: made, totalCents: made.reduce((s, i) => s + i.totalCents, 0), summary: `${made.length} draft invoice${made.length === 1 ? "" : "s"} for ${formatMoney(made.reduce((s, i) => s + i.totalCents, 0))}${note}` };
  });

  // ---- Photos and documents (like Homeworks'): the crew on it and managers add them; everyone who sees it sees them.

  const loadFile = async (visitId: string, fileId: string) => {
    const [f] = await db.select().from(visitFiles).where(and(eq(visitFiles.id, fileId), eq(visitFiles.visitId, visitId)));
    if (!f) notFound("File");
    return f;
  };
  app.get<{ Params: { id: string } }>("/:id/files", async (req) => {
    const v = await findVisit(req, req.params.id);
    const rows = await db.select({ f: visitFiles, first: employees.firstName, last: employees.lastName }).from(visitFiles)
      .leftJoin(employees, eq(employees.id, visitFiles.uploadedById)).where(eq(visitFiles.visitId, v.id)).orderBy(asc(visitFiles.createdAt));
    const [place] = v.propertyId ? await db.select({ lat: properties.lat, lng: properties.lng }).from(properties).where(eq(properties.id, v.propertyId)) : [];
    return rows.map((r) => photoView(r.f, r.first ? `${r.first} ${r.last}` : null, place));
  });

  /**
   * A note for the office from this stop: about this visit, or about every visit at the property. Only the office
   * reads it; nothing a customer sees carries it.
   */
  app.post<{ Params: { id: string } }>("/:id/field-notes", async (req) => {
    const v = await crewAction(req, req.params.id);
    const meta = parse(fieldActionMeta, req.body ?? {});
    // The phone sent it already (the answer never reached it): it isn't added twice.
    if (await alreadyDone(v.companyId, meta.clientId)) return { ok: true, duplicate: true };
    const out = await addFieldNote(v, parse(fieldNoteSchema, req.body), req.user.sub);
    await recordAction(db, { companyId: v.companyId, meta, employeeId: req.user.sub, visitId: v.id, kind: "note", tappedAt: actionTime(meta.at) });
    return out;
  });

  /** multipart/form-data: an optional "caption" and "label", then "file" (a photo, PDF or short video, up to 25 MB). */
  app.post<{ Params: { id: string } }>("/:id/files", async (req) => {
    const v = await crewAction(req, req.params.id);
    const phoneId = (f: Record<string, string>) => (/^[\w-]{8,64}$/.test(f.clientId ?? "") ? f.clientId : null);
    const sentBefore = async (id: string | null) => (id ? (await db.select().from(visitFiles).where(and(eq(visitFiles.visitId, v.id), eq(visitFiles.clientId, id))))[0] : undefined);
    // The phone sends "clientId" with each photo. One it already sent (the answer never reached it) isn't stored twice.
    let had: typeof visitFiles.$inferSelect | undefined;
    const { stored, fields } = await storeUploadWith(req, "visits", v.id, async (f) => {
      had = await sentBefore(phoneId(f));
      if (had) return true;
      const [{ n }] = await db.select({ n: sql<number>`count(*)::int` }).from(visitFiles).where(eq(visitFiles.visitId, v.id));
      if (n >= VISIT_FILES_MAX) throw new HttpError(400, `A work order can have up to ${VISIT_FILES_MAX} photos and documents`);
      return false;
    });
    if (had || !stored) return photoView(had!);
    // "label" (before, after, problem, proof) when the phone asked what the photo shows; when it was taken; and
    // where, from an app version whose location permission says so.
    const taken = fields.takenAt ? new Date(fields.takenAt) : null;
    const takenAt = taken && !Number.isNaN(taken.getTime()) && taken.getTime() <= Date.now() + 86_400_000 && taken.getTime() >= Date.now() - 90 * 86_400_000 ? taken : null;
    const lat = Number(fields.lat), lng = Number(fields.lng), acc = Number(fields.accuracy);
    const spot = fields.lat && fields.lng && Number.isFinite(lat) && Number.isFinite(lng) && Math.abs(lat) <= 90 && Math.abs(lng) <= 180 && (lat !== 0 || lng !== 0)
      ? { lat, lng, accuracyM: fields.accuracy && Number.isFinite(acc) && acc >= 0 ? acc : null } : {};
    const values = { companyId: req.user.companyId, visitId: v.id, ...stored, label: isPhotoLabel(fields.label) ? fields.label : null, clientId: phoneId(fields), takenAt, ...spot, uploadedById: req.user.sub };
    // Two tries of the same photo arriving together: the second finds the first.
    const [row] = await db.insert(visitFiles).values(values).onConflictDoNothing({ target: [visitFiles.visitId, visitFiles.clientId] }).returning();
    return photoView(row ?? (await sentBefore(values.clientId))!);
  });

  app.get<{ Params: { id: string; fileId: string }; Querystring: { download?: string } }>("/:id/files/:fileId", async (req, reply) => {
    const v = await findVisit(req, req.params.id);
    return sendStored(reply, await loadFile(v.id, req.params.fileId), !!req.query.download);
  });

  app.patch<{ Params: { id: string; fileId: string } }>("/:id/files/:fileId", async (req) => {
    const v = await crewAction(req, req.params.id);
    const f = await loadFile(v.id, req.params.fileId);
    // Either or both: the caption, and what the photo shows.
    const body = parse(z.object({ caption: z.string().trim().max(300).nullable().optional(), label: z.enum(PHOTO_LABELS).nullable().optional() }), req.body);
    const [row] = await db.update(visitFiles).set({
      ...(body.caption !== undefined ? { caption: body.caption || null } : {}),
      ...(body.label !== undefined ? { label: body.label } : {}),
    }).where(eq(visitFiles.id, f.id)).returning();
    return photoView(row);
  });

  /** Whoever added it, or a manager. */
  app.delete<{ Params: { id: string; fileId: string } }>("/:id/files/:fileId", async (req) => {
    const v = await findVisit(req, req.params.id);
    const f = await loadFile(v.id, req.params.fileId);
    if (!canManageVisits(req) && f.uploadedById !== req.user.sub) throw new HttpError(403, "Only whoever added it or a manager can remove it");
    // Its stored file stays until the item is deleted from the recycle bin for good, so it can be put back.
    await binOne({ companyId: req.user.companyId, byId: req.user.sub }, "file", "visit_files", f.id, `${fileWord(f.contentType)} on work order #${v.number}: ${f.fileName}`, [f.label, f.caption].filter(Boolean).join(" · ") || null);
    return { ok: true };
  });

  /**
   * Delete one, or (scope=following) this and the later open ones in its series. Invoiced ones stay. A finished work
   * order is the owner's to delete. What is deleted goes to the recycle bin, off its route: put back, it is on its
   * day again and the series (if it was told to make no more) carries on.
   */
  app.delete<{ Params: { id: string }; Querystring: { scope?: string } }>("/:id", async (req) => {
    requireManager(req);
    const { companyId, sub } = req.user;
    const v = await findVisit(req, req.params.id);
    if (v.status === "completed" && req.user.role !== "owner") throw new HttpError(403, "Only the owner can delete a finished work order");
    if (v.status === "completed") await mustBeDeleting(companyId);
    const live = sql`exists (select 1 from invoices i where i.id = ${visits.invoiceId} and i.status <> 'void')`;
    if (v.invoiceId && (await db.select({ id: visits.id }).from(visits).where(and(eq(visits.id, v.id), live))).length) throw new HttpError(400, "This work order is on an invoice; void the invoice first");
    const following = req.query.scope === "following" && !!v.seriesId && !!v.date;
    const done = await db.transaction(async (tx) => {
      const ids = following
        ? (await tx.select({ id: visits.id }).from(visits).where(and(eq(visits.seriesId, v.seriesId!), eq(visits.companyId, companyId), gte(visits.date, v.date!),
          or(and(inArray(visits.status, ["open", "on_site"]), sql`not ${live}`), eq(visits.id, v.id))))).map((r) => r.id)
        : [v.id];
      const { routeIds } = await unrouteIn(tx, { visitIds: ids });
      // "This and later": the series makes no more.
      const [series] = following ? await tx.select({ stoppedAt: visitSeries.stoppedAt }).from(visitSeries).where(and(eq(visitSeries.id, v.seriesId!), eq(visitSeries.companyId, companyId))) : [];
      const deleted = await binVisits(tx, { companyId, byId: sub }, ids, { asOne: following, revert: series ? { table: "visit_series", id: v.seriesId!, was: { stopped_at: series.stoppedAt } } : undefined });
      if (series) await tx.update(visitSeries).set({ stoppedAt: new Date() }).where(eq(visitSeries.id, v.seriesId!));
      return { deleted, routeIds };
    });
    await refreshRoutes(companyId, done.routeIds);
    return { deleted: done.deleted };
  });
};

export default routes;
