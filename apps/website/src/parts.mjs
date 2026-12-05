/** The pieces pages are made of: facts to confirm, photos, the request block, questions, cards. */
import { html, raw } from "./html.mjs";
import { FORM_SERVICES } from "./services.mjs";
import { e164, hoursLines, listWords, phoneWords } from "./site.mjs";

/**
 * A fact taken from the current website that the owner has not checked yet. The preview highlights it and
 * lists it on the review page; a build for the live site stops while any are left (see build.mjs).
 */
export function confirm(ctx, text, note) {
  ctx.pending.facts.push({ page: ctx.page.path, text: String(text), note: note ?? "" });
  return ctx.preview ? html`<mark class="cf" title="${note ? `To confirm: ${note}` : "To confirm"}">${text}</mark>` : html`${text}`;
}

/**
 * Something the owner has to settle that has no words on the page yet (pay for a job, who checks the policy).
 * The preview shows it as a note and lists it; the live site shows nothing, and is not built while any are left.
 */
export function todo(ctx, text) {
  ctx.pending.facts.push({ page: ctx.page.path, text: String(text), note: "" });
  return ctx.preview ? html`<p class="pv-note"><strong>To settle before launch:</strong> ${text}</p>` : "";
}

/**
 * A photo. Until the real file is in public/photos, a labelled box of the same shape stands in (so the page
 * does not jump when the photo arrives) and the photo is listed as still to come.
 * `want` says what the photo should show; `alt` is what a screen reader says once it is real.
 */
export function photo(ctx, { file, alt, w, h, want, caption, eager }) {
  const have = file && ctx.hasPublic(`photos/${file}`);
  if (!have) ctx.pending.photos.push({ page: ctx.page.path, file: file ?? "", want, size: `${w} × ${h}` });
  // The live site never shows an empty box: a photo that has not arrived leaves no gap.
  if (!have && !ctx.preview) return "";
  const inner = have
    ? html`<img src="${ctx.href(`/photos/${file}`)}" width="${w}" height="${h}" alt="${alt}"${eager ? raw(' fetchpriority="high"') : raw(' loading="lazy" decoding="async"')}>`
    : html`<div class="ph" style="aspect-ratio:${w}/${h}" role="img" aria-label="Photo to come: ${want}"><strong>Photo to come</strong><span>${want}</span></div>`;
  return html`<figure class="photo">${inner}${caption && have ? html`<figcaption>${caption}</figcaption>` : ""}</figure>`;
}

export const phoneIcon = raw('<svg width="18" height="18" viewBox="0 0 24 24" aria-hidden="true"><path fill="currentColor" d="M6.6 10.8a15.1 15.1 0 0 0 6.6 6.6l2.2-2.2a1 1 0 0 1 1-.25 11.4 11.4 0 0 0 3.6.6 1 1 0 0 1 1 1V20a1 1 0 0 1-1 1A17 17 0 0 1 3 4a1 1 0 0 1 1-1h3.5a1 1 0 0 1 1 1 11.4 11.4 0 0 0 .6 3.6 1 1 0 0 1-.25 1z"/></svg>');

/** The phone number as a link to tap. */
export const phoneLink = (ctx, cls = "") => html`<a${cls ? raw(` class="${cls}"`) : ""} href="tel:${e164(ctx.facts.phone)}">${phoneWords(ctx.facts.phone)}</a>`;

/** "Get my free estimate" or "Join the waiting list", whichever the company's switch says. */
export const ctaWords = html`<span class="when-open">Get my free estimate</span><span class="when-wait">Join the waiting list</span>`;

export const guarantee = html`<strong>Every program treatment is guaranteed.</strong> If one does not do its job, tell us within 30 days and we re-treat at no charge.`;

const field = (id, label, input) => html`<div class="field"><label for="${id}">${label}</label>${input}<p class="err" id="${id}-err" hidden></p></div>`;

