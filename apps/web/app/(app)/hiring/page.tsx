"use client";
import dynamic from "next/dynamic";
import Link from "next/link";
import { useMemo, useState } from "react";
import {
  APPLICANT_STAGES, APPLICATION_FIELD_TYPES, APPLICATION_STATEMENT, EMAIL_FONTS, EMPLOYMENT_TYPES, GENERAL_JOB_BUTTON, JOB_BLOCK_DEFAULTS, JOB_HIDDEN_BLOCKS, JOB_STARTERS, PAGE_FONTS, PAY_TYPES,
  applicationDef, applicationStatement, cleanFormDef, designHasContent, formatPhone, isInactive, jobDesignFromPosting, jobShowsTitle, jobWarnings, newFormSection, newJobDesign, standardApplication,
  type EmailDesign, type FormDef,
} from "@crewdesk/shared";
import { API_URL, api } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { useAction, useApi } from "@/lib/hooks";
import { Needs } from "@/components/needs";
import { Badge, Empty, ErrorBox, PageHead, formValues } from "@/components/ui";
import { InviteResult } from "@/components/invite-result";
import { DeleteWithHistory, useCanDelete } from "@/components/delete-with-history";
import { HwToggle } from "@/components/automation-bits";
import { Icon } from "@/components/icons";
import type { BuilderKit } from "@/components/email-builder";
import { FormPreview, FormQuestions } from "@/components/visit-forms";
import { JobPostingPreview } from "@/components/job-posting-preview";
import { LabeledSelect, MenuSelect, useMenus } from "@/components/menu-select";
import { useMenuData } from "@/lib/menus";
import { phoneInput } from "@/lib/phone-input";
import { TO_BIN_OFF } from "@/lib/bin";

/** Details for a new hire: start date, pay, manager, checklist and invite. */
function HireForm({ applicant, job, templates, staff, onCancel, onHired }: {
  applicant: any; job: any; templates: any[]; staff: any[]; onCancel: () => void; onHired: (res: any) => void;
}) {
  const menus = useMenus();
  const { me } = useAuth();
  const { busy, error, run } = useAction();
  const managers = staff.filter((e) => ["manager", "admin", "owner"].includes(e.role) && !isInactive(e.status));
  return (
    <div className="card">
      <h2>Hire {applicant.firstName} {applicant.lastName}</h2>
      <form className="stack" onSubmit={(e) => {
        e.preventDefault();
        const { payRate, onboardingTemplateId, managerId, sendInvite, ...v } = formValues(e.currentTarget);
        run(async () => onHired(await api(`/applicants/${applicant.id}/hire`, { body: {
          ...v,
          payRateCents: Math.round((payRate ?? 0) * 100),
          onboardingTemplateId: onboardingTemplateId ?? null,
          managerId: managerId ?? null,
          sendInvite: !!sendInvite,
        } })));
      }}>
        <div className="formgrid">
          <label>Start date<input name="startDate" type="date" required /></label>
          <MenuSelect name="title" label="Job title" options={menus.jobTitles} current={job?.title} />
          <MenuSelect name="department" label="Department" options={menus.departments} current={job?.department} />
          <label>Manager
            <select name="managerId" defaultValue={managers.find((m) => m.id === me?.user.id) ? me?.user.id : ""}>
              <option value="">—</option>
              {managers.map((m) => <option key={m.id} value={m.id}>{m.firstName} {m.lastName}</option>)}
            </select>
          </label>
          <label>Employment<LabeledSelect menu="employmentType" values={EMPLOYMENT_TYPES} name="employmentType" defaultValue="full_time" /></label>
          <label>Pay type<LabeledSelect menu="payType" values={PAY_TYPES} name="payType" defaultValue="hourly" /></label>
          <label>Pay rate ($/hr or $/yr)<input name="payRate" type="number" step="0.01" min="0" required /></label>
          <label>Role in Crewdesk<LabeledSelect menu="role" values={["employee", "manager"]} name="role" defaultValue="employee" /></label>
          <label>Onboarding checklist
            <select name="onboardingTemplateId" defaultValue={templates[0]?.id ?? ""}>
              <option value="">None</option>
              {templates.map((t) => <option key={t.id} value={t.id}>{t.name} ({t.tasks.length} tasks)</option>)}
            </select>
          </label>
        </div>
        <label className="check"><input type="checkbox" name="sendInvite" defaultChecked /> Email {applicant.firstName} an invite to set up their account ({applicant.email})</label>
        <ErrorBox error={error} />
        <div className="row">
          <button className="btn primary" disabled={busy}>Hire {applicant.firstName}</button>
          <button type="button" className="btn" onClick={onCancel}>Cancel</button>
        </div>
      </form>
    </div>
  );
}

