import { and, asc, desc, eq, inArray, isNull, sql } from "drizzle-orm";
import { customerName, formatPhone, textServiceWording, toE164, type CustomerContactInput } from "@crewdesk/shared";
import { db } from "../db";
import { companies, customerConsents, customerContacts, customers, propertyAssignments, propertyContacts } from "../db/schema";
import { recordConsent, type ConsentBy } from "./consents";
import { HttpError } from "./errors";

/**
 * A customer's other people and texts. Their contacts (a spouse, accounts payable) and the contacts on their
 * properties (a tenant) each have a cell phone, their own agreement to texts about the service, and whether they get
 * the service notifications. Changes to an agreement go on the customer's consent record (the bill-to's, for a
 * property's contact), with the number and the contact.
 */

type Tx = Pick<typeof db, "select" | "insert" | "update" | "delete">;
const ten = (v: string | null | undefined) => (v ?? "").replace(/\D/g, "").slice(-10);
const digits10 = (col: unknown) => sql`right(regexp_replace(coalesce(${col}, ''), '\\D', '', 'g'), 10)`;
const ENDED_FOR_NUMBER = "The cell phone was changed, so the agreement for the old number ended.";

/**
 * Saves a customer's contacts as the form sent them, keeping each one that's still there (by its id), so its text
 * agreement and STOP stay with it. A changed cell phone ends the agreement (it was for the old number) and clears
 * the old number's STOP. Contacts left out are removed.
 */
export async function saveCustomerContacts(tx: Tx, companyId: string, customerId: string, incoming: CustomerContactInput[], by: ConsentBy) {
  const have = await tx.select().from(customerContacts).where(eq(customerContacts.customerId, customerId));
  const kept = new Set<string>();
  for (const [i, k] of incoming.entries()) {
    const cols = {
      name: k.name, relation: k.relation ?? null, email: k.email ?? null, phone: k.phone ?? null, otherPhone: k.otherPhone ?? null,
      getsInvoices: k.getsInvoices, notify: k.notify, sortOrder: i,
    };
    const old = k.id ? have.find((h) => h.id === k.id && !kept.has(h.id)) : undefined;
    if (!old) { await tx.insert(customerContacts).values({ ...cols, companyId, customerId }); continue; }
    kept.add(old.id);
    const newNumber = ten(old.phone) !== ten(k.phone);
    await tx.update(customerContacts).set({ ...cols, ...(newNumber ? { textServiceAt: null, textOptOutAt: null } : {}) }).where(eq(customerContacts.id, old.id));
    if (newNumber && old.textServiceAt) {
      await recordConsent({ companyId, customerId, kind: "text_service", granted: false, by, wording: ENDED_FOR_NUMBER, phone: toE164(old.phone), customerContactId: old.id }, tx);
    }
  }
  const gone = have.filter((h) => !kept.has(h.id)).map((h) => h.id);
  if (gone.length) await tx.delete(customerContacts).where(inArray(customerContacts.id, gone));
}

/**
 * One of a customer's contacts, added (no id) or changed by itself; the customer's other contacts are left as they
 * are. A changed cell phone ends that contact's text agreement, as it does when the whole list is saved.
 */
export async function saveCustomerContact(tx: Tx, companyId: string, customerId: string, k: CustomerContactInput, by: ConsentBy) {
  const cols = { name: k.name, relation: k.relation ?? null, email: k.email ?? null, phone: k.phone ?? null, otherPhone: k.otherPhone ?? null, getsInvoices: k.getsInvoices, notify: k.notify };
  if (!k.id) {
    const [{ last }] = await tx.select({ last: sql<number>`coalesce(max(${customerContacts.sortOrder}), -1)::int` }).from(customerContacts).where(eq(customerContacts.customerId, customerId));
    const [made] = await tx.insert(customerContacts).values({ ...cols, sortOrder: last + 1, companyId, customerId }).returning();
    return made;
  }
  const [old] = await tx.select().from(customerContacts).where(and(eq(customerContacts.id, k.id), eq(customerContacts.customerId, customerId)));
  if (!old) throw new HttpError(404, "Contact not found");
  const newNumber = ten(old.phone) !== ten(k.phone);
  const [saved] = await tx.update(customerContacts).set({ ...cols, ...(newNumber ? { textServiceAt: null, textOptOutAt: null } : {}) }).where(eq(customerContacts.id, old.id)).returning();
  if (newNumber && old.textServiceAt) {
    await recordConsent({ companyId, customerId, kind: "text_service", granted: false, by, wording: ENDED_FOR_NUMBER, phone: toE164(old.phone), customerContactId: old.id }, tx);
  }
  return saved;
}

