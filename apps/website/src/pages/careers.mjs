import { html, slug } from "../html.mjs";
import { applyForm, confirm, opener, phoneLink, photo, todo } from "../parts.mjs";

const paragraphs = (text) => String(text ?? "").split(/\n\s*\n/).map((t) => t.trim()).filter(Boolean);
const meta = (j) => [j.location, j.payRange].filter(Boolean).join(" · ");

const asks = (ctx) => html`
  <p>${confirm(ctx, "For a lawn care spray technician, Pro Spray asks for:", "The list is from the current Careers page. Still right?")}</p>
  <ul>
    <li>A good driving record.</li>
    <li>Drug and alcohol free.</li>
    <li>Able to work alone and as part of a team.</li>
    <li>Able to work outside in heat and in cold.</li>
    <li>A flexible schedule. The weather sets the week, and some weekends are needed.</li>
    <li>Able to talk with customers and solve their concerns.</li>
    <li>Pass the Oklahoma state licensing exam for service technicians within 90 days of starting.</li>
  </ul>
  <p>Pro Spray Lawn &amp; Pest is an equal opportunity employer.</p>`;

/** The Careers page, and a page for each job open in Crewdesk's Hiring board when the site is built. */
export default function careers({ jobs }) {
  const taken = new Set();
  const withPath = jobs.map((j) => {
    let s = slug(j.title);
    for (let n = 2; taken.has(s); n++) s = `${slug(j.title)}-${n}`;
    taken.add(s);
    return { ...j, path: `/careers/${s}/` };
  });

  const index = {
    path: "/careers/",
    title: "Lawn Technician Jobs in Norman, OK | Pro Spray",
    description: "Work outdoors with a family-owned lawn care company in Norman, Oklahoma. See the jobs open at Pro Spray Lawn & Pest and apply in two minutes.",
    h1: "Work at Pro Spray",
    crumb: "Careers",
    body: (ctx) => html`
${opener(ctx, {
  h1: "Work at Pro Spray",
  lead: "Lawn technician jobs in Norman, Oklahoma, with a family-owned company. You work outdoors, on a route of your own, and customers know you by name.",
  button: false,
  aside: photo(ctx, { file: "careers-technician.jpg", w: 1200, h: 900, eager: true, alt: "A Pro Spray technician loading a spray truck at the Norman office", want: "A technician at work or loading a truck at the office, face clear, in uniform" }),
})}
<div class="sec"><div class="wrap narrow">
  <h2>Open jobs</h2>
  <div class="jobs" data-jobs>
    ${withPath.map((j) => html`
    <article class="plain job" data-job="${j.id}">
      <h3><a href="${ctx.href(j.path)}">${j.title}</a></h3>
      ${meta(j) ? html`<p class="mute">${meta(j)}</p>` : ""}
      ${paragraphs(j.description).slice(0, 1).map((t) => html`<p>${t}</p>`)}
      <div class="btns"><button type="button" class="btn btn-primary" data-apply="${j.id}" data-title="${j.title}">Apply for this job</button><a class="btn" href="${ctx.href(j.path)}">About this job</a></div>
    </article>`)}
  </div>
  <p data-no-jobs${withPath.length ? " hidden" : ""}>No jobs are posted right now. Openings are listed here the day they are posted. To ask about work later in the year, call ${phoneLink(ctx)}.</p>
  ${applyForm(ctx)}
</div></div>
<div class="sec soft"><div class="wrap narrow">
  <h2>What the work asks</h2>
  ${asks(ctx)}
  ${todo(ctx, "Pay, benefits and training are not on the current site. What should this page say about them?")}
</div></div>`,
  };

  const jobPages = withPath.map((j) => ({
    path: j.path,
    title: `${j.title} Job in Norman, OK`.length <= 46 ? `${j.title} Job in Norman, OK | Pro Spray` : `${j.title}`.slice(0, 48) + " | Pro Spray",
    description: `${j.title} at Pro Spray Lawn & Pest in ${j.location || "Norman, Oklahoma"}. ${paragraphs(j.description)[0] ?? ""}`.slice(0, 155),
    h1: j.title,
    crumb: j.title,
    trail: [["/careers/", "Careers"]],
    schema: (ctx) => [{
      "@context": "https://schema.org", "@type": "JobPosting",
      title: j.title, description: paragraphs(j.description).map((t) => `<p>${t.replace(/&/g, "&amp;").replace(/</g, "&lt;")}</p>`).join("") || j.title,
      datePosted: j.postedAt ? String(j.postedAt).slice(0, 10) : undefined,
      hiringOrganization: { "@type": "Organization", name: ctx.site.name, sameAs: `${ctx.site.url}/`, logo: `${ctx.site.url}/logo.png` },
      jobLocation: { "@type": "Place", address: { "@type": "PostalAddress", streetAddress: ctx.facts.addressLine1, addressLocality: ctx.facts.city, addressRegion: ctx.facts.state, postalCode: ctx.facts.zip, addressCountry: "US" } },
      directApply: true,
    }],
    body: (ctx) => html`
${opener(ctx, { trail: [["/careers/", "Careers"]], h1: j.title, lead: meta(j) || `Pro Spray Lawn & Pest, ${ctx.facts.city}, ${ctx.facts.state}`, button: false })}
<div class="sec"><div class="wrap narrow">
  <h2>About the job</h2>
  ${paragraphs(j.description).map((t) => html`<p>${t}</p>`)}
  <h2>What the work asks</h2>
  ${asks(ctx)}
</div></div>
<div class="sec soft"><div class="wrap narrow">
  ${applyForm(ctx, { job: j })}
  <p style="margin-top:1em"><a href="${ctx.href("/careers/")}">See every open job</a></p>
</div></div>`,
  }));

  return [index, ...jobPages];
}