interface Template {
  id: string; title: string; department: string | null; location: string | null; description: string; payRange: string | null; status: string;
  design: EmailDesign | null; application: FormDef | null; statement: string | null; general: boolean; applicants: number; fresh: number;
}

/** The same questions, whatever order their keys were typed in. */
const sameDef = (a: FormDef, b: FormDef) => JSON.stringify(applicationDef(a)) === JSON.stringify(applicationDef(b));
const day = (iso: string) => new Date(iso).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" });
const SOURCE: Record<string, string> = { website: "on the website", careers: "on the careers page", office: "added by the office" };

/** The builder is a big piece of the page: it loads when a template is opened. */
const EmailBuilder = dynamic(() => import("@/components/email-builder").then((m) => m.EmailBuilder), { ssr: false, loading: () => <div className="tip-builder-loading">Loading the builder…</div> });

/** Where the website's own typeface files are: Crewdesk serves the site's preview beside itself. */
const SITE_FONTS = `${API_URL.replace(/\/api\/?$/, "")}/site-preview/fonts`;
/** The website's typefaces, for the builder's page: a posting is drawn here in the typeface it will have there. */
const FONT_FACES = [["Open Sans", "open-sans", "300 800"], ["Fauna One", "fauna-one", "400"], ["Montserrat", "montserrat", "100 900"], ["Raleway", "raleway", "100 900"], ["Playfair Display", "playfair-display", "400 900"]]
  .map(([name, file, weight]) => `@font-face{font-family:"${name}";src:url(${SITE_FONTS}/${file}.woff2) format("woff2");font-weight:${weight};font-style:normal;font-display:swap}`).join("");
/**
 * The builder as a job posting uses it: the same one as the email templates and the lawn tips, starting every
 * block in the look of the website's Employment page, with the website's own typefaces first on the list.
 */
const JOB_KIT: BuilderKit = {
  title: "Job posting", blocks: [], render: () => null,
  settings: [{ t: "section", label: "THE POSTING" }, { t: "font", k: "font", label: "Default font" }, { t: "color", k: "linkColor", label: "Link color" }],
  hide: JOB_HIDDEN_BLOCKS, defaults: JOB_BLOCK_DEFAULTS, tags: [],
  fonts: [...PAGE_FONTS.map(([name, stack], i): [string, string, string] => [name, stack, i ? `${name} (website)` : `${name} (your website's)`]), ...EMAIL_FONTS.map(([name, stack]): [string, string] => [name, stack])],
  globalFont: "The posting's default font",
  linkPrompt: "Link to (a web address, or one of your own pages such as /contact/):",
  linkPlaceholder: "https://  or your own page, like /contact/",
  shrinkPictures: true,
};

/**
 * A job template as it's written: its posting, built in the same builder as the email templates and the lawn tips
 * (so the words, their order, the typeface, sizes, colours and pictures are all the office's to change), and its
 * employment application (the standard questions until they're changed here). The "next available position" line
 * has only the application.
 */
