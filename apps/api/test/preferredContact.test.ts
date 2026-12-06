/**
 * Preferred contact: how a customer would rather hear about anything that isn't an invoice or estimate (a text,
 * an email, a phone call; nothing chosen follows how their invoices go). The automation step "Message Customer
 * (Preferred Contact)" holds an email template and a text template and sends whichever the customer prefers: the
 * other one when that way can't be used, nothing to someone who prefers a phone call, and a text only between
 * 9 AM and 6 PM. The "Set up autopay" box starts ticked on it.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { FastifyInstance } from "fastify";
import { and, eq } from "drizzle-orm";
import { buildApp } from "../src/app";
import { db, pool } from "../src/db";
import { automationSteps, customers } from "../src/db/schema";
import { setEmailTransport, type EmailMessage } from "../src/lib/channels";
import { TEXT_QUEUE, setTextingProvider } from "../src/lib/texting";
import { runAutomations } from "../src/lib/automations";
import { recordTagChanges } from "../src/lib/crm";
import { localParts, zonedTime } from "../src/lib/tz";
import { flushNotifications, setPushTransport } from "../src/lib/notify";

let app: FastifyInstance;
const suffix = Date.now();
const email = (n: string) => `${n}-${suffix}@prefer.test`;
const T: Record<string, string> = {};
const ID: Record<string, string> = {};
const mails: EmailMessage[] = [];
const texts: { to: string; body: string }[] = [];
const KEY = `prefer-key-${suffix}`;
const TZ = "America/Chicago";
let companyId = "";
TEXT_QUEUE.gapMs = 0;
setTextingProvider({
  ready: true,
  async check(c) { if (c.key !== KEY) throw new Error("Talkroute didn't accept that API key"); return { accountName: "Test" }; },
  async numbers() { return [{ number: "+14055550199", label: "Office", canSend: true }]; },
  async send(_c, to, body) { texts.push({ to, body }); return { id: `m_${suffix}_${texts.length}` }; },
  async inbound() { return []; },
});

async function call(method: string, url: string, who: string | null, payload?: unknown) {
  const res = await app.inject({ method: method as never, url, payload: payload as never, headers: who ? { authorization: `Bearer ${T[who]}` } : {} });
  let body: any = null;
  try { body = res.json(); } catch { body = res.rawPayload; }
  return { status: res.statusCode, body };
}
const today = () => localParts(new Date(), TZ).date;
const plus = (d: string, n: number) => new Date(Date.parse(`${d}T12:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);
/** A time company time, `days` from today (always ahead of the tags below, which happen now). */
const at = (days: number, time = "10:00") => zonedTime(plus(today(), days), time, TZ);
const cond = (key: string, more: Record<string, unknown> = {}) => ({ key, tagIds: [], categoryIds: [], serviceIds: [], ...more });
const act = (action: string, more: Record<string, unknown> = {}) => ({ waitMinutes: 0, action, templateId: null, textTemplateId: null, employeeIds: [], tagId: null, todoTitle: null, ...more });
async function template(channel: "email" | "text", name: string, subject: string | null, body: string) {
  const r = await call("POST", "/templates", "owner", { channel, audience: "customer", name, subject, body });
  expect(r.status, JSON.stringify(r.body)).toBe(200);
  return r.body.id as string;
}
/** Puts the tag on (taking it off first, so it counts as added again). */
async function tag(customerId: string, tagId: string) {
  const [c] = await db.select().from(customers).where(eq(customers.id, customerId));
  const without = c.tagIds.filter((t) => t !== tagId);
  if (without.length !== c.tagIds.length) {
    await db.update(customers).set({ tagIds: without }).where(eq(customers.id, customerId));
    await recordTagChanges(db as never, { companyId, before: c.tagIds, after: without, customerId, source: "hand", byId: null });
  }
  await db.update(customers).set({ tagIds: [...without, tagId] }).where(eq(customers.id, customerId));
  await recordTagChanges(db as never, { companyId, before: without, after: [...without, tagId], customerId, source: "hand", byId: null });
}
/** The newest step an automation made for a customer. */
const stepFor = async (automationId: string, customerId: string) =>
  (await db.select().from(automationSteps).where(and(eq(automationSteps.automationId, automationId), eq(automationSteps.customerId, customerId))).orderBy(automationSteps.createdAt)).at(-1)!;
