import type { FastifyPluginAsync } from "fastify";
import { eq, sql } from "drizzle-orm";
import { db } from "../db";
import { customerMessageRecipients } from "../db/schema";
import { campaignLinkOk } from "../lib/channels";
import { receiveEmailEvent } from "../lib/customerMessages";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * An email sent to a list counts its own opens and clicks: an image in it (loaded when it's opened) and its links
 * (which pass through here on the way to where they go). Public: mail apps and browsers call these.
 */
export const campaignTrackRoutes: FastifyPluginAsync = async (app) => {
  const GIF = Buffer.from("R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7", "base64");
  const r = customerMessageRecipients;
  app.get<{ Params: { file: string } }>("/o/:file", async (req, reply) => {
    const id = req.params.file.replace(/\.gif$/, "");
    if (UUID.test(id)) await db.update(r).set({ openCount: sql`${r.openCount} + 1`, openedAt: sql`coalesce(${r.openedAt}, now())` }).where(eq(r.id, id)).catch(() => {});
    return reply.header("content-type", "image/gif").header("cache-control", "no-store, max-age=0").send(GIF);
  });
  app.get<{ Params: { id: string }; Querystring: { u?: string; s?: string } }>("/l/:id", async (req, reply) => {
    const { id } = req.params, url = req.query.u ?? "", sig = req.query.s ?? "";
    // Only links Crewdesk put in the email are followed: a made-up address goes nowhere.
    if (!UUID.test(id) || !campaignLinkOk(id, url, sig)) return reply.code(404).type("text/plain").send("This link isn't working any more.");
    // Someone who clicked has opened it, whether or not their mail app loaded the image.
    await db.update(r).set({ clickCount: sql`${r.clickCount} + 1`, clickedAt: sql`coalesce(${r.clickedAt}, now())`, openedAt: sql`coalesce(${r.openedAt}, now())` }).where(eq(r.id, id)).catch(() => {});
    return reply.header("cache-control", "no-store").redirect(url, 302);
  });
};

/**
 * The mail service (Postmark) reporting what happened to an email: delivered, bounced, marked as spam, or
 * unsubscribed there. No sign-in: the address itself is the secret, made for the company and shown only to its
 * admins. An address nobody made answers 403, which tells the mail service not to try that one again.
 */
export const emailEventRoutes: FastifyPluginAsync = async (app) => {
  app.post<{ Params: { token: string } }>("/postmark/:token", { bodyLimit: 1024 * 1024, config: { rateLimit: { max: 600, timeWindow: "1 minute" } } }, async (req, reply) => {
    const body = req.body && typeof req.body === "object" && !Array.isArray(req.body) ? (req.body as Record<string, unknown>) : {};
    const did = await receiveEmailEvent(req.params.token, body);
    if (did === "unknown") return reply.status(403).send({ error: "Not found" });
    return { ok: true };
  });
};
