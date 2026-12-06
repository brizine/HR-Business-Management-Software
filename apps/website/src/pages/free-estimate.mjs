import { html } from "../html.mjs";
import { infoPage, requestForm, towns, waitingWords } from "../parts.mjs";

export default {
  path: "/free-estimate/",
  title: "Free Lawn Care Estimate in Norman, OK | Pro Spray",
  description: "Get your free lawn care estimate from Pro Spray Lawn & Pest. Tell us where your lawn is and whether you would like the front yard only or the entire yard estimated.",
  h1: "Free Estimate",
  crumb: "Free Estimate",
  body: (ctx) => infoPage(ctx, {
    title: html`<span class="when-open">Free Estimate</span> <span class="when-wait">Join Our Waiting List</span>`,
    card: html`
  <h2 class="fancy"><span class="when-open">Get Your Free Estimate Today!</span><span class="when-wait">Join Our Waiting List Today!</span></h2>
  <div class="when-open">
    <p class="strong">Estimates are free, and there is no obligation.</p>
    <p>Fill out the form below and choose the front yard only or the entire yard. Requests are usually processed in one business day, and your estimate will be emailed to you. We proudly serve ${towns(ctx)}.</p>
  </div>
  <div class="when-wait">${waitingWords}</div>
  ${requestForm(ctx, { look: "wide" })}`,
  }),
};
