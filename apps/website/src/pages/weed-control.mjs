import { html } from "../html.mjs";
import { confirm } from "../parts.mjs";
import { priceWords, servicePage } from "../service.mjs";

export default servicePage({
  path: "/weed-control/",
  title: "Lawn Weed Control in Norman, Moore & South OKC | Pro Spray",
  description: "Lawn weed control in Norman, Moore and South Oklahoma City: weeds stopped before they sprout and treated once they are up, on a set schedule. Re-treated free if it fails.",
  h1: "Lawn weed control in Norman, Moore and South Oklahoma City",
  crumb: "Weed control",
  trail: [["/lawn-care/", "Lawn care"]],
  formKey: "weed-control",
  answer: () => "Weed control keeps your lawn clear in two ways: a treatment in the soil stops weed seeds as they sprout, and a spray kills the weeds already growing. Both are part of the six-visit lawn care program.",
  included: (ctx) => html`
    <ul>
      <li><strong>Visits 1 and 2, late winter and spring.</strong> A pre-emergent that stops crabgrass and other summer weeds as their seeds sprout, and a spray for the winter weeds already up, ${confirm(ctx, "such as henbit, chickweed and dandelion", "Are these the weeds Pro Spray would name?")}.</li>
      <li><strong>Visits 3 to 5, with the fertilizer.</strong> Weeds that are up are treated as needed.</li>
      <li><strong>Visit 6, fall.</strong> A pre-emergent that stops winter weeds, ${confirm(ctx, "such as annual bluegrass and henbit", "Are these the weeds Pro Spray would name?")}, and a spray for what is up.</li>
    </ul>
    <p>The timing matters more than the product. <a href="${ctx.href("/lawn-tips/when-to-apply-pre-emergent-oklahoma/")}">When weed prevention has to go down in central Oklahoma</a> explains why.</p>`,
  see: (ctx) => html`
    <ul>
      <li>Sprayed weeds ${confirm(ctx, "curl within days and die over one to three weeks", "What does Pro Spray tell customers to expect?")}.</li>
      <li>Weeds stopped in the soil never show. A clean lawn in summer is the result of the late-winter and spring visits.</li>
      <li>Some weeds take more than one treatment. Nutsedge and dallisgrass come back from roots, and a lawn that starts full of weeds takes a full season to clear.</li>
    </ul>`,
  price: (ctx) => priceWords(ctx, html`<p>${confirm(ctx, "Weed control is sold as part of the six-visit program, so the prevention and the spraying work together.", "Is weed control sold on its own, or only in the program?")}</p>`),
  questions: (ctx) => [
    ["Why are there still weeds after the first visit?", "A pre-emergent stops seeds that have not sprouted yet. Weeds already up need the spray, and tough ones need a second. A lawn that starts full of weeds takes a full season to clear."],
    ["Why treat for weeds in winter?", "In central Oklahoma, crabgrass and other summer weeds sprout as the soil warms in early spring. The treatment has to be in the soil before then, so the first visit comes in late winter."],
    ["Will it hurt my grass?", html`${confirm(ctx, "The products are chosen for the lawn grasses of central Oklahoma, mainly bermudagrass, and applied at label rates by a certified technician. Tell us if part of your lawn is fescue, zoysia or St. Augustine so we treat it correctly.", "How does Pro Spray handle lawns that are not bermudagrass?")}`],
    ["Do you treat flower beds?", html`${confirm(ctx, "No. Weed control is for the lawn. Beds are not treated.", "Does Pro Spray treat beds?")}`],
    ["What if it rains after you spray?", "If rain comes before a spray has dried and the weeds do not die, tell us within 30 days and we re-treat at no charge."],
  ],
  related: ["lawn-care", "lawn-fertilization", "core-aeration", "soil-testing"],
  photo: { file: "weed-control-spray.jpg", w: 1200, h: 800, alt: "A Pro Spray technician treating weeds in a bermudagrass lawn", want: "A technician spot-treating weeds in a bermudagrass lawn, close enough to see the spray wand" },
});
