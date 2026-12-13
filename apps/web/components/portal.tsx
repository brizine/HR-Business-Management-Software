"use client";
import Link from "next/link";
import { useEffect, useRef, useState, type CSSProperties, type ReactNode } from "react";
import { loadStripe, type PaymentIntentResult, type Stripe, type StripeElements } from "@stripe/stripe-js";
import { PHONE_TEXT_SCALE, contrastText, formatMoney, type InvoicePageWords, type PhoneTextSize } from "@crewdesk/shared";
import { API_URL, api } from "@/lib/api";
import { usePhoneScreen } from "@/lib/hooks";
import { cardFormLook } from "@/lib/theme";
import { AutopaySwitch } from "./autopay-switch";

/* Customer-facing pages: the portal (/portal) and invoice pay links (/pay/<token>). */

/** canText: the company's number takes texts (texting is connected), so the foot says "Call/Text". */
export type PortalCompany = { id: string; name: string; phone: string | null; email: string | null; website: string | null; hasLogo: boolean; isTest: boolean; canText?: boolean };
/** autopayWording: the words a customer agrees to for automatic payments, shown beside the box that turns them on. */
export type PortalPayments = { enabled: false } | { enabled: true; publishableKey: string; testMode: boolean; autopayWording?: string };
export type PortalPayment = { id: string; amountCents: number; refundedCents?: number; method: string; methodDetail: string | null; receivedOn: string; status: string; invoiceId?: string; invoiceNumber?: number | null };
/** A card or bank account on file the customer can pay with, by its label ("Visa ·· 4242"). */
export type OfferedMethod = { id: string; label: string; type: "card" | "ach" };
export type PortalInvoice = {
  id: string; number: number; status: string; issueDate: string; dueDate: string; poNumber: string | null; notes: string | null;
  subtotalCents: number; discountCents: number; taxCents?: number; taxName?: string; totalCents: number; paidCents: number; balanceCents: number; pendingCents: number; overdue: boolean;
  customer: { id: string; number: number; name: string; autopay?: boolean }; serviceAddress: string | null;
  lines: { description: string; quantity: number; unitPriceCents: number; amountCents: number; serviceDate?: string | null }[];
  payments: PortalPayment[];
  refunds?: { id: string; paymentId: string; amountCents: number; refundedOn: string; status: string }[];
  creditedCents?: number;
  credits?: { id: string; number: number; description: string; amountCents: number }[];
  /** The saved cards and bank accounts this invoice can be paid with. */
  savedMethods?: OfferedMethod[];
  /** Labels, rows and buttons from the invoice layout (as the PDF has them). */
  words?: InvoicePageWords;
  /** The same on a phone, where the layout's Mobile view changed them (null: a phone shows `words`). */
  wordsPhone?: InvoicePageWords | null;
};
/** The invoice page's words for this screen: on a phone, the layout's Mobile view's own where it set any. */
export const invoiceWords = (inv: Pick<PortalInvoice, "words" | "wordsPhone">, phone: boolean) => (phone && inv.wordsPhone ? inv.wordsPhone : inv.words);
/**
 * The invoice page's own colours and text size (a phone's, from the layout's Mobile view), over the portal's: the
 * amount, the pay button (its words black or white, whichever reads), the words and the cards. Blank keeps the portal's.
 */
export function invoiceLook(look: InvoicePageWords["look"] | undefined): CSSProperties | undefined {
  if (!look) return undefined;
  const css: Record<string, string | number> = {};
  if (look.amount) css["--pt-dark"] = look.amount;
  if (look.button) { css["--pt-lime"] = look.button; css["--pt-lime-d"] = look.button; css["--pt-btn-ink"] = contrastText(look.button); }
  if (look.text) { css["--text"] = look.text; css.color = look.text; }
  if (look.card) css["--surface"] = look.card;
  const scale = PHONE_TEXT_SCALE[look.size as PhoneTextSize];
  if (scale && scale !== 1) css.zoom = scale;
  return Object.keys(css).length ? (css as CSSProperties) : undefined;
}

export const longDate = (d: string) => new Date(`${d.slice(0, 10)}T12:00:00`).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" });
const METHOD: Record<string, string> = { card: "Card", ach: "Bank account", cash: "Cash", check: "Check", other: "Payment" };
export const methodText = (p: PortalPayment) => p.methodDetail ?? METHOD[p.method] ?? "Payment";

