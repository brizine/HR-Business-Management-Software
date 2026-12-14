/**
 * Production entry: one process serves the website and the API (under /api)
 * on a single port, so a host like SiteGround needs just one Node.js app,
 * one domain and no cross-origin setup. Run `pnpm build` at the repo root
 * first, then `pnpm start`.
 */
import { existsSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import type { FastifyInstance } from "fastify";
import next from "next";
import { buildApp, maintenanceOn } from "./app";
import { db, pool } from "./db";
import { startScheduler } from "./lib/jobs";
import { whenLeader } from "./lib/leader";
import { storageWhere } from "./lib/storage";
import { flushNotifications } from "./lib/notify";
import { folderPath } from "./lib/paths";
import { setUpSitePreview } from "./lib/sitePreview";
import { cpuMark, recordRequest } from "./lib/cpuMeter";
import { previewFacts } from "./routes/website";

const apiDir = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const webDir = resolve(apiDir, "../web");

console.log("Starting Crewdesk: connecting to the database…");
// IDs use gen_random_uuid(), built into PostgreSQL 13+. Older servers need pgcrypto for it.
const { rows } = await pool.query<{ v: string }>("SELECT current_setting('server_version_num') AS v").catch((err: NodeJS.ErrnoException) => {
  // Say plainly what to check; the full error follows.
  const where = (() => { try { const u = new URL(process.env.DATABASE_URL ?? ""); return `${u.hostname}:${u.port || 5432}, database "${u.pathname.slice(1)}", user "${decodeURIComponent(u.username)}"`; } catch { return "the DATABASE_URL setting (it doesn't look like postgres://USER:PASSWORD@HOST:5432/DATABASE)"; } })();
  console.error(`\n✖ Couldn't connect to the database at ${where}.`);
  console.error(err.code === "28P01" ? "  The password was refused: check the password in DATABASE_URL (write @ : / as %40 %3A %2F)." : err.code === "3D000" ? "  That database doesn't exist: check its name in DATABASE_URL." : err.code === "ECONNREFUSED" ? "  Nothing answered there: check the host and port in DATABASE_URL (SiteGround shows them under PostgreSQL)." : "  Check DATABASE_URL.");
  throw err;
});
if (Number(rows[0].v) < 130000) {
  await pool.query("CREATE EXTENSION IF NOT EXISTS pgcrypto").catch((err) => {
    throw new Error(`PostgreSQL ${rows[0].v} needs the pgcrypto extension; ask your host to enable it (${err.message})`);
  });
}

console.log(`Connected to PostgreSQL ${Math.floor(Number(rows[0].v) / 10000)}. Updating database tables…`);
// Bring the database schema up to date on every start, so deploys need no shell access.
await migrate(db, { migrationsFolder: resolve(apiDir, "drizzle") });

console.log("Database is up to date. Starting the website…");
const app = await buildApp({ prefix: "/api" });

if (!existsSync(resolve(webDir, ".next/BUILD_ID"))) {
  throw new Error(`No web build found in ${webDir}/.next. Run "pnpm build" at the repo root before "pnpm start".`);
}
const web = next({ dev: false, dir: webDir });
await web.prepare();
const handle = web.getRequestHandler();

// The new public website's preview, at /site-preview/ (see lib/sitePreview.ts). Its address is more exact than
// the catch-all below, so these pages never reach Next.js.
const sitePreview = setUpSitePreview({ facts: previewFacts });
await app.register(sitePreview.routes);

await app.register(async (site: FastifyInstance) => {
  // Hand Next.js the raw, unread request body.
  site.removeAllContentTypeParsers();
  site.addContentTypeParser("*", (_req, _payload, done) => done(null));
  // Not OPTIONS: @fastify/cors already answers preflight requests for every path.
  site.route({ method: ["GET", "HEAD", "POST", "PUT", "PATCH", "DELETE"], url: "/*", handler: async (req, reply) => {
    if (req.url === "/api" || req.url.startsWith("/api/")) {
      return reply.status(404).send({ error: "Not found" });
    }
    reply.hijack();
    const mark = cpuMark();
    await handle(req.raw, reply.raw);
    const done = cpuMark();
    recordRequest(webKind(req.url, req.headers), done.cpu - mark.cpu, done.at - mark.at);
  } });
});

/** Where the keep-alive asks (the app's own address online), or nothing off a live https address. */
function keepAliveUrl(): string | null {
  // Off unless asked for: on SiteGround the hosting plan's CPU count rose about fivefold while it ran (14 Dec 2026),
  // though Crewdesk's own processor time stayed near 40 seconds an hour.
  if (process.env.KEEP_ALIVE !== "on") return null;
  if (process.env.KEEP_ALIVE_URL) return process.env.KEEP_ALIVE_URL;
  const web = process.env.WEB_URL ?? "";
  return web.startsWith("https://") ? `${web.replace(/\/$/, "")}/api/ping` : null;
}

/** The kind of website request, for the processor-time list on /api/health. */
function webKind(url: string, headers: Record<string, unknown>) {
  if (url.startsWith("/_next/static/")) return "web: script and style files";
  if (url.startsWith("/_next/image")) return "web: resized pictures";
  if (headers["rsc"] || url.startsWith("/_next/data/")) return "web: page data (moving between pages)";
  return "web: pages";
}

// PORT is normally a number; some hosts hand the app a socket file path instead, so accept both.
const rawPort = (process.env.PORT ?? "3000").trim();
const socketPath = /^\d+$/.test(rawPort) ? null : rawPort;
const port = socketPath ? 0 : Number(rawPort);
console.log(socketPath ? `Listening on socket ${socketPath}` : `Listening on port ${port}`);
try {
  await app.listen(socketPath ? { path: socketPath } : { port, host: process.env.HOST ?? "0.0.0.0" });
} catch (err) {
  if ((err as NodeJS.ErrnoException).code !== "EADDRINUSE") throw err;
  // Usually Crewdesk is already running in another terminal (Codespaces starts one by itself).
  console.error(`\n✖ Port ${port} is already in use, so Crewdesk is probably already running in another terminal.`);
  console.error(`  Use that one, or stop every copy with:  pkill -f apps/api/dist/   and start again.\n`);
  process.exit(1);
}
// Where files are kept, so the deployment log shows the full path of the uploads folder.
console.log(process.env.S3_BUCKET
  ? `Uploaded documents are stored in the "${process.env.S3_BUCKET}" bucket${process.env.UPLOAD_DIR ? ` (moving from ${folderPath(process.env.UPLOAD_DIR)}: ${storageWhere()})` : ""}.`
  : `Uploaded documents are stored in ${folderPath(process.env.UPLOAD_DIR ?? "./uploads")}`);
console.log(`\n✔ Crewdesk is running on ${socketPath ? `socket ${socketPath}` : `port ${port}`}.${process.env.CODESPACES ? " Open the Ports tab and click the globe next to port " + port + "." : ""}\n`);

// The timers (reminders, scheduled texts and emails, checks, the nightly backup) run in one copy only, the one that
// holds the database lock (lib/leader.ts): while a host runs the new version beside the old, the new one waits.
// While moving servers (MAINTENANCE=on) they stay off here: anything they'd send after the last backup would be sent
// again by the new server.
let timer: NodeJS.Timeout | null = null;
if (maintenanceOn()) console.log("Moving servers (MAINTENANCE=on): read-only, and the timers are off.");
const releaseTimers = process.env.DISABLE_SCHEDULER === "true" || maintenanceOn() ? null : whenLeader(() => {
  console.log("This copy runs the timers (reminders, scheduled texts and emails, checks, backups).");
  timer = startScheduler();
});
// SiteGround stops a Node app that has had no request for about half a minute and starts it again on the next one.
// Each start costs the hosting plan a few dozen CPU seconds (npm, Node, the website, the database check), so an
// office screen checking in once a minute meant about 60 starts an hour. A small request to itself every 15 seconds
// keeps it running, as Crewdesk expects to be (its timers run the reminders and checks). Off unless KEEP_ALIVE=on:
// on SiteGround the plan's CPU count went up, not down, while it ran. KEEP_ALIVE_URL points it somewhere else.
const keepAlive = keepAliveUrl();
if (keepAlive) setInterval(() => { fetch(keepAlive, { headers: { "user-agent": "crewdesk-keep-alive" }, signal: AbortSignal.timeout(10_000) }).catch(() => {}); }, 15_000).unref();
// The deploy built the preview with the site's own copy of the facts; build it again with this company's.
void sitePreview.rebuild();

for (const signal of ["SIGINT", "SIGTERM"] as const) {
  process.on(signal, async () => {
    if (timer) clearInterval(timer);
    await releaseTimers?.();
    await app.close();
    await flushNotifications();
    await pool.end();
    process.exit(0);
  });
}
