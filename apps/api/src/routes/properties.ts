import type { FastifyPluginAsync } from "fastify";
import { aliasedTable, and, arrayContains, arrayOverlaps, asc, desc, eq, ilike, inArray, isNull, not, or, sql, type SQL } from "drizzle-orm";
import { propertyTypeForKind, NOTICE_CHANNELS, PROPERTY_TREAT, NO_CARD_REASONS, assignmentSchema, bringBackResultText, bringBackSchema, cancelSchema, customerName, endAssignmentSchema, formatAddress, lawnTotal, propertyContactSchema, propertyCreateSchema, propertySchema, splitPropertyValues, toE164, type CustomValues, PROPERTY_CHANGE_KEYS, propertyQuickSchema, propertyMoveSchema } from "@crewdesk/shared";
import { z } from "zod";
import { db } from "../db";
import { fieldsFor, newRecordCustom, propertyColumnChanges, updatedCustom } from "../lib/customFields";
import { contactColumns } from "../lib/propertyContacts";
import { propertyContactNumberChanged, setContactTextService } from "../lib/contactTexting";
import { locateAddress } from "../lib/dispatch";
import { assignMapCode, placeProperty } from "../lib/mapCodes";
import { automations, cancellationReasons, cancellations, customers, measurements, properties, propertyAssignments, propertyContacts, visits } from "../db/schema";
import { authenticate, requireRole, requireOwner, requireDeleting } from "../lib/auth";
import { binDelete } from "../lib/recycleBin";
import { deletePropertyToBin, propertyDeletion } from "../lib/deletion";
import { cancelPreview, cancelProperty, cancelReasonFor } from "../lib/cancelling";
import { refreshRoutes } from "../lib/dispatch";
import { bringBack, bringBackList } from "../lib/bringBack";
import { binOne } from "../lib/binItems";
import { HttpError, parse } from "../lib/errors";
import { companyToday } from "../lib/payRates";
import { movePreview, moveProperty } from "../lib/propertyMove";
import { billingSettings } from "../lib/invoices";
import { cardOnFileCheck } from "../lib/paymentMethods";
import { assignCustomer, checkTags, customerInCompany, leadIfBillToIsLead, propertyInCompany, recordTagChanges, type Tx } from "../lib/crm";
import { asId, propertyMatches } from "../lib/duplicates";
import { idList } from "./customers";
import { propertyFilterSql } from "../lib/propertyFilters";
import { retreatUpcomingWork } from "../lib/whereToTreat";
import { parsePropertyFilters } from "@crewdesk/shared";
import { customFields } from "../db/schema";

const AREA = "customers" as const;

export type PropertyListQuery = { q?: string; status?: string; mapCode?: string; tags?: string; anyTags?: string; notTags?: string; customerTags?: string; automationOff?: string; automationOn?: string; truck?: string; cell?: string; filters?: string };
type ListQuery = PropertyListQuery & { limit?: string; offset?: string };

// The bill-to now, joined in for the search and the bill-to's tags.
const billTo = aliasedTable(customers, "bill_to");
const billToJoin = and(eq(propertyAssignments.propertyId, properties.id), eq(propertyAssignments.role, "bill_to"), isNull(propertyAssignments.endDate));

/** The Properties list's search and filters as SQL (for a query that joins the bill-to in, as the list does). */
export async function propertyListWhere(companyId: string, query: PropertyListQuery): Promise<SQL[]> {
  const where: SQL[] = [eq(properties.companyId, companyId)];
  // Filter rules (the list's "+ Filter"), all of which must match. Custom-field rules need the field's type.
  const rules = parsePropertyFilters(query.filters);
  if (rules.length) {
    const custom = rules.some((r) => r.f.startsWith("cf:"))
      ? await db.select({ id: customFields.id, name: customFields.name, type: customFields.type, options: customFields.options }).from(customFields).where(and(eq(customFields.companyId, companyId), eq(customFields.appliesTo, "property")))
      : [];
    for (const r of rules) { const m = propertyFilterSql(r, companyId, custom); if (m) where.push(m); }
  }
  const status = query.status ?? "active";
  if (status === "active" || status === "lead" || status === "cancelled") where.push(eq(properties.status, status));
  const q = (query.q ?? "").trim().slice(0, 100);
  if (q) {
    const like = `%${q}%`;
    where.push(or(
      ilike(properties.street, like), ilike(properties.city, like), ilike(properties.zip, like), ilike(properties.name, like),
      ilike(billTo.lastName, like), ilike(billTo.firstName, like), ilike(billTo.companyName, like),
    )!);
  }
  const mc = (query.mapCode ?? "").trim().slice(0, 20);
  if (mc === "none") where.push(isNull(properties.mapCode));
  else if (mc) where.push(ilike(properties.mapCode, `${mc.replace(/[%_]/g, "")}%`));
  const all = idList(query.tags), any = idList(query.anyTags), none = idList(query.notTags), ctags = idList(query.customerTags);
  if (all.length) where.push(arrayContains(properties.tagIds, all));
  if (any.length) where.push(arrayOverlaps(properties.tagIds, any));
  if (none.length) where.push(not(arrayOverlaps(properties.tagIds, none)));
  if (ctags.length) where.push(arrayContains(billTo.tagIds, ctags));
  // An automation turned off here (automationOff), or not (automationOn): one automation's id, or "any".
  const existing = sql`array(select a.id from automations a where a.company_id = ${companyId})`;
  const offHere = (v: string) => (v === "any" ? sql`"properties"."automation_off_ids" && ${existing}` : /^[0-9a-f-]{36}$/i.test(v) ? sql`${v}::uuid = any("properties"."automation_off_ids")` : null);
  const off = offHere((query.automationOff ?? "").trim()), on = offHere((query.automationOn ?? "").trim());
  if (off) where.push(off);
  if (on) where.push(sql`not (${on})`);
  // Its assigned truck: one truck's id, or "none".
  const truck = (query.truck ?? "").trim();
  if (truck === "none") where.push(isNull(properties.preferredCrewId));
  else if (/^[0-9a-f-]{36}$/i.test(truck)) where.push(eq(properties.preferredCrewId, truck));
  // Its bill-to customer's cell phone: on file ("with"), or not (also a property with no bill-to).
  const cell = (query.cell ?? "").trim();
  if (cell === "with") where.push(sql`coalesce(${billTo.phone}, '') <> ''`);
  else if (cell === "without") where.push(sql`coalesce(${billTo.phone}, '') = ''`);
  return where;
}

