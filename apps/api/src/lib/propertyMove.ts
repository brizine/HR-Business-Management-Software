/**
 * Moving a property to another customer, two ways:
 *
 * - **correction** ("this property was on the wrong customer"): everything at the property goes with it: its
 *   work orders, packages, estimates, invoices and their payments, credits and prepayments, chemical records,
 *   notes; the wrong customer's time on it is erased, and the right customer is its bill-to from when the wrong one
 *   was. An import mistake, or a property added under the wrong name.
 * - **handover** ("changing who pays from now on"): the old customer keeps what they were invoiced, their payments
 *   and credits; the property's open work orders, running packages, open estimates and anything not yet invoiced
 *   go to the new customer, who is its bill-to from today (the old one's time on it ends yesterday, as history).
 *
 * Both say first exactly what would move (preview), and are for admins.
 */
import { sql } from "drizzle-orm";
import { customerName } from "@crewdesk/shared";
import { db } from "../db";
import { HttpError } from "./errors";
import { companyToday } from "./payRates";

export type MoveMode = "correction" | "handover";
type Row = Record<string, unknown>;
const rows = async <T = Row>(q: ReturnType<typeof sql>) => (await db.execute(q)).rows as T[];
const n = (k: number, one: string, many: string) => `${k} ${k === 1 ? one : many}`;

/** What's at the property for each customer, by table, with the handover subset. */
async function inventory(companyId: string, propertyId: string, fromId: string) {
  const c = async (q: ReturnType<typeof sql>) => Number((await rows<{ n: number }>(q))[0]?.n ?? 0);
  const openVisits = await c(sql`select count(*)::int as n from visits where property_id = ${propertyId} and customer_id = ${fromId} and status in ('open','on_site','held')`);
  const allVisits = await c(sql`select count(*)::int as n from visits where property_id = ${propertyId} and customer_id = ${fromId}`);
  const livePackages = await c(sql`select count(*)::int as n from property_packages where property_id = ${propertyId} and customer_id = ${fromId} and status in ('active','paused','pending')`);
  const allPackages = await c(sql`select count(*)::int as n from property_packages where property_id = ${propertyId} and customer_id = ${fromId}`);
  const openEstimates = await c(sql`select count(*)::int as n from estimates where property_id = ${propertyId} and customer_id = ${fromId} and status in ('draft','sent','changes')`);
  const allEstimates = await c(sql`select count(*)::int as n from estimates where property_id = ${propertyId} and customer_id = ${fromId}`);
  const draftInvoices = await c(sql`select count(*)::int as n from invoices where property_id = ${propertyId} and customer_id = ${fromId} and status = 'draft'`);
  const allInvoices = await c(sql`select count(*)::int as n from invoices where property_id = ${propertyId} and customer_id = ${fromId}`);
  const openBalance = await c(sql`select coalesce(sum(total_cents - paid_cents - coalesce(credited_cents, 0)),0)::int as n from invoices where property_id = ${propertyId} and customer_id = ${fromId} and status in ('sent','partial')`);
  const payments = await c(sql`select count(*)::int as n from invoice_payments ip join invoices i on i.id = ip.invoice_id where i.property_id = ${propertyId} and i.customer_id = ${fromId}`);
  const credits = await c(sql`select count(*)::int as n from customer_credits where property_id = ${propertyId} and customer_id = ${fromId}`);
  const prepayments = await c(sql`select count(*)::int as n from prepayments where property_id = ${propertyId} and customer_id = ${fromId}`);
  const agreements = await c(sql`select count(*)::int as n from level_billing_agreements where property_id = ${propertyId} and customer_id = ${fromId}`);
  const chemRecords = await c(sql`select count(*)::int as n from application_records where property_id = ${propertyId} and customer_id = ${fromId}`);
  const invoicesOfOthers = await c(sql`select count(*)::int as n from invoices where property_id = ${propertyId} and customer_id <> ${fromId}`);
  return { openVisits, allVisits, livePackages, allPackages, openEstimates, allEstimates, draftInvoices, allInvoices, openBalance, payments, credits, prepayments, agreements, chemRecords, invoicesOfOthers };
}

