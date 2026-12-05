import { readFileSync } from "node:fs";
import { html, raw } from "../html.mjs";
import { band, confirm, todo } from "../parts.mjs";

const text = (name) => raw(readFileSync(new URL(`../legal/${name}.html`, import.meta.url), "utf8"));

const privacy = {
  path: "/privacy/",
  title: "Privacy Policy | Pro Spray Lawn & Pest",
  description: "How Pro Spray Lawn & Pest collects, uses and protects the information you give us on this website.",
  h1: "Privacy Policy",
  crumb: "Privacy Policy",
  body: (ctx) => html`
${band(ctx, { title: "Privacy Policy" })}
<div class="sec"><div class="wrap narrow legal-text">
  ${todo(ctx, "This policy is the current site's, with the web address changed. The owner or a lawyer should read it before launch.")}
  <h2>Text messages</h2>
  <p>${confirm(ctx, "If you tick the box asking us to text you, we use your mobile number only to message you about your request and your service. We do not sell or share mobile numbers, or your agreement to be texted, with anyone for their own marketing. Message frequency varies. Message and data rates may apply. Reply STOP to stop the messages, or HELP for help.", "New wording. Phone companies ask for this paragraph before they approve business texting.")}</p>
  ${text("privacy")}
</div></div>`,
};

const terms = {
  path: "/terms/",
  title: "Terms & Conditions | Pro Spray Lawn & Pest",
  description: "The terms that apply when you use the Pro Spray Lawn & Pest website.",
  h1: "Terms & Conditions",
  crumb: "Terms & Conditions",
  body: (ctx) => html`
${band(ctx, { title: "Terms & Conditions" })}
<div class="sec"><div class="wrap narrow legal-text">
  ${todo(ctx, "These terms are the current site's, with the web address changed. The owner or a lawyer should read them before launch.")}
  ${text("terms")}
</div></div>`,
};

export default [privacy, terms];
