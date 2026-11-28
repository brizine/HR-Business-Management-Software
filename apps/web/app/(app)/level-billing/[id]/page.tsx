"use client";
import Link from "next/link";
import { useParams, useRouter } from "next/navigation";
import { useState } from "react";
import { LEVEL_SETTLE_LABELS, formatMoney } from "@crewdesk/shared";
import { api } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { useAction, useApi } from "@/lib/hooks";
import { ConfirmDialog } from "@/components/automation-bits";
import { ErrorBox, PageHead, Stat } from "@/components/ui";
import { AgreementForm, Dialog, LevelStageBadge, SettleDialog, day, type AgreementDetail } from "@/components/level-billing";

type Ask = null | "edit" | "settle" | "cancel" | "delete" | "renew" | "pause";

/** One level billing agreement: what it bills, the invoices, the work done, billed against done, and its actions. */
export default function AgreementPage() {
  const { id } = useParams<{ id: string }>();
  const router = useRouter();
  const { can } = useAuth();
  const a = useApi<AgreementDetail>(can("manager", "customers") ? `/level-billing/${id}` : null);
  const [ask, setAsk] = useState<Ask>(null);
  const [note, setNote] = useState<React.ReactNode>(null);
  const act = useAction();
  if (!can("manager", "customers")) return <><PageHead title="Level Billing" /><p className="muted">Level billing needs Customers &amp; billing access.</p></>;
  const v = a.data;
  if (!v) return <><PageHead title="Level Billing Agreement" /><ErrorBox error={a.error} /></>;
  const running = v.status === "active" || v.status === "paused";
  const done = (next: AgreementDetail, msg?: React.ReactNode) => { a.setData(next); setAsk(null); if (msg) setNote(msg); };
  const post = (path: string, msg?: React.ReactNode) => act.run(async () => done(await api<AgreementDetail>(`/level-billing/${v.id}/${path}`, { body: {} }), msg));
  const left = Math.max(0, v.invoiceCount - v.billedCount);

  return (
    <>
      <PageHead title={`${v.label} ${v.name}`} before={<Link className="btn" href="/level-billing" aria-label="Back to level billing">←</Link>}
        sub={<><Link href={`/customers/${v.customer.id}`}>{v.customer.name}</Link> · {v.property?.address ?? "Any of the customer's properties"}{v.reference ? ` · ${v.reference}` : ""}</>}>
        <LevelStageBadge a={v} />
        {running && <button type="button" className="btn" onClick={() => setAsk("edit")} title="Change the services, price, discount or number of invoices (more invoices extends it)">Edit or Extend</button>}
        {running && left > 0 && <button type="button" className="btn" disabled={act.busy} title="Make the next invoice now (a draft), ahead of its date"
          onClick={() => act.run(async () => { const r = await api<{ invoiceId: string }>(`/level-billing/${v.id}/bill-now`, { body: {} }); await a.reload(); setNote(<>Invoice made. <Link href={`/invoices/${r.invoiceId}`}>Check and send it</Link></>); })}>Make Next Invoice</button>}
        {v.status === "active" && <button type="button" className="btn" onClick={() => setAsk("pause")}>Pause</button>}
        {v.status === "paused" && <button type="button" className="btn primary" disabled={act.busy} onClick={() => post("resume", "Resumed. Invoices carry on from the next billing day.")}>Resume</button>}
        {v.needsSettle && <button type="button" className="btn primary" onClick={() => setAsk("settle")}>Settle Up</button>}
        {!v.renewedTo && v.status !== "cancelled" && <button type="button" className="btn" onClick={() => setAsk("renew")} title="A copy for the next term, starting the month after its last invoice">Renew</button>}
        {running && <button type="button" className="btn" onClick={() => setAsk("cancel")}>Cancel Agreement</button>}
        {v.canDelete && <button type="button" className="btn danger" onClick={() => setAsk("delete")}>Delete</button>}
      </PageHead>
      {note && <p className="notice" role="status">{note}</p>}
      <ErrorBox error={act.error} />
      {v.status === "paused" && <p className="notice">Paused {day(v.pausedAt)}: no invoices are made until it&apos;s resumed. The months it&apos;s paused are added on at the end.</p>}
      {v.renewedFrom && <p className="muted">Renewed from <Link href={`/level-billing/${v.renewedFrom.id}`}>{v.renewedFrom.label}</Link>.</p>}
      {v.renewedTo && <p className="muted">Renewed as <Link href={`/level-billing/${v.renewedTo.id}`}>{v.renewedTo.label}</Link> for the next term.</p>}
      {v.settlement && (
        <p className="notice">
          Settled up {day(v.settledAt)}: {LEVEL_SETTLE_LABELS[v.settlement.kind].toLowerCase()}{v.settlement.kind !== "none" ? `, ${formatMoney(v.settlement.amountCents)}` : ""}
          {v.settlement.invoiceId && <> · <Link href={`/invoices/${v.settlement.invoiceId}`}>the final invoice</Link></>}.
          {v.settlement.note ? ` ${v.settlement.note}` : ""}
        </p>
      )}

      <div className="stats">
        <Stat label="Each invoice" value={formatMoney(v.eachCents)} />
        <Stat label="Invoices made" value={`${v.billedCount} of ${v.invoiceCount}`} />
        <Stat label="Next invoice" value={v.nextBillDate ? day(v.nextBillDate) : "—"} />
        <Stat label="Billed to date" value={formatMoney(v.billedCents)} />
        <Stat label="Work done to date" value={formatMoney(v.workCents)} />
        <Stat label={v.diffCents > 0 ? "Customer is ahead (office only)" : v.diffCents < 0 ? "Customer is behind (office only)" : "Billed vs done (office only)"}
          value={<span title="Billed so far against the covered work done so far, at the agreement's prices. It swings during the year by design.">{v.diffCents ? formatMoney(Math.abs(v.diffCents)) : "Even"}</span>} tone={v.diffCents < 0 ? "warn" : undefined} />
      </div>
      {v.openWorkOrders.some((w) => w.overdue) && (
        <p className="warn-text">{v.openWorkOrders.filter((w) => w.overdue).length} of its work orders are past their date and still open. Work counts toward the agreement once it&apos;s completed.</p>
      )}

      <div className="grid cols-2" style={{ marginBottom: 16 }}>
        <div className="card stack" style={{ gap: 8 }}>
          <h2 style={{ margin: 0 }}>Services It Covers</h2>
          <div className="tablewrap">
            <table>
              <thead><tr><th>Service</th><th>Visits</th><th style={{ textAlign: "right" }}>Price for the term</th><th style={{ textAlign: "right" }}>Billed</th><th style={{ textAlign: "right" }}>Work done</th></tr></thead>
              <tbody>{v.services.map((s) => (
                <tr key={s.serviceTypeId}>
                  <td>{s.description}</td>
                  <td>{s.done} of {s.visits} done{s.extra > 0 && <div className="muted" style={{ fontSize: 12 }}>{s.extra} extra, included in the price</div>}</td>
                  <td style={{ textAlign: "right" }}>{formatMoney(s.totalCents)}</td>
                  <td style={{ textAlign: "right" }}>{formatMoney(s.billedCents)}</td>
                  <td style={{ textAlign: "right" }}>{formatMoney(s.workCents)}</td>
                </tr>
              ))}</tbody>
            </table>
          </div>
          <dl className="facts">
            {v.discountCents > 0 && <><dt>Discount</dt><dd>{formatMoney(v.discountCents)} off the whole term</dd></>}
            <dt>Total</dt><dd>{formatMoney(v.totalCents)} over {v.invoiceCount} monthly invoices (before any sales tax)</dd>
            <dt>Invoices</dt><dd>{v.autoCreate ? "Made automatically on each date" : "Made by hand (Make Next Invoice)"}, then sent on the customer&apos;s auto-send schedule</dd>
            {v.notes && <><dt>Notes</dt><dd style={{ whiteSpace: "pre-wrap" }}>{v.notes}</dd></>}
          </dl>
        </div>

        <div className="card stack" style={{ gap: 8 }}>
          <h2 style={{ margin: 0 }}>Billed by This Agreement</h2>
          {v.links.packages.length + v.links.series.length === 0
            ? <p className="muted" style={{ margin: 0 }}>No package or recurring work order. Work orders go on it with their Billing choice, or use Bill with Level Billing on a package or recurring work order.</p>
            : (
              <ul className="plain-list">
                {v.links.packages.map((p) => (
                  <li key={p.id} className="row" style={{ justifyContent: "space-between" }}>
                    <span>Package <Link href={`/properties/${p.propertyId}`}>{p.name}</Link>{p.status !== "active" ? ` (${p.status})` : ""}</span>
                    {running && <button type="button" className="linkbtn" disabled={act.busy} onClick={() => act.run(async () => done(await api<AgreementDetail>(`/level-billing/${v.id}/unlink`, { body: { propertyPackageId: p.id } }), "The package is invoiced as usual from now on."))}>Take off</button>}
                  </li>
                ))}
                {v.links.series.map((s) => (
                  <li key={s.id} className="row" style={{ justifyContent: "space-between" }}>
                    <span>Recurring work order {s.title} ({s.label}){s.stopped ? " (ended)" : ""}</span>
                    {running && <button type="button" className="linkbtn" disabled={act.busy} onClick={() => act.run(async () => done(await api<AgreementDetail>(`/level-billing/${v.id}/unlink`, { body: { seriesId: s.id } }), "The recurring work order is invoiced as usual from now on."))}>Take off</button>}
                  </li>
                ))}
              </ul>
            )}
          <h3 style={{ margin: "6px 0 0" }}>Open Work Orders ({v.openWorkOrders.length})</h3>
          {v.openWorkOrders.length ? (
            <ul className="plain-list">{v.openWorkOrders.slice(0, 12).map((w) => (
              <li key={w.id}><Link href={`/visits/${w.id}`}>{w.label}</Link> {w.title} · {w.date ? day(w.date) : "Waiting list"}{w.overdue && <span className="badge bad" style={{ marginLeft: 6 }}>past due</span>}</li>
            ))}{v.openWorkOrders.length > 12 && <li className="muted">and {v.openWorkOrders.length - 12} more</li>}</ul>
          ) : <p className="muted" style={{ margin: 0 }}>None.</p>}
        </div>
      </div>

      <div className="grid cols-2" style={{ marginBottom: 16 }}>
        <div className="card stack" style={{ gap: 8 }}>
          <h2 style={{ margin: 0 }}>Invoices</h2>
          {v.invoices.length ? (
            <div className="tablewrap">
              <table>
                <thead><tr><th>Invoice</th><th>Date</th><th style={{ textAlign: "right" }}>Total</th><th style={{ textAlign: "right" }}>Owed</th><th>Status</th></tr></thead>
                <tbody>{v.invoices.map((i) => (
                  <tr key={i.id}>
                    <td><Link href={`/invoices/${i.id}`}>{i.number ? `Invoice ${i.number}` : "Draft"}</Link><div className="muted" style={{ fontSize: 12 }}>{i.levelIndex ? `${i.levelIndex} of ${v.invoiceCount}` : "Settle-up"}</div></td>
                    <td>{day(i.issueDate)}</td>
                    <td style={{ textAlign: "right" }}>{formatMoney(i.totalCents)}</td>
                    <td style={{ textAlign: "right" }}>{i.status === "void" ? "—" : formatMoney(i.balanceCents)}</td>
                    <td><span className={`badge ${i.status === "paid" ? "ok" : i.status === "void" ? "bad" : i.status === "draft" ? "warn" : ""}`}>{i.status}</span></td>
                  </tr>
                ))}</tbody>
              </table>
            </div>
          ) : <p className="muted" style={{ margin: 0 }}>None yet.</p>}
          {v.upcoming.length > 0 && (
            <details>
              <summary>Still to come ({v.upcoming.length})</summary>
              <ul className="plain-list">{v.upcoming.map((u) => <li key={u.index}>{u.index} of {v.invoiceCount}: {day(u.on)} · {formatMoney(u.cents)}</li>)}</ul>
            </details>
          )}
        </div>
        <div className="card stack" style={{ gap: 8 }}>
          <h2 style={{ margin: 0 }}>Work Done ({v.workDone.length})</h2>
          {v.workDone.length ? (
            <ul className="plain-list">{v.workDone.map((w) => (
              <li key={w.id}>{day(w.on)}: <Link href={`/visits/${w.id}`}>{w.label}</Link> {w.title}<span className="muted"> · {w.services.join(", ")}</span></li>
            ))}</ul>
          ) : <p className="muted" style={{ margin: 0 }}>No covered work completed yet.</p>}
        </div>
      </div>

      {ask === "edit" && (
        <Dialog title={`Edit or Extend ${v.label}`} onClose={() => setAsk(null)} wide>
          <AgreementForm agreement={v} today={v.today} onCancel={() => setAsk(null)} onSaved={(n) => done(n, "Saved. The invoices still to come take up the change.")} />
        </Dialog>
      )}
      {ask === "settle" && <SettleDialog a={v} onClose={() => setAsk(null)} onDone={(n) => done(n, "Settled up.")} />}
      {ask === "pause" && (
        <ConfirmDialog title={`Pause ${v.label}?`} busy={act.busy} onNo={() => setAsk(null)}
          message={<p>No invoices are made while it&apos;s paused. When it&apos;s resumed, they carry on from the next billing day, and the months paused are added on at the end. Its work orders stay on it.</p>}
          onYes={() => post("pause", "Paused.")} />
      )}
      {ask === "renew" && (
        <ConfirmDialog title={`Renew ${v.label}?`} busy={act.busy} onNo={() => setAsk(null)}
          message={<p>A new agreement for the next term, with the same services, price and {v.invoiceCount} invoices, starting the month after this one&apos;s last invoice. Its package and recurring work orders, and open work orders dated from then on, move to the new one. Settle up this one when it&apos;s done.</p>}
          onYes={() => act.run(async () => { const r = await api<{ id: string }>(`/level-billing/${v.id}/renew`, { body: {} }); router.push(`/level-billing/${r.id}`); })} />
      )}
      {ask === "cancel" && (
        <ConfirmDialog title={`Cancel ${v.label}?`} busy={act.busy} onNo={() => setAsk(null)}
          message={<p>No more invoices. Its draft invoices that haven&apos;t been sent are deleted (sent ones stay). Its open work orders, package and recurring work orders are invoiced as usual from now on. Then settle up the difference between billed and done.</p>}
          onYes={() => post("cancel", "Cancelled. Settle up the difference when you're ready.")} />
      )}
      {ask === "delete" && (
        <ConfirmDialog title={`Delete ${v.label}?`} busy={act.busy} onNo={() => setAsk(null)}
          message={<p>None of its invoices has been sent, so it can be deleted: its drafts go, and all its work orders (finished ones too) go back to being invoiced as usual. This can&apos;t be undone.</p>}
          onYes={() => act.run(async () => { await api(`/level-billing/${v.id}`, { method: "DELETE" }); router.push("/level-billing"); })} />
      )}
    </>
  );
}
