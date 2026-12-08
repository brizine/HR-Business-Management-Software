"use client";
import { use, useEffect, useState } from "react";
import { GENERAL_JOB_BUTTON, checkApplication, type FormAnswers, type FormDef, type FormSignature, type FormSignatures } from "@crewdesk/shared";
import { api } from "@/lib/api";
import { useAction } from "@/lib/hooks";
import { ErrorBox, formValues } from "@/components/ui";
import { FormView } from "@/components/visit-forms";
import { phoneInput } from "@/lib/phone-input";

interface PublicJob {
  id: string; title: string; department: string | null; location: string | null; description: string; payRange: string | null;
  requirements: string[]; application: FormDef; statement: string;
}

/** The job's employment application: who is applying, the template's questions, the statement and the signature. */
function Application({ job, onDone, onCancel }: { job: PublicJob; onDone: () => void; onCancel: () => void }) {
  const [answers, setAnswers] = useState<FormAnswers>({});
  const [signature, setSignature] = useState<FormSignature | null>(null);
  const [signatures, setSignatures] = useState<FormSignatures>({});
  /** Once sending has been tried, what is still needed shows, and follows what is filled in. */
  const [tried, setTried] = useState(false);
  const { busy, error, run } = useAction();
  const missing = tried ? checkApplication(job.application, { answers, signature, signatures }).missing : [];
  return (
    <form className="stack job-apply" onSubmit={(e) => {
      e.preventDefault();
      const { firstName, lastName, email, phone } = formValues(e.currentTarget);
      setTried(true);
      if (checkApplication(job.application, { answers, signature, signatures }).missing.length) return;
      run(async () => { await api(`/public/jobs/${job.id}/apply`, { body: { firstName, lastName, email, phone, application: { answers, signature, signatures } } }); onDone(); });
    }}>
      <h3 style={{ marginBottom: 0 }}>Employment Application</h3>
      <div className="formgrid">
        <label>First name<input name="firstName" required autoComplete="given-name" /></label>
        <label>Last name<input name="lastName" required autoComplete="family-name" /></label>
        <label>Email<input name="email" type="email" required autoComplete="email" /></label>
        <label>Phone<input name="phone" {...phoneInput} autoComplete="tel" /></label>
      </div>
      <FormView def={job.application} answers={answers} signature={signature} signatures={signatures} onAnswers={setAnswers} onSignature={setSignature} onSignatures={setSignatures}
        before={<p className="job-statement">{job.statement}</p>} />
      {missing.length > 0 && <div className="hwf-error" role="alert">Still needed: {missing.join("; ")}</div>}
      <ErrorBox error={error} />
      <div className="row">
        <button className="btn primary" disabled={busy}>{busy ? "Sending…" : "Sign and submit application"}</button>
        <button type="button" className="btn" onClick={onCancel}>Cancel</button>
      </div>
    </form>
  );
}

/** Public job board a business can link from its website: the job templates switched on under Hiring. */
export default function Careers({ params }: { params: Promise<{ companyId: string }> }) {
  const { companyId } = use(params);
  const [data, setData] = useState<{ company: { name: string }; jobs: PublicJob[]; general: PublicJob | null; error?: boolean } | null>(null);
  const [applyTo, setApplyTo] = useState<string | null>(null);
  const [applied, setApplied] = useState<string[]>([]);

  useEffect(() => {
    api(`/public/${companyId}/jobs`).then(setData, () => setData({ error: true } as never));
  }, [companyId]);

  if (!data) return null;
  if (data.error) return <div className="authwrap"><p>This careers page is not available.</p></div>;
  const done = (id: string) => { setApplied([...applied, id]); setApplyTo(null); };
  const general = data.general;

  return (
    <div style={{ maxWidth: 760, margin: "0 auto", padding: "32px 16px" }}>
      <h1>Careers at {data.company.name}</h1>
      <p className="muted">{data.jobs.length} open position{data.jobs.length === 1 ? "" : "s"}</p>
      {data.jobs.map((j) => (
        <div className="card" key={j.id}>
          <h2>{j.title}</h2>
          <div className="muted">{[j.department, j.location, j.payRange].filter(Boolean).join(" · ")}</div>
          {j.description && <p style={{ whiteSpace: "pre-wrap" }}>{j.description}</p>}
          {j.requirements.length > 0 && (
            <>
              <p><strong>Requirements for Employment:</strong></p>
              <ul>{j.requirements.map((r, i) => <li key={i}>{r}</li>)}</ul>
            </>
          )}
          {applied.includes(j.id) ? <p><strong>Thank you. We have received your application.</strong></p>
            : applyTo === j.id ? <Application job={j} onDone={() => done(j.id)} onCancel={() => setApplyTo(null)} />
            : <button className="btn primary" onClick={() => setApplyTo(j.id)}>Apply</button>}
        </div>
      ))}
      {(general || !data.jobs.length) && (
        <div className="card">
          {!data.jobs.length
            ? <p>All of our positions are currently filled.{general ? ` To be in line for the next available position, use the ${GENERAL_JOB_BUTTON} button below.` : " Please check back."}</p>
            : <p>Not the position for you? Use the {GENERAL_JOB_BUTTON} button below to be in line for the next one.</p>}
          {general && (applied.includes(general.id) ? <p><strong>Thank you. We have received your application.</strong></p>
            : applyTo === general.id ? <Application job={general} onDone={() => done(general.id)} onCancel={() => setApplyTo(null)} />
            : <button className="btn primary" onClick={() => setApplyTo(general.id)}>{GENERAL_JOB_BUTTON}</button>)}
        </div>
      )}
    </div>
  );
}