async function people(companyId: string, propertyId: string, toId: string) {
  const [p] = await rows<{ id: string; street: string; city: string | null; zip: string | null; payment_method_id: string | null; billing_email: string | null }>(
    sql`select id, street, city, zip, payment_method_id, billing_email from properties where id = ${propertyId} and company_id = ${companyId}`);
  if (!p) throw new HttpError(404, "Property not found");
  const [to] = await rows<{ id: string; kind: string; first_name: string | null; last_name: string | null; company_name: string | null; email: string | null; status: string }>(
    sql`select id, kind, first_name, last_name, company_name, email, status from customers where id = ${toId} and company_id = ${companyId}`);
  if (!to) throw new HttpError(404, "Customer not found");
  const [bill] = await rows<{ id: string; customer_id: string; start_date: string }>(sql`select id, customer_id, start_date from property_assignments where property_id = ${propertyId} and role = 'bill_to' and end_date is null`);
  const from = bill ? (await rows<{ id: string; kind: string; first_name: string | null; last_name: string | null; company_name: string | null; email: string | null }>(
    sql`select id, kind, first_name, last_name, company_name, email from customers where id = ${bill.customer_id}`))[0] : null;
  const name = (c: { kind: string; first_name: string | null; last_name: string | null; company_name: string | null }) => customerName({ kind: c.kind, firstName: c.first_name, lastName: c.last_name, companyName: c.company_name });
  return { p, to: { ...to, name: name(to) }, bill, from: from ? { ...from, name: name(from) } : null };
}

/** What a move would do, in the office's words: nothing is changed. */
export async function movePreview(companyId: string, propertyId: string, toId: string, mode: MoveMode) {
  const { p, to, bill, from } = await people(companyId, propertyId, toId);
  if (!bill || !from) throw new HttpError(400, "Nobody is billed for this property yet: add the customer as its bill-to instead");
  if (from.id === to.id) throw new HttpError(400, `${to.name} is already its bill-to`);
  const i = await inventory(companyId, propertyId, from.id);
  const moves: string[] = [], stays: string[] = [], notes: string[] = [];
  if (mode === "correction") {
    if (i.allVisits) moves.push(`${n(i.allVisits, "work order", "work orders")} (${i.openVisits} still to do)`);
    if (i.allPackages) moves.push(`${n(i.allPackages, "package", "packages")}`);
    if (i.allEstimates) moves.push(`${n(i.allEstimates, "estimate", "estimates")}`);
    if (i.allInvoices) moves.push(`${n(i.allInvoices, "invoice", "invoices")}${i.openBalance ? ` ($${(i.openBalance / 100).toFixed(2)} still owed, which ${to.name} will owe)` : ""} and ${n(i.payments, "payment", "payments")} on them`);
    if (i.credits) moves.push(n(i.credits, "credit", "credits"));
    if (i.prepayments) moves.push(n(i.prepayments, "prepayment", "prepayments"));
    if (i.agreements) moves.push(n(i.agreements, "level billing agreement", "level billing agreements"));
    if (i.chemRecords) moves.push(n(i.chemRecords, "chemical application record", "chemical application records"));
    notes.push(`${from.name}'s time on the property is erased (it was never theirs); ${to.name} is its bill-to from ${bill.start_date}.`);
    notes.push(`Statements and balances change for both: ${from.name} no longer shows this property's invoices or payments; ${to.name} does.`);
  } else {
    if (i.openVisits) moves.push(`${n(i.openVisits, "open work order", "open work orders")} (they'll bill to ${to.name})`);
    if (i.livePackages) moves.push(`${n(i.livePackages, "running package", "running packages")} (its remaining rounds bill to ${to.name})`);
    if (i.openEstimates) moves.push(n(i.openEstimates, "open estimate", "open estimates"));
    if (i.draftInvoices) moves.push(n(i.draftInvoices, "draft invoice", "draft invoices"));
    if (i.allInvoices - i.draftInvoices) stays.push(`${n(i.allInvoices - i.draftInvoices, "invoice", "invoices")}${i.openBalance ? ` ($${(i.openBalance / 100).toFixed(2)} still owed)` : ""}, ${n(i.payments, "payment", "payments")} and ${n(i.credits, "credit", "credits")} stay with ${from.name}`);
    if (i.allVisits - i.openVisits) stays.push(`${n(i.allVisits - i.openVisits, "finished work order", "finished work orders")} stay in ${from.name}'s history (and in the property's)`);
    if (i.prepayments) stays.push(`${n(i.prepayments, "prepayment", "prepayments")} stay with ${from.name}; move money by hand if it should follow`);
    notes.push(`${from.name}'s time on the property ends yesterday (kept as history); ${to.name} is its bill-to from today.`);
  }
  if (p.payment_method_id) notes.push(`The card on file for this property is ${from.name}'s: it comes off the property. Add ${to.name}'s card if they pay that way.`);
  if (p.billing_email && from.email && p.billing_email.toLowerCase() === from.email.toLowerCase()) notes.push(`The property's bill-to email (${p.billing_email}) is ${from.name}'s: it's cleared.`);
  if (i.invoicesOfOthers) notes.push(`${n(i.invoicesOfOthers, "invoice", "invoices")} at this property under other customers are left alone.`);
  if (to.status === "lead") notes.push(`${to.name} is a lead; they become a customer with this property.`);
  return { property: { id: p.id, address: [p.street, p.city].filter(Boolean).join(", ") }, from: { id: from.id, name: from.name }, to: { id: to.id, name: to.name }, mode, moves, stays, notes };
}

