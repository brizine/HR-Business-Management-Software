/** The shell every page sits in: the head (title, description, business details for Google), header, footer, bottom bar. */
import { html, jsonLd, raw } from "./html.mjs";
import { phoneIcon, textLink } from "./parts.mjs";
import { SERVICES } from "./services.mjs";
import { e164, hoursLines, hoursSchema, phoneWords } from "./site.mjs";

/**
 * The menu, as the company's site has always had it, with Lawn Tips added and My Account taken out (the My Account
 * button beside the phone opens the customer portal); Services opens to the six of them.
 */
export const MENU = [
  { path: "/about/", name: "About" },
  { path: "/services/", name: "Services", sub: SERVICES.map((s) => [s.path, s.name]) },
  { path: "/lawn-tips/", name: "Lawn Tips" },
  { path: "/contact/", name: "Contact Us" },
  { path: "/employment/", name: "Employment" },
];

const FOOT_SERVICES = [...SERVICES.map((s) => [s.path, s.name]), ["/weed-control/", "Weed Control"], ["/lawn-fertilization/", "Lawn Fertilization"]];
const FOOT_COMPANY = [["/about/", "About"], ["/services/", "Services"], ["/service-area/", "Service Area"], ["/lawn-tips/", "Lawn Tips"], ["/free-estimate/", "Free Estimate"], ["/contact/", "Contact Us"], ["/employment/", "Employment"]];

/** The business as Google reads it: name, address, phone, hours, towns served. */
export function businessSchema(ctx) {
  const { site, facts } = ctx;
  return {
    "@context": "https://schema.org",
    "@type": "LocalBusiness",
    "@id": `${site.url}/#business`,
    name: site.name,
    url: `${site.url}/`,
    image: `${site.url}/logo.png`,
    logo: `${site.url}/logo.png`,
    telephone: e164(facts.phone),
    email: facts.email,
    address: { "@type": "PostalAddress", streetAddress: [facts.addressLine1, facts.addressLine2].filter(Boolean).join(", "), addressLocality: facts.city, addressRegion: facts.state, postalCode: facts.zip, addressCountry: "US" },
    openingHoursSpecification: hoursSchema(facts.hours),
    areaServed: facts.areas.map((a) => ({ "@type": "City", name: a.city || a.name })).filter((a, i, all) => all.findIndex((b) => b.name === a.name) === i),
    sameAs: [site.facebook, facts.reviewUrl].filter(Boolean),
    foundingDate: `${site.founded.year}-${String(site.founded.month).padStart(2, "0")}`,
  };
}

const crumbSchema = (ctx, trail) => ({
  "@context": "https://schema.org",
  "@type": "BreadcrumbList",
  itemListElement: [["/", "Home"], ...trail, [ctx.page.path, ctx.page.crumb ?? ctx.page.h1 ?? ctx.page.title]].map(([path, name], i) => ({ "@type": "ListItem", position: i + 1, name, item: `${ctx.site.url}${path}` })),
});

