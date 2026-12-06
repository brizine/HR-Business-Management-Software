"use client";
import Link from "next/link";
import { useEffect, useState } from "react";
import { AGING_BUCKETS, formatMoney, type AgingKey } from "@crewdesk/shared";
import { API_URL, api, fmtDate } from "@/lib/api";
import { useAction, useApi } from "@/lib/hooks";
import { ErrorBox } from "@/components/ui";

type Line = {
  id: string; number: number | null; issueDate: string; dueDate: string; serviceAddress: string | null;
  totalCents: number; paidCents: number; balanceCents: number; pendingCents: number; daysLate: number;
};
type Statement = {
  date: string; customer: { id: string; number: number; name: string; billTo: string[]; email: string | null; copies: string[] };
  invoices: Line[]; totalDueCents: number; overdueCents: number; pendingCents: number; aging: Record<AgingKey, number>;
  creditCents: number; prepaidCents: number; payOnline: string | null; emailReady: boolean;
};

/**
 * A customer's statement: every invoice they still owe on, oldest first, with how late each is, what it comes to and
 * how late the money is. Open the PDF to print it, or email it (the PDF goes with it, and a link to pay).
 */
export function StatementModal({ customerId, onClose, onSent }: { customerId: string; onClose: () => void; onSent: (message: string) => void }) {
  const st = useApi<Statement>(`/statements/${customerId}`);
  const action = useAction();
  const [emailing, setEmailing] = useState(false);
  const [to, setTo] = useState<string | null>(null);
  const [message, setMessage] = useState("");
  useEffect(() => {
    const esc = (e: KeyboardEvent) => { if (e.key === "Escape") onClose(); };
    window.addEventListener("keydown", esc);
    return () => window.removeEventListener("keydown", esc);
  }, [onClose]);
  const s = st.data;
  const address = to ?? s?.customer.email ?? "";
  const send = () => action.run(async () => {
    const r = await api<{ sentTo: string[] }>(`/statements/${customerId}/send`, { body: { emailTo: address.trim() || null, message: message.trim() || null } });
    onSent(`Statement emailed to ${r.sentTo.join(", ")}. It's on the timeline and in their Email conversation.`);
  });
  return (
    <div className="cal-modal-backdrop" onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div className="cal-modal card stack pay-modal" role="dialog" aria-label="Statement">
        <div className="row" style={{ justifyContent: "space-between" }}>
          <h2 style={{ margin: 0 }}>Statement{s ? ` for ${s.customer.name}` : ""}</h2>
          <button type="button" className="btn" onClick={onClose} aria-label="Close">✕</button>
        </div>
        <ErrorBox error={st.error ?? action.error} />
        {!s ? !st.error && <p className="muted">Loading…</p> : (
          <>
            <p className="muted" style={{ margin: 0 }}>
              As of {fmtDate(s.date)}: every sent invoice that isn&apos;t fully paid, oldest first. Drafts and paid invoices aren&apos;t on it.
            </p>
            {s.invoices.length ? (
              <>
                <div className="tablewrap">
                  <table>
                    <thead><tr><th>Invoice</th><th>Date</th><th>Due</th><th>For</th><th className="num">Amount</th><th className="num">Paid</th><th className="num">Still owed</th></tr></thead>
                    <tbody>
                      {s.invoices.map((i) => (
                        <tr key={i.id}>
                          <td><Link href={`/invoices/${i.id}`}>{i.number}</Link></td>
                          <td>{fmtDate(i.issueDate)}</td>
                          <td>{fmtDate(i.dueDate)}{i.daysLate > 0 && <div className="bad-text" style={{ fontSize: 12 }}>{i.daysLate} day{i.daysLate === 1 ? "" : "s"} past due</div>}</td>
                          <td>{i.serviceAddress ?? <span className="muted">No property</span>}{i.pendingCents > 0 && <div className="muted" style={{ fontSize: 12 }}>{formatMoney(i.pendingCents)} bank payment on its way</div>}</td>
                          <td className="num">{formatMoney(i.totalCents)}</td>
                          <td className="num">{i.paidCents ? formatMoney(i.paidCents) : "-"}</td>
                          <td className="num"><strong>{formatMoney(i.balanceCents)}</strong></td>
                        </tr>
                      ))}
                    </tbody>
                    <tfoot>
                      <tr><td colSpan={6} className="num"><strong>Total due</strong></td><td className="num"><strong>{formatMoney(s.totalDueCents)}</strong></td></tr>
                      {s.pendingCents > 0 && <tr><td colSpan={6} className="num">Bank payments on their way</td><td className="num">-{formatMoney(s.pendingCents)}</td></tr>}
                      {s.pendingCents > 0 && <tr><td colSpan={6} className="num"><strong>Left to pay</strong></td><td className="num"><strong>{formatMoney(s.totalDueCents - s.pendingCents)}</strong></td></tr>}
                    </tfoot>
                  </table>
                </div>
                <div className="stmt-aging" aria-label="How late it is">
                  {AGING_BUCKETS.map((b) => (
                    <div key={b.key} className={b.key !== "current" && s.aging[b.key] > 0 ? "late" : undefined}>
                      <span>{b.label}</span><strong>{formatMoney(s.aging[b.key])}</strong>
                    </div>
                  ))}
                </div>
              </>
            ) : <p className="notice" role="status" style={{ margin: 0 }}>{s.customer.name} owes nothing. The PDF says so, if they&apos;ve asked for one.</p>}
            {(s.creditCents > 0 || s.prepaidCents > 0) && (
              <p className="muted" style={{ margin: 0 }}>
                {[s.creditCents > 0 ? `Credit not used yet: ${formatMoney(s.creditCents)}` : null, s.prepaidCents > 0 ? `Prepaid for coming services: ${formatMoney(s.prepaidCents)}` : null].filter(Boolean).join(" · ")}. Both print on the statement.
              </p>
            )}
            {emailing && (
              <div className="stack" style={{ gap: 8 }}>
                <label>Email it to
                  <input type="email" value={address} onChange={(e) => setTo(e.target.value)} placeholder="name@example.com" autoFocus />
                </label>
                {s.customer.copies.length > 0 && <span className="muted" style={{ fontSize: 13 }}>A copy goes to {s.customer.copies.join(", ")} (contacts who get invoices).</span>}
                <label>Note to add (optional)
                  <textarea rows={2} value={message} maxLength={2000} onChange={(e) => setMessage(e.target.value)} />
                </label>
                <span className="muted" style={{ fontSize: 13 }}>
                  The PDF goes with it{s.payOnline ? ", and a link where they can pay every invoice on it at once" : ", and a link to their portal"}. The wording is the &quot;Statement (Crewdesk)&quot; template in Resources → Templates.
                </span>
              </div>
            )}
            <div className="row" style={{ gap: 8, justifyContent: "flex-end", flexWrap: "wrap" }}>
              <a className="btn" href={`${API_URL}/statements/${customerId}/pdf`} target="_blank" rel="noopener noreferrer">Open the PDF</a>
              {s.invoices.length > 0 && (emailing
                ? <button type="button" className="btn primary" disabled={action.busy || !address.trim()} onClick={send}>{action.busy ? "Sending…" : "Send"}</button>
                : <button type="button" className="btn primary" disabled={!s.emailReady} data-tip={s.emailReady ? undefined : "Email isn't set up on this server yet"} onClick={() => setEmailing(true)}>Email it…</button>)}
            </div>
          </>
        )}
      </div>
    </div>
  );
}
