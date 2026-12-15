/**
 * The website preview. The new public site is plain pages built by apps/website; until it has an address of
 * its own, Crewdesk serves that build at /site-preview/ (hidden from search engines) so the owner can read
 * it on any phone. Crewdesk also builds it again with its own facts, so a change on Marketing → Website
 * shows in the preview without a deploy.
 */
import { execFile } from "node:child_process";
import { createReadStream, existsSync, mkdirSync, mkdtempSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, extname, join, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import type { FastifyPluginAsync } from "fastify";

const TYPES: Record<string, string> = {
  ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".css": "text/css; charset=utf-8", ".json": "application/json; charset=utf-8",
  ".xml": "application/xml; charset=utf-8", ".txt": "text/plain; charset=utf-8", ".png": "image/png", ".jpg": "image/jpeg", ".jpeg": "image/jpeg",
  ".webp": "image/webp", ".avif": "image/avif", ".svg": "image/svg+xml", ".ico": "image/x-icon", ".gif": "image/gif",
  ".woff2": "font/woff2",
};

/** What the builder is handed: the facts as the site's own request for them would answer, and the open jobs. */
export type SiteFacts = {
  info: unknown; jobs: unknown[];
  /** The "next available position" line (the My Next Career button) while it is on. */
  general?: unknown | null;
  /** The office's lawn tips; null while the site should use its own. */
  tips?: unknown[] | null;
  /** The pictures those tips use (kept in Crewdesk): written beside the facts, for the build to put in the site. */
  pictures?: { id: string; type: string; data: Buffer }[];
};
const PICTURE_EXT: Record<string, string> = { "image/jpeg": "jpg", "image/png": "png", "image/gif": "gif" };

export type SitePreviewOptions = {
  /** The folder holding the website project (the one with build.mjs). Found beside the API when not given. */
  websiteDir?: string;
  /** Where the built preview is kept. Defaults to dist-preview inside the website project. */
  dir?: string;
  /** Crewdesk's facts for the site. Without it the preview is only ever what the deploy built. */
  facts?: () => Promise<SiteFacts | null>;
  /** A view of a page older than this starts a fresh build behind it. */
  staleMs?: number;
  log?: (message: string) => void;
};

/** apps/website, found by walking up from this file (it sits in apps/api/src/lib, or bundled in apps/api/dist). */
export function findWebsiteDir(from = dirname(fileURLToPath(import.meta.url))): string | null {
  for (let dir = from, i = 0; i < 6; i++, dir = dirname(dir)) {
    const here = join(dir, "website");
    if (existsSync(join(here, "build.mjs"))) return here;
  }
  return null;
}

export function createSitePreview(opts: SitePreviewOptions = {}) {
  const websiteDir = opts.websiteDir ?? process.env.WEBSITE_DIR ?? findWebsiteDir();
  const dir = resolve(opts.dir ?? (websiteDir ? join(websiteDir, "dist-preview") : "dist-preview"));
  const staleMs = opts.staleMs ?? 60_000;
  const log = opts.log ?? ((m: string) => console.log(m));
  let builtAt = Date.now();
  let running: Promise<boolean> | null = null;
  let next: Promise<boolean> | null = null;

  /**
   * Builds the preview with Crewdesk's facts as they are now. One build at a time: a request made while one runs
   * gets the build after it (the one under way may have read the facts before the change that asked for this).
   */
  function rebuild(): Promise<boolean> {
    if (!websiteDir || !opts.facts) return Promise.resolve(false);
    if (running) return (next ??= running.then(() => { next = null; return build(); }));
    return build();
  }
  /** The build every change asked for so far is in: what a page view waits for. */
  const settled = () => next ?? running;

  function build(): Promise<boolean> {
    // Only called once rebuild() has seen both.
    const facts = opts.facts!, site = websiteDir!;
    running = (async () => {
      const scratch = mkdtempSync(join(tmpdir(), "site-facts-"));
      try {
        const file = join(scratch, "facts.json");
        const { pictures = [], ...rest } = (await facts()) ?? { info: { enabled: false }, jobs: [] };
        const pictureDir = join(scratch, "pictures");
        mkdirSync(pictureDir);
        for (const p of pictures) if (/^[0-9a-f-]{36}$/i.test(p.id) && PICTURE_EXT[p.type]) writeFileSync(join(pictureDir, `${p.id.toLowerCase()}.${PICTURE_EXT[p.type]}`), p.data);
        writeFileSync(file, JSON.stringify({ ...rest, pictureDir }));
        await new Promise<void>((done, fail) => {
          execFile(process.execPath, [join(site, "build.mjs"), "--preview", "--out", dir], { env: { ...process.env, SITE_FACTS_FILE: file, SITE_API: "/api", SITE_COMPANY_ID: "" }, timeout: 60_000 },
            (err, _out, stderr) => (err ? fail(new Error(stderr.trim() || err.message)) : done()));
        });
        return true;
      } catch (e) {
        // The pages already built stay up; the next view tries again.
        log(`The website preview could not be rebuilt: ${(e as Error).message}`);
        return false;
      } finally {
        rmSync(scratch, { recursive: true, force: true });
        builtAt = Date.now();
        running = null;
      }
    })();
    return running;
  }

  const routes: FastifyPluginAsync = async (app) => {
    app.get("/site-preview", async (_req, reply) => reply.redirect("/site-preview/"));
    app.route<{ Params: { "*": string } }>({ method: ["GET", "HEAD"], url: "/site-preview/*", handler: async (req, reply) => {
      // Never for search engines, whatever a page's own marks say.
      reply.header("X-Robots-Tag", "noindex, nofollow");
      const asked = req.params["*"] ?? "";
      // A page asked for while the preview is being rebuilt (the office has just changed something) waits for the
      // new one: a build takes well under a second. Never for long, though: the page there is better than none.
      const busy = /(^|\/)$|\.html$/.test(asked) ? settled() : null;
      if (busy) await Promise.race([busy, new Promise((done) => setTimeout(done, 8000))]);
      let file = resolve(dir, asked);
      const inside = file === dir || file.startsWith(dir + sep);
      if (inside && existsSync(file) && statSync(file).isDirectory()) {
        if (asked !== "" && !asked.endsWith("/")) return reply.redirect(`/site-preview/${asked}/`);
        file = join(file, "index.html");
      }
      if (!inside || asked.includes("\0") || !existsSync(file) || !statSync(file).isFile()) {
        const missing = join(dir, "404.html");
        reply.code(404).header("Cache-Control", "no-store");
        if (!existsSync(missing)) return reply.type("text/plain; charset=utf-8").send("The website preview has not been built yet. It is built with each Crewdesk update.");
        return reply.type(TYPES[".html"]).send(req.method === "HEAD" ? "" : createReadStream(missing));
      }
      const ext = extname(file).toLowerCase();
      // A page is always asked for again, so a change shows at once; the script's name changes when it does, so it can be kept.
      // The typefaces do not change either; a week saves every later page fetching them again.
      reply.header("Cache-Control", ext === ".html" ? "no-cache" : /^app\.[0-9a-f]+\.js$/.test(asked) ? "public, max-age=31536000, immutable" : ext === ".woff2" ? "public, max-age=604800" : "public, max-age=3600");
      reply.type(TYPES[ext] ?? "application/octet-stream").header("Content-Length", statSync(file).size);
      if (ext === ".html" && Date.now() - builtAt > staleMs) void rebuild();
      return reply.send(req.method === "HEAD" ? "" : createReadStream(file));
    } });
  };

  return { dir, websiteDir, routes, rebuild, settled };
}

let current: ReturnType<typeof createSitePreview> | null = null;

/** Sets up the preview Crewdesk serves (the production server does this once, at start). */
export function setUpSitePreview(opts: SitePreviewOptions = {}) {
  current = createSitePreview(opts);
  return current;
}

/** Called when something the site shows has changed: builds the preview again, if this Crewdesk serves one, and asks for the live site to be built again. */
export function refreshSitePreview(): void {
  void current?.rebuild();
  requestLiveRebuild();
}

/**
 * The live website (www.prospray.net, built by Cloudflare Pages from the repo) has the lawn tips and the company
 * facts written into its pages when it's built. SITE_DEPLOY_HOOK is that Pages project's deploy hook (a secret
 * address): a minute after the last change here, Crewdesk asks it for a new build, so a run of edits makes one
 * build. The address is never logged. Without it nothing is asked; the open/waiting-list switch and job openings
 * don't need it, since the pages read those from Crewdesk as they open.
 */
export const LIVE_REBUILD_DELAY_MS = 60_000;
let liveTimer: ReturnType<typeof setTimeout> | null = null;
export function requestLiveRebuild(hook = process.env.SITE_DEPLOY_HOOK?.trim(), delayMs = LIVE_REBUILD_DELAY_MS): boolean {
  if (!hook) return false;
  if (liveTimer) clearTimeout(liveTimer);
  liveTimer = setTimeout(() => {
    liveTimer = null;
    fetch(hook, { method: "POST", signal: AbortSignal.timeout(15_000) })
      .then((res) => { if (!res.ok) console.warn(`The live website's rebuild wasn't accepted (HTTP ${res.status}).`); })
      .catch((err: Error) => console.warn(`Couldn't ask for the live website's rebuild: ${err.message}`));
  }, delayMs);
  liveTimer.unref?.();
  return true;
}
