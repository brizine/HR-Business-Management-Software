"use client";
import { useEffect, useRef, useState } from "react";
import { loadStripe, type Stripe, type StripeElements } from "@stripe/stripe-js";
import { methodKindFor, pickMethod, PREFERRED_PAYMENTS, PREFERRED_PAYMENT_LABELS, cardExpiry, formatMoney, type ConsentView, type PreferredPayment } from "@crewdesk/shared";
import { CardLinkModal } from "./card-link";
import { ConsentRecord } from "./consent-record";
import { api } from "@/lib/api";
import { useAction, useApi } from "@/lib/hooks";
import { cardFormLook } from "@/lib/theme";
import { ErrorBox } from "@/components/ui";
import { AutopaySwitch } from "./autopay-switch";
import { BoxTools } from "@/components/box-tools";

export type SavedMethod = {
  id: string; type: string; label: string; brand: string | null; last4: string | null; expMonth: number | null; expYear: number | null;
  bankName: string | null; isDefault: boolean; addedBy: string; expired: boolean; properties?: { id: string; address: string }[];
};

/**
 * Autopay changed on a customer's page (the switch in Customer Info, the one in Cards & Bank Accounts, or Preferred
 * payment, which turns it on or off with an Autopay choice): every part of the page that shows it reads it again.
 */
const AUTOPAY_EVENT = "crewdesk:autopay";
export function autopayChanged(customerId: string) {
  window.dispatchEvent(new CustomEvent(AUTOPAY_EVENT, { detail: customerId }));
}
export function useAutopayChanged(customerId: string, then: () => void) {
  const ref = useRef(then);
  ref.current = then;
  useEffect(() => {
    const on = (e: Event) => { if ((e as CustomEvent).detail === customerId) ref.current(); };
    window.addEventListener(AUTOPAY_EVENT, on);
    return () => window.removeEventListener(AUTOPAY_EVENT, on);
  }, [customerId]);
}

/**
 * The Autopay switch: in Customer Info under Preferred payment, and in Cards & Bank Accounts on File. Both are the
 * same setting and move together. It can only go on once a card or bank account is saved (and Stripe is connected).
 */
export function AutopayToggle({ customerId, detail }: { customerId: string; detail?: boolean }) {
  const data = useApi<{ autopay: boolean; stripe: { mode: string } | null; methods: SavedMethod[] }>(`/customers/${customerId}/payment-methods`);
  useAutopayChanged(customerId, () => data.reload());
  const act = useAction();
  const d = data.data;
  if (!d || !d.stripe) return null;
  const none = !d.methods.length;
  const charged = d.methods.find((m) => m.isDefault)?.label ?? "card or bank account";
  return (
    <div className="autopay-toggle" data-autopay-toggle>
      <label className="switch" title={none && !d.autopay ? "Save a card or bank account first (Cards & Bank Accounts on File)" : d.autopay ? "Turn off: invoices are no longer charged by themselves" : `Turn on: the default ${charged} is charged when an invoice is sent`}>
        <input type="checkbox" role="switch" aria-label="Autopay" checked={d.autopay} disabled={act.busy || (none && !d.autopay)}
          onChange={(e) => act.run(async () => { await api(`/customers/${customerId}/autopay`, { method: "PUT", body: { on: e.target.checked } }); autopayChanged(customerId); })} />
        <strong style={{ fontWeight: 500, fontSize: 14, color: "var(--text)" }}>Autopay</strong>
        <span>{d.autopay ? "On" : "Off"}</span>
      </label>
      {detail
        ? <div className="muted" style={{ fontSize: 13 }}>{none ? "Save a card or bank account to turn it on." : `Charges the default ${charged} when an invoice is sent.`}</div>
        : none && !d.autopay && <div className="muted" style={{ fontSize: 12 }}>Needs a card or bank account on file</div>}
      <ErrorBox error={act.error} />
    </div>
  );
}

