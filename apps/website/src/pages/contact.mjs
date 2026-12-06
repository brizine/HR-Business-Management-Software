import { html } from "../html.mjs";
import { infoPage, requestForm } from "../parts.mjs";

export default {
  path: "/contact/",
  title: "Contact Pro Spray Lawn & Pest | Norman, OK",
  description: (ctx) => `Contact Pro Spray Lawn & Pest in Norman, Oklahoma with any questions or concerns, or to receive your free estimate. Call, ${ctx.facts.textNumber ? "text, " : ""}email or fill out the form.`,
  h1: "Contact Us",
  crumb: "Contact Us",
  business: true,
  body: (ctx) => infoPage(ctx, {
    title: "Contact Us",
    card: html`
  <h2 class="fancy">How can we Help?</h2>
  <p class="strong">Contact us today with any questions or concerns, or to receive your free estimate.</p>
  <p>Please fill out the form below and we will contact you as soon as possible!</p>
  ${requestForm(ctx, { kind: "message" })}`,
  }),
};
