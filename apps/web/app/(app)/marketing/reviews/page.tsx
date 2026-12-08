"use client";
import Link from "next/link";
import { useState } from "react";
import type { VisitMessageOptions } from "@crewdesk/shared";
import { api } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { useAction, useApi } from "@/lib/hooks";
import { ErrorBox, PageHead } from "@/components/ui";

type Own = { id: string; name: string; enabled: boolean; kind: "simple" | "sequence" } | null;
type Home = { options: VisitMessageOptions; reviewUrl: string | null; services: { id: string; name: string }[]; automations: { reminder: Own; done: Own; review: Own } };
type Report = {
  season: string; seasons: string[]; asked: number; clicked: number; byText: number; byEmail: number;
  rows: { id: string; customerId: string; customer: string; visitId: string | null; service: string | null; serviceDate: string | null; sentAt: string; byText: boolean; byEmail: boolean; clickedAt: string | null; clicks: number }[];
};
const when = (at: string) => new Date(at).toLocaleString([], { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });

/**
 * Marketing → Reminders & Reviews: Crewdesk's three ready-made messages about a service (the day-before reminder,
 * "your service is complete", and the review request), the choices they follow, and who was asked for a review and
 * clicked the link.
 */
export default function RemindersAndReviews() {
  const { can } = useAuth();
  const admin = can("admin", "customers");
  const home = useApi<Home>("/customer-notices/options");
  const [season, setSeason] = useState("");
  const report = useApi<Report>(`/customer-notices/reviews${season ? `?season=${season}` : ""}`);
  const d = home.data, r = report.data;
  return (
    <>
      <PageHead title="Reminders & Reviews" sub="The messages Crewdesk can send about a service by itself, and who was asked for a review." />
      <ErrorBox error={home.error} />
      {d && (
        <>
          <div className="card stack" data-ready-made>
            <strong>Ready-made messages</strong>
            <p className="muted" style={{ margin: 0 }}>Each goes by the customer&apos;s preferred contact (a text, an email or both). They&apos;re yours to switch on, reword and turn off for a customer or a property, under Resources → Automations.</p>
            <table className="hw-table">
              <thead><tr><th>Message</th><th>When</th><th>Now</th><th></th></tr></thead>
              <tbody>
                {([["reminder", "9 AM the day before a work order", "automations"], ["done", "When a work order is completed", "sequences"], ["review", "The day after a work order is completed, once a season", "sequences"]] as const).map(([k, whenText, tab]) => {
                  const a = d.automations[k];
                  return a && (
                    <tr key={k} data-message={k}>
                      <td>{a.name}</td><td>{whenText}</td>
                      <td>{a.enabled ? <span className="badge ok">On</span> : <span className="badge">Off</span>}</td>
                      <td><Link href={`/automations?tab=${tab}`}>Open in Automations</Link></td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          <Choices home={d} admin={admin} onSaved={home.reload} />
        </>
      )}
      <div className="card stack" data-review-report>
        <div className="row" style={{ justifyContent: "space-between", alignItems: "center" }}>
          <strong>Review requests</strong>
          {r && r.seasons.length > 1 && (
            <select aria-label="Season" value={r.season} onChange={(e) => setSeason(e.target.value)}>{r.seasons.map((s) => <option key={s} value={s}>{s}</option>)}</select>
          )}
        </div>
        <ErrorBox error={report.error} />
        {r && (
          <>
            <div className="row" style={{ gap: 24, flexWrap: "wrap" }} data-review-numbers>
              <div><div style={{ fontSize: 24, fontWeight: 700 }}>{r.asked}</div><div className="muted">asked in {r.season}</div></div>
              <div><div style={{ fontSize: 24, fontWeight: 700 }}>{r.clicked}</div><div className="muted">clicked the link</div></div>
              <div><div style={{ fontSize: 24, fontWeight: 700 }}>{r.asked ? `${Math.round((r.clicked / r.asked) * 100)}%` : "–"}</div><div className="muted">of those asked</div></div>
              <div><div style={{ fontSize: 24, fontWeight: 700 }}>{r.byText} / {r.byEmail}</div><div className="muted">by text / by email</div></div>
            </div>
            <p className="muted" style={{ margin: 0, fontSize: 13 }}>A click means they opened your review page from the request. Whether they left a review isn&apos;t known: the review site doesn&apos;t tell Crewdesk.</p>
            {r.rows.length ? (
              <table className="hw-table">
                <thead><tr><th>Customer</th><th>After</th><th>Asked</th><th>How</th><th>Clicked</th></tr></thead>
                <tbody>
                  {r.rows.map((x) => (
                    <tr key={x.id}>
                      <td><Link href={`/customers/${x.customerId}`}>{x.customer}</Link></td>
                      <td>{x.visitId ? <Link href={`/visits/${x.visitId}`}>{x.service ?? "Work order"}</Link> : x.service ?? ""}</td>
                      <td>{when(x.sentAt)}</td>
                      <td>{[x.byText && "Text", x.byEmail && "Email"].filter(Boolean).join(" and ")}</td>
                      <td>{x.clickedAt ? `${when(x.clickedAt)}${x.clicks > 1 ? ` (${x.clicks} times)` : ""}` : <span className="muted">Not yet</span>}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            ) : <p className="muted" style={{ margin: 0 }}>Nobody has been asked in {r.season} yet.</p>}
          </>
        )}
      </div>
    </>
  );
}

function Choices({ home, admin, onSaved }: { home: Home; admin: boolean; onSaved: () => void }) {
  const [o, setO] = useState<VisitMessageOptions>(home.options);
  const [url, setUrl] = useState(home.reviewUrl ?? "");
  const [saved, setSaved] = useState(false);
  const { busy, error, run } = useAction();
  const set = (patch: Partial<VisitMessageOptions>) => { setSaved(false); setO({ ...o, ...patch }); };
  const picked = new Set(o.reviewServiceIds);
  const toggle = (id: string) => { const n = new Set(picked); if (n.has(id)) n.delete(id); else n.add(id); set({ reviewServiceIds: [...n] }); };
  return (
    <div className="card stack" data-choices>
      <strong>Choices</strong>
      <fieldset disabled={!admin || busy} className="stack" style={{ border: 0, padding: 0, margin: 0, gap: 12 }}>
        <div className="stack" style={{ gap: 4 }}>
          <label className="check"><input type="checkbox" checked={o.arrivalFromRoute} onChange={(e) => set({ arrivalFromRoute: e.target.checked })} /> <strong>Reminder:</strong> give a two-hour arrival window from the planned route</label>
          <p className="muted" style={{ margin: 0, fontSize: 13 }}>{o.arrivalFromRoute
            ? "A work order with its own appointment window says that. One without says a two-hour window around the planned arrival, when its stop is on a route by 9 AM the day before; otherwise \"during the day\". The window is the plan as it stood then: a route changed later isn't re-sent."
            : "Off: a work order with its own appointment window says that (\"between 1:00 PM and 3:00 PM\"). One without says \"during the day\"."}</p>
        </div>
        <div className="stack" style={{ gap: 4 }}>
          <label className="check"><input type="checkbox" checked={o.summaryProducts} onChange={(e) => set({ summaryProducts: e.target.checked })} /> <strong>Service summary:</strong> list the products applied</label>
          <label className="check"><input type="checkbox" checked={o.summaryNotes} onChange={(e) => set({ summaryNotes: e.target.checked })} /> <strong>Service summary:</strong> show what the crew wrote when they finished</label>
          <label className="check"><input type="checkbox" checked={o.summaryPhotos} onChange={(e) => set({ summaryPhotos: e.target.checked })} /> <strong>Service summary:</strong> show the Before, After and Proof of service photos</label>
          <p className="muted" style={{ margin: 0, fontSize: 13 }}>The summary (the page a &ldquo;service complete&rdquo; message opens, and each finished service in the customer portal) always shows the date, the address, what was done and the tech&apos;s first name; never prices. {o.summaryPhotos ? "Photos the crew labelled Before, After or Proof of service are shown; a Problem photo, or one with no label, never is." : "No photos are shown."} {o.summaryNotes ? "The crew's notes are shown word for word, so make sure they're written for the customer." : "The crew's notes stay off the page: they're written for the office."}</p>
        </div>
        <div className="stack" style={{ gap: 6 }}>
          <label className="txt-field"><span><strong>Review link</strong> <span className="muted">(your Google review page, or another)</span></span>
            <input type="url" value={url} placeholder="https://" maxLength={500} aria-label="Review link" onChange={(e) => { setSaved(false); setUrl(e.target.value); }} /></label>
          <div><strong>Ask for a review after</strong> <span className="muted">(none ticked: after any service)</span></div>
          <div className="row" style={{ gap: "4px 16px", flexWrap: "wrap" }} data-review-services>
            {home.services.map((s) => <label key={s.id} className="check"><input type="checkbox" checked={picked.has(s.id)} onChange={() => toggle(s.id)} /> {s.name}</label>)}
            {!home.services.length && <span className="muted">No services on the price list yet.</span>}
          </div>
          <p className="muted" style={{ margin: 0, fontSize: 13 }}>A customer is asked once a season (a calendar year), however many services they get. The link in the request counts the click and then opens your review page.</p>
        </div>
      </fieldset>
      <ErrorBox error={error} />
      {admin
        ? <div className="row" style={{ gap: 8 }}><button className="btn primary" disabled={busy} onClick={() => run(async () => { await api("/customer-notices/options", { method: "PUT", body: { ...o, reviewUrl: url.trim() || null } }); setSaved(true); onSaved(); })}>{busy ? "Saving…" : "Save choices"}</button>{saved && <span className="muted" role="status">Saved.</span>}</div>
        : <p className="muted" style={{ margin: 0 }}>Only a Customers &amp; billing admin can change these.</p>}
    </div>
  );
}
