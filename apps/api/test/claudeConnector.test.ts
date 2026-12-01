/**
 * Claude's custom connector: Crewdesk as an OAuth sign-in (discovery, registration, the Allow page,
 * codes with PKCE, refresh) and an MCP server of read-only tools. Claude acts as the person who
 * connected: only people with the Claude switch (owners always) can connect, tools follow their role,
 * every call is logged, and a connection ends when they lose the switch, sign out everywhere or
 * disconnect it.
 */
import { createHash, randomBytes } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { FastifyInstance } from "fastify";
import { buildApp } from "../src/app";
import { pool } from "../src/db";
import { flushNotifications, setPushTransport } from "../src/lib/notify";

let app: FastifyInstance;
const suffix = Date.now();
const email = (n: string) => `${n}-${suffix}@claude.test`;
const T: Record<string, string> = {};
const ID: Record<string, string> = {};
const CALLBACK = "https://claude.ai/api/mcp/auth_callback";

async function call(method: string, url: string, who: string | null, payload?: unknown, headers: Record<string, string> = {}) {
  const res = await app.inject({ method: method as never, url, payload: payload as never, headers: { ...(who ? { authorization: `Bearer ${T[who]}` } : {}), ...headers } });
  let body: any = null;
  try { body = res.json(); } catch { body = res.body; }
  return { status: res.statusCode, body, headers: res.headers };
}
const pkce = () => { const verifier = randomBytes(32).toString("base64url"); return { verifier, challenge: createHash("sha256").update(verifier).digest("base64url") }; };
const authorizeQuery = (clientId: string, challenge: string, more: Record<string, string> = {}) =>
  new URLSearchParams({ response_type: "code", client_id: clientId, redirect_uri: CALLBACK, state: "st-1", code_challenge: challenge, code_challenge_method: "S256", scope: "crewdesk", ...more }).toString();
const form = (o: Record<string, string>) => ({ payload: new URLSearchParams(o).toString(), headers: { "content-type": "application/x-www-form-urlencoded" } });
async function token(o: Record<string, string>) {
  const f = form(o);
  const res = await app.inject({ method: "POST", url: "/oauth/token", payload: f.payload, headers: f.headers });
  return { status: res.statusCode, body: res.json() };
}
/** Connects Claude as `who` from start to finish; returns the tokens. */
async function connect(who: string) {
  const { verifier, challenge } = pkce();
  const q = authorizeQuery(ID.client, challenge);
  const approved = await call("POST", "/oauth/approve", who, Object.fromEntries(new URLSearchParams(q)));
  expect(approved.status).toBe(200);
  const code = new URL(approved.body.redirect).searchParams.get("code")!;
  const t = await token({ grant_type: "authorization_code", code, code_verifier: verifier, client_id: ID.client, redirect_uri: CALLBACK });
  expect(t.status).toBe(200);
  return t.body as { access_token: string; refresh_token: string };
}
let rpcId = 1;
async function mcp(accessToken: string, method: string, params?: unknown, isNotification = false) {
  const res = await app.inject({
    method: "POST", url: "/mcp", headers: { authorization: `Bearer ${accessToken}`, accept: "application/json, text/event-stream", "content-type": "application/json" },
    payload: { jsonrpc: "2.0", ...(isNotification ? {} : { id: rpcId++ }), method, ...(params ? { params } : {}) },
  });
  let body: any = null;
  try { body = res.json(); } catch { body = res.body; }
  return { status: res.statusCode, body, headers: res.headers };
}
const toolCall = async (accessToken: string, name: string, args: Record<string, unknown> = {}) => {
  const r = await mcp(accessToken, "tools/call", { name, arguments: args });
  const text = r.body.result?.content?.[0]?.text;
  return { ...r, isError: !!r.body.result?.isError, data: r.body.result && !r.body.result.isError ? JSON.parse(text) : text, error: r.body.error };
};