/**
 * The page frame: the company's logo and name, and how to reach them. `hideLogo`: the page shows the logo itself.
 * `nav`: the portal's menu, under the top bar on a wide screen and along the bottom of a phone.
 */
/** The company's website as a link ("www.example.com" becomes "https://www.example.com"); null when there isn't one. */
export function websiteHref(site: string | null | undefined): string | null {
  const t = site?.trim();
  if (!t) return null;
  const href = /^https?:\/\//i.test(t) ? t : `https://${t.replace(/^\/+/, "")}`;
  try { return new URL(href).protocol.startsWith("http") ? href : null; } catch { return null; }
}

export function PortalFrame({ company, right, children, hideLogo, nav, question = "Questions about a bill?", messageLink = true }: { company: PortalCompany | null; right?: ReactNode; children: ReactNode; hideLogo?: boolean; nav?: ReactNode; /** What the footer asks before the phone number and email. */ question?: string; /** Off on the message page itself: the foot doesn't point at the page it's on. */ messageLink?: boolean }) {
  useEffect(() => { if (company) document.title = `${company.name}: your account`; }, [company]);
  return (
    <div className={`pt-page${nav ? " pt-has-nav" : ""}`}>
      <header className="pt-head">
        <div className="pt-brand">
          {/* The logo carries the company's name, as on its website; the name is written out only where there is no logo. */}
          {/* It goes back to the company's website (Settings → Company Info) when there is one. */}
          {(() => {
            const mark = company?.hasLogo && !hideLogo
              ? <img src={`${API_URL}/public/company/${company.id}/logo?size=small`} alt={company.name} className="pt-logo" />
              : <span className="pt-name">{company?.name ?? ""}</span>;
            const home = websiteHref(company?.website);
            return home ? <a href={home} className="pt-home" title={`${company?.name ?? "Our"} website`} data-portal-home>{mark}</a> : mark;
          })()}
        </div>
        {right}
      </header>
      {nav && <div className="pt-navbar">{nav}</div>}
      {company?.isTest && <div className="pt-test">Test company: sample customers and test payments only.</div>}
      <main className="pt-main">{children}</main>
      {company && (company.phone || company.email || (nav && messageLink)) && (
        <footer className="pt-foot">
          {(company.phone || company.email) && <div>{question}{" "}{company.phone && <>{company.canText ? "Call/Text" : "Call"} <a href={`tel:${company.phone.replace(/[^\d+]/g, "")}`}>{company.phone}</a></>}
            {company.phone && company.email && " or "}{company.email && <>email <a href={`mailto:${company.email}`}>{company.email}</a></>}.</div>}
          {/* Signed in (the pages with the menu): a message goes straight to the office from here. */}
          {nav && messageLink && <Link href="/portal/messages" className="pt-foot-btn" data-foot-message>Send us a message</Link>}
        </footer>
      )}
    </div>
  );
}

export function StatusPill({ inv }: { inv: { status: string; overdue: boolean; pendingCents: number; balanceCents: number } }) {
  if (inv.status === "void") return <span className="pt-pill gray">Cancelled</span>;
  if (inv.status === "paid") return <span className="pt-pill ok">Paid</span>;
  if (inv.pendingCents > 0 && inv.pendingCents >= inv.balanceCents) return <span className="pt-pill info">Payment clearing</span>;
  if (inv.overdue) return <span className="pt-pill bad">Past due</span>;
  if (inv.status === "partial") return <span className="pt-pill warn">Partly paid</span>;
  return <span className="pt-pill warn">Due</span>;
}

