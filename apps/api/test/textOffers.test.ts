/**
 * Offers by text. As a company starts, a text to several customers goes to every one of them who can be texted: its
 * texting authorization covers its texts. A company can choose to hold offers to customers who agreed to them: then a
 * text to several customers has to say what it is, and one that's an offer goes only to customers who agreed to
 * offers by text. Their agreement (in the portal, or recorded by the office) is kept with the date, the device and
 * the words; STOP and a new mobile number end it. Against a pretend texting provider.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { FastifyInstance } from "fastify";
import { sql } from "drizzle-orm";
import { buildApp } from "../src/app";
import { db, pool } from "../src/db";
import { TEXT_QUEUE, receiveText, releaseScheduledTexts, runTextQueue, setTextingProvider } from "../src/lib/texting";
import { setEmailTransport, type EmailMessage } from "../src/lib/channels";
import { flushNotifications, setPushTransport } from "../src/lib/notify";

const suffix = Date.now();
const sentTexts: { to: string; body: string }[] = [];
const mail: EmailMessage[] = [];
const GOOD = `offers-key-${suffix}`;
TEXT_QUEUE.gapMs = 0;
setTextingProvider({
  ready: true,
  async check(c) { if (c.key !== GOOD) throw new Error("Talkroute didn't accept that API key"); return { accountName: "Offer Co (test)" }; },
  async numbers() { return [{ number: "+14055550399", label: "Office", canSend: true }]; },
  async send(_c, to, body) { sentTexts.push({ to, body }); return { id: `offer_${suffix}_${sentTexts.length}` }; },
  async inbound() { return []; },
});

let app: FastifyInstance;
const email = (x: string) => `${x}-${suffix}@offers.test`;
const T: Record<string, string> = {};
const ID: Record<string, string> = {};
let companyId = "";
async function call(method: string, url: string, who: string | null, payload?: unknown, extra: { cookie?: string; headers?: Record<string, string> } = {}) {
  const headers: Record<string, string> = { ...(extra.headers ?? {}) };
  if (who) headers.authorization = `Bearer ${T[who]}`;
  const res = await app.inject({ method: method as never, url, payload: payload as never, headers, cookies: extra.cookie ? { crewdesk_portal: extra.cookie } : undefined });
  let body: any = null;
  try { body = res.json(); } catch { body = res.rawPayload; }
  return { status: res.statusCode, body, cookies: res.cookies };
}
/** As a customer in the portal (cookie + the web client header). */
const portal = (method: string, url: string, cookie: string, payload?: unknown) => call(method, url, null, payload, { cookie, headers: { "x-crewdesk-client": "web", "user-agent": "Amy's phone" } });
async function signInPortal(addr: string) {
  mail.length = 0;
  await db.execute(sql`delete from portal_codes where email = ${addr}`);
  expect((await call("POST", "/portal/start", null, { email: addr, companyId })).status).toBe(200);
  const code = mail.find((m) => m.to === addr)!.subject.match(/^(\d{6}) is your/)![1];
  const v = await call("POST", "/portal/verify", null, { email: addr, code, companyId });
  expect(v.status).toBe(200);
  return v.cookies.find((c) => c.name === "crewdesk_portal")!.value;
}
const box = async (id: string) => (await call("GET", `/texting/customers/${id}`, "office")).body;
const send = (payload: Record<string, unknown>) => call("POST", "/texting/send", "office", payload);

