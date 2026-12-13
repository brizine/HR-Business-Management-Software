/**
 * Finding who is left out of an automation: the "Automation turned off" filter on the Customers list (the
 * customer's own switch, a property's, either, or neither), the same on the Properties list, the names the
 * lists show, the counts on Resources → Automations, and the tidy-up when an automation is deleted.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { FastifyInstance } from "fastify";
import { eq } from "drizzle-orm";
import { buildApp } from "../src/app";
import { db, pool } from "../src/db";
import { customers, properties } from "../src/db/schema";
import { flushNotifications } from "../src/lib/notify";

let app: FastifyInstance;
const suffix = Date.now();
const email = (n: string) => `${n}-${suffix}@autofilter.test`;
const T: Record<string, string> = {};
const ID: Record<string, string> = {};

async function call(method: string, url: string, who: string | null, payload?: unknown) {
  const res = await app.inject({ method: method as never, url, payload: payload as never, headers: who ? { authorization: `Bearer ${T[who]}` } : {} });
  let body: any = null;
  try { body = res.json(); } catch { body = res.rawPayload; }
  return { status: res.statusCode, body };
}
const cond = (key: string) => ({ key, tagIds: [], categoryIds: [], serviceIds: [] });
const act = (action: string, more: Record<string, unknown> = {}) => ({ waitMinutes: 0, action, templateId: null, employeeIds: [], tagId: null, todoTitle: null, ...more });
/** The Customers list with one "Automation turned off" rule: the names it finds, in order. */
const found = async (op: string, v?: string | null) => {
  const r = await call("GET", `/customers?status=all&limit=250&filters=${encodeURIComponent(JSON.stringify([{ f: "automationOff", op, v: v ?? null }]))}`, "office");
  expect(r.status, JSON.stringify(r.body)).toBe(200);
  return (r.body.rows as any[]).map((c) => c.name);
};
const row = async (name: string) => ((await call("GET", "/customers?status=all&limit=250", "office")).body.rows as any[]).find((c) => c.name === name);
/** The Properties list with a query: the streets it finds. */
const streets = async (query: string) => {
  const r = await call("GET", `/properties?status=all&limit=500&${query}`, "office");
  expect(r.status, JSON.stringify(r.body)).toBe(200);
  return (r.body.rows as any[]).map((p) => p.street);
};

beforeAll(async () => {
  app = await buildApp({ logger: false });
  const s = (await app.inject({ method: "POST", url: "/auth/signup", payload: { companyName: "Auto Filter Co", firstName: "Ava", lastName: "Owner", email: email("owner"), password: "password123" } })).json();
  T.owner = s.token;
  await call("PUT", "/auth/policy", "owner", { twoFactorRequiredFor: "none" });
  for (const [k, first, role] of [["office", "Olive", "manager"], ["tess", "Tess", "employee"]] as const) {
    await call("POST", "/employees", "owner", { firstName: first, lastName: "Staff", email: email(k), password: "password123", role });
    T[k] = (await app.inject({ method: "POST", url: "/auth/login", payload: { email: email(k), password: "password123" } })).json().token;
  }
  const mk = async (first: string, last: string, street?: string) => {
    const c = await call("POST", "/customers", "office", { firstName: first, lastName: last, email: email(first.toLowerCase()), ...(street ? { property: { street, city: "Norman", zip: "73069" } } : {}) });
    expect(c.status, JSON.stringify(c.body)).toBe(200);
    ID[first.toLowerCase()] = c.body.id;
    if (street) ID[`${first.toLowerCase()}Home`] = (await call("GET", `/customers/${c.body.id}`, "office")).body.properties[0].id;
  };
  await mk("Pat", "Pine", "10 Home St");
  await mk("Uma", "Upton", "30 Other St");
  await mk("Vic", "Vale", "40 Third St");
  await mk("Wes", "Wood");
  ID.rental = (await call("POST", "/properties", "office", { street: "20 Rental Rd", city: "Norman", zip: "73069", billToCustomerId: ID.pat })).body.id;
  const tpl = (await call("POST", "/templates", "owner", { channel: "email", audience: "customer", name: "A note", subject: "A note", body: "<p>Hi.</p>" })).body.id;
  ID.note = (await call("POST", "/automations", "owner", { kind: "simple", name: "Invoice note", enabled: true, trigger: cond("invoice_sent"), action: act("email_customer", { templateId: tpl }) })).body.id;
  ID.hello = (await call("POST", "/automations", "owner", { kind: "simple", name: "Hello", enabled: false, trigger: cond("customer_added"), action: act("email_customer", { templateId: tpl }) })).body.id;
  ID.tpl = tpl;
});

afterAll(async () => {
  await app.close();
  await flushNotifications();
  await pool.end();
});

