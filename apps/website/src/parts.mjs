/** The pieces pages are made of: the photo bands, the Our Services tiles, the forms, the office's details. */
import { html, raw } from "./html.mjs";
import { photoSrc, pic } from "./photos.mjs";
import { FORM_SERVICES, SERVICES, START_SERVICES } from "./services.mjs";
import { SITE, e164, hoursLines, listWords, phoneWords, yearsInBusiness } from "./site.mjs";

/**
 * A fact the owner has not checked yet. The preview highlights it and lists it on the review page; a build
 * for the live site stops while any are left (see build.mjs).
 */
export function confirm(ctx, text, note) {
  ctx.pending.facts.push({ page: ctx.page.path, text: String(text), note: note ?? "" });
  return ctx.preview ? html`<mark class="cf" title="${note ? `To confirm: ${note}` : "To confirm"}">${text}</mark>` : html`${text}`;
}

/**
 * Something the owner has to settle that has no words on the page yet. The preview shows it as a note and
 * lists it; the live site shows nothing, and is not built while any are left.
 */
export function todo(ctx, text) {
  ctx.pending.facts.push({ page: ctx.page.path, text: String(text), note: "" });
  return ctx.preview ? html`<p class="pv-note"><strong>To settle before launch:</strong> ${text}</p>` : "";
}

const icon = (d, size = 30) => raw(`<svg width="${size}" height="${size}" viewBox="0 0 24 24" aria-hidden="true"><path fill="currentColor" d="${d}"/></svg>`);
const ICONS = {
  phone: "M6.6 10.8a15.1 15.1 0 0 0 6.6 6.6l2.2-2.2a1 1 0 0 1 1-.25 11.4 11.4 0 0 0 3.6.6 1 1 0 0 1 1 1V20a1 1 0 0 1-1 1A17 17 0 0 1 3 4a1 1 0 0 1 1-1h3.5a1 1 0 0 1 1 1 11.4 11.4 0 0 0 .6 3.6 1 1 0 0 1-.25 1z",
  pin: "M12 2a7 7 0 0 0-7 7c0 5.2 7 13 7 13s7-7.8 7-13a7 7 0 0 0-7-7zm0 9.5A2.5 2.5 0 1 1 12 6.5a2.5 2.5 0 0 1 0 5z",
  clock: "M12 2a10 10 0 1 0 0 20 10 10 0 0 0 0-20zm.8 10.4 3.6 2.1-.8 1.3-4.3-2.6V7h1.5z",
  mail: "M20 4H4a2 2 0 0 0-2 2v12a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2V6a2 2 0 0 0-2-2zm0 4-8 5-8-5V6l8 5 8-5z",
  facebook: "M14 13.5h2.5l1-4H14v-2c0-1.03 0-2 2-2h1.5V2.14c-.326-.043-1.557-.14-2.857-.14C11.928 2 10 3.657 10 6.7v2.8H7v4h3V22h4z",
  chat: "M20 2H4a2 2 0 0 0-2 2v18l4-4h14a2 2 0 0 0 2-2V4a2 2 0 0 0-2-2zM7 9h10v2H7zm0-3h10v2H7zm0 6h7v2H7z",
  person: "M12 2a10 10 0 1 0 0 20 10 10 0 0 0 0-20zm0 4a3.4 3.4 0 1 1 0 6.8A3.4 3.4 0 0 1 12 6zm0 14.2a8.2 8.2 0 0 1-6.3-3c.9-1.9 3.4-3 6.3-3s5.400 1.100 6.300 3a8.200 8.200 0 0 1-6.300 3z",
};
export const phoneIcon = icon(ICONS.phone, 17);
export const personIcon = icon(ICONS.person, 46);

/** The phone number as a link to tap. */
export const phoneLink = (ctx, cls = "") => html`<a${cls ? raw(` class="${cls}"`) : ""} href="tel:${e164(ctx.facts.phone)}">${phoneWords(ctx.facts.phone)}</a>`;

/**
 * The years the company has been in business, as a number. It is counted when the site is built, and the page
 * counts it again from the visitor's own date (see app.js), so it turns over each January with no rebuild.
 */
