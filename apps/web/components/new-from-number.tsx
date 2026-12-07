"use client";
import { useEffect, useState } from "react";
import { formatPhone } from "@crewdesk/shared";
import { api } from "@/lib/api";
import { useAction, useApi } from "@/lib/hooks";
import { ErrorBox } from "@/components/ui";

/** What filing a number came back with: who it's under now, where the number was put, and a STOP it carried. */
export type Filed = { id: string; name: string; made: "lead" | "active" | null; saved: "phone" | "altPhone" | "contact" | "already" | null; optedOut: string | null; calls: number };
type Assigned = { name: string; saved: Filed["saved"]; optedOut: string | null; calls: number };
type Match = { id: string; name: string; number: number; status: string; why: string; detail: string };

/** One line saying what was done, for the page that asked. */
export function filedNote(f: Filed): string {
  const where = f.saved === "phone" ? " The number is now their phone." : f.saved === "altPhone" ? " The number is now their other phone." : f.saved === "contact" ? " The number was added to their contacts." : "";
  const stop = f.optedOut ? ` This number replied STOP on ${new Date(f.optedOut).toLocaleDateString()}, so they can't be texted until they reply START.` : "";
  const calls = f.calls ? ` ${f.calls} past ${f.calls === 1 ? "call" : "calls"} from the number went with it.` : "";
  return `${f.made === "lead" ? "Lead added" : f.made === "active" ? "Customer added" : "Filed under"}: ${f.name}.${where}${calls}${stop}`;
}

/**
 * A number that texted or called and isn't on anyone's record: make a lead (or a customer) from it in one step.
 * The number is filled in and a name is all it needs. People who may already be this person are listed first, so
 * a second record isn't made for someone who is already there.
 */
