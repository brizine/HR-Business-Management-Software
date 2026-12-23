"use client";
import Link from "next/link";
import { useState } from "react";
import { OFFER_DISCOUNTS, OFFER_DISCOUNT_LABELS, OFFER_MODES, OFFER_MODE_LABELS, formatMoney, offerDiscountWords, type OfferDiscountKind, type OfferMode } from "@crewdesk/shared";
import { api } from "@/lib/api";
import { useAction, useApi } from "@/lib/hooks";
import { HwToggle } from "@/components/automation-bits";
import { ErrorBox, PageHead } from "@/components/ui";
import { TO_BIN_OFF } from "@/lib/bin";

type Offer = {
  id: string; title: string; blurb: string | null; serviceTypeId: string; service: string; startsOn: string; endsOn: string; enabled: boolean; mode: OfferMode;
  discountKind: OfferDiscountKind; discountValue: number; discountUntil: string | null; tagIds: string[]; mapCodes: string[]; packageIds: string[];
  running: boolean; ended: boolean; starts: boolean; wouldSee: number | null; seen: number; added: number; listed: number; waiting: number; addedCents: number;
};
type Page = {
  today: string; offers: Offer[];
  services: { id: string; name: string; price: string; bySize: boolean }[];
  tags: { id: string; name: string }[]; mapCodes: { code: string; name: string | null }[]; packages: { id: string; name: string }[];
};
type Draft = {
  title: string; blurb: string; serviceTypeId: string; startsOn: string; endsOn: string; mode: OfferMode;
  discountKind: OfferDiscountKind; dollars: string; percent: string; discountUntil: string; tagIds: string[]; mapCodes: string[]; packageIds: string[];
};

