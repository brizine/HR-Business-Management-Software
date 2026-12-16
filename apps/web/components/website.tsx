"use client";
import Link from "next/link";
import { useEffect, useState } from "react";
import {
  WEBSITE_DAYS, WEBSITE_DAY_NAMES, estimateNumber, formatMoney, formatPhone, hoursLines, websiteKindWords, websiteServiceLabel, websiteYardLabel,
  type WebsiteArea, type WebsiteDay, type WebsiteHours, type WebsiteRequestStatus, type WebsiteSettings,
} from "@crewdesk/shared";
import { API_URL, api } from "@/lib/api";
import { useAction, useApi } from "@/lib/hooks";
import { Empty, ErrorBox } from "@/components/ui";
import { TimeField } from "@/components/time-field";

type Person = { id: string; number: number; name: string; status: string } | null;
export type SiteRequest = {
  id: string; kind: string; name: string; phone: string; email: string | null; street: string; city: string | null; zip: string | null;
  services: string[]; yard: string | null; message: string | null; textConsent: boolean; page: string | null; referrer: string | null; campaign: string | null;
  status: WebsiteRequestStatus; spamReason: string | null; answeredAt: string | null; matchedExisting: boolean; detailsAt: string | null; createdAt: string; propertyId?: string | null;
  customer: Person; emailMatch: Person;
  /** An instant estimate: the estimate it made, and a customer who already has the phone they typed. */
  estimate?: { id: string; number: number; status: string; totalCents: number; verifiedAt: string | null; shadedSqFt: number | null; verifiedSqFt: number | null; difference: string | null } | null; phoneMatch?: Person;
  /** From the portal. */
  preferredDate?: string | null; priceCents?: number | null; photos?: { id: string; name: string }[]; canList?: boolean;
  /** Added from an offer on the portal's Home (title blank once the offer is removed). approval: it waits for the office. */
  offer?: { id: string | null; title: string | null; approval: boolean } | null; offerDiscountCents?: number | null;
  workOrder?: { id: string; number: number; label: string; status: string; date: string | null } | null;
  retreat?: { visitId: string | null; label: string | null; what: string; doneOn: string | null; daysAgo: number | null; guaranteed: boolean; days: number } | null;
};
const dayWords = (d: string) => new Date(`${d}T12:00:00Z`).toLocaleDateString("en-US", { weekday: "short", month: "short", day: "numeric", timeZone: "UTC" });
export type SiteHome = {
  settings: WebsiteSettings;
  facts: { company: { name: string; phone: string | null; email: string | null; addressLine1: string | null; addressLine2: string | null; city: string | null; state: string | null; zip: string | null; licenseNo: string | null }; reviewUrl: string | null; textNumber: string | null };
  counts: Record<WebsiteRequestStatus, number>;
  typicalAnswerMinutes: number | null;
  wantsASpotTagId: string | null;
};

/** "3 h 20 min", "2 days". */
export function waitWords(minutes: number) {
  if (minutes < 60) return `${minutes} min`;
  if (minutes < 60 * 48) return `${Math.floor(minutes / 60)} h${minutes % 60 ? ` ${minutes % 60} min` : ""}`;
  return `${Math.round(minutes / 1440)} days`;
}
const sentAt = (iso: string) => new Date(iso).toLocaleString(undefined, { weekday: "short", month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });
function waitingFor(iso: string) {
  const min = Math.max(0, Math.round((Date.now() - new Date(iso).getTime()) / 60000));
  return min < 1 ? "just now" : `${waitWords(min)} ago`;
}