/** One invoice: lines, totals, payments, PDF, and the pay box. */
export function InvoiceView({ inv, pdfHref, pay, phone: forPhone }: { inv: PortalInvoice; pdfHref: string; pay?: ReactNode; /** Drawn as on a phone whatever the screen (the layout editor's Mobile view). */ phone?: boolean }) {
  // The layout's words (on a phone, its Mobile view's); an invoice from before the page followed the layout reads as it always did.
  const onPhone = usePhoneScreen();
  const w = invoiceWords(inv, forPhone ?? onPhone);
  const tot = (k: keyof InvoicePageWords["totals"], std: string) => ({ show: w?.totals[k]?.show !== false, label: w?.totals[k]?.label || std });
  const subtotal = tot("subtotal", "Subtotal"), discount = tot("discount", "Discount"), tax = tot("tax", ""), total = tot("total", "Total");
  const credit = tot("credit", "Credit"), paid = tot("paid", "Paid"), due = tot("due", "Balance");
  return (
    <div className="pt-invoice" style={invoiceLook(w?.look)}>
      <div className="pt-card pt-summary" data-phone-part="summary">
        <div>
          <div className="pt-label">{w?.title ?? "Invoice"} {inv.number}</div>
          <div className="pt-amount">{formatMoney(inv.status === "void" ? 0 : inv.balanceCents)}</div>
          <div className="pt-sub">
            {inv.status === "paid" ? w?.paidNote ?? "Paid in full. Thank you!" : inv.status === "void" ? w?.voidNote ?? "This invoice was cancelled." : <>Due {longDate(inv.dueDate)}{inv.overdue ? " (past due)" : ""}</>}
          </div>
        </div>
        <StatusPill inv={inv} />
      </div>
      {inv.pendingCents > 0 && <p className="pt-note info">A bank payment of {formatMoney(inv.pendingCents)} is on its way. Bank payments take about 4 business days to clear; we&apos;ll email a receipt when it does.</p>}
      {pay}
      <div className="pt-card">
        <dl className="pt-facts" data-phone-part="facts">
          <dt>{w?.customer ?? "Customer"}</dt><dd>{inv.customer.name} <span className="pt-muted">· {w ? w.customerNumber : "account #"}{w ? " " : ""}{inv.customer.number}</span></dd>
          {inv.serviceAddress && w?.service.show !== false && <><dt>{w?.service.label ?? "Service address"}</dt><dd>{inv.serviceAddress}</dd></>}
          <dt>{w?.date ?? "Invoice date"}</dt><dd>{longDate(inv.issueDate)}</dd>
          {inv.poNumber && <><dt>{w?.po ?? "PO number"}</dt><dd>{inv.poNumber}</dd></>}
        </dl>
        <table className="pt-lines">
          <thead data-phone-part="lines"><tr><th>{w?.description ?? "Service"}</th><th className="num">{w?.amount ?? "Amount"}</th></tr></thead>
          <tbody data-phone-part="lines">
            {inv.lines.map((l, i) => (
              <tr key={i}><td>{l.serviceDate && <div className="pt-muted">Service date: {longDate(l.serviceDate)}</div>}{l.description}{l.quantity !== 1 && <div className="pt-muted">{l.quantity} × {formatMoney(l.unitPriceCents)}</div>}</td><td className="num">{formatMoney(l.amountCents)}</td></tr>
            ))}
          </tbody>
          <tfoot data-phone-part="totals">
            {subtotal.show && (inv.discountCents > 0 || (inv.taxCents ?? 0) > 0) && <tr><td>{subtotal.label}</td><td className="num">{formatMoney(inv.subtotalCents)}</td></tr>}
            {discount.show && inv.discountCents > 0 && <tr><td>{discount.label}</td><td className="num">−{formatMoney(inv.discountCents)}</td></tr>}
            {tax.show && (inv.taxCents ?? 0) > 0 && <tr><td>{tax.label || inv.taxName || "Sales tax"}</td><td className="num">{formatMoney(inv.taxCents!)}</td></tr>}
            {total.show && <tr className="total"><td>{total.label}</td><td className="num">{formatMoney(inv.totalCents)}</td></tr>}
            {credit.show && (inv.credits ?? []).map((c) => <tr key={c.id}><td>{credit.label}: {c.description}</td><td className="num">−{formatMoney(c.amountCents)}</td></tr>)}
            {paid.show && inv.payments.filter((p) => p.status === "completed").map((p) => (
              <tr key={p.id}><td>{paid.label} {longDate(p.receivedOn)} · {methodText(p)}</td><td className="num">−{formatMoney(p.amountCents)}</td></tr>
            ))}
            {(inv.refunds ?? []).map((r) => {
              const p = inv.payments.find((x) => x.id === r.paymentId);
              return <tr key={r.id}><td>Refunded {longDate(r.refundedOn)}{p ? ` to ${methodText(p)}` : ""}{r.status === "pending" ? " (on its way)" : ""}</td><td className="num">+{formatMoney(r.amountCents)}</td></tr>;
            })}
            {due.show && (inv.paidCents > 0 || (inv.refunds?.length ?? 0) > 0 || (inv.credits?.length ?? 0) > 0) && inv.status !== "void" && <tr className="total"><td>{due.label}</td><td className="num">{formatMoney(inv.balanceCents)}</td></tr>}
          </tfoot>
        </table>
        {inv.notes && w?.notes.show !== false && (
          <div style={{ textAlign: w?.notes.align ?? "left" }} data-phone-part="notes">
            {w?.notes.label && <strong className="block">{w.notes.label}</strong>}
            <p className="pt-muted" style={{ whiteSpace: "pre-wrap", marginTop: w?.notes.label ? 4 : undefined }}>{inv.notes}</p>
          </div>
        )}
        {w?.pdf.show !== false && <a className="pt-btn" data-phone-part="buttons" href={pdfHref} target="_blank" rel="noopener noreferrer">{w?.pdf.label ?? "Download PDF"}</a>}
      </div>
    </div>
  );
}

