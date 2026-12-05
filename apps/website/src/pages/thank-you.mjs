import { html } from "../html.mjs";
import { phoneLink } from "../parts.mjs";

const thanks = {
  path: "/thank-you/",
  title: "Thank You | Pro Spray Lawn & Pest",
  description: "We have your request.",
  h1: "Thanks. We have your request.",
  noindex: true,
  body: (ctx) => html`
<div class="hero" data-thanks><div class="wrap narrow">
  <h1>Thanks. We have your request.</h1>
  <p class="lead when-open">We will text or email your estimate within one business day.</p>
  <p class="lead when-wait">You are on the waiting list. We will contact you first when a spot opens near you.</p>
</div></div>
<div class="sec"><div class="wrap narrow">
  <h2>While you wait</h2>
  <ul>
    <li>Something to add or change? Call ${phoneLink(ctx)}.</li>
    <li>Read <a href="${ctx.href("/lawn-tips/six-visit-lawn-program/")}">what the six visits do</a>.</li>
    <li>See <a href="${ctx.href("/services/")}">every service</a> we offer.</li>
  </ul>
  <p><a class="btn" href="${ctx.href("/")}">Back to the home page</a></p>
</div></div>`,
};

const missing = {
  path: "/404/",
  title: "Page Not Found | Pro Spray Lawn & Pest",
  description: "That page is not here.",
  h1: "That page is not here",
  noindex: true,
  body: (ctx) => html`
<div class="hero"><div class="wrap narrow">
  <h1>That page is not here</h1>
  <p class="lead">The address may have changed when the site was rebuilt. These will get you where you were going.</p>
  <div class="btns">
    <a class="btn btn-primary" href="${ctx.href("/")}">Home</a>
    <a class="btn" href="${ctx.href("/services/")}">Services</a>
    <a class="btn" href="${ctx.href("/free-estimate/")}"><span class="when-open">Free estimate</span><span class="when-wait">Waiting list</span></a>
    <a class="btn" href="${ctx.href("/customers/")}">Customer login</a>
  </div>
  <p style="margin-top:1em">Or call ${phoneLink(ctx)}.</p>
</div></div>`,
};

export default [thanks, missing];
