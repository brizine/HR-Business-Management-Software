import { z } from "./zodCompat";
import {
  COLUMN_DEFAULTS, DESIGN_DEFAULTS, PAGE_HIDDEN_BLOCKS, blocksOnBothScreens, emailDesignSchema, newBlock, newRow, pageHref,
  type Block, type BlockType, type EmailDesign, type Props,
} from "./emailDesign";
import { applicantSchema, jobSchema } from "./schemas";
import { tipPictureId, tipText } from "./websiteTips";
import {
  FORM_FIELD_TYPES, cleanFormAnswers, cleanFormDef, cleanFormSignatures, formAnswersSchema, formDefSchema, isSigned, missingRequired,
  type FormAnswers, type FormDef, type FormFieldType, type FormSignature, type FormSignatures,
} from "./visitForms";

/**
 * Team → People → Hiring. A job template is a job the company hires for from time to time: its
 * posting (the title, a few opening words, then sections under their own headings such as Job
 * Responsibilities, Qualifications and What We Offer, and a closing line) and the employment
 * application that goes with it. Switched
 * on, it is listed on the website's Employment page with an Apply Now button; switched off, it
 * waits (with its applicants) for the next opening. One template of its own kind, the "next
 * available position" line, is what the website's My Next Career button opens when someone wants
 * to be in line while nothing is open.
 *
 * An application is filled in and signed on the screen. Crewdesk keeps the answers and the
 * signature as they were given, and a PDF of the whole application.
 */

/** The kinds of question an application can ask: a visit form's, without photos. */
export const APPLICATION_FIELD_TYPES: FormFieldType[] = FORM_FIELD_TYPES.filter((t) => t !== "photo");

/** Bullets in one section of a posting. */
export const JOB_LINES_MAX = 40;
export const JOB_SECTIONS_MAX = 12;
export const JOB_HEADING_MAX = 120;
export const JOB_CLOSING_MAX = 500;
export const JOB_TEXT_MAX = 6000;
export const STATEMENT_MAX = 4000;

/** The title the "next available position" line goes by in Crewdesk and on the PDF. */
export const GENERAL_JOB_TITLE = "Next available position";
/** What the website's button for it says. */
export const GENERAL_JOB_BUTTON = "My Next Career";

/** A section's words as the bullets they're shown as: one to a line, bullets typed or pasted by hand taken off. */
export const listLines = (text: string | null | undefined): string[] =>
  String(text ?? "").split("\n").map((l) => l.replace(/^\s*(?:[-*•·]|\d+[.)])\s*/, "").trim()).filter(Boolean).slice(0, JOB_LINES_MAX);
/** Words as the paragraphs they're shown as: a blank line starts a new one. */
export const jobParagraphs = (text: string | null | undefined): string[] =>
  String(text ?? "").split(/\n\s*\n/).map((t) => t.replace(/\s*\n\s*/g, " ").trim()).filter(Boolean);

/**
 * One part of a posting under its own heading: bullets (one to a line) or a paragraph or two.
 * "Job Responsibilities", "Qualifications", "What We Offer", "The Ideal Candidate".
 */
export interface JobSection { id: string; heading: string; list: boolean; text: string }
/** A section as it's shown: its heading, and its bullets or its paragraphs. */
export interface JobSectionShown { heading: string; list: boolean; items: string[] }
/** A posting's sections as they're shown; a section left empty is left out. */
export const shownSections = (sections: JobSection[] | null | undefined): JobSectionShown[] =>
  (sections ?? []).map((s) => ({ heading: s.heading.trim(), list: !!s.list, items: s.list ? listLines(s.text) : jobParagraphs(s.text) })).filter((s) => s.items.length);
/** The sections a new template starts with, in the order a posting usually runs. */
export const newJobSections = (): JobSection[] => [
  { id: "duties", heading: "Job Responsibilities", list: true, text: "" },
  { id: "quals", heading: "Qualifications", list: true, text: "" },
  { id: "offer", heading: "What We Offer", list: true, text: "" },
  { id: "ideal", heading: "The Ideal Candidate", list: false, text: "" },
];

/**
 * What the applicant agrees to by signing, until the office writes its own. {{COMPANY}} is the
 * company's name. A starting point: worth a look by whoever advises the company on hiring.
 */
export const APPLICATION_STATEMENT =
  "I certify that my answers on this application are true and complete to the best of my knowledge. I understand that false or misleading information on this application or in an interview may result in my not being hired, or in dismissal if I am hired. " +
  "I authorize {{COMPANY}} to contact the employers and references I have listed. I understand that this application is not a contract or an offer of employment.";
