/** Customers and properties: adding, bill-to and resident assignments, tags, cancelling, permissions and sample customers. */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { FastifyInstance } from "fastify";
import { buildApp } from "../src/app";
import { eq } from "drizzle-orm";
import { db, pool } from "../src/db";
import { customers } from "../src/db/schema";
import { flushNotifications, setPushTransport } from "../src/lib/notify";

let app: FastifyInstance;
const suffix = Date.now();
const email = (n: string) => `${n}-${suffix}@crm.test`;
const T: Record<string, string> = {};
const ID: Record<string, string> = {};

async function call(method: string, url: string, who: string, payload?: unknown) {
  const res = await app.inject({ method: method as never, url, payload: payload as never, headers: { authorization: `Bearer ${T[who]}` } });
  return { status: res.statusCode, body: res.json() };
}

beforeAll(async () => {
  setPushTransport({ send: async (m) => m.map(() => ({ status: "ok" as const, id: "x" })) });
  app = await buildApp({ logger: false });
  const signup = await app.inject({ method: "POST", url: "/auth/signup", payload: { companyName: "CRM Co", firstName: "Olive", lastName: "Owner", email: email("owner"), password: "password123" } });
  T.owner = signup.json().token;
  await call("PUT", "/auth/policy", "owner", { twoFactorRequiredFor: "none" });
  for (const [who, role] of [["office", "manager"], ["tech", "employee"]] as const) {
    const e = await call("POST", "/employees", "owner", { firstName: who, lastName: "Person", email: email(who), password: "password123", role });
    ID[who] = e.body.id;
    T[who] = (await app.inject({ method: "POST", url: "/auth/login", payload: { email: email(who), password: "password123" } })).json().token;
  }
  // A second company, to prove nothing leaks between companies.
  const other = await app.inject({ method: "POST", url: "/auth/signup", payload: { companyName: "Other Co", firstName: "Otto", lastName: "Other", email: email("other"), password: "password123" } });
  T.other = other.json().token;
});

afterAll(async () => {
  await app.close();
  await flushNotifications();
  await pool.end();
});