export function NewFromNumber({ phone, callerName, onDone, onClose }: { phone: string; callerName?: string | null; onDone: (f: Filed) => void; onClose: () => void }) {
  // Caller ID gives "SMITH JOHN" or "John Smith" at best: it's shown as a hint, not typed in for them.
  const [status, setStatus] = useState<"lead" | "active">("lead");
  const [first, setFirst] = useState("");
  const [last, setLast] = useState("");
  const [email, setEmail] = useState("");
  const [street, setStreet] = useState("");
  const [city, setCity] = useState("");
  const [zip, setZip] = useState("");
  const [offers, setOffers] = useState(true);
  // Made, but filing its conversation failed: trying again only files it (no second record).
  const [made, setMade] = useState<{ id: string; name: string } | null>(null);
  const { busy, error, run } = useAction();
  const query = () => new URLSearchParams({ phone, first: first.trim(), last: last.trim(), email: email.trim(), street: street.trim() }).toString();
  const [q, setQ] = useState(query);
  useEffect(() => { const t = setTimeout(() => setQ(query()), 350); return () => clearTimeout(t); /* eslint-disable-next-line react-hooks/exhaustive-deps */ }, [first, last, email, street]);
  const matches = useApi<{ rows: Match[] }>(`/texting/matches?${q}`);
  useEffect(() => { const key = (e: KeyboardEvent) => { if (e.key === "Escape") onClose(); }; window.addEventListener("keydown", key); return () => window.removeEventListener("keydown", key); }, [onClose]);

  const file = async (c: { id: string; name: string }, o: { saveNumber?: boolean; made: Filed["made"] }) => {
    const r = await api<Assigned>("/texting/assign", { body: { phone, customerId: c.id, saveNumber: !!o.saveNumber } });
    onDone({ id: c.id, name: r.name ?? c.name, made: o.made, saved: o.made ? null : r.saved, optedOut: r.optedOut, calls: r.calls });
  };
  const add = () => run(async () => {
    let c = made;
    if (!c) {
      const body: Record<string, unknown> = { status, firstName: first.trim() || undefined, lastName: last.trim() || undefined, phone, email: email.trim() || undefined };
      if (status === "active" && offers) body.textOffers = true;
      if (street.trim()) body.property = { street: street.trim(), city: city.trim() || undefined, zip: zip.trim() || undefined };
      c = await api<{ id: string; name: string }>("/customers", { body });
      setMade(c);
    }
    await file(c, { made: status });
  });
  const named = !!(first.trim() || last.trim());
  const rows = matches.data?.rows ?? [];
  return (
    <div className="hw-dialog-backdrop" onClick={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div className="hw-dialog txt-dialog" role="dialog" aria-modal="true" aria-label="New lead or customer" data-new-from-number>
        <div className="hw-dialog-head"><span>New lead or customer</span><button type="button" className="hw-dialog-x" aria-label="Close" onClick={onClose}>×</button></div>
        <form className="hw-dialog-body stack" style={{ gap: 12 }} onSubmit={(e) => { e.preventDefault(); if (named && !busy) add(); }}>
          <p style={{ margin: 0 }}>From <strong>{formatPhone(phone)}</strong>{callerName ? <span className="muted"> · Caller ID: {callerName}</span> : null}. The number goes on their record, and this conversation and any past calls from it are filed under them.</p>
          {rows.length > 0 && !made && (
            <div className="notice stack" style={{ gap: 6, margin: 0 }} data-matches>
              <strong>Already in Crewdesk?</strong>
              {rows.map((m) => (
                <div key={m.id} className="row" style={{ gap: 8, alignItems: "baseline", flexWrap: "wrap" }}>
                  <span><a href={`/customers/${m.id}`} target="_blank" rel="noreferrer">{m.name}</a> <span className="muted">#{m.number}{m.status === "lead" ? " · lead" : m.status === "cancelled" ? " · inactive" : ""} · {m.why}{m.detail ? ` (${m.detail})` : ""}</span></span>
                  <button type="button" className="linkbtn" disabled={busy} onClick={() => run(() => file(m, { saveNumber: true, made: null }))}>File under them instead</button>
                </div>
              ))}
            </div>
          )}
          <div className="row" role="radiogroup" aria-label="What they are" style={{ gap: 16 }}>
            <label className="check"><input type="radio" name="nfn-status" checked={status === "lead"} disabled={!!made} onChange={() => setStatus("lead")} /> Lead <span className="muted">(asking, not a customer yet)</span></label>
            <label className="check"><input type="radio" name="nfn-status" checked={status === "active"} disabled={!!made} onChange={() => setStatus("active")} /> Customer</label>
          </div>
          <div className="row" style={{ gap: 8 }}>
            <label className="txt-field" style={{ flex: 1 }}>First name<input autoFocus value={first} maxLength={80} disabled={!!made} onChange={(e) => setFirst(e.target.value)} /></label>
            <label className="txt-field" style={{ flex: 1 }}>Last name<input value={last} maxLength={80} disabled={!!made} onChange={(e) => setLast(e.target.value)} /></label>
          </div>
          <label className="txt-field"><span>Email <span className="muted">(if you have it)</span></span><input type="email" value={email} maxLength={200} disabled={!!made} onChange={(e) => setEmail(e.target.value)} /></label>
          <label className="txt-field"><span>Service address <span className="muted">(if you have it)</span></span><input value={street} maxLength={200} placeholder="Street" aria-label="Street" disabled={!!made} onChange={(e) => setStreet(e.target.value)} /></label>
          {street.trim() && (
            <div className="row" style={{ gap: 8 }}>
              <input style={{ flex: 2 }} value={city} maxLength={100} placeholder="City" aria-label="City" disabled={!!made} onChange={(e) => setCity(e.target.value)} />
              <input style={{ flex: 1 }} value={zip} maxLength={10} placeholder="ZIP" aria-label="ZIP" inputMode="numeric" disabled={!!made} onChange={(e) => setZip(e.target.value)} />
            </div>
          )}
          {status === "active"
            ? <label className="check"><input type="checkbox" checked={offers} disabled={!!made} onChange={(e) => setOffers(e.target.checked)} /> Agreed to offers by text <span className="muted">(kept on their record as ticked by you)</span></label>
            : <p className="muted" style={{ margin: 0, fontSize: 13 }}>&ldquo;Agreed to offers by text&rdquo; stays unticked while they&apos;re a lead. Crewdesk ticks it when the lead becomes a customer.</p>}
          <ErrorBox error={error} />
          <div className="row" style={{ gap: 8, justifyContent: "flex-end" }}>
            <button type="button" className="btn" onClick={onClose}>Cancel</button>
            <button className="btn primary" disabled={busy || !named}>{busy ? "Working…" : made ? "File the conversation" : status === "lead" ? "Add lead" : "Add customer"}</button>
          </div>
        </form>
      </div>
    </div>
  );
}
