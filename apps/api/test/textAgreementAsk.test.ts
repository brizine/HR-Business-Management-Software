/**
 * Asking before a text goes to someone whose Agreed to texts is off: every way a person sends a text tells the screen
 * whether whoever it's to agreed (a conversation, the customer's texts box, the Send boxes, a text to several people,
 * the app's texts, estimates and pay links), and can record that they said yes as it sends, with the sender's name.
 * A text to several people can be checked first (who hasn't agreed) and sent only to those who did. Against a pretend
 * texting provider and a caught email transport.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { FastifyInstance } from "fastify";
import { and, eq } from "drizzle-orm";
import { buildApp } from "../src/app";
import { db, pool } from "../src/db";
import { customerConsents, customers } from "../src/db/schema";
import { setEmailTransport } from "../src/lib/channels";
import { flushNotifications, setPushTransport } from "../src/lib/notify";
import { TEXT_QUEUE, setTextingProvider } from "../src/lib/texting";

let app: FastifyInstance;
const suffix = Date.now();
const email = (n: string) => `${n}-${suffix}@agreeask.test`;
const T: Record<string, string> = {};
const ID: Record<string, string> = {};
const texts: { to: string; body: string }[] = [];
const KEY = `agreeask-key-${suffix}`;
TEXT_QUEUE.gapMs = 0;
setTextingProvider({
  ready: true,
  async check(c) { if (c.key !== KEY) throw new Error("Talkroute didn't accept that API key"); return { accountName: "Test" }; },
  async numbers() { return [{ number: "+14055550899", label: "Office", canSend: true }]; },
  async send(_c, to, body) { texts.push({ to, body }); return { id: `aa_${suffix}_${texts.length}` }; },
  async inbound() { return []; },
});

async function call(method: string, url: string, who: string, payload?: unknown) {
  const res = await app.inject({ method: method as never, url, payload: payload as never, headers: { authorization: `Bearer ${T[who]}` } });
  let body: any = null;
  try { body = res.json(); } catch { body = res.rawPayload; }
  return { status: res.statusCode, body };
}
let n = 20;
const add = async (key: string, first: string) => {
  const r = await call("POST", "/customers", "office", { firstName: first, lastName: "Agree", phone: `(405) 555-08${n++}`, email: email(key), property: { street: `${n} Agree St`, city: "Norman", zip: "73069" } });
  expect(r.status, JSON.stringify(r.body)).toBe(200);
  ID[key] = r.body.id; ID[`${key}Home`] = r.body.propertyId;
};
const agreedAt = async (key: string) => (await db.select({ at: customers.textServiceAt }).from(customers).where(eq(customers.id, ID[key])))[0].at;
const records = (key: string) => db.select().from(customerConsents).where(and(eq(customerConsents.customerId, ID[key]), eq(customerConsents.kind, "text_service")));
const choices = async (patch: Record<string, unknown>) => {
  const o = (await call("GET", "/texting/settings", "owner")).body.options;
  expect((await call("PUT", "/texting/settings/options", "owner", { ...o, ...patch })).status).toBe(200);
};

beforeAll(async () => {
  setPushTransport({ send: async (m) => m.map(() => ({ status: "ok" as const, id: "x" })) });
  setEmailTransport({ send: async () => {} });
  app = await buildApp({ logger: false });
  const s = (await app.inject({ method: "POST", url: "/auth/signup", payload: { companyName: "Ask Co", firstName: "Pat", lastName: "Owner", email: email("owner"), password: "password123" } })).json();
  T.owner = s.token;
  await call("PUT", "/auth/policy", "owner", { twoFactorRequiredFor: "none" });
  await call("PUT", "/company", "owner", { name: "Ask Co", addressLine1: "1 Main", city: "Norman", state: "OK", zip: "73069", phone: "(405) 555-0800", email: "office@agreeask.test", timezone: "America/Chicago" });
  ID.office = (await call("POST", "/employees", "owner", { firstName: "Olive", lastName: "Office", email: email("office"), password: "password123", role: "manager" })).body.id;
  T.office = (await app.inject({ method: "POST", url: "/auth/login", payload: { email: email("office"), password: "password123" } })).json().token;
  expect((await call("PUT", "/texting/settings", "owner", { apiKey: KEY, fromNumber: "405-555-0899" })).status).toBe(200);
  for (const [k, f] of [["ann", "Ann"], ["ben", "Ben"], ["cal", "Cal"], ["dan", "Dan"], ["eve", "Eve"], ["fay", "Fay"], ["gil", "Gil"], ["hal", "Hal"], ["ivy", "Ivy"], ["jay", "Jay"]]) await add(k, f);
  expect((await call("PUT", `/texting/customers/${ID.ann}/service`, "office", { on: true })).status).toBe(200);
});

afterAll(async () => {
  await choices({ serviceTextsNeedAgreement: false });
  setTextingProvider(null); setEmailTransport(null);
  await app.close();
  await flushNotifications();
  await pool.end();
});

describe("a conversation and the customer's texts box", () => {
  it("say whether they agreed, and a reply records it when the sender says they did", async () => {
    const t = (await call("POST", "/texting/threads/open", "office", { customerId: ID.ben })).body.id;
    expect((await call("GET", `/texting/threads/${t}`, "office")).body.agreement).toEqual({ agreed: false, name: "Ben Agree", contact: false });
    // Sent without saying so: it goes, and nothing is recorded.
    expect((await call("POST", `/texting/threads/${t}`, "office", { body: "Your estimate is ready" })).status).toBe(200);
    expect(await agreedAt("ben")).toBeNull();
    // They told the office yes: on their record with the office's name, then sent.
    const before = texts.length;
    expect((await call("POST", `/texting/threads/${t}`, "office", { body: "Thanks!", agreed: true })).status).toBe(200);
    expect(texts.length).toBe(before + 1);
    expect(await agreedAt("ben")).not.toBeNull();
    const [rec] = await records("ben");
    expect(rec).toMatchObject({ granted: true, source: "office", byEmployeeId: ID.office, method: "Said yes; recorded as a text was sent to them" });
    expect((await call("GET", `/texting/threads/${t}`, "office")).body.agreement.agreed).toBe(true);

    expect((await call("GET", `/texting/customers/${ID.cal}`, "office")).body.agreement).toEqual({ agreed: false, name: "Cal Agree", contact: false });
    expect((await call("POST", `/texting/customers/${ID.cal}`, "office", { body: "Hi Cal", agreed: true })).status).toBe(200);
    expect(await agreedAt("cal")).not.toBeNull();
    expect((await call("GET", `/texting/customers/${ID.cal}`, "office")).body.agreement.agreed).toBe(true);
  });
});

describe("a text to several people", () => {
  it("can be checked first: who hasn't agreed (and typed numbers), with nothing sent", async () => {
    const before = texts.length;
    const r = await call("POST", "/texting/send", "office", { body: "Spring rounds start Monday", customerIds: [ID.ann, ID.dan], phones: ["(405) 555-0897"], check: true });
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    expect(r.body).toEqual({ check: true, count: 3, customers: 2, notAgreed: [{ name: "Dan Agree" }, { name: "(405) 555-0897", typed: true }] });
    expect(texts.length).toBe(before);
  });

  it("goes only to those who agreed when asked to, and the others are listed as left out", async () => {
    const before = texts.length;
    const r = await call("POST", "/texting/send", "office", { body: "Spring rounds start Monday", customerIds: [ID.ann, ID.dan], phones: ["(405) 555-0897"], onlyAgreed: true });
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    expect(r.body.sent).toBe(1);
    expect(texts.length).toBe(before + 1);
    expect(texts[texts.length - 1].to).toBe("+14055550820");
    expect(r.body.skipped).toEqual([{ name: "Dan Agree", reason: "Hasn't agreed to texts about their service" }, { name: "(405) 555-0897", reason: "No record that this number agreed to offers by text" }]);
  });

  it("records one customer's agreement when the sender says so, but never a whole list's", async () => {
    expect((await call("POST", "/texting/send", "office", { body: "Hi Dan", customerIds: [ID.dan], agreedCustomerIds: [ID.dan] })).status).toBe(200);
    expect(await agreedAt("dan")).not.toBeNull();
    const many = await call("POST", "/texting/send", "office", { body: "Hi both", customerIds: [ID.eve, ID.fay], agreedCustomerIds: [ID.eve] });
    expect(many.status, JSON.stringify(many.body)).toBe(200);
    expect(await agreedAt("eve")).toBeNull();
    expect((await call("POST", "/texting/send", "office", { body: "x", customerIds: [ID.eve, ID.fay], agreedCustomerIds: [ID.eve, ID.fay] })).status).toBe(400);
  });
});

describe("estimates and invoices", () => {
  it("the Send boxes are told whether the customer agreed, and /agree records it before sending", async () => {
    const e = (await call("POST", "/estimates", "office", { customerId: ID.gil, propertyId: ID.gilHome, lines: [{ description: "Aeration", quantity: 1, unitPriceCents: 9500 }] })).body;
    expect((await call("GET", `/estimates/${e.id}`, "office")).body.sendTo.textPicks).toMatchObject({ held: false, agreed: false });
    const inv = (await call("POST", "/invoices", "office", { customerId: ID.gil, lines: [{ description: "Fertilizer", quantity: 1, unitPriceCents: 4500 }] })).body;
    expect((await call("GET", `/invoices/${inv.id}`, "office")).body.customer.textPicks).toMatchObject({ agreed: false });
    const r = await call("POST", `/texting/customers/${ID.gil}/agree`, "office", {});
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    expect(r.body.agreement).toEqual({ agreed: true, name: "Gil Agree", contact: false });
    expect((await call("GET", `/estimates/${e.id}`, "office")).body.sendTo.textPicks.agreed).toBe(true);
    // The lookup the link boxes use (no conversation is opened or marked read).
    expect((await call("GET", `/texting/customers/${ID.fay}/agreement`, "office")).body.agreement).toEqual({ agreed: false, name: "Fay Agree", contact: false });
    expect((await call("GET", `/texting/customers/${ID.fay}/agreement?phone=4055550000`, "office")).body.agreement).toBeNull();
    // Already agreed: nothing more on the record.
    await call("POST", `/texting/customers/${ID.gil}/agree`, "office", {});
    expect((await records("gil")).length).toBe(1);
  });
});

describe("the app", () => {
  it("a property's numbers say whether each agreed; a text records it when the sender says so", async () => {
    const p = (await call("GET", `/field/properties/${ID.halHome}`, "owner")).body;
    const cell = p.phones.find((x: any) => x.label === "Cell");
    expect(cell).toMatchObject({ agreed: false, canText: true });
    expect((await call("POST", `/field/properties/${ID.halHome}/text`, "owner", { to: cell.number, body: "I'm out front", agreed: true })).status).toBe(200);
    expect(await agreedAt("hal")).not.toBeNull();
    const [rec] = await records("hal");
    expect(rec.method).toBe("Said yes; recorded in the app as a text was sent to them");
  });

  it("an estimate by text: says whether they agreed; with texts held to agreement it needs their yes, which is recorded", async () => {
    const svc = (await call("POST", "/service-types", "owner", { name: "Grub control", pricing: "flat", priceCents: 6000, incomeAccountCode: "4000" })).body.id;
    const opts = (await call("GET", `/field/properties/${ID.ivyHome}/estimate`, "owner")).body;
    expect(opts.send.text).toMatchObject({ ok: true, agreed: false, held: false });
    await choices({ serviceTextsNeedAgreement: true });
    expect((await call("GET", `/field/properties/${ID.ivyHome}/estimate`, "owner")).body.send.text).toMatchObject({ ok: true, agreed: false, held: true });
    const no = await call("POST", `/field/properties/${ID.ivyHome}/estimate`, "owner", { serviceIds: [svc], send: ["text"] });
    expect(no.status).toBe(400);
    expect(no.body.error).toMatch(/hasn't agreed to texts about their service/);
    const before = texts.length;
    const yes = await call("POST", `/field/properties/${ID.ivyHome}/estimate`, "owner", { serviceIds: [svc], send: ["text"], agreed: true });
    expect(yes.status, JSON.stringify(yes.body)).toBe(200);
    expect(yes.body.sent).toEqual(["text"]);
    expect(texts.length).toBe(before + 1);
    expect(await agreedAt("ivy")).not.toBeNull();
  });

  it("a pay link: the box says whether they agreed; it's recorded when the sender says so", async () => {
    const inv = (await call("POST", "/invoices", "office", { customerId: ID.jay, propertyId: ID.jayHome, lines: [{ description: "Fertilizer", quantity: 1, unitPriceCents: 4500 }] })).body;
    expect((await call("POST", `/invoices/${inv.id}/send`, "office", { via: ["email"] })).status).toBe(200);
    const ctx = (await call("GET", `/field/properties/${ID.jayHome}/pay`, "owner")).body;
    expect(ctx.textAgreement).toEqual({ agreed: false, held: true });
    expect((await call("POST", `/field/properties/${ID.jayHome}/invoices/${inv.id}/text`, "owner")).status).toBe(400);
    const ok = await call("POST", `/field/properties/${ID.jayHome}/invoices/${inv.id}/text`, "owner", { agreed: true });
    expect(ok.status, JSON.stringify(ok.body)).toBe(200);
    expect(await agreedAt("jay")).not.toBeNull();
  });
});
