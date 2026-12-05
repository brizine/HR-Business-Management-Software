import { html } from "../html.mjs";
import { cards, confirm, estimateBlock, opener, towns } from "../parts.mjs";
import { SERVICE_CARDS } from "../service.mjs";

const YEAR = (ctx) => [
  [confirm(ctx, "Late winter", "When does each service run through the year?"), "Visit 1 of the lawn care program: weed control before spring weeds sprout."],
  [confirm(ctx, "Spring"), "Visit 2: weed control again. Grub control goes down. Flea and tick treatments start."],
  [confirm(ctx, "Late spring and summer"), "Visits 3, 4 and 5: fertilization, with weeds treated as needed. Core aeration. Mole cricket control. Flea and tick treatments continue every 5 to 7 weeks."],
  [confirm(ctx, "Fall"), "Visit 6: weed control before winter weeds sprout. The last flea and tick treatment."],
  ["Any time", "Soil testing, when a lawn is not responding."],
];

export default {
  path: "/services/",
  title: "Turf Management & Lawn Services in Norman, OK | Pro Spray",
  description: "Every Pro Spray lawn service in one place: weed control, fertilization, grub control, flea and tick, core aeration, soil testing and mole cricket control, and when each happens.",
  h1: "Turf management: every lawn service, through the year",
  crumb: "Services",
  body: (ctx) => html`
${opener(ctx, { h1: "Turf management: every lawn service, through the year", lead: `Turf management means looking after the grass itself: feeding it, keeping weeds and pests out of it, and fixing the soil under it. These are the services Pro Spray offers in ${towns(ctx)}, and when each one happens.` })}
<div class="sec"><div class="wrap">
  <h2>The services</h2>
  ${cards(ctx, Object.values(SERVICE_CARDS))}
</div></div>
<div class="sec soft"><div class="wrap narrow">
  <h2>The year on your lawn</h2>
  <table class="tbl">
    <thead><tr><th scope="col">When</th><th scope="col">What happens</th></tr></thead>
    <tbody>${YEAR(ctx).map(([when, what]) => html`<tr><td>${when}</td><td>${what}</td></tr>`)}</tbody>
  </table>
</div></div>
<div class="sec"><div class="wrap narrow">
  <h2>Home lawns, and more</h2>
  <p>Most of our work is home lawns. ${confirm(ctx, "For a business property, a rental or a shared green space, call us and we will tell you what we can do.", "Does Pro Spray take commercial and HOA work?")}</p>
  <p>Pro Spray treats lawns. ${confirm(ctx, "We do not mow, and we do not treat inside homes.", "Confirm what Pro Spray does not do.")}</p>
</div></div>
${estimateBlock(ctx)}`,
};