/** Customer Info → Preferred Payment: how the customer usually pays (autopay charges the card on file when an invoice is sent). */
export function PreferredPaymentSelect({ customerId, value, onSaved }: { customerId: string; value: PreferredPayment; onSaved: () => void }) {
  const act = useAction();
  return (
    <>
      <select aria-label="Preferred payment" value={value} disabled={act.busy}
        onChange={(e) => act.run(async () => { await api(`/customers/${customerId}/preferred-payment`, { method: "PUT", body: { preferredPayment: e.target.value } }); onSaved(); autopayChanged(customerId); })}>
        {PREFERRED_PAYMENTS.map((p) => <option key={p} value={p}>{PREFERRED_PAYMENT_LABELS[p]}</option>)}
      </select>
      <ErrorBox error={act.error} />
    </>
  );
}

/**
 * Property Info → Preferred Payment (blank: the same as the customer) and the card it pays with (blank: the
 * customer's default): for property managers who pay from different accounts.
 */
export function PropertyPaymentFields({ propertyId, customerId, preferredPayment, customerPreferred, paymentMethodId, billingEmail, customerBillEmail, onSaved }: {
  propertyId: string; customerId: string | null; preferredPayment: PreferredPayment | null; customerPreferred: PreferredPayment | null; paymentMethodId: string | null;
  /** This property's own bill to email, and where its invoices go without one (the customer's bill to email, else their email). */
  billingEmail: string | null; customerBillEmail: string | null; onSaved: () => void;
}) {
  const [email, setEmail] = useState(billingEmail ?? "");
  useEffect(() => setEmail(billingEmail ?? ""), [billingEmail]);
  const saveEmail = () => { if (email.trim() !== (billingEmail ?? "")) save({ billingEmail: email.trim() || null }); };
  const data = useApi<{ stripe: { mode: string } | null; methods: SavedMethod[] }>(customerId ? `/customers/${customerId}/payment-methods` : null);
  const act = useAction();
  const save = (body: object) => act.run(async () => { await api(`/payments/property/${propertyId}`, { method: "PUT", body }); onSaved(); });
  // The saved methods of the kind it pays with (cards for card, bank accounts for ACH; either otherwise).
  const kind = methodKindFor(preferredPayment ?? customerPreferred);
  const all = data.data?.methods ?? [];
  const methods = kind ? all.filter((m) => m.type === kind || m.id === paymentMethodId) : all;
  const usual = pickMethod(all, { kind });
  const what = kind === "ach" ? "bank account" : kind === "card" ? "card" : "default";
  return (
    <>
      <div className="prop-item" aria-label="Preferred payment">
        <label className="prop-label" htmlFor="prop-pay">Preferred payment</label>
        <select id="prop-pay" value={preferredPayment ?? ""} disabled={act.busy} onChange={(e) => save({ preferredPayment: e.target.value || null })}>
          <option value="">Same as customer{customerPreferred ? ` (${PREFERRED_PAYMENT_LABELS[customerPreferred]})` : ""}</option>
          {PREFERRED_PAYMENTS.map((p) => <option key={p} value={p}>{PREFERRED_PAYMENT_LABELS[p]}</option>)}
        </select>
      </div>
      {data.data?.stripe && methods.length > 0 && (
        <div className="prop-item" aria-label="Pays with">
          <label className="prop-label" htmlFor="prop-card">Pays with</label>
          <select id="prop-card" value={paymentMethodId ?? ""} disabled={act.busy} onChange={(e) => save({ paymentMethodId: e.target.value || null })}>
            <option value="">The customer&apos;s {what}{usual ? ` (${usual.label})` : kind ? ": none on file" : ""}</option>
            {methods.map((m) => <option key={m.id} value={m.id}>{m.label}{m.expired ? " (expired)" : ""}{kind && m.type !== kind ? ` (not a ${what})` : ""}</option>)}
          </select>
        </div>
      )}
      <div className="prop-item" aria-label="Bill to email">
        <label className="prop-label" htmlFor="prop-bill-email">Bill to email</label>
        <input id="prop-bill-email" type="email" autoComplete="off" value={email} disabled={act.busy}
          placeholder={customerBillEmail ? `Same as customer (${customerBillEmail})` : "Same as customer"}
          title="This property's invoices, receipts and billing notices go here. Leave blank to use the customer's."
          onChange={(e) => setEmail(e.target.value)} onBlur={saveEmail} onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); saveEmail(); } }} />
      </div>
      {act.error && <div className="prop-item wide bad-text">{act.error}</div>}
    </>
  );
}

