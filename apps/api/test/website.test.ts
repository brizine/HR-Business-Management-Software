/** The public website: the facts it reads, the request form (two steps, spam checks, leads, the waiting list) and the office's list. */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { FastifyInstance } from "fastify";
import { buildApp } from "../src/app";
import { pool } from "../src/db";
import { setEmailTransport } from "../src/lib/channels";
import { flushNotifications, setPushTransport } from "../src/lib/notify";

let app: FastifyInstance;
const suffix = Date.now();
const email = (n: string) => `${n}-${suffix}@site.test`;
const T: Record<string, string> = {};
const ID: Record<string, string> = {};
/** A phone number no other run of these tests has used. */
const phone = (n: number) => `405${String(suffix).slice(-4)}${String(n).padStart(3, "0")}`;

async function call(method: string, url: string, who: string | null, payload?: unknown, headers: Record<string, string> = {}) {
  const res = await app.inject({ method: method as never, url, payload: payload as never, headers: { ...(who ? { authorization: `Bearer ${T[who]}` } : {}), ...headers } });
  let body: any = null;
  try { body = res.json(); } catch { body = null; }
  return { status: res.statusCode, body, headers: res.headers };
}
/** Step one, as the site's form sends it. */
const ask = (over: Record<string, unknown> = {}) => call("POST", "/public/website/requests", null, {
  company: ID.company, name: "Dana Whitfield", street: "412 Elm Ave", zip: "73069", phone: phone(1), textConsent: true,
  consentWording: "Text me about my estimate.", page: "/weed-control/", referrer: "https://www.google.com/", elapsedMs: 9000, trap: "", ...over,
});
const list = async (status = "new") => (await call("GET", `/website/requests?status=${status}`, "office")).body as any[];
const customer = async (id: string) => (await call("GET", `/customers/${id}`, "office")).body;

beforeAll(async () => {
  process.env.WEBSITE_RATE_LIMIT = "200";
  setPushTransport({ send: async (m) => m.map(() => ({ status: "ok" as const, id: "x" })) });
  setEmailTransport({ send: async () => {} });
  app = await buildApp({ logger: false });
  T.owner = (await app.inject({ method: "POST", url: "/auth/signup", payload: { companyName: "Green Blade Lawn", firstName: "Lee", lastName: "Owner", email: email("owner"), password: "password123" } })).json().token;
  await call("PUT", "/auth/policy", "owner", { twoFactorRequiredFor: "none" });
  ID.company = (await pool.query("select company_id from employees where email = $1", [email("owner")])).rows[0].company_id;
  await call("PUT", "/company", "owner", { name: "Green Blade Lawn", phone: "(405) 555-0100", email: "office@site.test", addressLine1: "1 Main St", city: "Norman", state: "OK", zip: "73069", timezone: "America/Chicago" });
  ID.office = (await call("POST", "/employees", "owner", { firstName: "Olive", lastName: "Office", email: email("office"), password: "password123", role: "manager" })).body.id;
  T.office = (await app.inject({ method: "POST", url: "/auth/login", payload: { email: email("office"), password: "password123" } })).json().token;
  await call("POST", "/employees", "owner", { firstName: "Cal", lastName: "Crew", email: email("crew"), password: "password123", role: "employee" });
  T.crew = (await app.inject({ method: "POST", url: "/auth/login", payload: { email: email("crew"), password: "password123" } })).json().token;
});

afterAll(async () => {
  await app.close();
  await flushNotifications();
  await pool.end();
});

