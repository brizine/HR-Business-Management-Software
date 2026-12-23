/**
 * The owner deleting a customer or a property that has history: what goes with it, what stays, and what stops it.
 * Everything that goes is one item in the recycle bin, so it comes back together. Money on record (invoices, payments,
 * credits, prepayments, level billing) stops the delete: those are dealt with on their own first.
 */
import { sql } from "drizzle-orm";
import { customerName } from "@crewdesk/shared";
import { db } from "../db";
import { refreshRoutes, unrouteIn } from "./dispatch";
import { HttpError, notFound } from "./errors";
import { BinEntry } from "./recycleBin";

export interface DeletionPreview {
  name: string;
  /** What is deleted with it, with how many of each. */
  goes: { what: string; count: number }[];
  /** What is left in place, said in a sentence each. */
  stays: string[];
  /** Money on record. While there is any, it can't be deleted. */
  blockers: { what: string; count: number }[];
}
const n = (count: number, one: string, many: string) => `${count} ${count === 1 ? one : many}`;
const some = (list: { what: string; count: number }[]) => list.filter((g) => g.count > 0);
const count = async (q: ReturnType<typeof sql>) => ((await db.execute(q)).rows[0] as { n: number }).n;
const listed = (goes: { what: string; count: number }[]) => (goes.length ? `With ${goes.map((g) => `${g.count} ${g.what}`).join(", ")}` : "Nothing else was on it");
const blocked = (what: string, blockers: { what: string; count: number }[]) =>
  new HttpError(409, `This ${what} has money on record (${blockers.map((b) => `${b.count} ${b.what}`).join(", ")}) and can't be deleted. Use Make inactive instead, which keeps the history.`);

/** A customer: their own properties (ones no other customer is on), work orders, estimates, packages, notes and files go with them. */
export async function customerDeletion(companyId: string, customerId: string) {
  const [c] = (await db.execute(sql`select id, number, kind, first_name, last_name, company_name from customers where id = ${customerId} and company_id = ${companyId}`)).rows as { id: string; number: number; kind: string | null; first_name: string | null; last_name: string | null; company_name: string | null }[];
  if (!c) notFound("Customer");
  const name = customerName({ kind: c.kind, firstName: c.first_name, lastName: c.last_name, companyName: c.company_name });
  const propertyIds = ((await db.execute(sql`select distinct a.property_id as id from property_assignments a where a.customer_id = ${c.id}
    and not exists (select 1 from property_assignments o where o.property_id = a.property_id and o.customer_id <> ${c.id})`)).rows as { id: string }[]).map((r) => r.id);
  const shared = await count(sql`select count(distinct a.property_id)::int as n from property_assignments a where a.customer_id = ${c.id}
    and exists (select 1 from property_assignments o where o.property_id = a.property_id and o.customer_id <> ${c.id})`);
  const visitIds = ((await db.execute(sql`select id from visits where customer_id = ${c.id}`)).rows as { id: string }[]).map((r) => r.id);
  const of = (table: string) => count(sql`select count(*)::int as n from ${sql.identifier(table)} where customer_id = ${c.id}`);
  const goes = some([
    { what: propertyIds.length === 1 ? "property" : "properties", count: propertyIds.length },
    { what: visitIds.length === 1 ? "work order" : "work orders", count: visitIds.length },
    ...(await Promise.all(([["estimates", "estimate", "estimates"], ["property_packages", "package", "packages"], ["customer_notes", "note", "notes"], ["customer_files", "file", "files"], ["customer_contacts", "contact", "contacts"], ["customer_payment_methods", "saved card", "saved cards"]] as const)
      .map(async ([table, one, many]) => { const k = await of(table); return { what: k === 1 ? one : many, count: k }; }))),
  ]);
  const blockers = some(await Promise.all(([["invoices", "invoice", "invoices"], ["invoice_payments", "payment", "payments"], ["customer_credits", "credit", "credits"], ["prepayments", "prepayment", "prepayments"], ["level_billing_agreements", "level billing agreement", "level billing agreements"]] as const)
    .map(async ([table, one, many]) => { const k = await of(table); return { what: k === 1 ? one : many, count: k }; })));
  const stays = [
    "Texts, emails and calls with them stay in the inboxes, no longer filed under a customer.",
    "Chemical application records stay in the log.",
    ...(shared ? [`${n(shared, "property they share", "properties they share")} with another customer ${shared === 1 ? "stays" : "stay"}.`] : []),
  ];
  return { customer: c, propertyIds, visitIds, preview: { name: `Customer #${c.number}: ${name}`, goes, stays, blockers } satisfies DeletionPreview };
}

