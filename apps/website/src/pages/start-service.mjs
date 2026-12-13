import { html } from "../html.mjs";
import { confirm, infoPage, requestForm } from "../parts.mjs";

export default {
  path: "/start-service/",
  title: "Start Service | Pro Spray Lawn & Pest",
  description: "Ready to start service with Pro Spray Lawn & Pest? Fill out the service request form, choose your services and we will set up your account.",
  h1: "Start Service",
  crumb: "Start Service",
  body: (ctx) => infoPage(ctx, {
    title: "Start Service",
    card: html`
  <h2 class="fancy">Service Request</h2>
  <p>${confirm(ctx, "All accounts require a credit card on file before service will be scheduled.", "The billing terms on this page are carried over from the current Start Service page. Still how billing works?")} Credit cards can be added securely to your account through the My Account button at the top of the page after the service request form is filled out. You will receive instructions in a secure email on how to set up your account.</p>
  <p>Accounts are set to autopay by default. Autopay charges the card on file the day of service. If you would prefer to pay by check, please switch autopay off in your account on our client portal. A credit card on file is required, even if paying by check. If payment has not been received after 30 days, the card on file will be charged.</p>
  <p>You may also contact our office and we will be happy to assist you in setting up your account over the phone.</p>
  <h3>Fill out the form for your service request</h3>
  ${requestForm(ctx, { kind: "start" })}`,
  }),
};