describe("the website's settings", () => {
  it("only managers in Customers & billing see them", async () => {
    expect((await call("GET", "/website", "crew")).status).toBe(403);
    expect((await call("GET", "/website/requests", "crew")).status).toBe(403);
    expect((await call("GET", "/website", null)).status).toBe(401);
  });

  it("starts switched off, on the waiting list, open on weekdays", async () => {
    const { body } = await call("GET", "/website", "office");
    expect(body.settings).toMatchObject({ enabled: false, accepting: "waitlist", areas: [], loginUrl: null });
    expect(body.settings.hours.mon).toEqual({ open: "08:00", close: "17:00" });
    expect(body.settings.hours.sat).toBeNull();
    expect(body.counts).toEqual({ new: 0, answered: 0, spam: 0 });
    expect(body.typicalAnswerMinutes).toBeNull();
  });

  it("gives the site nothing, and takes no requests, until it's switched on", async () => {
    const info = await call("GET", `/public/website/info?company=${ID.company}`, null);
    expect(info.status).toBe(200);
    expect(info.body).toEqual({ enabled: false });
    const r = await ask();
    expect(r.status).toBe(503);
    expect(r.body.code).toBe("website_off");
    expect((await call("GET", `/public/website/jobs?company=${ID.company}`, null)).status).toBe(404);
    expect((await call("GET", "/public/website/info?company=nope", null)).status).toBe(404);
  });

  it("saves hours, towns and the login link, and checks them", async () => {
    expect((await call("PUT", "/website/settings", "office", { hours: { mon: { open: "17:00", close: "08:00" }, tue: null, wed: null, thu: null, fri: null, sat: null, sun: null } })).status).toBe(400);
    expect((await call("PUT", "/website/settings", "office", { areas: [{ name: "Norman", zips: ["7306"] }] })).status).toBe(400);
    expect((await call("PUT", "/website/settings", "office", { loginUrl: "not a link" })).status).toBe(400);
    const saved = await call("PUT", "/website/settings", "office", {
      enabled: true,
      hours: { mon: { open: "08:00", close: "17:00" }, tue: { open: "08:00", close: "17:00" }, wed: { open: "08:00", close: "17:00" }, thu: { open: "08:00", close: "17:00" }, fri: { open: "08:00", close: "16:30" }, sat: null, sun: null },
      areas: [{ name: "Norman", zips: ["73069", "73071"] }, { name: "South Oklahoma City", city: "Oklahoma City", zips: ["73170"] }, { name: "Moore", zips: [] }],
      loginUrl: "https://login.example.com/",
    });
    expect(saved.status).toBe(200);
    expect(saved.body.accepting).toBe("waitlist");
    // One setting on its own leaves the rest alone.
    const again = await call("PUT", "/website/settings", "office", { loginUrl: "" });
    expect(again.body).toMatchObject({ enabled: true, loginUrl: null });
    // No link of its own: the site's Account Log In goes to this company's Crewdesk customer portal.
    const portal = await call("GET", `/public/website/info?company=${ID.company}`, null);
    expect(portal.body.loginUrl).toMatch(new RegExp(`/portal\\?c=${ID.company}$`));
    expect(again.body.areas).toHaveLength(3);
    await call("PUT", "/website/settings", "office", { loginUrl: "https://login.example.com/" });
  });

  it("hands the site the company facts", async () => {
    const info = await call("GET", `/public/website/info?company=${ID.company}`, null);
    // Never a kept copy, and stamped with Crewdesk's clock: a flip of the switch shows on the site's next page.
    expect(info.headers["cache-control"]).toBe("no-cache, no-store, max-age=0");
    expect(Math.abs(Date.now() - info.body.asOf)).toBeLessThan(60_000);
    expect(info.body).toMatchObject({
      enabled: true, accepting: "waitlist", loginUrl: "https://login.example.com/", textNumber: null, reviewUrl: null,
      company: { id: ID.company, name: "Green Blade Lawn", phone: "(405) 555-0100", email: "office@site.test", addressLine1: "1 Main St", city: "Norman", state: "OK", zip: "73069" },
      hoursLines: ["Monday to Thursday, 8 am to 5 pm", "Friday, 8 am to 4:30 pm"],
    });
    expect(info.body.areas.map((a: any) => a.name)).toEqual(["Norman", "South Oklahoma City", "Moore"]);
    // Nothing private rides along.
    expect(JSON.stringify(info.body)).not.toMatch(/stripe|secret|textingKey|token/i);
  });

  it("lets any site call the public side, and only that", async () => {
    const pre = await call("OPTIONS", "/public/website/requests", null, undefined, { origin: "https://www.example.com", "access-control-request-method": "POST", "access-control-request-headers": "content-type" });
    expect(pre.status).toBe(204);
    expect(pre.headers["access-control-allow-origin"]).toBe("*");
    expect(pre.headers["access-control-allow-credentials"]).toBeUndefined();
    const got = await call("GET", `/public/website/info?company=${ID.company}`, null, undefined, { origin: "https://www.example.com" });
    expect(got.headers["access-control-allow-origin"]).toBe("*");
    const priv = await call("GET", "/website", "office", undefined, { origin: "https://www.example.com" });
    expect(priv.headers["access-control-allow-origin"]).toBeUndefined();
  });
});

