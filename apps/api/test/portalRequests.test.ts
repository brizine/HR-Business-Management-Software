/**
 * "Request a Service" in the customer portal, the fuller form: services the office offers there (with a price for
 * the property when the office shows prices), a day it should be on or after, photos, "something isn't right since my
 * last visit" (a re-treat), the office's one-click work order on the waiting list, and the choice to put plain
 * requests there at once. Emails are caught; nothing is texted.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { FastifyInstance } from "fastify";
import { sql } from "drizzle-orm";
import { buildApp } from "../src/app";
import { db, pool } from "../src/db";
import { setEmailTransport, type EmailMessage } from "../src/lib/channels";
import { flushNotifications, setPushTransport } from "../src/lib/notify";

let app: FastifyInstance;
const suffix = Date.now();
const email = (n: string) => `${n}-${suffix}@portalreq.test`;
const T: Record<string, string> = {};
const ID: Record<string, string> = {};
const mails: EmailMessage[] = [];
let companyId = "";
let today = "";
const plus = (d: string, n: number) => new Date(Date.parse(`${d}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);

async function call(method: string, url: string, who: string | null, payload?: unknown, extra: { cookie?: string; headers?: Record<string, string> } = {}) {
  const headers: Record<string, string> = { ...(extra.headers ?? {}) };
  if (who) headers.authorization = `Bearer ${T[who]}`;
  const res = await app.inject({ method: method as never, url, payload: payload as never, headers, cookies: extra.cookie ? { crewdesk_portal: extra.cookie } : undefined });
  let body: any = null;
  try { body = res.json(); } catch { body = res.rawPayload; }
  return { status: res.statusCode, body, cookies: res.cookies };
}
const portal = (method: string, url: string, cookie: string, payload?: unknown, headers: Record<string, string> = {}) => call(method, url, null, payload, { cookie, headers: { "x-crewdesk-client": "web", ...headers } });
async function signIn(addr: string) {
  mails.length = 0;
  await db.execute(sql`delete from portal_codes where email = ${addr}`);
  expect((await call("POST", "/portal/start", null, { email: addr, companyId })).status).toBe(200);
  const code = mails.find((m) => m.to === addr)!.subject.match(/^(\d{6}) is your/)![1];
  const v = await call("POST", "/portal/verify", null, { email: addr, code, companyId });
  expect(v.status, JSON.stringify(v.body)).toBe(200);
  return v.cookies.find((c) => c.name === "crewdesk_portal")!.value;
}
const add = async (key: string, b: Record<string, unknown>) => { const r = await call("POST", "/customers", "office", b); expect(r.status, JSON.stringify(r.body)).toBe(200); ID[key] = r.body.id; if (r.body.propertyId) ID[`${key}Home`] = r.body.propertyId; };
const service = async (key: string, b: Record<string, unknown>) => { const r = await call("POST", "/service-types", "owner", b); expect(r.status, JSON.stringify(r.body)).toBe(200); ID[key] = r.body.id; };
const choices = async (patch: Record<string, unknown>) => {
  const cur = (await call("GET", "/website/portal-requests", "office")).body;
  const r = await call("PUT", "/website/portal-requests", "office", { ...cur.options, serviceTypeIds: cur.services.filter((s: any) => s.offered).map((s: any) => s.id), ...patch });
  expect(r.status, JSON.stringify(r.body)).toBe(200);
};
const page = async (cookie: string) => (await portal("GET", "/portal/services", cookie)).body.request;
const row = async (id: string) => ["new", "answered"].map((s) => s).reduce<Promise<any>>(async (found, s) => (await found) ?? (await call("GET", `/website/requests?status=${s}`, "office")).body.find((r: any) => r.id === id), Promise.resolve(undefined));
const photo = (name: string, type = "image/jpeg", bytes = 2000) => {
  const boundary = "----portalreq";
  const payload = Buffer.concat([Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="${name}"\r\nContent-Type: ${type}\r\n\r\n`), Buffer.alloc(bytes, 7), Buffer.from(`\r\n--${boundary}--\r\n`)]);
  return { payload, headers: { "content-type": `multipart/form-data; boundary=${boundary}` } };
};
const sendPhoto = (cookie: string, requestId: string, name: string, type?: string) => { const p = photo(name, type); return portal("POST", `/portal/requests/${requestId}/photos`, cookie, p.payload, p.headers); };
/** A finished service at a property, so many days ago. */
async function finished(customerId: string, propertyId: string, title: string, daysAgo: number, serviceTypeId: string) {
  const v = await call("POST", "/visits", "office", { title, customerId, propertyId, date: plus(today, -daysAgo), lines: [{ serviceTypeId, description: title, quantity: 1, unitPriceCents: 5000 }] });
  expect(v.status, JSON.stringify(v.body)).toBe(200);
  expect((await call("POST", `/visits/${v.body.id}/complete`, "office", {})).status).toBe(200);
  return v.body.id as string;
}

