"use client";
import Link from "next/link";
import { useState } from "react";
import { NOTIFY_BEFORE, type NotifyBefore } from "@crewdesk/shared";
import { api } from "@/lib/api";
import { Chevron, longDate } from "@/components/portal";

/** The services side of the customer portal: the next service, the Services page, reminders, a new email address, and which card pays for which property. */

export type PortalService = { id: string; propertyId: string; state: "scheduled" | "waiting" | "done"; date: string | null; services: string[]; timing: string | null; round: string | null; /** A finished one: how many photos it has to show. */ photos?: number };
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

const NAV_ICON = {
  home: "M3 11.5 12 4l9 7.5M5.5 9.8V20h4.8v-5.6h3.4V20h4.8V9.8",
  services: "M7 3v3M17 3v3M4 9.5h16M5.5 5h13A1.5 1.5 0 0 1 20 6.5v12a1.5 1.5 0 0 1-1.5 1.5h-13A1.5 1.5 0 0 1 4 18.5v-12A1.5 1.5 0 0 1 5.5 5ZM8.8 14.3l2.2 2.2 4.2-4.3",
  billing: "M4.5 5.5h15A1.5 1.5 0 0 1 21 7v10a1.5 1.5 0 0 1-1.5 1.5h-15A1.5 1.5 0 0 1 3 17V7a1.5 1.5 0 0 1 1.5-1.5ZM3 10h18M6.5 14.5h4",
  account: "M12 12.2a4 4 0 1 0 0-8 4 4 0 0 0 0 8ZM4.5 20.5a7.5 7.5 0 0 1 15 0",
};
const NAV: { key: "home" | "services" | "billing" | "account"; href: string; label: string }[] = [
  { key: "home", href: "/portal", label: "Home" },
  { key: "services", href: "/portal/services", label: "Services" },
  { key: "billing", href: "/portal/billing", label: "Billing" },
  { key: "account", href: "/portal/account", label: "Account" },
];

/**
 * The portal's menu: Home, Services, Billing and Account. Tabs under the top bar on a wide screen; on a phone, a bar
 * along the bottom, where a thumb reaches. `billing` off: a tenant's sign-in, which has nothing about money.
 */
