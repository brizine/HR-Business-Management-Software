"use client";
import Link from "next/link";
import { useEffect, useState } from "react";
import { useParams, useRouter } from "next/navigation";
import { formatMoney } from "@crewdesk/shared";
import { api } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { useAction, useApi } from "@/lib/hooks";
import { Empty, ErrorBox, PageHead, Stat } from "@/components/ui";
import { day } from "@/components/level-billing";
import { OFFER_STATES, OfferForm, type Offer, type OfferEstimate } from "@/components/prepay-offers";
import { useManyAsk } from "@/components/text-agreement";
import { TO_BIN } from "@/lib/bin";

type Pick = {
  customerId: string; customer: string; propertyId: string; address: string; lawnSqFt: number | null; totalCents: number; prepayCents: number; via: string[];
  /** Whether they agreed to texts (asked about before the offer is texted to anyone who hasn't). */
  textAgreed?: boolean;
  /** What's quoted at the top (their packages renewed, or the template's); add-ons left off because they have them. */
  program: string[]; leftOff: string[];
  /** Optional add-ons left off because the property has no size for their part of the lawn (no back yard, say). */
  noSize?: string[];
  /** Can't go (already sent, Do not renew, no next season's package, no lawn size); `problem` says why. */
  blocked: boolean; problem: string | null;
};
const VIEWS = [["all", "All"], ["prepaid", "Prepaid"], ["pay_as_we_go", "Pay As We Go"], ["waiting", "Waiting"], ["not_sent", "Not Sent"], ["expired", "Ended"]] as const;
/** These can't go: the server skips them. */
const blocked = (p: Pick) => p.blocked;

/** One prepay offer: who gets it (picked by tag or package, each priced for their lawn), sending it, and how it's going. */
export default function PrepayOfferPage() {
  const { id } = useParams<{ id: string }>();
  const router = useRouter();
  const { can } = useAuth();
  const o = useApi<Offer>(can("manager", "customers") ? `/prepay-offers/${id}` : null);
  const [editing, setEditing] = useState(false);
  const [view, setView] = useState<(typeof VIEWS)[number][0]>("all");
  const act = useAction();
  const reload = o.reload;
  // While it's sending, check back every couple of seconds.
  useEffect(() => {
    if (!o.data?.sending) return;
    const t = setInterval(() => reload(), 2000);
    return () => clearInterval(t);
  }, [o.data?.sending, reload]);
  if (!can("manager", "customers")) return <><PageHead title="Prepay Offer" /><p className="muted">Prepay offers need Customers &amp; billing access.</p></>;
  const v = o.data;
  if (!v) return <><PageHead title="Prepay Offer" /><ErrorBox error={o.error} /></>;
  const rows = v.estimates.filter((e) => view === "all" || e.state === view);
  const count = (s: string) => v.estimates.filter((e) => s === "all" || e.state === s).length;
  return (
    <>
      <PageHead title={v.name}
        sub={<>For {v.seasonYear} · prepay and save {v.savings} · ends {day(v.deadline)} · prepaying adds the tag <span className="badge">{v.tagName}</span></>}>
        {!editing && <button className="btn" onClick={() => setEditing(true)}>Edit</button>}
        {!v.estimates.length && <button className="btn danger" disabled={act.busy} onClick={() => confirm(`Delete ${v.name}? Nothing has been sent from it. ${TO_BIN}`) && act.run(async () => { await api(`/prepay-offers/${v.id}`, { method: "DELETE" }); router.push("/prepay-offers"); })}>Delete</button>}
      </PageHead>
      {editing && <OfferForm offer={v} onDone={() => { setEditing(false); reload(); }} onCancel={() => setEditing(false)} />}
      <ErrorBox error={act.error || o.error} />
      {v.sending && <p className="notice" role="status">Sending… The list below fills in as they go.</p>}
      {v.expired && <p className="notice warn">This offer ended on {day(v.deadline)}. Its estimates can&apos;t be accepted online anymore. To keep it going, Edit it and pick a later deadline.</p>}
      <div className="stats">
        <Stat label="Sent" value={v.counts.sent} />
        <Stat label="Opened" value={v.counts.viewed} />
        <Stat label="Prepaid" value={v.counts.prepaid} tone={v.counts.prepaid ? "ok" : undefined} />
        <Stat label="Pay As We Go" value={v.counts.payAsWeGo} />
        <Stat label="Waiting" value={v.counts.waiting} tone={v.counts.waiting ? "warn" : undefined} />
        <Stat label="Prepaid so far" value={formatMoney(v.money.prepaidCents)} />
        <Stat label="Pay as we go (season)" value={formatMoney(v.money.payAsWeGoCents)} />
      </div>
      {!v.expired && <SendBox offer={v} onSent={reload} />}
      {(v.problems.length > 0 || v.counts.notSent > 0) && (
        <div className="card stack">
          <div className="row" style={{ justifyContent: "space-between" }}>
            <h2 style={{ fontSize: 16, margin: 0 }}>Couldn&apos;t Send</h2>
            {v.counts.notSent > 0 && !v.expired && <button className="btn" disabled={act.busy || v.sending} onClick={() => act.run(async () => { await api(`/prepay-offers/${v.id}/resend`, { method: "POST" }); reload(); })}>Send Again ({v.counts.notSent})</button>}
          </div>
          {v.problems.length > 0 && <ul style={{ margin: 0, paddingLeft: 18 }}>{v.problems.map((p, i) => <li key={i}><Link href={`/estimates/${p.estimateId}`}>{p.customer}</Link>: {p.error}</li>)}</ul>}
          <p className="muted" style={{ margin: 0, fontSize: 13 }}>Add the missing email or mobile number on the customer, then Send Again. Or open the estimate and send it from there.</p>
        </div>
      )}
      <div className="card">
        <h2 style={{ fontSize: 16, margin: "0 0 10px" }}>Estimates</h2>
        <div className="tabs" role="tablist" aria-label="Estimates on this offer" style={{ marginBottom: 12 }}>
          {VIEWS.map(([k, label]) => <button key={k} type="button" role="tab" aria-selected={view === k} onClick={() => setView(k)}>{label}{k !== "all" && count(k) ? ` (${count(k)})` : ""}</button>)}
        </div>
        {rows.length ? (
          <div className="tablewrap">
            <table>
              <thead><tr><th>#</th><th>Customer · property</th><th style={{ textAlign: "right" }}>Season</th><th style={{ textAlign: "right" }}>Prepaid</th><th>Sent by</th><th>Opened</th><th>Status</th></tr></thead>
              <tbody>{rows.map((e: OfferEstimate) => (
                <tr key={e.id}>
                  <td><Link href={`/estimates/${e.id}`}>{e.number}</Link></td>
                  <td><Link href={`/customers/${e.customer.id}`}>{e.customer.name}</Link><div className="muted" style={{ fontSize: 13 }}>{e.address ?? ""}</div></td>
                  <td style={{ textAlign: "right" }}>{formatMoney(e.totalCents)}</td>
                  <td style={{ textAlign: "right" }}>{e.prepaidCents ? formatMoney(e.prepaidCents) : "—"}</td>
                  <td>{e.sentVia.length ? e.sentVia.join(", ") : "—"}</td>
                  <td>{e.viewed ? "Yes" : "—"}</td>
                  <td><span className={`badge ${OFFER_STATES[e.state][1]}`}>{OFFER_STATES[e.state][0]}</span></td>
                </tr>
              ))}</tbody>
            </table>
          </div>
        ) : <Empty>{v.estimates.length ? "None here." : "Nothing sent yet. Pick who gets it above."}</Empty>}
      </div>
    </>
  );
}

