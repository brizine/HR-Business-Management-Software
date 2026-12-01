/**
 * Claude making changes (step 3): for people whose Claude access includes changes, on connections made
 * with that allowed. Every change previews first (nothing happens) and is done only when called again with
 * the preview's code and the same details. Prices come from the price list for the property's lawn, as the
 * work order form does. Everything is logged.
 */
import { createHash, randomBytes } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { FastifyInstance } from "fastify";
import { eq } from "drizzle-orm";
import { buildApp } from "../src/app";
import { db, pool } from "../src/db";
import { crmTags, properties } from "../src/db/schema";
import { codeMatches, confirmCode } from "../src/lib/claudeChanges";
import { flushNotifications, setPushTransport } from "../src/lib/notify";

let app: FastifyInstance;
const suffix = Date.now();
const email = (n: string) => `${n}-${suffix}@changes.test`;
const T: Record<string, string> = {};
const ID: Record<string, string> = {};
const CALLBACK = "https://claude.ai/api/mcp/auth_callback";
let companyId = "";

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
/** Preview, then confirm with the preview's code. */
async function doIt(token: string, name: string, args: Record<string, unknown>) {
  const p = await tool(token, name, args);
  expect(p.text).toMatch(/^NOTHING HAS CHANGED YET/);
  return { preview: p.text, done: await tool(token, name, { ...args, confirm: p.code }) };
}
const toolNames = async (token: string) => (await app.inject({ method: "POST", url: "/mcp", headers: { authorization: `Bearer ${token}`, "content-type": "application/json" }, payload: { jsonrpc: "2.0", id: rpc++, method: "tools/list" } })).json().result.tools.map((t: any) => t.name) as string[];

beforeAll(async () => {
  setPushTransport({ send: async (m) => m.map(() => ({ status: "ok" as const, id: "x" })) });
  app = await buildApp({ logger: false });
  const signup = (await app.inject({ method: "POST", url: "/auth/signup", payload: { companyName: "Changes Co", firstName: "Cal", lastName: "Owner", email: email("owner"), password: "password123" } })).json();
  T.owner = signup.token; companyId = signup.company.id;
  await call("PUT", "/auth/policy", "owner", { twoFactorRequiredFor: "none" });
  ID.mia = (await call("POST", "/employees", "owner", { firstName: "Mia", lastName: "Staff", email: email("mia"), password: "password123", role: "manager" })).body.id;
  T.mia = (await app.inject({ method: "POST", url: "/auth/login", payload: { email: email("mia"), password: "password123" } })).json().token;
  ID.tess = (await call("POST", "/employees", "owner", { firstName: "Tess", lastName: "Tech", email: email("tess"), password: "password123", role: "employee" })).body.id;
  await db.insert(crmTags).values(["Prepay", "HOA"].map((name) => ({ companyId, name })));
  ID.fert = (await call("POST", "/service-types", "owner", { name: "Fertilizer", pricing: "per_thousand", priceCents: 500, minimumCents: 3000, incomeAccountCode: "4000" })).body.id;
  ID.client = (await call("POST", "/oauth/register", null, { client_name: "Claude", redirect_uris: [CALLBACK] })).body.client_id;
});

afterAll(async () => { await app.close(); await flushNotifications(); await pool.end(); });