function TemplateEditor({ template, company, onClose, onSaved }: { template: Template | null; company: string; onClose: () => void; onSaved: (t: Template) => void }) {
  const menus = useMenus();
  const { busy, error, run } = useAction();
  const general = !!template?.general;
  const [title, setTitle] = useState(template?.title ?? "");
  const [department, setDepartment] = useState(template?.department ?? "");
  const [location, setLocation] = useState(template?.location ?? "");
  const [payRange, setPayRange] = useState(template?.payRange ?? "");
  const [design, setDesign] = useState<EmailDesign>(() => template?.design ?? newJobDesign(company));
  const warnings = useMemo(() => (general ? [] : jobWarnings(design)), [design, general]);
  const [def, setDef] = useState<FormDef>(() => template?.application ?? standardApplication());
  const [statement, setStatement] = useState(template?.statement ?? APPLICATION_STATEMENT);
  const [preview, setPreview] = useState(false);
  const [postingPreview, setPostingPreview] = useState(false);
  const standard = useMemo(() => sameDef(def, standardApplication()), [def]);
  const asked = useMemo(() => applicationDef(cleanFormDef(def)), [def]);
  const start = (key: string) => { const s = JOB_STARTERS.find((x) => x.key === key); if (s) { setTitle(s.title); setDesign(jobDesignFromPosting({ company, location: location.trim(), payRange: payRange.trim(), description: s.description, sections: s.sections, closing: s.closing })); } };

  const save = () => run(async () => {
    const body = {
      ...(general ? {} : { title: title.trim(), department: department || undefined, location: location.trim() || undefined, payRange: payRange.trim() || undefined, design }),
      // Left as they came, the questions and wording stay the standard ones (and follow them if they're improved).
      application: standard ? null : cleanFormDef(def),
      statement: statement.trim() === APPLICATION_STATEMENT ? "" : statement,
    };
    onSaved(template ? await api(`/jobs/${template.id}`, { method: "PATCH", body }) : await api("/jobs", { body: { ...body, status: "closed" } }));
  });

  return (
    <div className="card job-editor" data-lkey="new-job-template">
      <div className="row" style={{ justifyContent: "space-between" }}>
        <h2 style={{ margin: 0 }}>{!template ? "New Job Template" : general ? "The My Next Career Application" : `Edit ${template.title}`}</h2>
        <button type="button" className="btn sm" onClick={onClose}>Close</button>
      </div>
      {general ? (
        <p className="muted">This is the application the website&apos;s <strong>{GENERAL_JOB_BUTTON}</strong> button opens, for people who want to be in line for the next opening. Switch it off on the list to take the button off the website.</p>
      ) : (
        <>
          {!template && (
            <div className="row" role="group" aria-label="Start from">
              <span className="muted">Start from:</span>
              {JOB_STARTERS.map((s) => <button key={s.key} type="button" className="btn sm" onClick={() => start(s.key)}>{s.title}</button>)}
            </div>
          )}
          <div className="formgrid">
            <label>Job title<input name="title" required value={title} onChange={(e) => setTitle(e.target.value)} /></label>
            <label>Department
              <select name="department" value={department} onChange={(e) => setDepartment(e.target.value)}>
                <option value="">—</option>
                {menus.departments.map((o) => <option key={o} value={o}>{o.replace(/_/g, " ")}</option>)}
                {department && !menus.departments.includes(department) && <option value={department}>{department} (not on the list)</option>}
              </select>
            </label>
            <label>Location<input name="location" value={location} onChange={(e) => setLocation(e.target.value)} /></label>
            <label>Pay range<input name="payRange" placeholder="$20–$25/hr" value={payRange} onChange={(e) => setPayRange(e.target.value)} /></label>
          </div>
          <h3 style={{ marginBottom: 0 }}>The Posting</h3>
          <p className="muted" style={{ margin: 0 }}>
            What the website shows for this job, built in the same builder as your email templates and lawn tips. Click any line to type on it; drag <strong>Title</strong>, <strong>Paragraph</strong>, <strong>List</strong>, <strong>Image</strong> or <strong>Button</strong> onto the page; pick a block to change its font, size, color and spacing on the left.
            Everything starts in your website&apos;s own look (Open Sans, 15 point, its greys), and is yours to change.
          </p>
          <label className="check"><input type="checkbox" checked={jobShowsTitle(design)} onChange={(e) => setDesign((d) => ({ ...d, p: { ...d.p, showTitle: e.target.checked } }))} /> Show the job title in bold above the posting, as your website does (untick to place and style the title yourself in the builder)</label>
          <div className="job-builder" data-job-builder>
            <style>{FONT_FACES}</style>
            {jobShowsTitle(design) && <div className="job-builder-title" aria-label="The job title, as the website shows it above the posting">{title || "Job title"}</div>}
            <EmailBuilder value={design} onChange={setDesign} kit={JOB_KIT}
              extra={(
                <>
                  <div className="eb-section">ON YOUR WEBSITE</div>
                  <div className="eb-field col"><small>
                    The posting takes the width of your Employment page. Under it the page adds the line about the Apply Now button and the green <strong>Apply Now!</strong> button, so there is no need to add them here.
                    Columns sit side by side on a computer and stack on a phone; the Mobile button above the page shows how. What you change on the Mobile view (sizes, padding, colors, words) is for phones only.
                  </small></div>
                </>
              )} />
          </div>
          <p className="muted" style={{ margin: 0 }}>Photos are made web-sized as they upload (JPEG, PNG or GIF). Give each picture a few words of <strong>Alternate text</strong>.</p>
          {warnings.length > 0 && <ul className="tip-warnings" data-job-warnings>{warnings.map((w) => <li key={w}>{w}</li>)}</ul>}
          <div className="row">
            <button type="button" className="btn hw-and" onClick={() => setPostingPreview(true)}><Icon name="search" size={14} /> Preview posting</button>
            <span className="muted">See the job as your website&apos;s Employment page will show it, before you save.</span>
          </div>
        </>
      )}

      <h3 style={{ marginBottom: 0 }}>Employment Application</h3>
      <p className="muted" style={{ margin: 0 }}>
        The applicant gives their name, email and phone, answers these questions, and signs on the screen. Crewdesk keeps the signed application as a PDF on the applicant.
        {standard ? " These are the standard questions: change, add or remove any of them." : <> These are your own questions. <button type="button" className="linkish" onClick={() => setDef(standardApplication())}>Go back to the standard questions</button></>}
      </p>
      <div className="hwf-builder job-questions">
        <FormQuestions def={def} setDef={setDef} types={APPLICATION_FIELD_TYPES} flags={false} />
        <div className="row">
          <button type="button" className="btn hw-and" onClick={() => setDef((d) => ({ ...d, sections: [...d.sections, newFormSection()] }))}><Icon name="plus" size={14} /> Add New Section</button>
          <button type="button" className="btn hw-and" onClick={() => setPreview(true)}><Icon name="search" size={14} /> Preview application</button>
        </div>
      </div>
      <label>What the applicant agrees to by signing
        <textarea name="statement" rows={5} maxLength={4000} value={statement} onChange={(e) => setStatement(e.target.value)} />
      </label>
      <p className="muted" style={{ marginTop: -6 }}>
        Shown just above the signature box and printed on the PDF. {"{{COMPANY}}"} becomes {company}. The wording that comes with Crewdesk is a starting point: have whoever advises you on hiring read it, and the questions, before you rely on them.
        {statement.trim() !== APPLICATION_STATEMENT && <> <button type="button" className="linkish" onClick={() => setStatement(APPLICATION_STATEMENT)}>Go back to the standard wording</button></>}
      </p>
      <ErrorBox error={error} />
      <div className="row">
        <button type="button" className="btn primary" disabled={busy || (!general && (!title.trim() || !designHasContent(design)))} onClick={save}>{busy ? "Saving…" : template ? "Save" : "Save Template"}</button>
        <button type="button" className="btn" onClick={onClose}>Cancel</button>
        {!template && <span className="muted">It starts switched off: switch it on from the list when you&apos;re hiring for it.</span>}
      </div>
      {postingPreview && !general && (
        <JobPostingPreview title={title.trim()} design={design} showTitle={jobShowsTitle(design)} onApply={() => setPreview(true)} onClose={() => setPostingPreview(false)} />
      )}
      {preview && (
        <FormPreview title="Application Preview" name={`Employment Application: ${general ? "Next available position" : title || "New job"}`} def={asked} onClose={() => setPreview(false)}
          before={<p className="job-statement">{applicationStatement(statement, company)}</p>} />
      )}
    </div>
  );
}

