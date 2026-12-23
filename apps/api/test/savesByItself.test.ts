/**
 * Customer Info and Property Info save one change at a time: a box by itself, or the boxes that belong together (a
 * name, an address). Only what is named is changed, on the record as it stands; a change is refused only for what it
 * would itself leave wrong; `was` is what the boxes held, ready to send back (Undo).
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { FastifyInstance } from "fastify";
import { buildApp } from "../src/app";
import { pool } from "../src/db";
import { setEmailTransport } from "../src/lib/channels";
import { flushNotifications, setPushTransport } from "../src/lib/notify";

let app: FastifyInstance;
const suffix = Date.now();
const email = (n: string) => `${n}-${suffix}@savesitself.test`;
const T: Record<string, string> = {};
const ID: Record<string, string> = {};

async function call(method: string, url: string, who: string, payload?: unknown) {
  const res = await app.inject({ method: method as never, url, payload: payload as never, headers: { authorization: `Bearer ${T[who]}` } });
  let body: any = null;
  try { body = res.json(); } catch { body = res.rawPayload; }
  return { status: res.statusCode, body };
}
const one = async (sql: string, params: unknown[] = []) => (await pool.query(sql, params)).rows[0];
const customer = (id = ID.cust) => one(`select * from customers where id = $1`, [id]);
const property = (id = ID.prop) => one(`select * from properties where id = $1`, [id]);
const quick = (body: unknown, who = "owner", id = ID.cust) => call("PUT", `/customers/${id}/quick`, who, body);
const pquick = (body: unknown, who = "owner", id = ID.prop) => call("PUT", `/properties/${id}/quick`, who, body);
/** Why it was refused: the server's own words, or the first rule a box broke. */
const why = (r: { body: any }) => (r.body?.issues?.[0]?.message ?? r.body?.error ?? "") as string;

beforeAll(async () => {
  setPushTransport({ send: async (m) => m.map(() => ({ status: "ok" as const, id: "x" })) });
  setEmailTransport({ send: async () => {} });
  app = await buildApp({ logger: false });
  T.owner = (await app.inject({ method: "POST", url: "/auth/signup", payload: { companyName: "Saves Itself Co", firstName: "Olive", lastName: "Owner", email: email("owner"), password: "password123" } })).json().token;
  await call("PUT", "/auth/policy", "owner", { twoFactorRequiredFor: "none" });
  ID.tech = (await call("POST", "/employees", "owner", { firstName: "tech", lastName: "Person", email: email("tech"), password: "password123", role: "employee" })).body.id;
  T.tech = (await app.inject({ method: "POST", url: "/auth/login", payload: { email: email("tech"), password: "password123" } })).json().token;
  ID.co = (await one(`select company_id from employees where id = $1`, [ID.tech])).company_id;
  const made = await call("POST", "/customers", "owner", {
    firstName: "John", lastName: "Hale", email: email("john"), phone: "405-555-0101", delivery: ["email"],
    property: { street: "201 W Gray St", city: "Norman", zip: "73069", lawnSqFt: 10000 },
  });
  expect(made.status, JSON.stringify(made.body).slice(0, 200)).toBeLessThan(300);
  ID.cust = made.body.id;
  ID.prop = (await call("GET", `/customers/${ID.cust}`, "owner")).body.properties[0].id;
});

afterAll(async () => {
  await flushNotifications();
  await app.close();
  await pool.end();
});

