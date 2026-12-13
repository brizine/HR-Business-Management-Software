"use client";
import Link from "next/link";
import { useCallback, useEffect, useRef, useState } from "react";
import { useSearchParams } from "next/navigation";
import { formatMoney, formatPhone, formatPhoneTyping, type PortalOfferCard } from "@crewdesk/shared";
import { API_URL, ApiError, api } from "@/lib/api";
import { PortalPaymentMethods, type SavedMethod } from "@/components/payment-methods";
import { OfferCards } from "@/components/portal-offers";
import { Chevron, PortalFrame, SignOut, StaffBanner, StatusPill, StripePay, longDate, methodText, portalApi, type OfferedMethod, type PortalCompany, type PortalPayment, type PortalPayments } from "@/components/portal";
import { EmailChange, NextServiceCard, PortalNav, PropertyCards, type PortalService } from "@/components/portal-services";

type Access = { gateCode: string | null; pets: string | null; accessNotes: string | null };

/** The portal's own pages, one for each menu: what's next and what's owed, everything about money, and their details. (Services has its own page.) */
export type PortalView = "home" | "billing" | "account";

type Me = {
  company: PortalCompany; payments: { enabled: boolean; testMode?: boolean; autopayWording?: string };
  /** Offers by text: whether the office wants customers asked here, and the words they agree to. */
  texts?: { askOffers: boolean; offersWording: string };
  /** servicesOnly: a tenant's sign-in. Services, and nothing about money. phone: set (and email blank) when they signed in with a code by text. */
  viewer: { email: string; phone?: string | null; staff: boolean; servicesOnly?: boolean };
  /** The next service across their properties. */
  nextService?: (PortalService & { address: string }) | null;
  /** Offers the office is running for the properties they pay for. */
  offers?: PortalOfferCard[];
  customers: { id: string; number: number; name: string; servicesOnly?: boolean; textOffers?: { on: boolean; number: string | null; stopped: boolean }; email: string | null; /** Their cell phone (the number texts go to), and another number. */ phone: string | null; altPhone?: string | null; billing: { street: string | null; city: string | null; state: string | null; zip: string | null }; balanceCents: number; overdueCents: number; creditCents: number; prepaidCents: number; properties: { id: string; address: string; role?: "bill_to" | "resident"; paymentMethodId?: string | null; /** How the technician gets in, and what's in the yard. */ access?: Access }[]; autopay: boolean; paymentMethods: SavedMethod[] }[];
  invoices: { id: string; number: number; customerId: string; status: string; issueDate: string; dueDate: string; totalCents: number; paidCents: number; balanceCents: number; pendingCents: number; overdue: boolean; serviceAddress: string | null; methodIds?: string[] }[];
  /** Cards and bank accounts on file, by label: an invoice's `methodIds` says which it can be paid with. */
  savedMethods?: OfferedMethod[];
  paymentHistory: PortalPayment[];
  estimates: { id: string; number: number; title: string | null; status: string; issueDate: string; totalCents: number; customerId: string; link: string | null }[];
  prepayments: { id: string; number: number; description: string; amountCents: number; discountCents: number; status: string; receivedOn: string | null; methodDetail: string | null; cashLeftCents: number; customer: { id: string } }[];
  /** Level billing agreements: the plan and the work done (never a running balance). */
  levelBilling?: { id: string; customerId: string; label: string; name: string; status: "active" | "paused" | "ended"; monthlyCents: number; invoiceCount: number; invoicesSent: number; nextBillDate: string | null; property: string | null; services: { description: string; visits: number }[]; workDone: { on: string | null; title: string }[] }[];
};

/** The customer portal: sign in with an emailed code, then see services, invoices, balance and payments. */
export function PortalPage({ view }: { view: PortalView }) {
  const c = useSearchParams().get("c");
  const [me, setMe] = useState<Me | null>(null);
  const [signedOut, setSignedOut] = useState<{ company: PortalCompany; signIn?: { text: boolean } } | null>(null);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      setMe(await portalApi.me());
      setSignedOut(null);
    } catch (e) {
      if (!(e instanceof ApiError) || e.status !== 401) { setError((e as Error).message); return; }
      try { setSignedOut(await portalApi.company(c)); } catch (e2) { setError((e2 as Error).message); }
    }
  }, [c]);
  useEffect(() => { load(); }, [load]);

  if (error) return <PortalFrame company={null}><div className="pt-card"><p className="pt-note bad">{error}</p></div></PortalFrame>;
  if (signedOut) return <PortalFrame company={signedOut.company}><SignIn company={signedOut.company} byText={!!signedOut.signIn?.text} onIn={load} /></PortalFrame>;
  if (!me) return <PortalFrame company={null}><p className="pt-muted">Loading…</p></PortalFrame>;
  return <Signed me={me} view={view} reload={load} />;
}

/**
 * The sign-in box: a 6-digit code by text to the mobile number on their account (first, when the office allows texts),
 * or by email.
 */