/** What the form says when it could not be sent: what was typed stays, and the phone is one tap away. */
const failBox = (ctx, what) => html`
  <div class="fail" data-fail role="alert" tabindex="-1" hidden>
    <strong>We could not send your ${what} just now.</strong> What you typed is still here. Try again, or call us.
    <div class="btns"><button type="button" class="btn" data-retry>Try again</button><a class="btn btn-primary" href="tel:${e164(ctx.facts.phone)}">Call ${phoneWords(ctx.facts.phone)}</a></div>
  </div>`;

/** A box people never see; programs that fill in every box give themselves away. */
const trap = (id) => html`<div class="trap" aria-hidden="true"><label for="${id}">Leave this box empty</label><input id="${id}" name="lawn_code" tabindex="-1" autocomplete="off"></div>`;

/**
 * The request block that ends every page: two steps, the first saved as soon as it is sent.
 * `service` ticks that service for the visitor on step two.
 */
export function estimateBlock(ctx, { service, heading } = {}) {
  ctx.page.hasEstimate = true;
  const hours = hoursLines(ctx.facts.hours);
  return html`
<section class="est" id="estimate" aria-labelledby="est-h">
  <div class="wrap est-in">
    <div>
      <h2 id="est-h">${heading ?? html`<span class="when-open">Get a free estimate for your lawn</span><span class="when-wait">Join the waiting list</span>`}</h2>
      <p class="when-open">Tell us where the lawn is. We text or email your price within one business day.</p>
      <p class="when-wait">Our routes are full right now. Leave your address and we will contact you first when a spot opens near you.</p>
      <p>Or call ${phoneLink(ctx)}${hours.length ? html`, ${hours.join("; ")}` : ""}.</p>
      <p class="guarantee">${guarantee}</p>
    </div>
    <form class="form" data-estimate-form${service ? raw(` data-service="${service}"`) : ""} novalidate>
      <div data-step="1">
        ${field("f-name", "Your name", html`<input id="f-name" name="name" autocomplete="name" required maxlength="120">`)}
        <div class="field-row">
          ${field("f-street", "Street address", html`<input id="f-street" name="street" autocomplete="address-line1" required maxlength="200">`)}
          ${field("f-zip", "ZIP code", html`<input id="f-zip" name="zip" autocomplete="postal-code" inputmode="numeric" required maxlength="5">`)}
        </div>
        <div class="field">
          <label for="f-phone">Phone</label>
          <input id="f-phone" name="phone" type="tel" autocomplete="tel" inputmode="tel" required maxlength="40">
          <p class="err" id="f-phone-err" hidden></p>
          <label class="check small" for="f-consent"><input type="checkbox" id="f-consent" name="textConsent"><span>Text me about my request at this number. Message frequency varies. Message and data rates may apply. Reply STOP to opt out or HELP for help.</span></label>
        </div>
        ${trap("f-code")}
        <button class="btn btn-primary btn-big" type="submit">${ctaWords}</button>
        <p class="fine">Step 1 of 2. Your request is saved as soon as you send this.</p>
        <noscript><p class="fail">This form needs JavaScript. Please call us at ${phoneWords(ctx.facts.phone)}.</p></noscript>
      </div>
      <div data-step="2" hidden>
        <p class="got" data-got role="status"><strong>We have your request.</strong> Two more answers help us <span class="when-open">price it</span><span class="when-wait">place you</span>. Skip them if you like.</p>
        ${field("f-email", html`Email <span class="mute">(optional)</span>`, html`<input id="f-email" name="email" type="email" autocomplete="email" inputmode="email" maxlength="254">`)}
        <fieldset class="field">
          <legend>Which services?</legend>
          <div class="checks">
            ${FORM_SERVICES.map((s) => html`<label class="check" for="f-s-${s.key}"><input type="checkbox" id="f-s-${s.key}" name="services" value="${s.key}"${s.key === service ? raw(" checked") : ""}><span>${s.label}</span></label>`)}
          </div>
        </fieldset>
        <fieldset class="field">
          <legend>Which part of the yard?</legend>
          <div class="checks">
            <label class="check" for="f-y-front"><input type="radio" id="f-y-front" name="yard" value="front"><span>Front yard only</span></label>
            <label class="check" for="f-y-whole"><input type="radio" id="f-y-whole" name="yard" value="whole"><span>Whole yard</span></label>
          </div>
        </fieldset>
        ${field("f-message", html`Anything else we should know? <span class="mute">(optional)</span>`, html`<textarea id="f-message" name="message" maxlength="2000"></textarea>`)}
        <button class="btn btn-primary btn-big" type="submit">Send</button>
        <p class="fine"><a href="${ctx.href("/thank-you/")}">Skip. That is everything.</a></p>
      </div>
      ${failBox(ctx, "request")}
    </form>
  </div>
</section>`;
}