/** The statement as the applicant reads it. */
export const applicationStatement = (statement: string | null | undefined, company: string) =>
  (statement?.trim() || APPLICATION_STATEMENT).replace(/\{\{\s*COMPANY\s*\}\}/gi, company || "the company");

const yesNo = () => [{ id: "yes", label: "Yes" }, { id: "no", label: "No" }];
/**
 * The employment application a new template starts with. It asks what a small company needs to
 * choose who to interview, and leaves out what an application shouldn't ask before an offer
 * (age or date of birth, Social Security number, marital status, health).
 */
export const standardApplication = (): FormDef => ({
  sections: [
    { id: "you", name: "About You", fields: [
      { id: "street", type: "text", label: "Street address", options: [], required: true },
      { id: "city", type: "text", label: "City, state and ZIP", options: [], required: true },
      { id: "adult", type: "yesno", label: "Are you 18 years of age or older?", options: yesNo(), required: true },
      { id: "eligible", type: "yesno", label: "Are you legally eligible to work in the United States?", options: yesNo(), required: true },
      { id: "start", type: "date", label: "Date you can start", options: [] },
      { id: "kind", type: "dropdown", label: "Type of work wanted", options: [{ id: "full", label: "Full time" }, { id: "part", label: "Part time" }, { id: "seasonal", label: "Seasonal" }] },
      { id: "heard", type: "text", label: "How did you hear about us?", options: [] },
    ] },
    { id: "driving", name: "Driving", fields: [
      { id: "license", type: "yesno", label: "Do you have a valid driver's license?", options: yesNo(), required: true },
      { id: "licstate", type: "text", label: "State that issued it", options: [] },
      { id: "record", type: "textarea", label: "Moving violations or accidents in the last three years (if none, write None)", options: [] },
    ] },
    { id: "work", name: "Work History (most recent first)", fields: [
      { id: "emp1", type: "text", label: "Most recent employer, city and phone", options: [], required: true },
      { id: "emp1job", type: "text", label: "Your job there, and the dates you worked", options: [] },
      { id: "emp1why", type: "text", label: "Reason for leaving", options: [] },
      { id: "emp1ok", type: "yesno", label: "May we contact this employer?", options: yesNo() },
      { id: "emp2", type: "text", label: "Employer before that, city and phone", options: [] },
      { id: "emp2job", type: "text", label: "Your job there, and the dates you worked", options: [] },
      { id: "emp2why", type: "text", label: "Reason for leaving", options: [] },
      { id: "emp2ok", type: "yesno", label: "May we contact this employer?", options: yesNo() },
      { id: "skills", type: "textarea", label: "Other experience, skills, licenses or certifications", options: [] },
    ] },
    { id: "school", name: "Education", fields: [
      { id: "schools", type: "textarea", label: "Schools attended, and the highest level you completed", options: [] },
    ] },
    { id: "refs", name: "References", fields: [
      { id: "references", type: "textarea", label: "Two people who are not related to you: name, phone and how they know you", options: [], required: true },
    ] },
  ],
  signature: true, signatureLabel: "Applicant signature", signatureRequired: true,
});

/**
 * A template's application as an applicant is asked it: the office's questions (the standard ones
 * until it writes its own), without photo questions or the flags a visit form's choices can carry,
 * and always ending with a signature that has to be given.
 */
export function applicationDef(def: FormDef | null | undefined): FormDef {
  const base = cleanFormDef(def ?? standardApplication());
  return {
    sections: base.sections.map((s) => ({
      id: s.id, name: s.name,
      fields: s.fields.filter((f) => f.type !== "photo").map((f) => ({ id: f.id, type: f.type, label: f.label, options: f.options.map((o) => ({ id: o.id, label: o.label })), ...(f.required ? { required: true } : {}) })),
    })).filter((s) => s.name || s.fields.length),
    signature: true, signatureLabel: "Applicant signature", signatureRequired: true,
  };
}

/* ───────────── A posting in the builder ───────────── */

/**
 * The posting is built in the same builder as the email templates and the lawn tips, so anything about it can be
 * changed: the words, their order, the typeface, sizes, colours and spacing, pictures, rows of columns. What its
 * blocks start as is the look the company's Employment page has always had: the website's own typeface at the
 * size and grey of its words, bold lines for headings, the green of its buttons.
 */