/** Do it. Returns the preview it carried out, and the route ids that may need refreshing. */
export async function moveProperty(companyId: string, propertyId: string, toId: string, mode: MoveMode, byId: string) {
  const preview = await movePreview(companyId, propertyId, toId, mode);
  const { p, to, bill, from } = await people(companyId, propertyId, toId);
  if (!bill || !from) throw new HttpError(400, "Nobody is billed for this property yet");
  const today = await companyToday(companyId);
  await db.transaction(async (tx) => {
    const run = (q: ReturnType<typeof sql>) => tx.execute(q);
    const P = propertyId, F = from.id, T = to.id;
    if (mode === "correction") {
      for (const t of ["visits", "property_packages", "estimates", "invoices", "customer_credits", "prepayments", "level_billing_agreements", "application_records", "chemical_notices", "field_notes", "todos", "tag_events", "cancellations", "payment_setup_links", "portal_offer_views", "website_requests"]) {
        await run(sql`update ${sql.identifier(t)} set customer_id = ${T} where property_id = ${P} and customer_id = ${F}`);
      }
      // Payments sit on their invoices, so they follow them.
      await run(sql`update invoice_payments ip set customer_id = ${T} from invoices i where i.id = ip.invoice_id and i.property_id = ${P} and i.customer_id = ${T} and ip.customer_id = ${F}`);
      // The wrong customer was never on it; the right one is its bill-to from when the wrong one was.
      await run(sql`delete from property_assignments where property_id = ${P} and customer_id = ${F}`);
      await run(sql`update property_assignments set end_date = ${dayBefore(bill.start_date)} where property_id = ${P} and role = 'bill_to' and end_date is null and customer_id <> ${T}`);
      await run(sql`insert into property_assignments (company_id, property_id, customer_id, role, start_date) select ${companyId}, ${P}, ${T}, 'bill_to', ${bill.start_date}
        where not exists (select 1 from property_assignments where property_id = ${P} and customer_id = ${T} and role = 'bill_to' and end_date is null)`);
    } else {
      await run(sql`update visits set customer_id = ${T} where property_id = ${P} and customer_id = ${F} and status in ('open','on_site','held')`);
      await run(sql`update property_packages set customer_id = ${T} where property_id = ${P} and customer_id = ${F} and status in ('active','paused','pending')`);
      await run(sql`update estimates set customer_id = ${T} where property_id = ${P} and customer_id = ${F} and status in ('draft','sent','changes')`);
      await run(sql`update invoices set customer_id = ${T} where property_id = ${P} and customer_id = ${F} and status = 'draft'`);
      const end = dayBefore(today) < bill.start_date ? bill.start_date : dayBefore(today);
      await run(sql`update property_assignments set end_date = ${end} where property_id = ${P} and customer_id = ${F} and end_date is null`);
      await run(sql`insert into property_assignments (company_id, property_id, customer_id, role, start_date) values (${companyId}, ${P}, ${T}, 'bill_to', ${today})`);
    }
    // What the property kept of the old bill-to's for billing comes off.
    if (p.payment_method_id) await run(sql`update properties set payment_method_id = null where id = ${P} and payment_method_id in (select id from customer_payment_methods where customer_id <> ${T})`);
    if (p.billing_email && from.email && p.billing_email.toLowerCase() === from.email.toLowerCase()) await run(sql`update properties set billing_email = null where id = ${P}`);
    await run(sql`update properties set updated_at = now() where id = ${P}`);
    if (to.status === "lead") await run(sql`update customers set status = 'active', updated_at = now() where id = ${T}`);
    await run(sql`update properties set status = 'active', updated_at = now() where id = ${P} and status = 'lead'`);
  });
  return { ...preview, movedBy: byId };
}

const dayBefore = (d: string) => new Date(Date.parse(`${d}T12:00:00Z`) - 86_400_000).toISOString().slice(0, 10);
