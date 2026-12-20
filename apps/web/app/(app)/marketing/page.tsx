"use client";
import { Suspense } from "react";
import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useAuth } from "@/lib/auth";
import { useApi } from "@/lib/hooks";
import { ErrorBox, PageHead } from "@/components/ui";
import { SiteFacts, SiteRequests, SiteSwitches, type SiteHome } from "@/components/website";
import { SiteHowVisitorsAsk } from "@/components/website-settings";
import { SiteTips } from "@/components/website-tips";

type Tab = "requests" | "getting" | "shows" | "tips";
const TABS: [Tab, string][] = [["requests", "Requests"], ["getting", "Getting requests"], ["shows", "What the site shows"], ["tips", "Lawn Tips"]];

/**
 * Marketing → Website, everything about the public website in one place (Settings → Website moved here):
 * Requests (what the site sent in), Getting requests (the switches, how visitors ask, the instant estimate and the
 * service area), What the site shows (hours, towns, My Account link, company facts, job postings) and Lawn Tips.
 * The tab is in the address (?tab=…), so a link can open the right one.
 */
function Website() {
  const { can } = useAuth();
  const office = can("manager", "customers");
  const home = useApi<SiteHome>(office ? "/website" : null);
  const params = useSearchParams();
  const router = useRouter();
  const path = usePathname();
  const asked = params.get("tab");
  const tab: Tab = TABS.some(([k]) => k === asked) ? (asked as Tab) : "requests";
  const pick = (k: Tab) => router.replace(k === "requests" ? path : `${path}?tab=${k}`, { scroll: false });
  const d = home.data;
  const waiting = d?.counts.new ?? 0;
  return (
    <>
      <PageHead title="Website" sub="Requests from your website, how visitors ask for service, what the site shows and its lawn tips.">
        <a className="btn" href="/site-preview/" target="_blank" rel="noreferrer">See the website preview</a>
      </PageHead>
      {!office ? (
        <p className="muted">Only managers in Customers &amp; billing can see the website&apos;s requests and settings.</p>
      ) : (
        <>
          <div className="tabs" role="tablist" aria-label="Website" style={{ marginBottom: 16 }} data-site-tabs>
            {TABS.map(([k, label]) => (
              <button key={k} type="button" role="tab" aria-selected={tab === k} data-site-tab={k} onClick={() => pick(k)}>
                {label}{k === "requests" && waiting > 0 ? ` (${waiting})` : ""}
              </button>
            ))}
          </div>
          <ErrorBox error={home.error} />
          {d && tab === "requests" && <SiteRequests home={d} onChanged={home.reload} />}
          {d && tab === "getting" && (
            <>
              <SiteSwitches home={d} onSaved={home.reload} />
              <SiteHowVisitorsAsk />
            </>
          )}
          {d && tab === "shows" && (
            <>
              <SiteFacts home={d} onSaved={home.reload} />
              <div className="card row" style={{ justifyContent: "space-between" }} data-site-jobs>
                <div>
                  <strong>Job postings (Employment page)</strong>
                  <div className="muted">The website&apos;s Employment page lists the job templates switched on under Hiring, with the application form.</div>
                </div>
                <Link className="btn" href="/hiring">Open Hiring</Link>
              </div>
            </>
          )}
          {tab === "tips" && <SiteTips />}
        </>
      )}
    </>
  );
}

export default function WebsitePage() {
  return <Suspense><Website /></Suspense>;
}
