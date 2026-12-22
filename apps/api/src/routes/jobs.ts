import type { FastifyPluginAsync } from "fastify";
import { timingSafeEqual } from "node:crypto";
import { HttpError } from "../lib/errors";
import { runBackup } from "../lib/backup";
import { nightlyCheck, runScheduledChecks } from "../lib/jobs";
import { copyUploadsToBucket } from "../lib/storage";

/**
 * Lets a host's cron (e.g. SiteGround Site Tools > Devs > Cron Jobs) trigger
 * the scheduled checks with `curl -X POST -H "X-Jobs-Secret: …" https://…/api/jobs/run`.
 * A backstop for hosts that restart or pause the app process; the checks are
 * idempotent, so running them from both the timer and cron is harmless.
 */
function checkSecret(given: unknown) {
  const secret = process.env.JOBS_SECRET;
  const ok =
    !!secret && typeof given === "string" && given.length === secret.length && timingSafeEqual(Buffer.from(given), Buffer.from(secret));
  if (!ok) throw new HttpError(404, "Not found");
}

const routes: FastifyPluginAsync = async (app) => {
  app.post("/run", async (req) => {
    checkSecret(req.headers["x-jobs-secret"]);
    // The host's cron is a fallback: the app runs these itself every 5 minutes, so the cron only does when that has
    // stopped (or the app's timer is turned off). `?force=1` runs them anyway.
    const force = (req.query as { force?: string } | undefined)?.force === "1";
    const r = await runScheduledChecks(new Date(), { ifStalled: !force && process.env.DISABLE_SCHEDULER !== "true" });
    // The app's own timer had stopped (asleep, say): the night's backup too, if it's due and not made yet.
    if (!r.skipped) await nightlyCheck().catch((err) => console.error("Nightly backup from the cron failed:", err));
    return r;
  });

  /** Nightly encrypted database backup, for a host's cron. App Platform needs none: the server's own timer runs it (docs/deploy-digitalocean.md). */
  app.post("/backup", async (req) => {
    checkSecret(req.headers["x-jobs-secret"]);
    return runBackup();
  });

  /**
   * Moving uploaded files to the bucket (docs/deploy-digitalocean.md): copies every file in UPLOAD_DIR the bucket
   * doesn't have yet, in the background. Call again to see how far it got; once finished it shows that result
   * (`running: false`). `?again=1` copies once more.
   */
  app.post("/copy-uploads", async (req) => {
    checkSecret(req.headers["x-jobs-secret"]);
    try {
      return copyUploadsToBucket(undefined, { again: (req.query as { again?: string } | undefined)?.again === "1" });
    } catch (err) {
      throw new HttpError(400, err instanceof Error ? err.message : String(err));
    }
  });
};

export default routes;
