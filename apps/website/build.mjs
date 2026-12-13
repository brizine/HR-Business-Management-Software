/**
 * Builds the website: every page in src/pages becomes a finished file, with the style sheet inside it and one
 * small script beside it. No packages are needed, only Node.
 *
 *   node build.mjs             the live site, into dist/  (stops while facts or photos are still outstanding)
 *   node build.mjs --preview   the preview Crewdesk serves at /site-preview/, into dist-preview/
 *   node build.mjs --preview --serve   the preview, then served at http://localhost:4321/site-preview/
 *   node build.mjs --preview --out <folder>   the preview, built somewhere else (the checks use a folder of their own)
 *
 * Settings (all optional):
 *   SITE_FACTS=off        don't ask Crewdesk for the company facts; use the site's own copy
 *   SITE_FACTS_FILE       a file holding the facts and open jobs, written by Crewdesk when it builds the preview itself
 *   SITE_FACTS_URL        where to ask (default: Crewdesk's public address)
 *   SITE_API              where the pages' forms send to (default: Crewdesk's public address; "/api" in the preview)
 *   SITE_COMPANY_ID       which company, for a Crewdesk that serves more than one
 *   SITE_ALLOW_PENDING=1  let the live build finish with facts or photos outstanding (never for a real launch)
 */