beforeAll(async () => {
  setPushTransport({ send: async (m) => m.map(() => ({ status: "ok" as const, id: "x" })) });
  app = await buildApp({ logger: false });
  const signup = (await app.inject({ method: "POST", url: "/auth/signup", payload: { companyName: "Claude Co", firstName: "Bri", lastName: "Owner", email: email("owner"), password: "password123" } })).json();
  T.owner = signup.token;
  await call("PUT", "/auth/policy", "owner", { twoFactorRequiredFor: "none" });
  for (const [who, first, role] of [["mia", "Mia", "manager"], ["ted", "Ted", "employee"]] as const) {
    ID[who] = (await call("POST", "/employees", "owner", { firstName: first, lastName: "Staff", email: email(who), password: "password123", role })).body.id;
    T[who] = (await app.inject({ method: "POST", url: "/auth/login", payload: { email: email(who), password: "password123" } })).json().token;
  }
  await call("POST", "/crm/sample-customers", "owner", {});
});

afterAll(async () => { await app.close(); await flushNotifications(); await pool.end(); });

describe("Claude connector: signing in", () => {
  it("tells Claude where to sign in", async () => {
    const r = await call("POST", "/mcp", null, { jsonrpc: "2.0", id: 1, method: "initialize" });
    expect(r.status).toBe(401);
    const meta = /resource_metadata="([^"]+)"/.exec(String(r.headers["www-authenticate"]))![1];
    expect(meta).toMatch(/\/\.well-known\/oauth-protected-resource\/mcp$/);
    const prm = await call("GET", "/.well-known/oauth-protected-resource/mcp", null);
    expect(prm.body.resource).toMatch(/\/mcp$/);
    const as = await call("GET", "/.well-known/oauth-authorization-server", null);
    expect(as.body).toMatchObject({ code_challenge_methods_supported: ["S256"], grant_types_supported: ["authorization_code", "refresh_token"] });
    expect(as.body.registration_endpoint).toMatch(/\/oauth\/register$/);
    expect(prm.body.authorization_servers).toEqual([as.body.issuer]);
    expect((await call("GET", "/mcp", null)).status).toBe(405);
  });

  it("registers Claude, but no other site", async () => {
    const evil = await call("POST", "/oauth/register", null, { client_name: "Sneaky", redirect_uris: ["https://evil.example/callback"] });
    expect(evil.status).toBe(400);
    expect(evil.body.error).toBe("invalid_redirect_uri");
    const ok = await call("POST", "/oauth/register", null, { client_name: "Claude", redirect_uris: [CALLBACK], token_endpoint_auth_method: "none" });
    expect(ok.status).toBe(201);
    expect(ok.body.client_secret).toBeUndefined();
    ID.client = ok.body.client_id;
    // Claude Code signs in through this computer.
    expect((await call("POST", "/oauth/register", null, { client_name: "Claude Code", redirect_uris: ["http://localhost:53682/callback"] })).status).toBe(201);
  });

  it("authorize goes to the Allow page; a bad request goes back to Claude, or is shown if Claude can't be trusted", async () => {
    const { challenge } = pkce();
    const r = await call("GET", `/oauth/authorize?${authorizeQuery(ID.client, challenge)}`, null);
    expect(r.status).toBe(302);
    expect(String(r.headers.location)).toMatch(/\/connect\?response_type=code&client_id=/);
    const noPkce = await call("GET", `/oauth/authorize?${authorizeQuery(ID.client, challenge, { code_challenge_method: "plain" })}`, null);
    expect(new URL(String(noPkce.headers.location)).searchParams.get("error")).toBe("invalid_request");
    expect(new URL(String(noPkce.headers.location)).searchParams.get("state")).toBe("st-1");
    const stranger = await call("GET", `/oauth/authorize?${authorizeQuery("cd_nope", challenge)}`, null);
    expect(stranger.status).toBe(400);
    expect(String(stranger.headers["content-type"])).toMatch(/text\/html/);
    const wrongBack = await call("GET", `/oauth/authorize?${authorizeQuery(ID.client, challenge, { redirect_uri: "https://claude.ai/elsewhere" })}`, null);
    expect(wrongBack.status).toBe(400);
  });

  it("the Allow page: who's asking and what Claude will see; only people with the Claude switch may allow", async () => {
    const { challenge } = pkce();
    const q = authorizeQuery(ID.client, challenge);
    const owner = await call("GET", `/oauth/request?${q}`, "owner");
    expect(owner.body).toMatchObject({ app: { name: "Claude", host: "claude.ai" }, person: "Bri Owner", company: { name: "Claude Co", test: false }, allowed: true });
    expect(owner.body.canSee).toEqual(expect.arrayContaining(["Search customers", "KPI Cockpit", "A day's schedule"]));
    const mia = await call("GET", `/oauth/request?${q}`, "mia");
    expect(mia.body.allowed).toBe(false);
    expect((await call("POST", "/oauth/approve", "mia", Object.fromEntries(new URLSearchParams(q)))).status).toBe(403);
    const denied = await call("POST", "/oauth/deny", "mia", Object.fromEntries(new URLSearchParams(q)));
    expect(new URL(denied.body.redirect).searchParams.get("error")).toBe("access_denied");
    expect((await call("GET", `/oauth/request?${q}`, null)).status).toBe(401);
    // In the test company, the Allow page says so (a connection is to the company you're in).
    expect((await call("POST", "/auth/test-company", "owner", {})).status).toBe(200);
    T.ownerTest = (await call("POST", "/auth/test-company/open", "owner", {})).body.token;
    expect((await call("GET", `/oauth/request?${q}`, "ownerTest")).body.company).toEqual({ name: "Claude Co (Test)", test: true });
  });

  it("swaps the code for tokens only with the right PKCE verifier, and only once", async () => {
    const { verifier, challenge } = pkce();
    const q = authorizeQuery(ID.client, challenge);
    const approved = await call("POST", "/oauth/approve", "owner", Object.fromEntries(new URLSearchParams(q)));
    const back = new URL(approved.body.redirect);
    expect(back.origin + back.pathname).toBe(CALLBACK);
    expect(back.searchParams.get("state")).toBe("st-1");
    expect(back.searchParams.get("iss")).toBeTruthy();
    const code = back.searchParams.get("code")!;
    expect((await token({ grant_type: "authorization_code", code, code_verifier: "wrong-wrong-wrong-wrong-wrong-wrong-wrong-wrong", client_id: ID.client, redirect_uri: CALLBACK })).body.error).toBe("invalid_grant");
    const t = await token({ grant_type: "authorization_code", code, code_verifier: verifier, client_id: ID.client, redirect_uri: CALLBACK });
    expect(t.status).toBe(200);
    // Owners may let Claude make changes, so the connection is allowed to.
    expect(t.body).toMatchObject({ token_type: "Bearer", expires_in: 3600, scope: "crewdesk crewdesk:write crewdesk:send" });
    expect((await mcp(t.body.access_token, "ping")).status).toBe(200);
    // Used again: someone else may have it, so what it made is disconnected.
    expect((await token({ grant_type: "authorization_code", code, code_verifier: verifier, client_id: ID.client, redirect_uri: CALLBACK })).body.error).toBe("invalid_grant");
    expect((await mcp(t.body.access_token, "ping")).status).toBe(401);
  });
});

