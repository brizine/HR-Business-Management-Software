/**
 * A customer's other people and texts: contacts with a cell phone, other phone and email; each one's own agreement to
 * texts about the service (a switch, on the customer's record with the number and the contact); an invoice or
 * estimate texted to a contact who agreed, or to a number someone asked for it at (a relative who called to pay); a
 * contact's STOP being theirs alone; and the website form's texts box counting for the number typed on it. Against a
 * pretend texting provider.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { FastifyInstance } from "fastify";
import { and, eq } from "drizzle-orm";
import { buildApp } from "../src/app";
import { db, pool } from "../src/db";
import { customerConsents, customerContacts, customers, websiteRequests } from "../src/db/schema";
import { setEmailTransport, type EmailMessage } from "../src/lib/channels";
import { contactsToNotify, reachContact } from "../src/lib/propertyContacts";
import { companyInfo } from "../src/lib/customerMessages";
import { flushNotifications, setPushTransport } from "../src/lib/notify";
import { TEXT_QUEUE, receiveText, setTextingProvider } from "../src/lib/texting";

let app: FastifyInstance;
const suffix = Date.now();
const email = (n: string) => `${n}-${suffix}@kin.test`;
const T: Record<string, string> = {};
const ID: Record<string, string> = {};
const mails: EmailMessage[] = [];
const texts: { to: string; body: string }[] = [];
const KEY = `kin-key-${suffix}`;
let companyId = "";
TEXT_QUEUE.gapMs = 0;
setTextingProvider({
  ready: true,
  async check(c) { if (c.key !== KEY) throw new Error("Talkroute didn't accept that API key"); return { accountName: "Test" }; },
  async numbers() { return [{ number: "+14055550899", label: "Office", canSend: true }]; },
  async send(_c, to, body) { texts.push({ to, body }); return { id: `kin_${suffix}_${texts.length}` }; },
  async inbound() { return []; },
});

async function call(method: string, url: string, who: string | null, payload?: unknown) {
  const res = await app.inject({ method: method as never, url, payload: payload as never, headers: who ? { authorization: `Bearer ${T[who]}` } : {} });
  let body: any = null;
  try { body = res.json(); } catch { body = res.rawPayload; }
  return { status: res.statusCode, body };
}
const choices = async (patch: Record<string, unknown>) => {
  const o = (await call("GET", "/texting/settings", "owner")).body.options;
  expect((await call("PUT", "/texting/settings/options", "owner", { ...o, ...patch })).status).toBe(200);
};
const contacts = async (customerId: string) => (await call("GET", `/customers/${customerId}`, "office")).body.contacts as any[];
const record = async (customerId: string) => (await call("GET", `/texting/customers/${customerId}`, "office")).body.service.record as any[];
const draft = async (customerId: string) => (await call("POST", "/invoices", "office", { customerId, lines: [{ description: "Fertilizer", quantity: 1, unitPriceCents: 4500 }] })).body.id as string;
/** Hal's details as the Customer Info box sends them, with these contacts. */
const hal = (list: unknown[]) => ({ firstName: "Hal", lastName: "Husband", phone: "(405) 555-0811", email: email("hal"), contacts: list });

beforeAll(async () => {
  setPushTransport({ send: async (m) => m.map(() => ({ status: "ok" as const, id: "x" })) });
  setEmailTransport({ send: async (m) => { mails.push(m); } });
  app = await buildApp({ logger: false });
  const s = (await app.inject({ method: "POST", url: "/auth/signup", payload: { companyName: "Kin Co", firstName: "Pat", lastName: "Owner", email: email("owner"), password: "password123" } })).json();
  T.owner = s.token; companyId = s.company.id;
  await call("PUT", "/auth/policy", "owner", { twoFactorRequiredFor: "none" });
  await call("PUT", "/company", "owner", { name: "Kin Co", addressLine1: "1 Main", city: "Norman", state: "OK", zip: "73069", phone: "(405) 555-0800", email: "office@kin.test", timezone: "America/Chicago" });
  await call("POST", "/employees", "owner", { firstName: "Olive", lastName: "Office", email: email("office"), password: "password123", role: "manager" });
  T.office = (await app.inject({ method: "POST", url: "/auth/login", payload: { email: email("office"), password: "password123" } })).json().token;
  expect((await call("PUT", "/texting/settings", "owner", { apiKey: KEY, fromNumber: "405-555-0899" })).status).toBe(200);
  const r = await call("POST", "/customers", "office", { ...hal([{ name: "Wanda Wife", relation: "Spouse", phone: "(405) 555-0821", otherPhone: "(405) 555-0822", email: email("wanda"), notify: true }]), property: { street: "8 Kin Ln", city: "Norman", zip: "73069" } });
  expect(r.status, JSON.stringify(r.body)).toBe(200);
  ID.hal = r.body.id; ID.home = r.body.propertyId;
});

