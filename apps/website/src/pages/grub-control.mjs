import { html } from "../html.mjs";
import { confirm } from "../parts.mjs";
import { servicePage } from "../service.mjs";

export default servicePage({
  path: "/grub-control/",
  title: "Grub Control for Lawns in Norman, OK | Pro Spray",
  description: "Grub control for lawns in Norman, Moore and South Oklahoma City. One preventive treatment protects the roots from white grubs for the season. Free estimates.",
  h1: "Grub control for Norman lawns",
  crumb: "Grub control",
  formKey: "grub-control",
  answer: () => "Grub control is one preventive treatment that protects your lawn from white grubs for the season. Grubs are beetle larvae that eat grass roots underground, and the damage shows in August and September, after it is done.",
  included: (ctx) => html`
    <ul>
      <li><strong>One application,</strong> ${confirm(ctx, "in early spring", "The current site says early spring. Is that still when it is applied?")}, across the whole lawn.</li>
      <li><strong>Protection for the season.</strong> The treatment is in the soil when the young grubs start to feed.</li>
    </ul>
    <h3>What grubs are</h3>
    <p>White grubs are up to an inch long, white to gray with a brown head, and curl into a C when disturbed. In Oklahoma most of the damage comes from the annual white grub, the larva of the southern masked chafer. The adult beetles lay eggs in lawns from May to early August, and the grubs feed on roots until cold soil sends them deeper in the fall.</p>
    <h3>Signs your lawn has them</h3>
    <ul>
      <li>Thinning grass, then patches that wilt or die even when the soil is moist, from the middle of August through September.</li>
      <li>Skunks, raccoons, moles or birds digging in the lawn. Grubs are what they are after.</li>
      <li>Large numbers of beetles around the lights on summer nights.</li>
    </ul>
    <p>To be sure, peel back a square foot of turf with a shovel and count. Fewer than ten grubs is rarely worth treating. <a href="${ctx.href("/lawn-tips/grub-damage-or-drought/")}">How to tell grub damage from drought</a> walks through it.</p>`,
  see: () => html`
    <ul>
      <li>Nothing, which is the point. The treatment works on young grubs before they have eaten enough to show.</li>
      <li>No wilting patches in late summer, and no animals digging for a meal.</li>
      <li>Grass already killed by grubs does not come back by itself. Bermudagrass fills in from the edges with water and time.</li>
    </ul>`,
  questions: (ctx) => [
    ["How do I know if I have grubs?", "Pull on the brown grass. Grub-damaged turf lifts like a loose rug, because the roots are gone. Then peel back a square foot and count: ten or more grubs is a problem."],
    ["Is it too late once I see damage?", html`By late summer the grubs are large and harder to stop. ${confirm(ctx, "Call us and we will look at it.", "Does Pro Spray offer a late-summer curative grub treatment?")} Prevention the following spring is the reliable fix.`],
    ["Do grubs bring moles?", "White grubs are a favorite food of moles, skunks, raccoons and birds, which can tear up a lawn to reach them."],
    ["Does every lawn need grub control?", "No. A few grubs live in healthy lawns. It is worth it where a lawn has had grub damage before, or where the neighbors have."],
    ["Is it part of the six-visit program?", "It is an add-on. Visits 4 and 5 of the program include a check for pest damage, and grub control is the treatment that prevents it."],
  ],
  related: ["lawn-care", "mole-cricket-control", "flea-tick-control", "core-aeration"],
  photo: { file: "grub-control-turf.jpg", w: 1200, h: 800, alt: "Turf peeled back to show white grubs in the soil of a Norman lawn", want: "Turf peeled back with a shovel to show grubs in the soil (a real local lawn, not a stock picture)" },
});
