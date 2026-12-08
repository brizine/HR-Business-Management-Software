"use client";
import Link from "next/link";
import { useMemo, useState } from "react";
import {
  APPLICANT_STAGES, APPLICATION_FIELD_TYPES, APPLICATION_STATEMENT, EMPLOYMENT_TYPES, GENERAL_JOB_BUTTON, JOB_STARTERS, PAY_TYPES, applicationDef, applicationStatement, cleanFormDef,
  designId, formatPhone, isInactive, jobParagraphs, newFormSection, newJobSections, shownSections, standardApplication, type FormDef, type JobSection,
} from "@crewdesk/shared";
import { API_URL, api } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { useAction, useApi } from "@/lib/hooks";
import { Badge, Empty, ErrorBox, PageHead, formValues } from "@/components/ui";
import { InviteResult } from "@/components/invite-result";
import { HwToggle } from "@/components/automation-bits";
import { Icon } from "@/components/icons";
import { JobPosting } from "@/components/job-posting";
import { FormPreview, FormQuestions } from "@/components/visit-forms";
import { LabeledSelect, MenuSelect, useMenus } from "@/components/menu-select";
import { useMenuData } from "@/lib/menus";
import { phoneInput } from "@/lib/phone-input";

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
  sections: JobSection[]; closing: string; application: FormDef | null; statement: string | null; general: boolean; applicants: number; fresh: number;
}

/** The same questions, whatever order their keys were typed in. */
const sameDef = (a: FormDef, b: FormDef) => JSON.stringify(applicationDef(a)) === JSON.stringify(applicationDef(b));
const day = (iso: string) => new Date(iso).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" });
const SOURCE: Record<string, string> = { website: "on the website", careers: "on the careers page", office: "added by the office" };

/**
 * A job template as it's written: its posting (the title, the opening words, sections under their own headings and
 * a closing line) and its employment application (the standard questions until they're changed here). The "next
 * available position" line has only the application.
 */
