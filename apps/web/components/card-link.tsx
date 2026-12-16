"use client";
import { useAgreementAsk, type TextAgreement } from "@/components/text-agreement";
import { useEffect, useState } from "react";
import { CARD_LINK_DAYS, formatPhone, formatPhoneTyping, pickWays, type CardLinkPurpose } from "@crewdesk/shared";
import { api } from "@/lib/api";
import { useAction, useApi } from "@/lib/hooks";
import { ErrorBox } from "@/components/ui";

type Options = {
  stripe: boolean; emailReady: boolean; texting: boolean; email: string | null; mobile: string | null; textOptOut: boolean; autopay: boolean;
  properties: { id: string; address: string; email: string | null }[];
  /** Their preferred contact (or, with none chosen, how their invoices go). */
  prefers: { text: boolean; email: boolean; call: boolean; chosen: boolean; label: string };
};
type Sent = { url: string; expiresAt: string; emailed: string | null; texted: string | null; textError: string | null };

/**
 * "Set up autopay" on a customer's page: makes the customer's own link (no sign-in) to add a card or bank account
 * and agree to automatic payments themselves, and emails it, texts it, or shows it to copy. Nothing changes on
 * their account until they open it and save.
 */
export function CardLinkModal({ customerId, customerName, start = "autopay", onClose, onSent }: {
  customerId: string; customerName: string; onClose: () => void; onSent: (message: string) => void;
  /** What it starts on: "card" where the point is a new card (one that's running out), not automatic payments. */
  start?: CardLinkPurpose;
}) {
  const opts = useApi<Options>(`/customers/${customerId}/card-link`);
  const action = useAction();
  const agreement = useAgreementAsk();
  const [purpose, setPurpose] = useState<CardLinkPurpose>(start);
  const [propertyId, setPropertyId] = useState("");
  const [email, setEmail] = useState<boolean | null>(null);
  const [text, setText] = useState<boolean | null>(null);
  const [to, setTo] = useState("");
  const [phone, setPhone] = useState("");
  const [message, setMessage] = useState("");
  const [link, setLink] = useState<Sent | null>(null);
  const [copied, setCopied] = useState(false);
  useEffect(() => {
    const esc = (e: KeyboardEvent) => { if (e.key === "Escape") onClose(); };
    window.addEventListener("keydown", esc);
    return () => window.removeEventListener("keydown", esc);
  }, [onClose]);
  const o = opts.data;
  const prop = o?.properties.find((p) => p.id === propertyId);
  const billEmail = prop?.email ?? o?.email ?? null;
  const canText = !!o?.texting && !o.textOptOut;
  const whyNoText = !o ? null : !o.texting ? "texting isn't connected (Settings → Integrations)" : o.textOptOut ? "they replied STOP to texts" : null;
  // Ticked to start: their preferred contact (a text, an email or both); when that way can't be used, the other
  // one. Someone who prefers a phone call starts with neither ticked.
  const callOnly = !!o && o.prefers.call && !o.prefers.text && !o.prefers.email;
  const first = o && !callOnly ? pickWays(o.prefers, { text: canText && !!o.mobile, email: o.emailReady && !!billEmail }) : { text: false, email: false };
  const textOn = text ?? first.text;
  const emailOn = email ?? first.email;
  const body = (via: ("email" | "text")[]) => ({ purpose, propertyId: propertyId || null, via, emailTo: via.includes("email") ? to.trim() || null : null, textTo: via.includes("text") ? phone.trim() || null : null, message: message.trim() || null });
  const what = purpose === "card" ? "add a card" : "set up autopay";
  const send = () => action.run(async () => {
    const via = [emailOn && "email", textOn && "text"].filter(Boolean) as ("email" | "text")[];
    // A text to someone whose Agreed to texts is off: asked first, and their yes is recorded before it goes.
    if (via.includes("text")) {
      const typed = phone.trim();
      const chk = await api<{ agreement: TextAgreement }>(`/texting/customers/${customerId}/agreement${typed ? `?phone=${encodeURIComponent(typed)}` : ""}`);
      const c = await agreement.ask(chk.agreement ?? (typed ? { agreed: false, name: formatPhone(typed) } : null), { canRecord: !!chk.agreement });
      if (!c) return;
      if (c === "agreed") await api(`/texting/customers/${customerId}/agree`, { body: { phone: typed || null } });
    }
    const r = await api<Sent>(`/customers/${customerId}/card-link`, { body: body(via) });
    const went = [r.emailed && `emailed to ${r.emailed}`, r.texted && `texted to ${formatPhone(r.texted)}`].filter(Boolean).join(" and ");
    const msg = `Link to ${what} ${went || "made"}${r.textError ? `. The text didn't go: ${r.textError}` : ""}.`;
    if (r.textError && !went) { setLink(r); throw new Error(`The text didn't go: ${r.textError}. The link is below to copy.`); }
    onSent(msg);
  });
  const copy = () => action.run(async () => {
    const r = link ?? (await api<Sent>(`/customers/${customerId}/card-link`, { body: body([]) }));
    setLink(r);
    try { await navigator.clipboard.writeText(r.url); setCopied(true); setTimeout(() => setCopied(false), 2500); } catch { /* The address is shown to copy by hand. */ }
  });
  return (
    <div className="cal-modal-backdrop" onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      {agreement.dialog}
      <div className="cal-modal card stack pay-modal" role="dialog" aria-label="Set up autopay">
        <div className="row" style={{ justifyContent: "space-between" }}>
          <h2 style={{ margin: 0 }}>{start === "card" ? "Send a Link to Add a Card" : "Set Up Autopay"} for {customerName}</h2>
          <button type="button" className="btn" onClick={onClose} aria-label="Close">✕</button>
        </div>
        <ErrorBox error={opts.error ?? action.error} />
        {!o ? !opts.error && <p className="muted">Loading…</p> : !o.stripe ? (
          <p className="notice warn" role="status" style={{ margin: 0 }}>Online payments aren&apos;t set up yet (Settings → Integrations → Stripe), so there&apos;s nowhere for a link to take them.</p>
        ) : (
          <>
            <p className="muted" style={{ margin: 0 }}>
              Sends {customerName} their own link. They open it on their phone or computer, add a card or bank account, and agree to automatic payments themselves: no sign-in, and you never handle the card.
              It works for {CARD_LINK_DAYS} days. Nothing changes on their account until they save.{o.autopay && " Autopay is already on for them: a card they add becomes the one it charges."}
            </p>
            <fieldset className="pay-props" style={{ margin: 0 }}>
              <legend>What the link is for</legend>
              <label className="check"><input type="radio" name="cl-purpose" checked={purpose === "autopay"} onChange={() => { setPurpose("autopay"); setLink(null); }} /> Set up autopay: add a card or bank account and agree to pay automatically (they can still save without it)</label>
              <label className="check"><input type="radio" name="cl-purpose" checked={purpose === "card"} onChange={() => { setPurpose("card"); setLink(null); }} /> Only add a card or bank account: no question about automatic payments (unless they&apos;re set to Autopay with nothing on file, where saving one would start them)</label>
            </fieldset>
            {o.properties.length > 0 && (
              <label>Whose card it is
                <select value={propertyId} onChange={(e) => { setPropertyId(e.target.value); setLink(null); }}>
                  <option value="">The customer&apos;s: their default for everything</option>
                  {o.properties.map((p) => <option key={p.id} value={p.id}>{p.address}: this property&apos;s own card</option>)}
                </select>
              </label>
            )}
            <span className="muted" style={{ fontSize: 13 }}>
              Their preferred contact: <b>{o.prefers.label}</b>.{callOnly ? " Nothing is ticked: tick a box to send it anyway, or copy the link and call them." : " The boxes start on it."}
            </span>
            <label className="check">
              <input type="checkbox" checked={textOn} disabled={!canText} onChange={(e) => setText(e.target.checked)} /> Text it to {o.mobile ? formatPhone(o.mobile) : <em>no mobile number on file</em>}
              {whyNoText && <span className="muted"> (not now: {whyNoText})</span>}
            </label>
            {textOn && <label>Text a different number instead (optional)<input type="tel" value={phone} onChange={(e) => setPhone(formatPhoneTyping(e.target.value))} placeholder={o.mobile ? formatPhone(o.mobile) : "Mobile number"} /></label>}
            <label className="check">
              <input type="checkbox" checked={emailOn} disabled={!o.emailReady} onChange={(e) => setEmail(e.target.checked)} /> Email it to {billEmail ?? <em>no email on file</em>}
              {!o.emailReady && <span className="muted"> (not now: email isn&apos;t set up on this server yet)</span>}
            </label>
            {emailOn && (
              <div className="formgrid">
                <label>Send to a different address instead (optional)<input type="email" value={to} onChange={(e) => setTo(e.target.value)} placeholder={billEmail ?? "name@example.com"} /></label>
                <label>Note to add (optional)<textarea rows={2} maxLength={2000} value={message} onChange={(e) => setMessage(e.target.value)} /></label>
              </div>
            )}
            <span className="muted" style={{ fontSize: 13 }}>
              The wording is the &quot;{purpose === "card" ? "Add a card on file" : "Set up autopay"} (Crewdesk)&quot; templates in Resources → Templates.
            </span>
            {link && (
              <label>The link{copied && <span className="ok-text"> · copied</span>}
                <input readOnly value={link.url} onFocus={(e) => e.currentTarget.select()} />
              </label>
            )}
            <div className="row" style={{ gap: 8, justifyContent: "flex-end", flexWrap: "wrap" }}>
              <button type="button" className="btn" disabled={action.busy} onClick={copy}>{copied ? "Copied" : "Copy the link"}</button>
              <button type="button" className="btn primary" disabled={action.busy || (!emailOn && !textOn) || (emailOn && !billEmail && !to.trim())} onClick={send}>{action.busy ? "Sending…" : "Send"}</button>
            </div>
          </>
        )}
      </div>
    </div>
  );
}
