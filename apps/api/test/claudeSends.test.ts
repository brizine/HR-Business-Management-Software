/**
 * Claude sending to customers: for people whose Claude access includes sending, on connections made with that
 * allowed. An estimate, an invoice, a text or an email, one customer at a time: the preview shows who it goes to and
 * the words (and, for an invoice, its new number and autopay), nothing goes until it's confirmed, and the code also
 * covers the document as previewed, so an edit in between means a new preview.
 */
import { createHash, randomBytes } from "node:crypto";
import { createServer, type Server } from "node:http";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { FastifyInstance } from "fastify";
import { eq } from "drizzle-orm";
import { buildApp } from "../src/app";
import { db, pool } from "../src/db";
import { customerPaymentMethods, customers, estimates, invoices } from "../src/db/schema";
import { setEmailTransport, type EmailMessage } from "../src/lib/channels";
import { flushNotifications, setPushTransport } from "../src/lib/notify";
import { TEXT_QUEUE, setTextingProvider } from "../src/lib/texting";

let app: FastifyInstance;
const suffix = Date.now();
const email = (n: string) => `${n}-${suffix}@sends.test`;
const T: Record<string, string> = {};
const ID: Record<string, string> = {};
const CALLBACK = "https://claude.ai/api/mcp/auth_callback";
const mails: EmailMessage[] = [];
const texts: { to: string; body: string }[] = [];
const KEY = `sends-key-${suffix}`;
TEXT_QUEUE.gapMs = 0;
setTextingProvider({
  ready: true,
  async check(c) { if (c.key !== KEY) throw new Error("Talkroute didn't accept that API key"); return { accountName: "Test" }; },
  async numbers() { return [{ number: "+14055550199", label: "Office", canSend: true }]; },
  async send(_c, to, body) { texts.push({ to, body }); return { id: `m_${suffix}_${texts.length}` }; },
  async inbound() { return []; },
});

/* ── A pretend Stripe: enough to connect it and charge a saved card ── */
const charges: { amount: number; pm: string }[] = [];
let server: Server;
function fakeStripe() {
  return createServer((req, res) => {
    let raw = "";
    req.on("data", (c) => (raw += c));
    req.on("end", () => {
      const url = new URL(req.url ?? "/", "http://x");
      const form = new URLSearchParams(req.method === "GET" ? url.search : raw);
      const send = (status: number, data: unknown) => { res.writeHead(status, { "Content-Type": "application/json", "request-id": `req_${charges.length}` }); res.end(JSON.stringify(data)); };
      const p = url.pathname;
      if (req.method === "GET" && p === "/v1/account") return send(200, { id: "acct_1", object: "account", business_profile: { name: "Sends (test)" } });
      if (req.method === "GET" && p === "/v1/webhook_endpoints") return send(200, { object: "list", data: [], has_more: false });
      if (req.method === "POST" && p === "/v1/webhook_endpoints") return send(200, { id: "we_1", object: "webhook_endpoint", secret: "whsec_sends" });
      if (req.method === "POST" && p === "/v1/customers") return send(200, { id: `cus_${suffix}`, object: "customer" });
      if (req.method === "POST" && p === "/v1/payment_intents") {
        const pm = form.get("payment_method")!;
        charges.push({ amount: Number(form.get("amount")), pm });
        const id = `pi_${suffix}_${charges.length}`;
        const metadata: Record<string, string> = {};
        for (const [k, v] of form) { const x = k.match(/^metadata\[(.+)\]$/); if (x) metadata[x[1]] = v; }
        return send(200, { id, object: "payment_intent", amount: Number(form.get("amount")), amount_received: Number(form.get("amount")), status: "succeeded", metadata, payment_method: { id: pm, object: "payment_method", type: "card", card: { brand: "visa", last4: "4242", exp_month: 4, exp_year: 2031 } }, latest_charge: { id: `ch_${id}`, object: "charge", balance_transaction: { id: `txn_${id}`, object: "balance_transaction", fee: 100 } } });
      }
      return send(404, { error: { type: "invalid_request_error", message: `No route ${req.method} ${p}` } });
    });
  });
}

