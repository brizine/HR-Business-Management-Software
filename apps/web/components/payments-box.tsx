"use client";
import Link from "next/link";
import { useEffect, useState } from "react";
import { PAYMENT_ROW_STATUS_LABELS, formatMoney } from "@crewdesk/shared";
import { api, fmtDate, today as localToday } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { useAction, useApi } from "@/lib/hooks";
import { Empty, ErrorBox } from "@/components/ui";
import { useCanDelete } from "@/components/delete-with-history";

/**
 * The Payments box: every payment and prepayment for a customer or for one property, each with what can be done
 * to it right there (refund it, void it, take a prepayment's invoice back). The same parts, with the same forms,
 * are a payment's details on Billing → Payments, and the refund form is the invoice page's too.
 */

export const REFUND_REASON_LABELS: Record<string, string> = { requested_by_customer: "Requested by customer", duplicate: "Duplicate payment", fraudulent: "Fraudulent" };
export const PAY_METHOD_LABELS: Record<string, string> = { card: "Card", ach: "Bank (ACH)", check: "Check", cash: "Cash", other: "Other" };

export type PaymentRow = {
  key: string; receivedOn: string; customer: { id: string; name: string } | null; addresses: { id: string; address: string }[]; invoiceNumbers: number[];
  methods: string[]; methodDetail: string | null; reference: string | null; memo: string | null; amountCents: number; refundedCents: number; leftCents: number;
  status: string; kind: "payment" | "prepayment" | "both"; recordedBy: string | null;
  /** What could still go back to the customer: what's left of a completed payment, and what a prepayment hasn't used. */
  refundableCents: number; prepaymentNumbers: number[]; prepaymentLabel: string | null;
};
type RefundRow = { id: string; amountCents: number; refundedOn: string; status: string; reason: string | null; note: string | null; how?: "crewdesk" | "stripe" | "recorded"; stripeRefundId?: string | null; createdById?: string | null };
export type InvoicePart = {
  id: string; invoiceId: string; invoiceNumber: number | null; amountCents: number; refundedCents: number; method: string; methodDetail: string | null; status: string;
  reference: string | null; note: string | null; online: boolean; leftCents: number; canVoid: boolean; canRefund: boolean; refunds: RefundRow[];
};
export type PrepaymentPart = {
  id: string; number: number; description: string; amountCents: number; discountCents: number; coversCents: number; appliedCents: number; appliedDiscountCents: number;
  refundedCents: number; leftCents: number; status: string; method: string | null; methodDetail: string | null; discountReversed: boolean; online: boolean; canRefund: boolean;
  receivedOn?: string | null;
  services: string[]; packages: string[]; properties: string[];
  paid: { paymentId: string; invoiceId: string; invoiceNumber: number | null; amountCents: number; receivedOn: string }[];
};
type Detail = { customerId: string; invoices: InvoicePart[]; prepayments: PrepaymentPart[] };

const fmtDay = (d: string) => new Date(`${d}T12:00:00Z`).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric", timeZone: "UTC" });
const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];

/** How a refund reads under its payment: how much, when, how it's going, where it was made and why. */
export function RefundLines({ refunds }: { refunds: RefundRow[] }) {
  if (!refunds?.length) return null;
  return (
    <ul className="plain-list refund-list">
      {refunds.map((r) => {
        const how = r.how ?? (r.stripeRefundId ? (r.createdById ? "crewdesk" : "stripe") : "recorded");
        return (
          <li key={r.id} style={{ opacity: r.status === "failed" || r.status === "canceled" ? 0.6 : 1 }}>
            ↩ Refunded <strong>{formatMoney(r.amountCents)}</strong> <span className="muted">· {fmtDate(r.refundedOn)}</span>
            {r.status === "pending" && <> <span className="badge warn">on its way</span></>}
            {(r.status === "failed" || r.status === "canceled") && <> <span className="badge bad">{r.status}: not refunded</span></>}
            <span className="muted"> · {how === "recorded" ? "paid back by the office" : how === "crewdesk" ? "in Crewdesk" : "in Stripe"}{r.reason ? ` · ${REFUND_REASON_LABELS[r.reason] ?? r.reason}` : ""}{r.note ? ` · ${r.note}` : ""}</span>
          </li>
        );
      })}
    </ul>
  );
}