export const years = () => html`<span data-years-since="${SITE.founded.year}-${String(SITE.founded.month).padStart(2, "0")}">${yearsInBusiness()}</span>`;

/**
 * Words that follow the texting number kept in Crewdesk. With no number there, the pages say "call" only.
 * With the office's own number there, they say "call or text". With a different number, the number to text
 * is shown on its own line. The page's script sets this again from Crewdesk, so it follows a change there.
 */
export const orText = raw('<span class="t-same"> or text</span>');
/** "Call" or "Call or Text", as a label. */
export const callLabel = raw('<span class="t-nosame">Call</span><span class="t-same">Call or Text</span>');
/** The number to text, as a link that opens the phone's messages. */
export const textLink = (ctx) => html`<a data-text-link href="sms:${e164(ctx.facts.textNumber)}"><span data-text-number>${phoneWords(ctx.facts.textNumber ?? "")}</span></a>`;

/** "Norman, Moore and South Oklahoma City", from the towns kept in Crewdesk. */
export const towns = (ctx) => listWords(ctx.facts.areas.map((a) => a.name));

/** The company's promise, in its own words. */
export const GUARANTEE = "We are committed to providing the highest quality service. If an application fails to give satisfactory results, simply let us know within 30 days and we will reapply the treatment at no charge.";

/** What the company says while its routes are full (the words of the notice on its current site). */
export const waitingWords = html`
  <p>Due to a shortage in staff, we are not accepting new customers at this time. At Pro Spray, we value quality over quantity. Once we are able to hire and train new lawn technicians to our standards, we will begin accepting new clients.</p>
  <p>Leave your details here and we will contact you first when a spot opens in your area. If you are a current customer and need assistance, please contact us as normal.</p>
  <p>Thank you for your understanding as we continue to grow.</p>`;

// ---- Photo bands ----

/** The band that heads an inner page: grass behind a service's name, the green hills behind the others. */
export function band(ctx, { title, sub, hills } = {}) {
  return html`
<div class="band has-bg${hills ? " band-hills" : ""}">
  ${pic(ctx, hills ? "bandHills" : "bandGrass", { cls: "bg", eager: true })}
  <div class="band-in"><h1>${title}</h1>${sub ? html`<p>${sub}</p>` : ""}</div>
</div>`;
}

/** Our Services: the six photo tiles. `main` makes its heading the page's own (on the Services page). */
export function servicesTiles(ctx, { main } = {}) {
  const heading = main ? html`<h1 class="caps" id="svc-h">Our Services</h1>` : html`<h2 class="caps" id="svc-h">Our Services</h2>`;
  return html`
<section class="svc has-bg" aria-labelledby="svc-h">
  ${pic(ctx, "servicesBg", { cls: "bg", eager: main })}
  <div class="wrap">
    ${heading}
    <hr class="rule">
    <ul class="tiles">
      ${SERVICES.map((s) => html`<li><a href="${ctx.href(s.path)}">${pic(ctx, s.photo)}<span>${s.tile}</span></a></li>`)}
    </ul>
  </div>
</section>`;
}

/** The green strip that says where the company works. */
export const servedStrip = (ctx) => html`<p class="served">Proudly serving ${towns(ctx)}. <a href="${ctx.href("/service-area/")}">See our service area</a></p>`;

// ---- Forms ----

const CONSENT = "Text me about my request. By ticking this box, you agree to receive text messages at the number provided from Pro Spray Lawn & Pest. Message frequency varies, and standard message and data rates may apply. You have the right to opt out at any time: reply STOP to any text message you receive from us. Reply HELP for assistance.";

const INPUTS = {
  firstName: 'autocomplete="given-name" maxlength="60"',
  lastName: 'autocomplete="family-name" maxlength="60"',
  street: 'autocomplete="address-line1" maxlength="200"',
  zip: 'autocomplete="postal-code" inputmode="numeric" maxlength="5"',
  phone: 'type="tel" autocomplete="tel" inputmode="tel" maxlength="40"',
  email: 'type="email" autocomplete="email" inputmode="email" maxlength="254"',
};