describe("Customer Info: one change at a time", () => {
  it("a first name alone: the last name and everything else stay", async () => {
    const before = await customer();
    const r = await quick({ change: { firstName: "Mary" } });
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    expect(r.body).toMatchObject({ name: "Mary Hale", was: { firstName: "John" } });
    const after = await customer();
    expect(after).toMatchObject({ first_name: "Mary", last_name: "Hale", email: before.email, phone: before.phone, delivery: before.delivery });
    // Undo: what it held goes back the same way.
    expect((await quick({ change: r.body.was })).body.name).toBe("John Hale");
  });

  it("a name as one change: title, first and last together", async () => {
    const r = await quick({ change: { title: "Mrs.", firstName: "Mary", lastName: "Hale-Reed" } });
    expect(r.body.was).toEqual({ title: "", firstName: "John", lastName: "Hale" });
    expect(await customer()).toMatchObject({ title: "Mrs.", first_name: "Mary", last_name: "Hale-Reed" });
    await quick({ change: r.body.was });
    expect(await customer()).toMatchObject({ title: null, first_name: "John", last_name: "Hale" });
  });

  it("only the box named is touched: a page opened a while ago can't put old details back", async () => {
    await quick({ change: { altPhone: "405-555-0199" } });          // a coworker's change
    await quick({ change: { county: "Cleveland" } });               // mine, from a page that still shows no other phone
    expect(await customer()).toMatchObject({ alt_phone: "(405) 555-0199", county: "Cleveland" });
    // A box sent blank is cleared.
    await quick({ change: { altPhone: "", county: "" } });
    expect(await customer()).toMatchObject({ alt_phone: null, county: null });
  });

  it("something else wrong on the record doesn't stop a change", async () => {
    // As an import can leave it: a state that isn't two letters, a short ZIP, Paper ticked with no billing address.
    await pool.query(`update customers set billing_state = 'Oklahoma', billing_zip = '7306', delivery = '{email,paper}' where id = $1`, [ID.cust]);
    expect((await call("PUT", `/customers/${ID.cust}`, "owner", { firstName: "John", lastName: "Hale", email: email("john"), delivery: ["email", "paper"], billingState: "Oklahoma", billingZip: "7306" })).status).toBe(400); // the whole-record save is refused
    expect((await quick({ change: { source: "Neighbor" } })).status).toBe(200);
    expect((await quick({ change: { phone: "405-555-0102" } })).status).toBe(200);
    expect(await customer()).toMatchObject({ source: "Neighbor", phone: "(405) 555-0102", billing_state: "Oklahoma", billing_zip: "7306" });
    await pool.query(`update customers set billing_state = 'OK', billing_zip = null, delivery = '{email}' where id = $1`, [ID.cust]);
  });

  it("a change is refused for what it would itself leave wrong, and says what to do first", async () => {
    // Their invoices go by email: the email can't be emptied.
    const r = await quick({ change: { email: "" } });
    expect(r.status).toBe(400);
    expect(r.body.error).toMatch(/invoices go by email.*Untick Email under Invoice delivery first/);
    expect((await customer()).email).toBe(email("john"));
    // With a bill to email on file there is still somewhere to send to, so it can.
    expect((await quick({ change: { billingEmail: email("office") } })).status).toBe(200);
    expect((await quick({ change: { email: "" } })).status).toBe(200);
    await quick({ change: { email: email("john"), billingEmail: "" } });
    // Nobody is left without a name; a business needs its name.
    expect((await quick({ change: { firstName: "", lastName: "" } })).body.error).toBe("They need a name or a company name.");
    expect((await quick({ change: { kind: "commercial" } })).body.error).toMatch(/business or HOA needs its name/);
    expect((await quick({ change: { kind: "commercial", companyName: "Hale Farms" } })).status).toBe(200);
    expect(await customer()).toMatchObject({ kind: "commercial", company_name: "Hale Farms" });
    await quick({ change: { kind: "residential", companyName: "" } });
  });

  it("a billing address is one change: a bad ZIP saves none of it", async () => {
    const bad = await quick({ change: { billingStreet: "5 Oak Ln", billingCity: "Norman", billingState: "ok", billingZip: "7306" } });
    expect(bad.status).toBe(400);
    expect(why(bad)).toMatch(/5-digit ZIP/);
    expect((await customer()).billing_street).toBeNull();
    const ok = await quick({ change: { billingStreet: "5 Oak Ln", billingCity: "Norman", billingState: "ok", billingZip: "73069" } });
    expect(ok.status, JSON.stringify(ok.body)).toBe(200);
    expect(await customer()).toMatchObject({ billing_street: "5 Oak Ln", billing_city: "Norman", billing_state: "OK", billing_zip: "73069" });
    // Only the street changes: city, state and ZIP stay.
    await quick({ change: { billingStreet: "9 Elm St" } });
    expect(await customer()).toMatchObject({ billing_street: "9 Elm St", billing_city: "Norman", billing_state: "OK", billing_zip: "73069" });
  });

  it("a new cell phone ends the agreements to texts (they were for the old number); Undo puts the number back, not the agreements", async () => {
    await pool.query(`update customers set text_offers_at = now(), text_service_at = now() where id = $1`, [ID.cust]);
    const consents = async () => (await one(`select count(*)::int as n from customer_consents where customer_id = $1 and granted = false`, [ID.cust])).n;
    const before = await consents();
    const r = await quick({ change: { phone: "405-555-0177" } });
    expect(r.status).toBe(200);
    expect(await customer()).toMatchObject({ phone: "(405) 555-0177", text_offers_at: null, text_service_at: null });
    expect(await consents()).toBe(before + 2);
    await quick({ change: r.body.was });
    expect(await customer()).toMatchObject({ phone: r.body.was.phone, text_offers_at: null, text_service_at: null });
  });

  it("the invoice boxes under Show more, each by itself", async () => {
    expect((await quick({ change: { taxExempt: true, taxExemptNumber: "EX-77" } })).status).toBe(200);
    expect(await customer()).toMatchObject({ tax_exempt: true, tax_exempt_number: "EX-77" });
    await quick({ change: { taxExempt: false } });
    expect(await customer()).toMatchObject({ tax_exempt: false, tax_exempt_number: null });
    await quick({ change: { termsDays: 15 } });
    await quick({ change: { discountPercent: 5 } });
    await quick({ change: { taxRate: 8.5 } });
    await quick({ change: { poRequired: true } });
    await quick({ change: { invoiceNotes: "Bill to the HOA office." } });
    expect(await customer()).toMatchObject({ terms_days: 15, po_required: true, invoice_notes: "Bill to the HOA office." });
    expect(Number((await customer()).discount_percent)).toBe(5);
    expect(Number((await customer()).tax_rate)).toBe(8.5);
    // Blank goes back to the company's usual.
    const r = await quick({ change: { termsDays: "", taxRate: "", discountPercent: "" } });
    expect(r.body.was).toMatchObject({ termsDays: 15 });
    expect(await customer()).toMatchObject({ terms_days: null, tax_rate: null });
    expect(Number((await customer()).discount_percent)).toBe(0);
    expect((await quick({ change: { termsDays: 900 } })).status).toBe(400);
  });

  it("a tag is put on or taken off the list as it stands", async () => {
    const tag = async (name: string) => (await call("POST", "/crm/tags", "owner", { name, color: "blue" })).body.id as string;
    const [a, b] = [await tag(`VIP ${suffix}`), await tag(`Gate ${suffix}`)];
    expect((await quick({ tag: { id: a, on: true } })).body.tagIds).toEqual([a]);
    // From a page that still shows no tags: the first one is not lost.
    expect((await quick({ tag: { id: b, on: true } })).body.tagIds).toEqual([a, b]);
    expect((await quick({ tag: { id: a, on: false } })).body.tagIds).toEqual([b]);
    expect((await quick({ tag: { id: "00000000-0000-4000-8000-000000000000", on: true } })).status).toBe(400);
    ID.tag = b;
  });

  it("a lead becomes a customer, and their properties follow", async () => {
    const lead = (await call("POST", "/customers", "owner", { firstName: "Lena", lastName: "Lead", email: email("lena"), status: "lead", delivery: ["email"], property: { street: "77 Pine St", city: "Norman", zip: "73069" } })).body.id;
    const prop = (await call("GET", `/customers/${lead}`, "owner")).body.properties[0].id;
    expect((await property(prop)).status).toBe("lead");
    expect((await quick({ change: { status: "active" } }, "owner", lead)).status).toBe(200);
    expect((await customer(lead)).status).toBe("active");
    expect((await property(prop)).status).toBe("active");
  });

  it("one change at a time, only boxes that save this way, and not for someone without the access", async () => {
    expect((await quick({ change: { county: "X" }, notes: "y" })).status).toBe(400);
    expect((await quick({ change: {} })).status).toBe(400);
    expect((await quick({ change: { delivery: ["text"] } })).status).toBe(400);
    expect(why(await quick({ change: { email: "not-an-email" } }))).toMatch(/valid email/);
    expect((await quick({ change: { county: "X" } }, "tech")).status).toBe(403);
    // The ticks still save as they did.
    expect((await quick({ preferredContact: { method: "email", on: true } })).body.preferredContact).toEqual(["email"]);
    await quick({ preferredContact: { method: "email", on: false } });
  });

  it("other contacts: one added, one changed, one removed to the recycle bin, the rest left alone", async () => {
    const a = (await call("POST", `/customers/${ID.cust}/contacts`, "owner", { name: "Mary Hale", relation: "Spouse", phone: "405-555-0111", getsInvoices: true })).body;
    const b = (await call("POST", `/customers/${ID.cust}/contacts`, "owner", { name: "Pat Books", relation: "Accounts payable", email: email("pat") })).body;
    expect([a.name, b.name, b.sortOrder > a.sortOrder]).toEqual(["Mary Hale", "Pat Books", true]);
    expect((await call("POST", `/customers/${ID.cust}/contacts`, "owner", { name: "" })).status).toBe(400);
    // A new cell phone ends that contact's agreement to texts; the other contact is untouched.
    await pool.query(`update customer_contacts set text_service_at = now() where id = $1`, [a.id]);
    const changed = await call("PUT", `/customers/${ID.cust}/contacts/${a.id}`, "owner", { name: "Mary Hale", relation: "Spouse", phone: "405-555-0122", getsInvoices: true });
    expect(changed.body).toMatchObject({ id: a.id, phone: "(405) 555-0122", textServiceAt: null });
    expect(await one(`select name, email from customer_contacts where id = $1`, [b.id])).toEqual({ name: "Pat Books", email: email("pat") });
    expect((await call("PUT", `/customers/${ID.cust}/contacts/${ID.tech}`, "owner", { name: "Nobody" })).status).toBe(404);
    // Removed: to the recycle bin, and back.
    expect((await call("DELETE", `/customers/${ID.cust}/contacts/${b.id}`, "owner")).status).toBe(200);
    expect((await call("GET", `/customers/${ID.cust}`, "owner")).body.contacts.map((k: any) => k.name)).toEqual(["Mary Hale"]);
    const entry = (await call("GET", "/recycle-bin?kind=contact", "owner")).body.items[0];
    expect(entry).toMatchObject({ label: "Contact: Pat Books", detail: "Accounts payable of John Hale" });
    expect((await call("POST", `/recycle-bin/${entry.id}/restore`, "owner", {})).status).toBe(200);
    expect((await call("GET", `/customers/${ID.cust}`, "owner")).body.contacts.map((k: any) => k.name)).toEqual(["Mary Hale", "Pat Books"]);
  });

  it("a custom field is one value at a time: the others keep theirs", async () => {
    const field = async (name: string) => (await call("POST", "/custom-fields", "owner", { appliesTo: "customer", name, type: "text" })).body.id as string;
    const [f1, f2] = [await field("Referred by"), await field("Dog")];
    await call("PUT", `/custom-fields/values/customer/${ID.cust}`, "owner", { values: { [f1]: "Sam" } });
    await call("PUT", `/custom-fields/values/customer/${ID.cust}`, "owner", { values: { [f2]: "Rex" } });
    expect((await customer()).custom).toMatchObject({ [f1]: "Sam", [f2]: "Rex" });
    await call("PUT", `/custom-fields/values/customer/${ID.cust}`, "owner", { values: { [f1]: "" } });
    expect((await customer()).custom).toMatchObject({ [f2]: "Rex" });
    expect((await customer()).custom[f1] ?? null).toBeNull();
  });
});

