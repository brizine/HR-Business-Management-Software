"use client";
import Link from "next/link";
import { useState } from "react";
import { RETRY_RULES, formatMoney } from "@crewdesk/shared";
import { CardLinkModal } from "@/components/card-link";
import { api, fmtDate } from "@/lib/api";
import { useAction, useApi } from "@/lib/hooks";
import { Empty, ErrorBox } from "@/components/ui";

/** An unpaid invoice whose last payment failed. */
export type FailedRow = {
  invoiceId: string; number: number | null; dueDate: string; balanceCents: number; customer: { id: string; name: string };
  failure: { id: string; at: string; source: string; methodType: "card" | "ach"; method: string | null; amountCents: number; reason: string; retryable: boolean };
  retries: number; retriesLeft: number; nextRetryAt: string | null;
};
export type WatchedMethod = {
  id: string; label: string; type: "card" | "ach"; expMonth: number | null; expYear: number | null; expired: boolean; isDefault: boolean; autopay: boolean; properties: number;
  daysLeft: number | null; failedAt: string | null; failReason: string | null; customer: { id: string; name: string };
};
/** An inactive customer with money still on their account that nobody has decided about. */
type CancelledWithMoney = { customerId: string; number: number; name: string; reason: string; effectiveDate: string; prepaidCents: number; creditCents: number };
type Attention = {
  failed: { total: number; rows: FailedRow[] };
  cancelled?: CancelledWithMoney[];
  methods: { today: string; days: number; expiring: WatchedMethod[]; expired: WatchedMethod[]; failed: WatchedMethod[] };
  retry: { on: boolean; own: { id: string; name: string; enabled: boolean } | null };
};

/** Who or what made the charge that failed. */
export const FAILURE_SOURCE: Record<string, string> = { autopay: "Autopay", office: "Charged by the office", retry: "Automatic retry", online: "Paid online" };

/** What happens next with a failed payment, in a few words. */
export function nextStep(r: Pick<FailedRow, "nextRetryAt" | "retriesLeft" | "failure">): string {
  if (r.nextRetryAt) return `Next try ${fmtDate(r.nextRetryAt)}`;
  if (!r.failure.retryable) return "Needs the customer: won't be tried again";
  if (r.retriesLeft === 0) return `All ${RETRY_RULES.total} retries used`;
  return "No retry set";
}
const HANDLED_TIP = "You've dealt with it (called them, say). Takes it off this list until another payment on that invoice fails";
const expiry = (m: WatchedMethod) => (m.expMonth && m.expYear ? `${String(m.expMonth).padStart(2, "0")}/${String(m.expYear).slice(2)}` : "");
const inDays = (n: number | null) => (n == null ? "" : n < 0 ? `${-n} day${n === -1 ? "" : "s"} ago` : n === 0 ? "today" : `in ${n} day${n === 1 ? "" : "s"}`);

/** Marks a failed payment as dealt with, then reloads. */
export function useHandled(reload: () => void) {
  const action = useAction();
  return { ...action, handled: (invoiceId: string) => action.run(async () => { await api(`/payments/attention/${invoiceId}/handled`, { body: {} }); reload(); }) };
}

/**
 * Billing → Payments → Needs attention: unpaid invoices whose last payment failed (why, and what happens next),
 * cards about to run out, cards that have, and cards and bank accounts whose last charge failed.
 */
