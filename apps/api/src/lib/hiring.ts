/**
 * Team → People → Hiring: job templates, the "next available position" line, and the employment
 * applications people fill in and sign (kept on the applicant, and as a PDF).
 */
import { and, desc, eq, sql } from "drizzle-orm";
import {
  GENERAL_JOB_TITLE, JOB_HIDDEN_BLOCKS, applicationDef, applicationStatement, asJobDesign, checkApplication, formatPhone, jobDesignFromPosting, jobSearchHtml, jobShowsTitle,
  jobSummary, renderPageDesign, tipPictureId,
  type ApplicationInput, type ApplicationRecord, type BlockType, type EmailDesign, type FormDef,
} from "@crewdesk/shared";
import { db } from "../db";
import { applicants, companies, jobs } from "../db/schema";
import { HttpError } from "./errors";
import { letterCompany } from "./docs";
import { notify, staffWithRole } from "./notify";
import { storage } from "./storage";
import { cleanDesign } from "./templates";
import { picturesFor } from "./websiteTips";
import { visitFormPdf } from "./visitFormPdf";

export type Job = typeof jobs.$inferSelect;
export type Applicant = typeof applicants.$inferSelect;

/**
 * The company's "next available position" line, made the first time it's asked for. It starts
 * switched on: the website's Employment page offers its button whenever the line is on.
 */
export async function generalJob(companyId: string): Promise<Job> {
  const find = async () => (await db.select().from(jobs).where(and(eq(jobs.companyId, companyId), eq(jobs.general, true))))[0];
  const have = await find();
  if (have) return have;
  await db.insert(jobs).values({ companyId, title: GENERAL_JOB_TITLE, general: true, status: "open" }).onConflictDoNothing();
  return (await find())!;
}

/* ───────────── The posting ───────────── */

/** A posting's design as it's kept: its words cleaned, at the builder's width, without the blocks a page can't show. */
function cleanJobDesign(d: EmailDesign): EmailDesign {
  const clean = asJobDesign(cleanDesign(d));
  return { ...clean, rows: clean.rows.map((r) => ({ ...r, columns: r.columns.map((c) => ({ ...c, blocks: c.blocks.filter((b) => !JOB_HIDDEN_BLOCKS.includes(b.type as BlockType)) })) })) };
}
/** The posting as the website places it. Its headings sit under the job's title; only the company's own pictures show. */
const drawn = (design: EmailDesign, pictures: Awaited<ReturnType<typeof picturesFor>> = new Map()) =>
  renderPageDesign(design, { topHeading: 2, ownFont: true, pictures: (src) => pictures.get(tipPictureId(src) ?? "") ?? null });
/** What is kept for a posting built in the builder: the design, and the page drawn from it. */
export async function builtPosting(companyId: string, design: EmailDesign): Promise<{ design: EmailDesign; body: string }> {
  const clean = cleanJobDesign(design);
  return { design: clean, body: drawn(clean, await picturesFor(companyId, clean)) };
}
/**
 * A template's posting in the builder. One written before the builder (opening words, sections, a closing line)
 * comes as a design made from those, looking as it did.
 */
export const jobDesign = (j: Job, company: string): EmailDesign =>
  j.design ? asJobDesign(j.design) : jobDesignFromPosting({ company, location: j.location, payRange: j.payRange, description: j.description, sections: j.sections, closing: j.closing });

/**
 * A template as the public sees it: its posting as the page places it (with the title above it unless that was
 * switched off), the same words plainly for Google, and its application.
 */
const publicJob = (j: Job, company: string) => {
  const design = jobDesign(j, company);
  const html = j.design && j.body !== null ? j.body : drawn(cleanJobDesign(design));
  return {
    id: j.id, title: j.title, department: j.department, location: j.location, payRange: j.payRange, postedAt: j.createdAt,
    showTitle: jobShowsTitle(design), html, summary: jobSummary(html), searchHtml: jobSearchHtml(design),
    application: applicationDef(j.application), statement: applicationStatement(j.statement, company),
  };
};
export type PublicJob = ReturnType<typeof publicJob>;

/**
 * What a careers page shows: the templates switched on, the "next available position" line
 * while it is on (null while it's off), and the company's name for each posting's Company line.
 */
export async function publicJobs(companyId: string): Promise<{ company: string; jobs: PublicJob[]; general: PublicJob | null }> {
  const [c] = await db.select({ name: companies.name }).from(companies).where(eq(companies.id, companyId));
  const general = await generalJob(companyId);
  const open = await db.select().from(jobs).where(and(eq(jobs.companyId, companyId), eq(jobs.status, "open"), eq(jobs.general, false))).orderBy(desc(jobs.createdAt));
  return { company: c?.name ?? "", jobs: open.map((j) => publicJob(j, c?.name ?? "")), general: general.status === "open" ? publicJob(general, c?.name ?? "") : null };
}

const stamp = (d: Date, tz: string) => d.toLocaleString("en-US", { month: "long", day: "numeric", year: "numeric", hour: "numeric", minute: "2-digit", timeZone: tz, timeZoneName: "short" });
const fileSafe = (s: string) => s.replace(/[^\w\- ]+/g, "").trim().replace(/\s+/g, "-").slice(0, 60);

