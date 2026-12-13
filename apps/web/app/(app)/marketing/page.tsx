"use client";
import Link from "next/link";
import { useAuth } from "@/lib/auth";
import { useApi } from "@/lib/hooks";
import { ErrorBox, PageHead } from "@/components/ui";
import { SiteFacts, SiteRequests, SiteSwitches, type SiteHome } from "@/components/website";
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
        <Link className="btn" href="/settings/website">Website settings</Link>
      </PageHead>
      <ErrorBox error={home.error} />
      {d && (
        <>
          <SiteSwitches home={d} onSaved={home.reload} />
          <SiteRequests home={d} onChanged={home.reload} />
          <div className="card row" style={{ justifyContent: "space-between" }} data-portal-requests-moved>
            <div>
              <strong>Requests from the Customer Portal</strong>
              <div className="muted">Which services customers can ask for in their portal, whether they see prices, the guarantee, and whether plain requests go straight on the waiting list.</div>
            </div>
            <Link className="btn" href="/settings/defaults#portalRequests">Settings → Company Defaults</Link>
          </div>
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
