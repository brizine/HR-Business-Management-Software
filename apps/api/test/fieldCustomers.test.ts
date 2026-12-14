/**
 * The app's Customers tab: search properties and open one, shaped by "Customers in the app" on the Permissions page.
 * Basic: the property, its visits with chemicals, its notes and its people's numbers to call or text. Manager: also
 * contacts and packages. Admin (and Customers & billing managers): also the account.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { FastifyInstance } from "fastify";
import { eq } from "drizzle-orm";
import { buildApp } from "../src/app";
import { db, pool } from "../src/db";
import { properties, propertyContacts, visitProducts, visits } from "../src/db/schema";
import { pinCanReach } from "../src/lib/appLock";
import { flushNotifications } from "../src/lib/notify";

let app: FastifyInstance;
const suffix = Date.now();
const email = (n: string) => `${n}-${suffix}@fieldcust.test`;
const T: Record<string, string> = {};
const ID: Record<string, string> = {};
let today = "", companyId = "";

async function call(method: string, url: string, who: string, payload?: unknown) {
  const res = await app.inject({ method: method as never, url, payload: payload as never, headers: { authorization: `Bearer ${T[who]}` } });
  let body: any = null;
  try { body = res.json(); } catch { body = res.body; }
  return { status: res.statusCode, body };
}

beforeAll(async () => {
  app = await buildApp({ logger: false });
  const signup = (await app.inject({ method: "POST", url: "/auth/signup", payload: { companyName: "Field Co", firstName: "Fay", lastName: "Owner", email: email("owner"), password: "password123" } })).json();
  T.owner = signup.token; companyId = signup.company.id;
  await call("PUT", "/auth/policy", "owner", { twoFactorRequiredFor: "none" });
  for (const who of ["tech", "lead"]) {
    ID[who] = (await call("POST", "/employees", "owner", { firstName: who, lastName: "Field", email: email(who), password: "password123", role: "employee" })).body.id;
    T[who] = (await app.inject({ method: "POST", url: "/auth/login", payload: { email: email(who), password: "password123" } })).json().token;
  }
  await call("POST", "/crm/sample-customers", "owner", {});
  ID.jane = (await call("GET", "/customers?q=jane", "owner")).body.rows[0].id;
  ID.janeProp = (await call("GET", `/customers/${ID.jane}`, "owner")).body.properties[0].id;
  today = (await call("GET", "/todos?limit=1", "owner")).body.today;
  await db.update(properties).set({ gateCode: "2468", pets: "Cat", accessNotes: "Back gate", notes: "Sprinklers Tue/Fri" }).where(eq(properties.id, ID.janeProp));
  await db.insert(propertyContacts).values({ companyId, propertyId: ID.janeProp, name: "Tom Tenant", firstName: "Tom", lastName: "Tenant", relation: "Tenant", cellPhone: "4055550177" });
  const fert = (await call("POST", "/service-types", "owner", { name: "Fertilizer", pricing: "flat", priceCents: 5000, incomeAccountCode: "4000" })).body.id;
  const wo = async (title: string, date: string, who: string[]) => (await call("POST", "/visits", "owner", {
    title, customerId: ID.jane, propertyId: ID.janeProp, date, lines: [{ serviceTypeId: fert, description: "Fertilizer round", quantity: 1, unitPriceCents: 5000 }], assigneeIds: who,
  })).body.id as string;
  ID.today = await wo("Round 3", today, [ID.tech]);
  ID.past = await wo("Round 2", new Date(Date.parse(`${today}T12:00:00Z`) - 40 * 86_400_000).toISOString().slice(0, 10), [ID.lead]);
  await db.update(visits).set({ status: "completed", completedAt: new Date(), completionNotes: "Edges done" }).where(eq(visits.id, ID.past));
  await db.insert(visitProducts).values({ companyId, visitId: ID.past, productName: "Lawn Food 24-0-6", amountPer1000: 3, areaSqFt: 8000, amount: 24, unit: "lb", costDate: today, treatedArea: "lawn" } as never);
});

afterAll(async () => {
  await app.close();
  await flushNotifications();
  await pool.end();
});

describe("the app's Customers tab", () => {
  it("is field work, so a tablet opened with a PIN reaches it", () => {
    expect(pinCanReach("GET", "/api/field/search?q=jane")).toBe(true);
    expect(pinCanReach("POST", "/field/properties/abc/text")).toBe(true);
    expect(pinCanReach("GET", "/property-photos/abc")).toBe(true);
  });

  it("lists today's stops with nothing typed, and finds properties by name, street or phone", async () => {
    const mine = (await call("GET", "/field/search", "tech")).body.items;
    expect(mine.map((r: any) => [r.propertyId, r.why])).toEqual([[ID.janeProp, "today"]]);
    expect((await call("GET", "/field/search", "lead")).body.items).toEqual([]);
    const byName = (await call("GET", "/field/search?q=Example", "lead")).body.items;
    expect(byName.some((r: any) => r.propertyId === ID.janeProp && r.customerName.includes("Jane"))).toBe(true);
    const street = byName.find((r: any) => r.propertyId === ID.janeProp).address.split(" ").slice(1, 2)[0];
    expect((await call("GET", `/field/search?q=${encodeURIComponent(street)}`, "lead")).body.items.some((r: any) => r.propertyId === ID.janeProp)).toBe(true);
    expect((await call("GET", "/field/search?q=555-0101", "lead")).body.items.some((r: any) => r.propertyId === ID.janeProp)).toBe(true);
    expect((await call("GET", "/field/search?q=0177", "lead")).body.items.some((r: any) => r.propertyId === ID.janeProp)).toBe(true);
    expect((await call("GET", "/field/search?q=j", "lead")).body.items).toEqual([]);
  });

  it("Basic: the property, its visits with chemicals, its notes and numbers to call or text; nothing more", async () => {
    const r = await call("GET", `/field/properties/${ID.janeProp}`, "tech");
    expect(r.status).toBe(200);
    const v = r.body;
    expect(v.level).toBe("employee");
    expect(v.property).toMatchObject({ gateCode: "2468", pets: "Cat", accessNotes: "Back gate", notes: "Sprinklers Tue/Fri", inactive: false });
    expect(v.customer.name).toContain("Jane");
    expect(v.phones).toEqual([expect.objectContaining({ who: v.customer.name, label: "Cell", canText: true })]);
    expect(v.upcoming.map((x: any) => x.id)).toEqual([ID.today]);
    expect(v.history).toHaveLength(1);
    expect(v.history[0]).toMatchObject({ id: ID.past, status: "completed", techs: ["lead Field"], services: ["Fertilizer round"], notes: "Edges done", chemicals: [{ product: "Lawn Food 24-0-6", amount: "24 lb", area: "Lawn" }] });
    for (const k of ["contacts", "packages", "account"]) expect(v).not.toHaveProperty(k);
    // A visit's prices aren't in it.
    expect(JSON.stringify(v)).not.toContain("5000");
  });

  it("Manager in Customers in the app adds contacts (and their numbers) and packages; Admin adds the account", async () => {
    expect((await call("PUT", `/permissions/${ID.lead}`, "owner", { areas: { fieldCustomers: "manager" } })).status).toBe(200);
    const m = (await call("GET", `/field/properties/${ID.janeProp}`, "lead")).body;
    expect(m.level).toBe("manager");
    expect(m.contacts.map((c: any) => c.name)).toContain("Tom Tenant");
    expect(m.phones.some((p: any) => p.who === "Tom Tenant" && p.canText)).toBe(true);
    expect(Array.isArray(m.packages)).toBe(true);
    expect(m).not.toHaveProperty("account");
    expect((await call("PUT", `/permissions/${ID.lead}`, "owner", { areas: { fieldCustomers: "admin" } })).status).toBe(200);
    const a = (await call("GET", `/field/properties/${ID.janeProp}`, "lead")).body;
    expect(a.level).toBe("admin");
    expect(a.account).toMatchObject({ balanceCents: 0, prepaidCents: 0 });
    // Owners (and Customers & billing managers) see it all.
    expect((await call("GET", `/field/properties/${ID.janeProp}`, "owner")).body.level).toBe("admin");
  });

  it("texts only a number the property offers, and says so when texting isn't connected", async () => {
    const wrong = await call("POST", `/field/properties/${ID.janeProp}/text`, "tech", { to: "4055550199", body: "Hi" });
    expect(wrong.status).toBe(400);
    // Tom's number is a contact's: Basic doesn't offer it.
    expect((await call("POST", `/field/properties/${ID.janeProp}/text`, "tech", { to: "405-555-0177", body: "Hi" })).status).toBe(400);
    const r = await call("POST", `/field/properties/${ID.janeProp}/text`, "tech", { to: "(405) 555-0101", body: "I'm at your property now" });
    expect(r.status).toBe(409);
    expect(r.body.error).toMatch(/Texting isn't connected/);
  });

  it("takes a payment at the property (Admin): cash on the ticked invoices, the rest on the account; a check; refuses Basic", async () => {
    const fert = (await call("POST", "/service-types", "owner", { name: "Grub control", pricing: "flat", priceCents: 4000, incomeAccountCode: "4000" })).body.id;
    const invoice = async (cents: number) => {
      const inv = (await call("POST", "/invoices", "owner", { customerId: ID.jane, propertyId: ID.janeProp, lines: [{ serviceTypeId: fert, description: "Service", quantity: 1, unitPriceCents: cents }] })).body.id;
      expect((await call("POST", `/invoices/${inv}/send`, "owner", { via: ["paper"] })).status).toBe(200);
      return inv as string;
    };
    const a = await invoice(4000), b = await invoice(2500);
    // Basic (the tech) can't.
    expect((await call("GET", `/field/properties/${ID.janeProp}/pay`, "tech")).status).toBe(403);
    expect((await call("POST", `/field/properties/${ID.janeProp}/pay`, "tech", { method: "cash", amountCents: 100, invoiceIds: [] })).status).toBe(403);
    // The lead is Admin in Customers in the app (set above).
    const ctx = (await call("GET", `/field/properties/${ID.janeProp}/pay`, "lead")).body;
    expect(ctx.invoices.map((i: any) => i.id).sort()).toEqual([a, b].sort());
    expect(ctx.dueHereCents).toBe(6500);
    expect(ctx.textPayLink.ok).toBe(true);
    // $70 cash on both: both paid, $5 left on the account.
    const paid = await call("POST", `/field/properties/${ID.janeProp}/pay`, "lead", { method: "cash", amountCents: 7000, invoiceIds: [b, a] });
    expect(paid.status, JSON.stringify(paid.body)).toBe(200);
    expect(paid.body).toMatchObject({ status: "completed", onInvoicesCents: 6500, onAccountCents: 500 });
    for (const id of [a, b]) expect((await call("GET", `/invoices/${id}`, "owner")).body.status).toBe("paid");
    // A check on a new one, with its number; and a paid invoice can't be picked again.
    const c = await invoice(3000);
    expect((await call("POST", `/field/properties/${ID.janeProp}/pay`, "lead", { method: "check", amountCents: 1000, reference: "1042", invoiceIds: [a] })).status).toBe(400);
    const chk = await call("POST", `/field/properties/${ID.janeProp}/pay`, "lead", { method: "check", amountCents: 1000, reference: "1042", invoiceIds: [c] });
    expect(chk.body).toMatchObject({ onInvoicesCents: 1000, onAccountCents: 0 });
    const after = (await call("GET", `/invoices/${c}`, "owner")).body;
    expect(after.status).toBe("partial");
    // Card on file needs Stripe set up (not here).
    expect((await call("POST", `/field/properties/${ID.janeProp}/pay`, "lead", { method: "onfile", amountCents: 500, invoiceIds: [c] })).status).toBe(400);
    // The pay link by text: refused here because texting isn't connected, for the right reason.
    const link = await call("POST", `/field/properties/${ID.janeProp}/invoices/${c}/text`, "lead");
    expect(JSON.stringify(link.body)).toMatch(/Texting isn't connected|not connected/i);
  });

  it("another company's property isn't found", async () => {
    const other = (await app.inject({ method: "POST", url: "/auth/signup", payload: { companyName: "Other Co", firstName: "O", lastName: "Owner", email: email("other"), password: "password123" } })).json();
    T.other = other.token;
    expect((await call("GET", `/field/properties/${ID.janeProp}`, "other")).status).toBe(404);
    expect((await call("GET", "/field/search?q=Example", "other")).body.items.some((r: any) => r.propertyId === ID.janeProp)).toBe(false);
  });
});
