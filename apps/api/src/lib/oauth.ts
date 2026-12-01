import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import type { FastifyRequest } from "fastify";
import { and, eq, isNull, lt, or } from "drizzle-orm";
import { z } from "zod";
import { isInactive } from "@crewdesk/shared";
import { db } from "../db";
import { companies, employees, oauthClients, oauthCodes, oauthConnections } from "../db/schema";
import { accessOf } from "./auth";

/**
 * Crewdesk as an OAuth 2.1 sign-in for Claude's custom connector (the MCP authorization spec):
 *
 *  1. Claude asks /mcp, gets 401, and reads where to sign in from the discovery documents
 *     (/.well-known/oauth-protected-resource and /.well-known/oauth-authorization-server).
 *  2. It registers itself (/oauth/register) with the address to send people back to. Only Claude's
 *     own addresses (claude.ai, claude.com) and this computer (Claude Code) are taken.
 *  3. It opens /oauth/authorize in the person's browser, which goes to the Allow page (/connect): they
 *     sign in to Crewdesk as usual (two-factor included), see who's asking, and Allow or Deny.
 *  4. Claude swaps the one-time code for tokens (/oauth/token), proving with PKCE it's the same app that
 *     started. The access token lasts an hour; the refresh token 90 days, and both change on each refresh.
 *
 * Only hashes of codes and tokens are kept. A connection stops working the moment the person loses
 * the Claude switch on the Permissions page, is made inactive, signs out everywhere, or disconnects it.
 */

export const SCOPE = "crewdesk";
/** Granted too when the person may let Claude make changes (each confirmed) when they click Allow. */
export const WRITE_SCOPE = "crewdesk:write";
/** Granted too when the person may let Claude send to customers (each confirmed) when they click Allow. */
export const SEND_SCOPE = "crewdesk:send";
export const ACCESS_SECONDS = 3600;
const REFRESH_DAYS = 90;
const CODE_SECONDS = 300;

export const hashOf = (s: string) => createHash("sha256").update(s).digest("base64url");
const newSecret = (prefix: string) => `${prefix}_${randomBytes(32).toString("base64url")}`;
const sameHash = (a: string, b: string) => a.length === b.length && timingSafeEqual(Buffer.from(a), Buffer.from(b));

/** An OAuth error, answered as `{ error, error_description }` (RFC 6749). */
export class OAuthError extends Error {
  constructor(public status: number, public code: string, message: string) { super(message); }
  body() { return { error: this.code, error_description: this.message }; }
}

/** Where Crewdesk is: WEB_URL when set (the address in emails), else the address this request came to. */
export function siteUrl(req: FastifyRequest) {
  const set = process.env.WEB_URL?.replace(/\/$/, "");
  return set || `${req.protocol}://${req.host}`;
}
export const mcpUrl = (req: FastifyRequest) => `${siteUrl(req)}/mcp`;

/** The discovery documents Claude reads to find the sign-in. */
export function protectedResourceMetadata(req: FastifyRequest) {
  return {
    resource: mcpUrl(req),
    authorization_servers: [siteUrl(req)],
    scopes_supported: [SCOPE, WRITE_SCOPE, SEND_SCOPE],
    bearer_methods_supported: ["header"],
    resource_name: "Crewdesk",
  };
}
export function authorizationServerMetadata(req: FastifyRequest) {
  const site = siteUrl(req);
  return {
    issuer: site,
    authorization_endpoint: `${site}/oauth/authorize`,
    token_endpoint: `${site}/oauth/token`,
    registration_endpoint: `${site}/oauth/register`,
    revocation_endpoint: `${site}/oauth/revoke`,
    scopes_supported: [SCOPE, WRITE_SCOPE, SEND_SCOPE],
    response_types_supported: ["code"],
    response_modes_supported: ["query"],
    grant_types_supported: ["authorization_code", "refresh_token"],
    token_endpoint_auth_methods_supported: ["none", "client_secret_post", "client_secret_basic"],
    revocation_endpoint_auth_methods_supported: ["none", "client_secret_post", "client_secret_basic"],
    code_challenge_methods_supported: ["S256"],
    authorization_response_iss_parameter_supported: true,
    service_documentation: `${site}/help`,
  };
}

/* ───────────── Registering an app ───────────── */

