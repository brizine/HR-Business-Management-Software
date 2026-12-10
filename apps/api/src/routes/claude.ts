import type { FastifyInstance, FastifyPluginAsync, FastifyReply, FastifyRequest } from "fastify";
import { and, desc, eq, isNull } from "drizzle-orm";
import { db } from "../db";
import { aiActivity, companies, employees, oauthConnections } from "../db/schema";
import { authenticate } from "../lib/auth";
import { HttpError, notFound } from "../lib/errors";
import { accessOf } from "../lib/auth";
import { answerMcp, changeToolsFor, routeRunner, toolsFor } from "../lib/mcp";
import {
  OAuthError, appLabel, authorizationServerMetadata, backTo, checkAuthorize, connectedBy, exchange, issueCode, mcpUrl, protectedResourceMetadata,
  SEND_SCOPE, WRITE_SCOPE, registerClient, revokeToken, siteUrl, type AuthorizeQuery,
} from "../lib/oauth";

/**
 * Claude's custom connector. At the site's root (where Claude looks): the discovery documents, the OAuth
 * endpoints and the MCP server at /mcp. Under the API: what the Allow page and Settings → Integrations → Claude use.
 */

const strings = (b: unknown): Record<string, string> =>
  b && typeof b === "object" ? Object.fromEntries(Object.entries(b as Record<string, unknown>).filter(([, v]) => typeof v === "string") as [string, string][]) : {};

const page = (title: string, text: string) => `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${title}</title>
<style>body{font-family:system-ui,sans-serif;background:#f6f7f9;color:#1c2330;display:grid;place-items:center;min-height:100vh;margin:0;padding:16px}main{background:#fff;border:1px solid #e3e6eb;border-radius:10px;padding:24px;max-width:440px}h1{font-size:20px;margin:0 0 8px}</style>
</head><body><main><h1>${title}</h1><p>${text.replace(/[<>&]/g, (c) => ({ "<": "&lt;", ">": "&gt;", "&": "&amp;" })[c]!)}</p></main></body></html>`;

export const claudePublicRoutes: FastifyPluginAsync<{ apiPrefix: string; root: FastifyInstance }> = async (app, opts) => {
  // The token, register and revoke endpoints take forms (as OAuth clients send them) as well as JSON.
  app.addContentTypeParser("application/x-www-form-urlencoded", { parseAs: "string" }, (_req, body, done) => done(null, Object.fromEntries(new URLSearchParams(body as string))));
  const oauthFailed = (reply: FastifyReply, e: unknown) => {
    if (e instanceof OAuthError) return reply.status(e.status).header("Cache-Control", "no-store").send(e.body());
    throw e;
  };

  // Where to sign in (RFC 9728 and RFC 8414). Some apps look with the path added, or for OpenID's name.
  for (const path of ["/.well-known/oauth-protected-resource", "/.well-known/oauth-protected-resource/mcp"]) app.get(path, async (req) => protectedResourceMetadata(req));
  for (const path of ["/.well-known/oauth-authorization-server", "/.well-known/oauth-authorization-server/mcp", "/.well-known/openid-configuration"]) app.get(path, async (req) => authorizationServerMetadata(req));

  /** Dynamic client registration (RFC 7591): only Claude's own return addresses are taken. */
  app.post("/oauth/register", { config: { rateLimit: { max: 20, timeWindow: "1 minute" } } }, async (req, reply) => {
    try { return reply.status(201).header("Cache-Control", "no-store").send(await registerClient(req.body)); } catch (e) { return oauthFailed(reply, e); }
  });

  /** Claude opens this in the person's browser: checked, then on to the Allow page with the same request. */
  app.get("/oauth/authorize", async (req, reply) => {
    const q = strings(req.query) as AuthorizeQuery;
    try {
      await checkAuthorize(req, q);
      return reply.redirect(`${siteUrl(req)}/connect?${new URLSearchParams(q as Record<string, string>)}`);
    } catch (e) {
      if (e instanceof OAuthError && "redirectUri" in e) return reply.redirect(backTo(req, String(e.redirectUri), { error: e.code, error_description: e.message, state: (e as { state?: string | null }).state ?? null }));
      if (e instanceof OAuthError) return reply.status(400).type("text/html; charset=utf-8").send(page("Couldn't connect to Crewdesk", e.message));
      throw e;
    }
  });

  app.post("/oauth/token", { config: { rateLimit: { max: 60, timeWindow: "1 minute" } } }, async (req, reply) => {
    try { return reply.header("Cache-Control", "no-store").header("Pragma", "no-cache").send(await exchange(req, strings(req.body))); } catch (e) { return oauthFailed(reply, e); }
  });

  app.post("/oauth/revoke", { config: { rateLimit: { max: 60, timeWindow: "1 minute" } } }, async (req, reply) => {
    await revokeToken(req, strings(req.body));
    return reply.status(200).send({});
  });

  /** The MCP server (Streamable HTTP; every answer is plain JSON, so there's no event stream to open). */
  const unauthorized = (req: FastifyRequest, reply: FastifyReply, error?: string) => reply.status(401)
    .header("WWW-Authenticate", `Bearer realm="Crewdesk", resource_metadata="${siteUrl(req)}/.well-known/oauth-protected-resource/mcp"${error ? `, error="${error}"` : ""}`)
    .send({ error: error ? "This connection has ended. Connect Claude to Crewdesk again." : "Connect Claude to Crewdesk first." });
  app.post("/mcp", { config: { rateLimit: { max: 300, timeWindow: "1 minute" } } }, async (req, reply) => {
    const bearer = /^Bearer\s+(\S+)$/i.exec(req.headers.authorization ?? "");
    if (!bearer) return unauthorized(req, reply);
    const who = await connectedBy(bearer[1]);
    if (!who) return unauthorized(req, reply, "invalid_token");
    const r = await answerMcp(req.body, who, routeRunner(opts.root, opts.apiPrefix, who));
    return r.body === undefined ? reply.status(r.status).send() : reply.status(r.status).send(r.body);
  });
  const noStream = async (_req: FastifyRequest, reply: FastifyReply) => reply.status(405).header("Allow", "POST").send({ error: "Crewdesk's MCP server answers POST requests (no event stream)." });
  app.get("/mcp", noStream);
  app.delete("/mcp", noStream);
};

