import { html } from "../html.mjs";
import { figure } from "../parts.mjs";
import { service } from "../service.mjs";

export default service({
  path: "/core-aeration/",
  title: "Core Aeration in Norman, Moore & South OKC | Pro Spray",
  description: "Core aeration relieves soil compaction and lets air, water and nutrients reach the grass roots for a stronger, more vigorous lawn. Schedule yours with Pro Spray.",
  name: "Core Aeration",
  key: "core-aeration",
  copy: (ctx) => html`
  <h2>Core Aeration</h2>
  <p>Aeration involves perforating the soil with small holes to allow air, water and nutrients to penetrate to the grass roots. This helps the roots grow deeply and produce a stronger, more vigorous lawn.</p>
  ${figure(ctx, "aerate")}
  <p>The main reason for aerating is to alleviate soil compaction. Compacted soils have too many solid particles in a certain volume or space, which prevents proper circulation of air, water and nutrients within the soil. Excess lawn thatch or heavy organic debris buried under the grass surface can also starve the roots of these essential elements.</p>
  <p><a href="${ctx.href("/contact/")}">Contact us</a> today to schedule your core aeration.</p>`,
});