/** Claude's own sites, and loopback addresses (Claude Code signs in through this computer). MCP_REDIRECT_HOSTS adds more. */
const CLAUDE_HOSTS = ["claude.ai", "claude.com"];
export function redirectAllowed(uri: string) {
  let u: URL;
  try { u = new URL(uri); } catch { return false; }
  if (u.username || u.password || u.hash) return false;
  const extra = (process.env.MCP_REDIRECT_HOSTS ?? "").split(",").map((h) => h.trim().toLowerCase()).filter(Boolean);
  if (u.protocol === "https:" && [...CLAUDE_HOSTS, ...extra].some((h) => u.hostname === h || u.hostname.endsWith(`.${h}`))) return true;
  return u.protocol === "http:" && ["localhost", "127.0.0.1", "[::1]"].includes(u.hostname);
}
/** What the Allow page calls the app: Claude for Claude's sites, Claude Code for this computer, else its name. */
export function appLabel(name: string, redirectUri: string) {
  const host = new URL(redirectUri).hostname;
  if (CLAUDE_HOSTS.some((h) => host === h || host.endsWith(`.${h}`))) return { name: "Claude", host };
  if (["localhost", "127.0.0.1", "[::1]"].includes(host)) return { name: /claude/i.test(name) ? name : "Claude Code", host: "this computer" };
  return { name, host };
}

export const registerSchema = z.object({
  redirect_uris: z.array(z.string().max(500)).min(1).max(10),
  client_name: z.string().trim().max(100).optional(),
  token_endpoint_auth_method: z.enum(["none", "client_secret_post", "client_secret_basic"]).default("none"),
  grant_types: z.array(z.string()).optional(),
  response_types: z.array(z.string()).optional(),
  scope: z.string().optional(),
}).passthrough();

export async function registerClient(body: unknown) {
  const b = registerSchema.safeParse(body);
  if (!b.success) throw new OAuthError(400, "invalid_client_metadata", "redirect_uris is required.");
  const bad = b.data.redirect_uris.find((u) => !redirectAllowed(u));
  if (bad) throw new OAuthError(400, "invalid_redirect_uri", `Crewdesk only connects to Claude (claude.ai, claude.com) or Claude Code on this computer, not ${bad.slice(0, 100)}.`);
  const id = `cd_${randomBytes(16).toString("hex")}`;
  const secret = b.data.token_endpoint_auth_method === "none" ? null : newSecret("cds");
  const name = b.data.client_name || "Claude";
  await db.insert(oauthClients).values({ id, name, redirectUris: b.data.redirect_uris, authMethod: b.data.token_endpoint_auth_method, secretHash: secret ? hashOf(secret) : null });
  return {
    client_id: id, client_id_issued_at: Math.floor(Date.now() / 1000), client_name: name, redirect_uris: b.data.redirect_uris,
    grant_types: ["authorization_code", "refresh_token"], response_types: ["code"], token_endpoint_auth_method: b.data.token_endpoint_auth_method, scope: SCOPE,
    ...(secret ? { client_secret: secret, client_secret_expires_at: 0 } : {}),
  };
}

/* ───────────── Asking the person ───────────── */

export type AuthorizeQuery = Record<string, string | undefined>;
export interface AuthorizeRequest { client: typeof oauthClients.$inferSelect; redirectUri: string; state: string | null; challenge: string; resource: string | null }

/**
 * Checks an authorize request. Problems with the app or its return address can't be sent back (the
 * address isn't trusted), so they're `page` errors shown to the person; the rest go back to the app.
 */
export async function checkAuthorize(req: FastifyRequest, q: AuthorizeQuery): Promise<AuthorizeRequest> {
  const page = (msg: string) => Object.assign(new OAuthError(400, "invalid_request", msg), { page: true });
  const [client] = q.client_id ? await db.select().from(oauthClients).where(eq(oauthClients.id, q.client_id)) : [];
  if (!client) throw page("This app isn't registered with Crewdesk. Remove the connector in Claude and add it again.");
  const redirectUri = q.redirect_uri ?? (client.redirectUris.length === 1 ? client.redirectUris[0] : "");
  if (!client.redirectUris.includes(redirectUri)) throw page("The return address doesn't match the one this app registered.");
  const back = (code: string, msg: string) => Object.assign(new OAuthError(400, code, msg), { redirectUri, state: q.state ?? null });
  if (q.response_type !== "code") throw back("unsupported_response_type", "Only response_type=code is supported.");
  if (!q.code_challenge || !/^[A-Za-z0-9._~-]{43,128}$/.test(q.code_challenge)) throw back("invalid_request", "A PKCE code_challenge is required.");
  if ((q.code_challenge_method ?? "plain") !== "S256") throw back("invalid_request", "code_challenge_method must be S256.");
  const resource = q.resource?.replace(/\/$/, "") || null;
  if (resource && resource !== mcpUrl(req) && resource !== siteUrl(req)) throw back("invalid_target", `This sign-in is for ${mcpUrl(req)}.`);
  return { client, redirectUri, state: q.state ?? null, challenge: q.code_challenge, resource };
}

/** The address to send the person back to: the code (or an error) and the state, plus who issued it. */
export function backTo(req: FastifyRequest, redirectUri: string, params: Record<string, string | null>) {
  const u = new URL(redirectUri);
  for (const [k, v] of Object.entries({ ...params, iss: siteUrl(req) })) if (v != null) u.searchParams.set(k, v);
  return u.toString();
}