describe("customers and properties", () => {
  it("only managers in Customers & billing can see customers; admins manage tags", async () => {
    expect((await call("GET", "/customers", "tech")).status).toBe(403);
    expect((await call("GET", "/customers", "office")).status).toBe(200);
    expect((await call("POST", "/crm/tags", "office", { name: "VIP" })).status).toBe(403);
    const vip = await call("POST", "/crm/tags", "owner", { name: "VIP", color: "purple" });
    expect(vip.body).toMatchObject({ name: "VIP", color: "purple" });
    ID.vip = vip.body.id;
    ID.dog = (await call("POST", "/crm/tags", "owner", { name: "Dog in yard", color: "orange" })).body.id;
    expect((await call("POST", "/crm/tags", "owner", { name: "vip" })).status).toBe(409);
  });

  it("adds a customer with their first property as bill-to; numbers count up from 1001", async () => {
    const c = await call("POST", "/customers", "office", {
      firstName: "Jane", lastName: "Example", email: "Jane@Example.com", phone: "405-555-0101", tagIds: [ID.vip],
      contacts: [{ name: "John Example", relation: "Spouse", email: "john@example.com", getsInvoices: true }],
      property: { street: "1201 Bluestem Dr", city: "Norman", zip: "73069", frontSqFt: 4200, backSqFt: 6800, tagIds: [ID.dog] },
    });
    expect(c.status).toBe(200);
    expect(c.body).toMatchObject({ number: 1001, name: "Jane Example", email: "jane@example.com", phone: "(405) 555-0101" });
    ID.jane = c.body.id;
    const detail = await call("GET", `/customers/${ID.jane}`, "office");
    expect(detail.body.contacts).toHaveLength(1);
    expect(detail.body.properties).toHaveLength(1);
    expect(detail.body.properties[0]).toMatchObject({ role: "bill_to", street: "1201 Bluestem Dr", lawnSqFt: 11000, endDate: null, tagIds: [ID.dog] });
    ID.bluestem = detail.body.properties[0].id;

    const second = await call("POST", "/customers", "office", { kind: "commercial", companyName: "Lee Rentals LLC", firstName: "Sam", lastName: "Lee", email: "sam@example.com" });
    expect(second.body).toMatchObject({ number: 1002, name: "Lee Rentals LLC" });
    ID.lee = second.body.id;
    const tenant = await call("POST", "/customers", "office", { firstName: "Tara", lastName: "Tenant", phone: "4055550103", delivery: ["text"] });
    ID.tara = tenant.body.id;

    const bad = await call("POST", "/customers", "office", { lastName: "Nomail", delivery: ["email"] });
    expect(bad.status).toBe(400);
    expect((await call("POST", "/customers", "office", { lastName: "X", email: "x@example.com", tagIds: ["00000000-0000-4000-8000-000000000000"] })).status).toBe(400);
  });

  it("Customer Info's save sends the whole customer: a cell phone or address emptied is cleared, the rest kept", async () => {
    const body = { firstName: "Jane", lastName: "Example", email: "jane@example.com", phone: "405-555-0101", billingStreet: "9 Oak St", billingCity: "Norman", billingZip: "73069", tagIds: [ID.vip],
      contacts: [{ name: "John Example", relation: "Spouse", email: "john@example.com", getsInvoices: true }] };
    expect((await call("PUT", `/customers/${ID.jane}`, "office", body)).body).toMatchObject({ phone: "(405) 555-0101", billingStreet: "9 Oak St" });
    // Blank boxes aren't sent: the phone and billing address left empty are cleared; email, tags and contacts stay.
    const { phone: _p, billingStreet: _s, billingCity: _c, billingZip: _z, ...rest } = body;
    const saved = await call("PUT", `/customers/${ID.jane}`, "office", rest);
    expect(saved.body).toMatchObject({ phone: null, billingStreet: null, billingCity: null, billingZip: null, email: "jane@example.com", tagIds: [ID.vip] });
    expect((await call("GET", `/customers/${ID.jane}`, "office")).body.contacts).toHaveLength(1);
    // Put the number back for the searches below.
    await call("PUT", `/customers/${ID.jane}`, "office", body);
  });

  it("lists and searches customers by name, phone, address, number and tag", async () => {
    const all = await call("GET", "/customers", "office");
    expect(all.body.total).toBe(3);
    expect(all.body.rows.map((r: { name: string }) => r.name)).toEqual(["Jane Example", "Lee Rentals LLC", "Tara Tenant"]);
    expect(all.body.rows[0]).toMatchObject({ propertyCount: 1, address: "1201 Bluestem Dr, Norman" });
    const q = async (s: string) => (await call("GET", `/customers?${s}`, "office")).body.rows.map((r: { name: string }) => r.name);
    expect(await q("q=jane%20ex")).toEqual(["Jane Example"]);
    expect(await q("q=555-0103")).toEqual(["Tara Tenant"]);
    expect(await q("q=bluestem")).toEqual(["Jane Example"]);
    expect(await q("q=1002")).toEqual(["Lee Rentals LLC"]);
    expect(await q(`tags=${ID.vip}`)).toEqual(["Jane Example"]);
    expect(await q(`notTags=${ID.vip}`)).toEqual(["Lee Rentals LLC", "Tara Tenant"]);
    expect((await call("GET", "/customers", "other")).body.total).toBe(0);
    expect((await call("GET", `/customers/${ID.jane}`, "other")).status).toBe(404);
  });

  it("a property gets a new bill-to (the old one ends, history kept) and residents", async () => {
    const p = await call("POST", "/properties", "office", { name: "Rental A", street: "215 Elm St", city: "Norman", zip: "73069", lawnSqFt: 6500, billToCustomerId: ID.jane, residentIds: [ID.tara] });
    expect(p.status).toBe(200);
    ID.elm = p.body.id;
    const moved = await call("POST", `/properties/${ID.elm}/assign`, "office", { customerId: ID.lee, role: "bill_to", startDate: "2099-06-01" });
    expect(moved.body).toMatchObject({ role: "bill_to", startDate: "2099-06-01", endDate: null });
    const detail = await call("GET", `/properties/${ID.elm}`, "office");
    const roles = detail.body.assignments.map((a: { name: string; role: string; endDate: string | null }) => [a.name, a.role, a.endDate]);
    expect(roles).toEqual(expect.arrayContaining([["Lee Rentals LLC", "bill_to", null], ["Tara Tenant", "resident", null], ["Jane Example", "bill_to", "2099-05-31"]]));
    // Assigning the same person again in the same role changes nothing.
    await call("POST", `/properties/${ID.elm}/assign`, "office", { customerId: ID.tara, role: "resident" });
    expect((await call("GET", `/properties/${ID.elm}`, "office")).body.assignments).toHaveLength(3);

    const tara = detail.body.assignments.find((a: { name: string }) => a.name === "Tara Tenant");
    const ended = await call("POST", `/properties/${ID.elm}/assignments/${tara.assignmentId}/end`, "office", { endDate: "2099-12-31" });
    expect(ended.body.endDate).toBe("2099-12-31");
    expect((await call("POST", `/properties/${ID.elm}/assignments/${tara.assignmentId}/end`, "office", {})).status).toBe(400);

    const list = await call("GET", "/properties?q=elm", "office");
    expect(list.body.rows[0]).toMatchObject({ street: "215 Elm St", billTo: { id: ID.lee, name: "Lee Rentals LLC" } });
    expect((await call("GET", "/properties?q=lee%20rentals", "office")).body.total).toBe(1);
  });

  it("filters properties by Map Code prefix and by the bill-to customer's tags", async () => {
    const elm = await call("GET", `/properties/${ID.elm}`, "office");
    const { id, assignments, measurement, cancellations, companyId, createdAt, updatedAt, createdById, sample, status, mapCodeManual, ...rest } = elm.body;
    const saved = await call("PUT", `/properties/${ID.elm}`, "office", { ...stripNulls(rest), mapCode: "801" });
    expect(saved.body).toMatchObject({ mapCode: "801", mapCodeManual: true });
    expect((await call("GET", "/properties?mapCode=80", "office")).body.total).toBe(1);
    expect((await call("GET", "/properties?mapCode=none", "office")).body.rows.map((r: { street: string }) => r.street)).toEqual(["1201 Bluestem Dr"]);
    expect((await call("GET", `/properties?customerTags=${ID.vip}`, "office")).body.rows.map((r: { street: string }) => r.street)).toEqual(["1201 Bluestem Dr"]);
    expect((await call("GET", `/properties?tags=${ID.dog}`, "office")).body.total).toBe(1);
  });

  it("a label, city, ZIP or note emptied on the property's form is cleared; one left out is kept", async () => {
    const elm = await call("GET", `/properties/${ID.elm}`, "office");
    const { id, assignments, measurement, cancellations, companyId, createdAt, updatedAt, createdById, sample, status, mapCodeManual, ...rest } = elm.body;
    const base = stripNulls(rest);
    const named = await call("PUT", `/properties/${ID.elm}`, "office", { ...base, name: "Rent house", gateCode: "1234", pets: "Big dog", notes: "Side gate" });
    expect(named.status, JSON.stringify(named.body)).toBe(200);
    expect(named.body).toMatchObject({ name: "Rent house", gateCode: "1234", pets: "Big dog", notes: "Side gate" });
    // Sent blank: cleared.
    const cleared = await call("PUT", `/properties/${ID.elm}`, "office", { ...base, name: "", gateCode: "  ", pets: "", notes: "Side gate", zip: "" });
    expect(cleared.status, JSON.stringify(cleared.body)).toBe(200);
    expect(cleared.body).toMatchObject({ name: null, gateCode: null, pets: null, notes: "Side gate", zip: null, street: "215 Elm St" });
    // Not sent at all (an older form): kept as it was.
    const { notes: _n, ...withoutNotes } = base;
    expect((await call("PUT", `/properties/${ID.elm}`, "office", { ...withoutNotes, zip: base.zip ?? "" })).body.notes).toBe("Side gate");
    // Put back as it was for the tests after.
    const back = await call("PUT", `/properties/${ID.elm}`, "office", { ...base, notes: base.notes ?? "", zip: base.zip ?? "" });
    expect(back.body).toMatchObject({ zip: rest.zip ?? null, notes: rest.notes ?? null, name: rest.name ?? null });
  });

  it("bulk tagging records who did it; tags can be merged", async () => {
    const r = await call("POST", "/crm/tags/apply", "office", { tagId: ID.vip, action: "add", customerIds: [ID.lee, ID.tara, ID.jane] });
    expect(r.body.changed).toBe(2);
    const hist = await call("GET", `/crm/tags/history?customerId=${ID.lee}`, "office");
    expect(hist.body[0]).toMatchObject({ tagId: ID.vip, action: "add", source: "bulk", byId: ID.office });
    const gold = (await call("POST", "/crm/tags", "owner", { name: "Gold" })).body.id;
    await call("POST", "/crm/tags/apply", "office", { tagId: gold, action: "add", customerIds: [ID.jane] });
    expect((await call("POST", `/crm/tags/${gold}/merge`, "owner", { intoId: ID.vip })).status).toBe(200);
    const jane = await call("GET", `/customers/${ID.jane}`, "office");
    expect(jane.body.tagIds).toEqual([ID.vip]);
    const tags = await call("GET", "/crm/tags", "office");
    expect(tags.body.find((t: { id: string }) => t.id === ID.vip)).toMatchObject({ customers: 3 });
  });

  it("cancelling needs a reason; the customer's billed properties are cancelled too; reactivating", async () => {
    const reasons = (await call("GET", "/crm/cancel-reasons", "office")).body;
    expect(reasons.map((r: { label: string }) => r.label)).toContain("Moved or sold the home");
    const moved = reasons.find((r: { label: string }) => r.label === "Moved or sold the home");
    const other = reasons.find((r: { label: string }) => r.label === "Other");
    expect((await call("POST", `/customers/${ID.jane}/cancel`, "office", {})).status).toBe(400);
    expect((await call("POST", `/customers/${ID.jane}/cancel`, "office", { reasonId: other.id })).status).toBe(400);
    const done = await call("POST", `/customers/${ID.jane}/cancel`, "office", { reasonId: moved.id, comment: "Sold in March" });
    expect(done.body).toMatchObject({ ok: true, propertiesCancelled: 1 });
    expect((await call("GET", `/properties/${ID.bluestem}`, "office")).body).toMatchObject({ status: "cancelled" });
    // Elm St's bill-to is Lee now, so it stays active.
    expect((await call("GET", `/properties/${ID.elm}`, "office")).body.status).toBe("active");
    expect((await call("GET", "/customers", "office")).body.rows.map((r: { name: string }) => r.name)).not.toContain("Jane Example");
    expect((await call("GET", "/customers?status=cancelled", "office")).body.rows.map((r: { name: string }) => r.name)).toEqual(["Jane Example"]);
    const detail = await call("GET", `/customers/${ID.jane}`, "office");
    expect(detail.body.cancellations[0]).toMatchObject({ reasonLabel: "Moved or sold the home", comment: "Sold in March", reactivatedAt: null });

    expect((await call("POST", `/customers/${ID.jane}/reactivate`, "office")).status).toBe(200);
    expect((await call("GET", `/customers/${ID.jane}`, "office")).body.cancellations[0].reactivatedAt).not.toBeNull();
    expect((await call("POST", `/properties/${ID.bluestem}/reactivate`, "office")).status).toBe(200);
  });

  it("customers with history can't be deleted, only cancelled; admins only", async () => {
    expect((await call("DELETE", `/customers/${ID.jane}`, "office")).status).toBe(403);
    expect((await call("DELETE", `/customers/${ID.jane}`, "owner")).status).toBe(409);
    const lead = await call("POST", "/customers", "office", { lastName: "Lead", email: "lead@example.com", status: "lead" });
    expect((await call("DELETE", `/customers/${lead.body.id}`, "owner")).status).toBe(200);
  });

  it("sample customers: ten accounts plus tenants, tagged Sample, removable in one go", async () => {
    expect((await call("POST", "/crm/sample-customers", "office")).status).toBe(403);
    const made = await call("POST", "/crm/sample-customers", "owner");
    expect(made.body.created).toBe(12);
    expect((await call("POST", "/crm/sample-customers", "owner")).status).toBe(409);
    expect((await call("GET", "/crm/sample-customers", "office")).body.count).toBe(12);
    const pm = (await call("GET", "/customers?q=prairie", "office")).body.rows[0];
    expect(pm).toMatchObject({ name: "Prairie Property Management", propertyCount: 3, sample: true });
    const rental = (await call("GET", "/properties?q=217%20elm", "office")).body.rows[0];
    const rentalDetail = await call("GET", `/properties/${rental.id}`, "office");
    expect(rentalDetail.body.assignments.map((a: { name: string; role: string }) => [a.name, a.role])).toEqual(expect.arrayContaining([["Lee Rentals LLC", "bill_to"], ["Ray Renter", "resident"]]));
    const removed = await call("DELETE", "/crm/sample-customers", "owner");
    expect(removed.body).toEqual({ customers: 12, properties: 14 });
    // Real customers are untouched.
    expect((await call("GET", "/customers?status=all", "office")).body.total).toBe(3);
  });
});

