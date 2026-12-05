import { html } from "../html.mjs";
import { cards, confirm, estimateBlock, opener, towns } from "../parts.mjs";
import { visitTable } from "./00-home.mjs";

const TIPS = [
  ["/lawn-tips/six-visit-lawn-program/", "What a six-visit lawn program does, visit by visit", "Why the visits fall when they do, and what each one leaves behind."],
  ["/lawn-tips/when-to-apply-pre-emergent-oklahoma/", "When weed prevention has to go down in central Oklahoma", "Weed prevention only works on seeds that have not sprouted yet. Here is how the timing is set."],
  ["/lawn-tips/grub-damage-or-drought/", "How to tell grub damage from drought", "Both leave brown patches in late summer. Three checks you can do in your own yard."],
];
const trail = [["/lawn-tips/", "Lawn tips"]];
const more = (ctx, path) => html`
<div class="sec soft"><div class="wrap">
  <h2>More lawn tips</h2>
  ${cards(ctx, TIPS.filter(([p]) => p !== path))}
</div></div>`;

const index = {
  path: "/lawn-tips/",
  title: "Lawn Tips for Central Oklahoma | Pro Spray",
  description: "Plain answers about lawns in Norman, Moore and South Oklahoma City: when weed prevention goes down, what a six-visit program does, and how to tell grub damage from drought.",
  h1: "Lawn tips for central Oklahoma",
  crumb: "Lawn tips",
  body: (ctx) => html`
${opener(ctx, { h1: "Lawn tips for central Oklahoma", lead: `Plain answers to the questions customers in ${towns(ctx)} ask us most.`, button: false })}
<div class="sec"><div class="wrap">
  ${cards(ctx, TIPS)}
</div></div>
${estimateBlock(ctx)}`,
};

const program = {
  path: "/lawn-tips/six-visit-lawn-program/",
  title: "What a Six-Visit Lawn Program Does, Visit by Visit",
  description: "A lawn care program is a calendar. Here is what each of Pro Spray's six visits does for a central Oklahoma lawn, and why it comes when it does.",
  h1: "What a six-visit lawn program does, visit by visit",
  crumb: "The six-visit program",
  trail,
  body: (ctx) => html`
${opener(ctx, { trail, h1: "What a six-visit lawn program does, visit by visit", lead: "A lawn care program is a calendar. Each visit does a job that only works at that time of year. Here is what the six visits do, and why they come when they do." })}
<div class="sec"><div class="wrap narrow">
  <h2>The six visits</h2>
  ${visitTable(ctx)}
  <h2>Why weed control comes first and last</h2>
  <p>Most lawn weeds grow from seed, and each kind sprouts in its own season. Summer weeds such as crabgrass sprout as the soil warms in spring. Winter weeds such as henbit and annual bluegrass sprout as it cools in fall.</p>
  <p>A weed-prevention treatment only works on seeds that have not sprouted yet. So it has to be on the lawn before each season of sprouting: ahead of spring, and again ahead of fall. Those are visits 1, 2 and 6. <a href="${ctx.href("/lawn-tips/when-to-apply-pre-emergent-oklahoma/")}">More on that timing</a>.</p>
  <p>Each of those visits also treats the weeds that are already up, because prevention does nothing to a weed that is growing.</p>
  <h2>Why fertilizer comes in the middle</h2>
  <p>${confirm(ctx, "Bermudagrass, the grass in most lawns here, grows in the warm months and goes brown and dormant in winter.", "Is bermudagrass right as the main lawn grass for Pro Spray's customers? Which others should be named?")} Grass can only use fertilizer while it is growing. Feed it then and it thickens. A thick lawn shades the soil, and that leaves fewer places for weeds to start.</p>
  <p>That is why visits 3, 4 and 5 are the fertilizer visits. Weeds that are up get treated on the same visit.</p>
  <h2>What stays with you between visits</h2>
  <ul>
    <li><strong>Mowing.</strong> Mow often enough that you never cut more than a third of the blade at once.</li>
    <li><strong>Watering.</strong> Water deeply and less often, not a little every day.</li>
    <li><strong>Telling us.</strong> If weeds are still standing a few weeks after a visit, tell us within 30 days and we re-treat at no charge.</li>
  </ul>
  <p>See the <a href="${ctx.href("/lawn-care/")}">lawn care program</a> for what is included and what it costs.</p>
</div></div>
${more(ctx, "/lawn-tips/six-visit-lawn-program/")}
${estimateBlock(ctx, { service: "lawn-care-program" })}`,
};

