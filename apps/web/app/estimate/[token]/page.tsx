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
    <PortalFrame company={data.company} hideLogo={docShowsLogo(data)} right={<a className="pt-link" href={`${API_URL}/public/estimates/${token}/pdf`} target="_blank" rel="noopener noreferrer">PDF</a>}>
      <EstimateDoc token={token} data={data} onData={setData} via={via} />
    </PortalFrame>
  );
}
