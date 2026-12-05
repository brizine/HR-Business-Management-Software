/**
 * Every service page has the same parts in the same order, so a visitor always finds the answer in the same
 * place: the short answer, what is included and when, what they will see and how soon, what it costs and the
 * guarantee, the questions customers ask, related services, a photo, then the request block.
 */
import { html } from "./html.mjs";
import { cards, estimateBlock, faq, guarantee, opener, photo, towns } from "./parts.mjs";

export const SERVICE_CARDS = {
  "lawn-care": ["/lawn-care/", "Lawn care program", "Six visits a year: weed control and fertilization on a schedule set for central Oklahoma."],
  "weed-control": ["/weed-control/", "Weed control", "Stops weeds before they sprout and treats the ones already up."],
  "lawn-fertilization": ["/lawn-fertilization/", "Lawn fertilization", "Three summer feedings with fertilizer blended with organics."],
  "grub-control": ["/grub-control/", "Grub control", "One treatment that protects the roots from white grubs for the season."],
  "flea-tick-control": ["/flea-tick-control/", "Flea and tick", "Five yard treatments from spring to fall."],
  "core-aeration": ["/core-aeration/", "Core aeration", "Opens packed soil so air, water and fertilizer reach the roots."],
  "soil-testing": ["/soil-testing/", "Soil testing", "Shows what your soil has and what it lacks. From $50."],
  "mole-cricket-control": ["/mole-cricket-control/", "Mole cricket control", "Stops the insects that tunnel under the grass and eat its roots."],
};

/** The usual words on price; a page may add its own before them. The re-treat guarantee is for treatments, so aeration leaves it out. */
export const priceWords = (ctx, extra, { promise = true } = {}) => html`
  ${extra ?? ""}
  <p>The price depends on the size of the area treated. Send your address and say whether you want the front yard or the whole yard, and we send a price for your lawn. Estimates are free.</p>
  ${promise ? html`<p>${guarantee}</p>` : ""}`;

export function servicePage(def) {
  return {
    path: def.path, title: def.title, description: def.description, h1: def.h1, crumb: def.crumb,
    trail: def.trail ?? [["/services/", "Services"]],
    schema: (ctx) => [{
      "@context": "https://schema.org", "@type": "Service", name: def.crumb, serviceType: def.crumb, url: `${ctx.site.url}${def.path}`,
      provider: { "@id": `${ctx.site.url}/#business` },
      areaServed: ctx.facts.areas.map((a) => a.name),
    }],
    body: (ctx) => html`
${opener(ctx, { trail: def.trail ?? [["/services/", "Services"]], h1: def.h1, lead: def.answer(ctx) })}
<div class="sec"><div class="wrap narrow">
  <h2>What is included, and when</h2>
  ${def.included(ctx)}
</div></div>
<div class="sec soft"><div class="wrap narrow">
  <h2>What you will see, and how soon</h2>
  ${def.see(ctx)}
</div></div>
<div class="sec"><div class="wrap narrow">
  <h2>What it costs</h2>
  ${def.price ? def.price(ctx) : priceWords(ctx)}
</div></div>
<div class="sec soft"><div class="wrap narrow">
  <h2>Questions customers ask</h2>
  ${faq(def.questions(ctx))}
</div></div>
<div class="sec"><div class="wrap">
  <h2>Related services</h2>
  ${cards(ctx, def.related.map((k) => SERVICE_CARDS[k]))}
  <p class="mute" style="margin-top:1em">Serving ${towns(ctx)}. <a href="${ctx.href("/service-area/")}">See where we work</a>.</p>
</div></div>
${((p) => (p ? html`<div class="sec soft"><div class="wrap narrow">${p}</div></div>` : ""))(photo(ctx, def.photo))}
${estimateBlock(ctx, { service: def.formKey })}`,
  };
}