/** One labelled box. Every form on a page gets a prefix of its own, so two forms never share an id. */
const box = (p, name, label, { optional } = {}) => html`<div class="field"><label for="${p}-${name}">${label}</label><input id="${p}-${name}" name="${name}" ${raw(INPUTS[name])}${optional ? "" : raw(" required")}><p class="err" id="${p}-${name}-err" hidden></p></div>`;
const area = (p, name, label, { optional } = {}) => html`<div class="field"><label for="${p}-${name}">${label}</label><textarea id="${p}-${name}" name="${name}" maxlength="2000"${optional ? "" : raw(" required")}></textarea><p class="err" id="${p}-${name}-err" hidden></p></div>`;
const yardBox = (p) => html`<div class="field"><label for="${p}-yard">Please choose front yard only or entire yard for estimate</label><select id="${p}-yard" name="yard"><option value="whole">Estimate Front &amp; Back Yard</option><option value="front">Estimate Front Yard Only</option></select></div>`;
const consentBox = (p) => html`<label class="check" for="${p}-consent"><input type="checkbox" id="${p}-consent" name="textConsent"><span>${CONSENT}</span></label>`;
/** A box people never see; programs that fill in every box give themselves away. */
const trap = (p) => html`<div class="trap" aria-hidden="true"><label for="${p}-code">Leave this box empty</label><input id="${p}-code" name="lawn_code" tabindex="-1" autocomplete="off"></div>`;

/** What a form says when it could not be sent: what was typed stays, and the phone is one tap away. */
const failBox = (ctx, what) => html`
  <div class="fail" data-fail role="alert" tabindex="-1" hidden>
    <strong>We could not send your ${what} just now.</strong> What you typed is still here. Please try again, or give us a call${orText}.
    <div class="btns"><button type="button" class="btn" data-retry>Try again</button><a class="btn btn-plain" href="tel:${e164(ctx.facts.phone)}">Call ${phoneWords(ctx.facts.phone)}</a><a class="btn btn-plain fail-text" data-text-link href="sms:${e164(ctx.facts.textNumber)}">Text Us</a></div>
  </div>`;
const noScript = (ctx) => html`<noscript><p class="fail">This form needs JavaScript. Please call${orText} us at ${phoneWords(ctx.facts.phone)}.</p></noscript>`;

const WAIT_NOTE = "We are not accepting new customers at this time. Join our waiting list here and we will contact you first when a spot opens in your area.";

/**
 * While the office has the instant estimate on (Settings → Website in Crewdesk), every estimate form starts with a
 * button to it; the form stays below for anyone who would rather be measured. The page's script shows it (html.instant).
 */
const instantCta = (ctx) => html`<div class="ie-cta when-instant">
  <p><strong>See your price now.</strong> Find your address and shade your lawn on the aerial photo.</p>
  <a class="btn btn-coral" href="${ctx.href("/instant-estimate/")}">Get My Price Now</a>
  <p class="ie-or">Or send your details below and we'll measure it for you.</p>
</div>`;

/** The instant estimate's last step: who they are (its script sends it with the address and their shading). */
export function instantDetails(ctx) {
  const p = "ie";
  return html`<form class="form ie-form" data-ie-form novalidate>
  <div class="row two">${box(p, "firstName", "First Name")}${box(p, "lastName", "Last Name")}</div>
  <div class="row two">${box(p, "phone", "Cell Phone")}${box(p, "email", "Email")}</div>
  ${consentBox(p)}
  ${trap(p)}
  <button class="btn btn-coral" type="submit">See My Prices</button>
  ${failBox(ctx, "details")}
</form>`;
}

/**
 * A form that sends to Crewdesk. `kind` is what it is for: "estimate" (saved as a waiting-list request while
 * the company is full), "message" (Contact Us), "account" (Request Online Account) or "start" (Start Service). The
 * account and start pages are gone (an accepted estimate starts service now); their forms stay for any page
 * that wants one again.
 * `look` is where it sits: "glass" on the home page's photo, "wide" in the estimate band, "side" beside a
 * service's words, "card" inside a white card.
 */
