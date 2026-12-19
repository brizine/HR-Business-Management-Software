import { and, asc, eq, inArray, isNull, sql } from "drizzle-orm";
import { contactChannel, contactName, contactPhone, formatPhone, toE164, type FormOfContact, type MessageVars, type PropertyContactInput } from "@crewdesk/shared";
import { db } from "../db";
import { customers, propertyContacts } from "../db/schema";
import { emailTransport, isUndeliverable } from "./channels";
import { customerContactsToNotify, customersOnProperties } from "./contactTexting";
import { renderCustomerEmail } from "./customerMessages";
import { sendStaffText, serviceTextsHeld, textNumberFor } from "./texting";

/**
 * Contacts on a property who aren't customers (tenants and the like), and the service notifications the ticked ones
 * get for that property: the pre-visit notices, On my way and the notice after a chemical application. A customer's
 * own contacts ticked for service notifications (a spouse) get the same for the customer's properties. Nothing else is
 * sent to them by itself: no invoices, statements or marketing.
 */

export type PropertyContact = typeof propertyContacts.$inferSelect;
/** Someone besides the customer who gets service notifications: a property's contact, or one of a customer's own. */
export type NotifyContact = Pick<PropertyContact, "id" | "name" | "relation" | "firstName" | "lastName" | "nickname" | "email" | "cellPhone" | "homePhone" | "workPhone" | "otherPhone" | "formOfContact" | "textOptOutAt" | "textServiceAt"> & {
  kind: "property" | "customer";
};
type Company = Parameters<typeof renderCustomerEmail>[0]["company"];

/** The columns for a contact as the form sent it: the display name and the first number to show are kept alongside. */
export const contactColumns = (b: PropertyContactInput) => ({
  firstName: b.firstName ?? null, lastName: b.lastName ?? null, nickname: b.nickname ?? null, name: contactName(b),
  relation: b.relation, email: b.email ?? null, homePhone: b.homePhone ?? null, workPhone: b.workPhone ?? null, cellPhone: b.cellPhone ?? null, otherPhone: b.otherPhone ?? null,
  fax: b.fax ?? null, phone: contactPhone(b), formOfContact: b.formOfContact ?? null, birthday: b.birthday ?? null, notes: b.notes ?? null,
  notify: b.notify, startDate: b.startDate ?? null,
});

/**
 * Who besides the customers hears these properties' service notifications: the property contacts there now who are
 * ticked for them, and the contacts of the customers on those properties who are ticked (texted at their cell phone,
 * else emailed). Nobody twice, and not a contact who shares a customer's own number (the customer hears it already).
 */
export async function contactsToNotify(companyId: string, propertyIds: string[]): Promise<NotifyContact[]> {
  if (!propertyIds.length) return [];
  const own = await db.select().from(propertyContacts)
    .where(and(eq(propertyContacts.companyId, companyId), inArray(propertyContacts.propertyId, propertyIds), eq(propertyContacts.notify, true), isNull(propertyContacts.endDate)))
    .orderBy(asc(propertyContacts.sortOrder), asc(propertyContacts.createdAt));
  const customerIds = await customersOnProperties(companyId, propertyIds);
  const theirs = await customerContactsToNotify(companyId, customerIds);
  const numbers = new Set((customerIds.length ? await db.select({ phone: customers.phone, altPhone: customers.altPhone }).from(customers).where(inArray(customers.id, customerIds)) : [])
    .map((c) => textNumberFor(c)).filter(Boolean));
  const out: NotifyContact[] = own.map((k) => ({ ...k, kind: "property" as const }));
  const seen = new Set(out.flatMap((k) => [toE164(k.cellPhone), k.email?.toLowerCase()]).filter(Boolean));
  for (const k of theirs) {
    const cell = toE164(k.phone), email = k.email?.toLowerCase() ?? null;
    if ((cell && (numbers.has(cell) || seen.has(cell))) || (!cell && email && seen.has(email))) continue;
    if (cell) seen.add(cell);
    if (email) seen.add(email);
    const [first, ...rest] = k.name.trim().split(/\s+/);
    out.push({
      kind: "customer", id: k.id, name: k.name, relation: k.relation?.trim() || "Contact", firstName: first ?? null, lastName: rest.join(" ") || null, nickname: null,
      email: k.email, cellPhone: k.phone, homePhone: null, workPhone: null, otherPhone: k.otherPhone,
      // Texted at their cell phone when they have one, else emailed.
      formOfContact: k.phone ? "text" : k.email ? "email" : null, textOptOutAt: k.textOptOutAt, textServiceAt: k.textServiceAt,
    });
  }
  return out;
}