export async function deleteCustomerToBin(companyId: string, customerId: string, byId: string) {
  const d = await customerDeletion(companyId, customerId);
  if (d.preview.blockers.length) throw blocked("customer", d.preview.blockers);
  const routeIds = await db.transaction(async (tx) => {
    const un = await unrouteIn(tx, { visitIds: d.visitIds });
    const entry = new BinEntry(tx, { companyId, byId, kind: "customer", label: d.preview.name, detail: listed(d.preview.goes) });
    await entry.take("customers", [d.customer.id]);
    await entry.take("properties", d.propertyIds);
    await entry.save();
    return un.routeIds;
  });
  await refreshRoutes(companyId, routeIds);
  return { deleted: true, goes: d.preview.goes };
}

/** A property: its work orders, packages, contacts and notes for the tech go with it. Its customers stay. */
export async function propertyDeletion(companyId: string, propertyId: string) {
  const [p] = (await db.execute(sql`select id, street, city from properties where id = ${propertyId} and company_id = ${companyId}`)).rows as { id: string; street: string; city: string | null }[];
  if (!p) notFound("Property");
  const visitIds = ((await db.execute(sql`select id from visits where property_id = ${p.id}`)).rows as { id: string }[]).map((r) => r.id);
  const of = (table: string) => count(sql`select count(*)::int as n from ${sql.identifier(table)} where property_id = ${p.id}`);
  const goes = some([
    { what: visitIds.length === 1 ? "work order" : "work orders", count: visitIds.length },
    ...(await Promise.all(([["property_packages", "package", "packages"], ["property_contacts", "contact", "contacts"], ["tech_notes", "note for the tech", "notes for the tech"]] as const)
      .map(async ([table, one, many]) => { const k = await of(table); return { what: k === 1 ? one : many, count: k }; }))),
  ]);
  const blockers = some(await Promise.all(([["invoices", "invoice", "invoices"], ["prepayments", "prepayment", "prepayments"], ["customer_credits", "credit", "credits"], ["level_billing_agreements", "level billing agreement", "level billing agreements"]] as const)
    .map(async ([table, one, many]) => { const k = await of(table); return { what: k === 1 ? one : many, count: k }; })));
  const customersOn = await count(sql`select count(distinct customer_id)::int as n from property_assignments where property_id = ${p.id}`);
  const estimates = await of("estimates");
  const stays = [
    ...(customersOn ? [`${n(customersOn, "customer", "customers")} on it ${customersOn === 1 ? "stays" : "stay"}, no longer at this address.`] : []),
    ...(estimates ? [`${n(estimates, "estimate", "estimates")} for it ${estimates === 1 ? "stays" : "stay"}, without the address.`] : []),
    "Chemical application records stay in the log.",
  ];
  return { property: p, visitIds, preview: { name: `Property: ${[p.street, p.city].filter(Boolean).join(", ")}`, goes, stays, blockers } satisfies DeletionPreview };
}

export async function deletePropertyToBin(companyId: string, propertyId: string, byId: string) {
  const d = await propertyDeletion(companyId, propertyId);
  if (d.preview.blockers.length) throw blocked("property", d.preview.blockers);
  const routeIds = await db.transaction(async (tx) => {
    const un = await unrouteIn(tx, { visitIds: d.visitIds });
    const entry = new BinEntry(tx, { companyId, byId, kind: "property", label: d.preview.name, detail: listed(d.preview.goes) });
    await entry.take("visits", d.visitIds);
    await entry.take("properties", [d.property.id]);
    await entry.save();
    return un.routeIds;
  });
  await refreshRoutes(companyId, routeIds);
  return { deleted: true, goes: d.preview.goes };
}