/** The switch the site's buttons follow, and whether its forms are taken at all. */
export function SiteSwitches({ home, onSaved }: { home: SiteHome; onSaved: () => void }) {
  const act = useAction();
  const s = home.settings;
  // What the last flip did, said back: the buttons alone don't show that the website followed.
  const [saved, setSaved] = useState<string | null>(null);
  const save = (patch: Partial<WebsiteSettings>, note: string) => act.run(async () => {
    setSaved(null);
    await api("/website/settings", { method: "PUT", body: patch });
    setSaved(note);
    onSaved();
  });
  return (
    <div className="card stack">
      <div className="site-switch">
        <div>
          <strong>New customers</strong>
          <p className="muted" style={{ margin: "2px 0 0" }}>
            {s.accepting === "open"
              ? "The website's estimate forms say “Get My Free Estimate!”."
              : "The website's estimate forms say “Join the Waiting List”, and each of those requests tags its customer “Wants a spot”."}
          </p>
        </div>
        <div className="site-seg" role="group" aria-label="New customers">
          <button type="button" className={s.accepting === "open" ? "on" : ""} aria-pressed={s.accepting === "open"} disabled={act.busy} onClick={() => s.accepting !== "open" && save({ accepting: "open" }, "Saved. The website's estimate forms say “Get My Free Estimate!” from now.")}>Taking new customers</button>
          <button type="button" className={s.accepting === "waitlist" ? "on" : ""} aria-pressed={s.accepting === "waitlist"} disabled={act.busy} onClick={() => s.accepting !== "waitlist" && save({ accepting: "waitlist" }, "Saved. The website's estimate forms say “Join the Waiting List” from now.")}>Waiting list</button>
        </div>
      </div>
      <div className="site-switch">
        <div>
          <strong>Requests from the website</strong>
          <p className="muted" style={{ margin: "2px 0 0" }}>
            {s.enabled ? "On. The website's forms save here, and the site shows the facts below." : "Off. The website's forms ask visitors to call, and nothing is saved here."}
          </p>
        </div>
        <label className="check switch">
          <input type="checkbox" checked={s.enabled} disabled={act.busy} onChange={(e) => save({ enabled: e.target.checked }, e.target.checked ? "Saved. The website's forms save here from now." : "Saved. The website's forms ask visitors to call from now.")} aria-label="Take requests from the website" />
          {s.enabled ? "On" : "Off"}
        </label>
      </div>
      {saved && <p className="site-saved" role="status" data-site-saved>{saved} <a href="/site-preview/" target="_blank" rel="noreferrer">See it on the preview</a></p>}
      <ErrorBox error={act.error} />
    </div>
  );
}

const TABS: [WebsiteRequestStatus, string][] = [["new", "To answer"], ["answered", "Answered"], ["spam", "Held"]];

