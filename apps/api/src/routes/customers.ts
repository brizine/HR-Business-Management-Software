import type { FastifyPluginAsync } from "fastify";
import { and, arrayContains, arrayOverlaps, asc, desc, eq, ilike, inArray, isNull, not, or, sql, type SQL } from "drizzle-orm";
import { z } from "zod";
import { CONTACT_METHODS, DELIVERY_METHODS, contactNeeds, customerQuickSchema, deliveryNeeds, propertyTypeForKind, defaultDelivery, toE164, BULK_MAX, NO_CANCEL_EFFECTS, bringBackResultText, bringBackSchema, NO_CARD_REASONS, addCancelEffects, cancelSchema, customerName, customerSchema, customerIdsSchema, customerMatchSchema, customerUpdateSchema, lawnTotal, parseCustomerFilters, splitPropertyValues, type CustomerFilter, type CustomerSelection, CUSTOMER_CHANGE_KEYS, customerChangeIssue, customerContactSchema } from "@crewdesk/shared";
import { placeProperty } from "../lib/mapCodes";
import { db } from "../db";
import { fieldsFor, newRecordCustom, updatedCustom } from "../lib/customFields";
import { filterSql, listColumns, sortSql } from "../lib/customerList";
import { cancellationReasons, cancellations, customerContacts, customerCredits, customers, invoices, prepayments, properties, propertyAssignments, visits } from "../db/schema";
import { billedProperties, cancelCustomer, cancelPreview, cancelReasonFor, customerReactivated } from "../lib/cancelling";
import { refreshRoutes } from "../lib/dispatch";
import { bringBack, bringBackList } from "../lib/bringBack";
import { authenticate, requireOwner, requireRole, requireDeleting } from "../lib/auth";
import { BinEntry } from "../lib/recycleBin";
import { customerDeletion, deleteCustomerToBin } from "../lib/deletion";
import { billingSettings } from "../lib/invoices";
import { cardOnFileCheck } from "../lib/paymentMethods";
import { HttpError, parse } from "../lib/errors";
import { companyToday } from "../lib/payRates";
import { assignCustomer, checkTags, customerInCompany, nextCustomerNumber, propertiesFollowCustomer, recordTagChanges, type Tx } from "../lib/crm";
import { asId, customerMatches, type CustomerLookup } from "../lib/duplicates";
import { offersFollowNumber } from "../lib/texting";
import { saveCustomerContacts, saveCustomerContact } from "../lib/contactTexting";
import { offersForNewCustomer, recordConsent } from "../lib/consents";
import { queueBillingSync, syncCustomer } from "../lib/billingSync";
import { binBy, binOne } from "../lib/binItems";

const AREA = "customers" as const;

/** Comma-separated ids from a query string, keeping only things shaped like uuids. */
export function idList(v: unknown): string[] {
  if (typeof v !== "string" || !v) return [];
  return v.split(",").map((s) => s.trim()).filter((s) => /^[0-9a-f-]{36}$/i.test(s)).slice(0, 50);
}

type ListQuery = { q?: string; status?: string; tags?: string; anyTags?: string; notTags?: string; limit?: string; offset?: string; filters?: string; sort?: string; dir?: string; export?: string };

/**
 * The list's search, old tag params and filter rules as SQL (everything but the status tab), and
 * the status tab on its own, so the counts can leave it out.
 */
export async function listWhere(companyId: string, query: { q?: string; tags?: string; anyTags?: string; notTags?: string; filters?: string | CustomerFilter[]; status?: string }) {
  const today = await companyToday(companyId);
  const cols = listColumns(today, `${today.slice(0, 4)}-01-01`);
  const where: SQL[] = [eq(customers.companyId, companyId)];
  const q = (query.q ?? "").trim().slice(0, 100);
  if (q) {
    const like = `%${q}%`;
    const digits = q.replace(/\D/g, "");
    const match = [
      ilike(customers.firstName, like), ilike(customers.lastName, like), ilike(customers.companyName, like), ilike(customers.email, like),
      sql`(coalesce(${customers.firstName}, '') || ' ' || coalesce(${customers.lastName}, '')) ilike ${like}`,
      sql`exists (select 1 from property_assignments pa join properties p on p.id = pa.property_id where pa.customer_id = "customers"."id" and p.street ilike ${like})`,
    ];
    if (digits.length >= 4) match.push(sql`regexp_replace(coalesce(${customers.phone}, ''), '\\D', '', 'g') like ${`%${digits}%`}`);
    if (/^\d+$/.test(q)) match.push(eq(customers.number, Number(q)));
    where.push(or(...match)!);
  }
  // The older tag filters (still used by links from elsewhere).
  const all = idList(query.tags), any = idList(query.anyTags), none = idList(query.notTags);
  if (all.length) where.push(arrayContains(customers.tagIds, all));
  if (any.length) where.push(arrayOverlaps(customers.tagIds, any));
  if (none.length) where.push(not(arrayOverlaps(customers.tagIds, none)));
  // Filter rules.
  const rules = Array.isArray(query.filters) ? query.filters : parseCustomerFilters(query.filters);
  if (rules.length) {
    const custom = rules.some((r) => r.f.startsWith("cf:")) ? await fieldsFor(companyId, "customer") : [];
    for (const r of rules) { const w = filterSql(r, cols, custom); if (w) where.push(w); }
  }
  const status = query.status ?? "current";
  const statusWhere = status === "current" ? inArray(customers.status, ["active", "lead"])
    : ["active", "lead", "cancelled"].includes(status) ? eq(customers.status, status) : undefined;
  return { where, statusWhere, cols };
}

