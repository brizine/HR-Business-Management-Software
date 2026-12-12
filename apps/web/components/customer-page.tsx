"use client";
import { BringBackPicker, useBringBack } from "@/components/bring-back";
import Link from "next/link";
import { useEffect, useState } from "react";
import { formatMoney, formatPhone, isInactive, upcomingBilling, visitNumber, type PrepaymentForRow } from "@crewdesk/shared";
import { api, fmtDate, today as localToday } from "@/lib/api";
import { useAction, useApi } from "@/lib/hooks";
import { Empty, ErrorBox } from "@/components/ui";
import { customerBody, customerFormValue } from "@/components/customers";
import { BillingBadge, visitWhen, type Visit } from "@/components/visits";
import { PackageRows, usePackagesOn } from "@/components/packages";
import { CustomerSeriesList, type SeriesInfo } from "@/components/visit-series";
import { CustomerBillingRules, describeCustomerRules } from "@/components/billing-rules";
import { AddPaymentButton } from "@/components/add-payment";
import { StatementModal } from "@/components/statement";
import { CreditsSection } from "@/components/credits";
import { PaymentsList } from "@/components/payments-box";
import { Icon } from "@/components/icons";
import { EmailDialog } from "@/components/email-replies";
import { BoxTools, useBoxTab } from "@/components/box-tools";

/**
 * Boxes on a customer's page, laid out like Homeworks': the account summary with a revenue
 * projection, customer notes, call notes and the timeline, work orders, payments by month, stats, delivery
 * preference, invoice defaults and the customer portal.
 */

type Summary = { outstandingCents: number; pastDueCents: number; paidThisYearCents: number; creditCents: number; prepaidCents: number; uninvoicedCents: number; customerId: string | null };
type Stats = {
  collectedCents: number; balanceCents: number; pastDueInvoices: number; visitsDone: number; averageVisitCents: number; lastService: string | null; nextService: string | null;
  projection: { todayCents: number; weekCents: number; monthCents: number; yearCents: number };
};

/**
 * Call, text and email, first at the top right of a customer's or property's page (the same icons as the top bar):
 * the phone opens Talkroute (the computer's calling app) at their number; text and email are the page's own. Each is
 * grey when there's nothing to reach them on: no number to call or text, no address to email.
 */
export function ReachButtons({ name, phone, email, onText, onEmail, missing }: {
  name: string; phone: string | null | undefined; email: string | null | undefined; onText: () => void; onEmail: () => void;
  /** Why there's nobody to reach (a property with no bill-to): all three are off, with this as the hint. */
  missing?: string;
}) {
  const off = (what: string) => missing ?? what;
  return (
    <>
      {phone && !missing
        ? <a className="btn head-icon no-print" href={`tel:${phone}`} aria-label={`Call ${name}`} title={`Call ${name} at ${formatPhone(phone)} (opens Talkroute)`}><Icon name="phone" size={17} /></a>
        : <button type="button" className="btn head-icon no-print" disabled aria-label="Call" title={off("No phone number on file")}><Icon name="phone" size={17} /></button>}
      <button type="button" className="btn head-icon no-print" disabled={!!missing || !phone} aria-label={phone && !missing ? `Text ${name}` : "Text"} title={phone && !missing ? `Text ${name}` : off("No phone number on file")} onClick={onText}><Icon name="messages" size={17} /></button>
      <button type="button" className="btn head-icon no-print" disabled={!!missing || !email} aria-label={email && !missing ? `Email ${name}` : "Email"} title={email && !missing ? `Email ${name}` : off("No email on file")} onClick={onEmail}><Icon name="mail" size={17} /></button>
    </>
  );
}

/**
 * The power button at the top right of a customer's or property's page: Make inactive… while it's active, Reactivate
 * (green) while it's inactive. Either way it opens a box to confirm first.
 */
export function PowerButton({ active, what, onClick, disabled }: { active: boolean; what: string; onClick: () => void; disabled?: boolean }) {
  return (
    <button type="button" className={`btn head-icon no-print power-btn${active ? "" : " power-off"}`} disabled={disabled} onClick={onClick}
      aria-label={active ? `Make this ${what} inactive` : `Reactivate this ${what}`}
      title={active ? `Make this ${what} inactive… (asks for a reason first)` : `Inactive. Reactivate this ${what}… (asks first)`}>
      <Icon name="power" size={17} />
    </button>
  );
}