export function requestForm(ctx, { kind = "estimate", look = "card", service } = {}) {
  const p = `f${(ctx.page.forms = (ctx.page.forms ?? 0) + 1)}`;
  let anchor = "";
  if (kind === "estimate" && !ctx.page.hasEstimate) { ctx.page.hasEstimate = true; anchor = raw(' id="estimate"'); }
  const open = html`<form class="form form-${look}"${anchor} data-form data-kind="${kind}"${service ? raw(` data-service="${service}"`) : ""} novalidate>`;
  const close = html`${trap(p)}`;

  if (kind === "message") {
    return html`${open}
  <div class="row two">${box(p, "firstName", "First Name")}${box(p, "lastName", "Last Name")}</div>
  ${box(p, "email", "Email")}
  ${box(p, "phone", "Phone")}
  ${area(p, "message", "Comments/Questions")}
  ${consentBox(p)}
  ${close}
  <button class="btn" type="submit">Send Message</button>
  ${noScript(ctx)}
  ${failBox(ctx, "message")}
</form>`;
  }

  if (kind === "account") {
    return html`${open}
  <div class="row two">${box(p, "firstName", "First Name")}${box(p, "lastName", "Last Name")}</div>
  <div class="row wide-narrow">${box(p, "street", "Address")}${box(p, "zip", "Zip Code")}</div>
  <div class="row two">${box(p, "email", "Email")}${box(p, "phone", "Phone")}</div>
  ${area(p, "message", "Message", { optional: true })}
  ${close}
  <button class="btn" type="submit">Send</button>
  ${noScript(ctx)}
  ${failBox(ctx, "request")}
</form>`;
  }

  if (kind === "start") {
    const label = (key) => FORM_SERVICES.find((s) => s.key === key).label;
    return html`${open}
  <div class="row two">${box(p, "firstName", "First Name")}${box(p, "lastName", "Last Name")}</div>
  <div class="row wide-narrow">${box(p, "street", "Address")}${box(p, "zip", "Zip Code")}</div>
  <div class="row two">${box(p, "email", "Email")}${box(p, "phone", "Phone#")}</div>
  <fieldset class="field">
    <legend>Choose Services to Start</legend>
    <div class="checks">
      ${START_SERVICES.map((key) => html`<label class="check" for="${p}-s-${key}"><input type="checkbox" id="${p}-s-${key}" name="services" value="${key}"><span>${label(key)}</span></label>`)}
    </div>
    <p class="err" id="${p}-services-err" hidden></p>
  </fieldset>
  <div class="field">
    <label class="check" for="${p}-agree"><input type="checkbox" id="${p}-agree" name="agree" required><span>I agree to the terms of the service request.</span></label>
    <p class="err" id="${p}-agree-err" hidden></p>
  </div>
  ${consentBox(p)}
  ${close}
  <button class="btn" type="submit">Send</button>
  ${noScript(ctx)}
  ${failBox(ctx, "request")}
</form>`;
  }

  // The estimate form, with the boxes in the order each place on the site has always had them.
  const note = html`<p class="waitnote when-wait">${WAIT_NOTE}</p>`;
  if (look === "glass") {
    return html`${open}
  ${instantCta(ctx)}
  ${note}
  <div class="row two">${box(p, "firstName", "First Name")}${box(p, "lastName", "Last Name")}</div>
  ${box(p, "street", "Street Address")}
  <div class="row zip-phone">${box(p, "zip", "Zip code")}${box(p, "phone", "Phone")}</div>
  ${box(p, "email", "Your Email Address")}
  ${yardBox(p)}
  ${consentBox(p)}
  ${close}
  <button class="btn btn-coral" type="submit"><span class="when-open">Get My Free Estimate!</span><span class="when-wait">Join the Waiting List</span></button>
  ${noScript(ctx)}
  ${failBox(ctx, "request")}
</form>`;
  }
  if (look === "side") {
    return html`${open}
  ${instantCta(ctx)}
  ${note}
  ${box(p, "firstName", "First Name")}
  ${box(p, "lastName", "Last Name")}
  ${box(p, "street", "Address")}
  ${box(p, "zip", "Zip Code")}
  ${box(p, "phone", "Phone#")}
  ${box(p, "email", "Email")}
  ${yardBox(p)}
  ${consentBox(p)}
  ${close}
  <button class="btn" type="submit"><span class="when-open">Send</span><span class="when-wait">Join the Waiting List</span></button>
  ${noScript(ctx)}
  ${failBox(ctx, "request")}
</form>`;
  }
  return html`${open}
  ${instantCta(ctx)}
  ${look === "card" ? note : ""}
  <div class="row two">${box(p, "firstName", "First Name")}${box(p, "lastName", "Last Name")}</div>
  <div class="row wide-narrow">${box(p, "street", "Address")}${box(p, "zip", "Zip Code")}</div>
  <div class="row two">${box(p, "email", "Email")}${box(p, "phone", "Phone")}</div>
  ${yardBox(p)}
  ${consentBox(p)}
  ${close}
  <button class="btn" type="submit">Send</button>
  ${noScript(ctx)}
  ${failBox(ctx, "request")}
</form>`;
}