export const JOB_FONT = "Open Sans";
/** How wide the posting is drawn in the builder: about the width the Employment page's card gives it. */
export const JOB_DESIGN_WIDTH = 560;
const JOB_TEXT: Props = { font: "", size: 15, weight: "400", lineHeight: 1.8, color: "#666666", linkColor: "#4e7e0c", paraSpacing: 19, padTop: 0, padBottom: 19, padLeft: 0, padRight: 0 };
export const JOB_BLOCK_DEFAULTS: Partial<Record<BlockType, Props>> = {
  title: { font: "", level: "h3", size: 15, weight: "700", color: "#555555", linkColor: "#4e7e0c", lineHeight: 1.8, padTop: 10, padBottom: 12, padLeft: 0, padRight: 0 },
  paragraph: JOB_TEXT, text: JOB_TEXT, list: JOB_TEXT,
  image: { autoWidth: false, width: 100, align: "center", padTop: 6, padBottom: 19, padLeft: 0, padRight: 0 },
  button: { font: "", size: 16, weight: "700", bg: "#99c93b", color: "#111111", radius: 5, lineHeight: 1.2, cPadTop: 14, cPadBottom: 14, cPadLeft: 24, cPadRight: 24, align: "center", padTop: 0, padBottom: 19, padLeft: 0, padRight: 0 },
  table: { font: "", size: 15, color: "#666666", lineHeight: 1.5, padLeft: 0, padRight: 0 },
  divider: { color: "#d5d5d5", padLeft: 0, padRight: 0 },
  spacer: { height: 24 },
  video: { padTop: 8, padBottom: 8 },
};
/** The blocks a posting doesn't offer: raw HTML and the email-only ones. */
export const JOB_HIDDEN_BLOCKS = PAGE_HIDDEN_BLOCKS;
export const emptyJobDesign = (): EmailDesign => ({ v: 1, p: { ...DESIGN_DEFAULTS, width: JOB_DESIGN_WIDTH, bg: "#ffffff", font: JOB_FONT, linkColor: "#4e7e0c", showTitle: true }, rows: [] });
/** Whether the website prints the job's title in bold above the posting (it does unless that's switched off). */
export const jobShowsTitle = (d: EmailDesign | null | undefined) => d?.p.showTitle !== false;
/** A posting's design at the builder's width and in the website's typeface unless it was given another. */
export const asJobDesign = (d: EmailDesign): EmailDesign => ({ ...d, p: { ...d.p, width: JOB_DESIGN_WIDTH, font: typeof d.p.font === "string" && d.p.font ? d.p.font : JOB_FONT, showTitle: d.p.showTitle !== false } });

const jobBlock = (type: BlockType, patch: Props = {}): Block => { const b = newBlock(type); return { ...b, p: { ...b.p, ...(JOB_BLOCK_DEFAULTS[type] ?? {}), ...patch } }; };
const escaped = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
/**
 * A posting written as plain parts (the company line, opening words, sections under their headings, a closing
 * line) as a design: one block for each line or list, in the website's look. It's how the ready-made example
 * and a template from before the builder open in it.
 */
