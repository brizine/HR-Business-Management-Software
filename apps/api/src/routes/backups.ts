import type { FastifyPluginAsync } from "fastify";
import { z } from "zod";
import { authenticate, requireRole } from "../lib/auth";
import { backupAll } from "../lib/backup";
import { backupRunning, backupStatus } from "../lib/backupChecks";
import { HttpError, parse } from "../lib/errors";

/**
 * Settings → Backups: how the nightly backup and its copies went, for admins in Customers & billing; Back up now
 * (optionally with a test restore), for the owner.
 */
const routes: FastifyPluginAsync = async (app) => {
  app.addHook("preHandler", authenticate);

  app.get("/", { preHandler: requireRole("admin", "customers") }, async () => backupStatus());

  /** Back up now: runs in the background (a few minutes); the page shows it running, then the result. */
  app.post("/run", { preHandler: requireRole("owner") }, async (req) => {
    const body = parse(z.object({ restoreTest: z.boolean().default(false) }), req.body ?? {});
    if (!process.env.BACKUP_PUBLIC_KEY) throw new HttpError(400, "Encrypted backups aren't set up on this server (BACKUP_PUBLIC_KEY).");
    if (backupRunning()) throw new HttpError(409, "A backup is already running.");
    void backupAll("manual", { restoreTest: body.restoreTest }).catch((err) => console.error("Back up now failed:", err));
    return { started: true };
  });
};

export default routes;