function SignIn({ company, byText, onIn }: { company: PortalCompany; byText: boolean; onIn: () => void }) {
  const [how, setHow] = useState<"email" | "text">(byText ? "text" : "email");
  const [email, setEmail] = useState("");
  const [phone, setPhone] = useState("");
  const [code, setCode] = useState("");
  const [step, setStep] = useState<"start" | "code">("start");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const go = async (fn: () => Promise<void>) => { setBusy(true); setError(null); try { await fn(); } catch (e) { setError((e as Error).message); } finally { setBusy(false); } };
  const text = byText && how === "text";
  // The code is asked for, and checked, against the one they chose.
  const to = text ? { phone } : { email };
  const pick = (h: "email" | "text") => { setHow(h); setError(null); setStep("start"); setCode(""); };

  return (
    <div className="pt-card pt-signin">
      <h1 className="pt-h1">Your Account</h1>
      {step === "start" ? (
        <form onSubmit={(e) => { e.preventDefault(); go(async () => { await api("/portal/start", { body: { ...to, companyId: company.id } }); setStep("code"); }); }}>
          {byText && (
            <div className="pt-how" role="group" aria-label="How to get your code">
              <button type="button" aria-pressed={how === "text"} onClick={() => pick("text")}>Text message</button>
              <button type="button" aria-pressed={how === "email"} onClick={() => pick("email")}>Email</button>
            </div>
          )}
          {text ? (
            <>
              <p className="pt-muted">See your services and pay your bills. Enter the mobile number {company.name} has for you. We&apos;ll text you a code; there&apos;s no password to remember.</p>
              <label className="pt-field">Mobile number<input type="tel" inputMode="tel" autoComplete="tel-national" required value={phone} onChange={(e) => setPhone(formatPhoneTyping(e.target.value))} placeholder="(405) 555-0123" autoFocus /></label>
              <button className="pt-btn primary big" disabled={busy}>{busy ? "Sending…" : "Text me a code"}</button>
              <p className="pt-muted small">One text with your code, each time you ask. Message and data rates may apply.</p>
            </>
          ) : (
            <>
              <p className="pt-muted">See your services and pay your bills. Enter the email address {company.name} has for you (the one your invoices or service notices go to). We&apos;ll email you a code; there&apos;s no password to remember.</p>
              <label className="pt-field">Email<input type="email" inputMode="email" autoComplete="email" autoCapitalize="none" autoCorrect="off" spellCheck={false} required value={email} onChange={(e) => setEmail(e.target.value)} autoFocus /></label>
              <button className="pt-btn primary big" disabled={busy}>{busy ? "Sending…" : "Email me a code"}</button>
            </>
          )}
        </form>
      ) : (
        <form onSubmit={(e) => { e.preventDefault(); go(async () => { await api("/portal/verify", { body: { ...to, code, companyId: company.id } }); onIn(); }); }}>
          {text
            ? <p className="pt-muted">If <strong>{phone}</strong> is the mobile number on an account with us, a 6-digit code is on its way by text. It works for 15 minutes.</p>
            : <p className="pt-muted">If <strong>{email}</strong> is on an account with us, a 6-digit code is on its way. It works for 15 minutes. (You can also just click the link in that email.)</p>}
          <label className="pt-field">Code<input inputMode="numeric" autoComplete="one-time-code" pattern="\d{6}" maxLength={6} required value={code} onChange={(e) => setCode(e.target.value.replace(/\D/g, ""))} autoFocus className="pt-code" /></label>
          <button className="pt-btn primary big" disabled={busy || code.length !== 6}>{busy ? "Checking…" : "Sign in"}</button>
          {text
            ? <p className="pt-muted small">No text after a minute? <button type="button" className="pt-link" onClick={() => { setStep("start"); setCode(""); }}>Try the number again</button>, or <button type="button" className="pt-link" onClick={() => pick("email")}>use your email instead</button>. A number that replied STOP to our texts doesn&apos;t get one.</p>
            : <p className="pt-muted small">No email after a minute? Check your spam folder, or <button type="button" className="pt-link" onClick={() => { setStep("start"); setCode(""); }}>try another address</button>. If none of yours work, call us and we&apos;ll add it to your account.</p>}
        </form>
      )}
      {error && <p className="pt-note bad" role="alert">{error}</p>}
    </div>
  );
}

/** A page lands on the part its link names (#methods, #payments) once that part is on the page. */
function useHash(ready: boolean) {
  useEffect(() => {
    if (!ready || !window.location.hash) return;
    document.getElementById(window.location.hash.slice(1))?.scrollIntoView();
  }, [ready]);
}

function Signed({ me, view, reload }: { me: Me; view: PortalView; reload: () => void }) {
  const staff = me.viewer.staff;
  const tenant = !!me.viewer.servicesOnly;
  useHash(true);
  return (
    <PortalFrame company={me.company} question={tenant || view === "account" ? "Questions about a service?" : undefined}
      nav={<PortalNav here={view} billing={!tenant} />}
      right={<div className="pt-who">{!staff && <span className="pt-muted">{me.viewer.email || me.viewer.phone}</span>}<SignOut staff={staff} /></div>}>
      {staff && <StaffBanner name={me.customers[0]?.name ?? "this customer"} />}
      {view === "home" && <HomeView me={me} reload={reload} />}
      {view === "billing" && <BillingView me={me} reload={reload} />}
      {view === "account" && <AccountView me={me} reload={reload} />}
    </PortalFrame>
  );
}

