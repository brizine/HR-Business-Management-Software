"use client";
import Link from "next/link";
import { useEffect, useState } from "react";
import { INSTANT_MAX_SQFT_DEFAULT, INSTANT_MISSING_WORDS, type InstantMissing, type WebsiteSettings } from "@crewdesk/shared";
import { PageHead, ErrorBox } from "@/components/ui";
import { SettingsTabs } from "@/components/settings-tabs";
import { api } from "@/lib/api";
import { useAction, useApi } from "@/lib/hooks";
import { useAuth } from "@/lib/auth";

type Instant = {
  settings: WebsiteSettings; ready: boolean; missing: InstantMissing[]; outlines: number;
  template: { id: string; name: string; active: boolean } | null;
};
type Template = { id: string; name: string; active: boolean };
type Checked = { found: { label: string } | null; served: boolean };

/**
 * Settings → Website: how the website's "Free estimate" buttons ask for service (the request form, or the instant
 * estimate once it's ready), the estimate template the instant estimate offers, the largest lawn it prices online,
 * and the service area it checks (the Map Code outlines). Requests, hours, towns and lawn tips stay on
 * Marketing → Website.
 */
export default function WebsiteSettingsPage() {
  const { can } = useAuth();
  const office = can("manager", "customers");
  const info = useApi<Instant>(office ? "/website/instant" : null);
  const templates = useApi<Template[]>(office ? "/estimate-templates" : null);
  const act = useAction();
  const [saved, setSaved] = useState<string | null>(null);
  const [maxSqFt, setMaxSqFt] = useState("");
  const s = info.data?.settings;
  useEffect(() => { if (s) setMaxSqFt(String(s.instantMaxSqFt)); }, [s?.instantMaxSqFt]); // eslint-disable-line react-hooks/exhaustive-deps

  const save = (patch: Partial<WebsiteSettings>, note: string) => act.run(async () => {
    setSaved(null);
    await api("/website/settings", { method: "PUT", body: patch });
    setSaved(note);
    info.reload();
  });

  if (!office) {
    return (
      <>
        <PageHead title="Website" />
        <SettingsTabs />
        <p className="muted">Only managers in Customers &amp; billing can change the website&apos;s settings.</p>
      </>
    );
  }
  const d = info.data;
  const missing = d?.missing ?? [];
  const typedMax = Number(maxSqFt.replace(/[^\d]/g, ""));
  const maxChanged = !!s && Number.isFinite(typedMax) && typedMax > 0 && typedMax !== s.instantMaxSqFt;

  return (
    <>
      <PageHead title="Website" sub="How your website's “Free estimate” buttons ask for service, and the instant estimate's settings. Requests, hours, towns and lawn tips are on Marketing → Website." />
      <SettingsTabs items={[{ label: "How visitors ask", target: "ask" }, { label: "Instant estimate", target: "instant" }, { label: "Service area", target: "area" }]} />
      <ErrorBox error={info.error ?? act.error} />
      {saved && <p className="site-saved" role="status" data-site-saved style={{ marginBottom: 12 }}>{saved}</p>}
      {d && s && (
        <>
          <div className="card stack" id="ask">
            <div className="site-switch">
              <div>
                <strong>How visitors ask for service</strong>
                <p className="muted" style={{ margin: "2px 0 0" }}>
                  {s.ask === "instant" && d.ready
                    ? "Instant estimate: visitors shade their lawn on the aerial photo, give their details, then see prices and can accept online."
                    : "Request form: visitors send their details and the office answers. Every “Free estimate” button on the site follows this."}
                </p>
              </div>
              <div className="site-seg" role="group" aria-label="How visitors ask for service" data-ask>
                <button type="button" className={s.ask === "form" ? "on" : ""} aria-pressed={s.ask === "form"} disabled={act.busy}
                  onClick={() => s.ask !== "form" && save({ ask: "form" }, "Saved. The website's buttons open the request form from now.")}>Request form</button>
                <button type="button" className={s.ask === "instant" ? "on" : ""} aria-pressed={s.ask === "instant"} disabled={act.busy || (!d.ready && s.ask !== "instant")}
                  title={d.ready ? undefined : "Not ready yet: see what it still needs below"}
                  onClick={() => s.ask !== "instant" && save({ ask: "instant" }, "Saved. The website's buttons open the instant estimate from now.")}>Instant estimate</button>
              </div>
            </div>
            {!d.ready && (
              <div className="notice" data-instant-missing>
                <strong>The instant estimate still needs:</strong>
                <ul style={{ margin: "6px 0 0", paddingLeft: 20 }}>
                  {missing.map((m) => <li key={m}>{INSTANT_MISSING_WORDS[m]}</li>)}
                </ul>
                <p className="muted" style={{ margin: "6px 0 0" }}>Until then the website uses the request form, whichever is chosen here.</p>
              </div>
            )}
          </div>

          <div className="card stack" id="instant">
            <h2 style={{ fontSize: 16, margin: 0 }}>Instant estimate</h2>
            <label className="field">
              <span>Estimate template</span>
              <select data-instant-template value={s.instantTemplateId ?? ""} disabled={act.busy || !templates.data}
                onChange={(e) => save({ instantTemplateId: e.target.value || null }, e.target.value ? "Saved. The instant estimate offers this template." : "Saved. No template chosen.")}>
                <option value="">Choose a template…</option>
                {(templates.data ?? []).filter((t) => t.active || t.id === s.instantTemplateId).map((t) => <option key={t.id} value={t.id}>{t.name}{t.active ? "" : " (inactive)"}</option>)}
              </select>
              <span className="muted field-hint">Its program (always included) and add-ons are what visitors see, priced for the lawn they shade. Make or change one in <Link href="/estimate-templates">Estimate Templates</Link>.</span>
            </label>
            {d.template && !d.template.active && <p className="notice warn" style={{ margin: 0 }}>That template is inactive. Make it active again, or choose another.</p>}
            <div className="field">
              <span>Largest lawn priced online</span>
              <div className="row" style={{ gap: 8, alignItems: "center", flexWrap: "wrap" }}>
                <input data-instant-max inputMode="numeric" style={{ width: 130 }} value={maxSqFt} onChange={(e) => setMaxSqFt(e.target.value)} aria-label="Largest lawn priced online, in square feet" />
                <span className="muted">sq ft</span>
                <button type="button" className="btn" disabled={act.busy || !maxChanged}
                  onClick={() => save({ instantMaxSqFt: typedMax }, `Saved. Lawns over ${typedMax.toLocaleString()} sq ft go to the request form.`)}>Save</button>
                {s.instantMaxSqFt !== INSTANT_MAX_SQFT_DEFAULT && (
                  <button type="button" className="linkbtn" disabled={act.busy} onClick={() => save({ instantMaxSqFt: INSTANT_MAX_SQFT_DEFAULT }, `Saved. Back to ${INSTANT_MAX_SQFT_DEFAULT.toLocaleString()} sq ft.`)}>
                    Back to {INSTANT_MAX_SQFT_DEFAULT.toLocaleString()}
                  </button>
                )}
              </div>
              <span className="muted field-hint">A visitor who shades more than this is asked to send the request form instead, and the office prices it. Change it any time.</span>
            </div>
          </div>

          <ServiceArea outlines={d.outlines} />
        </>
      )}
    </>
  );
}

