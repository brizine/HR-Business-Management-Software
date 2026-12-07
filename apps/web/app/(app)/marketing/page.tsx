"use client";
import Link from "next/link";
import { useAuth } from "@/lib/auth";
import { useApi } from "@/lib/hooks";
import { ErrorBox, PageHead } from "@/components/ui";
import { SiteFacts, PortalRequestChoices, SiteRequests, SiteSwitches, type SiteHome } from "@/components/website";
import { SiteTips } from "@/components/website-tips";

/**
 * Marketing → Website: the requests the company's public website sends in, the switch its buttons follow
 * (taking new customers, or a waiting list), the facts it shows and its Lawn Tips. Marketing's old pages (Templates,
 * Automations, Documents, Visit Forms, Text) are under Resources; the note at the bottom says so.
 */
export default function WebsitePage() {
  const { me, can } = useAuth();
  const office = can("manager", "customers");
  const home = useApi<SiteHome>(office ? "/website" : null);
  const moved: [string, string][] = [
    ...(office ? [["/templates", "Templates"], ["/automations", "Automations"], ["/docs", "Documents"], ["/visit-forms", "Visit Forms"]] as [string, string][] : []),
    ...(me?.access?.texting ? [["/texts", "Text"]] as [string, string][] : []),
  ];
  const d = home.data;
  return (
    <>
      <PageHead title="Website" sub="Requests from your website, whether it is taking new customers, the facts it shows and its lawn tips.">
        <a className="btn" href="/site-preview/" target="_blank" rel="noreferrer">See the website preview</a>
      </PageHead>
      <ErrorBox error={home.error} />
      {d && (
        <>
          <SiteSwitches home={d} onSaved={home.reload} />
          <SiteRequests home={d} onChanged={home.reload} />
          <PortalRequestChoices />
          <SiteFacts home={d} onSaved={home.reload} />
          <SiteTips />
        </>
      )}
      {moved.length > 0 && (
        <div className="card stack">
          <strong>Looking for something that used to be here?</strong>
          <p className="muted" style={{ margin: 0 }}>These pages are under <strong>Resources</strong> in the left menu now. They work exactly as before.</p>
          <div className="row" style={{ gap: 8, flexWrap: "wrap" }}>
            {moved.map(([href, label]) => <Link key={href} href={href} className="btn">{label}</Link>)}
          </div>
        </div>
      )}
    </>
  );
}
