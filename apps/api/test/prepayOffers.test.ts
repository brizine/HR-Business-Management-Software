/** Prepay offers: next season's program sent to many customers, each priced for their lawn; Accept prepays with the discount and tags them, Pay As We Go accepts at full price, no Decline. Against a pretend Stripe. */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createServer, type Server } from "node:http";
import type { FastifyInstance } from "fastify";
import { eq } from "drizzle-orm";
import { defaultPrepayWording } from "@crewdesk/shared";
import { buildApp } from "../src/app";
import { db, pool } from "../src/db";
import { randomUUID } from "node:crypto";
import { customers, estimateLines, estimates, prepayOffers, prepayments, properties, visitSeries } from "../src/db/schema";
import { bulkEmailSetup, setEmailTransport, type EmailMessage } from "../src/lib/channels";
import { flushBillingSync } from "../src/lib/billingSync";
import { flushNotifications, setPushTransport } from "../src/lib/notify";
import { TEXT_QUEUE, setTextingProvider } from "../src/lib/texting";

/* ── A pretend Stripe (what paying online uses) ── */
type PI = { id: string; amount: number; metadata: Record<string, string>; status: string };
const intents = new Map<string, PI>();
let n = 0;
let server: Server;
const suffix = Date.now();
function fakeStripe() {
  return createServer((req, res) => {
    let raw = "";
    req.on("data", (c) => (raw += c));
    req.on("end", () => {
      const url = new URL(req.url ?? "/", "http://x");
      const form = new URLSearchParams(req.method === "GET" ? url.search : raw);
      const send = (status: number, data: unknown) => { res.writeHead(status, { "Content-Type": "application/json", "request-id": `req_${++n}` }); res.end(JSON.stringify(data)); };
      if (req.headers.authorization !== "Bearer sk_test_good") return send(401, { error: { type: "invalid_request_error", message: "Invalid API Key provided" } });
      const p = url.pathname;
      if (req.method === "GET" && p === "/v1/account") return send(200, { id: "acct_1", object: "account", business_profile: { name: "Prepay (test)" } });
      if (req.method === "GET" && p === "/v1/webhook_endpoints") return send(200, { object: "list", data: [], has_more: false });
      if (req.method === "POST" && p === "/v1/webhook_endpoints") return send(200, { id: `we_${++n}`, object: "webhook_endpoint", url: form.get("url"), secret: "whsec_x" });
      if (req.method === "POST" && p === "/v1/customers") return send(200, { id: `cus_${++n}`, object: "customer" });
      if (req.method === "POST" && p === "/v1/payment_intents") {
        const metadata: Record<string, string> = {};
        for (const [k, v] of form) { const m = k.match(/^metadata\[(.+)\]$/); if (m) metadata[m[1]] = v; }
        const pi: PI = { id: `pi_${suffix}x${++n}`, amount: Number(form.get("amount")), metadata, status: "requires_payment_method" };
        intents.set(pi.id, pi);
        return send(200, { ...pi, object: "payment_intent", client_secret: `${pi.id}_secret_x` });
      }
      if (req.method === "GET" && p.startsWith("/v1/payment_intents/")) {
        const pi = intents.get(p.split("/")[3]);
        if (!pi) return send(404, { error: { type: "invalid_request_error", message: "No such payment_intent" } });
        const charge = pi.status === "succeeded" ? { id: "ch_1", object: "charge", balance_transaction: { id: "txn_1", object: "balance_transaction", fee: 520 } } : null;
        return send(200, { ...pi, object: "payment_intent", amount_received: pi.status === "succeeded" ? pi.amount : 0,
          payment_method: { id: "pm_1", object: "payment_method", type: "card", card: { brand: "visa", last4: "4242" } }, latest_charge: charge });
      }
      send(404, { error: { type: "invalid_request_error", message: `Unrecognized request URL (${req.method}: ${p})` } });
    });
  });
}

const texts: { to: string; body: string }[] = [];
const KEY = `prepay-key-${suffix}`;
TEXT_QUEUE.gapMs = 0;
setTextingProvider({
  ready: true,
  async check(c) { if (c.key !== KEY) throw new Error("Talkroute didn't accept that API key"); return { accountName: "Test" }; },
  async numbers() { return [{ number: "+14055550199", label: "Office", canSend: true }]; },
  async send(_c, to, body) { texts.push({ to, body }); return { id: `m_${suffix}_${texts.length}` }; },
  async inbound() { return []; },
});

let app: FastifyInstance;
const email = (x: string) => `${x}-${suffix}@prepay.test`;
const T: Record<string, string> = {};
const ID: Record<string, string> = {};
const mails: EmailMessage[] = [];
let today = "";
const iso = (d: Date) => d.toISOString().slice(0, 10);
const plus = (d: string, days: number) => iso(new Date(Date.parse(`${d}T00:00:00Z`) + days * 86_400_000));