export function PaymentsAttention() {
  const a = useApi<Attention>("/payments/attention");
  const h = useHandled(a.reload);
  const [linkFor, setLinkFor] = useState<{ id: string; name: string } | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const d = a.data;
  if (a.error) return <ErrorBox error={a.error} />;
  if (!d) return <p className="muted">Loading…</p>;
  // A card that has run out is on the expired list; no need to say so twice.
  const failedOnly = d.methods.failed.filter((m) => !m.expired);
  const sendLink = (m: WatchedMethod) => <button type="button" className="btn" data-tip="Email or text them their own link to add a new card or bank account. No sign-in" onClick={() => setLinkFor(m.customer)}>Send a link…</button>;
  return (
    <div className="stack" style={{ gap: 16 }}>
      <ErrorBox error={h.error} />
      {notice && <div className="notice" role="status">{notice} <button type="button" className="linkbtn" onClick={() => setNotice(null)}>OK</button></div>}
      {linkFor && <CardLinkModal customerId={linkFor.id} customerName={linkFor.name} start="card" onClose={() => setLinkFor(null)} onSent={(m) => { setLinkFor(null); setNotice(m); }} />}
      <section className="card">
        <h2 style={{ marginTop: 0 }}>Failed payments{d.failed.total ? <span className="badge bad" style={{ marginLeft: 8 }}>{d.failed.total}</span> : null}</h2>
        <p className="muted" style={{ marginTop: 0 }}>
          Unpaid invoices whose last charge to a card or bank account didn&apos;t go through. One leaves the list when it&apos;s paid, when a bank payment for it is on its way, or when you mark it Handled.
        </p>
        {!d.retry.on && (
          <p className="notice" role="status" style={{ marginTop: 0 }}>
            Nothing is tried again by itself yet.{" "}
            {d.retry.own ? <>Crewdesk&apos;s <Link href={`/automations?tab=sequences&edit=${d.retry.own.id}`}>{d.retry.own.name}</Link> automation emails the customer and retries the payment, and it&apos;s switched off until you turn it on.</> : <>An automation with &quot;Retry the Payment&quot; does that.</>}
          </p>
        )}
        {d.failed.rows.length ? (
          <div className="tablewrap">
            <table>
              <thead><tr><th>Invoice</th><th>Customer</th><th className="num">Owed</th><th>What happened</th><th>What&apos;s next</th><th /></tr></thead>
              <tbody>
                {d.failed.rows.map((r) => (
                  <tr key={r.invoiceId}>
                    <td><Link href={`/invoices/${r.invoiceId}`}>Invoice {r.number}</Link><div className="muted" style={{ fontSize: 12 }}>due {fmtDate(r.dueDate)}</div></td>
                    <td><Link href={`/customers/${r.customer.id}`}>{r.customer.name}</Link></td>
                    <td className="num">{formatMoney(r.balanceCents)}</td>
                    <td><span className="bad-text">{r.failure.reason}</span><div className="muted" style={{ fontSize: 12 }}>{[r.failure.method, FAILURE_SOURCE[r.failure.source] ?? r.failure.source, fmtDate(r.failure.at)].filter(Boolean).join(" · ")}</div></td>
                    <td>{nextStep(r)}{r.retries > 0 && <div className="muted" style={{ fontSize: 12 }}>{r.retries} of {RETRY_RULES.total} retries used</div>}</td>
                    <td style={{ textAlign: "right" }}><button type="button" className="btn" disabled={h.busy} data-tip={HANDLED_TIP} onClick={() => h.handled(r.invoiceId)}>Handled</button></td>
                  </tr>
                ))}
              </tbody>
            </table>
            {d.failed.total > d.failed.rows.length && <p className="muted">Showing the newest {d.failed.rows.length} of {d.failed.total}.</p>}
          </div>
        ) : <Empty>No failed payments waiting on anyone.</Empty>}
      </section>

      <section className="card" data-cancelled-money>
        <h2 style={{ marginTop: 0 }}>Inactive customers with money on their account{d.cancelled?.length ? <span className="badge bad" style={{ marginLeft: 8 }}>{d.cancelled.length}</span> : null}</h2>
        <p className="muted" style={{ marginTop: 0 }}>
          Customers made inactive who had paid ahead or had a credit. Crewdesk never refunds it by itself: open the customer to refund it, or leave it for when they come back. Then mark it Decided.
        </p>
        {d.cancelled?.length ? (
          <div className="tablewrap">
            <table>
              <thead><tr><th>Customer</th><th>Made inactive</th><th className="num">Prepaid</th><th className="num">Credit</th><th /></tr></thead>
              <tbody>
                {d.cancelled.map((r) => (
                  <tr key={r.customerId}>
                    <td><Link href={`/customers/${r.customerId}`}>{r.name}</Link> <span className="muted">#{r.number}</span></td>
                    <td>{r.reason}<div className="muted" style={{ fontSize: 12 }}>effective {fmtDate(r.effectiveDate)}</div></td>
                    <td className="num">{r.prepaidCents ? formatMoney(r.prepaidCents) : ""}</td>
                    <td className="num">{r.creditCents ? formatMoney(r.creditCents) : ""}</td>
                    <td style={{ textAlign: "right" }}>
                      <span className="row" style={{ gap: 6, justifyContent: "flex-end", flexWrap: "wrap" }}>
                        <Link className="btn" href={`/customers/${r.customerId}`} data-tip="Refunds are made from the payment or prepayment on their page">Open to refund…</Link>
                        <button type="button" className="btn" disabled={h.busy} data-tip="You've refunded it or chosen to leave it on their account. Takes them off this list" onClick={() => h.run(async () => { await api(`/payments/attention/cancelled/${r.customerId}/handled`, { body: {} }); a.reload(); })}>Decided</button>
                      </span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : <Empty>No inactive customer has money waiting on a decision.</Empty>}
      </section>

      <section className="card">
        <h2 style={{ marginTop: 0 }}>Cards to watch</h2>
        <p className="muted" style={{ marginTop: 0 }}>
          For customers who are still active. Stripe asks the card networks for a replacement by itself and keeps the saved card working when the bank sends one, so the cards here are the ones that haven&apos;t been replaced.
        </p>
        <MethodTable title={`Cards that run out in the next ${d.methods.days} days`} rows={d.methods.expiring} empty="No saved card runs out in the next 30 days."
          last={(m) => <>{expiry(m)} <span className="warn-text">({inDays(m.daysLeft)})</span></>} lastHead="Good through" action={sendLink} />
        <MethodTable title="Cards that have run out" rows={d.methods.expired} empty="No saved card has run out."
          last={(m) => <><span className="bad-text">{expiry(m)}</span> <span className="muted">({inDays(m.daysLeft)})</span></>} lastHead="Ran out" action={sendLink} />
        <MethodTable title="Cards and bank accounts whose last charge failed" rows={failedOnly} empty="No saved card or bank account is failing."
          last={(m) => <><span className="bad-text">{m.failReason}</span> <span className="muted">· {fmtDate(m.failedAt)}</span></>} lastHead="Why"
          note="One of these doesn't count as a card on file until a charge to it goes through, it's replaced, or you say it works again."
          action={(m) => (
            <span className="row" style={{ gap: 6, justifyContent: "flex-end", flexWrap: "wrap" }}>
              {sendLink(m)}
              <button type="button" className="btn" disabled={h.busy} data-tip="The customer sorted it out with their bank. Takes it off this list, and it counts as a card on file again" onClick={() => h.run(async () => { await api(`/payments/attention/methods/${m.id}/works`, { body: {} }); a.reload(); })}>Works again</button>
            </span>
          )} />
      </section>
    </div>
  );
}

function MethodTable({ title, rows, empty, last, lastHead, note, action }: {
  title: string; rows: WatchedMethod[]; empty: string; last: (m: WatchedMethod) => React.ReactNode; lastHead: string; note?: string; action?: (m: WatchedMethod) => React.ReactNode;
}) {
  return (
    <div style={{ marginTop: 12 }}>
      <h3 style={{ margin: "0 0 6px", fontSize: 15 }}>{title}{rows.length ? <span className="badge" style={{ marginLeft: 8 }}>{rows.length}</span> : null}</h3>
      {rows.length > 0 && note && <p className="muted" style={{ margin: "0 0 6px" }}>{note}</p>}
      {rows.length ? (
        <div className="tablewrap">
          <table>
            <thead><tr><th>Customer</th><th>Card or bank account</th><th>{lastHead}</th><th>Used for</th>{action && <th />}</tr></thead>
            <tbody>
              {rows.map((m) => (
                <tr key={m.id}>
                  <td><Link href={`/customers/${m.customer.id}`}>{m.customer.name}</Link></td>
                  <td>{m.label}</td>
                  <td>{last(m)}</td>
                  <td className="muted">{[m.autopay && (m.isDefault || m.properties > 0) ? "Autopay" : null, m.isDefault ? "the customer's default" : null, m.properties ? `${m.properties} propert${m.properties === 1 ? "y" : "ies"}` : null].filter(Boolean).join(" · ") || "Not the default"}</td>
                  {action && <td style={{ textAlign: "right" }}>{action(m)}</td>}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : <p className="muted" style={{ margin: 0 }}>{empty}</p>}
    </div>
  );
}

type Failure = FailedRow["failure"];

/**
 * On an invoice that's still owed: the last payment that failed and the ones before it. Handled takes it off
 * the "needs attention" list (until another payment on it fails); it can be put back.
 */
export function InvoiceFailures({ invoiceId, failures, open, autopayError, onChanged }: { invoiceId: string; failures: Failure[] | undefined; open: boolean; autopayError: string | null; onChanged: () => void }) {
  const action = useAction();
  const set = (handled: boolean) => action.run(async () => { await api(`/payments/attention/${invoiceId}/handled`, { body: { handled } }); onChanged(); });
  // An autopay failure from before failed payments were kept one by one.
  if (!failures?.length) return autopayError ? <p className="bad-text">Autopay didn&apos;t go through: {autopayError}</p> : null;
  const [last, ...earlier] = failures;
  const line = (f: Failure) => <>{fmtDate(f.at)}: <span className="bad-text">{f.reason}</span> <span className="muted">({[f.method, FAILURE_SOURCE[f.source] ?? f.source, formatMoney(f.amountCents)].filter(Boolean).join(" · ")})</span></>;
  return (
    <div className="notice bad" role="status" style={{ color: "var(--text)" }}>
      <ErrorBox error={action.error} />
      <div className="row" style={{ justifyContent: "space-between", gap: 12, flexWrap: "wrap" }}>
        <span><strong>Payment failed</strong> {line(last)}</span>
        {open
          ? <button type="button" className="btn" disabled={action.busy} data-tip={HANDLED_TIP} onClick={() => set(true)}>Handled</button>
          : <span className="muted">Marked as handled · <button type="button" className="linkbtn" disabled={action.busy} onClick={() => set(false)}>Put it back on the list</button></span>}
      </div>
      {earlier.length > 0 && (
        <details style={{ marginTop: 6 }}>
          <summary>{earlier.length} earlier failed payment{earlier.length === 1 ? "" : "s"} on this invoice</summary>
          <ul className="plain-list" style={{ marginTop: 6, gap: 4 }}>{earlier.map((f) => <li key={f.id}>{line(f)}</li>)}</ul>
        </details>
      )}
    </div>
  );
}