describe("a request from the website", () => {
  it("checks what was typed", async () => {
    expect((await ask({ phone: "555-0100" })).status).toBe(400);
    expect((await ask({ name: "" })).status).toBe(400);
    expect((await ask({ street: "" })).status).toBe(400);
    expect((await ask({ zip: "7306" })).status).toBe(400);
    expect(await list()).toHaveLength(0);
  });

  it("is saved at step one as a lead on the waiting list, with the property at the address", async () => {
    const r = await ask({ service: "weed-control" });
    expect(r.status).toBe(200);
    expect(r.body.kind).toBe("waitlist");
    expect(r.body.token).toMatch(/^[0-9a-f]{48}$/);
    ID.first = r.body.id; T.first = r.body.token;
    const [row] = await list();
    expect(row).toMatchObject({ id: ID.first, kind: "waitlist", name: "Dana Whitfield", street: "412 Elm Ave", zip: "73069", city: "Norman", services: ["weed-control"], textConsent: true, textConsentWording: "Text me about my estimate.", page: "/weed-control/", referrer: "https://www.google.com/", status: "new", matchedExisting: false, detailsAt: null });
    expect(row.tokenHash).toBeUndefined();
    expect(row.textConsentAt).toBeTruthy();
    expect(row.customer).toMatchObject({ name: "Dana Whitfield", status: "lead" });
    ID.dana = row.customer.id;
    const c = await customer(ID.dana);
    expect(c).toMatchObject({ firstName: "Dana", lastName: "Whitfield", source: "Website", status: "lead", delivery: ["text"], billingStreet: "412 Elm Ave", billingCity: "Norman", billingZip: "73069" });
    expect(c.email).toBeNull();
    const props = (await pool.query("select p.street, p.city, p.zip, a.role, a.end_date from property_assignments a join properties p on p.id = a.property_id where a.customer_id = $1", [ID.dana])).rows;
    expect(props).toEqual([{ street: "412 Elm Ave", city: "Norman", zip: "73069", role: "bill_to", end_date: null }]);
    // Tagged so everyone waiting can be offered a place together.
    const tags = (await pool.query("select name from crm_tags where id = any($1)", [c.tagIds])).rows.map((t) => t.name);
    expect(tags).toEqual(["Wants a spot"]);
    expect((await call("GET", "/website", "office")).body.wantsASpotTagId).toBe(c.tagIds[0]);
  });

  it("tells the office, and says what was asked on the customer's timeline", async () => {
    await flushNotifications();
    const items = (await call("GET", "/notifications", "office")).body.items as any[];
    const n = items.find((i) => i.title === "Website: someone wants a spot");
    expect(n.body).toContain("Dana Whitfield, 412 Elm Ave, 73069");
    expect(n.link).toEqual({ screen: "website-requests" });
    const crew = (await call("GET", "/notifications", "crew")).body.items as any[];
    expect(crew.some((i) => i.title.startsWith("Website"))).toBe(false);
    const tl = (await call("GET", `/customers/${ID.dana}/timeline?kinds=note`, "office")).body;
    const note = (tl.items ?? tl).find((i: any) => i.kind === "note");
    expect(note.body).toContain("wants a spot on the waiting list");
    expect(note.body).toContain("Asked about: Weed Control.");
    expect(note.body).toContain("Agreed to texts");
    expect(note.body).toContain("page /weed-control/");
  });

  it("takes step two onto the same request", async () => {
    expect((await call("POST", `/public/website/requests/${ID.first}/details`, null, { token: "x".repeat(48), email: "dana@example.com" })).status).toBe(404);
    expect((await call("POST", `/public/website/requests/${ID.first}/details`, null, { token: T.first, email: "not-an-email" })).status).toBe(400);
    const r = await call("POST", `/public/website/requests/${ID.first}/details`, null, { token: T.first, email: "Dana@Example.com", services: ["weed-control", "fertilization"], yard: "whole", message: "Gate on the left side." });
    expect(r.status).toBe(200);
    const [row] = await list();
    expect(row).toMatchObject({ email: "dana@example.com", services: ["weed-control", "fertilization"], yard: "whole", message: "Gate on the left side.", emailMatch: null });
    expect(row.detailsAt).toBeTruthy();
    expect((await customer(ID.dana)).email).toBe("dana@example.com");
    const tl = (await call("GET", `/customers/${ID.dana}/timeline?kinds=note`, "office")).body;
    const notes = (tl.items ?? tl).filter((i: any) => i.kind === "note");
    expect(notes).toHaveLength(1);
    expect(notes[0].body).toContain("Asked about: Weed Control, Fertilization. Front and back yard.");
    expect(notes[0].body).toContain('"Gate on the left side."');
  });

  it("is the same request when Continue is tapped again", async () => {
    const r = await ask({ street: "412  elm ave." });
    expect(r.body.id).toBe(ID.first);
    expect(r.body.token).not.toBe(T.first);
    expect(await list()).toHaveLength(1);
    // The old pass no longer opens it; the new one does.
    expect((await call("POST", `/public/website/requests/${ID.first}/details`, null, { token: T.first })).status).toBe(404);
    expect((await call("POST", `/public/website/requests/${ID.first}/details`, null, { token: r.body.token })).status).toBe(200);
    expect((await list())[0]).toMatchObject({ email: "dana@example.com", yard: "whole" });
  });

  it("asks for an estimate once the switch says open", async () => {
    expect((await call("PUT", "/website/settings", "office", { accepting: "open" })).body.accepting).toBe("open");
    expect((await call("GET", `/public/website/info?company=${ID.company}`, null)).body.accepting).toBe("open");
    const r = await ask({ name: "Sam", street: "88 Oak St", zip: "73170", phone: phone(2), textConsent: false, consentWording: "Text me about my estimate." });
    expect(r.body.kind).toBe("estimate");
    const row = (await list()).find((x) => x.id === r.body.id);
    expect(row).toMatchObject({ kind: "estimate", city: "Oklahoma City", textConsent: false, textConsentAt: null, textConsentWording: null });
    const c = await customer(row.customer.id);
    expect(c).toMatchObject({ firstName: "Sam", lastName: null, delivery: ["email"], tagIds: [], billingCity: "Oklahoma City" });
    await flushNotifications();
    const items = (await call("GET", "/notifications", "office")).body.items as any[];
    expect(items.some((i) => i.title === "Website: someone wants an estimate")).toBe(true);
  });

  it("goes to the customer whose phone it came from, not a second one", async () => {
    const known = (await call("POST", "/customers", "office", { firstName: "Pat", lastName: "Known", phone: phone(3), email: "pat@example.com", property: { street: "5 Birch Ln", city: "Norman", zip: "73071" } })).body;
    const before = Number((await pool.query("select count(*) from customers where company_id = $1", [ID.company])).rows[0].count);
    const r = await ask({ name: "Patricia Known", street: "5 birch ln", zip: "73071", phone: phone(3) });
    const row = (await list()).find((x) => x.id === r.body.id);
    expect(row).toMatchObject({ matchedExisting: true, customer: { id: known.id, name: "Pat Known", status: "active" } });
    expect(row.propertyId).toBeTruthy();
    expect(Number((await pool.query("select count(*) from customers where company_id = $1", [ID.company])).rows[0].count)).toBe(before);
    // Step two never changes what the office has on file for them.
    await call("POST", `/public/website/requests/${r.body.id}/details`, null, { token: r.body.token, email: "other@example.com" });
    expect((await customer(known.id)).email).toBe("pat@example.com");
  });

  it("says when the email at step two is already another customer's", async () => {
    const r = await ask({ name: "Dee Whitfield", street: "9 Pine Ct", zip: "73069", phone: phone(4) });
    await call("POST", `/public/website/requests/${r.body.id}/details`, null, { token: r.body.token, email: "dana@example.com" });
    const row = (await list()).find((x) => x.id === r.body.id);
    expect(row.emailMatch).toMatchObject({ id: ID.dana, name: "Dana Whitfield" });
    expect(row.customer.id).not.toBe(ID.dana);
  });
});

