import { html } from "../html.mjs";
import { confirm, estimateBlock, phoneLink } from "../parts.mjs";

export default {
  path: "/free-estimate/",
  title: "Free Lawn Care Estimate in Norman, OK | Pro Spray",
  description: "Ask for a free lawn care estimate in Norman, Moore or South Oklahoma City. Send your address and phone number, and Pro Spray texts or emails a price within one business day.",
  h1: "Free lawn care estimate",
  crumb: "Free estimate",
  body: (ctx) => html`
<div class="hero"><div class="wrap narrow">
  <h1><span class="when-open">Free lawn care estimate</span><span class="when-wait">Join the waiting list for lawn care</span></h1>
  <p class="lead when-open">Three boxes to fill in, and your request is with us. No visit to arrange.</p>
  <p class="lead when-wait">Our routes are full right now. Three boxes to fill in, and you are first in line when a spot opens near you.</p>
</div></div>
${estimateBlock(ctx, { heading: html`<span class="when-open">Tell us where the lawn is</span><span class="when-wait">Tell us where the lawn is</span>` })}
<div class="sec"><div class="wrap narrow">
  <h2>What happens next</h2>
  <ol class="when-open">
    <li>Your request is saved the moment you send the first step.</li>
    <li>${confirm(ctx, "We work out a price from the size of your lawn.", "How is the lawn measured for an estimate: from aerial pictures, or a visit?")}</li>
    <li>We text or email the price within one business day.</li>
  </ol>
  <ol class="when-wait">
    <li>Your request is saved the moment you send the first step.</li>
    <li>Your address goes on the list for your part of town.</li>
    <li>When a route there has room, we contact you before anyone else.</li>
  </ol>
  <p>Rather talk? Call ${phoneLink(ctx)}.</p>
</div></div>`,
};