/** The band that ends the home and Services pages: the big green call, with the form beside it. */
export function estimateBand(ctx, { service } = {}) {
  return html`
<section class="est" aria-labelledby="est-h">
  <div class="wrap est-in">
    <div>
      <h2 class="shout" id="est-h"><span class="when-open">Get Your Free Estimate Today!</span><span class="when-wait">Join Our Waiting List Today!</span></h2>
      <div class="lead when-wait">${waitingWords}</div>
    </div>
    ${requestForm(ctx, { look: "wide", service })}
  </div>
</section>`;
}

/**
 * Need a Quote? The estimate form that sits beside a service's words. While the office keeps a waiting list it
 * says so, like the site's other estimate forms: the heading and the button change with the switch.
 */
export const quoteAside = (ctx, { service } = {}) => html`
<aside class="quote" aria-labelledby="quote-h">
  <h2 id="quote-h"><span class="when-open">Need a Quote?</span><span class="when-wait">Join Our Waiting List</span></h2>
  ${requestForm(ctx, { look: "side", service })}
</aside>`;

/**
 * Words built in Crewdesk's builder (a job's posting), ready for a page. Crewdesk cleans what the office writes
 * before it is saved; this takes out anything that could run, all the same, and points links and pictures at the
 * site's own pages and files.
 */
