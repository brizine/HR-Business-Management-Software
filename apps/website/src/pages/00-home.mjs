import { html } from "../html.mjs";
import { cards, confirm, ctaWords, estimateBlock, guarantee, photo, towns } from "../parts.mjs";
import { SERVICE_CARDS } from "../service.mjs";

/** The six visits, as the home page and the program page both tell them. */
export const visits = (ctx) => [
  ["1", confirm(ctx, "Late winter", "The current site lists the rounds without dates. When does each round run?"), "Weed control: stops spring and summer weeds as their seeds sprout, and treats the winter weeds already up."],
  ["2", confirm(ctx, "Spring"), "Weed control again, so the protection lasts into summer."],
  ["3", confirm(ctx, "Late spring"), "Fertilizer blended with organic biosolids. Weeds treated as needed."],
  ["4", confirm(ctx, "Early summer"), "Fertilizer. Weeds treated as needed. A check for pest damage."],
  ["5", confirm(ctx, "Late summer"), "Fertilizer. Weeds treated as needed. A check for pest damage."],
  ["6", confirm(ctx, "Fall"), "Weed control: stops winter weeds as their seeds sprout, and treats what is up."],
];

export const visitTable = (ctx) => html`
<table class="tbl">
  <thead><tr><th scope="col">Visit</th><th scope="col">When</th><th scope="col">What it does for your lawn</th></tr></thead>
  <tbody>${visits(ctx).map(([n, when, what]) => html`<tr><td>${n}</td><td>${when}</td><td>${what}</td></tr>`)}</tbody>
</table>`;

export default {
  path: "/",
  title: "Weed Control & Lawn Fertilization in Norman, OK | Pro Spray",
  description: "Six lawn treatments a year for weed control and fertilization in Norman, Moore and South Oklahoma City. Local and family owned. Every program treatment is guaranteed.",
  h1: "Weed control and fertilization for Norman, Moore and South OKC lawns",
  business: true,
  body: (ctx) => html`
<div class="hero">
  <div class="wrap hero-in">
    <div>
      <h1>Weed control and fertilization for Norman, Moore and South OKC lawns</h1>
      <p class="lead">Six visits a year from a local, family-owned crew serving ${towns(ctx)}. Fewer weeds and thicker grass, and every program treatment is guaranteed.</p>
      <ul class="proof">
        <li>Family owned and local for ${confirm(ctx, "over 24 years", "The current site says 24 years. What year did Pro Spray start?")}</li>
        <li>Technicians certified by the State of Oklahoma</li>
        <li>Re-treated free if a treatment does not do its job</li>
      </ul>
      <p><a class="btn btn-primary btn-big" href="#estimate">${ctaWords}</a></p>
    </div>
    ${photo(ctx, { file: "home-crew.jpg", w: 1200, h: 900, eager: true, alt: "The Pro Spray crew beside a spray truck on a Norman street", want: "The crew beside a Pro Spray truck on a Norman street, logo on the truck readable" })}
  </div>
</div>

<div class="sec"><div class="wrap">
  <h2>Lawn care, one service at a time</h2>
  <p class="lead">Your lawn needs different things in different months. Most customers start with our <a href="${ctx.href("/lawn-care/")}">lawn spray service</a>, six visits a year, and add what their lawn calls for.</p>
  ${cards(ctx, ["lawn-care", "weed-control", "lawn-fertilization", "grub-control", "flea-tick-control", "core-aeration"].map((k) => SERVICE_CARDS[k]))}
  <p style="margin-top:1em">Also: <a href="${ctx.href("/soil-testing/")}">soil testing</a> and <a href="${ctx.href("/mole-cricket-control/")}">mole cricket control</a>. For a whole year of <a href="${ctx.href("/services/")}">turf management</a>, see every lawn service on one page.</p>
</div></div>

<div class="sec soft"><div class="wrap narrow">
  <h2>What the six visits do</h2>
  <p>Weed control comes first and last, when weeds sprout. Fertilization comes in between, when the grass is growing and can use it.</p>
  ${visitTable(ctx)}
  <p><a href="${ctx.href("/lawn-care/")}">More about the lawn care program</a></p>
</div></div>

<div class="sec"><div class="wrap cols">
  <div>
    <h2>Why your neighbors use Pro Spray</h2>
    <ul>
      <li><strong>A local office.</strong> Call and you reach our office in Norman, not a call center.</li>
      <li><strong>Certified technicians.</strong> Every technician is certified by the State of Oklahoma and keeps training.</li>
      <li><strong>Six visits, not nine.</strong> ${confirm(ctx, "Low-rate herbicides and fertilizer blended with long-lasting organics do the work in six visits, where other programs take seven to nine.", "From the current site. Still how Pro Spray describes the program?")}</li>
      <li><strong>Trucks that run on natural gas.</strong> ${confirm(ctx, "Our spray trucks burn compressed natural gas.", "From the current site. Still true of the fleet?")}</li>
    </ul>
  </div>
  <div>
    <h2>Our guarantee</h2>
    <p>${guarantee}</p>
    <h2>Where we work</h2>
    <p>${towns(ctx)}. <a href="${ctx.href("/service-area/")}">See the service area</a>, or send your address and we will tell you if a route reaches your street.</p>
  </div>
</div></div>
${estimateBlock(ctx, { service: "lawn-care-program" })}`,
};
