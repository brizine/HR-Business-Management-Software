/**
 * A number nobody knows that texts or calls: it's listed as "not a customer yet", a lead or customer can be made
 * from it (its conversation and past calls go with it), and filing it under an existing customer can save the
 * number on their record. "Agreed to offers by text" stays unticked on a lead and is ticked when the lead becomes
 * a customer. A STOP from a number that isn't anyone's is kept and carried onto whoever it turns out to be, and a
 * STOP can be confirmed by one text when the office turns that on. Against a pretend texting provider.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { FastifyInstance } from "fastify";
import { NEW_CUSTOMER_OFFERS_WORDING } from "@crewdesk/shared";
import { buildApp } from "../src/app";
import { db, pool } from "../src/db";
import { websiteRequests } from "../src/db/schema";
import { leadAccepted } from "../src/lib/crm";
import { TEXT_QUEUE, receiveCall, receiveText, setTextingProvider } from "../src/lib/texting";
import { flushNotifications, setPushTransport } from "../src/lib/notify";

const suffix = Date.now();
const sentTexts: { to: string; body: string }[] = [];
const GOOD = `unknown-key-${suffix}`;
let made = 0;
TEXT_QUEUE.gapMs = 0;
setTextingProvider({
  ready: true,
  async check(c) { if (c.key !== GOOD) throw new Error("Talkroute didn't accept that API key"); return { accountName: "Unknown Co (test)" }; },
  async numbers() { return [{ number: "+14055550499", label: "Office", canSend: true }]; },
  async send(_c, to, body) { sentTexts.push({ to, body }); return { id: `unk_${suffix}_${++made}` }; },
  async inbound() { return []; },
});

let app: FastifyInstance;
const email = (x: string) => `${x}-${suffix}@unknown.test`;
const T: Record<string, string> = {};
let companyId = "";
let n = 0;
async function call(method: string, url: string, who: string, payload?: unknown) {
  const res = await app.inject({ method: method as never, url, payload: payload as never, headers: { authorization: `Bearer ${T[who]}` } });
  let body: any = null;
  try { body = res.json(); } catch { body = res.rawPayload; }
  return { status: res.statusCode, body };
}
const textIn = (from: string, body: string, at = new Date()) => receiveText(companyId, { id: `uin_${suffix}_${++n}`, from, body, at });
const threads = async (filter: string) => (await call("GET", `/texting/threads?filter=${filter}`, "office")).body.threads as { id: string; phone: string; kind: string; name: string | null; optedOut: string | null }[];
const threadOf = async (phone: string) => (await threads("all")).find((t) => t.phone === phone)!;
const box = async (id: string) => (await call("GET", `/texting/customers/${id}`, "office")).body;
const customer = async (id: string) => (await call("GET", `/customers/${id}`, "office")).body;
const newCustomer = async (payload: Record<string, unknown>) => { const r = await call("POST", "/customers", "office", payload); expect(r.status).toBe(200); return r.body.id as string; };

beforeAll(async () => {
  setPushTransport({ send: async (m) => m.map(() => ({ status: "ok" as const, id: "x" })) });
  app = await buildApp({ logger: false });
  const s = (await app.inject({ method: "POST", url: "/auth/signup", payload: { companyName: "Unknown Co", firstName: "Uma", lastName: "Owner", email: email("owner"), password: "password123" } })).json();
  T.owner = s.token; companyId = s.company.id;
  await call("PUT", "/auth/policy", "owner", { twoFactorRequiredFor: "none" });
  await call("PUT", "/company", "owner", { name: "Unknown Co", addressLine1: "1 Main", city: "Norman", state: "OK", zip: "73069", email: "office@unknown.test", timezone: "America/Chicago" });
  await call("POST", "/employees", "owner", { firstName: "Olive", lastName: "Office", email: email("office"), password: "password123", role: "manager" });
  T.office = (await app.inject({ method: "POST", url: "/auth/login", payload: { email: email("office"), password: "password123" } })).json().token;
  expect((await call("PUT", "/texting/settings", "owner", { apiKey: GOOD, fromNumber: "405-555-0499" })).status).toBe(200);
});

afterAll(async () => {
  setTextingProvider(null);
  await app.close();
  await flushNotifications();
  await pool.end();
});

describe("a number nobody knows", () => {
  it("is listed as not a customer yet, with the people it might already be", async () => {
    await textIn("+14055551001", "Do you treat for grubs?");
    expect((await threads("unknown")).map((t) => [t.phone, t.kind, t.name])).toEqual([["+14055551001", "unknown", null]]);
    const gary = await newCustomer({ firstName: "Gary", lastName: "Grubb", email: email("gary"), phone: "(405) 555-1090", property: { street: "12 Beetle Way", city: "Norman", zip: "73069" } });
    const m = async (q: Record<string, string>) => (await call("GET", `/texting/matches?${new URLSearchParams(q)}`, "office")).body.rows.map((r: any) => [r.id, r.why, r.detail]);
    expect(await m({ phone: "+14055551001" })).toEqual([]);
    expect(await m({ phone: "+14055551001", first: "gary", last: "GRUBB" })).toEqual([[gary, "Same name", "(405) 555-1090"]]);
    expect(await m({ phone: "+14055551001", last: "Grubb" })).toEqual([[gary, "Same last name", "(405) 555-1090"]]);
    expect(await m({ phone: "+14055551001", first: "Zed", last: "Grubb" })).toEqual([]);
    expect(await m({ phone: "+14055551001", email: email("gary").toUpperCase() })).toEqual([[gary, "Same email", email("gary")]]);
    expect(await m({ phone: "+14055551001", street: "12 Beetle Wy" })).toEqual([[gary, "Same service address", "12 Beetle Way, Norman"]]);
    expect(await m({ phone: "+14055551090" })).toEqual([[gary, "Same phone number", "(405) 555-1090"]]);
    // One customer is listed once, under the strongest reason.
    expect(await m({ phone: "+14055551090", first: "Gary", last: "Grubb", email: email("gary") })).toEqual([[gary, "Same phone number", "(405) 555-1090"]]);
  });

  it("becomes a lead: its conversation and past calls go with it, and offers by text stay unticked", async () => {
    await receiveCall(companyId, { id: `ucall_${suffix}_1`, kind: "call", phone: "+14055551001", direction: "in", result: "missed", durationSeconds: 0, callerName: "WIRELESS CALLER", transcript: null, at: new Date() });
    const lead = await newCustomer({ status: "lead", firstName: "Lena", lastName: "Lead", phone: "+14055551001" });
    expect(await customer(lead)).toMatchObject({ status: "lead", phone: "(405) 555-1001", textOffersAt: null });
    const r = await call("POST", "/texting/assign", "office", { phone: "+14055551001", customerId: lead });
    expect(r.body).toMatchObject({ ok: true, name: "Lena Lead", saved: null, texts: 1, calls: 1, optedOut: null });
    expect(await threadOf("+14055551001")).toMatchObject({ kind: "customer", name: "Lena Lead" });
    expect(await threads("unknown")).toEqual([]);
    expect((await call("GET", `/texting/calls?customerId=${lead}`, "office")).body.rows).toHaveLength(1);
    expect((await box(lead)).offers).toBeUndefined();

    // Made a customer on their page: ticked, and the record says it was Crewdesk's doing and on what rule.
    expect((await call("PUT", `/customers/${lead}`, "office", { firstName: "Lena", lastName: "Lead", phone: "(405) 555-1001", status: "active" })).body.textOffersAt).toBeTruthy();
    const after = (await box(lead)).offers;
    expect(after.at).toBeTruthy();
    expect(after.record).toHaveLength(1);
    expect(after.record[0]).toMatchObject({ granted: true, source: "crewdesk", wording: NEW_CUSTOMER_OFFERS_WORDING, method: "No request form of theirs is on file" });
    // This company sends offers to everyone, so the tick is a record and the page says so.
    expect(after.held).toBe(false);
    // Saving their page again doesn't tick or record anything twice.
    await call("PUT", `/customers/${lead}`, "office", { firstName: "Lena", lastName: "Lead", phone: "(405) 555-1001", status: "active" });
    expect((await box(lead)).offers.record).toHaveLength(1);
  });

  it("ticks offers by text however a lead becomes a customer, but not without a number, after STOP, or against their own answer", async () => {
    const lead = (p: Record<string, unknown>) => newCustomer({ status: "lead", ...p });
    // Several at once from the Customers page.
    const a = await lead({ firstName: "Bulk", lastName: "One", phone: "(405) 555-1011" });
    const none = await lead({ firstName: "Bulk", lastName: "Nophone", email: email("nophone"), delivery: ["email"] });
    expect((await call("POST", "/customers/bulk", "office", { ids: [a, none], status: "active" })).status).toBe(200);
    expect((await box(a)).offers.record.map((x: any) => [x.granted, x.source])).toEqual([[true, "crewdesk"]]);
    expect(await customer(none)).toMatchObject({ status: "active", textOffersAt: null });
    // By accepting an estimate.
    const b = await lead({ firstName: "Est", lastName: "Accepted", phone: "(405) 555-1012" });
    expect(await db.transaction((tx) => leadAccepted(tx, { companyId, customerId: b, byId: null }))).toBe(true);
    expect((await customer(b)).textOffersAt).toBeTruthy();
    // They replied STOP while still a lead.
    const c = await lead({ firstName: "Stan", lastName: "Stopped", phone: "(405) 555-1013" });
    await textIn("+14055551013", "STOP");
    await call("POST", "/customers/bulk", "office", { ids: [c], status: "active" });
    expect(await customer(c)).toMatchObject({ status: "active", textOffersAt: null });
    expect((await box(c)).offers).toBeUndefined();
    // Their own request on the website: the texts box left unticked is their answer, and it stands.
    const request = (customerId: string, yes: boolean) => db.insert(websiteRequests).values({ companyId, name: "Web Person", phone: "(405) 555-1014", street: "9 Web St", textConsent: yes, textConsentAt: yes ? new Date() : null, customerId, tokenHash: `t-${suffix}-${customerId}` });
    const no = await lead({ firstName: "Web", lastName: "Saidno", phone: "(405) 555-1014" });
    await request(no, false);
    await call("POST", "/customers/bulk", "office", { ids: [no], status: "active" });
    expect(await customer(no)).toMatchObject({ status: "active", textOffersAt: null });
    const yes = await lead({ firstName: "Web", lastName: "Saidyes", phone: "(405) 555-1015" });
    await request(yes, true);
    await call("POST", "/customers/bulk", "office", { ids: [yes], status: "active" });
    expect((await box(yes)).offers.record[0]).toMatchObject({ granted: true, source: "crewdesk", method: "They ticked the texts box on the website's request form" });
    // Someone who was already a customer is left as they are.
    const old = await newCustomer({ firstName: "Old", lastName: "Customer", phone: "(405) 555-1016" });
    await call("POST", "/customers/bulk", "office", { ids: [old], status: "active" });
    expect((await customer(old)).textOffersAt).toBeNull();
  });

  it("becomes a customer straight away with the box ticked by the office", async () => {
    await textIn("+14055551021", "Please sign me up");
    const id = await newCustomer({ firstName: "Carl", lastName: "Customer", phone: "+14055551021", textOffers: true });
    await call("POST", "/texting/assign", "office", { phone: "+14055551021", customerId: id });
    const o = (await box(id)).offers;
    expect(o.at).toBeTruthy();
    expect(o.record.map((x: any) => [x.granted, x.source, x.byName, x.method])).toEqual([[true, "office", "Olive Office", "Ticked as the customer was added"]]);
    const plain = await newCustomer({ firstName: "Plain", lastName: "Customer", phone: "(405) 555-1022" });
    expect((await customer(plain)).textOffersAt).toBeNull();
    const bad = await call("POST", "/customers", "office", { firstName: "No", lastName: "Number", email: email("nonumber"), delivery: ["email"], textOffers: true });
    expect(bad.status).toBe(400);
    expect(bad.body.error ?? bad.body.message).toMatch(/need a mobile number/);
  });

  it("filed under an existing customer, the number can go on their record", async () => {
    const file = async (phone: string, customerId: string, saveNumber = true) => (await call("POST", "/texting/assign", "office", { phone, customerId, saveNumber })).body;
    const blank = await newCustomer({ firstName: "Ned", lastName: "Nophone", email: email("ned"), delivery: ["email"] });
    await textIn("+14055551031", "This is Ned, new phone");
    expect(await file("+14055551031", blank)).toMatchObject({ saved: "phone", texts: 1 });
    expect(await customer(blank)).toMatchObject({ phone: "(405) 555-1031", altPhone: null });
    // Asked again: it's already there.
    expect((await file("+14055551031", blank)).saved).toBe("already");
    // A second number becomes their other phone, a third a contact.
    await textIn("+14055551032", "Ned's work phone");
    expect((await file("+14055551032", blank)).saved).toBe("altPhone");
    await textIn("+14055551033", "Ned's wife here");
    expect((await file("+14055551033", blank)).saved).toBe("contact");
    const c = await customer(blank);
    expect(c).toMatchObject({ phone: "(405) 555-1031", altPhone: "(405) 555-1032" });
    expect(c.contacts.map((k: any) => [k.name, k.phone])).toEqual([["Other number", "(405) 555-1033"]]);
    // Without the tick, only the conversation moves.
    const other = await newCustomer({ firstName: "Otto", lastName: "Other", email: email("otto"), delivery: ["email"] });
    await textIn("+14055551034", "Otto's neighbour, about his gate");
    expect(await file("+14055551034", other, false)).toMatchObject({ saved: null, texts: 1 });
    expect((await customer(other)).phone).toBeNull();
    expect(await threadOf("+14055551034")).toMatchObject({ kind: "customer", name: "Otto Other" });
    // A tech can't file numbers.
    expect((await call("POST", "/texting/assign", "nobody", { phone: "+14055551034", customerId: other })).status).toBe(401);
  });

  it("files itself once the number is on someone's record", async () => {
    await textIn("+14055551041", "Hi, is this the lawn people?");
    expect((await threadOf("+14055551041")).kind).toBe("unknown");
    // The office adds them the ordinary way, with that number.
    const id = await newCustomer({ firstName: "Ivy", lastName: "Later", phone: "(405) 555-1041" });
    expect((await threadOf("+14055551041")).kind).toBe("unknown");
    await textIn("+14055551041", "Any update?");
    expect(await threadOf("+14055551041")).toMatchObject({ kind: "customer", name: "Ivy Later" });
    expect((await box(id)).texts.map((t: any) => t.body)).toEqual(["Hi, is this the lawn people?", "Any update?"]);
  });

  it("can say STOP before anyone knows whose it is, and that carries onto the customer it becomes", async () => {
    await textIn("+14055551051", "Who is this?");
    const before = sentTexts.length;
    await textIn("+14055551051", "Stop");
    const t = await threadOf("+14055551051");
    expect(t.kind).toBe("unknown");
    expect(t.optedOut).toBeTruthy();
    // Nothing goes to it: a reply, a text to the typed number, or one of several.
    const reply = await call("POST", `/texting/threads/${t.id}`, "office", { body: "Sorry about that" });
    expect(reply.status).toBe(400);
    expect(reply.body.error ?? reply.body.message).toMatch(/\(405\) 555-1051 replied STOP/);
    const typed = await call("POST", "/texting/send", "office", { body: "Hello", phones: ["405-555-1051"] });
    expect(typed.status).toBe(400);
    expect(typed.body.error ?? typed.body.message).toMatch(/replied stop/i);
    const two = await call("POST", "/texting/send", "office", { body: "Hello both", phones: ["405-555-1051", "405-555-1052"] });
    expect(two.body.skipped).toEqual([{ name: "(405) 555-1051", reason: "Replied STOP" }]);
    // With the confirmation off (as it starts), the STOP got no answer.
    expect(sentTexts.slice(before).map((s) => s.to)).toEqual(["+14055551052"]);
    // Made a lead: they still can't be texted, and their page says why.
    const lead = await newCustomer({ status: "lead", firstName: "Sue", lastName: "Stopped", phone: "+14055551051" });
    const filed = (await call("POST", "/texting/assign", "office", { phone: "+14055551051", customerId: lead })).body;
    expect(filed.optedOut).toBeTruthy();
    expect((await box(lead)).optedOut).toBeTruthy();
    expect((await call("POST", `/texting/customers/${lead}`, "office", { body: "Hi Sue" })).status).toBe(400);
    // Becoming a customer doesn't tick offers for someone who said STOP.
    await call("POST", "/customers/bulk", "office", { ids: [lead], status: "active" });
    expect((await customer(lead)).textOffersAt).toBeNull();
    // START turns texts back on, for the customer and the number.
    await textIn("+14055551051", "START");
    expect((await box(lead)).optedOut).toBeNull();
    expect((await threadOf("+14055551051")).optedOut).toBeNull();
    expect((await call("POST", `/texting/customers/${lead}`, "office", { body: "Welcome back" })).status).toBe(200);
  });

  it("confirms a STOP with one text, once the office turns that on", async () => {
    const settings = async () => (await call("GET", "/texting/settings", "owner")).body.options;
    const o = await settings();
    expect(o.stopReply).toMatchObject({ enabled: false });
    expect(o.stopReply.message).toMatch(/Reply START/);
    const blank = await call("PUT", "/texting/settings/options", "owner", { ...o, stopReply: { enabled: true, message: "  " } });
    expect(blank.status).toBe(400);
    expect((await call("PUT", "/texting/settings/options", "owner", { ...o, stopReply: { enabled: true, message: "{{COMPANY_NAME}}: you're off our list. Reply START to come back." } })).status).toBe(200);
    expect((await settings()).stopReply.enabled).toBe(true);

    const amy = await newCustomer({ firstName: "Amy", lastName: "Aster", phone: "(405) 555-1061" });
    await textIn("+14055551061", "Thanks");
    let from = sentTexts.length;
    await textIn("+14055551061", "STOP");
    expect(sentTexts.slice(from)).toEqual([{ to: "+14055551061", body: "Unknown Co: you're off our list. Reply START to come back." }]);
    expect((await box(amy)).texts.at(-1)).toMatchObject({ direction: "out", status: "sent", source: "auto" });
    expect((await box(amy)).optedOut).toBeTruthy();
    // Said again: no second answer. After START, a new STOP is answered again.
    await textIn("+14055551061", "stop");
    expect(sentTexts.length).toBe(from + 1);
    await textIn("+14055551061", "START");
    await textIn("+14055551061", "Unsubscribe");
    expect(sentTexts.length).toBe(from + 2);
    // A number that isn't anyone's gets it too.
    from = sentTexts.length;
    await textIn("+14055551062", "STOP");
    expect(sentTexts.slice(from).map((s) => s.to)).toEqual(["+14055551062"]);
    // One the phone service only now reports from earlier is too old to answer.
    from = sentTexts.length;
    await textIn("+14055551063", "STOP", new Date(Date.now() - 30 * 60_000));
    expect(sentTexts.length).toBe(from);
    expect((await threadOf("+14055551063")).optedOut).toBeTruthy();
    // The team's own numbers are left as they were: no record, no answer.
    await call("POST", "/employees", "owner", { firstName: "Tom", lastName: "Tech", email: email("tom"), password: "password123", role: "employee", phone: "(405) 555-1064" });
    await textIn("+14055551064", "STOP");
    expect(sentTexts.length).toBe(from);
    expect(await threadOf("+14055551064")).toMatchObject({ kind: "employee", optedOut: null });
  });
});
