/**
 * Offers on the customer portal's Home: the office makes one (off until switched on), the customers who pay for a
 * property without that service see it with the price for their own lawn, and "Add it" goes straight onto the
 * waiting list or waits for the office's approval, with the discount the offer carries.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { FastifyInstance } from "fastify";
import { and, desc, eq, sql } from "drizzle-orm";
import { offerDiscountCents, offerDiscountWords, offerRunning, portalOfferSchema } from "@crewdesk/shared";
import { buildApp } from "../src/app";
import { db, pool } from "../src/db";
import { companies, customerNotes, mapCodes, portalOfferViews, properties, visitLines, visits, websiteRequests } from "../src/db/schema";
import { setEmailTransport, type EmailMessage } from "../src/lib/channels";
import { flushNotifications, setPushTransport } from "../src/lib/notify";

let app: FastifyInstance;
const suffix = Date.now();
const email = (n: string) => `${n}-${suffix}@offers.test`;
const T: Record<string, string> = {};
const ID: Record<string, string> = {};
let companyId = "";
let today = "";
const sent: EmailMessage[] = [];

async function call(method: string, url: string, who: string | null, payload?: unknown, extra: { cookie?: string; headers?: Record<string, string> } = {}) {
  const headers: Record<string, string> = { ...(extra.headers ?? {}) };
  if (who) headers.authorization = `Bearer ${T[who]}`;
  const res = await app.inject({ method: method as never, url, payload: payload as never, headers, cookies: extra.cookie ? { crewdesk_portal: extra.cookie } : undefined });
  let body: any = null;
  try { body = res.json(); } catch { body = res.rawPayload; }
  return { status: res.statusCode, body, cookies: res.cookies };
}
const ok = async (r: Promise<{ status: number; body: any }>) => { const x = await r; expect(x.status, JSON.stringify(x.body)).toBe(200); return x.body; };
const portal = (method: string, url: string, cookie: string, payload?: unknown) => call(method, url, null, payload, { cookie, headers: { "x-crewdesk-client": "web" } });
async function signIn(addr: string) {
  sent.length = 0;
  await db.execute(sql`delete from portal_codes where email = ${addr}`);
  expect((await call("POST", "/portal/start", null, { email: addr, companyId })).status).toBe(200);
  const code = sent.find((m) => m.to === addr)!.subject.match(/^(\d{6}) is your/)![1];
  const v = await call("POST", "/portal/verify", null, { email: addr, code, companyId });
  expect(v.status, JSON.stringify(v.body)).toBe(200);
  return v.cookies.find((c) => c.name === "crewdesk_portal")!.value;
}
const iso = (d: Date) => d.toISOString().slice(0, 10);
const plus = (d: string, n: number) => iso(new Date(Date.parse(`${d}T00:00:00Z`) + n * 86_400_000));
const offers = async (cookie: string) => (await ok(portal("GET", "/portal/me", cookie))).offers as any[];
const offer = (more: object = {}) => ({ title: "Fall aeration", blurb: "Loosens the soil before winter.", serviceTypeId: ID.aeration, startsOn: plus(today, -2), endsOn: plus(today, 30), mode: "waitlist", ...more });
const make = async (more: object = {}, on = true) => {
  const o = await ok(call("POST", "/website/portal-offers", "office", offer(more)));
  if (on) await ok(call("POST", `/website/portal-offers/${o.id}/enabled`, "office", { on: true }));
  return o.id as string;
};
const off = (id: string) => ok(call("POST", `/website/portal-offers/${id}/enabled`, "office", { on: false }));
const listed = async (id: string) => (await ok(call("GET", "/website/portal-offers", "office"))).offers.find((x: any) => x.id === id);
const request = async (id: string) => (await db.select().from(websiteRequests).where(eq(websiteRequests.id, id)))[0];
const lastRequest = async (propertyId: string) => (await db.select().from(websiteRequests).where(and(eq(websiteRequests.companyId, companyId), eq(websiteRequests.propertyId, propertyId))).orderBy(desc(websiteRequests.createdAt)).limit(1))[0];

beforeAll(async () => {
  setPushTransport({ send: async (m) => m.map(() => ({ status: "ok" as const, id: "x" })) });
  setEmailTransport({ send: async (m) => { sent.push(m); } });
  app = await buildApp({ logger: false });
  const s = (await app.inject({ method: "POST", url: "/auth/signup", payload: { companyName: "Offer Co", firstName: "Opal", lastName: "Owner", email: email("owner"), password: "password123" } })).json();
  T.owner = s.token; companyId = s.company.id;
  await call("PUT", "/auth/policy", "owner", { twoFactorRequiredFor: "none" });
  await call("PUT", "/company", "owner", { name: "Offer Co", addressLine1: "1 Main", city: "Norman", state: "OK", zip: "73069", phone: "(405) 555-0100", email: "office@offers.test", timezone: "America/Chicago" });
  await call("POST", "/employees", "owner", { firstName: "Olive", lastName: "Office", email: email("office"), password: "password123", role: "manager" });
  T.office = (await app.inject({ method: "POST", url: "/auth/login", payload: { email: email("office"), password: "password123" } })).json().token;
  await call("POST", "/employees", "owner", { firstName: "Ted", lastName: "Tech", email: email("tech"), password: "password123", role: "employee" });
  T.tech = (await app.inject({ method: "POST", url: "/auth/login", payload: { email: email("tech"), password: "password123" } })).json().token;
  today = (await call("GET", "/my-day", "office")).body.today;
  const service = async (key: string, b: object) => { ID[key] = (await ok(call("POST", "/service-types", "owner", b))).id; };
  await service("aeration", { name: "Core Aeration", priceCents: 8000 });
  await service("grub", { name: "Grub Control", pricing: "per_thousand", priceCents: 500, minimumCents: 3000 });
  await service("mowing", { name: "Mowing", priceCents: 4500 });
  // Amy pays for her house and a rental (Tom lives in the rental); Bea pays for one house; Lee is a lead; Cal has aeration booked already.
  const person = async (key: string, first: string, last: string, street: string, more: object = {}) => {
    const r = await ok(call("POST", "/customers", "office", { firstName: first, lastName: last, email: email(key), property: { street, city: "Norman", zip: "73069" }, ...more }));
    ID[key] = r.id; ID[`${key}Home`] = r.propertyId;
  };
  await person("amy", "Amy", "Aster", "1 Home St");
  ID.rental = (await ok(call("POST", "/properties", "office", { street: "2 Rental Rd", city: "Norman", state: "OK", zip: "73069", billToCustomerId: ID.amy }))).id;
  ID.tom = (await ok(call("POST", "/customers", "office", { firstName: "Tom", lastName: "Tenant", email: email("tom") }))).id;
  await ok(call("POST", `/properties/${ID.rental}/assign`, "office", { customerId: ID.tom, role: "resident" }));
  await person("bea", "Bea", "Birch", "3 Elm St");
  await person("lee", "Lee", "Lead", "4 Oak St", { status: "lead" });
  await person("cal", "Cal", "Cedar", "5 Pine St");
  await ok(call("POST", "/visits", "office", { title: "Aeration", customerId: ID.cal, propertyId: ID.calHome, date: plus(today, 9), lines: [{ serviceTypeId: ID.aeration, description: "Core Aeration", quantity: 1, unitPriceCents: 8000 }] }));
  // Amy's house has a measured lawn; nobody else's does.
  await db.update(properties).set({ lawnSqFt: 8000 }).where(eq(properties.id, ID.amyHome));
  ID.vip = (await ok(call("POST", "/crm/tags", "owner", { name: `VIP ${suffix}`, color: "green" }))).id;
});

afterAll(async () => {
  setEmailTransport(null);
  await app.close();
  await flushNotifications();
  await pool.end();
});

describe("the rules an offer follows", () => {
  it("a discount is dollars or a percent off, never more than the price, and stops after its own last day", () => {
    const pct = { discountKind: "percent", discountValue: 10, discountUntil: null };
    expect(offerDiscountCents(pct, 8000, "2026-09-01")).toBe(800);
    expect(offerDiscountCents({ discountKind: "amount", discountValue: 1500, discountUntil: null }, 8000, "2026-09-01")).toBe(1500);
    expect(offerDiscountCents({ discountKind: "amount", discountValue: 9900, discountUntil: null }, 8000, "2026-09-01")).toBe(8000);
    expect(offerDiscountCents({ ...pct, discountUntil: "2026-09-15" }, 8000, "2026-09-15")).toBe(800);
    expect(offerDiscountCents({ ...pct, discountUntil: "2026-09-15" }, 8000, "2026-09-16")).toBe(0);
    expect(offerDiscountCents({ discountKind: "none", discountValue: 50, discountUntil: null }, 8000, "2026-09-01")).toBe(0);
    expect(offerDiscountCents(pct, null, "2026-09-01")).toBe(0);
    expect([offerDiscountWords(pct), offerDiscountWords({ discountKind: "amount", discountValue: 1500 }), offerDiscountWords({ discountKind: "amount", discountValue: 1250 }), offerDiscountWords({ discountKind: "none", discountValue: 0 })]).toEqual(["10% off", "$15 off", "$12.50 off", ""]);
    expect([offerRunning({ enabled: true, startsOn: "2026-09-01", endsOn: "2026-09-30" }, "2026-09-30"), offerRunning({ enabled: true, startsOn: "2026-09-01", endsOn: "2026-09-30" }, "2026-10-01"), offerRunning({ enabled: false, startsOn: "2026-09-01", endsOn: "2026-09-30" }, "2026-09-10")]).toEqual([true, false, false]);
  });

  it("an offer needs a headline, a service, days in order and a discount that makes sense", () => {
    const good = { title: "Fall aeration", serviceTypeId: "0b0b6f2e-8f5f-4d3e-9f51-2f4a7b9c1d11", startsOn: "2026-09-01", endsOn: "2026-10-15", mode: "approval" };
    expect(portalOfferSchema.safeParse(good).success).toBe(true);
    const bad = (more: object) => portalOfferSchema.safeParse({ ...good, ...more }).success;
    expect([bad({ title: "x" }), bad({ endsOn: "2026-08-01" }), bad({ mode: "maybe" }), bad({ discountKind: "percent", discountValue: 0 }), bad({ discountKind: "percent", discountValue: 101 }),
      bad({ discountKind: "amount", discountValue: 0 }), bad({ discountKind: "percent", discountValue: 10, discountUntil: "2026-11-01" })]).toEqual([false, false, false, false, false, false, false]);
    expect(bad({ discountKind: "percent", discountValue: 10, discountUntil: "2026-09-30" })).toBe(true);
  });
});

describe("an offer in the office", () => {
  it("is made switched off, by a Customers & billing manager; nothing shows to customers until it's on", async () => {
    expect((await call("POST", "/website/portal-offers", "tech", offer())).status).toBe(403);
    expect((await call("POST", "/website/portal-offers", "office", offer({ endsOn: plus(today, -5) }))).status).toBe(400);
    expect((await call("POST", "/website/portal-offers", "office", offer({ serviceTypeId: ID.amy }))).status).toBe(400);
    const o = await ok(call("POST", "/website/portal-offers", "office", offer()));
    ID.first = o.id;
    expect(o).toMatchObject({ title: "Fall aeration", enabled: false, mode: "waitlist", discountKind: "none", discountValue: 0 });
    const page = await ok(call("GET", "/website/portal-offers", "office"));
    expect(page.today).toBe(today);
    expect(page.services.map((x: any) => x.name)).toEqual(expect.arrayContaining(["Core Aeration", "Grub Control", "Mowing"]));
    expect(page.tags.map((x: any) => x.id)).toContain(ID.vip);
    // Amy's two, and Bea's one: not the lead's, not Cal's (he has aeration booked), not twice for the rental's tenant.
    expect(page.offers.find((x: any) => x.id === o.id)).toMatchObject({ service: "Core Aeration", running: false, ended: false, wouldSee: 3, seen: 0, added: 0, addedCents: 0 });
    ID.amyCookie = await signIn(email("amy"));
    expect(await offers(ID.amyCookie)).toEqual([]);
  });

  it("switched on, whoever pays sees it for each of their properties, with the price there; a tenant, a lead and someone who has it don't", async () => {
    await ok(call("POST", `/website/portal-offers/${ID.first}/enabled`, "office", { on: true }));
    expect(await listed(ID.first)).toMatchObject({ running: true, enabled: true });
    const cards = await offers(ID.amyCookie);
    expect(cards.map((c) => [c.address.split(",")[0], c.service, c.regularCents, c.discountCents, c.totalCents, c.mode, c.state])).toEqual([
      ["1 Home St", "Core Aeration", 8000, 0, 8000, "waitlist", "open"], ["2 Rental Rd", "Core Aeration", 8000, 0, 8000, "waitlist", "open"],
    ]);
    expect(cards[0]).toMatchObject({ id: ID.first, title: "Fall aeration", blurb: "Loosens the soil before winter.", discountWords: null, discountUntil: null, tripCents: 0, taxed: false, endsOn: plus(today, 30) });
    expect(await offers(await signIn(email("tom")))).toEqual([]);
    expect(await offers(await signIn(email("lee")))).toEqual([]);
    expect(await offers(await signIn(email("cal")))).toEqual([]);
    expect((await offers(await signIn(email("bea")))).map((c) => c.address.split(",")[0])).toEqual(["3 Elm St"]);
  });

  it("counts each property it was shown at once, and not when staff look as the customer", async () => {
    await offers(ID.amyCookie);
    const view = await call("POST", "/portal/view-as", "office", { customerId: ID.cal });
    expect(view.status).toBe(200);
    await ok(call("PUT", `/customers/${ID.lee}`, "office", { ...(await ok(call("GET", `/customers/${ID.lee}`, "office"))), status: "lead" })).catch(() => {});
    const staff = (await call("POST", "/portal/view-as", "office", { customerId: ID.bea })).cookies.find((c) => c.name === "crewdesk_portal")!.value;
    expect((await offers(staff)).length).toBe(1);
    // Amy's two properties and Bea's one, each once however often the page is opened.
    expect((await listed(ID.first)).seen).toBe(3);
    expect((await db.select().from(portalOfferViews).where(eq(portalOfferViews.offerId, ID.first))).length).toBe(3);
  });
});

describe("Add it", () => {
  it("straight onto the waiting list: a work order at the price shown, a note on their timeline, and the card says where it stands", async () => {
    // The page's price has to be the one they'd pay.
    expect((await portal("POST", `/portal/offers/${ID.first}/accept`, ID.amyCookie, { propertyId: ID.amyHome, totalCents: 7000 })).status).toBe(409);
    const r = await ok(portal("POST", `/portal/offers/${ID.first}/accept`, ID.amyCookie, { propertyId: ID.amyHome, totalCents: 8000 }));
    expect(r).toEqual({ state: "listed", listed: true });
    const req = await lastRequest(ID.amyHome);
    expect(req).toMatchObject({ kind: "portal", status: "new", customerId: ID.amy, offerId: ID.first, offerPriceCents: 8000, offerDiscountCents: 0, priceCents: 8000, services: ["Core Aeration"], serviceTypeIds: [ID.aeration] });
    const [v] = await db.select().from(visits).where(eq(visits.id, req.visitId!));
    expect(v).toMatchObject({ customerId: ID.amy, propertyId: ID.amyHome, status: "open", date: null, totalCents: 8000, title: "Core Aeration" });
    expect(v.waitingSince).not.toBeNull();
    expect(v.notes).toMatch(/^Added from the portal offer "Fall aeration" on /);
    expect((await db.select().from(visitLines).where(eq(visitLines.visitId, v.id))).map((l) => [l.description, l.unitPriceCents])).toEqual([["Core Aeration", 8000]]);
    const [note] = await db.select().from(customerNotes).where(eq(customerNotes.customerId, ID.amy)).orderBy(desc(customerNotes.createdAt)).limit(1);
    expect(note.body).toBe(`Customer portal: added the offer "Fall aeration".\nCore Aeration at 1 Home St, Norman, OK 73069.\nPrice shown: $80.00.`);
    // The card for that property says so; the other one is still on offer. A second try is refused.
    expect((await offers(ID.amyCookie)).map((c) => [c.address.split(",")[0], c.state])).toEqual([["1 Home St", "listed"], ["2 Rental Rd", "open"]]);
    expect((await portal("POST", `/portal/offers/${ID.first}/accept`, ID.amyCookie, { propertyId: ID.amyHome, totalCents: 8000 })).status).toBe(409);
    expect(await listed(ID.first)).toMatchObject({ added: 1, listed: 1, waiting: 0, addedCents: 8000, wouldSee: 2 });
    // The office's list names the offer.
    const row = (await ok(call("GET", "/website/requests?status=new", "office"))).find((x: any) => x.id === req.id);
    expect(row.offer).toEqual({ id: ID.first, title: "Fall aeration", approval: false });
    expect(row.workOrder).toMatchObject({ id: v.id });
  });

  it("only for a property they pay for, and never by staff looking as them", async () => {
    const tom = await signIn(email("tom"));
    expect((await portal("POST", `/portal/offers/${ID.first}/accept`, tom, { propertyId: ID.rental, totalCents: 8000 })).status).toBe(404);
    const bea = await signIn(email("bea"));
    expect((await portal("POST", `/portal/offers/${ID.first}/accept`, bea, { propertyId: ID.rental, totalCents: 8000 })).status).toBe(404);
    const staff = (await call("POST", "/portal/view-as", "office", { customerId: ID.bea })).cookies.find((c) => c.name === "crewdesk_portal")!.value;
    expect((await portal("POST", `/portal/offers/${ID.first}/accept`, staff, { propertyId: ID.beaHome, totalCents: 8000 })).status).toBe(403);
    expect((await portal("POST", "/portal/offers/not-an-id/accept", bea, { propertyId: ID.beaHome, totalCents: 8000 })).status).toBe(404);
    expect((await call("POST", `/portal/offers/${ID.first}/accept`, null, { propertyId: ID.beaHome, totalCents: 8000 })).status).toBe(401);
  });

  it("held for approval, with a discount: it waits on the office's list, and the work order is made at the price they were shown", async () => {
    await off(ID.first);
    ID.held = await make({ title: "Grub guard", serviceTypeId: ID.grub, mode: "approval", discountKind: "percent", discountValue: 10, discountUntil: plus(today, 5) });
    // Grub control is priced by lawn size: $40.00 for Amy's 8,000 sq ft; her rental isn't measured.
    const cards = await offers(ID.amyCookie);
    expect(cards.filter((c) => c.id === ID.held).map((c) => [c.address.split(",")[0], c.regularCents, c.discountCents, c.totalCents, c.discountWords, c.discountUntil, c.mode])).toEqual([
      ["1 Home St", 4000, 400, 3600, "10% off", plus(today, 5), "approval"], ["2 Rental Rd", null, 0, null, null, null, "approval"],
    ]);
    const r = await ok(portal("POST", `/portal/offers/${ID.held}/accept`, ID.amyCookie, { propertyId: ID.amyHome, totalCents: 3600 }));
    expect(r).toEqual({ state: "received", listed: false });
    const req = await lastRequest(ID.amyHome);
    expect(req).toMatchObject({ offerId: ID.held, offerPriceCents: 3600, offerDiscountCents: 400, priceCents: 3600, visitId: null, status: "new" });
    const [note] = await db.select().from(customerNotes).where(eq(customerNotes.customerId, ID.amy)).orderBy(desc(customerNotes.createdAt)).limit(1);
    expect(note.body).toBe(`Customer portal: added the offer "Grub guard".\nGrub Control at 1 Home St, Norman, OK 73069.\nPrice shown: $36.00 ($40.00 less $4.00 off).\nIt waits for the office's approval.`);
    const row = (await ok(call("GET", "/website/requests?status=new", "office"))).find((x: any) => x.id === req.id);
    expect(row).toMatchObject({ canList: true, workOrder: null, offer: { id: ID.held, title: "Grub guard", approval: true } });
    expect((await offers(ID.amyCookie)).find((c) => c.id === ID.held && c.propertyId === ID.amyHome)).toMatchObject({ state: "received", totalCents: 3600 });
    expect(await listed(ID.held)).toMatchObject({ added: 1, listed: 0, waiting: 1, addedCents: 3600 });
    // The discount's last day passes and the service's price goes up before anyone approves it: they still get what they were shown.
    await ok(call("PUT", `/website/portal-offers/${ID.held}`, "office", offer({ title: "Grub guard", serviceTypeId: ID.grub, mode: "approval", startsOn: plus(today, -10), discountKind: "percent", discountValue: 10, discountUntil: plus(today, -1) })));
    await db.execute(sql`update service_types set price_cents = 900 where id = ${ID.grub}`);
    const wo = await ok(call("POST", `/website/requests/${req.id}/work-order`, "office"));
    expect(wo.made).toBe(true);
    const [v] = await db.select().from(visits).where(eq(visits.id, wo.id));
    expect(v.totalCents).toBe(3600);
    expect(v.notes).toMatch(/Added from the portal offer "Grub guard" on .*: \$4\.00 off the regular \$40\.00\./);
    expect((await db.select().from(visitLines).where(eq(visitLines.visitId, v.id))).map((l) => l.unitPriceCents)).toEqual([3600]);
    expect((await offers(ID.amyCookie)).find((c) => c.id === ID.held && c.propertyId === ID.amyHome)).toMatchObject({ state: "listed" });
    await db.execute(sql`update service_types set price_cents = 500 where id = ${ID.grub}`);
  });

  it("with no price to show (the lawn isn't measured) they ask for one, and it waits for the office whatever the offer says", async () => {
    await ok(call("PUT", `/website/portal-offers/${ID.held}`, "office", offer({ title: "Grub guard", serviceTypeId: ID.grub, mode: "waitlist" })));
    const card = (await offers(ID.amyCookie)).find((c) => c.id === ID.held && c.propertyId === ID.rental);
    expect(card).toMatchObject({ regularCents: null, totalCents: null, state: "open", mode: "waitlist" });
    expect((await portal("POST", `/portal/offers/${ID.held}/accept`, ID.amyCookie, { propertyId: ID.rental, totalCents: 4000 })).status).toBe(409);
    expect(await ok(portal("POST", `/portal/offers/${ID.held}/accept`, ID.amyCookie, { propertyId: ID.rental, totalCents: null }))).toEqual({ state: "received", listed: false });
    expect(await lastRequest(ID.rental)).toMatchObject({ offerId: ID.held, offerPriceCents: null, offerDiscountCents: 0, priceCents: null, visitId: null });
    const [note] = await db.select().from(customerNotes).where(eq(customerNotes.customerId, ID.amy)).orderBy(desc(customerNotes.createdAt)).limit(1);
    expect(note.body).toMatch(/No price was shown \(the lawn isn't measured\), so they asked for one\.$/);
  });

  it("a dollars-off discount and a Map Code's trip charge are both in the price shown, and on the work order", async () => {
    await db.insert(mapCodes).values({ companyId, code: "802E", name: "East", color: "#339933", tripChargeCents: 1000, outline: [] as never });
    await db.update(companies).set({ tripChargesOn: true }).where(eq(companies.id, companyId));
    await db.update(properties).set({ mapCode: "802E" }).where(eq(properties.id, ID.beaHome));
    ID.mow = await make({ title: "Spring mowing", serviceTypeId: ID.mowing, mode: "waitlist", discountKind: "amount", discountValue: 500 });
    const bea = await signIn(email("bea"));
    const card = (await offers(bea)).find((c) => c.id === ID.mow);
    expect(card).toMatchObject({ regularCents: 4500, discountCents: 500, tripCents: 1000, totalCents: 5000, discountWords: "$5 off", discountUntil: null });
    expect(await ok(portal("POST", `/portal/offers/${ID.mow}/accept`, bea, { propertyId: ID.beaHome, totalCents: 5000 }))).toEqual({ state: "listed", listed: true });
    const req = await lastRequest(ID.beaHome);
    expect(req).toMatchObject({ offerPriceCents: 4000, offerDiscountCents: 500, priceCents: 5000 });
    const lines = await db.select().from(visitLines).where(eq(visitLines.visitId, req.visitId!)).orderBy(visitLines.sortOrder);
    expect(lines.map((l) => [l.description, l.unitPriceCents])).toEqual([["Mowing", 4000], ["Trip charge", 1000]]);
    const [note] = await db.select().from(customerNotes).where(eq(customerNotes.customerId, ID.bea)).orderBy(desc(customerNotes.createdAt)).limit(1);
    expect(note.body).toMatch(/Price shown: \$50\.00 \(\$45\.00 less \$5\.00 off, plus a \$10\.00 trip charge\)\./);
    await off(ID.mow);
  });
});

describe("who an offer is for, and when", () => {
  it("can be narrowed to properties with a tag, in a Map Code, or on a package", async () => {
    await off(ID.held);
    const id = await make({ title: "Tagged only", serviceTypeId: ID.mowing, tagIds: [ID.vip] });
    expect((await offers(ID.amyCookie)).filter((c) => c.id === id)).toEqual([]);
    expect((await listed(id)).wouldSee).toBe(0);
    await db.update(properties).set({ tagIds: [ID.vip] }).where(eq(properties.id, ID.rental));
    expect((await offers(ID.amyCookie)).filter((c) => c.id === id).map((c) => c.address.split(",")[0])).toEqual(["2 Rental Rd"]);
    expect((await listed(id)).wouldSee).toBe(1);
    // A Map Code instead (Bea's house is in 802E; a code the company doesn't have is dropped).
    const saved = await ok(call("PUT", `/website/portal-offers/${id}`, "office", offer({ title: "East side only", serviceTypeId: ID.aeration, mapCodes: ["802e", "NOPE"] })));
    expect(saved.mapCodes).toEqual(["802E"]);
    expect((await offers(ID.amyCookie)).filter((c) => c.id === id)).toEqual([]);
    expect((await offers(await signIn(email("bea")))).filter((c) => c.id === id).map((c) => c.address.split(",")[0])).toEqual(["3 Elm St"]);
    // A package: nobody here is on one, so nobody sees it.
    const pkg = await ok(call("POST", "/packages", "owner", { name: `Lawn Program ${suffix}`, renewalDate: plus(today, 300), rounds: [{ name: "Round 1", serviceTypeId: ID.mowing, startDate: plus(today, 60), endDate: plus(today, 90), minDays: 20 }] }));
    await ok(call("PUT", `/website/portal-offers/${id}`, "office", offer({ title: "Program customers", serviceTypeId: ID.aeration, packageIds: [pkg.id] })));
    expect((await listed(id)).wouldSee).toBe(0);
    expect((await offers(await signIn(email("bea")))).filter((c) => c.id === id)).toEqual([]);
    await ok(call("DELETE", `/website/portal-offers/${id}`, "office"));
  });

  it("shows only inside its days, and stops at once when it's switched off; what was added stays", async () => {
    const soon = await make({ title: "Not yet", serviceTypeId: ID.mowing, startsOn: plus(today, 3), endsOn: plus(today, 20) });
    const over = await make({ title: "Over", serviceTypeId: ID.mowing, startsOn: plus(today, -20), endsOn: plus(today, -1) });
    const now = await make({ title: "Today only", serviceTypeId: ID.mowing, startsOn: today, endsOn: today });
    const titles = async () => (await offers(ID.amyCookie)).filter((c) => c.state === "open").map((c) => c.title);
    expect(new Set(await titles())).toEqual(new Set(["Today only"]));
    expect([(await listed(soon)).starts, (await listed(over)).ended, (await listed(over)).wouldSee, (await listed(now)).running]).toEqual([true, true, null, true]);
    await off(now);
    expect(await titles()).toEqual([]);
    for (const id of [soon, over, now]) await ok(call("DELETE", `/website/portal-offers/${id}`, "office"));
    // The first offer was switched off earlier and is deleted now: Amy's work order and the request it came from are still there.
    const req = (await db.select().from(websiteRequests).where(and(eq(websiteRequests.companyId, companyId), eq(websiteRequests.offerId, ID.first))))[0];
    await ok(call("DELETE", `/website/portal-offers/${ID.first}`, "office"));
    const kept = await request(req.id);
    expect(kept).toMatchObject({ offerId: null, offerPriceCents: 8000, offerDiscountCents: 0 });
    expect((await db.select().from(visits).where(eq(visits.id, kept.visitId!))).length).toBe(1);
    const row = (await ok(call("GET", "/website/requests?status=new", "office"))).find((x: any) => x.id === req.id);
    expect(row.offer).toEqual({ id: null, title: null, approval: false });
    expect((await call("DELETE", `/website/portal-offers/${ID.first}`, "office")).status).toBe(404);
  });

  it("an offer they added doesn't use up the day's requests from the Services page", async () => {
    // Amy added two offers today; Request a service still takes her five.
    for (let i = 0; i < 5; i++) expect((await portal("POST", "/portal/requests", ID.amyCookie, { customerId: ID.amy, propertyId: ID.amyHome, message: `Question ${i}`, services: [], serviceTypeIds: [] })).status, `request ${i + 1}`).toBe(200);
    expect((await portal("POST", "/portal/requests", ID.amyCookie, { customerId: ID.amy, propertyId: ID.amyHome, message: "One more", services: [], serviceTypeIds: [] })).status).toBe(429);
  });
});
