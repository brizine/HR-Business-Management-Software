import { html } from "../html.mjs";
import { infoPage, requestForm } from "../parts.mjs";

export default {
  path: "/my-account/",
  title: "My Account | Pro Spray Lawn & Pest",
  description: "Update your card on file, pay your invoice online, view your service history or update your contact info, 24 hours a day, 7 days a week.",
  h1: "My Account",
  crumb: "My Account",
  body: (ctx) => infoPage(ctx, {
    title: "My Account",
    before: ctx.facts.loginUrl ? html`
  <div class="loginbox">
    <p>Already have an Online Account? Please use the Log In button below.</p>
    <a class="btn btn-lime" href="${ctx.facts.loginUrl}" rel="noopener">Account Log In</a>
  </div>` : "",
    card: html`
  <h2 class="fancy">My Account</h2>
  <p class="strong">Update your card on file, pay your invoice online, view your service history or update your contact info.</p>
  <p>Do all of this from the Account Log In button at the top of every page. It’s available to you 24 hours a day, 7 days a week. Just fill out the Request Online Account form below and you will receive your log on instructions in a secure email.</p>
  <h3>Request Online Account</h3>
  ${requestForm(ctx, { kind: "account" })}`,
  }),
};
