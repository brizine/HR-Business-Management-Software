"use client";
import { useEffect, useState } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { PAYMENT_ROW_STATUS_LABELS, formatMoney } from "@crewdesk/shared";
import { useAuth } from "@/lib/auth";
import { useApi } from "@/lib/hooks";
import { Empty, ErrorBox, PageHead } from "@/components/ui";
import { AddPaymentButton } from "@/components/add-payment";
import { PaymentsAttention } from "@/components/payment-attention";
import { PAY_METHOD_LABELS as METHOD_LABELS, PaymentParts, paidFor, type PaymentRow as Row } from "@/components/payments-box";

const FILTER_KEYS = ["q", "invoice", "customer", "address", "from", "to", "method", "status", "kind", "customerId", "propertyId"] as const;
const blank = Object.fromEntries(FILTER_KEYS.map((k) => [k, ""])) as Record<(typeof FILTER_KEYS)[number], string>;
const fmtDay = (d: string) => new Date(`${d}T12:00:00Z`).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric", timeZone: "UTC" });

/** Billing → Payments: every payment, with filters, Add Payment, and what each one paid. */
export default function PaymentsPage() {
  const { can } = useAuth();
  const params = useSearchParams();
  const [f, setF] = useState(() => ({ ...blank, ...Object.fromEntries(FILTER_KEYS.map((k) => [k, params.get(k) ?? ""])) }));
  const [applied, setApplied] = useState(f);
  const [limit, setLimit] = useState(100);
  const [open, setOpen] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const attention = params.get("view") === "attention";
  // How many need someone: the badge on the tab.
  const waiting = useApi<{ failed: number; expiring: number; cancelled?: number }>(can("manager", "customers") ? "/payments/attention/count" : null);
  const waitingCount = (waiting.data?.failed ?? 0) + (waiting.data?.expiring ?? 0) + (waiting.data?.cancelled ?? 0);
  // Typed filters wait a moment; picked ones apply at once.
  useEffect(() => { const t = setTimeout(() => setApplied(f), 300); return () => clearTimeout(t); }, [f]);
  const qs = new URLSearchParams({ ...Object.fromEntries(Object.entries(applied).filter(([, v]) => v)), limit: String(limit) });
  const list = useApi<{ rows: Row[]; more: boolean; total: { count: number; amountCents: number } }>(can("manager", "customers") && !attention ? `/payments?${qs}` : null);
  if (!can("manager", "customers")) return <><PageHead title="Payments" /><p className="muted">Payments need Customers &amp; billing access.</p></>;
  const set = (k: keyof typeof blank) => (e: { target: { value: string } }) => setF((x) => ({ ...x, [k]: e.target.value }));
  const any = FILTER_KEYS.some((k) => f[k]);
  return (
    <>
      <PageHead title="Payments" sub="Every payment that's come in: cash, checks, cards and bank payments, and prepayments. Add Payment takes one from anyone.">
        <AddPaymentButton className="btn primary" label="Add Payment" fromNewMenu onDone={(m) => { setNotice(m); list.reload(); }} />
      </PageHead>
      {notice && <div className="notice" role="status">{notice} <button type="button" className="linkbtn" onClick={() => setNotice(null)}>OK</button></div>}
      <div className="tabs" role="tablist" aria-label="Payments" style={{ marginBottom: 16, flexWrap: "wrap" }}>
        <Link role="tab" aria-selected={!attention} href="/payments" style={{ textDecoration: "none" }}>All payments</Link>
        <Link role="tab" aria-selected={attention} href="/payments?view=attention" style={{ textDecoration: "none" }}>Needs attention{waitingCount ? <span className="badge bad" style={{ marginLeft: 6 }}>{waitingCount}</span> : null}</Link>
      </div>
      {attention ? <PaymentsAttention /> : <>
      <div className="card pay-filters">
        <input type="search" aria-label="Search payments" placeholder="Search customer, address, invoice #, check # or memo" value={f.q} onChange={set("q")} />
        <input aria-label="Invoice number" placeholder="Invoice #" inputMode="numeric" value={f.invoice} onChange={set("invoice")} />
        <input aria-label="Customer" placeholder="Customer" value={f.customer} onChange={set("customer")} />
        <input aria-label="Address" placeholder="Address" value={f.address} onChange={set("address")} />
        <label className="pay-date">From<input type="date" value={f.from} onChange={set("from")} /></label>
        <label className="pay-date">To<input type="date" value={f.to} onChange={set("to")} /></label>
        <select aria-label="Payment method" value={f.method} onChange={set("method")}>
          <option value="">Any method</option>
          {Object.entries(METHOD_LABELS).map(([k, l]) => <option key={k} value={k}>{l}</option>)}
        </select>
        <select aria-label="Status" value={f.status} onChange={set("status")}>
          <option value="">Any status</option>
          {Object.entries(PAYMENT_ROW_STATUS_LABELS).map(([k, l]) => <option key={k} value={k}>{l}</option>)}
        </select>
        <select aria-label="Type" value={f.kind} onChange={set("kind")}>
          <option value="">Payments and prepayments</option><option value="payment">Paid invoices</option><option value="prepayment">Prepayments</option>
        </select>
        {any && <button type="button" className="btn" onClick={() => { setF(blank); setApplied(blank); }}>Clear</button>}
      </div>
      <ErrorBox error={list.error} />
      <div className="card">
        {list.data?.rows.length ? (
          <div className="tablewrap">
            <table className="pay-table">
              <thead>
                <tr><th>Date</th><th>Customer</th><th>Property</th><th>Invoice #</th><th>Method</th><th className="num">Amount</th><th className="num">Left on account</th><th>Status</th><th>Memo</th></tr>
                <tr className="pay-total"><td colSpan={5}>{list.data.total.count} payment{list.data.total.count === 1 ? "" : "s"}{any ? " shown" : ""}</td><td className="num"><strong>{formatMoney(list.data.total.amountCents)}</strong></td><td colSpan={3} /></tr>
              </thead>
              <tbody>
                {list.data.rows.map((r) => (
                  <PaymentRow key={r.key} r={r} open={open === r.key} onToggle={() => setOpen(open === r.key ? null : r.key)} onChanged={(m) => { setNotice(m); list.reload(); }} />
                ))}
              </tbody>
            </table>
            {list.data.more && <button type="button" className="btn" onClick={() => setLimit(limit + 100)}>Show more</button>}
          </div>
        ) : list.data ? <Empty>{any ? "No payments match." : "No payments yet."}</Empty> : <p className="muted">Loading…</p>}
      </div>
      </>}
    </>
  );
}

