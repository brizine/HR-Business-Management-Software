import type { FastifyPluginAsync, FastifyRequest } from "fastify";
import { and, asc, desc, eq, inArray, isNull, notInArray, or, sql } from "drizzle-orm";
import { ESTIMATE_STATUS_LABELS, contactWays, customerName, eventKey, formatAddress, formatPhone, hasRole, takePaymentSchema, toE164, treatedAreaLabel } from "@crewdesk/shared";
import { z } from "zod";
import { db } from "../db";
import { crmTags, customerContacts, customers, employees, estimates, invoices, properties, propertyAssignments, propertyContacts, visitAssignees, visitLines, visitProducts, visits } from "../db/schema";
import { authenticate, isManager, roleIn } from "../lib/auth";
import { HttpError, notFound, parse } from "../lib/errors";
import { propertyPhotos } from "../lib/fieldNotes";
import { accountSummary, listPayments, payerContext, startNewCard, takePayment } from "../lib/payments";
import { companyToday } from "../lib/payRates";
import { plannedStops } from "../lib/routePlan";
import { crewNotes } from "../lib/techNotes";
import { sendCustomerText, serviceTextsHeld, setTextService } from "../lib/texting";
import { recordTextAgreement } from "../lib/contactTexting";
import { sendInvoice } from "./invoices";
import { enrollmentViews } from "./packages";
import { onMyTruck } from "./visits";

export type FieldLevel = "employee" | "manager" | "admin";
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const DONE = ["completed", "skipped"];
const SET_ASIDE = ["cancelled", "held"];

/**
 * How much of a customer someone sees in the app ("Customers in the app" on the Permissions page). Basic: a property,
 * its visits with chemicals and photos, its notes, and calling or texting its people. Manager: also contacts and
 * packages. Admin: also the account. People who manage Customers & billing see it all (they do on the website).
 */
export function fieldLevel(req: FastifyRequest): FieldLevel {
  if (isManager(req, "customers")) return "admin";
  const r = roleIn(req, "fieldCustomers");
  return hasRole(r, "admin") ? "admin" : hasRole(r, "manager") ? "manager" : "employee";
}

const digits = (s: string) => s.replace(/\D/g, "");

/** The people on a property now (bill-to first, then residents), each once. */
async function currentPeople(propertyId: string) {
  const rows = await db.select({ role: propertyAssignments.role, c: customers }).from(propertyAssignments)
    .innerJoin(customers, eq(customers.id, propertyAssignments.customerId))
    .where(and(eq(propertyAssignments.propertyId, propertyId), isNull(propertyAssignments.endDate)));
  const seen = new Set<string>();
  return rows.sort((a, b) => (a.role === "bill_to" ? 0 : 1) - (b.role === "bill_to" ? 0 : 1)).filter((r) => (seen.has(r.c.id) ? false : (seen.add(r.c.id), true)));
}

/** `agreed`: whether whoever it is agreed to texts (the app asks before texting someone who hasn't). */
interface Phone { label: string; number: string; who: string; canText: boolean; noTextReason: string | null; customerId: string; agreed: boolean }

/**
 * The numbers to call or text from a property: its customers' own (Basic), and with Manager their contacts' and the
 * property's contacts' too. A number can be texted when it's a mobile that hasn't replied STOP.
 */
