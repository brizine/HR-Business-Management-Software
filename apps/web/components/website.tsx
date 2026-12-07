"use client";
import Link from "next/link";
import { useEffect, useState } from "react";
import {
  WEBSITE_DAYS, WEBSITE_DAY_NAMES, formatPhone, hoursLines, websiteKindWords, websiteServiceLabel, websiteYardLabel,
  type WebsiteArea, type WebsiteDay, type WebsiteHours, type WebsiteRequestStatus, type WebsiteSettings,
} from "@crewdesk/shared";
import { api } from "@/lib/api";
import { useAction, useApi } from "@/lib/hooks";
import { Empty, ErrorBox } from "@/components/ui";

type Person = { id: string; number: number; name: string; status: string } | null;
export type SiteRequest = {
  id: string; kind: string; name: string; phone: string; email: string | null; street: string; city: string | null; zip: string | null;
  services: string[]; yard: string | null; message: string | null; textConsent: boolean; page: string | null; referrer: string | null; campaign: string | null;
  status: WebsiteRequestStatus; spamReason: string | null; answeredAt: string | null; matchedExisting: boolean; detailsAt: string | null; createdAt: string;
  customer: Person; emailMatch: Person;
};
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
  const save = (patch: Partial<WebsiteSettings>) => act.run(async () => { await api("/website/settings", { method: "PUT", body: patch }); onSaved(); });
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
          <button type="button" className={s.accepting === "open" ? "on" : ""} aria-pressed={s.accepting === "open"} disabled={act.busy} onClick={() => save({ accepting: "open" })}>Taking new customers</button>
          <button type="button" className={s.accepting === "waitlist" ? "on" : ""} aria-pressed={s.accepting === "waitlist"} disabled={act.busy} onClick={() => save({ accepting: "waitlist" })}>Waiting list</button>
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
          <input type="checkbox" checked={s.enabled} disabled={act.busy} onChange={(e) => save({ enabled: e.target.checked })} aria-label="Take requests from the website" />
          {s.enabled ? "On" : "Off"}
        </label>
      </div>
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
              <span className={`badge ${r.kind === "waitlist" ? "warn" : "ok"}`}>{websiteKindWords(r.kind).badge}</span>
              <div className="muted">{sentAt(r.createdAt)}{r.status === "new" ? ` · ${waitingFor(r.createdAt)}` : ""}{r.answeredAt ? ` · answered ${sentAt(r.answeredAt)}` : ""}</div>
            </div>
            <div className="row">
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
            {r.message && <div><dt>They wrote</dt><dd style={{ whiteSpace: "pre-wrap" }}>{r.message}</dd></div>}
            {r.kind === "portal"
              ? <div><dt>Came from</dt><dd className="muted">Request a service, in their customer portal</dd></div>
              : <div><dt>Came from</dt><dd className="muted">{[r.page ? `page ${r.page}` : "", r.referrer ?? "", r.campaign ? `ad tags ${r.campaign}` : ""].filter(Boolean).join(" · ") || "Not recorded"}{!r.detailsAt && r.status !== "spam" ? " · stopped after the first step" : ""}</dd></div>}
            {r.spamReason && <div><dt>Held because</dt><dd>{r.spamReason}</dd></div>}
          </dl>
          {r.customer && (
            <div className="site-req-who">
              <Link href={`/customers/${r.customer.id}`}>{r.customer.name} · #{r.customer.number}</Link>{" "}
              <span className="muted">{r.kind === "portal" ? "Signed in to their portal to ask." : r.matchedExisting ? "Already on file with this phone number, so no new customer was made." : "New lead, with a property at this address."}</span>
            </div>
          )}
          {r.emailMatch && (
            <div className="alert warn" style={{ margin: "8px 0 0" }}>
              This email is also on file for <Link href={`/customers/${r.emailMatch.id}`}>{r.emailMatch.name} · #{r.emailMatch.number}</Link>. They may be the same person.
            </div>
          )}
        </div>
      ))}
    </>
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
                    <input type="time" value={h.open} onChange={(e) => setDay(d, { ...h, open: e.target.value })} aria-label={`${WEBSITE_DAY_NAMES[d]} opens`} />
                    <span className="muted">to</span>
                    <input type="time" value={h.close} onChange={(e) => setDay(d, { ...h, close: e.target.value })} aria-label={`${WEBSITE_DAY_NAMES[d]} closes`} />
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
        <span className="muted field-hint">Where the website's “Account Log In” buttons go. Leave it empty and the website keeps the login link it was built with.</span>
      </label>

      <ErrorBox error={act.error} />
      <div className="row">
        <button type="button" className="btn primary" disabled={act.busy} onClick={save}>{act.busy ? "Saving…" : "Save"}</button>
        {saved && <span className="muted">Saved. The website picks it up the next time it is published.</span>}
      </div>
    </div>
  );
}
