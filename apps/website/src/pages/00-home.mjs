import { html } from "../html.mjs";
import { GUARANTEE, estimateBand, personIcon, pic, requestForm, servedStrip, servicesTiles, towns, years } from "../parts.mjs";

/** The customer quotes on the company's site (as it read in December 2026): the words, who said them, and what they were praising. */
const QUOTES = [
  ["Our lawn has never looked better. Thanks for the great service.", "Sarah Waltman", "Eco Friendly"],
  ["Nice to have a company like you that we can always depend on.", "Issac Nelson", "Dependable"],
  ["Very professional & courteous. You always make sure my lawn is weed free.", "Marc Brockhaus", "Professional"],
  ["Pro Spray has far exceeded my expectations. My lawn looks amazing!", "Evon Siegel", "Going Beyond"],
];

export default {
  path: "/",
  title: "Weed Control & Lawn Fertilization in Norman, OK | Pro Spray",
  description: "Pro Spray's six step Eco Lawn Service brings superior weed control and fertilization to lawns in Norman, Moore and South Oklahoma City. Every treatment is guaranteed.",
  h1: "Eco Friendly Lawn Service",
  business: true,
  body: (ctx) => html`
<section class="hero has-bg">
  ${pic(ctx, "hero", { cls: "bg", eager: true })}
  <div class="hero-in">
    <div>
      <h1>Eco Friendly Lawn Service</h1>
      <p>Pro Spray’s six step Eco Lawn Service provides superior weed control and fertilization by utilizing reduced pesticides and organic blended fertilizer, as compared to our competitors’ 7, 8 or 9 step programs. This is accomplished by using low use rate herbicides and blending long lasting organics into our fertilizer. This all adds up to a beautiful thick green lawn. To learn more, click the button below.</p>
      <p class="towns">Proudly serving ${towns(ctx)}.</p>
      <a class="btn" href="${ctx.href("/eco-lawn-service/")}">Learn More</a>
    </div>
    <div>
      <h2><span class="when-open">Get An Estimate!</span><span class="when-wait">Join Our Waiting List</span></h2>
      ${requestForm(ctx, { look: "glass", service: "lawn-care-program" })}
    </div>
  </div>
</section>

<section class="why" aria-labelledby="why-h">
  <div class="wrap">
    <h2 class="caps" id="why-h">Why Choose Us</h2>
    <p class="why-lead">To have your lawn look its best, trust Pro Spray Lawn &amp; Pest to get the job done right. We take great pride in the quality of our work and we understand the value of great service.</p>
    <div class="why-grid">
      <div class="why-left">
        <div class="why-item">
          <h3>Eco Friendly</h3>
          <p>From our Eco Lawn Service with organic blended fertilizer to the clean burning natural gas that powers our trucks, Pro Spray Lawn &amp; Pest does its part to leave an eco friendly footprint in your neighborhood.</p>
        </div>
        <div class="why-item">
          <h3>Expert Experience</h3>
          <p>Our technicians receive continuing education and are certified by the State of Oklahoma. With over ${years()} years of experience, Pro Spray Lawn &amp; Pest has what it takes to get the job done.</p>
        </div>
      </div>
      <div class="why-right">
        <div class="why-item">
          <h3>Local Advantage</h3>
          <p>We are a locally owned and operated business. The money spent with us stays right here supporting our local economy. We specialize in turf specific to our local area.</p>
        </div>
        <div class="why-item">
          <h3>Our Guarantee</h3>
          <p>All program applications are guaranteed. ${GUARANTEE}</p>
        </div>
      </div>
      <div class="why-photo">${pic(ctx, "technician")}</div>
    </div>
  </div>
</section>

<section class="say" aria-labelledby="say-h">
  <div class="say-top has-bg">
    ${pic(ctx, "blades", { cls: "bg" })}
    <h2 class="caps" id="say-h">What Our Customers Say</h2>
    <hr class="rule">
  </div>
  <div class="quotes" data-quotes>
    <ul tabindex="0" aria-label="What our customers say">
      ${QUOTES.map(([words, who, about]) => html`
      <li>
        <blockquote><p>“${words}”</p></blockquote>
        <div class="who">${personIcon}<div><cite>${who}</cite><span>${about}</span></div></div>
      </li>`)}
    </ul>
    <div class="dots">${QUOTES.map(([, who], i) => html`<button type="button" aria-label="Show what ${who} said" aria-current="${i === 0 ? "true" : "false"}"></button>`)}</div>
  </div>
</section>

${servicesTiles(ctx)}
${servedStrip(ctx)}
${estimateBand(ctx, { service: "lawn-care-program" })}`,
};
