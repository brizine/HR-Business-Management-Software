/**
 * Job templates under Hiring, and the employment application: a template is switched on to be listed on the
 * website (its posting, built in the same builder as the email templates and lawn tips, in the website's own
 * look until the office changes it; and its application),
 * the "next available position" line is what the site's
 * My Next Career button opens, and an application is checked, kept with its signature, and filed as a PDF.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { FastifyInstance } from "fastify";
import { eq } from "drizzle-orm";
import { PDFDocument } from "pdf-lib";
import {
  APPLICATION_STATEMENT, JOB_BLOCK_DEFAULTS, JOB_DESIGN_WIDTH, JOB_STARTERS, applicationDef, applicationStatement, checkApplication, emptyJobDesign, jobDesignFromPosting, jobParagraphs, jobSearchHtml,
  jobShowsTitle, jobWarnings, listLines, newBlock, newJobDesign, newJobSections, shownSections, standardApplication, type Block, type EmailDesign,
} from "@crewdesk/shared";
import { buildApp } from "../src/app";
import { db, pool } from "../src/db";
import { applicants, jobs } from "../src/db/schema";
import { flushNotifications, setPushTransport } from "../src/lib/notify";
import { storage } from "../src/lib/storage";
import { previewFacts } from "../src/routes/website";

let app: FastifyInstance;
const suffix = Date.now();
const email = (n: string) => `${n}-${suffix}@hiring.test`;
const T: Record<string, string> = {};
const ID: Record<string, string> = {};
let companyId = "";

async function call(method: string, url: string, who: string | null, payload?: unknown) {
  const res = await app.inject({ method: method as never, url, payload: payload as never, headers: who ? { authorization: `Bearer ${T[who]}` } : {} });
  let body: any = null;
  try { body = res.json(); } catch { body = res.rawPayload; }
  return { status: res.statusCode, body, headers: res.headers, raw: res.rawPayload };
}
const ok = async (method: string, url: string, who: string | null, payload?: unknown) => { const r = await call(method, url, who, payload); expect(r.status, `${method} ${url}: ${JSON.stringify(r.body).slice(0, 400)}`).toBe(200); return r.body; };
const feed = () => ok("GET", `/public/website/jobs?company=${companyId}`, null);
const SIGNED = { w: 320, h: 110, d: "M12 60 L80 30 L140 70 L220 40" };
const ANSWERS = { street: "12 Oak St", city: "Norman, OK 73069", adult: "yes", eligible: "yes", license: "yes", emp1: "Acme Lawn, Norman, 405-555-0111", references: "Pat Smith, 405-555-0112, neighbor" };
const who = (over: Record<string, unknown> = {}) => ({ firstName: "Jo", lastName: "Applicant", email: "jo@example.com", phone: "405-555-0199", elapsedMs: 9000, trap: "", ...over });
/** A posting's blocks, in order. */
const blocksOf = (d: EmailDesign): Block[] => d.rows.flatMap((r) => r.columns.flatMap((c) => c.blocks));
/** The lawn care technician example as the builder opens it. */
const example = (company = "Green Blade Lawn") => { const st = JOB_STARTERS[0]; return jobDesignFromPosting({ company, location: "Norman, OK", description: st.description, sections: st.sections, closing: st.closing }); };
const apply = (jobId: string, over: Record<string, unknown> = {}) => call("POST", `/public/website/jobs/${jobId}/apply`, null, who({ application: { answers: ANSWERS, signature: SIGNED }, ...over }));

beforeAll(async () => {
  process.env.WEBSITE_RATE_LIMIT = "200";
  setPushTransport({ send: async (m) => m.map(() => ({ status: "ok" as const, id: "x" })) });
  app = await buildApp({ logger: false });
  T.owner = (await app.inject({ method: "POST", url: "/auth/signup", payload: { companyName: "Green Blade Lawn", firstName: "Lee", lastName: "Owner", email: email("owner"), password: "password123" } })).json().token;
  await call("PUT", "/auth/policy", "owner", { twoFactorRequiredFor: "none" });
  companyId = (await pool.query("select company_id from employees where email = $1", [email("owner")])).rows[0].company_id;
  await call("POST", "/employees", "owner", { firstName: "Cal", lastName: "Crew", email: email("crew"), password: "password123", role: "employee" });
  T.crew = (await app.inject({ method: "POST", url: "/auth/login", payload: { email: email("crew"), password: "password123" } })).json().token;
  await ok("PUT", "/website/settings", "owner", { enabled: true });
});

