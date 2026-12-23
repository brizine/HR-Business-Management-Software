import { and, desc, eq, inArray, isNull, or, sql, type SQL } from "drizzle-orm";
import { customerName, formatAddress, formatPhone } from "@crewdesk/shared";
import { db } from "../db";
import { customers, properties, propertyAssignments } from "../db/schema";

/**
 * People and places that may already be in Crewdesk, looked up before a new one is added: the same phone number,
 * email, name or street address. Nothing here stops anyone adding the record; it's shown to whoever is typing, so a
 * second copy of someone isn't made by accident. One lookup for every form that adds a customer, a lead or a property
 * (the office forms, "New lead from this number" in Texts).
 */
export type CustomerMatch = { id: string; name: string; number: number; status: string; why: string; detail: string };
export type PropertyMatch = { id: string; address: string; label: string | null; status: string; why: string; who: { id: string; name: string; role: string }[] };

const clean = (v: string | undefined | null, max: number) => (v ?? "").trim().replace(/\s+/g, " ").slice(0, max);
const esc = (v: string) => v.replace(/[%_\\]/g, (m) => `\\${m}`);
const ten = (v: string | undefined | null) => (v ?? "").replace(/\D/g, "").slice(-10);
const zip5 = (v: string | undefined | null) => (v ?? "").replace(/\D/g, "").slice(0, 5);
/** An id as it arrives in a query: anything else is ignored rather than handed to the database. */
export const asId = (v: string | undefined | null) => (/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(v ?? "") ? (v as string) : undefined);