beforeAll(async () => {
  setPushTransport({ send: async (m) => m.map(() => ({ status: "ok" as const, id: "x" })) });
  setEmailTransport({ send: async (m) => { mail.push(m); } });
  app = await buildApp({ logger: false });
  const s = (await app.inject({ method: "POST", url: "/auth/signup", payload: { companyName: "Offer Co", firstName: "Otis", lastName: "Owner", email: email("owner"), password: "password123" } })).json();
  T.owner = s.token; companyId = s.company.id;
  await call("PUT", "/auth/policy", "owner", { twoFactorRequiredFor: "none" });
  await call("PUT", "/company", "owner", { name: "Offer Co", addressLine1: "1 Main", city: "Norman", state: "OK", zip: "73069", email: "office@offers.test", timezone: "America/Chicago" });
  await call("POST", "/employees", "owner", { firstName: "Olive", lastName: "Office", email: email("office"), password: "password123", role: "manager" });
  T.office = (await app.inject({ method: "POST", url: "/auth/login", payload: { email: email("office"), password: "password123" } })).json().token;
  await call("POST", "/employees", "owner", { firstName: "Tia", lastName: "Tech", email: email("tia"), password: "password123", role: "employee" });
  T.tia = (await app.inject({ method: "POST", url: "/auth/login", payload: { email: email("tia"), password: "password123" } })).json().token;
  expect((await call("PUT", "/texting/settings", "owner", { apiKey: GOOD, fromNumber: "405-555-0399" })).status).toBe(200);
  ID.amy = (await call("POST", "/customers", "office", { firstName: "Amy", lastName: "Aster", phone: "(405) 555-0301", email: email("amy") })).body.id;
  ID.bo = (await call("POST", "/customers", "office", { firstName: "Bo", lastName: "Birch", phone: "405-555-0302", email: email("bo") })).body.id;
  ID.cy = (await call("POST", "/customers", "office", { firstName: "Cy", lastName: "Cedar", phone: "405-555-0303", email: email("cy") })).body.id;
  ID.ned = (await call("POST", "/customers", "office", { firstName: "Ned", lastName: "Nophone", delivery: ["paper"], billingStreet: "4 Elm St", billingCity: "Norman", billingZip: "73069" })).body.id;
  await receiveText(companyId, { id: `offer_in_${suffix}_1`, from: "+14055550303", body: "Stop", at: new Date() });
});

afterAll(async () => {
  setTextingProvider(null);
  setEmailTransport(null);
  await app.close();
  await flushNotifications();
  await pool.end();
});