export function jobDesignFromPosting(j: { company?: string | null; location?: string | null; payRange?: string | null; description?: string | null; sections?: JobSection[] | null; closing?: string | null }): EmailDesign {
  const blocks: Block[] = [];
  const facts = [j.company ? `Company: ${j.company}` : "", j.location ? `Location: ${j.location}` : "", j.payRange ? `Pay: ${j.payRange}` : ""].filter(Boolean);
  if (facts.length) blocks.push(jobBlock("paragraph", { html: `<p>${facts.map(escaped).join("<br>")}</p>` }));
  for (const t of jobParagraphs(j.description)) blocks.push(jobBlock("paragraph", { html: `<p>${escaped(t)}</p>` }));
  for (const s of shownSections(j.sections)) {
    if (s.heading) blocks.push(jobBlock("title", { html: escaped(s.heading) }));
    if (s.list) blocks.push(jobBlock("list", { listType: "ul", html: `<ul>${s.items.map((t) => `<li>${escaped(t)}</li>`).join("")}</ul>` }));
    else for (const t of s.items) blocks.push(jobBlock("paragraph", { html: `<p>${escaped(t)}</p>` }));
  }
  if (j.closing?.trim()) blocks.push(jobBlock("paragraph", { html: `<p>${escaped(j.closing.trim())}</p>` }));
  if (!blocks.length) return emptyJobDesign();
  const row = newRow([12], blocks);
  row.columns[0].p = { ...COLUMN_DEFAULTS, padTop: 0, padBottom: 0 };
  return { ...emptyJobDesign(), rows: [row] };
}
/** The lines a new posting starts with, to type over. */
export const JOB_PLACEHOLDERS = ["Write a few sentences about the job here.", "First responsibility", "Second responsibility", "First qualification", "Second qualification", "What you offer", "Describe who you are looking for."];
/** What a new template's posting starts as: the usual headings in the website's look, with a line or two to type over. */
export const newJobDesign = (company: string): EmailDesign => jobDesignFromPosting({
  company, description: JOB_PLACEHOLDERS[0],
  sections: [
    { id: "duties", heading: "Job Responsibilities", list: true, text: `${JOB_PLACEHOLDERS[1]}\n${JOB_PLACEHOLDERS[2]}` },
    { id: "quals", heading: "Qualifications", list: true, text: `${JOB_PLACEHOLDERS[3]}\n${JOB_PLACEHOLDERS[4]}` },
    { id: "offer", heading: "What We Offer", list: true, text: JOB_PLACEHOLDERS[5] },
    { id: "ideal", heading: "The Ideal Candidate", list: false, text: JOB_PLACEHOLDERS[6] },
  ],
});
const blocksOf = (d: EmailDesign) => d.rows.flatMap((r) => r.columns.flatMap((c) => c.blocks));
/** The posting's words for Google: plain paragraphs, headings in bold and lists, with nothing of how it looks. */
export function jobSearchHtml(d: EmailDesign): string {
  const keep = (html: string) => html.replace(/<(\/?)(p|ul|ol|li|br|strong|em)\b[^>]*>/gi, "<$1$2>").replace(/<(?!\/?(?:p|ul|ol|li|br|strong|em)>)[^>]*>/gi, "");
  return blocksOf(d).map((b) => {
    const html = typeof b.p.html === "string" ? b.p.html : "";
    if (b.type === "title") { const t = tipText(html); return t ? `<p><strong>${escaped(t)}</strong></p>` : ""; }
    return b.type === "paragraph" || b.type === "text" || b.type === "list" ? keep(html) : "";
  }).join("");
}
/** The first words of a drawn posting, for the line Google shows under a link. */
export const jobSummary = (html: string) => tipText(html).slice(0, 300);
/** Things worth a second look before a posting goes on the website. None of them stops a save. */
export function jobWarnings(d: EmailDesign): string[] {
  const out: string[] = [];
  // Phone-only settings (the Mobile view's) are checked too.
  const blocks = blocksOnBothScreens(d);
  const said = tipText(blocks.map((b) => (typeof b.p.html === "string" ? b.p.html : "")).join(" "));
  const left = JOB_PLACEHOLDERS.filter((p) => said.includes(p));
  if (left.length) out.push(`It still has ${left.length === 1 ? "a line" : "lines"} to type over: "${left[0]}"${left.length > 1 ? ` and ${left.length - 1} more` : ""}.`);
  const pictures = blocks.filter((b) => b.type === "image" && String(b.p.src ?? "").trim());
  if (pictures.some((b) => !tipPictureId(String(b.p.src)))) out.push("A picture is at another website's address, so it's left off your site. Upload the picture itself with Add image instead.");
  if (pictures.some((b) => tipPictureId(String(b.p.src)) && !String(b.p.alt ?? "").trim())) out.push("A picture has no Alternate text. A few words saying what it shows help people who can't see it, and Google.");
  if (blocks.some((b) => b.type === "button" && !pageHref(b.p.href))) out.push("A button has no link, so it's left off the site. (Apply Now! is added under the posting for you.)");
  if (blocks.some((b) => JOB_HIDDEN_BLOCKS.includes(b.type as BlockType))) out.push("HTML, Social, Icons and Menu blocks are for emails: the website leaves them out.");
  return out;
}

const sectionSchema = z.object({
  id: z.string().regex(/^[A-Za-z0-9_-]{1,40}$/),
  heading: z.string().trim().max(JOB_HEADING_MAX).default(""),
  list: z.boolean().default(true),
  text: z.string().max(JOB_TEXT_MAX).default(""),
});
/**
 * A job template as the office saves it. `design` is its posting; `application` and `statement` left
 * empty mean the standard ones.
 */
