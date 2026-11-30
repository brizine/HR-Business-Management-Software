"use client";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { api } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { useAction, useApi } from "@/lib/hooks";
import { Empty, ErrorBox, PageHead } from "@/components/ui";
import { TemplatesTabs } from "@/components/templates-tabs";
import type { SavedLayout } from "@/components/estimate-layout-editor";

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
  const setDefault = (l: SavedLayout, which: "email" | "text", on: boolean) => act.run(async () => { await api(`/estimate-layouts/${l.id}/default`, { method: "PUT", body: { for: which, on } }); list.reload(); });
  const noEmail = !(list.data ?? []).some((l) => l.isDefault), noText = !(list.data ?? []).some((l) => l.isTextDefault);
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
              <thead><tr><th>Layout</th><th>Default for email</th><th>Default for text</th><th>In use</th><th /></tr></thead>
              <tbody>{list.data.map((l) => (
                <tr key={l.id}>
                  <td><Link href={`/estimate-layouts/${l.id}`}><strong>{l.name}</strong></Link></td>
                  <td><label className="check"><input type="checkbox" checked={l.isDefault} disabled={act.busy} onChange={(e) => setDefault(l, "email", e.target.checked)} /> {l.isDefault ? "Default" : ""}</label></td>
                  <td><label className="check"><input type="checkbox" checked={l.isTextDefault} disabled={act.busy} onChange={(e) => setDefault(l, "text", e.target.checked)} /> {l.isTextDefault ? "Default" : ""}</label></td>
                  <td>{l.uses ? `${l.uses} template${l.uses === 1 ? "" : "s"}, offer${l.uses === 1 ? "" : "s"} or open estimate${l.uses === 1 ? "" : "s"}` : <span className="muted">—</span>}</td>
                  <td className="row" style={{ justifyContent: "flex-end" }}>
                    <Link className="btn" href={`/estimate-layouts/${l.id}`}>Edit</Link>
                    <button className="btn" disabled={act.busy} onClick={() => act.run(async () => { const c = await api<SavedLayout>(`/estimate-layouts/${l.id}/copy`, { method: "POST" }); router.push(`/estimate-layouts/${c.id}`); })}>Copy</button>
                    <button className="btn danger" disabled={act.busy} onClick={() => confirm(`Delete the layout ${l.name}?${l.uses ? " Whatever uses it goes back to the default." : ""}`) && act.run(async () => { await api(`/estimate-layouts/${l.id}`, { method: "DELETE" }); list.reload(); })}>Delete</button>
                  </td>
                </tr>
              ))}</tbody>
            </table>
          </div>
        ) : list.data ? <Empty>No layouts yet: estimates use Crewdesk&apos;s standard look. Make one to add your logo, change the order, add your own text, or make one for texts on a phone.</Empty> : null}
        {list.data && list.data.length > 0 && (noEmail || noText) && <p className="muted" style={{ margin: "10px 0 0", fontSize: 13 }}>{noEmail && noText ? "No defaults set" : noEmail ? "No default for email" : "No default for text (texts use the email one)"}: anything without its own layout uses {noEmail ? "Crewdesk's standard look" : "the email default"}.</p>}
      </div>
    </>
  );
}