/**
 * The account panel at the right of the Customer Info (or Property Info) box: what's outstanding in a big box that
 * turns red once any of it is past due, then uninvoiced work, credits and prepayments; Add payment; and (for a
 * customer) what scheduled work will bring in. On a property's page, that property's account only.
 */
export function AccountPanel({ customerId, propertyId, onChanged, onAddCredit }: {
  customerId: string | null; propertyId?: string; onChanged?: (message: string) => void;
  /** Add credit: the page opens its credit form (the same as Create → Credit…). */
  onAddCredit?: () => void;
}) {
  const summary = useApi<Summary>(`/payments/summary?${propertyId ? `propertyId=${propertyId}` : `customerId=${customerId}`}`);
  const s = summary.data;
  const [showProjection, setShowProjection] = useState(false);
  const [statement, setStatement] = useState(false);
  // What scheduled work will bring in: the customer's, or on a property's page that property's (asked for when shown).
  const stats = useApi<Stats>(showProjection && customerId ? `/customers/${customerId}/stats${propertyId ? `?propertyId=${propertyId}` : ""}` : null).data;
  const [period, setPeriod] = useState<"todayCents" | "weekCents" | "monthCents" | "yearCents">("monthCents");
  const pastDue = !!s?.pastDueCents;
  const payer = customerId ?? s?.customerId;
  const row = (label: React.ReactNode, cents: number | undefined, title?: string) => (
    <div className="acct-row" title={title}><span>{label}</span><strong>{cents === undefined ? "…" : formatMoney(cents)}</strong></div>
  );
  return (
    <div className="acct-panel" aria-label="Account">
      <div className="acct-dark">
        <div className={`acct-total${pastDue ? " due" : ""}`} title={pastDue ? "Some of what they owe is past due" : "What they owe on sent invoices"}>
          <div className="acct-amount">{s ? formatMoney(s.outstandingCents) : "…"}</div>
          <div className="acct-caption">{pastDue ? `Outstanding · ${formatMoney(s!.pastDueCents)} past due` : "Outstanding"}</div>
        </div>
        {row("Uninvoiced", s?.uninvoicedCents, "Finished work that isn't on an invoice yet")}
        {row("Credits", s?.creditCents)}
        {row(<>Prepayments{!!s?.prepaidCents && <> <Link href={`/payments?kind=prepayment&${propertyId ? `propertyId=${propertyId}` : `customerId=${customerId}`}`}>see</Link></>}</>, s?.prepaidCents)}
      </div>
      <div className="acct-actions no-print">
        {payer && <AddPaymentButton start={{ customerId: payer, propertyId }} onDone={(m) => { summary.reload(); onChanged?.(m); }} />}
        {onAddCredit && <button type="button" className="btn" onClick={onAddCredit}>Add credit</button>}
        {customerId && !propertyId && <button type="button" className="btn acct-wide" data-tip="Every invoice they still owe on, on one page: look at it, print it or email it" onClick={() => setStatement(true)}>Statement</button>}
        {customerId && <button type="button" className="btn acct-wide" aria-expanded={showProjection} onClick={() => setShowProjection(!showProjection)}>{showProjection ? "Hide" : "Show"} revenue projection</button>}
      </div>
      {statement && customerId && <StatementModal customerId={customerId} onClose={() => setStatement(false)} onSent={(m) => { setStatement(false); onChanged?.(m); }} />}
      {showProjection && stats && (
        <div className="acct-projection">
          <div className="cal-seg" role="tablist" aria-label="Period">
            {([["todayCents", "Today"], ["weekCents", "This week"], ["monthCents", "This month"], ["yearCents", "This year"]] as const).map(([k, l]) => (
              <button key={k} type="button" role="tab" aria-selected={period === k} aria-pressed={period === k} style={{ width: "auto", padding: "0 10px" }} onClick={() => setPeriod(k)}>{l}</button>
            ))}
          </div>
          {stats.projection[period] ? <div className="cp-row"><span>Scheduled work</span><strong>{formatMoney(stats.projection[period])}</strong></div>
            : <p className="muted" style={{ margin: 0 }}>No scheduled work in that time.</p>}
          <span className="muted" style={{ fontSize: 12 }}>Open work orders {propertyId ? "at this property " : ""}to be invoiced, from today on.</span>
        </div>
      )}
    </div>
  );
}