/** May this person connect Claude now? (The Claude switch on the Permissions page; owners always.) */
export async function claudeAllowed(e: typeof employees.$inferSelect) {
  if (isInactive(e.status)) return false;
  return (await accessOf(e)).claude;
}

/** The person said Allow: a one-time code for the app to swap for tokens (with changes and sending, when they may allow them). */
export async function issueCode(a: AuthorizeRequest, e: typeof employees.$inferSelect, o: { changes: boolean; sends?: boolean }) {
  const code = newSecret("cdc");
  await db.insert(oauthCodes).values({
    codeHash: hashOf(code), clientId: a.client.id, companyId: e.companyId, employeeId: e.id, redirectUri: a.redirectUri,
    codeChallenge: a.challenge, scope: [SCOPE, ...(o.changes ? [WRITE_SCOPE] : []), ...(o.changes && o.sends ? [SEND_SCOPE] : [])].join(" "), resource: a.resource, expiresAt: new Date(Date.now() + CODE_SECONDS * 1000),
  });
  // Old, unused codes aren't needed.
  await db.delete(oauthCodes).where(lt(oauthCodes.expiresAt, new Date(Date.now() - 86_400_000)));
  return code;
}

/* ───────────── Tokens ───────────── */

/** The app's id and secret: from the form, or HTTP Basic. */
function clientCredentials(req: FastifyRequest, body: Record<string, string>) {
  const basic = /^Basic\s+(.+)$/i.exec(req.headers.authorization ?? "");
  if (basic) {
    const [id, secret] = Buffer.from(basic[1], "base64").toString().split(":").map((x) => decodeURIComponent(x ?? ""));
    return { id, secret };
  }
  return { id: body.client_id, secret: body.client_secret };
}
async function authenticateClient(req: FastifyRequest, body: Record<string, string>) {
  const { id, secret } = clientCredentials(req, body);
  const [client] = id ? await db.select().from(oauthClients).where(eq(oauthClients.id, id)) : [];
  if (!client) throw new OAuthError(401, "invalid_client", "Unknown client.");
  if (client.authMethod !== "none" && (!secret || !client.secretHash || !sameHash(hashOf(secret), client.secretHash))) throw new OAuthError(401, "invalid_client", "Wrong client secret.");
  return client;
}

function newTokens(scope: string) {
  const access = newSecret("cda"), refresh = newSecret("cdr");
  const now = Date.now();
  return {
    reply: { access_token: access, token_type: "Bearer", expires_in: ACCESS_SECONDS, refresh_token: refresh, scope },
    row: { accessHash: hashOf(access), accessExpiresAt: new Date(now + ACCESS_SECONDS * 1000), refreshHash: hashOf(refresh), refreshExpiresAt: new Date(now + REFRESH_DAYS * 86_400_000) },
  };
}