/**
 * Refunds part or all of a payment on an invoice. Paid online (a card or bank account): the money goes back through
 * Stripe. Cash, a check or "other": the office pays it back itself, and this records it.
 */
export function RefundForm({ invoiceId, payment, onDone, onClose }: {
  invoiceId: string;
  payment: { id: string; amountCents: number; refundedCents: number; method: string; methodDetail?: string | null; online?: boolean; stripePaymentId?: string | null; receivedOn?: string | null };
  onDone: (message: string) => void; onClose: () => void;
}) {
  const online = payment.online ?? !!payment.stripePaymentId;
  const left = payment.amountCents - payment.refundedCents;
  const [amount, setAmount] = useState((left / 100).toFixed(2));
  const [reason, setReason] = useState("requested_by_customer");
  const [note, setNote] = useState("");
  const [paidBack, setPaidBack] = useState("");
  // The day it was paid back: the date of its own entry in the books.
  const [paidBackOn, setPaidBackOn] = useState(localToday());
  // Left as it came, the server uses the company's own today (this computer's clock may be in another time zone).
  const [dayPicked, setDayPicked] = useState(false);
  const [writeOff, setWriteOff] = useState(false);
  const { busy, error, run } = useAction();
  const cents = Math.round(Number(amount) * 100);
  const valid = Number.isFinite(cents) && cents > 0 && cents <= left;
  const what = PAY_METHOD_LABELS[payment.method]?.toLowerCase() ?? "payment";
  return (
    <form className="card stack refund-form" data-refund-form={online ? "online" : "recorded"} onSubmit={(e) => {
      e.preventDefault();
      if (!confirm(online
        ? `Refund ${formatMoney(cents)} to ${payment.methodDetail ?? "the customer"}? This sends the money back and can't be undone.`
        : `Record that ${formatMoney(cents)} of this ${what} payment was paid back? Crewdesk sends no money: you pay the customer back yourself.`)) return;
      run(async () => {
        await api(`/invoices/${invoiceId}/payments/${payment.id}/refund`, { body: { amountCents: cents, reason, note: note || null, writeOff, ...(online ? {} : { paidBack: paidBack || null, paidBackOn: dayPicked && paidBackOn ? paidBackOn : null }) } });
        onDone(online ? `Refunded ${formatMoney(cents)}${payment.methodDetail ? ` to ${payment.methodDetail}` : ""}.` : `Recorded: ${formatMoney(cents)} paid back.`);
      });
    }}>
      <h3 style={{ margin: 0, fontSize: 15 }}>{online ? `Refund ${payment.methodDetail ? `to ${payment.methodDetail}` : "This Payment"}` : `Record a Refund of This ${PAY_METHOD_LABELS[payment.method] ?? "Payment"}`}</h3>
      {online ? (
        <p className="muted" style={{ margin: 0 }}>
          The money goes back through Stripe ({payment.method === "ach" ? "bank refunds take up to 5 business days" : "cards show it in 5–10 business days"}) and the customer gets an email.
          Stripe keeps its original fee.
        </p>
      ) : (
        <p className="muted" style={{ margin: 0 }}>
          Crewdesk sends no money for a {what} payment: pay the customer back yourself, then record it here so the payment, the invoice and your books are right.
          The customer isn&apos;t emailed. (Entered by mistake? Void the payment instead.)
        </p>
      )}
      <div className="formgrid">
        <label>Amount ($)<input inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} /><span className="muted" style={{ fontSize: 12 }}>Up to {formatMoney(left)}</span></label>
        <label>Reason<select value={reason} onChange={(e) => setReason(e.target.value)}>{Object.entries(REFUND_REASON_LABELS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></label>
      </div>
      {!online && (
        <div className="formgrid">
          <label>How you paid it back<input value={paidBack} onChange={(e) => setPaidBack(e.target.value)} maxLength={80} placeholder="Check 3105, cash…" /></label>
          <label>Day you paid it back<input type="date" value={paidBackOn} max={localToday()} min={payment.receivedOn ?? undefined} onChange={(e) => { setPaidBackOn(e.target.value); setDayPicked(true); }} required />
            <span className="muted" style={{ fontSize: 12 }}>The date of its entry in your books</span></label>
        </div>
      )}
      <label>Note (for your records)<input value={note} onChange={(e) => setNote(e.target.value)} maxLength={450} placeholder="Missed the back yard, double payment…" /></label>
      <label className="check"><input type="checkbox" checked={writeOff} onChange={(e) => setWriteOff(e.target.checked)} /> Write it off: the customer won&apos;t owe this again (adds a credit for the refund to this invoice)</label>
      {!writeOff && <p className="muted" style={{ margin: 0 }}>Without writing it off, the invoice owes the refunded amount again (for example, a payment made with the wrong card).</p>}
      <ErrorBox error={error} />
      <div className="row">
        <button className="btn danger" disabled={busy || !valid}>{busy ? (online ? "Refunding…" : "Recording…") : `${online ? "Refund" : "Record refund of"} ${valid ? formatMoney(cents) : ""}`}</button>
        <button type="button" className="btn" onClick={onClose}>Cancel</button>
      </div>
    </form>
  );
}

/** Refunds what's left of a prepayment and closes it: back to the card or bank account, or paid back by the office and recorded. */
function PrepaymentRefundForm({ p, onDone, onClose }: { p: PrepaymentPart; onDone: (message: string) => void; onClose: () => void }) {
  const [reference, setReference] = useState("");
  // The day it was paid back: the date of its entry in the books. Left as it came, the server uses the company's today.
  const [day, setDay] = useState(localToday());
  const [dayPicked, setDayPicked] = useState(false);
  const { busy, error, run } = useAction();
  const discount = p.discountCents > 0 && !p.discountReversed;
  return (
    <form className="card stack refund-form" data-refund-form={p.online ? "prepayment-online" : "prepayment-recorded"} onSubmit={(e) => {
      e.preventDefault();
      if (!confirm(p.online
        ? `Refund ${formatMoney(p.leftCents)} to ${p.methodDetail ?? "their card or bank account"}? This sends the money back, closes PP-${p.number} and can't be undone.`
        : `Record that ${formatMoney(p.leftCents)} was paid back and close PP-${p.number}? Crewdesk sends no money: you pay the customer back yourself.`)) return;
      run(async () => {
        await api(`/prepayments/${p.id}/refund`, { body: { reference: p.online ? null : reference.trim() || null, ...(p.online ? {} : { refundedOn: dayPicked && day ? day : null }) } });
        onDone(`Refunded ${formatMoney(p.leftCents)}; PP-${p.number} is closed.`);
      });
    }}>
      <h3 style={{ margin: 0, fontSize: 15 }}>Refund What&apos;s Left of PP-{p.number}</h3>
      <p className="muted" style={{ margin: 0 }}>
        <strong style={{ color: "var(--text)" }}>{formatMoney(p.leftCents)}</strong> is left of the {formatMoney(p.amountCents)} paid.{" "}
        {p.online
          ? <>It goes back to {p.methodDetail ?? "the card or bank account it was paid with"} through Stripe.</>
          : <>Crewdesk sends no money for a {PAY_METHOD_LABELS[p.method ?? "other"]?.toLowerCase() ?? "cash"} prepayment: pay the customer back yourself, then record it here.</>}
        {" "}The customer gets an email saying it was refunded, and the prepayment is closed.
      </p>
      {p.appliedCents > 0 && <p className="muted" style={{ margin: 0 }}>The {formatMoney(p.appliedCents)} it has paid on invoices isn&apos;t part of this. To give that back too, take those invoices back first (under <em>Invoices it paid</em>).</p>}
      {discount && <p className="warn-text" style={{ margin: 0 }}>It came with a {formatMoney(p.discountCents)} discount for paying ahead. If the customer is cancelling, use <em>Take back discount</em> first: that changes what&apos;s left.</p>}
      {!p.online && (
        <div className="formgrid">
          <label>How you paid it back<input value={reference} onChange={(e) => setReference(e.target.value)} maxLength={80} placeholder="Check 3105, cash…" /></label>
          <label>Day you paid it back<input type="date" value={day} max={localToday()} min={p.receivedOn ?? undefined} onChange={(e) => { setDay(e.target.value); setDayPicked(true); }} required />
            <span className="muted" style={{ fontSize: 12 }}>The date of its entry in your books</span></label>
        </div>
      )}
      <ErrorBox error={error} />
      <div className="row">
        <button className="btn danger" disabled={busy}>{busy ? "Refunding…" : `Refund ${formatMoney(p.leftCents)} and close it`}</button>
        <button type="button" className="btn" onClick={onClose}>Cancel</button>
      </div>
    </form>
  );
}

/**
 * One payment's parts: each invoice it paid and what was left on the account (a prepayment), with what can be done
 * to each in place. startRefund: the row's Refund button was clicked, so the refund form opens by itself when
 * there's only one thing to refund.
 */
export function PaymentParts({ k, onChanged, startRefund }: { k: string; onChanged: (message: string) => void; /** Counts the clicks on the row's Refund button (0: not clicked). */ startRefund?: number }) {
  const { can } = useAuth();
  const admin = can("admin", "customers");
  const canDelete = useCanDelete();
  const d = useApi<Detail>(`/payments/detail/${encodeURIComponent(k)}`);
  const action = useAction();
  const [form, setForm] = useState<string | null>(null);
  const done = (m: string) => { setForm(null); d.reload(); onChanged(m); };
  const act = (path: string, body: unknown, msg: string) => action.run(async () => { await api(path, { body }); done(msg); });
  // Opened from the row's Refund button: go straight to the form when one thing can be refunded.
  const [handled, setHandled] = useState(0);
  useEffect(() => {
    if (!startRefund || handled === startRefund || !d.data || !admin) return;
    setHandled(startRefund);
    const able = [...d.data.invoices.filter((p) => p.canRefund).map((p) => `pay-${p.id}`), ...d.data.prepayments.filter((p) => p.canRefund).map((p) => `pp-${p.id}`)];
    if (able.length === 1) setForm(able[0]);
  }, [startRefund, handled, d.data, admin]);
  if (d.error) return <ErrorBox error={d.error} />;
  if (!d.data) return <p className="muted">Loading…</p>;
  const anyRefund = d.data.invoices.some((p) => p.canRefund) || d.data.prepayments.some((p) => p.canRefund);
  return (
    <div className="stack" style={{ gap: 8 }} data-payment-parts>
      {d.data.invoices.map((p) => (
        <div key={p.id} className="stack" style={{ gap: 4 }} data-part="invoice">
          <div className="row" style={{ justifyContent: "space-between", gap: 12 }}>
            <span>
              <Link href={`/invoices/${p.invoiceId}`}>Invoice {p.invoiceNumber}</Link>: {formatMoney(p.amountCents)}
              {p.refundedCents > 0 && <span className="bad-text"> ({formatMoney(p.refundedCents)} refunded)</span>}
              {p.status !== "completed" && <span className="badge" style={{ marginLeft: 6 }}>{PAYMENT_ROW_STATUS_LABELS[p.status] ?? p.status}</span>}
              {p.note && <span className="muted"> · {p.note}</span>}
            </span>
            <span className="row" style={{ gap: 6 }}>
              {p.canVoid && <button type="button" className="btn" disabled={action.busy} title="It was entered by mistake: the invoice owes it again" onClick={() => confirm(`Void this ${formatMoney(p.amountCents)} payment on invoice ${p.invoiceNumber}? The invoice will owe it again. In the books, one dated this month comes out; one dated in an earlier month stays on its day and is reversed today.`) && act(`/invoices/${p.invoiceId}/payments/${p.id}/void`, {}, "Voided; the invoice owes it again.")}>Void</button>}
              {p.canRefund && admin && <button type="button" className="btn" aria-expanded={form === `pay-${p.id}`} onClick={() => setForm(form === `pay-${p.id}` ? null : `pay-${p.id}`)}>Refund</button>}
            </span>
          </div>
          {p.status === "pending" && <span className="muted" style={{ fontSize: 13 }}>A bank payment takes about 4 business days to clear. It can be refunded once it has.</span>}
          <RefundLines refunds={p.refunds} />
          {form === `pay-${p.id}` && <RefundForm invoiceId={p.invoiceId} payment={p} onDone={done} onClose={() => setForm(null)} />}
        </div>
      ))}
      {d.data.prepayments.map((p) => (
        <div key={p.id} className="stack" style={{ gap: 4 }} data-part="prepayment">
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
                {p.canRefund && <button type="button" className="btn" aria-expanded={form === `pp-${p.id}`} onClick={() => setForm(form === `pp-${p.id}` ? null : `pp-${p.id}`)}>Refund what&apos;s left</button>}
                {p.status === "open" && p.appliedCents === 0 && p.method !== "card" && p.method !== "ach" && (
                  <button type="button" className="btn danger" disabled={action.busy} title="It was entered by mistake" onClick={() => { const r = prompt(`Void PP-${p.number}?\n\nIn the books, a prepayment received this month comes out; one received in an earlier month stays on its day and is reversed today.\n\nReason:`); if (r?.trim()) act(`/prepayments/${p.id}/void`, { reason: r.trim() }, "Voided."); }}>Void</button>
                )}
                {/* The owner: a prepayment typed in by mistake. One paid by card or bank is refunded, never deleted. */}
                {canDelete && p.status !== "pending" && (p.status === "requested" || p.status === "void" || (p.method !== "card" && p.method !== "ach")) && (
                  <button type="button" className="btn danger" disabled={action.busy} data-delete-prepayment title="For a prepayment typed in by mistake (the owner only)"
                    onClick={() => confirm(p.status === "void"
                      ? `Delete the record of PP-${p.number}? It goes to the Recycle Bin. The books aren't changed again.`
                      : `Delete PP-${p.number}? For one typed in by mistake: no money is paid back.\n\nIt is voided first. In the books, a prepayment received this month comes out; one received in an earlier month stays on its day and is reversed today.\n\nThen it goes to the Recycle Bin. Put back, it returns as a voided prepayment.`)
                      && act(`/prepayments/${p.id}/delete`, {}, "Deleted. It's in the Recycle Bin.")}>Delete</button>
                )}
              </span>
            )}
          </div>
          {(p.services.length > 0 || p.packages.length > 0 || p.properties.length > 0) && (
            <span className="muted" style={{ fontSize: 13 }}>
              For {[...p.packages, ...p.services].join(", ") || "any service"}{p.properties.length ? ` at ${p.properties.join("; ")}` : ""}
            </span>
          )}
          {p.paid.length > 0 && (
            <div data-paid-from>
              <span className="muted" style={{ fontSize: 13 }}>Invoices it paid:</span>
              <ul className="plain-list refund-list">
                {p.paid.map((x) => (
                  <li key={x.paymentId} className="row" style={{ gap: 8 }}>
                    <span><Link href={`/invoices/${x.invoiceId}`}>Invoice {x.invoiceNumber}</Link>: {formatMoney(x.amountCents)} <span className="muted">· {fmtDate(x.receivedOn)}</span></span>
                    {p.status === "open" && (
                      <button type="button" className="linkbtn" disabled={action.busy} title="Puts this money (and its discount) back on the prepayment, to refund with the rest; the invoice owes it again"
                        onClick={() => confirm(`Take the ${formatMoney(x.amountCents)} that PP-${p.number} paid on invoice ${x.invoiceNumber} back onto the prepayment? The invoice will owe it again.\n\nIn the books, one dated this month comes out; one dated in an earlier month stays on its day and is reversed today.`) && act(`/invoices/${x.invoiceId}/payments/${x.paymentId}/void`, {}, `Taken back: ${formatMoney(x.amountCents)} is on PP-${p.number} again, and invoice ${x.invoiceNumber} owes it.`)}>Take back</button>
                    )}
                  </li>
                ))}
              </ul>
            </div>
          )}
          {form === `pp-${p.id}` && <PrepaymentRefundForm p={p} onDone={done} onClose={() => setForm(null)} />}
        </div>
      ))}
      {!admin && anyRefund && <span className="muted" style={{ fontSize: 13 }}>Refunds send money back, so they need an admin in Customers &amp; billing.</span>}
      <ErrorBox error={action.error} />
    </div>
  );
}