describe("offers by text", () => {
  it("as it starts, a text to several customers goes to every one who can be texted, with nothing asked", async () => {
    const options = (await call("GET", "/texting/settings", "owner")).body.options;
    expect(options.offersNeedAgreement).toBe(false);
    const n = sentTexts.length;
    // No "what is this text?", and nobody is left out for want of an agreement: Amy and Bo get it, and so does a typed number.
    const r = (await send({ body: "10% off aeration this month", customerIds: [ID.amy, ID.bo, ID.cy, ID.ned], phones: ["4055550361"] })).body;
    expect(r).toMatchObject({ queued: 3 });
    expect(r.skipped).toHaveLength(2);
    expect(r.skipped).toEqual(expect.arrayContaining([{ name: "Cy Cedar", reason: "Replied STOP" }, { name: "Ned Nophone", reason: "No mobile number" }]));
    await runTextQueue();
    expect(sentTexts.slice(n).map((t) => t.to).sort()).toEqual(["+14055550301", "+14055550302", "+14055550361"]);
    // Marked as an offer all the same (an older screen): it still goes to everyone, and isn't labelled as one.
    expect((await send({ body: "News from the shop", customerIds: [ID.amy, ID.bo], kind: "offer" })).body).toMatchObject({ queued: 2, skipped: [] });
    await runTextQueue();
    expect((await call("GET", "/texting/batches", "office")).body.rows[0].label).not.toMatch(/^Offer/);
    // Nothing about agreements shows on a customer, and the portal doesn't ask, even with its question switched on.
    expect((await box(ID.amy)).offers).toBeUndefined();
    expect((await call("PUT", "/texting/settings/options", "owner", { ...options, offersInPortal: true })).status).toBe(200);
    const cookie = await signInPortal(email("amy"));
    expect((await portal("GET", "/portal/me", cookie)).body.texts.askOffers).toBe(false);
    expect((await portal("PUT", `/portal/customers/${ID.amy}/text-offers`, cookie, { on: true })).body.error).toMatch(/call the office/);
    // The owner chooses to hold offers to customers who agreed to them: the rest of this file.
    expect((await call("PUT", "/texting/settings/options", "office", { ...options, offersNeedAgreement: true })).status).toBe(403);
    expect((await call("PUT", "/texting/settings/options", "owner", { ...options, offersNeedAgreement: true, offersInPortal: false })).status).toBe(200);
    expect((await box(ID.amy)).offers).toEqual({ at: null, record: [], held: true });
  });

  it("held to an agreement: a text to more than one customer has to say what it is; one customer doesn't", async () => {
    expect((await send({ body: "Hello", customerIds: [ID.amy, ID.bo] })).body.error).toMatch(/Say what this text is/);
    expect((await send({ body: "Hello", customerIds: [ID.amy], phones: ["4055550361"] })).body.error).toMatch(/Say what this text is/);
    expect((await send({ body: "Hello", customerIds: [ID.amy, ID.bo], kind: "coupon" })).status).toBe(400);
    expect((await send({ body: "We'll be there Tuesday.", customerIds: [ID.amy] })).body).toMatchObject({ sent: 1 });
  });

  it("an offer reaches only customers who agreed; a text about their service reaches everyone who can be texted", async () => {
    // Nobody has agreed yet, so an offer reaches nobody.
    const none = await send({ body: "10% off aeration this month", customerIds: [ID.amy, ID.bo], kind: "offer" });
    expect(none.status).toBe(400);
    expect(none.body.error).toMatch(/Nobody on it can be texted: .*hasn't agreed to offers by text/);
    // The office records that Amy said yes: a manager's job, with their name on the record. Not for someone who replied STOP or has no number.
    expect((await call("PUT", `/texting/customers/${ID.amy}/offers`, "tia", { on: true })).status).toBe(403);
    expect((await call("PUT", `/texting/customers/${ID.amy}/offers`, "office", { on: true })).status).toBe(200);
    expect((await call("PUT", `/texting/customers/${ID.cy}/offers`, "office", { on: true })).body.error).toMatch(/replied STOP/);
    expect((await call("PUT", `/texting/customers/${ID.ned}/offers`, "office", { on: true })).body.error).toMatch(/mobile number/);
    const amy = await box(ID.amy);
    expect(amy.offers.at).toBeTruthy();
    expect(amy.offers.record).toHaveLength(1);
    expect(amy.offers.record[0]).toMatchObject({ kind: "text_offers", granted: true, source: "office", byName: "Olive Office", ip: null, wording: null });
    // Ticking it again changes nothing and adds nothing.
    await call("PUT", `/texting/customers/${ID.amy}/offers`, "office", { on: true });
    expect((await box(ID.amy)).offers.record).toHaveLength(1);
    // The Customers list can find who agreed.
    const agreed = (await call("GET", `/customers?status=all&filters=${encodeURIComponent(JSON.stringify([{ f: "textOffers", op: "yes" }]))}`, "office")).body;
    expect(agreed.rows.map((r: any) => r.id)).toEqual([ID.amy]);

    // The offer: Amy gets it. Bo hasn't agreed, Cy replied STOP, Ned has no number, and a typed number has no record.
    const n = sentTexts.length;
    const offer = (await send({ body: "10% off aeration this month", customerIds: [ID.amy, ID.bo, ID.cy, ID.ned], phones: ["4055550361"], kind: "offer" })).body;
    expect(offer).toMatchObject({ sent: 1, queued: 0 });
    expect(offer.skipped).toEqual(expect.arrayContaining([
      { name: "Bo Birch", reason: "Hasn't agreed to offers by text" }, { name: "Cy Cedar", reason: "Replied STOP" },
      { name: "Ned Nophone", reason: "No mobile number" }, { name: "(405) 555-0361", reason: "No record that this number agreed to offers by text" },
    ]));
    expect(sentTexts.slice(n)).toEqual([{ to: "+14055550301", body: "10% off aeration this month" }]);

    // About their service: Amy and Bo both get it, agreed to offers or not.
    const service = (await send({ body: "Rain today, so we'll see you tomorrow.", customerIds: [ID.amy, ID.bo, ID.cy], kind: "service" })).body;
    expect(service).toMatchObject({ queued: 2 });
    expect(service.skipped).toEqual([{ name: "Cy Cedar", reason: "Replied STOP" }]);
    await runTextQueue();
    expect(sentTexts.slice(n + 1).map((t) => t.to).sort()).toEqual(["+14055550301", "+14055550302"]);
    expect((await call("GET", "/texting/batches", "office")).body.rows[0].label).not.toMatch(/^Offer/);
  });

  it("the customer agrees in the portal once the office turns the question on; their device and the words are kept", async () => {
    const cookie = await signInPortal(email("bo"));
    let me = (await portal("GET", "/portal/me", cookie)).body;
    expect(me.texts).toEqual({
      askOffers: false, offersWording: expect.stringMatching(/^I agree to receive offers and news by text message from Offer Co at my mobile number\..*Reply STOP to opt out/),
      // What choosing a text before each visit agrees to (shown beside that choice).
      serviceWording: expect.stringMatching(/^I agree to get text messages from Offer Co about my service: reminders, updates, invoices and estimates\..*Reply STOP to opt out/),
    });
    expect(me.customers[0].textOffers).toEqual({ on: false, number: "(405) 555-0302", stopped: false });
    // Not asked yet: the portal doesn't take a yes.
    expect((await portal("PUT", `/portal/customers/${ID.bo}/text-offers`, cookie, { on: true })).body.error).toMatch(/call the office/);
    // The office turns the question on (the other texting choices are left as they were).
    const options = (await call("GET", "/texting/settings", "owner")).body.options;
    expect(options.offersInPortal).toBe(false);
    expect((await call("PUT", "/texting/settings/options", "office", { ...options, offersInPortal: true })).status).toBe(403);
    expect((await call("PUT", "/texting/settings/options", "owner", { ...options, offersInPortal: true })).status).toBe(200);
    me = (await portal("GET", "/portal/me", cookie)).body;
    expect(me.texts.askOffers).toBe(true);
    // Someone else's account isn't theirs to change; the office looking in as the customer can't answer for them.
    expect((await portal("PUT", `/portal/customers/${ID.amy}/text-offers`, cookie, { on: true })).status).toBe(404);
    const staff = (await call("POST", "/portal/view-as", "office", { customerId: ID.bo })).cookies.find((c) => c.name === "crewdesk_portal")!.value;
    expect((await portal("PUT", `/portal/customers/${ID.bo}/text-offers`, staff, { on: true })).status).toBe(403);
    expect((await box(ID.bo)).offers.at).toBeNull();

    expect((await portal("PUT", `/portal/customers/${ID.bo}/text-offers`, cookie, { on: true })).body).toEqual({ on: true });
    expect((await portal("GET", "/portal/me", cookie)).body.customers[0].textOffers.on).toBe(true);
    const bo = await box(ID.bo);
    expect(bo.offers.record[0]).toMatchObject({
      kind: "text_offers", granted: true, source: "portal", byName: null, ip: "127.0.0.1", userAgent: "Amy's phone",
      wording: "I agree to receive offers and news by text message from Offer Co at my mobile number. Message frequency varies. Message and data rates may apply. Reply STOP to opt out at any time, or HELP for help.",
    });
    // They can take it back the same way, and that's kept too.
    expect((await portal("PUT", `/portal/customers/${ID.bo}/text-offers`, cookie, { on: false })).body).toEqual({ on: false });
    expect((await box(ID.bo)).offers.record.map((r: any) => [r.granted, r.source])).toEqual([[false, "portal"], [true, "portal"]]);
    await portal("PUT", `/portal/customers/${ID.bo}/text-offers`, cookie, { on: true });
    ID.boCookie = cookie;
  });

  it("an offer still waiting isn't sent to someone who has since taken their agreement back", async () => {
    const n = sentTexts.length;
    const soon = new Date(Date.now() + 10 * 60_000).toISOString();
    const later = (await send({ body: "Fall seeding special", customerIds: [ID.amy, ID.bo], kind: "offer", sendAt: soon })).body;
    expect(later).toMatchObject({ queued: 2 });
    expect((await call("PUT", `/texting/customers/${ID.bo}/offers`, "office", { on: false })).status).toBe(200);
    expect(await releaseScheduledTexts(new Date(Date.now() + 30 * 60_000))).toBeGreaterThanOrEqual(2);
    await runTextQueue();
    expect(sentTexts.slice(n)).toEqual([{ to: "+14055550301", body: "Fall seeding special" }]);
    expect((await call("GET", "/texting/batches", "office")).body.rows[0]).toMatchObject({ label: "Offer · 2 people", sent: 1, failed: 1 });
    expect((await call("GET", "/texting/errors", "office")).body.rows[0]).toMatchObject({ name: "Bo Birch", error: "They no longer agree to offers by text" });
    // The office took it back: their name is on the record.
    expect((await box(ID.bo)).offers.record[0]).toMatchObject({ granted: false, source: "office", byName: "Olive Office" });
  });

  it("STOP ends the agreement and START doesn't bring it back; a new mobile number ends it too", async () => {
    await receiveText(companyId, { id: `offer_in_${suffix}_2`, from: "+14055550301", body: "STOP", at: new Date() });
    let amy = await box(ID.amy);
    expect(amy.optedOut).toBeTruthy();
    expect(amy.offers.at).toBeNull();
    expect(amy.offers.record[0]).toMatchObject({ granted: false, source: "text", wording: "Replied STOP." });
    await receiveText(companyId, { id: `offer_in_${suffix}_3`, from: "+14055550301", body: "Start", at: new Date() });
    amy = await box(ID.amy);
    expect(amy.optedOut).toBeNull();
    expect(amy.offers.at).toBeNull();
    // Texts about their service go again; offers wait until they agree again.
    expect((await send({ body: "Spring news", customerIds: [ID.amy], kind: "offer" })).body.error).toMatch(/hasn't agreed to offers by text/);

    // Bo agrees again in the portal, then gives a new mobile number there: the agreement was for the old one.
    await portal("PUT", `/portal/customers/${ID.bo}/text-offers`, ID.boCookie, { on: true });
    expect((await box(ID.bo)).offers.at).toBeTruthy();
    expect((await portal("PUT", `/portal/customers/${ID.bo}`, ID.boCookie, { phone: "(405) 555-0302" })).status).toBe(200);
    expect((await box(ID.bo)).offers.at).toBeTruthy();
    expect((await portal("PUT", `/portal/customers/${ID.bo}`, ID.boCookie, { phone: "(405) 555-0372" })).status).toBe(200);
    let bo = await box(ID.bo);
    expect(bo.number).toBe("+14055550372");
    expect(bo.offers.at).toBeNull();
    expect(bo.offers.record[0]).toMatchObject({ granted: false, source: "portal", wording: expect.stringMatching(/mobile number was changed/) });
    // The same when the office changes the number on the customer's page.
    await call("PUT", `/texting/customers/${ID.bo}/offers`, "office", { on: true });
    expect((await call("PUT", `/customers/${ID.bo}`, "office", { firstName: "Bo", lastName: "Birch", email: email("bo"), phone: "405-555-0373", delivery: ["email"] })).status).toBe(200);
    bo = await box(ID.bo);
    expect(bo.offers.at).toBeNull();
    expect(bo.offers.record[0]).toMatchObject({ granted: false, source: "office", byName: "Olive Office", wording: expect.stringMatching(/mobile number was changed/) });
  });
});
