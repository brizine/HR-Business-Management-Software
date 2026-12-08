import { html, raw, slug } from "../html.mjs";
import { applyForm, infoPage } from "../parts.mjs";

const paragraphs = (text) => String(text ?? "").split(/\n\s*\n/).map((t) => t.trim()).filter(Boolean);
const meta = (j) => [j.location, j.payRange].filter(Boolean).join(" · ");
/** What the button for being in line for the next opening says. */
const NEXT = "My Next Career";

/** What a job asks of the person, as the office wrote it on the job's template under Hiring. */
const requirements = (j) => (j.requirements?.length ? html`
  <p><strong>Requirements for Employment:</strong></p>
  <ul>${j.requirements.map((r) => html`<li>${r}</li>`)}</ul>` : "");

/**
 * The applications the page's script draws: each job's questions and the statement signed, and the same for the
 * "next available position" line. Kept in the page so the form opens at once; the script asks Crewdesk for today's.
 */
const careersData = (jobs, general) => {
  const one = (j) => ({ id: j.id, title: j.title, application: j.application ?? null, statement: j.statement ?? "" });
  return raw(`<script type="application/json" id="careers-data">${JSON.stringify({ jobs: jobs.map(one), general: general ? one(general) : null }).replace(/</g, "\\u003c")}</script>`);
};

/**
 * The Employment page, and a page for each job template switched on under Hiring in Crewdesk when the site is built.
 * With none switched on the page says every position is filled, and offers the My Next Career button for being in
 * line for the next one (while that line is switched on in Crewdesk).
 */
export default function employment({ jobs, general }) {
  const taken = new Set();
  const withPath = jobs.map((j) => {
    let s = slug(j.title);
    for (let n = 2; taken.has(s); n++) s = `${slug(j.title)}-${n}`;
    taken.add(s);
    return { ...j, path: `/employment/${s}/` };
  });
  const hide = (yes) => raw(yes ? " hidden" : "");

  const index = {
    path: "/employment/",
    title: "Employment | Lawn Care Jobs in Norman, OK | Pro Spray",
    description: "Employment opportunities with Pro Spray Lawn & Pest, a family owned lawn care company in Norman, Oklahoma. See what is open and apply online.",
    h1: "Employment",
    crumb: "Employment",
    body: (ctx) => infoPage(ctx, {
      title: "Employment",
      card: html`
  <h2 class="fancy">Employment Opportunities</h2>
  <p>Pro Spray Lawn &amp; Pest is an equal opportunity employer. Career opportunities are posted on this page as they open.</p>
  <div class="jobs" data-jobs>
    ${withPath.map((j) => html`
    <article class="job" data-job="${j.id}">
      <h3><a href="${ctx.href(j.path)}">${j.title}</a></h3>
      ${meta(j) ? html`<p class="mute">${meta(j)}</p>` : ""}
      ${paragraphs(j.description).slice(0, 1).map((t) => html`<p>${t}</p>`)}
      ${requirements(j)}
      ${j.requirements?.length ? html`<p class="mute">By clicking the Apply Now button, you have read and agree to the Requirements for Employment.</p>` : ""}
      <button type="button" class="btn btn-lime" data-apply="${j.id}" data-title="${j.title}">Apply Now!</button>
    </article>`)}
  </div>
  <p class="filled" data-no-jobs${hide(withPath.length)}><strong>All of our positions are currently filled.</strong> <span data-general-on${hide(!general)}>To be in line for the next available position, use the ${NEXT} button below.</span><span data-general-off${hide(general)}>Please check back, or <a href="${ctx.href("/contact/")}">contact us</a> to ask about future opportunities.</span></p>
  <p data-other-jobs${hide(!withPath.length || !general)}>Not the position for you? Use the ${NEXT} button below to be in line for the next one.</p>
  <p data-general${hide(!general)}><button type="button" class="btn btn-lime" data-apply-general>${NEXT}</button></p>
  ${applyForm(ctx)}
  ${careersData(withPath, general)}`,
    }),
  };

  const jobPages = withPath.map((j) => ({
    path: j.path,
    title: `${j.title} Job in Norman, OK`.length <= 46 ? `${j.title} Job in Norman, OK | Pro Spray` : `${j.title}`.slice(0, 48) + " | Pro Spray",
    description: `${j.title} at Pro Spray Lawn & Pest in ${j.location || "Norman, Oklahoma"}. ${paragraphs(j.description)[0] ?? "See what the job asks and apply online."}`.slice(0, 155),
    h1: j.title,
    crumb: j.title,
    trail: [["/employment/", "Employment"]],
    schema: (ctx) => [{
      "@context": "https://schema.org", "@type": "JobPosting",
      title: j.title, description: [...paragraphs(j.description), ...(j.requirements ?? [])].map((t) => `<p>${t.replace(/&/g, "&amp;").replace(/</g, "&lt;")}</p>`).join("") || j.title,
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
  ${requirements(j)}
  ${j.requirements?.length ? html`<p>By submitting the application below, you have read and agree to the Requirements for Employment.</p>` : ""}
  ${applyForm(ctx, { job: j })}
  ${careersData([j], null)}
  <p style="margin-top:1.5em"><a href="${ctx.href("/employment/")}">See all employment opportunities</a></p>`,
    }),
  }));

  return [index, ...jobPages];
}