type Cust = Me["customers"][number];

/** What they owe, in large figures. `more`: a button beside it. */
function Balance({ cust, more }: { cust: Cust; more?: React.ReactNode }) {
  return (
    <div className="pt-card pt-summary">
      <div>
        <div className="pt-label">{cust.name} · account #{cust.number}</div>
        <div className="pt-amount">{formatMoney(cust.balanceCents)}</div>
        <div className="pt-sub">{cust.balanceCents <= 0 ? "You're all paid up. Thank you!" : cust.overdueCents > 0 ? <span className="pt-bad">{formatMoney(cust.overdueCents)} is past due</span> : "Current balance"}</div>
        {cust.creditCents > 0 && <div className="pt-sub pt-credit">{formatMoney(cust.creditCents)} credit on your account, used on your next invoice</div>}
        {cust.prepaidCents > 0 && <div className="pt-sub pt-credit">{formatMoney(cust.prepaidCents)} prepaid, used on your next invoices</div>}
      </div>
      {more}
    </div>
  );
}

/** A tenant's sign-in: services, and nothing about money (the server sends none, and takes none). */
function TenantNote({ cust }: { cust: Cust }) {
  return (
    <div className="pt-card" data-services-only>
      <div className="pt-label">{cust.name}</div>
      <p className="pt-muted" style={{ margin: "4px 0 0" }}>This sign-in shows the services at your address. Billing is handled by whoever pays for the property.</p>
    </div>
  );
}

function EstimateRows({ list, staff }: { list: Me["estimates"]; staff: boolean }) {
  return (
    <ul className="pt-list">
      {list.map((x) => (
        <li key={x.id}>
          <a href={x.link ?? "#"} className="pt-row">
            <span><strong>{x.title || `Estimate ${x.number}`}</strong> <span className={`pt-pill ${x.status === "accepted" ? "ok" : x.status === "declined" ? "" : "warn"}`}>{x.status === "sent" ? "Waiting for you" : x.status === "changes" ? "Changes asked for" : x.status === "accepted" ? "Accepted" : "Declined"}</span>
              <span className="pt-muted block">Estimate {x.number} · {longDate(x.issueDate)}</span></span>
            <span className="pt-right"><strong>{formatMoney(x.totalCents)}</strong>{(x.status === "sent" || x.status === "changes") && !staff && <span className="pt-btn primary small">View</span>}</span>
          </a>
        </li>
      ))}
    </ul>
  );
}

/** Home: the next service, what's owed with a way to pay it, an estimate waiting for an answer, and the things people come here to do. */
function HomeView({ me, reload }: { me: Me; reload: () => void }) {
  const staff = me.viewer.staff;
  const payers = me.customers.filter((c) => !c.servicesOnly);
  return (
    <>
      <NextServiceCard next={me.nextService ?? null} />
      {me.customers.map((cust) => {
        if (cust.servicesOnly) return <section key={cust.id} className="pt-section"><TenantNote cust={cust} /></section>;
        const open = me.invoices.filter((i) => i.customerId === cust.id && i.status !== "paid");
        const waiting = me.estimates.filter((x) => x.customerId === cust.id && (x.status === "sent" || x.status === "changes"));
        return (
          <section key={cust.id} className="pt-section">
            <Balance cust={cust} more={<Link className="pt-btn" href="/portal/billing">Billing</Link>} />
            {open.length > 0 && <h2 className="pt-h2">Invoices to Pay</h2>}
            <OpenInvoices open={open} payments={me.payments as PortalPayments} canPay={me.payments.enabled && !staff} autopay={cust.autopay} saved={me.savedMethods ?? []} onPaid={reload} />
            {waiting.length > 0 && (
              <>
                <h2 className="pt-h2">{waiting.length === 1 ? "An Estimate Is Waiting for You" : "Estimates Waiting for You"}</h2>
                <EstimateRows list={waiting} staff={staff} />
              </>
            )}
          </section>
        );
      })}
      <OfferCards offers={me.offers ?? []} staff={staff} onAdded={reload} />
      <h2 className="pt-h2">What Would You Like to Do?</h2>
      <ul className="pt-list pt-tasks" data-tasks>
        <li><Link href="/portal/services#request" className="pt-row"><span><strong>Request a service</strong><span className="pt-muted block">Ask for a service, or tell us something isn&apos;t right</span></span><Chevron /></Link></li>
        <li><Link href="/portal/services" className="pt-row"><span><strong>See your services</strong><span className="pt-muted block">What&apos;s coming up and what&apos;s been done</span></span><Chevron /></Link></li>
        <li><Link href="/portal/messages" className="pt-row"><span><strong>Send us a message</strong><span className="pt-muted block">A question about a service, a bill or your account</span></span><Chevron /></Link></li>
        {payers.length > 0 && me.payments.enabled && (
          <li><Link href="/portal/billing#methods" className="pt-row"><span><strong>{payers.some((c) => c.autopay) ? "Cards and automatic payments" : "Save a card or pay automatically"}</strong><span className="pt-muted block">Your cards and bank accounts on file</span></span><Chevron /></Link></li>
        )}
        {payers.length > 0 && (
          <li><Link href="/portal/billing#payments" className="pt-row"><span><strong>Receipts and past invoices</strong><span className="pt-muted block">What you&apos;ve paid, with a receipt for each payment</span></span><Chevron /></Link></li>
        )}
        <li><Link href="/portal/account" className="pt-row"><span><strong>Update your details</strong><span className="pt-muted block">Phone numbers, email, billing address, gate code and pets</span></span><Chevron /></Link></li>
      </ul>
    </>
  );
}

