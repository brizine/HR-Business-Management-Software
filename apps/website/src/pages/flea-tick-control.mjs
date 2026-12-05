import { html } from "../html.mjs";
import { confirm } from "../parts.mjs";
import { servicePage } from "../service.mjs";

export default servicePage({
  path: "/flea-tick-control/",
  title: "Flea & Tick Yard Treatment in Norman, OK | Pro Spray",
  description: "Flea and tick yard treatment in Norman, Moore and South Oklahoma City: five treatments from spring to fall, one every 5 to 7 weeks. Free estimates.",
  h1: "Flea and tick yard treatment",
  crumb: "Flea and tick",
  formKey: "flea-tick",
  answer: () => "Flea and tick treatment is five visits from spring to fall, one every 5 to 7 weeks, that cut down the fleas and ticks living in your yard. Each visit treats the active pests and the eggs that hatch after it.",
  included: (ctx) => html`
    <ul>
      <li><strong>Five treatments,</strong> starting in spring and continuing every 5 to 7 weeks through fall.</li>
      <li><strong>The whole yard,</strong> ${confirm(ctx, "including the shaded and sheltered spots where fleas and ticks wait", "Which parts of the yard does the treatment cover?")}.</li>
      <li><strong>Timed to the hatch.</strong> Eggs keep hatching for weeks, which is why one treatment is not enough.</li>
    </ul>
    <p>Fleas and ticks are more than a nuisance. They can carry disease and cause allergic reactions in people and pets.</p>
    <p>The yard is half of it. For the best result, treat your pets too, with a flea and tick product from your veterinarian.</p>`,
  see: (ctx) => html`
    <ul>
      <li>Fewer fleas and ticks on pets and people ${confirm(ctx, "within days of the first treatment", "What does Pro Spray tell customers to expect, and how soon?")}.</li>
      <li>Steady control through the season as each visit catches the next hatch.</li>
      <li>No yard treatment removes every flea and tick. Pets and wildlife carry new ones in, which is why the visits keep coming.</li>
    </ul>`,
  questions: (ctx) => [
    ["When can pets go back in the yard?", html`${confirm(ctx, "Once the treatment has dried.", "What re-entry wording does Pro Spray give customers?")}`],
    ["Why five treatments?", "Flea and tick eggs hatch over weeks. A visit every 5 to 7 weeks catches each new hatch before it can lay eggs of its own."],
    ["Do you treat inside the house?", html`${confirm(ctx, "No. This is a yard treatment.", "Confirm there is no indoor service.")} If fleas are indoors, ask your veterinarian or an indoor pest service as well.`],
    ["Do I still need to treat my pets?", "Yes. Treating the yard and the pets together works far better than either alone."],
    ["Can I add it to my lawn care program?", "Yes. It is an add-on, scheduled alongside your lawn visits."],
  ],
  related: ["lawn-care", "grub-control", "mole-cricket-control", "weed-control"],
  photo: { file: "flea-tick-yard.jpg", w: 1200, h: 800, alt: "A Pro Spray technician treating the fence line of a backyard in Norman", want: "A technician treating a backyard fence line or shaded bed edge (a customer's dog in the yard would be ideal, with permission)" },
});