/** A property contact's cell phone changed: the agreement was for the old number. */
export async function propertyContactNumberChanged(tx: Tx, companyId: string, before: typeof propertyContacts.$inferSelect, by: ConsentBy) {
  if (!before.textServiceAt) return;
  await tx.update(propertyContacts).set({ textServiceAt: null }).where(eq(propertyContacts.id, before.id));
  const customerId = await billToOf(tx, companyId, before.propertyId);
  if (customerId) await recordConsent({ companyId, customerId, propertyId: before.propertyId, kind: "text_service", granted: false, by, wording: ENDED_FOR_NUMBER, phone: toE164(before.cellPhone), propertyContactId: before.id }, tx);
}

async function billToOf(tx: Pick<typeof db, "select">, companyId: string, propertyId: string) {
  const [a] = await tx.select({ customerId: propertyAssignments.customerId }).from(propertyAssignments)
    .where(and(eq(propertyAssignments.companyId, companyId), eq(propertyAssignments.propertyId, propertyId), eq(propertyAssignments.role, "bill_to"), isNull(propertyAssignments.endDate)));
  return a?.customerId ?? null;
}

/**
 * The office records that a contact agreed to texts about the service (they said so), or takes it back. A customer's
 * contact, or a property's (recorded under the property's bill-to). Needs their cell phone, and no STOP.
 */
export async function setContactTextService(companyId: string, who: { kind: "customer" | "property"; id: string; parentId: string }, on: boolean, by: ConsentBy) {
  const wording = textServiceWording((await db.select({ name: companies.name }).from(companies).where(eq(companies.id, companyId)))[0]?.name ?? "us");
  if (who.kind === "customer") {
    const [k] = await db.select().from(customerContacts).where(and(eq(customerContacts.id, who.id), eq(customerContacts.customerId, who.parentId), eq(customerContacts.companyId, companyId)));
    if (!k) throw new HttpError(404, "Contact not found");
    if (on && k.textOptOutAt) throw new HttpError(400, `${k.name} replied STOP, so they can't be texted until they reply START`);
    if (on && !toE164(k.phone)) throw new HttpError(400, `Add ${k.name}'s cell phone first`);
    if (!!k.textServiceAt === on) return { textServiceAt: k.textServiceAt };
    const at = on ? new Date() : null;
    await db.update(customerContacts).set({ textServiceAt: at }).where(eq(customerContacts.id, k.id));
    await recordConsent({ companyId, customerId: k.customerId, kind: "text_service", granted: on, by, wording: on ? wording : null, method: on ? "Told the office" : null, phone: toE164(k.phone), customerContactId: k.id });
    return { textServiceAt: at };
  }
  const [k] = await db.select().from(propertyContacts).where(and(eq(propertyContacts.id, who.id), eq(propertyContacts.propertyId, who.parentId), eq(propertyContacts.companyId, companyId)));
  if (!k) throw new HttpError(404, "Contact not found");
  if (on && k.textOptOutAt) throw new HttpError(400, `${k.name} replied STOP, so they can't be texted until they reply START`);
  if (on && !toE164(k.cellPhone)) throw new HttpError(400, `Add ${k.name}'s cell phone first`);
  if (!!k.textServiceAt === on) return { textServiceAt: k.textServiceAt };
  const customerId = await billToOf(db, companyId, k.propertyId);
  if (!customerId) throw new HttpError(400, "The property has no bill-to customer, so there's no account to keep the record on");
  const at = on ? new Date() : null;
  await db.update(propertyContacts).set({ textServiceAt: at }).where(eq(propertyContacts.id, k.id));
  await recordConsent({ companyId, customerId, propertyId: k.propertyId, kind: "text_service", granted: on, by, wording: on ? wording : null, method: on ? "Told the office" : null, phone: toE164(k.cellPhone), propertyContactId: k.id });
  return { textServiceAt: at };
}

/** The properties a customer is on now (as bill-to or as someone living there). */
async function customersProperties(companyId: string, customerId: string) {
  const rows = await db.select({ id: propertyAssignments.propertyId }).from(propertyAssignments)
    .where(and(eq(propertyAssignments.companyId, companyId), eq(propertyAssignments.customerId, customerId), isNull(propertyAssignments.endDate)));
  return [...new Set(rows.map((r) => r.id))];
}

/**
 * Which of a customer's people a number is (their contact's, or a contact's on one of their properties), and whether
 * that person agreed to texts about the service. Null: it's none of theirs.
 */
