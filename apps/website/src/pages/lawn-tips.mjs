import { html, raw, slug } from "../html.mjs";
import { band, orText, phoneLink, todo, towns } from "../parts.mjs";
import { SEASON_NAMES, seasonOf } from "../site.mjs";

/**
 * Lawn Tips. The tips are kept in Crewdesk (Marketing → Website → Lawn Tips), where the office writes them, says
 * which seasons each is for and whether it shows, and drags them into the order they are listed in. The build takes them from Crewdesk; when Crewdesk has not been
 * asked, or has never been given any, the site uses its own three (src/tips.json).
 *
 * The Lawn Tips pages carry no estimate form (the owner asked for it to come off, first from the list and then from
 * the tips): the list is the tips alone, and a tip's own page is the tip alone, in the middle of the page with the
 * width the form used to take. The phone's bottom bar still offers the Free Estimate page.
 *
 * A tip is { slug, title, summary, description?, seasons, body, confirm? } (Crewdesk may send a service too: unused now). The body is the tip as HTML:
 * plain headings, paragraphs, lists and links for the site's own, or what Crewdesk's builder drew (rows of blocks
 * with their own sizes, colours and pictures; the build brings the pictures into /tip-pictures/, see site.mjs).
 * Three fill-ins are replaced when the page is built:
 * {{TOWNS}} (the towns served), {{PHONE}} (the office's number, as a link) and {{OR_TEXT}} (" or text", shown only
 * when the office's number takes texts).
 */
const trail = [["/lawn-tips/", "Lawn Tips"]];
const pathOf = (t) => `/lawn-tips/${t.slug}/`;

/** The tips this build shows: each with an address of its own, no two the same. */
function usable(tips) {
  const seen = new Set();
  return tips.map((t) => ({ ...t, slug: slug(t.slug || t.title), seasons: (t.seasons ?? []).filter((s) => s in SEASON_NAMES) }))
    .filter((t) => t.title && t.body && !seen.has(t.slug) && seen.add(t.slug));
}

/**
 * A tip's words, ready for the page. Crewdesk cleans what the office writes before it is saved; this takes out
 * anything that could run, all the same, fills the blanks in and points links to the site's own pages at them.
 */
function words(ctx, body) {
  return raw(String(body)
    .replace(/<\s*(script|style|iframe|object|embed|form)\b[\s\S]*?<\s*\/\s*\1\s*>/gi, "")
    .replace(/<\s*\/?\s*(script|style|iframe|object|embed|form|input|button|link|meta)\b[^>]*>/gi, "")
    .replace(/\son[a-z]+\s*=\s*("[^"]*"|'[^']*'|[^\s>]+)/gi, "")
    .replace(/\s(href|src)\s*=\s*(["'])\s*(javascript|data|vbscript):[^"']*\2/gi, "")
    // A link left with nowhere to go is just its words.
    .replace(/<a(?![^>]*\bhref\s*=)[^>]*>([\s\S]*?)<\/a>/gi, "$1")
    .replace(/(href|src)="\/(?!\/)/g, `$1="${ctx.base}/`)
    .replaceAll("{{TOWNS}}", String(html`${towns(ctx)}`))
    .replaceAll("{{PHONE}}", String(phoneLink(ctx)))
    .replaceAll("{{OR_TEXT}}", String(orText)));
}
/** Plain words (a title, a summary) with the same blanks filled in. */
const plain = (ctx, text) => String(text ?? "").replaceAll("{{TOWNS}}", towns(ctx)).replaceAll("{{PHONE}}", ctx.facts.phone ?? "").replaceAll("{{OR_TEXT}}", "");

/**
 * The order the tips are listed in. Tips kept in Crewdesk are listed exactly as the office ordered them (it drags
 * them into place on Marketing → Website → Lawn Tips). The site's own tips, with nobody to order them, put the ones
 * for the season first on the day the site is built (the page's script does the same on the visitor's own day).
 * Either way a tip for the season is marked "In season now".
 */
const inSeason = (t, season) => t.seasons.includes(season);
const seasonFirst = (tips, season) => [...tips.filter((t) => inSeason(t, season)), ...tips.filter((t) => !inSeason(t, season))];

export default function lawnTips(shared) {
  const tips = usable(shared.tips ?? []);
  const season = seasonOf(new Date());
  const ordered = (list) => (shared.tipsOrdered ? list : seasonFirst(list, season));

  const more = (ctx, t) => {
    const others = ordered(tips.filter((x) => x.slug !== t.slug)).slice(0, 6);
    return others.length ? html`
<div class="more">
  <h3>More Lawn Tips</h3>
  <ul>${others.map((x) => html`<li><a href="${ctx.href(pathOf(x))}">${plain(ctx, x.title)}</a></li>`)}</ul>
</div>` : "";
  };

  const index = {
    path: "/lawn-tips/",
    title: "Lawn Tips for Central Oklahoma | Pro Spray Lawn & Pest",
    description: "Helpful lawn care tips for Norman, Moore and South Oklahoma City from your local lawn experts, with the ones that matter most this season first.",
    h1: "Lawn Tips",
    crumb: "Lawn Tips",
    body: (ctx) => html`
${band(ctx, { title: "Lawn Tips" })}
<section class="sec"><div class="wrap narrow copy">
  <h2>Helpful Tips from Your Local Lawn Experts</h2>
  <p>We specialize in turf specific to our local area. Here are lawn care answers to some of the questions we hear most from our neighbors in ${towns(ctx)}.</p>
  ${tips.length ? html`<div data-tips="${shared.tipsOrdered ? "as-set" : "season-first"}">${ordered(tips).map((t) => html`
  <article class="tip" data-seasons="${t.seasons.join(" ")}">
    <h3><a href="${ctx.href(pathOf(t))}">${plain(ctx, t.title)}</a> <span class="tip-now"${inSeason(t, season) ? "" : raw(" hidden")}>In season now</span></h3>
    <p>${plain(ctx, t.summary)}</p>
  </article>`)}</div>` : html`<p>New tips are on the way. Please check back soon.</p>`}
</div></section>`,
  };

  const page = (t) => ({
    path: pathOf(t),
    title: plain(shared, t.title),
    description: plain(shared, t.description || t.summary),
    h1: "Lawn Tips",
    crumb: plain(shared, t.title),
    trail,
    body: (ctx) => html`
${band(ctx, { title: "Lawn Tips" })}
<section class="sec"><div class="wrap tip-wrap copy" data-tip>
  <h2>${plain(ctx, t.title)}</h2>${words(ctx, t.body)}${t.confirm ? todo(ctx, t.confirm) : ""}${more(ctx, t)}
</div></section>`,
  });

  return [index, ...tips.map(page)];
}