const mailsTo = (n: string, from = 0) => mails.slice(from).filter((m) => m.to === email(n));
const textsTo = (to: string, from = 0) => texts.slice(from).filter((t) => t.to === to);
const add = async (b: object) => { const r = await call("POST", "/customers", "office", b); expect(r.status, JSON.stringify(r.body)).toBe(200); return r.body.id as string; };
const cust = async (id: string) => (await call("GET", `/customers/${id}`, "office")).body;
/** The customer as the form sends it back (the whole record), with changes. */
const save = async (id: string, patch: Record<string, unknown>) => {
  const c = await cust(id);
  const body = Object.fromEntries(Object.entries({
    kind: c.kind, firstName: c.firstName, lastName: c.lastName, companyName: c.companyName, email: c.email, phone: c.phone, altPhone: c.altPhone,
    billingStreet: c.billingStreet, billingCity: c.billingCity, billingState: c.billingState, billingZip: c.billingZip, delivery: c.delivery, tagIds: c.tagIds, ...patch,
  }).filter(([, v]) => v != null && v !== ""));
  return call("PUT", `/customers/${id}`, "office", body);
};

beforeAll(async () => {
  setPushTransport({ send: async (m) => m.map(() => ({ status: "ok" as const, id: "x" })) });
  setEmailTransport({ send: async (m) => { mails.push(m); } });
  app = await buildApp({ logger: false });
  const s = (await app.inject({ method: "POST", url: "/auth/signup", payload: { companyName: "Prefer Co", firstName: "Pat", lastName: "Owner", email: email("owner"), password: "password123" } })).json();
  T.owner = s.token; companyId = s.company.id;
  await call("PUT", "/auth/policy", "owner", { twoFactorRequiredFor: "none" });
  await call("PUT", "/company", "owner", { name: "Prefer Co", addressLine1: "1 Main", city: "Norman", state: "OK", zip: "73069", email: "office@prefer.test", phone: "(405) 555-0100", timezone: TZ });
  await call("POST", "/employees", "owner", { firstName: "Olive", lastName: "Office", email: email("office"), password: "password123", role: "manager" });
  T.office = (await app.inject({ method: "POST", url: "/auth/login", payload: { email: email("office"), password: "password123" } })).json().token;
  ID.tag = (await call("POST", "/crm/tags", "owner", { name: `Notice ${suffix}`, color: "blue" })).body.id;
  ID.tplEmail = await template("email", "Notice email", "A note for {{CUSTOMER_FIRST_NAME}}", "<p>Hi {{CUSTOMER_FIRST_NAME}}, this is {{COMPANY_NAME}}.</p>");
  ID.tplText = await template("text", "Notice text", null, "Hi {{CUSTOMER_FIRST_NAME}}, a note from {{COMPANY_NAME}}.");
});

afterAll(async () => {
  setTextingProvider(null);
  setEmailTransport(null);
  await app.close();
  await flushNotifications();
  await pool.end();
});

