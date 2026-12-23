"use client";
import { useCanDelete } from "@/components/delete-with-history";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { use, useEffect, useState } from "react";
import { PAYMENT_METHOD_LABELS, describeLateFeeRule, formatMoney, formatTaxRate, type LateFeeRule, type PaymentMethod } from "@crewdesk/shared";
import { API_URL, api, fmtDate, fmtDateTime } from "@/lib/api";
import { useAction, useApi } from "@/lib/hooks";
import { useAuth } from "@/lib/auth";
import { CreditForm, InvoiceCredits } from "@/components/credits";
import { ErrorBox, PageHead } from "@/components/ui";
import { AddPaymentModal } from "@/components/add-payment";
import { InvoiceFailures } from "@/components/payment-attention";
import { InvoiceFields, InvoiceStatus, SendPanel, invoiceBody, invoiceFormValue, useBillingSettings } from "@/components/invoices";
import { CustomFieldsCard } from "@/components/custom-fields";
import { RefundForm, RefundLines } from "@/components/payments-box";
import { BoxTools } from "@/components/box-tools";

export default function InvoiceDetail({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params);
  const router = useRouter();
  const invoice = useApi<any>(`/invoices/${id}`);
  const [panel, setPanel] = useState<"send" | "pay" | "edit" | "void" | null>(null);
  const [charged, setCharged] = useState<string | null>(null);
  const [refunding, setRefunding] = useState<string | null>(null);
  const [addingCredit, setAddingCredit] = useState(false);
  const { can, me } = useAuth();
  const canDelete = useCanDelete();
  const taxSettings = useBillingSettings();
  const action = useAction();
  // "Save and send" on the new-invoice page lands here with the send panel open.
  useEffect(() => {
    const url = new URL(window.location.href);
    if (url.searchParams.get("send") === "1") { setPanel("send"); url.searchParams.delete("send"); window.history.replaceState(window.history.state, "", url.pathname); }
    // Opened to take a payment (an older link to this invoice).
    if (url.searchParams.get("pay") === "1") { setPanel("pay"); url.searchParams.delete("pay"); window.history.replaceState(window.history.state, "", url.pathname); }
  }, []);
  const inv = invoice.data;
  if (invoice.error) return <><PageHead title="Invoice" /><ErrorBox error={invoice.error} /></>;
  if (!inv) return <PageHead title="Invoice" sub="Loading…" />;
  const done = () => { setPanel(null); invoice.reload(); };
  const editable = inv.status !== "void" && inv.paidCents === 0 && !(inv.creditedCents > 0);
  const title = inv.number ? `Invoice ${inv.number}` : "Draft invoice";

  return (
    <>
      <PageHead title={title} back="/invoices"
        sub={<><Link href={`/customers/${inv.customer.id}`}>{inv.customer.name}</Link> · <InvoiceStatus status={inv.status} overdue={inv.overdue} />{inv.needsMailing && <> · <span className="badge">to mail</span></>}</>}>
        {inv.status !== "void" && <button className="btn primary" onClick={() => setPanel(panel === "send" ? null : "send")}>{inv.number ? "Send again" : "Send"}</button>}
        {(inv.status === "sent" || inv.status === "partial") && <button className="btn" onClick={() => setPanel("pay")}>Add payment</button>}
        {(inv.status === "sent" || inv.status === "partial") && <button className="btn" onClick={() => setAddingCredit(!addingCredit)}>Add credit</button>}
        <a className="btn" href={`${API_URL}/invoices/${id}/pdf`} target="_blank" rel="noopener noreferrer">PDF</a>
        {editable && <button className="btn" onClick={() => setPanel(panel === "edit" ? null : "edit")}>Edit</button>}
        {inv.status === "draft" && <button className="btn danger" disabled={action.busy} onClick={() => confirm("Delete this draft? It goes to the Recycle Bin, where the owner can put it back.") && action.run(async () => { await api(`/invoices/${id}`, { method: "DELETE" }); router.push("/invoices"); })}>Delete</button>}
        {/* The owner: an invoice typed in by mistake. Voided first (the books follow the void rule), then to the Recycle Bin. */}
        {canDelete && inv.status !== "draft" && (inv.status === "void" || inv.paidCents === 0) && (
          <button className="btn danger" disabled={action.busy} data-delete-invoice title="For an invoice typed in by mistake (the owner only)"
            onClick={() => confirm(inv.status === "void"
              ? "Delete this voided invoice? It comes off the customer's history and goes to the Recycle Bin. The books aren't changed again."
              : "Delete this invoice? For one typed in by mistake.\n\nIt is voided first. In the books, one dated this month comes out; one dated in an earlier month stays in its month and is reversed today.\n\nThen it comes off every list and goes to the Recycle Bin. Put back, it returns as a voided invoice.")
              && action.run(async () => { await api(`/invoices/${id}`, { method: "DELETE" }); router.push("/invoices"); })}>Delete…</button>
        )}
        {(inv.status === "sent" || inv.status === "partial") && inv.paidCents === 0 && <button className="btn danger" onClick={() => setPanel(panel === "void" ? null : "void")}>Void</button>}
      </PageHead>
      <ErrorBox error={action.error} />
      {panel === "send" && <SendPanel invoice={inv} onDone={(msg) => { done(); if (msg) setCharged(msg); }} onClose={() => setPanel(null)} />}
      {panel === "pay" && <AddPaymentModal start={{ customerId: inv.customer.id, propertyId: inv.propertyId ?? null, invoiceId: inv.id }} onClose={() => setPanel(null)} onDone={(msg) => { setPanel(null); setCharged(msg); invoice.reload(); }} />}
      {panel === "void" && <VoidForm id={id} onDone={done} onClose={() => setPanel(null)} />}
      {charged && <div className="notice" role="status">{charged} <button type="button" className="linkbtn" onClick={() => setCharged(null)}>OK</button></div>}
      {!panel && (inv.status === "sent" || inv.status === "partial") && <InvoiceFailures invoiceId={inv.id} failures={inv.paymentFailures} open={!!inv.paymentFailureOpen} autopayError={inv.autopayError ?? null} onChanged={invoice.reload} />}
      {panel === "edit" ? <EditInvoice invoice={inv} onDone={done} /> : (
        <>
          <div className="card">
            <div className="money-box">
              <div><div className="v">{formatMoney(inv.totalCents)}</div><div className="l">Total</div></div>
              <div><div className="v">{formatMoney(inv.paidCents)}</div><div className="l">Paid{inv.creditedCents > 0 ? <> · credit <span className="ok-text">{formatMoney(inv.creditedCents)}</span></> : ""}</div></div>
              <div><div className="v" style={{ color: inv.overdue ? "var(--bad)" : undefined }}>{inv.status === "void" ? "—" : formatMoney(inv.balanceCents)}</div><div className="l">Balance{inv.overdue ? " (overdue)" : ""}</div></div>
              <div><div className="v" style={{ fontSize: 16 }}>{fmtDate(inv.dueDate)}</div><div className="l">Due</div></div>
            </div>
          </div>
          <div className="grid cols-2">
            <div className="card">
              <div className="box-head"><h2 style={{ fontSize: 16, marginTop: 0 }}>Details</h2><BoxTools name="Details" /></div>
              <dl className="facts">
                <dt>Bill to</dt><dd><strong>{inv.customer.name}</strong> <span className="muted">#{inv.customer.number}</span>{inv.customer.billTo.map((l: string) => <div key={l}>{l}</div>)}</dd>
                <dt>Service address</dt><dd>{inv.property ? <Link href={`/properties/${inv.property.id}`}>{inv.property.address}</Link> : "—"}</dd>
                <dt>Invoice date</dt><dd>{fmtDate(inv.issueDate)}</dd>
                {inv.poNumber && <><dt>PO number</dt><dd>{inv.poNumber}</dd></>}
                {inv.levelBilling && <><dt>Level billing</dt><dd><Link href={`/level-billing/${inv.levelBilling.id}`}>{inv.levelBilling.label} {inv.levelBilling.name}</Link> · {inv.levelBilling.what}</dd></>}
                {inv.voidReason && <><dt>Voided</dt><dd>{fmtDateTime(inv.voidedAt)}: {inv.voidReason}</dd></>}
              </dl>
            </div>
            <div className="card">
              <div className="box-head"><h2 style={{ fontSize: 16, marginTop: 0 }}>Delivery</h2><BoxTools name="Delivery" /></div>
              <ul className="plain-list">
                {!inv.number && <li className="muted">Not sent yet. Sending numbers it.</li>}
                {inv.autoSentAt && <li>Sent automatically {fmtDateTime(inv.autoSentAt)} (auto-send schedule)</li>}
                {inv.emailedAt && <li>Emailed {fmtDateTime(inv.emailedAt)} to {inv.emailedTo}</li>}
                {inv.needsMailing && <li>Waiting to be printed and mailed (<Link href="/invoices?status=mail">To mail</Link>)</li>}
                {inv.mailedAt && <li>Mailed {fmtDate(inv.mailedAt)}</li>}
                {inv.leftAtDoorOn && <li>Left on the door {fmtDate(inv.leftAtDoorOn)} (its bill was printed with the route sheets)</li>}
                {inv.doorBills && !inv.leftAtDoorOn && (
                  <li className={inv.doorBills.matches ? undefined : "warn-text"}>
                    A bill was printed to leave on the door ({inv.doorBills.workOrders.map((w: any) => `${w.number}, ${formatMoney(w.cents)}`).join("; ")})
                    {inv.doorBills.matches ? "." : `, but this invoice comes to ${formatMoney(inv.totalCents)}: mail it, or let them know.`}
                  </li>
                )}
                {inv.number && !inv.emailedAt && !inv.needsMailing && !inv.mailedAt && !inv.leftAtDoorOn && <li className="muted">{inv.payments.some((p: any) => p.status === "completed") ? "Not mailed: it was paid before it went out." : "Numbered, not delivered."}</li>}
                {inv.onlinePayments && inv.number && inv.status !== "void" && inv.status !== "paid" && (
                  inv.payLink
                    ? <li className="row" style={{ gap: 8 }}>Pay link works until {fmtDate(inv.payLink.expiresAt)} <CopyButton text={inv.payLink.url} label="Copy pay link" /></li>
                    : <li className="muted">Pay link expired. Send again to give the customer a new one (or they can sign in to the portal).</li>
                )}
              </ul>
              <BooksStatus inv={inv} onChange={invoice.reload} />
            </div>
          </div>
          <div className="card tablewrap">
            <table>
              <thead><tr><th style={{ width: 120 }}>Service Date</th><th>Description</th><th style={{ textAlign: "right" }}>Qty</th><th style={{ textAlign: "right" }}>Price</th><th style={{ textAlign: "right" }}>Amount</th></tr></thead>
              <tbody>
                {inv.lines.map((l: any) => (
                  <tr key={l.id}><td>{l.serviceDate ? fmtDate(l.serviceDate) : <span className="muted">—</span>}</td><td>{l.description}<div className="muted" style={{ fontSize: 12 }}>Income {l.incomeAccountCode}{l.taxRate > 0 ? ` · taxed ${formatTaxRate(l.taxRate)}` : ""}</div></td><td style={{ textAlign: "right" }}>{l.quantity}</td><td style={{ textAlign: "right" }}>{formatMoney(l.unitPriceCents)}</td><td style={{ textAlign: "right" }}>{formatMoney(l.amountCents)}</td></tr>
                ))}
                <tr><td colSpan={4} style={{ textAlign: "right" }}>Subtotal</td><td style={{ textAlign: "right" }}>{formatMoney(inv.subtotalCents)}</td></tr>
                {inv.discountCents > 0 && <tr><td colSpan={4} style={{ textAlign: "right" }}>Discount</td><td style={{ textAlign: "right" }}>-{formatMoney(inv.discountCents)}</td></tr>}
                {inv.taxCents > 0 && <tr><td colSpan={4} style={{ textAlign: "right" }}>{taxSettings.data?.taxName || "Sales tax"}</td><td style={{ textAlign: "right" }}>{formatMoney(inv.taxCents)}</td></tr>}
                <tr><td colSpan={4} style={{ textAlign: "right" }}><strong>Total</strong></td><td style={{ textAlign: "right" }}><strong>{formatMoney(inv.totalCents)}</strong></td></tr>
              </tbody>
            </table>
            {inv.notes && <p style={{ whiteSpace: "pre-wrap" }}>{inv.notes}</p>}
          </div>
          <LateFeesBox inv={inv} onChange={invoice.reload} />
          <InvoiceCredits invoice={inv} onChange={invoice.reload} />
          {addingCredit && <CreditForm customerId={inv.customer.id} properties={inv.property ? [{ id: inv.property.id, address: inv.property.address }] : []} invoiceId={id}
            onDone={() => { setAddingCredit(false); invoice.reload(); }} onClose={() => setAddingCredit(false)} />}
          <div className="card">
            <div className="box-head"><h2 style={{ fontSize: 16, marginTop: 0 }}>Payments</h2><BoxTools name="Payments" /></div>
            {inv.payments.length ? (
              <ul className="plain-list">
                {inv.payments.map((p: any) => (
                  <li key={p.id} className="stack" style={{ gap: 6 }}>
                  <div className="row" style={{ justifyContent: "space-between", opacity: p.status === "void" || p.status === "failed" || (p.refundedCents > 0 && p.refundedCents >= p.amountCents) ? 0.55 : 1 }}>
                    <span><strong>{formatMoney(p.amountCents)}</strong> {PAYMENT_METHOD_LABELS[p.method as PaymentMethod]}{p.prepaymentNumber ? ` (PP-${p.prepaymentNumber})` : ""}{p.methodDetail ? ` (${p.methodDetail})` : ""}{p.reference ? ` #${p.reference}` : ""}
                      {p.status === "pending" && <> <span className="badge warn" title="Bank payments take about 4 business days to clear">clearing</span></>}
                      {p.status === "failed" && <> <span className="badge bad" title="The bank returned it; the invoice still owes this">failed</span></>}
                      {p.refundedCents > 0 && <> <span className="badge warn">{p.refundedCents >= p.amountCents ? "refunded" : `${formatMoney(p.refundedCents)} refunded`}</span></>}
                      {" "}<span className="muted">· {fmtDate(p.receivedOn)}{p.note ? ` · ${p.note}` : ""}{p.feeCents ? ` · Stripe fee ${formatMoney(p.feeCents)}` : ""}{p.status === "void" ? " · void" : ""}</span>
                      {inv.sync?.connected && p.status === "completed" && <PaymentBooks s={inv.sync.payments?.[p.id]} />}</span>
                    {p.status === "completed" && !p.refundedCents && (p.method === "cash" || p.method === "check" || p.method === "other" || p.method === "prepaid") && (
                      <button className="btn" disabled={action.busy} onClick={() => confirm(p.method === "prepaid" ? "Void this payment? The money (and its discount) goes back to the prepayment, and the invoice owes it again. In the books, one dated this month comes out; one dated in an earlier month stays on its day and is reversed today." : "Void this payment? The invoice goes back to owing it. In the books, one dated this month comes out; one dated in an earlier month stays on its day and is reversed today.") && action.run(async () => { await api(`/invoices/${id}/payments/${p.id}/void`, { method: "POST" }); invoice.reload(); })}>Void payment</button>
                    )}
                    {p.status === "completed" && p.method !== "prepaid" && p.amountCents > p.refundedCents && can("admin", "customers") && (
                      <button className="btn" onClick={() => setRefunding(refunding === p.id ? null : p.id)}>Refund</button>
                    )}
                    {/* The owner: a payment typed in by mistake. Card and bank payments are refunded, never deleted. */}
                    {canDelete && p.status !== "pending" && (p.method === "cash" || p.method === "check" || p.method === "other" || p.method === "prepaid") && (
                      <button className="btn danger" disabled={action.busy} data-delete-payment title="For a payment typed in by mistake (the owner only)"
                        onClick={() => confirm(p.status === "void" || p.refundedCents >= p.amountCents
                          ? "Delete this payment record? It comes off the invoice's history and goes to the Recycle Bin. The books aren't changed again."
                          : "Delete this payment? For one typed in by mistake: no money is paid back.\n\nIt is voided first: the invoice goes back to owing it. In the books, one dated this month comes out; one dated in an earlier month stays on its day and is reversed today.\n\nThen it goes to the Recycle Bin. Put back, it returns as a voided payment.")
                          && action.run(async () => { await api(`/invoices/${id}/payments/${p.id}/delete`, { body: {} }); invoice.reload(); })}>Delete</button>
                    )}
                  </div>
                  <RefundLines refunds={p.refunds ?? []} />
                  {refunding === p.id && <RefundForm invoiceId={id} payment={p} onDone={() => { setRefunding(null); invoice.reload(); }} onClose={() => setRefunding(null)} />}
                  </li>
                ))}
              </ul>
            ) : <p className="muted" style={{ margin: 0 }}>No payments yet.</p>}
          </div>
          <CustomFieldsCard target="invoice" id={inv.id} canEdit={inv.status !== "void"} values={inv.custom ?? {}} onSaved={() => invoice.reload()} />
        </>
      )}
    </>
  );
}

