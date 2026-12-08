import { esc, html, raw, slug } from "../html.mjs";
import { applyForm, infoPage } from "../parts.mjs";

const paragraphs = (text) => String(text ?? "").split(/\n\s*\n/).map((t) => t.trim()).filter(Boolean);
const meta = (j) => [j.location, j.payRange].filter(Boolean).join(" · ");
/** What the button for being in line for the next opening says. */
const NEXT = "My Next Career";
/** A title that fits where space is short: the part before a dash or colon, or cut at a word. */
const shortTitle = (title) => {
  if (title.length <= 34) return title;
  const lead = title.split(/\s[–—-]\s|:\s/)[0];
  return lead.length >= 8 && lead.length <= 34 ? lead : title.slice(0, 34).replace(/\s+\S*$/, "");
};

/** The opening words and sections of a job's posting, as Crewdesk hands them over. */
const intro = (j) => j.intro ?? paragraphs(j.description);
const sections = (j) => (j.sections ?? []).filter((s) => s.items?.length);

/**
 * A job's posting, as the office wrote it on the job's template under Hiring: the company (and the location and
 * pay, when the template gives them), the opening words, each section under its own heading as bullets or
 * paragraphs, and the closing line. `level` is the heading level the sections take on this page.
 */
const posting = (ctx, j, level) => html`
  <p class="job-facts">Company: ${ctx.site.name}${j.location ? html`<br>Location: ${j.location}` : ""}${j.payRange ? html`<br>Pay: ${j.payRange}` : ""}</p>
  ${intro(j).map((t) => html`<p>${t}</p>`)}
  ${sections(j).map((s) => html`
  ${s.heading ? raw(`<h${level} class="job-h">${esc(s.heading)}</h${level}>`) : ""}
  ${s.list ? html`<ul>${s.items.map((t) => html`<li>${t}</li>`)}</ul>` : s.items.map((t) => html`<p>${t}</p>`)}`)}
  ${j.closing ? html`<p class="job-closing">${j.closing}</p>` : ""}`;
/** The posting for Google: paragraphs, headings in bold and lists. */
const postingForSearch = (j) => {
  const e = (t) => String(t).replace(/&/g, "&amp;").replace(/</g, "&lt;");
  return [
    ...intro(j).map((t) => `<p>${e(t)}</p>`),
    ...sections(j).map((s) => `${s.heading ? `<p><strong>${e(s.heading)}</strong></p>` : ""}${s.list ? `<ul>${s.items.map((t) => `<li>${e(t)}</li>`).join("")}</ul>` : s.items.map((t) => `<p>${e(t)}</p>`).join("")}`),
    ...(j.closing ? [`<p>${e(j.closing)}</p>`] : []),
  ].join("") || j.title;
};

/**
 * The applications the page's script draws: each job's questions and the statement signed, and the same for the
 * "next available position" line. Kept in the page so the form opens at once; the script asks Crewdesk for today's.
 * The company's name rides along, for the Company line of a posting the script draws itself.
 */
const careersData = (ctx, jobs, general) => {
  const one = (j) => ({ id: j.id, title: j.title, application: j.application ?? null, statement: j.statement ?? "" });
  return raw(`<script type="application/json" id="careers-data">${JSON.stringify({ company: ctx.site.name, jobs: jobs.map(one), general: general ? one(general) : null }).replace(/</g, "\\u003c")}</script>`);
};

/**
 * The Employment page, and a page for each job template switched on under Hiring in Crewdesk when the site is built.
 * It keeps the look the company's Employment page has always had: one white card, the job's title in bold, plain
 * lines and indented bullets, the line about the Apply Now button, and the green button in the middle.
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
  <h2>Employment Opportunities</h2>
  <p>Pro Spray Lawn &amp; Pest is an equal opportunity employer.<span data-jobs-open${hide(!withPath.length)}> We have the following career opportunities open at this time.</span></p>
  <div class="jobs" data-jobs>
    ${withPath.map((j) => html`
    <article class="job" data-job="${j.id}">
      <h3 class="job-title"><a href="${ctx.href(j.path)}">${j.title}</a></h3>
      ${posting(ctx, j, 4)}
      ${sections(j).length ? html`<p class="job-agree">By clicking the Apply Now button below, you have read and agree to the requirements for this position.</p>` : ""}
      <p class="job-apply"><button type="button" class="btn btn-lime" data-apply="${j.id}" data-title="${j.title}">Apply Now!</button></p>
    </article>`)}
  </div>
  <div class="job" data-no-jobs${hide(withPath.length)}>
    <p class="job-title">All of our positions are currently filled.</p>
    <p class="job-agree" data-general-on${hide(!general)}>To be in line for the next available position, use the ${NEXT} button below.</p>
    <p data-general-off${hide(general)}>Please check back, or <a href="${ctx.href("/contact/")}">contact us</a> to ask about future opportunities.</p>
  </div>
  <p class="job-agree" data-other-jobs${hide(!withPath.length || !general)}>Not the position for you? Use the ${NEXT} button below to be in line for the next one.</p>
  <p class="job-apply" data-general${hide(!general)}><button type="button" class="btn btn-lime" data-apply-general>${NEXT}</button></p>
  ${applyForm(ctx)}
  ${careersData(ctx, withPath, general)}`,
    }),
  };

  const jobPages = withPath.map((j) => ({
    path: j.path,
    title: `${shortTitle(j.title)} Job in Norman, OK`.length <= 46 ? `${shortTitle(j.title)} Job in Norman, OK | Pro Spray` : `${shortTitle(j.title)} | Pro Spray`,
    description: `${j.title} at Pro Spray Lawn & Pest in ${j.location || "Norman, Oklahoma"}. ${intro(j)[0] ?? "See what the job asks and apply online."}`.slice(0, 155),
    h1: j.title,
    crumb: shortTitle(j.title),
    trail: [["/employment/", "Employment"]],
    schema: (ctx) => [{
      "@context": "https://schema.org", "@type": "JobPosting",
      title: j.title, description: postingForSearch(j),
      datePosted: j.postedAt ? String(j.postedAt).slice(0, 10) : undefined,
      hiringOrganization: { "@type": "Organization", name: ctx.site.name, sameAs: `${ctx.site.url}/`, logo: `${ctx.site.url}/logo.png` },
      jobLocation: { "@type": "Place", address: { "@type": "PostalAddress", streetAddress: ctx.facts.addressLine1, addressLocality: ctx.facts.city, addressRegion: ctx.facts.state, postalCode: ctx.facts.zip, addressCountry: "US" } },
      directApply: true,
    }],
    body: (ctx) => infoPage(ctx, {
      title: j.title,
      sub: meta(j) || `Pro Spray Lawn & Pest, ${ctx.facts.city}, ${ctx.facts.state}`,
      card: html`
  <h2>About the Position</h2>
  <div class="posting">
  ${posting(ctx, j, 3)}
  </div>
  <p>Pro Spray Lawn &amp; Pest is an equal opportunity employer.</p>
  ${sections(j).length ? html`<p class="job-agree">By submitting the application below, you have read and agree to the requirements for this position.</p>` : ""}
  ${applyForm(ctx, { job: j })}
  ${careersData(ctx, [j], null)}
  <p style="margin-top:1.5em"><a href="${ctx.href("/employment/")}">See all employment opportunities</a></p>`,
    }),
  }));

  return [index, ...jobPages];
}