/** Which customers a request is for: { ids } (the ticked ones) or { match } (everyone the list matches). */
export function parseSelection(raw: Record<string, unknown>): CustomerSelection {
  return raw.match ? { match: parse(customerMatchSchema, raw.match) } : parse(customerIdsSchema, { ids: raw.ids });
}

/** The customers a bulk action is for: the ticked ones, or all that match the list (up to BULK_MAX), in name order. */
export async function selectedIds(companyId: string, sel: CustomerSelection): Promise<string[]> {
  if ("ids" in sel) return sel.ids;
  const { where, statusWhere, cols } = await listWhere(companyId, sel.match);
  const rows = await db.select({ id: customers.id }).from(customers).where(and(...where, ...(statusWhere ? [statusWhere] : [])))
    .orderBy(sortSql("name", cols)!, asc(customers.number)).limit(BULK_MAX + 1);
  if (rows.length > BULK_MAX) throw new HttpError(400, `That's more than ${BULK_MAX.toLocaleString()} customers; narrow the list first`);
  return rows.map((r) => r.id);
}

/**
 * Customers: the people and companies ProSpray bills. Managers (in Customers & billing) see and
 * edit them; admins delete ones with no history.
 */
const routes: FastifyPluginAsync = async (app) => {
  app.addHook("preHandler", authenticate);
  app.addHook("preHandler", requireRole("manager", AREA));

  /**
   * The list (like Homeworks' Customers page): a status tab, a quick search, any number of filter
   * rules (all must match), a sort, a page; with counts by status for the tabs and the worked-out
   * columns (balance, credit, prepaid, billed this year, last and next service). export=1 returns up
   * to 5,000 rows at once for the spreadsheet export.
   */
  app.get<{ Querystring: ListQuery }>("/", async (req) => {
    const { companyId } = req.user;
    const { where, statusWhere, cols } = await listWhere(companyId, req.query);
    // Counts by status for the tabs (everything but the status itself).
    const counts = await db.select({ status: customers.status, n: sql<number>`count(*)::int` }).from(customers).where(and(...where)).groupBy(customers.status);
    const count = (s: string) => counts.find((c) => c.status === s)?.n ?? 0;
    if (statusWhere) where.push(statusWhere);
    const max = req.query.export === "1" ? 5000 : 250;
    const limit = Math.min(Math.max(Number(req.query.limit) || 100, 1), max);
    const offset = Math.max(Number(req.query.offset) || 0, 0);
    const by = sortSql(req.query.sort ?? "name", cols) ?? sortSql("name", cols)!;
    const dir = req.query.dir === "desc" ? sql`desc nulls last` : sql`asc nulls last`;
    const rows = await db
      .select({
        id: customers.id, number: customers.number, kind: customers.kind, firstName: customers.firstName, lastName: customers.lastName,
        companyName: customers.companyName, email: customers.email, phone: customers.phone, altPhone: customers.altPhone, status: customers.status,
        tagIds: customers.tagIds, delivery: customers.delivery, preferredContact: customers.preferredContact, sample: customers.sample, source: customers.source, poRequired: customers.poRequired,
        taxExempt: customers.taxExempt, emailOptOutAt: customers.emailOptOutAt, autopay: customers.autopay, onFile: cols.onFile, openEstimates: cols.openEstimates, notes: sql<string | null>`left(${customers.notes}, 200)`, createdAt: customers.createdAt, custom: customers.custom,
        billingStreet: customers.billingStreet, billingCity: customers.billingCity, billingState: customers.billingState, billingZip: customers.billingZip,
        billingEmail: customers.billingEmail,
        propertyCount: cols.properties, address: cols.address, city: cols.city, zip: cols.zip, balanceCents: cols.balance, overdueCents: cols.overdue,
        creditCents: cols.credit, prepaidCents: cols.prepaid, revenueCents: cols.revenue, lastService: cols.lastService, nextService: cols.nextService,
        automationsOff: cols.automationsOff,
      })
      .from(customers)
      .where(and(...where))
      .orderBy(sql`${by} ${dir}`, asc(customers.number))
      .limit(limit)
      .offset(offset);
    const [{ total }] = await db.select({ total: sql<number>`count(*)::int` }).from(customers).where(and(...where));
    return {
      total, rows: rows.map((r) => ({ ...r, name: customerName(r) })),
      counts: { active: count("active"), lead: count("lead"), cancelled: count("cancelled"), current: count("active") + count("lead"), all: count("active") + count("lead") + count("cancelled") },
    };
  });

  /**
   * Several customers at once: the ticked rows, or all that match the list. Add or remove tags,
   * mark them active or leads, or cancel them with a reason (like cancelling one at a time:
   * properties they're the current bill-to for are cancelled too). Already-cancelled customers are
   * skipped for status changes and cancelling.
   */
  app.post("/bulk", async (req) => {
    const raw = (req.body ?? {}) as Record<string, unknown>;
    const sel = parseSelection(raw);
    const body = parse(z.object({
      addTagIds: z.array(z.string().uuid()).max(20).default([]),
      removeTagIds: z.array(z.string().uuid()).max(20).default([]),
      status: z.enum(["active", "lead"]).optional(),
      cancel: cancelSchema.optional(),
    }), raw);
    if (!body.addTagIds.length && !body.removeTagIds.length && !body.status && !body.cancel) throw new HttpError(400, "Pick tags to add or remove, a status, or a cancel reason");
    if (body.cancel && (body.status || body.addTagIds.length || body.removeTagIds.length)) throw new HttpError(400, "Cancel on its own, not with other changes");
    const { companyId, sub } = req.user;
    const ids = await selectedIds(companyId, sel);
    if (!ids.length) return { changed: 0, skipped: 0, missing: 0, propertiesCancelled: 0 };
    const effectiveDate = body.cancel ? body.cancel.effectiveDate ?? (await companyToday(companyId)) : null;
    const routeIds: string[] = [];
    const out = await db.transaction(async (tx) => {
      const rows = await tx.select().from(customers).where(and(eq(customers.companyId, companyId), inArray(customers.id, ids)));
      let changed = 0, skipped = 0, propertiesCancelled = 0;
      if (body.cancel) {
        const reason = await cancelReasonFor(tx, companyId, body.cancel);
        let effects = NO_CANCEL_EFFECTS;
        for (const c of rows) {
          if (c.status === "cancelled") { skipped++; continue; }
          const r = await cancelCustomer(tx, { companyId, byId: sub, customerId: c.id, reason, effectiveDate: effectiveDate!, comment: body.cancel.comment ?? null });
          propertiesCancelled += r.properties;
          effects = addCancelEffects(effects, r.effects);
          routeIds.push(...r.routeIds);
          changed++;
        }
        return { changed, skipped, missing: ids.length - rows.length, propertiesCancelled, effects };
      }
      const add = await checkTags(tx, companyId, body.addTagIds);
      for (const c of rows) {
        const tagIds = [...new Set([...c.tagIds.filter((t) => !body.removeTagIds.includes(t)), ...add])];
        // Cancelled customers keep their status (reactivating has its own step).
        const nextStatus = body.status && c.status !== "cancelled" ? body.status : c.status;
        if (body.status && c.status === "cancelled") skipped++;
        const sameTags = tagIds.length === c.tagIds.length && tagIds.every((t) => c.tagIds.includes(t));
        if (sameTags && nextStatus === c.status) continue;
        await tx.update(customers).set({ tagIds, status: nextStatus, updatedAt: new Date() }).where(eq(customers.id, c.id));
        if (c.status === "lead" && nextStatus === "active") await offersForNewCustomer(tx, { companyId, customerId: c.id });
        // Their properties follow: a customer's are Active, a lead's are Leads.
        if (c.status !== nextStatus && (nextStatus === "active" || nextStatus === "lead")) await propertiesFollowCustomer(tx, { customerIds: [c.id], to: nextStatus });
        await recordTagChanges(tx, { companyId, before: c.tagIds, after: tagIds, customerId: c.id, source: "bulk", byId: sub });
        changed++;
      }
      return { changed, skipped, missing: ids.length - rows.length, propertiesCancelled: 0 };
    });
    // Routes that lost a stop are numbered and measured again.
    await refreshRoutes(companyId, [...new Set(routeIds)]).catch((err) => req.log.error({ err }, "routes after cancelling"));
    return out;
  });

  /** A new customer, optionally with their first service address (they become its bill-to). */
  app.post("/", async (req) => {
    const { property, contacts, textOffers, ...body } = parse(customerSchema, req.body);
    const { companyId, sub } = req.user;
    if (textOffers && !toE164(body.phone) && !toE164(body.altPhone)) throw new HttpError(400, "Offers by text need a mobile number");
    // Not said: the company's choice for new customers (Settings → Company Defaults), where they have what it needs.
    if ((req.body as { delivery?: unknown } | null)?.delivery === undefined) body.delivery = defaultDelivery(body, (await billingSettings(companyId)).newCustomerDelivery);
    const today = await companyToday(companyId);
    const raw = req.body as { custom?: unknown; property?: { custom?: unknown } };
    const custom = await newRecordCustom(companyId, "customer", raw?.custom);
    // The property's values: Crewdesk's own fields (Gate Code, the sizes …) go to its columns, the rest are its custom values.
    const propFields = property ? await fieldsFor(companyId, "property") : [];
    const propSent = raw?.property?.custom && typeof raw.property.custom === "object" ? (raw.property.custom as Record<string, unknown>) : null;
    const propOwn = splitPropertyValues(propFields, propSent, property ? await newRecordCustom(companyId, "property", raw?.property?.custom, [{ target: "customer", values: custom }]) : {});
    let firstProperty: string | null = null;
    const created = await db.transaction(async (tx) => {
      const tagIds = await checkTags(tx, companyId, body.tagIds);
      const number = await nextCustomerNumber(tx, companyId);
      const [c] = await tx.insert(customers).values({ ...body, custom, tagIds, companyId, number, createdById: sub, textOffersAt: textOffers ? new Date() : null }).returning();
      if (textOffers) await recordConsent({ companyId, customerId: c.id, kind: "text_offers", granted: true, by: { source: "office", employeeId: sub }, method: "Ticked as the customer was added" }, tx);
      if (contacts.length) await saveCustomerContacts(tx, companyId, c.id, contacts.map(({ id: _id, ...k }) => k), { source: "office", employeeId: sub });
      await recordTagChanges(tx, { companyId, before: [], after: tagIds, customerId: c.id, source: "hand", byId: sub });
      if (property) {
        const { tagIds: propTags, ...typed } = property;
        const p = { ...typed, ...propOwn.columns };
        const ptags = await checkTags(tx, companyId, propTags);
        // Their first property's type: as picked, else from the kind of customer (a business's starts Commercial).
        const [prop] = await tx.insert(properties).values({ ...p, propertyType: p.propertyType ?? propertyTypeForKind(c.kind), mapCodeManual: !!p.mapCode, custom: propOwn.custom, tagIds: ptags, lawnSqFt: lawnTotal(p), companyId, createdById: sub }).returning();
        await recordTagChanges(tx, { companyId, before: [], after: ptags, propertyId: prop.id, source: "hand", byId: sub });
        await assignCustomer(tx, { companyId, propertyId: prop.id, customerId: c.id, role: "bill_to", startDate: today });
        firstProperty = prop.id;
      }
      return c;
    });
    // The property's pin (its address found on the map) and, from the pin, its map code.
    if (firstProperty) await placeProperty(companyId, firstProperty);
    return { ...created, name: customerName(created), propertyId: firstProperty };
  });

  /**
   * Customers who may already be the person being added: the same phone, email, name, company name or service
   * address. The forms that add a customer or a lead show these first; nothing is changed, and nothing is refused.
   */
  app.get<{ Querystring: CustomerLookup }>("/matches", async (req) => {
    const { phone, altPhone, email, billingEmail, first, last, company, street, zip, except } = req.query;
    return { rows: await customerMatches(req.user.companyId, { phone, altPhone, email, billingEmail, first, last, company, street, zip, except: asId(except) }) };
  });

  app.get<{ Params: { id: string } }>("/:id", async (req) => {
    const { companyId } = req.user;
    const c = await customerInCompany(db, companyId, req.params.id);
    const contacts = await db.select().from(customerContacts).where(eq(customerContacts.customerId, c.id)).orderBy(asc(customerContacts.sortOrder));
    const props = await db
      .select({
        assignmentId: propertyAssignments.id, role: propertyAssignments.role, startDate: propertyAssignments.startDate, endDate: propertyAssignments.endDate,
        id: properties.id, name: properties.name, propertyType: properties.propertyType, street: properties.street, city: properties.city, state: properties.state, zip: properties.zip,
        mapCode: properties.mapCode, lawnSqFt: properties.lawnSqFt, frontSqFt: properties.frontSqFt, backSqFt: properties.backSqFt, otherSqFt: properties.otherSqFt, custom: properties.custom, status: properties.status, tagIds: properties.tagIds, taxRate: properties.taxRate, cardExemptAt: properties.cardExemptAt, preferredCrewId: properties.preferredCrewId, lawnArea: properties.lawnArea,
        lastService: sql<string | null>`(select max(v.date)::text from visits v where v.property_id = ${properties.id} and v.status = 'completed')`,
        nextService: sql<string | null>`(select min(v.date)::text from visits v where v.property_id = ${properties.id} and v.status in ('open', 'on_site') and v.date >= current_date)`,
      })
      .from(propertyAssignments)
      .innerJoin(properties, eq(properties.id, propertyAssignments.propertyId))
      .where(eq(propertyAssignments.customerId, c.id))
      .orderBy(sql`${propertyAssignments.endDate} is not null`, asc(propertyAssignments.role), asc(properties.street));
    const history = await db.select().from(cancellations).where(and(eq(cancellations.customerId, c.id), isNull(cancellations.propertyId))).orderBy(desc(cancellations.createdAt));
    // "Needs card on file" on the properties they pay for: the requirement is on, nobody turned it off, and nothing on file covers it.
    const mine = props.filter((p) => p.role === "bill_to" && !p.endDate && p.status !== "cancelled" && !p.cardExemptAt);
    const noCard = mine.length && !c.cardExemptAt && (await billingSettings(companyId)).requireCardOnFile
      ? await cardOnFileCheck(companyId, mine.map((p) => ({ customerId: c.id, propertyId: p.id }))) : null;
    const needs = (p: (typeof props)[number]) => { const why = noCard && mine.includes(p) ? noCard(c.id, p.id) : null; return why ? NO_CARD_REASONS[why] : null; };
    return { ...c, name: customerName(c), contacts, properties: props.map((p) => ({ ...p, needsCard: needs(p) })), cancellations: history };
  });

  app.put<{ Params: { id: string } }>("/:id", async (req) => {
    const { contacts, status, ...body } = parse(customerUpdateSchema, req.body);
    const { companyId, sub } = req.user;
    const updated = await db.transaction(async (tx) => {
      const c = await customerInCompany(tx, companyId, req.params.id);
      const tagIds = await checkTags(tx, companyId, body.tagIds, c.tagIds);
      // Cancelling and reactivating have their own steps (with a reason); a lead can become active here.
      const nextStatus = c.status === "cancelled" ? "cancelled" : status;
      const custom = await updatedCustom(companyId, "customer", (req.body as { custom?: unknown })?.custom, c.custom);
      // The form sends the whole customer: a box left blank clears it.
      const cleared = {
        title: body.title ?? null, county: body.county ?? null, invoiceNotes: body.invoiceNotes ?? null, notes: body.notes ?? null, source: body.source ?? null, altPhone: body.altPhone ?? null, termsDays: body.termsDays ?? null,
        // Customer Info's boxes too: a cell phone, email, name or billing address emptied there is cleared.
        phone: body.phone ?? null, email: body.email ?? null, billingEmail: body.billingEmail ?? null, firstName: body.firstName ?? null, lastName: body.lastName ?? null, companyName: body.companyName ?? null,
        billingStreet: body.billingStreet ?? null, billingCity: body.billingCity ?? null, billingZip: body.billingZip ?? null,
      };
      const [saved] = await tx.update(customers).set({ ...body, ...cleared, ...(custom ? { custom } : {}), status: nextStatus, tagIds, updatedAt: new Date() }).where(eq(customers.id, c.id)).returning();
      // Offers by text were agreed to for one number: a different number has no agreement behind it.
      let u = (await offersFollowNumber(companyId, c, saved, { source: "office", employeeId: sub }, tx)) ? { ...saved, textOffersAt: null } : saved;
      // A lead made a customer here: offers by text are ticked, as they are when a lead accepts an estimate.
      if (c.status === "lead" && nextStatus === "active" && (await offersForNewCustomer(tx, { companyId, customerId: c.id }))) u = { ...u, textOffersAt: new Date() };
      // Their properties follow: a customer's are Active, a lead's are Leads.
      if (c.status !== nextStatus && (nextStatus === "active" || nextStatus === "lead")) await propertiesFollowCustomer(tx, { customerIds: [c.id], to: nextStatus });
      // Each contact still there keeps its id, so its text agreement and STOP stay with it.
      await saveCustomerContacts(tx, companyId, c.id, contacts, { source: "office", employeeId: sub });
      await recordTagChanges(tx, { companyId, before: c.tagIds, after: tagIds, customerId: c.id, source: "hand", byId: sub });
      return u;
    });
    // Already in Bigcapital: keep their name, email, phone and address in step there.
    if (updated.bigcapitalCustomerId) queueBillingSync(() => syncCustomer(companyId, updated.id));
    return { ...updated, name: customerName(updated) };
  });

  /**
   * One change made on the customer's page, saved by itself: an invoice delivery tick, a preferred contact tick, the
   * customer note, a tag put on or taken off, or a change to Customer Info's boxes (one box, or the ones that belong
   * together: a name, a billing address). The change is made on the record as it is now (locked while it is made),
   * so two changes one after the other both count, and nothing else on the record is saved again or checked: a page
   * opened a while ago can't put old details back, and something else wrong on the record (a ZIP, a state) can't
   * stop it. It is refused only for what it would itself leave wrong. `was`: what the changed boxes held, ready to
   * send back as a change (Undo).
   */
  app.put<{ Params: { id: string } }>("/:id/quick", async (req) => {
    const body = parse(customerQuickSchema, req.body);
    const { companyId, sub } = req.user;
    const by = { source: "office" as const, employeeId: sub };
    const done = await db.transaction(async (tx) => {
      const [c] = await tx.select().from(customers).where(and(eq(customers.id, req.params.id), eq(customers.companyId, companyId))).for("update");
      if (!c) throw new HttpError(404, "Customer not found");
      const set: Partial<typeof customers.$inferInsert> = {};
      const was: Record<string, unknown> = {};
      if (body.delivery) {
        const { method, on } = body.delivery;
        // Only the box being ticked needs somewhere to send to; one ticked before (in an import, say) can be unticked freely.
        const why = on && !c.delivery.includes(method) ? deliveryNeeds(method, c) : null;
        if (why) throw new HttpError(400, why);
        const next = DELIVERY_METHODS.filter((m) => (m === method ? on : c.delivery.includes(m)));
        if (!next.length) throw new HttpError(400, "Invoices need at least one way to go out. Tick the new way first, then untick this one.");
        set.delivery = next;
      }
      if (body.preferredContact) {
        const { method, on } = body.preferredContact;
        const now = c.preferredContact ?? [];
        const why = on && !now.includes(method) ? contactNeeds(method, c) : null;
        if (why) throw new HttpError(400, why);
        set.preferredContact = CONTACT_METHODS.filter((m) => (m === method ? on : now.includes(m)));
      }
      if (body.notes !== undefined) set.notes = body.notes || null;
      if (body.tag) {
        const next = body.tag.on ? [...c.tagIds, body.tag.id] : c.tagIds.filter((t) => t !== body.tag!.id);
        set.tagIds = await checkTags(tx, companyId, next, c.tagIds);
      }
      if (body.change) {
        // Only the boxes named in what was sent: one sent blank is cleared (the rules read "" as not sent).
        const sent = ((req.body as { change?: Record<string, unknown> }).change ?? {});
        const parsed = body.change as Record<string, unknown>;
        const patch: Record<string, unknown> = {};
        for (const k of CUSTOMER_CHANGE_KEYS) {
          if (!(k in sent)) continue;
          patch[k] = parsed[k] ?? (k === "billingState" ? "OK" : k === "discountPercent" ? 0 : k === "poRequired" || k === "taxExempt" ? false : k === "kind" ? c.kind : null);
          const old = (c as Record<string, unknown>)[k];
          was[k] = old ?? (k === "taxRate" || k === "termsDays" ? null : "");
        }
        // Cancelling and reactivating have their own steps (with a reason); a lead can become a customer here.
        if ("status" in patch && (c.status === "cancelled" || patch.status == null)) { delete patch.status; delete was.status; }
        // A certificate number belongs to an exempt customer only.
        if (patch.taxExempt === false) patch.taxExemptNumber = null;
        const why = customerChangeIssue(c, { ...c, ...patch });
        if (why) throw new HttpError(400, why);
        Object.assign(set, patch);
      }
      const [saved] = await tx.update(customers).set({ ...set, updatedAt: new Date() }).where(eq(customers.id, c.id)).returning();
      let u = saved;
      if (body.tag) await recordTagChanges(tx, { companyId, before: c.tagIds, after: saved.tagIds, customerId: c.id, source: "hand", byId: sub });
      if (body.change) {
        // Offers by text were agreed to for one number: a different number has no agreement behind it.
        if (await offersFollowNumber(companyId, c, saved, by, tx)) u = { ...u, textOffersAt: null };
        // A lead made a customer here: offers by text are ticked, as they are when a lead accepts an estimate.
        if (c.status === "lead" && saved.status === "active" && (await offersForNewCustomer(tx, { companyId, customerId: c.id }))) u = { ...u, textOffersAt: new Date() };
        // Their properties follow: a customer's are Active, a lead's are Leads.
        if (c.status !== saved.status && (saved.status === "active" || saved.status === "lead")) await propertiesFollowCustomer(tx, { customerIds: [c.id], to: saved.status });
      }
      return { u, was };
    });
    const { u } = done;
    // Already in Bigcapital: keep their name, email, phone and address in step there.
    if (body.change && u.bigcapitalCustomerId) queueBillingSync(() => syncCustomer(companyId, u.id));
    return { delivery: u.delivery, preferredContact: u.preferredContact ?? [], notes: u.notes, tagIds: u.tagIds, name: customerName(u), was: done.was };
  });

  /** One of their other contacts (a spouse, accounts payable) added by itself: the rest are left as they are. */
  app.post<{ Params: { id: string } }>("/:id/contacts", async (req) => {
    const { id: _id, ...k } = parse(customerContactSchema, req.body);
    const { companyId, sub } = req.user;
    return db.transaction(async (tx) => {
      const c = await customerInCompany(tx, companyId, req.params.id);
      return saveCustomerContact(tx, companyId, c.id, k, { source: "office", employeeId: sub });
    });
  });
  /** …or changed by itself. A new cell phone ends that contact's agreement to texts: it was for the old number. */
  app.put<{ Params: { id: string; contactId: string } }>("/:id/contacts/:contactId", async (req) => {
    const k = parse(customerContactSchema, req.body);
    const { companyId, sub } = req.user;
    return db.transaction(async (tx) => {
      const c = await customerInCompany(tx, companyId, req.params.id);
      return saveCustomerContact(tx, companyId, c.id, { ...k, id: req.params.contactId }, { source: "office", employeeId: sub });
    });
  });
  /** …or removed, to the recycle bin. */
  app.delete<{ Params: { id: string; contactId: string } }>("/:id/contacts/:contactId", async (req) => {
    const { companyId } = req.user;
    const c = await customerInCompany(db, companyId, req.params.id);
    const [k] = await db.select({ id: customerContacts.id, name: customerContacts.name, relation: customerContacts.relation }).from(customerContacts).where(and(eq(customerContacts.id, req.params.contactId), eq(customerContacts.customerId, c.id)));
    if (!k) throw new HttpError(404, "Contact not found");
    await binOne(binBy(req), "contact", "customer_contacts", k.id, `Contact: ${k.name}`, `${k.relation ? `${k.relation} of` : "For"} ${customerName(c)}`);
    return { ok: true };
  });

  /**
   * Cancels a customer (reason required). Properties they're the current bill-to for are cancelled
   * with the same reason, since nobody would be billed for them; other properties are untouched.
   */
  app.post<{ Params: { id: string } }>("/:id/cancel", async (req) => {
    const body = parse(cancelSchema, req.body);
    const { companyId, sub } = req.user;
    const effectiveDate = body.effectiveDate ?? (await companyToday(companyId));
    const r = await db.transaction(async (tx) => {
      const c = await customerInCompany(tx, companyId, req.params.id);
      if (c.status === "cancelled") throw new HttpError(400, "That customer is already inactive");
      const reason = await cancelReasonFor(tx, companyId, body);
      return cancelCustomer(tx, { companyId, byId: sub, customerId: c.id, reason, effectiveDate, comment: body.comment ?? null });
    });
    await refreshRoutes(companyId, r.routeIds).catch((err) => req.log.error({ err }, "routes after cancelling"));
    return { ok: true, propertiesCancelled: r.properties, effects: r.effects };
  });

  /** What making them inactive would end (shown before it's confirmed): nothing is changed. */
  app.get<{ Params: { id: string }; Querystring: { effectiveDate?: string } }>("/:id/cancel-preview", async (req) => {
    const { companyId } = req.user;
    const c = await customerInCompany(db, companyId, req.params.id);
    const effectiveDate = /^\d{4}-\d{2}-\d{2}$/.test(req.query.effectiveDate ?? "") ? req.query.effectiveDate! : await companyToday(companyId);
    const propertyIds = await billedProperties(db, c.id);
    return { effectiveDate, properties: propertyIds.length, effects: await cancelPreview(db, { companyId, customerId: c.id, propertyIds, effectiveDate }) };
  });

  /** Reactivates a cancelled customer; their properties are reactivated one by one from each property. */
  app.post<{ Params: { id: string } }>("/:id/reactivate", async (req) => {
    const { companyId, sub } = req.user;
    return db.transaction(async (tx) => {
      const c = await customerInCompany(tx, companyId, req.params.id);
      if (c.status !== "cancelled") throw new HttpError(400, "That customer isn't inactive");
      await tx.update(customers).set({ status: "active", updatedAt: new Date() }).where(eq(customers.id, c.id));
      await tx.update(cancellations).set({ reactivatedAt: new Date(), reactivatedById: sub })
        .where(and(eq(cancellations.customerId, c.id), isNull(cancellations.propertyId), isNull(cancellations.reactivatedAt)));
      await customerReactivated(tx, { companyId, customerId: c.id, byId: sub });
      return { ok: true };
    });
  });

  /** What was cancelled with them and hasn't come back: packages, repeating work orders and work orders, each with its old price and today's. */
  app.get<{ Params: { id: string } }>("/:id/bring-back", async (req) => {
    const c = await customerInCompany(db, req.user.companyId, req.params.id);
    return { items: await bringBackList(db, { companyId: req.user.companyId, customerId: c.id }) };
  });

  /** Brings back what's ticked (once they're active again): packages restart, work orders go back on the waiting list. */
  app.post<{ Params: { id: string } }>("/:id/bring-back", async (req) => {
    const { companyId, sub } = req.user;
    const body = parse(bringBackSchema, req.body);
    const c = await customerInCompany(db, companyId, req.params.id);
    if (c.status === "cancelled") throw new HttpError(400, "Reactivate them first");
    const result = await db.transaction((tx) => bringBack(tx, { companyId, customerId: c.id }, body, sub));
    return { ...result, message: bringBackResultText(result) };
  });

  /** Admins: delete a lead or a customer who was never on a property (anyone else is cancelled instead, to keep history). */
  app.delete<{ Params: { id: string } }>("/:id", { preHandler: requireRole("admin", AREA) }, async (req) => {
    const { companyId } = req.user;
    const c = await customerInCompany(db, companyId, req.params.id);
    const [{ n }] = await db.select({ n: sql<number>`count(*)::int` }).from(propertyAssignments).where(eq(propertyAssignments.customerId, c.id));
    if (n > 0 && c.status !== "lead" && !c.sample) throw new HttpError(409, "This customer has property history; cancel them instead");
    const [{ inv }] = await db.select({ inv: sql<number>`count(*)::int` }).from(invoices).where(eq(invoices.customerId, c.id));
    if (inv > 0 && !c.sample) throw new HttpError(409, "This customer has invoices; cancel them instead");
    const [{ wo }] = await db.select({ wo: sql<number>`count(*)::int` }).from(visits).where(eq(visits.customerId, c.id));
    if (wo > 0 && !c.sample) throw new HttpError(409, "This customer has work orders; cancel them instead");
    // To the recycle bin (a sample customer with its sample invoices, credits and prepayments).
    await db.transaction(async (tx) => {
      const entry = new BinEntry(tx, { companyId, byId: req.user.sub, kind: "customer", label: `${c.status === "lead" ? "Lead" : "Customer"} #${c.number}: ${customerName(c)}`, detail: c.sample ? "A sample customer" : null });
      await entry.take("invoices", [c.id], "customer_id");
      await entry.take("customer_credits", [c.id], "customer_id");
      await entry.take("prepayments", [c.id], "customer_id");
      await entry.take("customers", [c.id]);
      await entry.save();
    });
    return { ok: true };
  });

  /* ── The owner deleting a customer who has history: a duplicate, or one entered by mistake. ── */

  /** What would go with them, what stays, and what stops it. */
  app.get<{ Params: { id: string } }>("/:id/deletion", { preHandler: requireOwner }, async (req) => (await customerDeletion(req.user.companyId, req.params.id)).preview);

  /** Deletes them and what goes with them, to the recycle bin as one item. Not while there is money on record. */
  app.post<{ Params: { id: string } }>("/:id/delete", { preHandler: requireDeleting }, async (req) => deleteCustomerToBin(req.user.companyId, req.params.id, req.user.sub));
};

export default routes;