async function phonesFor(propertyId: string, level: FieldLevel, people: Awaited<ReturnType<typeof currentPeople>>) {
  const out: Phone[] = [];
  const add = (p: Omit<Phone, "number"> & { number: string | null }) => {
    const e164 = p.number ? toE164(p.number) : null;
    if (!p.number?.trim() || out.some((x) => digits(x.number) === digits(p.number!))) return;
    out.push({ ...p, number: formatPhone(p.number), canText: p.canText && !!e164, noTextReason: p.canText && !e164 ? "Not a number that can get texts" : p.noTextReason });
  };
  for (const { c } of people) {
    const name = customerName(c);
    const stop = c.textOptOutAt ? `${name} replied STOP, so no texts until they reply START` : null;
    // Texts go to their cell; the other number only when there's no cell (it's then the one their texts go to).
    add({ label: "Cell", number: c.phone, who: name, customerId: c.id, canText: !stop, noTextReason: stop, agreed: !!c.textServiceAt });
    add({ label: "Other", number: c.altPhone, who: name, customerId: c.id, canText: !stop && !c.phone?.trim(), noTextReason: stop ?? (c.phone?.trim() ? "Texts go to their cell" : null), agreed: !!c.textServiceAt });
  }
  if (level !== "employee" && people.length) {
    const billTo = people[0].c.id;
    const ccs = await db.select().from(customerContacts).where(inArray(customerContacts.customerId, people.map((p) => p.c.id)));
    for (const k of ccs) {
      const stop = k.textOptOutAt ? `${k.name} replied STOP` : null;
      add({ label: "Cell", number: k.phone, who: k.name, customerId: k.customerId, canText: !stop, noTextReason: stop, agreed: !!k.textServiceAt });
      add({ label: "Other", number: k.otherPhone, who: k.name, customerId: k.customerId, canText: false, noTextReason: null, agreed: false });
    }
    const pcs = await db.select().from(propertyContacts).where(and(eq(propertyContacts.propertyId, propertyId), isNull(propertyContacts.endDate)));
    for (const k of pcs) {
      const name = [k.firstName, k.lastName].filter(Boolean).join(" ") || k.relation;
      const stop = k.textOptOutAt ? `${name} replied STOP` : null;
      add({ label: "Cell", number: k.cellPhone, who: name, customerId: billTo, canText: !stop, noTextReason: stop, agreed: !!k.textServiceAt });
      for (const [label, n] of [["Home", k.homePhone], ["Work", k.workPhone], ["Other", k.otherPhone]] as const) add({ label, number: n, who: name, customerId: billTo, canText: false, noTextReason: null, agreed: false });
    }
  }
  return out;
}

/** Visits at a property, shaped for the app: who, what, the chemicals put down and how many photos. */
async function visitRows(rows: (typeof visits.$inferSelect)[]) {
  const ids = rows.map((v) => v.id);
  if (!ids.length) return [];
  const [who, lines, chems, files] = await Promise.all([
    db.select({ visitId: visitAssignees.visitId, first: employees.firstName, last: employees.lastName }).from(visitAssignees).innerJoin(employees, eq(employees.id, visitAssignees.employeeId)).where(inArray(visitAssignees.visitId, ids)),
    db.select({ visitId: visitLines.visitId, description: visitLines.description }).from(visitLines).where(inArray(visitLines.visitId, ids)),
    db.select({ visitId: visitProducts.visitId, product: visitProducts.productName, amount: visitProducts.amount, unit: visitProducts.unit, area: visitProducts.treatedArea }).from(visitProducts).where(inArray(visitProducts.visitId, ids)),
    db.execute<{ visit_id: string; n: number }>(sql`select visit_id, count(*)::int as n from visit_files where visit_id in (${sql.join(ids.map((i) => sql`${i}::uuid`), sql`, `)}) and (content_type like 'image/%' or content_type like 'video/%') group by visit_id`),
  ]);
  const round = (n: number) => (Math.round(n * 100) / 100).toString();
  return rows.map((v) => ({
    id: v.id, number: v.number, title: v.title, date: v.date, status: v.status, completedAt: v.completedAt,
    techs: who.filter((w) => w.visitId === v.id).map((w) => `${w.first} ${w.last}`.trim()),
    services: [...new Set(lines.filter((l) => l.visitId === v.id).map((l) => l.description))],
    notes: v.completionNotes || v.skipReason || null,
    chemicals: chems.filter((c) => c.visitId === v.id).map((c) => ({ product: c.product, amount: `${round(c.amount)} ${c.unit}`, area: treatedAreaLabel(c.area) || null })),
    photos: files.rows.find((f) => f.visit_id === v.id)?.n ?? 0,
  }));
}

/**
 * The app's Customers tab: find a property and see it, shaped by "Customers in the app" (see fieldLevel). Read-only,
 * except texting the people on a property from the company's number.
 */