function EditInvoice({ invoice, onDone }: { invoice: any; onDone: () => void }) {
  const [value, setValue] = useState(invoiceFormValue(invoice));
  const { busy, error, run, setError } = useAction();
  return (
    <form className="card stack" onSubmit={(e) => {
      e.preventDefault();
      const { body, error: problem } = invoiceBody(value);
      if (!body) return setError(problem ?? "Check the invoice");
      run(async () => { await api(`/invoices/${invoice.id}`, { method: "PUT", body }); onDone(); });
    }}>
      {invoice.number && <p className="muted" style={{ margin: 0 }}>This invoice was already sent. After saving, use Send again so the customer gets the corrected copy.</p>}
      <InvoiceFields value={value} onChange={setValue} lockCustomer={!!invoice.number} />
      <ErrorBox error={error} />
      <div className="row"><button className="btn primary" disabled={busy}>Save</button><button type="button" className="btn" onClick={onDone}>Cancel</button></div>
    </form>
  );
}

function VoidForm({ id, onDone, onClose }: { id: string; onDone: () => void; onClose: () => void }) {
  const [reason, setReason] = useState("");
  const { busy, error, run } = useAction();
  return (
    <form className="card stack" onSubmit={(e) => { e.preventDefault(); run(async () => { await api(`/invoices/${id}/void`, { body: { reason } }); onDone(); }); }}>
      <h2 style={{ fontSize: 16, margin: 0 }}>Void This Invoice</h2>
      <p className="muted" style={{ margin: 0 }}>It stays on record, marked void, and no longer counts as owed.</p>
      <label>Reason<input required value={reason} onChange={(e) => setReason(e.target.value)} placeholder="Duplicate, wrong customer…" /></label>
      <ErrorBox error={error} />
      <div className="row"><button className="btn danger" disabled={busy}>Void invoice</button><button type="button" className="btn" onClick={onClose}>Keep it</button></div>
    </form>
  );
}