import { createHash } from "node:crypto";
import { cpSync, existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { dirname, extname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { esc, raw } from "./src/html.mjs";
import { layout } from "./src/layout.mjs";
import { SITE, loadFacts, loadJobs, loadTips } from "./src/site.mjs";

const here = dirname(fileURLToPath(import.meta.url));
const argv = process.argv.slice(2);
const args = new Set(argv);
const preview = args.has("--preview");
const base = preview ? "/site-preview" : "";
const outArg = argv.includes("--out") ? argv[argv.indexOf("--out") + 1] : null;
const dest = outArg ? resolve(outArg) : join(here, preview ? "dist-preview" : "dist");
// Built beside where it will live and swapped in at the end, so a page is never served half-written.
const out = `${dest}.new`;
const factsUrl = process.env.SITE_FACTS_URL || SITE.api;
const api = process.env.SITE_API || (preview ? "/api" : SITE.api);
const company = process.env.SITE_COMPANY_ID || undefined;
const off = process.env.SITE_FACTS === "off";

const file = process.env.SITE_FACTS_FILE || undefined;
const { facts, source } = await loadFacts({ api: factsUrl, company, off, file });
const { jobs, general, pictures: jobPictures, picturesMissing: jobPicturesMissing } = await loadJobs({ api: factsUrl, company, off, file });
const { tips, source: tipsFrom, pictures: tipPictures, picturesMissing } = await loadTips({ api: factsUrl, company, off, file });

// The style sheet goes inside every page; the script gets a name that changes when it does, so browsers can keep it for good.
const squeezeCss = (file) => readFileSync(join(here, file), "utf8").replace(/\/\*[\s\S]*?\*\//g, "").replace(/\s+/g, " ").replace(/\s*([{};,])\s*/g, "$1").replace(/;}/g, "}").replaceAll("__BASE__", base).trim();
const css = squeezeCss("src/styles.css");
// The instant estimate page's own styles, added to that page's one style sheet only.
const instantCss = squeezeCss("src/instant.css");
const squeeze = (file) => readFileSync(join(here, file), "utf8").split("\n").filter((l) => !/^\s*\/\//.test(l)).map((l) => l.replace(/^\s+/, "")).filter(Boolean).join("\n");
const named = (prefix, code) => `${prefix}.${createHash("sha256").update(code).digest("hex").slice(0, 10)}.js`;
const js = squeeze("src/app.js");
const script = named("app", js);
// The instant estimate page's own script (its map and steps), loaded on that page only.
const instantJs = squeeze("src/instant.js");
const instantScript = named("instant", instantJs);

const publicDir = join(here, "public");
const pending = { facts: [], photos: [] };
const shared = {
  site: SITE, facts, jobs, general, tips, preview, base, api, css, instantCss, script, instantScript, pending,
  // Tips kept in Crewdesk come in the order the office dragged them into: the site lists them as given.
  tipsOrdered: tipsFrom === "Crewdesk",
  year: new Date().getFullYear(),
  // When these pages were built: an answer from Crewdesk kept in the visitor's browser only counts when it is newer.
  builtAt: Date.now(),
  href: (path) => `${base}${path}`,
  hasPublic: (file) => existsSync(join(publicDir, file)),
};

// Every file in src/pages gives one page, a list of pages, or (as a function) the pages for what Crewdesk holds today.
const pages = [];
for (const file of readdirSync(join(here, "src/pages")).filter((f) => f.endsWith(".mjs")).sort()) {
  const mod = (await import(pathToFileURL(join(here, "src/pages", file)).href)).default;
  const made = typeof mod === "function" ? mod(shared) : mod;
  for (const p of Array.isArray(made) ? made : [made]) pages.push({ ...p, file });
}

rmSync(out, { recursive: true, force: true });
mkdirSync(out, { recursive: true });
if (existsSync(publicDir)) cpSync(publicDir, out, { recursive: true });
writeFileSync(join(out, script), js);
writeFileSync(join(out, instantScript), instantJs);
// The pictures the office put in its lawn tips, kept in the site itself.
for (const p of [...tipPictures, ...jobPictures]) { mkdirSync(dirname(join(out, p.file)), { recursive: true }); writeFileSync(join(out, p.file), p.data); }

const write = (path, text) => {
  const file = path === "/404/" ? join(out, "404.html") : join(out, path, "index.html");
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, text);
};
const render = (page) => {
  const ctx = { ...shared, page };
  const body = page.body(ctx);
  return layout(ctx, body);
};
for (const page of pages) write(page.path, render(page));

// The preview's list of everything still to settle, page by page.
if (preview) {
  const page = {
    path: "/review/", title: "Still to confirm | Pro Spray preview", description: "Facts to confirm and photos to come before the site goes live.", noindex: true,
    body: (ctx) => {
      const byPage = (list) => [...new Set(list.map((x) => x.page))].map((p) => [p, list.filter((x) => x.page === p)]);
      const name = (p) => pages.find((x) => x.path === p)?.h1 ?? p;
      return raw(`<div class="sec"><div class="wrap narrow">
<h1>Still to confirm</h1>
<p class="lead">Everything below came from the current website or was written new, and needs a yes from Pro Spray before the site goes live. Nothing here is public.</p>
<h2>Facts to confirm (${pending.facts.length})</h2>
${byPage(pending.facts).map(([p, items]) => `<h3><a href="${ctx.href(p)}">${esc(name(p))}</a></h3><ul>${items.map((f) => `<li><mark class="cf">${esc(f.text)}</mark>${f.note ? ` <span class="mute">${esc(f.note)}</span>` : ""}</li>`).join("")}</ul>`).join("\n")}
<h2>Photos to come (${pending.photos.length})</h2>
${byPage(pending.photos).map(([p, items]) => `<h3><a href="${ctx.href(p)}">${esc(name(p))}</a></h3><ul>${items.map((f) => `<li>${esc(f.want)} <span class="mute">${esc(f.size)} pixels or larger${f.file ? `, saved as ${esc(f.file)}` : ""}</span></li>`).join("")}</ul>`).join("\n")}
<h2>Where the company facts came from</h2>
<p>This build took the phone, address, hours, towns and the open or waiting-list state from ${esc(source)}.</p>
</div></div>`);
    },
  };
  // Rendering the review page must not count its own contents again.
  const before = { facts: pending.facts.length, photos: pending.photos.length };
  write(page.path, render(page));
  pending.facts.length = before.facts;
  pending.photos.length = before.photos;
}

// What search engines are told: every page meant to be found, and nothing at all from a preview.
const listed = pages.filter((p) => !p.noindex && p.path !== "/404/");
writeFileSync(join(out, "sitemap.xml"), `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${listed.map((p) => `  <url><loc>${SITE.url}${p.path}</loc></url>`).join("\n")}\n</urlset>\n`);
writeFileSync(join(out, "robots.txt"), preview ? "User-agent: *\nDisallow: /\n" : `User-agent: *\nAllow: /\n\nSitemap: ${SITE.url}/sitemap.xml\n`);
writeFileSync(join(out, "build.json"), JSON.stringify({
  mode: preview ? "preview" : "live", base, api, factsFrom: source, tipsFrom, tipPictures: tipPictures.length, tipPicturesLeftOut: picturesMissing, accepting: facts.accepting, script,
  pages: pages.map((p) => ({ path: p.path, title: p.title, noindex: !!p.noindex })),
  pending: { facts: pending.facts.length, photos: pending.photos.length },
}, null, 2));

console.log(`Website built (${preview ? "preview" : "live"}): ${pages.length} pages into ${dest}`);
console.log(`  company facts from ${source}; ${facts.accepting === "open" ? "taking new customers" : "waiting list"}; ${jobs.length} open job${jobs.length === 1 ? "" : "s"}; ${tips.length} lawn tip${tips.length === 1 ? "" : "s"} from ${tipsFrom}`);
if (jobPicturesMissing) console.log(`  ${jobPicturesMissing} picture${jobPicturesMissing === 1 ? "" : "s"} in the job postings could not be brought over and ${jobPicturesMissing === 1 ? "was" : "were"} left out`);
if (picturesMissing) console.log(`  ${picturesMissing} picture${picturesMissing === 1 ? "" : "s"} in the lawn tips could not be brought over and ${picturesMissing === 1 ? "was" : "were"} left out`);
console.log(`  outstanding: ${pending.facts.length} facts to confirm, ${pending.photos.length} photos to come`);
if (!preview && (pending.facts.length || pending.photos.length) && process.env.SITE_ALLOW_PENDING !== "1") {
  console.error("✖ The live site is not built while facts or photos are outstanding. See the preview's /review/ page for the list.");
  rmSync(out, { recursive: true, force: true });
  process.exit(1);
}
rmSync(`${dest}.old`, { recursive: true, force: true });
if (existsSync(dest)) renameSync(dest, `${dest}.old`);
renameSync(out, dest);
rmSync(`${dest}.old`, { recursive: true, force: true });

if (args.has("--serve")) {
  const types = { ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".png": "image/png", ".jpg": "image/jpeg", ".webp": "image/webp", ".svg": "image/svg+xml", ".woff2": "font/woff2", ".xml": "application/xml", ".txt": "text/plain; charset=utf-8", ".json": "application/json" };
  createServer((req, res) => {
    let path = decodeURIComponent(new URL(req.url, "http://x").pathname);
    if (base && !path.startsWith(`${base}/`)) { res.writeHead(302, { Location: `${base}/` }); return res.end(); }
    path = path.slice(base.length);
    if (path.includes("..")) { res.writeHead(400); return res.end(); }
    let file = join(dest, path);
    if (path.endsWith("/")) file = join(file, "index.html");
    if (!existsSync(file)) { res.writeHead(404, { "Content-Type": types[".html"] }); return res.end(readFileSync(join(dest, "404.html"))); }
    res.writeHead(200, { "Content-Type": types[extname(file)] ?? "application/octet-stream" });
    res.end(readFileSync(file));
  }).listen(4321, () => console.log(`Serving at http://localhost:4321${base}/`));
}
