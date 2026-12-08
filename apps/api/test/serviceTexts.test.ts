/**
 * Two things: (1) the choice to send invoices and estimates by text only to customers with their own recorded
 * agreement to texts about their service (off as it starts; agreements are recorded either way: the website form's
 * texts box, choosing a text before each visit in the portal, or the office's tick), and (2) "Request a service" in
 * the customer portal. Against a pretend texting provider and a caught email transport.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { FastifyInstance } from "fastify";
import { eq, sql } from "drizzle-orm";
import { buildApp } from "../src/app";
import { db, pool } from "../src/db";
import { invoices } from "../src/db/schema";
import { setEmailTransport, type EmailMessage } from "../src/lib/channels";
import { runAutoSend } from "../src/lib/billingJobs";
import { flushNotifications, setPushTransport } from "../src/lib/notify";
import { TEXT_QUEUE, receiveText, setTextingProvider } from "../src/lib/texting";

let app: FastifyInstance;
const suffix = Date.now();
const email = (n: string) => `${n}-${suffix}@svctext.test`;
const T: Record<string, string> = {};
const ID: Record<string, string> = {};
const mails: EmailMessage[] = [];
const texts: { to: string; body: string }[] = [];
const KEY = `svctext-key-${suffix}`;
let companyId = "";
TEXT_QUEUE.gapMs = 0;
setTextingProvider({
  ready: true,
  async check(c) { if (c.key !== KEY) throw new Error("Talkroute didn't accept that API key"); return { accountName: "Test" }; },
  async numbers() { return [{ number: "+14055550799", label: "Office", canSend: true }]; },
  async send(_c, to, body) { texts.push({ to, body }); return { id: `st_${suffix}_${texts.length}` }; },
  async inbound() { return []; },
});

async function call(method: string, url: string, who: string | null, payload?: unknown, extra: { cookie?: string; headers?: Record<string, string> } = {}) {
  const headers: Record<string, string> = { ...(extra.headers ?? {}) };
  if (who) headers.authorization = `Bearer ${T[who]}`;
  const res = await app.inject({ method: method as never, url, payload: payload as never, headers, cookies: extra.cookie ? { crewdesk_portal: extra.cookie } : undefined });
  let body: any = null;
  try { body = res.json(); } catch { body = res.rawPayload; }
  return { status: res.statusCode, body, cookies: res.cookies };
}
const portal = (method: string, url: string, cookie: string, payload?: unknown) => call(method, url, null, payload, { cookie, headers: { "x-crewdesk-client": "web", "user-agent": "A customer's phone" } });
async function signIn(addr: string) {
  mails.length = 0;
  await db.execute(sql`delete from portal_codes where email = ${addr}`);
  expect((await call("POST", "/portal/start", null, { email: addr, companyId })).status).toBe(200);
  const code = mails.find((m) => m.to === addr)!.subject.match(/^(\d{6}) is your/)![1];
  const v = await call("POST", "/portal/verify", null, { email: addr, code, companyId });
  expect(v.status, JSON.stringify(v.body)).toBe(200);
  return v.cookies.find((c) => c.name === "crewdesk_portal")!.value;
}
const add = async (key: string, b: Record<string, unknown>) => { const r = await call("POST", "/customers", "office", b); expect(r.status, JSON.stringify(r.body)).toBe(200); ID[key] = r.body.id; if (r.body.propertyId) ID[`${key}Home`] = r.body.propertyId; return r.body; };
const draft = async (customerId: string) => (await call("POST", "/invoices", "office", { customerId, lines: [{ description: "Fertilizer", quantity: 1, unitPriceCents: 4500 }] })).body.id as string;
const inv = async (id: string) => (await db.select().from(invoices).where(eq(invoices.id, id)))[0];
const box = async (id: string) => (await call("GET", `/texting/customers/${id}`, "office")).body;
const choices = async (patch: Record<string, unknown>) => {
  const o = (await call("GET", "/texting/settings", "owner")).body.options;
  expect((await call("PUT", "/texting/settings/options", "owner", { ...o, ...patch })).status).toBe(200);
};

beforeAll(async () => {
  process.env.WEBSITE_RATE_LIMIT = "200";
  setPushTransport({ send: async (m) => m.map(() => ({ status: "ok" as const, id: "x" })) });
  setEmailTransport({ send: async (m) => { mails.push(m); } });
  app = await buildApp({ logger: false });
  const s = (await app.inject({ method: "POST", url: "/auth/signup", payload: { companyName: "Agree Co", firstName: "Pat", lastName: "Owner", email: email("owner"), password: "password123" } })).json();
  T.owner = s.token; companyId = s.company.id;
  await call("PUT", "/auth/policy", "owner", { twoFactorRequiredFor: "none" });
  await call("PUT", "/company", "owner", { name: "Agree Co", addressLine1: "1 Main", city: "Norman", state: "OK", zip: "73069", phone: "(405) 555-0700", email: "office@svctext.test", timezone: "America/Chicago" });
  await call("POST", "/employees", "owner", { firstName: "Olive", lastName: "Office", email: email("office"), password: "password123", role: "manager" });
  T.office = (await app.inject({ method: "POST", url: "/auth/login", payload: { email: email("office"), password: "password123" } })).json().token;
  expect((await call("PUT", "/texting/settings", "owner", { apiKey: KEY, fromNumber: "405-555-0799" })).status).toBe(200);
  // The website's request form is taking requests, as an open company's would be.
  expect((await call("PUT", "/website/settings", "office", { enabled: true, accepting: "open" })).status).toBe(200);
  await add("tia", { firstName: "Tia", lastName: "Text", phone: "(405) 555-0711", email: email("tia"), property: { street: "10 Home St", city: "Norman", zip: "73069" } });
  await add("ned", { firstName: "Ned", lastName: "Never", phone: "(405) 555-0712", email: email("ned") });
  // Lana pays for two rentals; Tom lives in the first.
  await add("lana", { firstName: "Lana", lastName: "Lord", email: email("lana"), delivery: ["email"], property: { street: "1 Rental Rd", city: "Norman", zip: "73069" } });
  ID.p2 = (await call("POST", "/properties", "office", { street: "2 Rental Rd", city: "Norman", state: "OK", zip: "73069", billToCustomerId: ID.lana })).body.id;
  await add("tom", { firstName: "Tom", lastName: "Tenant", email: email("tom"), delivery: ["email"] });
  expect((await call("POST", `/properties/${ID.lanaHome}/assign`, "office", { customerId: ID.tom, role: "resident" })).status).toBe(200);
});

afterAll(async () => {
  setTextingProvider(null); setEmailTransport(null);
  await app.close();
  await flushNotifications();
  await pool.end();
});

describe("texts about a customer's service, held to customers who agreed (a choice, off as it starts)", () => {
  it("off: invoices go by text as before, and agreements are recorded as they come in", async () => {
    expect((await call("GET", "/texting/settings", "owner")).body.options.serviceTextsNeedAgreement).toBe(false);
    const n = texts.length;
    const first = await draft(ID.tia);
    expect((await call("POST", `/invoices/${first}/send`, "office", { via: ["text"] })).status).toBe(200);
    expect(texts.slice(n).map((t) => t.to)).toEqual(["+14055550711"]);
    // Nothing about agreements shows on a customer who has none.
    expect((await box(ID.tia)).service).toBeUndefined();
    // Ticking the texts box on the website's request form is an agreement, kept with the words beside the box.
    const web = await call("POST", "/public/website/requests", null, { company: companyId, name: "Wes Website", street: "77 Web Way", zip: "73069", phone: "(405) 555-0713", textConsent: true, consentWording: "Text me about my request.", elapsedMs: 9000, trap: "" });
    expect(web.status, JSON.stringify(web.body)).toBe(200);
    ID.wes = (await call("GET", "/website/requests", "office")).body.find((r: any) => r.name === "Wes Website").customerId;
    const wes = (await box(ID.wes)).service;
    expect(wes).toMatchObject({ held: false });
    expect(wes.at).toBeTruthy();
    expect(wes.record.map((x: any) => [x.granted, x.source, x.wording, x.method])).toEqual([[true, "website", "Text me about my request.", "Ticked the texts box on the request form"]]);
    // Someone who left the box unticked has none.
    await call("POST", "/public/website/requests", null, { company: companyId, name: "Una Unticked", street: "78 Web Way", zip: "73069", phone: "(405) 555-0714", textConsent: false, elapsedMs: 9000, trap: "" });
    const una = (await call("GET", "/website/requests", "office")).body.find((r: any) => r.name === "Una Unticked").customerId;
    expect((await call("GET", `/customers/${una}`, "office")).body.textServiceAt).toBeNull();
    // The Customers list can show who has agreed.
    const agreed = (await call("GET", `/customers?status=all&filters=${encodeURIComponent(JSON.stringify([{ f: "textService", op: "yes" }]))}`, "office")).body.rows.map((r: any) => r.name);
    expect(agreed).toEqual(["Wes Website"]);
  });

  it("on: an invoice or estimate goes by text only with their agreement on record, and it's said before anything goes", async () => {
    expect((await call("PUT", "/texting/settings/options", "office", {})).status).toBe(403);
    await choices({ serviceTextsNeedAgreement: true });
    const n = texts.length;
    const second = await draft(ID.tia);
    const no = await call("POST", `/invoices/${second}/send`, "office", { via: ["text"] });
    expect(no.status).toBe(400);
    expect(no.body.error).toBe("Not texted: Tia Text hasn't agreed to texts about their service (tick it in the Texts box on their page once they've said yes). Send it by email or paper");
    expect(await inv(second)).toMatchObject({ status: "draft", number: null });
    expect(texts.length).toBe(n);
    // Her page now shows the tick; the office records that she said yes.
    expect((await box(ID.tia)).service).toMatchObject({ at: null, held: true, record: [] });
    expect((await call("PUT", `/texting/customers/${ID.tia}/service`, "office", { on: true })).status).toBe(200);
    expect((await box(ID.tia)).service.record.map((x: any) => [x.granted, x.source, x.byName])).toEqual([[true, "office", "Olive Office"]]);
    expect((await call("POST", `/invoices/${second}/send`, "office", { via: ["text"] })).status).toBe(200);
    expect(texts.slice(n).map((t) => t.to)).toEqual(["+14055550711"]);
    // A number typed in by hand has no agreement behind it.
    const other = await call("POST", `/invoices/${second}/send`, "office", { via: ["text"], textTo: "(405) 555-0777" });
    expect(other.body.error).toMatch(/^Not texted: there's no record that \(405\) 555-0777 agreed to texts about their service/);
    // The customer from the website form agreed there: theirs goes.
    const wes = await draft(ID.wes);
    expect((await call("POST", `/invoices/${wes}/send`, "office", { via: ["text"] })).status).toBe(200);
    // An estimate is held the same way.
    const est = await call("POST", "/estimates", "office", { customerId: ID.ned, title: "Lawn program", lines: [{ description: "Round 1", quantity: 1, unitPriceCents: 5000 }] });
    expect(est.status, JSON.stringify(est.body)).toBe(200);
    const sentEst = await call("POST", `/estimates/${est.body.id}/send`, "office", { via: ["text"] });
    expect(sentEst.status).toBe(400);
    expect(sentEst.body.error).toMatch(/^Not texted: Ned Never hasn't agreed to texts about their service/);
    // Auto-send: Ned (set to text, no agreement) gets his invoice by email instead; Tia gets hers by text.
    expect((await call("PUT", "/invoices/settings/auto-send", "owner", { enabled: true, hour: 0, invoiceWorkOrders: false, schedule: { frequency: "daily" } })).status).toBe(200);
    const [nedInv, tiaInv] = [await draft(ID.ned), await draft(ID.tia)];
    const before = { texts: texts.length, mails: mails.length };
    await runAutoSend();
    expect(await inv(nedInv)).toMatchObject({ status: "sent" });
    expect(texts.slice(before.texts).filter((t) => t.to === "+14055550712")).toEqual([]);
    expect(mails.slice(before.mails).filter((m) => m.to === email("ned"))).not.toHaveLength(0);
    expect(await inv(tiaInv)).toMatchObject({ status: "sent" });
    expect(texts.slice(before.texts).filter((t) => t.to === "+14055550711")).toHaveLength(1);
    await call("PUT", "/invoices/settings/auto-send", "owner", { enabled: false, hour: 0, invoiceWorkOrders: false, schedule: { frequency: "daily" } });
  });

  it("STOP and a new number end the agreement; choosing a text before each visit in the portal makes one", async () => {
    // Tia replies STOP: her agreement is taken back, and START doesn't bring it back.
    await receiveText(companyId, { id: `st_in_${suffix}_1`, from: "+14055550711", body: "STOP", at: new Date() });
    expect((await box(ID.tia)).service.record.map((x: any) => [x.granted, x.source])).toEqual([[false, "text"], [true, "office"]]);
    await receiveText(companyId, { id: `st_in_${suffix}_2`, from: "+14055550711", body: "START", at: new Date() });
    expect((await box(ID.tia)).service.at).toBeNull();
    // Wes's number is changed on his page: the agreement was for the old one.
    expect((await call("PUT", `/customers/${ID.wes}`, "office", { firstName: "Wes", lastName: "Website", phone: "(405) 555-0799", status: "lead" })).status).toBe(200);
    expect((await box(ID.wes)).service.record.map((x: any) => [x.granted, x.source])).toEqual([[false, "office"], [true, "website"]]);
    // Ned signs in to the portal and asks for a text before each visit: that's his agreement, with the words he saw.
    const cookie = await signIn(email("ned"));
    expect((await portal("GET", "/portal/me", cookie)).body.texts.serviceWording).toMatch(/^I agree to get text messages from Agree Co about my service: reminders, updates, invoices and estimates\./);
    expect((await portal("PUT", `/portal/customers/${ID.ned}/reminders`, cookie, { notifyBefore: "text" })).status).toBe(200);
    const ned = (await box(ID.ned)).service;
    expect(ned.at).toBeTruthy();
    expect(ned.record[0]).toMatchObject({ granted: true, source: "portal", method: "Chose a text before each visit", userAgent: "A customer's phone" });
    expect(ned.record[0].wording).toMatch(/^I agree to get text messages from Agree Co about my service/);
    await choices({ serviceTextsNeedAgreement: false });
  });
});

describe("Request a service, in the customer portal", () => {
  it("goes to the office's requests with a note on their timeline; the customer sees it as received, then answered", async () => {
    const cookie = await signIn(email("lana"));
    const page = (await portal("GET", "/portal/services", cookie)).body;
    expect(page.request.places.map((p: any) => p.address)).toEqual(["1 Rental Rd, Norman, OK 73069", "2 Rental Rd, Norman, OK 73069"]);
    expect(page.request.services.length).toBeGreaterThan(3);
    expect(page.request.asked).toEqual([]);
    // It needs something asked for, and (with two addresses) which one it's for.
    expect((await portal("POST", "/portal/requests", cookie, { customerId: ID.lana, propertyId: ID.p2, services: [], message: "  " })).status).toBe(400);
    expect((await portal("POST", "/portal/requests", cookie, { customerId: ID.lana, services: ["Grub Control"] })).body.error).toBe("Pick which address it's for");
    expect((await portal("POST", "/portal/requests", cookie, { customerId: ID.lana, propertyId: ID.tiaHome, services: ["Grub Control"] })).status).toBe(404);
    expect((await portal("POST", "/portal/requests", cookie, { customerId: ID.tia, services: ["Grub Control"] })).status).toBe(404);
    const sent = await portal("POST", "/portal/requests", cookie, { customerId: ID.lana, propertyId: ID.p2, services: ["Grub Control", "Flea & Tick Control"], message: "The back yard is the worst of it." });
    expect(sent.status, JSON.stringify(sent.body)).toBe(200);
    // The office: on the requests list beside the website's, marked as from the portal, with who and where.
    const row = (await call("GET", "/website/requests", "office")).body.find((r: any) => r.id === sent.body.id);
    expect(row).toMatchObject({ kind: "portal", name: "Lana Lord", street: "2 Rental Rd", services: ["Grub Control", "Flea & Tick Control"], message: "The back yard is the worst of it.", status: "new", customer: { id: ID.lana, name: "Lana Lord" }, propertyId: ID.p2 });
    const notes = (await db.execute<{ body: string }>(sql`select body from customer_notes where customer_id = ${ID.lana} order by created_at desc limit 1`)).rows;
    expect(notes[0].body).toBe('Customer portal: asked for a service.\nAsked about: Grub Control, Flea & Tick Control.\n"The back yard is the worst of it."\nWhen: as soon as possible.\nAddress: 2 Rental Rd, Norman, OK 73069.');
    await flushNotifications(); // the office is told after the request is answered, so wait for it to be written
    const told = ((await call("GET", "/notifications", "office")).body.items as any[]).find((i) => i.title === "Portal: a customer asked for a service");
    expect(told.body).toMatch(/^Lana Lord, 2 Rental Rd, Norman, OK 73069\. Grub Control, Flea & Tick Control: The back yard/);
    // The customer: it's listed as received, and as answered once the office marks it.
    const asked = async () => (await portal("GET", "/portal/services", cookie)).body.request.asked;
    expect(await asked()).toMatchObject([{ id: sent.body.id, services: ["Grub Control", "Flea & Tick Control"], address: "2 Rental Rd, Norman", answered: false }]);
    expect((await call("POST", `/website/requests/${sent.body.id}/answered`, "office", {})).status).toBe(200);
    expect((await asked())[0].answered).toBe(true);
  });

  it("a resident can ask too (the note says they don't pay); staff viewing as the customer can't; five a day at most", async () => {
    const cookie = await signIn(email("tom"));
    const page = (await portal("GET", "/portal/services", cookie)).body;
    expect(page.request.places).toHaveLength(1);
    const sent = await portal("POST", "/portal/requests", cookie, { customerId: ID.tom, message: "Could you treat for ants by the porch?" });
    expect(sent.status, JSON.stringify(sent.body)).toBe(200);
    const notes = (await db.execute<{ body: string }>(sql`select body from customer_notes where customer_id = ${ID.tom} order by created_at desc limit 1`)).rows;
    expect(notes[0].body).toBe('Customer portal: asked for a service.\n"Could you treat for ants by the porch?"\nWhen: as soon as possible.\nAddress: 1 Rental Rd, Norman, OK 73069. (They\'re a resident there, not the one who pays.)');
    for (let i = 0; i < 4; i++) expect((await portal("POST", "/portal/requests", cookie, { customerId: ID.tom, message: `Again ${i}` })).status).toBe(200);
    const sixth = await portal("POST", "/portal/requests", cookie, { customerId: ID.tom, message: "And again" });
    expect(sixth.status).toBe(429);
    expect(sixth.body.error).toMatch(/Please call the office if it's urgent/);
    // Someone in the office looking at the portal as Lana can't send a request in her name.
    const view = await call("POST", "/portal/view-as", "office", { customerId: ID.lana });
    expect(view.status, JSON.stringify(view.body)).toBe(200);
    const staff = view.cookies.find((c) => c.name === "crewdesk_portal")!.value;
    const tried = await portal("POST", "/portal/requests", staff, { customerId: ID.lana, propertyId: ID.p2, message: "Not really her" });
    expect(tried.status).toBe(403);
    expect(tried.body.error).toMatch(/You're viewing as the customer, so you can't ask for a service here/);
    // Without the portal's own header (a form on another site), nothing is taken.
    expect((await call("POST", "/portal/requests", null, { customerId: ID.tom, message: "x" }, { cookie })).status).toBe(403);
  });
});
