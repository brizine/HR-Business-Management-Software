/**
 * Checks the built website against the rules it was planned to: one main heading a page, a title of its own
 * under 60 characters, every link landing somewhere, pages light enough for a phone on a slow connection,
 * every box on a form labelled, nothing a search engine should not see.
 *
 *   node check.mjs    builds the preview and the live site into a scratch folder, then checks both
 */
import { spawn, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { SITE } from "./src/site.mjs";
import { OLD_UPLOADS, PHOTOS } from "./src/photos.mjs";
import { FORM_SERVICES } from "./src/services.mjs";
import { REDIRECTS, cloudflareRules, htaccess } from "./old-domain.mjs";

const here = dirname(fileURLToPath(import.meta.url));
const scratch = mkdtempSync(join(tmpdir(), "site-check-"));
const problems = [];
const bad = (where, what) => problems.push(`${where}: ${what}`);

/** The plan's limits for one page on a phone. */
const MAX_BYTES = 350 * 1024;
const MAX_FILES = 20;
const MAX_TITLE = 60;
const MAX_DESCRIPTION = 180;

const build = (flags, env = {}) => spawnSync(process.execPath, [join(here, "build.mjs"), ...flags], { env: { ...process.env, SITE_FACTS: "off", SITE_FACTS_FILE: "", ...env }, encoding: "utf8" });
const unescape = (s) => s.replace(/&quot;/g, '"').replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&amp;/g, "&");
const attr = (tag, name) => (tag.match(new RegExp(`\\s${name}="([^"]*)"`)) ?? [])[1];
const tags = (page, name) => page.match(new RegExp(`<${name}\\b[^>]*>`, "g")) ?? [];

