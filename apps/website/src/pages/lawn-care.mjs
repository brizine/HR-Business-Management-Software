import { html } from "../html.mjs";
import { confirm } from "../parts.mjs";
import { priceWords, servicePage } from "../service.mjs";
import { visitTable } from "./00-home.mjs";

export default servicePage({
  path: "/lawn-care/",
  title: "Lawn Care & Spray Service in Norman, Moore & South OKC",
  description: "Pro Spray's six-visit lawn care program: weed control and fertilization on a set schedule for Norman, Moore and South Oklahoma City lawns. Every treatment is guaranteed.",
  h1: "Lawn care and spray service: six visits a year",
  crumb: "Lawn care program",
  trail: [],
  formKey: "lawn-care-program",
  answer: () => "Your lawn gets six visits a year: three for weed control, and three that feed the grass and treat any weeds that are up. One local crew, a set schedule, and every treatment is guaranteed.",
  included: (ctx) => html`
    ${visitTable(ctx)}
    <p>Customers have known this lawn service as the Eco Lawn Service. It is the same program: six visits where many programs make seven to nine.</p>
    <p>You can add <a href="${ctx.href("/grub-control/")}">grub control</a>, <a href="${ctx.href("/flea-tick-control/")}">flea and tick treatment</a>, <a href="${ctx.href("/core-aeration/")}">core aeration</a> or a <a href="${ctx.href("/soil-testing/")}">soil test</a> at any time.</p>`,
  see: (ctx) => html`
    <ul>
      <li><strong>After a weed-control visit:</strong> weeds that are up ${confirm(ctx, "curl within days and die over one to three weeks", "Typical for lawn herbicides. What does Pro Spray tell customers to expect?")}. The part of the treatment that stops new weeds shows as weeds that never come up.</li>
      <li><strong>After a fertilizer visit:</strong> greener grass in ${confirm(ctx, "about two weeks", "With rain or watering. Right for the fertilizer used?")}, given rain or watering, and a thicker lawn by the end of summer.</li>
      <li><strong>Over the first year:</strong> a lawn that starts full of weeds takes a full season to turn around. Weeds that grow back from roots, such as nutsedge and dallisgrass, take more than one treatment.</li>
      <li><strong>After every visit:</strong> ${confirm(ctx, "a note of what was applied and anything we saw", "Is a note, door hanger or message left after each visit?")}.</li>
    </ul>`,
  price: (ctx) => priceWords(ctx, html`<p>You pay for each visit as it is done. ${confirm(ctx, "A card is kept on file and charged on the day of each visit, or you can turn autopay off and pay by check.", "From the current Start Service page. Still how billing works?")}</p>`),
  questions: (ctx) => [
    ["Do I need to be home?", html`No. We treat the lawn and leave a note. ${confirm(ctx, "Please leave the gate unlocked on the day and keep pets inside while we work.", "Is this what Pro Spray asks of customers?")}`],
    ["When can children and pets go back on the lawn?", html`${confirm(ctx, "Once the treatment has dried. The note left after the visit says what was applied.", "What re-entry wording does Pro Spray give customers?")}`],
    ["Do I need to water after a visit?", html`${confirm(ctx, "Some treatments need watering in and some need to dry first. The note left after each visit says which, and when.", "Is watering advice left with each visit?")}`],
    ["Can I start in the middle of the year?", html`${confirm(ctx, "Yes. We start with the visit that is due and carry on from there.", "Right for mid-year starts?")}`],
    ["What if weeds come back between visits?", "Tell us within 30 days of the visit and we re-treat at no charge."],
    ["Do you mow?", html`${confirm(ctx, "No. Pro Spray treats lawns: weed control, fertilization and pest treatments. Mowing stays with you or your mowing service.", "Confirm Pro Spray does not mow.")}`],
  ],
  related: ["weed-control", "lawn-fertilization", "grub-control", "core-aeration"],
  photo: { file: "lawn-care-technician.jpg", w: 1200, h: 800, alt: "A Pro Spray technician spraying a front lawn in Norman", want: "A technician spraying a front lawn, hose running back to the truck" },
});