function PaymentRow({ r, open, onToggle, onChanged }: { r: Row; open: boolean; onToggle: () => void; onChanged: (m: string) => void }) {
  const method = r.methods.map((m) => METHOD_LABELS[m] ?? m).join(", ");
  return (
    <>
      <tr className={`pay-row${open ? " open" : ""}${r.status === "void" ? " void" : ""}`} onClick={onToggle} style={{ cursor: "pointer" }} aria-expanded={open}>
        <td>{fmtDay(r.receivedOn)}</td>
        <td>{r.customer ? <Link href={`/customers/${r.customer.id}`} onClick={(e) => e.stopPropagation()}>{r.customer.name}</Link> : "—"}</td>
        <td>{r.addresses.map((a) => <div key={a.id}><Link href={`/properties/${a.id}`} onClick={(e) => e.stopPropagation()}>{a.address}</Link></div>)}</td>
        <td>{r.invoiceNumbers.join(", ") || (r.kind === "prepayment" ? <span className="badge" title={paidFor(r)}>Prepayment</span> : "—")}</td>
        <td>{method}{r.methodDetail ? <div className="muted" style={{ fontSize: 12 }}>{r.methodDetail}</div> : null}{r.reference ? <div className="muted" style={{ fontSize: 12 }}>#{r.reference}</div> : null}</td>
        <td className="num">{formatMoney(r.amountCents)}{r.refundedCents > 0 && <div className="bad-text" style={{ fontSize: 12 }}>−{formatMoney(r.refundedCents)} refunded</div>}</td>
        <td className="num">{r.leftCents > 0 ? formatMoney(r.leftCents) : ""}</td>
        <td>{PAYMENT_ROW_STATUS_LABELS[r.status] ?? r.status}</td>
        <td className="muted">{r.memo ?? ""}{r.recordedBy ? <div style={{ fontSize: 12 }}>by {r.recordedBy}</div> : null}</td>
      </tr>
      {open && <tr className="pay-detail"><td colSpan={9}><PaymentParts k={r.key} onChanged={onChanged} /></td></tr>}
    </>
  );
}
