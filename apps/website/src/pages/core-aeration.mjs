import { html } from "../html.mjs";
import { confirm } from "../parts.mjs";
import { priceWords, servicePage } from "../service.mjs";

export default servicePage({
  path: "/core-aeration/",
  title: "Core Aeration in Norman, Moore & South OKC | Pro Spray",
  description: "Core aeration in Norman, Moore and South Oklahoma City. Small plugs are pulled from packed soil so air, water and fertilizer reach the roots. Free estimates.",
  h1: "Core aeration in Norman, Moore and South Oklahoma City",
  crumb: "Core aeration",
  formKey: "core-aeration",
  answer: () => "Core aeration pulls small plugs of soil out of your lawn so air, water and fertilizer can reach the roots. It relieves packed soil, which holds a lawn back however well it is fed.",
  included: (ctx) => html`
    <ul>
      <li><strong>One pass over the lawn</strong> with a machine that pulls plugs a few inches deep and leaves them on the surface.</li>
      <li><strong>Timing:</strong> ${confirm(ctx, "late spring to early summer, once bermudagrass is growing and can fill the holes", "When does Pro Spray aerate?")}.</li>
    </ul>
    <h3>Why soil gets packed</h3>
    <p>Packed soil has too little space between its particles for air, water and nutrients to move. Foot traffic, mowers and ${confirm(ctx, "the clay soil common around Norman and Moore", "Comfortable saying this about local soil?")} all press it tighter. A thick layer of thatch on top does the same job of starving the roots.</p>
    <p>Signs: water runs off instead of soaking in, the ground is hard to push a screwdriver into, and the grass stays thin where people walk.</p>`,
  see: () => html`
    <ul>
      <li>Plugs of soil on the lawn for a week or two. Leave them. They break down and return to the soil.</li>
      <li>Water soaking in where it used to run off.</li>
      <li>Deeper roots and a thicker lawn over the following weeks, and more from each fertilizer visit.</li>
    </ul>`,
  price: (ctx) => priceWords(ctx, null, { promise: false }),
  questions: (ctx) => [
    ["How often should a lawn be aerated?", html`${confirm(ctx, "Once a year suits most lawns. Lawns on heavy clay or with a lot of foot traffic gain the most.", "What does Pro Spray recommend?")}`],
    ["Should I pick up the plugs?", "No. They crumble within a week or two and feed the soil."],
    ["Do I need to mark anything?", html`${confirm(ctx, "Yes. Please mark sprinkler heads and any shallow lines, such as an invisible dog fence or a cable line.", "What does Pro Spray ask customers to mark?")}`],
    ["Should I water before you come?", html`${confirm(ctx, "Watering the day before helps the machine pull deeper plugs.", "Does Pro Spray ask for this?")}`],
    ["Can I mow afterwards?", "Yes. Mowing helps break up the plugs."],
  ],
  related: ["lawn-fertilization", "soil-testing", "lawn-care", "weed-control"],
  photo: { file: "core-aeration-machine.jpg", w: 1200, h: 800, alt: "A core aerator leaving plugs of soil on a lawn in Moore", want: "The aerator at work on a lawn, with soil plugs visible on the grass behind it" },
});