const routes: FastifyPluginAsync = async (app) => {
  app.addHook("preHandler", authenticate);

  /**
   * Properties matching a customer's name, the address or a phone number (4 digits or more), active first. With nothing
   * typed: the properties of your stops today, in the route's order (each with its stop number), as on Today.
   */
  app.get<{ Querystring: { q?: string } }>("/search", async (req) => {
    const companyId = req.user.companyId;
    const q = (req.query.q ?? "").trim().slice(0, 80);
    const billTo = sql`(select c.id from property_assignments pa join customers c on c.id = pa.customer_id where pa.property_id = ${properties.id} and pa.end_date is null order by (pa.role = 'bill_to') desc limit 1)`;
    const pick = { propertyId: properties.id, street: properties.street, city: properties.city, state: properties.state, zip: properties.zip, status: properties.status, customerId: sql<string | null>`${billTo}` };
    let rows: { propertyId: string; street: string | null; city: string | null; state: string | null; zip: string | null; status: string; customerId: string | null; stop?: number }[];
    let why: "today" | undefined;
    if (!q) {
      why = "today";
      const today = await companyToday(companyId);
      const me = req.user.sub;
      const stops = await db.select({ ...pick, visitId: visits.id, startTime: visits.startTime, number: visits.number }).from(visits)
        .innerJoin(properties, eq(properties.id, visits.propertyId))
        .where(and(eq(visits.companyId, companyId), eq(visits.date, today), notInArray(visits.status, SET_ASIDE), eq(visits.pendingDispatch, false),
          or(sql`exists (select 1 from visit_assignees va where va.visit_id = ${visits.id} and va.employee_id = ${me})`, onMyTruck(companyId, me))))
        .limit(80);
      // In the route's order (its stop numbers, as on Today), then the stops on no route by time; a property once, at its first stop.
      const planned = stops.length ? await plannedStops(companyId, { visitIds: stops.map((x) => x.visitId) }).catch(() => new Map()) : new Map();
      const placed = stops.map((x) => {
        const p = planned.get(eventKey("visit", x.visitId));
        return { ...x, route: p && p.date === today ? p : null };
      }).sort((a, b) => (a.route ? 0 : 1) - (b.route ? 0 : 1) || (a.route?.routeId ?? "").localeCompare(b.route?.routeId ?? "")
        || (a.route?.stop ?? 0) - (b.route?.stop ?? 0) || (a.startTime ?? "99").localeCompare(b.startTime ?? "99") || a.number - b.number);
      const seen = new Set<string>();
      rows = placed.filter((x) => !seen.has(x.propertyId) && seen.add(x.propertyId)).slice(0, 40)
        .map(({ visitId: _v, startTime: _t, number: _n, route, ...r }) => ({ ...r, ...(route ? { stop: route.stop } : {}) }));
    } else {
      if (q.length < 2) return { items: [], canAddLeads: fieldLevel(req) !== "employee" };
      const like = `%${q.replace(/[%_\\]/g, "")}%`;
      const d = digits(q);
      const person = sql`exists (select 1 from property_assignments pa join customers c on c.id = pa.customer_id where pa.property_id = ${properties.id} and pa.end_date is null and (
        c.first_name ilike ${like} or c.last_name ilike ${like} or coalesce(c.company_name, '') ilike ${like} or (c.first_name || ' ' || c.last_name) ilike ${like}
        ${d.length >= 4 ? sql`or regexp_replace(coalesce(c.phone, ''), '\\D', '', 'g') like ${`%${d}%`} or regexp_replace(coalesce(c.alt_phone, ''), '\\D', '', 'g') like ${`%${d}%`}` : sql``}))`;
      const contact = d.length >= 4 ? sql`or exists (select 1 from property_contacts k where k.property_id = ${properties.id} and k.end_date is null and regexp_replace(coalesce(k.cell_phone, '') || ' ' || coalesce(k.phone, ''), '\\D', '', 'g') like ${`%${d}%`})` : sql``;
      rows = await db.select(pick).from(properties)
        .where(and(eq(properties.companyId, companyId), sql`(${properties.street} ilike ${like} or coalesce(${properties.city}, '') ilike ${like} or coalesce(${properties.name}, '') ilike ${like} or coalesce(${properties.zip}, '') ilike ${like} or ${person} ${contact})`))
        .orderBy(sql`${properties.status} = 'cancelled'`, asc(properties.street)).limit(40);
    }
    const custIds = [...new Set(rows.map((r) => r.customerId).filter((x): x is string => !!x))];
    const custs = custIds.length ? await db.select().from(customers).where(inArray(customers.id, custIds)) : [];
    const items = rows.map((r) => {
      const c = custs.find((x) => x.id === r.customerId);
      return { propertyId: r.propertyId, address: formatAddress(r), customerId: c?.id ?? null, customerName: c ? customerName(c) : "No customer", inactive: r.status === "cancelled", ...(why ? { why } : {}), ...(r.stop ? { stop: r.stop } : {}) };
    });
    if (q) items.sort((a, b) => Number(a.inactive) - Number(b.inactive) || a.customerName.localeCompare(b.customerName));
    // Manager in Customers in the app adds leads and makes estimates.
    return { items, canAddLeads: fieldLevel(req) !== "employee" };
  });

  /** One property, shaped by how much this person sees (`level` says which). */
  app.get<{ Params: { id: string } }>("/properties/:id", async (req) => {
    const companyId = req.user.companyId;
    if (!UUID.test(req.params.id)) notFound("Property");
    const [p] = await db.select().from(properties).where(and(eq(properties.id, req.params.id), eq(properties.companyId, companyId)));
    if (!p) notFound("Property");
    const level = fieldLevel(req);
    const today = await companyToday(companyId);
    const people = await currentPeople(p.id);
    const main = people[0]?.c ?? null;
    const tags = p.tagIds?.length ? await db.select({ name: crmTags.name, color: crmTags.color }).from(crmTags).where(and(eq(crmTags.companyId, companyId), inArray(crmTags.id, p.tagIds))) : [];
    const [upcomingRows, historyRows] = await Promise.all([
      db.select().from(visits).where(and(eq(visits.companyId, companyId), eq(visits.propertyId, p.id), notInArray(visits.status, [...DONE, ...SET_ASIDE])))
        .orderBy(sql`${visits.date} is null`, asc(visits.date)).limit(6),
      db.select().from(visits).where(and(eq(visits.companyId, companyId), eq(visits.propertyId, p.id), inArray(visits.status, DONE)))
        .orderBy(desc(sql`coalesce(${visits.date}::text, ${visits.completedAt}::text)`)).limit(20),
    ]);
    const notes = upcomingRows.length ? await crewNotes(upcomingRows, today) : new Map();
    const techNotes = [...new Map([...notes.values()].flat().map((n) => [n.id, { id: n.id, body: n.body, by: n.scopeLabel ?? null, at: today }])).values()];
    const photos = await propertyPhotos(companyId, p.id, 1);
    const out: Record<string, unknown> = {
      level,
      property: {
        id: p.id, address: formatAddress(p), lat: p.lat, lng: p.lng, inactive: p.status === "cancelled",
        gateCode: p.gateCode, pets: p.pets, accessNotes: p.accessNotes, notes: p.notes, tags, lawnSqft: p.lawnSqFt, hasLawnPicture: !!p.measurementId,
      },
      customer: main ? { id: main.id, name: customerName(main), prefersCall: ((w) => w.call && !w.text && !w.email)(contactWays(main)) } : null,
      phones: (await phonesFor(p.id, level, people)).map(({ customerId: _c, ...ph }) => ph),
      techNotes,
      upcoming: await visitRows(upcomingRows),
      history: await visitRows(historyRows),
      photoCount: photos.total,
    };
    if (level !== "employee") {
      const ids = people.map((x) => x.c.id);
      const ccs = ids.length ? await db.select().from(customerContacts).where(inArray(customerContacts.customerId, ids)) : [];
      const pcs = await db.select().from(propertyContacts).where(and(eq(propertyContacts.propertyId, p.id), isNull(propertyContacts.endDate)));
      out.contacts = [
        ...people.map(({ c, role }) => ({ name: customerName(c), role: role === "bill_to" ? "Bill to" : "Resident", phones: [c.phone, c.altPhone].filter((x): x is string => !!x?.trim()).map(formatPhone), email: c.email })),
        ...ccs.map((k) => ({ name: k.name, role: k.relation, phones: [k.phone, k.otherPhone].filter((x): x is string => !!x?.trim()).map(formatPhone), email: k.email })),
        ...pcs.map((k) => ({ name: [k.firstName, k.lastName].filter(Boolean).join(" ") || k.relation, role: k.relation, phones: [k.cellPhone, k.homePhone, k.workPhone, k.otherPhone, k.phone].filter((x): x is string => !!x?.trim()).map(formatPhone).filter((x, i, a) => a.indexOf(x) === i), email: k.email })),
      ];
      const pk = await enrollmentViews(companyId, { propertyId: p.id });
      out.packages = pk.filter((e) => e.status !== "cancelled" || e.rounds.some((r) => r.visit && !SET_ASIDE.includes(r.visit.status))).map((e) => ({
        name: e.packageName, status: e.status,
        rounds: e.rounds.filter((r) => r.included).map((r) => ({ name: r.name, status: r.visit?.status ?? "waiting", date: r.visit?.date ?? r.startDate ?? null })),
      }));
      // Its estimates, newest first (Manager can make and send them in the app).
      const es = await db.select().from(estimates).where(and(eq(estimates.companyId, companyId), eq(estimates.propertyId, p.id))).orderBy(desc(estimates.createdAt)).limit(5);
      out.estimates = es.map((e) => ({ id: e.id, number: e.number, title: e.title, status: ESTIMATE_STATUS_LABELS[e.status as keyof typeof ESTIMATE_STATUS_LABELS] ?? e.status, totalCents: e.totalCents, date: e.issueDate }));
    }
    if (level === "admin") {
      const s = await accountSummary(companyId, { propertyId: p.id });
      const inv = await db.select({ id: invoices.id, number: invoices.number, date: invoices.issueDate, total: invoices.totalCents, paid: invoices.paidCents, credited: invoices.creditedCents, status: invoices.status })
        .from(invoices).where(and(eq(invoices.companyId, companyId), eq(invoices.propertyId, p.id), notInArray(invoices.status, ["draft", "void"]))).orderBy(desc(invoices.issueDate)).limit(6);
      const pays = await listPayments(companyId, { propertyId: p.id, limit: 6 });
      out.account = {
        balanceCents: s.outstandingCents, prepaidCents: s.prepaidCents, uninvoicedCents: s.uninvoicedCents,
        invoices: inv.map((i) => ({ id: i.id, number: i.number ? `INV-${i.number}` : "Invoice", date: i.date, totalCents: i.total, balanceCents: Math.max(0, i.total - i.paid - i.credited), status: i.status })),
        payments: pays.rows.filter((r) => r.status !== "void").map((r) => ({
          id: r.key, date: r.receivedOn, amountCents: r.status === "refunded" ? r.amountCents : r.amountCents - r.refundedCents,
          method: r.methods.join(", ") + (r.status === "refunded" ? " (refunded)" : r.status === "partly_refunded" ? " (part refunded)" : r.status === "pending" ? " (processing)" : ""),
        })),
      };
    }
    return out;
  });

  /**
   * Texts one of a property's people from the company's number (anyone who can see the property; the number must be
   * one the property screen offers to text). It lands in the office's Text Messages on that customer, like any text.
   */
  app.post<{ Params: { id: string } }>("/properties/:id/text", async (req) => {
    const companyId = req.user.companyId;
    const body = parse(z.object({ to: z.string().trim().min(7).max(40), body: z.string().trim().min(1, "Write a message").max(1000), agreed: z.boolean().optional() }), req.body);
    if (!UUID.test(req.params.id)) notFound("Property");
    const [p] = await db.select({ id: properties.id }).from(properties).where(and(eq(properties.id, req.params.id), eq(properties.companyId, companyId)));
    if (!p) notFound("Property");
    const people = await currentPeople(p.id);
    const phone = (await phonesFor(p.id, fieldLevel(req), people)).find((x) => digits(x.number) === digits(body.to));
    if (!phone) throw new HttpError(400, "That number isn't one of this property's to text");
    if (!phone.canText) throw new HttpError(400, phone.noTextReason ?? "That number can't get texts");
    // They told the person texting that they agree to texts: on their record (or their contact's) before it goes.
    if (body.agreed && !phone.agreed) await recordTextAgreement(companyId, phone.customerId, phone.number, { source: "office", employeeId: req.user.sub }, "Said yes; recorded in the app as a text was sent to them");
    const r = await sendCustomerText(companyId, phone.customerId, body.body, { by: req.user.sub, source: "office", to: phone.number });
    if (!r.text) throw new HttpError(409, r.skipped ?? "The text wasn't sent");
    if (r.text.status === "failed") throw new HttpError(502, r.text.error ?? "The text didn't go through");
    return { ok: true };
  });
};

