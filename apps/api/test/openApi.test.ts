/**
 * The open API: keys made in Settings → Integrations → API (shown once, hashed, scoped, revocable, expiring), each acting
 * as the admin who made it; the v1 endpoints (reads, adding customers, tagging); the log of changes; the
 * OpenAPI document; and webhooks out (events found, queued once, signed, retried, private networks refused).
 */
import { createHmac } from "node:crypto";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { FastifyInstance } from "fastify";
import { eq } from "drizzle-orm";
import { buildApp } from "../src/app";
import { db, pool } from "../src/db";
import { apiKeys, crmTags, employees, webhookDeliveries } from "../src/db/schema";
import { flushNotifications, setPushTransport } from "../src/lib/notify";
import { runWebhooks } from "../src/lib/webhooks";

process.env.WEBHOOK_ALLOW_PRIVATE = "true";
process.env.WEBHOOK_ALLOW_HTTP = "true";

let app: FastifyInstance;
let hooks: Server;
let hookUrl = "";
const got: { path: string; headers: Record<string, string>; body: string }[] = [];
const suffix = Date.now();
const email = (n: string) => `${n}-${suffix}@api.test`;
const T: Record<string, string> = {};
const K: Record<string, string> = {};
const ID: Record<string, string> = {};

async function call(method: string, url: string, who: string | null, payload?: unknown) {
  const res = await app.inject({ method: method as never, url, payload: payload as never, headers: who ? { authorization: `Bearer ${T[who] ?? who}` } : {} });
  let body: any = null;
  try { body = res.json(); } catch { body = res.body; }
  return { status: res.statusCode, body, headers: res.headers };
}
const api = (method: string, path: string, key: string, payload?: unknown) => call(method, `/v1${path}`, key, payload);
const later = (minutes: number) => new Date(Date.now() + minutes * 60_000);

beforeAll(async () => {
  setPushTransport({ send: async (m) => m.map(() => ({ status: "ok" as const, id: "x" })) });
  hooks = createServer((req, res) => {
    let body = "";
    req.on("data", (c) => (body += c));
    req.on("end", () => {
      got.push({ path: req.url ?? "", headers: req.headers as Record<string, string>, body });
      res.statusCode = req.url?.startsWith("/broken") ? 500 : 200;
      res.end("ok");
    });
  });
  await new Promise<void>((done) => hooks.listen(0, "127.0.0.1", done));
  hookUrl = `http://127.0.0.1:${(hooks.address() as AddressInfo).port}`;
  app = await buildApp({ logger: false });
  const signup = (await app.inject({ method: "POST", url: "/auth/signup", payload: { companyName: "API Co", firstName: "Ann", lastName: "Owner", email: email("owner"), password: "password123" } })).json();
  T.owner = signup.token;
  await call("PUT", "/auth/policy", "owner", { twoFactorRequiredFor: "none" });
  await db.insert(crmTags).values(["HOA", "Commercial", "Prepay"].map((name) => ({ companyId: signup.company.id, name })));
  for (const [who, first, role] of [["ada", "Ada", "admin"], ["max", "Max", "manager"]] as const) {
    ID[who] = (await call("POST", "/employees", "owner", { firstName: first, lastName: "Staff", email: email(who), password: "password123", role })).body.id;
    T[who] = (await app.inject({ method: "POST", url: "/auth/login", payload: { email: email(who), password: "password123" } })).json().token;
  }
});

afterAll(async () => { await app.close(); hooks.close(); await flushNotifications(); await pool.end(); });