describe("who is left out of an automation", () => {
  it("the names for the pickers: every automation, with whether it can be about one property; managers and up", async () => {
    const names = (await call("GET", "/automations/names", "office")).body;
    expect(names.map((a: any) => [a.name, a.kind, a.enabled, a.property])).toEqual([
      ["Card on file needed (Crewdesk)", "sequence", false, true], ["Failed payment (Crewdesk)", "sequence", false, true], ["Hello", "simple", false, false], ["Invoice note", "simple", true, true], ["On my way (Crewdesk)", "sequence", false, true],
      ["Review request (Crewdesk)", "sequence", false, true], ["Service completed (Crewdesk)", "sequence", false, true], ["Service reminder (Crewdesk)", "simple", false, true],
    ]);
    ID.failed = names.find((a: any) => a.name === "Failed payment (Crewdesk)").id;
    expect((await call("GET", "/automations/names", "tess")).status).toBe(403);
  });

  it("with nothing turned off: nobody is listed as left out, and everyone is listed as not", async () => {
    expect(await found("customer")).toEqual([]);
    expect(await found("either")).toEqual([]);
    expect(await found("property", ID.note)).toEqual([]);
    expect((await found("none")).sort()).toEqual(["Pat Pine", "Uma Upton", "Vic Vale", "Wes Wood"]);
    expect(await streets("automationOff=any")).toEqual([]);
    expect(await streets("automationOn=any")).toEqual(["10 Home St", "20 Rental Rd", "30 Other St", "40 Third St"]);
    expect((await row("Pat Pine")).automationsOff).toBeNull();
    const list = (await call("GET", "/automations", "office")).body.automations;
    expect(list.map((a: any) => a.offFor)).toEqual(list.map(() => ({ customers: 0, properties: 0 })));
  });

  it("the Customers list: off for the customer, for one of their properties, either, or neither; one automation or any", async () => {
    // Pat: the invoice note off for Pat; Failed payment off at Pat's rental. Uma: the invoice note off at her house. Vic: Hello off for Vic.
    await call("PUT", `/automations/customer/${ID.pat}/${ID.note}`, "office", { on: false });
    await call("PUT", `/automations/property/${ID.rental}/${ID.failed}`, "office", { on: false });
    await call("PUT", `/automations/property/${ID.umaHome}/${ID.note}`, "office", { on: false });
    await call("PUT", `/automations/customer/${ID.vic}/${ID.hello}`, "office", { on: false });
    // The invoice note.
    expect(await found("customer", ID.note)).toEqual(["Pat Pine"]);
    expect(await found("property", ID.note)).toEqual(["Uma Upton"]);
    expect(await found("either", ID.note)).toEqual(["Pat Pine", "Uma Upton"]);
    expect(await found("none", ID.note)).toEqual(["Vic Vale", "Wes Wood"]);
    // Failed payment: only at a property.
    expect(await found("customer", ID.failed)).toEqual([]);
    expect(await found("property", ID.failed)).toEqual(["Pat Pine"]);
    expect(await found("none", ID.failed)).toEqual(["Uma Upton", "Vic Vale", "Wes Wood"]);
    // Any automation.
    expect(await found("customer")).toEqual(["Pat Pine", "Vic Vale"]);
    expect(await found("property")).toEqual(["Pat Pine", "Uma Upton"]);
    expect(await found("either")).toEqual(["Pat Pine", "Uma Upton", "Vic Vale"]);
    expect(await found("none")).toEqual(["Wes Wood"]);
    // The column says which, and where.
    expect((await row("Pat Pine")).automationsOff).toBe("Failed payment (Crewdesk) (at 20 Rental Rd); Invoice note");
    expect((await row("Uma Upton")).automationsOff).toBe("Invoice note (at 30 Other St)");
    expect((await row("Vic Vale")).automationsOff).toBe("Hello");
    expect((await row("Wes Wood")).automationsOff).toBeNull();
    // It joins the other rules (all must match), and a comparison it doesn't have is left out rather than failing.
    const both = await call("GET", `/customers?status=all&filters=${encodeURIComponent(JSON.stringify([{ f: "automationOff", op: "either" }, { f: "name", op: "contains", v: "Upton" }]))}`, "office");
    expect(both.body.rows.map((c: any) => c.name)).toEqual(["Uma Upton"]);
    expect((await found("sideways", ID.note)).length).toBe(4);
    // "Select all matching" for a bulk action goes by the same rule.
    const tag = (await call("POST", "/crm/tags", "owner", { name: `Left out ${suffix}`, color: "blue" })).body.id;
    const bulk = await call("POST", "/customers/bulk", "office", { match: { status: "all", filters: [{ f: "automationOff", op: "either", v: ID.note }] }, addTagIds: [tag] });
    expect(bulk.status, JSON.stringify(bulk.body)).toBe(200);
    const tagged = ((await call("GET", "/customers?status=all&limit=250", "office")).body.rows as any[]).filter((c) => c.tagIds.includes(tag)).map((c) => c.name);
    expect(tagged).toEqual(["Pat Pine", "Uma Upton"]);
  });

  it("the Properties list: turned off here, or not; one automation or any; and each row names them", async () => {
    expect(await streets(`automationOff=${ID.note}`)).toEqual(["30 Other St"]);
    expect(await streets(`automationOff=${ID.failed}`)).toEqual(["20 Rental Rd"]);
    expect(await streets("automationOff=any")).toEqual(["20 Rental Rd", "30 Other St"]);
    expect(await streets(`automationOn=${ID.note}`)).toEqual(["10 Home St", "20 Rental Rd", "40 Third St"]);
    expect(await streets("automationOn=any")).toEqual(["10 Home St", "40 Third St"]);
    // With the other filters; and something that isn't an automation is ignored.
    expect(await streets("automationOff=any&q=Rental")).toEqual(["20 Rental Rd"]);
    expect(await streets("automationOff=nonsense")).toHaveLength(4);
    const rows = (await call("GET", "/properties?status=all", "office")).body.rows as any[];
    expect(rows.map((p) => [p.street, p.automationsOff])).toEqual([["10 Home St", null], ["20 Rental Rd", "Failed payment (Crewdesk)"], ["30 Other St", "Invoice note"], ["40 Third St", null]]);
    // The customer's own switch isn't the property's.
    expect(await streets(`automationOff=${ID.note}`)).not.toContain("10 Home St");
  });

  it("Resources → Automations counts who has each one turned off", async () => {
    const list = (await call("GET", "/automations", "office")).body.automations as any[];
    const of = (id: string) => list.find((a) => a.id === id).offFor;
    expect(of(ID.note)).toEqual({ customers: 1, properties: 1 });
    expect(of(ID.failed)).toEqual({ customers: 0, properties: 1 });
    expect(of(ID.hello)).toEqual({ customers: 1, properties: 0 });
    // Another company's switches aren't counted.
    const other = (await app.inject({ method: "POST", url: "/auth/signup", payload: { companyName: "Elsewhere Co", firstName: "Eli", lastName: "Else", email: email("else"), password: "password123" } })).json();
    const theirs = (await app.inject({ method: "GET", url: "/automations", headers: { authorization: `Bearer ${other.token}` } })).json().automations as any[];
    expect(theirs.map((a) => a.offFor)).toEqual(theirs.map(() => ({ customers: 0, properties: 0 })));
  });

  it("deleting an automation takes it off everyone's list; one left behind by an older version isn't counted as turned off", async () => {
    const gone = (await call("POST", "/automations", "owner", { kind: "simple", name: "Short-lived", enabled: false, trigger: cond("invoice_sent"), action: act("email_customer", { templateId: ID.tpl }) })).body.id;
    await call("PUT", `/automations/customer/${ID.wes}/${gone}`, "office", { on: false });
    await call("PUT", `/automations/property/${ID.vicHome}/${gone}`, "office", { on: false });
    expect(await found("customer", gone)).toEqual(["Wes Wood"]);
    expect(await streets(`automationOff=${gone}`)).toEqual(["40 Third St"]);
    expect((await call("DELETE", `/automations/${gone}`, "owner")).status).toBe(200);
    expect((await db.select({ off: customers.automationOffIds }).from(customers).where(eq(customers.id, ID.wes)))[0].off).toEqual([]);
    expect((await db.select({ off: properties.automationOffIds }).from(properties).where(eq(properties.id, ID.vicHome)))[0].off).toEqual([]);
    // Pat's and the rental's other switches are untouched.
    expect((await db.select({ off: customers.automationOffIds }).from(customers).where(eq(customers.id, ID.pat)))[0].off).toEqual([ID.note]);
    // As an older version left it: the id of an automation that's gone.
    const stale = "00000000-0000-4000-8000-00000000abcd";
    await db.update(customers).set({ automationOffIds: [stale] }).where(eq(customers.id, ID.wes));
    await db.update(properties).set({ automationOffIds: [stale] }).where(eq(properties.id, ID.vicHome));
    expect(await found("customer")).toEqual(["Pat Pine", "Vic Vale"]);
    expect(await found("none")).toEqual(["Wes Wood"]);
    expect(await streets("automationOff=any")).toEqual(["20 Rental Rd", "30 Other St"]);
    expect((await row("Wes Wood")).automationsOff).toBeNull();
  });
});