/** A street as it's compared: lower case, no dots, commas or #, single spaces. */
export const plainStreet = (street: string | undefined | null) => clean(street, 200).toLowerCase().replace(/[.,#]/g, "").replace(/\s+/g, " ").trim();
const streetSql = (col: SQL | typeof properties.street) => sql`lower(regexp_replace(regexp_replace(trim(${col}), '[.,#]', '', 'g'), '\\s+', ' ', 'g'))`;

/**
 * What a street is looked up by: its number and the first real word of its name ("123 main" for "123 Main St",
 * "123 n main" for "123 N. Main Street"), so St and Street, or a unit typed after it, still find each other. Null
 * until that much has been typed.
 */
export function streetKey(street: string | undefined | null): string | null {
  const words = plainStreet(street).split(" ").filter(Boolean);
  if (!/^\d+[a-z]?$/.test(words[0] ?? "")) return null;
  const key = [words[0]];
  for (const w of words.slice(1, 4)) {
    key.push(w);
    if (w.length >= 3) return key.join(" ");
  }
  return null;
}
/** Streets that are that address: the key and nothing more, or the key and more words ("123 main" finds "123 main st", not "123 mainland dr"). */
const atStreet = (key: string) => or(sql`${streetSql(properties.street)} = ${key}`, sql`${streetSql(properties.street)} like ${`${esc(key)} %`}`)!;
/** A ZIP that is known on both sides and differs means a different place. */
const zipFits = (zip: string) => (zip.length === 5 ? sql`(coalesce(${properties.zip}, '') = '' or left(${properties.zip}, 5) = ${zip})` : undefined);

export type CustomerLookup = {
  phone?: string; altPhone?: string; email?: string; billingEmail?: string; first?: string; last?: string; company?: string;
  street?: string; zip?: string;
  /** A customer to leave out (the one being changed). */
  except?: string;
};

/** Customers who may already be this person: up to 8, the surest reason first (phone, email, name, then address). */
export async function customerMatches(companyId: string, q: CustomerLookup): Promise<CustomerMatch[]> {
  const phones = [...new Set([ten(q.phone), ten(q.altPhone)].filter((d) => d.length === 10))];
  const emails = [...new Set([clean(q.email, 200).toLowerCase(), clean(q.billingEmail, 200).toLowerCase()].filter((e) => /^[^@\s]+@[^@\s]+$/.test(e)))];
  const first = clean(q.first, 80).toLowerCase(), last = clean(q.last, 80).toLowerCase(), company = clean(q.company, 160).toLowerCase();
  const key = streetKey(q.street);
  const cols = { id: customers.id, number: customers.number, kind: customers.kind, firstName: customers.firstName, lastName: customers.lastName, companyName: customers.companyName, status: customers.status, phone: customers.phone, email: customers.email };
  type Row = { id: string; number: number; kind: string; firstName: string | null; lastName: string | null; companyName: string | null; status: string; phone: string | null; email: string | null };
  const found = new Map<string, CustomerMatch>();
  const add = (rows: Row[], why: string, detail?: (c: Row) => string | undefined) => {
    for (const c of rows) if (!found.has(c.id) && found.size < 8) found.set(c.id, { id: c.id, name: customerName(c), number: c.number, status: c.status, why, detail: detail?.(c) ?? (c.phone ? formatPhone(c.phone) : c.email ?? "") });
  };
  const mine = and(eq(customers.companyId, companyId), q.except ? sql`${customers.id} <> ${q.except}` : undefined);
  // Active people before inactive ones, then the newest.
  const newest = [sql`${customers.status} = 'cancelled'`, desc(customers.createdAt)] as const;
  const digits = (col: SQL) => sql`right(regexp_replace(coalesce(${col}, ''), '\\D', '', 'g'), 10)`;
  if (phones.length) {
    add(await db.select(cols).from(customers).where(and(mine, or(
      inArray(digits(sql`${customers.phone}`), phones), inArray(digits(sql`${customers.altPhone}`), phones),
      sql`exists (select 1 from customer_contacts k where k.customer_id = "customers"."id" and (${inArray(digits(sql`k.phone`), phones)} or ${inArray(digits(sql`k.other_phone`), phones)}))`,
    ))).orderBy(...newest).limit(4), "Same phone number");
  }
  if (emails.length) {
    const hit = (c: Row) => emails.find((e) => e === (c.email ?? "").toLowerCase()) ?? emails[0];
    add(await db.select(cols).from(customers).where(and(mine, or(inArray(sql`lower(${customers.email})`, emails), inArray(sql`lower(${customers.billingEmail})`, emails)))).orderBy(...newest).limit(4), "Same email", hit);
  }
  if (last.length >= 2) {
    add(await db.select(cols).from(customers).where(and(mine, sql`lower(${customers.lastName}) = ${last}`, first ? sql`lower(coalesce(${customers.firstName}, '')) like ${`${esc(first.slice(0, 3))}%`}` : undefined)).orderBy(...newest).limit(4), first ? "Same name" : "Same last name");
  }
  if (company.length >= 3) {
    add(await db.select(cols).from(customers).where(and(mine, sql`lower(trim(${customers.companyName})) = ${company}`)).orderBy(...newest).limit(4), "Same company name");
  }
  if (key) {
    const rows = await db.select({ ...cols, street: properties.street, city: properties.city }).from(propertyAssignments)
      .innerJoin(properties, eq(properties.id, propertyAssignments.propertyId)).innerJoin(customers, eq(customers.id, propertyAssignments.customerId))
      .where(and(mine, isNull(propertyAssignments.endDate), atStreet(key), zipFits(zip5(q.zip)))).orderBy(...newest).limit(4);
    const at = new Map(rows.map((r) => [r.id, [r.street, r.city].filter(Boolean).join(", ")]));
    add(rows, "Same service address", (c) => at.get(c.id));
  }
  return [...found.values()];
}

/**
 * Properties already at a street address, with who is on each now: up to 6, an exact match on the street first.
 * A property that was made inactive still counts (it may be the one to reactivate).
 */
export async function propertyMatches(companyId: string, q: { street?: string; zip?: string; except?: string }): Promise<PropertyMatch[]> {
  const key = streetKey(q.street);
  if (!key) return [];
  const typed = plainStreet(q.street);
  const rows = await db.select({ id: properties.id, street: properties.street, city: properties.city, state: properties.state, zip: properties.zip, name: properties.name, status: properties.status, plain: streetSql(properties.street) })
    .from(properties)
    .where(and(eq(properties.companyId, companyId), q.except ? sql`${properties.id} <> ${q.except}` : undefined, atStreet(key), zipFits(zip5(q.zip))))
    .orderBy(sql`${streetSql(properties.street)} <> ${typed}`, sql`${properties.status} = 'inactive'`, desc(properties.createdAt)).limit(6);
  if (!rows.length) return [];
  const people = await db.select({ propertyId: propertyAssignments.propertyId, role: propertyAssignments.role, c: customers }).from(propertyAssignments)
    .innerJoin(customers, eq(customers.id, propertyAssignments.customerId))
    .where(and(inArray(propertyAssignments.propertyId, rows.map((r) => r.id)), isNull(propertyAssignments.endDate)));
  return rows.map((r) => ({
    id: r.id, address: formatAddress(r), label: r.name, status: r.status,
    why: r.plain === typed ? "Same street address" : "Similar street address",
    who: people.filter((p) => p.propertyId === r.id).sort((a, b) => (a.role === "bill_to" ? 0 : 1) - (b.role === "bill_to" ? 0 : 1)).map((p) => ({ id: p.c.id, name: customerName(p.c), role: p.role })),
  }));
}
