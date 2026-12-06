"use client";
import Link from "next/link";
import { useState } from "react";
import { NOTIFY_BEFORE, type NotifyBefore } from "@crewdesk/shared";
import { api } from "@/lib/api";
import { longDate } from "@/components/portal";

/** The services side of the customer portal: the next service, the Services page, reminders, a new email address, and which card pays for which property. */

export type PortalService = { id: string; propertyId: string; state: "scheduled" | "waiting" | "done"; date: string | null; services: string[]; timing: string | null; round: string | null };
export type PortalProgram = {
  id: string; name: string; season: string | null; state: "active" | "paused" | "next_season";
  rounds: { name: string; timing: string | null; state: "done" | "scheduled" | "coming" | "missed" | "skipped" | "next_season"; date: string | null }[];
};
export type PortalProperty = { id: string; address: string; role: "bill_to" | "resident"; next: PortalService | null; upcoming: PortalService[]; waiting: PortalService[]; past: PortalService[]; programs: PortalProgram[] };

/** "Tue, Dec 15": the day of a visit, with its weekday. */
export const visitDay = (d: string) => new Date(`${d.slice(0, 10)}T12:00:00`).toLocaleDateString("en-US", { weekday: "short", month: "short", day: "numeric" });
/** What a visit is: its services, and the program round it is when it's one ("Fertilization · Round 2"). */
export const serviceText = (s: Pick<PortalService, "services" | "round">) => [s.services.join(", "), s.round && !s.services.includes(s.round) ? s.round : null].filter(Boolean).join(" · ");
/** When a visit that has no day yet is expected: months only, never a promised day. */
const around = (timing: string | null) => (timing ? `around ${timing}` : "not scheduled yet");

/** Home and Services, under the page's header. */
export function PortalNav({ here }: { here: "home" | "services" }) {
  return (
    <nav className="pt-nav" aria-label="Your account">
      <Link href="/portal" aria-current={here === "home" ? "page" : undefined}>Home</Link>
      <Link href="/portal/services" aria-current={here === "services" ? "page" : undefined}>Services</Link>
    </nav>
  );
}

/** The next service, at the top of the home page. */
export function NextServiceCard({ next }: { next: (PortalService & { address: string }) | null }) {
  return (
    <div className="pt-card pt-next" data-next-service>
      <div>
        <div className="pt-label">Your next service</div>
        {next ? (
          <>
            <div className="pt-next-when">{next.state === "scheduled" && next.date ? visitDay(next.date) : next.timing ? `Around ${next.timing}` : "To be scheduled"}</div>
            <div className="pt-sub">{serviceText(next)}<span className="pt-muted"> · {next.address}</span></div>
            {next.state !== "scheduled" && <div className="pt-sub pt-muted">It doesn&apos;t have a day yet. We&apos;ll let you know when it does.</div>}
          </>
        ) : <div className="pt-sub">Nothing is scheduled right now.</div>}
      </div>
      <Link className="pt-btn" href="/portal/services">All services</Link>
    </div>
  );
}

const STATE_TEXT = (r: PortalProgram["rounds"][number]) =>
  r.state === "done" ? `Done${r.date ? ` ${longDate(r.date)}` : ""}`
    : r.state === "scheduled" ? `Scheduled for ${r.date ? visitDay(r.date) : "soon"}`
    : r.state === "coming" ? (r.timing ? `Coming up, around ${r.timing}` : "Coming up")
    : r.state === "next_season" ? (r.timing ? `Next season, around ${r.timing}` : "Next season")
    : r.state === "skipped" ? "Skipped" : "Not done";
const STATE_PILL: Record<PortalProgram["rounds"][number]["state"], string> = { done: "ok", scheduled: "info", coming: "gray", next_season: "gray", skipped: "gray", missed: "gray" };