/** Like Homeworks' Customer Stat box. */
export function StatsBox({ customerId }: { customerId: string }) {
  const s = useApi<Stats>(`/customers/${customerId}/stats`).data;
  if (!s) return null;
  return (
    <div className="card">
      <div className="box-head"><h2 className="cp-h">Customer Stats</h2><BoxTools name="Customer Stats" /></div>
      <dl className="facts cp-facts">
        <dt>Total collected</dt><dd>{formatMoney(s.collectedCents)}</dd>
        <dt>Balance owed</dt><dd>{formatMoney(s.balanceCents)}</dd>
        <dt>Average visit value</dt><dd>{formatMoney(s.averageVisitCents)}</dd>
        <dt>Work orders done</dt><dd>{s.visitsDone}</dd>
        <dt>Past-due invoices</dt><dd className={s.pastDueInvoices ? "bad-text" : undefined}>{s.pastDueInvoices}</dd>
        <dt>Last service</dt><dd>{s.lastService ? fmtDate(s.lastService) : "—"}</dd>
        <dt>Next service</dt><dd>{s.nextService ? fmtDate(s.nextService) : "—"}</dd>
      </dl>
    </div>
  );
}

/** Customer notes (office only), saved straight from the box. */
export function CustomerNotesBox({ customer, onSaved }: { customer: any; onSaved: () => void }) {
  const [text, setText] = useState(customer.notes ?? "");
  const { busy, error, run } = useAction();
  const changed = text !== (customer.notes ?? "");
  return (
    <div className="card stack">
      <div className="box-head"><h2 className="cp-h">Customer Notes</h2><BoxTools name="Customer Notes" /><span className="muted box-sub" style={{ fontSize: 12 }}>For the office. The customer never sees these.</span></div>
      <textarea rows={4} value={text} maxLength={5000} onChange={(e) => setText(e.target.value)} aria-label="Customer notes" />
      <ErrorBox error={error} />
      <div className="row" style={{ justifyContent: "flex-end" }}>
        <button type="button" className="btn primary" disabled={busy || !changed} onClick={() => run(async () => { await api(`/customers/${customer.id}`, { method: "PUT", body: { ...customerBody(customerFormValue(customer)), notes: text } }); onSaved(); })}>Save customer note</button>
      </div>
    </div>
  );
}

/** Call notes (like Homeworks'): tell someone, and make a follow-up to-do. */
export function CallNotes({ customerId, customerName, onSaved }: { customerId: string; customerName: string; onSaved: () => void }) {
  const [body, setBody] = useState("");
  const [kind, setKind] = useState<"call" | "note">("call");
  const [notify, setNotify] = useState(false);
  const [who, setWho] = useState<string[]>([]);
  const [followUp, setFollowUp] = useState(false);
  const [due, setDue] = useState(() => { const d = new Date(); d.setDate(d.getDate() + 1); return d.toISOString().slice(0, 10); });
  const [assignee, setAssignee] = useState("");
  const staff = useApi<any[]>("/employees");
  const people = (staff.data ?? []).filter((e) => !isInactive(e.status));
  const { busy, error, run } = useAction();
  return (
    <div className="card stack" data-ltitle="Call Notes">
      <div className="row box-head">
        <div><h2 className="cp-h">Call Notes</h2><span className="muted" style={{ fontSize: 12 }}>For the office. The customer never sees these.</span></div>
        <div className="cal-seg" role="radiogroup" aria-label="Kind">
          {([["call", "Call"], ["note", "Note"]] as const).map(([k, l]) => <button key={k} type="button" role="radio" aria-checked={kind === k} aria-pressed={kind === k} style={{ width: "auto", padding: "0 10px" }} onClick={() => setKind(k)}>{l}</button>)}
        </div>
        <BoxTools name="Call Notes" />
      </div>
      <textarea rows={3} value={body} maxLength={5000} onChange={(e) => setBody(e.target.value)} aria-label="Call note" placeholder={kind === "call" ? "What was the call about?" : "Note"} />
      <label className="check"><input type="checkbox" checked={notify} onChange={(e) => setNotify(e.target.checked)} /> Notify someone</label>
      {notify && (
        <div className="cp-people">
          {people.map((p) => (
            <label key={p.id} className="check"><input type="checkbox" checked={who.includes(p.id)} onChange={(e) => setWho(e.target.checked ? [...who, p.id] : who.filter((x) => x !== p.id))} /> {p.firstName} {p.lastName}</label>
          ))}
        </div>
      )}
      <label className="check"><input type="checkbox" checked={followUp} onChange={(e) => setFollowUp(e.target.checked)} /> Create a follow-up to-do</label>
      {followUp && (
        <div className="formgrid">
          <label>Due<input type="date" value={due} onChange={(e) => setDue(e.target.value)} /></label>
          <label>For<select value={assignee} onChange={(e) => setAssignee(e.target.value)}><option value="">Anyone</option>{people.map((p) => <option key={p.id} value={p.id}>{p.firstName} {p.lastName}</option>)}</select></label>
        </div>
      )}
      <ErrorBox error={error} />
      <div className="row" style={{ justifyContent: "flex-end" }}>
        <button type="button" className="btn primary" disabled={busy || !body.trim() || (notify && !who.length)} onClick={() => run(async () => {
          let todoId: string | undefined;
          if (followUp) {
            const t = await api<{ id: string }>("/todos", { body: { title: `Follow up with ${customerName}`, notes: body.trim().slice(0, 2000), date: due, customerId, assigneeIds: assignee ? [assignee] : [] } });
            todoId = t.id;
          }
          await api(`/customers/${customerId}/notes`, { body: { kind, body, notifyIds: notify ? who : [], todoId } });
          setBody(""); setNotify(false); setWho([]); setFollowUp(false);
          onSaved();
        })}>Save {kind === "call" ? "call note" : "note"}</button>
      </div>
    </div>
  );
}

