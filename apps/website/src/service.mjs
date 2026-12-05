/** A service's page: the grass band with its name, the company's words about it, and Need a Quote? beside them. */
import { html } from "./html.mjs";
import { servicePage, towns } from "./parts.mjs";
import { SERVICES } from "./services.mjs";

const EXTRA = [{ path: "/weed-control/", name: "Weed Control" }, { path: "/lawn-fertilization/", name: "Lawn Fertilization" }];

/** The links that close a service page: the company's other services, and where it works. */
const more = (ctx, path) => html`
<div class="more">
  <h3>More of Our Services</h3>
  <ul>${[...SERVICES, ...EXTRA].filter((s) => s.path !== path).map((s) => html`<li><a href="${ctx.href(s.path)}">${s.name}</a></li>`)}</ul>
  <p class="mute">Proudly serving ${towns(ctx)}. <a href="${ctx.href("/service-area/")}">See our service area</a>.</p>
</div>`;

export const service = ({ path, title, description, name, key, copy }) => ({
  path, title, description, h1: name, crumb: name,
  trail: [["/services/", "Services"]],
  schema: (ctx) => [{
    "@context": "https://schema.org", "@type": "Service", name, serviceType: name, url: `${ctx.site.url}${path}`,
    provider: { "@id": `${ctx.site.url}/#business` },
    areaServed: ctx.facts.areas.map((a) => a.name),
  }],
  body: (ctx) => servicePage(ctx, { title: name, service: key, copy: html`${copy(ctx)}${more(ctx, path)}` }),
});
