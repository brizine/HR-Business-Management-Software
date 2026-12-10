"use client";
import { use, useEffect, useState } from "react";
import { formatMoney, type ServiceSummary } from "@crewdesk/shared";
import { API_URL, api } from "@/lib/api";
import { PortalFrame } from "@/components/portal";
import { ServiceSummaryView } from "@/components/service-summary";

/**
 * The page a "your service is complete" message opens, with no sign-in: one finished service. When and where, what
 * was done and by whom (first name), what was applied, its photos, and the next service on the calendar. No prices,
 * and nothing about the account: that's the customer portal's job.
 */
export default function ServiceSummaryPage({ params }: { params: Promise<{ token: string }> }) {
  const { token } = use(params);
  const [data, setData] = useState<ServiceSummary | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => { api<ServiceSummary>(`/public/service/${token}`).then(setData, (e) => setError((e as Error).message)); }, [token]);
  useEffect(() => { if (data) document.title = `${data.company.name}: your service`; }, [data]);
  const company = data ? { ...data.company, email: null, website: null, isTest: false } : null;
  return (
    <PortalFrame company={company} question="Questions about your service?">
      {error && <div className="pt-card" role="alert"><h1 className="pt-h2">This page isn&apos;t available</h1><p className="pt-note">{error}</p></div>}
      {!data && !error && <p className="pt-note">Loading…</p>}
      {data?.bill && (
        <div className="pt-card pt-bill" data-service-bill>
          <h2 className="pt-h2" style={{ marginTop: 0 }}>Your bill: invoice {data.bill.number}</h2>
          {data.bill.dueCents > 0 ? (
            <>
              <p className="pt-note">Still to pay: <strong>{formatMoney(data.bill.dueCents)}</strong></p>
              {data.bill.payUrl
                ? <a className="pt-btn" href={data.bill.payUrl}>Pay {formatMoney(data.bill.dueCents)} online</a>
                : <p className="pt-note">Pay by check with the stub on your bill, or call us to pay by card.</p>}
            </>
          ) : <p className="pt-note">Paid. Thank you!</p>}
        </div>
      )}
      {data?.billPending && (
        <div className="pt-card pt-bill" data-service-bill>
          <h2 className="pt-h2" style={{ marginTop: 0 }}>Your bill</h2>
          <p className="pt-note">It isn&apos;t ready to pay online yet. Check back here later, or pay by check with the stub on the bill we left at your door.</p>
        </div>
      )}
      {data && <ServiceSummaryView data={data} heading="Your service is complete" photoSrc={(id) => `${API_URL}/public/service/${token}/photos/${id}`} />}
    </PortalFrame>
  );
}
