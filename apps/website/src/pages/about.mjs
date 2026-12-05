import { html } from "../html.mjs";
import { GUARANTEE, band, confirm, estimateBand, pic, servedStrip } from "../parts.mjs";

export default {
  path: "/about/",
  title: "About Pro Spray Lawn & Pest | Family Owned in Norman, OK",
  description: "Pro Spray Lawn & Pest is a family business, locally owned and operated, serving the Norman and Moore area. Our technicians are certified by the State of Oklahoma.",
  h1: "Pro Spray Lawn & Pest",
  crumb: "About",
  business: true,
  body: (ctx) => html`
${band(ctx, { title: "Pro Spray Lawn & Pest", sub: html`Family Owned &amp; Operated for ${confirm(ctx, "25 Years", "The current site says 24 years in some places and 25 in others. Which is right today?")}`, hills: true })}
<div class="about"><div class="wrap">
  <div class="about-row">
    ${pic(ctx, "house")}
    <div>
      <h2>About Us</h2>
      <p>With ${confirm(ctx, "over 25 years", "The same number as in the band above.")} of experience, Pro Spray Lawn &amp; Pest serves the Norman, Moore and South Oklahoma City area. Our technicians receive continuing education and are certified by the State of Oklahoma.</p>
      <p>We are a family business that is locally owned and operated. Our eco friendly business model starts with blending organics into our fertilizer and continues through to the clean burning natural gas that powers our trucks.</p>
    </div>
  </div>
  <div class="about-row flip">
    ${pic(ctx, "family")}
    <div>
      <h2>Local Advantage</h2>
      <p>Here at Pro Spray Lawn &amp; Pest your lawn is not just another lawn to us. You are part of our local neighborhood and we want our neighborhood to look its best.</p>
      <p>When you contact Pro Spray Lawn &amp; Pest, you get one of our friendly local employees, not a call center located in some distant land.</p>
    </div>
  </div>
  <div class="about-row">
    ${pic(ctx, "guarantee", { cls: "badge" })}
    <div>
      <h2>Our Guarantee</h2>
      <p>All program applications are guaranteed. ${GUARANTEE}</p>
    </div>
  </div>
</div></div>
${servedStrip(ctx)}
${estimateBand(ctx)}`,
};