/** The late fee steps this invoice got when it was sent, the fees added so far, and "Waive". */
function LateFeesBox({ inv, onChange }: { inv: any; onChange: () => void }) {
  const { busy, error, run } = useAction();
  const rules: LateFeeRule[] = inv.lateFeeRules ?? [];
  const fees: any[] = inv.lateFees ?? [];
  if (!rules.length && !fees.length) return null;
  const sent = inv.sentOn ?? inv.issueDate;
  return (
    <div className="card">
      <div className="box-head"><h2 style={{ fontSize: 16, marginTop: 0 }}>Late Fees</h2><BoxTools name="Late Fees" /></div>
      {rules.length > 0 && inv.status !== "void" && (
        <p className="muted" style={{ marginTop: 0 }}>If it isn&apos;t paid: {rules.map((r) => `${describeLateFeeRule(r)} (${fmtDate(addDays(sent, r.days))})`).join("; ")}. These were set when it was sent.</p>
      )}
      {fees.length > 0 ? (
        <ul className="plain-list">
          {fees.map((f) => (
            <li key={f.id} className="row" style={{ justifyContent: "space-between", opacity: f.waivedAt ? 0.6 : 1 }}>
              <span><strong>{formatMoney(f.amountCents)}</strong> at {f.days} days <span className="muted">· added {fmtDate(f.createdAt)}{f.waivedAt ? ` · waived ${fmtDate(f.waivedAt)}` : ""}</span></span>
              {!f.waivedAt && f.amountCents > 0 && inv.status !== "void" && (
                <button className="btn" disabled={busy} onClick={() => confirm(`Waive this ${formatMoney(f.amountCents)} late fee? It comes off the invoice and won't be added again.`) && run(async () => { await api(`/invoices/${inv.id}/late-fees/${f.id}/waive`, { method: "POST" }); onChange(); })}>Waive</button>
              )}
            </li>
          ))}
        </ul>
      ) : <p className="muted" style={{ margin: 0 }}>None added yet.</p>}
      <ErrorBox error={error} />
    </div>
  );
}