/** Billing: every invoice, estimates, level billing, prepayments, cards and automatic payments, and what's been paid. */
function BillingView({ me, reload }: { me: Me; reload: () => void }) {
  const [showPaid, setShowPaid] = useState(false);
  const staff = me.viewer.staff;
  const payers = me.customers.filter((c) => !c.servicesOnly);
  return (
    <>
      <h1 className="pt-h1">Billing</h1>
      {!payers.length && me.customers.map((cust) => <TenantNote key={cust.id} cust={cust} />)}
      {payers.map((cust) => {
        const open = me.invoices.filter((i) => i.customerId === cust.id && i.status !== "paid");
        const paid = me.invoices.filter((i) => i.customerId === cust.id && i.status === "paid");
        const ests = me.estimates.filter((x) => x.customerId === cust.id);
        return (
          <section key={cust.id} className="pt-section">
            {/* Everything still unpaid on one page, to print or keep. */}
            <Balance cust={cust} more={open.length > 0 ? <a className="pt-btn" href={`${API_URL}/portal/statement/pdf?customerId=${cust.id}`} target="_blank" rel="noopener noreferrer">Statement (PDF)</a> : undefined} />
            <h2 className="pt-h2">{open.length ? "Invoices to Pay" : "No Open Invoices"}</h2>
            <OpenInvoices open={open} payments={me.payments as PortalPayments} canPay={me.payments.enabled && !staff} autopay={cust.autopay} saved={me.savedMethods ?? []} onPaid={reload} />
            {paid.length > 0 && (
              <>
                <button className="pt-link" onClick={() => setShowPaid(!showPaid)}>{showPaid ? "Hide" : "Show"} paid invoices ({paid.length})</button>
                {showPaid && (
                  <ul className="pt-list">
                    {paid.map((i) => (
                      <li key={i.id}><Link href={`/portal/invoices/${i.id}`} className="pt-row"><span><strong>Invoice {i.number}</strong> <span className="pt-muted">· {longDate(i.issueDate)}</span></span><span className="pt-right">{formatMoney(i.totalCents)} <StatusPill inv={i} /></span></Link></li>
                    ))}
                  </ul>
                )}
              </>
            )}
            {ests.length > 0 && (
              <>
                <h2 className="pt-h2">Estimates</h2>
                <EstimateRows list={ests} staff={staff} />
              </>
            )}
            <LevelBilling me={me} customerId={cust.id} />
            <Prepayments me={me} customerId={cust.id} staff={staff} onPaid={reload} />
            <div id="methods" className="pt-anchor">
              {me.payments.enabled && <PortalPaymentMethods customerId={cust.id} methods={cust.paymentMethods} autopay={cust.autopay} wording={me.payments.autopayWording} staff={staff} testMode={me.payments.testMode} onChange={reload} />}
              <PropertyCards customerId={cust.id} properties={cust.properties} methods={cust.paymentMethods} staff={staff} onSaved={reload} />
            </div>
          </section>
        );
      })}
      <section className="pt-section pt-anchor" id="payments">
        {payers.length > 0 && <h2 className="pt-h2">Payments</h2>}
        {me.paymentHistory.length > 0 ? (
          <ul className="pt-list">
            {me.paymentHistory.map((p) => (
              <li key={p.id} className="pt-row static">
                <span>{longDate(p.receivedOn)} · {methodText(p)}{p.invoiceNumber ? <span className="pt-muted"> · invoice {p.invoiceNumber}</span> : null}</span>
                <span className="pt-right"><strong>{formatMoney(p.amountCents)}</strong>{p.status === "pending" && <span className="pt-muted block">clearing</span>}{(p.refundedCents ?? 0) > 0 && <span className="pt-muted block">{(p.refundedCents ?? 0) >= p.amountCents ? "refunded" : `${formatMoney(p.refundedCents!)} refunded`}</span>}
                  {/* Money that was already prepaid has its receipt from when it was paid. */}
                  {p.method !== "prepaid" && <a className="pt-link block" href={`${API_URL}/portal/payments/${p.id}/receipt/pdf`} target="_blank" rel="noopener noreferrer">Receipt (PDF)</a>}</span>
              </li>
            ))}
          </ul>
        ) : payers.length > 0 && <p className="pt-muted">No payments yet. Each one is listed here with its receipt.</p>}
      </section>
    </>
  );
}

