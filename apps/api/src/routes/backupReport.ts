import { createHash, timingSafeEqual } from "node:crypto";
import type { FastifyPluginAsync } from "fastify";
import { z } from "zod";
import { recordBigcapitalReport } from "../lib/backupChecks";
import { HttpError, parse } from "../lib/errors";

/**
 * POST /backup-report: the Bigcapital droplet's nightly backup reports how it went (ops/bigcapital-backup/upload.mjs).
 * No sign-in: it carries the token set as BIGCAPITAL_BACKUP_TOKEN, and without that setting the route isn't there.
 */
const Report = z.object({
  source: z.literal("bigcapital"),
  trigger: z.enum(["nightly", "manual"]).default("nightly"),
  ok: z.boolean(),
  bytes: z.number().min(0).max(1e13).default(0),
  name: z.string().max(200).nullish(),
  notes: z.array(z.string().max(500)).max(20).default([]),
  tiers: z.array(z.string().max(20)).max(5).default([]),
  error: z.string().max(1000).nullish(),
});

const digest = (v: string) => createHash("sha256").update(v).digest();

const routes: FastifyPluginAsync = async (app) => {
  app.post("/", { config: { rateLimit: { max: 30, timeWindow: "1 hour" } } }, async (req) => {
    const want = process.env.BIGCAPITAL_BACKUP_TOKEN?.trim();
    if (!want) throw new HttpError(404, "Not found");
    const got = /^Bearer\s+(\S+)\s*$/i.exec(String(req.headers.authorization ?? ""))?.[1] ?? "";
    if (!got || !timingSafeEqual(digest(got), digest(want))) throw new HttpError(401, "That isn't the backup report token.");
    const body = parse(Report, req.body ?? {});
    const row = await recordBigcapitalReport({ ...body, name: body.name ?? null, error: body.error ?? null });
    return { recorded: true, id: row.id };
  });
};

export default routes;