/** The token endpoint: a one-time code (with its PKCE verifier) or a refresh token for new tokens. */
export async function exchange(req: FastifyRequest, body: Record<string, string>) {
  const client = await authenticateClient(req, body);
  if (body.grant_type === "authorization_code") {
    const [code] = body.code ? await db.select().from(oauthCodes).where(eq(oauthCodes.codeHash, hashOf(body.code))) : [];
    if (!code || code.clientId !== client.id) throw new OAuthError(400, "invalid_grant", "That code isn't valid.");
    if (code.usedAt) {
      // Used twice: someone else may have it. Disconnect what it made.
      if (code.connectionId) await db.update(oauthConnections).set({ revokedAt: new Date() }).where(and(eq(oauthConnections.id, code.connectionId), isNull(oauthConnections.revokedAt)));
      throw new OAuthError(400, "invalid_grant", "That code was already used.");
    }
    if (code.expiresAt < new Date()) throw new OAuthError(400, "invalid_grant", "That code has expired. Connect again.");
    if (body.redirect_uri && body.redirect_uri !== code.redirectUri) throw new OAuthError(400, "invalid_grant", "The return address doesn't match.");
    if (!body.code_verifier || !sameHash(hashOf(body.code_verifier), code.codeChallenge)) throw new OAuthError(400, "invalid_grant", "The PKCE verifier doesn't match.");
    const [e] = await db.select().from(employees).where(eq(employees.id, code.employeeId));
    if (!e || !(await claudeAllowed(e))) throw new OAuthError(400, "invalid_grant", "This person can't connect Claude.");
    const t = newTokens(code.scope);
    const name = appLabel(client.name, code.redirectUri).name;
    // Mark the code used first, so a second swap racing this one finds it used.
    const [claimed] = await db.update(oauthCodes).set({ usedAt: new Date() }).where(and(eq(oauthCodes.codeHash, code.codeHash), isNull(oauthCodes.usedAt))).returning();
    if (!claimed) throw new OAuthError(400, "invalid_grant", "That code was already used.");
    const [conn] = await db.insert(oauthConnections).values({ companyId: e.companyId, employeeId: e.id, clientId: client.id, clientName: name, scope: code.scope, tokenVersion: e.tokenVersion, ...t.row }).returning();
    await db.update(oauthCodes).set({ connectionId: conn.id }).where(eq(oauthCodes.codeHash, code.codeHash));
    return t.reply;
  }
  if (body.grant_type === "refresh_token") {
    const [conn] = body.refresh_token ? await db.select().from(oauthConnections).where(eq(oauthConnections.refreshHash, hashOf(body.refresh_token))) : [];
    if (!conn || conn.revokedAt || conn.refreshExpiresAt < new Date() || (conn.clientId && conn.clientId !== client.id)) throw new OAuthError(400, "invalid_grant", "That refresh token isn't valid. Connect again.");
    const [e] = await db.select().from(employees).where(eq(employees.id, conn.employeeId));
    if (!e || e.tokenVersion !== conn.tokenVersion || !(await claudeAllowed(e))) {
      await db.update(oauthConnections).set({ revokedAt: new Date() }).where(eq(oauthConnections.id, conn.id));
      throw new OAuthError(400, "invalid_grant", "This connection was ended. Connect again.");
    }
    const t = newTokens(conn.scope);
    const [moved] = await db.update(oauthConnections).set(t.row).where(and(eq(oauthConnections.id, conn.id), eq(oauthConnections.refreshHash, conn.refreshHash))).returning();
    if (!moved) throw new OAuthError(400, "invalid_grant", "That refresh token was already used.");
    return t.reply;
  }
  throw new OAuthError(400, "unsupported_grant_type", "Use authorization_code or refresh_token.");
}

/** The revocation endpoint: ends the connection the token belongs to (always "OK", as RFC 7009 asks). */
export async function revokeToken(req: FastifyRequest, body: Record<string, string>) {
  await authenticateClient(req, body).catch(() => null);
  if (!body.token) return;
  const h = hashOf(body.token);
  await db.update(oauthConnections).set({ revokedAt: new Date() }).where(and(or(eq(oauthConnections.accessHash, h), eq(oauthConnections.refreshHash, h)), isNull(oauthConnections.revokedAt)));
}

/* ───────────── Using a token ───────────── */

export interface Connected {
  connection: typeof oauthConnections.$inferSelect;
  employee: typeof employees.$inferSelect;
  company: { name: string; timezone: string | null };
  access: Awaited<ReturnType<typeof accessOf>>;
}

/**
 * Who a bearer token belongs to, checked fresh on every call: the connection is live and its access token
 * current, the person is still active, hasn't signed out everywhere, and still has the Claude switch.
 */
export async function connectedBy(token: string): Promise<Connected | null> {
  const [connection] = await db.select().from(oauthConnections).where(eq(oauthConnections.accessHash, hashOf(token)));
  if (!connection || connection.revokedAt || connection.accessExpiresAt < new Date()) return null;
  const [employee] = await db.select().from(employees).where(eq(employees.id, connection.employeeId));
  if (!employee || isInactive(employee.status) || employee.tokenVersion !== connection.tokenVersion) return null;
  const access = await accessOf(employee);
  if (!access.claude) return null;
  const [company] = await db.select({ name: companies.name, timezone: companies.timezone }).from(companies).where(eq(companies.id, employee.companyId));
  if (!connection.lastUsedAt || Date.now() - connection.lastUsedAt.getTime() > 60_000) {
    await db.update(oauthConnections).set({ lastUsedAt: new Date() }).where(eq(oauthConnections.id, connection.id));
  }
  return { connection, employee, company: { name: company?.name ?? "", timezone: company?.timezone ?? null }, access };
}

/** May this connection make changes now? It was allowed when connected, and the person still may. */
export const canChange = (c: Pick<Connected, "connection" | "access">) => c.connection.scope.split(" ").includes(WRITE_SCOPE) && c.access.claudeChanges;
/** May this connection send to customers now? Allowed when connected, and the person still may. */
export const canSend = (c: Pick<Connected, "connection" | "access">) => c.connection.scope.split(" ").includes(SEND_SCOPE) && !!c.access.claudeSends;

/** Ends a person's connections (the Claude switch was turned off, or they disconnected). */
export async function disconnectAll(employeeId: string, by: string | null) {
  await db.update(oauthConnections).set({ revokedAt: new Date(), revokedById: by }).where(and(eq(oauthConnections.employeeId, employeeId), isNull(oauthConnections.revokedAt)));
}