/**
 * Stripe's own form in "save" mode (card, or card or bank account in the portal). `start` asks
 * Crewdesk for a SetupIntent; `finish` tells Crewdesk it went through. The details go straight to
 * Stripe.
 */
export function useStripeSetup(o: { start: () => Promise<{ clientSecret: string; publishableKey: string; setupIntentId: string }>; finish: (setupIntentId: string) => Promise<unknown>; onSaved: () => void; auto?: boolean }) {
  // With auto, the form opens as soon as the page does (no button first).
  const [phase, setPhase] = useState<"idle" | "loading" | "form" | "saving" | "finishing">(o.auto ? "loading" : "idle");
  const [error, setError] = useState<string | null>(null);
  const box = useRef<HTMLDivElement>(null);
  const s = useRef<{ stripe: Stripe; elements: StripeElements; id: string } | null>(null);
  const pending = useRef<{ stripe: Stripe; elements: StripeElements; id: string } | null>(null);
  const started = useRef(false);
  // Coming back from a bank check that needed a new page; otherwise, with auto, open the form now.
  useEffect(() => {
    if (started.current) return;
    started.current = true;
    const url = new URL(window.location.href);
    const si = url.searchParams.get("setup_intent");
    if (!si) { if (o.auto) void begin(); return; }
    for (const k of ["setup_intent", "setup_intent_client_secret", "redirect_status"]) url.searchParams.delete(k);
    window.history.replaceState(window.history.state, "", url.pathname + url.search);
    if (o.auto) setPhase("finishing");
    o.finish(si).then(o.onSaved, (e) => { setError((e as Error).message); if (o.auto) void begin(); });
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (phase !== "form" || !box.current || !pending.current) return;
    // Card or bank account only: Stripe's Link (saved details by email code) is left off, as it confused customers.
    pending.current.elements.create("payment", { layout: "tabs", wallets: { link: "never" } }).mount(box.current);
    s.current = pending.current;
    pending.current = null;
  }, [phase]);
  const begin = async () => {
    setError(null); setPhase("loading");
    try {
      const r = await o.start();
      const stripe = await loadStripe(r.publishableKey);
      if (!stripe) throw new Error("Couldn't load Stripe's form. Check your connection and try again.");
      const elements = stripe.elements({ clientSecret: r.clientSecret, appearance: cardFormLook() });
      pending.current = { stripe, elements, id: r.setupIntentId };
      setPhase("form");
    } catch (e) { setError((e as Error).message); setPhase("idle"); }
  };
  const submit = async () => {
    if (!s.current) return;
    setError(null); setPhase("saving");
    const { stripe, elements, id } = s.current;
    try {
      const { error: err, setupIntent } = await stripe.confirmSetup({ elements, redirect: "if_required", confirmParams: { return_url: window.location.href.split("#")[0] } });
      if (err) { setError(err.message ?? "It wasn't saved."); setPhase("form"); return; }
      await o.finish(setupIntent?.id ?? id);
      s.current = null; setPhase("idle"); o.onSaved();
    } catch (e) { setError((e as Error).message); setPhase("form"); }
  };
  const cancel = () => { s.current = null; pending.current = null; setPhase("idle"); setError(null); };
  return { phase, error, box, begin, submit, cancel };
}

const expiryText = (m: SavedMethod) => (m.type === "card" ? `${m.expired ? "expired" : "expires"} ${cardExpiry(m)}` : "bank account");