describe("a change made on the customer's page without Edit details", () => {
  const quick = (id: string, body: unknown, who = "office") => call("PUT", `/customers/${id}/quick`, who, body);
  const row = async (id: string) => (await db.select().from(customers).where(eq(customers.id, id)))[0];
  let id = "";

  beforeAll(async () => {
    const c = await call("POST", "/customers", "office", { firstName: "Tilly", lastName: "Tick", email: "tilly@example.com", phone: "405-555-0177", billingStreet: "4 Save St", billingCity: "Norman", billingZip: "73069", delivery: ["paper"] });
    expect(c.status).toBe(200);
    id = c.body.id;
  });

  it("an invoice delivery tick changes that one box and answers with what is now saved", async () => {
    expect((await quick(id, { delivery: { method: "email", on: true } })).body).toMatchObject({ delivery: ["email", "paper"] });
    expect((await quick(id, { delivery: { method: "paper", on: false } })).body).toMatchObject({ delivery: ["email"] });
    // Ticking one already ticked, or unticking one that isn't, changes nothing and isn't an error.
    expect((await quick(id, { delivery: { method: "email", on: true } })).body.delivery).toEqual(["email"]);
    expect((await quick(id, { delivery: { method: "text", on: false } })).body.delivery).toEqual(["email"]);
    expect((await row(id)).delivery).toEqual(["email"]);
  });

  it("the last way can't be unticked, and a way with nowhere to send to can't be ticked; each says what to do", async () => {
    const last = await quick(id, { delivery: { method: "email", on: false } });
    expect(last.status).toBe(400);
    expect(last.body.error).toBe("Invoices need at least one way to go out. Tick the new way first, then untick this one.");
    await db.update(customers).set({ phone: null, altPhone: null }).where(eq(customers.id, id));
    const text = await quick(id, { delivery: { method: "text", on: true } });
    expect(text.status).toBe(400);
    expect(text.body.error).toBe("They have no cell phone on file. Add one with Edit details, then tick Text.");
    expect((await quick(id, { preferredContact: { method: "call", on: true } })).body.error).toMatch(/no phone number on file/);
    expect((await row(id)).delivery).toEqual(["email"]);
    await db.update(customers).set({ phone: "(405) 555-0177" }).where(eq(customers.id, id));
  });

  it("something else wrong on the record doesn't stop a tick, and nothing else on the record is saved again", async () => {
    // As many records came in from an import: mailed, with no billing address; a state spelled out; a short ZIP.
    await db.update(customers).set({ delivery: ["paper"], billingStreet: null, billingState: "Oklahoma", billingZip: "7306" }).where(eq(customers.id, id));
    // The whole-customer save refuses a record like this ...
    const whole = await call("PUT", `/customers/${id}`, "office", { firstName: "Tilly", lastName: "Tick", email: "tilly@example.com", phone: "405-555-0177", billingState: "Oklahoma", billingZip: "7306", delivery: ["paper", "email"] });
    expect(whole.status).toBe(400);
    // ... a tick doesn't: only the box being ticked needs somewhere to send to.
    expect((await quick(id, { delivery: { method: "email", on: true } })).body.delivery).toEqual(["email", "paper"]);
    expect((await quick(id, { delivery: { method: "paper", on: false } })).body.delivery).toEqual(["email"]);
    // Mail can't be ticked back on without an address.
    expect((await quick(id, { delivery: { method: "paper", on: true } })).body.error).toMatch(/no billing address on file/);
    // A change someone else made after this page was opened is still there.
    await db.update(customers).set({ altPhone: "(405) 555-0199", notes: "Gate on the left" }).where(eq(customers.id, id));
    await quick(id, { delivery: { method: "text", on: true } });
    expect(await row(id)).toMatchObject({ delivery: ["text", "email"], altPhone: "(405) 555-0199", notes: "Gate on the left", billingState: "Oklahoma", billingZip: "7306" });
  });

  it("two ticks sent together both count", async () => {
    await db.update(customers).set({ delivery: ["paper"], billingStreet: "4 Save St" }).where(eq(customers.id, id));
    const [a, b] = await Promise.all([quick(id, { delivery: { method: "email", on: true } }), quick(id, { delivery: { method: "text", on: true } })]);
    expect([a.status, b.status]).toEqual([200, 200]);
    expect((await row(id)).delivery).toEqual(["text", "email", "paper"]);
  });

  it("preferred contact ticks and the customer note save the same way; nothing ticked is allowed for contact", async () => {
    expect((await quick(id, { preferredContact: { method: "call", on: true } })).body.preferredContact).toEqual(["call"]);
    expect((await quick(id, { preferredContact: { method: "text", on: true } })).body.preferredContact).toEqual(["text", "call"]);
    expect((await quick(id, { preferredContact: { method: "text", on: false } })).body.preferredContact).toEqual(["call"]);
    expect((await quick(id, { preferredContact: { method: "call", on: false } })).body.preferredContact).toEqual([]);
    expect((await quick(id, { notes: "  Prefers mornings  " })).body.notes).toBe("Prefers mornings");
    expect((await quick(id, { notes: "" })).body.notes).toBeNull();
    expect((await row(id)).delivery).toEqual(["text", "email", "paper"]);
  });

  it("one change at a time, by someone who manages customers, in their own company", async () => {
    expect((await quick(id, { delivery: { method: "email", on: true }, notes: "x" })).status).toBe(400);
    expect((await quick(id, {})).status).toBe(400);
    expect((await quick(id, { delivery: { method: "fax", on: true } })).status).toBe(400);
    expect((await quick(id, { notes: "x" }, "tech")).status).toBe(403);
    expect((await quick(id, { notes: "x" }, "other")).status).toBe(404);
  });
});

/** Drops nulls so a GET result can be sent back as an update. */
function stripNulls(o: Record<string, unknown>) {
  return Object.fromEntries(Object.entries(o).filter(([, v]) => v != null));
}
