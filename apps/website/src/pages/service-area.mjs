import { html } from "../html.mjs";
import { confirm, figure, phoneLink, servicePage, towns } from "../parts.mjs";

const ABOUT = {
  Norman: "Norman is home. Our office is on Deskin Drive, and our technicians care for lawns in neighborhoods all across town.",
  Moore: "Just up the road from our office, Moore has long been part of the Pro Spray neighborhood.",
  "South Oklahoma City": "We are proud to serve homes in South Oklahoma City as well.",
};

export default {
  path: "/service-area/",
  title: "Lawn Care Service Area: Norman, Moore & South OKC",
  description: "Pro Spray Lawn & Pest proudly serves Norman, Moore and South Oklahoma City with weed control, fertilization and lawn pest services. See if we service your neighborhood.",
  h1: "Service Area",
  crumb: "Service Area",
  business: true,
  body: (ctx) => servicePage(ctx, {
    title: "Service Area",
    copy: html`
  <h2>Proudly Serving ${towns(ctx)}</h2>
  <p>Pro Spray Lawn &amp; Pest is a family business that is locally owned and operated. With ${confirm(ctx, "over 25 years", "The current site says 24 years in some places and 25 in others. Which is right today?")} of lawn care and turf management experience in this area, we know the turf, the soil and the weather our customers’ lawns live with.</p>
  ${figure(ctx, "family", "right")}
  ${ctx.facts.areas.map((a) => html`
  <h3>${a.name}</h3>
  <p>${ABOUT[a.name] ?? `We are proud to serve homes in ${a.name}.`}${a.zips?.length ? ` Zip codes served: ${a.zips.join(", ")}.` : ""}</p>`)}
  <h3>Not Sure If We Service Your Neighborhood?</h3>
  <p>Just ask. Fill out the form on this page, or call us at ${phoneLink(ctx)}, and one of our friendly local employees will let you know.</p>
  <h3>The Local Advantage</h3>
  <p>Here at Pro Spray Lawn &amp; Pest your lawn is not just another lawn to us. You are part of our local neighborhood and we want our neighborhood to look its best. When you contact Pro Spray Lawn &amp; Pest, you get one of our friendly local employees, not a call center located in some distant land.</p>`,
  }),
};