/** On a customer's page: their cards and bank accounts on file, autopay, and adding a card from the office. */
export function PaymentMethodsCard({ customerId, customerName, onNotice, needsCard }: {
  customerId: string; customerName?: string; onNotice?: (message: string) => void;
  /** Their properties whose work waits for a card on file (the requirement is on, nobody's exempt, nothing covers it). */
  needsCard?: { street: string; why: string }[];
}) {
  const [linking, setLinking] = useState<false | "autopay" | "card">(false);
  const data = useApi<{ autopay: boolean; stripe: { mode: string } | null; methods: SavedMethod[]; properties: { id: string; address: string; paymentMethodId: string | null }[]; consents?: ConsentView[] }>(`/customers/${customerId}/payment-methods`);
  const action = useAction();
  const [assigning, setAssigning] = useState<string | null>(null);
  const setup = useStripeSetup({
    start: () => api(`/customers/${customerId}/payment-methods/setup`, { method: "POST" }),
    finish: (setupIntentId) => api(`/customers/${customerId}/payment-methods/finish`, { body: { setupIntentId } }),
    onSaved: () => autopayChanged(customerId),
  });
  // The Autopay switch in Customer Info (or Preferred payment) changed it: the record below is read again.
  useAutopayChanged(customerId, () => data.reload());
  const d = data.data;
  if (!d) return null;
  if (!d.stripe) return null;
  return (
    <div className="card">
      <div className="row box-head">
        <h2 style={{ fontSize: 16, margin: 0 }}>Cards &amp; Bank Accounts on File</h2>
        {setup.phase === "idle" && (
          <span className="row" style={{ gap: 8 }}>
            <button className="btn" data-tip="Send them a link to add a card or bank account and agree to automatic payments themselves" onClick={() => setLinking("autopay")}>Set up autopay…</button>
            <button className="btn" onClick={setup.begin}>Add a card</button>
          </span>
        )}
        <BoxTools name="Cards & Bank Accounts" />
      </div>
      {/* Work that waits for a card on file: said here, with the link to send them. */}
      {(needsCard?.length ?? 0) > 0 && (
        <div className="notice warn" role="status" data-card-needed style={{ margin: "8px 0" }}>
          <span className="badge warn">Needs card on file</span>{" "}
          {needsCard!.length === 1 ? `${needsCard![0].street}: ${needsCard![0].why}.` : `${needsCard!.map((n) => n.street).join(", ")}: no card or bank account on file covers them.`}{" "}
          Its work waits until one is on file.{" "}
          <button type="button" className="btn sm" onClick={() => setLinking("card")} title="Text or email them a link to add a card or bank account themselves">Send card link</button>
        </div>
      )}
      {linking && <CardLinkModal customerId={customerId} customerName={customerName ?? "this customer"} start={linking} onClose={() => setLinking(false)} onSent={(m) => { setLinking(false); onNotice?.(m); }} />}
      {d.stripe.mode === "test" && <p className="muted" style={{ margin: "6px 0 0", fontSize: 13 }}>Stripe test mode: use card 4242 4242 4242 4242, any future date and CVC.</p>}
      {d.methods.length ? (
        <ul className="plain-list" style={{ marginTop: 8 }}>
          {d.methods.map((m) => (
            <li key={m.id} className="row" style={{ justifyContent: "space-between" }}>
              <span>
                <strong>{m.label}</strong> <span className={m.expired ? "bad-text" : "muted"}>· {expiryText(m)}</span>
                {m.isDefault && <span className="badge" style={{ marginLeft: 6 }}>default</span>}
                <span className="muted"> · saved by {m.addedBy === "office" ? "the office" : "the customer"}</span>
                {!!m.properties?.length && <div className="muted" style={{ fontSize: 13 }}>Pays for {m.properties.map((p) => p.address).join("; ")}</div>}
                {d.properties.length > 1 && assigning === m.id && (
                  <fieldset className="pay-props" style={{ marginTop: 6 }}>
                    <legend>Properties that pay with {m.label}</legend>
                    {d.properties.map((p) => (
                      <label key={p.id} className="check">
                        <input type="checkbox" disabled={action.busy} checked={p.paymentMethodId === m.id}
                          onChange={(e) => action.run(async () => {
                            const now = d.properties.filter((x) => x.paymentMethodId === m.id).map((x) => x.id);
                            await api(`/customers/${customerId}/payment-methods/${m.id}/properties`, { method: "PUT", body: { propertyIds: e.target.checked ? [...now, p.id] : now.filter((x) => x !== p.id) } });
                            autopayChanged(customerId);
                          })} /> {p.address}
                      </label>
                    ))}
                  </fieldset>
                )}
              </span>
              <span className="row" style={{ gap: 8 }}>
                {d.properties.length > 1 && <button className="linkbtn" onClick={() => setAssigning(assigning === m.id ? null : m.id)}>{assigning === m.id ? "Done" : "Properties"}</button>}
                {!m.isDefault && <button className="linkbtn" disabled={action.busy} onClick={() => action.run(async () => { await api(`/customers/${customerId}/payment-methods/${m.id}/default`, { method: "POST" }); autopayChanged(customerId); })}>Make default</button>}
                <button className="linkbtn" disabled={action.busy} onClick={() => confirm(`Remove ${m.label}? It's removed from Stripe too.`) && action.run(async () => { await api(`/customers/${customerId}/payment-methods/${m.id}`, { method: "DELETE" }); autopayChanged(customerId); })}>Remove</button>
              </span>
            </li>
          ))}
        </ul>
      ) : <p className="muted">None yet. Customers can save a card or bank account in the portal (or tick &quot;save for next time&quot; when paying); you can add a card they read out to you.</p>}
      {setup.phase !== "idle" && (
        <div className="card inset stack" style={{ marginTop: 8 }}>
          {setup.phase === "loading" ? <p className="muted">Loading Stripe&apos;s form…</p> : <div ref={setup.box} />}
          <div className="row">
            <button className="btn primary" disabled={setup.phase !== "form"} onClick={setup.submit}>{setup.phase === "saving" ? "Saving…" : "Save card"}</button>
            <button className="btn" onClick={setup.cancel}>Cancel</button>
          </div>
          <p className="muted" style={{ margin: 0, fontSize: 13 }}>The card number goes straight to Stripe; Crewdesk never sees it. Bank accounts need the customer to authorize them, so they add those in the portal.</p>
        </div>
      )}
      <div style={{ marginTop: 10 }}><AutopayToggle customerId={customerId} detail /></div>
      <AutopayRecord consents={d.consents ?? []} on={d.autopay && d.methods.length > 0} />
      <ErrorBox error={setup.error ?? action.error} />
    </div>
  );
}