afterAll(async () => {
  setTextingProvider(null); setEmailTransport(null);
  await app.close();
  await flushNotifications();
  await pool.end();
});

describe("a customer's contacts and texts", () => {
  it("contacts have a cell phone, an other phone and an email; one who gets service notifications needs a way to reach them", async () => {
    const [w] = await contacts(ID.hal);
    expect(w).toMatchObject({ name: "Wanda Wife", relation: "Spouse", phone: "(405) 555-0821", otherPhone: "(405) 555-0822", email: email("wanda"), notify: true, textServiceAt: null });
    ID.wanda = w.id;
    const bad = await call("PUT", `/customers/${ID.hal}`, "office", hal([{ id: w.id, name: "Wanda Wife", notify: true }]));
    expect(bad.status).toBe(400);
    expect(JSON.stringify(bad.body)).toMatch(/cell phone or an email/);
  });

  it("the switch records a contact's agreement on the customer's record, with the number and who it is", async () => {
    expect((await call("PUT", `/texting/customers/${ID.hal}/contacts/${ID.wanda}/service`, "tech", { on: true })).status).toBe(401);
    const on = await call("PUT", `/texting/customers/${ID.hal}/contacts/${ID.wanda}/service`, "office", { on: true });
    expect(on.status, JSON.stringify(on.body)).toBe(200);
    expect((await contacts(ID.hal))[0].textServiceAt).toBeTruthy();
    expect((await record(ID.hal))[0]).toMatchObject({ granted: true, source: "office", byName: "Olive Office", contact: "Wanda Wife", phone: "+14055550821", method: "Told the office" });
    // Hal's own agreement is his: nothing changed there.
    expect((await db.select({ at: customers.textServiceAt }).from(customers).where(eq(customers.id, ID.hal)))[0].at).toBeNull();
  });

  it("saving the customer keeps each contact (and their agreement); a new cell phone ends the agreement", async () => {
    const same = await call("PUT", `/customers/${ID.hal}`, "office", hal([{ id: ID.wanda, name: "Wanda Wife", relation: "Spouse", phone: "(405) 555-0821", email: email("wanda"), notify: true }, { name: "Gramps", relation: "Father", phone: "(405) 555-0841" }]));
    expect(same.status, JSON.stringify(same.body)).toBe(200);
    const [w, g] = await contacts(ID.hal);
    expect(w).toMatchObject({ id: ID.wanda, textServiceAt: expect.any(String), otherPhone: null });
    expect(g).toMatchObject({ name: "Gramps", textServiceAt: null });
    ID.gramps = g.id;
    await call("PUT", `/customers/${ID.hal}`, "office", hal([{ id: ID.wanda, name: "Wanda Wife", phone: "(405) 555-0823", notify: true }, { id: ID.gramps, name: "Gramps", phone: "(405) 555-0841" }]));
    expect((await contacts(ID.hal))[0]).toMatchObject({ id: ID.wanda, textServiceAt: null });
    expect((await record(ID.hal))[0]).toMatchObject({ granted: false, contact: "Wanda Wife", phone: "+14055550821", wording: "The cell phone was changed, so the agreement for the old number ended." });
    await call("PUT", `/customers/${ID.hal}`, "office", hal([{ id: ID.wanda, name: "Wanda Wife", relation: "Spouse", phone: "(405) 555-0821", email: email("wanda"), notify: true }, { id: ID.gramps, name: "Gramps", phone: "(405) 555-0841" }]));
    expect((await call("PUT", `/texting/customers/${ID.hal}/contacts/${ID.wanda}/service`, "office", { on: true })).status).toBe(200);
  });

  it("with texts held to people who agreed: an invoice goes to a contact who agreed, and to a number that asked for it (on the record)", async () => {
    await choices({ serviceTextsNeedAgreement: true });
    // Hal hasn't agreed: his own number is held, as before.
    const own = await call("POST", `/invoices/${await draft(ID.hal)}/send`, "office", { via: ["text"] });
    expect(own.status).toBe(400);
    expect(own.body.error).toMatch(/^Not texted: Hal Husband hasn't agreed to texts about their service/);
    // Wanda agreed: it goes to her.
    let n = texts.length;
    const toWanda = await call("POST", `/invoices/${await draft(ID.hal)}/send`, "office", { via: ["text"], textTo: "(405) 555-0821" });
    expect(toWanda.status, JSON.stringify(toWanda.body)).toBe(200);
    expect(toWanda.body.textError ?? null).toBeNull();
    expect(texts.slice(n).map((t) => t.to)).toEqual(["+14055550821"]);
    // Gramps hasn't: said so, by name.
    const toGramps = await call("POST", `/invoices/${await draft(ID.hal)}/send`, "office", { via: ["text"], textTo: "(405) 555-0841" });
    expect(toGramps.status).toBe(400);
    expect(toGramps.body.error).toMatch(/Gramps hasn't agreed to texts about the service/);
    // A cousin who called to pay asked for a copy: not without saying so, and then it goes, on the record.
    const cousin = await draft(ID.hal);
    const no = await call("POST", `/invoices/${cousin}/send`, "office", { via: ["text"], textTo: "(405) 555-0851" });
    expect(no.status).toBe(400);
    expect(no.body.error).toMatch(/They asked for it/);
    n = texts.length;
    const yes = await call("POST", `/invoices/${cousin}/send`, "office", { via: ["text"], textTo: "(405) 555-0851", textAsked: true });
    expect(yes.status, JSON.stringify(yes.body)).toBe(200);
    expect(texts.slice(n).map((t) => t.to)).toEqual(["+14055550851"]);
    const copy = (await db.select().from(customerConsents).where(and(eq(customerConsents.customerId, ID.hal), eq(customerConsents.kind, "text_copy"))))[0];
    expect(copy).toMatchObject({ granted: true, source: "office", phone: "+14055550851", method: "Asked the office for it" });
    expect(copy.wording).toMatch(/^Asked for a copy of invoice \d+ by text at \(405\) 555-0851\.$/);
    // A copy to Wanda (who agreed) isn't put on the record as an asked-for copy.
    expect((await db.select().from(customerConsents).where(and(eq(customerConsents.customerId, ID.hal), eq(customerConsents.kind, "text_copy")))).length).toBe(1);
  });

  it("an estimate goes the same way", async () => {
    const e = await call("POST", "/estimates", "office", { customerId: ID.hal, propertyId: ID.home, lines: [{ description: "Aeration", quantity: 1, unitPriceCents: 9000 }] });
    expect(e.status, JSON.stringify(e.body)).toBe(200);
    expect((await call("GET", `/estimates/${e.body.id}`, "office")).body.sendTo.textPicks).toMatchObject({ held: true, contacts: [{ name: "Wanda Wife", phone: "+14055550821", agreed: true }, { name: "Gramps", agreed: false }] });
    const n = texts.length;
    const r = await call("POST", `/estimates/${e.body.id}/send`, "office", { via: ["text"], textTo: "(405) 555-0852", textAsked: true });
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    expect(texts.slice(n).map((t) => t.to)).toEqual(["+14055550852"]);
  });

  it("a contact's STOP is theirs: it ends their agreement, not the customer's texts; the customer's STOP leaves a relative's copy alone", async () => {
    await receiveText(companyId, { id: `kin_in_${suffix}_1`, from: "+14055550821", body: "STOP", at: new Date() });
    const [w] = await contacts(ID.hal);
    expect(w).toMatchObject({ textServiceAt: null, textOptOutAt: expect.any(String) });
    expect((await record(ID.hal))[0]).toMatchObject({ granted: false, source: "text", contact: "Wanda Wife", wording: "Replied STOP." });
    expect((await db.select({ out: customers.textOptOutAt }).from(customers).where(eq(customers.id, ID.hal)))[0].out).toBeNull();
    // Agreeing again waits for START.
    expect((await call("PUT", `/texting/customers/${ID.hal}/contacts/${ID.wanda}/service`, "office", { on: true })).body.error).toMatch(/replied STOP/);
    await receiveText(companyId, { id: `kin_in_${suffix}_2`, from: "+14055550821", body: "START", at: new Date() });
    expect((await db.select({ out: customerContacts.textOptOutAt }).from(customerContacts).where(eq(customerContacts.id, ID.wanda)))[0].out).toBeNull();
    // Hal says STOP: his own number is off, and a relative who asked still gets their copy.
    await receiveText(companyId, { id: `kin_in_${suffix}_3`, from: "+14055550811", body: "STOP", at: new Date() });
    expect((await call("POST", `/invoices/${await draft(ID.hal)}/send`, "office", { via: ["text"] })).body.error).toMatch(/replied STOP/);
    const n = texts.length;
    expect((await call("POST", `/invoices/${await draft(ID.hal)}/send`, "office", { via: ["text"], textTo: "(405) 555-0851", textAsked: true })).status).toBe(200);
    expect(texts.slice(n).map((t) => t.to)).toEqual(["+14055550851"]);
    await receiveText(companyId, { id: `kin_in_${suffix}_4`, from: "+14055550811", body: "START", at: new Date() });
  });

  it("service notifications reach the customer's ticked contacts, by text with their agreement, else by email", async () => {
    // A tenant on the property too, ticked, with an agreement.
    const t = await call("POST", `/properties/${ID.home}/contacts`, "office", { firstName: "Tess", lastName: "Tenant", cellPhone: "(405) 555-0861", formOfContact: "text", notify: true });
    expect(t.status, JSON.stringify(t.body)).toBe(200);
    expect((await call("PUT", `/properties/${ID.home}/contacts/${t.body.id}/texts`, "office", { on: true })).status).toBe(200);
    const list = await contactsToNotify(companyId, [ID.home]);
    expect(list.map((k) => [k.kind, k.name])).toEqual([["property", "Tess Tenant"], ["customer", "Wanda Wife"]]);
    const company = await companyInfo(companyId);
    const msg = { subject: "Kin Co: service reminder", body: "Hello {first_name},\n\nSee you tomorrow.", text: "See you tomorrow. Reply STOP to opt out." };
    // Wanda hasn't agreed again since her STOP: held, so she's emailed instead.
    mails.length = 0;
    const wanda = list.find((k) => k.name === "Wanda Wife")!;
    expect(await reachContact(companyId, wanda, company, msg, { by: null, source: "automation" })).toMatchObject({ channel: "email", status: "sent", to: email("wanda") });
    expect(mails.at(-1)!.text).toContain("Hello Wanda,");
    // Agreed again: by text.
    expect((await call("PUT", `/texting/customers/${ID.hal}/contacts/${ID.wanda}/service`, "office", { on: true })).status).toBe(200);
    const again = (await contactsToNotify(companyId, [ID.home])).find((k) => k.name === "Wanda Wife")!;
    expect(await reachContact(companyId, again, company, msg, { by: null, source: "automation" })).toMatchObject({ channel: "text", status: "sent", to: "(405) 555-0821" });
    // Gramps isn't ticked, and a contact sharing Hal's own number would hear it from Hal's message, not twice.
    await call("PUT", `/customers/${ID.hal}`, "office", hal([
      { id: ID.wanda, name: "Wanda Wife", relation: "Spouse", phone: "(405) 555-0821", email: email("wanda"), notify: true },
      { id: ID.gramps, name: "Gramps", phone: "(405) 555-0841" }, { name: "Hal at work", phone: "(405) 555-0811", notify: true },
    ]));
    expect((await contactsToNotify(companyId, [ID.home])).map((k) => k.name)).toEqual(["Tess Tenant", "Wanda Wife"]);
    await choices({ serviceTextsNeedAgreement: false });
  });

  it("the website form's texts box counts for the number typed on it", async () => {
    process.env.WEBSITE_RATE_LIMIT = "200";
    expect((await call("PUT", "/website/settings", "office", { enabled: true, accepting: "open" })).status).toBe(200);
    const send = (phone: string, name: string) => call("POST", "/public/website/requests", null, {
      company: companyId, name, street: "9 Web Way", zip: "73069", phone, textConsent: true, consentWording: "Text me about my estimate.", elapsedMs: 9000, trap: "",
    });
    // Ivy is on file with a cell phone and another phone; the form came from the other one.
    const ivy = await call("POST", "/customers", "office", { firstName: "Ivy", lastName: "Other", phone: "(405) 555-0871", altPhone: "(405) 555-0872" });
    const r = await send("(405) 555-0872", "Ivy Other");
    expect(r.status, JSON.stringify(r.body)).toBeLessThan(300);
    // It was filed under Ivy (matched on her other phone), and her agreement for her cell phone wasn't ticked by it.
    expect((await db.select({ customerId: websiteRequests.customerId }).from(websiteRequests).where(eq(websiteRequests.companyId, companyId)))).toEqual([{ customerId: ivy.body.id }]);
    expect((await db.select({ at: customers.textServiceAt }).from(customers).where(eq(customers.id, ivy.body.id)))[0].at).toBeNull();
    // From the number she's texted at, it is.
    expect((await send("(405) 555-0871", "Ivy Other")).status).toBeLessThan(300);
    expect((await db.select({ at: customers.textServiceAt }).from(customers).where(eq(customers.id, ivy.body.id)))[0].at).toBeTruthy();
  });
});