export default routes;

/** Taking payments in the app: Admin in "Customers in the app" (and Customers & billing managers). */
const mayTakePayments = (req: FastifyRequest) => fieldLevel(req) === "admin";

/** The property and who pays for it (its bill-to), or a refusal. */
async function payerFor(req: FastifyRequest, propertyId: string) {
  if (!mayTakePayments(req)) throw new HttpError(403, "Taking payments in the app takes Admin in Customers in the app (Settings → Permissions)");
  if (!UUID.test(propertyId)) notFound("Property");
  const [p] = await db.select().from(properties).where(and(eq(properties.id, propertyId), eq(properties.companyId, req.user.companyId)));
  if (!p) notFound("Property");
  const [bt] = await db.select({ c: customers }).from(propertyAssignments).innerJoin(customers, eq(customers.id, propertyAssignments.customerId))
    .where(and(eq(propertyAssignments.propertyId, p.id), eq(propertyAssignments.role, "bill_to"), isNull(propertyAssignments.endDate)));
  if (!bt) throw new HttpError(400, "This property has no bill-to customer to take a payment from");
  return { p, c: bt.c };
}

/**
 * Payments at a property, in the app: cash, a check, the card or bank account on file, a new card typed into Stripe's
 * card box (app version 1.2.0 on), or the pay link texted to the customer. What's paid goes on the open invoices picked (oldest first); anything over stays on their account.
 */