describe("the site's other forms", () => {
  it("takes the whole estimate form in one step: email, yard and a note with the name and address", async () => {
    const r = await ask({ name: "Olin Marsh", street: "77 Birch Ct", phone: phone(41), email: "Olin@Example.com", yard: "front", message: "Dog in the back yard.", service: "grub-control" });
    expect(r.status).toBe(200);
    const row = (await list()).find((x) => x.id === r.body.id);
    expect(row).toMatchObject({ kind: "estimate", email: "olin@example.com", yard: "front", message: "Dog in the back yard.", services: ["grub-control"], emailMatch: null });
    const c = await customer(row.customer.id);
    expect(c).toMatchObject({ email: "olin@example.com", status: "lead", billingStreet: "77 Birch Ct" });
    const tl = (await call("GET", `/customers/${row.customer.id}/timeline?kinds=note`, "office")).body;
    const note = (tl.items ?? tl).find((i: any) => i.kind === "note");
    expect(note.body).toContain("wants a free estimate");
    expect(note.body).toContain("Asked about: Grub Control. Front yard only.");
    expect(note.body).toContain("Email: olin@example.com.");
  });

  it("says when the email sent with the form is already another customer's", async () => {
    const r = await ask({ name: "Olin Marsh Jr", street: "78 Birch Ct", phone: phone(42), email: "olin@example.com" });
    const row = (await list()).find((x) => x.id === r.body.id);
    expect(row.emailMatch).toMatchObject({ name: "Olin Marsh" });
  });

  it("files a message from the Contact Us page with no address: a lead, no property, no tag", async () => {
    expect((await ask({ kind: "message", name: "Rosa Lind", street: undefined, zip: undefined, phone: phone(43), email: "rosa@example.com" })).status).toBe(400);
    const r = await ask({ kind: "message", name: "Rosa Lind", street: undefined, zip: undefined, phone: phone(43), email: "rosa@example.com", message: "Do you treat for armyworms?" });
    expect(r.status).toBe(200);
    expect(r.body.kind).toBe("message");
    const row = (await list()).find((x) => x.id === r.body.id);
    expect(row).toMatchObject({ kind: "message", street: "", propertyId: null, message: "Do you treat for armyworms?" });
    const c = await customer(row.customer.id);
    expect(c).toMatchObject({ firstName: "Rosa", lastName: "Lind", status: "lead", source: "Website", billingStreet: null, tagIds: [] });
    expect((await pool.query("select 1 from property_assignments where customer_id = $1", [row.customer.id])).rowCount).toBe(0);
    const tl = (await call("GET", `/customers/${row.customer.id}/timeline?kinds=note`, "office")).body;
    const note = (tl.items ?? tl).find((i: any) => i.kind === "note");
    expect(note.body).toContain("Website message from the Contact Us page.");
    expect(note.body).toContain('"Do you treat for armyworms?"');
    expect(note.body).not.toContain("Address:");
    await flushNotifications();
    const items = (await call("GET", "/notifications", "office")).body.items as any[];
    expect(items.find((i) => i.title === "Website: someone sent a message").body).toContain("Rosa Lind. ");
  });

  it("keeps a request for an online account, and one to start service with the services ticked, as what they are", async () => {
    await call("PUT", "/website/settings", "office", { accepting: "waitlist" });
    const account = await ask({ kind: "account", name: "Pat Rowe", street: "9 Cedar Ln", phone: phone(44), email: "pat@example.com" });
    const start = await ask({ kind: "start", name: "Sam Yoder", street: "10 Cedar Ln", phone: phone(45), email: "sam@example.com", services: ["lawn-care-program", "core-aeration"] });
    await call("PUT", "/website/settings", "office", { accepting: "open" });
    expect((await ask({ kind: "start", name: "Sam Yoder", street: "", phone: phone(46) })).status).toBe(400);
    const rows = await list();
    const a = rows.find((x) => x.id === account.body.id), b = rows.find((x) => x.id === start.body.id);
    // Not a place on the waiting list, even while the company is full.
    expect(a).toMatchObject({ kind: "account", street: "9 Cedar Ln" });
    expect(b).toMatchObject({ kind: "start", services: ["lawn-care-program", "core-aeration"] });
    expect((await customer(a.customer.id)).tagIds).toEqual([]);
    const tl = (await call("GET", `/customers/${b.customer.id}/timeline?kinds=note`, "office")).body;
    const note = (tl.items ?? tl).find((i: any) => i.kind === "note");
    expect(note.body).toContain("wants to start service");
    expect(note.body).toContain("Asked about: Eco Lawn Service, Core Aeration.");
  });
});

