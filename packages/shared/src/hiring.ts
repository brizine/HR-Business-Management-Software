import { z } from "zod";
import { applicantSchema, jobSchema } from "./schemas";
import {
  FORM_FIELD_TYPES, cleanFormAnswers, cleanFormDef, cleanFormSignatures, formAnswersSchema, formDefSchema, isSigned, missingRequired,
  type FormAnswers, type FormDef, type FormFieldType, type FormSignature, type FormSignatures,
} from "./visitForms";

/**
 * Team → People → Hiring. A job template is a job the company hires for from time to time: its
 * title, what it asks of the person, and the employment application that goes with it. Switched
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

export const JOB_REQUIREMENTS_MAX = 30;
export const JOB_TEXT_MAX = 6000;
export const STATEMENT_MAX = 4000;

/** The title the "next available position" line goes by in Crewdesk and on the PDF. */
export const GENERAL_JOB_TITLE = "Next available position";
/** What the website's button for it says. */
export const GENERAL_JOB_BUTTON = "My Next Career";

/** A template's requirements as the list it's shown as: one to a line, bullets typed by hand taken off. */
export const requirementLines = (text: string | null | undefined): string[] =>
  String(text ?? "").split("\n").map((l) => l.replace(/^\s*(?:[-*•·]|\d+[.)])\s*/, "").trim()).filter(Boolean).slice(0, JOB_REQUIREMENTS_MAX);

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

/** A job template as the office saves it. `application` and `statement` left empty mean the standard ones. */
export const jobTemplateSchema = jobSchema.extend({
  description: z.string().max(JOB_TEXT_MAX).default(""),
  requirements: z.string().max(JOB_TEXT_MAX).default(""),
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
export const JOB_STARTERS: { key: string; title: string; description: string; requirements: string }[] = [
  {
    key: "lawn-tech", title: "Lawn Care Spray Technician", description: "",
    requirements: [
      "Good driving record",
      "Drug & alcohol free",
      "Ability to work independently as well as on a team",
      "Ability to work outside in hot and cold conditions",
      "Ability to work a flexible schedule due to weather conditions (some weekends required)",
      "Ability to communicate and provide a solution to customer concerns",
      "Must be able to pass the Oklahoma State Licensing exam for service technician within 90 days of employment",
    ].join("\n"),
  },
];
