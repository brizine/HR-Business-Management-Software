import type { JobSectionShown } from "@crewdesk/shared";

/**
 * A job's posting as people read it: the title, the company (and the location and pay, when the template gives
 * them), the opening words, each section under its heading as bullets or paragraphs, and the closing line.
 * The website's Employment page draws the same thing, in the look it has always had: the title in bold at the size
 * of the words, plain lines, and bullets set in. This is Crewdesk's own (the preview and the careers page).
 */
export function JobPosting({ title, company, location, payRange, intro, sections, closing }: {
  title: string; company: string; location?: string | null; payRange?: string | null; intro: string[]; sections: JobSectionShown[]; closing?: string | null;
}) {
  return (
    <div className="job-posting">
      <h2 className="job-posting-title">{title}</h2>
      <p className="job-posting-facts">
        <span>Company: {company}</span>
        {location && <span>Location: {location}</span>}
        {payRange && <span>Pay: {payRange}</span>}
      </p>
      {intro.map((t, i) => <p key={i}>{t}</p>)}
      {sections.map((s, i) => (
        <section key={i}>
          {s.heading && <h3>{s.heading}</h3>}
          {s.list ? <ul>{s.items.map((t, k) => <li key={k}>{t}</li>)}</ul> : s.items.map((t, k) => <p key={k}>{t}</p>)}
        </section>
      ))}
      {closing && <p className="job-posting-closing">{closing}</p>}
    </div>
  );
}
