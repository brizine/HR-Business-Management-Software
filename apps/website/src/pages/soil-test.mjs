import { html } from "../html.mjs";
import { figure } from "../parts.mjs";
import { service } from "../service.mjs";

export default service({
  path: "/soil-test/",
  title: "Lawn Soil Test in Norman, OK | Pro Spray Lawn & Pest",
  description: "A soil test is the only way to know the chemical condition of your soil. Soil testing starts at $50.00. We collect the sample and send it off for you.",
  name: "Soil Test",
  key: "soil-testing",
  copy: (ctx) => html`
  <h2>Soil Test</h2>
  <p>Soil testing is the only way to know the chemical condition of your soil. With the correct chemical and nutrient balance, all of your plants will grow better, have a better appearance and produce more. A soil test allows you to determine the need for soil amendments or a specific fertilizer blend to be added to your soil for growing healthy plants.</p>
  ${figure(ctx, "soil", "right")}
  <p>If your lawn is not responding to our <a href="${ctx.href("/eco-lawn-service/")}">Eco Lawn Service</a>, a soil test can often provide the needed corrections to remedy the situation. Soil testing starts at $50.00, and we collect the sample and send it off.</p>
  <p><a href="${ctx.href("/contact/")}">Contact us</a> today to schedule your soil test.</p>`,
});
