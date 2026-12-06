"use client";
import Link from "next/link";
import { use, useEffect, useRef, useState } from "react";
import { ApiError, api } from "@/lib/api";
import { PortalFrame, type PortalCompany } from "@/components/portal";
import { useStripeSetup } from "@/components/payment-methods";

type View = {
  company: PortalCompany; payments: { enabled: boolean; testMode?: boolean }; purpose: "autopay" | "card"; customerName: string; property: string | null;
  onFile: { label: string; type: "card" | "ach"; problem: "expired" | "failed" | null } | null; autopay: { on: boolean; ask: boolean; wording: string }; expiresAt: string;
};
type Finished = View & { saved: boolean; status: string; autopayWhenConfirmed: boolean };
/** `whenConfirmed`: automatic payments use the bank account once it's confirmed. */
type Done = { kind: "saved" | "waiting" | "on"; whenConfirmed: boolean };

/**
 * The page a "set up autopay" or "add a card" link opens, with no sign-in: Stripe's form for a card or bank account,
 * saved to that customer's account. Automatic payments are turned on only by a button that says so, with the words
 * they agree to above it. The page asks on a "set up autopay" link, and on any link when the account is set to
 * autopay with nothing on file yet (saving a card would otherwise start them unasked). It shows the label of what's
 * on file and nothing else about the account.
 */