/** Who gets it: customers with any of the tags, or properties on the package; each priced before it goes. */
function SendBox({ offer, onSent }: { offer: Offer; onSent: () => void }) {
  const tags = useApi<{ id: string; name: string; archived: boolean; customers: number }[]>("/crm/tags");
  const pkgs = useApi<{ id: string; name: string; active: boolean }[]>("/packages?all=1");
  const [tagIds, setTagIds] = useState<string[]>(offer.recipients?.tagIds ?? []);
  const [packageId, setPackageId] = useState(offer.recipients?.packageId ?? "");
  const [rows, setRows] = useState<Pick[] | null>(null);
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [q, setQ] = useState("");
  const act = useAction();
  const many = useManyAsk();
  const key = (p: Pick) => `${p.customerId}:${p.propertyId}`;
  const preview = () => act.run(async () => {
    const r = await api<{ rows: Pick[] }>(`/prepay-offers/${offer.id}/preview`, { body: { tagIds, packageId: packageId || null } });
    setRows(r.rows);
    setPicked(new Set(r.rows.filter((p) => !p.problem).map(key)));
  });
  const send = async () => {
    let list = (rows ?? []).filter((p) => picked.has(key(p)));
    // Those it would be texted to whose Agreed to texts is off are named first: send to everyone, or leave them out.
    const unagreed = list.filter((p) => p.via.includes("text") && p.textAgreed === false);
    const c = await many.ask(unagreed.map((p) => ({ name: `${p.customer} (${p.address})` })), list.length, { leaveOut: "Leave them out for now" });
    if (!c) return;
    if (c === "only") list = list.filter((p) => !unagreed.includes(p));
    if (!confirm(`Send ${offer.name} to ${list.length} customer${list.length === 1 ? "" : "s"} by ${offer.via.join(" and ")}? Each gets their own estimate, good until ${day(offer.deadline)}.`)) return;
    act.run(async () => {
      await api(`/prepay-offers/${offer.id}/send`, { body: { recipients: list.map((p) => ({ customerId: p.customerId, propertyId: p.propertyId })), filter: { tagIds, packageId: packageId || null } } });
      setRows(null);
      onSent();
    });
  };
  const t = q.trim().toLowerCase();
  const shown = (rows ?? []).filter((p) => !t || p.customer.toLowerCase().includes(t) || p.address.toLowerCase().includes(t));
  const n = (rows ?? []).filter((p) => picked.has(key(p))).length;
  const live = (tags.data ?? []).filter((x) => !x.archived || tagIds.includes(x.id));
  return (
    <div className="card stack">
      {many.dialog}
      <h2 style={{ fontSize: 16, margin: 0 }}>Who Gets It</h2>
      <p className="muted" style={{ margin: 0, fontSize: 13 }}>Customers with any of these tags, or properties on the package. Each is quoted what it&apos;s on now, for next season, at the prices it pays now; a property on nothing gets the template&apos;s package for its lawn. Add-ons it already has are left off. You choose who&apos;s in.</p>
      <div className="grid cols-2">
        <div className="stack" style={{ gap: 4 }}>
          <span className="todo-label">Tags</span>
          <div className="row" style={{ gap: 12, flexWrap: "wrap" }}>
            {live.map((x) => (
              <label key={x.id} className="check"><input type="checkbox" checked={tagIds.includes(x.id)} onChange={(e) => setTagIds((cur) => (e.target.checked ? [...cur, x.id] : cur.filter((y) => y !== x.id)))} /> {x.name} <span className="muted">({x.customers})</span></label>
            ))}
            {tags.data && !live.length && <span className="muted">No tags yet.</span>}
          </div>
        </div>
        <label>Or on this package
          <select value={packageId} onChange={(e) => setPackageId(e.target.value)}>
            <option value="">None</option>
            {(pkgs.data ?? []).filter((p) => p.active || p.id === packageId).map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
          </select>
          <span className="muted field-hint">E.g. this year&apos;s package, to offer next year&apos;s to everyone on it.</span>
        </label>
      </div>
      <div className="row"><button className="btn" disabled={act.busy || (!tagIds.length && !packageId)} onClick={preview}>{act.busy && !rows ? "Pricing…" : "Preview"}</button></div>
      <ErrorBox error={act.error} />
      {rows && (rows.length ? (
        <>
          <div className="row" style={{ justifyContent: "space-between" }}>
            <label className="check"><input type="checkbox" checked={n > 0 && n === rows.filter((p) => !blocked(p)).length} onChange={(e) => setPicked(new Set(e.target.checked ? rows.filter((p) => !blocked(p)).map(key) : []))} /> {n} of {rows.length} picked</label>
            <input type="search" aria-label="Search the preview" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Customer or address" style={{ maxWidth: 260 }} />
          </div>
          <div className="tablewrap">
            <table>
              <thead><tr><th style={{ width: 32 }} /><th>Customer · property</th><th style={{ textAlign: "right" }}>Lawn</th><th style={{ textAlign: "right" }}>Season</th><th style={{ textAlign: "right" }}>If prepaid</th><th>Sent by</th><th /></tr></thead>
              <tbody>{shown.map((p) => (
                <tr key={key(p)} className={blocked(p) ? "muted" : undefined}>
                  <td><input type="checkbox" aria-label={`Send to ${p.customer}`} disabled={blocked(p)} checked={picked.has(key(p))} onChange={(e) => setPicked((cur) => { const s = new Set(cur); if (e.target.checked) s.add(key(p)); else s.delete(key(p)); return s; })} /></td>
                  <td>
                    <Link href={`/customers/${p.customerId}`}>{p.customer}</Link><div className="muted" style={{ fontSize: 13 }}>{p.address}</div>
                    {p.program.length > 0 && <div style={{ fontSize: 13 }}>{p.program.join(" + ")}</div>}
                    {p.leftOff.length > 0 && <div className="muted" style={{ fontSize: 12 }}>Not offered (they have it): {p.leftOff.join(", ")}</div>}
                    {(p.noSize?.length ?? 0) > 0 && <div className="muted" style={{ fontSize: 12 }} title="Priced from a part of the lawn this property has no size for (a back yard, say), so it's left off rather than offered at $0.00">Not offered (no size here to price it): {p.noSize!.join(", ")}</div>}
                  </td>
                  <td style={{ textAlign: "right" }}>{p.lawnSqFt ? `${p.lawnSqFt.toLocaleString()} sq ft` : "—"}</td>
                  <td style={{ textAlign: "right" }}>{blocked(p) ? "—" : formatMoney(p.totalCents)}</td>
                  <td style={{ textAlign: "right" }}>{blocked(p) ? "—" : formatMoney(p.prepayCents)}</td>
                  <td>{p.via.length ? p.via.join(", ") : "—"}{p.via.includes("text") && p.textAgreed === false && <span className="muted" title="Agreed to texts is switched off for them"> · hasn&apos;t agreed to texts</span>}</td>
                  <td>{p.problem && <span className={`badge ${blocked(p) ? "" : "warn"}`}>{p.problem}</span>}</td>
                </tr>
              ))}</tbody>
            </table>
          </div>
          <p className="muted" style={{ margin: 0, fontSize: 13 }}>Add-ons aren&apos;t in these prices until the customer ticks them. Anyone with nowhere to send it can still be picked: their estimate waits under Couldn&apos;t Send.</p>
          <div className="row"><button className="btn primary" disabled={act.busy || !n} onClick={send}>{act.busy ? "Sending…" : `Send to ${n}`}</button></div>
        </>
      ) : <Empty>Nobody matches. (Only bill-to customers of active properties are included.)</Empty>)}
    </div>
  );
}
