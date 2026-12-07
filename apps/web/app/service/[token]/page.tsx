"use client";
import { use, useEffect, useState } from "react";
import type { ServiceSummary } from "@crewdesk/shared";
import { api } from "@/lib/api";
import { PortalFrame } from "@/components/portal";

const longDate = (d: string) => new Date(`${d.slice(0, 10)}T12:00:00Z`).toLocaleDateString("en-US", { weekday: "long", month: "long", day: "numeric", year: "numeric", timeZone: "UTC" });

/**
 * The page a "your service is complete" message opens, with no sign-in: one finished service. When and where, what
 * was done and by whom (first name), what was applied, and the next service on the calendar. No prices, and nothing
 * about the account: that's the customer portal's job.
 */
export default function ServiceSummaryPage({ params }: { params: Promise<{ token: string }> }) {
  const { token } = use(params);
  const [data, setData] = useState<ServiceSummary | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => { api<ServiceSummary>(`/public/service/${token}`).then(setData, (e) => setError((e as Error).message)); }, [token]);
  useEffect(() => { if (data) document.title = `${data.company.name}: your service`; }, [data]);
  const company = data ? { ...data.company, email: null, website: null, isTest: false } : null;
  return (
    <PortalFrame company={company} question={data?.company.canText ? "Questions about your service? Call or text us." : "Questions about your service?"}>
      {error && <div className="pt-card" role="alert"><h1 className="pt-h2">This page isn&apos;t available</h1><p className="pt-note">{error}</p></div>}
      {!data && !error && <p className="pt-note">Loading…</p>}
      {data && (
        <>
          <div className="pt-card" data-service-summary>
            <h1 className="pt-h2">Your service is complete</h1>
            <p style={{ margin: "0 0 4px" }}><strong>{longDate(data.completedOn)}</strong>{data.completedTime ? <span className="muted"> · finished at {data.completedTime}</span> : null}</p>
            {data.address && <p style={{ margin: "0 0 4px" }}>{data.address}</p>}
            {data.by && <p className="pt-note" style={{ margin: 0 }}>Serviced by {data.by}</p>}
          </div>
          <div className="pt-card" data-what-was-done>
            <h2 className="pt-h2">What we did</h2>
            <p style={{ margin: "0 0 6px" }}><strong>{data.title}</strong></p>
            {data.services.length > 0 && <ul style={{ margin: 0, paddingLeft: 20 }}>{data.services.map((s, i) => <li key={i}>{s}</li>)}</ul>}
          </div>
          {data.products && data.products.length > 0 && (
            <div className="pt-card" data-products>
              <h2 className="pt-h2">What we applied</h2>
              <ul style={{ margin: 0, paddingLeft: 20 }}>
                {data.products.map((p, i) => <li key={i}>{p.name}{p.area ? <span className="muted"> · {p.area}</span> : null}{p.targets ? <span className="muted"> · for {p.targets}</span> : null}</li>)}
              </ul>
            </div>
          )}
          {data.notes && (
            <div className="pt-card" data-notes>
              <h2 className="pt-h2">Notes from your technician</h2>
              <p style={{ margin: 0, whiteSpace: "pre-wrap" }}>{data.notes}</p>
            </div>
          )}
          {data.next && (
            <div className="pt-card" data-next>
              <h2 className="pt-h2">Your next service</h2>
              <p style={{ margin: 0 }}>{data.next.title}: <strong>{longDate(data.next.date)}</strong></p>
              <p className="pt-note" style={{ margin: "4px 0 0" }}>The day can move with the weather. We&apos;ll let you know if it does.</p>
            </div>
          )}
        </>
      )}
    </PortalFrame>
  );
}