export default function HiringPage() {
  return <Needs area="hiring" title="Hiring"><Hiring /></Needs>;
}

function Hiring() {
  const { label } = useMenuData();
  const { me, can } = useAuth();
  const jobs = useApi<Template[]>("/jobs");
  const [jobId, setJobId] = useState<string | null>(null);
  const applicants = useApi<any[]>(jobId ? `/applicants?jobId=${jobId}` : null);
  const templates = useApi<any[]>(can("admin", "onboarding") ? "/onboarding/templates" : null);
  /** The template being written: "new", or one being changed. */
  const [editing, setEditing] = useState<Template | "new" | null>(null);
  const [addingApplicant, setAddingApplicant] = useState(false);
  const jobAction = useAction();
  const appAction = useAction();
  const job = jobs.data?.find((j) => j.id === jobId);

  const [hiring, setHiring] = useState<any>(null);
  const [hired, setHired] = useState<any>(null);
  // The owner, with Deleting switched on (Settings → Recycle Bin): an applicant entered by mistake, or a duplicate.
  const canDelete = useCanDelete();
  const [deleting, setDeleting] = useState<string | null>(null);
  const staff = useApi<any[]>(can("admin", "people") ? "/employees" : null);

  const list = jobs.data ?? [];
  const general = list.find((j) => j.general);
  const on = list.filter((j) => !j.general && j.status === "open");
  const sw = (j: Template, to: boolean) => jobAction.run(async () => { await api(`/jobs/${j.id}`, { method: "PATCH", body: { status: to ? "open" : "closed" } }); await jobs.reload(); });
  const remove = (j: Template) => { if (window.confirm(`Delete the ${j.title} template? ${TO_BIN_OFF}`)) jobAction.run(async () => { await api(`/jobs/${j.id}`, { method: "DELETE" }); if (jobId === j.id) setJobId(null); await jobs.reload(); }); };
  const name = (j: Template) => (j.general ? `${GENERAL_JOB_BUTTON}: next available position` : j.title);

  return (
    <>
      <PageHead title="Hiring" sub={<>Job templates are the jobs you hire for. Switch one on while you&apos;re hiring and the website&apos;s Employment page lists it with Apply Now; switch it off when it&apos;s filled.</>}>
        <button className="btn primary" onClick={() => setEditing(editing === "new" ? null : "new")}>New job template</button>
      </PageHead>
      {editing && (
        <TemplateEditor key={editing === "new" ? "new" : editing.id} template={editing === "new" ? null : editing} company={me?.company.name ?? "your company"}
          onClose={() => setEditing(null)} onSaved={async (t) => { setEditing(null); await jobs.reload(); if (!jobId) setJobId(t.id); }} />
      )}
      <div className="card tablewrap">
        <h2 style={{ marginTop: 0 }}>Job Templates</h2>
        {list.length ? (
          <table className="job-templates">
            <thead><tr><th>Template</th><th>Location</th><th>On the website</th><th>Applicants</th><th /></tr></thead>
            <tbody>{list.map((j) => (
              <tr key={j.id} data-job={j.id} style={{ background: j.id === jobId ? "var(--info-bg)" : undefined }}>
                <td>
                  <strong>{name(j)}</strong>
                  <div className="muted">{j.general ? "People in line for the next opening" : [j.department, j.payRange].filter(Boolean).join(" · ")}</div>
                </td>
                <td>{j.general ? "—" : j.location ?? "—"}</td>
                <td>
                  <HwToggle on={j.status === "open"} disabled={jobAction.busy} label={`${name(j)} on the website`}
                    title={j.general ? "On: the Employment page offers the My Next Career button" : "On: listed on the Employment page with Apply Now"} onChange={(to) => sw(j, to)} />
                </td>
                <td>{j.applicants}{j.fresh ? <span className="muted"> ({j.fresh} new)</span> : null}</td>
                <td className="row">
                  <button className="btn sm" onClick={() => setJobId(j.id)}>Applicants</button>
                  <button className="btn sm" onClick={() => setEditing(j)}>Edit</button>
                  <a className="btn sm" href={`${API_URL}/jobs/${j.id}/application.pdf`} target="_blank" rel="noopener noreferrer" title="The application to print and fill in by hand">Blank application</a>
                  {!j.general && !j.applicants && <button className="btn sm" onClick={() => remove(j)}>Delete</button>}
                </td>
              </tr>
            ))}</tbody>
          </table>
        ) : <Empty>{jobs.loading ? "Loading…" : "No job templates yet."}</Empty>}
        <ErrorBox error={jobAction.error} />
        {jobs.data && (
          <p className="muted job-site-note" style={{ marginBottom: 0 }}>
            {on.length
              ? `The website lists ${on.length === 1 ? on[0].title : `${on.length} jobs`} with Apply Now.`
              : `No job is switched on, so the website says all positions are currently filled${general?.status === "open" ? `, and to use the ${GENERAL_JOB_BUTTON} button to be in line for the next one` : ""}.`}
            {" "}Crewdesk&apos;s own careers page shows the same: <Link href={`/careers/${me?.company.id}`} target="_blank">/careers/{me?.company.id.slice(0, 8)}…</Link>
          </p>
        )}
      </div>
      {hiring && (
        <HireForm applicant={hiring} job={job?.general ? undefined : job} templates={templates.data ?? []} staff={staff.data ?? []}
          onCancel={() => setHiring(null)}
          onHired={(res) => { setHiring(null); setHired(res); applicants.reload(); }} />
      )}
      {hired && (
        <div className="card">
          <div className="row" style={{ justifyContent: "space-between" }}>
            <h2 style={{ margin: 0 }}>{hired.firstName} {hired.lastName} Is Hired 🎉</h2>
            <button className="btn sm" onClick={() => setHired(null)}>Close</button>
          </div>
          <p className="muted">{hired.tasks ? `Their ${hired.tasks}-task onboarding checklist has started.` : "No checklist was started."} Their signed application, if they sent one, is in their documents. <Link href={`/people/${hired.id}`}>Open their profile</Link></p>
          <InviteResult invite={hired.invite} name={hired.firstName} email={hired.email} />
        </div>
      )}
      {job && (
        <>
          <div className="row" style={{ justifyContent: "space-between", marginBottom: 10 }}>
            <h2 style={{ margin: 0 }}>{name(job)}: Applicants</h2>
            <button className="btn" onClick={() => setAddingApplicant(!addingApplicant)}>Add applicant</button>
          </div>
          {addingApplicant && (
            <div className="card">
              <form className="stack" onSubmit={(e) => {
                e.preventDefault();
                const body = formValues(e.currentTarget);
                appAction.run(async () => { await api(`/jobs/${job.id}/applicants`, { body }); setAddingApplicant(false); applicants.reload(); jobs.reload(); });
              }}>
                <div className="formgrid">
                  <label>First name<input name="firstName" required /></label>
                  <label>Last name<input name="lastName" required /></label>
                  <label>Email<input name="email" type="email" required /></label>
                  <label>Phone<input name="phone" {...phoneInput} /></label>
                </div>
                <label>Notes<textarea name="notes" /></label>
                <p className="muted" style={{ margin: 0 }}>Someone added here has no signed application. For one on paper, print the Blank application from the list above.</p>
                <ErrorBox error={appAction.error} />
                <div><button className="btn primary" disabled={appAction.busy}>Add</button></div>
              </form>
            </div>
          )}
          <ErrorBox error={appAction.error} />
          <div className="kanban">
            {APPLICANT_STAGES.map((stage) => (
              <div className="kcol" key={stage}>
                <strong style={{ textTransform: "capitalize" }}>{label("applicantStage", stage)}</strong>{" "}
                <span className="muted">{applicants.data?.filter((a) => a.stage === stage).length ?? 0}</span>
                {applicants.data?.filter((a) => a.stage === stage).map((a) => (
                  <div className="kcard" key={a.id} data-applicant={a.id}>
                    <div><strong>{a.firstName} {a.lastName}</strong></div>
                    <div className="muted">{a.email}</div>
                    {a.phone && <div className="muted">{formatPhone(a.phone)}</div>}
                    <div className="muted">Applied {day(a.createdAt)}{a.source && SOURCE[a.source] ? ` ${SOURCE[a.source]}` : ""}</div>
                    {a.notes && <div className="muted">{a.notes}</div>}
                    {a.hasApplication && (
                      <div style={{ marginTop: 6 }}>
                        <a className="btn sm" href={`${API_URL}/applicants/${a.id}/application.pdf`} target="_blank" rel="noopener noreferrer" title={a.signedAt ? `Signed ${day(a.signedAt)}` : undefined}><Icon name="download" size={13} /> Signed application (PDF)</a>
                      </div>
                    )}
                    <div className="row" style={{ marginTop: 6 }}>
                      {stage !== "hired" && (
                        <select aria-label="Stage" value={a.stage} onChange={(e) => api(`/applicants/${a.id}/stage`, { method: "PATCH", body: { stage: e.target.value } }).then(() => { applicants.reload(); jobs.reload(); })} style={{ width: "auto", padding: "3px 6px" }}>
                          {APPLICANT_STAGES.filter((s) => s !== "hired").map((s) => <option key={s} value={s}>{label("applicantStage", s)}</option>)}
                        </select>
                      )}
                      {stage !== "hired" && list.length > 1 && (
                        <select aria-label="Move to another template" value="" title="Move this applicant to another template" style={{ width: "auto", padding: "3px 6px" }}
                          onChange={(e) => { const to = e.target.value; if (to) appAction.run(async () => { await api(`/applicants/${a.id}/job`, { method: "PATCH", body: { jobId: to } }); applicants.reload(); jobs.reload(); }); }}>
                          <option value="">Move to…</option>
                          {list.filter((j) => j.id !== job.id).map((j) => <option key={j.id} value={j.id}>{j.general ? "Next available position" : j.title}</option>)}
                        </select>
                      )}
                      {stage === "offer" && can("admin", "hiring") && <button className="btn sm primary" onClick={() => { setHired(null); setHiring(a); }}>Hire</button>}
                      {canDelete && <button type="button" className="btn sm danger" data-delete-applicant title="Delete this applicant, to the Recycle Bin (the owner only)" onClick={() => setDeleting(a.id)}>Delete…</button>}
                    </div>
                  </div>
                ))}
              </div>
            ))}
          </div>
        </>
      )}
      {deleting && <DeleteWithHistory kind="applicant" id={deleting} onClose={() => setDeleting(null)} onDone={() => { setDeleting(null); applicants.reload(); jobs.reload(); }} />}
    </>
  );
}
