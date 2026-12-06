import { html } from "../html.mjs";
import { GUARANTEE, figure } from "../parts.mjs";
import { service } from "../service.mjs";

export default service({
  path: "/lawn-fertilization/",
  title: "Lawn Fertilization in Norman, Moore & South OKC | Pro Spray",
  description: "Custom fertilizer blended with long lasting organics for a thick, green lawn. Lawn fertilization from Pro Spray Lawn & Pest in Norman, Moore and South Oklahoma City.",
  name: "Lawn Fertilization",
  key: "fertilization",
  copy: (ctx) => html`
  <h2>Lawn Fertilization</h2>
  <p>A beautiful, thick, green lawn starts with proper feeding. Three of the six treatments in our <a href="${ctx.href("/eco-lawn-service/")}">Eco Lawn Service</a> are fertilizer treatments, scheduled for the months when your lawn is actively growing and can put every bit of that nutrition to work.</p>
  ${figure(ctx, "house", "right")}
  <h3>Organic Blended Fertilizer</h3>
  <p>We blend long lasting organic biosolids into our custom fertilizer. The organics release their nutrients slowly, so your lawn is fed steadily over the weeks between treatments instead of all at once. The result is rich, even color and healthy growth that lasts.</p>
  <h3>Made for Local Turf</h3>
  <p>We are a locally owned and operated business, and we specialize in turf specific to our local area. Our fertilizer blends are chosen for the lawns and soils of Norman, Moore and South Oklahoma City, not for a national lawn care program written somewhere else.</p>
  <h3>More Than Fertilizer</h3>
  <p>Each fertilizer treatment includes <a href="${ctx.href("/weed-control/")}">weed control</a> as needed. During rounds 4 and 5, our technicians also check your lawn for pest damage, so a problem such as <a href="${ctx.href("/grub-control/")}">grubs</a> can be caught early.</p>
  <h3>When a Lawn Needs More</h3>
  <p>If a lawn is not responding the way it should, a <a href="${ctx.href("/soil-test/")}">soil test</a> can show exactly what the soil is missing. <a href="${ctx.href("/core-aeration/")}">Core aeration</a> can also help by allowing air, water and nutrients to reach the grass roots.</p>
  <h3>Our Guarantee</h3>
  <p>All program treatments are guaranteed. ${GUARANTEE}</p>
  <p><a href="${ctx.href("/contact/")}">Contact us</a> today to get started on a thicker, greener lawn.</p>`,
});