export async function contactWithNumber(companyId: string, customerId: string, e164: string): Promise<{ name: string; agreed: boolean; optedOut: boolean; ref: ContactRef } | null> {
  const n = ten(e164);
  if (n.length < 10) return null;
  const [k] = await db.select({ id: customerContacts.id, name: customerContacts.name, at: customerContacts.textServiceAt, out: customerContacts.textOptOutAt }).from(customerContacts)
    .where(and(eq(customerContacts.companyId, companyId), eq(customerContacts.customerId, customerId), sql`${digits10(customerContacts.phone)} = ${n}`))
    .orderBy(sql`${customerContacts.textServiceAt} is null`).limit(1);
  if (k) return { name: k.name, agreed: !!k.at && !k.out, optedOut: !!k.out, ref: { kind: "customer", id: k.id, parentId: customerId } };
  const props = await customersProperties(companyId, customerId);
  if (!props.length) return null;
  const [p] = await db.select({ id: propertyContacts.id, propertyId: propertyContacts.propertyId, name: propertyContacts.name, at: propertyContacts.textServiceAt, out: propertyContacts.textOptOutAt }).from(propertyContacts)
    .where(and(eq(propertyContacts.companyId, companyId), inArray(propertyContacts.propertyId, props), isNull(propertyContacts.endDate), sql`${digits10(propertyContacts.cellPhone)} = ${n}`))
    .orderBy(sql`${propertyContacts.textServiceAt} is null`).limit(1);
  return p ? { name: p.name, agreed: !!p.at && !p.out, optedOut: !!p.out, ref: { kind: "property", id: p.id, parentId: p.propertyId } } : null;
}
type ContactRef = { kind: "customer" | "property"; id: string; parentId: string };

/**
 * A text to one of a customer's numbers, by hand: whose number it is (the customer's own, or one of their contacts')
 * and whether that person agreed to texts about their service. The screens ask before a text goes to someone who
 * hasn't, so a forgotten Agreed to texts switch gets noticed. Null: nobody on file to ask about (no customer, or a
 * number that's none of theirs).
 */
export async function textAgreementFor(companyId: string, customerId: string | null | undefined, phone?: string | null): Promise<{ agreed: boolean; name: string; contact: boolean } | null> {
  if (!customerId) return null;
  const [c] = await db.select().from(customers).where(and(eq(customers.id, customerId), eq(customers.companyId, companyId)));
  if (!c) return null;
  const n = phone ? ten(phone) : "";
  if (!n || n === ten(c.phone ?? "") || n === ten(c.altPhone ?? "")) return { agreed: !!c.textServiceAt, name: customerName(c), contact: false };
  const k = await contactWithNumber(companyId, customerId, toE164(phone) ?? phone!);
  return k ? { agreed: k.agreed, name: k.name, contact: true } : null;
}

/**
 * The person sending a text said the customer (or the contact whose number it is) agreed to texts about their
 * service: switched on, with the sender's name and the time on the record, before the text goes. Nothing changes for
 * someone who already agreed, or a number that's none of the customer's.
 */
export async function recordTextAgreement(companyId: string, customerId: string | null | undefined, phone: string | null | undefined, by: ConsentBy, method: string) {
  if (!customerId) return;
  const [c] = await db.select().from(customers).where(and(eq(customers.id, customerId), eq(customers.companyId, companyId)));
  if (!c) return;
  const n = phone ? ten(phone) : "";
  if (!n || n === ten(c.phone ?? "") || n === ten(c.altPhone ?? "")) {
    if (c.textServiceAt) return;
    const { setTextService } = await import("./texting");
    await setTextService(companyId, c.id, true, by, { method });
    return;
  }
  const k = await contactWithNumber(companyId, customerId, toE164(phone!) ?? phone!);
  if (k && !k.agreed) await setContactTextService(companyId, k.ref, true, by);
}

/**
 * Someone asked for a copy of one invoice or estimate by text at a number that's not on file with an agreement (a
 * relative who called to pay, say). Their asking is their agreement for that one text: it goes on the record.
 */
export async function recordTextCopy(companyId: string, customerId: string, e164: string, what: string, by: ConsentBy) {
  await recordConsent({ companyId, customerId, kind: "text_copy", granted: true, by, phone: e164, method: "Asked the office for it", wording: `Asked for a copy of ${what} by text at ${formatPhone(e164)}.` });
}

/** A customer's contacts who get their service notifications. */
export async function customerContactsToNotify(companyId: string, customerIds: string[]) {
  if (!customerIds.length) return [];
  return db.select().from(customerContacts)
    .where(and(eq(customerContacts.companyId, companyId), inArray(customerContacts.customerId, customerIds), eq(customerContacts.notify, true)))
    .orderBy(asc(customerContacts.sortOrder));
}

