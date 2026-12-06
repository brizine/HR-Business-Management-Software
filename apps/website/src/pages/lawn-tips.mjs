import { html } from "../html.mjs";
import { GUARANTEE, band, estimateBand, orText, servicePage, todo, towns } from "../parts.mjs";

const TIPS = [
  ["/lawn-tips/six-step-lawn-program/", "What Each Round of a Six Step Lawn Program Does", "Six timely treatments a year, each with a job to do. Here is what your lawn is getting, round by round."],
  ["/lawn-tips/when-to-apply-pre-emergent-oklahoma/", "When Should Pre Emergent Go Down in Central Oklahoma?", "Pre emergent stops the weeds you have not seen yet, which makes timing everything."],
  ["/lawn-tips/grub-damage-or-drought/", "Is It Grub Damage or Drought?", "Brown patches in late summer can mean two very different things. A few simple checks will tell you which."],
];
const trail = [["/lawn-tips/", "Lawn Tips"]];
const more = (ctx, path) => html`
<div class="more">
  <h3>More Lawn Tips</h3>
  <ul>${TIPS.filter(([p]) => p !== path).map(([p, name]) => html`<li><a href="${ctx.href(p)}">${name}</a></li>`)}</ul>
</div>`;
const tip = ({ path, title, description, name, key, copy }) => ({
  path, title, description, h1: "Lawn Tips", crumb: name, trail,
  body: (ctx) => servicePage(ctx, { title: "Lawn Tips", service: key, copy: html`${copy(ctx)}${more(ctx, path)}` }),
});

const index = {
  path: "/lawn-tips/",
  title: "Lawn Tips for Central Oklahoma | Pro Spray Lawn & Pest",
  description: "Helpful lawn care tips for Norman, Moore and South Oklahoma City: what each round of a lawn program does, when pre emergent goes down, and how to spot grub damage.",
  h1: "Lawn Tips",
  crumb: "Lawn Tips",
  body: (ctx) => html`
${band(ctx, { title: "Lawn Tips" })}
<section class="sec"><div class="wrap narrow copy">
  <h2>Helpful Tips from Your Local Lawn Experts</h2>
  <p>We specialize in turf specific to our local area. Here are lawn care answers to some of the questions we hear most from our neighbors in ${towns(ctx)}.</p>
  ${TIPS.map(([p, name, line]) => html`
  <h3><a href="${ctx.href(p)}">${name}</a></h3>
  <p>${line}</p>`)}
</div></section>
${estimateBand(ctx)}`,
};

const program = tip({
  path: "/lawn-tips/six-step-lawn-program/",
  title: "What Each Round of a Six Step Lawn Program Does",
  description: "Pro Spray's Eco Lawn Service is six timely scheduled treatments a year. Here is what each round does for a central Oklahoma lawn, and why it comes when it does.",
  name: "The Six Step Lawn Program",
  key: "lawn-care-program",
  copy: (ctx) => html`
  <h2>What Each Round of Our Six Step Program Does</h2>
  <p>Our <a href="${ctx.href("/eco-lawn-service/")}">Eco Lawn Service</a> is built around six timely scheduled treatments a year. Each round has a job to do, and each is scheduled for the time of year when it does your lawn the most good. Here is a look at what your lawn is getting, round by round.</p>
  <h3>Rounds 1 and 2: Getting Ahead of Summer Weeds</h3>
  <p>Most lawn weeds grow from seed, and each kind sprouts in its own season. Summer weeds such as crabgrass sprout as the soil warms in spring. A pre emergent treatment stops those weeds as they sprout, but it has to be in place before they do, and it slowly wears off over time. That is why the year begins with pre emergent weed control, and why it is applied again in the rounds that follow.</p>
  <p>Each of these rounds also includes post emergent weed control for the weeds that are already up and growing, such as henbit and dandelion.</p>
  <h3>Round 3: Weed Control and the First Feeding</h3>
  <p>Round 3 is another round of pre and post emergent weed control, this time along with liquid fertilizer. The weed control keeps working on the weeds of the season, and the liquid fertilizer gives your lawn its first feeding of the year.</p>
  <h3>Round 4: Feeding the Lawn</h3>
  <p>Round 4 delivers our organic biosolids blended fertilizer. A well fed lawn grows in thick, and a thick lawn is the best weed control there is. Our technicians treat weeds as needed on this visit, and they check your lawn for pest damage as well.</p>
  <h3>Round 5: Getting Ahead of Winter Weeds</h3>
  <p>Round 5 returns to pre and post emergent weed control. It gets ahead of the cool season weeds, such as henbit and annual bluegrass, that would otherwise show up in your lawn over the winter and greet you first thing in the spring.</p>
  <h3>Round 6: The Last Feeding of the Year</h3>
  <p>Round 6 closes out the year with one more application of our organic biosolids blended fertilizer. The organics release their nutrients slowly, so your lawn goes on being fed in the weeks that follow. Our technicians treat weeds as needed on this visit too.</p>
  <h3>What You Can Do Between Rounds</h3>
  <ul>
    <li><strong>Mow regularly.</strong> Try not to remove more than one third of the grass blade at a time.</li>
    <li><strong>Water deeply.</strong> A good soaking a couple of times a week does more for your lawn than a little water every day.</li>
    <li><strong>Let us know.</strong> ${GUARANTEE}</li>
  </ul>
  ${todo(ctx, "The seasons given for each round on this page are the usual ones for central Oklahoma. Please confirm they match Pro Spray's schedule.")}`,
});

