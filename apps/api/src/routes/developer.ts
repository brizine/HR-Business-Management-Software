import type { FastifyPluginAsync } from "fastify";
import { and, desc, eq } from "drizzle-orm";
import { apiKeyCreateSchema, webhookCreateSchema, webhookUpdateSchema } from "@crewdesk/shared";
import { db } from "../db";
import { apiActivity, apiKeys, webhookSubscriptions } from "../db/schema";
import { createKey, listKeys, revokeKey } from "../lib/apiKeys";
import { authenticate, requireRole } from "../lib/auth";
import { notFound, parse } from "../lib/errors";
import { newSigningSecret, recentDeliveries, retryDelivery, sealSecret, sendTest } from "../lib/webhooks";

/**
 * Settings → Integrations → API (admins): API keys (made here, shown once, revoked here), webhooks (add, change, turn
 * off, send a test, see deliveries and try one again), and the log of changes made with keys.
 */
const routes: FastifyPluginAsync = async (app) => {
  app.addHook("preHandler", authenticate);
  app.addHook("preHandler", requireRole("admin"));

  app.get("/keys", async (req) => listKeys(req.user.companyId));
  /** A new key: its full value comes back this once. It acts as you. */
  app.post("/keys", async (req) => {
    const b = parse(apiKeyCreateSchema, req.body);
    const { key, row } = await createKey({ companyId: req.user.companyId, employeeId: req.user.sub, name: b.name, scopes: b.scopes, expiresInDays: b.expiresInDays });
    return { key, id: row.id, prefix: row.prefix };
  });
  app.delete<{ Params: { id: string } }>("/keys/:id", async (req) => {
    if (!(await revokeKey(req.user.companyId, req.params.id, req.user.sub))) notFound("Key");
    return { ok: true };
  });

  app.get("/webhooks", async (req) => {
    const rows = await db.select().from(webhookSubscriptions).where(eq(webhookSubscriptions.companyId, req.user.companyId)).orderBy(desc(webhookSubscriptions.createdAt));
    const keys = await db.select({ id: apiKeys.id, name: apiKeys.name }).from(apiKeys).where(eq(apiKeys.companyId, req.user.companyId));
    return rows.map((s) => ({
      id: s.id, url: s.url, description: s.description, events: s.events, active: s.active, createdAt: s.createdAt, lastDeliveryAt: s.lastDeliveryAt, lastStatus: s.lastStatus,
      failingSince: s.failingSince, madeBy: s.keyId ? `API key "${keys.find((k) => k.id === s.keyId)?.name ?? "?"}"` : "Settings",
    }));
  });
  /** A new webhook: its signing secret comes back this once. */
  app.post("/webhooks", async (req) => {
    const b = parse(webhookCreateSchema, req.body);
    const secret = newSigningSecret();
    const [s] = await db.insert(webhookSubscriptions).values({ companyId: req.user.companyId, url: b.url, events: b.events, description: b.description ?? null, secret: sealSecret(secret), createdById: req.user.sub }).returning();
    return { id: s.id, secret };
  });
  app.put<{ Params: { id: string } }>("/webhooks/:id", async (req) => {
    const b = parse(webhookUpdateSchema, req.body);
    const [s] = await db.update(webhookSubscriptions).set({
      ...(b.url ? { url: b.url } : {}), ...(b.events ? { events: b.events } : {}), ...(b.description !== undefined ? { description: b.description } : {}),
      // Turning it back on starts it afresh (a failing streak is forgotten).
      ...(b.active !== undefined ? { active: b.active, ...(b.active ? { failingSince: null } : {}) } : {}),
    }).where(and(eq(webhookSubscriptions.id, req.params.id), eq(webhookSubscriptions.companyId, req.user.companyId))).returning();
    if (!s) notFound("Webhook");
    return { ok: true };
  });
  app.delete<{ Params: { id: string } }>("/webhooks/:id", async (req) => {
    const [s] = await db.delete(webhookSubscriptions).where(and(eq(webhookSubscriptions.id, req.params.id), eq(webhookSubscriptions.companyId, req.user.companyId))).returning();
    if (!s) notFound("Webhook");
    return { ok: true };
  });
  app.post<{ Params: { id: string } }>("/webhooks/:id/test", async (req) => {
    const [s] = await db.select({ id: webhookSubscriptions.id }).from(webhookSubscriptions).where(and(eq(webhookSubscriptions.id, req.params.id), eq(webhookSubscriptions.companyId, req.user.companyId)));
    if (!s) notFound("Webhook");
    return sendTest(req.user.companyId, s.id);
  });
  app.get<{ Params: { id: string } }>("/webhooks/:id/deliveries", async (req) => recentDeliveries(req.user.companyId, req.params.id));
  app.post<{ Params: { id: string } }>("/deliveries/:id/retry", async (req) => {
    const r = await retryDelivery(req.user.companyId, req.params.id);
    if (!r) notFound("Delivery");
    return r;
  });

  /** Changes made with API keys, newest first. */
  app.get("/activity", async (req) => {
    const rows = await db.select({ a: apiActivity, key: apiKeys.name }).from(apiActivity).innerJoin(apiKeys, eq(apiKeys.id, apiActivity.keyId))
      .where(eq(apiActivity.companyId, req.user.companyId)).orderBy(desc(apiActivity.createdAt)).limit(200);
    return rows.map(({ a, key }) => ({ id: a.id, at: a.createdAt, key, method: a.method, path: a.path, status: a.status }));
  });
};

export default routes;