/** The job application, shown once a job is picked (or straight away on a job's own page). */
export function applyForm(ctx, { job } = {}) {
  return html`
<form class="form plain" data-apply-form${job ? raw(` data-job="${job.id}"`) : raw(" hidden")} novalidate aria-labelledby="apply-h">
  <h2 id="apply-h">Apply: <span data-job-title>${job?.title ?? ""}</span></h2>
  <div data-fields>
    <div class="cols">
      ${field("a-first", "First name", html`<input id="a-first" name="firstName" autocomplete="given-name" required maxlength="80">`)}
      ${field("a-last", "Last name", html`<input id="a-last" name="lastName" autocomplete="family-name" required maxlength="80">`)}
    </div>
    <div class="cols">
      ${field("a-email", "Email", html`<input id="a-email" name="email" type="email" autocomplete="email" inputmode="email" required maxlength="254">`)}
      ${field("a-phone", html`Phone <span class="mute">(optional)</span>`, html`<input id="a-phone" name="phone" type="tel" autocomplete="tel" inputmode="tel" maxlength="40">`)}
    </div>
    ${field("a-notes", html`Your experience, and when you could start <span class="mute">(optional)</span>`, html`<textarea id="a-notes" name="notes" maxlength="4000"></textarea>`)}
    ${trap("a-code")}
    <button class="btn btn-primary btn-big" type="submit">Send application</button>
    <noscript><p class="fail">This form needs JavaScript. Please call us at ${phoneWords(ctx.facts.phone)}.</p></noscript>
  </div>
  <p class="got" data-done role="status" hidden><strong>Thanks. We have your application.</strong> We read every one and will call or email you.</p>
  ${failBox(ctx, "application")}
</form>`;
}

/** Questions customers ask, each opening on a tap. `items` is [question, answer] pairs; an answer may be html. */
export const faq = (items) => html`<div class="faq">${items.map(([q, a]) => html`<details><summary>${q}</summary><div><p>${a}</p></div></details>`)}</div>`;

/** Linked cards: [address, name, one line]. */
export const cards = (ctx, items) => html`<ul class="cards">${items.map(([path, name, line]) => html`<li class="card"><a href="${ctx.href(path)}"><h3>${name}</h3><p>${line}</p></a></li>`)}</ul>`;

/** The trail above a page's heading: Home, then where this page sits. */
export const crumbs = (ctx, trail) => html`<nav class="crumbs" aria-label="You are here"><a href="${ctx.href("/")}">Home</a>${trail.map(([path, name]) => html` › <a href="${ctx.href(path)}">${name}</a>`)}</nav>`;

/** "Norman, Moore and South Oklahoma City", from the towns kept in Crewdesk. */
export const towns = (ctx) => listWords(ctx.facts.areas.map((a) => a.name));

/** A page's opening: trail, heading, the short answer, and the button down to the request block. */
export function opener(ctx, { trail = [], h1, lead, button = true, aside }) {
  return html`
<div class="hero">
  <div class="wrap${aside ? " hero-in" : " narrow"}">
    <div>
      ${trail.length || ctx.page.path !== "/" ? crumbs(ctx, trail) : ""}
      <h1>${h1}</h1>
      ${lead ? html`<p class="lead">${lead}</p>` : ""}
      ${button ? html`<p><a class="btn btn-primary btn-big" href="#estimate">${ctaWords}</a></p>` : ""}
    </div>
    ${aside ?? ""}
  </div>
</div>`;
}
