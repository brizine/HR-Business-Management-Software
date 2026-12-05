import { html, slug } from "../html.mjs";
import { applyForm, infoPage, todo } from "../parts.mjs";

const paragraphs = (text) => String(text ?? "").split(/\n\s*\n/).map((t) => t.trim()).filter(Boolean);
const meta = (j) => [j.location, j.payRange].filter(Boolean).join(" · ");

/** What the company asks of a lawn care spray technician, as its site has always listed it. */
const requirements = html`
  <h3>Lawn Care Spray Technician</h3>
  <p><strong>Requirements for Employment:</strong></p>
  <ul>
    <li>Good driving record</li>
    <li>Drug &amp; alcohol free</li>
    <li>Ability to work independently as well as on a team</li>
    <li>Ability to work outside in hot and cold conditions</li>
    <li>Ability to work a flexible schedule due to weather conditions (some weekends required)</li>
    <li>Ability to communicate and provide a solution to customer concerns</li>
    <li>Must be able to pass the Oklahoma State Licensing exam for service technician within 90 days of employment</li>
  </ul>`;

/** The Employment page, and a page for each job open under Hiring in Crewdesk when the site is built. */
export default function employment({ jobs }) {
  const taken = new Set();
  const withPath = jobs.map((j) => {
    let s = slug(j.title);
    for (let n = 2; taken.has(s); n++) s = `${slug(j.title)}-${n}`;
    taken.add(s);
    return { ...j, path: `/employment/${s}/` };
  });

  const index = {
    path: "/employment/",
    title: "Employment | Lawn Care Jobs in Norman, OK | Pro Spray",
    description: "Employment opportunities with Pro Spray Lawn & Pest, a family owned lawn care company in Norman, Oklahoma. See the requirements and apply online.",
    h1: "Employment",
    crumb: "Employment",
    body: (ctx) => infoPage(ctx, {
      title: "Employment",
      card: html`
  <h2 class="fancy">Employment Opportunities</h2>
  <p>Pro Spray Lawn &amp; Pest is an equal opportunity employer. Career opportunities are posted on this page as they open.</p>
  ${requirements}
  <p>By clicking the Apply Now button, you have read and agree to the Requirements for Employment.</p>
  <div class="jobs" data-jobs>
    ${withPath.map((j) => html`
    <article class="job" data-job="${j.id}">
      <h3><a href="${ctx.href(j.path)}">${j.title}</a></h3>
      ${meta(j) ? html`<p class="mute">${meta(j)}</p>` : ""}
      ${paragraphs(j.description).slice(0, 1).map((t) => html`<p>${t}</p>`)}
      <button type="button" class="btn btn-lime" data-apply="${j.id}" data-title="${j.title}">Apply Now!</button>
    </article>`)}
  </div>
  <p data-no-jobs${withPath.length ? " hidden" : ""}>We do not have a position posted at this time. Please check back, or <a href="${ctx.href("/contact/")}">contact us</a> to ask about future opportunities.</p>
  ${withPath.length ? "" : todo(ctx, "No job is posted under Hiring in Crewdesk, so this page has no Apply Now button yet. Post the Lawn Care Spray Technician job there and the button appears here by itself.")}
  ${applyForm(ctx)}`,
    }),
  };

  const jobPages = withPath.map((j) => ({
    path: j.path,
    title: `${j.title} Job in Norman, OK`.length <= 46 ? `${j.title} Job in Norman, OK | Pro Spray` : `${j.title}`.slice(0, 48) + " | Pro Spray",
    description: `${j.title} at Pro Spray Lawn & Pest in ${j.location || "Norman, Oklahoma"}. ${paragraphs(j.description)[0] ?? ""}`.slice(0, 155),
    h1: j.title,
    crumb: j.title,
    trail: [["/employment/", "Employment"]],
    schema: (ctx) => [{
      "@context": "https://schema.org", "@type": "JobPosting",
      title: j.title, description: paragraphs(j.description).map((t) => `<p>${t.replace(/&/g, "&amp;").replace(/</g, "&lt;")}</p>`).join("") || j.title,
      datePosted: j.postedAt ? String(j.postedAt).slice(0, 10) : undefined,
      hiringOrganization: { "@type": "Organization", name: ctx.site.name, sameAs: `${ctx.site.url}/`, logo: `${ctx.site.url}/logo.png` },
      jobLocation: { "@type": "Place", address: { "@type": "PostalAddress", streetAddress: ctx.facts.addressLine1, addressLocality: ctx.facts.city, addressRegion: ctx.facts.state, postalCode: ctx.facts.zip, addressCountry: "US" } },
      directApply: true,
    }],
    body: (ctx) => infoPage(ctx, {
      title: j.title,
      sub: meta(j) || `Pro Spray Lawn & Pest, ${ctx.facts.city}, ${ctx.facts.state}`,
      card: html`
  <h2 class="fancy">About the Position</h2>
  ${paragraphs(j.description).map((t) => html`<p>${t}</p>`)}
  <p>Pro Spray Lawn &amp; Pest is an equal opportunity employer.</p>
  ${requirements}
  <p>By submitting the application below, you have read and agree to the Requirements for Employment.</p>
  ${applyForm(ctx, { job: j })}
  <p style="margin-top:1.5em"><a href="${ctx.href("/employment/")}">See all employment opportunities</a></p>`,
    }),
  }));

  return [index, ...jobPages];
}