async function call(method: string, url: string, who: string | null, payload?: unknown) {
  const res = await app.inject({ method: method as never, url, payload: payload as never, headers: who ? { authorization: `Bearer ${T[who]}` } : {} });
  let body: any = null;
  try { body = res.json(); } catch { body = res.rawPayload; }
  return { status: res.statusCode, body };
}
const offerBody = (more: object = {}) => ({
  name: "2027 Prepay", seasonYear: 2027, templateId: ID.template, discountKind: "percent", discountValue: 5, deadline: plus(today, 30),
  via: ["email"], tagName: "PrePay2027", ...defaultPrepayWording(2027), ...more,
});
/** Waits for the background send to finish. */
async function sent(offerId: string) {
  for (let i = 0; i < 100; i++) {
    const o = (await call("GET", `/prepay-offers/${offerId}`, "office")).body;
    if (!o.sending) return o;
    await new Promise((r) => setTimeout(r, 50));
  }
  throw new Error("still sending");
}
const tokenFor = async (offerId: string, propertyId: string) =>
  (await db.select().from(estimates).where(eq(estimates.prepayOfferId, offerId))).find((e) => e.propertyId === propertyId)!;

beforeAll(async () => {
  server = fakeStripe();
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", () => r()));
  const addr = server.address();
  process.env.STRIPE_API_HOST = "127.0.0.1";
  process.env.STRIPE_API_PORT = String(typeof addr === "object" && addr ? addr.port : 0);
  process.env.STRIPE_API_PROTOCOL = "http";
  process.env.PUBLIC_API_URL = "https://crew.example.test/api";
  setPushTransport({ send: async (m) => m.map(() => ({ status: "ok" as const, id: "x" })) });
  setEmailTransport({ send: async (m) => { mails.push(m); } });
  app = await buildApp({ logger: false });
  T.owner = (await app.inject({ method: "POST", url: "/auth/signup", payload: { companyName: "Prepay Co", firstName: "Pat", lastName: "Owner", email: email("owner"), password: "password123" } })).json().token;
  await call("PUT", "/auth/policy", "owner", { twoFactorRequiredFor: "none" });
  await call("PUT", "/company", "owner", { name: "Prepay Co", addressLine1: "1 Main", city: "Norman", state: "OK", zip: "73069", email: "office@prepay.test", timezone: "America/Chicago" });
  await call("POST", "/employees", "owner", { firstName: "Olive", lastName: "Office", email: email("office"), password: "password123", role: "manager" });
  T.office = (await app.inject({ method: "POST", url: "/auth/login", payload: { email: email("office"), password: "password123" } })).json().token;
  today = (await call("GET", "/my-day", "office")).body.today;
  // Fertilizer at $5 per 1,000 sq ft ($40 at least); grub control $85 flat.
  ID.fert = (await call("POST", "/service-types", "owner", { name: "Fertilizer & weed control", pricing: "per_thousand", priceCents: 500, minimumCents: 4000 })).body.id;
  ID.grub = (await call("POST", "/service-types", "owner", { name: "Grub control", priceCents: 8500 })).body.id;
  const pkg = await call("POST", "/packages", "owner", { name: "Eco Lawn 2027", rounds: [
    { name: "Spring", serviceTypeId: ID.fert, startDate: plus(today, 60), endDate: plus(today, 90), minDays: 0 },
    { name: "Summer", serviceTypeId: ID.fert, startDate: plus(today, 120), endDate: plus(today, 150), minDays: 30 },
  ] });
  expect(pkg.status, JSON.stringify(pkg.body)).toBe(200);
  ID.pkg = pkg.body.id;
  const tpl = await call("POST", "/estimate-templates", "office", {
    name: "2027 renewal", title: "2027 lawn program", packageId: ID.pkg,
    lines: [{ serviceTypeId: ID.grub, description: "Grub control", quantity: 1, optional: true, selected: false, recommended: true }],
  });
  expect(tpl.status, JSON.stringify(tpl.body)).toBe(200);
  ID.template = tpl.body.id;
  const tag = await call("POST", "/crm/tags", "owner", { name: "PrePay2026" });
  expect(tag.status, JSON.stringify(tag.body)).toBe(200);
  ID.tag2026 = tag.body.id;
  const mk = async (first: string, last: string, lawnSqFt: number | null, tagged = true) => {
    const c = await call("POST", "/customers", "office", {
      firstName: first, lastName: last, email: email(first.toLowerCase()), tagIds: tagged ? [ID.tag2026] : [],
      property: { street: `${first.length} ${last} St`, city: "Norman", zip: "73069", ...(lawnSqFt ? { lawnSqFt } : {}) },
    });
    expect(c.status, JSON.stringify(c.body)).toBe(200);
    ID[first] = c.body.id;
    ID[`${first}Prop`] = (await call("GET", `/customers/${c.body.id}`, "office")).body.properties[0].id;
  };
  await mk("Amy", "Aster", 10000);
  await mk("Ben", "Birch", null);
  await mk("Cal", "Cedar", 6000);
  await mk("Dee", "Dogwood", 9000, false);
  expect((await call("PUT", "/stripe/settings", "owner", { publishableKey: "pk_test_abcdefghij", secretKey: "sk_test_good" })).status).toBe(200);
});

afterAll(async () => {
  setTextingProvider(null);
  setEmailTransport(null);
  for (const k of ["STRIPE_API_HOST", "STRIPE_API_PORT", "STRIPE_API_PROTOCOL", "PUBLIC_API_URL"]) delete process.env[k];
  await flushBillingSync();
  await app.close();
  await flushNotifications();
  server.close();
  await pool.end();
});