afterAll(async () => {
  await app.close();
  await flushNotifications();
  await pool.end();
});

describe("the application's rules", () => {
  it("shows a section as bullets (one to a line, typed bullets taken off) or as paragraphs", () => {
    expect(listLines(" - Good driving record\n\n• Drug & alcohol free\n3) Works weekends \n* Lifts 50 pounds")).toEqual(["Good driving record", "Drug & alcohol free", "Works weekends", "Lifts 50 pounds"]);
    expect(listLines(null)).toEqual([]);
    expect(jobParagraphs("We want people who\nshow up.\n\n  Second paragraph. ")).toEqual(["We want people who show up.", "Second paragraph."]);
    expect(shownSections([
      { id: "a", heading: " Qualifications ", list: true, text: "* One\n* Two" },
      { id: "b", heading: "The Ideal Candidate", list: false, text: "Takes pride.\n\nShows up." },
      { id: "c", heading: "Left empty", list: true, text: "  \n" },
    ])).toEqual([
      { heading: "Qualifications", list: true, items: ["One", "Two"] },
      { heading: "The Ideal Candidate", list: false, items: ["Takes pride.", "Shows up."] },
    ]);
    // A new template starts with the usual headings, waiting to be written.
    expect(newJobSections().map((s) => s.heading)).toEqual(["Job Responsibilities", "Qualifications", "What We Offer", "The Ideal Candidate"]);
  });

  it("comes with the lawn care technician posting to start from", () => {
    const start = JOB_STARTERS[0];
    expect(start.title).toBe("Lawn Care Technician – Weed Control & Fertilization");
    expect(jobParagraphs(start.description)).toHaveLength(2);
    expect(shownSections(start.sections).map((s) => [s.heading, s.list, s.items.length])).toEqual([["Job Responsibilities", true, 8], ["Qualifications", true, 7], ["What We Offer", true, 5], ["The Ideal Candidate", false, 1]]);
    expect(start.closing).toBe("Join the Pro Spray team and help us make lawns look their best!");
    // Every line is the company's own: no other company's name was left in.
    expect(JSON.stringify(start)).not.toContain("Total Turf");
  });

  it("opens a posting in the builder in the website's own look: its typeface, sizes and greys", () => {
    const d = example();
    // One page, in the website's typeface, at about the width the Employment page gives it; the title is printed above it.
    expect(d.p).toMatchObject({ font: "Open Sans", width: JOB_DESIGN_WIDTH, showTitle: true });
    expect(jobShowsTitle(d)).toBe(true);
    const blocks = blocksOf(d);
    // The company line, two opening paragraphs, then each heading with its list (or paragraph), then the closing line.
    expect(blocks.map((b) => b.type)).toEqual(["paragraph", "paragraph", "paragraph", "title", "list", "title", "list", "title", "list", "title", "paragraph", "paragraph"]);
    expect(blocks[0].p.html).toBe("<p>Company: Green Blade Lawn<br>Location: Norman, OK</p>");
    expect(blocks[3].p.html).toBe("Job Responsibilities");
    expect(String(blocks[4].p.html).match(/<li>/g)).toHaveLength(8);
    expect(String(blocks[6].p.html)).toContain("<li>Valid driver's license with a good driving record.</li>");
    expect(blocks[11].p.html).toBe("<p>Join the Pro Spray team and help us make lawns look their best!</p>");
    // Words: the website's 15 points and grey, with no typeface of their own (so they take the posting's). Headings: the same size, bold.
    for (const b of blocks.filter((x) => x.type !== "title")) expect(b.p).toMatchObject({ font: "", size: 15, weight: "400", color: "#666666", lineHeight: 1.8, padLeft: 0, padRight: 0 });
    for (const b of blocks.filter((x) => x.type === "title")) expect(b.p).toMatchObject({ font: "", size: 15, weight: "700", color: "#555555", level: "h3" });
    // A block added later starts the same way, and a button in the website's green.
    expect(JOB_BLOCK_DEFAULTS.paragraph).toMatchObject({ size: 15, color: "#666666" });
    expect(JOB_BLOCK_DEFAULTS.button).toMatchObject({ bg: "#99c93b", color: "#111111", weight: "700", size: 16 });
    // What it gives Google is the words alone.
    expect(jobSearchHtml(d)).toContain("<p><strong>Job Responsibilities</strong></p><ul><li>Apply fertilizer, weed control, and other lawn treatment products according to company procedures.</li>");
    expect(jobSearchHtml(d)).not.toMatch(/style=|<div|<h\d/);
    expect(jobWarnings(d)).toEqual([]);
    // Something that looks like markup in the words is words.
    expect(blocksOf(jobDesignFromPosting({ company: "A & <B>" }))[0].p.html).toBe("<p>Company: A &amp; &lt;B&gt;</p>");
    expect(jobDesignFromPosting({}).rows).toEqual([]);
  });

  it("starts a new posting with the usual headings and lines to type over, and says so until they're replaced", () => {
    const d = newJobDesign("Green Blade Lawn");
    expect(blocksOf(d).filter((b) => b.type === "title").map((b) => b.p.html)).toEqual(["Job Responsibilities", "Qualifications", "What We Offer", "The Ideal Candidate"]);
    expect(jobWarnings(d)[0]).toMatch(/^It still has lines to type over: "Write a few sentences about the job here\." and 6 more\.$/);
    const button = { ...newBlock("button"), p: { ...newBlock("button").p, href: "" } };
    const social = newBlock("social");
    const withMore: EmailDesign = { ...example(), rows: [...example().rows, { id: "r2", p: {}, columns: [{ id: "c2", span: 12, p: {}, blocks: [button, social, { ...newBlock("image"), p: { ...newBlock("image").p, src: "https://elsewhere.example/a.jpg" } }] }] }] };
    expect(jobWarnings(withMore)).toEqual([
      "A picture is at another website's address, so it's left off your site. Upload the picture itself with Add image instead.",
      "A button has no link, so it's left off the site. (Apply Now! is added under the posting for you.)",
      "HTML, Social, Icons and Menu blocks are for emails: the website leaves them out.",
    ]);
  });

  it("always ends with a signature, and leaves out photos and the office's flags", () => {
    const def = applicationDef({
      signature: false, signatureLabel: "Anything",
      sections: [{ id: "s1", name: "Extra", fields: [
        { id: "pic", type: "photo", label: "A photo of you", options: [] },
        { id: "cdl", type: "yesno", label: "Do you hold a CDL?", options: [{ id: "yes", label: "Yes", tagId: "00000000-0000-4000-8000-000000000001", todo: true }, { id: "no", label: "No" }], required: true },
      ] }],
    });
    expect(def).toMatchObject({ signature: true, signatureRequired: true, signatureLabel: "Applicant signature" });
    expect(def.sections[0].fields).toEqual([{ id: "cdl", type: "yesno", label: "Do you hold a CDL?", options: [{ id: "yes", label: "Yes" }, { id: "no", label: "No" }], required: true }]);
    // Nothing written yet: the standard application.
    expect(applicationDef(null).sections.map((s) => s.name)).toEqual(standardApplication().sections.map((s) => s.name));
  });

  it("says what is still needed, and drops answers to questions it didn't ask", () => {
    const def = applicationDef(null);
    expect(checkApplication(def, null).missing).toContain("Applicant signature");
    const done = checkApplication(def, { answers: { ...ANSWERS, adult: "maybe", made_up: "x" }, signature: SIGNED });
    expect(done.missing).toEqual(["Are you 18 years of age or older?"]);
    expect(done.answers).not.toHaveProperty("made_up");
    expect(checkApplication(def, { answers: ANSWERS, signature: SIGNED }).missing).toEqual([]);
  });

  it("puts the company's name in the statement", () => {
    expect(applicationStatement(null, "Green Blade Lawn")).toContain("I authorize Green Blade Lawn to contact");
    expect(applicationStatement("  ", "X")).toBe(APPLICATION_STATEMENT.replace("{{COMPANY}}", "X"));
    expect(applicationStatement("I agree, {{ company }}.", "Acme")).toBe("I agree, Acme.");
  });
});