describe("Property Info: one change at a time", () => {
  it("the label, the type and the tax rate, each by itself", async () => {
    const r = await pquick({ change: { name: "Rental A" } });
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    expect(r.body.was).toEqual({ name: "" });
    expect(r.body.property).toMatchObject({ name: "Rental A", street: "201 W Gray St" });
    await pquick({ change: { propertyType: "Commercial" } });
    await pquick({ change: { taxRate: 8.75 } });
    expect(await property()).toMatchObject({ name: "Rental A", property_type: "Commercial" });
    expect(Number((await property()).tax_rate)).toBe(8.75);
    await pquick({ change: { taxRate: "", name: "" } });
    expect(await property()).toMatchObject({ name: null, tax_rate: null, property_type: "Commercial" });
  });

  it("the address is one change: a new street keeps the city, state and ZIP", async () => {
    const r = await pquick({ change: { street: "305 W Gray St" } });
    expect(r.status).toBe(200);
    expect(r.body.was).toEqual({ street: "201 W Gray St" });
    expect(await property()).toMatchObject({ street: "305 W Gray St", city: "Norman", state: "OK", zip: "73069" });
    expect(why(await pquick({ change: { street: "" } }))).toMatch(/street address/);
    expect((await pquick({ change: { street: "1 Main", zip: "12" } })).status).toBe(400);
    expect((await property()).street).toBe("305 W Gray St");
    await pquick({ change: { street: "12 Elm Ave", city: "Moore", state: "ok", zip: "73160" } });
    expect(await property()).toMatchObject({ street: "12 Elm Ave", city: "Moore", state: "OK", zip: "73160" });
  });

  it("a tag put on or taken off, one change at a time, and not without the access", async () => {
    expect((await pquick({ tag: { id: ID.tag, on: true } })).body.property.tagIds).toEqual([ID.tag]);
    expect((await pquick({ tag: { id: ID.tag, on: false } })).body.property.tagIds).toEqual([]);
    expect((await pquick({ change: { name: "X" }, tag: { id: ID.tag, on: true } })).status).toBe(400);
    expect((await pquick({ change: { lawnSqFt: 5 } })).status).toBe(400);
    expect((await pquick({ change: { name: "X" } }, "tech")).status).toBe(403);
  });

  it("its own fields are one value at a time: a gate code alone leaves the notes and sizes as they are", async () => {
    const fields = (await call("GET", "/custom-fields?appliesTo=property", "owner")).body as { id: string; builtin: string | null }[];
    const id = (b: string) => fields.find((f) => f.builtin === b)!.id;
    const save = (values: Record<string, unknown>) => call("PUT", `/custom-fields/values/property/${ID.prop}`, "owner", { values });
    await save({ [id("notes")]: "Dog in the back yard." });
    await save({ [id("gateCode")]: "4411" });
    await save({ [id("frontSqFt")]: 3000 });
    expect(await property()).toMatchObject({ notes: "Dog in the back yard.", gate_code: "4411" });
    expect(Number((await property()).front_sq_ft)).toBe(3000);
    await save({ [id("gateCode")]: "" });
    expect(await property()).toMatchObject({ notes: "Dog in the back yard.", gate_code: null });
  });
});