describe("prepay offers", () => {
  it("sets up an offer from an estimate template", async () => {
    const bad = await call("POST", "/prepay-offers", "office", offerBody({ discountValue: 120 }));
    expect(bad.status).toBe(400);
    expect(bad.body.issues[0].message).toBe("A percent can't be over 100");
    expect((await call("POST", "/prepay-offers", "office", offerBody({ templateId: ID.Amy }))).status).toBe(400);
    const o = await call("POST", "/prepay-offers", "office", offerBody());
    expect(o.status, JSON.stringify(o.body)).toBe(200);
    expect(o.body).toMatchObject({ name: "2027 Prepay", seasonYear: 2027, tagName: "PrePay2027", savings: "5%", estimates: [], expired: false });
    ID.offer = o.body.id;
    // Signed out: refused.
    expect((await call("GET", "/prepay-offers", null)).status).toBe(401);
    const list = await call("GET", "/prepay-offers", "office");
    expect(list.body.map((x: any) => [x.name, x.estimates, x.prepaid])).toEqual([["2027 Prepay", 0, 0]]);
  });

  it("previews who'd get it by tag or package, priced for each lawn", async () => {
    expect((await call("POST", `/prepay-offers/${ID.offer}/preview`, "office", { tagIds: [] })).status).toBe(400);
    const byTag = (await call("POST", `/prepay-offers/${ID.offer}/preview`, "office", { tagIds: [ID.tag2026] })).body.rows;
    expect(byTag.map((r: any) => r.customer).sort()).toEqual(["Amy Aster", "Ben Birch", "Cal Cedar"]);
    const amy = byTag.find((r: any) => r.customerId === ID.Amy);
    // Two rounds at $50 (10,000 sq ft); the grub add-on isn't ticked.
    expect(amy).toMatchObject({ totalCents: 10000, prepayCents: 9500, via: ["email"], problem: null, propertyId: ID.AmyProp });
    expect(byTag.find((r: any) => r.customerId === ID.Cal)).toMatchObject({ totalCents: 8000, prepayCents: 7600, problem: null });
    expect(byTag.find((r: any) => r.customerId === ID.Ben).problem).toBe("No lawn size to price Spring");
    // On the package: Dee isn't tagged, but she's on Eco Lawn 2027.
    const rounds = (await call("GET", `/packages/${ID.pkg}`, "office")).body.rounds;
    const on = await call("POST", "/packages/enrollments", "office", { packageId: ID.pkg, propertyId: ID.DeeProp, renewal: "auto", rounds: rounds.map((r: any) => ({ roundId: r.id, unitPriceCents: 4500 })) });
    expect(on.status, JSON.stringify(on.body)).toBe(200);
    const onPkg = (await call("POST", `/prepay-offers/${ID.offer}/preview`, "office", { tagIds: [], packageId: ID.pkg })).body.rows;
    expect(onPkg.map((r: any) => [r.customer, r.totalCents])).toEqual([["Dee Dogwood", 9000]]);
    // Either: tagged or on the package.
    const both = (await call("POST", `/prepay-offers/${ID.offer}/preview`, "office", { tagIds: [ID.tag2026], packageId: ID.pkg })).body.rows;
    expect(both).toHaveLength(4);
  });

  it("makes each one's estimate and sends it", async () => {
    mails.length = 0;
    const picks = ["Amy", "Ben", "Cal"].map((x) => ({ customerId: ID[x], propertyId: ID[`${x}Prop`] }));
    const s = await call("POST", `/prepay-offers/${ID.offer}/send`, "office", { recipients: picks, filter: { tagIds: [ID.tag2026] } });
    expect(s.status, JSON.stringify(s.body)).toBe(200);
    expect(s.body).toMatchObject({ made: 2, skipped: 1 });
    const o = await sent(ID.offer);
    expect(o.recipients).toEqual({ tagIds: [ID.tag2026], packageId: null });
    expect(o.estimates.map((e: any) => [e.customer.name, e.state, e.totalCents])).toEqual([["Amy Aster", "waiting", 10000], ["Cal Cedar", "waiting", 8000]]);
    expect(o.counts).toMatchObject({ sent: 2, prepaid: 0, payAsWeGo: 0, waiting: 2, notSent: 0 });
    const amy = await tokenFor(ID.offer, ID.AmyProp);
    expect(amy).toMatchObject({ status: "sent", validUntil: plus(today, 30), depositMode: "none", prepayDiscountKind: "percent", prepayDiscountValue: 5, title: "2027 lawn program" });
    expect(mails).toHaveLength(2);
    const m = mails.find((x) => x.to === email("amy"))!;
    expect(m.subject).toBe("Renew for 2027 with Prepay Co and save 5%");
    expect(m.html).toContain("Prepay by");
    expect(m.html).toContain("/estimate/");
    // The same message to many: sent the bulk way (Postmark's Broadcast stream), with the unsubscribe link.
    expect(m.bulk).toBe(true);
    expect(m.headers?.["List-Unsubscribe"]).toContain("/public/unsubscribe/customer");
    expect(m.html).toContain("Unsubscribe");
    // Sent once only.
    const again = (await call("POST", `/prepay-offers/${ID.offer}/preview`, "office", { tagIds: [ID.tag2026] })).body.rows;
    expect(again.find((r: any) => r.customerId === ID.Amy).problem).toBe("Already sent this offer");
    expect((await call("POST", `/prepay-offers/${ID.offer}/send`, "office", { recipients: [picks[0]] })).body).toMatchObject({ made: 0, skipped: 1 });
    await sent(ID.offer);
    // Kept once it's gone out.
    const del = await call("DELETE", `/prepay-offers/${ID.offer}`, "office");
    expect(del.status).toBe(400);
  });

  it("shows the customer the prepay price; no declining or changes online", async () => {
    const amy = await tokenFor(ID.offer, ID.AmyProp);
    const v = await call("GET", `/public/estimates/${amy.token}`, null);
    expect(v.status).toBe(200);
    expect(v.body.canRespond).toBe(true);
    expect(v.body.estimate.prepay).toMatchObject({ kind: "percent", value: 5, savings: "5%", discountCents: 500, deadline: plus(today, 30) });
    const pkgLines = v.body.estimate.lines.filter((l: any) => l.packageId);
    expect(pkgLines.every((l: any) => !l.optional)).toBe(true);
    const grub = v.body.estimate.lines.find((l: any) => l.description === "Grub control");
    expect(grub).toMatchObject({ optional: true, selected: false, unitPriceCents: 8500 });
    ID.amyGrub = grub.id;
    for (const action of ["decline", "changes"]) {
      const r = await call("POST", `/public/estimates/${amy.token}/respond`, null, { action, name: "Amy Aster", comment: "No thanks" });
      expect(r.status).toBe(400);
      expect(r.body.error).toBe("To make changes or cancel, please call or email us");
    }
  });

  it("Pay As We Go accepts at full price, with no tag", async () => {
    const cal = await tokenFor(ID.offer, ID.CalProp);
    const r = await call("POST", `/public/estimates/${cal.token}/respond`, null, { action: "accept", name: "Cal Cedar", selectedLineIds: [] });
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    expect(r.body.estimate.status).toBe("accepted");
    const c = (await call("GET", `/customers/${ID.Cal}`, "office")).body;
    expect(c.tagIds).toEqual([ID.tag2026]);
  });

  it("Accept prepays the season less the discount, add-ons too, and tags them PrePay2027", async () => {
    const amy = await tokenFor(ID.offer, ID.AmyProp);
    expect((await call("POST", `/public/estimates/${amy.token}/prepay`, null, { selectedLineIds: [] })).status).toBe(400);
    const start = await call("POST", `/public/estimates/${amy.token}/prepay`, null, { name: "Amy Aster", selectedLineIds: [ID.amyGrub] });
    expect(start.status, JSON.stringify(start.body)).toBe(200);
    const pi = [...intents.values()].at(-1)!;
    // $100 of rounds plus the $85 grub add-on, less 5%.
    expect(pi.amount).toBe(17575);
    // Not accepted until it's paid.
    expect((await call("GET", `/public/estimates/${amy.token}`, null)).body.estimate.status).toBe("sent");
    pi.status = "succeeded";
    const done = await call("POST", `/public/estimates/${amy.token}/deposit/confirm`, null, { paymentIntentId: pi.id });
    expect(done.status, JSON.stringify(done.body)).toBe(200);
    expect(done.body.estimate.status).toBe("accepted");
    const [pp] = await db.select().from(prepayments).where(eq(prepayments.estimateId, amy.id));
    expect(pp).toMatchObject({ status: "open", coversCents: 18500, discountCents: 925, amountCents: 17575 });
    // It pays only for what she prepaid (the program's fertilizer and the grub add-on she chose), at her property.
    expect([...pp.serviceTypeIds].sort()).toEqual([ID.fert, ID.grub].sort());
    expect(pp).toMatchObject({ propertyIds: [ID.AmyProp] });
    expect(pp.packageIds).toEqual([ID.pkg]);
    const tags = (await call("GET", "/crm/tags", "office")).body;
    const t2027 = (tags.tags ?? tags).find((t: any) => t.name === "PrePay2027");
    expect(t2027).toBeTruthy();
    const c = (await call("GET", `/customers/${ID.Amy}`, "office")).body;
    expect(c.tagIds).toEqual(expect.arrayContaining([ID.tag2026, t2027.id]));
    const o = (await call("GET", `/prepay-offers/${ID.offer}`, "office")).body;
    expect(o.counts).toMatchObject({ prepaid: 1, payAsWeGo: 1, waiting: 0 });
    expect(o.money).toEqual({ prepaidCents: 17575, payAsWeGoCents: 8000 });
    expect(o.estimates.find((e: any) => e.customer.id === ID.Amy)).toMatchObject({ state: "prepaid", prepaidCents: 17575, totalCents: 18500 });
    expect((await call("GET", "/prepay-offers", "office")).body[0]).toMatchObject({ estimates: 2, prepaid: 1 });
  });

  it("the whole offer ends at its deadline", async () => {
    // Ben gets a lawn size and the offer.
    await db.update(properties).set({ lawnSqFt: 8000 }).where(eq(properties.id, ID.BenProp));
    expect((await call("POST", `/prepay-offers/${ID.offer}/send`, "office", { recipients: [{ customerId: ID.Ben, propertyId: ID.BenProp }] })).body.made).toBe(1);
    await sent(ID.offer);
    const ben = await tokenFor(ID.offer, ID.BenProp);
    expect(ben.status).toBe("sent");
    // A new deadline moves the open estimates with it.
    const moved = await call("PUT", `/prepay-offers/${ID.offer}`, "office", offerBody({ deadline: plus(today, 20) }));
    expect(moved.status, JSON.stringify(moved.body)).toBe(200);
    expect((await tokenFor(ID.offer, ID.BenProp)).validUntil).toBe(plus(today, 20));
    expect((await tokenFor(ID.offer, ID.AmyProp)).validUntil).toBe(plus(today, 30));
    // The deadline passes.
    await db.update(prepayOffers).set({ deadline: plus(today, -1) }).where(eq(prepayOffers.id, ID.offer));
    await db.update(estimates).set({ validUntil: plus(today, -1) }).where(eq(estimates.id, ben.id));
    expect((await call("POST", `/public/estimates/${ben.token}/prepay`, null, { name: "Ben Birch", selectedLineIds: [] })).body.error).toBe("This offer has ended. Call or email us");
    expect((await call("POST", `/public/estimates/${ben.token}/respond`, null, { action: "accept", name: "Ben Birch", selectedLineIds: [] })).status).toBe(400);
    const o = (await call("GET", `/prepay-offers/${ID.offer}`, "office")).body;
    expect(o.expired).toBe(true);
    expect(o.estimates.find((e: any) => e.customer.id === ID.Ben).state).toBe("expired");
    expect((await call("POST", `/prepay-offers/${ID.offer}/send`, "office", { recipients: [{ customerId: ID.Dee, propertyId: ID.DeeProp }] })).body.error).toBe("The offer's deadline has passed. Pick a later one");
  });

  it("by email, an offer is bulk mail: not to customers who unsubscribed, and refused on Postmark until its Broadcast stream is set up", async () => {
    const tag = (await call("POST", "/crm/tags", "owner", { name: "Bulk check" })).body.id;
    const c = await call("POST", "/customers", "office", { firstName: "Fay", lastName: "Fir", email: email("fay"), tagIds: [tag], property: { street: "6 Fir St", city: "Norman", zip: "73069", lawnSqFt: 8000 } });
    expect(c.status, JSON.stringify(c.body)).toBe(200);
    const prop = (await call("GET", `/customers/${c.body.id}`, "office")).body.properties[0].id;
    await db.update(customers).set({ emailOptOutAt: new Date() }).where(eq(customers.id, c.body.id));
    const o = (await call("POST", "/prepay-offers", "office", offerBody({ name: "Bulk check" }))).body;
    expect((await call("POST", `/prepay-offers/${o.id}/preview`, "office", { tagIds: [tag] })).body.rows).toMatchObject([{ customer: "Fay Fir", via: [], problem: "Unsubscribed from email" }]);
    // On Postmark with no Broadcast stream set up, it isn't sent at all (never on the transactional stream).
    const saved = { url: process.env.SMTP_URL, bulk: process.env.SMTP_BULK_URL, stream: process.env.EMAIL_BULK_STREAM };
    try {
      process.env.SMTP_URL = "smtp://server-token:server-token@smtp.postmarkapp.com:587";
      delete process.env.SMTP_BULK_URL; delete process.env.EMAIL_BULK_STREAM;
      const refused = await call("POST", `/prepay-offers/${o.id}/send`, "office", { recipients: [{ customerId: c.body.id, propertyId: prop }] });
      expect(refused.status).toBe(400);
      expect(refused.body.error).toMatch(/Broadcast stream/);
    } finally {
      for (const [k, v] of [["SMTP_URL", saved.url], ["SMTP_BULK_URL", saved.bulk], ["EMAIL_BULK_STREAM", saved.stream]] as const) if (v === undefined) delete process.env[k]; else process.env[k] = v;
    }
    // Sent with email set up for it: Fay unsubscribed, so it waits under Couldn't Send.
    mails.length = 0;
    expect((await call("POST", `/prepay-offers/${o.id}/send`, "office", { recipients: [{ customerId: c.body.id, propertyId: prop }] })).body.made).toBe(1);
    const v = await sent(o.id);
    expect(v.problems).toMatchObject([{ customer: "Fay Fir", error: "Unsubscribed from email" }]);
    expect(mails.filter((m) => m.to === email("fay"))).toHaveLength(0);
    // The bulk setup: its own SMTP (Postmark's broadcast host and stream token), or a stream named on the usual one.
    const pm = { SMTP_URL: "smtp://t:t@smtp.postmarkapp.com:587" };
    expect(bulkEmailSetup(pm)).toMatchObject({ ok: false });
    expect(bulkEmailSetup({ ...pm, EMAIL_BULK_STREAM: "broadcast" })).toEqual({ ok: true, stream: "broadcast" });
    expect(bulkEmailSetup({ ...pm, SMTP_BULK_URL: "smtp://key:secret@smtp-broadcasts.postmarkapp.com:587" })).toEqual({ ok: true, stream: null });
    expect(bulkEmailSetup({ SMTP_URL: "smtps://mailbox:pw@mail.example.com:465" })).toEqual({ ok: true, stream: null });
  });

  it("texts the price of each application, and sends again the ones that couldn't go", async () => {
    const tag = (await call("POST", "/crm/tags", "owner", { name: "Text only" })).body.id;
    const c = await call("POST", "/customers", "office", {
      firstName: "Eve", lastName: "Elm", phone: "(405) 555-0144", delivery: ["text"], tagIds: [tag], property: { street: "4 Elm St", city: "Norman", zip: "73069", lawnSqFt: 12000 },
    });
    expect(c.status, JSON.stringify(c.body)).toBe(200);
    const prop = (await call("GET", `/customers/${c.body.id}`, "office")).body.properties[0].id;
    const o = (await call("POST", "/prepay-offers", "office", offerBody({ name: "Texted", via: ["text"], discountKind: "amount", discountValue: 2500 }))).body;
    expect(o.savings).toBe("$25.00");
    // Texting isn't connected yet.
    const before = (await call("POST", `/prepay-offers/${o.id}/preview`, "office", { tagIds: [tag] })).body.rows;
    expect(before).toMatchObject([{ customer: "Eve Elm", totalCents: 12000, prepayCents: 9500, via: [], problem: "No text to send it by" }]);
    // Sent anyway, it waits as not sent.
    expect((await call("POST", `/prepay-offers/${o.id}/send`, "office", { recipients: [{ customerId: c.body.id, propertyId: prop }] })).body.made).toBe(1);
    let v = await sent(o.id);
    expect(v.counts).toMatchObject({ notSent: 1, sent: 0 });
    expect(v.problems).toMatchObject([{ customer: "Eve Elm", error: "No text to send it by" }]);
    // Connected: send again.
    await call("PUT", "/texting/settings", "owner", { apiKey: KEY, fromNumber: "405-555-0199" });
    texts.length = 0;
    expect((await call("POST", `/prepay-offers/${o.id}/resend`, "office")).status).toBe(200);
    v = await sent(o.id);
    expect(v.counts).toMatchObject({ notSent: 0, sent: 1 });
    expect(v.problems).toEqual([]);
    for (let i = 0; i < 50 && !texts.length; i++) await new Promise((r) => setTimeout(r, 50));
    expect(texts).toHaveLength(1);
    // Each application's price, not the package total.
    expect(texts[0].body).toContain("$60.00");
    expect(texts[0].body).not.toContain("$120.00");
    expect(texts[0].body).toContain("save $25.00");
    expect(texts[0].body).toContain("/estimate/");
  });

  it("quotes what each property is on now, as next season's package at the price it pays, and leaves off add-ons it has", async () => {
    // This year's program carries on next year at the prices each pays (not renewed yet); a grub package carries on as is.
    const y = Number(today.slice(0, 4));
    const old = await call("POST", "/packages", "owner", { name: `Eco Lawn ${y}`, rounds: [
      { name: "Spring", serviceTypeId: ID.fert, startDate: `${y}-03-01`, endDate: `${y}-04-15` },
      { name: "Summer", serviceTypeId: ID.fert, startDate: `${y}-06-01`, endDate: `${y}-07-15` },
    ] });
    expect(old.status, JSON.stringify(old.body)).toBe(200);
    const stale = (await call("POST", "/packages", "owner", { name: "Old Program", rounds: [{ name: "Once", serviceTypeId: ID.fert, startDate: `${y}-05-01`, endDate: `${y}-05-30` }] })).body;
    const grubPkg = (await call("POST", "/packages", "owner", { name: `Grub ${y + 1}`, rounds: [{ name: "Grub", serviceTypeId: ID.grub, startDate: plus(today, 150), endDate: plus(today, 180) }] })).body;
    const tpl = await call("POST", "/estimate-templates", "office", { name: "Renewal", title: `${y + 1} renewal`, packageId: ID.pkg, lines: [
      { packageId: grubPkg.id, description: grubPkg.name, optional: true, recommended: true }, { serviceTypeId: ID.grub, description: "Grub control" },
    ] });
    expect(tpl.status, JSON.stringify(tpl.body)).toBe(200);
    const tag = (await call("POST", "/crm/tags", "owner", { name: "Renew test" })).body.id;
    const P: Record<string, string> = {};
    const mk = async (first: string, lawnSqFt: number) => {
      const c = (await call("POST", "/customers", "office", { firstName: first, lastName: "Renew", email: email(`${first}-renew`), tagIds: [tag], property: { street: `${first.length} Renew Rd`, city: "Norman", zip: "73069", lawnSqFt } })).body.id;
      P[first] = (await call("GET", `/customers/${c}`, "office")).body.properties[0].id;
      P[`${first}C`] = c;
    };
    for (const [n, sq] of [["Fay", 10000], ["Gus", 10000], ["Hal", 10000], ["Ivy", 10000], ["Jo", 8000]] as const) await mk(n, sq);
    const enroll = async (prop: string, pkg: any, prices: (number | null)[], renewal = "auto") => {
      const r = await call("POST", "/packages/enrollments", "office", { propertyId: prop, packageId: pkg.id, renewal, rounds: pkg.rounds.map((x: any, i: number) => ({ roundId: x.id, include: prices[i] != null, unitPriceCents: prices[i] ?? undefined })) });
      expect(r.status, JSON.stringify(r.body)).toBe(200);
    };
    await enroll(P.Fay, old.body, [4500, 4700]);
    await enroll(P.Gus, old.body, [4600, null]);
    await enroll(P.Gus, grubPkg, [7000]);
    await enroll(P.Hal, old.body, [4500, 4500], "none");
    await enroll(P.Ivy, stale, [4000]);
    // Jo is on nothing, but grub control comes round every spring as a recurring work order.
    await db.insert(visitSeries).values({
      id: randomUUID(), companyId: (await db.select().from(prepayOffers).where(eq(prepayOffers.id, ID.offer)))[0].companyId, customerId: P.JoC,
      rule: { freq: "yearly", every: 1, weekdaysOnly: false, weekdays: [], by: "day", day: 15, month: 4, end: "never" } as never, offMonths: [], startDate: `${y}-04-15`, generatedThrough: `${y}-04-15`,
      template: { fields: { title: "Grub control", customerId: P.JoC, propertyId: P.Jo }, lines: [{ serviceTypeId: ID.grub, description: "Grub control", quantity: 1, budgetedHours: null, unitPriceCents: 8500, taxRate: 0, lawnArea: "whole", lawnAreaSqFt: null }], assigneeIds: [], formIds: [] } as never,
      label: "Every year on Apr 15",
    });
    const o = (await call("POST", "/prepay-offers", "office", offerBody({ name: "Renewal offer", templateId: tpl.body.id }))).body;
    const rows = (await call("POST", `/prepay-offers/${o.id}/preview`, "office", { tagIds: [tag] })).body.rows;
    const row = (n: string) => rows.find((r: any) => r.propertyId === P[n]);
    // Fay: next year's two rounds at what she pays now ($45, $47); both add-ons offered (not in the total until ticked).
    expect(row("Fay")).toMatchObject({ totalCents: 9200, blocked: false, problem: null, program: [`Eco Lawn ${y}`], leftOff: [] });
    // Gus: the round he skips stays skipped; his grub package carries on, so neither grub add-on is offered.
    expect(row("Gus")).toMatchObject({ totalCents: 4600 + 7000, blocked: false, program: [`Eco Lawn ${y}`, `Grub ${y + 1}`], leftOff: [`Grub ${y + 1}`, "Grub control"] });
    expect(row("Hal")).toMatchObject({ blocked: true, problem: "Set to Do not renew" });
    // Ivy: a package that renews into itself, not renewed yet: quoted all the same (accepting puts next season's on).
    expect(row("Ivy")).toMatchObject({ totalCents: 4000, blocked: false, problem: null, program: ["Old Program"] });
    // Jo: on nothing, so the template's package for her lawn ($40 each); her recurring grub keeps both grub add-ons off.
    expect(row("Jo")).toMatchObject({ totalCents: 8000, blocked: false, program: ["Eco Lawn 2027"], leftOff: [`Grub ${y + 1}`, "Grub control"] });
    const picks = rows.map((r: any) => ({ customerId: r.customerId, propertyId: r.propertyId }));
    expect((await call("POST", `/prepay-offers/${o.id}/send`, "office", { recipients: picks })).body).toMatchObject({ made: 4, skipped: 1 });
    await sent(o.id);
    const fay = await tokenFor(o.id, P.Fay);
    const v = (await call("GET", `/public/estimates/${fay.token}`, null)).body.estimate;
    expect(v.lines.map((l: any) => [l.description, l.unitPriceCents, l.optional, l.packageName])).toEqual([
      ["Spring", 4500, false, `Eco Lawn ${y}`], ["Summer", 4700, false, `Eco Lawn ${y}`], ["Grub", 8500, true, `Grub ${y + 1}`], ["Grub control", 8500, true, null],
    ]);
    // Prepaying with the grub package ticked (any of its rounds takes it whole).
    const start = await call("POST", `/public/estimates/${fay.token}/prepay`, null, { name: "Fay Renew", selectedLineIds: [v.lines[2].id] });
    expect(start.status, JSON.stringify(start.body)).toBe(200);
    expect([...intents.values()].at(-1)!.amount).toBe(Math.round((9200 + 8500) * 0.95));
  });

  it("goes out with the email and text templates it picked (Crewdesk's prepay offer ones to start with)", async () => {
    const list = (await call("GET", "/templates", "office")).body;
    const sysEmail = list.find((t: any) => t.systemKey === "prepay_offer_email"), sysText = list.find((t: any) => t.systemKey === "prepay_offer_text");
    expect(sysEmail).toMatchObject({ channel: "email", name: "Prepay offer (Crewdesk)" });
    expect(sysText).toMatchObject({ channel: "text", name: "Prepay offer text (Crewdesk)" });
    const mine = await call("POST", "/templates", "office", { channel: "email", name: "Our 2027 renewal", subject: "{{CUSTOMER_FIRST_NAME}}, your {{COMPANY_NAME}} renewal (save {{PREPAY_SAVINGS}})", body: "<p>Prices: {{ESTIMATE_PRICES}}</p><p>{{ESTIMATE_LINK}}</p>" });
    expect(mine.status, JSON.stringify(mine.body)).toBe(200);
    // A text template can't be the email.
    expect((await call("POST", "/prepay-offers", "office", offerBody({ name: "Wrong", emailTemplateId: sysText.id }))).body.error).toBe("Pick one of your email templates");
    const c = await call("POST", "/customers", "office", { firstName: "Tia", lastName: "Template", email: email("tia"), phone: "(405) 555-0177", delivery: ["email", "text"], property: { street: "7 Tpl Way", city: "Norman", zip: "73069", lawnSqFt: 10000 } });
    const prop = (await call("GET", `/customers/${c.body.id}`, "office")).body.properties[0].id;
    const o = (await call("POST", "/prepay-offers", "office", offerBody({ name: "Templated", via: ["email", "text"], emailTemplateId: mine.body.id, textTemplateId: sysText.id }))).body;
    expect(o).toMatchObject({ emailTemplateId: mine.body.id, textTemplateId: sysText.id });
    mails.length = 0; texts.length = 0;
    expect((await call("POST", `/prepay-offers/${o.id}/send`, "office", { recipients: [{ customerId: c.body.id, propertyId: prop }] })).body.made).toBe(1);
    await sent(o.id);
    for (let i = 0; i < 50 && !texts.length; i++) await new Promise((r) => setTimeout(r, 30));
    const m = mails.find((x) => x.to === email("tia"))!;
    expect(m.subject).toBe("Tia, your Prepay Co renewal (save 5%)");
    expect(m.html).toContain("per application");
    expect(texts[0].body).toMatch(/^Hi Tia, it's time to renew with Prepay Co: .+ Prepay by .+ and save 5%: .+\/estimate\/[\w-]+\?v=t$/);
  });

  it("leaves off an optional add-on for a part of the lawn the property doesn't have (no back yard), instead of $0.00", async () => {
    // Flea & tick, priced from the back yard at $4 per 1,000 sq ft ($30 at least).
    const flea = await call("POST", "/service-types", "owner", { name: "Flea & tick", pricing: "per_thousand", priceCents: 400, minimumCents: 3000, defaultLawnArea: "back" });
    expect(flea.status, JSON.stringify(flea.body)).toBe(200);
    const tpl = await call("POST", "/estimate-templates", "office", {
      name: "Commercial and home", title: "2027 lawn program", packageId: ID.pkg,
      lines: [{ serviceTypeId: flea.body.id, description: "Flea & tick", quantity: 1, optional: true, selected: true, recommended: false }],
    });
    expect(tpl.status, JSON.stringify(tpl.body)).toBe(200);
    const tag = (await call("POST", "/crm/tags", "owner", { name: "BackYards" })).body.id;
    const mk = async (first: string, property: object) => {
      const c = await call("POST", "/customers", "office", { firstName: first, lastName: "Yard", email: email(first.toLowerCase()), tagIds: [tag], property: { street: `${first.length} Yard St`, city: "Norman", zip: "73069", ...property } });
      expect(c.status, JSON.stringify(c.body)).toBe(200);
      ID[first] = c.body.id;
      ID[`${first}Prop`] = (await call("GET", `/customers/${c.body.id}`, "office")).body.properties[0].id;
    };
    await mk("Lot", { lawnSqFt: 40000 }); // A commercial lot: a total, no back yard.
    await mk("Home", { frontSqFt: 4000, backSqFt: 5000 }); // 9,000 sq ft, 5,000 of it out back.
    await mk("Bare", {}); // Not measured yet.
    const o = await call("POST", "/prepay-offers", "office", offerBody({ name: "Back yards", templateId: tpl.body.id }));
    expect(o.status, JSON.stringify(o.body)).toBe(200);
    const rows = (await call("POST", `/prepay-offers/${o.body.id}/preview`, "office", { tagIds: [tag] })).body.rows;
    const row = (x: string) => rows.find((r: any) => r.customerId === ID[x]);
    // The lot goes without it: two rounds at $200 (40,000 sq ft), nothing for flea & tick, and the preview says why.
    expect(row("Lot")).toMatchObject({ totalCents: 40000, noSize: ["Flea & tick"], problem: null, blocked: false });
    // The home gets it (ticked): two rounds at $45 (9,000 sq ft) and flea & tick at $30 (5,000 sq ft out back, the minimum).
    expect(row("Home")).toMatchObject({ totalCents: 12000, noSize: [], problem: null });
    // A lawn with no size at all still waits to be measured; nothing is left off on a guess.
    expect(row("Bare")).toMatchObject({ noSize: [], blocked: true, problem: "No lawn size to price Spring" });

    const s = await call("POST", `/prepay-offers/${o.body.id}/send`, "office", { recipients: ["Lot", "Home"].map((x) => ({ customerId: ID[x], propertyId: ID[`${x}Prop`] })), filter: { tagIds: [tag] } });
    expect(s.status, JSON.stringify(s.body)).toBe(200);
    await sent(o.body.id);
    const linesOf = async (x: string) => {
      const e = await tokenFor(o.body.id, ID[`${x}Prop`]);
      return (await db.select().from(estimateLines).where(eq(estimateLines.estimateId, e.id))).map((l) => [l.description, l.unitPriceCents]);
    };
    expect((await linesOf("Lot")).some(([d]) => d === "Flea & tick")).toBe(false);
    expect(await linesOf("Home")).toContainEqual(["Flea & tick", 3000]);
  });

  it("an unsent offer can be deleted", async () => {
    const o = await call("POST", "/prepay-offers", "office", offerBody({ name: "Spare" }));
    expect((await call("DELETE", `/prepay-offers/${o.body.id}`, "office")).body).toEqual({ ok: true });
    expect((await call("GET", `/prepay-offers/${o.body.id}`, "office")).status).toBe(404);
  });
});