describe("job templates", () => {
  it("start with the line for the next opening, switched on", async () => {
    const list = await ok("GET", "/jobs", "owner");
    expect(list).toHaveLength(1);
    expect(list[0]).toMatchObject({ title: "Next available position", general: true, status: "open", applicants: 0, fresh: 0 });
    ID.general = list[0].id;
    // Asking again doesn't make a second one.
    expect(await ok("GET", "/jobs", "owner")).toHaveLength(1);
    const site = await feed();
    expect(site.jobs).toEqual([]);
    expect(site.general).toMatchObject({ id: ID.general, title: "Next available position" });
    expect(site.general.application.sections.length).toBeGreaterThan(3);
    expect((await call("GET", "/jobs", "crew")).status).toBe(403);
    // The page takes jobs off and puts them on by this answer, so a browser must not keep an old one.
    expect((await call("GET", `/public/website/jobs?company=${companyId}`, null)).headers["cache-control"]).toContain("no-store");
  });

  it("are listed on the website only while switched on, with the posting the office built", async () => {
    const start = JOB_STARTERS[0];
    const t = await ok("POST", "/jobs", "owner", { title: start.title, design: example(), status: "closed", location: "Norman, OK" });
    ID.tech = t.id;
    expect(t).toMatchObject({ status: "closed", general: false, application: null, statement: null });
    expect(t.design.p).toMatchObject({ font: "Open Sans", width: JOB_DESIGN_WIDTH, showTitle: true });
    expect((await feed()).jobs).toEqual([]);
    expect((await apply(ID.tech)).status).toBe(404);

    await ok("PATCH", `/jobs/${ID.tech}`, "owner", { status: "open" });
    const site = await feed();
    expect(site.jobs).toHaveLength(1);
    expect(site.company).toBe("Green Blade Lawn");
    const job = site.jobs[0];
    expect(job).toMatchObject({ id: ID.tech, title: "Lawn Care Technician – Weed Control & Fertilization", location: "Norman, OK", showTitle: true });
    // The posting comes drawn: in the website's typeface, each line at the website's size and grey, in the order built.
    expect(job.html).toMatch(/^<div class="cdp" style="font-family:'Open Sans', Arial, Helvetica, sans-serif">/);
    const order = ["Company: Green Blade Lawn<br />Location: Norman, OK", "Are you hardworking, dependable, and enjoy working outdoors?", ">Job Responsibilities</h4>", "<li>Apply fertilizer, weed control", ">Qualifications</h4>", "<li>Valid driver's license", ">What We Offer</h4>", ">The Ideal Candidate</h4>", "We are looking for someone who takes pride", "Join the Pro Spray team and help us make lawns look their best!"].map((x) => job.html.indexOf(x));
    expect(order.every((at, i) => at >= 0 && (!i || at > order[i - 1])), JSON.stringify(order)).toBe(true);
    expect(job.html).toContain('<div style="font-size:15px;font-weight:400;color:#666666;line-height:1.8;letter-spacing:0px;text-align:left"><p style="margin:0">Company: Green Blade Lawn');
    expect(job.html).toContain('<h4 style="margin:0;font-size:15px;font-weight:700;color:#555555;line-height:1.8;letter-spacing:0px;text-align:left">Job Responsibilities</h4>');
    expect(job.html).toContain('<ul style="margin:0;padding:0 0 0 40px"><li>Apply fertilizer');
    // A block with no typeface of its own carries none: it takes the posting's.
    expect((job.html.match(/font-family/g) ?? [])).toHaveLength(1);
    expect(job.summary).toMatch(/^Company: Green Blade Lawn Location: Norman, OK Are you hardworking, dependable/);
    expect(job.searchHtml).toContain("<p><strong>Qualifications</strong></p><ul><li>Valid driver's license with a good driving record.</li>");
    // The office's list hands the design back for the builder, and not the drawn page.
    const mine = (await ok("GET", "/jobs", "owner")).find((j: any) => j.id === ID.tech);
    expect(blocksOf(mine.design)).toHaveLength(12);
    expect(mine).not.toHaveProperty("body");
    // The preview Crewdesk builds is handed the same.
    const facts = await previewFacts();
    if (facts && (facts.info as any).company?.id === companyId) expect((facts.jobs as any[]).some((j) => j.id === ID.tech)).toBe(true);
  });

  it("show whatever the office changes in the builder: sizes, typefaces, the order, the title", async () => {
    const d = example();
    const blocks = blocksOf(d);
    // A bigger first line in another colour, a heading in one of the website's other typefaces, a list in an email typeface, and the closing line moved to the top.
    blocks[1].p = { ...blocks[1].p, size: 20, color: "#224488", align: "center" };
    blocks[3].p = { ...blocks[3].p, font: "Montserrat", size: 22 };
    blocks[4].p = { ...blocks[4].p, font: "Georgia" };
    const closing = blocks.pop()!;
    const moved: EmailDesign = { ...d, p: { ...d.p, showTitle: false, width: 900 }, rows: [{ ...d.rows[0], columns: [{ ...d.rows[0].columns[0], blocks: [closing, ...blocks] }] }] };
    const saved = await ok("PATCH", `/jobs/${ID.tech}`, "owner", { design: moved });
    // The page is always drawn at the Employment page's width, whatever was sent.
    expect(saved.design.p).toMatchObject({ width: JOB_DESIGN_WIDTH, showTitle: false, font: "Open Sans" });
    const job = (await feed()).jobs[0];
    expect(job.showTitle).toBe(false);
    expect(job.html.indexOf("Join the Pro Spray team")).toBeLessThan(job.html.indexOf("Company: Green Blade Lawn"));
    expect(job.html).toContain("font-size:20px;font-weight:400;color:#224488;line-height:1.8;letter-spacing:0px;text-align:center");
    expect(job.html).toContain(`<h4 style="margin:0;font-family:Montserrat, Arial, Helvetica, sans-serif;font-size:22px;font-weight:700`);
    expect(job.html).toContain("font-family:Georgia, Times, 'Times New Roman', serif;font-size:15px");
    // The whole posting in another typeface: set once, on the posting.
    await ok("PATCH", `/jobs/${ID.tech}`, "owner", { design: { ...moved, p: { ...moved.p, font: "Fauna One" } } });
    expect((await feed()).jobs[0].html).toMatch(/^<div class="cdp" style="font-family:'Fauna One', Georgia, 'Times New Roman', serif">/);
    // Switching it on and off, or changing its other details, leaves the posting as built.
    await ok("PATCH", `/jobs/${ID.tech}`, "owner", { status: "closed", payRange: "$18 an hour" });
    await ok("PATCH", `/jobs/${ID.tech}`, "owner", { status: "open" });
    expect((await feed()).jobs[0].html).toContain("font-size:20px;font-weight:400;color:#224488");
    expect((await call("PATCH", `/jobs/${ID.tech}`, "owner", { design: { v: 2, p: {}, rows: [] } })).status).toBe(400);
  });

  it("keep a posting's words clean, leave out what a page can't show, and show only the company's own pictures", async () => {
    const png = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==", "base64");
    const boundary = "----cdjobs";
    const payload = Buffer.concat([Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="truck.png"\r\nContent-Type: image/png\r\n\r\n`), png, Buffer.from(`\r\n--${boundary}--\r\n`)]);
    const up = await app.inject({ method: "POST", url: "/templates/images", payload, headers: { authorization: `Bearer ${T.owner}`, "content-type": `multipart/form-data; boundary=${boundary}` } });
    expect(up.statusCode).toBe(200);
    const pic = up.json() as { id: string; url: string };
    const block = (type: Parameters<typeof newBlock>[0], p: Record<string, string | number | boolean>): Block => ({ ...newBlock(type), p: { ...newBlock(type).p, ...(JOB_BLOCK_DEFAULTS[type] ?? {}), ...p } });
    const design: EmailDesign = { ...emptyJobDesign(), rows: [{ id: "r1", p: {}, columns: [{ id: "c1", span: 12, p: {}, blocks: [
      block("paragraph", { html: '<p onclick="steal()">Ride along with <b>a tech</b>.</p><script>alert(1)</script><p>See <a href="/contact/">how to reach us</a> or <a href="javascript:alert(1)">this</a>.</p>' }),
      block("image", { src: pic.url, alt: "A spray truck" }),
      block("image", { src: "https://elsewhere.example/truck.jpg", alt: "Someone else's" }),
      block("html", { html: "<marquee>Hello</marquee>" }),
      block("button", { text: "See our services", href: "/services/" }),
      block("button", { text: "Goes nowhere", href: "" }),
    ] }] }] };
    const saved = await ok("PATCH", `/jobs/${ID.tech}`, "owner", { design });
    expect(blocksOf(saved.design).map((b) => b.type)).toEqual(["paragraph", "image", "image", "button", "button"]);
    const html = (await feed()).jobs[0].html as string;
    expect(html).toContain("Ride along with <b>a tech</b>.");
    expect(html).not.toMatch(/onclick|<script|alert\(1\)|javascript:|marquee/);
    expect(html).toContain('<a style="color:#4e7e0c;text-decoration:underline" href="/contact/">how to reach us</a>');
    // The uploaded picture shows, with its size; the one from somewhere else doesn't.
    expect(html).toMatch(new RegExp(`<img src="[^"]*/public/email-image/${pic.id}" alt="A spray truck" width="1" height="1"`));
    expect(html).not.toContain("elsewhere.example");
    // A button in the website's green that goes to one of the site's own pages; one that goes nowhere is left off.
    expect(html).toContain('href="/services/"');
    expect(html).toMatch(/color:#111111;background:#99c93b[^>]*>See our services<\/a>/);
    expect(html).not.toContain("Goes nowhere");
    // The preview is handed the picture itself, to keep a copy in the site.
    const facts = await previewFacts();
    if (facts && (facts.info as any).company?.id === companyId) expect(facts.pictures!.some((p) => p.id === pic.id && p.data.equals(png))).toBe(true);
    await ok("PATCH", `/jobs/${ID.tech}`, "owner", { design: example() });
  });

  it("draw a posting being written for the editor's preview exactly as the website will show it, saving nothing", async () => {
    const before = (await feed()).jobs[0].html as string;
    const d = example();
    const blocks = blocksOf(d);
    blocks[1].p = { ...blocks[1].p, size: 20, color: "#224488" };
    const html: Block = { ...newBlock("html"), p: { ...newBlock("html").p, html: "<marquee>Hello</marquee>" } };
    const changed: EmailDesign = { ...d, rows: [{ ...d.rows[0], columns: [{ ...d.rows[0].columns[0], blocks: [...blocks, html] }] }] };
    const { body } = await ok("POST", "/jobs/preview", "owner", { design: changed });
    expect(body).toContain("font-size:20px;font-weight:400;color:#224488");
    expect(body).not.toContain("marquee");
    // Nothing is kept: the website still has the posting as it was saved.
    expect((await feed()).jobs[0].html).toBe(before);
    // Once saved, the website is handed the very same drawing.
    await ok("PATCH", `/jobs/${ID.tech}`, "owner", { design: changed });
    expect((await feed()).jobs[0].html).toBe(body);
    await ok("PATCH", `/jobs/${ID.tech}`, "owner", { design: example() });
    // Only for whoever can edit the templates; and only for a posting.
    expect((await call("POST", "/jobs/preview", "crew", { design: d })).status).toBe(403);
    expect((await call("POST", "/jobs/preview", null, { design: d })).status).toBe(401);
    expect((await call("POST", "/jobs/preview", "owner", { design: "a posting" })).status).toBe(400);
  });

  it("open a template written before the builder as a design made from its parts, looking as it did", async () => {
    const start = JOB_STARTERS[0];
    const old = await ok("POST", "/jobs", "owner", { title: "Office Assistant", description: "Answer the phones.\n\nKeep the schedule.", sections: [start.sections[1]], closing: "Join us!", status: "open" });
    expect(old.design).toBeNull();
    const mine = (await ok("GET", "/jobs", "owner")).find((j: any) => j.id === old.id);
    expect(blocksOf(mine.design).map((b) => b.type)).toEqual(["paragraph", "paragraph", "paragraph", "title", "list", "paragraph"]);
    const job = (await feed()).jobs.find((j: any) => j.id === old.id);
    const order = ["Company: Green Blade Lawn", "Answer the phones.", "Keep the schedule.", ">Qualifications</h4>", "<li>Valid driver's license", "Join us!"].map((x) => job.html.indexOf(x));
    expect(order.every((at, i) => at >= 0 && (!i || at > order[i - 1])), JSON.stringify(order)).toBe(true);
    // Saved from the builder, the design is what's kept from then on.
    await ok("PATCH", `/jobs/${old.id}`, "owner", { design: { ...mine.design, rows: [{ ...mine.design.rows[0], columns: [{ ...mine.design.rows[0].columns[0], blocks: blocksOf(mine.design).slice(0, 2) }] }] } });
    const after = (await feed()).jobs.find((j: any) => j.id === old.id);
    expect(after.html).toContain("Answer the phones.");
    expect(after.html).not.toContain("Qualifications");
    expect((await db.select().from(jobs).where(eq(jobs.id, old.id)))[0].body).toBe(after.html);
    await ok("DELETE", `/jobs/${old.id}`, "owner");
  });

  it("carry their own questions and wording once the office writes them", async () => {
    const application = {
      signature: false, signatureLabel: "Signature",
      sections: [{ id: "s1", name: "Spraying", fields: [
        { id: "lic", type: "yesno", label: "Do you hold an Oklahoma applicator license?", options: [], required: true },
        { id: "yrs", type: "number", label: "Years of spraying", options: [] },
        { id: "pic", type: "photo", label: "A photo", options: [] },
      ] }],
    };
    const t = await ok("PATCH", `/jobs/${ID.tech}`, "owner", { application, statement: "Everything above is true. {{COMPANY}} may call my references." });
    expect(t.application.sections[0].fields).toHaveLength(3);
    const job = (await feed()).jobs[0];
    expect(job.application.sections[0].fields.map((f: any) => f.id)).toEqual(["lic", "yrs"]);
    expect(job.application.signatureRequired).toBe(true);
    expect(job.statement).toBe("Everything above is true. Green Blade Lawn may call my references.");
    // An empty statement goes back to the standard one.
    expect((await ok("PATCH", `/jobs/${ID.tech}`, "owner", { statement: "" })).statement).toBeNull();
    expect((await call("PATCH", `/jobs/${ID.tech}`, "owner", { application: { sections: [{ id: "s1", name: "<b>Bad</b>", fields: [] }] } })).status).toBe(400);
  });

  it("keep the line for the next opening's name, and take its button off the site when it's switched off", async () => {
    const g = await ok("PATCH", `/jobs/${ID.general}`, "owner", { title: "Something else", design: example() });
    expect(g).toMatchObject({ title: "Next available position", design: null, body: null });
    await ok("PATCH", `/jobs/${ID.general}`, "owner", { status: "closed" });
    expect((await feed()).general).toBeNull();
    expect((await apply(ID.general)).status).toBe(404);
    await ok("PATCH", `/jobs/${ID.general}`, "owner", { status: "open" });
    expect((await feed()).general).toMatchObject({ id: ID.general });
    expect((await call("DELETE", `/jobs/${ID.general}`, "owner")).status).toBe(409);
  });
});

describe("a signed application", () => {
  it("is refused until every required question is answered and it is signed", async () => {
    expect((await apply(ID.general, { application: undefined })).body.code).toBe("application_required");
    const unsigned = await apply(ID.general, { application: { answers: ANSWERS } });
    expect(unsigned.status).toBe(400);
    expect(unsigned.body).toMatchObject({ code: "application_incomplete", error: "Still needed: Applicant signature" });
    const short = await apply(ID.general, { application: { answers: { ...ANSWERS, references: " " }, signature: SIGNED } });
    expect(short.body.error).toContain("Two people who are not related to you");
    expect((await apply(ID.general, { application: { answers: ANSWERS, signature: { w: 300, h: 100, d: "M0 0 <script>" } } })).status).toBe(400);
    expect(await ok("GET", `/applicants?jobId=${ID.general}`, "owner")).toEqual([]);
  });

  it("is kept on the applicant with the statement signed, and filed as a PDF", async () => {
    expect((await apply(ID.general, { notes: "I can start in March.", application: { answers: { ...ANSWERS, start: "2027-03-01", made_up: "x" }, signature: SIGNED } })).body).toEqual({ ok: true });
    const [a] = await ok("GET", `/applicants?jobId=${ID.general}`, "owner");
    ID.jo = a.id;
    expect(a).toMatchObject({ firstName: "Jo", stage: "applied", source: "website", hasApplication: true, notes: "I can start in March." });
    expect(a.signedAt).toBeTruthy();
    // The list doesn't carry the answers; they are in the PDF.
    expect(a).not.toHaveProperty("application");
    expect(a).not.toHaveProperty("pdfKey");

    const [row] = await db.select().from(applicants).where(eq(applicants.id, a.id));
    expect(row.application!.answers).toMatchObject({ street: "12 Oak St", start: "2027-03-01" });
    expect(row.application!.answers).not.toHaveProperty("made_up");
    expect(row.application!.signature).toEqual(SIGNED);
    expect(row.application!.statement).toContain("I authorize Green Blade Lawn");
    expect(row.pdfKey).toBe(`${companyId}/applications/${a.id}.pdf`);
    expect(row.pdfBytes).toBeGreaterThan(1000);
    expect((await storage.get(row.pdfKey!)).subarray(0, 5).toString()).toBe("%PDF-");

    const pdf = await call("GET", `/applicants/${a.id}/application.pdf`, "owner");
    expect(pdf.status).toBe(200);
    expect(pdf.headers["content-type"]).toBe("application/pdf");
    expect(pdf.headers["content-disposition"]).toBe('inline; filename="Application-Jo-Applicant.pdf"');
    const doc = await PDFDocument.load(pdf.raw);
    expect(doc.getTitle()).toBe("Employment Application");
    expect(doc.getPageCount()).toBeGreaterThanOrEqual(1);
    expect((await call("GET", `/applicants/${a.id}/application.pdf`, "crew")).status).toBe(403);

    await flushNotifications();
    const items = (await ok("GET", "/notifications", "owner")).items as any[];
    expect(items.some((i) => i.title === "New application: next available position" && i.body.includes("signed application from the website"))).toBe(true);
    expect((await ok("GET", "/jobs", "owner"))[0]).toMatchObject({ general: true, applicants: 1, fresh: 1 });
  });

  it("stays as it was signed when the template's questions change afterwards", async () => {
    await ok("PATCH", `/jobs/${ID.general}`, "owner", { application: { sections: [{ id: "n1", name: "New", fields: [{ id: "q", type: "text", label: "A new question", options: [] }] }] } });
    const [row] = await db.select().from(applicants).where(eq(applicants.id, ID.jo));
    expect(row.application!.def.sections[0].name).toBe("About You");
    // Even if the filed PDF can't be read, the application is drawn again from what was kept.
    await db.update(applicants).set({ pdfKey: `${companyId}/applications/gone.pdf` }).where(eq(applicants.id, ID.jo));
    const pdf = await call("GET", `/applicants/${ID.jo}/application.pdf`, "owner");
    expect(pdf.raw.subarray(0, 5).toString()).toBe("%PDF-");
    await db.update(applicants).set({ pdfKey: row.pdfKey }).where(eq(applicants.id, ID.jo));
    await ok("PATCH", `/jobs/${ID.general}`, "owner", { application: null });
  });

  it("can be printed blank, to fill in by hand", async () => {
    const pdf = await call("GET", `/jobs/${ID.tech}/application.pdf`, "owner");
    expect(pdf.status).toBe(200);
    expect(pdf.headers["content-disposition"]).toBe('inline; filename="Application-Lawn-Care-Technician-Weed-Control-Fertilization.pdf"');
    expect((await PDFDocument.load(pdf.raw)).getPageCount()).toBeGreaterThanOrEqual(1);
    expect((await call("GET", `/jobs/${ID.tech}/application.pdf`, null)).status).toBe(401);
  });

  it("moves with the applicant to a template once there is an opening", async () => {
    const moved = await ok("PATCH", `/applicants/${ID.jo}/job`, "owner", { jobId: ID.tech });
    expect(moved).toMatchObject({ jobId: ID.tech, hasApplication: true });
    expect(await ok("GET", `/applicants?jobId=${ID.general}`, "owner")).toEqual([]);
    expect((await call("PATCH", `/applicants/${ID.jo}/job`, "owner", { jobId: companyId })).status).toBe(404);
    // A template with applicants is switched off, not deleted; one made by mistake can go.
    const gone = await call("DELETE", `/jobs/${ID.tech}`, "owner");
    expect(gone.status).toBe(409);
    expect(gone.body.error).toContain("1 applicant");
    const spare = await ok("POST", "/jobs", "owner", { title: "Made by mistake", status: "closed" });
    await ok("DELETE", `/jobs/${spare.id}`, "owner");
    expect((await ok("GET", "/jobs", "owner")).map((j: any) => j.title)).toEqual(["Next available position", "Lawn Care Technician – Weed Control & Fertilization"]);
  });

  it("is not there for someone the office added by hand", async () => {
    const a = await ok("POST", `/jobs/${ID.tech}/applicants`, "owner", { firstName: "Walk", lastName: "In", email: "walkin@example.com" });
    expect(a).toMatchObject({ hasApplication: false, source: "office" });
    expect((await call("GET", `/applicants/${a.id}/application.pdf`, "owner")).status).toBe(404);
  });
});