const RANK = { lookup: 0, change: 1, send: 2 } as const;
type Ability = keyof typeof RANK;
/**
 * What a connection can do now: the lesser of what it was allowed when connected and what the person may do now; and
 * whether reconnecting would let it do more (the person was allowed more after connecting).
 */
function abilityNow(scope: string, access: { claudeChanges: boolean; claudeSends?: boolean }): { can: Ability; reconnect: boolean } {
  const s = scope.split(" ");
  const granted: Ability = s.includes(SEND_SCOPE) ? "send" : s.includes(WRITE_SCOPE) ? "change" : "lookup";
  const may: Ability = access.claudeSends ? "send" : access.claudeChanges ? "change" : "lookup";
  return { can: RANK[granted] <= RANK[may] ? granted : may, reconnect: RANK[may] > RANK[granted] };
}

/** Under the API, signed in: the Allow page, and Settings → Integrations → Claude (connections and what they did). */
export const claudeAppRoutes: FastifyPluginAsync = async (app) => {
  app.addHook("preHandler", authenticate);

  const me = async (req: FastifyRequest) => (await db.select().from(employees).where(eq(employees.id, req.user.sub)))[0];
  const asked = async (req: FastifyRequest, q: unknown) => {
    try { return await checkAuthorize(req, strings(q) as AuthorizeQuery); } catch (e) {
      if (e instanceof OAuthError) throw new HttpError(400, e.message);
      throw e;
    }
  };
  /** Everyone's connections and activity: the owner, and people who manage permissions. */
  const seesAll = (req: FastifyRequest) => req.user.role === "owner" || !!req.user.managesPermissions;

  /** The Allow page: who's asking, who's signed in and to which company, whether they may, and what Claude will be able to see. */
  app.get("/request", async (req) => {
    const a = await asked(req, req.query);
    const e = await me(req);
    const [co] = await db.select({ name: companies.name, testOf: companies.testOfCompanyId }).from(companies).where(eq(companies.id, e.companyId));
    const access = { areas: req.user.areas ?? {}, managesPermissions: !!req.user.managesPermissions, claude: !!req.user.claude, claudeChanges: !!req.user.claudeChanges, claudeSends: !!req.user.claudeSends, sprayOriginal: !!req.user.sprayOriginal };
    const tools = toolsFor({ employee: e, access });
    const changes = changeToolsFor({ employee: e, access }, { asIfAllowed: true });
    return {
      app: appLabel(a.client.name, a.redirectUri), person: `${e.firstName} ${e.lastName}`.trim(), allowed: !!req.user.claude,
      // Which company Claude will see (a connection belongs to the company you're in when you click Allow).
      company: { name: co?.name ?? "", test: !!co?.testOf },
      server: mcpUrl(req), canSee: tools.map((t) => t.title), canChange: changes.filter((t) => !t.sends).map((t) => t.title), canSend: changes.filter((t) => t.sends).map((t) => t.title),
    };
  });
  app.post("/approve", async (req) => {
    const a = await asked(req, req.body);
    if (!req.user.claude) throw new HttpError(403, "Your Crewdesk access doesn't include Claude. Ask the owner to turn on Claude for you on Settings → Permissions.");
    const code = await issueCode(a, await me(req), { changes: !!req.user.claudeChanges, sends: !!req.user.claudeSends });
    return { redirect: backTo(req, a.redirectUri, { code, state: a.state }) };
  });
  app.post("/deny", async (req) => {
    const a = await asked(req, req.body);
    return { redirect: backTo(req, a.redirectUri, { error: "access_denied", error_description: "The person said no.", state: a.state }) };
  });

  /** Connected apps: your own, or everyone's for the owner and permission managers. */
  app.get("/connections", async (req) => {
    const where = [eq(oauthConnections.companyId, req.user.companyId), isNull(oauthConnections.revokedAt), ...(seesAll(req) ? [] : [eq(oauthConnections.employeeId, req.user.sub)])];
    const rows = await db.select({ c: oauthConnections, first: employees.firstName, last: employees.lastName, role: employees.role }).from(oauthConnections)
      .innerJoin(employees, eq(employees.id, oauthConnections.employeeId)).where(and(...where)).orderBy(desc(oauthConnections.createdAt));
    return {
      seesAll: seesAll(req), allowed: !!req.user.claude,
      connections: await Promise.all(rows.map(async ({ c, first, last, role }) => ({
        id: c.id, app: c.clientName, person: `${first} ${last}`.trim(), mine: c.employeeId === req.user.sub, connectedAt: c.createdAt, lastUsedAt: c.lastUsedAt,
        // What it can do now (look things up, make changes, or also send, each confirmed), and whether reconnecting would let it do more.
        ...abilityNow(c.scope, await accessOf({ id: c.employeeId, companyId: c.companyId, role })),
      }))),
    };
  });
  app.delete<{ Params: { id: string } }>("/connections/:id", async (req) => {
    const [c] = await db.select().from(oauthConnections).where(and(eq(oauthConnections.id, req.params.id), eq(oauthConnections.companyId, req.user.companyId)));
    if (!c) notFound("Connection");
    if (c.employeeId !== req.user.sub && !seesAll(req)) throw new HttpError(403, "You can only disconnect your own");
    await db.update(oauthConnections).set({ revokedAt: new Date(), revokedById: req.user.sub }).where(and(eq(oauthConnections.id, c.id), isNull(oauthConnections.revokedAt)));
    return { ok: true };
  });

  /** What connected apps did, newest first: yours, or everyone's for the owner and permission managers. */
  app.get<{ Querystring: { limit?: string } }>("/activity", async (req) => {
    const limit = Math.min(Math.max(Number(req.query.limit) || 100, 1), 500);
    const where = [eq(aiActivity.companyId, req.user.companyId), ...(seesAll(req) ? [] : [eq(aiActivity.employeeId, req.user.sub)])];
    const rows = await db.select({ a: aiActivity, first: employees.firstName, last: employees.lastName, app: oauthConnections.clientName }).from(aiActivity)
      .innerJoin(employees, eq(employees.id, aiActivity.employeeId)).leftJoin(oauthConnections, eq(oauthConnections.id, aiActivity.connectionId))
      .where(and(...where)).orderBy(desc(aiActivity.createdAt)).limit(limit);
    return rows.map(({ a, first, last, app }) => ({ id: a.id, at: a.createdAt, person: `${first} ${last}`.trim(), app: app ?? "Claude", tool: a.tool, input: a.input, ok: a.ok, summary: a.summary }));
  });
};