/** What a row is for: its invoices' numbers, and the prepayment it made. */
export function paidFor(r: PaymentRow) {
  const parts = [
    r.invoiceNumbers.length ? `Invoice${r.invoiceNumbers.length > 1 ? "s" : ""} ${r.invoiceNumbers.join(", ")}` : null,
    r.prepaymentNumbers?.length ? `${r.invoiceNumbers.length ? "left on account as " : "Prepayment "}${r.prepaymentNumbers.map((n) => `PP-${n}`).join(", ")}` : null,
  ].filter(Boolean);
  return parts.join(", ") || "—";
}

/**
 * The list: a customer's payments, or one property's, newest first, with a Refund button on each one that has
 * money that could go back. Clicking a row opens its parts.
 */
export function PaymentsList({ scope, showProperty, onChanged }: {
  scope: { customerId: string } | { propertyId: string };
  /** A customer with several properties: say which property each payment was for. */
  showProperty?: boolean;
  /** Something was refunded, voided or taken back: the page's account box and invoices follow. */
  onChanged?: () => void;
}) {
  const { can } = useAuth();
  const admin = can("admin", "customers");
  const now = localToday();
  const [year, setYear] = useState("");
  const [month, setMonth] = useState("");
  const [limit, setLimit] = useState(25);
  const [open, setOpen] = useState<string | null>(null);
  const [refunding, setRefunding] = useState<{ key: string; n: number } | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const thisYear = Number(now.slice(0, 4));
  const years = Array.from({ length: 8 }, (_, i) => thisYear - i);
  const range = (): Record<string, string> => {
    if (!year) return {};
    if (!month) return { from: `${year}-01-01`, to: `${year}-12-31` };
    const m = Number(month), last = new Date(Date.UTC(Number(year), m, 0)).getUTCDate();
    return { from: `${year}-${String(m).padStart(2, "0")}-01`, to: `${year}-${String(m).padStart(2, "0")}-${last}` };
  };
  const qs = new URLSearchParams({ ...scope, ...range(), limit: String(limit) });
  const list = useApi<{ rows: PaymentRow[]; more: boolean; total: { count: number; amountCents: number } }>(`/payments?${qs}`);
  const rows = list.data?.rows ?? [];
  const cols = 6 + (showProperty ? 1 : 0);
  return (
    <div className="stack pc-section" data-payments-list>
      <div className="pc-sub">
        <h3>Payments{list.data?.total.count ? <span className="muted" style={{ fontWeight: 400 }}> · {list.data.total.count}</span> : null}</h3>
        <div className="row no-print" style={{ gap: 6 }}>
          <select value={month} disabled={!year} onChange={(e) => setMonth(e.target.value)} aria-label="Month" style={{ width: "auto" }}>
            <option value="">All months</option>{MONTHS.map((m, i) => <option key={m} value={i + 1}>{m}</option>)}
          </select>
          <select value={year} onChange={(e) => { setYear(e.target.value); if (!e.target.value) setMonth(""); }} aria-label="Year" style={{ width: "auto" }}>
            <option value="">All years</option>{years.map((y) => <option key={y} value={y}>{y}</option>)}
          </select>
        </div>
      </div>
      {notice && <div className="notice" role="status">{notice} <button type="button" className="linkbtn" onClick={() => setNotice(null)}>OK</button></div>}
      <ErrorBox error={list.error} />
      {rows.length ? (
        <div className="tablewrap">
          <table className="pay-table">
            <thead><tr><th>Date</th><th>Paid for</th>{showProperty && <th>Property</th>}<th>How</th><th className="num">Amount</th><th>Status</th><th aria-label="Refund" /></tr></thead>
            <tbody>
              {rows.map((r) => {
                const isOpen = open === r.key;
                const how = r.methods.map((m) => PAY_METHOD_LABELS[m] ?? m).join(", ");
                return (
                  <PaymentRowView key={r.key} r={r} isOpen={isOpen} how={how} cols={cols} showProperty={showProperty} admin={admin} startRefund={refunding?.key === r.key ? refunding.n : 0}
                    onToggle={() => { setOpen(isOpen ? null : r.key); setRefunding(null); }}
                    onRefund={() => { setOpen(r.key); setRefunding({ key: r.key, n: (refunding?.n ?? 0) + 1 }); }}
                    onChanged={(m) => { setNotice(m); setRefunding(null); list.reload(); onChanged?.(); }} />
                );
              })}
            </tbody>
          </table>
          {list.data?.more && <button type="button" className="btn no-print" onClick={() => setLimit(limit + 50)}>Show more</button>}
        </div>
      ) : <Empty>{list.loading ? "Loading…" : year ? "No payments then." : "No payments yet."}</Empty>}
    </div>
  );
}

