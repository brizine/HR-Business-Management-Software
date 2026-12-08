"use client";
import { useState } from "react";
import { formatMoney, portalRequestStateWords, type PortalOfferCard } from "@crewdesk/shared";
import { ApiError, api } from "@/lib/api";

const day = (d: string) => new Date(`${d}T12:00:00Z`).toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "UTC" });

/** Where an offer they added stands, in a sentence. */
const standing = (o: PortalOfferCard) =>
  o.state === "received" ? (o.totalCents == null ? "We'll get back to you with a price." : "We'll confirm it with you before it's scheduled.")
    : o.state === "answered" ? "We've been in touch about it."
    : o.state === "open" ? "" : `${portalRequestStateWords(o.state, o.day)}.`;

/**
 * The offers the office is running, on the portal's Home: one card for each offer at each property they pay for,
 * with the price for that lawn. "Add it" asks once more before anything is added.
 */
export function OfferCards({ offers, staff, onAdded }: { offers: PortalOfferCard[]; staff: boolean; onAdded: () => void }) {
  if (!offers.length) return null;
  return (
    <section className="pt-section" data-offers>
      <h2 className="pt-h2">For Your Lawn</h2>
      {offers.map((o) => <OfferCard key={`${o.id}:${o.propertyId}`} o={o} staff={staff} onAdded={onAdded} />)}
    </section>
  );
}

function OfferCard({ o, staff, onAdded }: { o: PortalOfferCard; staff: boolean; onAdded: () => void }) {
  const [asking, setAsking] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [thanks, setThanks] = useState<string | null>(null);
  const priced = o.totalCents != null;
  const add = async () => {
    setBusy(true); setError(null);
    try {
      const r = await api<{ listed: boolean }>(`/portal/offers/${o.id}/accept`, { body: { propertyId: o.propertyId, totalCents: o.totalCents } });
      setThanks(r.listed ? "Added. It's on our list to be scheduled, and we'll tell you the day." : priced ? "Thanks! We'll confirm it with you before it's scheduled." : "Thanks! We'll get back to you with a price.");
      setAsking(false); onAdded();
    } catch (e) {
      setError((e as Error).message); setAsking(false);
      // The price moved, or it was added from another device: show what's true now.
      if (e instanceof ApiError && (e.status === 409 || e.status === 404)) onAdded();
    } finally { setBusy(false); }
  };
  const notes = [
    o.discountCents > 0 ? `${o.discountWords}${o.discountUntil ? ` when you add it by ${day(o.discountUntil)}` : ""}` : null,
    o.tripCents > 0 ? `includes a ${formatMoney(o.tripCents)} trip charge` : null,
    o.taxed ? "plus sales tax" : null,
  ].filter(Boolean).join(" · ");
  return (
    <div className="pt-card pt-offer" data-offer={o.id} data-offer-property={o.propertyId} data-offer-state={o.state}>
      <div className="pt-offer-head">
        <h3 className="pt-offer-title">{o.title}</h3>
        {o.state === "open" && o.discountWords && <span className="pt-pill ok">{o.discountWords}</span>}
      </div>
      {o.blurb && <p className="pt-muted" style={{ margin: "2px 0 8px" }}>{o.blurb}</p>}
      <p style={{ margin: "0 0 4px" }}><strong>{o.service}</strong> <span className="pt-muted">at {o.address}</span></p>
      {o.state !== "open" ? (
        <p className="pt-note ok" role="status" style={{ marginTop: 8 }}>{thanks ?? `You added this. ${standing(o)}`}</p>
      ) : (
        <>
          {priced ? (
            <>
              <p className="pt-offer-price"><strong>{formatMoney(o.totalCents!)}</strong>{o.discountCents > 0 && <span className="pt-muted"> <s>{formatMoney(o.regularCents! + o.tripCents)}</s></span>}</p>
              {notes && <p className="pt-muted small" style={{ margin: "0 0 8px" }}>{notes.charAt(0).toUpperCase() + notes.slice(1)}.</p>}
            </>
          ) : <p className="pt-muted" style={{ margin: "6px 0 8px" }}>We need to measure this lawn before we can price it. Ask, and we&apos;ll get back to you with a price.</p>}
          {!asking ? (
            <button type="button" className="pt-btn primary" disabled={staff} title={staff ? "Only the customer can add an offer" : undefined} onClick={() => { setError(null); setAsking(true); }}>{priced ? "Add it" : "Ask for a price"}</button>
          ) : (
            <div className="pt-offer-confirm" role="group" aria-label={`Add ${o.title}`}>
              <p style={{ margin: "0 0 8px" }}>{priced
                ? <>Add <strong>{o.service}</strong> at {o.address} for <strong>{formatMoney(o.totalCents!)}</strong>{o.taxed ? " plus sales tax" : ""}? {o.mode === "waitlist" ? "We'll put it on our schedule and tell you the day." : "We'll confirm it with you before it's scheduled."}</>
                : <>Ask us for a price for <strong>{o.service}</strong> at {o.address}? Nothing is scheduled until you&apos;ve said yes to the price.</>}</p>
              <div className="pt-actions" style={{ margin: 0 }}>
                <button type="button" className="pt-btn primary" disabled={busy} onClick={add}>{busy ? "Adding…" : priced ? "Yes, add it" : "Yes, ask"}</button>
                <button type="button" className="pt-btn" disabled={busy} onClick={() => setAsking(false)}>Not now</button>
              </div>
            </div>
          )}
          <p className="pt-muted small" style={{ margin: "8px 0 0" }}>Offered until {day(o.endsOn)}.</p>
        </>
      )}
      {error && <p className="pt-note bad" role="alert" style={{ marginTop: 8 }}>{error}</p>}
    </div>
  );
}