describe("the setting on a customer", () => {
  it("starts with nothing chosen; ticks are kept in a fixed order, and each way needs somewhere to go", async () => {
    ID.tia = await add({ firstName: "Tia", lastName: "Text", phone: "(405) 555-0111", email: email("tia") });
    ID.ella = await add({ firstName: "Ella", lastName: "Email", email: email("ella") });
    ID.bea = await add({ firstName: "Bea", lastName: "Both", phone: "(405) 555-0112", email: email("bea"), preferredContact: ["email", "text"] });
    ID.eve = await add({ firstName: "Eve", lastName: "Evening", phone: "(405) 555-0113", email: email("eve") });
    ID.stu = await add({ firstName: "Stu", lastName: "Stop", phone: "(405) 555-0114", email: email("stu"), preferredContact: ["text"] });
    ID.uma = await add({ firstName: "Uma", lastName: "Unsub", phone: "(405) 555-0115", email: email("uma"), preferredContact: ["email"] });
    ID.cal = await add({ firstName: "Cal", lastName: "Caller", phone: "(405) 555-0116", email: email("cal"), preferredContact: ["call"] });
    ID.pete = await add({ firstName: "Pete", lastName: "Paper", billingStreet: "4 Pine St", billingCity: "Norman", billingZip: "73069" });
    expect((await cust(ID.tia)).preferredContact).toEqual([]);
    expect((await cust(ID.bea)).preferredContact).toEqual(["text", "email"]);
    // Eve's invoices go by text, but she'd rather hear about everything else by email.
    expect((await cust(ID.eve)).delivery).toEqual(["text"]);
    expect((await save(ID.eve, { preferredContact: ["email"] })).body.preferredContact).toEqual(["email"]);
    // A save that doesn't mention it (the phone app, the open API) leaves it as it is; an empty list clears it.
    expect((await save(ID.eve, { notes: "Gate on the left" })).body).toMatchObject({ notes: "Gate on the left", preferredContact: ["email"] });
    expect((await save(ID.bea, { preferredContact: [] })).body.preferredContact).toEqual([]);
    expect((await save(ID.bea, { preferredContact: ["call", "text", "email"] })).body.preferredContact).toEqual(["text", "email", "call"]);
    expect((await save(ID.bea, { preferredContact: ["text", "email"] })).status).toBe(200);
    // Each way needs somewhere to go.
    expect(JSON.stringify((await save(ID.ella, { preferredContact: ["text"] })).body)).toMatch(/Preferred contact by text or phone call needs a phone number/);
    expect(JSON.stringify((await save(ID.pete, { preferredContact: ["email"] })).body)).toMatch(/Preferred contact by email needs an email address/);
    expect((await save(ID.ella, { preferredContact: ["fax"] })).status).toBe(400);
    expect((await cust(ID.ella)).preferredContact).toEqual([]);
  });

  it("the customers list shows it and can be filtered by it", async () => {
    const list = async (filters: unknown) => (await call("GET", `/customers?filters=${encodeURIComponent(JSON.stringify(filters))}`, "office")).body.rows as any[];
    const names = (rows: any[]) => rows.map((r) => r.name).sort();
    expect((await list([])).find((r) => r.id === ID.bea).preferredContact).toEqual(["text", "email"]);
    expect(names(await list([{ f: "preferredContact", op: "is", v: ["call"] }]))).toEqual(["Cal Caller"]);
    expect(names(await list([{ f: "preferredContact", op: "is", v: ["email"] }]))).toEqual(["Bea Both", "Eve Evening", "Uma Unsub"]);
    expect(names(await list([{ f: "preferredContact", op: "is", v: ["none"] }]))).toEqual(["Ella Email", "Pete Paper", "Tia Text"]);
    expect(names(await list([{ f: "preferredContact", op: "isnot", v: ["text", "none"] }]))).toEqual(["Cal Caller", "Eve Evening", "Uma Unsub"]);
  });
});