export default function CardLinkPage({ params }: { params: Promise<{ token: string }> }) {
  const { token } = use(params);
  const [data, setData] = useState<View | null>(null);
  const [error, setError] = useState<{ message: string; expired: boolean } | null>(null);
  const [done, setDone] = useState<Done | null>(null);
  const [busy, setBusy] = useState(false);
  const [turnOnError, setTurnOnError] = useState<string | null>(null);
  /** Which Save was pressed. It rides in the address too, so it survives a trip to the bank's own page and back. */
  const choice = useRef<boolean | null>(null);
  const base = `/public/card-links/${token}`;
  useEffect(() => {
    api<View>(base).then(setData, (e) => setError({ message: (e as Error).message, expired: e instanceof ApiError && e.status === 410 }));
  }, [base]);
  const setup = useStripeSetup({
    start: () => api(`${base}/setup`, { method: "POST" }),
    finish: async (setupIntentId) => {
      const url = new URL(window.location.href);
      const autopay = choice.current ?? url.searchParams.get("autopay") === "1";
      if (url.searchParams.has("autopay")) { url.searchParams.delete("autopay"); window.history.replaceState(window.history.state, "", url.pathname + url.search); }
      const r = await api<Finished>(`${base}/finish`, { body: { setupIntentId, autopay } });
      setData(r);
      setDone({ kind: r.saved ? "saved" : "waiting", whenConfirmed: r.autopayWhenConfirmed });
    },
    onSaved: () => {},
  });
  const save = (autopay: boolean) => {
    choice.current = autopay;
    const url = new URL(window.location.href);
    url.searchParams.set("autopay", autopay ? "1" : "0");
    window.history.replaceState(window.history.state, "", url.pathname + url.search);
    setup.submit();
  };
  const turnOn = async () => {
    setBusy(true); setTurnOnError(null);
    try { setData(await api<View>(`${base}/autopay`, { body: {} })); setDone({ kind: "on", whenConfirmed: false }); }
    catch (e) { setTurnOnError((e as Error).message); } finally { setBusy(false); }
  };

  if (error) return (
    <PortalFrame company={null}>
      <div className="pt-card pt-signin">
        <h1 className="pt-h1">{error.expired ? "This Link Has Expired" : "Link Not Found"}</h1>
        <p className="pt-note bad">{error.message}</p>
        <Link className="pt-btn primary big" href="/portal">Sign in to your account</Link>
      </div>
    </PortalFrame>
  );
  if (!data) return <PortalFrame company={null}><p className="pt-muted">Loading…</p></PortalFrame>;

  const d = data, asks = d.autopay.ask;
  const account = `/portal?c=${d.company.id}`;
  const forWhom = `${d.customerName}'s account with ${d.company.name}${d.property ? ` (${d.property})` : ""}`;
  const formOpen = setup.phase === "form" || setup.phase === "saving";
  const saving = setup.phase === "saving";
  // What's on file can be used as it is: a set up autopay link then offers it before asking for another.
  const usable = !!d.onFile && !d.onFile.problem;

  if (done) return (
    <PortalFrame company={d.company} right={<Link href={account} className="pt-link">My account</Link>}>
      <div className="pt-card pt-signin">
        <h1 className="pt-h1">{done.kind === "waiting" ? "Almost Done" : "Thank You"}</h1>
        {done.kind === "waiting" ? (
          <p className="pt-note" role="status">
            Your bank account has to be confirmed first. Stripe will make a small deposit to it in 1 to 2 business days and email you how to confirm it. Once that&apos;s done, it&apos;s on file.
            {done.whenConfirmed && (d.autopay.on ? " Automatic payments switch to it then; until then they stay on what's on file now." : " Automatic payments start then.")}
          </p>
        ) : (
          <p className="pt-note ok" role="status">
            {done.kind === "on" ? `Automatic payments are on, with ${d.onFile?.label ?? "what's on file"}.` : `${d.onFile?.label ?? "It"} is on file.`}
            {done.kind === "saved" && d.autopay.on && " Your invoices will be paid with it automatically."}
          </p>
        )}
        {done.kind !== "waiting" && d.autopay.on && <p className="pt-muted">We&apos;ll email you a receipt each time. You can turn automatic payments off at any time in your account, or by calling us.</p>}
        {done.kind === "saved" && !d.autopay.on && <p className="pt-muted">Nothing is charged automatically. We&apos;ll use it only when you ask us to, or when you pay an invoice with it.</p>}
        <Link className="pt-btn big" href={account}>Go to my account</Link>
      </div>
    </PortalFrame>
  );

  return (
    <PortalFrame company={d.company} right={<Link href={account} className="pt-link">My account</Link>}>
      <div className="pt-card pt-pay pt-signin" style={{ maxWidth: 520 }}>
        <h1 className="pt-h1">{d.purpose === "autopay" ? "Set Up Automatic Payments" : "Add a Card or Bank Account"}</h1>
        <p style={{ marginTop: 0 }}>For {forWhom}.</p>
        {!d.payments.enabled ? <p className="pt-note warn">Online payments aren&apos;t available right now. Please call us and we&apos;ll set it up with you.</p> : (
          <>
            {d.payments.testMode && <p className="pt-note warn">Test mode: no real card is saved or charged.</p>}
            {d.onFile && (
              <p className={d.onFile.problem ? "pt-note warn" : "pt-note"}>
                On file now: <strong>{d.onFile.label}</strong>
                {d.onFile.problem === "expired" ? ". It has expired, so please add another one." : d.onFile.problem === "failed" ? ". The last charge to it didn't go through, so please add another one (or call us if it's fine now)." : "."}
                {d.autopay.on && !d.onFile.problem && " Automatic payments are on."}
              </p>
            )}
            {!formOpen && asks && usable && (
              <>
                <p style={{ fontSize: 14 }}><strong>Pay automatically.</strong> {d.autopay.wording} We&apos;ll email you a receipt each time.</p>
                <div className="pt-actions" style={{ flexWrap: "wrap" }}>
                  <button className="pt-btn primary big" disabled={busy} onClick={turnOn}>{busy ? "Turning on…" : `Pay automatically with ${d.onFile!.label}`}</button>
                </div>
                {turnOnError && <p className="pt-note bad">{turnOnError}</p>}
              </>
            )}
            {!formOpen ? (
              <div className="pt-actions">
                <button className={`pt-btn${asks && usable ? "" : " primary big"}`} disabled={setup.phase === "loading" || busy} onClick={setup.begin}>
                  {setup.phase === "loading" ? "Opening…" : d.onFile ? "Use a different card or bank account" : "Add a card or bank account"}
                </button>
              </div>
            ) : (
              <>
                <div ref={setup.box} className="pt-stripe" />
                {d.autopay.on
                  ? <p style={{ fontSize: 14 }}><strong>Automatic payments are on.</strong> When you save, they&apos;ll use this one from now on. {d.autopay.wording}</p>
                  : asks && <p style={{ fontSize: 14 }}><strong>Pay automatically.</strong> {d.autopay.wording} We&apos;ll email you a receipt each time.</p>}
                <div className="pt-actions" style={{ flexWrap: "wrap" }}>
                  {!asks
                    ? <button className="pt-btn primary" disabled={saving} onClick={() => save(false)}>{saving ? "Saving…" : "Save"}</button>
                    : (
                      <>
                        <button className="pt-btn primary" disabled={saving} onClick={() => save(true)}>{saving ? "Saving…" : "Save and pay automatically"}</button>
                        <button className="pt-btn" disabled={saving} onClick={() => save(false)}>Save without automatic payments</button>
                      </>
                    )}
                  <button className="pt-btn" disabled={saving} onClick={setup.cancel}>Cancel</button>
                </div>
              </>
            )}
            {setup.error && <p className="pt-note bad">{setup.error}</p>}
            <p className="pt-muted" style={{ fontSize: 13, marginBottom: 0 }}>Your details go straight to Stripe, which handles our payments. We never see the full number.</p>
          </>
        )}
      </div>
    </PortalFrame>
  );
}