describe("API keys", () => {
  it("admins make keys (shown once, kept as a hash); others can't", async () => {
    expect((await call("POST", "/developer/keys", "max", { name: "Nope", scopes: ["customers:read"] })).status).toBe(403);
    const made = await call("POST", "/developer/keys", "ada", { name: "Zapier", scopes: ["customers:read", "customers:write", "webhooks:manage"] });
    expect(made.status).toBe(200);
    expect(made.body.key).toMatch(/^cdk_[A-Za-z0-9_-]{40}$/);
    K.zap = made.body.key; ID.zapKey = made.body.id;
    const list = await call("GET", "/developer/keys", "owner");
    expect(list.body[0]).toMatchObject({ name: "Zapier", prefix: K.zap.slice(0, 12), scopes: ["customers:read", "customers:write", "webhooks:manage"], actsAs: "Ada Staff", live: true });
    expect(JSON.stringify(list.body)).not.toContain(K.zap);
    expect((await call("POST", "/developer/keys", "ada", { name: "", scopes: [] })).status).toBe(400);
  });

  it("a key answers as its person, within its scopes", async () => {
    const me = await api("GET", "/me", K.zap);
    expect(me.body).toMatchObject({ company: { name: "API Co" }, key: { name: "Zapier" }, actingAs: { name: "Ada Staff", role: "admin" } });
    expect((await api("GET", "/me", "cdk_" + "x".repeat(40))).status).toBe(401);
    const none = await call("GET", "/v1/me", null);
    expect(none.status).toBe(401);
    expect(none.headers["www-authenticate"]).toMatch(/Bearer/);
    const noScope = await api("GET", "/invoices", K.zap);
    expect(noScope.status).toBe(403);
    expect(noScope.body.error).toMatch(/billing:read/);
    // A session token isn't an API key.
    expect((await api("GET", "/me", T.owner)).status).toBe(401);
  });

  it("adds a customer with a property and tags, and tags and untags them", async () => {
    const made = await api("POST", "/customers", K.zap, { firstName: "Lee", lastName: "Newcomer", email: "lee@example.com", source: "Website", tags: ["HOA"], property: { street: "5 Elm St", city: "Norman", state: "OK", zip: "73069" } });
    expect(made.status).toBe(201);
    expect(made.body).toMatchObject({ name: "Lee Newcomer", email: "lee@example.com", source: "Website", tags: ["HOA"], status: "active" });
    expect(made.body.properties[0]).toMatchObject({ address: "5 Elm St, Norman, OK 73069" });
    ID.lee = made.body.id;
    expect((await api("POST", `/customers/${ID.lee}/tags`, K.zap, { tag: "Commercial" })).body.tags.sort()).toEqual(["Commercial", "HOA"]);
    expect((await api("DELETE", `/customers/${ID.lee}/tags/HOA`, K.zap)).body.tags).toEqual(["Commercial"]);
    expect((await api("POST", `/customers/${ID.lee}/tags`, K.zap, { tag: "No such tag" })).body.error).toMatch(/GET \/tags/);
    expect((await api("POST", "/customers", K.zap, { firstName: "No", lastName: "Contact" })).status).toBe(400);
    const bad = await api("POST", "/customers", K.zap, { kind: "castle" });
    expect(bad.status).toBe(400);
    expect(bad.body.issues[0].path).toBe("kind");
    const list = await api("GET", "/customers?q=newcomer", K.zap);
    expect(list.body.data.map((c: any) => c.id)).toEqual([ID.lee]);
    expect(list.body.data[0].tags).toEqual(["Commercial"]);
    expect((await api("GET", "/customers?tag=Commercial", K.zap)).body.data.map((c: any) => c.id)).toEqual([ID.lee]);
    const one = await api("GET", `/customers/${ID.lee}`, K.zap);
    expect(one.body).toMatchObject({ id: ID.lee, account: { pastDueCents: 0 } });
    const props = await api("GET", "/properties?q=Elm", K.zap);
    expect(props.body.data[0]).toMatchObject({ address: "5 Elm St, Norman, OK 73069", billTo: { id: ID.lee } });
    expect((await api("GET", `/properties/${props.body.data[0].id}`, K.zap)).body.people[0]).toMatchObject({ customerId: ID.lee });
    expect((await api("GET", "/tags", K.zap)).body.data.map((t: any) => t.name)).toEqual(expect.arrayContaining(["HOA", "Commercial"]));
    // Each change is logged with the key. The entry is written once the answer has gone out, so give it a moment.
    const want = ["POST /v1/customers", "POST /v1/customers/<id>/tags", "DELETE /v1/customers/<id>/tags/HOA"];
    let log = await call("GET", "/developer/activity", "owner");
    const lines = () => log.body.map((a: any) => `${a.method} ${a.path.replace(/[0-9a-f-]{36}/, "<id>")}`);
    for (let i = 0; i < 50 && !want.every((w) => lines().includes(w)); i++) {
      await new Promise((r) => setTimeout(r, 100));
      log = await call("GET", "/developer/activity", "owner");
    }
    expect(lines()).toEqual(expect.arrayContaining(want));
    expect(log.body[0].key).toBe("Zapier");
  });

  it("reads billing, work orders and the KPI Cockpit with those scopes", async () => {
    const made = await call("POST", "/developer/keys", "owner", { name: "Books", scopes: ["billing:read", "work_orders:read", "reports:read"], expiresInDays: 30 });
    K.books = made.body.key;
    expect((await api("GET", "/invoices?status=open", K.books)).body).toMatchObject({ data: [], total: 0 });
    expect((await api("GET", "/payments", K.books)).body).toHaveProperty("total");
    expect((await api("GET", "/estimates", K.books)).body).toHaveProperty("data");
    expect((await api("GET", "/work-orders", K.books)).body).toMatchObject({ data: [], hasMore: false });
    expect((await api("GET", "/kpis", K.books)).body.months).toHaveLength(12);
    expect((await api("GET", "/kpis?tag=Nope", K.books)).status).toBe(400);
    expect((await api("GET", "/customers", K.books)).status).toBe(403);
    expect((await call("GET", "/developer/keys", "owner")).body.find((k: any) => k.name === "Books").expiresAt).toBeTruthy();
  });

  it("stops working when revoked, expired, or its person is no longer an admin", async () => {
    await db.update(apiKeys).set({ expiresAt: new Date(Date.now() - 1000) }).where(eq(apiKeys.prefix, K.books.slice(0, 12)));
    expect((await api("GET", "/invoices", K.books)).status).toBe(401);
    await db.update(employees).set({ role: "manager" }).where(eq(employees.id, ID.ada));
    expect((await api("GET", "/me", K.zap)).status).toBe(401);
    await db.update(employees).set({ role: "admin" }).where(eq(employees.id, ID.ada));
    expect((await api("GET", "/me", K.zap)).status).toBe(200);
    const temp = (await call("POST", "/developer/keys", "owner", { name: "Temp", scopes: ["customers:read"] })).body;
    expect((await call("DELETE", `/developer/keys/${temp.id}`, "owner")).status).toBe(200);
    expect((await api("GET", "/me", temp.key)).status).toBe(401);
    expect((await call("GET", "/developer/keys", "owner")).body.find((k: any) => k.name === "Temp").live).toBe(false);
  });

  it("publishes an OpenAPI document made from the same definitions", async () => {
    const doc = await call("GET", "/v1/openapi.json", null);
    expect(doc.status).toBe(200);
    expect(doc.body.openapi).toBe("3.1.0");
    expect(doc.body.servers[0].url).toMatch(/\/v1$/);
    expect(Object.keys(doc.body.paths)).toEqual(expect.arrayContaining(["/me", "/customers", "/customers/{id}", "/customers/{id}/tags", "/work-orders", "/invoices", "/kpis", "/webhooks"]));
    const create = doc.body.paths["/customers"].post;
    expect(create["x-scope"]).toBe("customers:write");
    expect(create.requestBody.content["application/json"].schema.properties.kind.enum).toEqual(["residential", "commercial", "hoa"]);
    expect(doc.body.paths["/customers"].get.parameters.map((p: any) => p.name)).toEqual(["q", "status", "tag", "limit", "offset"]);
    expect(Object.keys(doc.body.webhooks)).toEqual(expect.arrayContaining(["customer.created", "invoice.paid", "text.received"]));
  });
});

