import { html } from "../html.mjs";
import { confirm, estimateBlock, opener } from "../parts.mjs";
import { e164, phoneWords } from "../site.mjs";

export default {
  path: "/customers/",
  title: "Customer Login & Account Help | Pro Spray Lawn & Pest",
  description: "Pro Spray customers: log in to pay an invoice, update the card on file, see your service history or change your contact details.",
  h1: "Customer login",
  crumb: "Customer login",
  body: (ctx) => html`
${opener(ctx, { h1: "Customer login", lead: "Your account is open 24 hours a day, 7 days a week.", button: false })}
<div class="sec"><div class="wrap narrow">
  ${ctx.facts.loginUrl
    ? html`<p><a class="btn btn-primary btn-big" href="${ctx.facts.loginUrl}" rel="noopener">Log in to your account</a></p>`
    : html`<p>For help with your account, call <a href="tel:${e164(ctx.facts.phone)}">${phoneWords(ctx.facts.phone)}</a>.</p>`}
  <h2>What you can do there</h2>
  <ul>
    <li>Pay an invoice.</li>
    <li>Update the card on file.</li>
    <li>See your service history.</li>
    <li>Update your contact details.</li>
  </ul>
  <h2>No online account yet?</h2>
  <p>Call <a href="tel:${e164(ctx.facts.phone)}">${phoneWords(ctx.facts.phone)}</a> or email <a href="mailto:${ctx.facts.email}">${ctx.facts.email}</a>, and we will send your log-in instructions by email.</p>
  <h2>How billing works</h2>
  <p>${confirm(ctx, "A card on file is required before service is scheduled. Accounts are set to autopay, which charges the card on the day of service. To pay by check, turn autopay off in your account. A card is still kept on file, and it is charged if payment has not arrived after 30 days.", "From the current Start Service page. Still how billing works?")}</p>
  <h2>A question about a visit?</h2>
  <p>Call or email the office. If a treatment did not do its job, tell us within 30 days and we re-treat at no charge.</p>
</div></div>
${estimateBlock(ctx, { heading: html`<span class="when-open">Add a service or a second lawn</span><span class="when-wait">Ask about another lawn</span>` })}`,
};
