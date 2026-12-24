import type { FastifyPluginAsync, FastifyReply } from "fastify";
import { and, desc, eq, sql } from "drizzle-orm";
import { z } from "zod";
import { applicantSchema, applicantStageSchema, applicationSchema, emailDesignSchema, hireSchema, jobTemplateSchema, partialOf } from "@crewdesk/shared";
import { db } from "../db";
import { applicants, companies, documents, employees, jobs } from "../db/schema";
import { authenticate, canManageAccount, requireRole, roleIn } from "../lib/auth";
import { sendInvite } from "../lib/invites";
import { HttpError, notFound, parse } from "../lib/errors";
import { applicantCounts, applicantPdf, blankApplicationPdf, builtPosting, generalJob, jobDesign, publicJobs, submitApplication } from "../lib/hiring";
import { refreshSitePreview } from "../lib/sitePreview";
import { applyOnboardingTemplate } from "./onboarding";
import { publicEmployee } from "./employees";
import { binBy, binWith } from "../lib/binItems";

/** Which area of the Permissions page controls access here. */
const AREA = "hiring" as const;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** An applicant for a list: everything but the application's answers, which only the PDF shows. */
const listed = ({ application, pdfKey: _key, signedIp: _ip, ...a }: typeof applicants.$inferSelect) => ({ ...a, hasApplication: !!application });
const pdf = (reply: FastifyReply, file: { pdf: Uint8Array | Buffer; fileName: string }) =>
  reply.type("application/pdf").header("Content-Disposition", `inline; filename="${file.fileName}"`).header("Cache-Control", "private, no-store").send(Buffer.from(file.pdf));