/** How many contacts on each property get its service notifications (properties with none are left out). */
export async function notifyContactCounts(companyId: string, propertyIds: string[]): Promise<Map<string, number>> {
  if (!propertyIds.length) return new Map();
  const rows = await db.select({ propertyId: propertyContacts.propertyId, n: sql<number>`count(*)::int` }).from(propertyContacts)
    .where(and(eq(propertyContacts.companyId, companyId), inArray(propertyContacts.propertyId, propertyIds), eq(propertyContacts.notify, true), isNull(propertyContacts.endDate)))
    .groupBy(propertyContacts.propertyId);
  return new Map(rows.map((r) => [r.propertyId, r.n]));
}

/** A contact's own fill-ins: their name where a customer's would go. They have no balance or customer number. */
export const contactVars = (c: Pick<NotifyContact, "firstName" | "nickname" | "name" | "lastName">, company: Company): MessageVars => ({
  first_name: c.firstName?.trim() || c.nickname?.trim() || c.name, last_name: c.lastName ?? "", name: c.name, company: company.name, company_phone: company.phone ?? "",
});

/** "Tina Tenant (tenant)": who a notice went to, for the office. */
export const contactLabel = (c: Pick<NotifyContact, "name" | "relation">) => `${c.name} (${c.relation.toLowerCase()})`;

/** What happened to one notification. "call": they're reached by phone, so the office calls them. */
export type Reached = { channel: FormOfContact | null; status: "sent" | "failed" | "skipped" | "call"; to: string | null; detail: string | null };

/**
 * Sends one service notification to a contact the way they're reached: their form of contact when
 * they have what it needs, else email, then a text to their cell. Someone reached only by a phone
 * call isn't sent anything; the office is told to call.
 */
export async function reachContact(companyId: string, c: NotifyContact, company: Company, m: { subject: string; body: string; text: string; ready?: { html: string; text: string } }, o: { by: string | null; source: "office" | "automation" }): Promise<Reached> {
  let channel = contactChannel(c);
  if (!channel) return { channel: null, status: "skipped", to: null, detail: `${c.name} has no email address or phone number` };
  // A company that holds texts about the service to people who agreed: without their agreement, an email if they have one.
  if (channel === "text" && !c.textOptOutAt && !c.textServiceAt && (await serviceTextsHeld(companyId))) {
    if (!c.email) return { channel, status: "skipped", to: c.cellPhone, detail: `${c.name} hasn't agreed to texts about the service (switch on Agreed to texts beside them once they've said yes)` };
    channel = "email";
  }
  if (channel === "call") {
    const phone = contactPhone(c)!;
    return { channel, status: "call", to: phone, detail: `${c.name} is reached by phone: call ${formatPhone(phone)}` };
  }
  if (channel === "text") {
    if (c.textOptOutAt) return { channel, status: "skipped", to: c.cellPhone, detail: `${c.name} replied STOP, so they can't be texted until they reply START` };
    const s = await sendStaffText(companyId, c.cellPhone, m.text, { by: o.by, source: o.source });
    return { channel, status: s.sent ? "sent" : s.skipped ? "skipped" : "failed", to: c.cellPhone, detail: s.sent ? null : s.skipped ?? s.error ?? null };
  }
  const to = c.email!.trim();
  if (isUndeliverable(to)) return { channel, status: "skipped", to, detail: "That address can't get email" };
  if (!emailTransport()) return { channel, status: "skipped", to, detail: "Email isn't set up on the server" };
  // A service notice about the address they live or work at: no unsubscribe link (untick them on the property instead).
  // A template already filled in for them (a day-change message), or plain words with {first_name} and the like.
  const msg = m.ready ? { subject: m.subject, html: m.ready.html, text: m.ready.text } : renderCustomerEmail({ company, subject: m.subject, body: m.body, vars: contactVars(c, company) });
  try {
    await emailTransport()!.send({ to, subject: msg.subject, text: msg.text, html: msg.html, fromName: company.name, replyTo: company.email ?? undefined });
    return { channel, status: "sent", to, detail: null };
  } catch (e) {
    return { channel, status: "failed", to, detail: (e as Error).message.slice(0, 500) };
  }
}