describe("webhooks", () => {
  const verify = (secret: string, h: Record<string, string>, body: string) => {
    const [, t, v1] = /^t=(\d+),v1=([0-9a-f]+)$/.exec(h["crewdesk-signature"])!;
    return createHmac("sha256", secret).update(`${t}.${body}`).digest("hex") === v1;
  };

  it("sends new events once, signed; only what happened after it was added", async () => {
    await runWebhooks(); // nothing subscribed yet
    const made = await call("POST", "/developer/webhooks", "owner", { url: `${hookUrl}/crm`, events: ["customer.created", "tag.added", "work_order.created"], description: "Our CRM" });
    expect(made.body.secret).toMatch(/^whsec_/);
    ID.hook = made.body.id; K.secret = made.body.secret;
    const c = await api("POST", "/customers", K.zap, { firstName: "Hook", lastName: "Tester", email: "hook@example.com" });
    expect((await api("POST", `/customers/${c.body.id}/tags`, K.zap, { tag: "Prepay" })).status).toBe(200);
    await runWebhooks(later(1));
    const mine = got.filter((g) => g.path === "/crm");
    const events = mine.map((g) => JSON.parse(g.body));
    expect(events.map((e) => e.type).sort()).toEqual(["customer.created", "tag.added"]);
    const created = events.find((e) => e.type === "customer.created");
    expect(created).toMatchObject({ company: { name: "API Co" }, data: { id: c.body.id, name: "Hook Tester", email: "hook@example.com" } });
    expect(events.find((e) => e.type === "tag.added").data).toMatchObject({ tag: "Prepay", customerId: c.body.id, customerName: "Hook Tester" });
    // Lee was added before the webhook: not sent.
    expect(events.some((e) => e.data.id === ID.lee)).toBe(false);
    const h = mine[0].headers;
    expect(h["crewdesk-event"]).toBeTruthy();
    expect(h["crewdesk-delivery"]).toBe(JSON.parse(mine[0].body).id);
    expect(verify(K.secret, h, mine[0].body)).toBe(true);
    expect(verify("whsec_wrong", h, mine[0].body)).toBe(false);
    // Looking again sends nothing twice.
    await runWebhooks(later(2));
    expect(got.filter((g) => g.path === "/crm")).toHaveLength(2);
    const ds = await call("GET", `/developer/webhooks/${ID.hook}/deliveries`, "owner");
    expect(ds.body.every((d: any) => d.status === "delivered" && d.lastStatus === 200)).toBe(true);
  });

  it("a test ping; failures are tried again later, and can be retried by hand", async () => {
    expect((await call("POST", `/developer/webhooks/${ID.hook}/test`, "owner")).body).toMatchObject({ ok: true, status: 200 });
    expect(JSON.parse(got.at(-1)!.body).type).toBe("ping");
    const broken = await call("POST", "/developer/webhooks", "owner", { url: `${hookUrl}/broken`, events: ["customer.created"] });
    await api("POST", "/customers", K.zap, { firstName: "Fail", lastName: "Case", email: "fail@example.com" });
    await runWebhooks(later(3));
    let [d] = (await call("GET", `/developer/webhooks/${broken.body.id}/deliveries`, "owner")).body;
    expect(d).toMatchObject({ eventType: "customer.created", status: "pending", attempts: 1, lastStatus: 500, lastError: "Answered 500" });
    expect(new Date(d.nextAttemptAt).getTime()).toBeGreaterThan(later(3).getTime());
    expect((await call("GET", "/developer/webhooks", "owner")).body.find((s: any) => s.id === broken.body.id).failingSince).toBeTruthy();
    expect((await call("POST", `/developer/deliveries/${d.id}/retry`, "owner")).body).toMatchObject({ ok: false, attempts: 2 });
    // After the last try, it's given up.
    await db.update(webhookDeliveries).set({ attempts: 7 }).where(eq(webhookDeliveries.id, d.id));
    await call("POST", `/developer/deliveries/${d.id}/retry`, "owner");
    [d] = (await call("GET", `/developer/webhooks/${broken.body.id}/deliveries`, "owner")).body;
    expect(d.status).toBe("failed");
    await call("DELETE", `/developer/webhooks/${broken.body.id}`, "owner");
  });

  it("refuses addresses on private networks, and plain http in production", async () => {
    process.env.WEBHOOK_ALLOW_PRIVATE = "false";
    const r = (await call("POST", `/developer/webhooks/${ID.hook}/test`, "owner")).body;
    expect(r).toMatchObject({ ok: false, error: "That address is on a private network" });
    process.env.WEBHOOK_ALLOW_PRIVATE = "true";
    process.env.WEBHOOK_ALLOW_HTTP = "false";
    expect((await call("POST", "/developer/webhooks", "owner", { url: "http://example.com/x", events: ["customer.created"] })).status).toBe(400);
    process.env.WEBHOOK_ALLOW_HTTP = "true";
  });

  it("other software adds and removes its own webhooks with a key (Zapier's way)", async () => {
    const made = await api("POST", "/webhooks", K.zap, { url: `${hookUrl}/zap`, events: ["customer.created"] });
    expect(made.status).toBe(201);
    expect(made.body.secret).toMatch(/^whsec_/);
    expect((await api("GET", "/webhooks", K.zap)).body.data.map((s: any) => s.url)).toContain(`${hookUrl}/zap`);
    expect((await call("GET", "/developer/webhooks", "owner")).body.find((s: any) => s.id === made.body.id).madeBy).toBe('API key "Zapier"');
    expect((await api("DELETE", `/webhooks/${made.body.id}`, K.zap)).body).toEqual({ deleted: true });
    expect((await api("DELETE", `/webhooks/${made.body.id}`, K.zap)).status).toBe(404);
  });
});
