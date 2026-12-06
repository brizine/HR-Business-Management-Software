import { html } from "../html.mjs";
import { GUARANTEE, figure } from "../parts.mjs";
import { service } from "../service.mjs";

export default service({
  path: "/weed-control/",
  title: "Weed Control in Norman, Moore & South OKC | Pro Spray",
  description: "Pre and post emergent weed control from Pro Spray Lawn & Pest keeps lawns in Norman, Moore and South Oklahoma City weed free. Every program treatment is guaranteed.",
  name: "Weed Control",
  key: "weed-control",
  copy: (ctx) => html`
  <h2>Weed Control</h2>
  <p>A weed free lawn does not happen by accident. It takes the right product, applied at the right time, by a technician who knows the turf in our area. Weed control is at the heart of our <a href="${ctx.href("/eco-lawn-service/")}">Eco Lawn Service</a>, and it is part of every one of the six lawn spray treatments your lawn receives each year.</p>
  ${figure(ctx, "tileLawn", "right")}
  <h3>Pre Emergent Weed Control</h3>
  <p>The best way to deal with a weed is to stop it before you ever see it. A pre emergent treatment forms a barrier at the surface of the soil that keeps weeds such as crabgrass from taking hold as their seeds sprout. Timing is everything. Once a weed is up and growing, a pre emergent can no longer stop it, which is why our pre emergent treatments are scheduled ahead of each season of weeds here in central Oklahoma.</p>
  <h3>Post Emergent Weed Control</h3>
  <p>For the weeds that are already up, our technicians apply post emergent weed control. Broadleaf weeds such as dandelion, henbit and clover are treated while they are small, before they have the chance to spread across your lawn. Rounds 1, 2 and 6 of our program combine pre and post emergent weed control, and during the summer fertilizer rounds we treat weeds as needed.</p>
  <h3>Low Use Rate Herbicides</h3>
  <p>Our Eco Lawn Service relies on low use rate herbicides. That means less product goes onto your lawn to get the job done. It is one of the reasons Pro Spray provides superior weed control in six treatments a year, as compared to our competitors’ 7, 8 or 9 step programs.</p>
  <h3>A Thick Lawn Is the Best Weed Control</h3>
  <p>Weeds move in wherever a lawn is thin. That is why our program pairs weed control with <a href="${ctx.href("/lawn-fertilization/")}">organic blended fertilizer</a>. A thick, well fed lawn shades the soil and leaves weeds very little room to grow.</p>
  <h3>Our Guarantee</h3>
  <p>All program treatments are guaranteed. ${GUARANTEE}</p>
  <p><a href="${ctx.href("/contact/")}">Contact us</a> today to get started on a weed free lawn.</p>`,
});