describe("Message Customer (Preferred Contact)", () => {
  let auto = "";

  it("needs an email template and a text template, each of the right kind", async () => {
    const base = { kind: "simple", name: "Notice", enabled: true, trigger: cond("tag_added", { tagIds: [ID.tag] }) };
    const post = (action: object) => call("POST", "/automations", "owner", { ...base, action });
    expect((await post(act("message_customer"))).body.error).toMatch(/choose the Email Template/);
    expect((await post(act("message_customer", { templateId: ID.tplEmail }))).body.error).toMatch(/choose the Text Template/);
    expect((await post(act("message_customer", { templateId: ID.tplText, textTemplateId: ID.tplText }))).body.error).toMatch(/choose an email template for its Email Template/);
    expect((await post(act("message_customer", { templateId: ID.tplEmail, textTemplateId: ID.tplEmail }))).body.error).toMatch(/choose a text template for its Text Template/);
    const ok = await post(act("message_customer", { templateId: ID.tplEmail, textTemplateId: ID.tplText }));
    expect(ok.status, JSON.stringify(ok.body)).toBe(200);
    expect(ok.body.def.action).toMatchObject({ action: "message_customer", templateId: ID.tplEmail, textTemplateId: ID.tplText });
    auto = ok.body.id;
    // Another kind of step never keeps a text template.
    const plain = await post(act("email_customer", { templateId: ID.tplEmail, textTemplateId: ID.tplText }));
    expect(plain.body.def.action.textTemplateId).toBeNull();
    await call("POST", `/automations/${plain.body.id}/enabled`, "owner", { enabled: false });
  });

  it("before texting is connected: someone who gets texts is emailed instead, and the log says why", async () => {
    await tag(ID.tia, ID.tag);
    await runAutomations(at(1, "10:00"));
    expect(await stepFor(auto, ID.tia)).toMatchObject({ status: "done", detail: `Message sent to Tia Text by email at ${email("tia")} ("A note for Tia") successfully (not by text: texting isn't connected)` });
    expect(mailsTo("tia")).toHaveLength(1);
    expect(texts).toHaveLength(0);
  });

  it("each customer hears by their preferred contact: a text, an email, both; a phone-call customer is sent nothing", async () => {
    expect((await call("PUT", "/texting/settings", "owner", { apiKey: KEY, fromNumber: "405-555-0199" })).status).toBe(200);
    // Stu replied STOP since; Uma unsubscribed from emails.
    await db.update(customers).set({ textOptOutAt: new Date() }).where(eq(customers.id, ID.stu));
    await db.update(customers).set({ emailOptOutAt: new Date() }).where(eq(customers.id, ID.uma));
    const before = { mails: mails.length, texts: texts.length };
    for (const k of ["tia", "ella", "bea", "eve", "stu", "uma", "cal", "pete"]) await tag(ID[k], ID.tag);
    await runAutomations(at(2, "10:00"));
    const step = async (k: string) => { const s = await stepFor(auto, ID[k]); return { status: s.status, detail: s.detail }; };
    // Nothing chosen: as their invoices go. Tia's go by text, Ella's by email.
    expect(await step("tia")).toEqual({ status: "done", detail: "Message sent to Tia Text by text at +14055550111 successfully" });
    expect(textsTo("+14055550111", before.texts)).toEqual([{ to: "+14055550111", body: "Hi Tia, a note from Prefer Co." }]);
    expect(mailsTo("tia", before.mails)).toHaveLength(0);
    expect(await step("ella")).toEqual({ status: "done", detail: `Message sent to Ella Email by email at ${email("ella")} ("A note for Ella") successfully` });
    expect(mailsTo("ella", before.mails)).toHaveLength(1);
    // Both ticked: both go.
    expect(await step("bea")).toEqual({ status: "done", detail: `Message sent to Bea Both by text at +14055550112 and by email at ${email("bea")} ("A note for Bea") successfully` });
    expect(textsTo("+14055550112", before.texts)).toHaveLength(1);
    expect(mailsTo("bea", before.mails)).toHaveLength(1);
    // Eve's invoices go by text, but her preferred contact is email: an email, no text.
    expect(await step("eve")).toEqual({ status: "done", detail: `Message sent to Eve Evening by email at ${email("eve")} ("A note for Eve") successfully` });
    expect(textsTo("+14055550113", before.texts)).toHaveLength(0);
    // The way they prefer can't be used: the other one, so it still reaches them.
    expect(await step("stu")).toEqual({ status: "done", detail: `Message sent to Stu Stop by email at ${email("stu")} ("A note for Stu") successfully (not by text: Stu Stop replied STOP to texts)` });
    expect(textsTo("+14055550114", before.texts)).toHaveLength(0);
    expect(await step("uma")).toEqual({ status: "done", detail: "Message sent to Uma Unsub by text at +14055550115 successfully (not by email: Uma Unsub unsubscribed from emails)" });
    expect(mailsTo("uma", before.mails)).toHaveLength(0);
    // A phone call: nothing is sent.
    expect(await step("cal")).toEqual({ status: "skipped", detail: "Cal Caller prefers a phone call, so nothing was sent" });
    expect(textsTo("+14055550116", before.texts)).toHaveLength(0);
    expect(mailsTo("cal", before.mails)).toHaveLength(0);
    // No phone and no email: nothing to send to.
    expect(await step("pete")).toEqual({ status: "skipped", detail: "Nothing was sent (not by text: Pete Paper has no mobile number on file; not by email: Pete Paper has no email address)" });
  });

  it("a text waits for 9 AM to 6 PM; an email to someone who prefers email goes at once", async () => {
    const before = { mails: mails.length, texts: texts.length };
    await tag(ID.tia, ID.tag);
    await tag(ID.eve, ID.tag);
    await runAutomations(at(3, "21:30"));
    expect(mailsTo("eve", before.mails)).toHaveLength(1);
    expect(textsTo("+14055550111", before.texts)).toHaveLength(0);
    const waiting = await stepFor(auto, ID.tia);
    expect(waiting.status).toBe("waiting");
    expect(waiting.dueAt!.getTime()).toBe(at(4, "09:00").getTime());
    await runAutomations(at(4, "09:01"));
    expect((await stepFor(auto, ID.tia)).status).toBe("done");
    expect(textsTo("+14055550111", before.texts)).toHaveLength(1);
  });

  it("in Review, the message shown is the one that customer will get", async () => {
    await call("POST", `/automations/${auto}/enabled`, "owner", { enabled: false });
    const a = await call("POST", "/automations", "owner", {
      kind: "simple", name: "Notice (reviewed)", enabled: true, review: true, trigger: cond("tag_added", { tagIds: [ID.tag] }),
      action: act("message_customer", { templateId: ID.tplEmail, textTemplateId: ID.tplText }),
    });
    expect(a.status, JSON.stringify(a.body)).toBe(200);
    await tag(ID.tia, ID.tag);
    await tag(ID.ella, ID.tag);
    await runAutomations(at(5, "10:00"));
    const mine = (await call("GET", "/automations/review/list", "office")).body.filter((r: any) => r.automation.id === a.body.id);
    const of = (name: string) => mine.find((r: any) => r.customer.name === name).preview;
    expect(of("Tia Text")).toMatchObject({ channel: "text", body: "Hi Tia, a note from Prefer Co." });
    expect(of("Ella Email")).toMatchObject({ channel: "email", subject: "A note for Ella" });
    await call("POST", `/automations/${a.body.id}/enabled`, "owner", { enabled: false });
  });
});

describe("the Set up autopay box", () => {
  it("is told the customer's preferred contact, to start ticked on it", async () => {
    const prefers = async (id: string) => (await call("GET", `/customers/${id}/card-link`, "office")).body.prefers;
    expect(await prefers(ID.tia)).toEqual({ text: true, email: false, call: false, chosen: false, label: "Text (as invoices are sent)" });
    expect(await prefers(ID.eve)).toEqual({ text: false, email: true, call: false, chosen: true, label: "Email" });
    expect(await prefers(ID.bea)).toEqual({ text: true, email: true, call: false, chosen: true, label: "Text, Email" });
    expect(await prefers(ID.cal)).toEqual({ text: false, email: false, call: true, chosen: true, label: "Phone call" });
  });
});
