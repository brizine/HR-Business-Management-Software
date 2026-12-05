import { html } from "../html.mjs";
import { figure } from "../parts.mjs";
import { service } from "../service.mjs";

export default service({
  path: "/mole-cricket-control/",
  title: "Mole Cricket Control in Norman, OK | Pro Spray Lawn & Pest",
  description: "Left untreated, mole crickets can become destructive to the lawn. Learn how to identify mole crickets and their damage, and schedule your mole cricket service.",
  name: "Mole Cricket Control",
  key: "mole-cricket",
  copy: (ctx) => html`
  <h2>Mole Cricket Control</h2>
  <p>Left untreated, mole crickets can become destructive to the lawn. To prevent damage from occurring or getting out of hand, eliminating the mole crickets is often the only recourse.</p>
  <h3>Identifying Mole Crickets</h3>
  <p>The first signs of mole crickets are hundreds of small mounds of dirt all over the lawn. These insects can be recognized by their gray-brown, velvety bodies and wide spade-like front legs, which are well adapted for digging. Adult mole crickets are about an inch to an inch and a quarter in length, with wings. The nymphs, or immature mole crickets, look similar but are smaller and have no wings.</p>
  ${figure(ctx, "moleCricket")}
  <h3>Mole Cricket Damage</h3>
  <p>Mole cricket damage usually occurs in warmer climates. Their damage can be recognized by irregularly raised burrows and dying grass. These insects are often attracted to lawns that have an abundance of thatch, a thick, spongy mat of runners and undecomposed grass clippings on the soil surface. Improper mowing and excessive water or fertilizer can lead to this condition.</p>
  <p>Mole crickets find this to be a suitable habitat and will eventually overwinter within deep burrows, which are created by their extensive digging. Once the soil warms up in spring, they work their way up to the surface to feed on grass, usually at night. This feeding also takes place in the upper inch or so of soil. Females begin laying eggs just beneath the soil surface in spring and early summer, with hatching coming shortly thereafter. The nymphs then develop during summer, with damage seen by mid to late July.</p>
  <p><a href="${ctx.href("/contact/")}">Contact us</a> today to schedule your mole cricket service.</p>`,
});