/** The properties a bulk action is for: everything the list's search and filters match (one more than `max` when there are more). */
export async function propertyIdsMatching(companyId: string, query: PropertyListQuery, max: number): Promise<string[]> {
  const rows = await db.select({ id: properties.id }).from(properties)
    .leftJoin(propertyAssignments, billToJoin).leftJoin(billTo, eq(billTo.id, propertyAssignments.customerId))
    .where(and(...(await propertyListWhere(companyId, query)))).orderBy(asc(properties.street)).limit(max + 1);
  return [...new Set(rows.map((r) => r.id))];
}

/**
 * The sizes from a saved Property Measure (checked to be the company's): front, back, anything
 * measured that was marked neither ("other"), and the total after cut-outs.
 */
async function measurementSizes(tx: Tx, companyId: string, measurementId: string) {
  const [m] = await tx.select().from(measurements).where(and(eq(measurements.id, measurementId), eq(measurements.companyId, companyId)));
  if (!m) throw new HttpError(400, "That measurement doesn't exist");
  const whole = (n: number | null) => (n == null ? null : Math.round(n));
  const front = whole(m.frontSqFt), back = whole(m.backSqFt), total = whole(m.netSqFt);
  // "Other" only means something once some of the drawing is marked front or back.
  const rest = front != null || back != null ? (total ?? 0) - (front ?? 0) - (back ?? 0) : 0;
  return { frontSqFt: front, backSqFt: back, otherSqFt: rest > 0 ? rest : null, lawnSqFt: total, lat: m.pinLat ?? m.lat, lng: m.pinLng ?? m.lng };
}

/** Values sent under `custom` that belong to Crewdesk's own fields go to the property's columns; the rest are its custom values. */
async function ownColumns(companyId: string, raw: unknown, cleaned: CustomValues) {
  const fields = await fieldsFor(companyId, "property");
  return splitPropertyValues(fields, raw && typeof raw === "object" ? (raw as Record<string, unknown>) : null, cleaned);
}

/**
 * Properties: service addresses, each assigned to one bill-to customer plus any residents. Lawn
 * size can come from a saved Property Measure.
 */
/** The property's own words that can be emptied: the label, city, ZIP and the notes for the crew. */
const CLEARABLE = ["name", "propertyType", "city", "zip", "gateCode", "pets", "accessNotes", "notes", "lawnArea"] as const;

