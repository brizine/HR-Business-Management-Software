import { html } from "../html.mjs";
import { figure } from "../parts.mjs";
import { service } from "../service.mjs";

export default service({
  path: "/flea-tick-control/",
  title: "Flea & Tick Control for Your Yard | Pro Spray, Norman OK",
  description: "Pro Spray's 5 treatment flea & tick program runs from spring through fall to greatly reduce fleas and ticks in your yard. Serving Norman, Moore and South Oklahoma City.",
  name: "Flea & Tick Control",
  key: "flea-tick",
  copy: (ctx) => html`
  <h2>Flea &amp; Tick Program</h2>
  <p>No one wants to worry about fleas &amp; ticks when outdoors. These pests can be more than just an annoyance. They can transmit diseases and cause allergic reactions in both people and pets.</p>
  ${figure(ctx, "dog", "right")}
  <p>Pro Spray’s flea &amp; tick program can greatly reduce your exposure to fleas, ticks and pest-associated diseases. Our 5 treatment flea &amp; tick program is designed to help eliminate active fleas and ticks and combat new eggs as they continue to hatch. With treatments starting in spring and continuing every 5 to 7 weeks through fall, Pro Spray’s 5 treatment flea &amp; tick program delivers the protection you deserve.</p>
  <p>For best results, we also recommend that pets be treated with a product such as Frontline, Advantage or a similar product from a qualified veterinarian. <a href="${ctx.href("/contact/")}">Contact us</a> today to schedule your flea &amp; tick program.</p>`,
});