/** Account: who is signed in, their details, how to get onto each property, and offers by text. */
function AccountView({ me, reload }: { me: Me; reload: () => void }) {
  const staff = me.viewer.staff;
  const many = me.customers.length > 1;
  return (
    <>
      <h1 className="pt-h1">Your Account</h1>
      {!staff && (
        <div className="pt-card pt-signed" data-signed-in>
          <div><div className="pt-label">Signed in as</div><div className="pt-signed-email">{me.viewer.email || me.viewer.phone}</div></div>
          <SignOut staff={false} button />
        </div>
      )}
      {me.customers.map((cust) => (
        <section key={cust.id} className="pt-section">
          {many && <h2 className="pt-h2 pt-address">{cust.name} · account #{cust.number}</h2>}
          <Details cust={cust} staff={staff} byText={!!me.viewer.phone} onSaved={reload} />
          {cust.properties.length > 0 && <ServiceAddress cust={cust} staff={staff} onSaved={reload} />}
          {me.texts?.askOffers && cust.textOffers && (cust.textOffers.number || cust.textOffers.on) && <TextOffers cust={cust} wording={me.texts.offersWording} staff={staff} onSaved={reload} />}
        </section>
      ))}
    </>
  );
}

/**
 * The service address in its own box: with more than one, a drop-down picks which, and its Gates, Pets & Access
 * shows below it.
 */
function ServiceAddress({ cust, staff, onSaved }: { cust: Cust; staff: boolean; onSaved: () => void }) {
  const [id, setId] = useState(cust.properties[0]?.id ?? "");
  const p = cust.properties.find((x) => x.id === id) ?? cust.properties[0];
  const many = cust.properties.length > 1;
  return (
    <>
      <div className="pt-card" data-service-address={cust.id}>
        <h2 className="pt-h2" style={{ margin: "0 0 8px" }}>{many ? "Service Addresses" : "Service Address"}</h2>
        {many ? (
          <label className="pt-field" style={{ margin: 0 }}>Choose an address to see its gates, pets & access
            <select value={p.id} onChange={(e) => setId(e.target.value)}>
              {cust.properties.map((x) => <option key={x.id} value={x.id}>{x.address}</option>)}
            </select>
          </label>
        ) : <p style={{ margin: 0 }}>{p.address}</p>}
      </div>
      <AccessCard key={p.id} p={p} staff={staff} onSaved={onSaved} />
    </>
  );
}

/**
 * How the technician gets onto one property: the gate code, pets, and anything else to know. Whoever pays for it or
 * lives there keeps it right; the crew reads it on the stop, and the office is told what changed.
 */
function AccessCard({ p, staff, onSaved }: { p: Cust["properties"][number]; staff: boolean; onSaved: () => void }) {
  // What was just saved shows at once; the page's own copy takes over when it has caught up.
  const [kept, setKept] = useState<Access | null>(null);
  useEffect(() => setKept(null), [p.access?.gateCode, p.access?.pets, p.access?.accessNotes]);
  const a: Access = kept ?? p.access ?? { gateCode: null, pets: null, accessNotes: null };
  const [editing, setEditing] = useState(false);
  const [f, setF] = useState({ gateCode: a.gateCode ?? "", pets: a.pets ?? "", accessNotes: a.accessNotes ?? "" });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);
  const open = () => { setF({ gateCode: a.gateCode ?? "", pets: a.pets ?? "", accessNotes: a.accessNotes ?? "" }); setSaved(false); setError(null); setEditing(true); };
  return (
    <div className="pt-card" data-access={p.id}>
      <div className="pt-row static" style={{ padding: 0 }}>
        <h2 className="pt-h2" style={{ margin: 0 }}>Gates, Pets & Access</h2>
        {!staff && !editing && <button className="pt-link" onClick={open}>Edit</button>}
      </div>
      <p className="pt-muted" style={{ margin: "2px 0 10px" }}>{p.address}</p>
      {editing ? (
        <form onSubmit={async (e) => {
          e.preventDefault(); setBusy(true); setError(null);
          try { const r = await api<{ access: Access }>(`/portal/properties/${p.id}/access`, { method: "PUT", body: f }); setKept(r.access); setEditing(false); setSaved(true); onSaved(); } catch (err) { setError((err as Error).message); } finally { setBusy(false); }
        }}>
          <label className="pt-field">Gate code<input value={f.gateCode} maxLength={60} autoComplete="off" autoCapitalize="none" autoCorrect="off" spellCheck={false} onChange={(e) => setF({ ...f, gateCode: e.target.value })} placeholder="Leave blank if there isn't one" /></label>
          <label className="pt-field">Pets<input value={f.pets} maxLength={200} autoComplete="off" onChange={(e) => setF({ ...f, pets: e.target.value })} placeholder="Two dogs in the back yard" /></label>
          <label className="pt-field">Access Notes <span className="pt-muted small">(anything else we should know to get in)</span>
            <textarea rows={3} maxLength={2000} value={f.accessNotes} onChange={(e) => setF({ ...f, accessNotes: e.target.value })} placeholder="The side gate sticks. Please latch it when you leave." />
          </label>
          <div className="pt-actions"><button className="pt-btn primary" disabled={busy}>{busy ? "Saving…" : "Save"}</button><button type="button" className="pt-btn" onClick={() => setEditing(false)}>Cancel</button></div>
          {error && <p className="pt-note bad" role="alert">{error}</p>}
        </form>
      ) : (
        <dl className="pt-facts">
          <dt>Gate code</dt><dd>{a.gateCode ?? <span className="pt-muted">None on file</span>}</dd>
          <dt>Pets</dt><dd>{a.pets ?? <span className="pt-muted">None on file</span>}</dd>
          <dt>Access Notes</dt><dd style={{ whiteSpace: "pre-wrap" }}>{a.accessNotes ?? <span className="pt-muted">Nothing on file</span>}</dd>
        </dl>
      )}
      {saved && !editing && <p className="pt-note" role="status">Saved. Our technician will see it at your next visit.</p>}
    </div>
  );
}