async function call(method: string, url: string, who: string | null, payload?: unknown) {
  const res = await app.inject({ method: method as never, url, payload: payload as never, headers: who ? { authorization: `Bearer ${T[who]}` } : {} });
  let body: any = null;
  try { body = res.json(); } catch { body = res.body; }
  return { status: res.statusCode, body };
}
async function connect(who: string) {
  const verifier = randomBytes(32).toString("base64url");
  const challenge = createHash("sha256").update(verifier).digest("base64url");
  const q = { response_type: "code", client_id: ID.client, redirect_uri: CALLBACK, state: "s", code_challenge: challenge, code_challenge_method: "S256" };
  const approved = await call("POST", "/oauth/approve", who, q);
  const code = new URL(approved.body.redirect).searchParams.get("code")!;
  const res = await app.inject({ method: "POST", url: "/oauth/token", payload: new URLSearchParams({ grant_type: "authorization_code", code, code_verifier: verifier, client_id: ID.client, redirect_uri: CALLBACK }).toString(), headers: { "content-type": "application/x-www-form-urlencoded" } });
  return res.json() as { access_token: string; scope: string };
}
let rpc = 1;
async function tool(token: string, name: string, args: Record<string, unknown> = {}) {
  const res = await app.inject({ method: "POST", url: "/mcp", headers: { authorization: `Bearer ${token}`, "content-type": "application/json" }, payload: { jsonrpc: "2.0", id: rpc++, method: "tools/call", params: { name, arguments: args } } });
  const b = res.json();
  const text: string = b.result?.content?.[0]?.text ?? "";
  return { error: b.error, isError: !!b.result?.isError, text, code: /confirm: "([^"]+)"/.exec(text)?.[1] ?? null, data: (() => { try { return JSON.parse(text); } catch { return null; } })() };
}
const listTools = async (token: string) => (await app.inject({ method: "POST", url: "/mcp", headers: { authorization: `Bearer ${token}`, "content-type": "application/json" }, payload: { jsonrpc: "2.0", id: rpc++, method: "tools/list" } })).json().result.tools as { name: string; annotations: { openWorldHint: boolean } }[];
const toolNames = async (token: string) => (await listTools(token)).map((t) => t.name);
/** An estimate drafted by Claude for Amy, at a given price. */
async function draftEstimate(title: string, price: number) {
  const p = await tool(T.ownerAccess, "draft_estimate", { customer_id: ID.amy, property_id: ID.amyProp, services: [{ service: "Fertilizer", price }], title });
  const done = await tool(T.ownerAccess, "draft_estimate", { customer_id: ID.amy, property_id: ID.amyProp, services: [{ service: "Fertilizer", price }], title, confirm: p.code });
  return (await db.select().from(estimates).where(eq(estimates.id, done.data.estimateId)))[0];
}
const until = async (ok: () => boolean) => { for (let i = 0; i < 50 && !ok(); i++) await new Promise((r) => setTimeout(r, 50)); };