export const fieldPaymentRoutes: FastifyPluginAsync = async (app) => {
  app.addHook("preHandler", authenticate);

  /** What the Take a payment box needs: open invoices (this property's first), cards on file, and whether texting works. */
  app.get<{ Params: { id: string } }>("/properties/:id/pay", async (req) => {
    const { p, c } = await payerFor(req, req.params.id);
    const ctx = await payerContext(req.user.companyId, { customerId: c.id, propertyId: p.id });
    const invoices = [...ctx.openInvoices].sort((a, b) => Number(b.propertyId === p.id) - Number(a.propertyId === p.id) || a.dueDate.localeCompare(b.dueDate))
      .map((i) => ({ id: i.id, number: i.number, address: i.address, dueDate: i.dueDate, balanceCents: i.balanceCents, pastDue: i.pastDue, here: i.propertyId === p.id }));
    const stop = c.textOptOutAt ? `${customerName(c)} replied STOP` : null;
    return {
      customer: { id: c.id, name: customerName(c) },
      invoices,
      dueHereCents: invoices.filter((i) => i.here).reduce((t, i) => t + i.balanceCents, 0),
      methods: ctx.methods.filter((m) => !m.expired).map((m) => ({ id: m.id, label: m.label, isDefault: m.isDefault, forThisProperty: m.propertyIds.includes(p.id) })),
      online: !!ctx.online,
      textPayLink: stop ? { ok: false, why: stop } : textable(c) ? { ok: true, why: null } : { ok: false, why: `${customerName(c)} has no mobile number on file` },
      // Whether they agreed to texts about their service (the app asks first when they haven't), and whether that's required.
      textAgreement: { agreed: !!c.textServiceAt, held: await serviceTextsHeld(req.user.companyId) },
    };
  });

  /** Takes the payment: cash, check (with its number) or on file. */
  app.post<{ Params: { id: string } }>("/properties/:id/pay", async (req) => {
    const { p, c } = await payerFor(req, req.params.id);
    const body = parse(z.object({
      method: z.enum(["cash", "check", "onfile", "newcard"]),
      amountCents: z.number().int().positive("Enter the amount").max(50_000_000),
      reference: z.string().trim().max(60).optional(),
      paymentMethodId: z.string().guid().nullable().optional(),
      /** A card typed into Stripe's card box in the app (version 1.2.0 on): its setup, and whether to keep it for this property. */
      newCard: z.object({ setupIntentId: z.string().min(3).max(200), save: z.boolean().default(false), makeDefault: z.boolean().default(false) }).optional(),
      invoiceIds: z.array(z.string().guid()).max(100).default([]),
    }), req.body);
    if (body.method === "newcard" && !body.newCard) throw new HttpError(400, "Type the card first");
    const ctx = await payerContext(req.user.companyId, { customerId: c.id, propertyId: p.id });
    const picked = ctx.openInvoices.filter((i) => body.invoiceIds.includes(i.id)).sort((a, b) => a.dueDate.localeCompare(b.dueDate));
    if (picked.length !== body.invoiceIds.length) throw new HttpError(400, "One of those invoices is paid or isn't this customer's. Refresh and try again");
    let left = body.amountCents;
    const allocations = picked.map((i) => { const a = Math.min(left, i.balanceCents); left -= a; return { invoiceId: i.id, amountCents: a }; }).filter((a) => a.amountCents > 0);
    const input = parse(takePaymentSchema, {
      customerId: c.id, propertyIds: [p.id], amountCents: body.amountCents, method: body.method, paymentMethodId: body.paymentMethodId ?? null,
      ...(body.method === "newcard" && body.newCard ? { newCard: { ...body.newCard, propertyIds: body.newCard.save ? [p.id] : [] } } : {}),
      reference: body.reference, memo: "Taken in the app", allocations,
    });
    const r = await takePayment(req.user.companyId, req.user.sub, input);
    return { ...r, onInvoicesCents: body.amountCents - left, onAccountCents: left };
  });

  /** Stripe's card box for a new card (app version 1.2.0 on): the setup it saves the card into, and the key the box uses. */
  app.post<{ Params: { id: string } }>("/properties/:id/new-card", async (req) => {
    const { c } = await payerFor(req, req.params.id);
    return startNewCard(req.user.companyId, c.id, "office");
  });

  /** Texts the customer the pay link for one of their open invoices (the same text as the invoice's Send). */
  app.post<{ Params: { id: string; invoiceId: string } }>("/properties/:id/invoices/:invoiceId/text", async (req) => {
    const { c } = await payerFor(req, req.params.id);
    if (!UUID.test(req.params.invoiceId)) notFound("Invoice");
    const [inv] = await db.select({ id: invoices.id, status: invoices.status }).from(invoices)
      .where(and(eq(invoices.id, req.params.invoiceId), eq(invoices.companyId, req.user.companyId), eq(invoices.customerId, c.id)));
    if (!inv) notFound("Invoice");
    if (!["sent", "partial"].includes(inv.status)) throw new HttpError(400, "That invoice has nothing left to pay");
    // They told the person sending it that they agree to texts about their service: recorded before it goes.
    const { agreed } = parse(z.object({ agreed: z.boolean().optional() }), req.body ?? {});
    if (agreed && !c.textServiceAt) await setTextService(req.user.companyId, c.id, true, { source: "office", employeeId: req.user.sub }, { method: "Said yes; recorded in the app as a pay link was texted" });
    return sendInvoice(req.user.companyId, inv.id, { via: ["text"] }, req.user.sub);
  });
};

const textable = (c: { phone: string | null; altPhone: string | null }) => !!(toE164(c.phone ?? "") ?? toE164(c.altPhone ?? ""));