/**
 * The invoices a customer still owes on. With more than one that can be paid, each has a tick box
 * (all ticked to start) and one Pay button pays the ticked ones together, in one payment; a single
 * invoice keeps its own Pay button, which opens it.
 */
function OpenInvoices({ open, payments, canPay, autopay, saved, onPaid }: { open: Me["invoices"]; payments: PortalPayments; canPay: boolean; autopay: boolean; saved: OfferedMethod[]; onPaid: () => void }) {
  /** The invoices left unticked. */
  const [skipped, setSkipped] = useState<string[]>([]);
  const payable = open.filter((i) => i.pendingCents < i.balanceCents);
  const together = canPay && payable.length > 1;
  // Once the combined Pay box has been on the page it stays, so its thank-you isn't lost when everything is paid.
  const [shown, setShown] = useState(false);
  useEffect(() => { if (together) setShown(true); }, [together]);
  const picked = payable.filter((i) => !skipped.includes(i.id));
  const pickedCents = picked.reduce((s, i) => s + i.balanceCents - i.pendingCents, 0);
  // Saved cards and bank accounts every ticked invoice can be paid with.
  const savedForPicked = saved.filter((m) => picked.length > 0 && picked.every((i) => i.methodIds?.includes(m.id)));
  return (
    <>
      {together && <p className="pt-muted" style={{ margin: "0 0 8px" }}>Tick the invoices you want to pay. They&apos;re paid together, in one payment.</p>}
      {open.length > 0 && (
        <ul className="pt-list">
          {open.map((i) => (
            <li key={i.id} className={together ? "pt-picked" : undefined}>
              {together && <input type="checkbox" className="pt-tick" checked={picked.some((x) => x.id === i.id)} disabled={i.pendingCents >= i.balanceCents}
                onChange={(e) => setSkipped(e.target.checked ? skipped.filter((x) => x !== i.id) : [...skipped, i.id])} aria-label={`Pay invoice ${i.number}`} />}
              <Link href={`/portal/invoices/${i.id}`} className="pt-row">
                <span>
                  <strong>Invoice {i.number}</strong> <StatusPill inv={i} />
                  <span className="pt-muted block">{longDate(i.issueDate)}{i.serviceAddress ? ` · ${i.serviceAddress}` : ""}</span>
                </span>
                <span className="pt-right">
                  <strong>{formatMoney(i.balanceCents)}</strong>
                  <span className={`block ${i.overdue ? "pt-bad" : "pt-muted"}`}>due {longDate(i.dueDate)}</span>
                  {canPay && !together && i.pendingCents < i.balanceCents && <span className="pt-btn primary small">Pay</span>}
                </span>
              </Link>
            </li>
          ))}
        </ul>
      )}
      {(together || shown) && (
        <StripePay key={picked.map((i) => i.id).join(",")} payable={together && pickedCents > 0} dueCents={pickedCents} payments={payments} canSave autopayOn={autopay} saved={savedForPicked}
          start={(o) => api("/portal/pay", { body: { invoiceIds: picked.map((i) => i.id), ...o } })}
          confirm={(paymentIntentId) => api("/portal/pay/confirm", { body: { paymentIntentId } })}
          onConfirmed={() => onPaid()} />
      )}
    </>
  );
}