/** The service area: the Map Code outlines, with a box to try an address against them. */
function ServiceArea({ outlines }: { outlines: number }) {
  const act = useAction();
  const [address, setAddress] = useState("");
  const [result, setResult] = useState<Checked | null>(null);
  const check = () => act.run(async () => {
    setResult(null);
    setResult(await api<Checked>("/website/instant/check-address", { method: "POST", body: { address } }));
  });
  return (
    <div className="card stack" id="area">
      <h2 style={{ fontSize: 16, margin: 0 }}>Service area</h2>
      <p className="muted" style={{ margin: 0 }}>
        {outlines
          ? <>An address is in the service area when it falls inside {outlines === 1 ? "your Map Code outline" : <>one of your <strong>{outlines}</strong> Map Code outlines</>}. Visitors outside {outlines === 1 ? "it" : "them"} are told you don&apos;t serve their address yet, and get the request form.</>
          : <>There are no Map Code outlines yet. Draw them to set the area the instant estimate serves.</>}
        {" "}<Link href="/map-codes">Map Codes</Link>
      </p>
      <form className="row" style={{ gap: 8, flexWrap: "wrap" }} onSubmit={(e) => { e.preventDefault(); if (address.trim()) check(); }}>
        <input data-area-address value={address} onChange={(e) => setAddress(e.target.value)} placeholder="Try an address: 1601 Main St, Norman" style={{ flex: "1 1 260px" }} aria-label="An address to check" />
        <button className="btn" disabled={act.busy || !address.trim()}>{act.busy ? "Checking…" : "Check"}</button>
      </form>
      {result && (
        <p className={`notice ${result.served ? "" : "warn"}`} role="status" data-area-result style={{ margin: 0 }}>
          {!result.found ? "Couldn't find that address. Check the street, city and ZIP."
            : result.served ? <>In the service area: {result.found.label}</>
            : <>Outside the service area: {result.found.label}</>}
        </p>
      )}
      <ErrorBox error={act.error} />
    </div>
  );
}