const day = (d: string) => new Date(`${d}T12:00:00Z`).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric", timeZone: "UTC" });
const plusDays = (d: string, n: number) => new Date(Date.parse(`${d}T12:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);
const blank = (today: string): Draft => ({ title: "", blurb: "", serviceTypeId: "", startsOn: today, endsOn: plusDays(today, 42), mode: "approval", discountKind: "none", dollars: "", percent: "", discountUntil: "", tagIds: [], mapCodes: [], packageIds: [] });
const draftOf = (o: Offer): Draft => ({
  title: o.title, blurb: o.blurb ?? "", serviceTypeId: o.serviceTypeId, startsOn: o.startsOn, endsOn: o.endsOn, mode: o.mode, discountKind: o.discountKind,
  dollars: o.discountKind === "amount" ? (o.discountValue / 100).toFixed(2) : "", percent: o.discountKind === "percent" ? String(o.discountValue) : "", discountUntil: o.discountUntil ?? "",
  tagIds: o.tagIds, mapCodes: o.mapCodes, packageIds: o.packageIds,
});
/** Where an offer stands today, in a few words. */
const standing = (o: Offer) => (o.ended ? `Ended ${day(o.endsOn)}` : !o.enabled ? "Off" : o.starts ? `Starts ${day(o.startsOn)}` : "Showing now");

/**
 * Marketing → Portal Offers: a service put in front of customers on their portal's Home, for a few weeks, at the
 * price for their own lawn. Each offer says whether "Add it" goes straight onto the waiting list or waits for the
 * office's approval, and whether it carries a discount. An offer is off until it's switched on here.
 */
export default function PortalOffers() {
  const page = useApi<Page>("/website/portal-offers");
  const act = useAction();
  const [editing, setEditing] = useState<{ id: string | null; draft: Draft } | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const d = page.data;
  const turn = (o: Offer, on: boolean) => act.run(async () => { await api(`/website/portal-offers/${o.id}/enabled`, { body: { on } }); setNote(null); page.reload(); });
  const remove = (o: Offer) => {
    if (!confirm(`Remove "${o.title}"?${o.added ? ` What customers added from it stays on the requests list and the waiting list.` : ""} ${TO_BIN_OFF}`)) return;
    void act.run(async () => { await api(`/website/portal-offers/${o.id}`, { method: "DELETE" }); setEditing(null); page.reload(); });
  };
  return (
    <div className="offer-page">
      <PageHead title="Portal Offers" sub="A service you put in front of customers on their portal's Home, at the price for their own lawn. Nothing is emailed or texted by an offer.">
        {d && !editing && <button type="button" className="btn primary" onClick={() => { setNote(null); setEditing({ id: null, draft: blank(d.today) }); }}>New offer</button>}
      </PageHead>
      <ErrorBox error={page.error ?? act.error} />
      {note && <p className="notice" role="status">{note}</p>}
      {d && editing && (
        <OfferForm key={editing.id ?? "new"} page={d} id={editing.id} start={editing.draft} onCancel={() => setEditing(null)}
          onSaved={(isNew) => { setEditing(null); setNote(isNew ? "Saved, and switched off. Turn it on in the list when you're ready for customers to see it." : "Saved."); page.reload(); }} />
      )}
      {d && (
        <div className="card stack" data-offers-list>
          <strong>Your offers</strong>
          {!d.offers.length ? (
            <p className="muted" style={{ margin: 0 }}>None yet. An offer shows a card on the Home page of every customer who pays for a property that doesn&apos;t already have that service on the books this year, with the price for their own lawn and an <strong>Add it</strong> button.</p>
          ) : (
            <div style={{ overflowX: "auto" }}>
              <table className="hw-table">
                <thead><tr><th>Offer</th><th>Shows</th><th>When they add it</th><th>Discount</th><th>Would see it today</th><th>Seen</th><th>Added</th><th>On</th><th></th></tr></thead>
                <tbody>
                  {d.offers.map((o) => (
                    <tr key={o.id} data-offer-row={o.id}>
                      <td><strong>{o.title}</strong><div className="muted">{o.service}</div></td>
                      <td>{day(o.startsOn)} to {day(o.endsOn)}<div className="muted">{standing(o)}</div></td>
                      <td>{o.mode === "waitlist" ? "Straight onto the waiting list" : "Waits for our approval"}</td>
                      <td>{o.discountKind === "none" ? <span className="muted">None</span> : <>{offerDiscountWords(o)}{o.discountUntil ? <div className="muted">through {day(o.discountUntil)}</div> : null}</>}</td>
                      <td>{o.wouldSee == null ? <span className="muted">—</span> : `${o.wouldSee} ${o.wouldSee === 1 ? "property" : "properties"}`}</td>
                      <td>{o.seen}</td>
                      <td>
                        {o.added}{o.added > 0 && <div className="muted">{formatMoney(o.addedCents)}</div>}
                        {o.waiting > 0 && <div><Link href="/marketing">{o.waiting} waiting for you</Link></div>}
                      </td>
                      <td><HwToggle on={o.enabled} disabled={act.busy || o.ended} label={`${o.title}: show to customers`} title={o.ended ? "Its last day has passed. Change its days to run it again." : undefined} onChange={(on) => turn(o, on)} /></td>
                      <td className="row" style={{ gap: 6 }}>
                        <button type="button" className="btn" onClick={() => { setNote(null); setEditing({ id: o.id, draft: draftOf(o) }); }}>Edit</button>
                        <button type="button" className="btn danger" disabled={act.busy} onClick={() => remove(o)}>Remove</button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          <p className="muted" style={{ margin: 0, fontSize: 13 }}>
            <strong>Would see it today</strong> counts properties paid for by a customer (not a lead, not a tenant) that fit the offer and don&apos;t already have the service waiting, scheduled or done this year. <strong>Seen</strong> counts the ones whose customer opened their portal while it showed. What customers add lands under <Link href="/marketing">Marketing → Website</Link> with the badge &ldquo;Added an offer&rdquo;.
          </p>
        </div>
      )}
    </div>
  );
}

function OfferForm({ page, id, start, onSaved, onCancel }: { page: Page; id: string | null; start: Draft; onSaved: (isNew: boolean) => void; onCancel: () => void }) {
  const [f, setF] = useState<Draft>(start);
  const { busy, error, run } = useAction();
  const set = (patch: Partial<Draft>) => setF({ ...f, ...patch });
  const svc = page.services.find((s) => s.id === f.serviceTypeId);
  const toggle = (key: "tagIds" | "mapCodes" | "packageIds", v: string) => set({ [key]: f[key].includes(v) ? f[key].filter((x) => x !== v) : [...f[key], v] });
  const narrowed = f.tagIds.length + f.mapCodes.length + f.packageIds.length > 0;
  const save = () => run(async () => {
    const body = {
      title: f.title, blurb: f.blurb || null, serviceTypeId: f.serviceTypeId, startsOn: f.startsOn, endsOn: f.endsOn, mode: f.mode, discountKind: f.discountKind,
      discountValue: f.discountKind === "amount" ? Math.round(Number(f.dollars) * 100) || 0 : f.discountKind === "percent" ? Math.round(Number(f.percent)) || 0 : 0,
      discountUntil: f.discountKind !== "none" && f.discountUntil ? f.discountUntil : null, tagIds: f.tagIds, mapCodes: f.mapCodes, packageIds: f.packageIds,
    };
    if (id) await api(`/website/portal-offers/${id}`, { method: "PUT", body }); else await api("/website/portal-offers", { body });
    onSaved(!id);
  });
  return (
    <form className="card stack offer-form" data-offer-form onSubmit={(e) => { e.preventDefault(); void save(); }}>
      <strong>{id ? "Edit the offer" : "New offer"}</strong>
      <div className="formgrid">
        <label>Headline<input value={f.title} maxLength={80} required placeholder="Fall aeration" onChange={(e) => set({ title: e.target.value })} /></label>
        <label>Service
          <select value={f.serviceTypeId} required onChange={(e) => set({ serviceTypeId: e.target.value })}>
            <option value="">Pick the service</option>
            {page.services.map((s) => <option key={s.id} value={s.id}>{s.name} · {s.price}</option>)}
          </select>
        </label>
      </div>
      <label>A sentence under the headline <span className="muted">(optional)</span><textarea rows={2} maxLength={300} value={f.blurb} placeholder="Loosens the soil so water and seed get down to the roots before winter." onChange={(e) => set({ blurb: e.target.value })} /></label>
      {svc?.bySize && <p className="muted" style={{ margin: 0, fontSize: 13 }}>{svc.name} is priced by lawn size. A lawn that isn&apos;t measured shows <strong>Ask for a price</strong> instead of a price, and that request always waits for you.</p>}
      <div className="formgrid">
        <label>First day it shows<input type="date" required value={f.startsOn} onChange={(e) => set({ startsOn: e.target.value })} /></label>
        <label>Last day it shows<input type="date" required value={f.endsOn} min={f.startsOn} onChange={(e) => set({ endsOn: e.target.value })} /></label>
      </div>
      <fieldset className="stack" style={{ border: 0, padding: 0, margin: 0, gap: 6 }} data-offer-mode>
        <legend style={{ padding: 0, fontWeight: 600 }}>When a customer taps Add it</legend>
        {OFFER_MODES.map((m) => (
          <label key={m} className="check"><input type="radio" name="offer-mode" checked={f.mode === m} onChange={() => set({ mode: m })} /> <span><strong>{OFFER_MODE_LABELS[m]}.</strong>{" "}
            {m === "waitlist" ? "A work order is made at the price they were shown and goes on the waiting list at once. You're told." : "It lands under Marketing → Website. Nothing is scheduled until you click Approve there."}</span></label>
        ))}
      </fieldset>
      <fieldset className="stack" style={{ border: 0, padding: 0, margin: 0, gap: 6 }} data-offer-discount>
        <legend style={{ padding: 0, fontWeight: 600 }}>Discount</legend>
        <div className="row" style={{ gap: 8, flexWrap: "wrap", alignItems: "flex-end" }}>
          <label style={{ minWidth: 160 }}>Kind
            <select value={f.discountKind} onChange={(e) => set({ discountKind: e.target.value as OfferDiscountKind })}>
              {OFFER_DISCOUNTS.map((k) => <option key={k} value={k}>{OFFER_DISCOUNT_LABELS[k]}</option>)}
            </select>
          </label>
          {f.discountKind === "amount" && <label style={{ width: 140 }}>Dollars off<input inputMode="decimal" value={f.dollars} placeholder="10.00" onChange={(e) => set({ dollars: e.target.value })} /></label>}
          {f.discountKind === "percent" && <label style={{ width: 140 }}>Percent off<input inputMode="numeric" value={f.percent} placeholder="10" onChange={(e) => set({ percent: e.target.value })} /></label>}
          {f.discountKind !== "none" && <label>Only when added by <span className="muted">(optional)</span><input type="date" value={f.discountUntil} min={f.startsOn} max={f.endsOn} onChange={(e) => set({ discountUntil: e.target.value })} /></label>}
        </div>
        <p className="muted" style={{ margin: 0, fontSize: 13 }}>{f.discountKind === "none"
          ? "Customers see the service's regular price for their lawn."
          : `It comes off the service's price for their lawn (not off a trip charge). They see the regular price crossed out beside the new one${f.discountUntil ? `, and after ${day(f.discountUntil)} the offer carries on at the regular price` : ""}. Someone who added it keeps the price they were shown.`}</p>
      </fieldset>
      <details open={narrowed} data-offer-who>
        <summary style={{ cursor: "pointer", fontWeight: 600 }}>Who sees it <span className="muted" style={{ fontWeight: 400 }}>({narrowed ? "narrowed" : "every customer who pays for a property without this service"})</span></summary>
        <div className="stack" style={{ gap: 10, marginTop: 8 }}>
          <p className="muted" style={{ margin: 0, fontSize: 13 }}>Leave everything unticked to show it to everyone it fits. Tick to narrow: a property has to match one tick in each group you use.</p>
          <Group title="Properties tagged" none="You have no tags yet." items={page.tags.map((t) => ({ key: t.id, label: t.name }))} picked={f.tagIds} onToggle={(v) => toggle("tagIds", v)} />
          <Group title="In these Map Codes" none="You have no Map Codes yet." items={page.mapCodes.map((m) => ({ key: m.code, label: m.name ? `${m.code} · ${m.name}` : m.code }))} picked={f.mapCodes} onToggle={(v) => toggle("mapCodes", v)} />
          <Group title="On these packages" none="You have no packages yet." items={page.packages.map((p) => ({ key: p.id, label: p.name }))} picked={f.packageIds} onToggle={(v) => toggle("packageIds", v)} />
        </div>
      </details>
      <ErrorBox error={error} />
      <div className="row" style={{ gap: 8 }}>
        <button className="btn primary" disabled={busy}>{busy ? "Saving…" : id ? "Save" : "Save (switched off)"}</button>
        <button type="button" className="btn" onClick={onCancel}>Cancel</button>
      </div>
    </form>
  );
}

function Group({ title, none, items, picked, onToggle }: { title: string; none: string; items: { key: string; label: string }[]; picked: string[]; onToggle: (key: string) => void }) {
  return (
    <div>
      <div style={{ fontWeight: 600, marginBottom: 4 }}>{title}</div>
      {items.length ? (
        <div className="row" style={{ gap: "4px 14px", flexWrap: "wrap" }}>
          {items.map((i) => <label key={i.key} className="check" style={{ margin: 0 }}><input type="checkbox" checked={picked.includes(i.key)} onChange={() => onToggle(i.key)} /> {i.label}</label>)}
        </div>
      ) : <span className="muted">{none}</span>}
    </div>
  );
}