/** Level billing: the customer's plan, the monthly amount, invoices so far, the next one, and the services done. */
function LevelBilling({ me, customerId }: { me: Me; customerId: string }) {
  const mine = (me.levelBilling ?? []).filter((a) => a.customerId === customerId);
  if (!mine.length) return null;
  return (
    <>
      <h2 className="pt-h2">Level Billing</h2>
      <ul className="pt-list">
        {mine.map((a) => (
          <li key={a.id}>
            <div className="pt-row static">
              <span>
                <strong>{a.name}</strong> <span className="pt-muted">· {a.label}</span>{a.status !== "active" && <> <span className="pt-pill gray">{a.status === "paused" ? "Paused" : "Ended"}</span></>}
                <span className="pt-muted block">
                  {a.services.map((s) => `${s.description} (${s.visits} visit${s.visits === 1 ? "" : "s"})`).join(", ")}{a.property ? ` · ${a.property}` : ""}
                </span>
                <span className="pt-muted block">{a.invoicesSent} of {a.invoiceCount} monthly invoices{a.nextBillDate ? ` · next on ${longDate(a.nextBillDate)}` : ""}</span>
                {a.workDone.length > 0 && (
                  <details style={{ marginTop: 4 }}>
                    <summary className="pt-muted">Services done ({a.workDone.length})</summary>
                    <ul style={{ margin: "4px 0 0", paddingLeft: 18 }}>{a.workDone.map((w, i) => <li key={i}>{w.on ? longDate(w.on) : ""}: {w.title}</li>)}</ul>
                  </details>
                )}
              </span>
              <span className="pt-right"><strong>{formatMoney(a.monthlyCents)}</strong><span className="pt-muted block">a month</span></span>
            </div>
          </li>
        ))}
      </ul>
    </>
  );
}

/** Prepayments: what's prepaid, offers from the office to pay, and prepaying any amount. */
function Prepayments({ me, customerId, staff, onPaid }: { me: Me; customerId: string; staff: boolean; onPaid: () => void }) {
  const mine = me.prepayments.filter((p) => p.customer.id === customerId);
  const [paying, setPaying] = useState<string | null>(null);
  const [own, setOwn] = useState(false);
  const [amount, setAmount] = useState("");
  const created = useRef<string | null>(null);
  const online = me.payments.enabled;
  if (!mine.length && !(online && !staff)) return null;
  const pays = me.payments as PortalPayments;
  const cents = Math.round(Number(amount) * 100);
  return (
    <>
      <h2 className="pt-h2">Prepayments</h2>
      {mine.length > 0 && (
        <ul className="pt-list">
          {mine.map((p) => (
            <li key={p.id}>
              <div className="pt-row static">
                <span>
                  <strong>{p.description}</strong> <span className="pt-muted">· PP-{p.number}</span>
                  <span className="pt-muted block">
                    {p.status === "requested" ? <>Offer: {formatMoney(p.amountCents)}{p.discountCents ? ` (you save ${formatMoney(p.discountCents)})` : ""}</>
                      : p.status === "pending" ? "Bank payment clearing"
                      : <>Paid {p.receivedOn ? longDate(p.receivedOn) : ""}{p.methodDetail ? ` · ${p.methodDetail}` : ""}</>}
                  </span>
                </span>
                <span className="pt-right">
                  {p.status === "open" ? <><strong>{formatMoney(p.cashLeftCents)}</strong><span className="pt-muted block">left of {formatMoney(p.amountCents)}</span></>
                    : p.status === "closed" ? <span className="pt-pill gray">Closed</span>
                    : <strong>{formatMoney(p.amountCents)}</strong>}
                  {p.status === "requested" && online && !staff && paying !== p.id && <button className="pt-btn primary small" onClick={() => setPaying(p.id)}>Pay</button>}
                </span>
              </div>
              {paying === p.id && (
                <div style={{ padding: "0 14px 12px" }}>
                  <StripePay payable dueCents={p.amountCents} payments={pays}
                    start={() => api(`/portal/prepayments/${p.id}/pay`, { method: "POST" })}
                    confirm={(paymentIntentId) => api(`/portal/prepayments/${p.id}/pay/confirm`, { body: { paymentIntentId } })}
                    onConfirmed={() => onPaid()} />
                </div>
              )}
            </li>
          ))}
        </ul>
      )}
      {online && !staff && (
        <div className="pt-card">
          {!own ? (
            <div className="pt-actions" style={{ margin: 0 }}><button className="pt-btn primary" data-prepay onClick={() => setOwn(true)}>Prepay toward future services</button></div>
          ) : (
            <>
              <p className="pt-muted" style={{ marginTop: 0 }}>Pay ahead any amount; it pays your next invoices as the work is done.</p>
              <label className="pt-field">Amount ($)<input inputMode="decimal" value={amount} onChange={(e) => { setAmount(e.target.value); created.current = null; }} placeholder="100.00" /></label>
              {cents >= 500 && (
                <StripePay key={cents} payable dueCents={cents} payments={pays}
                  start={async () => { const r = await api<any>("/portal/prepay", { body: { customerId, amountCents: cents } }); created.current = r.prepaymentId; return r; }}
                  confirm={(paymentIntentId) => api(`/portal/prepayments/${created.current}/pay/confirm`, { body: { paymentIntentId } })}
                  onConfirmed={() => onPaid()} />
              )}
            </>
          )}
        </div>
      )}
    </>
  );
}