export function builtWords(ctx, body) {
  return raw(String(body ?? "")
    .replace(/<\s*(script|style|iframe|object|embed|form)\b[\s\S]*?<\s*\/\s*\1\s*>/gi, "")
    .replace(/<\s*\/?\s*(script|style|iframe|object|embed|form|input|button|link|meta)\b[^>]*>/gi, "")
    .replace(/\son[a-z]+\s*=\s*("[^"]*"|'[^']*'|[^\s>]+)/gi, "")
    .replace(/\s(href|src)\s*=\s*(["'])\s*(javascript|data|vbscript):[^"']*\2/gi, "")
    .replace(/<a(?![^>]*\bhref\s*=)[^>]*>([\s\S]*?)<\/a>/gi, "$1")
    .replace(/(href|src)="\/(?!\/)/g, `$1="${ctx.base}/`));
}

/**
 * The employment application, shown once a job is picked (or straight away on a job's own page). The page's script
 * draws the job's own questions into it from the job's template in Crewdesk, and the box to sign in.
 */
export function applyForm(ctx, { job } = {}) {
  const field = (id, name, label, attrs, optional) => html`<div class="field"><label for="${id}">${label}</label><input id="${id}" name="${name}" ${raw(attrs)}${optional ? "" : raw(" required")}><p class="err" id="${id}-err" hidden></p></div>`;
  return html`
<form class="form form-card" data-apply-form${job ? raw(` data-job="${job.id}"`) : raw(" hidden")} novalidate aria-labelledby="apply-h">
  <h3 id="apply-h">Employment Application: <span data-job-title>${job?.title ?? ""}</span></h3>
  <div data-fields>
    <div class="row two">
      ${field("a-first", "firstName", "First Name", 'autocomplete="given-name" maxlength="80"')}
      ${field("a-last", "lastName", "Last Name", 'autocomplete="family-name" maxlength="80"')}
    </div>
    <div class="row two">
      ${field("a-email", "email", "Email", 'type="email" autocomplete="email" inputmode="email" maxlength="254"')}
      ${field("a-phone", "phone", "Phone #", 'type="tel" autocomplete="tel" inputmode="tel" maxlength="40"', true)}
    </div>
    <div class="questions" data-questions></div>
    <div class="field"><label for="a-notes">Anything else you would like us to know</label><textarea id="a-notes" name="notes" maxlength="4000"></textarea></div>
    <p class="statement" data-statement></p>
    <div class="field" data-sign-field tabindex="-1">
      <label id="a-sign-l">Applicant signature *</label>
      <div class="signwrap"><svg class="signbox" data-sign role="img" aria-labelledby="a-sign-l"></svg><button type="button" class="signclear" data-sign-clear>Clear</button></div>
      <p class="hint">Sign in the box with your finger or your mouse.</p>
      <p class="err" data-sign-err hidden></p>
    </div>
    ${trap("a")}
    <p class="err" data-apply-err role="alert" hidden></p>
    <button class="btn" type="submit">Sign and Submit Application</button>
    ${noScript(ctx)}
  </div>
  <p class="waitnote" data-done role="status" hidden><strong>Thank you. We have received your application.</strong> We read every one and will contact you by phone or email.</p>
  ${failBox(ctx, "application")}
</form>`;
}

// ---- The office's details ----

/** The column beside a form: the company's pledge, then where it is, when it is open and how to reach it. */
export function reach(ctx, { before } = {}) {
  const { site, facts } = ctx;
  const hours = hoursLines(facts.hours);
  const address = [facts.addressLine1, facts.addressLine2].filter(Boolean).join(", ");
  return html`
<div class="reach">
  ${before ?? ""}
  <p class="pledge">${site.name} is committed to customer satisfaction. If for any reason you need to reach us, our contact info is listed below.</p>
  <ul>
    <li class="item">${icon(ICONS.pin)}<div><h3>${site.name}</h3><p>${address}<br>${facts.city}, ${facts.state} ${facts.zip}</p></div></li>
    ${hours.length ? html`<li class="item">${icon(ICONS.clock)}<div><h3>Office Hours</h3>${hours.map((h) => html`<p>${h}</p>`)}</div></li>` : ""}
    <li class="item">${icon(ICONS.mail)}<div><h3>Email</h3><p><a href="mailto:${facts.email}">${facts.email}</a></p></div></li>
    <li class="item">${icon(ICONS.phone)}<div><h3><span class="t-nosame">Phone</span><span class="t-same">Call or Text</span></h3><p>${phoneLink(ctx)}</p></div></li>
    <li class="item t-other">${icon(ICONS.chat)}<div><h3>Text</h3><p>${textLink(ctx)}</p></div></li>
  </ul>
  <a class="fb" href="${site.facebook}" rel="noopener" aria-label="${site.name} on Facebook">${icon(ICONS.facebook, 24)}</a>
</div>`;
}

/** A page of the Contact Us kind: the hills band, a white card on grey, the office's details beside it. */
export const infoPage = (ctx, { title, sub, card, before }) => html`
${band(ctx, { title, sub, hills: true })}
<div class="grey"><div class="wrap info">
  <div class="card">${card}</div>
  ${reach(ctx, { before })}
</div></div>`;

/** A page of the service kind: the grass band, the words, and Need a Quote? beside them. */
export const servicePage = (ctx, { title, service, copy }) => html`
${band(ctx, { title })}
<div class="page">
  <div class="copy">${copy}</div>
  ${quoteAside(ctx, { service })}
</div>`;

/** Questions customers ask, each opening on a tap. `items` is [question, answer] pairs; an answer may be html. */
export const faq = (items) => html`<div class="faq">${items.map(([q, a]) => html`<details><summary>${q}</summary><p>${a}</p></details>`)}</div>`;

/** A photo set into a service's words, as the current pages have them. */
export const figure = (ctx, key, side) => html`<figure${side ? raw(` class="${side}"`) : ""}>${pic(ctx, key)}</figure>`;

export { photoSrc, pic };