function TemplateEditor({ template, company, onClose, onSaved }: { template: Template | null; company: string; onClose: () => void; onSaved: (t: Template) => void }) {
  const menus = useMenus();
  const { busy, error, run } = useAction();
  const general = !!template?.general;
  const [title, setTitle] = useState(template?.title ?? "");
  const [department, setDepartment] = useState(template?.department ?? "");
  const [location, setLocation] = useState(template?.location ?? "");
  const [payRange, setPayRange] = useState(template?.payRange ?? "");
  const [description, setDescription] = useState(template?.description ?? "");
  const [sections, setSections] = useState<JobSection[]>(() => (template?.sections?.length ? template.sections : newJobSections()));
  const [closing, setClosing] = useState(template?.closing ?? "");
  const [posting, setPosting] = useState(false);
  const setSection = (id: string, patch: Partial<JobSection>) => setSections((all) => all.map((s) => (s.id === id ? { ...s, ...patch } : s)));
  const moveSection = (i: number, by: number) => setSections((all) => { const j = i + by; if (j < 0 || j >= all.length) return all; const next = [...all]; [next[i], next[j]] = [next[j], next[i]]; return next; });
  const [def, setDef] = useState<FormDef>(() => template?.application ?? standardApplication());
  const [statement, setStatement] = useState(template?.statement ?? APPLICATION_STATEMENT);
  const [preview, setPreview] = useState(false);
  const standard = useMemo(() => sameDef(def, standardApplication()), [def]);
  const asked = useMemo(() => applicationDef(cleanFormDef(def)), [def]);
  const start = (key: string) => { const s = JOB_STARTERS.find((x) => x.key === key); if (s) { setTitle(s.title); setDescription(s.description); setSections(s.sections.map((x) => ({ ...x }))); setClosing(s.closing); } };

  const save = () => run(async () => {
    const body = {
      ...(general ? {} : { title: title.trim(), department: department || undefined, location: location.trim() || undefined, payRange: payRange.trim() || undefined, description, sections: sections.filter((s) => s.heading.trim() || s.text.trim()), closing }),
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
          <p className="muted" style={{ margin: 0 }}>What the website shows for this job, in this order: the title in bold, <strong>Company: {company}</strong>, the opening words, each section under its heading, the closing line, then the Apply Now! button.</p>
          <label>Opening words
            <textarea name="description" rows={5} placeholder="A few sentences about the job. Leave a blank line between paragraphs." value={description} onChange={(e) => setDescription(e.target.value)} />
          </label>
          {sections.map((s, i) => (
            <div className="job-section" key={s.id} data-section={s.id}>
              <div className="job-section-head">
                <input type="text" aria-label="Section heading" placeholder="Heading, for example Job Responsibilities" maxLength={120} value={s.heading} onChange={(e) => setSection(s.id, { heading: e.target.value })} />
                <button type="button" className="hw-icon-btn" title="Move up" aria-label="Move section up" disabled={i === 0} onClick={() => moveSection(i, -1)}>↑</button>
                <button type="button" className="hw-icon-btn" title="Move down" aria-label="Move section down" disabled={i === sections.length - 1} onClick={() => moveSection(i, 1)}>↓</button>
                <button type="button" className="hw-icon-btn danger" title="Remove section" aria-label={`Remove section ${s.heading || i + 1}`} onClick={() => setSections((all) => all.filter((x) => x.id !== s.id))}><Icon name="trash" size={15} /></button>
              </div>
              <textarea aria-label={`${s.heading || "Section"} words`} rows={s.list ? 7 : 4} placeholder={s.list ? "One bullet to a line" : "A paragraph. Leave a blank line to start another."} value={s.text} onChange={(e) => setSection(s.id, { text: e.target.value })} />
              <label className="check"><input type="checkbox" checked={s.list} onChange={(e) => setSection(s.id, { list: e.target.checked })} /> Show as bullets, one to a line (untick for a paragraph)</label>
            </div>
          ))}
          <div className="row">
            <button type="button" className="btn hw-and" disabled={sections.length >= 12} onClick={() => setSections((all) => [...all, { id: designId(), heading: "", list: true, text: "" }])}><Icon name="plus" size={14} /> Add Section</button>
            <button type="button" className="btn hw-and" aria-expanded={posting} onClick={() => setPosting(!posting)}><Icon name="search" size={14} /> {posting ? "Hide the posting" : "Preview the posting"}</button>
          </div>
          <label>Closing line
            <input name="closing" maxLength={500} placeholder="For example: Join our team and help us make lawns look their best!" value={closing} onChange={(e) => setClosing(e.target.value)} />
          </label>
          {posting && (
            <div className="job-preview" aria-label="The posting as the website shows it">
              <JobPosting title={title || "Job title"} company={company} location={location.trim()} payRange={payRange.trim()} intro={jobParagraphs(description)} sections={shownSections(sections)} closing={closing.trim()} />
            </div>
          )}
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
          <button type="button" className="btn hw-and" onClick={() => setPreview(true)}><Icon name="search" size={14} /> Preview</button>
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
        <button type="button" className="btn primary" disabled={busy || (!general && !title.trim())} onClick={save}>{busy ? "Saving…" : template ? "Save" : "Save Template"}</button>
        <button type="button" className="btn" onClick={onClose}>Cancel</button>
        {!template && <span className="muted">It starts switched off: switch it on from the list when you&apos;re hiring for it.</span>}
      </div>
      {preview && (
        <FormPreview title="Application Preview" name={`Employment Application: ${general ? "Next available position" : title || "New job"}`} def={asked} onClose={() => setPreview(false)}
          before={<p className="job-statement">{applicationStatement(statement, company)}</p>} />
      )}
    </div>
  );
}

export default function Hiring() {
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
  const staff = useApi<any[]>(can("admin", "people") ? "/employees" : null);

  const list = jobs.data ?? [];
  const general = list.find((j) => j.general);
  const on = list.filter((j) => !j.general && j.status === "open");
  const sw = (j: Template, to: boolean) => jobAction.run(async () => { await api(`/jobs/${j.id}`, { method: "PATCH", body: { status: to ? "open" : "closed" } }); await jobs.reload(); });
  const remove = (j: Template) => { if (window.confirm(`Delete the ${j.title} template?`)) jobAction.run(async () => { await api(`/jobs/${j.id}`, { method: "DELETE" }); if (jobId === j.id) setJobId(null); await jobs.reload(); }); };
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
                    </div>
                  </div>
                ))}
              </div>
            ))}
          </div>
        </>
      )}
    </>
  );
}
