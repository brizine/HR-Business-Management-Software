/** The shell every page sits in: the head (title, description, business details for Google), header, footer, bottom bar. */
import { html, jsonLd, raw } from "./html.mjs";
import { ctaWords, phoneIcon } from "./parts.mjs";
import { e164, hoursLines, hoursSchema, phoneWords } from "./site.mjs";

/** The menu: Lawn Care (with its three pages), Other Services, Service Area, About, Careers. */
export const MENU = [
  { path: "/lawn-care/", name: "Lawn Care", sub: [["/lawn-care/", "Lawn care program"], ["/weed-control/", "Weed control"], ["/lawn-fertilization/", "Lawn fertilization"]] },
  { path: "/services/", name: "Other Services" },
  { path: "/service-area/", name: "Service Area" },
  { path: "/about/", name: "About" },
  { path: "/careers/", name: "Careers" },
];

const FOOT_SERVICES = [
  ["/lawn-care/", "Lawn care program"], ["/weed-control/", "Weed control"], ["/lawn-fertilization/", "Lawn fertilization"], ["/grub-control/", "Grub control"],
  ["/flea-tick-control/", "Flea and tick"], ["/core-aeration/", "Core aeration"], ["/soil-testing/", "Soil testing"], ["/mole-cricket-control/", "Mole cricket control"], ["/services/", "All services"],
];
const FOOT_COMPANY = [["/about/", "About"], ["/service-area/", "Service area"], ["/lawn-tips/", "Lawn tips"], ["/careers/", "Careers"], ["/contact/", "Contact"], ["/free-estimate/", "Free estimate"], ["/customers/", "Customer login"]];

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
  const hours = hoursLines(facts.hours);
  const here = (path) => (path === page.path ? raw(' aria-current="page"') : "");
  const schemas = [
    ...(page.business ? [businessSchema(ctx)] : []),
    ...(page.path !== "/" && !page.noindex ? [crumbSchema(ctx, page.trail ?? [])] : []),
    ...(page.schema ? page.schema(ctx) : []),
  ];
  const address = [facts.addressLine1, facts.addressLine2].filter(Boolean).join(", ");
  return `<!doctype html>
${html`<html lang="en" class="${[facts.accepting === "open" ? "" : "wait", text ? "has-text" : ""].filter(Boolean).join(" ")}" data-api="${ctx.api}" data-base="${ctx.base}"${facts.companyId ? raw(` data-company="${facts.companyId}"`) : ""}>
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${page.title}</title>
<meta name="description" content="${page.description}">
<link rel="canonical" href="${canonical}">
${noindex ? raw('<meta name="robots" content="noindex, nofollow">') : ""}
<meta property="og:type" content="website">
<meta property="og:site_name" content="${site.name}">
<meta property="og:title" content="${page.title}">
<meta property="og:description" content="${page.description}">
<meta property="og:url" content="${canonical}">
<meta property="og:image" content="${site.url}/share.png">
<meta name="theme-color" content="#0a6aa8">
<link rel="icon" type="image/png" href="${ctx.href("/favicon.png")}">
<link rel="apple-touch-icon" href="${ctx.href("/apple-touch-icon.png")}">
<script>${raw(`(function(d){d.classList.add("js");try{var k=JSON.parse(sessionStorage.getItem("ps-info"));if(k&&k.info&&k.info.enabled&&Date.now()-k.at<3e5)d.classList.toggle("wait",k.info.accepting!=="open")}catch(e){}})(document.documentElement)`)}</script>
<style>${raw(ctx.css)}</style>
${schemas.map(jsonLd)}
<script src="${ctx.href(`/${ctx.script}`)}" defer></script>
${site.analyticsId ? raw(`<script async src="https://www.googletagmanager.com/gtag/js?id=${site.analyticsId}"></script><script>window.dataLayer=window.dataLayer||[];function gtag(){dataLayer.push(arguments)}gtag("js",new Date());gtag("config","${site.analyticsId}")</script>`) : ""}
</head>
<body>
<a class="skip" href="#main">Skip to the page</a>
${preview ? html`<div class="pv"><div class="wrap"><strong>Preview, not public.</strong> Highlighted words are facts to confirm. <a href="${ctx.href("/review/")}">See the list</a></div></div>` : ""}
<header class="hdr">
  <div class="wrap hdr-in">
    <a class="logo" href="${ctx.href("/")}"><img src="${ctx.href("/logo.png")}" width="400" height="78" alt="${site.name}"></a>
    <a class="hdr-phone" href="tel:${tel}" aria-label="Call ${phoneWords(facts.phone)}">${phoneIcon}<span>${phoneWords(facts.phone)}</span></a>
    <button class="menu-btn" type="button" aria-expanded="false" aria-controls="nav">Menu</button>
    <nav class="nav" id="nav" aria-label="Main">
      <ul>
        ${MENU.map((m) => m.sub
          ? html`<li class="has-sub"><a href="${ctx.href(m.path)}"${here(m.path)}>${m.name}</a><ul class="sub">${m.sub.slice(1).map(([p, n]) => html`<li><a href="${ctx.href(p)}"${here(p)}>${n}</a></li>`)}</ul></li>`
          : html`<li><a href="${ctx.href(m.path)}"${here(m.path)}>${m.name}</a></li>`)}
      </ul>
      <div class="nav-btns">
        <a class="btn btn-primary" href="${ctx.href("/free-estimate/")}"><span class="when-open">Free estimate</span><span class="when-wait">Waiting list</span></a>
        <a class="btn" href="${ctx.href("/customers/")}">Customer login</a>
      </div>
    </nav>
  </div>