const preEmergent = tip({
  path: "/lawn-tips/when-to-apply-pre-emergent-oklahoma/",
  title: "When to Apply Pre Emergent in Central Oklahoma",
  description: "Pre emergent weed control only works if it is down before weed seeds sprout. How the timing works for lawns in Norman, Moore and South Oklahoma City.",
  name: "When to Apply Pre Emergent",
  key: "weed-control",
  copy: (ctx) => html`
  <h2>When Should Pre Emergent Go Down in Central Oklahoma?</h2>
  <p>Pre emergent weed control is one of the most valuable treatments a lawn can receive, and one of the most misunderstood. It does not kill the weeds you can see. It stops the ones you have not seen yet. That makes timing everything.</p>
  <h3>How Pre Emergent Works</h3>
  <p>A pre emergent treatment forms a barrier at the surface of the soil. As weed seeds sprout into that barrier, the young weeds are stopped before they ever reach the surface. A weed that is already up and growing is not affected, which is why those weeds are treated separately with a post emergent.</p>
  <h3>Spring: Ahead of Crabgrass</h3>
  <p>Crabgrass and other summer weeds do not sprout on a date on the calendar. They sprout when the soil warms up in spring, and a warm, early spring brings them on sooner. For lawns in ${towns(ctx)}, that means the first pre emergent treatment needs to go down while the soil is still cool, well ahead of the first warm stretch.</p>
  <h3>Why More Than One Round?</h3>
  <p>No pre emergent barrier lasts forever. It slowly breaks down over the weeks after it is applied, while summer weeds keep on sprouting for months. The rounds that follow keep the barrier in place into the summer.</p>
  <h3>Fall: Ahead of Winter Weeds</h3>
  <p>Henbit, chickweed and annual bluegrass sprout as the soil cools down in the fall. They grow slowly through the winter, and by early spring they are the green patches in an otherwise dormant lawn. A fall pre emergent treatment stops them before they start.</p>
  <h3>Getting the Most from Your Treatment</h3>
  <ul>
    <li><strong>Water it in.</strong> Rain or irrigation after the treatment carries the product into the soil, where it does its work.</li>
    <li><strong>Leave the soil undisturbed.</strong> Digging or heavy raking can break the barrier and open a door for weeds.</li>
    <li><strong>Planning to seed? Tell us first.</strong> A pre emergent stops grass seed from sprouting just as it stops weed seed.</li>
  </ul>
  <p>Pre emergent weed control is part of rounds 1, 2, 3 and 5 of our <a href="${ctx.href("/eco-lawn-service/")}">Eco Lawn Service</a>. Read more about our <a href="${ctx.href("/weed-control/")}">weed control</a>.</p>
  ${todo(ctx, "The timing described on this page is the usual timing for central Oklahoma. Please confirm it matches Pro Spray's schedule.")}`,
});

const grubs = tip({
  path: "/lawn-tips/grub-damage-or-drought/",
  title: "Grub Damage or Drought? How to Tell in Your Lawn",
  description: "Brown patches in late summer can be white grubs or dry soil. A few simple checks you can do in your own yard, and what to do about each.",
  name: "Grub Damage or Drought?",
  key: "grub-control",
  copy: (ctx) => html`
  <h2>Is It Grub Damage or Drought?</h2>
  <p>Brown patches in the heat of late summer can mean two very different things. Your lawn may simply be thirsty, or white grubs may be feeding on its roots. The good news is that a few simple checks in your own yard will usually tell you which.</p>
  <h3>Give the Grass a Tug</h3>
  <p>Take hold of a handful of brown grass and pull. A dry lawn holds on, because its roots are still in place. A lawn with grub damage lifts up like a loose piece of carpet, because the roots have been eaten away.</p>
  <h3>Take a Look Underneath</h3>
  <p>With a sharp shovel, cut three sides of a square about a foot across and peel the turf back. Grubs are white to grayish with brown heads, and they curl into a C shape when disturbed. If fewer than ten grubs are present per square foot, it is unlikely that control is required. Some grubs can be found in the healthiest of lawns. Fold the turf back into place and water it well.</p>
  <h3>Give It a Good Drink</h3>
  <p>Water the area deeply and watch it over the next week or two. A lawn that was only dry will begin to green up. A lawn with grub damage will not, because it has no roots left to take up the water.</p>
  <h3>Other Signs of Grubs</h3>
  <ul>
    <li>Skunks, raccoons or birds tearing up the lawn. White grubs are one of their favorite foods.</li>
    <li>Large numbers of beetles drawn to your lights at night in early summer.</li>
    <li>Damage that shows up from the middle of August through September, even when the soil has plenty of moisture.</li>
  </ul>
  <h3>What to Do Next</h3>
  <p>If it is drought, deep watering early in the morning will bring your lawn back. If it is grubs, give us a call${orText}. One preventive <a href="${ctx.href("/grub-control/")}">grub control</a> application in the early spring can provide season long control of grubs.</p>`,
});

export default [index, program, preEmergent, grubs];