const routes: FastifyPluginAsync = async (app) => {
  app.addHook("preHandler", authenticate);
  app.addHook("preHandler", requireRole("manager", AREA));

  app.get<{ Querystring: ListQuery }>("/", async (req) => {
    const { companyId } = req.user;
    const where = await propertyListWhere(companyId, req.query);

    const limit = Math.min(Math.max(Number(req.query.limit) || 100, 1), 500);
    const offset = Math.max(Number(req.query.offset) || 0, 0);
    const base = db.select({
      id: properties.id, name: properties.name, street: properties.street, city: properties.city, state: properties.state, zip: properties.zip,
      lat: properties.lat, lng: properties.lng, mapCode: properties.mapCode, lawnSqFt: properties.lawnSqFt, lawnArea: properties.lawnArea, status: properties.status,
      tagIds: properties.tagIds, sample: properties.sample, assignedCrewId: properties.preferredCrewId,
      // The automations turned off here, by name (its page → Automations).
      automationsOff: sql<string | null>`(select string_agg(a.name, '; ' order by a.name) from automations a where a.id = any("properties"."automation_off_ids"))`,
      billToId: billTo.id, billToKind: billTo.kind, billToFirst: billTo.firstName, billToLast: billTo.lastName, billToCompany: billTo.companyName,
    })
      .from(properties)
      .leftJoin(propertyAssignments, billToJoin)
      .leftJoin(billTo, eq(billTo.id, propertyAssignments.customerId))
      .where(and(...where));
    const rows = await base.orderBy(asc(properties.street)).limit(limit).offset(offset);
    const [{ total }] = await db.select({ total: sql<number>`count(*)::int` }).from(properties)
      .leftJoin(propertyAssignments, billToJoin).leftJoin(billTo, eq(billTo.id, propertyAssignments.customerId)).where(and(...where));
    // Counts by status for the tabs: the same search and filters, every status.
    const byStatus = await db.select({ status: properties.status, n: sql<number>`count(*)::int` }).from(properties)
      .leftJoin(propertyAssignments, billToJoin).leftJoin(billTo, eq(billTo.id, propertyAssignments.customerId))
      .where(and(...(await propertyListWhere(companyId, { ...req.query, status: "all" })))).groupBy(properties.status);
    const count = (st: string) => byStatus.find((c) => c.status === st)?.n ?? 0;
    return {
      total,
      counts: { active: count("active"), lead: count("lead"), cancelled: count("cancelled"), all: count("active") + count("lead") + count("cancelled") },
      rows: rows.map(({ billToId, billToKind, billToFirst, billToLast, billToCompany, ...r }) => ({
        ...r,
        billTo: billToId ? { id: billToId, name: customerName({ kind: billToKind, firstName: billToFirst, lastName: billToLast, companyName: billToCompany }) } : null,
      })),
    };
  });

  app.post("/", async (req) => {
    const { billToCustomerId, residentIds, tagIds: tags, ...body } = parse(propertyCreateSchema, req.body);
    const { companyId, sub } = req.user;
    const today = await companyToday(companyId);
    // The bill-to customer's same-named fields can transfer onto the property.
    const [payer] = billToCustomerId ? await db.select({ custom: customers.custom, kind: customers.kind }).from(customers).where(and(eq(customers.id, billToCustomerId), eq(customers.companyId, companyId))) : [];
    const sentCustom = (req.body as { custom?: unknown })?.custom;
    const own = await ownColumns(companyId, sentCustom, await newRecordCustom(companyId, "property", sentCustom, [{ target: "customer", values: payer?.custom }]));
    const made = await db.transaction(async (tx) => {
      const tagIds = await checkTags(tx, companyId, tags);
      const sizes = body.measurementId ? await measurementSizes(tx, companyId, body.measurementId) : null;
      // Sizes typed on the form win; otherwise the linked image's are taken.
      const typed = [body.frontSqFt, body.backSqFt, body.otherSqFt, body.lawnSqFt, own.columns.frontSqFt, own.columns.backSqFt, own.columns.otherSqFt, own.columns.lawnSqFt].some((v) => v != null);
      const values = { ...body, ...own.columns, ...(sizes && !typed ? { frontSqFt: sizes.frontSqFt, backSqFt: sizes.backSqFt, otherSqFt: sizes.otherSqFt, lawnSqFt: sizes.lawnSqFt } : {}) };
      if (sizes && values.lat == null) Object.assign(values, { lat: sizes.lat, lng: sizes.lng });
      // A code typed while adding it is a code set by hand.
      // No type picked: a business's or an HOA's property starts as theirs (Commercial, HOA), anyone else's Residential.
      const propertyType = values.propertyType ?? propertyTypeForKind(payer?.kind);
      const [p] = await tx.insert(properties).values({ ...values, propertyType, mapCodeManual: !!values.mapCode, custom: own.custom, lawnSqFt: lawnTotal(values), tagIds, companyId, createdById: sub }).returning();
      await recordTagChanges(tx, { companyId, before: [], after: tagIds, propertyId: p.id, source: "hand", byId: sub });
      if (billToCustomerId) {
        await customerInCompany(tx, companyId, billToCustomerId);
        await assignCustomer(tx, { companyId, propertyId: p.id, customerId: billToCustomerId, role: "bill_to", startDate: today });
      }
      for (const rid of new Set(residentIds)) {
        await customerInCompany(tx, companyId, rid);
        await assignCustomer(tx, { companyId, propertyId: p.id, customerId: rid, role: "resident", startDate: today });
      }
      return p;
    });
    // Its pin (the address found on the map) and, from the pin, its map code.
    await placeProperty(companyId, made.id);
    return propertyInCompany(db, companyId, made.id);
  });

  /**
   * Properties already at a street address, with who is on each: the forms that add a property show these first
   * (the same address typed twice is two places to schedule and bill). Nothing is changed, and nothing is refused.
   */
  app.get<{ Querystring: { street?: string; zip?: string; except?: string } }>("/matches", async (req) => {
    const { street, zip, except } = req.query;
    return { rows: await propertyMatches(req.user.companyId, { street, zip, except: asId(except) }) };
  });

  app.get<{ Params: { id: string } }>("/:id", async (req) => {
    const { companyId } = req.user;
    const p = await propertyInCompany(db, companyId, req.params.id);
    const people = await db
      .select({
        assignmentId: propertyAssignments.id, role: propertyAssignments.role, startDate: propertyAssignments.startDate, endDate: propertyAssignments.endDate,
        customerId: customers.id, kind: customers.kind, firstName: customers.firstName, lastName: customers.lastName, companyName: customers.companyName,
        email: customers.email, billingEmail: customers.billingEmail, phone: customers.phone, altPhone: customers.altPhone, status: customers.status, number: customers.number, preferredPayment: customers.preferredPayment,
        // What the property uses while its own is blank: shown in Property Info beside the blank field.
        taxExempt: customers.taxExempt, taxRate: customers.taxRate, notifyBefore: customers.notifyBefore,
        // Their agreement to texts about the service (a switch beside them under People), and a STOP.
        textServiceAt: customers.textServiceAt, textOptOutAt: customers.textOptOutAt,
        // An address on one of their contacts: the envelope writes to any address on the file.
        contactEmail: sql<string | null>`(select k.email from customer_contacts k where k.customer_id = ${customers.id} and k.email is not null and k.email <> '' order by k.sort_order limit 1)`,
      })
      .from(propertyAssignments)
      .innerJoin(customers, eq(customers.id, propertyAssignments.customerId))
      .where(eq(propertyAssignments.propertyId, p.id))
      .orderBy(sql`${propertyAssignments.endDate} is not null`, asc(propertyAssignments.role), desc(propertyAssignments.startDate));
    const [measurement] = p.measurementId
      ? await db.select({ id: measurements.id, name: measurements.name, netSqFt: measurements.netSqFt, updatedAt: measurements.updatedAt }).from(measurements).where(eq(measurements.id, p.measurementId))
      : [];
    const history = await db.select().from(cancellations).where(and(eq(cancellations.propertyId, p.id), isNull(cancellations.propertyPackageId))).orderBy(desc(cancellations.createdAt));
    // Tenants and other contacts who aren't customers: the current ones first, then those who've moved out.
    const contacts = await db.select().from(propertyContacts).where(eq(propertyContacts.propertyId, p.id))
      .orderBy(sql`${propertyContacts.endDate} is not null`, asc(propertyContacts.sortOrder), asc(propertyContacts.createdAt));
    // "Needs card on file": the requirement is on, nobody turned it off for them, and nothing on file covers this property.
    const billTo = people.find((a) => a.role === "bill_to" && !a.endDate);
    let needsCard: string | null = null;
    if (billTo && p.status !== "cancelled" && !p.cardExemptAt && (await billingSettings(companyId)).requireCardOnFile) {
      const [c] = await db.select({ exempt: customers.cardExemptAt }).from(customers).where(eq(customers.id, billTo.customerId));
      const why = c?.exempt ? null : (await cardOnFileCheck(companyId, [{ customerId: billTo.customerId, propertyId: p.id }]))(billTo.customerId, p.id);
      needsCard = why ? NO_CARD_REASONS[why] : null;
    }
    // The automations turned off for this property: named in the warning before its bill-to is changed (they come back on).
    const automationsOff = p.automationOffIds.length
      ? await db.select({ id: automations.id, name: automations.name }).from(automations).where(and(eq(automations.companyId, companyId), inArray(automations.id, p.automationOffIds))).orderBy(asc(automations.name))
      : [];
    return {
      ...p,
      needsCard,
      automationsOff,
      contacts,
      assignments: people.map((a) => ({ ...a, name: customerName(a) })),
      measurement: measurement ?? null,
      cancellations: history,
    };
  });

  app.put<{ Params: { id: string } }>("/:id", async (req) => {
    const body = parse(propertySchema, req.body);
    const { companyId, sub } = req.user;
    let moved = false;
    const saved = await db.transaction(async (tx) => {
      const p = await propertyInCompany(tx, companyId, req.params.id);
      moved = formatAddress(p).toLowerCase() !== formatAddress({ street: body.street, city: body.city, state: body.state, zip: body.zip }).toLowerCase();
      const tagIds = await checkTags(tx, companyId, body.tagIds, p.tagIds);
      if (body.measurementId && body.measurementId !== p.measurementId) await measurementSizes(tx, companyId, body.measurementId);
      const mapCodeManual = body.mapCode !== (p.mapCode ?? undefined) ? !!body.mapCode : p.mapCodeManual;
      const sentCustom = (req.body as { custom?: unknown })?.custom;
      const cleaned = await updatedCustom(companyId, "property", sentCustom, p.custom);
      // Crewdesk's own fields sent as custom values (the property box's Edit) land in the property's columns.
      const own = cleaned ? await ownColumns(companyId, sentCustom, cleaned) : null;
      // The property as the form's own boxes leave it: a total left blank is front + back + other (an "other" the form didn't mention is kept).
      const kept = <K extends "frontSqFt" | "backSqFt" | "otherSqFt">(k: K) => (body[k] !== undefined ? body[k] ?? null : p[k]);
      const state = {
        mapCode: body.mapCode ?? null, mapCodeManual, frontSqFt: kept("frontSqFt"), backSqFt: kept("backSqFt"), otherSqFt: kept("otherSqFt"),
        lawnSqFt: lawnTotal({ otherSqFt: p.otherSqFt, ...body }),
      };
      // A text field sent blank is cleared (the schema reads "" as not sent, which would keep the old words).
      const raw = (req.body ?? {}) as Record<string, unknown>;
      const cleared = Object.fromEntries(CLEARABLE.filter((k) => k in raw && (raw[k] == null || (typeof raw[k] === "string" && !(raw[k] as string).trim()))).map((k) => [k, null]));
      const [u] = await tx.update(properties).set({
        ...body, ...cleared, ...(own ? { custom: own.custom } : {}), mapCode: state.mapCode, mapCodeManual, lawnSqFt: state.lawnSqFt, tagIds, updatedAt: new Date(),
        ...(own ? propertyColumnChanges(state, own.columns) : {}),
      }).where(eq(properties.id, p.id)).returning();
      await recordTagChanges(tx, { companyId, before: p.tagIds, after: tagIds, propertyId: p.id, source: "hand", byId: sub });
      return u;
    });
    // A new address is looked up for a new pin; either way the map code follows the pin (unless it's set by hand).
    await placeProperty(companyId, saved.id, { moved });
    return propertyInCompany(db, companyId, saved.id);
  });

  /**
   * One change to a property made where it sits in Property Info, saved by itself: its address (one change, so a new
   * address is looked up for its pin once, when it is whole), its label, type or tax rate, or one tag put on or
   * taken off. Its other details are custom fields, saved one value at a time. Made on the property as it is now
   * (locked while it is made): nothing else on it is saved again. `was`: what the changed boxes held (Undo).
   */
  app.put<{ Params: { id: string } }>("/:id/quick", async (req) => {
    const body = parse(propertyQuickSchema, req.body);
    const { companyId, sub } = req.user;
    const was: Record<string, unknown> = {};
    let moved = false;
    await db.transaction(async (tx) => {
      const [p] = await tx.select().from(properties).where(and(eq(properties.id, req.params.id), eq(properties.companyId, companyId))).for("update");
      if (!p) throw new HttpError(404, "Property not found");
      if (body.tag) {
        const next = body.tag.on ? [...p.tagIds, body.tag.id] : p.tagIds.filter((t) => t !== body.tag!.id);
        const tagIds = await checkTags(tx, companyId, next, p.tagIds);
        await tx.update(properties).set({ tagIds, updatedAt: new Date() }).where(eq(properties.id, p.id));
        await recordTagChanges(tx, { companyId, before: p.tagIds, after: tagIds, propertyId: p.id, source: "hand", byId: sub });
      }
      if (body.change) {
        // Only the boxes named in what was sent: one sent blank is cleared (the rules read "" as not sent).
        const sent = ((req.body as { change?: Record<string, unknown> }).change ?? {});
        const parsed = body.change as Record<string, unknown>;
        const patch: Record<string, unknown> = {};
        for (const k of PROPERTY_CHANGE_KEYS) {
          if (!(k in sent)) continue;
          patch[k] = parsed[k] ?? (k === "state" ? "OK" : null);
          was[k] = (p as Record<string, unknown>)[k] ?? (k === "taxRate" ? null : "");
        }
        if ("street" in patch && !patch.street) throw new HttpError(400, "Enter the street address");
        moved = formatAddress(p).toLowerCase() !== formatAddress({ ...p, ...patch } as typeof p).toLowerCase();
        await tx.update(properties).set({ ...patch, updatedAt: new Date() }).where(eq(properties.id, p.id));
      }
    });
    // A new address is looked up for a new pin, and the map code follows the pin (unless it's set by hand).
    if (moved) await placeProperty(companyId, req.params.id, { moved });
    return { property: await propertyInCompany(db, companyId, req.params.id), was };
  });

  /** Map Code back to automatic: the code typed by hand gives way to the outline the pin is in. */
  app.post<{ Params: { id: string } }>("/:id/map-code/auto", async (req) => {
    const { companyId } = req.user;
    const p = await propertyInCompany(db, companyId, req.params.id);
    await db.update(properties).set({ mapCodeManual: false, updatedAt: new Date() }).where(eq(properties.id, p.id));
    return { mapCode: await assignMapCode(companyId, p.id), mapCodeManual: false };
  });

  /**
   * The pin: where the property is on the map, put there by hand (dragged onto the house or the
   * driveway). Routes, drive times and the weather use this spot.
   */
  app.put<{ Params: { id: string } }>("/:id/pin", async (req) => {
    const at = parse(z.object({ lat: z.number().min(-90).max(90), lng: z.number().min(-180).max(180) }), req.body);
    const p = await propertyInCompany(db, req.user.companyId, req.params.id);
    const round = (n: number) => Math.round(n * 1e6) / 1e6;
    const [u] = await db.update(properties).set({ lat: round(at.lat), lng: round(at.lng), pinLookupAt: null, updatedAt: new Date() }).where(eq(properties.id, p.id)).returning({ lat: properties.lat, lng: properties.lng });
    // A moved pin may be in another map code now.
    return { ...u, mapCode: await assignMapCode(req.user.companyId, p.id) };
  });
  /** Where the map services find the property's address, to start the pin from. Nothing is saved. */
  app.post<{ Params: { id: string } }>("/:id/pin/find", async (req) => {
    const p = await propertyInCompany(db, req.user.companyId, req.params.id);
    const at = await locateAddress(formatAddress(p)).catch(() => null);
    if (!at) throw new HttpError(404, "That address couldn't be found on the map. Zoom in and click where the property is instead");
    return { lat: at.lat, lng: at.lng };
  });

  /**
   * Where to treat here, the property's master: every service priced from the whole lawn is done on this part at
   * every package and work order, unless the customer's package, the package or the service says otherwise.
   * Work orders already made keep what they were made with; the next ones follow.
   */
  app.put<{ Params: { id: string } }>("/:id/lawn-area", async (req) => {
    const { lawnArea } = parse(z.object({ lawnArea: z.enum(PROPERTY_TREAT) }), req.body);
    const p = await propertyInCompany(db, req.user.companyId, req.params.id);
    if ((lawnArea === "front" || lawnArea === "back") && (lawnArea === "front" ? p.frontSqFt : p.backSqFt) == null) {
      throw new HttpError(400, `This property has no ${lawnArea === "front" ? "Front" : "Back"} Lawn ft yet. Fill it in (or measure it) first, so the work is priced and sized for that yard.`);
    }
    const workOrders = await db.transaction(async (tx) => {
      await tx.update(properties).set({ lawnArea: lawnArea === "whole" ? null : lawnArea, updatedAt: new Date() }).where(eq(properties.id, p.id));
      // The work orders still to come here that inherited their area follow; lines set by hand and work already started don't.
      return retreatUpcomingWork(tx, req.user.companyId, { propertyId: p.id });
    });
    return { lawnArea, workOrders };
  });

  /** How the customer hears about a chemical application here: email, text, printed or none. */
  app.put<{ Params: { id: string } }>("/:id/chemical-notice", async (req) => {
    const { chemicalNotice } = parse(z.object({ chemicalNotice: z.enum(NOTICE_CHANNELS) }), req.body);
    const [row] = await db.update(properties).set({ chemicalNotice, updatedAt: new Date() })
      .where(and(eq(properties.id, req.params.id), eq(properties.companyId, req.user.companyId))).returning({ id: properties.id });
    if (!row) throw new HttpError(404, "Property not found");
    return { chemicalNotice };
  });

  /**
   * The property's image: links a saved Property Measure and takes its sizes (front, back, other and
   * total), replacing what was there. They can be changed by hand afterwards; the image stays linked.
   */
  app.post<{ Params: { id: string } }>("/:id/measurement", async (req) => {
    const { measurementId } = parse(z.object({ measurementId: z.string().uuid() }), req.body);
    const { companyId } = req.user;
    return db.transaction(async (tx) => {
      const p = await propertyInCompany(tx, companyId, req.params.id);
      const s = await measurementSizes(tx, companyId, measurementId);
      const [u] = await tx.update(properties).set({
        measurementId, frontSqFt: s.frontSqFt, backSqFt: s.backSqFt, otherSqFt: s.otherSqFt, lawnSqFt: s.lawnSqFt,
        lat: p.lat ?? s.lat, lng: p.lng ?? s.lng, updatedAt: new Date(),
      }).where(eq(properties.id, p.id)).returning();
      // The drawing can give a property its first pin, and with it a map code.
      await assignMapCode(companyId, p.id, tx);
      return propertyInCompany(tx, companyId, u.id);
    });
  });
  /** Takes the image off the property; the sizes stay as they are. */
  app.delete<{ Params: { id: string } }>("/:id/measurement", async (req) => {
    const p = await propertyInCompany(db, req.user.companyId, req.params.id);
    await db.update(properties).set({ measurementId: null, updatedAt: new Date() }).where(eq(properties.id, p.id));
    return { ok: true };
  });

  // ---- Contacts who aren't customers (tenants and the like).

  const contactOn = async (companyId: string, propertyId: string, contactId: string) => {
    const [c] = await db.select().from(propertyContacts).where(and(eq(propertyContacts.id, contactId), eq(propertyContacts.propertyId, propertyId), eq(propertyContacts.companyId, companyId)));
    if (!c) throw new HttpError(404, "Contact not found");
    return c;
  };
  /** Adds a tenant or other contact to the property. They are not a customer: no account, no invoices. */
  app.post<{ Params: { id: string } }>("/:id/contacts", async (req) => {
    const body = parse(propertyContactSchema, req.body);
    const { companyId, sub } = req.user;
    const p = await propertyInCompany(db, companyId, req.params.id);
    const [{ n }] = await db.select({ n: sql<number>`count(*)::int` }).from(propertyContacts).where(eq(propertyContacts.propertyId, p.id));
    if (n >= 50) throw new HttpError(400, "Up to 50 contacts on a property. Delete ones no longer needed first.");
    const [row] = await db.insert(propertyContacts).values({ companyId, propertyId: p.id, ...contactColumns(body), sortOrder: n, createdById: sub }).returning();
    return row;
  });
  app.put<{ Params: { id: string; contactId: string } }>("/:id/contacts/:contactId", async (req) => {
    const body = parse(propertyContactSchema, req.body);
    const c = await contactOn(req.user.companyId, req.params.id, req.params.contactId);
    if (c.startDate && c.endDate && body.startDate && body.startDate > c.endDate) throw new HttpError(400, "They can't move in after they moved out");
    const cols = contactColumns(body);
    const newNumber = (toE164(cols.cellPhone) ?? "") !== (toE164(c.cellPhone) ?? "");
    // A different cell phone hasn't replied STOP, and hasn't agreed to texts either (that was the old number).
    if (newNumber) await propertyContactNumberChanged(db, req.user.companyId, c, { source: "office", employeeId: req.user.sub });
    const [row] = await db.update(propertyContacts).set({ ...cols, ...(newNumber ? { textOptOutAt: null, textServiceAt: null } : {}) }).where(eq(propertyContacts.id, c.id)).returning();
    return row;
  });
  /** The office records that a property's contact agreed to texts about the service (they said so), or takes it back. */
  app.put<{ Params: { id: string; contactId: string } }>("/:id/contacts/:contactId/texts", async (req) => {
    const { on } = parse(z.object({ on: z.boolean() }), req.body);
    const c = await contactOn(req.user.companyId, req.params.id, req.params.contactId);
    return setContactTextService(req.user.companyId, { kind: "property", id: c.id, parentId: c.propertyId }, on, { source: "office", employeeId: req.user.sub });
  });
  /** Moved out: they stay on the property's history. `back: true` puts them on it again. */
  app.post<{ Params: { id: string; contactId: string } }>("/:id/contacts/:contactId/end", async (req) => {
    const body = parse(endAssignmentSchema.extend({ back: z.boolean().optional() }), req.body ?? {});
    const c = await contactOn(req.user.companyId, req.params.id, req.params.contactId);
    const endDate = body.back ? null : body.endDate ?? (await companyToday(req.user.companyId));
    if (endDate && c.startDate && endDate < c.startDate) throw new HttpError(400, "They can't move out before they moved in");
    const [row] = await db.update(propertyContacts).set({ endDate }).where(eq(propertyContacts.id, c.id)).returning();
    return row;
  });
  /** Removes a contact added by mistake (use Moved out to keep them as history). */
  app.delete<{ Params: { id: string; contactId: string } }>("/:id/contacts/:contactId", async (req) => {
    const c = await contactOn(req.user.companyId, req.params.id, req.params.contactId);
    const [at] = await db.select({ street: properties.street }).from(properties).where(eq(properties.id, c.propertyId));
    await binOne({ companyId: req.user.companyId, byId: req.user.sub }, "contact", "property_contacts", c.id, `Contact at ${at?.street ?? "a property"}: ${c.name}`, c.relation);
    return { ok: true };
  });

  /** Puts a customer on the property as bill-to (replacing the current one) or as a resident. */
  app.post<{ Params: { id: string } }>("/:id/assign", async (req) => {
    const body = parse(assignmentSchema, req.body);
    const { companyId } = req.user;
    const startDate = body.startDate ?? (await companyToday(companyId));
    return db.transaction(async (tx) => {
      const p = await propertyInCompany(tx, companyId, req.params.id);
      await customerInCompany(tx, companyId, body.customerId);
      const row = await assignCustomer(tx, { companyId, propertyId: p.id, customerId: body.customerId, role: body.role, startDate });
      // A new bill-to: what the property kept of its own for billing was the old one's, and is cleared (said back so the office knows).
      const [now] = await tx.select({ billingEmail: properties.billingEmail, paymentMethodId: properties.paymentMethodId, preferredPayment: properties.preferredPayment, cardExemptAt: properties.cardExemptAt, automationOffIds: properties.automationOffIds }).from(properties).where(eq(properties.id, p.id));
      // The automations that were off for the property and are on again for the new bill-to, by name.
      const backOn = p.automationOffIds.filter((id) => !now.automationOffIds.includes(id));
      const names = backOn.length ? (await tx.select({ name: automations.name }).from(automations).where(and(eq(automations.companyId, companyId), inArray(automations.id, backOn))).orderBy(asc(automations.name))).map((a) => a.name) : [];
      return { ...row, cleared: { billingEmail: p.billingEmail && !now.billingEmail ? p.billingEmail : null, card: !!p.paymentMethodId && !now.paymentMethodId, preferredPayment: !!p.preferredPayment && !now.preferredPayment, cardExempt: !!p.cardExemptAt && !now.cardExemptAt, automations: names } };
    });
  });

  /** What moving the property to another customer would do: nothing is changed. */
  app.get<{ Params: { id: string }; Querystring: { customerId: string; mode: string } }>("/:id/move-preview", { preHandler: requireRole("admin", AREA) }, async (req) => {
    const q = parse(propertyMoveSchema, req.query);
    return movePreview(req.user.companyId, req.params.id, q.customerId, q.mode);
  });
  /** Moves the property to another customer (see lib/propertyMove). Admins. */
  app.post<{ Params: { id: string } }>("/:id/move", { preHandler: requireRole("admin", AREA) }, async (req) => {
    const b = parse(propertyMoveSchema, req.body);
    const r = await moveProperty(req.user.companyId, req.params.id, b.customerId, b.mode, req.user.sub);
    await refreshRoutes(req.user.companyId, []).catch(() => undefined);
    return r;
  });
  /** Removes an ended time on the property that was added by mistake (a same-day "lives here" slip). Admins; current ones can't be removed, only ended or moved. */
  app.delete<{ Params: { id: string; assignmentId: string } }>("/:id/assignments/:assignmentId", { preHandler: requireRole("admin", AREA) }, async (req) => {
    const { companyId } = req.user;
    const p = await propertyInCompany(db, companyId, req.params.id);
    const [a] = await db.select().from(propertyAssignments).where(and(eq(propertyAssignments.id, req.params.assignmentId), eq(propertyAssignments.propertyId, p.id)));
    if (!a) throw new HttpError(404, "Assignment not found");
    if (!a.endDate) throw new HttpError(400, "That's current: end it (Moved out) or move the property instead");
    await db.delete(propertyAssignments).where(eq(propertyAssignments.id, a.id));
    return { ok: true };
  });

  /** Ends someone's time on the property (e.g. a tenant moved out); the record stays as history. */
  app.post<{ Params: { id: string; assignmentId: string } }>("/:id/assignments/:assignmentId/end", async (req) => {
    const body = parse(endAssignmentSchema, req.body);
    const { companyId } = req.user;
    const endDate = body.endDate ?? (await companyToday(companyId));
    const p = await propertyInCompany(db, companyId, req.params.id);
    const [a] = await db.select().from(propertyAssignments).where(and(eq(propertyAssignments.id, req.params.assignmentId), eq(propertyAssignments.propertyId, p.id)));
    if (!a) throw new HttpError(404, "Assignment not found");
    if (a.endDate) throw new HttpError(400, "That has already ended");
    if (endDate < a.startDate) throw new HttpError(400, "The end date is before it started");
    const [u] = await db.update(propertyAssignments).set({ endDate }).where(eq(propertyAssignments.id, a.id)).returning();
    return u;
  });

  app.post<{ Params: { id: string } }>("/:id/cancel", async (req) => {
    const body = parse(cancelSchema, req.body);
    const { companyId, sub } = req.user;
    const effectiveDate = body.effectiveDate ?? (await companyToday(companyId));
    const r = await db.transaction(async (tx) => {
      const p = await propertyInCompany(tx, companyId, req.params.id);
      if (p.status === "cancelled") throw new HttpError(400, "That property is already inactive");
      const reason = await cancelReasonFor(tx, companyId, body);
      return cancelProperty(tx, { companyId, byId: sub, propertyId: p.id, reason, effectiveDate, comment: body.comment ?? null });
    });
    await refreshRoutes(companyId, r.routeIds).catch((err) => req.log.error({ err }, "routes after cancelling"));
    return { ok: true, effects: r.effects };
  });

  /** What making it inactive would end (shown before it's confirmed): nothing is changed. */
  app.get<{ Params: { id: string }; Querystring: { effectiveDate?: string } }>("/:id/cancel-preview", async (req) => {
    const { companyId } = req.user;
    const p = await propertyInCompany(db, companyId, req.params.id);
    const effectiveDate = /^\d{4}-\d{2}-\d{2}$/.test(req.query.effectiveDate ?? "") ? req.query.effectiveDate! : await companyToday(companyId);
    return { effectiveDate, effects: await cancelPreview(db, { companyId, customerId: null, propertyIds: [p.id], effectiveDate }) };
  });

  app.post<{ Params: { id: string } }>("/:id/reactivate", async (req) => {
    const { companyId, sub } = req.user;
    return db.transaction(async (tx) => {
      const p = await propertyInCompany(tx, companyId, req.params.id);
      if (p.status !== "cancelled") throw new HttpError(400, "That property isn't inactive");
      await tx.update(properties).set({ status: "active", updatedAt: new Date() }).where(eq(properties.id, p.id));
      // Back as a Lead while its bill-to is still a lead and nothing is booked there.
      await leadIfBillToIsLead(tx, p.id);
      await tx.update(cancellations).set({ reactivatedAt: new Date(), reactivatedById: sub }).where(and(eq(cancellations.propertyId, p.id), isNull(cancellations.propertyPackageId), isNull(cancellations.reactivatedAt)));
      return { ok: true };
    });
  });

  /**
   * Active (being serviced) or Lead (not serviced yet), set by hand: say an existing customer asks about a second
   * address. Inactive is Make inactive's job, with its reason; a Lead with work booked there can't be one.
   */
  app.post<{ Params: { id: string } }>("/:id/status", async (req) => {
    const { status } = parse(z.object({ status: z.enum(["active", "lead"]) }), req.body);
    const p = await propertyInCompany(db, req.user.companyId, req.params.id);
    if (p.status === "cancelled") throw new HttpError(400, "That property is inactive; reactivate it first");
    if (status === "lead") {
      const [open] = await db.select({ n: sql<number>`count(*)::int` }).from(visits).where(and(eq(visits.propertyId, p.id), inArray(visits.status, ["open", "on_site", "held"])));
      if (open.n > 0) throw new HttpError(400, `It has ${open.n === 1 ? "a work order" : `${open.n} work orders`} booked, so it's being serviced. Cancel ${open.n === 1 ? "it" : "them"} first to make it a lead`);
    }
    if (p.status !== status) await db.update(properties).set({ status, updatedAt: new Date() }).where(eq(properties.id, p.id));
    return { ok: true, status };
  });

  /** What was cancelled at this property (whoever it was for) and hasn't come back, each with its old price and today's. */
  app.get<{ Params: { id: string } }>("/:id/bring-back", async (req) => {
    const p = await propertyInCompany(db, req.user.companyId, req.params.id);
    return { items: await bringBackList(db, { companyId: req.user.companyId, propertyId: p.id }) };
  });

  /** Brings back what's ticked. The property is made active if it wasn't. */
  app.post<{ Params: { id: string } }>("/:id/bring-back", async (req) => {
    const { companyId, sub } = req.user;
    const body = parse(bringBackSchema, req.body);
    const p = await propertyInCompany(db, companyId, req.params.id);
    const result = await db.transaction((tx) => bringBack(tx, { companyId, propertyId: p.id }, body, sub));
    return { ...result, message: bringBackResultText(result) };
  });

  /** Admins: delete a property nobody was ever assigned to (or a sample); anything else is cancelled instead. */
  app.delete<{ Params: { id: string } }>("/:id", { preHandler: requireRole("admin", AREA) }, async (req) => {
    const { companyId } = req.user;
    const p = await propertyInCompany(db, companyId, req.params.id);
    const [{ n }] = await db.select({ n: sql<number>`count(*)::int` }).from(propertyAssignments).where(eq(propertyAssignments.propertyId, p.id));
    if (n > 0 && !p.sample) throw new HttpError(409, "This property has customer history; cancel it instead");
    await db.transaction((tx) => binDelete(tx, { companyId, byId: req.user.sub, kind: "property", label: `Property: ${[p.street, p.city].filter(Boolean).join(", ")}`, detail: p.sample ? "A sample property" : null }, "properties", [p.id]));
    return { ok: true };
  });

  /* ── The owner deleting a property that has history: a duplicate, or one entered by mistake. ── */

  /** What would go with it, what stays, and what stops it. */
  app.get<{ Params: { id: string } }>("/:id/deletion", { preHandler: requireOwner }, async (req) => (await propertyDeletion(req.user.companyId, req.params.id)).preview);

  /** Deletes it and what goes with it, to the recycle bin as one item. Not while there is money on record. */
  app.post<{ Params: { id: string } }>("/:id/delete", { preHandler: requireDeleting }, async (req) => deletePropertyToBin(req.user.companyId, req.params.id, req.user.sub));

  /** Quick list of customers matching a name, for the "assign a customer" picker. */
  app.get<{ Querystring: { q?: string } }>("/customer-search", async (req) => {
    const q = (req.query.q ?? "").trim().slice(0, 100);
    if (!q) return [];
    const like = `%${q}%`;
    const rows = await db.select({ id: customers.id, number: customers.number, kind: customers.kind, firstName: customers.firstName, lastName: customers.lastName, companyName: customers.companyName, status: customers.status, email: customers.email })
      .from(customers)
      .where(and(eq(customers.companyId, req.user.companyId), inArray(customers.status, ["active", "lead"]), or(
        ilike(customers.firstName, like), ilike(customers.lastName, like), ilike(customers.companyName, like), ilike(customers.email, like),
        sql`(coalesce(${customers.firstName}, '') || ' ' || coalesce(${customers.lastName}, '')) ilike ${like}`,
      )))
      .orderBy(asc(customers.lastName))
      .limit(20);
    return rows.map((r) => ({ ...r, name: customerName(r) }));
  });
};

const billToJoinFor = (propertyId: string) => and(eq(propertyAssignments.propertyId, propertyId), eq(propertyAssignments.role, "bill_to"), isNull(propertyAssignments.endDate));

export default routes;