function Details({ cust, staff, byText, onSaved }: { cust: Me["customers"][number]; staff: boolean; /** Signed in with a code by text: a new email address needs an email sign-in. */ byText: boolean; onSaved: () => void }) {
  const [editing, setEditing] = useState(false);
  const [f, setF] = useState({ phone: formatPhone(cust.phone), altPhone: formatPhone(cust.altPhone), billingStreet: cust.billing.street ?? "", billingCity: cust.billing.city ?? "", billingState: cust.billing.state ?? "OK", billingZip: cust.billing.zip ?? "" });
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [newEmail, setNewEmail] = useState(false);
  const [emailNote, setEmailNote] = useState<string | null>(null);
  const addr = [cust.billing.street, [cust.billing.city, [cust.billing.state, cust.billing.zip].filter(Boolean).join(" ")].filter(Boolean).join(", ")].filter(Boolean).join(", ");
  return (
    <div className="pt-card">
      <div className="pt-row static" style={{ padding: 0 }}>
        <h2 className="pt-h2" style={{ margin: 0 }}>Your Details</h2>
        {!staff && !editing && <button className="pt-link" onClick={() => setEditing(true)}>Edit</button>}
      </div>
      {editing ? (
        <form onSubmit={async (e) => {
          e.preventDefault(); setBusy(true); setError(null);
          try { await api(`/portal/customers/${cust.id}`, { method: "PUT", body: f }); setEditing(false); onSaved(); } catch (err) { setError((err as Error).message); } finally { setBusy(false); }
        }}>
          <label className="pt-field">Cell Phone<input type="tel" inputMode="tel" autoComplete="tel" value={f.phone} onChange={(e) => setF({ ...f, phone: formatPhoneTyping(e.target.value) })} placeholder="(405) 555-0123" /></label>
          <label className="pt-field">Other Phone<input type="tel" inputMode="tel" autoComplete="off" value={f.altPhone} onChange={(e) => setF({ ...f, altPhone: formatPhoneTyping(e.target.value) })} placeholder="Home or work, if you have one" /></label>
          <label className="pt-field">Billing address<input autoComplete="address-line1" value={f.billingStreet} onChange={(e) => setF({ ...f, billingStreet: e.target.value })} placeholder="Street" /></label>
          <div className="pt-three">
            <label className="pt-field">City<input autoComplete="address-level2" value={f.billingCity} onChange={(e) => setF({ ...f, billingCity: e.target.value })} /></label>
            <label className="pt-field">State<input autoComplete="address-level1" maxLength={2} value={f.billingState} onChange={(e) => setF({ ...f, billingState: e.target.value.toUpperCase() })} /></label>
            <label className="pt-field">ZIP<input autoComplete="postal-code" inputMode="numeric" value={f.billingZip} onChange={(e) => setF({ ...f, billingZip: e.target.value })} /></label>
          </div>
          <div className="pt-actions"><button className="pt-btn primary" disabled={busy}>Save</button><button type="button" className="pt-btn" onClick={() => setEditing(false)}>Cancel</button></div>
          {error && <p className="pt-note bad" role="alert">{error}</p>}
          <p className="pt-muted small">Your email address has its own Change link under Your Details. To change your service, call or email us.</p>
        </form>
      ) : (
        <dl className="pt-facts">
          <dt>Email</dt><dd>{cust.email ?? "—"}{!staff && !byText && cust.email && !newEmail && <> <button className="pt-link" onClick={() => { setNewEmail(true); setEmailNote(null); }}>Change</button></>}
            {!staff && byText && <span className="pt-muted small block">To change it, sign in with your email, or call us.</span>}</dd>
          <dt>Cell Phone</dt><dd>{cust.phone ? formatPhone(cust.phone) : "—"}</dd>
          <dt>Other Phone</dt><dd>{cust.altPhone ? formatPhone(cust.altPhone) : "—"}</dd>
          <dt>Billing address</dt><dd>{addr || "Same as your service address"}</dd>
        </dl>
      )}
      {newEmail && cust.email && <EmailChange current={cust.email} onCancel={() => setNewEmail(false)} onChanged={(e) => { setNewEmail(false); setEmailNote(`Your email address is now ${e}. Use it to sign in from now on.`); onSaved(); }} />}
      {emailNote && <p className="pt-note" role="status">{emailNote}</p>}
    </div>
  );
}

/** Offers and news by text: the customer's own choice, beside the words they agree to. */
function TextOffers({ cust, wording, staff, onSaved }: { cust: Me["customers"][number]; wording: string; staff: boolean; onSaved: () => void }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const t = cust.textOffers!;
  const set = async (on: boolean) => {
    setBusy(true); setError(null);
    try { await api(`/portal/customers/${cust.id}/text-offers`, { method: "PUT", body: { on } }); onSaved(); } catch (err) { setError((err as Error).message); } finally { setBusy(false); }
  };
  return (
    <div className="pt-card">
      <h2 className="pt-h2" style={{ marginTop: 0 }}>Text Messages</h2>
      <label className="pt-check">
        <input type="checkbox" checked={t.on} disabled={busy || staff || (!t.on && t.stopped)} onChange={(e) => void set(e.target.checked)} />
        <span>Text me offers and news{t.number ? ` at ${t.number}` : ""}</span>
      </label>
      <p className="pt-muted small">{wording}</p>
      {t.stopped && !t.on && <p className="pt-muted small">This number replied STOP to our texts. Text START to us first, then tick this box.</p>}
      {error && <p className="pt-note bad" role="alert">{error}</p>}
    </div>
  );
}
