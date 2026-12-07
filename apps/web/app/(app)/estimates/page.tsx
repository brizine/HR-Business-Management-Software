"use client";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { Suspense, useEffect, useState } from "react";
import { formatMoney } from "@crewdesk/shared";
import { API_URL, api, fmtDate } from "@/lib/api";
import { useAction, useApi } from "@/lib/hooks";
import { Empty, ErrorBox, PageHead } from "@/components/ui";
import { Icon } from "@/components/icons";
import { EstimateStatus } from "@/components/estimates";
import { TagAndMapCode } from "@/components/list-filters";

const TABS = [["all", "Total"], ["sent", "Pending"], ["accepted", "Accepted"], ["declined", "Declined"], ["changes", "Changes requested"], ["draft", "Drafts"], ["mail", "To mail"]] as const;
type Row = { id: string; number: number; title: string | null; status: string; issueDate: string; validUntil: string | null; totalCents: number; viewedAt: string | null; respondedAt: string | null; expired: boolean; visitId: string | null; invoiceId: string | null; needsMailing?: boolean; customer: { id: string; name: string } };

/** Estimates, like Homeworks': counts by status as small tabs, a search, and the list. */
function Estimates() {
  const router = useRouter();
  const params = useSearchParams();
  const status = params.get("status") ?? "all";
  const page = Math.max(1, Number(params.get("page")) || 1);
  const [q, setQ] = useState(params.get("q") ?? "");
  // A tag (on the customer or the property) and the property's Map Code: kept in the address, like the rest.
  const tag = params.get("tag") ?? "", mapCode = params.get("mapCode") ?? "";
  const set = (patch: Record<string, string | null>) => {
    const u = new URLSearchParams(params.toString());
    for (const [k, v] of Object.entries(patch)) { if (!v) u.delete(k); else u.set(k, v); }
    if (!("page" in patch)) u.delete("page");
    router.replace(`/estimates${u.toString() ? `?${u}` : ""}`, { scroll: false });
  };
  useEffect(() => { const t = setTimeout(() => { if (q !== (params.get("q") ?? "")) set({ q: q.trim() || null }); }, 300); return () => clearTimeout(t); }, [q]); // eslint-disable-line react-hooks/exhaustive-deps
  const size = 50;
  const list = useApi<{ total: number; counts: Record<string, number>; rows: Row[] }>(`/estimates?status=${status}&limit=${size}&offset=${(page - 1) * size}${params.get("q") ? `&q=${encodeURIComponent(params.get("q")!)}` : ""}${tag ? `&tag=${tag}` : ""}${mapCode ? `&mapCode=${encodeURIComponent(mapCode)}` : ""}`);
  const rows = list.data?.rows ?? [];
  const total = list.data?.total ?? 0;
  // The To mail pile: everything in it starts ticked, to print in one go and then mark mailed.
  const mailTab = status === "mail";
  const [picked, setPicked] = useState<string[]>([]);
  useEffect(() => { setPicked(mailTab ? (list.data?.rows ?? []).map((r) => r.id) : []); }, [mailTab, list.data]);
  const toggle = (id: string) => setPicked((p) => (p.includes(id) ? p.filter((x) => x !== id) : [...p, id]));
  const mailing = useAction();
  return (
    <>
      <PageHead title="Estimates" sub="Quotes for customers to accept online, then make into work orders or invoices">
        <Link className="btn primary" href="/estimates/new"><Icon name="plus" size={14} /> New estimate</Link>
      </PageHead>
      <section className="card cl-bar" aria-label="Find estimates">
        <div className="cl-bar-row">
          <div className="cl-stats" role="tablist" aria-label="Status">
            {TABS.map(([k, l]) => (
              <button key={k} type="button" role="tab" aria-selected={status === k} className={status === k ? "on" : ""} onClick={() => set({ status: k === "all" ? null : k })}>
                {l} <b>{list.data ? (list.data.counts[k] ?? 0).toLocaleString() : "·"}</b>
              </button>
            ))}
          </div>
          <input className="cl-search" type="search" placeholder="Search: customer, title, #" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Search estimates" />
        </div>
        <div className="filters" style={{ marginTop: 10 }} data-list-filters>
          <TagAndMapCode tag={tag} mapCode={mapCode} onChange={(patch) => set({ ...("tag" in patch ? { tag: patch.tag || null } : {}), ...("mapCode" in patch ? { mapCode: patch.mapCode || null } : {}) })} />
          {(tag || mapCode) && <button type="button" className="btn" onClick={() => set({ tag: null, mapCode: null })}>Clear</button>}
        </div>
      </section>
      {mailTab && rows.length > 0 && (
        <div className="card row" style={{ justifyContent: "space-between" }} data-mail-bar>
          <span>{picked.length} of {rows.length} selected. They print in ZIP order after a cover sheet, each with the addresses where a #10 double-window envelope shows them and a QR code that opens it online.</span>
          <span className="row">
            <a className={`btn primary ${picked.length ? "" : "disabled"}`} href={picked.length ? `${API_URL}/estimates/print?ids=${picked.join(",")}` : undefined} target="_blank" rel="noopener noreferrer">Print selected (PDF)</a>
            <button className="btn" disabled={!picked.length || mailing.busy} onClick={() => confirm(`Mark ${picked.length} estimate${picked.length === 1 ? "" : "s"} as mailed today?`) && mailing.run(async () => {
              await api("/estimates/mark-mailed", { body: { ids: picked } }); list.reload();
            })}>Mark mailed</button>
          </span>
          <ErrorBox error={mailing.error} />
        </div>
      )}
      <ErrorBox error={list.error} />
      <div className="card tablewrap">
        {rows.length ? (
          <table>
            <thead><tr>{mailTab && <th><input type="checkbox" aria-label="Select all" checked={picked.length === rows.length} onChange={(e) => setPicked(e.target.checked ? rows.map((r) => r.id) : [])} /></th>}<th>#</th><th>Date</th><th>Customer</th><th>Title</th><th className="num">Total</th><th>Status</th><th>Next step</th></tr></thead>
            <tbody>{rows.map((e) => (
              <tr key={e.id}>
                {mailTab && <td><input type="checkbox" aria-label={`Select estimate ${e.number}`} checked={picked.includes(e.id)} onChange={() => toggle(e.id)} /></td>}
                <td><Link href={`/estimates/${e.id}`}><strong>{e.number}</strong></Link></td>
                <td className="nowrap">{fmtDate(e.issueDate)}</td>
                <td><Link href={`/customers/${e.customer.id}`}>{e.customer.name}</Link></td>
                <td>{e.title ?? <span className="muted">—</span>}</td>
                <td className="num">{formatMoney(e.totalCents)}</td>
                <td className="nowrap"><EstimateStatus status={e.status} expired={e.expired} />{e.status === "sent" && e.viewedAt && <span className="muted" style={{ fontSize: 12 }}> · seen</span>}{e.needsMailing && <span className="badge" style={{ marginLeft: 4 }} title="Waiting to be printed and mailed">to mail</span>}</td>
                <td className="muted">
                  {e.status === "draft" ? "Send it" : e.status === "changes" ? "Change and resend" : e.status === "accepted"
                    ? (e.visitId || e.invoiceId ? [e.visitId && "Work order made", e.invoiceId && "Invoiced"].filter(Boolean).join(" · ") : "Make a work order or invoice")
                    : e.status === "sent" ? (e.expired ? "Expired: follow up" : "Waiting for the customer") : ""}
                </td>
              </tr>
            ))}</tbody>
          </table>
        ) : list.loading ? <Empty>Loading…</Empty> : <Empty>{mailTab ? "Nothing waiting to be mailed. An estimate sent on paper waits here." : params.get("q") || tag || mapCode || status !== "all" ? "No estimates match." : "No estimates yet. Make one with New estimate."}</Empty>}
        {total > size && (
          <div className="cl-pager">
            <span className="muted">{((page - 1) * size + 1).toLocaleString()}–{Math.min(total, page * size).toLocaleString()} of {total.toLocaleString()}</span>
            <div className="row" style={{ gap: 6 }}>
              <button type="button" className="btn" disabled={page <= 1} onClick={() => set({ page: page > 2 ? String(page - 1) : null })}>‹ Previous</button>
              <button type="button" className="btn" disabled={page * size >= total} onClick={() => set({ page: String(page + 1) })}>Next ›</button>
            </div>
          </div>
        )}
      </div>
    </>
  );
}

export default function Page() { return <Suspense><Estimates /></Suspense>; }