beforeAll(async () => {
  server = fakeStripe();
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", () => r()));
  const addr = server.address();
  process.env.STRIPE_API_HOST = "127.0.0.1";
  process.env.STRIPE_API_PORT = String(typeof addr === "object" && addr ? addr.port : 0);
  process.env.STRIPE_API_PROTOCOL = "http";
  setPushTransport({ send: async (m) => m.map(() => ({ status: "ok" as const, id: "x" })) });
  setEmailTransport({ send: async (m) => { mails.push(m); } });
  app = await buildApp({ logger: false });
  const signup = (await app.inject({ method: "POST", url: "/auth/signup", payload: { companyName: "Sends Co", firstName: "Sam", lastName: "Owner", email: email("owner"), password: "password123" } })).json();
  T.owner = signup.token;
  await call("PUT", "/auth/policy", "owner", { twoFactorRequiredFor: "none" });
  await call("PUT", "/company", "owner", { name: "Sends Co", addressLine1: "1 Main", city: "Norman", state: "OK", zip: "73069", email: "office@sends.test", phone: "(405) 555-0100", timezone: "America/Chicago" });
  ID.mia = (await call("POST", "/employees", "owner", { firstName: "Mia", lastName: "Staff", email: email("mia"), password: "password123", role: "manager" })).body.id;
  T.mia = (await app.inject({ method: "POST", url: "/auth/login", payload: { email: email("mia"), password: "password123" } })).json().token;
  ID.amy = (await call("POST", "/customers", "owner", { firstName: "Amy", lastName: "Aster", email: email("amy"), phone: "(405) 555-0101", delivery: ["email", "text"], property: { street: "5 Elm St", city: "Norman", zip: "73069" } })).body.id;
  ID.amyProp = (await call("GET", `/customers/${ID.amy}`, "owner")).body.properties[0].id;
  const bo = await call("POST", "/customers", "owner", { firstName: "Bo", lastName: "Nomail", phone: "(405) 555-0102", delivery: ["paper"], billingStreet: "9 Pine St", billingCity: "Norman", billingState: "OK", billingZip: "73069" });
  expect(bo.status, JSON.stringify(bo.body)).toBe(200);
  ID.bo = bo.body.id;
  await call("POST", "/service-types", "owner", { name: "Fertilizer", pricing: "flat", priceCents: 5000, incomeAccountCode: "4000" });
  await call("PUT", "/texting/settings", "owner", { apiKey: KEY, fromNumber: "405-555-0199" });
  expect((await call("PUT", "/stripe/settings", "owner", { publishableKey: "pk_test_abcdefghij", secretKey: "sk_test_good" })).status).toBe(200);
  ID.client = (await call("POST", "/oauth/register", null, { client_name: "Claude", redirect_uris: [CALLBACK] })).body.client_id;
});

afterAll(async () => {
  setTextingProvider(null);
  setEmailTransport(null);
  for (const k of ["STRIPE_API_HOST", "STRIPE_API_PORT", "STRIPE_API_PROTOCOL"]) delete process.env[k];
  await app.close();
  server.close();
  await flushNotifications();
  await pool.end();
});

