import { html } from "../html.mjs";
import { estimateBlock, opener } from "../parts.mjs";
import { e164, hoursLines, phoneWords } from "../site.mjs";

export default {
  path: "/contact/",
  title: "Contact Pro Spray Lawn & Pest | Norman, OK",
  description: "Call, email or visit Pro Spray Lawn & Pest in Norman, Oklahoma. Office hours, address and the quickest way to get an answer.",
  h1: "Contact Pro Spray",
  crumb: "Contact",
  business: true,
  body: (ctx) => {
    const f = ctx.facts;
    const street = [f.addressLine1, f.addressLine2].filter(Boolean).join(", ");
    const map = `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(`${street}, ${f.city}, ${f.state} ${f.zip}`)}`;
    const text = e164(f.textNumber);
    return html`
${opener(ctx, { h1: "Contact Pro Spray", lead: "The office answers the phone on weekdays. A message left after hours is answered the next business day.", button: false })}
<div class="sec"><div class="wrap cols">
  <div>
    <h2>Call or write</h2>
    <div class="btns">
      <a class="btn btn-primary" href="tel:${e164(f.phone)}">Call ${phoneWords(f.phone)}</a>
      ${text ? html`<a class="btn" href="sms:${text}">Text us</a>` : ""}
      <a class="btn" href="mailto:${f.email}">Email us</a>
    </div>
    <p style="margin-top:1em"><a href="mailto:${f.email}">${f.email}</a></p>
    <h2>Office hours</h2>
    ${hoursLines(f.hours).map((h) => html`<p>${h}</p>`)}
  </div>
  <div>
    <h2>Office</h2>
    <address style="font-style:normal">${ctx.site.name}<br>${street}<br>${f.city}, ${f.state} ${f.zip}</address>
    <p><a class="btn" href="${map}" rel="noopener">Directions</a></p>
    <h2>Already a customer?</h2>
    <p><a href="${ctx.href("/customers/")}">Log in to your account</a> to pay an invoice or update your card.</p>
  </div>
</div></div>
${estimateBlock(ctx)}`;
  },
};