function PaymentRowView({ r, isOpen, how, cols, showProperty, admin, startRefund, onToggle, onRefund, onChanged }: {
  r: PaymentRow; isOpen: boolean; how: string; cols: number; showProperty?: boolean; admin: boolean; startRefund: number;
  onToggle: () => void; onRefund: () => void; onChanged: (message: string) => void;
}) {
  return (
    <>
      <tr className={`pay-row${isOpen ? " open" : ""}${r.status === "void" ? " void" : ""}`} onClick={onToggle} style={{ cursor: "pointer" }} aria-expanded={isOpen} data-payment-row={r.kind}>
        <td className="nowrap">{fmtDay(r.receivedOn)}</td>
        <td>{paidFor(r)}{r.kind === "prepayment" && r.prepaymentLabel ? <div className="muted" style={{ fontSize: 12 }}>{r.prepaymentLabel}</div> : null}</td>
        {showProperty && <td>{r.addresses.map((a) => <div key={a.id}><Link href={`/properties/${a.id}`} onClick={(e) => e.stopPropagation()}>{a.address}</Link></div>)}</td>}
        <td>{how}{r.methodDetail ? <div className="muted" style={{ fontSize: 12 }}>{r.methodDetail}</div> : null}{r.reference ? <div className="muted" style={{ fontSize: 12 }}>#{r.reference}</div> : null}</td>
        <td className="num">
          {formatMoney(r.amountCents)}
          {r.refundedCents > 0 && <div className="bad-text" style={{ fontSize: 12 }}>−{formatMoney(r.refundedCents)} refunded</div>}
          {r.leftCents > 0 && <div className="muted" style={{ fontSize: 12 }}>{formatMoney(r.leftCents)} left on account</div>}
        </td>
        <td>{PAYMENT_ROW_STATUS_LABELS[r.status] ?? r.status}</td>
        <td className="num no-print">
          {admin && r.refundableCents > 0
            ? <button type="button" className="btn" data-refund-row onClick={(e) => { e.stopPropagation(); onRefund(); }} title={`Up to ${formatMoney(r.refundableCents)} can go back`}>Refund</button>
            : <span className="muted" style={{ fontSize: 12 }}>{isOpen ? "Hide" : "Details"}</span>}
        </td>
      </tr>
      {isOpen && <tr className="pay-detail"><td colSpan={cols}><PaymentParts k={r.key} startRefund={startRefund} onChanged={onChanged} /></td></tr>}
    </>
  );
}
