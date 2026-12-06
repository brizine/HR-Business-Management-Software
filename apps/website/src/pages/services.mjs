import { html } from "../html.mjs";
import { estimateBand, servedStrip, servicesTiles, towns } from "../parts.mjs";

export default {
  path: "/services/",
  title: "Lawn Care & Turf Management in Norman, OK | Pro Spray",
  description: "Complete lawn care and turf management in Norman, Moore and South Oklahoma City: lawn service, grub control, flea & tick control, core aeration and soil testing.",
  h1: "Our Services",
  crumb: "Services",
  body: (ctx) => html`
${servicesTiles(ctx, { main: true })}
${servedStrip(ctx)}
<section class="sec"><div class="wrap narrow copy">
  <h2>Complete Care for Your Lawn</h2>
  <p>Pro Spray Lawn &amp; Pest provides complete lawn care and turf management for homes in ${towns(ctx)}.</p>
  <p>Everything starts with our <a href="${ctx.href("/eco-lawn-service/")}">Eco Lawn Service</a>, our lawn spray program: six timely scheduled treatments a year that combine <a href="${ctx.href("/weed-control/")}">weed control</a> and <a href="${ctx.href("/lawn-fertilization/")}">organic blended fertilizer</a> to make your lawn lush, green and weed free.</p>
  <p>From there, add the treatments your lawn calls for. <a href="${ctx.href("/grub-control/")}">Grub control</a> protects the roots of your grass. Our <a href="${ctx.href("/flea-tick-control/")}">flea &amp; tick program</a> lets your family and pets enjoy the yard. <a href="${ctx.href("/mole-cricket-control/")}">Mole cricket control</a> stops a destructive pest before the damage gets out of hand. <a href="${ctx.href("/core-aeration/")}">Core aeration</a> relieves compacted soil, and a <a href="${ctx.href("/soil-test/")}">soil test</a> tells us exactly what your lawn needs.</p>
  <p>All program applications are guaranteed.</p>
</div></section>
${estimateBand(ctx)}`,
};
