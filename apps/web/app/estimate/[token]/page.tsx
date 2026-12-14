"use client";
import { use, useEffect, useState } from "react";
import { API_URL, api } from "@/lib/api";
import { PortalFrame } from "@/components/portal";
import { EstimateDoc, docShowsLogo, type EstimateData } from "@/components/estimate-doc";

/**
 * The customer's estimate link (from the email or text): see it, choose options, and accept, decline or ask for
 * changes. No sign-in. A prepay offer has two choices instead: Accept (prepay now with the discount) or Pay As We
 * Go. It looks the way its layout says; a link from a text (?v=t) opens with its text layout.
 */
export default function EstimatePage({ params }: { params: Promise<{ token: string }> }) {
  const { token } = use(params);
  const [data, setData] = useState<EstimateData | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [via, setVia] = useState<"email" | "text">("email");
  // On the pages after an answer (thank you, the card page…) the design isn't drawn, so the top bar shows the logo.
  const [onPage, setOnPage] = useState(false);
  useEffect(() => {
    const url = new URL(window.location.href);
    const v = url.searchParams.get("v") === "t" ? "text" : "email";
    setVia(v);
    const q = v === "text" ? "?v=t" : "";
    // Back from a bank or card check that needed its own page: record how the payment went.
    const pi = url.searchParams.get("payment_intent");
    if (pi) {
      for (const k of ["payment_intent", "payment_intent_client_secret", "redirect_status"]) url.searchParams.delete(k);
      window.history.replaceState(window.history.state, "", url.pathname + url.search);
      api<EstimateData>(`/public/estimates/${token}/deposit/confirm${q}`, { body: { paymentIntentId: pi } }).then(setData, () => api<EstimateData>(`/public/estimates/${token}${q}`).then(setData, (e) => setError((e as Error).message)));
      return;
    }
    api<EstimateData>(`/public/estimates/${token}${q}`).then(setData, (e) => setError((e as Error).message));
  }, [token]);
  if (error) return <PortalFrame company={null}><div className="pt-card"><h1 className="pt-h1">Estimate Not Found</h1><p className="pt-note bad">{error}</p></div></PortalFrame>;
  if (!data) return <PortalFrame company={null}><p className="pt-muted">Loading…</p></PortalFrame>;
  return (
    <PortalFrame company={data.company} hideLogo={docShowsLogo(data) && !onPage} right={<a className="pt-link" href={`${API_URL}/public/estimates/${token}/pdf`} target="_blank" rel="noopener noreferrer">PDF</a>}>
      {data.instant && !onPage && <InstantNote token={token} data={data} onData={setData} via={via} />}
      <EstimateDoc token={token} data={data} onData={setData} via={via} onPage={setOnPage} />
    </PortalFrame>
  );
}

/**
 * The website's instant estimate: the price is from the lawn they shaded, and measurements are checked before any
 * service is scheduled. "Email me this estimate" sends them a copy (the office's estimate email, with the PDF and link).
 */
function InstantNote({ token, data, onData, via }: { token: string; data: EstimateData; onData: (d: EstimateData) => void; via: "email" | "text" }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const i = data.instant!;
  return (
    <div className="pt-card" data-instant-note style={{ marginBottom: 12 }}>
      <p style={{ margin: 0 }}>
        {i.verified ? "Your price is based on your lawn's size, which we have checked." : "Your price is based on the lawn you shaded. All measurements are verified before any service is scheduled."}
      </p>
      {i.canEmail && (i.emailed
        ? <p className="pt-muted" style={{ margin: "8px 0 0" }} data-instant-emailed>We emailed you a copy of this estimate.</p>
        : <div className="pt-actions" style={{ marginTop: 10 }}>
            <button type="button" className="pt-btn" disabled={busy} data-email-me onClick={async () => {
              setBusy(true); setError(null);
              try { onData(await api<EstimateData>(`/public/estimates/${token}/email-me${via === "text" ? "?v=t" : ""}`, { method: "POST" })); }
              catch (e) { setError((e as Error).message); }
              finally { setBusy(false); }
            }}>{busy ? "Sending…" : "Email me this estimate"}</button>
          </div>)}
      {error && <p className="pt-note bad" role="alert" style={{ margin: "8px 0 0" }}>{error}</p>}
    </div>
  );
}
