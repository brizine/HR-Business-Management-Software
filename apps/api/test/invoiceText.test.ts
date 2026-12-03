/**
 * Text is the default for invoices and estimates: a new customer gets them by text when there's a cell phone (else
 * email, else paper); an invoice can be sent by text (the pay link, Crewdesk's own wording unless another invoice text
 * is picked), checked before anything goes; and auto-send texts customers set to text, falling back to email.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { FastifyInstance } from "fastify";
import { eq } from "drizzle-orm";
import { buildApp } from "../src/app";
import { db, pool } from "../src/db";
import { customers, invoices } from "../src/db/schema";
import { setEmailTransport, type EmailMessage } from "../src/lib/channels";
import { TEXT_QUEUE, setTextingProvider } from "../src/lib/texting";
import { runAutoSend } from "../src/lib/billingJobs";
import { flushNotifications, setPushTransport } from "../src/lib/notify";

let app: FastifyInstance;
const suffix = Date.now();
const email = (n: string) => `${n}-${suffix}@invtext.test`;
const T: Record<string, string> = {};
const ID: Record<string, string> = {};
const mails: EmailMessage[] = [];
const texts: { to: string; body: string }[] = [];
const KEY = `invtext-key-${suffix}`;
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
const draft = async (customerId: string, cents = 4500) => (await call("POST", "/invoices", "office", { customerId, lines: [{ description: "Fertilizer", quantity: 1, unitPriceCents: cents }] })).body.id as string;
const inv = async (id: string) => (await db.select().from(invoices).where(eq(invoices.id, id)))[0];

beforeAll(async () => {
  setPushTransport({ send: async (m) => m.map(() => ({ status: "ok" as const, id: "x" })) });
  setEmailTransport({ send: async (m) => { mails.push(m); } });
  app = await buildApp({ logger: false });
  T.owner = (await app.inject({ method: "POST", url: "/auth/signup", payload: { companyName: "Text Co", firstName: "Pat", lastName: "Owner", email: email("owner"), password: "password123" } })).json().token;
  await call("PUT", "/auth/policy", "owner", { twoFactorRequiredFor: "none" });
  await call("PUT", "/company", "owner", { name: "Text Co", addressLine1: "1 Main", city: "Norman", state: "OK", zip: "73069", email: "office@invtext.test", timezone: "America/Chicago" });
  await call("POST", "/employees", "owner", { firstName: "Olive", lastName: "Office", email: email("office"), password: "password123", role: "manager" });
  T.office = (await app.inject({ method: "POST", url: "/auth/login", payload: { email: email("office"), password: "password123" } })).json().token;
});

afterAll(async () => {
  setTextingProvider(null);
  setEmailTransport(null);
  await app.close();
  await flushNotifications();
  await pool.end();
});

describe("text as the default for invoices and estimates", () => {
  it("a new customer gets invoices by text when there's a cell phone, else email, else paper; a choice is kept", async () => {
    const add = async (b: object) => { const r = await call("POST", "/customers", "office", b); expect(r.status, JSON.stringify(r.body)).toBe(200); return r.body.id as string; };
    ID.tia = await add({ firstName: "Tia", lastName: "Text", phone: "(405) 555-0111", email: email("tia") });
    ID.ella = await add({ firstName: "Ella", lastName: "Email", email: email("ella") });
    ID.pete = await add({ firstName: "Pete", lastName: "Paper", billingStreet: "4 Pine St", billingCity: "Norman", billingZip: "73069" });
    ID.both = await add({ firstName: "Bea", lastName: "Both", phone: "(405) 555-0112", email: email("bea"), delivery: ["email", "text"] });
    ID.stop = await add({ firstName: "Stu", lastName: "Stop", phone: "(405) 555-0113", email: email("stu") });
    const delivery = async (id: string) => (await call("GET", `/customers/${id}`, "office")).body.delivery;
    expect(await delivery(ID.tia)).toEqual(["text"]);
    expect(await delivery(ID.ella)).toEqual(["email"]);
    expect(await delivery(ID.pete)).toEqual(["paper"]);
    expect(await delivery(ID.both)).toEqual(["email", "text"]);
    // Ticking text still needs a phone number.
    expect(JSON.stringify((await call("POST", "/customers", "office", { firstName: "No", lastName: "Phone", email: email("np"), delivery: ["text"] })).body)).toMatch(/Text delivery needs a phone number/);
  });

  it("an invoice goes by text with the pay link; everything is checked before it's numbered", async () => {
    ID.tiaInv = await draft(ID.tia);
    const view = (await call("GET", `/invoices/${ID.tiaInv}`, "office")).body;
    expect(view.customer).toMatchObject({ mobile: "+14055550111", textOptOut: false, delivery: ["text"] });
    expect(view.texting).toBe(false);
    // Texting isn't connected yet: nothing goes and it stays a draft.
    expect((await call("POST", `/invoices/${ID.tiaInv}/send`, "office", { via: ["text"] })).body.error).toMatch(/Texting isn't connected/);
    expect(await inv(ID.tiaInv)).toMatchObject({ status: "draft", number: null });
    await call("PUT", "/texting/settings", "owner", { apiKey: KEY, fromNumber: "405-555-0199" });
    expect((await call("GET", `/invoices/${ID.tiaInv}`, "office")).body.texting).toBe(true);
    const before = { texts: texts.length, mails: mails.length };
    const s = await call("POST", `/invoices/${ID.tiaInv}/send`, "office", { via: ["text"] });
    expect(s.status, JSON.stringify(s.body)).toBe(200);
    expect(s.body).toMatchObject({ status: "sent", textError: null });
    const number = s.body.number;
    expect(number).toBeTruthy();
    expect(texts.slice(before.texts)).toEqual([{ to: "+14055550111", body: expect.stringMatching(new RegExp(`^Hi Tia, your invoice ${number} from Text Co for \\$45\\.00 is ready: `)) }]);
    expect(mails.length).toBe(before.mails);
    // Another number instead of the one on file.
    await call("POST", `/invoices/${ID.tiaInv}/send`, "office", { via: ["text"], textTo: "(405) 555-0177" });
    expect(texts.at(-1)!.to).toBe("+14055550177");
    // Text and email together.
    const both = await draft(ID.both);
    const n = texts.length;
    expect((await call("POST", `/invoices/${both}/send`, "office", { via: ["text", "email"] })).status).toBe(200);
    expect(texts.slice(n).map((t) => t.to)).toEqual(["+14055550112"]);
    expect(mails.at(-1)!.to).toBe(email("bea"));
  });

  it("no mobile number, or replied STOP: said before anything goes", async () => {
    const ella = await draft(ID.ella);
    expect((await call("POST", `/invoices/${ella}/send`, "office", { via: ["text"] })).body.error).toMatch(/no mobile number/);
    expect((await call("POST", `/invoices/${ella}/send`, "office", { via: ["text"], textTo: "12" })).body.error).toMatch(/isn't a phone number that can get texts/);
    await db.update(customers).set({ textOptOutAt: new Date() }).where(eq(customers.id, ID.stop));
    const stu = await draft(ID.stop);
    expect((await call("POST", `/invoices/${stu}/send`, "office", { via: ["text"] })).body.error).toMatch(/replied STOP/);
    expect((await call("GET", `/invoices/${stu}`, "office")).body.customer.textOptOut).toBe(true);
    expect(await inv(stu)).toMatchObject({ status: "draft", number: null });
    expect((await call("POST", `/invoices/${stu}/send`, "office", { via: [] })).status).toBe(400);
  });

  it("auto-send: text for customers set to text, email when a text can't go, paper for paper", async () => {
    expect((await call("PUT", "/invoices/settings/auto-send", "owner", { enabled: true, hour: 0, invoiceWorkOrders: false, schedule: { frequency: "daily" } })).status).toBe(200);
    // Drafts left from the tests above go too; these are the ones checked.
    const tia = await draft(ID.tia, 3000), pete = await draft(ID.pete, 3000), stu = await draft(ID.stop, 3000);
    const before = { texts: texts.length, mails: mails.length };
    await runAutoSend();
    expect(await inv(tia)).toMatchObject({ status: "sent", needsMailing: false });
    expect(texts.slice(before.texts).filter((t) => t.to === "+14055550111")).toHaveLength(1);
    expect(mails.slice(before.mails).filter((m) => m.to === email("tia"))).toHaveLength(0);
    // Stu replied STOP: his invoice is emailed instead.
    expect(await inv(stu)).toMatchObject({ status: "sent" });
    expect(mails.slice(before.mails).filter((m) => m.to === email("stu"))).not.toHaveLength(0);
    expect(texts.slice(before.texts).filter((t) => t.to === "+14055550113")).toHaveLength(0);
    expect(await inv(pete)).toMatchObject({ status: "sent", needsMailing: true });
  });
});