/** One property on the Services page: what's coming, its program, and what's been done. */
export function PropertyServices({ p, only }: { p: PortalProperty; /** One property in all: no need to head it with its address. */ only: boolean }) {
  const [all, setAll] = useState(false);
  // A waiting round of a program listed below is said once, in the program's own list, not twice.
  const listed = (s: PortalService) => !!s.round && p.programs.some((g) => g.rounds.some((r) => r.name === s.round));
  const coming = [...p.upcoming, ...p.waiting.filter((s) => !listed(s))];
  const past = all ? p.past : p.past.slice(0, 8);
  return (
    <section className="pt-section" data-property={p.id}>
      {!only && <h2 className="pt-h2 pt-address">{p.address}</h2>}
      <h3 className="pt-h3">Coming up</h3>
      {coming.length ? (
        <ul className="pt-list">
          {coming.map((s) => (
            <li key={s.id} className="pt-row static">
              <span><strong>{serviceText(s)}</strong></span>
              <span className="pt-right">{s.state === "scheduled" && s.date ? <strong>{visitDay(s.date)}</strong> : <span className="pt-muted">{around(s.timing)}</span>}</span>
            </li>
          ))}
        </ul>
      ) : <p className="pt-muted">Nothing is scheduled right now.</p>}
      {p.programs.map((g) => (
        <div key={g.id} className="pt-card" data-program>
          <div className="pt-row static" style={{ padding: 0 }}>
            <h3 className="pt-h3" style={{ margin: 0 }}>{g.name}{g.season ? <span className="pt-muted"> · {g.season}</span> : null}</h3>
            {g.state !== "active" && <span className="pt-pill gray">{g.state === "paused" ? "On hold" : "Next season"}</span>}
          </div>
          <ol className="pt-rounds">
            {g.rounds.map((r, i) => (
              <li key={i}>
                <span>{r.name}</span>
                <span className={`pt-pill ${STATE_PILL[r.state]}`}>{STATE_TEXT(r)}</span>
              </li>
            ))}
          </ol>
          <p className="pt-muted small" style={{ marginBottom: 0 }}>Months are a guide: weather and the season move a round a little either way.</p>
        </div>
      ))}
      <h3 className="pt-h3">Services done</h3>
      {p.past.length ? (
        <>
          <ul className="pt-list">
            {past.map((s) => (
              <li key={s.id} className="pt-row static"><span>{serviceText(s)}</span><span className="pt-right pt-muted">{s.date ? longDate(s.date) : ""}</span></li>
            ))}
          </ul>
          {p.past.length > past.length && <button className="pt-link" onClick={() => setAll(true)}>Show all {p.past.length}</button>}
        </>
      ) : <p className="pt-muted">Nothing yet.</p>}
    </section>
  );
}

const REMINDER_TEXT: Record<NotifyBefore, string> = { none: "Don't send me a notice", text: "Text me", email: "Email me", call: "Call me" };

/** How they'd like to hear a visit is coming. */
export function RemindersCard({ cust, staff, onSaved }: { cust: { id: string; notifyBefore?: NotifyBefore }; staff: boolean; onSaved: () => void }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);
  const set = async (notifyBefore: NotifyBefore) => {
    setBusy(true); setError(null); setSaved(false);
    try { await api(`/portal/customers/${cust.id}/reminders`, { method: "PUT", body: { notifyBefore } }); setSaved(true); onSaved(); } catch (err) { setError((err as Error).message); } finally { setBusy(false); }
  };
  return (
    <div className="pt-card" data-reminders>
      <h2 className="pt-h2" style={{ marginTop: 0 }}>Before a Visit</h2>
      <label className="pt-field">How should we let you know a visit is coming?
        <select value={cust.notifyBefore ?? "none"} disabled={busy || staff} onChange={(e) => void set(e.target.value as NotifyBefore)}>
          {NOTIFY_BEFORE.map((n) => <option key={n} value={n}>{REMINDER_TEXT[n]}</option>)}
        </select>
      </label>
      {saved && !error && <p className="pt-muted small" role="status">Saved.</p>}
      {error && <p className="pt-note bad" role="alert">{error}</p>}
    </div>
  );
}

/**
 * A new email address, in two steps: a code is sent to the new address, and entering it makes the change. It's what
 * they sign in with from then on.
 */