describe("Claude sending to customers", () => {
  it("owners may: the Allow page lists it, and the connection carries it", async () => {
    const q = new URLSearchParams({ response_type: "code", client_id: ID.client, redirect_uri: CALLBACK, code_challenge: "x".repeat(43), code_challenge_method: "S256" });
    const allow = (await call("GET", `/oauth/request?${q}`, "owner")).body;
    expect(allow.canSend).toEqual(["Send an estimate", "Send an invoice", "Text a customer", "Email a customer"]);
    expect(allow.canChange).not.toContain("Send an estimate");
    const t = await connect("owner");
    expect(t.scope).toBe("crewdesk crewdesk:write crewdesk:send");
    T.ownerAccess = t.access_token;
    const tools = await listTools(T.ownerAccess);
    expect(tools.filter((x) => x.annotations.openWorldHint).map((x) => x.name)).toEqual(["send_estimate", "send_invoice", "text_customer", "email_customer"]);
    expect((await call("GET", "/oauth/connections", "owner")).body.connections[0]).toMatchObject({ can: "send", reconnect: false });
  });

  it("an estimate: the preview shows the email and the text and sends nothing; the yes sends both", async () => {
    const e = await draftEstimate("Spring program", 50);
    const before = { mails: mails.length, texts: texts.length };
    const p = await tool(T.ownerAccess, "send_estimate", { estimate: String(e.number) });
    expect(p.text).toMatch(/^NOTHING HAS CHANGED YET/);
    expect(p.text).toContain(`Send estimate #${e.number} (Spring program), $50.00, to Amy Aster:`);
    expect(p.text).toContain(`• Email to ${email("amy")}, with the estimate's PDF attached.`);
    expect(p.text).toMatch(/Subject: ".+"/);
    expect(p.text).toMatch(/• Text to \(405\) 555-0101 from your business number:/);
    expect(p.text).toContain("[the estimate's link]");
    expect({ mails: mails.length, texts: texts.length }).toEqual(before);
    expect((await db.select().from(estimates).where(eq(estimates.id, e.id)))[0].status).toBe("draft");
    const done = await tool(T.ownerAccess, "send_estimate", { estimate: String(e.number), confirm: p.code });
    expect(done.data.done).toBe(`Sent estimate #${e.number} to Amy Aster by email to ${email("amy")} and by text to (405) 555-0101`);
    expect(mails.slice(before.mails).map((m) => m.to)).toEqual([email("amy")]);
    expect(texts.slice(before.texts)).toEqual([expect.objectContaining({ to: "+14055550101", body: expect.stringContaining("/estimate/") })]);
    expect((await db.select().from(estimates).where(eq(estimates.id, e.id)))[0].status).toBe("sent");
    // Email only, by asking for it.
    const e2 = await draftEstimate("Email only", 60);
    const p2 = await tool(T.ownerAccess, "send_estimate", { estimate: e2.id, via: "email", message: "Here's the price we talked about." });
    expect(p2.text).not.toMatch(/Text to/);
    expect(p2.text).toContain("Here's the price we talked about.");
  });

  it("an edit after the preview means a new preview; a made-up or reused code sends nothing", async () => {
    const e = await draftEstimate("Edited after", 70);
    const before = mails.length;
    const p = await tool(T.ownerAccess, "send_estimate", { estimate: e.id, via: "email" });
    await db.update(estimates).set({ totalCents: 9900, updatedAt: new Date(Date.now() + 1000) }).where(eq(estimates.id, e.id));
    const stale = await tool(T.ownerAccess, "send_estimate", { estimate: e.id, via: "email", confirm: p.code });
    expect(stale.isError).toBe(true);
    expect(stale.text).toMatch(/changed since the preview/);
    expect((await tool(T.ownerAccess, "send_estimate", { estimate: e.id, via: "email", confirm: "ok-made-up" })).isError).toBe(true);
    expect(mails.length).toBe(before);
    expect((await db.select().from(estimates).where(eq(estimates.id, e.id)))[0].status).toBe("draft");
    // Accepted or declined ones aren't sent again.
    await db.update(estimates).set({ status: "accepted" }).where(eq(estimates.id, e.id));
    expect((await tool(T.ownerAccess, "send_estimate", { estimate: e.id })).text).toMatch(/already accepted/);
  });

  it("an invoice: the preview says it gets its number, the email, and that autopay charges the card; the yes does all three", async () => {
    await db.insert(customerPaymentMethods).values({ companyId: (await db.select().from(customers).where(eq(customers.id, ID.amy)))[0].companyId, customerId: ID.amy, stripePaymentMethodId: `pm_visa_${suffix}`, type: "card", brand: "visa", last4: "4242", expMonth: 4, expYear: 2031, isDefault: true, addedBy: "office" });
    await db.update(customers).set({ stripeCustomerId: `cus_${suffix}` }).where(eq(customers.id, ID.amy));
    ID.inv = (await call("POST", "/invoices", "owner", { customerId: ID.amy, propertyId: ID.amyProp, lines: [{ description: "Fertilizer", quantity: 1, unitPriceCents: 5000 }] })).body.id;
    const before = { mails: mails.length, charges: charges.length, texts: texts.length };
    const p = await tool(T.ownerAccess, "send_invoice", { invoice: ID.inv, via: "email" });
    expect(p.text).toContain("Send the draft invoice ($50.00) to Amy Aster:");
    expect(p.text).toContain("• It's a draft: it gets its invoice number now.");
    expect(p.text).toContain(`• Email to ${email("amy")}, with the invoice's PDF attached.`);
    expect(p.text).toContain("• Then autopay charges what's still owed (up to $50.00) to Visa ·· 4242, as it does when the invoice is sent from Crewdesk.");
    // Amy gets invoices by text too: Crewdesk's own invoice text (no invoice text is picked in Templates here).
    expect(p.text).toMatch(/• And a text to \(405\) 555-0101 \(they get invoices by text\):\n {4}"Hi Amy, your invoice \[its new number\] from .+ for \$50\.00 is ready: /);
    expect({ mails: mails.length, charges: charges.length, texts: texts.length }).toEqual(before);
    expect((await db.select().from(invoices).where(eq(invoices.id, ID.inv)))[0]).toMatchObject({ status: "draft", number: null });
    const done = await tool(T.ownerAccess, "send_invoice", { invoice: ID.inv, via: "email", confirm: p.code });
    const inv = (await db.select().from(invoices).where(eq(invoices.id, ID.inv)))[0];
    expect(done.data.done).toBe(`Sent invoice #${inv.number} to Amy Aster, texted to (405) 555-0101 and emailed to ${email("amy")}; autopay charged the card or account on file`);
    expect(mails.slice(before.mails).map((m) => m.to)).toContain(email("amy"));
    // The invoice text, then (after autopay) the payment receipt text.
    expect(texts.slice(before.texts).map((t) => t.body)).toEqual([expect.stringContaining(`your invoice ${inv.number} from`), expect.stringContaining("We received your payment of $50.00")]);
    expect(charges.slice(before.charges)).toEqual([{ amount: 5000, pm: `pm_visa_${suffix}` }]);
    expect(done.data.autopay).toMatchObject({ ok: true, amountCents: 5000 });
    expect(inv).toMatchObject({ status: "paid", paidCents: 5000 });
    // Paper: the print queue, no email; and no autopay line for a customer with nothing on file.
    const paper = (await call("POST", "/invoices", "owner", { customerId: ID.bo, lines: [{ description: "Weed control", quantity: 1, unitPriceCents: 4000 }] })).body.id;
    const pp = await tool(T.ownerAccess, "send_invoice", { invoice: paper });
    expect(pp.text).toContain("• It goes on the print queue to be mailed (Invoices → To mail).");
    expect(pp.text).not.toMatch(/Email to|autopay/);
    const n = mails.length;
    await tool(T.ownerAccess, "send_invoice", { invoice: paper, confirm: pp.code });
    expect(mails.length).toBe(n);
    expect((await db.select().from(invoices).where(eq(invoices.id, paper)))[0]).toMatchObject({ needsMailing: true, status: "sent" });
    // By email when there's no email on file: said before anything is asked.
    expect((await tool(T.ownerAccess, "send_invoice", { invoice: paper, via: "email" })).text).toMatch(/Bo Nomail has no email address on file/);
  });

  it("a text and an email, in the person's own words, to the number and address on file", async () => {
    const t = await tool(T.ownerAccess, "text_customer", { customer_id: ID.amy, message: "Running 20 minutes late, see you soon!" });
    expect(t.text).toContain('Text Amy Aster at (405) 555-0101 from your business number:\n    "Running 20 minutes late, see you soon!"');
    const before = texts.length;
    await tool(T.ownerAccess, "text_customer", { customer_id: ID.amy, message: "Running 20 minutes late, see you soon!", confirm: t.code });
    expect(texts.slice(before)).toEqual([{ to: "+14055550101", body: "Running 20 minutes late, see you soon!" }]);
    expect((await call("GET", `/texting/customers/${ID.amy}`, "owner")).body.texts.map((x: any) => x.body)).toContain("Running 20 minutes late, see you soon!");

    const m = await tool(T.ownerAccess, "email_customer", { customer_id: ID.amy, subject: "Your spring visit", message: "Hi Amy,\n\nWe'll be out Tuesday morning.\n\nThanks!" });
    expect(m.text).toContain(`Email Amy Aster at ${email("amy")}.`);
    expect(m.text).toContain('Subject: "Your spring visit"');
    expect(m.text).toContain("We'll be out Tuesday morning.");
    const n = mails.length;
    const done = await tool(T.ownerAccess, "email_customer", { customer_id: ID.amy, subject: "Your spring visit", message: "Hi Amy,\n\nWe'll be out Tuesday morning.\n\nThanks!", confirm: m.code });
    expect(done.data.done).toBe(`Emailed Amy Aster at ${email("amy")}`);
    await until(() => mails.length > n);
    expect(mails.slice(n)).toEqual([expect.objectContaining({ to: email("amy"), subject: "Your spring visit" })]);

    // Nobody to send to: said in the preview.
    expect((await tool(T.ownerAccess, "email_customer", { customer_id: ID.bo, subject: "Hi", message: "Hello" })).text).toMatch(/Bo Nomail won't get it: No email address/);
    await db.update(customers).set({ textOptOutAt: new Date() }).where(eq(customers.id, ID.bo));
    expect((await tool(T.ownerAccess, "text_customer", { customer_id: ID.bo, message: "Hello" })).text).toMatch(/replied STOP/);

    const log = (await call("GET", "/oauth/activity", "owner")).body.map((a: any) => a.summary);
    expect(log).toEqual(expect.arrayContaining([expect.stringMatching(/^Previewed: Send estimate #\d+/), expect.stringMatching(/^Done: Sent estimate #\d+/), expect.stringMatching(/^Done: Texted Amy Aster/), expect.stringMatching(/^Done: Emailed Amy Aster/)]));
  });

  it("follows the Claude level: changes without sending, then sending after reconnecting", async () => {
    await call("PUT", `/permissions/${ID.mia}`, "owner", { areas: {}, claude: true, claudeChanges: true });
    let t = await connect("mia");
    expect(t.scope).toBe("crewdesk crewdesk:write");
    expect(await toolNames(t.access_token)).toContain("add_customer");
    expect(await toolNames(t.access_token)).not.toContain("send_invoice");
    expect((await tool(t.access_token, "text_customer", { customer_id: ID.amy, message: "Hi" })).error.message).toMatch(/make changes but not send/);
    await call("PUT", `/permissions/${ID.mia}`, "owner", { areas: {}, claude: true, claudeChanges: true, claudeSends: true });
    expect((await call("GET", "/permissions", "owner")).body.people.find((p: any) => p.id === ID.mia)).toMatchObject({ claude: true, claudeChanges: true, claudeSends: true });
    expect((await call("GET", "/auth/me", "mia")).body.access).toMatchObject({ claudeChanges: true, claudeSends: true });
    // The connection was made before sending was allowed: reconnect first.
    expect((await tool(t.access_token, "text_customer", { customer_id: ID.amy, message: "Hi" })).error.message).toMatch(/connect again to let Claude send/);
    expect((await call("GET", "/oauth/connections", "owner")).body.connections.find((c: any) => c.person === "Mia Staff")).toMatchObject({ can: "change", reconnect: true });
    t = await connect("mia");
    expect(t.scope).toBe("crewdesk crewdesk:write crewdesk:send");
    expect(await toolNames(t.access_token)).toEqual(expect.arrayContaining(["send_estimate", "send_invoice", "text_customer", "email_customer"]));
    // Sending taken away: it stops at once; changes go on.
    await call("PUT", `/permissions/${ID.mia}`, "owner", { areas: {}, claude: true, claudeChanges: true, claudeSends: false });
    expect(await toolNames(t.access_token)).not.toContain("send_invoice");
    expect(await toolNames(t.access_token)).toContain("add_customer");
    expect((await call("GET", "/oauth/connections", "owner")).body.connections.find((c: any) => c.person === "Mia Staff")).toMatchObject({ can: "change", reconnect: false });
    // Sending can't be given without changes.
    await call("PUT", `/permissions/${ID.mia}`, "owner", { areas: {}, claude: true, claudeChanges: false, claudeSends: true });
    expect((await call("GET", "/auth/me", "mia")).body.access).toMatchObject({ claudeChanges: false, claudeSends: false });
  });
});