/** `paid`: a saved card or bank account was charged, nothing more to do. `requiresAction`: its bank wants the customer to approve it first. */
type Started = { clientSecret: string | null; publishableKey: string; amountCents: number; paymentIntentId: string; paid?: boolean; requiresAction?: boolean };
type Confirmed = { status?: string; ignored?: boolean; invoice: PortalInvoice };

const RESULT: Record<string, string> = {
  succeeded: "Thank you! Your payment went through. A receipt is on its way to your email.",
  processing: "Thank you! Your bank payment is on its way. It takes about 4 business days to clear; we'll email a receipt when it does.",
  requires_action: "Almost done: Stripe will make a small deposit to your bank account in 1–2 business days and email you how to confirm it. Your payment goes through after that.",
};

/**
 * Pay the balance by card or bank account, in Stripe's own form (card and bank details go straight
 * to Stripe). `start` makes the payment; `confirm` tells Crewdesk how it went.
 */
export function PayBox({ inv, payments, start, confirm, onPaid }: {
  inv: PortalInvoice; payments: PortalPayments;
  start: (o: SaveChoice) => Promise<Started>; confirm: (paymentIntentId: string) => Promise<Confirmed>; onPaid: (inv: PortalInvoice) => void;
}) {
  const due = inv.balanceCents - inv.pendingCents;
  const phone = usePhoneScreen();
  return <StripePay payable={payments.enabled && inv.status !== "paid" && inv.status !== "void" && due > 0} dueCents={due} payments={payments} canSave autopayOn={inv.customer.autopay} saved={inv.savedMethods} payWord={invoiceWords(inv, phone)?.pay}
    start={start} confirm={confirm} onConfirmed={(r) => r?.invoice && onPaid(r.invoice)} />;
}

/** What a pay form sends with the payment: keep the card, and (when it's kept) automatic payments on or off. */
export type SaveChoice = { save: boolean; autopay?: boolean; /** Pay with this saved card or bank account. */ methodId?: string };

