/**
 * Where each address on the old site (prospraylawns.com) goes when the new one is live. On launch day these
 * rules replace the old site, so every old link, bookmark and search result lands on the right new page.
 *
 *   node old-domain.mjs               prints the rules as the file the old domain's web space needs (.htaccess)
 *   node old-domain.mjs --cloudflare  prints them as Cloudflare Redirect Rules, for when prospraylawns.com's DNS is
 *                                     at Cloudflare and the old web space is gone (the free plan allows 10 rules)
 *
 * The checks (check.mjs) make sure every address on the right is a page the site really has.
 */
import { pathToFileURL } from "node:url";
import { SITE } from "./src/site.mjs";

/**
 * [address on prospraylawns.com, address on the new site]. Every page in the old site's own page list is here.
 * Most pages keep the address they have always had, so most of these only change the domain.
 */
export const REDIRECTS = [
  ["/eco-lawn-service/", "/eco-lawn-service/"],
  ["/services/", "/services/"],
  ["/grub-control/", "/grub-control/"],
  ["/flea-tick-control/", "/flea-tick-control/"],
  ["/mole-cricket-control/", "/mole-cricket-control/"],
  ["/core-aeration/", "/core-aeration/"],
  ["/soil-test/", "/soil-test/"],
  ["/about-3/", "/about/"],
  ["/about/", "/about/"],
  ["/contact/", "/contact/"],
  // The My Account page is gone: its button opens the Crewdesk customer portal, and so does its old address.
  ["/my-account/", `${SITE.portal}`],
  // Start Service is gone: accepting an estimate starts service now, so its old address asks for an estimate.
  ["/start-service/", "/free-estimate/"],
  ["/employment/", "/employment/"],
  ["/employment-application-form-page/", "/employment/"],
  ["/employment-application-accepted/", "/employment/"],
  ["/privacy-policy/", "/privacy/"],
  ["/terms-amp-conditions/", "/terms/"],
  ["/thank-you/", "/"],
  ["/home/", "/"],
  ["/", "/"],
];

/** The rules as an Apache .htaccess file. One permanent redirect each, straight to the secure www address. */
export function htaccess(to = SITE.url) {
  const rule = ([from, target]) => `RewriteRule ^${from.slice(1).replace(/\/$/, "").replace(/[.+*?()[\]{}|^$\\]/g, "\\$&")}/?$ ${/^https?:/.test(target) ? target : `${to}${target}`} [R=301,L]`;
  return `# prospraylawns.com now lives at ${to.replace("https://", "")}.
# These lines go at the very top of the .htaccess file in the old site's web space, above anything WordPress
# wrote there, so each old address reaches its new page in one step whether it was typed with or without
# "www" and with or without "https". They redirect web pages only: email at the old domain is not touched.
# Made by apps/website/old-domain.mjs. Change the list there, not here.
RewriteEngine On

${REDIRECTS.map(rule).join("\n")}

# Any other old address: the same address on the new site, which answers with its "page not found" page
# and links to the main pages.
RewriteRule ^(.*)$ ${to}/$1 [R=301,L]
`;
}

/** The old domain's two addresses, as a Cloudflare rule names them. */
const OLD_HOSTS = '{"prospraylawns.com" "www.prospraylawns.com"}';

/**
 * The same redirects as Cloudflare Redirect Rules (Rules → Redirect Rules on prospraylawns.com). Pages that moved get
 * one rule per new address (old addresses with and without the closing "/"); every other address keeps its path
 * on the new site through one last rule. Cloudflare stops at the first rule that matches, so that one goes last.
 */
export function cloudflareRules(to = SITE.url) {
  const moved = new Map();
  for (const [from, target] of REDIRECTS) {
    if (from === target) continue;
    const url = /^https?:/.test(target) ? target : `${to}${target}`;
    moved.set(url, [...(moved.get(url) ?? []), from]);
  }
  const rules = [...moved].map(([url, froms]) => {
    const paths = froms.flatMap((f) => (f === "/" ? ["/"] : [f.replace(/\/$/, ""), f])).map((x) => `"${x}"`).join(" ");
    return { name: `Old ${froms.map((f) => f.replace(/^\/|\/$/g, "")).join(", ")} to ${url.replace(/^https:\/\//, "")}`, expression: `(http.host in ${OLD_HOSTS} and http.request.uri.path in {${paths}})`, type: "Static", url };
  });
  rules.push({ name: `Everything else to the same address on ${to.replace(/^https:\/\//, "")}`, expression: `(http.host in ${OLD_HOSTS})`, type: "Dynamic", url: `concat("${to}", http.request.uri.path)` });
  return rules;
}

/** The Cloudflare rules written out to be typed in, in order. */
export function cloudflareText(to = SITE.url) {
  const rules = cloudflareRules(to);
  return `Cloudflare Redirect Rules for prospraylawns.com (${rules.length} rules; the free plan allows 10).
Add them in this order under prospraylawns.com → Rules → Redirect Rules → Create rule. For each one:
"Custom filter expression", then "Edit expression" and paste the expression; under "Then", choose the URL
redirect type shown, paste the URL, Status code 301, and leave "Preserve query string" unticked.
prospraylawns.com's "@" and "www" records must be Proxied (orange cloud) for the rules to run. Mail isn't affected.
Made by apps/website/old-domain.mjs --cloudflare. Change the list there, not here.

${rules.map((r, i) => `Rule ${i + 1}: ${r.name}
  Expression: ${r.expression}
  Then: ${r.type}, URL: ${r.url}, 301`).join("\n\n")}
`;
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) process.stdout.write(process.argv.includes("--cloudflare") ? cloudflareText() : htaccess());