describe("Claude connector: the tools", () => {
  it("speaks MCP: initialize, tools/list (read-only), notifications", async () => {
    const t = await connect("owner");
    T.ownerAccess = t.access_token; T.ownerRefresh = t.refresh_token;
    const init = await mcp(T.ownerAccess, "initialize", { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "test", version: "1" } });
    expect(init.body.result).toMatchObject({ protocolVersion: "2025-06-18", serverInfo: { name: "crewdesk" }, capabilities: { tools: {} } });
    expect(init.body.result.instructions).toMatch(/Bri Owner at Claude Co/);
    expect((await mcp(T.ownerAccess, "notifications/initialized", undefined, true)).status).toBe(202);
    const list = await mcp(T.ownerAccess, "tools/list");
    const names = list.body.result.tools.map((x: any) => x.name);
    expect(names).toEqual(expect.arrayContaining(["search_customers", "get_customer", "search_properties", "get_property", "get_schedule", "get_waiting_list", "list_invoices", "list_estimates", "list_payments", "get_kpis", "get_kpi_list", "get_lists"]));
    // Looking things up is read-only; the change tools (owners may make changes) say they aren't.
    expect(list.body.result.tools.filter((x: any) => x.annotations.readOnlyHint).map((x: any) => x.name)).toEqual(expect.arrayContaining(["search_customers", "get_kpis"]));
    expect(list.body.result.tools.find((x: any) => x.name === "add_customer").annotations.readOnlyHint).toBe(false);
    const search = list.body.result.tools.find((x: any) => x.name === "search_customers");
    expect(search.inputSchema).toMatchObject({ type: "object", required: ["query"], properties: { query: { type: "string" }, status: { enum: ["current", "active", "lead", "cancelled", "all"], default: "current" } } });
    expect((await mcp(T.ownerAccess, "resources/read")).body.error.code).toBe(-32601);
  });

  it("looks things up as the person would in the app, and logs each call", async () => {
    const found = await toolCall(T.ownerAccess, "search_customers", { query: "jane" });
    expect(found.data.customers[0]).toMatchObject({ name: expect.stringMatching(/Jane/), balance: expect.stringMatching(/^\$/) });
    const jane = found.data.customers[0].id;
    const detail = await toolCall(T.ownerAccess, "get_customer", { customer_id: jane });
    expect(detail.data).toMatchObject({ id: jane, account: { pastDue: expect.stringMatching(/^\$/) } });
    expect(detail.data.properties.length).toBeGreaterThan(0);
    const prop = await toolCall(T.ownerAccess, "get_property", { property_id: detail.data.properties[0].id });
    expect(prop.data.address).toBeTruthy();
    expect((await toolCall(T.ownerAccess, "search_properties", { query: detail.data.properties[0].address.split(" ")[1] })).data.properties.length).toBeGreaterThan(0);
    const kpis = await toolCall(T.ownerAccess, "get_kpis");
    expect(kpis.data).toMatchObject({ closing: expect.any(Object), revenue: expect.any(Object) });
    expect(Object.keys(kpis.data.closing.trends.closeRatioPercent)).toHaveLength(12);
    expect((await toolCall(T.ownerAccess, "get_kpi_list", { metric: "closeRatio" })).data.title).toBe("Close Ratio");
    const lists = await toolCall(T.ownerAccess, "get_lists");
    expect(lists.data.team).toEqual(expect.arrayContaining(["Mia Staff", "Ted Staff"]));
    expect((await toolCall(T.ownerAccess, "list_invoices", { status: "open" })).data).toHaveProperty("balanceDue");
    expect((await toolCall(T.ownerAccess, "list_estimates")).data).toHaveProperty("estimates");
    expect((await toolCall(T.ownerAccess, "list_payments")).data).toHaveProperty("total");
    expect((await toolCall(T.ownerAccess, "get_waiting_list")).data).toHaveProperty("waiting");
    expect((await toolCall(T.ownerAccess, "get_schedule")).data).toHaveProperty("sheets");
    // Names for filters: unknown ones say where to look.
    const bad = await toolCall(T.ownerAccess, "get_kpis", { tag: "No such tag" });
    expect(bad.isError).toBe(true);
    expect(bad.data).toMatch(/get_lists/);
    expect((await toolCall(T.ownerAccess, "get_customer", { customer_id: "not-an-id" })).error.code).toBe(-32602);
    expect((await toolCall(T.ownerAccess, "get_customer", { customer_id: "00000000-0000-4000-8000-000000000000" })).isError).toBe(true);
    const log = await call("GET", "/oauth/activity", "owner");
    expect(log.body.map((x: any) => x.tool)).toEqual(expect.arrayContaining(["search_customers", "get_customer", "get_kpis"]));
    expect(log.body.find((x: any) => x.tool === "search_customers")).toMatchObject({ person: "Bri Owner", app: "Claude", ok: true, input: { query: "jane" } });
    expect(log.body.find((x: any) => x.tool === "get_kpis" && !x.ok)?.summary).toMatch(/No tag named/);
  });

  it("follows the person's role: a tech gets their own schedule only", async () => {
    await call("PUT", `/permissions/${ID.ted}`, "owner", { areas: {}, claude: true });
    const t = await connect("ted");
    const names = (await mcp(t.access_token, "tools/list")).body.result.tools.map((x: any) => x.name);
    expect(names).toEqual(["get_schedule"]);
    const refused = await toolCall(t.access_token, "list_invoices", {});
    expect(refused.error.message).toMatch(/doesn't include list_invoices/);
    expect((await toolCall(t.access_token, "get_schedule")).data.sheets).toEqual([]);
    T.tedAccess = t.access_token;
  });
});

