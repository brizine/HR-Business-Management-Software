import { html } from "../html.mjs";
import { confirm } from "../parts.mjs";
import { servicePage } from "../service.mjs";

export default servicePage({
  path: "/mole-cricket-control/",
  title: "Mole Cricket Control in Norman, OK | Pro Spray",
  description: "Mole cricket control for lawns in Norman, Moore and South Oklahoma City. Stops the insects that tunnel under the grass and feed on its roots. Free estimates.",
  h1: "Mole cricket control",
  crumb: "Mole cricket control",
  formKey: "mole-cricket",
  answer: () => "Mole cricket control stops the insects that tunnel just under your lawn and feed on its roots at night. Left alone they leave raised burrows, small mounds of dirt and dying grass.",
  included: (ctx) => html`
    <ul>
      <li><strong>A treatment across the lawn,</strong> ${confirm(ctx, "timed for early summer, when the young crickets have hatched and are near the surface", "When does Pro Spray treat for mole crickets, and is it one treatment or more?")}.</li>
    </ul>
    <h3>How to recognize mole crickets</h3>
    <p>Adults are about an inch to an inch and a quarter long, gray-brown and velvety, with wide front legs shaped like spades for digging. The young look the same but smaller, and have no wings.</p>
    <h3>What the damage looks like</h3>
    <ul>
      <li>Many small mounds of dirt across the lawn.</li>
      <li>Raised, uneven burrows you can feel underfoot, and grass dying along them.</li>
      <li>Worse in lawns with a thick, spongy layer of thatch, which gives them cover.</li>
    </ul>
    <p>Mole crickets spend the winter deep in their burrows. When the soil warms in spring they come up to feed, mostly at night, and lay eggs just under the surface. The young grow through the summer, and that is when most damage is done.</p>`,
  see: (ctx) => html`
    <ul>
      <li>No new mounds or burrows ${confirm(ctx, "within a couple of weeks", "What does Pro Spray tell customers to expect?")}.</li>
      <li>Damaged turf firming up as the roots regrow. Bermudagrass fills thin spots with water and time.</li>
    </ul>`,
  questions: (ctx) => [
    ["Are mole crickets the same as moles?", "No. Moles are small mammals that eat grubs and worms. Mole crickets are insects that eat grass roots. Both leave tunnels, and the treatments are different."],
    ["How do I check for them?", html`${confirm(ctx, "Mix two tablespoons of dish soap in a gallon of water and pour it over two square feet of damaged lawn. Mole crickets come to the surface within a few minutes.", "A common home test. Does Pro Spray suggest it?")}`],
    ["Will the lawn recover?", "Yes, once the feeding stops. Keep it watered, and bermudagrass fills in."],
    ["What makes a lawn attractive to them?", "Thick thatch, which builds up with improper mowing and with too much water or fertilizer."],
  ],
  related: ["grub-control", "lawn-care", "core-aeration", "flea-tick-control"],
  photo: { file: "mole-cricket-damage.jpg", w: 1200, h: 800, alt: "Mole cricket burrows and mounds in a lawn in Norman", want: "Mole cricket damage in a real local lawn: the raised burrows and small mounds" },
});