/** The customers on these properties now (bill-to and the people living there). */
export async function customersOnProperties(companyId: string, propertyIds: string[]) {
  if (!propertyIds.length) return [];
  const rows = await db.select({ id: propertyAssignments.customerId }).from(propertyAssignments).innerJoin(customers, eq(customers.id, propertyAssignments.customerId))
    .where(and(eq(propertyAssignments.companyId, companyId), inArray(propertyAssignments.propertyId, propertyIds), isNull(propertyAssignments.endDate)));
  return [...new Set(rows.map((r) => r.id))];
}

/**
 * A STOP (or START) from a number: the customer's contacts and property contacts with that cell phone stop (or start)
 * for themselves. STOP also takes back their agreement to texts about the service, on the record.
 */
export async function contactsReplied(companyId: string, e164: string, kw: "stop" | "start", at: Date) {
  const n = ten(e164);
  if (n.length < 10) return;
  const byText: ConsentBy = { source: "text" };
  const ks = await db.update(customerContacts).set({ textOptOutAt: kw === "stop" ? at : null, ...(kw === "stop" ? { textServiceAt: null } : {}) })
    .where(and(eq(customerContacts.companyId, companyId), sql`${digits10(customerContacts.phone)} = ${n}`))
    .returning({ id: customerContacts.id, customerId: customerContacts.customerId });
  const ps = await db.update(propertyContacts).set({ textOptOutAt: kw === "stop" ? at : null, ...(kw === "stop" ? { textServiceAt: null } : {}) })
    .where(and(eq(propertyContacts.companyId, companyId), sql`${digits10(propertyContacts.cellPhone)} = ${n}`))
    .returning({ id: propertyContacts.id, propertyId: propertyContacts.propertyId });
  if (kw !== "stop") return;
  // The agreements that STOP took back (an update can't say what was there before, so the record is read for them).
  for (const k of ks) {
    if (await hadAgreement({ customerContactId: k.id })) await recordConsent({ companyId, customerId: k.customerId, kind: "text_service", granted: false, by: byText, wording: "Replied STOP.", phone: e164, customerContactId: k.id });
  }
  for (const p of ps) {
    const customerId = await billToOf(db, companyId, p.propertyId);
    if (customerId && (await hadAgreement({ propertyContactId: p.id }))) await recordConsent({ companyId, customerId, propertyId: p.propertyId, kind: "text_service", granted: false, by: byText, wording: "Replied STOP.", phone: e164, propertyContactId: p.id });
  }
}

/** Whether a contact's last word on texts about the service was yes. */
async function hadAgreement(o: { customerContactId?: string; propertyContactId?: string }) {
  const col = o.customerContactId ? customerConsents.customerContactId : customerConsents.propertyContactId;
  const [last] = await db.select({ granted: customerConsents.granted }).from(customerConsents)
    .where(and(eq(col, (o.customerContactId ?? o.propertyContactId)!), eq(customerConsents.kind, "text_service")))
    .orderBy(desc(customerConsents.createdAt)).limit(1);
  return !!last?.granted;
}

/**
 * For a Send box: the customer's contacts and the property's (when there is one) who have a cell phone, each with
 * whether they agreed to texts about the service, whether the company holds those texts to people who agreed, and
 * whether the customer did themselves (the Send box asks first when they haven't, so it isn't overlooked).
 */
export async function textPicks(companyId: string, customerId: string, propertyId?: string | null) {
  const { serviceTextsHeld } = await import("./texting");
  const ks = await db.select().from(customerContacts).where(and(eq(customerContacts.companyId, companyId), eq(customerContacts.customerId, customerId))).orderBy(asc(customerContacts.sortOrder));
  const ps = propertyId ? await db.select().from(propertyContacts)
    .where(and(eq(propertyContacts.companyId, companyId), eq(propertyContacts.propertyId, propertyId), isNull(propertyContacts.endDate))).orderBy(asc(propertyContacts.sortOrder)) : [];
  const contacts = [
    ...ks.map((k) => ({ name: k.name, relation: k.relation ?? null, phone: toE164(k.phone), agreed: !!k.textServiceAt, optedOut: !!k.textOptOutAt })),
    ...ps.map((k) => ({ name: k.name, relation: k.relation, phone: toE164(k.cellPhone), agreed: !!k.textServiceAt, optedOut: !!k.textOptOutAt })),
  ].filter((k): k is typeof k & { phone: string } => !!k.phone);
  const [own] = await db.select({ at: customers.textServiceAt }).from(customers).where(and(eq(customers.id, customerId), eq(customers.companyId, companyId)));
  return { held: await serviceTextsHeld(companyId), agreed: !!own?.at, contacts };
}
