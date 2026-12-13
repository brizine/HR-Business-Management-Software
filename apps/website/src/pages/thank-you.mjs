import { html } from "../html.mjs";
import { band, infoPage, orText, phoneLink } from "../parts.mjs";

const thanks = {
  path: "/thank-you/",
  title: "Thank You | Pro Spray Lawn & Pest",
  description: "We have received your request.",
  h1: "Pro Spray Lawn & Pest",
  noindex: true,
  body: (ctx) => infoPage(ctx, {
    title: "Pro Spray Lawn & Pest",
    card: html`
  <div data-thanks>
    <h2 class="fancy">Thank You for your Request</h2>
    <p class="strong">We have received your request.</p>
    <p data-thanks-wait hidden>You are on our waiting list, and we will contact you first when a spot opens in your area.</p>
    <p>Requests are usually processed in one business day. Estimates will be emailed. All other requests will be returned by email, text or personal phone call.</p>
    <p>Thanks,<br>Pro Spray Lawn &amp; Pest</p>
    <p class="center"><a class="btn" href="${ctx.href("/")}">Back to the Home Page</a></p>
  </div>`,
  }),
};

const missing = {
  path: "/404/",
  title: "Page Not Found | Pro Spray Lawn & Pest",
  description: "That page is not here.",
  h1: "Page Not Found",
  noindex: true,
  body: (ctx) => html`
${band(ctx, { title: "Page Not Found", hills: true })}
<div class="thanks"><div class="wrap narrow">
  <h2>We could not find that page</h2>
  <p>The address may have changed when our website was rebuilt. One of these will get you where you were going.</p>
  <div class="btns" style="justify-content:center">
    <a class="btn" href="${ctx.href("/")}">Home</a>
    <a class="btn" href="${ctx.href("/services/")}">Our Services</a>
    <a class="btn btn-coral" data-est-link href="${ctx.href("/free-estimate/")}"><span class="when-open">Free Estimate</span><span class="when-wait">Waiting List</span></a>
    ${ctx.facts.loginUrl ? html`<a class="btn btn-lime" href="${ctx.facts.loginUrl}" rel="noopener">My Account</a>` : ""}
  </div>
  <p style="margin-top:1.5em">Or call${orText} us at ${phoneLink(ctx)}.</p>
</div></div>`,
};

export default [thanks, missing];