type TimelineItem = { id: string; kind: string; at: string; title: string; body?: string | null; by?: string | null; href?: string | null; /** With an email: what `href` opens ("Open the invoice"). */ hrefLabel?: string | null; tone?: "ok" | "bad" | "warn" | null; /** An email (theirs, or an answer sent from here): opens in full. */ emailId?: string; /** Theirs: it can be answered. */ canReply?: boolean };
export const TIMELINE_KINDS = [["", "Everything"], ["note", "Notes & calls"], ["email", "Emails"], ["estimate", "Estimates"], ["payment", "Payments"], ["work", "Work orders"], ["account", "Account"]] as const;

/** Everything that happened with the customer, newest first (like Homeworks' Timeline). */
export function Timeline({ customerId, version, kinds, title = "Timeline", filter }: { customerId: string; version: number; kinds?: string; title?: string; filter?: boolean }) {
  const [limit, setLimit] = useState(10);
  const [pick, setPick] = useState(kinds ?? "");
  const data = useApi<TimelineItem[]>(`/customers/${customerId}/timeline?limit=${limit + 1}${pick ? `&kinds=${pick}` : ""}&v=${version}`);
  const items = data.data ?? [];
  // An email they sent, open in full. The office's copy of a reply links here with ?email=<its id>.
  const [email, setEmail] = useState<{ id: string; replying?: boolean } | null>(null);
  useEffect(() => {
    const id = new URLSearchParams(window.location.search).get("email");
    if (id && /^[0-9a-f-]{36}$/i.test(id)) setEmail({ id });
  }, [customerId]);
  return (
    <div className="card" data-lheight-default="medium">
      <div className="row box-head">
        <h2 className="cp-h">{title}</h2>
        {filter && (
          <select value={pick} onChange={(e) => { setPick(e.target.value); setLimit(10); }} aria-label="Show" style={{ width: "auto" }}>
            {TIMELINE_KINDS.map(([k, l]) => <option key={k} value={k}>{l}</option>)}
          </select>
        )}
        <BoxTools name={title} />
      </div>
      {items.length ? (
        <ol className="cp-timeline">
          {items.slice(0, limit).map((i) => (
            <li key={i.id} className={i.tone ?? ""}>
              <div className="cp-tl-head">
                <span className={`badge ${i.tone ?? ""}`}>{TIMELINE_KINDS.find(([k]) => k === i.kind)?.[1].replace(/ &.*/, "") ?? i.kind}</span>
                {i.emailId ? <button type="button" className="cp-tl-open" onClick={() => setEmail({ id: i.emailId! })}><strong>{i.title}</strong></button>
                  : i.href ? <Link href={i.href}><strong>{i.title}</strong></Link> : <strong>{i.title}</strong>}
                <span className="muted">{new Date(i.at).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" })}{i.by ? ` · ${i.by}` : ""}</span>
              </div>
              {i.body && <div className="cp-tl-body">{i.body}</div>}
              {i.emailId && (
                <div className="row" style={{ gap: 14, fontSize: 13 }}>
                  {i.canReply && <button type="button" className="linkbtn" onClick={() => setEmail({ id: i.emailId!, replying: true })}>Reply</button>}
                  <button type="button" className="linkbtn" onClick={() => setEmail({ id: i.emailId! })}>Show full email</button>
                  {i.href && <Link href={i.href}>{i.hrefLabel ?? "Open it"}</Link>}
                </div>
              )}
            </li>
          ))}
        </ol>
      ) : data.loading ? <p className="muted">Loading…</p> : <Empty>Nothing yet.</Empty>}
      {items.length > limit && <button type="button" className="linkbtn" onClick={() => setLimit(limit + 20)}>Show more</button>}
      {email && <EmailDialog key={`${email.id}-${email.replying ? "r" : "v"}`} id={email.id} replying={email.replying} onClose={() => setEmail(null)} onChanged={data.reload} />}
    </div>
  );
}

const WO_TABS = ["all", "upcoming", "repeating", "packages", "history", "cancelled"] as const;
type WoTab = (typeof WO_TABS)[number];

/**
 * The customer's work orders (Homeworks calls this box Jobs): all of them, one-time ones coming up, recurring series,
 * the packages their properties are on, and history (each done one with how it was billed: its invoice and what's owed
 * on it, or not invoiced yet). Ones coming up say when a prepayment or level billing covers them. Add work order asks
 * which type to add. The tab it was last on is remembered for each person.
 */
export function WorkOrdersBox({ customerId, inactive, onBroughtBack }: { customerId: string; /** Made inactive: what was cancelled is shown, and comes back once they're reactivated. */ inactive?: boolean; onBroughtBack?: (message: string) => void }) {
  const [tab, setTab] = useBoxTab<WoTab>("customer-work-orders", "upcoming", WO_TABS);
  // What was cancelled with them (or with a property or a package of theirs) and can be brought back.
  const kept = useBringBack({ customerId });
  const cancelled = kept.data?.items.length ?? 0;
  const packages = usePackagesOn({ customerId });
  // Their recurring series (running, paused or ending), each with what's next.
  const seriesList = useApi<{ series: SeriesInfo[] }>(`/visits/series?customerId=${customerId}`);
  const recurring = seriesList.data?.series ?? [];
  const open = useApi<{ items: Visit[] }>(`/visits?customerId=${customerId}&status=active`);
  // Done and skipped, newest first; Show more reads further back.
  const [historyLimit, setHistoryLimit] = useState(40);
  const past = useApi<{ items: Visit[]; more: boolean }>(`/visits?customerId=${customerId}&status=done&order=recent&limit=${historyLimit}`);
  // Their prepayments with money left: work orders coming up that one will pay for say so.
  const prepaid = useApi<{ prepayments: PrepaymentForRow[] }>(`/prepayments?customerId=${customerId}`).data?.prepayments ?? [];
  const coming = open.data?.items ?? [];
  const upcoming = coming.filter((v) => !v.seriesId);
  const history = past.data?.items ?? [];
  const more = !!past.data?.more;
  const row = (v: Visit) => {
    const done = v.status === "completed" || v.status === "skipped";
    const badge = done ? null : upcomingBilling(v, prepaid);
    return (
      <tr key={v.id}>
        <td className="nowrap">{v.date ? fmtDate(v.date) : "Waitlist"}</td>
        <td><Link href={`/visits/${v.id}`}>{visitNumber(v.number)}</Link> {v.title}</td>
        <td className="muted">{done ? <BillingBadge v={v} /> : <>{visitWhen(v)}{badge && <> <span className={`badge ${badge.tone}`} data-upcoming-billing>{badge.text}</span></>}</>}</td>
        <td className="num">{v.totalCents != null ? formatMoney(v.totalCents) : "—"}</td>
      </tr>
    );
  };
  const showMore = more && (
    <tr><td colSpan={4}><button type="button" className="linkbtn" onClick={() => setHistoryLimit(historyLimit + 40)}>{past.loading ? "Loading…" : "Show older work orders"}</button></td></tr>
  );
  const tabs = [
    ["all", "All", coming.length + history.length, more],
    ["upcoming", "One time", upcoming.length, false], ["repeating", "Recurring", recurring.length, false],
    // Only for those who can see packages (Customers & billing managers).
    ...(packages.manager ? [["packages", "Packages", packages.current.length, false] as const] : []),
    ["history", "History", history.length, more],
    ...(cancelled ? [["cancelled", "Cancelled", cancelled, false] as const] : []),
  ] as const;
  const shown: WoTab = tabs.some(([k]) => k === tab) ? tab : "upcoming";
  return (
    <div className="card" data-lheight-default="medium">
      <div className="row box-head">
        <h2 className="cp-h">Work Orders</h2>
        <Link className="btn" href={`/visits/new?customerId=${customerId}`} title="Asks what type to add: Waiting List, Package, One Time or Recurring">Add work order</Link>
        <BoxTools name="Work Orders" />
      </div>
      <div className="cl-stats" role="tablist" aria-label="Work orders" style={{ marginTop: 8 }}>
        {tabs.map(([k, l, n, plus]) => (
          <button key={k} type="button" role="tab" aria-selected={shown === k} className={shown === k ? "on" : ""} onClick={() => setTab(k)}>{l} <b>{n}{plus ? "+" : ""}</b></button>
        ))}
      </div>
      {shown === "cancelled" ? (
        <div style={{ marginTop: 10 }}>
          <BringBackPicker bare scope={{ customerId }} readOnly={inactive}
            note={inactive
              ? "Kept from when they were made inactive, with the prices and notes. To bring any of it back, reactivate them (the power button at the top → Reactivate): the same list is offered there."
              : "Cancelled work, kept with its prices and notes. Tick what should come back: packages restart with the rounds still to come, work orders go back on the waiting list."}
            onDone={(m) => { if (m) onBroughtBack?.(m); }} />
        </div>
      ) : shown === "packages" ? (
        packages.current.length + packages.past.length > 0 || !packages.loaded ? (
          // Pausing or cancelling a package takes work orders off the waiting list: the other tabs follow.
          <PackageRows on={packages} showProperty onChanged={() => { open.reload(); past.reload(); seriesList.reload(); }} />
        ) : <Empty>No packages. To put one on a property, click Add work order, then Package Work Order.</Empty>
      ) : (
        <div className="tablewrap">
          {shown === "all" && (coming.length + history.length ? (
            <table><tbody>
              {coming.length > 0 && <tr className="wo-group"><th colSpan={4}>Coming up ({coming.length})</th></tr>}
              {coming.map(row)}
              {history.length > 0 && <tr className="wo-group"><th colSpan={4}>Done</th></tr>}
              {history.map(row)}
              {showMore}
            </tbody></table>
          ) : <Empty>No work orders yet.</Empty>)}
          {shown === "upcoming" && (upcoming.length ? <table><tbody>{upcoming.map(row)}</tbody></table> : <Empty>No one time work orders coming up.</Empty>)}
          {shown === "repeating" && (recurring.length ? <CustomerSeriesList series={recurring} /> : <Empty>No recurring work orders.</Empty>)}
          {shown === "history" && (history.length ? <table><tbody>{history.map(row)}{showMore}</tbody></table> : <Empty>Nothing done yet.</Empty>)}
        </div>
      )}
    </div>
  );
}

/**
 * Payments & Credits (one box): every payment and prepayment of theirs, newest first, each refunded, voided or taken
 * back right there (All payments opens Billing → Payments for them), then their credits. data-lkey: it took the
 * Payments box's place, so layouts saved with that box keep it.
 */
export function PaymentsAndCredits({ customerId, showProperty, onCreditsChanged, onPaymentsChanged, fullLength, onAddPayment, onAddCredit }: {
  customerId: string;
  /** Add payment and Add credit in the box's heading: the page opens the same Add Payment box and credit form as Create. */
  onAddPayment?: () => void;
  onAddCredit?: () => void;
  /** The box is the page (the Payments tab): no starting height. */
  fullLength?: boolean;
  /** They have more than one property: say which each payment was for. */
  showProperty?: boolean;
  onCreditsChanged?: () => void;
  /** A payment was refunded, voided or taken back: their account box, invoices and timeline follow. */
  onPaymentsChanged?: () => void;
}) {
  // A refund that's written off adds a credit: the credits below are read again.
  const [changed, setChanged] = useState(0);
  return (
    <div className="card stack" data-lkey="Payments" data-lheight-default={fullLength ? undefined : "medium"}>
      <div className="row box-head">
        <h2 className="cp-h">Payments &amp; Credits</h2>
        {onAddPayment && <button type="button" className="btn no-print" onClick={onAddPayment}>Add payment</button>}
        {onAddCredit && <button type="button" className="btn no-print" onClick={onAddCredit}>Add credit</button>}
        <Link className="btn no-print" href={`/payments?customerId=${customerId}`}>All payments</Link>
        <BoxTools name="Payments & Credits" />
      </div>
      <PaymentsList scope={{ customerId }} showProperty={showProperty} onChanged={() => { setChanged((v) => v + 1); onPaymentsChanged?.(); }} />
      <CreditsSection key={changed} customerId={customerId} onChange={onCreditsChanged} />
    </div>
  );
}

/** The customer's own defaults for invoices and estimates (Homeworks' Invoice Settings and Defaults). */
export function InvoiceDefaultsBox({ customer, onEdit, onSaved }: { customer: any; onEdit: () => void; onSaved: () => void }) {
  const settings = useApi<any>("/invoices/settings").data;
  const [rulesOpen, setRulesOpen] = useState(false);
  const rules = describeCustomerRules(customer, settings ?? undefined);
  return (
    <div className="card">
      <div className="row box-head">
        <h2 className="cp-h">Invoice Settings</h2>
        <button type="button" className="linkbtn" onClick={onEdit}>Change</button>
        <BoxTools name="Invoice Settings" />
      </div>
      <dl className="facts cp-facts">
        <dt>Days to pay</dt><dd>{customer.termsDays != null ? `${customer.termsDays} days` : `Your usual terms${settings ? ` (${settings.termsDays} days)` : ""}`}</dd>
        <dt>Discount</dt><dd>{customer.discountPercent ? `${customer.discountPercent}% on new invoices and estimates` : "None"}</dd>
        <dt>Notes on invoices</dt><dd style={{ whiteSpace: "pre-wrap" }}>{customer.invoiceNotes || "—"}</dd>
        <dt>PO number</dt><dd>{customer.poRequired ? "Needed on every invoice" : "Not needed"}</dd>
        <dt>Sales tax</dt><dd>{customer.taxExempt ? `Exempt${customer.taxExemptNumber ? ` (${customer.taxExemptNumber})` : ""}` : customer.taxRate != null ? `${customer.taxRate}%` : "The usual rate"}</dd>
        <dt>Autopay</dt><dd>{customer.autopay ? "On (see Cards & bank accounts)" : "Off"}</dd>
        {settings?.autoApplyCredits !== undefined && <><dt>Credit</dt><dd>{settings.autoApplyCredits ? "Used on new invoices automatically" : "Applied by hand"}</dd></>}
        <dt>Late fees</dt><dd>{rules.lateFees}</dd>
        <dt>Auto-send</dt><dd>{rules.autoSend}</dd>
      </dl>
      {rulesOpen
        ? <CustomerBillingRules customer={customer} onCancel={() => setRulesOpen(false)} onSaved={() => { setRulesOpen(false); onSaved(); }} />
        : <button type="button" className="linkbtn" onClick={() => setRulesOpen(true)}>Change late fees or auto-send</button>}
    </div>
  );
}

/** Who can sign in to the portal, and seeing it as they do. */
export function PortalBox({ customer, onViewAs, busy }: { customer: any; onViewAs: () => void; busy: boolean }) {
  const emails = [customer.email, ...customer.contacts.filter((k: any) => k.email).map((k: any) => `${k.email} (${k.name})`)].filter(Boolean);
  return (
    <div className="card">
      <div className="row box-head">
        <h2 className="cp-h">Customer Portal</h2>
        <button type="button" className="btn" disabled={busy} onClick={onViewAs}>View as customer</button>
        <BoxTools name="Customer Portal" />
      </div>
      <p className="muted" style={{ margin: "6px 0" }}>They sign in with a code emailed to {emails.length > 1 ? "any of these" : "this address"}; there&apos;s no password.</p>
      {emails.length ? <ul className="plain-list">{emails.map((e) => <li key={e}>{e}</li>)}</ul> : <p className="bad-text" style={{ margin: 0 }}>No email on file, so they can&apos;t sign in yet.</p>}
    </div>
  );
}