export const jobTemplateSchema = jobSchema.extend({
  description: z.string().max(JOB_TEXT_MAX).default(""),
  /** The posting as built in the builder: what the website shows is drawn from it. */
  design: emailDesignSchema.nullable().optional(),
  /** The posting as plain parts, as templates were written before the builder; a design takes their place. */
  sections: z.array(sectionSchema).max(JOB_SECTIONS_MAX).default([]),
  closing: z.string().trim().max(JOB_CLOSING_MAX).default(""),
  application: formDefSchema.nullable().optional(),
  statement: z.preprocess((v) => (typeof v === "string" && !v.trim() ? null : v), z.string().trim().max(STATEMENT_MAX).nullable()).optional(),
});
export type JobTemplateInput = z.infer<typeof jobTemplateSchema>;

/** An application as it's sent: who is applying, and the answers and signature. */
export const applicationSchema = applicantSchema.extend({
  notes: z.string().max(4000).optional(),
  application: formAnswersSchema.optional(),
});
export type ApplicationInput = z.infer<typeof applicationSchema>;

/** A signed application as Crewdesk keeps it: the questions as they were asked, and what was answered. */
export interface ApplicationRecord {
  def: FormDef; answers: FormAnswers; signature: FormSignature | null; signatures: FormSignatures;
  /** The statement that was signed, word for word. */
  statement: string;
}

/**
 * What was sent, checked against the template's application: answers to other questions dropped,
 * and the required questions (the signature among them) still missing, by label.
 */
export function checkApplication(def: FormDef, sent: { answers?: FormAnswers; signature?: FormSignature | null; signatures?: Record<string, FormSignature | null | undefined> } | null | undefined) {
  const answers = cleanFormAnswers(def, sent?.answers ?? {});
  const signatures = cleanFormSignatures(def, sent?.signatures ?? {});
  const signature = isSigned(sent?.signature) ? sent!.signature! : null;
  return { answers, signature, signatures, missing: missingRequired(def, answers, signature, signatures) };
}

/** Ready-made templates to start from. Each starts switched off, to be read through first. */
export const JOB_STARTERS: { key: string; title: string; description: string; sections: JobSection[]; closing: string }[] = [
  {
    key: "lawn-tech", title: "Lawn Care Technician – Weed Control & Fertilization",
    description: [
      "Are you hardworking, dependable, and enjoy working outdoors? Pro Spray is looking for a motivated Lawn Care Technician to join our growing team!",
      "As a Lawn Care Technician, you will be responsible for providing professional lawn care services to residential and commercial customers. Your primary responsibilities will include applying fertilizer, controlling weeds, and helping customers maintain healthy, beautiful lawns.",
    ].join("\n\n"),
    sections: [
      { id: "duties", heading: "Job Responsibilities", list: true, text: [
        "Apply fertilizer, weed control, and other lawn treatment products according to company procedures.",
        "Identify and treat common lawn weeds and turf issues.",
        "Operate and maintain lawn care spray equipment and application vehicles.",
        "Follow proper chemical handling, mixing, and application procedures.",
        "Provide excellent customer service and represent Pro Spray professionally.",
        "Maintain accurate service records and communicate completed services.",
        "Keep equipment, vehicles, and work areas clean and organized.",
        "Work efficiently while maintaining high-quality standards.",
      ].join("\n") },
      { id: "quals", heading: "Qualifications", list: true, text: [
        "Valid driver's license with a good driving record.",
        "Dependable, punctual, and self-motivated.",
        "Strong work ethic and attention to detail.",
        "Ability to work outdoors in various weather conditions.",
        "Ability to lift 50 pounds and perform physical work throughout the day.",
        "Previous lawn care, landscaping, or chemical application experience is a plus, but not required.",
        "Ability to obtain required state pesticide applicator licensing.",
      ].join("\n") },
      { id: "offer", heading: "What We Offer", list: true, text: [
        "Competitive pay based on experience.",
        "Opportunities for advancement.",
        "On-the-job training and continued education.",
        "A positive team environment.",
        "Opportunity to build a long-term career with a growing company.",
      ].join("\n") },
      { id: "ideal", heading: "The Ideal Candidate", list: false, text:
        "We are looking for someone who takes pride in their work, enjoys being outside, and understands that customer satisfaction starts with doing the job right. We want team members who show up ready to work, take ownership of their route, and treat every customer's lawn like it is their own." },
    ],
    closing: "Join the Pro Spray team and help us make lawns look their best!",
  },
];
