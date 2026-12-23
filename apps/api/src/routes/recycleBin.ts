/** The recycle bin: what was deleted, for the owner to put back or delete for good. The owner only. */
import type { FastifyPluginAsync } from "fastify";
import { and, desc, eq, ilike, lt, or, sql } from "drizzle-orm";
import { z } from "zod";
import { binPurgeSchema } from "@crewdesk/shared";
import { db } from "../db";
import { recycleBin } from "../db/schema";
import { authenticate, requireOwner } from "../lib/auth";
import { parse } from "../lib/errors";
import { purgeBin, restoreFromBin } from "../lib/recycleBin";

const routes: FastifyPluginAsync = async (app) => {
  app.addHook("preHandler", authenticate);
  app.addHook("preHandler", requireOwner);

  /** Newest first, a page at a time: what it was, who deleted it and when. Never the copies themselves. */
  app.get("/", async (req) => {
    const q = parse(z.object({ kind: z.string().trim().max(60).optional(), q: z.string().trim().max(120).optional(), before: z.string().datetime().optional(), limit: z.coerce.number().int().min(1).max(200).default(100) }), req.query);
    const mine = eq(recycleBin.companyId, req.user.companyId);
    const like = q.q ? `%${q.q.replace(/[%_\\]/g, (m) => `\\${m}`)}%` : null;
    const where = and(mine, q.kind ? eq(recycleBin.kind, q.kind) : undefined,
      like ? or(ilike(recycleBin.label, like), ilike(recycleBin.detail, like), ilike(recycleBin.deletedByName, like)) : undefined,
      q.before ? lt(recycleBin.deletedAt, new Date(q.before)) : undefined);
    const items = await db.select({ id: recycleBin.id, kind: recycleBin.kind, label: recycleBin.label, detail: recycleBin.detail, deletedBy: recycleBin.deletedByName, deletedAt: recycleBin.deletedAt, rows: recycleBin.rows })
      .from(recycleBin).where(where).orderBy(desc(recycleBin.deletedAt), desc(recycleBin.id)).limit(q.limit + 1);
    const kinds = await db.select({ kind: recycleBin.kind, count: sql<number>`count(*)::int` }).from(recycleBin).where(mine).groupBy(recycleBin.kind).orderBy(recycleBin.kind);
    return { items: items.slice(0, q.limit), more: items.length > q.limit, kinds, total: kinds.reduce((n, k) => n + k.count, 0) };
  });

  /** Puts one back as it was. */
  app.post<{ Params: { id: string } }>("/:id/restore", async (req) => restoreFromBin(req.user.companyId, req.params.id));

  /** Deletes for good: the ticked ones, or everything (of one kind). There is no way back from this. */
  app.post("/purge", async (req) => ({ deleted: await purgeBin(req.user.companyId, parse(binPurgeSchema, req.body)) }));
};

export default routes;