export function PortalNav({ here, billing = true }: { here?: "home" | "services" | "billing" | "account"; billing?: boolean }) {
  return (
    <nav className="pt-nav" aria-label="Your account">
      {NAV.filter((n) => billing || n.key !== "billing").map((n) => (
        <Link key={n.key} href={n.href} aria-current={here === n.key ? "page" : undefined}>
          <svg viewBox="0 0 24 24" aria-hidden="true"><path d={NAV_ICON[n.key]} fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" /></svg>
          <span>{n.label}</span>
        </Link>
      ))}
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
              <li key={s.id}>
                {/* Opens what was done, what was applied and its photos. */}
                <Link href={`/portal/services/${s.id}`} className="pt-row" data-done={s.id}>
                  <span><strong>{serviceText(s)}</strong><span className="pt-muted block">{s.date ? longDate(s.date) : ""}{s.photos ? ` · ${s.photos} photo${s.photos === 1 ? "" : "s"}` : ""}</span></span>
                  <Chevron />
                </Link>
              </li>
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
export function RemindersCard({ cust, staff, onSaved, textWording }: { cust: { id: string; notifyBefore?: NotifyBefore }; staff: boolean; onSaved: () => void; /** What choosing a text agrees to. */ textWording?: string }) {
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
      {textWording && <p className="pt-muted small" data-text-wording>Choosing a text means: &ldquo;{textWording}&rdquo;</p>}
      {saved && !error && <p className="pt-muted small" role="status">Saved.</p>}
      {error && <p className="pt-note bad" role="alert">{error}</p>}
    </div>
  );
}

export type PortalRequestPlace = {
  propertyId: string; customerId: string; address: string; pays?: boolean;
  /** What the office offers here, with its price at this address (blank: not shown, or it depends on a size nobody measured). */
  services?: { id: string; name: string; priceCents?: number | null }[];
  tripCents?: number;
  /** The last finished service here: what "something isn't right" is about. */
  last?: { visitId: string; what: string; doneOn: string; daysAgo: number; guaranteed: boolean } | null;
};
export type PortalRequestInfo = {
  places: PortalRequestPlace[]; customerId: string; services: string[];
  offered?: { id: string; name: string }[]; retreatDays?: number; photos?: number;
  asked: { id: string; at: string; services: string[]; message: string | null; address: string | null; answered: boolean; retreat?: boolean; photos?: number; status?: string }[];
};
const money = (cents: number) => `$${(cents / 100).toFixed(2)}`;
const niceDay = (d: string) => new Date(`${d}T12:00:00Z`).toLocaleDateString("en-US", { weekday: "short", month: "short", day: "numeric", timeZone: "UTC" });

/**
 * "Request a service" on the portal's Services page. Two things can be asked: a service (ticked from what the office
 * offers, with its price here when the office shows prices; a day it should be on or after; a note; photos), or a look
 * at something that isn't right since the last visit. It goes to the office; what they've asked for lately is listed
 * underneath with where it stands.
 */
export function RequestService({ info, staff, today, onSent }: { info: PortalRequestInfo; staff: boolean; today?: string; onSent: () => void }) {
  const [open, setOpen] = useState<null | "service" | "retreat">(null);
  const [propertyId, setPropertyId] = useState(info.places.length === 1 ? info.places[0].propertyId : "");
  const [picked, setPicked] = useState<string[]>([]);
  const [message, setMessage] = useState("");
  const [when, setWhen] = useState<"asap" | "date">("asap");
  const [day, setDay] = useState("");
  const [photos, setPhotos] = useState<File[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [sent, setSent] = useState<string | null>(null);
  const toggle = (k: string) => setPicked(picked.includes(k) ? picked.filter((x) => x !== k) : [...picked, k]);
  const place = info.places.find((p) => p.propertyId === propertyId);
  const maxPhotos = info.photos ?? 0;
  // The office's own services when it offers some here; else the website form's list, ticked by name.
  const useIds = (info.offered?.length ?? 0) > 0;
  const options: { key: string; name: string; priceCents: number | null }[] = useIds
    ? ((place?.services ?? info.offered ?? []) as { id: string; name: string; priceCents?: number | null }[]).map((t) => ({ key: t.id, name: t.name, priceCents: t.priceCents ?? null }))
    : info.services.map((n) => ({ key: n, name: n, priceCents: null }));
  const prices = options.filter((o) => picked.includes(o.key)).map((o) => o.priceCents);
  const total = prices.length && prices.every((x) => x != null) ? prices.reduce<number>((n, x) => n + (x ?? 0), 0) + (place?.tripCents ?? 0) : null;
  const needPlace = info.places.length > 1 && !place;
  const ready = !needPlace && (open === "retreat" ? message.trim().length > 0 && !!place?.last : (picked.length > 0 || message.trim().length > 0) && (when === "asap" || !!day));
  const canRetreat = info.places.some((p) => p.last);
  const start = (mode: "service" | "retreat") => { setOpen(mode); setSent(null); setError(null); setPicked([]); setPhotos([]); };
  const addPhotos = (list: FileList | null) => {
    if (!list) return;
    const next = [...photos, ...Array.from(list)].slice(0, maxPhotos);
    const big = next.find((x) => x.size > 10 * 1024 * 1024);
    if (big) { setError(`${big.name} is over 10 MB. Pick a smaller photo`); return; }
    setError(null); setPhotos(next);
  };
  const send = async () => {
    setBusy(true); setError(null);
    try {
      const r = await api<{ id: string; listed?: boolean }>("/portal/requests", { body: {
        customerId: place?.customerId ?? info.customerId, propertyId: place?.propertyId ?? null, message: message.trim(), retreat: open === "retreat",
        ...(open === "retreat" ? {} : { ...(useIds ? { serviceTypeIds: picked } : { services: picked }), preferredDate: when === "date" && day ? day : null }),
      } });
      // The photos follow the request. One that fails doesn't lose the request: it's said, and they can text it.
      let missed = 0;
      for (const p of photos) {
        const fd = new FormData(); fd.append("file", p);
        try { await api(`/portal/requests/${r.id}/photos`, { method: "POST", body: fd }); } catch { missed++; }
      }
      setSent(`${r.listed ? "Thanks! It's on our list to be scheduled." : "Thanks! We have your request and will be in touch."}${missed ? ` ${missed === 1 ? "One photo" : `${missed} photos`} didn't upload; you can text ${missed === 1 ? "it" : "them"} to us.` : ""}`);
      setOpen(null); setPicked([]); setMessage(""); setPhotos([]); setWhen("asap"); setDay(""); onSent();
    } catch (err) { setError((err as Error).message); } finally { setBusy(false); }
  };
  return (
    <div className="pt-card pt-anchor" data-request-service id="request">
      <h2 className="pt-h2" style={{ marginTop: 0 }}>Request a Service</h2>
      {sent && <p className="pt-note" role="status">{sent}</p>}
      {!open ? (
        <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
          <button type="button" className="pt-btn primary" disabled={staff} title={staff ? "Only the customer can send a request from here" : undefined} onClick={() => start("service")}>Request a service</button>
          {canRetreat && <button type="button" className="pt-btn" disabled={staff} title={staff ? "Only the customer can send a request from here" : undefined} onClick={() => start("retreat")}>Something isn&rsquo;t right since my last visit</button>}
        </div>
      ) : (
        <form onSubmit={(e) => { e.preventDefault(); if (ready && !busy) void send(); }} data-mode={open}>
          {info.places.length > 1 && (
            <label className="pt-field">Which address is it for?
              <select value={propertyId} onChange={(e) => { setPropertyId(e.target.value); setPicked([]); }}>
                <option value="">Pick an address</option>
                {info.places.filter((p) => open !== "retreat" || p.last).map((p) => <option key={p.propertyId} value={p.propertyId}>{p.address}</option>)}
              </select>
            </label>
          )}
          {info.places.length === 1 && <p className="pt-muted" style={{ margin: "0 0 8px" }}>For {info.places[0].address}</p>}
          {open === "retreat" ? (
            <>
              {place?.last && (
                <p className="pt-muted" style={{ margin: "0 0 8px" }} data-last-service>
                  Your last service here: <strong>{place.last.what}</strong>, {niceDay(place.last.doneOn)}
                  {(info.retreatDays ?? 0) > 0 && place.last.guaranteed ? `. That's inside our ${info.retreatDays}-day guarantee, so coming back costs you nothing.` : "."}
                </p>
              )}
              {place && !place.last && <p className="pt-note bad">We don&rsquo;t have a finished service at this address yet.</p>}
              <label className="pt-field">What are you seeing?
                <textarea rows={3} maxLength={1000} value={message} onChange={(e) => setMessage(e.target.value)} placeholder="Weeds coming back by the driveway, ants at the back door…" />
              </label>
            </>
          ) : (
            <>
              {options.length > 0 && (
                <fieldset style={{ border: 0, padding: 0, margin: "0 0 8px" }}>
                  <legend className="pt-muted" style={{ padding: 0, marginBottom: 4 }}>What would you like?</legend>
                  {options.map((o) => (
                    <label key={o.key} className="pt-check" style={{ marginTop: 6 }}>
                      <input type="checkbox" checked={picked.includes(o.key)} onChange={() => toggle(o.key)} /> <span>{o.name}{o.priceCents != null ? <span className="pt-muted"> · {money(o.priceCents)}</span> : null}</span>
                    </label>
                  ))}
                </fieldset>
              )}
              {total != null && (
                <p className="pt-muted small" style={{ margin: "0 0 8px" }} data-request-price>
                  {money(total)} for what you ticked{(place?.tripCents ?? 0) > 0 ? `, with a ${money(place!.tripCents!)} trip charge` : ""}, before any sales tax. We&rsquo;ll confirm it before we come.
                </p>
              )}
              <fieldset style={{ border: 0, padding: 0, margin: "0 0 8px" }} data-when>
                <legend className="pt-muted" style={{ padding: 0, marginBottom: 4 }}>When?</legend>
                <label className="pt-check" style={{ marginTop: 6 }}><input type="radio" name="when" checked={when === "asap"} onChange={() => setWhen("asap")} /> <span>As soon as possible</span></label>
                <label className="pt-check" style={{ marginTop: 6 }}><input type="radio" name="when" checked={when === "date"} onChange={() => setWhen("date")} /> <span>On or after a day I pick</span></label>
                {when === "date" && <input type="date" className="pt-date" aria-label="On or after" value={day} min={today} onChange={(e) => setDay(e.target.value)} />}
              </fieldset>
              <label className="pt-field">Anything else we should know?
                <textarea rows={3} maxLength={1000} value={message} onChange={(e) => setMessage(e.target.value)} placeholder="Something else, or details about what you ticked" />
              </label>
            </>
          )}
          {maxPhotos > 0 && (
            <div style={{ margin: "0 0 10px" }} data-request-photos>
              <label className="pt-field" style={{ marginBottom: 4 }}>Photos, if they help (up to {maxPhotos})
                <input type="file" accept="image/jpeg,image/png,image/webp,image/heic,image/heif,image/gif" multiple disabled={photos.length >= maxPhotos} onChange={(e) => { addPhotos(e.target.files); e.target.value = ""; }} />
              </label>
              {photos.length > 0 && (
                <ul className="pt-muted small" style={{ margin: 0, paddingLeft: 18 }}>
                  {photos.map((p, i) => <li key={`${p.name}-${i}`}>{p.name} <button type="button" className="pt-link" style={{ margin: 0 }} onClick={() => setPhotos(photos.filter((_, k) => k !== i))}>Remove</button></li>)}
                </ul>
              )}
            </div>
          )}
          {error && <p className="pt-note bad" role="alert">{error}</p>}
          <div className="pt-actions">
            <button className="pt-btn primary" disabled={!ready || busy}>{busy ? "Sending…" : "Send request"}</button>
            <button type="button" className="pt-btn" onClick={() => setOpen(null)}>Cancel</button>
          </div>
        </form>
      )}
      {info.asked.length > 0 && (
        <ul className="pt-list" style={{ marginTop: 12 }} data-asked>
          {info.asked.map((r) => (
            <li key={r.id} style={{ padding: "8px 12px" }}>
              <strong>{r.retreat ? `Something isn't right: ${r.message ?? ""}` : [r.services.join(", "), r.message].filter(Boolean).join(": ") || "A request"}</strong>
              <div className="pt-muted small">
                {new Date(r.at).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" })}{r.address ? ` · ${r.address}` : ""}{r.photos ? ` · ${r.photos} photo${r.photos === 1 ? "" : "s"}` : ""} · {r.status ?? (r.answered ? "Answered" : "Received")}
              </div>
            </li>
          ))}
        </ul>
      )}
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
