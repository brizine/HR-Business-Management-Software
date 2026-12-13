import { html } from "../html.mjs";
import { band, instantDetails, orText, phoneLink, towns } from "../parts.mjs";
import { phoneWords } from "../site.mjs";

/**
 * The instant estimate: find the address, shade the lawn on the aerial photo, give your details, then on to the
 * estimate Crewdesk makes (priced for the lawn they shaded). Its script (src/instant.js) runs on this page only. While
 * the office has the site on the request form, the page sends visitors to it.
 */
export default {
  path: "/instant-estimate/",
  title: "Instant Lawn Care Estimate | Pro Spray",
  description: "Find your address, shade your lawn on the aerial photo, and see your Pro Spray lawn care prices straight away.",
  h1: "Instant Estimate",
  crumb: "Instant Estimate",
  // The same visitors the Free Estimate page is for: search engines are sent there.
  noindex: true,
  instant: true,
  body: (ctx) => html`
${band(ctx, { title: "Your Instant Estimate", hills: true })}
<div class="grey"><div class="wrap ie-wrap">
  <div class="card ie-card" data-instant data-max="${ctx.facts.instantMaxSqFt ?? 20000}">
    <ol class="ie-dots" aria-label="Steps">
      <li data-dot="address" aria-current="step">Address</li>
      <li data-dot="shade">Shade your lawn</li>
      <li data-dot="details">Your details</li>
      <li>Your prices</li>
    </ol>
    <p class="waitnote when-wait">We are not accepting new customers at this time. You can still see your price, and we will contact you first when a spot opens in your area.</p>

    <section data-step="address" aria-labelledby="ie-h-address">
      <h2 id="ie-h-address">Where is your lawn?</h2>
      <p>Type your street address and pick it from the list. We serve ${towns(ctx)}.</p>
      <div class="field ie-find">
        <label for="ie-address">Street address</label>
        <input id="ie-address" name="address" autocomplete="off" maxlength="200" role="combobox" aria-autocomplete="list" aria-expanded="false" aria-controls="ie-list">
        <ul id="ie-list" class="ie-list" role="listbox" aria-label="Addresses" hidden></ul>
        <p class="err" id="ie-address-err" role="alert" hidden></p>
      </div>
      <button class="btn btn-coral" type="button" data-find>Find My Lawn</button>
    </section>

    <section data-step="shade" aria-labelledby="ie-h-shade" hidden>
      <h2 id="ie-h-shade">Shade your lawn</h2>
      <p class="ie-where" data-where></p>
      <ol class="ie-how">
        <li>Tap the corners of your <strong>front lawn</strong> on the photo, one after another. Tap the first corner again, or <strong>Done with this area</strong>, to close it.</li>
        <li>Choose <strong>Back lawn</strong> and do the same for the back.</li>
        <li>Inside a lawn, shade the house, driveway, patio or flower beds with <strong>Leave out</strong>.</li>
      </ol>
      <p class="mute">Drag the photo to move it, and zoom with two fingers or the + and − buttons.</p>
      <div class="ie-modes" role="group" aria-label="What you're shading">
        <button type="button" class="m-front" data-mode="front" aria-pressed="true">Front lawn</button>
        <button type="button" class="m-back" data-mode="back" aria-pressed="false">Back lawn</button>
        <button type="button" class="m-cut" data-mode="cut" aria-pressed="false">Leave out</button>
      </div>
      <div class="ie-map" data-map data-drawing="front" role="application" aria-label="Aerial photo of your property: tap to mark the corners of your lawn"></div>
      <div class="ie-tools">
        <button type="button" class="btn btn-plain" data-done disabled>Done with this area</button>
        <button type="button" class="btn btn-plain" data-undo disabled>Undo</button>
        <button type="button" class="btn btn-plain" data-clear disabled>Start over</button>
      </div>
      <p class="ie-total" data-total aria-live="polite">Nothing shaded yet.</p>
      <p class="err" data-shade-err role="alert" hidden></p>
      <div class="ie-big" data-too-big role="alert" hidden>
        <p><strong data-big-words></strong> We'll measure it for you instead: <a href="${ctx.href("/free-estimate/")}">send us the request form</a>, or call${orText} ${phoneLink(ctx)}.</p>
      </div>
      <button class="btn btn-coral" type="button" data-next>Next: Your Details</button>
      <p class="ie-alt"><a href="${ctx.href("/free-estimate/")}">I'd rather you measure it</a> · <button type="button" class="linkish" data-back-address>Change the address</button></p>
    </section>

    <section data-step="details" aria-labelledby="ie-h-details" hidden>
      <h2 id="ie-h-details">Your details</h2>
      <p>Your prices are on the next page, with the services for your lawn. Your price is based on your shading, and all measurements are verified before any service is scheduled.</p>
      ${instantDetails(ctx)}
      <p class="err" data-details-err role="alert" hidden></p>
      <p class="ie-alt" data-details-alt hidden><a href="${ctx.href("/free-estimate/")}">Send us the request form</a> and we'll measure your lawn for you.</p>
      <p class="ie-alt"><button type="button" class="linkish" data-back-shade>Back to the photo</button></p>
    </section>

    <section data-step="held" aria-labelledby="ie-h-held" hidden>
      <h2 id="ie-h-held">Thank you</h2>
      <p>We have your details and will be in touch with your prices. If it's urgent, call${orText} us at ${phoneWords(ctx.facts.phone)}.</p>
    </section>

    <noscript><p class="fail">The instant estimate needs JavaScript. <a href="${ctx.href("/free-estimate/")}">Send us the request form</a> instead, or call${orText} us at ${phoneWords(ctx.facts.phone)}.</p></noscript>
  </div>

  <div class="card" data-instant-off hidden>
    <h2>Online estimates aren't available just now</h2>
    <p><a href="${ctx.href("/free-estimate/")}">Send us the request form</a> and we'll measure your lawn and email your estimate, or call${orText} us at ${phoneLink(ctx)}.</p>
  </div>
</div></div>`,
};