describe("requests a program sent", () => {
  it("are asked to send again when they come too fast for a person", async () => {
    const r = await ask({ phone: phone(10), elapsedMs: 300 });
    expect(r.status).toBe(400);
    expect(r.body.code).toBe("too_fast");
  });

  it("are held, with no customer made and nobody told", async () => {
    const before = Number((await pool.query("select count(*) from customers where company_id = $1", [ID.company])).rows[0].count);
    const trap = await ask({ name: "Robo One", phone: phone(11), trap: "http://spam.example" });
    const bare = await ask({ name: "Robo Two", phone: phone(12), elapsedMs: undefined });
    const link = await ask({ name: "Buy now https://spam.example", phone: phone(13) });
    for (const r of [trap, bare, link]) { expect(r.status).toBe(200); expect(r.body.token).toBeTruthy(); }
    const held = await list("spam");
    expect(held.map((h) => h.spamReason).sort()).toEqual(["A hidden box that people never see was filled in", "It has a web link where a name or address belongs", "It was not sent from the website's form"]);
    expect(held.every((h) => h.customer === null)).toBe(true);
    expect(Number((await pool.query("select count(*) from customers where company_id = $1", [ID.company])).rows[0].count)).toBe(before);
    await flushNotifications();
    const items = (await call("GET", "/notifications", "office")).body.items as any[];
    expect(items.some((i) => /Robo|Buy now/.test(i.body))).toBe(false);
    expect((await call("GET", "/website", "office")).body.counts.spam).toBe(3);
    ID.heldReal = held.find((h) => h.name === "Robo Two").id;
    ID.heldJunk = held.find((h) => h.name === "Robo One").id;
  });

  it("can be let through or thrown away by the office", async () => {
    expect((await call("POST", `/website/requests/${ID.heldReal}/answered`, "office", {})).status).toBe(400);
    expect((await call("POST", `/website/requests/${ID.heldReal}/not-spam`, "office")).status).toBe(200);
    const row = (await list()).find((x) => x.id === ID.heldReal);
    expect(row).toMatchObject({ status: "new", spamReason: null, customer: { name: "Robo Two", status: "lead" } });
    expect((await call("POST", `/website/requests/${ID.heldReal}/not-spam`, "office")).status).toBe(400);
    expect((await call("DELETE", `/website/requests/${ID.heldReal}`, "office")).status).toBe(400);
    expect((await call("DELETE", `/website/requests/${ID.heldJunk}`, "office")).status).toBe(200);
    expect(await list("spam")).toHaveLength(1);
  });

  it("are slowed down when one address sends too many", async () => {
    process.env.WEBSITE_RATE_LIMIT = "2";
    const slow = await buildApp({ logger: false });
    const send = () => slow.inject({ method: "POST", url: "/public/website/requests", payload: { company: ID.company, name: "", street: "", phone: "" } });
    expect((await send()).statusCode).toBe(400);
    expect((await send()).statusCode).toBe(400);
    expect((await send()).statusCode).toBe(429);
    await slow.close();
    process.env.WEBSITE_RATE_LIMIT = "200";
  });
});