const addDays = (ymd: string, n: number) => new Date(Date.parse(`${ymd}T12:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);

/** Where this invoice stands in Bigcapital, with a retry when it didn't get there. */
function BooksStatus({ inv, onChange }: { inv: any; onChange: () => void }) {
  const { busy, error, run } = useAction();
  const s = inv.sync;
  if (!s?.connected || !inv.number) return null;
  const st = s.invoice?.status;
  return (
    <div className="books-status">
      <strong>Bigcapital: </strong>
      {st === "posted" ? <span className="ok-text">{inv.status === "void" ? "removed (void)" : "in the books"}</span>
        : st === "skipped" ? <span className="muted">{s.invoice.error ?? "not sent"}</span>
        : st === "failed" ? <span className="bad-text">not sent yet: {s.invoice.error}</span>
        : <span className="muted">sending…</span>}
      {(st === "failed" || !st) && <button className="btn" style={{ marginLeft: 8 }} disabled={busy} onClick={() => run(async () => { await api(`/invoices/${inv.id}/sync`, { method: "POST" }); onChange(); })}>Send to Bigcapital now</button>}
      <ErrorBox error={error} />
    </div>
  );
}

function PaymentBooks({ s }: { s: { status: string; error: string | null } | null | undefined }) {
  if (!s) return <span className="muted"> · sending to Bigcapital…</span>;
  if (s.status === "posted") return <span className="ok-text"> · in Bigcapital</span>;
  if (s.status === "skipped") return <span className="muted"> · not sent ({s.error})</span>;
  return <span className="bad-text" title={s.error ?? ""}> · not in Bigcapital yet</span>;
}

function CopyButton({ text, label }: { text: string; label: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <button type="button" className="btn" onClick={async () => {
      try { await navigator.clipboard.writeText(text); } catch { window.prompt("Copy this link:", text); }
      setCopied(true); setTimeout(() => setCopied(false), 2000);
    }}>{copied ? "Copied" : label}</button>
  );
}
