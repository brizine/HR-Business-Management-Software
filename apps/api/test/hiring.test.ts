/**
 * Job templates under Hiring, and the employment application: a template is switched on to be listed on the
 * website (its posting: opening words, sections under their headings and a closing line; and its application),
 * the "next available position" line is what the site's
 * My Next Career button opens, and an application is checked, kept with its signature, and filed as a PDF.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { FastifyInstance } from "fastify";
import { eq } from "drizzle-orm";
import { PDFDocument } from "pdf-lib";
import { APPLICATION_STATEMENT, JOB_STARTERS, applicationDef, applicationStatement, checkApplication, jobParagraphs, listLines, newJobSections, shownSections, standardApplication } from "@crewdesk/shared";
import { buildApp } from "../src/app";
import { db, pool } from "../src/db";
import { applicants } from "../src/db/schema";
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

  it("are listed on the website only while switched on, with what they ask", async () => {
    const start = JOB_STARTERS[0];
    const t = await ok("POST", "/jobs", "owner", { title: start.title, description: start.description, sections: start.sections, closing: start.closing, status: "closed", location: "Norman, OK" });
    ID.tech = t.id;
    expect(t).toMatchObject({ status: "closed", general: false, application: null, statement: null });
    expect((await feed()).jobs).toEqual([]);
    expect((await apply(ID.tech)).status).toBe(404);

    await ok("PATCH", `/jobs/${ID.tech}`, "owner", { status: "open" });
    const site = await feed();
    expect(site.jobs).toHaveLength(1);
    expect(site.company).toBe("Green Blade Lawn");
    expect(site.jobs[0]).toMatchObject({ id: ID.tech, title: "Lawn Care Technician – Weed Control & Fertilization", location: "Norman, OK", closing: "Join the Pro Spray team and help us make lawns look their best!" });
    // The posting as it's shown: two opening paragraphs, then each section under its heading.
    expect(site.jobs[0].intro).toHaveLength(2);
    expect(site.jobs[0].intro[0]).toMatch(/^Are you hardworking, dependable, and enjoy working outdoors\?/);
    expect(site.jobs[0].sections.map((s: any) => s.heading)).toEqual(["Job Responsibilities", "Qualifications", "What We Offer", "The Ideal Candidate"]);
    expect(site.jobs[0].sections[1]).toMatchObject({ list: true });
    expect(site.jobs[0].sections[1].items[0]).toBe("Valid driver's license with a good driving record.");
    expect(site.jobs[0].sections[3]).toMatchObject({ list: false, items: [expect.stringMatching(/^We are looking for someone who takes pride/)] });
    // Switching it on and off again keeps everything else as it was.
    expect((await ok("GET", "/jobs", "owner")).find((j: any) => j.id === ID.tech).sections).toEqual(start.sections);
    // Sections are the office's to reorder, reword and remove.
    const fewer = await ok("PATCH", `/jobs/${ID.tech}`, "owner", { sections: [start.sections[1], { id: "new1", heading: "Schedule", list: false, text: "Monday to Friday." }], closing: "" });
    expect(fewer.sections.map((s: any) => s.heading)).toEqual(["Qualifications", "Schedule"]);
    expect((await feed()).jobs[0]).toMatchObject({ closing: "", sections: [{ heading: "Qualifications" }, { heading: "Schedule", list: false, items: ["Monday to Friday."] }] });
    expect((await call("PATCH", `/jobs/${ID.tech}`, "owner", { sections: [{ id: "bad id!", heading: "x", list: true, text: "" }] })).status).toBe(400);
    await ok("PATCH", `/jobs/${ID.tech}`, "owner", { sections: start.sections, closing: start.closing });
    // The preview Crewdesk builds is handed the same.
    const facts = await previewFacts();
    if (facts && (facts.info as any).company?.id === companyId) expect((facts.jobs as any[]).some((j) => j.id === ID.tech)).toBe(true);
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
    const g = await ok("PATCH", `/jobs/${ID.general}`, "owner", { title: "Something else", sections: [{ id: "x", heading: "x", list: true, text: "x" }] });
    expect(g).toMatchObject({ title: "Next available position", sections: [] });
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