describe("Claude making changes", () => {
  it("owners may: the Allow page says so, and the connection carries it", async () => {
    const q = new URLSearchParams({ response_type: "code", client_id: ID.client, redirect_uri: CALLBACK, code_challenge: "x".repeat(43), code_challenge_method: "S256" });
    const allow = await call("GET", `/oauth/request?${q}`, "owner");
    expect(allow.body.canChange).toEqual(expect.arrayContaining(["Add a customer", "Create a work order", "Draft an estimate"]));
    const t = await connect("owner");
    expect(t.scope).toBe("crewdesk crewdesk:write crewdesk:send");
    T.ownerAccess = t.access_token;
    expect(await toolNames(T.ownerAccess)).toEqual(expect.arrayContaining(["search_customers", "add_customer", "add_property", "tag_customer", "add_note", "create_work_order", "schedule_work_order", "add_tech_note", "draft_estimate", "draft_invoices"]));
  });

  it("previews first (nothing changes); does it only with the code and the same details", async () => {
    const args = { first_name: "Lee", last_name: "Newcomer", email: "lee@example.com", tags: ["Prepay"], street: "5 Elm St", city: "Norman", state: "OK", zip: "73069" };
    const p = await tool(T.ownerAccess, "add_customer", args);
    expect(p.text).toMatch(/Add a new customer: Lee Newcomer, residential\./);
    expect(p.text).toMatch(/Property: 5 Elm St, Norman, OK 73069/);
    expect(p.code).toMatch(/^ok-/);
    expect((await call("GET", "/customers?q=newcomer", "owner")).body.total).toBe(0);
    // Changed details, or a made-up code: nothing happens.
    expect((await tool(T.ownerAccess, "add_customer", { ...args, email: "other@example.com", confirm: p.code })).text).toMatch(/doesn't match/);
    expect((await tool(T.ownerAccess, "add_customer", { ...args, confirm: "ok-made-up" })).isError).toBe(true);
    expect((await call("GET", "/customers?q=newcomer", "owner")).body.total).toBe(0);
    const done = await tool(T.ownerAccess, "add_customer", { ...args, confirm: p.code });
    expect(done.data).toMatchObject({ done: expect.stringMatching(/^Added Lee Newcomer/), name: "Lee Newcomer" });
    ID.lee = done.data.customerId;
    const lee = (await call("GET", `/customers/${ID.lee}`, "owner")).body;
    expect(lee.properties).toHaveLength(1);
    ID.leeProp = lee.properties[0].id;
    const log = (await call("GET", "/oauth/activity", "owner")).body.filter((a: any) => a.tool === "add_customer").map((a: any) => a.summary);
    expect(log).toEqual(expect.arrayContaining([expect.stringMatching(/^Previewed: Add a new customer/), expect.stringMatching(/^Done: Added Lee Newcomer/), "Confirmation code didn't match"]));
  });

  it("a code fits only that connection and those details, for 10 to 20 minutes", () => {
    const now = Date.parse("2026-12-01T15:00:00Z");
    const code = confirmCode("conn-1", "add_note", { note: "hi" }, now);
    expect(codeMatches(code, "conn-1", "add_note", { note: "hi" }, now + 9 * 60_000)).toBe(true);
    expect(codeMatches(code, "conn-1", "add_note", { note: "hi" }, now + 25 * 60_000)).toBe(false);
    expect(codeMatches(code, "conn-2", "add_note", { note: "hi" }, now)).toBe(false);
    expect(codeMatches(code, "conn-1", "add_note", { note: "hello" }, now)).toBe(false);
    expect(codeMatches(code, "conn-1", "tag_customer", { note: "hi" }, now)).toBe(false);
  });

  it("tags, notes and properties", async () => {
    const tag = await doIt(T.ownerAccess, "tag_customer", { customer_id: ID.lee, add: ["HOA"], remove: ["Prepay"] });
    expect(tag.preview).toMatch(/Lee Newcomer: add HOA; remove Prepay\./);
    const tags = (await call("GET", `/customers/${ID.lee}`, "owner")).body.tagIds;
    expect(tags).toHaveLength(1);
    const note = await doIt(T.ownerAccess, "add_note", { customer_id: ID.lee, note: "Prefers texts after 5pm" });
    expect(note.done.data.done).toMatch(/Note added/);
    expect((await call("GET", `/customers/${ID.lee}`, "owner")).body.notes).toMatch(/\(Cal Owner via Claude\): Prefers texts after 5pm$/);
    const prop = await doIt(T.ownerAccess, "add_property", { customer_id: ID.lee, street: "7 Oak St", city: "Norman", zip: "73069", lawn_sq_ft: 12000, gate_code: "2468" });
    expect(prop.preview).toMatch(/Add the property 7 Oak St, Norman, 73069 for Lee Newcomer \(bill-to\)\.\nLawn: 12,000 sq ft\nGate code: 2468/);
    ID.oak = prop.done.data.propertyId;
    expect((await tool(T.ownerAccess, "tag_customer", { customer_id: ID.lee, add: ["Nope"] })).text).toMatch(/No tag named "Nope"/);
  });

  it("work orders priced from the price list for the lawn, scheduled, with a tech note", async () => {
    // Two properties now: it asks which.
    expect((await tool(T.ownerAccess, "create_work_order", { customer_id: ID.lee, services: [{ service: "Fertilizer" }] })).text).toMatch(/has 2 properties; say which/);
    // No lawn size on Elm St: the per-1,000 price can't be worked out without one.
    expect((await tool(T.ownerAccess, "create_work_order", { customer_id: ID.lee, property_id: ID.leeProp, services: [{ service: "Fertilizer" }] })).text).toMatch(/priced by lawn size .* no lawn size/);
    await db.update(properties).set({ lawnSqFt: 8000 }).where(eq(properties.id, ID.leeProp));
    const wo = await doIt(T.ownerAccess, "create_work_order", { customer_id: ID.lee, property_id: ID.leeProp, services: [{ service: "Fertilizer" }] });
    // $5 per 1,000 sq ft × 8,000 = $40.
    expect(wo.preview).toMatch(/• Fertilizer: \$40\.00 \(price list\)/);
    expect(wo.preview).toMatch(/On the waiting list/);
    ID.wo = wo.done.data.workOrderId;
    let v = (await call("GET", `/visits/${ID.wo}`, "owner")).body;
    expect(v).toMatchObject({ date: null, totalCents: 4000 });
    expect(v.lines[0]).toMatchObject({ serviceTypeId: ID.fert, unitPriceCents: 4000 });
    const sched = await doIt(T.ownerAccess, "schedule_work_order", { work_order: `WO-${wo.done.data.number.slice(3)}`, date: "2026-12-15", techs: ["Tess Tech"] });
    expect(sched.preview).toMatch(/schedule for Tuesday, December 15, 2026 \(off the waiting list\); done by Tess Tech/);
    v = (await call("GET", `/visits/${ID.wo}`, "owner")).body;
    expect(v.date).toBe("2026-12-15");
    expect(v.assignees.map((a: any) => a.id ?? a.employeeId)).toContain(ID.tess);
    await doIt(T.ownerAccess, "schedule_work_order", { work_order: ID.wo, date: "2026-12-16" });
    expect((await call("GET", `/visits/${ID.wo}`, "owner")).body.date).toBe("2026-12-16");
    await doIt(T.ownerAccess, "add_tech_note", { work_order: ID.wo, note: "Dog in the back yard" });
    expect((await call("GET", `/visits/${ID.wo}/tech-notes`, "owner")).body.notes.map((n: any) => n.body)).toContain("Dog in the back yard");
    // A price given instead of the list, and a date.
    const priced = await doIt(T.ownerAccess, "create_work_order", { customer_id: ID.lee, property_id: ID.oak, services: [{ service: "Fertilizer", price: 55 }], date: "2026-12-20", title: "Oak St fertilizer" });
    expect(priced.preview).toMatch(/\$55\.00 \(price given\)/);
    expect((await call("GET", `/visits/${priced.done.data.workOrderId}`, "owner")).body).toMatchObject({ date: "2026-12-20", title: "Oak St fertilizer", totalCents: 5500 });
  });

  it("draft estimates and invoices (not sent)", async () => {
    const est = await doIt(T.ownerAccess, "draft_estimate", { customer_id: ID.lee, property_id: ID.leeProp, services: [{ service: "Fertilizer", visits: 6 }], title: "2027 program" });
    expect(est.preview).toMatch(/Draft estimate "2027 program" .* \(not sent\):\n• Fertilizer: \$40\.00 × 6 visits \(price list\)\nTotal \$240\.00\./s);
    const e = (await call("GET", `/estimates/${est.done.data.estimateId}`, "owner")).body;
    expect(e).toMatchObject({ status: "draft", title: "2027 program" });
    // Only finished work.
    expect((await tool(T.ownerAccess, "draft_invoices", { work_orders: [ID.wo] })).text).toMatch(/Only completed work can be invoiced/);
    await call("POST", `/visits/${ID.wo}/complete`, "owner", {});
    const inv = await doIt(T.ownerAccess, "draft_invoices", { work_orders: [ID.wo] });
    expect(inv.done.data.invoices).toHaveLength(1);
    expect((await call("GET", "/invoices?status=draft", "owner")).body.rows.map((r: any) => r.customerName)).toContain("Lee Newcomer");
    expect((await tool(T.ownerAccess, "draft_invoices", { work_orders: [ID.wo] })).text).toMatch(/Already invoiced/);
  });

  it("follows the Claude level: look only, then changes after reconnecting", async () => {
    await call("PUT", `/permissions/${ID.mia}`, "owner", { areas: {}, claude: true });
    let t = await connect("mia");
    expect(t.scope).toBe("crewdesk");
    expect(await toolNames(t.access_token)).not.toContain("add_customer");
    expect((await tool(t.access_token, "add_customer", { first_name: "X", email: "x@example.com" })).error.message).toMatch(/look things up but not make changes/);
    await call("PUT", `/permissions/${ID.mia}`, "owner", { areas: {}, claude: true, claudeChanges: true });
    expect((await call("GET", "/permissions", "owner")).body.people.find((p: any) => p.id === ID.mia)).toMatchObject({ claude: true, claudeChanges: true });
    expect((await call("GET", "/auth/me", "mia")).body.access.claudeChanges).toBe(true);
    // The old connection was allowed to look only: reconnect first.
    expect((await tool(t.access_token, "add_customer", { first_name: "X", email: "x@example.com" })).error.message).toMatch(/connect again/);
    expect((await call("GET", "/oauth/connections", "owner")).body.connections.find((c: any) => c.person === "Mia Staff")).toMatchObject({ can: "lookup", reconnect: true });
    t = await connect("mia");
    expect(t.scope).toBe("crewdesk crewdesk:write");
    expect(await toolNames(t.access_token)).toContain("add_customer");
    // Turned back to look-only: changes stop at once, the connection stays for looking up.
    await call("PUT", `/permissions/${ID.mia}`, "owner", { areas: {}, claude: true, claudeChanges: false });
    expect(await toolNames(t.access_token)).not.toContain("add_customer");
    expect(await toolNames(t.access_token)).toContain("search_customers");
  });
});
