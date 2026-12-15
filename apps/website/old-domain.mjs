/**
 * Where each address on the old site (prospraylawns.com) goes when the new one is live. On launch day these
 * rules replace the old site, so every old link, bookmark and search result lands on the right new page.
 *
 *   node old-domain.mjs    prints the rules as the file the old domain's web space needs (.htaccess)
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

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) process.stdout.write(htaccess());