beforeAll(async () => {
  setPushTransport({ send: async (m) => m.map(() => ({ status: "ok" as const, id: "x" })) });
  setEmailTransport({ send: async (m) => { mails.push(m); } });
  app = await buildApp({ logger: false });
  const s = (await app.inject({ method: "POST", url: "/auth/signup", payload: { companyName: "Ask Co", firstName: "Pat", lastName: "Owner", email: email("owner"), password: "password123" } })).json();
  T.owner = s.token; companyId = s.company.id;
  await call("PUT", "/auth/policy", "owner", { twoFactorRequiredFor: "none" });
  await call("PUT", "/company", "owner", { name: "Ask Co", addressLine1: "1 Main", city: "Norman", state: "OK", zip: "73069", phone: "(405) 555-0800", email: "office@portalreq.test", timezone: "America/Chicago" });
  await call("POST", "/employees", "owner", { firstName: "Olive", lastName: "Office", email: email("office"), password: "password123", role: "manager" });
  T.office = (await app.inject({ method: "POST", url: "/auth/login", payload: { email: email("office"), password: "password123" } })).json().token;
  today = (await call("GET", "/my-day", "office")).body.today;
  await service("aeration", { name: "Core Aeration", priceCents: 8000 });
  await service("grub", { name: "Grub Control", pricing: "per_thousand", priceCents: 500, minimumCents: 3000 });
  await service("mowing", { name: "Mowing", priceCents: 4500 });
  // Lana pays for two rentals (only the first has a measured lawn); Tom lives in the first.
  await add("lana", { firstName: "Lana", lastName: "Lord", email: email("lana"), delivery: ["email"], property: { street: "1 Rental Rd", city: "Norman", zip: "73069" } });
  await db.execute(sql`update properties set lawn_sq_ft = 8000 where id = ${ID.lanaHome}`);
  ID.p2 = (await call("POST", "/properties", "office", { street: "2 Rental Rd", city: "Norman", state: "OK", zip: "73069", billToCustomerId: ID.lana })).body.id;
  await add("tom", { firstName: "Tom", lastName: "Tenant", email: email("tom"), delivery: ["email"] });
  expect((await call("POST", `/properties/${ID.lanaHome}/assign`, "office", { customerId: ID.tom, role: "resident", startDate: plus(today, -60) })).status).toBe(200);
  ID.weeds = await finished(ID.lana, ID.lanaHome, "Weed control", 10, ID.mowing);
});

afterAll(async () => {
  setEmailTransport(null);
  await app.close();
  await flushNotifications();
  await pool.end();
});

describe("Request a Service: what can be asked for, and what it costs", () => {
  it("until the office ticks services, customers tick from the website's list; then they tick the office's own", async () => {
    const cookie = await signIn(email("lana"));
    ID.lanaCookie = cookie;
    let r = await page(cookie);
    expect(r.offered).toEqual([]);
    expect(r.services.length).toBeGreaterThan(3);
    expect(r.photos).toBe(4);
    const cur = (await call("GET", "/website/portal-requests", "office")).body;
    expect(cur.options).toEqual({ showPrices: false, retreatDays: 30, straightToWaitlist: false });
    expect(cur.services.map((s: any) => [s.name, s.offered, s.price, s.bySize])).toEqual([["Core Aeration", false, "$80.00", false], ["Grub Control", false, "$5.00 per 1,000 sq ft (min $30.00)", true], ["Mowing", false, "$45.00", false]]);
    await choices({ serviceTypeIds: [ID.aeration, ID.grub] });
    r = await page(cookie);
    expect(r.services).toEqual([]);
    expect(r.offered).toEqual([{ id: ID.aeration, name: "Core Aeration" }, { id: ID.grub, name: "Grub Control" }]);
    // Prices are off as it starts.
    expect(r.places.map((p: any) => [p.address, p.pays, p.services.map((s: any) => s.name)])).toEqual([["1 Rental Rd, Norman, OK 73069", true, ["Core Aeration", "Grub Control"]], ["2 Rental Rd, Norman, OK 73069", true, ["Core Aeration", "Grub Control"]]]);
    expect(JSON.stringify(r)).not.toMatch(/Cents/);
  });

  it("with prices shown, the one who pays sees each service's price for that property; a resident never does", async () => {
    await choices({ showPrices: true });
    const r = await page(ID.lanaCookie);
    // 8,000 sq ft: aeration is flat, grub control is $5.00 per 1,000. The second lawn isn't measured, so no grub price there.
    expect(r.places.map((p: any) => p.services.map((s: any) => s.priceCents))).toEqual([[8000, 4000], [8000, null]]);
    const tom = await signIn(email("tom"));
    ID.tomCookie = tom;
    const t = await page(tom);
    expect(t.places).toMatchObject([{ address: "1 Rental Rd, Norman, OK 73069", pays: false }]);
    expect(t.places[0].services.map((s: any) => s.name)).toEqual(["Core Aeration", "Grub Control"]);
    expect(JSON.stringify(t)).not.toMatch(/Cents/);
  });
});