export function layout(ctx, body) {
  const { site, facts, page, preview } = ctx;
  const canonical = `${site.url}${page.path === "/404/" ? "/" : page.path}`;
  const noindex = preview || page.noindex;
  const tel = e164(facts.phone);
  const text = e164(facts.textNumber);
  // "Call or Text" beside the office's number when that is the number Crewdesk texts from; a number of its own otherwise.
  const textClass = text ? `has-text ${text === tel ? "text-same" : "text-other"}` : "";
  const description = typeof page.description === "function" ? page.description(ctx) : page.description;
  const hours = hoursLines(facts.hours);
  const here = (path) => (path === page.path ? raw(' aria-current="page"') : "");
  const schemas = [
    ...(page.business ? [businessSchema(ctx)] : []),
    ...(page.path !== "/" && !page.noindex ? [crumbSchema(ctx, page.trail ?? [])] : []),
    ...(page.schema ? page.schema(ctx) : []),
  ];
  const address = [facts.addressLine1, facts.addressLine2].filter(Boolean).join(", ");
  const logo = (w) => html`<img src="${ctx.href("/logo.png")}" width="400" height="78" alt="${site.name}"${w ? raw(' loading="lazy"') : ""}>`;
  return `<!doctype html>
${html`<html lang="en" class="${[facts.accepting === "open" ? "" : "wait", textClass].filter(Boolean).join(" ")}" data-api="${ctx.api}" data-base="${ctx.base}" data-phone="${tel}" data-built="${ctx.builtAt ?? 0}"${facts.companyId ? raw(` data-company="${facts.companyId}"`) : ""}>
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${page.title}</title>
<meta name="description" content="${description}">
<link rel="canonical" href="${canonical}">
${noindex ? raw('<meta name="robots" content="noindex, nofollow">') : ""}
<meta property="og:type" content="website">
<meta property="og:site_name" content="${site.name}">
<meta property="og:title" content="${page.title}">
<meta property="og:description" content="${description}">
<meta property="og:url" content="${canonical}">
<meta property="og:image" content="${site.url}/share.png">
<meta name="theme-color" content="#5a900f">
<link rel="icon" type="image/png" href="${ctx.href("/favicon.png")}">
<link rel="apple-touch-icon" href="${ctx.href("/apple-touch-icon.png")}">
<script>${raw(`(function(d){d.classList.add("js");try{var k=JSON.parse(sessionStorage.getItem("ps-info"));if(k&&k.info&&k.info.enabled&&k.at>+d.getAttribute("data-built")){d.classList.toggle("wait",k.info.accepting!=="open");d.classList.toggle("instant",k.info.ask==="instant")}}catch(e){}})(document.documentElement)`)}</script>
<style>${raw(page.instant ? `${ctx.css}${ctx.instantCss}` : ctx.css)}</style>
${schemas.map(jsonLd)}
<script src="${ctx.href(`/${ctx.script}`)}" defer></script>
${page.instant ? html`<script src="${ctx.href(`/${ctx.instantScript}`)}" defer></script>` : ""}
${site.analyticsId ? raw(`<script async src="https://www.googletagmanager.com/gtag/js?id=${site.analyticsId}"></script><script>window.dataLayer=window.dataLayer||[];function gtag(){dataLayer.push(arguments)}gtag("js",new Date());gtag("config","${site.analyticsId}")</script>`) : ""}
</head>
<body>
<a class="skip" href="#main">Skip to the page</a>
${preview ? html`<div class="pv"><div class="wrap"><strong>Preview, not public.</strong> Highlighted words are still to confirm. <a href="${ctx.href("/review/")}">See the list</a></div></div>` : ""}
<header class="hdr">
  <div class="hdr-in">
    <a class="logo" href="${ctx.href("/")}">${logo()}</a>
    <nav class="nav" id="nav" aria-label="Main">
      <ul>
        ${MENU.map((m) => m.sub
          ? html`<li><a href="${ctx.href(m.path)}"${here(m.path)}>${m.name}</a><ul class="sub">${m.sub.map(([p, n]) => html`<li><a href="${ctx.href(p)}"${here(p)}>${n}</a></li>`)}</ul></li>`
          : html`<li><a href="${ctx.href(m.path)}"${here(m.path)}>${m.name}</a></li>`)}
      </ul>
    </nav>
    <a class="hdr-phone" href="tel:${tel}">${phoneIcon}<span><span class="how t-same">Call or Text</span><span class="how t-nosame">Call</span>${phoneWords(facts.phone)}</span></a>
    ${facts.loginUrl ? html`<a class="btn-login" href="${facts.loginUrl}" rel="noopener">My Account</a>` : ""}
    <button class="menu-btn" type="button" aria-label="Menu" aria-expanded="false" aria-controls="nav"><span></span></button>
  </div>
</header>
<main id="main">
${body}
</main>
<footer class="ftr">
  <div class="ftr-in">
    <div>
      <a class="logo" href="${ctx.href("/")}">${logo(true)}</a>
      <address>${address}<br>${facts.city}, ${facts.state} ${facts.zip}</address>
      <span class="t-same">Call or Text </span><a class="tap" href="tel:${tel}">${phoneWords(facts.phone)}</a><br>
      <span class="t-other">Text ${textLink(ctx)}<br></span>
      <a class="tap" href="mailto:${facts.email}">${facts.email}</a>
      ${hours.map((h) => html`<div>${h}</div>`)}
    </div>
    <div>
      <h2>Our Services</h2>
      <ul>${FOOT_SERVICES.map(([p, n]) => html`<li><a href="${ctx.href(p)}">${n}</a></li>`)}</ul>
    </div>
    <div>
      <h2>Pro Spray</h2>
      <ul>
        ${FOOT_COMPANY.map(([p, n]) => html`<li><a href="${ctx.href(p)}">${n}</a></li>`)}
        <li><a href="${site.facebook}" rel="noopener">Facebook</a></li>
      </ul>
    </div>
    <div>
      <h2>Proudly Serving</h2>
      <ul>${facts.areas.map((a) => html`<li><a href="${ctx.href("/service-area/")}">${a.name}</a></li>`)}</ul>
      ${facts.reviewUrl ? html`<ul><li><a href="${facts.reviewUrl}" rel="noopener">Google reviews</a></li></ul>` : ""}
    </div>
    <div class="ftr-btns">
      <a href="${ctx.href("/terms/")}">Terms &amp; Conditions</a>
      <a href="${ctx.href("/privacy/")}">Privacy Policy</a>
    </div>
  </div>
  <div class="legal"><div>
    <span>Copyright © <span data-year>${ctx.year}</span> ${site.name}</span>
    ${facts.licenseNo ? html`<span>Oklahoma license ${facts.licenseNo}</span>` : ""}
  </div></div>
</footer>
<div class="bar">
  <a class="btn bar-call" href="tel:${tel}">Call</a>
  <a class="btn bar-text" data-text-link href="sms:${text}">Text</a>
  <a class="btn bar-est" data-est-link href="${page.hasEstimate ? "#estimate" : ctx.href("/free-estimate/")}"><span class="when-open">Free Estimate</span><span class="when-wait">Waiting List</span></a>
</div>
</body>
</html>`}
`;
}
