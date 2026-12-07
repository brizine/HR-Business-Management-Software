"use client";
import { useEffect, useState } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { PAYMENT_ROW_STATUS_LABELS, formatMoney } from "@crewdesk/shared";
import { api } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { useAction, useApi } from "@/lib/hooks";
import { Empty, ErrorBox, PageHead } from "@/components/ui";
import { AddPaymentButton } from "@/components/add-payment";
import { PaymentsAttention } from "@/components/payment-attention";

type Row = {
  key: string; receivedOn: string; customer: { id: string; name: string } | null; addresses: { id: string; address: string }[]; invoiceNumbers: number[];
  methods: string[]; methodDetail: string | null; reference: string | null; memo: string | null; amountCents: number; refundedCents: number; leftCents: number;
  status: string; kind: "payment" | "prepayment" | "both"; recordedBy: string | null;
};
type Detail = {
  customerId: string;
  invoices: { id: string; invoiceId: string; invoiceNumber: number | null; amountCents: number; refundedCents: number; method: string; methodDetail: string | null; status: string; reference: string | null; note: string | null; canVoid: boolean; canRefund: boolean }[];
  prepayments: { id: string; number: number; description: string; amountCents: number; discountCents: number; coversCents: number; appliedCents: number; appliedDiscountCents: number; refundedCents: number; leftCents: number; status: string; method: string | null; methodDetail: string | null; discountReversed: boolean; services: string[]; packages: string[]; properties: string[] }[];
};

const METHOD_LABELS: Record<string, string> = { card: "Card", ach: "Bank (ACH)", check: "Check", cash: "Cash", other: "Other" };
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
        <td>{r.invoiceNumbers.join(", ") || (r.kind === "prepayment" ? <span className="badge">Prepayment</span> : "—")}</td>
        <td>{method}{r.methodDetail ? <div className="muted" style={{ fontSize: 12 }}>{r.methodDetail}</div> : null}{r.reference ? <div className="muted" style={{ fontSize: 12 }}>#{r.reference}</div> : null}</td>
        <td className="num">{formatMoney(r.amountCents)}{r.refundedCents > 0 && <div className="bad-text" style={{ fontSize: 12 }}>−{formatMoney(r.refundedCents)} refunded</div>}</td>
        <td className="num">{r.leftCents > 0 ? formatMoney(r.leftCents) : ""}</td>
        <td>{PAYMENT_ROW_STATUS_LABELS[r.status] ?? r.status}</td>
        <td className="muted">{r.memo ?? ""}{r.recordedBy ? <div style={{ fontSize: 12 }}>by {r.recordedBy}</div> : null}</td>
      </tr>
      {open && <tr className="pay-detail"><td colSpan={9}><PaymentDetail k={r.key} onChanged={onChanged} /></td></tr>}
    </>
  );
}

/** One payment's parts: each invoice it paid and what was left (a prepayment), with void, refund and the prepayment's actions. */
function PaymentDetail({ k, onChanged }: { k: string; onChanged: (m: string) => void }) {
  const { can } = useAuth();
  const admin = can("admin", "customers");
  const d = useApi<Detail>(`/payments/detail/${encodeURIComponent(k)}`);
  const action = useAction();
  const act = (path: string, body: unknown, msg: string) => action.run(async () => { await api(path, { body }); d.reload(); onChanged(msg); });
  if (d.error) return <ErrorBox error={d.error} />;
  if (!d.data) return <p className="muted">Loading…</p>;
  return (
    <div className="stack" style={{ gap: 8 }}>
      {d.data.invoices.map((p) => (
        <div key={p.id} className="row" style={{ justifyContent: "space-between", gap: 12 }}>
          <span>
            <Link href={`/invoices/${p.invoiceId}`}>Invoice {p.invoiceNumber}</Link>: {formatMoney(p.amountCents)}
            {p.refundedCents > 0 && <span className="bad-text"> ({formatMoney(p.refundedCents)} refunded)</span>}
            {p.status !== "completed" && <span className="badge" style={{ marginLeft: 6 }}>{PAYMENT_ROW_STATUS_LABELS[p.status] ?? p.status}</span>}
            {p.note && <span className="muted"> · {p.note}</span>}
          </span>
          <span className="row" style={{ gap: 6 }}>
            {p.canVoid && <button type="button" className="btn" disabled={action.busy} onClick={() => confirm(`Void this ${formatMoney(p.amountCents)} payment on invoice ${p.invoiceNumber}? The invoice will owe it again.`) && act(`/invoices/${p.invoiceId}/payments/${p.id}/void`, {}, "Voided; the invoice owes it again.")}>Void</button>}
            {p.canRefund && admin && <Link className="btn" href={`/invoices/${p.invoiceId}`}>Refund on the invoice</Link>}
          </span>
        </div>
      ))}
      {d.data.prepayments.map((p) => (
        <div key={p.id} className="stack" style={{ gap: 4 }}>
          <div className="row" style={{ justifyContent: "space-between", gap: 12 }}>
            <span>
              <strong>PP-{p.number}</strong> {p.description}: {formatMoney(p.amountCents)} paid{p.discountCents > 0 ? `, ${formatMoney(p.discountCents)} discount${p.discountReversed ? " (taken back)" : ""}` : ""}
              <span className="muted"> · used {formatMoney(p.appliedCents)}{p.leftCents > 0 ? ` · ${formatMoney(p.leftCents)} left` : ""}{p.refundedCents > 0 ? ` · ${formatMoney(p.refundedCents)} refunded` : ""}</span>
            </span>
            {admin && (
              <span className="row" style={{ gap: 6 }}>
                {(p.status === "open" || p.status === "closed") && p.discountCents > 0 && !p.discountReversed && (
                  <button type="button" className="btn" disabled={action.busy} title="The customer cancelled: they lose the discount on what was done" onClick={() => confirm(`Take back the prepay discount on PP-${p.number}? Invoices it paid are charged the full price from the prepayment, and no more discount is given.`) && act(`/prepayments/${p.id}/reverse-discount`, {}, "The discount was taken back.")}>Take back discount</button>
                )}
                {p.status === "open" && p.leftCents > 0 && (
                  <button type="button" className="btn" disabled={action.busy} onClick={() => {
                    const online = p.method === "card" || p.method === "ach";
                    const ref = online ? "" : prompt(`Refund ${formatMoney(p.leftCents)} (what's left of PP-${p.number}). How was it paid back? (e.g. "Check 3105")`);
                    if (online ? confirm(`Refund ${formatMoney(p.leftCents)} to ${p.methodDetail ?? "their card"}? This closes PP-${p.number}.`) : ref !== null) act(`/prepayments/${p.id}/refund`, { reference: ref || null }, "Refunded; the prepayment is closed.");
                  }}>Refund what&apos;s left</button>
                )}
                {p.status === "open" && p.appliedCents === 0 && p.method !== "card" && p.method !== "ach" && (
                  <button type="button" className="btn danger" disabled={action.busy} onClick={() => { const r = prompt(`Void PP-${p.number}? Reason:`); if (r?.trim()) act(`/prepayments/${p.id}/void`, { reason: r.trim() }, "Voided."); }}>Void</button>
                )}
              </span>
            )}
          </div>
          {(p.services.length > 0 || p.packages.length > 0 || p.properties.length > 0) && (
            <span className="muted" style={{ fontSize: 13 }}>
              For {[...p.packages, ...p.services].join(", ") || "any service"}{p.properties.length ? ` at ${p.properties.join("; ")}` : ""}
            </span>
          )}
        </div>
      ))}
      <ErrorBox error={action.error} />
    </div>
  );
}