const preEmergent = {
  path: "/lawn-tips/when-to-apply-pre-emergent-oklahoma/",
  title: "When to Apply Pre-Emergent in Central Oklahoma",
  description: "Pre-emergent weed control only works if it is down before weed seeds sprout. How the timing is set for lawns in Norman, Moore and South Oklahoma City.",
  h1: "When weed prevention has to go down in central Oklahoma",
  crumb: "When to apply pre-emergent",
  trail,
  body: (ctx) => html`
${opener(ctx, { trail, h1: "When weed prevention has to go down in central Oklahoma", lead: "Weed prevention, called pre-emergent, has to be on the lawn before the weed seeds sprout. Put down late, it does nothing to the weeds that are already growing." })}
<div class="sec"><div class="wrap narrow">
  <h2>What pre-emergent does</h2>
  <p>A pre-emergent treatment sits in the top of the soil. A seed that sprouts into it dies before it reaches the surface. You never see the weed.</p>
  <p>It does nothing to a weed that is already up. Those need a different treatment, sprayed on the leaves.</p>
  <h2>Spring: ahead of crabgrass</h2>
  <p>Crabgrass and the other summer weeds sprout when the soil warms in spring, not on a set date. A warm, early spring brings them on sooner.</p>
  <p>${confirm(ctx, "In central Oklahoma the first treatment goes down in late winter, while the soil is still cold.", "When does Pro Spray start and finish round 1, and round 2?")} That leaves time for rain or watering to carry it into the soil before the seeds wake.</p>
  <h2>Why spring takes two treatments</h2>
  <p>The treatment wears away over the weeks after it goes down. Summer weeds keep sprouting for months. A second treatment later in spring keeps the protection in place into summer.</p>
  <h2>Fall: ahead of winter weeds</h2>
  <p>Henbit, chickweed and annual bluegrass sprout as the soil cools in fall. They grow slowly through winter, and by early spring they are the green patches in a brown lawn.</p>
  <p>${confirm(ctx, "The fall treatment goes down before the soil cools, at the end of summer or in early fall.", "When does Pro Spray run round 6?")}</p>
  <h2>What can spoil it</h2>
  <ul>
    <li><strong>No water.</strong> ${confirm(ctx, "The treatment needs rain or watering in the days after it goes down to carry it into the soil.", "What watering advice does Pro Spray give after a pre-emergent visit?")}</li>
    <li><strong>Digging or heavy raking.</strong> Breaking up the soil surface opens gaps where seeds can sprout.</li>
    <li><strong>Seeding.</strong> Pre-emergent stops grass seed as well as weed seed. Tell us before you seed any part of the lawn.</li>
    <li><strong>A late start.</strong> Weeds that sprouted before the treatment have to be treated one by one.</li>
  </ul>
  <p>Weed prevention is three of the six visits in our <a href="${ctx.href("/lawn-care/")}">lawn care program</a>. See <a href="${ctx.href("/weed-control/")}">weed control</a> for what it treats.</p>
</div></div>
${more(ctx, "/lawn-tips/when-to-apply-pre-emergent-oklahoma/")}
${estimateBlock(ctx, { service: "weed-control" })}`,
};

const grubs = {
  path: "/lawn-tips/grub-damage-or-drought/",
  title: "Grub Damage or Drought? How to Tell in Your Lawn",
  description: "Brown patches in late summer can be grubs or dry soil. Three checks you can do in your own yard, and what to do about each.",
  h1: "How to tell grub damage from drought",
  crumb: "Grub damage or drought",
  trail,
  body: (ctx) => html`
${opener(ctx, { trail, h1: "How to tell grub damage from drought", lead: "Brown patches in late summer can be white grubs eating the roots, or a lawn that is short of water. Three checks in your own yard tell you which." })}
<div class="sec"><div class="wrap narrow">
  <h2>1. Pull on the grass</h2>
  <p>Take a handful of brown grass and pull. A dry lawn holds on: the roots are still there. A lawn with grubs lifts like a loose rug, because the roots have been eaten.</p>
  <h2>2. Look under it</h2>
  <p>Cut three sides of a square about a foot across, two to three inches deep, and fold the grass back. Grubs are white and curl into a C, with a brown head.</p>
  <p>Count them. ${confirm(ctx, "Fewer than ten in a square foot rarely needs treating.", "From the current Grub Control page. Still the number Pro Spray uses?")} Press the grass back down and water it.</p>
  <h2>3. Water it</h2>
  <p>Water the patch deeply. A dry lawn starts to green up within a week or two. A lawn with grubs does not, because it has no roots to drink with.</p>
  <h2>Other signs of grubs</h2>
  <ul>
    <li>Skunks, armadillos or birds digging in the lawn. They are after the grubs.</li>
    <li>${confirm(ctx, "Damage that shows from the middle of August through September.", "From the current Grub Control page.")}</li>
    <li>Patches that feel spongy underfoot.</li>
  </ul>
  <h2>What to do</h2>
  <p><strong>If it is drought:</strong> water deeply and less often, early in the morning.</p>
  <p><strong>If it is grubs:</strong> call us. ${confirm(ctx, "The treatment that prevents grubs goes down in early spring.", "From the current Grub Control page: one preventive application in early spring. Does Pro Spray also treat grubs found in late summer?")} See <a href="${ctx.href("/grub-control/")}">grub control</a>.</p>
</div></div>
${more(ctx, "/lawn-tips/grub-damage-or-drought/")}
${estimateBlock(ctx, { service: "grub-control" })}`,
};

export default [index, program, preEmergent, grubs];
