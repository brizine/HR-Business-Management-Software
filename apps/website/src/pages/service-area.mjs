import { html } from "../html.mjs";
import { confirm, estimateBlock, opener, phoneLink, photo, towns } from "../parts.mjs";

const ABOUT = {
  Norman: "Pro Spray's home. The office is on Deskin Drive, and our routes cover Norman from end to end.",
  Moore: "Our routes run through Moore every week of the season.",
  "South Oklahoma City": "We treat lawns in the south part of Oklahoma City, next to Moore.",
};

export default {
  path: "/service-area/",
  title: "Lawn Care Service Area: Norman, Moore & South OKC",
  description: "Pro Spray Lawn & Pest treats lawns in Norman, Moore and South Oklahoma City. Send your address and we will tell you whether a route reaches your street.",
  h1: "Where we work: Norman, Moore and South Oklahoma City",
  crumb: "Service area",
  business: true,
  body: (ctx) => html`
${opener(ctx, { h1: `Where we work: ${towns(ctx)}`, lead: "Your lawn is treated by a crew that works your part of town every week of the season. Send your address and we will tell you whether a route reaches your street." })}
<div class="sec"><div class="wrap narrow">
  <h2>The towns we serve</h2>
  ${ctx.facts.areas.map((a) => html`
    <h3>${a.name}</h3>
    <p>${ABOUT[a.name] ?? `We treat lawns in ${a.name}.`}${a.zips?.length ? ` ZIP codes: ${a.zips.join(", ")}.` : ""}</p>`)}
  <p>${confirm(ctx, "The edge of the South Oklahoma City area is not drawn here yet.", "Which streets or ZIP codes mark the edge of the area served, in South Oklahoma City and elsewhere?")} If you are near it, ask: send your address, or call ${phoneLink(ctx)}.</p>
  <h2>Why a local route matters</h2>
  <ul>
    <li>The same crew learns your lawn, your gate and your dog's name.</li>
    <li>A re-treatment is a short drive, so it happens within days.</li>
    <li>The program is timed for central Oklahoma weather and for bermudagrass, the lawn grass most of our customers have.</li>
  </ul>
  ${photo(ctx, { file: "service-area-truck.jpg", w: 1200, h: 800, alt: "A Pro Spray truck on a residential street in Moore", want: "A Pro Spray truck on a residential street in Moore or South Oklahoma City" })}
</div></div>
${estimateBlock(ctx)}`,
};