describe("the office's list", () => {
  it("marks a request answered and back, and gives the usual wait", async () => {
    expect((await call("POST", `/website/requests/${ID.first}/answered`, "crew", {})).status).toBe(403);
    await pool.query("update website_requests set created_at = now() - interval '90 minutes' where id = $1", [ID.first]);
    expect((await call("POST", `/website/requests/${ID.first}/answered`, "office", {})).status).toBe(200);
    const done = await list("answered");
    expect(done).toHaveLength(1);
    expect(done[0]).toMatchObject({ id: ID.first, status: "answered", answeredById: ID.office });
    const home = (await call("GET", "/website", "office")).body;
    expect(home.counts.answered).toBe(1);
    expect(home.typicalAnswerMinutes).toBe(90);
    await call("POST", `/website/requests/${ID.first}/answered`, "office", { answered: false });
    expect(await list("answered")).toHaveLength(0);
    expect((await list()).find((x) => x.id === ID.first)).toMatchObject({ status: "new", answeredAt: null, answeredById: null });
  });

  it("is each company's own", async () => {
    T.other = (await app.inject({ method: "POST", url: "/auth/signup", payload: { companyName: "Other Lawn", firstName: "Ola", lastName: "Other", email: email("other"), password: "password123" } })).json().token;
    await call("PUT", "/auth/policy", "other", { twoFactorRequiredFor: "none" });
    expect((await call("GET", "/website/requests", "other")).body).toEqual([]);
    expect((await call("POST", `/website/requests/${ID.first}/answered`, "other", {})).status).toBe(404);
  });
});