const routes: FastifyPluginAsync = async (app) => {
  // ---- Public careers page (no auth) ----
  app.get<{ Params: { companyId: string } }>("/public/:companyId/jobs", async (req) => {
    const [company] = await db.select().from(companies).where(eq(companies.id, req.params.companyId));
    if (!company) notFound("Company");
    const { jobs: open, general } = await publicJobs(company.id);
    return { company: { id: company.id, name: company.name }, jobs: open, general };
  });

  // Each application files a PDF, so one place can send only a handful in ten minutes (as on the website's form).
  const applyLimit = { config: { rateLimit: { max: Number(process.env.WEBSITE_RATE_LIMIT ?? 10), timeWindow: "10 minutes" } } };
  app.post<{ Params: { jobId: string } }>("/public/jobs/:jobId/apply", applyLimit, async (req) => {
    const body = parse(applicationSchema, req.body);
    if (!UUID.test(req.params.jobId)) notFound("Job");
    const [job] = await db
      .select()
      .from(jobs)
      .where(and(eq(jobs.id, req.params.jobId), eq(jobs.status, "open")));
    if (!job) notFound("Job");
    await submitApplication(job, body, { ip: req.ip, source: "careers" });
    return { ok: true };
  });

  // ---- Authenticated hiring management ----
  app.register(async (priv) => {
    priv.addHook("preHandler", authenticate);
    priv.addHook("preHandler", requireRole("manager", AREA));

    /**
     * The job templates: the "next available position" line first, then the newest. Each says how
     * many applicants it has and how many of them are still waiting in Applied.
     */
    priv.get("/jobs", async (req) => {
      await generalJob(req.user.companyId);
      const rows = await db.select().from(jobs).where(eq(jobs.companyId, req.user.companyId)).orderBy(desc(jobs.general), desc(jobs.createdAt));
      const counts = await applicantCounts(req.user.companyId);
      const [c] = await db.select({ name: companies.name }).from(companies).where(eq(companies.id, req.user.companyId));
      // Each comes with its posting ready for the builder (the drawn page is the website's business, not the list's).
      return rows.map(({ body: _page, ...j }) => ({ ...j, design: j.general ? null : jobDesign({ ...j, body: _page }, c?.name ?? ""), applicants: counts.get(j.id)?.applicants ?? 0, fresh: counts.get(j.id)?.fresh ?? 0 }));
    });

    /**
     * A posting being written, drawn exactly as the website's Employment page will show it (the same cleaning, the
     * same pictures at their sizes), for the editor's Preview. Nothing is saved.
     */
    priv.post("/jobs/preview", async (req) => {
      const { design } = parse(z.object({ design: emailDesignSchema }), req.body);
      return { body: (await builtPosting(req.user.companyId, design)).body };
    });

    priv.post("/jobs", async (req) => {
      const body = parse(jobTemplateSchema, req.body);
      const posting = body.design ? await builtPosting(req.user.companyId, body.design) : { design: null, body: null };
      const [row] = await db
        .insert(jobs)
        .values({ ...body, ...posting, companyId: req.user.companyId })
        .returning();
      refreshSitePreview();
      return row;
    });

    priv.patch<{ Params: { id: string } }>("/jobs/:id", async (req) => {
      const body = parse(partialOf(jobTemplateSchema), req.body);
      const [have] = await db.select().from(jobs).where(and(eq(jobs.id, req.params.id), eq(jobs.companyId, req.user.companyId)));
      if (!have) notFound("Job");
      // The "next available position" line keeps its name; its questions, wording and switch are the office's.
      const { design, ...rest } = body;
      const posting = design && !have.general ? await builtPosting(req.user.companyId, design) : design === null && !have.general ? { design: null, body: null } : {};
      const wanted = have.general ? { status: body.status, application: body.application, statement: body.statement, description: body.description } : { ...rest, ...posting };
      const set = Object.fromEntries(Object.entries(wanted).filter(([, v]) => v !== undefined));
      if (!Object.keys(set).length) return have;
      const [row] = await db
        .update(jobs)
        .set(set)
        .where(eq(jobs.id, have.id))
        .returning();
      refreshSitePreview();
      return row;
    });

    /** A template made by mistake can go; one with applicants is switched off instead, so they're kept. */
    priv.delete<{ Params: { id: string } }>("/jobs/:id", async (req) => {
      const [have] = await db.select().from(jobs).where(and(eq(jobs.id, req.params.id), eq(jobs.companyId, req.user.companyId)));
      if (!have) notFound("Job");
      if (have.general) throw new HttpError(409, "This one stays: switch it off to take its button off the website");
      const [{ n }] = await db.select({ n: sql<number>`count(*)::int` }).from(applicants).where(eq(applicants.jobId, have.id));
      if (n) throw new HttpError(409, `This template has ${n} applicant${n === 1 ? "" : "s"}. Switch it off instead, and they stay on file`);
      // To the recycle bin. One the website was listing is kept switched off, so putting it back doesn't post it by itself.
      await binWith(binBy(req), "template", `Job template: ${have.title}`, have.status === "open" ? "Was on the website: it comes back switched off" : "Was switched off", async (entry, tx) => {
        if (have.status === "open") await tx.update(jobs).set({ status: "closed" }).where(eq(jobs.id, have.id));
        await entry.take("jobs", [have.id]);
      });
      refreshSitePreview();
      return { ok: true };
    });

    /** A template's application to print and fill in by hand. */
    priv.get<{ Params: { id: string } }>("/jobs/:id/application.pdf", async (req, reply) => {
      const [have] = await db.select().from(jobs).where(and(eq(jobs.id, req.params.id), eq(jobs.companyId, req.user.companyId)));
      if (!have) notFound("Job");
      return pdf(reply, await blankApplicationPdf(have));
    });

    priv.get<{ Querystring: { jobId?: string } }>("/applicants", async (req) => {
      const filters = [eq(applicants.companyId, req.user.companyId)];
      if (req.query.jobId) filters.push(eq(applicants.jobId, req.query.jobId));
      const rows = await db
        .select()
        .from(applicants)
        .where(and(...filters))
        .orderBy(desc(applicants.createdAt));
      return rows.map(listed);
    });

    /** The applicant's signed application, as the PDF kept when they signed it. */
    priv.get<{ Params: { id: string } }>("/applicants/:id/application.pdf", async (req, reply) => {
      const [a] = await db.select().from(applicants).where(and(eq(applicants.id, req.params.id), eq(applicants.companyId, req.user.companyId)));
      if (!a) notFound("Applicant");
      if (!a.application) throw new HttpError(404, "This applicant has no application on file");
      return pdf(reply, await applicantPdf(a));
    });

    /** Moves an applicant to another template: someone in line for the next opening, once there is one. */
    priv.patch<{ Params: { id: string } }>("/applicants/:id/job", async (req) => {
      const { jobId } = parse(z.object({ jobId: z.string().guid() }), req.body);
      const [job] = await db.select().from(jobs).where(and(eq(jobs.id, jobId), eq(jobs.companyId, req.user.companyId)));
      if (!job) notFound("Job");
      const [row] = await db.update(applicants).set({ jobId: job.id }).where(and(eq(applicants.id, req.params.id), eq(applicants.companyId, req.user.companyId))).returning();
      if (!row) notFound("Applicant");
      return listed(row);
    });

    priv.post<{ Params: { jobId: string } }>("/jobs/:jobId/applicants", async (req) => {
      const body = parse(applicantSchema, req.body);
      const [job] = await db
        .select()
        .from(jobs)
        .where(and(eq(jobs.id, req.params.jobId), eq(jobs.companyId, req.user.companyId)));
      if (!job) notFound("Job");
      const [row] = await db
        .insert(applicants)
        .values({ ...body, jobId: job.id, companyId: job.companyId, source: "office" })
        .returning();
      return listed(row);
    });

    priv.patch<{ Params: { id: string } }>("/applicants/:id/stage", async (req) => {
      const { stage } = parse(applicantStageSchema, req.body);
      const [row] = await db
        .update(applicants)
        .set({ stage })
        .where(and(eq(applicants.id, req.params.id), eq(applicants.companyId, req.user.companyId)))
        .returning();
      if (!row) notFound("Applicant");
      return listed(row);
    });

    /**
     * Hires an applicant: creates their employee record (status "onboarding"),
     * starts the chosen checklist, and emails them an invite to set up their
     * login. The response includes the invite link in case email isn't set up.
     */
    priv.post<{ Params: { id: string } }>("/applicants/:id/hire", { preHandler: requireRole("admin", AREA) }, async (req) => {
      const body = parse(hireSchema, req.body ?? {});
      if (!canManageAccount(roleIn(req, "people"), body.role)) throw new HttpError(403, "Only the owner can hire someone as an admin");
      const [applicant] = await db
        .select()
        .from(applicants)
        .where(and(eq(applicants.id, req.params.id), eq(applicants.companyId, req.user.companyId)));
      if (!applicant) notFound("Applicant");
      if (applicant.hiredEmployeeId) throw new HttpError(409, "This applicant was already hired");
      if (body.managerId) {
        const [mgr] = await db
          .select()
          .from(employees)
          .where(and(eq(employees.id, body.managerId), eq(employees.companyId, req.user.companyId)));
        if (!mgr) notFound("Manager");
      }
      const [job] = await db.select().from(jobs).where(eq(jobs.id, applicant.jobId));

      const employee = await db.transaction(async (tx) => {
        const [emp] = await tx
          .insert(employees)
          .values({
            companyId: req.user.companyId,
            firstName: applicant.firstName,
            lastName: applicant.lastName,
            email: applicant.email.toLowerCase(),
            phone: applicant.phone,
            title: body.title ?? (job?.general ? undefined : job?.title),
            department: body.department ?? job?.department,
            role: body.role,
            managerId: body.managerId ?? null,
            payType: body.payType,
            payRateCents: body.payRateCents,
            employmentType: body.employmentType,
            startDate: body.startDate,
            status: "onboarding",
          })
          .returning();
        await tx
          .update(applicants)
          .set({ stage: "hired", hiredEmployeeId: emp.id })
          .where(eq(applicants.id, applicant.id));
        // Their signed application goes into their own file with them.
        if (applicant.pdfKey) {
          await tx.insert(documents).values({
            companyId: req.user.companyId, employeeId: emp.id, name: "Employment application", category: "general", storageKey: applicant.pdfKey, mimeType: "application/pdf",
            sizeBytes: applicant.pdfBytes ?? 0, signedAt: applicant.signedAt, signedName: `${applicant.firstName} ${applicant.lastName}`, signedIp: applicant.signedIp, uploadedById: req.user.sub,
          });
        }
        return emp;
      });

      const tasks = body.onboardingTemplateId
        ? await applyOnboardingTemplate(req.user.companyId, employee.id, body.onboardingTemplateId, req.user.sub)
        : [];
      const [me] = await db.select().from(employees).where(eq(employees.id, req.user.sub));
      const invite = body.sendInvite ? await sendInvite(employee, `${me.firstName} ${me.lastName}`) : null;
      return { ...publicEmployee(employee), tasks: tasks.length, invite };
    });
  });
};

export default routes;