describe("Claude connector: connections", () => {
  it("refreshes: new tokens each time, and the old ones stop working", async () => {
    const r = await token({ grant_type: "refresh_token", refresh_token: T.ownerRefresh, client_id: ID.client });
    expect(r.status).toBe(200);
    expect((await mcp(T.ownerAccess, "ping")).status).toBe(401);
    expect((await mcp(r.body.access_token, "ping")).status).toBe(200);
    expect((await token({ grant_type: "refresh_token", refresh_token: T.ownerRefresh, client_id: ID.client })).body.error).toBe("invalid_grant");
    T.ownerAccess = r.body.access_token; T.ownerRefresh = r.body.refresh_token;
  });

  it("Settings lists connections; people disconnect their own, the owner anyone's", async () => {
    const mine = await call("GET", "/oauth/connections", "ted");
    expect(mine.body.connections.map((c: any) => c.person)).toEqual(["Ted Staff"]);
    const all = await call("GET", "/oauth/connections", "owner");
    expect(all.body.seesAll).toBe(true);
    const owners = all.body.connections.find((c: any) => c.person === "Bri Owner");
    expect((await call("DELETE", `/oauth/connections/${owners.id}`, "ted")).status).toBe(403);
    expect((await call("GET", "/oauth/activity", "ted")).body.every((x: any) => x.person === "Ted Staff")).toBe(true);
    const teds = all.body.connections.find((c: any) => c.person === "Ted Staff");
    expect((await call("DELETE", `/oauth/connections/${teds.id}`, "owner")).status).toBe(200);
    expect((await mcp(T.tedAccess, "ping")).status).toBe(401);
  });

  it("ends when the Claude switch is turned off, or the person signs out everywhere", async () => {
    await call("PUT", `/permissions/${ID.mia}`, "owner", { areas: {}, claude: true });
    expect((await call("GET", "/permissions", "owner")).body.people.find((p: any) => p.id === ID.mia).claude).toBe(true);
    expect((await call("GET", "/auth/me", "mia")).body.access.claude).toBe(true);
    const t = await connect("mia");
    expect((await mcp(t.access_token, "tools/list")).body.result.tools.length).toBeGreaterThan(5);
    await call("PUT", `/permissions/${ID.mia}`, "owner", { areas: {}, claude: false });
    expect((await mcp(t.access_token, "ping")).status).toBe(401);
    expect((await call("GET", "/oauth/connections", "owner")).body.connections.some((c: any) => c.person === "Mia Staff")).toBe(false);
    // Signing out everywhere ends the owner's connection too.
    expect((await mcp(T.ownerAccess, "ping")).status).toBe(200);
    expect((await call("POST", "/auth/logout-all", "owner", {})).status).toBe(200);
    expect((await mcp(T.ownerAccess, "ping")).status).toBe(401);
    expect((await token({ grant_type: "refresh_token", refresh_token: T.ownerRefresh, client_id: ID.client })).body.error).toBe("invalid_grant");
  });

  it("the revocation endpoint ends a connection", async () => {
    // A fresh sign-in after signing out everywhere.
    T.owner = (await app.inject({ method: "POST", url: "/auth/login", payload: { email: email("owner"), password: "password123" } })).json().token;
    const t = await connect("owner");
    const f = form({ token: t.refresh_token, client_id: ID.client });
    expect((await app.inject({ method: "POST", url: "/oauth/revoke", payload: f.payload, headers: f.headers })).statusCode).toBe(200);
    expect((await mcp(t.access_token, "ping")).status).toBe(401);
  });
});