/**
 * The record of automatic payments for a customer: each time they were turned on or off, when, how and by whom,
 * with the customer's own device and the words they agreed to when they did it themselves. It's what is shown if a
 * charge is ever questioned.
 */
function AutopayRecord({ consents, on }: { consents: ConsentView[]; on: boolean }) {
  return <ConsentRecord label="Autopay record" consents={consents} none={on ? "nothing yet. It was on before Crewdesk started keeping one; the next change is recorded here." : null} />;
}

/** In the portal: the customer's saved cards and bank accounts, adding one, and autopay. */
export function PortalPaymentMethods({ customerId, methods, autopay, wording, staff, testMode, onChange }: {
  customerId: string; methods: SavedMethod[]; autopay: boolean; staff: boolean; testMode?: boolean; onChange: () => void;
  /** The words they agree to for automatic payments. */
  wording?: string;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // The box beside Save: starts where their account stands (on, for a new customer), and they can change it before saving.
  const [agree, setAgree] = useState(autopay);
  useEffect(() => setAgree(autopay), [autopay]);
  const setup = useStripeSetup({
    start: () => api(`/portal/customers/${customerId}/payment-methods/setup`, { method: "POST" }),
    finish: (setupIntentId) => api(`/portal/customers/${customerId}/payment-methods/finish`, { body: { setupIntentId, ...(wording ? { autopay: agree } : {}) } }),
    onSaved: onChange,
  });
  const go = async (fn: () => Promise<unknown>) => { setBusy(true); setError(null); try { await fn(); onChange(); } catch (e) { setError((e as Error).message); } finally { setBusy(false); } };
  const def = methods.find((m) => m.isDefault);
  return (
    <div className="pt-card">
      <div className="pt-row static" style={{ padding: 0 }}>
        <h2 className="pt-h2" style={{ margin: 0 }}>Payment Methods</h2>
      </div>
      {methods.length ? (
        <ul className="pt-list" style={{ marginTop: 8 }}>
          {methods.map((m) => (
            <li key={m.id} className="pt-row static">
              <span>{m.label} <span className="pt-muted">· {expiryText(m)}</span>{m.isDefault && <span className="pt-pill ok" style={{ marginLeft: 6 }}>default</span>}</span>
              {!staff && (
                <span className="pt-right">
                  {!m.isDefault && <button className="pt-link" disabled={busy} onClick={() => go(() => api(`/portal/customers/${customerId}/payment-methods/${m.id}/default`, { method: "POST" }))}>Make default</button>}{" "}
                  <button className="pt-link" disabled={busy} onClick={() => confirm(`Remove ${m.label}?`) && go(() => api(`/portal/customers/${customerId}/payment-methods/${m.id}`, { method: "DELETE" }))}>Remove</button>
                </span>
              )}
            </li>
          ))}
        </ul>
      ) : <p className="pt-muted">Save a card or bank account to pay faster next time, or to pay automatically.</p>}
      {/* A button the customer can't miss; it opens the card or bank form right here. */}
      {!staff && setup.phase === "idle" && <div className="pt-actions"><button className="pt-btn primary" data-add-method onClick={setup.begin}>Add a Card or Bank Account</button></div>}
      {setup.phase !== "idle" && (
        <div style={{ marginTop: 8 }}>
          {testMode && <p className="pt-note warn">Test mode: card <strong>4242 4242 4242 4242</strong>, any future date and CVC. For a bank account, choose <strong>Test Institution</strong>.</p>}
          {setup.phase === "loading" ? <p className="pt-muted">Loading…</p> : <div ref={setup.box} className="pt-stripe" />}
          {wording && setup.phase !== "loading" && (
            <AutopaySwitch on={agree} disabled={setup.phase === "saving"} onChange={setAgree}>
              {wording} We&apos;ll email you a receipt each time. Turn it off to pay each invoice yourself.
            </AutopaySwitch>
          )}
          <div className="pt-actions">
            <button className="pt-btn primary" disabled={setup.phase !== "form"} onClick={setup.submit}>{setup.phase === "saving" ? "Saving…" : "Save"}</button>
            <button className="pt-btn" onClick={setup.cancel}>Cancel</button>
          </div>
          <p className="pt-muted small">Your card or bank details go straight to Stripe, our payment processor; we never see or keep them.</p>
        </div>
      )}
      {/* While a card or bank account is being added, the form's own switch decides it: shown once, not twice. */}
      {methods.length > 0 && setup.phase === "idle" && (
        <AutopaySwitch on={autopay} disabled={staff || busy} onChange={(on) => go(() => api(`/portal/customers/${customerId}/autopay`, { method: "PUT", body: { on } }))}>
          {wording ?? "When we send you an invoice, we'll charge your default payment method."} We&apos;ll charge {def?.label ?? "your default payment method"} and email you a receipt each time. Turn it off any time.
        </AutopaySwitch>
      )}
      {(error ?? setup.error) && <p className="pt-note bad" role="alert">{error ?? setup.error}</p>}
    </div>
  );
}
