import { html } from "../html.mjs";
import { confirm, estimateBlock, guarantee, opener, photo, towns } from "../parts.mjs";

export default {
  path: "/about/",
  title: "About Pro Spray Lawn & Pest | Norman, OK Lawn Care",
  description: "Pro Spray Lawn & Pest is a family-owned lawn care company in Norman, Oklahoma, serving Norman, Moore and South Oklahoma City with state-certified technicians.",
  h1: "About Pro Spray Lawn & Pest",
  crumb: "About",
  business: true,
  body: (ctx) => html`
${opener(ctx, {
  h1: "About Pro Spray Lawn & Pest",
  lead: html`A family business, locally owned and run, treating lawns in ${towns(ctx)} for ${confirm(ctx, "over 24 years", "The current site says 24 years. What year did Pro Spray start?")}.`,
  aside: photo(ctx, { file: "about-family.jpg", w: 1200, h: 900, eager: true, alt: "The family that owns Pro Spray Lawn & Pest, outside the Norman office", want: "The owners (and family, if they are part of the business) outside the office on Deskin Drive" }),
})}
<div class="sec"><div class="wrap narrow">
  <h2>Your lawn is in our neighborhood</h2>
  <p>Your lawn is not one more stop on a national route. You are part of the neighborhood we live in, and we want it to look its best.</p>
  <p>Call Pro Spray and you reach our office in Norman, and a person who works here.</p>
  <h2>Who treats your lawn</h2>
  <p>Every technician is certified by the State of Oklahoma and keeps training after that. ${confirm(ctx, "Names and photos of the crew go here.", "Who should be named and pictured on this page?")}</p>
  ${photo(ctx, { file: "about-crew.jpg", w: 1200, h: 800, alt: "Pro Spray technicians beside their trucks", want: "The technicians together beside the trucks, faces clear" })}
  <h2>How we treat it</h2>
  <ul>
    <li>${confirm(ctx, "Fertilizer blended with organics, and low-rate herbicides.", "From the current site. Still how Pro Spray describes its products?")}</li>
    <li>${confirm(ctx, "Trucks that run on clean-burning natural gas.", "From the current site. Still true of the fleet?")}</li>
    <li>Six visits a year, timed for central Oklahoma.</li>
  </ul>
  <h2>Our guarantee</h2>
  <p>${guarantee}</p>
</div></div>
${estimateBlock(ctx)}`,
};