/** A signed application as a PDF: who applied and for what, every answer, the statement and the signature. */
export async function applicationPdf(a: Applicant, job: Pick<Job, "title" | "general">): Promise<{ pdf: Uint8Array; fileName: string }> {
  const rec = a.application;
  if (!rec) throw new HttpError(404, "This applicant has no application on file");
  const [co] = await db.select({ tz: companies.timezone }).from(companies).where(eq(companies.id, a.companyId));
  const tz = co?.tz ?? "America/Chicago";
  const name = `${a.firstName} ${a.lastName}`;
  const pdf = await visitFormPdf({
    company: await letterCompany(a.companyId), name: "Employment Application",
    meta: [
      ["Position", job.general ? GENERAL_JOB_TITLE : job.title],
      ["Applicant", name],
      ["Email", a.email],
      ["Phone", a.phone ? formatPhone(a.phone) : ""],
      ["Received", stamp(a.signedAt ?? a.createdAt, tz)],
      ["Note", a.notes ?? ""],
    ],
    def: rec.def, answers: rec.answers, signature: rec.signature, signatures: rec.signatures,
    statement: rec.statement,
    signedNote: a.signedAt ? `Signed on the screen by ${name} on ${stamp(a.signedAt, tz)}${a.signedIp ? `, from ${a.signedIp}` : ""}.` : undefined,
    footer: `Employment application: ${name}`,
  });
  return { pdf, fileName: `Application-${fileSafe(name) || "applicant"}.pdf` };
}

/** A template's application to print and fill in by hand. */
export async function blankApplicationPdf(job: Job): Promise<{ pdf: Uint8Array; fileName: string }> {
  const [c] = await db.select({ name: companies.name }).from(companies).where(eq(companies.id, job.companyId));
  const def = applicationDef(job.application);
  const line = (id: string, label: string) => ({ id, type: "text" as const, label, options: [] });
  const paper: FormDef = { ...def, sections: [{ id: "_applicant", name: "Applicant", fields: [line("_name", "Full name"), line("_email", "Email"), line("_phone", "Phone")] }, ...def.sections] };
  const pdf = await visitFormPdf({
    company: await letterCompany(job.companyId), name: "Employment Application",
    meta: [["Position", job.general ? GENERAL_JOB_TITLE : job.title]],
    def: paper, answers: {}, signature: null, signatures: {}, blank: true,
    statement: applicationStatement(job.statement, c?.name ?? ""), signedNote: "Date signed: ______________________", footer: "Employment application",
  });
  return { pdf, fileName: `Application-${fileSafe(job.general ? GENERAL_JOB_TITLE : job.title) || "blank"}.pdf` };
}

/** The applicant's PDF as it was kept when they signed (drawn again from the answers if the file can't be read). */
export async function applicantPdf(a: Applicant): Promise<{ pdf: Buffer; fileName: string }> {
  const [job] = await db.select().from(jobs).where(eq(jobs.id, a.jobId));
  const made = async () => { const p = await applicationPdf(a, job); return { pdf: Buffer.from(p.pdf), fileName: p.fileName }; };
  if (!a.pdfKey) return made();
  try { return { pdf: await storage.get(a.pdfKey), fileName: `Application-${fileSafe(`${a.firstName} ${a.lastName}`) || "applicant"}.pdf` }; } catch { return made(); }
}

/**
 * An application sent from a careers page. The answers are checked against the template's
 * questions (every required one, and the signature), then kept on a new applicant with the
 * statement that was signed, when, and from where; the PDF is made and filed straight away.
 */
export async function submitApplication(job: Job, body: ApplicationInput, o: { ip?: string | null; source: "website" | "careers" }): Promise<Applicant> {
  const [c] = await db.select({ name: companies.name }).from(companies).where(eq(companies.id, job.companyId));
  const def = applicationDef(job.application);
  if (!body.application) throw new HttpError(400, "Please fill in the application and sign it", "application_required");
  const { answers, signature, signatures, missing } = checkApplication(def, body.application);
  if (missing.length) throw new HttpError(400, `Still needed: ${missing.join("; ")}`, "application_incomplete");
  const record: ApplicationRecord = { def, answers, signature, signatures, statement: applicationStatement(job.statement, c?.name ?? "") };
  const { application: _sent, ...who } = body;
  const [row] = await db.insert(applicants).values({
    ...who, email: who.email.trim(), jobId: job.id, companyId: job.companyId, source: o.source,
    application: record, signedAt: new Date(), signedIp: o.ip?.slice(0, 64) ?? null,
  }).returning();
  let kept = row;
  try {
    const { pdf } = await applicationPdf(row, job);
    const key = `${job.companyId}/applications/${row.id}.pdf`;
    await storage.put(key, Buffer.from(pdf));
    [kept] = await db.update(applicants).set({ pdfKey: key, pdfBytes: pdf.length }).where(eq(applicants.id, row.id)).returning();
  } catch (e) {
    // The answers and signature are kept either way; the PDF is drawn from them when it's asked for.
    console.error(`The application PDF for applicant ${row.id} could not be filed: ${(e as Error).message}`);
  }
  notify(job.companyId, await staffWithRole(job.companyId, "manager", "hiring"), {
    kind: "hiring.applicant",
    title: job.general ? "New application: next available position" : `New applicant: ${job.title}`,
    body: `${body.firstName} ${body.lastName} sent a signed application${o.source === "website" ? " from the website" : ""}.`,
    link: { screen: "hiring" },
  });
  return kept;
}

/** How many applicants each template has, and how many of them nobody has looked at yet. */
export async function applicantCounts(companyId: string): Promise<Map<string, { applicants: number; fresh: number }>> {
  const rows = await db.select({ jobId: applicants.jobId, n: sql<number>`count(*)::int`, fresh: sql<number>`count(*) filter (where ${applicants.stage} = 'applied')::int` })
    .from(applicants).where(eq(applicants.companyId, companyId)).groupBy(applicants.jobId);
  return new Map(rows.map((r) => [r.jobId, { applicants: r.n, fresh: r.fresh }]));
}
