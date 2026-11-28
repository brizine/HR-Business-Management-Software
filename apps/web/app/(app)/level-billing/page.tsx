"use client";
import Link from "next/link";
import { useState } from "react";
import { formatMoney } from "@crewdesk/shared";
import { useAuth } from "@/lib/auth";
import { useApi } from "@/lib/hooks";
import { Empty, ErrorBox, PageHead } from "@/components/ui";
import { LevelStageBadge, Standing, day, type AgreementSummary } from "@/components/level-billing";

const VIEWS = [
  ["running", "Running"], ["settle", "Needs Settle-Up"], ["ending", "Ending Soon"], ["paused", "Paused"], ["done", "Ended & Cancelled"], ["all", "All"],
] as const;
type View = (typeof VIEWS)[number][0];
const inView = (a: AgreementSummary, v: View) =>
  v === "all" ? true
    : v === "running" ? a.stage === "active" || a.stage === "ending_soon" || a.stage === "billed" || a.stage === "paused"
      : v === "settle" ? a.needsSettle
        : v === "ending" ? a.stage === "ending_soon"
          : v === "paused" ? a.stage === "paused"
            : a.stage === "ended" || a.stage === "cancelled";

/** Billing → Level Billing: every agreement, with what it bills, where it stands, and billed against done. */
export default function LevelBillingPage() {
  const { can } = useAuth();
  const list = useApi<{ today: string; agreements: AgreementSummary[] }>(can("manager", "customers") ? "/level-billing" : null);
  const [view, setView] = useState<View>("running");
  const [q, setQ] = useState("");
  if (!can("manager", "customers")) return <><PageHead title="Level Billing" /><p className="muted">Level billing needs Customers &amp; billing access.</p></>;
  const all = list.data?.agreements ?? [];
  const t = q.trim().toLowerCase();
  const rows = all.filter((a) => inView(a, view) && (!t || [a.label, a.name, a.reference ?? "", a.customer.name, a.property?.address ?? ""].some((x) => x.toLowerCase().includes(t))));
  const count = (v: View) => all.filter((a) => inView(a, v)).length;
  return (
    <>
      <PageHead title="Level Billing" sub="The same amount billed every month, however many visits happen. Work orders on an agreement don't invoice its services.">
        <Link className="btn primary" href="/level-billing/new">New Agreement</Link>
      </PageHead>
      <div className="tabs" role="tablist" aria-label="Level billing" style={{ marginBottom: 16, flexWrap: "wrap" }}>
        {VIEWS.map(([v, label]) => (
          <button key={v} type="button" role="tab" aria-selected={view === v} onClick={() => setView(v)}>
            {label}{v !== "all" && count(v) > 0 ? ` (${count(v)})` : ""}
          </button>
        ))}
      </div>
      <div className="filters"><label>Search<input type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Number, name, customer, address" /></label></div>
      <ErrorBox error={list.error} />
      <div className="card">
        {rows.length ? (
          <div className="tablewrap">
            <table>
              <thead><tr><th>#</th><th>Customer · property</th><th>Name</th><th style={{ textAlign: "right" }}>Each invoice</th><th>Invoices</th><th>Next invoice</th><th style={{ textAlign: "right" }}>Billed to date</th><th style={{ textAlign: "right" }}>Work done</th><th>Billed vs done</th><th>Status</th></tr></thead>
              <tbody>{rows.map((a) => (
                <tr key={a.id}>
                  <td><Link href={`/level-billing/${a.id}`}>{a.label}</Link>{a.reference && <div className="muted" style={{ fontSize: 12 }}>{a.reference}</div>}</td>
                  <td><Link href={`/customers/${a.customer.id}`}>{a.customer.name}</Link><div className="muted" style={{ fontSize: 13 }}>{a.property?.address ?? "Any property"}</div></td>
                  <td><Link href={`/level-billing/${a.id}`}>{a.name}</Link></td>
                  <td style={{ textAlign: "right" }}>{formatMoney(a.eachCents)}</td>
                  <td>{a.billedCount} of {a.invoiceCount}</td>
                  <td>{a.nextBillDate ? <>{day(a.nextBillDate)}{!a.autoCreate && <div className="muted" style={{ fontSize: 12 }}>made by hand</div>}</> : "—"}</td>
                  <td style={{ textAlign: "right" }}>{formatMoney(a.billedCents)}</td>
                  <td style={{ textAlign: "right" }}>{formatMoney(a.workCents)}</td>
                  <td><Standing diffCents={a.diffCents} /></td>
                  <td><LevelStageBadge a={a} /></td>
                </tr>
              ))}</tbody>
            </table>
          </div>
        ) : list.data ? <Empty>{all.length ? "None here." : "No level billing agreements yet. Add one here, or from a package or recurring work order with Bill with Level Billing."}</Empty> : null}
      </div>
    </>
  );
}