</header>
<main id="main">
${body}
</main>
<footer class="ftr">
  <div class="wrap">
    <div class="ftr-in">
      <div>
        <h2>${site.name}</h2>
        <address>${address}<br>${facts.city}, ${facts.state} ${facts.zip}</address>
        <a class="tap" href="tel:${tel}">${phoneWords(facts.phone)}</a>
        <a class="tap" href="mailto:${facts.email}">${facts.email}</a>
        ${hours.map((h) => html`<div>${h}</div>`)}
      </div>
      <div>
        <h2>Services</h2>
        <ul>${FOOT_SERVICES.map(([p, n]) => html`<li><a href="${ctx.href(p)}">${n}</a></li>`)}</ul>
      </div>
      <div>
        <h2>Company</h2>
        <ul>${FOOT_COMPANY.map(([p, n]) => html`<li><a href="${ctx.href(p)}">${n}</a></li>`)}</ul>
      </div>
      <div>
        <h2>Where we work</h2>
        <ul>${facts.areas.map((a) => html`<li><a href="${ctx.href("/service-area/")}">${a.name}</a></li>`)}</ul>
        <ul>
          <li><a href="${site.facebook}" rel="noopener">Facebook</a></li>
          ${facts.reviewUrl ? html`<li><a href="${facts.reviewUrl}" rel="noopener">Google reviews</a></li>` : ""}
        </ul>
      </div>
    </div>
    <div class="legal">
      <span>© ${ctx.year} ${site.name}</span>
      ${facts.licenseNo ? html`<span>Oklahoma license ${facts.licenseNo}</span>` : ""}
      <a href="${ctx.href("/privacy/")}">Privacy</a>
      <a href="${ctx.href("/terms/")}">Terms</a>
    </div>
  </div>
</footer>
<div class="bar">
  <a class="btn" href="tel:${tel}">Call</a>
  <a class="btn bar-text" data-text-link href="sms:${text}">Text</a>
  <a class="btn bar-est" href="${page.hasEstimate ? "#estimate" : ctx.href("/free-estimate/")}"><span class="when-open">Free estimate</span><span class="when-wait">Waiting list</span></a>
</div>
</body>
</html>`}
`;
}

export { ctaWords };
