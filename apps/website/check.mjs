/**
 * Checks the built website against the rules it was planned to: one main heading a page, a title of its own
 * under 60 characters, every link landing somewhere, pages light enough for a phone on a slow connection,
 * every box on a form labelled, nothing a search engine should not see.
 *
 *   node check.mjs    builds the preview and the live site into a scratch folder, then checks both
 */
import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { SITE } from "./src/site.mjs";
import { FORM_SERVICES } from "./src/services.mjs";
import { REDIRECTS, htaccess } from "./old-domain.mjs";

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

    // Pictures say how big they are (so the page does not jump) and what they show.
    let bytes = statSync(file).size;
    for (const src of scripts.filter((s) => s.startsWith(`${base}/`))) files.add(src.slice(base.length));
    for (const t of tags(page, "img")) {
      for (const need of ["width", "height", "alt"]) if (attr(t, need) == null) bad(where, `a picture has no ${need}: ${t}`);
      const src = attr(t, "src") ?? "";
      if (src.startsWith(`${base}/`)) files.add(src.slice(base.length)); else bad(where, `a picture comes from somewhere else: ${src}`);
    }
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
    for (const [name, fill] of [["name", "name"], ["street", "address-line1"], ["zip", "postal-code"], ["phone", "tel"], ["email", "email"]]) {
      const t = tags(page, "input").find((x) => attr(x, "name") === name);
      if (t && attr(t, "autocomplete") !== fill) bad(where, `the ${name} box should say autocomplete="${fill}"`);
    }
    if (/data-estimate-form/.test(page)) {
      const offered = tags(page, "input").filter((t) => attr(t, "name") === "services").map((t) => attr(t, "value"));
      if (offered.join() !== FORM_SERVICES.map((s) => s.key).join()) bad(where, "the form's services are not the list in src/services.mjs");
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
    for (const path of ["/", "/lawn-care/", "/weed-control/", "/lawn-fertilization/", "/grub-control/", "/flea-tick-control/", "/core-aeration/", "/soil-testing/", "/mole-cricket-control/", "/services/", "/service-area/", "/free-estimate/", "/customers/", "/about/", "/careers/", "/contact/", "/lawn-tips/", "/privacy/", "/terms/", "/thank-you/", "/404/"]) {
      if (!info.pages.some((p) => p.path === path)) bad("preview", `the launch page ${path} is missing`);
    }
    // Every address on the old site goes to a page this site has, each old address once.
    const seen = new Set();
    for (const [from, to] of REDIRECTS) {
      if (seen.has(from)) bad("old-domain redirects", `${from} is listed twice`);
      seen.add(from);
      if (!info.pages.some((p) => p.path === to && !p.noindex)) bad("old-domain redirects", `${from} goes to ${to}, which is not a page`);
    }
    const rules = htaccess();
    if (!rules.includes(`RewriteRule ^eco-lawn-service/?$ ${SITE.url}/lawn-care/ [R=301,L]`) || !rules.includes(`RewriteRule ^/?$ ${SITE.url}/ [R=301,L]`)) bad("old-domain redirects", "the rules file is not in the shape the old web space needs");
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
  writeFileSync(facts, JSON.stringify({
    info: {
      enabled: true, accepting: "open", loginUrl: null, reviewUrl: "https://example.com/reviews", textNumber: "+14055550100",
      company: { id: "00000000-0000-4000-8000-000000000001", name: "Pro Spray Lawn & Pest", phone: "(405) 555-0100", email: "office@example.com", addressLine1: "1 Example St", addressLine2: null, city: "Norman", state: "OK", zip: "73069", licenseNo: "1234" },
      hours: { mon: { open: "07:30", close: "16:30" }, tue: null, wed: null, thu: null, fri: null, sat: null, sun: null },
      areas: [{ name: "Norman", zips: ["73069", "73071"] }, { name: "Noble", zips: [] }],
    },
    jobs: [{ id: "00000000-0000-4000-8000-000000000002", title: "Lawn Technician <Seasonal>", location: "Norman, OK", payRange: "$18 an hour", description: "Treat lawns on a route of your own.\n\nTraining is paid.", postedAt: "2026-12-01T15:00:00.000Z" }],
  }));
  const factsDir = join(scratch, "facts");
  r = build(["--preview", "--out", factsDir], { SITE_FACTS: "", SITE_FACTS_FILE: facts });
  if (r.status !== 0) bad("preview with Crewdesk's facts", `did not build:\n${r.stderr || r.stdout}`);
  else {
    checkSite(factsDir, { preview: true });
    const home = readFileSync(join(factsDir, "index.html"), "utf8");
    const want = [['<html lang="en" class="has-text"', "open for new customers, with a number to text"], ["405-555-0100", "Crewdesk's phone number"], ["1 Example St", "Crewdesk's address"], ["Norman and Noble", "Crewdesk's towns"], ["Oklahoma license 1234", "the license number"], ["7:30 am", "Crewdesk's hours"], ["https://example.com/reviews", "the reviews link"]];
    for (const [text, what] of want) if (!home.includes(text)) bad("preview with Crewdesk's facts", `the home page does not show ${what}`);
    if (home.includes("447-4390")) bad("preview with Crewdesk's facts", "the home page still shows the site's own phone number");
    const job = join(factsDir, "careers/lawn-technician-seasonal/index.html");
    if (!existsSync(job)) bad("preview with Crewdesk's facts", "the open job has no page of its own");
    else {
      const page = readFileSync(job, "utf8");
      if (!page.includes('"@type":"JobPosting"') || !page.includes('"datePosted":"2026-12-01"')) bad("job page", "does not tell Google about the job");
      if (page.includes("<Seasonal>")) bad("job page", "lets a job title break the page");
      if (!page.includes('data-job="00000000-0000-4000-8000-000000000002"')) bad("job page", "its application does not know which job it is for");
    }
    // No login link set in Crewdesk: the button goes where the company's customers log in today.
    if (!readFileSync(join(factsDir, "customers/index.html"), "utf8").includes('href="https://prospraylawns.manageandpaymyaccount.com/"')) bad("customers page", "has no login button when Crewdesk has no link of its own");
  }
} finally {
  rmSync(scratch, { recursive: true, force: true });
}

if (problems.length) {
  console.error(`✖ ${problems.length} problem${problems.length === 1 ? "" : "s"} with the website:\n${problems.map((p) => `  - ${p}`).join("\n")}`);
  process.exit(1);
}
console.log("✔ The website passes its checks: preview, live, and with Crewdesk's facts.");
