import { html } from "../html.mjs";
import { confirm } from "../parts.mjs";
import { servicePage } from "../service.mjs";

export default servicePage({
  path: "/soil-testing/",
  title: "Soil Testing for Lawns in Norman, OK | Pro Spray",
  description: "Soil testing for lawns in Norman, Moore and South Oklahoma City. We collect the sample and send it to the lab. Testing starts at $50.",
  h1: "Soil testing for your lawn",
  crumb: "Soil testing",
  formKey: "soil-testing",
  answer: (ctx) => html`A soil test shows what your soil has and what it lacks, so your lawn gets what it needs and nothing it does not. We collect the sample and send it to the lab. Testing starts at ${confirm(ctx, "$50", "The current site says $50. Still the starting price?")}.`,
  included: (ctx) => html`
    <ul>
      <li><strong>We collect the sample</strong> from your lawn and send it off.</li>
      <li><strong>The lab measures</strong> ${confirm(ctx, "the soil's pH and its main nutrients", "What does the lab report cover?")}.</li>
      <li><strong>You get the result</strong> ${confirm(ctx, "with what we recommend, such as a soil amendment or a different fertilizer blend", "Who goes over the result with the customer, and how?")}.</li>
    </ul>
    <p>Soil testing is the only way to know the chemical condition of your soil. If your lawn is not responding to the lawn care program, a soil test often shows why.</p>`,
  see: (ctx) => html`
    <ul>
      <li>A report in ${confirm(ctx, "a couple of weeks", "How long do results take?")}.</li>
      <li>A plan that fits your soil, in place of guessing.</li>
      <li>The lawn's response over the following season, once the soil is corrected.</li>
    </ul>`,
  price: (ctx) => html`
    <p>Soil testing starts at ${confirm(ctx, "$50", "Still the starting price?")}. ${confirm(ctx, "A large property that needs more than one sample costs more.", "What makes the price go above the starting price?")}</p>
    <p>Send your address and we send a price for your lawn. Estimates are free.</p>`,
  questions: (ctx) => [
    ["When is a soil test worth it?", "When a lawn stays thin or pale although it is fed and watered, before starting on a lawn you know little about, or when part of a lawn does worse than the rest."],
    ["How often should soil be tested?", html`${confirm(ctx, "Every few years, or when the lawn stops responding.", "What does Pro Spray recommend?")}`],
    ["Do I need to be home?", "No. We take the sample from the lawn."],
    ["Can you test a garden or flower bed?", html`${confirm(ctx, "Ask us. The test works for any soil, and the advice we give is for lawns.", "Does Pro Spray test beds and gardens?")}`],
  ],
  related: ["lawn-fertilization", "core-aeration", "lawn-care", "weed-control"],
  photo: { file: "soil-testing-sample.jpg", w: 1200, h: 800, alt: "A Pro Spray technician taking a soil sample from a lawn", want: "A technician taking a soil core with a probe, sample bag in hand" },
});