describe("Request a Service: sending one, and the office's work order", () => {
  it("services, a day and photos arrive together; one click puts the work order on the waiting list", async () => {
    const cookie = ID.lanaCookie;
    const base = { customerId: ID.lana, propertyId: ID.lanaHome };
    expect((await portal("POST", "/portal/requests", cookie, { ...base, serviceTypeIds: [ID.mowing] })).body.error).toMatch(/isn't offered here any more/);
    expect((await portal("POST", "/portal/requests", cookie, { ...base, serviceTypeIds: [ID.aeration], preferredDate: plus(today, -1) })).body.error).toBe("Pick today or a later day");
    const sent = await portal("POST", "/portal/requests", cookie, { ...base, serviceTypeIds: [ID.aeration, ID.grub], preferredDate: plus(today, 5), message: "The gate code is 4411." });
    expect(sent.status, JSON.stringify(sent.body)).toBe(200);
    expect(sent.body).toMatchObject({ listed: false, photos: 4 });
    const id = sent.body.id as string;

    // Photos: four at most, pictures only, their own request only, and not by the office looking in.
    for (const n of ["weeds-1.jpg", "weeds-2.jpg", "ants.png", "gate.jpg"]) expect((await sendPhoto(cookie, id, n, n.endsWith(".png") ? "image/png" : "image/jpeg")).status).toBe(200);
    expect((await sendPhoto(cookie, id, "fifth.jpg")).body.error).toBe("A request can have up to 4 photos");
    expect((await sendPhoto(ID.tomCookie, id, "not-mine.jpg")).status).toBe(404);
    const staff = (await call("POST", "/portal/view-as", "office", { customerId: ID.lana })).cookies.find((c) => c.name === "crewdesk_portal")!.value;
    expect((await sendPhoto(staff, id, "office.jpg")).status).toBe(403);
    const files = (await call("GET", `/customers/${ID.lana}/files`, "office")).body;
    expect(files.map((f: any) => f.fileName)).toEqual(["weeds-1.jpg", "weeds-2.jpg", "ants.png", "gate.jpg"]);
    expect(files[0].caption).toMatch(/^Sent with a request in the portal, [A-Z][a-z]{2} \d+, \d{4}$/);

    // The office's list: what was ticked, when, the price they saw, the photos, and that it can be listed.
    let r = await row(id);
    expect(r).toMatchObject({ kind: "portal", services: ["Core Aeration", "Grub Control"], serviceTypeIds: [ID.aeration, ID.grub], preferredDate: plus(today, 5), priceCents: 12000, canList: true, workOrder: null, retreat: null, status: "new" });
    expect(r.photos.map((p: any) => p.name)).toEqual(["weeds-1.jpg", "weeds-2.jpg", "ants.png", "gate.jpg"]);
    const note = (await db.execute<{ body: string }>(sql`select body from customer_notes where customer_id = ${ID.lana} order by created_at desc limit 1`)).rows[0].body;
    expect(note).toMatch(/^Customer portal: asked for a service\.\nAsked about: Core Aeration, Grub Control\.\n"The gate code is 4411\."\nWhen: on or after [A-Z][a-z]{2}, [A-Z][a-z]{2} \d+\.\nAddress: 1 Rental Rd, Norman, OK 73069\.$/);

    // The customer sees it as received.
    const mine = async () => (await page(cookie)).asked.find((a: any) => a.id === id);
    expect(await mine()).toMatchObject({ status: "Received", state: "received", photos: 4, retreat: false });

    // One click: a work order on the waiting list, priced for this lawn. A second click gives the same one.
    const made = await call("POST", `/website/requests/${id}/work-order`, "office", {});
    expect(made.status, JSON.stringify(made.body)).toBe(200);
    expect(made.body.made).toBe(true);
    expect((await call("POST", `/website/requests/${id}/work-order`, "office", {})).body).toMatchObject({ id: made.body.id, made: false });
    const wo = (await call("GET", `/visits/${made.body.id}`, "office")).body;
    expect(wo).toMatchObject({ title: "Core Aeration, Grub Control", customerId: ID.lana, propertyId: ID.lanaHome, date: null, status: "open", totalCents: 12000 });
    expect(wo.lines.map((l: any) => [l.description, l.unitPriceCents, l.serviceTypeId])).toEqual([["Core Aeration", 8000, ID.aeration], ["Grub Control", 4000, ID.grub]]);
    expect(wo.notes).toContain(`They'd like it on or after ${plus(today, 5)}.`);
    expect(wo.notes).toContain('They wrote: "The gate code is 4411."');
    expect(wo.notes).toContain("4 photos with the request");
    r = await row(id);
    expect(r).toMatchObject({ canList: false, workOrder: { id: made.body.id, label: made.body.label, status: "open", date: null } });

    // The customer follows it: on the list, then a day, then done.
    expect(await mine()).toMatchObject({ status: "On our list to be scheduled", state: "listed" });
    await db.execute(sql`update visits set date = ${plus(today, 6)} where id = ${made.body.id}`);
    expect((await mine()).status).toMatch(/^Scheduled for [A-Z][a-z]{2}, [A-Z][a-z]{2} \d+$/);
    await db.execute(sql`update visits set status = 'completed', completed_at = now() where id = ${made.body.id}`);
    expect((await mine()).status).toMatch(/^Done [A-Z][a-z]{2}, [A-Z][a-z]{2} \d+$/);
    // Put back, so the finished weed control stays the last service here.
    await db.execute(sql`update visits set status = 'cancelled', completed_at = null, date = null where id = ${made.body.id}`);
    expect(await mine()).toMatchObject({ status: "Answered" });
  });

  it("a note with nothing ticked is a message: there's nothing to make a work order from", async () => {
    const sent = await portal("POST", "/portal/requests", ID.lanaCookie, { customerId: ID.lana, propertyId: ID.p2, message: "Do you trim hedges?" });
    expect(sent.status).toBe(200);
    expect(await row(sent.body.id)).toMatchObject({ canList: false, priceCents: null, serviceTypeIds: [] });
    expect((await call("POST", `/website/requests/${sent.body.id}/work-order`, "office", {})).body.error).toMatch(/didn't tick a service you offer in the portal/);
  });
});

describe("Something isn't right since my last visit", () => {
  it("is about the last finished service at that address; a resident can ask, and the work order is the payer's, at no charge", async () => {
    const t = await page(ID.tomCookie);
    expect(t.retreatDays).toBe(30);
    expect(t.places[0].last).toMatchObject({ visitId: ID.weeds, what: "Weed control", doneOn: plus(today, -10), daysAgo: 10, guaranteed: true });
    // The second rental has had nothing done, so there's nothing to come back for.
    expect((await page(ID.lanaCookie)).places.map((p: any) => !!p.last)).toEqual([true, false]);
    expect((await portal("POST", "/portal/requests", ID.lanaCookie, { customerId: ID.lana, propertyId: ID.p2, retreat: true, message: "Weeds" })).body.error).toMatch(/We don't have a finished service at this address yet/);
    expect((await portal("POST", "/portal/requests", ID.tomCookie, { customerId: ID.tom, retreat: true })).status).toBe(400);

    const sent = await portal("POST", "/portal/requests", ID.tomCookie, { customerId: ID.tom, retreat: true, message: "Dandelions are back along the driveway." });
    expect(sent.status, JSON.stringify(sent.body)).toBe(200);
    expect(sent.body.listed).toBe(false);
    const r = await row(sent.body.id);
    expect(r).toMatchObject({ retreatVisitId: ID.weeds, canList: true, services: [], retreat: { visitId: ID.weeds, what: "Weed control", doneOn: plus(today, -10), daysAgo: 10, guaranteed: true, days: 30 } });
    const note = (await db.execute<{ body: string }>(sql`select body from customer_notes where customer_id = ${ID.tom} order by created_at desc limit 1`)).rows[0].body;
    expect(note).toMatch(/^Customer portal: says something isn't right since their last service\.\nAbout: Weed control, done [A-Z][a-z]{2}, [A-Z][a-z]{2} \d+ \(10 days ago, inside the 30-day guarantee\)\.\n"Dandelions are back along the driveway\."\nAddress: 1 Rental Rd, Norman, OK 73069\. \(They're a resident there, not the one who pays\.\)$/);
    // The office is told in the background: wait for that before looking.
    await flushNotifications();
    const told = ((await call("GET", "/notifications", "office")).body.items as any[]).find((i) => i.title === "Portal: a customer says something isn't right");
    expect(told.body).toMatch(/^Tom Tenant, 1 Rental Rd/);
    expect((await page(ID.tomCookie)).asked[0]).toMatchObject({ retreat: true, status: "Received" });

    const made = await call("POST", `/website/requests/${sent.body.id}/work-order`, "office", {});
    expect(made.status, JSON.stringify(made.body)).toBe(200);
    const wo = (await call("GET", `/visits/${made.body.id}`, "office")).body;
    expect(wo).toMatchObject({ title: "Re-treat: Weed control", customerId: ID.lana, propertyId: ID.lanaHome, date: null, totalCents: 0 });
    expect(wo.lines.map((l: any) => [l.description, l.unitPriceCents, l.amountCents, l.serviceTypeId])).toEqual([["Weed control", 0, 0, ID.mowing]]);
    expect(wo.notes).toContain("by Tom Tenant (the resident)");
    ID.retreatWo = made.body.id;
  });

  it("outside the guarantee days it still reaches the office, marked as outside", async () => {
    await choices({ retreatDays: 7 });
    expect((await page(ID.tomCookie)).places[0].last).toMatchObject({ daysAgo: 10, guaranteed: false });
    const sent = await portal("POST", "/portal/requests", ID.tomCookie, { customerId: ID.tom, retreat: true, message: "Clover by the mailbox." });
    expect((await row(sent.body.id)).retreat).toMatchObject({ guaranteed: false, days: 7 });
    const note = (await db.execute<{ body: string }>(sql`select body from customer_notes where customer_id = ${ID.tom} order by created_at desc limit 1`)).rows[0].body;
    expect(note).toContain("outside the 7-day guarantee");
    await choices({ retreatDays: 30 });
  });
});

describe("Straight onto the waiting list (the office's choice, off as it starts)", () => {
  it("only a request with nothing left to decide goes there by itself", async () => {
    await choices({ straightToWaitlist: true });
    // The one who pays, services offered, each with a price here: listed at once, and the office is told so.
    const plain = await portal("POST", "/portal/requests", ID.lanaCookie, { customerId: ID.lana, propertyId: ID.lanaHome, serviceTypeIds: [ID.aeration] });
    expect(plain.body.listed).toBe(true);
    const r = await row(plain.body.id);
    expect(r).toMatchObject({ status: "new", canList: false, workOrder: { status: "open", date: null } });
    expect((await call("GET", `/visits/${r.workOrder.id}`, "office")).body).toMatchObject({ title: "Core Aeration", totalCents: 8000, date: null, customerId: ID.lana });
    await flushNotifications();
    const told = ((await call("GET", "/notifications", "office")).body.items as any[]).find((i) => i.title === "Portal: a customer asked for a service" && /It's on the waiting list\.$/.test(i.body));
    expect(told).toBeTruthy();
    expect((await page(ID.lanaCookie)).asked[0]).toMatchObject({ id: plain.body.id, status: "On our list to be scheduled" });
    // No price for an unmeasured lawn: it waits for the office.
    expect((await portal("POST", "/portal/requests", ID.lanaCookie, { customerId: ID.lana, propertyId: ID.p2, serviceTypeIds: [ID.grub] })).body.listed).toBe(false);
    // A resident asking for something with a price: it waits (the one who pays hasn't agreed to it).
    expect((await portal("POST", "/portal/requests", ID.tomCookie, { customerId: ID.tom, serviceTypeIds: [ID.aeration] })).body.listed).toBe(false);
    // A re-treat inside the guarantee: listed at once, at no charge, even from the resident.
    const again = await portal("POST", "/portal/requests", ID.tomCookie, { customerId: ID.tom, retreat: true, message: "Still seeing dandelions." });
    expect(again.body.listed).toBe(true);
    const rr = await row(again.body.id);
    expect((await call("GET", `/visits/${rr.workOrder.id}`, "office")).body).toMatchObject({ title: "Re-treat: Weed control", totalCents: 0, customerId: ID.lana });
    await choices({ straightToWaitlist: false });
    // Off again: the same plain request waits.
    expect((await portal("POST", "/portal/requests", ID.lanaCookie, { customerId: ID.lana, propertyId: ID.lanaHome, serviceTypeIds: [ID.aeration] })).body.listed).toBe(false);
  });
});