function checkSite(dir, { preview }) {
  const info = JSON.parse(readFileSync(join(dir, "build.json"), "utf8"));
  const base = info.base;
  const fileFor = (path) => (path === "/404/" ? join(dir, "404.html") : join(dir, path, "index.html"));
  const titles = new Map();
  const pagePaths = new Set(info.pages.map((p) => p.path));

  for (const p of [...info.pages, ...(preview ? [{ path: "/review/", noindex: true, own: true }] : [])]) {
    const where = `${preview ? "preview" : "live"} ${p.path}`;
    const file = fileFor(p.path);
    if (!existsSync(file)) { bad(where, "was not built"); continue; }
    const page = readFileSync(file, "utf8");

    // Head: a title of its own, a description, the address Google should keep, and the keep-out mark where it belongs.
    const title = unescape((page.match(/<title>([^<]*)<\/title>/) ?? [])[1] ?? "");
    if (!title) bad(where, "has no title");
    if (title.length > MAX_TITLE) bad(where, `title is ${title.length} characters (limit ${MAX_TITLE}): ${title}`);
    if (titles.has(title)) bad(where, `shares its title with ${titles.get(title)}`);
    titles.set(title, p.path);
    const description = unescape(attr((page.match(/<meta name="description"[^>]*>/) ?? [""])[0], "content") ?? "");
    if (!p.noindex && (description.length < 50 || description.length > MAX_DESCRIPTION)) bad(where, `description is ${description.length} characters (50 to ${MAX_DESCRIPTION})`);
    const canonical = attr((page.match(/<link rel="canonical"[^>]*>/) ?? [""])[0], "href");
    if (!p.own && canonical !== `${SITE.url}${p.path === "/404/" ? "/" : p.path}`) bad(where, `canonical address is ${canonical}`);
    const hidden = /<meta name="robots" content="noindex, nofollow">/.test(page);
    if (hidden !== (preview || !!p.noindex)) bad(where, hidden ? "is hidden from search engines and should not be" : "should be hidden from search engines");
    if (!/<html lang="en"/.test(page)) bad(where, "does not say what language it is in");
    // Open or waiting list: the page says when it was built, and an answer kept in the browser counts only when it is newer.
    // (A kept answer that outlived a flip of the switch made the switch look broken.)
    if (!/<html [^>]*\sdata-built="\d{13}"/.test(page)) bad(where, "does not say when it was built");
    if (!/k\.at>\+d\.getAttribute\("data-built"\)/.test(page)) bad(where, "applies a kept open-or-waiting-list answer without checking it is newer than the page");
    if (!/<meta name="viewport" content="width=device-width, initial-scale=1">/.test(page)) bad(where, "has no phone viewport");

    // One main heading.
    const h1 = (page.match(/<h1\b/g) ?? []).length;
    if (h1 !== 1) bad(where, `has ${h1} main headings`);

    // One style sheet (inside the page), at most two script files, nothing from another site except analytics.
    if ((page.match(/<style\b/g) ?? []).length !== 1) bad(where, "should carry exactly one style sheet");
    if (/<link[^>]+rel="stylesheet"/.test(page)) bad(where, "loads a style sheet from a file");
    const scripts = tags(page, "script").map((t) => attr(t, "src")).filter(Boolean);
    if (scripts.length > 2) bad(where, `loads ${scripts.length} scripts (limit 2)`);

    // Links inside the site land on a page or a file that exists; a link to a place on the page finds it.
    const files = new Set();
    for (const t of tags(page, "a")) {
      const href = attr(t, "href");
      if (href == null) { bad(where, `a link has no address: ${t}`); continue; }
      if (href === "" || href === "sms:" || href === "tel:") {
        // The Text button's number is filled in by the page when Crewdesk has one; an empty phone link is a mistake.
        if (!(href === "sms:" && /data-text-link/.test(t))) bad(where, `a link goes nowhere: ${t}`);
        continue;
      }
      if (href.startsWith("#")) { if (!new RegExp(`\\sid="${href.slice(1)}"`).test(page)) bad(where, `links to ${href}, which is not on the page`); continue; }
      if (/^(https?:|tel:|sms:|mailto:)/.test(href)) continue;
      if (!href.startsWith(`${base}/`)) { bad(where, `link ${href} does not start with the site's address`); continue; }
      const [path] = href.slice(base.length).split("#");
      if (path.endsWith("/")) { if (!pagePaths.has(path) && !(preview && path === "/review/")) bad(where, `links to ${path}, which is not a page`); }
      else if (!existsSync(join(dir, path))) bad(where, `links to ${path}, which is not a file`);
    }

    // Pictures say how big they are (so the page does not jump) and what they show. A picture is the site's
    // own, or one of the current website's photos that has not been brought over yet (the build counts those,
    // and the live site is not built while any are left).
    // The weight is what a phone fetches before anything is scrolled: the page, its script, the typefaces and
    // the pictures at the top. Pictures further down wait until they are scrolled to.
    let bytes = statSync(file).size;
    for (const src of scripts.filter((s) => s.startsWith(`${base}/`))) files.add(src.slice(base.length));
    for (const font of new Set(page.match(/fonts\/[a-z-]+\.woff2/g) ?? [])) files.add(`/${font}`);
    const later = new Set();
    for (const t of tags(page, "img")) {
      for (const need of ["width", "height", "alt"]) if (attr(t, need) == null) bad(where, `a picture has no ${need}: ${t}`);
      const src = attr(t, "src") ?? "";
      const lazy = attr(t, "loading") === "lazy";
      if (src.startsWith(`${base}/`)) (lazy ? later : files).add(src.slice(base.length));
      else if (!src.startsWith(OLD_UPLOADS)) bad(where, `a picture comes from somewhere else: ${src}`);
    }
    for (const f of later) if (!existsSync(join(dir, f))) bad(where, `uses ${f}, which is not there`);
    for (const f of files) {
      if (!existsSync(join(dir, f))) bad(where, `uses ${f}, which is not there`);
      else bytes += statSync(join(dir, f)).size;
    }
    if (bytes > MAX_BYTES) bad(where, `weighs ${Math.round(bytes / 1024)} KB with its files (limit ${MAX_BYTES / 1024})`);
    if (files.size + 1 > MAX_FILES) bad(where, `needs ${files.size + 1} files (limit ${MAX_FILES})`);

    // Every box on a form has a label, and the boxes a phone can fill in say what they are.
    const labelled = new Set((page.match(/<label\b[^>]*\sfor="([^"]+)"/g) ?? []).map((l) => attr(l, "for")));
    for (const t of [...tags(page, "input"), ...tags(page, "textarea")]) {
      const id = attr(t, "id");
      if (!id || !labelled.has(id)) bad(where, `a form box has no label: ${t}`);
    }
    for (const [name, fill] of [["firstName", "given-name"], ["lastName", "family-name"], ["street", "address-line1"], ["zip", "postal-code"], ["phone", "tel"], ["email", "email"]]) {
      for (const t of tags(page, "input").filter((x) => attr(x, "name") === name)) {
        if (attr(t, "autocomplete") !== fill) bad(where, `a ${name} box should say autocomplete="${fill}"`);
      }
    }
    // A page may carry several forms: no two things on it share an id, and every form says what it is for.
    const ids = (page.match(/\sid="[^"]+"/g) ?? []).map((m) => m.slice(5, -1));
    for (const id of new Set(ids.filter((x, i) => ids.indexOf(x) !== i))) bad(where, `two things on the page share the id ${id}`);
    const known = new Set(FORM_SERVICES.map((s) => s.key));
    for (const t of tags(page, "form")) {
      const request = /\sdata-form\b/.test(t);
      if (!request && !/\sdata-apply-form\b/.test(t) && !/\sdata-ie-form\b/.test(t)) bad(where, `a form does not say where it sends: ${t}`);
      if (request && !["estimate", "message", "account", "start"].includes(attr(t, "data-kind"))) bad(where, `a form is of a kind Crewdesk does not take: ${t}`);
      const service = attr(t, "data-service");
      if (service && !known.has(service)) bad(where, `a form is about ${service}, which is not in src/services.mjs`);
    }
    for (const t of tags(page, "input").filter((x) => attr(x, "name") === "services")) {
      if (!known.has(attr(t, "value"))) bad(where, `the form offers ${attr(t, "value")}, which is not in src/services.mjs`);
    }

    // What Google is told in its own format has to parse.
    for (const block of page.match(/<script type="application\/ld\+json">[\s\S]*?<\/script>/g) ?? []) {
      try { JSON.parse(block.replace(/^<script[^>]*>/, "").replace(/<\/script>$/, "")); } catch { bad(where, "carries business details Google cannot read"); }
    }

    // Wording: no promise that a treatment is safe, anywhere outside the carried-over policies; no pop-ups.
    const words = page.replace(/<script[\s\S]*?<\/script>|<style[\s\S]*?<\/style>/g, "").replace(/<[^>]+>/g, " ");
    if (!["/privacy/", "/terms/"].includes(p.path) && /\bsafe(ly|r|st)?\b|\bharmless\b|\bnon-?toxic\b/i.test(words)) bad(where, "says a treatment is safe; say what is applied and when to go back on the lawn instead");
    if (/<dialog\b|class="[^"]*\b(modal|popup)\b/.test(page)) bad(where, "has a pop-up");
    if (!preview && /class="(cf|pv|pv-note|ph)"/.test(page)) bad(where, "still shows a preview mark");
  }

  // The instant estimate: its page carries its own script and styles (and no other page does), every estimate form
  // offers it first while it's on, and the bottom bar's Free Estimate button can be sent to it.
  const where = `${preview ? "preview" : "live"} instant estimate`;
  const iePage = readFileSync(fileFor("/instant-estimate/"), "utf8");
  if (!/<script src="[^"]*\/instant\.[0-9a-f]{10}\.js" defer><\/script>/.test(iePage)) bad(where, "does not load its own script");
  if (!iePage.includes(".ie-map{") || !/data-instant\b/.test(iePage) || !/data-ie-form\b/.test(iePage)) bad(where, "is missing its map, steps or details form");
  for (const step of ["address", "shade", "details", "held"]) if (!iePage.includes(`data-step="${step}"`)) bad(where, `has no ${step} step`);
  for (const p of info.pages.filter((x) => x.path !== "/instant-estimate/")) {
    const page = readFileSync(fileFor(p.path), "utf8");
    if (/instant\.[0-9a-f]{10}\.js/.test(page) || page.includes(".ie-map{")) bad(where, `${p.path} carries the instant estimate page's own script or styles`);
    for (const form of page.match(/<form class="form[^"]*"[^>]*data-kind="estimate"[\s\S]*?<\/form>/g) ?? []) {
      if (!form.includes(`<div class="ie-cta when-instant">`) || !form.includes(`href="${base}/instant-estimate/"`)) bad(where, `${p.path} has an estimate form that doesn't offer the instant estimate`);
    }
    if (p.path !== "/404/" && !/<a class="btn bar-est" data-est-link /.test(page)) bad(where, `${p.path}'s Free Estimate button can't follow the switch`);
  }

  // The page list for search engines, and the keep-out file.
  const sitemap = readFileSync(join(dir, "sitemap.xml"), "utf8");
  for (const p of info.pages) {
    const listed = sitemap.includes(`<loc>${SITE.url}${p.path}</loc>`);
    if (listed !== (!p.noindex && p.path !== "/404/")) bad(`${preview ? "preview" : "live"} sitemap`, `${p.path} ${listed ? "should not be listed" : "is missing"}`);
  }
  const robots = readFileSync(join(dir, "robots.txt"), "utf8");
  if (preview ? !/Disallow: \/\s/.test(robots) : !/Allow: \//.test(robots) || !robots.includes(`${SITE.url}/sitemap.xml`)) bad(`${preview ? "preview" : "live"} robots.txt`, "says the wrong thing to search engines");
  return info;
}

try {
  // 1. The preview, with the site's own copy of the facts.
  const previewDir = join(scratch, "preview");
  let r = build(["--preview", "--out", previewDir]);
  if (r.status !== 0) bad("preview", `did not build:\n${r.stderr || r.stdout}`);
  else {
    const info = checkSite(previewDir, { preview: true });
    for (const path of ["/", "/about/", "/services/", "/eco-lawn-service/", "/grub-control/", "/flea-tick-control/", "/mole-cricket-control/", "/core-aeration/", "/soil-test/", "/contact/", "/employment/", "/weed-control/", "/lawn-fertilization/", "/service-area/", "/free-estimate/", "/lawn-tips/", "/privacy/", "/terms/", "/thank-you/", "/404/"]) {
      if (!info.pages.some((p) => p.path === path)) bad("preview", `the launch page ${path} is missing`);
    }
    // The home page follows the company's own: its menu, and its services in its order.
    const home = readFileSync(join(previewDir, "index.html"), "utf8");
    const order = (list) => list.map((text) => home.indexOf(text));
    const nav = home.slice(home.indexOf('<nav class="nav"'), home.indexOf("</nav>")).replace(/<ul class="sub">[\s\S]*?<\/ul>/g, "");
    const menu = [...nav.matchAll(/>([^<>]+)<\/a>/g)].map((m) => m[1]).join(", ");
    if (menu !== "About, Services, Lawn Tips, Contact Us, Employment") bad("preview /", `the menu is not About, Services, Lawn Tips, Contact Us, Employment (it is ${menu})`);
    if (!/class="btn-login" href="[^"]+" rel="noopener">My Account<\/a>/.test(home) || home.indexOf(">My Account</a>") < home.indexOf("</nav>")) bad("preview /", "the My Account button does not follow the menu");
    if (home.includes("Account Log In") || existsSync(join(previewDir, "my-account"))) bad("preview /", "the old My Account page or the Account Log In wording is still there");
    const foot = home.slice(home.indexOf('<footer class="ftr">'), home.indexOf("</footer>"));
    const proSpray = foot.slice(foot.indexOf("<h2>Pro Spray</h2>"), foot.indexOf("<h2>Proudly Serving</h2>"));
    if (!proSpray.includes(">Facebook</a>") || foot.slice(foot.indexOf("<h2>Proudly Serving</h2>")).includes(">Facebook</a>")) bad("preview / footer", "Facebook is not in the Pro Spray column");
    // Lawn Tips, from the site's own three until the office keeps tips in Crewdesk: a page each, and the ones in season first.
    const tips = readFileSync(join(previewDir, "lawn-tips/index.html"), "utf8");
    const listed = [...tips.matchAll(/<article class="tip" data-seasons="([^"]*)">\s*<h3><a href="\/site-preview\/lawn-tips\/([a-z0-9-]+)\/">/g)].map((m) => ({ seasons: m[1].split(" ").filter(Boolean), slug: m[2] }));
    if (listed.length !== 3) bad("preview /lawn-tips/", `lists ${listed.length} tips, not the site's own three`);
    if (!tips.includes('<div data-tips="season-first">')) bad("preview /lawn-tips/", "the site's own tips, which nobody has ordered, should be put with this season's first");
    // The Lawn Tips pages carry no estimate form (the owner had it taken off): the list is the tips alone, and so is each tip's own page.
    if (/<form\b/.test(tips)) bad("preview /lawn-tips/", "carries a form: the Lawn Tips page should be the list of tips alone");
    for (const t of listed) {
      const own = readFileSync(join(previewDir, "lawn-tips", t.slug, "index.html"), "utf8");
      if (/<form\b|<aside class="quote"/.test(own)) bad(`preview /lawn-tips/${t.slug}/`, "carries a form: a tip's own page should be the tip alone");
      if (!own.includes('<div class="wrap tip-wrap copy" data-tip>')) bad(`preview /lawn-tips/${t.slug}/`, "does not set the tip in the middle of the page");
    }
    for (const t of listed) if (!existsSync(join(previewDir, "lawn-tips", t.slug, "index.html"))) bad("preview /lawn-tips/", `the tip ${t.slug} has no page of its own`);
    const seasonNow = ["winter", "winter", "spring", "spring", "spring", "summer", "summer", "summer", "fall", "fall", "fall", "winter"][new Date().getMonth()];
    const firstOut = listed.findIndex((t) => !t.seasons.includes(seasonNow));
    if (firstOut >= 0 && listed.slice(firstOut).some((t) => t.seasons.includes(seasonNow))) bad("preview /lawn-tips/", "a tip for this season is listed after one that is not");
    const tiles = order(["<span>Lawn Service</span>", "<span>Grub</span>", "<span>Flea &amp; Tick</span>", "<span>Mole Cricket</span>", "<span>Core Aeration</span>", "<span>Soil Test</span>"]);
    if (tiles.some((at, i) => at < 0 || (i && at < tiles[i - 1]))) bad("preview /", "Our Services is not in the order Lawn Service, Grub, Flea & Tick, Mole Cricket, Core Aeration, Soil Test");
    if ((home.match(/<form\b[^>]*data-kind="estimate"/g) ?? []).length !== 2) bad("preview /", "the home page should carry the estimate form twice: on the photo and at the foot");
    // Every estimate form follows the open-or-waiting-list switch, the one beside a service's words included.
    const service = readFileSync(join(previewDir, "weed-control/index.html"), "utf8");
    const side = service.slice(service.indexOf('<aside class="quote"'), service.indexOf("</aside>", service.indexOf('<aside class="quote"')));
    if (!side.includes('<span class="when-open">Need a Quote?</span><span class="when-wait">Join Our Waiting List</span>') || !side.includes('<span class="when-open">Send</span><span class="when-wait">Join the Waiting List</span>')) bad("preview /weed-control/", "the form beside a service does not say it is a waiting list while the switch says so");

    // The years in business are counted from January 2002, on every page that states them, and nothing about them is left to confirm.
    const yearsNow = new Date().getFullYear() - 2002;
    const page = (path) => readFileSync(join(previewDir, path, "index.html"), "utf8");
    for (const path of ["", "about", "service-area"]) {
      if (!page(path).includes(`<span data-years-since="2002-01">${yearsNow}</span>`)) bad(`preview /${path}`, `does not say ${yearsNow} years in business, counted from January 2002`);
    }
    if (/\d+ years<\/mark>|<mark class="cf"[^>]*>(over )?\d+ years/i.test(page("") + page("about") + page("service-area"))) bad("preview", "the years in business are still marked to confirm");
    // The six rounds, in the company's order.
    const rounds = (page("eco-lawn-service").match(/<li>Round \d: [^<]*<\/li>/g) ?? []).map((li) => unescape(li.replace(/<[^>]+>/g, "")));
    const ROUNDS = ["Round 1: Pre & Post Emergent Weed Control", "Round 2: Pre & Post Emergent Weed Control", "Round 3: Pre & Post Emergent Weed Control along with liquid fertilizer", "Round 4: Organic Biosolids blended Fertilizer, Weed Control as needed. Check for Pest Damage", "Round 5: Pre & Post Emergent Weed Control", "Round 6: Organic Biosolids blended Fertilizer, Weed Control as needed"];
    if (JSON.stringify(rounds) !== JSON.stringify(ROUNDS)) bad("preview /eco-lawn-service/", `the six rounds are not the company's:\n  ${rounds.join("\n  ")}`);
    // With no texting number, the pages say "call" and nothing asks to be texted.
    if (/<html[^>]*class="[^"]*(has-text|text-same|text-other)/.test(home)) bad("preview /", "says it takes texts with no texting number in the facts");

    // Employment with no word from Crewdesk: no job of the site's own, every position filled, and no button that leads nowhere.
    const jobsPage = page("employment");
    if (/Technician|Job Responsibilities|Qualifications|class="posting"/.test(jobsPage)) bad("preview /employment/", "still lists a job of the site's own");
    if (!/data-no-jobs>\s*<p class="job-title">All of our positions are currently filled\.<\/p>/.test(jobsPage) || !jobsPage.includes('<p class="job-agree" data-general-on hidden>') || !jobsPage.includes("<p data-general-off>Please check back")) bad("preview /employment/", "does not say every position is filled and to check back");
    if (!jobsPage.includes('<p class="job-apply" data-general hidden><button') || !jobsPage.includes('<p class="job-agree" data-other-jobs hidden>')) bad("preview /employment/", "offers the My Next Career button with no application behind it");
    // The look of the company's own Employment page: a plain heading, and no sentence about open jobs while there are none.
    if (!jobsPage.includes("<h2>Employment Opportunities</h2>") || !jobsPage.includes("<span data-jobs-open hidden> We have the following career opportunities open at this time.</span>")) bad("preview /employment/", "does not open the way the company's Employment page does");

    // The words the company wants to be found for: each is in a page's title, and in what a visitor reads.
    const KEY_WORDS = [["weed control"], ["fertilization", "fertiliz"], ["lawn service"], ["lawn spray"], ["lawn care"], ["flea & tick"], ["grub control"], ["turf management"]];
    const read = info.pages.filter((p) => !p.noindex).map((p) => {
      const page = unescape(readFileSync(join(previewDir, p.path === "/" ? "" : p.path, "index.html"), "utf8")).toLowerCase();
      return { title: (page.match(/<title>([^<]*)<\/title>/) ?? [])[1] ?? "", words: page.slice(page.indexOf("<main"), page.indexOf("</main>")).replace(/<[^>]+>/g, " ") };
    });
    for (const [word, stem = word] of KEY_WORDS) {
      if (!read.some((r) => r.title.includes(stem))) bad("preview", `no page has the key word "${word}" in its title`);
      if (!read.some((r) => r.words.includes(stem))) bad("preview", `no page uses the key word "${word}" in its wording`);
    }

    // Every address on the old site goes to a page this site has, each old address once.
    const seen = new Set();
    for (const [from, to] of REDIRECTS) {
      if (seen.has(from)) bad("old-domain redirects", `${from} is listed twice`);
      seen.add(from);
      if (to === SITE.portal) continue;
      if (!info.pages.some((p) => p.path === to && !p.noindex)) bad("old-domain redirects", `${from} goes to ${to}, which is not a page`);
    }
    const rules = htaccess();
    if (!rules.includes(`RewriteRule ^about-3/?$ ${SITE.url}/about/ [R=301,L]`) || !rules.includes(`RewriteRule ^/?$ ${SITE.url}/ [R=301,L]`)) bad("old-domain redirects", "the rules file is not in the shape the old web space needs");
    // The same as Cloudflare rules: within the free plan's 10, every moved page covered, the catch-all last.
    const cf = cloudflareRules();
    if (cf.length > 10) bad("old-domain redirects", `${cf.length} Cloudflare rules, more than the free plan's 10`);
    for (const [from, to] of REDIRECTS.filter(([f, t]) => f !== t)) {
      const url = to === SITE.portal ? to : `${SITE.url}${to}`;
      if (!cf.some((r) => r.url === url && r.expression.includes(`"${from}"`))) bad("old-domain redirects", `no Cloudflare rule sends ${from} to ${to}`);
    }
    if (cf.at(-1)?.type !== "Dynamic" || cf.slice(0, -1).some((r) => r.type !== "Static")) bad("old-domain redirects", "the Cloudflare catch-all rule must be the last and only one that keeps the path");
  }

  // 2. The live site is not built while facts or photos are outstanding…
  const liveDir = join(scratch, "live");
  r = build(["--out", liveDir], { SITE_ALLOW_PENDING: "" });
  const outstanding = /outstanding: (\d+) facts to confirm, (\d+) photos to come/.exec(r.stdout) ?? [];
  if (Number(outstanding[1]) + Number(outstanding[2]) > 0) {
    if (r.status === 0 || existsSync(liveDir)) bad("live", "was built with facts or photos still outstanding");
    // 3. …and is right when it is allowed through.
    r = build(["--out", liveDir], { SITE_ALLOW_PENDING: "1" });
  }
  if (r.status !== 0) bad("live", `did not build:\n${r.stderr || r.stdout}`);
  else checkSite(liveDir, { preview: false });

  // 4. With facts handed over by Crewdesk: open for new customers, a texting number, an open job with a page of its own.
  const facts = join(scratch, "facts.json");
  // A job's employment application, as Crewdesk hands it over: its questions, and always a signature.
  const APPLICATION = { sections: [{ id: "you", name: "About You", fields: [{ id: "street", type: "text", label: "Street address", options: [], required: true }, { id: "adult", type: "yesno", label: "Are you 18 or older?", options: [{ id: "yes", label: "Yes" }, { id: "no", label: "No" }] }] }], signature: true, signatureLabel: "Applicant signature", signatureRequired: true };
  // A picture the office uploaded in Crewdesk's builder, handed over beside the facts (a one-dot PNG stands in).
  const pictureDir = join(scratch, "pictures");
  mkdirSync(pictureDir, { recursive: true });
  const PIC = "00000000-0000-4000-8000-0000000000aa";
  writeFileSync(join(pictureDir, `${PIC}.png`), Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==", "base64"));
  writeFileSync(facts, JSON.stringify({
    pictureDir,
    info: {
      enabled: true, accepting: "open", loginUrl: null, reviewUrl: "https://example.com/reviews", textNumber: "+14055550100",
      company: { id: "00000000-0000-4000-8000-000000000001", name: "Pro Spray Lawn & Pest", phone: "(405) 555-0100", email: "office@example.com", addressLine1: "1 Example St", addressLine2: null, city: "Norman", state: "OK", zip: "73069", licenseNo: "1234" },
      hours: { mon: { open: "07:30", close: "16:30" }, tue: null, wed: null, thu: null, fri: null, sat: null, sun: null },
      areas: [{ name: "Norman", zips: ["73069", "73071"] }, { name: "Noble", zips: [] }],
    },
    jobs: [{
      id: "00000000-0000-4000-8000-000000000002", title: "Lawn Technician <Seasonal>", location: "Norman, OK", payRange: "$18 an hour", description: "Treat lawns on a route of your own.\n\nTraining is paid.", postedAt: "2026-12-01T15:00:00.000Z",
      showTitle: true, summary: "Company: Pro Spray Lawn & Pest Treat lawns on a route of your own. Training is paid.",
      searchHtml: "<p>Treat lawns on a route of your own.</p><p><strong>Qualifications</strong></p><ul><li>Good driving record</li><li>Works &lt;weekends&gt; when it rains</li></ul>",
      html: '<div class="cdp" style="font-family:\'Open Sans\', Arial, Helvetica, sans-serif"><div class="cdp-row cdp-stack" style="align-items:flex-start"><div class="cdp-col" style="width:100%;padding:0px 0px 0px 0px">' +
        '<div class="cd-block" style="padding:0px 0px 19px 0px"><div style="font-size:15px;font-weight:400;color:#666666;line-height:1.8;letter-spacing:0px;text-align:left"><p style="margin:0">Company: Pro Spray Lawn &amp; Pest<br>Location: Norman, OK</p></div></div>' +
        '<div class="cd-block" style="padding:0px 0px 19px 0px"><div style="font-size:19px;font-weight:400;color:#224488;line-height:1.8;letter-spacing:0px;text-align:left"><p style="margin:0">Treat lawns on a route of your own. See <a href="/contact/" style="color:#4e7e0c;text-decoration:underline">how to reach us</a>.</p></div></div>' +
        '<div class="cd-block" style="padding:10px 0px 12px 0px"><h4 style="margin:0;font-size:15px;font-weight:700;color:#555555;line-height:1.8;letter-spacing:0px;text-align:left">Qualifications</h4></div>' +
        '<div class="cd-block" style="padding:0px 0px 19px 0px"><div style="font-family:Georgia, Times, \'Times New Roman\', serif;font-size:15px;font-weight:400;color:#666666;line-height:1.8;letter-spacing:0px;text-align:left"><ul style="margin:0;padding:0 0 0 40px"><li>Good driving record</li><li>Works &lt;weekends&gt; when it rains</li></ul></div></div>' +
        `<div class="cd-block" style="padding:6px 0px 19px 0px;text-align:center;line-height:0"><img src="https://crewdesk.example/api/public/email-image/${PIC}" alt="A spray truck" width="96" height="72" loading="lazy" decoding="async" style="display:inline-block;max-width:100%;height:auto;width:100%;border:0"></div>` +
        '<div class="cd-block" style="padding:0px"><img src="https://elsewhere.example/truck.jpg" alt="Someone else\'s" width="5" height="5"></div>' +
        '<div class="cd-block" style="padding:0px 0px 19px 0px"><div style="font-size:15px"><p style="margin:0" onclick="steal()">Join the team &amp; help lawns look their best!</p><script>alert(1)</script></div></div>' +
        '</div></div></div>',
      application: APPLICATION, statement: "I certify that my answers are true. </script><b>",
    }],
    general: { id: "00000000-0000-4000-8000-000000000003", title: "Next available position", showTitle: true, html: "", summary: "", searchHtml: "", application: APPLICATION, statement: "I certify that my answers are true." },
    // The office's own tips: one for every season, and one whose words try to run something.
    tips: [
      // In the office's own order: the tip for every season is last, and the site has to leave it there.
      { slug: "", title: "Leaves", summary: "Rake them or mulch them? What fallen leaves do to a lawn over the winter.", seasons: ["autumn"], body: "<p>Mulch them.</p>" },
      // One built in Crewdesk's builder: two columns, a picture handed over, one that wasn't, and one from somewhere else.
      { slug: "how-high-to-mow", title: "How High to Mow", summary: "The mowing height that keeps Bermuda thick through an Oklahoma summer.", seasons: ["summer"],
        body: '<div class="cdp"><div class="cdp-row cdp-stack" style="align-items:flex-start"><div class="cdp-col" style="width:50%;padding:0px 0px 0px 0px">' +
          '<div class="cd-block" style="padding:16px 0px 4px 0px"><h3 style="margin:0;font-size:22px;font-weight:700;color:#555555;line-height:1.3;letter-spacing:0px;text-align:left">Set the Deck</h3></div>' +
          `<div class="cd-block" style="padding:8px 0px 8px 0px;text-align:center;line-height:0"><img src="https://crewdesk.example/api/public/email-image/${PIC}" alt="A mower on a lawn" width="96" height="72" loading="lazy" decoding="async" style="display:inline-block;max-width:100%;height:auto;width:100%;border:0"></div></div>` +
          '<div class="cdp-col" style="width:50%;padding:0px 0px 0px 0px"><div class="cd-block" style="padding:6px 0px 6px 0px"><div style="font-size:16px;font-weight:400;color:#666666;line-height:1.75;letter-spacing:0px;text-align:left"><p style="margin:0">Mow Bermuda at one to two inches in {{TOWNS}}.</p></div></div>' +
          '<div class="cd-block" style="padding:0px;text-align:center;line-height:0"><a href="/free-estimate/" style="text-decoration:none"><img src="https://crewdesk.example/api/public/email-image/00000000-0000-4000-8000-0000000000bb" alt="" width="10" height="10" loading="lazy"></a></div>' +
          '<div class="cd-block" style="padding:0px"><img src="https://elsewhere.example/pic.jpg" alt="Someone else\'s" width="5" height="5"></div></div></div></div>' },
      { slug: "watering-in-the-heat", title: "Watering <b>in the Heat</b>", summary: "How much water a lawn in {{TOWNS}} needs in July.", service: "lawn-care-program", seasons: ["spring", "summer", "fall", "winter"],
        body: '<p>Lawns in {{TOWNS}} need about an inch a week. Call {{PHONE}}{{OR_TEXT}}.</p><h3>When</h3><ul><li>Early morning</li></ul><p>See our <a href="/eco-lawn-service/">lawn service</a> and <a href="https://example.com/weather">the forecast</a>.</p><script>alert(1)</script><p onclick="steal()">Tap</p><a href="javascript:steal()">x</a>' },
      { slug: "watering-in-the-heat", title: "A second tip at the same address", summary: "Left out.", seasons: [], body: "<p>Left out.</p>" },
    ],
  }));
  const factsDir = join(scratch, "facts");
  r = build(["--preview", "--out", factsDir], { SITE_FACTS: "", SITE_FACTS_FILE: facts });
  if (r.status !== 0) bad("preview with Crewdesk's facts", `did not build:\n${r.stderr || r.stdout}`);
  else {
    checkSite(factsDir, { preview: true });
    const home = readFileSync(join(factsDir, "index.html"), "utf8");
    const want = [['<html lang="en" class="has-text text-same"', "open for new customers, with the office's number taking texts"], ["405-555-0100", "Crewdesk's phone number"], ["1 Example St", "Crewdesk's address"], ["Norman and Noble", "Crewdesk's towns"], ["Oklahoma license 1234", "the license number"], ["7:30 am", "Crewdesk's hours"], ["https://example.com/reviews", "the reviews link"]];
    for (const [text, what] of want) if (!home.includes(text)) bad("preview with Crewdesk's facts", `the home page does not show ${what}`);
    if (home.includes("447-4390")) bad("preview with Crewdesk's facts", "the home page still shows the site's own phone number");
    // The office's number takes texts: the header, footer and Contact Us say "Call or Text", and Google's description says so too.
    const contact = readFileSync(join(factsDir, "contact/index.html"), "utf8");
    if ((home.match(/Call or Text/g) ?? []).length < 2) bad("preview with Crewdesk's facts", "the header and footer do not say Call or Text");
    if (!contact.includes('<span class="t-same">Call or Text</span></h3>') || !contact.includes("Call, text, email or fill out the form.")) bad("preview with Crewdesk's facts", "Contact Us does not say the office can be texted");
    const job = join(factsDir, "employment/lawn-technician-seasonal/index.html");
    if (!existsSync(job)) bad("preview with Crewdesk's facts", "the open job has no page of its own");
    else {
      const page = readFileSync(job, "utf8");
      if (!page.includes('"@type":"JobPosting"') || !page.includes('"datePosted":"2026-12-01"')) bad("job page", "does not tell Google about the job");
      if (page.includes("<Seasonal>")) bad("job page", "lets a job title break the page");
      if (!page.includes('data-job="00000000-0000-4000-8000-000000000002"')) bad("job page", "its application does not know which job it is for");
      // The posting is the one the office built: placed as Crewdesk drew it, each block keeping the size, colour and typeface it was given.
      const built = page.slice(page.indexOf('<div class="posting">'), page.indexOf('<p class="job-agree">'));
      if (!built.includes("<li>Good driving record</li>") || !built.includes("<li>Works &lt;weekends&gt; when it rains</li>")) bad("job page", "does not show the posting the office built");
      if (!built.includes("font-size:19px;font-weight:400;color:#224488") || !built.includes("font-family:Georgia, Times, 'Times New Roman', serif") || !built.includes(`<div class="cdp" style="font-family:'Open Sans', Arial, Helvetica, sans-serif">`)) bad("job page", "does not keep the sizes, colours and typefaces the office set in the builder");
      const laid = ["Company: Pro Spray Lawn &amp; Pest<br>Location: Norman, OK", "Treat lawns on a route of your own.", ">Qualifications</h4>", "<li>Good driving record</li>", "Join the team &amp; help lawns look their best!"].map((t) => built.indexOf(t));
      if (laid.some((at, i) => at < 0 || (i && at < laid[i - 1]))) bad("job page", "does not keep the posting in the order the office built it");
      // Its own picture is the site's own copy; a picture from elsewhere and anything that could run are gone; a link to one of the site's pages points at it.
      if (!built.includes(`src="/site-preview/tip-pictures/${PIC}.png"`) || /crewdesk\.example|elsewhere\.example/.test(built)) bad("job page", "does not show the posting's picture from the site's own copy, or shows one from somewhere else");
      if (/<script|onclick|alert\(1\)/i.test(built)) bad("job page", "lets a posting's words run something");
      if (!built.includes('<a href="/site-preview/contact/"')) bad("job page", "does not point a link to one of the site's own pages at it");
      if (!page.includes("\\u003cp>\\u003cstrong>Qualifications\\u003c/strong>\\u003c/p>\\u003cul>\\u003cli>Good driving record\\u003c/li>")) bad("job page", "does not give Google the posting's words");
      if (!page.includes('content="Lawn Technician &lt;Seasonal&gt; at Pro Spray Lawn &amp; Pest in Norman, OK. Company: Pro Spray Lawn &amp; Pest Treat lawns on a route of your own.')) bad("job page", "does not give Google the posting's first words under the link");
      if (!page.includes("data-questions") || !page.includes('<svg class="signbox" data-sign')) bad("job page", "its application has nowhere for the job's questions or the signature");
    }
    // The Employment page: the job with what it asks, the applications for the page's script, and the button for the next opening.
    const careersPage = readFileSync(join(factsDir, "employment/index.html"), "utf8");
    if (!careersPage.includes("data-no-jobs hidden>") || !careersPage.includes('<p class="job-apply" data-general><button') || !careersPage.includes('<p class="job-agree" data-other-jobs>Not the position for you?')) bad("employment with a job open", "says every position is filled, or leaves out the My Next Career button");
    // In the company's look: the opening sentence, the title in bold with no box, the line about the button and the button in the middle.
    if (!careersPage.includes("<span data-jobs-open> We have the following career opportunities open at this time.</span>") || !/<h3 class="job-title"><a href="[^"]+">Lawn Technician &lt;Seasonal&gt;<\/a><\/h3>/.test(careersPage) || !/<p class="job-apply"><button type="button" class="btn btn-lime" data-apply="[^"]+" data-title="[^"]+">Apply Now!<\/button><\/p>/.test(careersPage)) bad("employment with a job open", "does not lay the job out the way the company's Employment page does");
    if (!careersPage.includes('<div class="posting"><div class="cdp"') || !careersPage.includes("<li>Good driving record</li>") || !careersPage.includes("Join the team &amp; help lawns look their best!") || !careersPage.includes('<p class="job-agree">By clicking the Apply Now button below, you have read and agree to the requirements for this position.</p>')) bad("employment with a job open", "does not show the job's whole posting");
    const handed = /<script type="application\/json" id="careers-data">([\s\S]*?)<\/script>/.exec(careersPage);
    let kept = null;
    try { kept = JSON.parse(handed[1]); } catch { kept = null; }
    if (!kept || kept.jobs.length !== 1 || kept.jobs[0].application.sections[0].fields.length !== 2 || kept.general?.id !== "00000000-0000-4000-8000-000000000003") bad("employment with a job open", "does not hand the page's script each application");
    else if (kept.jobs[0].statement !== "I certify that my answers are true. </script><b>") bad("employment with a job open", "does not keep a statement's words as written");
    if ((careersPage.match(/<\/script>/g) ?? []).length !== (careersPage.match(/<script\b/g) ?? []).length) bad("employment with a job open", "lets a job's words close the page's data early");
    // Every job switched off, the line for the next opening on: positions filled, and the button to be in line.
    const noJobs = join(scratch, "facts-no-jobs.json");
    writeFileSync(noJobs, JSON.stringify({ ...JSON.parse(readFileSync(facts, "utf8")), jobs: [], tips: null }));
    const filledDir = join(scratch, "filled");
    const filledRun = build(["--preview", "--out", filledDir], { SITE_FACTS: "", SITE_FACTS_FILE: noJobs });
    if (filledRun.status !== 0) bad("employment with no job open", `did not build:\n${filledRun.stderr || filledRun.stdout}`);
    else {
      const filled = readFileSync(join(filledDir, "employment/index.html"), "utf8");
      if (!/data-no-jobs>\s*<p class="job-title">All of our positions are currently filled\.<\/p>\s*<p class="job-agree" data-general-on>To be in line for the next available position, use the My Next Career button below\.<\/p>/.test(filled)) bad("employment with no job open", "does not say every position is filled and to use the My Next Career button");
      if (!filled.includes('<p class="job-apply" data-general><button type="button" class="btn btn-lime" data-apply-general>My Next Career</button></p>') || !filled.includes("<p data-general-off hidden>")) bad("employment with no job open", "has no My Next Career button");
      if (/Technician|class="posting"|data-apply="/.test(filled) || existsSync(join(filledDir, "employment/lawn-technician-seasonal"))) bad("employment with no job open", "still lists a job");
    }
    // The office's tips take the place of the site's own, cleaned and with the blanks filled in.
    const tipList = readFileSync(join(factsDir, "lawn-tips/index.html"), "utf8");
    if (tipList.includes("six-step-lawn-program") || existsSync(join(factsDir, "lawn-tips/six-step-lawn-program/index.html"))) bad("lawn tips from Crewdesk", "the site's own tips are still there");
    if ((tipList.match(/<article class="tip"/g) ?? []).length !== 3) bad("lawn tips from Crewdesk", "does not list the office's three tips (two at one address count once)");
    // The office's tips are listed in the office's order, not with this season's first: the tip for every season stays last.
    const asListed = [...tipList.matchAll(/<h3><a href="\/site-preview\/lawn-tips\/([a-z0-9-]+)\/">/g)].map((m) => m[1]);
    if (asListed.join() !== "leaves,how-high-to-mow,watering-in-the-heat") bad("lawn tips from Crewdesk", `lists the tips as ${asListed.join(", ")}, not in the order the office gave them`);
    if (!tipList.includes('<div data-tips="as-set">')) bad("lawn tips from Crewdesk", "does not tell the page's script to leave the office's order alone");
    // A tip built in the builder: its picture is the site's own copy, and pictures the site can't vouch for are gone.
    const built = join(factsDir, "lawn-tips/how-high-to-mow/index.html");
    if (!existsSync(built)) bad("lawn tips from Crewdesk", "the tip built in the builder has no page");
    else {
      const page = readFileSync(built, "utf8");
      const words = page.slice(page.indexOf('<div class="wrap tip-wrap copy" data-tip>'), page.indexOf("</main>"));
      if (!words.includes(`src="/site-preview/tip-pictures/${PIC}.png"`) || !existsSync(join(factsDir, "tip-pictures", `${PIC}.png`))) bad("built lawn tip", "does not show the uploaded picture from the site's own copy");
      if (/crewdesk\.example|elsewhere\.example|0000000000bb/.test(words)) bad("built lawn tip", "still points at a picture outside the site");
      if (/<a\b[^>]*>\s*<\/a>/.test(words)) bad("built lawn tip", "leaves an empty link where a picture was taken out");
      if (!words.includes('<div class="cdp-row cdp-stack"') || !words.includes("Mow Bermuda at one to two inches in Norman and Noble.")) bad("built lawn tip", "does not keep the builder's rows, or does not fill in the towns");
      const info = JSON.parse(readFileSync(join(factsDir, "build.json"), "utf8"));
      if (info.tipPictures !== 1 || info.tipPicturesLeftOut !== 2) bad("built lawn tip", `counted ${info.tipPictures} pictures kept and ${info.tipPicturesLeftOut} left out (1 and 2 expected)`);
    }
    if (!tipList.includes("Watering &lt;b&gt;in the Heat&lt;/b&gt;") || !tipList.includes("a lawn in Norman and Noble needs")) bad("lawn tips from Crewdesk", "a tip's title or summary is not shown as plain words with the towns filled in");
    if (!/<span class="tip-now">In season now<\/span>/.test(tipList)) bad("lawn tips from Crewdesk", "the tip for every season is not marked In season now");
    const tipPage = join(factsDir, "lawn-tips/watering-in-the-heat/index.html");
    if (!existsSync(tipPage) || !existsSync(join(factsDir, "lawn-tips/leaves/index.html"))) bad("lawn tips from Crewdesk", "a tip has no page of its own (a tip with no address takes one from its title)");
    else {
      const page = readFileSync(tipPage, "utf8");
      const words = page.slice(page.indexOf('<div class="wrap tip-wrap copy" data-tip>'), page.indexOf("</main>"));
      if (/<script|onclick|javascript:|alert\(1\)/i.test(words)) bad("lawn tip page", "lets a tip's words run something");
      if (!words.includes("Lawns in Norman and Noble need") || !words.includes('href="tel:+14055550100"') || !words.includes('<span class="t-same"> or text</span>')) bad("lawn tip page", "does not fill in the towns, the phone number and the texting words");
      if (!words.includes('href="/site-preview/eco-lawn-service/"') || !words.includes('href="https://example.com/weather"')) bad("lawn tip page", "does not point a link to the site's own page at the site, or changes a link to somewhere else");
      if (!words.includes("<h2>Watering &lt;b&gt;in the Heat&lt;/b&gt;</h2>")) bad("lawn tip page", "does not head the tip with its title");
      if (!words.includes('href="/site-preview/lawn-tips/leaves/"')) bad("lawn tip page", "does not offer the other tips");
      if (!page.includes('<meta name="description" content="How much water a lawn in Norman and Noble needs in July.">')) bad("lawn tip page", "does not give Google the tip's summary");
    }

    // No login link set in Crewdesk: the button goes to the company's Crewdesk customer portal.
    if (!readFileSync(join(factsDir, "index.html"), "utf8").includes('class="btn-login" href="https://management.prospray.net/portal?c=00000000-0000-4000-8000-000000000001"')) bad("My Account button", "does not go to the Crewdesk portal when Crewdesk has no link of its own");
    if (readFileSync(join(factsDir, "index.html"), "utf8").includes("manageandpaymyaccount")) bad("home page", "still sends Account Log In to the old login");
  }

  // 5. The live build's photos come from a storage address of their own (fetch-photos.mjs --from-url): every
  //    one by its file name, kept as it is, and anything that isn't a picture refused.
  {
    const store = join(scratch, "photo-store");
    const got = join(scratch, "photos-fetched");
    mkdirSync(store, { recursive: true });
    const fake = (file) => (file.endsWith(".png") ? Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2]) : Buffer.from([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3, 0xff, 0xd9]));
    for (const p of Object.values(PHOTOS)) writeFileSync(join(store, p.file), fake(p.file));
    const serve = `const h=require("http"),f=require("fs"),p=require("path");const d=process.argv[1];h.createServer((q,r)=>{const x=p.join(d,decodeURIComponent(q.url.split("?")[0]).replace(/^\\/+/,""));if(!x.startsWith(d)||!f.existsSync(x)){r.writeHead(404).end();return}r.writeHead(200).end(f.readFileSync(x))}).listen(0,"127.0.0.1",function(){console.log(this.address().port)})`;
    const server = spawn(process.execPath, ["-e", serve, store], { stdio: ["ignore", "pipe", "inherit"] });
    try {
      const port = await new Promise((res, rej) => { server.stdout.once("data", (d) => res(Number(String(d).trim()))); server.once("error", rej); });
      const fetchPhotos = (args, env = {}) => spawnSync(process.execPath, [join(here, "fetch-photos.mjs"), "--to", got, ...args], { env: { ...process.env, SITE_PHOTOS_URL: "", ...env }, encoding: "utf8" });
      let f = fetchPhotos([], { SITE_PHOTOS_URL: `http://127.0.0.1:${port}` });
      if (f.status !== 0) bad("photos from storage", `fetch-photos --from-url failed: ${(f.stdout + f.stderr).slice(-300)}`);
      for (const p of Object.values(PHOTOS)) {
        if (!existsSync(join(got, p.file)) || !readFileSync(join(got, p.file)).equals(fake(p.file))) { bad("photos from storage", `${p.file} was not saved as it was kept`); break; }
      }
      writeFileSync(join(store, PHOTOS.tileGrub.file), "<html>checking your browser</html>");
      f = fetchPhotos(["--all", "--from-url", `http://127.0.0.1:${port}/`]);
      if (f.status === 0 || !f.stdout.includes(`${PHOTOS.tileGrub.file}  what came back is not a picture`)) bad("photos from storage", "a web page in place of a photo was not refused");
      if (fetchPhotos(["--from-url", ""]).status === 0) bad("photos from storage", "--from-url with no address did not stop");
    } finally {
      server.kill();
    }
  }
} finally {
  rmSync(scratch, { recursive: true, force: true });
}

if (problems.length) {
  console.error(`✖ ${problems.length} problem${problems.length === 1 ? "" : "s"} with the website:\n${problems.map((p) => `  - ${p}`).join("\n")}`);
  process.exit(1);
}
console.log("✔ The website passes its checks: preview, live, and with Crewdesk's facts.");