export function EmailChange({ current, onChanged, onCancel }: { current: string; onChanged: (email: string) => void; onCancel: () => void }) {
  const [email, setEmail] = useState("");
  const [code, setCode] = useState("");
  const [step, setStep] = useState<"email" | "code">("email");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const go = async (fn: () => Promise<void>) => { setBusy(true); setError(null); try { await fn(); } catch (e) { setError((e as Error).message); } finally { setBusy(false); } };
  return (
    <div className="pt-card" data-email-change style={{ marginTop: 8 }}>
      {step === "email" ? (
        <form onSubmit={(e) => { e.preventDefault(); go(async () => { await api("/portal/email/start", { body: { email } }); setStep("code"); }); }}>
          <p className="pt-muted" style={{ marginTop: 0 }}>You sign in with <strong>{current}</strong> now. Enter the new address and we&apos;ll email it a code to make sure it&apos;s yours.</p>
          <label className="pt-field">New email address<input type="email" inputMode="email" autoComplete="email" required value={email} onChange={(e) => setEmail(e.target.value)} autoFocus /></label>
          <div className="pt-actions"><button className="pt-btn primary" disabled={busy}>{busy ? "Sending…" : "Email me a code"}</button><button type="button" className="pt-btn" onClick={onCancel}>Cancel</button></div>
        </form>
      ) : (
        <form onSubmit={(e) => { e.preventDefault(); go(async () => { const r = await api<{ email: string }>("/portal/email/confirm", { body: { email, code } }); onChanged(r.email); }); }}>
          <p className="pt-muted" style={{ marginTop: 0 }}>We sent a 6-digit code to <strong>{email}</strong>. It works for 15 minutes. Nothing changes until you enter it.</p>
          <label className="pt-field">Code<input inputMode="numeric" autoComplete="one-time-code" pattern="\d{6}" maxLength={6} required value={code} onChange={(e) => setCode(e.target.value.replace(/\D/g, ""))} autoFocus className="pt-code" /></label>
          <div className="pt-actions"><button className="pt-btn primary" disabled={busy || code.length !== 6}>{busy ? "Checking…" : "Change my email"}</button><button type="button" className="pt-btn" onClick={onCancel}>Cancel</button></div>
          <p className="pt-muted small">From then on you sign in with the new address, and our emails go there. We&apos;ll send a note to the old address saying it was changed.</p>
        </form>
      )}
      {error && <p className="pt-note bad" role="alert">{error}</p>}
    </div>
  );
}

/** Which saved card or bank account pays for which of the properties they pay for. */
export function PropertyCards({ customerId, properties, methods, staff, onSaved }: {
  customerId: string; properties: { id: string; address: string; role?: string; paymentMethodId?: string | null }[]; methods: { id: string; label: string; isDefault: boolean }[]; staff: boolean; onSaved: () => void;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const mine = properties.filter((p) => p.role === "bill_to");
  // Worth asking only when there's a choice to make (or one was made before).
  if (!mine.length || (methods.length < 2 && !mine.some((p) => p.paymentMethodId))) return null;
  const def = methods.find((m) => m.isDefault);
  const set = async (propertyId: string, methodId: string | null) => {
    setBusy(true); setError(null);
    try { await api(`/portal/customers/${customerId}/properties/${propertyId}/payment-method`, { method: "PUT", body: { methodId } }); onSaved(); } catch (err) { setError((err as Error).message); } finally { setBusy(false); }
  };
  return (
    <div className="pt-card" data-property-cards>
      <h2 className="pt-h2" style={{ marginTop: 0 }}>{mine.length === 1 ? "What Pays for Your Property" : "What Pays for Each Property"}</h2>
      <p className="pt-muted" style={{ marginTop: 0 }}>Each property&apos;s invoices are paid with your default card or bank account unless you pick another one here.</p>
      {mine.map((p) => (
        <label key={p.id} className="pt-field">{p.address}
          <select value={p.paymentMethodId ?? ""} disabled={busy || staff} onChange={(e) => void set(p.id, e.target.value || null)}>
            <option value="">My default{def ? ` (${def.label})` : ""}</option>
            {methods.map((m) => <option key={m.id} value={m.id}>{m.label}</option>)}
          </select>
        </label>
      ))}
      {error && <p className="pt-note bad" role="alert">{error}</p>}
    </div>
  );
}
