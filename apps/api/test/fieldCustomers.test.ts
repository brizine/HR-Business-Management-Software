/**
 * The app's Customers tab: search properties and open one, shaped by "Customers in the app" on the Permissions page.
 * Basic: the property, its visits with chemicals, its notes and its people's numbers to call or text. Manager: also
 * contacts and packages. Admin (and Customers & billing managers): also the account.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { FastifyInstance } from "fastify";
import { and, eq } from "drizzle-orm";
import { buildApp } from "../src/app";
import { db, pool } from "../src/db";
import { customerConsents, customerNotes, customers, estimates, measurements, properties, propertyAssignments, propertyContacts, visitProducts, visits } from "../src/db/schema";
import { pinCanReach } from "../src/lib/appLock";
import { resetImageryCache } from "../src/lib/imagery";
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

  it("Manager adds a lead (offering anyone already on file first) and makes an estimate: priced from the lawn, front yard only, typed sizes", async () => {
    // Basic (the tech) can't; the lead is Admin by now (above), which takes in Manager.
    expect((await call("GET", "/field/search", "tech")).body.canAddLeads).toBe(false);
    expect((await call("GET", "/field/search", "lead")).body.canAddLeads).toBe(true);
    expect((await call("POST", "/field/leads", "tech", { firstName: "No", phone: "4055550111", street: "1 Main" })).status).toBe(403);
    expect((await call("GET", `/field/properties/${ID.janeProp}/estimate`, "tech")).status).toBe(403);
    expect((await call("POST", `/field/properties/${ID.janeProp}/estimate`, "tech", { serviceIds: [], preview: true })).status).toBe(403);

    // Jane's street is already on file: she's offered, and nothing is added.
    const [jp] = await db.select({ street: properties.street }).from(properties).where(eq(properties.id, ID.janeProp));
    const same = await call("POST", "/field/leads", "lead", { firstName: "Someone", phone: "4055550188", street: `  ${jp.street.toUpperCase()} ` });
    expect(same.status).toBe(200);
    expect(same.body.matches).toEqual([expect.objectContaining({ propertyId: ID.janeProp, why: "Same street address" })]);
    expect((await call("POST", "/field/leads", "lead", { firstName: "Lee", street: "12 Elm St" })).status).toBe(400);

    const made = await call("POST", "/field/leads", "lead", { firstName: "Lee", lastName: "Lawn", phone: "(405) 555-0142", street: "12 Elm St", city: "Norman", zip: "73069", source: "Yard sign", textConsent: true, note: "Dog in the back" });
    expect(made.status, JSON.stringify(made.body)).toBe(200);
    ID.leeCust = made.body.customerId; ID.leeProp = made.body.propertyId;
    const [lee] = await db.select().from(customers).where(eq(customers.id, ID.leeCust));
    expect(lee).toMatchObject({ status: "lead", firstName: "Lee", lastName: "Lawn", source: "Yard sign", billingStreet: "12 Elm St" });
    expect(lee.textServiceAt).not.toBeNull();
    expect(lee.delivery).toEqual(["text"]);
    const [consent] = await db.select().from(customerConsents).where(eq(customerConsents.customerId, ID.leeCust));
    expect(consent).toMatchObject({ kind: "text_service", granted: true, source: "office", byEmployeeId: ID.lead });
    expect(consent.method).toMatch(/in person.*app/);
    const notes = await db.select().from(customerNotes).where(eq(customerNotes.customerId, ID.leeCust));
    expect(notes[0].body).toMatch(/Added as a lead in the app by lead Field\.\nDog in the back/);
    const [bt] = await db.select().from(propertyAssignments).where(and(eq(propertyAssignments.propertyId, ID.leeProp), eq(propertyAssignments.customerId, ID.leeCust)));
    expect(bt.role).toBe("bill_to");
    // The same number again: Lee is offered.
    expect((await call("POST", "/field/leads", "lead", { firstName: "Lee", phone: "405.555.0142", street: "99 Other Rd" })).body.matches[0].why).toBe("Same phone number");

    // What the estimate screen offers.
    const fw = (await call("POST", "/service-types", "owner", { name: "Fert & weed", pricing: "per_thousand", priceCents: 500, minimumCents: 3000, incomeAccountCode: "4000" })).body.id;
    const flea = (await call("POST", "/service-types", "owner", { name: "Flea & tick", pricing: "per_thousand", priceCents: 300, minimumCents: 1000, defaultLawnArea: "back", incomeAccountCode: "4000" })).body.id;
    const opts = (await call("GET", `/field/properties/${ID.leeProp}/estimate`, "lead")).body;
    expect(opts.customer).toMatchObject({ id: ID.leeCust, lead: true });
    expect(opts.measured).toBe(false);
    expect(opts.services.find((x: any) => x.id === fw).followsYard).toBe(true);
    expect(opts.services.find((x: any) => x.id === flea).followsYard).toBe(false);
    expect(opts.send.text).toMatchObject({ ok: false });
    expect(opts.send.text.why).toMatch(/Texting isn't connected/);
    expect(opts.send.email.ok).toBe(false);

    // No lawn size: it can't be priced, and says so.
    const bare = (await call("POST", `/field/properties/${ID.leeProp}/estimate`, "lead", { serviceIds: [fw], preview: true })).body;
    expect(bare.missing).toEqual(["Fert & weed"]);
    expect(bare.why).toMatch(/no lawn size yet/);
    expect((await call("POST", `/field/properties/${ID.leeProp}/estimate`, "lead", { serviceIds: [fw] })).status).toBe(400);

    // Sizes typed: the whole lawn, then front yard only (flea & tick stays on the back).
    const sizes = { lawnSqFt: 12000, frontSqFt: 8000, backSqFt: 4000 };
    const whole = (await call("POST", `/field/properties/${ID.leeProp}/estimate`, "lead", { serviceIds: [fw, flea], sizes, preview: true })).body;
    expect(whole.lines.map((l: any) => [l.description, l.unitPriceCents])).toEqual([["Fert & weed", 6000], ["Flea & tick (back yard only)", 1200]]);
    const front = (await call("POST", `/field/properties/${ID.leeProp}/estimate`, "lead", { serviceIds: [fw, flea], yard: "front", sizes, preview: true })).body;
    expect(front.lines.map((l: any) => [l.description, l.unitPriceCents])).toEqual([["Fert & weed (front yard only)", 4000], ["Flea & tick (back yard only)", 1200]]);
    expect(front.totalCents).toBe(5200);
    expect((await call("POST", `/field/properties/${ID.leeProp}/estimate`, "lead", { serviceIds: [fw], sizes: { lawnSqFt: 1000, frontSqFt: 900, backSqFt: 900 }, preview: true })).status).toBe(400);

    // Sending by text is checked first: nothing is saved when it can't go.
    const cant = await call("POST", `/field/properties/${ID.leeProp}/estimate`, "lead", { serviceIds: [fw, flea], yard: "front", sizes, send: ["text"] });
    expect(cant.status).toBe(400);
    expect(cant.body.error).toMatch(/Can't send it by text: Texting isn't connected/);
    expect(await db.select().from(estimates).where(eq(estimates.customerId, ID.leeCust))).toHaveLength(0);
    const [still] = await db.select({ lawnSqFt: properties.lawnSqFt }).from(properties).where(eq(properties.id, ID.leeProp));
    expect(still.lawnSqFt).toBeNull();

    // Saved for the office to send: a draft, the yard on its lines, the typed size on the property and in the office notes.
    const saved = await call("POST", `/field/properties/${ID.leeProp}/estimate`, "lead", { serviceIds: [fw, flea], yard: "front", sizes, send: [] });
    expect(saved.status, JSON.stringify(saved.body)).toBe(200);
    expect(saved.body).toMatchObject({ totalCents: 5200, sent: [], sendError: null });
    const e = (await call("GET", `/estimates/${saved.body.estimateId}`, "owner")).body;
    expect(e.status).toBe("draft");
    expect(e.lines.map((l: any) => [l.lawnArea, l.unitPriceCents, l.costAuto])).toEqual([["front", 4000, true], ["back", 1200, true]]);
    expect(e.internalNotes).toMatch(/Made in the app by lead Field\. Lawn size typed in the app \(not measured\): 12,000 sq ft, front 8,000, back 4,000/);
    const [sized] = await db.select().from(properties).where(eq(properties.id, ID.leeProp));
    expect(sized).toMatchObject({ lawnSqFt: 12000, frontSqFt: 8000, backSqFt: 4000 });
    // Once the property has a size, a typed one is ignored (it doesn't write over a measurement).
    const again = (await call("POST", `/field/properties/${ID.leeProp}/estimate`, "lead", { serviceIds: [fw], sizes: { lawnSqFt: 40000 }, preview: true })).body;
    expect(again.lines[0].unitPriceCents).toBe(6000);
    // It's on the property in the app.
    const pv = (await call("GET", `/field/properties/${ID.leeProp}`, "lead")).body;
    expect(pv.estimates).toEqual([expect.objectContaining({ id: saved.body.estimateId, number: saved.body.number, totalCents: 5200, status: "Draft" })]);
    expect((await call("GET", `/field/properties/${ID.leeProp}`, "tech")).body).not.toHaveProperty("estimates");

    // From a template: its lines with their visits and optional add-ons.
    const tpl = (await call("POST", "/estimate-templates", "owner", { name: "Season", title: "Your lawn program", validDays: 30, lines: [
      { serviceTypeId: fw, description: "Fert & weed", visits: 6, optional: false },
      { serviceTypeId: flea, description: "Flea & tick", optional: true, selected: false },
    ] })).body;
    const fromT = (await call("POST", `/field/properties/${ID.leeProp}/estimate`, "lead", { templateId: tpl.id, serviceIds: [fw], preview: true })).body;
    expect(fromT.lines.map((l: any) => [l.description, l.visits, l.optional])).toEqual([["Fert & weed", 6, false], ["Flea & tick (back yard only)", 1, true]]);
    expect(fromT.totalCents).toBe(36000);
    const tSaved = (await call("POST", `/field/properties/${ID.leeProp}/estimate`, "lead", { templateId: tpl.id })).body;
    const te = (await call("GET", `/estimates/${tSaved.estimateId}`, "owner")).body;
    expect(te.title).toBe("Your lawn program");
    expect(te.validUntil).toBeTruthy();
    expect(pinCanReach("POST", "/api/field/leads")).toBe(true);
  });

  it("measuring in the app: the Measure page's photos, finding a place, saving to the Measure list (Manager)", async () => {
    resetImageryCache({ at: Date.now(), error: null, found: { leafOff: [{ year: 2025, layer: "ogi:Aerial2025_Composite" }], naip: [{ year: 2025, layer: "ogi:NAIP2025_Statewide_Composite" }] } });
    expect((await call("GET", "/field/measure/photos", "tech")).status).toBe(403);
    const photos = (await call("GET", "/field/measure/photos", "lead")).body;
    expect(photos.sources.map((x: { key: string }) => x.key)).toEqual(["ok-2025", "naip-2025"]);
    expect(photos.sources[0]).toMatchObject({ kind: "wms", leafOff: true, label: "Oklahoma 2025 leaf-off", layers: "ogi:Aerial2025_Composite", url: "https://okmaps.org/geoserver/ogi/wms" });
    // Too short to search yet; a typed "latitude, longitude" is found without looking anything up.
    expect((await call("GET", "/field/measure/places?q=ab", "lead")).body).toEqual([]);
    expect((await call("GET", "/field/measure/places?q=ab", "tech")).status).toBe(403);
    expect((await call("POST", "/field/measure/find", "lead", { query: "35.2005, -97.4398" })).body).toMatchObject({ lat: 35.2005, lng: -97.4398 });
    expect((await call("POST", "/field/measure/find", "lead", { query: "" })).status).toBe(400);

    const sq = (lat: number, lng: number, d = 0.0003): [number, number][] => [[lat, lng], [lat + d, lng], [lat + d, lng + d], [lat, lng + d]];
    const body = { name: "1200 Elm St", address: "1200 Elm St, Norman, OK", lat: 35.2005, lng: -97.4398, zoom: 20, imagery: "Oklahoma 2025 leaf-off",
      shapes: [{ id: "a", kind: "turf", zone: "front", points: sq(35.2, -97.44) }] };
    expect((await call("POST", "/field/measure", "tech", body)).status).toBe(403);
    expect((await call("POST", "/field/measure", "lead", { ...body, shapes: [] })).status).toBe(400);
    const saved = await call("POST", "/field/measure", "lead", body);
    expect(saved.status, JSON.stringify(saved.body)).toBe(200);
    expect(saved.body.netSqFt).toBeGreaterThan(8000);
    expect(saved.body.frontSqFt).toBe(saved.body.netSqFt);
    // It's on the website's Measure list, with the photo it was traced on.
    const listed = (await call("GET", "/measurements?q=Elm", "owner")).body;
    expect(listed[0]).toMatchObject({ id: saved.body.id, name: "1200 Elm St", imagery: "Oklahoma 2025 leaf-off" });
    // Saved again: the same one changes. Someone else's can't be changed from the app.
    const again = await call("PUT", `/field/measure/${saved.body.id}`, "lead", { ...body, name: "1200 Elm St (front)" });
    expect(again.body).toMatchObject({ id: saved.body.id, name: "1200 Elm St (front)" });
    expect((await call("PUT", `/field/measure/${saved.body.id}`, "owner", body)).status).toBe(403);
    expect((await call("PUT", "/field/measure/not-an-id", "lead", body)).status).toBe(404);
    // A truck tablet reopened with a PIN reaches all of it.
    expect(pinCanReach("POST", "/api/field/measure")).toBe(true);
    expect(pinCanReach("GET", "/api/field/measure/photos")).toBe(true);
    resetImageryCache();
  });

  it("measures a lawn from the app (Manager): the drawing goes on the property with its sizes; a new card needs Stripe (Admin)", async () => {
    const sq = (lat: number, lng: number, d = 0.0003): [number, number][] => [[lat, lng], [lat + d, lng], [lat + d, lng + d], [lat, lng + d]];
    const shapes = [
      { id: "a", kind: "turf", zone: "front", points: sq(35.2, -97.44) },
      { id: "b", kind: "turf", zone: "back", points: sq(35.201, -97.44) },
      { id: "c", kind: "cut", points: sq(35.2001, -97.4399, 0.00005) },
    ];
    const body = { shapes, lat: 35.2005, lng: -97.4398, zoom: 20 };
    expect((await call("GET", `/field/properties/${ID.leeProp}/measurement`, "tech")).status).toBe(403);
    expect((await call("POST", `/field/properties/${ID.leeProp}/measurement`, "tech", body)).status).toBe(403);
    const before = (await call("GET", `/field/properties/${ID.leeProp}/measurement`, "lead")).body;
    expect(before.measurement).toBeNull();
    expect((await call("POST", `/field/properties/${ID.leeProp}/measurement`, "lead", { ...body, shapes: [{ id: "x", kind: "line", points: [[35.2, -97.44], [35.2003, -97.44]] }] })).status).toBe(400);
    const r = await call("POST", `/field/properties/${ID.leeProp}/measurement`, "lead", body);
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    const { lawnSqFt, frontSqFt, backSqFt } = r.body.sizes;
    expect(frontSqFt).toBeGreaterThan(8000);
    expect(backSqFt).toBeGreaterThan(frontSqFt);
    expect(lawnSqFt).toBe(frontSqFt + backSqFt);
    const [prop] = await db.select().from(properties).where(eq(properties.id, ID.leeProp));
    expect(prop).toMatchObject({ measurementId: r.body.measurementId, lawnSqFt, frontSqFt, backSqFt });
    const after = (await call("GET", `/field/properties/${ID.leeProp}/measurement`, "lead")).body;
    expect(after.measurement).toMatchObject({ id: r.body.measurementId, drawnBy: "office" });
    expect(after.measurement.shapes).toHaveLength(3);
    // Named as the customer, on the app's satellite map, unless the app says which name and photo.
    const [m1] = await db.select().from(measurements).where(eq(measurements.id, r.body.measurementId));
    expect(m1.imagery).toBe("Satellite map in the app");
    // Drawn again: it asks first, then replaces.
    const again = await call("POST", `/field/properties/${ID.leeProp}/measurement`, "lead", body);
    expect(again.status).toBe(409);
    expect(again.body.code).toBe("has_measurement");
    const replaced = await call("POST", `/field/properties/${ID.leeProp}/measurement`, "lead", { ...body, shapes: shapes.slice(0, 1), replace: true });
    // As the website does it: only a front drawn means no back yard (0), not an unknown one.
    expect(replaced.body).toMatchObject({ replaced: true, sizes: { backSqFt: 0, otherSqFt: null } });
    const named = await call("POST", `/field/properties/${ID.leeProp}/measurement`, "lead", { ...body, replace: true, name: "Lee front and back", imagery: "Oklahoma 2025 leaf-off" });
    expect(named.status, JSON.stringify(named.body)).toBe(200);
    const [m2] = await db.select().from(measurements).where(eq(measurements.id, named.body.measurementId));
    expect(m2).toMatchObject({ name: "Lee front and back", imagery: "Oklahoma 2025 leaf-off" });
    expect(pinCanReach("POST", "/api/field/properties/x/measurement")).toBe(true);

    // A new card: Stripe's setup, refused here because online payments aren't set up; and it can't be taken without one.
    expect((await call("POST", `/field/properties/${ID.janeProp}/new-card`, "tech")).status).toBe(403);
    const nc = await call("POST", `/field/properties/${ID.janeProp}/new-card`, "lead");
    expect(nc.status).toBe(400);
    expect(JSON.stringify(nc.body)).toMatch(/Stripe|online payments/i);
    expect((await call("POST", `/field/properties/${ID.janeProp}/pay`, "lead", { method: "newcard", amountCents: 500, invoiceIds: [] })).body.error).toMatch(/Type the card first/);
  });

  it("another company's property isn't found", async () => {
    const other = (await app.inject({ method: "POST", url: "/auth/signup", payload: { companyName: "Other Co", firstName: "O", lastName: "Owner", email: email("other"), password: "password123" } })).json();
    T.other = other.token;
    expect((await call("GET", `/field/properties/${ID.janeProp}`, "other")).status).toBe(404);
    expect((await call("GET", "/field/search?q=Example", "other")).body.items.some((r: any) => r.propertyId === ID.janeProp)).toBe(false);
  });
});
