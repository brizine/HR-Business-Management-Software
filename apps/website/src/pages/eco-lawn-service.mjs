import { html } from "../html.mjs";
import { GUARANTEE } from "../parts.mjs";
import { service } from "../service.mjs";

export default service({
  path: "/eco-lawn-service/",
  title: "Eco Lawn Service: Weed Control & Fertilization | Pro Spray",
  description: "Six timely treatments a year with low rate herbicides and organic blended fertilizer for a lush, green, weed free lawn in Norman, Moore and South Oklahoma City.",
  name: "Eco Lawn Service",
  key: "lawn-care-program",
  copy: (ctx) => html`
  <h2>Eco Lawn Service</h2>
  <p>Our Eco Lawn Service consists of six timely scheduled treatments a year. Eco Lawn Service relies on the use of low rate herbicides and custom fertilizer blends with organics added to make your lawn lush, green and weed free. The program consists of the following treatments.</p>
  <ol class="rounds">
    <li>Round 1: Pre &amp; Post Emergent Weed Control</li>
    <li>Round 2: Pre &amp; Post Emergent Weed Control</li>
    <li>Round 3: Organic Biosolids blended Fertilizer, Weed Control as needed</li>
    <li>Round 4: Organic Biosolids blended Fertilizer, Weed Control as needed. Check for Pest Damage</li>
    <li>Round 5: Organic Biosolids blended Fertilizer, Weed Control as needed. Check for Pest Damage</li>
    <li>Round 6: Pre &amp; Post Emergent Weed Control</li>
  </ol>
  <p>All program treatments are guaranteed. ${GUARANTEE}</p>
  <p>Optional add on treatments such as <a href="${ctx.href("/grub-control/")}">grub</a>, <a href="${ctx.href("/flea-tick-control/")}">flea &amp; tick</a>, <a href="${ctx.href("/core-aeration/")}">core aeration</a> and <a href="${ctx.href("/soil-test/")}">soil samples</a> are available under the <a href="${ctx.href("/services/")}">services page</a>.</p>
  <p>To learn more about what each round does for your lawn, read about our <a href="${ctx.href("/weed-control/")}">weed control</a> and our <a href="${ctx.href("/lawn-fertilization/")}">lawn fertilization</a>.</p>`,
});
