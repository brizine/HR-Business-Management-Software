"use client";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { api } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { useAction, useApi } from "@/lib/hooks";
import { Empty, ErrorBox, PageHead } from "@/components/ui";
import { TemplatesTabs } from "@/components/templates-tabs";
import type { SavedLayout } from "@/components/estimate-layout-editor";
import { TO_BIN } from "@/lib/bin";

/**
 * Resources → Templates → Estimate Layouts: how estimates look on the customer's page and the PDF. Make as many as you need, pick
 * them for email and for text on templates, estimates and prepay offers, and set the defaults here.
 */
export default function EstimateLayoutsPage() {
  const { can } = useAuth();
  const router = useRouter();
  const list = useApi<SavedLayout[]>(can("manager", "customers") ? "/estimate-layouts" : null);
  const act = useAction();
  if (!can("manager", "customers")) return <><PageHead title="Estimate Layouts" /><p className="muted">Estimate layouts need Customers &amp; billing access.</p></>;
  const setDefault = (l: SavedLayout, which: "email" | "text" | "offerEmail" | "offerText", on: boolean) => act.run(async () => { await api(`/estimate-layouts/${l.id}/default`, { method: "PUT", body: { for: which, on } }); list.reload(); });
  const rows = list.data ?? [];
  const noEmail = !rows.some((l) => l.isDefault), noText = !rows.some((l) => l.isTextDefault);
  const noOffer = !rows.some((l) => l.isOfferDefault) && !rows.some((l) => l.isOfferTextDefault);
  const tick = (l: SavedLayout, key: "isDefault" | "isTextDefault" | "isOfferDefault" | "isOfferTextDefault", which: "email" | "text" | "offerEmail" | "offerText", label: string) => (
    <td><label className="check"><input type="checkbox" aria-label={`${label}: ${l.name}`} checked={l[key]} disabled={act.busy} onChange={(e) => setDefault(l, which, e.target.checked)} /> {l[key] ? "Default" : ""}</label></td>
  );
  return (
    <>
      <PageHead title="Estimate Layouts" sub="How estimates look on the page the customer opens and on the PDF: the logo, what's at the top, the order of the sections, headings, your own text, color and font. Pick one for email and one for text on each template, estimate and prepay offer.">
        <Link className="btn primary" href="/estimate-layouts/new">New Layout</Link>
      </PageHead>
      <TemplatesTabs current="layouts" />
      <ErrorBox error={list.error || act.error} />
      <div className="card">
        {list.data?.length ? (
          <div className="tablewrap">
            <table>
              <thead>
                <tr><th rowSpan={2}>Layout</th><th colSpan={2}>Default for estimates</th><th colSpan={2}>Default for prepay offers</th><th rowSpan={2}>In use</th><th rowSpan={2} /></tr>
                <tr><th>Email</th><th>Text</th><th>Email</th><th>Text</th></tr>
              </thead>
              <tbody>{list.data.map((l) => (
                <tr key={l.id}>
                  <td><Link href={`/estimate-layouts/${l.id}`}><strong>{l.name}</strong></Link></td>
                  {tick(l, "isDefault", "email", "Default for estimates by email")}
                  {tick(l, "isTextDefault", "text", "Default for estimates by text")}
                  {tick(l, "isOfferDefault", "offerEmail", "Default for prepay offers by email")}
                  {tick(l, "isOfferTextDefault", "offerText", "Default for prepay offers by text")}
                  <td>{l.uses ? `${l.uses} template${l.uses === 1 ? "" : "s"}, offer${l.uses === 1 ? "" : "s"} or open estimate${l.uses === 1 ? "" : "s"}` : <span className="muted">—</span>}</td>
                  <td className="row" style={{ justifyContent: "flex-end" }}>
                    <Link className="btn" href={`/estimate-layouts/${l.id}`}>Edit</Link>
                    <button className="btn" disabled={act.busy} onClick={() => act.run(async () => { const c = await api<SavedLayout>(`/estimate-layouts/${l.id}/copy`, { method: "POST" }); router.push(`/estimate-layouts/${c.id}`); })}>Copy</button>
                    <button className="btn danger" disabled={act.busy} onClick={() => confirm(`Delete the layout ${l.name}?${l.uses ? " Whatever uses it goes back to the default." : ""} ${TO_BIN}`) && act.run(async () => { await api(`/estimate-layouts/${l.id}`, { method: "DELETE" }); list.reload(); })}>Delete</button>
                  </td>
                </tr>
              ))}</tbody>
            </table>
          </div>
        ) : list.data ? <Empty>No layouts yet: estimates use Crewdesk&apos;s standard look. Make one to add your logo, change the order, add your own text, or make one for texts on a phone.</Empty> : null}
        {list.data && list.data.length > 0 && (noEmail || noText) && <p className="muted" style={{ margin: "10px 0 0", fontSize: 13 }}>{noEmail && noText ? "No defaults set" : noEmail ? "No default for email" : "No default for text (texts use the email one)"}: anything without its own layout uses {noEmail ? "Crewdesk's standard look" : "the email default"}.</p>}
        {list.data && list.data.length > 0 && <p className="muted" style={{ margin: "6px 0 0", fontSize: 13 }}>{noOffer
          ? "No defaults for prepay offers: an offer without its own layout uses the estimates' defaults."
          : "Prepay offers use their own defaults (an offer by text with no text default uses its email layout); an offer, or its template, can still pick its own layout."}</p>}
      </div>
    </>
  );
}