describe("careers on the website", () => {
  it("lists open jobs with the day each was posted", async () => {
    ID.job = (await call("POST", "/jobs", "owner", { title: "Lawn Technician", location: "Norman, OK", description: "Treat lawns on a set route.", payRange: "$18 to $22 an hour" })).body.id;
    await call("POST", "/jobs", "owner", { title: "Old Posting", status: "closed" });
    const feed = await call("GET", `/public/website/jobs?company=${ID.company}`, null);
    expect(feed.body.jobs).toHaveLength(1);
    expect(feed.body.jobs[0]).toMatchObject({ id: ID.job, title: "Lawn Technician", location: "Norman, OK", payRange: "$18 to $22 an hour" });
    // Each comes with its application (the standard one until the office writes its own), and the line for the next opening is on.
    expect(feed.body.jobs[0].application).toMatchObject({ signature: true, signatureRequired: true });
    expect(feed.body.jobs[0].statement).toContain("Green Blade Lawn");
    expect(feed.body.general).toMatchObject({ title: "Next available position" });
    expect(new Date(feed.body.jobs[0].postedAt).getTime()).toBeGreaterThan(Date.now() - 60_000);
    // Crewdesk's own careers page gets the date too.
    expect((await call("GET", `/public/${ID.company}/jobs`, null)).body.jobs[0].postedAt).toBeTruthy();
  });

  it("puts an application on the Hiring board, and drops a program's", async () => {
    const who = {
      firstName: "Jo", lastName: "Applicant", email: "jo@example.com", phone: "405-555-0199", notes: "Two seasons of spraying.",
      application: {
        answers: { street: "12 Oak St", city: "Norman, OK 73069", adult: "yes", eligible: "yes", license: "yes", emp1: "Acme Lawn, Norman, 405-555-0111", references: "Pat Smith, 405-555-0112, neighbor" },
        signature: { w: 300, h: 100, d: "M10 50 L120 40 L200 60" },
      },
    };
    expect((await call("POST", `/public/website/jobs/${ID.job}/apply`, null, { ...who, elapsedMs: 200 })).body.code).toBe("too_fast");
    expect((await call("POST", `/public/website/jobs/${ID.job}/apply`, null, { ...who, firstName: "Bot", elapsedMs: 9000, trap: "x" })).body).toEqual({ ok: true });
    expect((await call("POST", `/public/website/jobs/${ID.job}/apply`, null, { ...who, firstName: "Bare" })).body).toEqual({ ok: true });
    expect((await call("POST", `/public/website/jobs/${ID.job}/apply`, null, { ...who, elapsedMs: 9000, trap: "" })).status).toBe(200);
    const board = (await call("GET", `/applicants?jobId=${ID.job}`, "owner")).body as any[];
    expect(board.map((a) => a.firstName)).toEqual(["Jo"]);
    await flushNotifications();
    const items = (await call("GET", "/notifications", "owner")).body.items as any[];
    expect(items.some((i) => i.title === "New applicant: Lawn Technician" && i.body.includes("from the website"))).toBe(true);
    expect((await call("POST", `/public/website/jobs/${ID.company}/apply`, null, { ...who, elapsedMs: 9000 })).status).toBe(404);
  });
});