/** What the site sent in: answer each, mark it answered, and look over anything held back as a program's work. */
export function SiteRequests({ home, onChanged }: { home: SiteHome; onChanged: () => void }) {
  const [tab, setTab] = useState<WebsiteRequestStatus>("new");
  const list = useApi<SiteRequest[]>(`/website/requests?status=${tab}`);
  const act = useAction();
  const run = (fn: () => Promise<unknown>) => act.run(async () => { await fn(); await list.reload(); onChanged(); });
  const rows = list.data ?? [];
  return (
    <>
      <div className="row" style={{ justifyContent: "space-between", alignItems: "flex-end", marginBottom: 12 }}>
        <div className="tabs" role="tablist" aria-label="Website requests" style={{ flex: 1 }}>
          {TABS.map(([k, label]) => (
            <button key={k} type="button" role="tab" aria-selected={tab === k} onClick={() => setTab(k)}>
              {label}{home.counts[k] > 0 ? ` (${home.counts[k]})` : ""}
            </button>
          ))}
        </div>
        {home.typicalAnswerMinutes != null && <span className="muted" title="The middle wait of the requests answered in the last 90 days">Usual wait for an answer: <strong>{waitWords(home.typicalAnswerMinutes)}</strong></span>}
      </div>
      <ErrorBox error={list.error ?? act.error} />
      {tab === "spam" && rows.length > 0 && <p className="muted" style={{ marginTop: 0 }}>Held because they look like a program's work. No customer was made and nobody was told. Let a real one through, or delete it.</p>}
      {!rows.length && !list.loading && (
        <Empty>{tab === "new" ? (home.settings.enabled ? "No requests waiting for an answer." : "Requests from the website are switched off.") : tab === "answered" ? "Nothing marked answered yet." : "Nothing is being held."}</Empty>
      )}
      {rows.map((r) => (
        <div key={r.id} className="card site-req">
          <div className="site-req-head">
            <div>
              <strong>{r.name}</strong>{" "}
              <span className={`badge ${r.kind === "waitlist" || r.retreat ? "warn" : "ok"}`}>{r.offer ? "Added an offer" : r.retreat ? "Says something isn't right" : websiteKindWords(r.kind).badge}</span>
              <div className="muted">{sentAt(r.createdAt)}{r.status === "new" ? ` · ${waitingFor(r.createdAt)}` : ""}{r.answeredAt ? ` · answered ${sentAt(r.answeredAt)}` : ""}</div>
            </div>
            <div className="row">
              {r.customer && r.status !== "spam" && !["portal", "instant", "account"].includes(r.kind) && (
                <Link className="btn" data-request-estimate-new title={r.yard === "front" ? "A new estimate for this customer and address, front yard only (what they asked for)" : "A new estimate for this customer and address"}
                  href={`/estimates/new?customerId=${r.customer.id}${r.propertyId ? `&propertyId=${r.propertyId}` : ""}${r.yard === "front" ? "&yard=front" : ""}&requested=${encodeURIComponent(r.createdAt)}`}>
                  {r.yard === "front" ? "Make an estimate (front yard only)" : "Make an estimate"}
                </Link>
              )}
              {r.canList && <button type="button" className="btn" disabled={act.busy} title={r.offer ? "Makes the work order at the price they were shown, on the waiting list" : r.retreat ? "Makes a no-charge work order with the services of that visit, on the waiting list" : "Makes a work order with what they ticked, at its price for this property, on the waiting list"} onClick={() => run(() => api(`/website/requests/${r.id}/work-order`, { method: "POST" }))}>{r.offer ? "Approve: add to the waiting list" : "Add to the waiting list"}</button>}
              {r.status === "new" && <button type="button" className="btn primary" disabled={act.busy} onClick={() => run(() => api(`/website/requests/${r.id}/answered`, { method: "POST", body: { answered: true } }))}>Mark answered</button>}
              {r.status === "answered" && <button type="button" className="btn" disabled={act.busy} onClick={() => run(() => api(`/website/requests/${r.id}/answered`, { method: "POST", body: { answered: false } }))}>Not answered yet</button>}
              {r.status === "spam" && <>
                <button type="button" className="btn" disabled={act.busy} onClick={() => run(() => api(`/website/requests/${r.id}/not-spam`, { method: "POST" }))}>It's a real request</button>
                <button type="button" className="btn danger" disabled={act.busy} onClick={() => run(() => api(`/website/requests/${r.id}`, { method: "DELETE" }))}>Delete</button>
              </>}
            </div>
          </div>
          <dl className="site-req-facts">
            <div><dt>Phone</dt><dd>{r.phone ? <a href={`tel:${r.phone.replace(/\D/g, "")}`}>{formatPhone(r.phone)}</a> : <span className="muted">None on file</span>}{r.kind !== "portal" && <span className="muted"> · {r.textConsent ? "OK to text" : "did not agree to texts"}</span>}</dd></div>
            {r.street && <div><dt>Address</dt><dd>{[r.street, r.city, r.zip].filter(Boolean).join(", ")}</dd></div>}
            {r.email && <div><dt>Email</dt><dd><a href={`mailto:${r.email}`}>{r.email}</a></dd></div>}
            {(r.services.length > 0 || r.yard) && <div><dt>Asked about</dt><dd>{[r.services.map(websiteServiceLabel).join(", "), websiteYardLabel(r.yard)].filter(Boolean).join(" · ")}</dd></div>}
            {r.retreat && <div><dt>About</dt><dd>{r.retreat.visitId ? <Link href={`/visits/${r.retreat.visitId}`}>{r.retreat.what}</Link> : r.retreat.what}{r.retreat.doneOn ? `, done ${dayWords(r.retreat.doneOn)}` : ""}{r.retreat.daysAgo != null ? ` (${r.retreat.daysAgo === 0 ? "the same day" : `${r.retreat.daysAgo} day${r.retreat.daysAgo === 1 ? "" : "s"} before they wrote`}${r.retreat.days > 0 ? `, ${r.retreat.guaranteed ? "inside" : "outside"} the ${r.retreat.days}-day guarantee` : ""})` : ""}</dd></div>}
            {r.message && <div><dt>They wrote</dt><dd style={{ whiteSpace: "pre-wrap" }}>{r.message}</dd></div>}
            {r.offer && <div data-request-offer><dt>Offer</dt><dd>{r.offer.title ?? "An offer that's since been removed"}{r.offerDiscountCents ? ` · $${(r.offerDiscountCents / 100).toFixed(2)} off` : ""}{r.priceCents == null ? " · no price was shown (the lawn isn't measured), so they're asking for one" : ""}</dd></div>}
            {r.kind === "portal" && !r.retreat && !r.offer && <div><dt>When</dt><dd>{r.preferredDate ? `On or after ${dayWords(r.preferredDate)}` : "As soon as possible"}</dd></div>}
            {r.priceCents != null && <div><dt>Price they saw</dt><dd>${(r.priceCents / 100).toFixed(2)}</dd></div>}
            {(r.photos?.length ?? 0) > 0 && r.customer && (
              <div><dt>Photos</dt><dd className="row" style={{ gap: 8, flexWrap: "wrap" }} data-request-photos>
                {r.photos!.map((p) => (
                  <a key={p.id} href={`${API_URL}/customers/${r.customer!.id}/files/${p.id}`} target="_blank" rel="noopener noreferrer" title={p.name}>
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img src={`${API_URL}/customers/${r.customer!.id}/files/${p.id}`} alt={p.name} style={{ width: 84, height: 84, objectFit: "cover", borderRadius: 6, border: "1px solid var(--border)" }} />
                  </a>
                ))}
              </dd></div>
            )}
            {r.workOrder && <div><dt>Work order</dt><dd data-request-work-order><Link href={`/visits/${r.workOrder.id}`}>{r.workOrder.label}</Link> <span className="muted">· {r.workOrder.status === "completed" ? "done" : r.workOrder.status === "cancelled" ? "cancelled" : r.workOrder.date ? `scheduled for ${dayWords(r.workOrder.date)}` : "on the waiting list"}</span></dd></div>}
            {r.estimate && <div><dt>Estimate</dt><dd data-request-estimate><Link href={`/estimates/${r.estimate.id}`}>{estimateNumber(r.estimate.number)}</Link> <span className="muted">· {formatMoney(r.estimate.totalCents)} · {r.estimate.status === "accepted" ? "accepted" : r.estimate.status === "declined" ? "declined" : "waiting for their answer"}{r.estimate.verifiedAt ? ` · measurement verified${r.estimate.difference ? ` (${r.estimate.difference} from their shading)` : ""}` : " · measurement not verified yet"}</span>
              {!r.estimate.verifiedAt && <> · <Link href={`/estimates/${r.estimate.id}#check`} data-request-check>Check the measurement</Link></>}</dd></div>}
            {r.kind === "portal"
              ? <div><dt>Came from</dt><dd className="muted">Request a service, in their customer portal</dd></div>
              : <div><dt>Came from</dt><dd className="muted">{[r.page ? `page ${r.page}` : "", r.referrer ?? "", r.campaign ? `ad tags ${r.campaign}` : ""].filter(Boolean).join(" · ") || "Not recorded"}{!r.detailsAt && r.status !== "spam" ? " · stopped after the first step" : ""}</dd></div>}
            {r.spamReason && <div><dt>Held because</dt><dd>{r.spamReason}</dd></div>}
          </dl>
          {r.customer && (
            <div className="site-req-who">
              <Link href={`/customers/${r.customer.id}`}>{r.customer.name} · #{r.customer.number}</Link>{" "}
              <span className="muted">{r.kind === "portal" ? "Signed in to their portal to ask." : r.kind === "instant" && r.matchedExisting ? "Moved onto this existing customer; the new lead it made was deleted." : r.matchedExisting ? "Already on file with this phone number, so no new customer was made." : "New lead, with a property at this address."}</span>
            </div>
          )}
          {r.phoneMatch && (
            <div className="alert warn" style={{ margin: "8px 0 0" }} data-request-phone-match>
              This phone is already on file for <Link href={`/customers/${r.phoneMatch.id}`}>{r.phoneMatch.name} · #{r.phoneMatch.number}</Link>. They may be the same person. An instant estimate always starts a new lead, because its page shows the customer&apos;s details and must never show someone else&apos;s.
              {r.kind === "instant" && r.customer && <MoveTo r={r} to={r.phoneMatch} busy={act.busy} run={run} />}
            </div>
          )}
          {r.emailMatch && (
            <div className="alert warn" style={{ margin: "8px 0 0" }}>
              This email is also on file for <Link href={`/customers/${r.emailMatch.id}`}>{r.emailMatch.name} · #{r.emailMatch.number}</Link>. They may be the same person.
              {r.kind === "instant" && r.customer && r.emailMatch.id !== r.phoneMatch?.id && <MoveTo r={r} to={r.emailMatch} busy={act.busy} run={run} />}
            </div>
          )}
        </div>
      ))}
    </>
  );
}

/**
 * An instant estimate's new lead is the existing customer after all: the property and estimate move onto them and the
 * lead is deleted. The server refuses when the lead has anything else (an invoice, a payment, a work order…).
 */
function MoveTo({ r, to, busy, run }: { r: SiteRequest; to: NonNullable<Person>; busy: boolean; run: (fn: () => Promise<unknown>) => void }) {
  return (
    <div style={{ marginTop: 6 }}>
      <button type="button" className="btn sm" disabled={busy} data-request-move
        title="The property, the estimate, its notes and the text agreement go to that customer, and the new lead is deleted"
        onClick={() => confirm(`Move the property and estimate from the new lead ${r.customer!.name} (#${r.customer!.number}) onto ${to.name} (#${to.number})? The new lead is then deleted.`)
          && run(() => api(`/website/requests/${r.id}/move`, { body: { customerId: to.id } }))}>
        Move it to {to.name}
      </button>
    </div>
  );
}

const blankHours = (h: WebsiteHours) => Object.fromEntries(WEBSITE_DAYS.map((d) => [d, h[d] ? { ...h[d]! } : null])) as WebsiteHours;
type AreaRow = { name: string; city: string; zips: string };

/** The facts the site shows. Name, phone, address and license number are the company's own; hours, towns and the login link are kept here. */
export function SiteFacts({ home, onSaved }: { home: SiteHome; onSaved: () => void }) {
  const act = useAction();
  const [hours, setHours] = useState<WebsiteHours>(() => blankHours(home.settings.hours));
  const [areas, setAreas] = useState<AreaRow[]>([]);
  const [loginUrl, setLoginUrl] = useState("");
  const [saved, setSaved] = useState(false);
  // Fresh from the server whenever it's loaded again (a switch above was flipped).
  useEffect(() => {
    setHours(blankHours(home.settings.hours));
    setAreas(home.settings.areas.map((a: WebsiteArea) => ({ name: a.name, city: a.city ?? "", zips: a.zips.join(", ") })));
    setLoginUrl(home.settings.loginUrl ?? "");
  }, [home.settings]);
  const c = home.facts.company;
  const address = [c.addressLine1, c.addressLine2, [c.city, c.state].filter(Boolean).join(", "), c.zip].filter(Boolean).join(", ");
  const setDay = (d: WebsiteDay, v: { open: string; close: string } | null) => { setSaved(false); setHours({ ...hours, [d]: v }); };
  const setArea = (i: number, patch: Partial<AreaRow>) => { setSaved(false); setAreas(areas.map((a, j) => (j === i ? { ...a, ...patch } : a))); };
  const save = () => act.run(async () => {
    await api("/website/settings", { method: "PUT", body: {
      hours, loginUrl,
      areas: areas.filter((a) => a.name.trim()).map((a) => ({ name: a.name, city: a.city, zips: a.zips.split(/[\s,;]+/).filter(Boolean) })),
    } });
    setSaved(true);
    onSaved();
  });
  const line = hoursLines(hours);
  return (
    <div className="card stack">
      <div>
        <strong>What the website shows</strong>
        <p className="muted" style={{ margin: "2px 0 0" }}>In its footer, on its contact page and in the business details it gives Google.</p>
      </div>
      <dl className="site-req-facts">
        <div><dt>Name</dt><dd>{c.name}</dd></div>
        <div><dt>Phone</dt><dd>{c.phone ? formatPhone(c.phone) : <span className="muted">Not set</span>}</dd></div>
        <div><dt>Email</dt><dd>{c.email ?? <span className="muted">Not set</span>}</dd></div>
        <div><dt>Address</dt><dd>{address || <span className="muted">Not set</span>}</dd></div>
        <div><dt>License number</dt><dd>{c.licenseNo ?? <span className="muted">Not set</span>}</dd></div>
        <div><dt>Text button</dt><dd>{home.facts.textNumber ? `Opens a text to ${formatPhone(home.facts.textNumber)}` : <span className="muted">Hidden until texting is connected</span>}</dd></div>
        <div><dt>Google reviews link</dt><dd>{home.facts.reviewUrl ?? <span className="muted">Not set</span>}</dd></div>
      </dl>
      <p className="muted" style={{ margin: 0 }}>
        Change these under <Link href="/settings/company-info">Settings → Company info</Link>, the license number under <Link href="/chemical-tracking/applicators">Chemical Tracking → Applicators</Link>, and the reviews link under <Link href="/templates">Templates</Link>.
      </p>

      <div>
        <strong>Office hours</strong>
        <div className="site-hours">
          {WEBSITE_DAYS.map((d) => {
            const h = hours[d];
            return (
              <div key={d} className="site-hours-row">
                <label className="check"><input type="checkbox" checked={!!h} onChange={(e) => setDay(d, e.target.checked ? { open: "08:00", close: "17:00" } : null)} /> {WEBSITE_DAY_NAMES[d]}</label>
                {h ? (
                  <>
                    <TimeField value={h.open} onChange={(v) => setDay(d, { ...h, open: v })} aria-label={`${WEBSITE_DAY_NAMES[d]} opens`} />
                    <span className="muted">to</span>
                    <TimeField value={h.close} onChange={(v) => setDay(d, { ...h, close: v })} aria-label={`${WEBSITE_DAY_NAMES[d]} closes`} />
                  </>
                ) : <span className="muted">Closed</span>}
              </div>
            );
          })}
        </div>
        <div className="muted">The site will say: {line.length ? line.join("; ") : "nothing about hours"}</div>
      </div>

      <div>
        <strong>Towns served</strong>
        <p className="muted" style={{ margin: "2px 0 8px" }}>ZIP codes are optional. With them, a request's ZIP fills in the town. “Town for the mail” is only for a name the post office doesn't use, such as South Oklahoma City (Oklahoma City).</p>
        {areas.map((a, i) => (
          <div key={i} className="site-area-row">
            <label>Name<input value={a.name} onChange={(e) => setArea(i, { name: e.target.value })} placeholder="Norman" /></label>
            <label>Town for the mail<input value={a.city} onChange={(e) => setArea(i, { city: e.target.value })} placeholder="Same as the name" /></label>
            <label>ZIP codes<input value={a.zips} onChange={(e) => setArea(i, { zips: e.target.value })} placeholder="73069, 73071" inputMode="numeric" /></label>
            <button type="button" className="btn danger" onClick={() => { setSaved(false); setAreas(areas.filter((_, j) => j !== i)); }} aria-label={`Remove ${a.name || "this town"}`}>Remove</button>
          </div>
        ))}
        <button type="button" className="btn" onClick={() => { setSaved(false); setAreas([...areas, { name: "", city: "", zips: "" }]); }}>Add a town</button>
      </div>

      <label>
        Customer login link
        <input type="url" value={loginUrl} onChange={(e) => { setSaved(false); setLoginUrl(e.target.value); }} placeholder="https://" />
        <span className="muted field-hint">Where the website's “Account Log In” buttons go. Leave it empty and they go to your Crewdesk customer portal.</span>
      </label>

      <ErrorBox error={act.error} />
      <div className="row">
        <button type="button" className="btn primary" disabled={act.busy} onClick={save}>{act.busy ? "Saving…" : "Save"}</button>
        {saved && <span className="muted">Saved. The website picks it up the next time it is published.</span>}
      </div>
    </div>
  );
}

type PortalChoices = {
  options: { showPrices: boolean; retreatDays: number; straightToWaitlist: boolean };
  services: { id: string; name: string; offered: boolean; price: string; bySize: boolean }[];
};

/**
 * Requests from the customer portal: which services customers can ask for there, whether they see a price, how long
 * the guarantee runs for "something isn't right", and whether a plain request goes straight onto the waiting list.
 */
export function PortalRequestChoices() {
  const data = useApi<PortalChoices>("/website/portal-requests");
  const act = useAction();
  const [o, setO] = useState<PortalChoices["options"] | null>(null);
  const [ids, setIds] = useState<string[]>([]);
  const [saved, setSaved] = useState(false);
  useEffect(() => { if (data.data) { setO(data.data.options); setIds(data.data.services.filter((s) => s.offered).map((s) => s.id)); } }, [data.data]);
  if (!data.data || !o) return <ErrorBox error={data.error} />;
  const change = (next: Partial<PortalChoices["options"]>) => { setSaved(false); setO({ ...o, ...next }); };
  const toggle = (id: string) => { setSaved(false); setIds(ids.includes(id) ? ids.filter((x) => x !== id) : [...ids, id]); };
  const save = () => act.run(async () => { await api("/website/portal-requests", { method: "PUT", body: { ...o, serviceTypeIds: ids } }); setSaved(true); data.reload(); });
  return (
    <div className="card" data-portal-requests>
      <h2 style={{ marginTop: 0 }}>Requests from the Customer Portal</h2>
      <p className="muted" style={{ marginTop: 0 }}>
        Signed-in customers have <strong>Request a Service</strong> on their Services tab. What they send lands in the list above with the badge &ldquo;Asked in the portal&rdquo;.
      </p>
      <ErrorBox error={act.error} />
      <fieldset style={{ border: 0, padding: 0, margin: "0 0 12px" }}>
        <legend style={{ padding: 0, fontWeight: 600 }}>Services customers can ask for</legend>
        <p className="muted" style={{ margin: "2px 0 6px", fontSize: 13 }}>
          {ids.length ? "They tick from these. A request for them can be put on the waiting list in one click." : "None ticked: they tick from the website form's list of services, and every request is a note for you to answer."}
        </p>
        {data.data.services.length === 0 && <p className="muted">No services yet. Add them under Settings → Services.</p>}
        <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(260px, 1fr))", gap: "4px 16px" }}>
          {data.data.services.map((s) => (
            <label key={s.id} className="check"><input type="checkbox" checked={ids.includes(s.id)} onChange={() => toggle(s.id)} /> {s.name} <span className="muted">· {s.bySize ? "by lawn size" : s.price}</span></label>
          ))}
        </div>
      </fieldset>
      <div className="stack" style={{ gap: 10 }}>
        <div>
          <label className="check"><input type="checkbox" checked={o.showPrices} onChange={(e) => change({ showPrices: e.target.checked })} /> <strong>Show prices</strong></label>
          <p className="muted" style={{ margin: "2px 0 0", fontSize: 13 }}>
            {o.showPrices
              ? "On: beside each service, the customer who pays sees its price for their property (and your trip charge, if their Map Code has one). A service priced by lawn size shows a price only where the lawn has been measured. Residents who don't pay never see prices."
              : "Off: no prices in the portal. They ask, and you tell them the price."}
          </p>
        </div>
        <div>
          <div style={{ display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap" }}>
            <strong>Guarantee:</strong>
            <span>a problem reported within</span>
            <input type="number" min={0} max={365} value={o.retreatDays} onChange={(e) => change({ retreatDays: Math.max(0, Math.min(365, Math.round(Number(e.target.value) || 0))) })} style={{ width: 80 }} aria-label="Guarantee days" />
            <span>days of the last service</span>
          </div>
          <p className="muted" style={{ margin: "2px 0 0", fontSize: 13 }}>
            Customers with a finished service have a second button, &ldquo;Something isn&rsquo;t right since my last visit&rdquo;. {o.retreatDays > 0
              ? `Inside ${o.retreatDays} days they're told coming back costs nothing, and the request says "inside the guarantee". Later ones still come to you, marked "outside".`
              : "With 0, nothing is said about a guarantee."}
          </p>
        </div>
        <div>
          <label className="check"><input type="checkbox" checked={o.straightToWaitlist} onChange={(e) => change({ straightToWaitlist: e.target.checked })} /> <strong>Put plain requests straight on the waiting list</strong></label>
          <p className="muted" style={{ margin: "2px 0 0", fontSize: 13 }}>
            {o.straightToWaitlist
              ? "On: a request becomes a work order on the waiting list by itself when there's nothing for you to decide: an active customer who pays asks for services ticked above that all have a price for their property; or a problem is reported inside the guarantee (a no-charge work order). You're still told, and it still shows in the list above. Anything else waits for you: a note only, a resident asking for something with a price, a lead, a lawn that isn't measured."
              : "Off: every request waits in the list above. \"Add to the waiting list\" on a request makes the work order when you've read it."}
          </p>
        </div>
      </div>
      <div className="row" style={{ marginTop: 12, gap: 10, alignItems: "center" }}>
        <button type="button" className="btn primary" disabled={act.busy} onClick={save}>Save portal request choices</button>
        {saved && <span className="muted" role="status">Saved.</span>}
      </div>
    </div>
  );
}
