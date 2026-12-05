import { html } from "../html.mjs";
import { confirm } from "../parts.mjs";
import { priceWords, servicePage } from "../service.mjs";

export default servicePage({
  path: "/lawn-fertilization/",
  title: "Lawn Fertilization in Norman, Moore & South OKC | Pro Spray",
  description: "Lawn fertilization in Norman, Moore and South Oklahoma City: three feedings through the growing season with fertilizer blended with organics. Part of a six-visit program.",
  h1: "Lawn fertilization in Norman, Moore and South Oklahoma City",
  crumb: "Lawn fertilization",
  trail: [["/lawn-care/", "Lawn care"]],
  formKey: "fertilization",
  answer: () => "Fertilization feeds your lawn three times through the growing season, on visits 3, 4 and 5 of the six-visit program. The fertilizer is blended with organic biosolids, which release slowly and keep the grass fed between visits.",
  included: (ctx) => html`
    <ul>
      <li><strong>Three feedings, late spring to late summer.</strong> That is when bermudagrass is growing and can use them.</li>
      <li><strong>Fertilizer blended with organic biosolids.</strong> The organic part breaks down slowly, so the lawn is fed for weeks.</li>
      <li><strong>Weeds treated on the same visit,</strong> as needed, and a check for pest damage on visits 4 and 5.</li>
    </ul>
    <p>If a lawn does not respond, a <a href="${ctx.href("/soil-testing/")}">soil test</a> shows what is missing.</p>`,
  see: (ctx) => html`
    <ul>
      <li>Greener grass in ${confirm(ctx, "about two weeks", "Right for the fertilizer used?")}, given rain or watering.</li>
      <li>Thicker turf by late summer. Thick grass shades the soil and leaves weeds less room.</li>
      <li>Steady color between visits, without the surge of growth that quick-release fertilizer brings.</li>
    </ul>`,
  price: (ctx) => priceWords(ctx, html`<p>${confirm(ctx, "Fertilization is sold as part of the six-visit program, so the feeding and the weed control work together.", "Is fertilization sold on its own, or only in the program?")}</p>`),
  questions: (ctx) => [
    ["Why only three feedings?", html`${confirm(ctx, "Bermudagrass grows from late spring to early fall and uses fertilizer then. Fed in winter, the fertilizer goes to the weeds.", "Is this how Pro Spray explains the schedule?")}`],
    ["What are organic biosolids?", html`${confirm(ctx, "An organic fertilizer made from solids recovered at water treatment plants, treated and dried into granules. It releases nutrients slowly and adds organic matter to the soil.", "How does Pro Spray describe biosolids to customers?")}`],
    ["Do I need to water it in?", html`${confirm(ctx, "The note left after each visit says whether to water and when.", "Is watering advice left with each visit?")}`],
    ["Will fertilizer burn my lawn in summer?", html`${confirm(ctx, "Slow-release fertilizer applied at label rates feeds over weeks and is far less likely to burn than quick-release fertilizer.", "Comfortable with this wording?")}`],
    ["What if the lawn does not green up?", "Tell us within 30 days and we re-treat at no charge. If it still lags, a soil test usually shows why."],
  ],
  related: ["lawn-care", "weed-control", "soil-testing", "core-aeration"],
  photo: { file: "fertilization-spreader.jpg", w: 1200, h: 800, alt: "A Pro Spray technician spreading fertilizer on a lawn in Moore", want: "A technician with a spreader on a lawn in summer, green grass in the frame" },
});