/** Stripe's card / bank form for any amount: `start` makes the payment, `confirm` tells Crewdesk how it went. */
export function StripePay({ payable, dueCents, payments, start, confirm, onConfirmed, canSave, autopayOn, saved, payWord: ownWord }: {
  payable: boolean; dueCents: number; payments: PortalPayments;
  /** The pay button's word, before the amount. */
  payWord?: string;
  start: (o: SaveChoice) => Promise<Started>; confirm: (paymentIntentId: string) => Promise<any>; onConfirmed: (result: any) => void;
  /** Offer "save this card or bank account for next time". */
  canSave?: boolean;
  /** Whether automatic payments are on for this customer now: where the box under "save" starts. */
  autopayOn?: boolean;
  /** Cards and bank accounts on file they can pay with instead of typing one in (the first is picked to start). */
  saved?: OfferedMethod[];
}) {
  // The pay button's word: this form's own, else the invoice layout's (portal and pay links), else "Pay".
  const payWord = ownWord || (payments as { payWord?: string }).payWord || "Pay";
  /** The saved one picked, or "new" for Stripe's form. */
  const [pick, setPick] = useState<string>(saved?.[0]?.id ?? "new");
  const picked = saved?.find((m) => m.id === pick) ?? null;
  const [save, setSave] = useState(false);
  const [auto, setAuto] = useState(!!autopayOn);
  const wording = payments.enabled ? payments.autopayWording : undefined;
  const [phase, setPhase] = useState<"idle" | "loading" | "form" | "paying" | "done">("idle");
  const [error, setError] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [amount, setAmount] = useState(dueCents);
  const box = useRef<HTMLDivElement>(null);
  const s = useRef<{ stripe: Stripe; elements: StripeElements } | null>(null);
  const pending = useRef<{ stripe: Stripe; elements: StripeElements } | null>(null);

  // Coming back from a bank or card check that needed a new page.
  useEffect(() => {
    const url = new URL(window.location.href);
    const pi = url.searchParams.get("payment_intent");
    if (!pi) return;
    url.searchParams.delete("payment_intent"); url.searchParams.delete("payment_intent_client_secret"); url.searchParams.delete("redirect_status");
    window.history.replaceState(window.history.state, "", url.pathname + url.search);
    confirm(pi).then((r) => { onConfirmed(r); setMessage(RESULT[r.status === "completed" ? "succeeded" : r.status === "pending" ? "processing" : ""] ?? null); setPhase("done"); }, (e) => setError((e as Error).message));
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  // Show Stripe's form once its box is on the page.
  useEffect(() => {
    if (phase !== "form" || !box.current || !pending.current) return;
    const { elements } = pending.current;
    // Card or bank account only: Stripe's Link (saved details by email code) is left off, as it confused customers.
    elements.create("payment", { layout: "tabs", wallets: { link: "never" } }).mount(box.current);
    s.current = pending.current;
    pending.current = null;
  }, [phase]);

  // Nothing to pay (but keep the thank-you message showing once they've paid).
  if (phase !== "done" && !message && (!payments.enabled || !payable)) return null;

  /** Pays with the saved card or bank account picked: charged at once, unless its bank wants the customer to approve it. */
  const paySaved = async (m: OfferedMethod) => {
    setError(null); setPhase("loading");
    try {
      const r = await start({ save: false, methodId: m.id });
      setAmount(r.amountCents);
      if (r.requiresAction && r.clientSecret) {
        const stripe = await loadStripe(r.publishableKey);
        if (!stripe) throw new Error("Couldn't load your bank's approval step. Check your connection and try again.");
        const { error: err } = await stripe.handleNextAction({ clientSecret: r.clientSecret });
        if (err) throw new Error(err.message ?? "The payment wasn't approved.");
      }
      let status = m.type === "ach" ? "pending" : "completed";
      try { const done = await confirm(r.paymentIntentId); onConfirmed(done); if (done?.status) status = done.status; } catch { /* the webhook records it */ }
      if (status === "failed") throw new Error(`${m.label} didn't go through. You can pay with another card or bank account.`);
      setMessage(RESULT[status === "pending" ? "processing" : "succeeded"]);
      setPhase("done");
    } catch (e) {
      setError((e as Error).message); setPhase("idle");
    }
  };

  const begin = async () => {
    if (picked) return paySaved(picked);
    setError(null); setPhase("loading");
    try {
      const keep = !!canSave && save;
      const r = await start({ save: keep, ...(keep && wording ? { autopay: auto } : {}) });
      setAmount(r.amountCents);
      const stripe = await loadStripe(r.publishableKey);
      if (!stripe || !r.clientSecret) throw new Error("Couldn't load the payment form. Check your connection and try again.");
      const elements = stripe.elements({ clientSecret: r.clientSecret, appearance: cardFormLook() });
      pending.current = { stripe, elements };
      setPhase("form");
    } catch (e) {
      setError((e as Error).message); setPhase("idle");
    }
  };

  const submit = async () => {
    if (!s.current) return;
    setError(null); setPhase("paying");
    const { stripe, elements } = s.current;
    let result: PaymentIntentResult;
    try {
      result = await stripe.confirmPayment({ elements, redirect: "if_required", confirmParams: { return_url: window.location.href.split("#")[0] } });
    } catch (e) {
      setError(`The payment didn't go through: ${(e as Error).message}. Check your connection and try again.`); setPhase("form"); return;
    }
    const { error: err, paymentIntent } = result;
    if (err) { setError(err.message ?? "The payment didn't go through."); setPhase("form"); return; }
    try {
      onConfirmed(await confirm(paymentIntent!.id));
    } catch { /* the webhook records it */ }
    setMessage(RESULT[paymentIntent!.status] ?? "Thank you! We're processing your payment.");
    setPhase("done");
  };

  return (
    <div className="pt-card pt-pay">
      {payments.enabled && payments.testMode && phase !== "done" && <p className="pt-note warn">Test mode: no real money moves. Card <strong>4242 4242 4242 4242</strong>, any future date, any CVC and ZIP. For a bank account, choose <strong>Test Institution</strong>.</p>}
      {phase === "done" ? <p className="pt-note ok" role="status">{message}</p> : (
        <>
          {phase === "idle" || phase === "loading" ? (
            <>
              {!!saved?.length && (
                <fieldset className="pt-saved" disabled={phase === "loading"}>
                  <legend>Pay with</legend>
                  {saved.map((m) => (
                    <label key={m.id} className="pt-check">
                      <input type="radio" name="pt-method" checked={pick === m.id} onChange={() => setPick(m.id)} />
                      <span><strong>{m.label}</strong> <span className="pt-muted">· on file{m.type === "ach" ? " · takes about 4 business days to clear" : ""}</span></span>
                    </label>
                  ))}
                  <label className="pt-check">
                    <input type="radio" name="pt-method" checked={pick === "new"} onChange={() => setPick("new")} />
                    <span>Another card or bank account</span>
                  </label>
                </fieldset>
              )}
              <button className="pt-btn primary big" disabled={phase === "loading"} onClick={begin}>{phase === "loading" ? (picked ? "Paying…" : "Loading…") : `${payWord} ${formatMoney(dueCents)}${picked ? ` with ${picked.label}` : ""}`}</button>
              {canSave && !picked && (
                <label className="pt-check">
                  <input type="checkbox" checked={save} onChange={(e) => setSave(e.target.checked)} />
                  <span>Save this card or bank account for next time</span>
                </label>
              )}
              {canSave && !picked && save && wording && (
                <AutopaySwitch title="Pay future invoices automatically" on={auto} onChange={setAuto}>
                  {wording} We&apos;ll email you a receipt each time.
                </AutopaySwitch>
              )}
            </>
          ) : (
            <>
              <h2 className="pt-h2">{payWord} {formatMoney(amount)}</h2>
              <div ref={box} className="pt-stripe" />
              <button className="pt-btn primary big" disabled={phase === "paying"} onClick={submit}>{phase === "paying" ? "Paying…" : `${payWord} ${formatMoney(amount)}`}</button>
              <p className="pt-muted small">Card or US bank account. Your card or bank details go straight to Stripe, our payment processor; we never see or keep them.</p>
            </>
          )}
        </>
      )}
      {error && <p className="pt-note bad" role="alert">{error}</p>}
    </div>
  );
}

/** Calls for the portal (cookie sign-in). */
export const portalApi = {
  me: () => api<any>("/portal/me"),
  /** signIn.text: the office lets customers have their sign-in code by text as well as by email. */
  company: (c: string | null) => api<{ company: PortalCompany; payments: PortalPayments; signIn?: { text: boolean } }>(`/portal/company${c ? `?c=${encodeURIComponent(c)}` : ""}`),
  invoice: (id: string) => api<{ company: PortalCompany; payments: PortalPayments; viewer: { email: string; staff: boolean }; invoice: PortalInvoice }>(`/portal/invoices/${id}`),
};

export function SignOut({ staff, button }: { staff: boolean; /** As a button (the Account page) rather than the top bar's link. */ button?: boolean }) {
  return (
    <button className={button ? "pt-btn" : "pt-link"} onClick={async () => { await api("/portal/sign-out", { method: "POST" }).catch(() => {}); if (staff) window.close(); window.location.href = "/portal"; }}>
      {staff ? "Close" : "Sign out"}
    </button>
  );
}

/** The arrow at the end of a row that opens something. */
export const Chevron = () => <svg className="pt-chev" viewBox="0 0 24 24" width="20" height="20" aria-hidden="true"><path d="M9 5l7 7-7 7" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" /></svg>;

export function StaffBanner({ name }: { name: string }) {
  return <div className="pt-staff">You&apos;re viewing <strong>{name}</strong>&apos;s portal as staff. It&apos;s read-only: paying and changing details are turned off.</div>;
}

export function BackHome() {
  return <Link href="/portal/billing" className="pt-link">← All invoices</Link>;
}
