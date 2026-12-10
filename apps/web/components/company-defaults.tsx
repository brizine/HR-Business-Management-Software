"use client";
import { useCallback, useEffect, useState, type ReactNode } from "react";
import Link from "next/link";
import {
  COMPANY_DEFAULTS, DEFAULT_REACH_LABELS, DEFAULT_SECTIONS, DEFAULT_SEND_SCHEDULE, DEPOSIT_FOR, DEPOSIT_FOR_LABELS, LOCATION_POLICIES, LOCATION_POLICY_LABELS,
  NEW_CUSTOMER_DELIVERY, NEW_CUSTOMER_DELIVERY_LABELS, TEXT_DAYS, TEXT_DAY_LABELS, defaultMatches, describeDepositRule, textOffersWording,
  type CompanyDefaultValues, type DefaultKey, type DefaultSection, type DefaultSetting,
} from "@crewdesk/shared";
import { api } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { useAction, useApi } from "@/lib/hooks";
import { ErrorBox } from "@/components/ui";
import { Dialog } from "@/components/level-billing";
import { HOURS, LateFeeRulesEditor, ScheduleEditor, fromDraft, toDraft, type RuleDraft } from "@/components/billing-rules";
import { NotifyPicker, type TextingSettings } from "@/components/texting";
import { TwoTechCard } from "@/components/waitlist";
import { PortalRequestChoices } from "@/components/website";
import { PaySchedule } from "@/components/pay-schedule";

/**
 * Settings → Company Defaults: every company-wide default by section, each in one line with an Edit button that opens
 * just that setting. Each says whether a change reaches records already open, how many customers have their own, who
 * changed it last, and (when it's been changed from Crewdesk's standard) offers Put back.
 */

type Row = {
  key: DefaultKey; value: unknown; summary: string; standard: boolean | null; standardWords: string | null; canEdit: boolean;
  exceptions: { count: number; words: string } | null; lastChange: { at: string; via: string; by: string | null } | null;
};
type Extras = { trafficKeySaved: boolean; trafficProvider: string; businessAddress: string | null };
type Data = { sections: DefaultSection[]; settings: Row[]; extras: Extras };
type Change = { id: string; key: DefaultKey; label: string; before: string; after: string; by: string | null; via: string; at: string };

const when = (iso: string) => new Date(iso).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" });
const whenTime = (iso: string) => new Date(iso).toLocaleString("en-US", { month: "short", day: "numeric", year: "numeric", hour: "numeric", minute: "2-digit" });
const SETTINGS = COMPANY_DEFAULTS as readonly DefaultSetting[];

export function CompanyDefaults() {
  const data = useApi<Data>("/company-defaults");
  const [q, setQ] = useState("");
  const [onlyChanged, setOnlyChanged] = useState(false);
  const [editing, setEditing] = useState<DefaultKey | null>(null);
  const [history, setHistory] = useState<{ key?: DefaultKey } | null>(null);
  const [list, setList] = useState<DefaultKey | null>(null);
  const [note, setNote] = useState<{ key: DefaultKey; text: string } | null>(null);
  const putBack = useAction();
  // Open the setting named in the address (#late-fees, #lateFeeAutoCharge) once the page has loaded.
  useEffect(() => {
    if (!data.data) return;
    const id = decodeURIComponent(window.location.hash.slice(1));
    const el = id ? document.getElementById(id) ?? document.querySelector(`[data-default="${CSS.escape(id)}"]`) : null;
    if (el) el.scrollIntoView({ block: "start" });
  }, [data.data]);

  const replace = useCallback((row: Row) => data.setData((d) => (d ? { ...d, settings: d.settings.map((r) => (r.key === row.key ? row : r)) } : d)), [data]);
  const refresh = useCallback(async (key: DefaultKey) => replace(await api<Row>(`/company-defaults/${key}`)), [replace]);
  if (!data.data) return <ErrorBox error={data.error} />;
  const d = data.data;
  const rows = new Map(d.settings.map((r) => [r.key, r]));
  const shown = (s: DefaultSetting) => {
    const r = rows.get(s.key as DefaultKey);
    return !!r && (!onlyChanged || r.standard === false) && defaultMatches(s, q, r.summary);
  };
  const changedCount = d.settings.filter((r) => r.standard === false).length;
  const sections = DEFAULT_SECTIONS.filter((s) => d.sections.includes(s.key));
  const anyShown = SETTINGS.some(shown);

  return (
    <div className="defaults">
      <div className="defaults-top">
        <input type="search" className="defaults-search" placeholder="Search settings (e.g. late fee, net 30, lunch, STOP)" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Search settings" />
        <label className="check"><input type="checkbox" checked={onlyChanged} onChange={(e) => setOnlyChanged(e.target.checked)} /> Only ones changed from Crewdesk&apos;s standard ({changedCount})</label>
        <button type="button" className="btn" onClick={() => setHistory({})}>Change history</button>
      </div>
      <div className="defaults-layout">
        <nav className="defaults-nav" aria-label="Sections">
          {sections.map((s) => {
            const mine = SETTINGS.filter((x) => x.section === s.key && rows.has(x.key as DefaultKey));
            const changed = mine.filter((x) => rows.get(x.key as DefaultKey)?.standard === false).length;
            const visible = mine.some(shown);
            return (
              <a key={s.key} href={`#${s.key}`} className={visible ? "" : "defaults-nav-dim"}
                onClick={(e) => { e.preventDefault(); document.getElementById(s.key)?.scrollIntoView({ behavior: "smooth", block: "start" }); replaceHash(s.key); }}>
                <span>{s.label}</span>{changed > 0 && <span className="defaults-nav-count" title={`${changed} changed from Crewdesk's standard`}>{changed}</span>}
              </a>
            );
          })}
        </nav>
        <div className="defaults-main">
          {!anyShown && <p className="muted card">No settings match{q ? ` "${q}"` : ""}{onlyChanged ? " among the changed ones" : ""}.</p>}
          {sections.map((s) => {
            const mine = SETTINGS.filter((x) => x.section === s.key && shown(x));
            if (!mine.length) return null;
            return (
              <section key={s.key} id={s.key} className="card defaults-section">
                <h2>{s.label}</h2>
                <p className="muted defaults-blurb">{s.blurb}</p>
                {mine.map((x) => {
                  const r = rows.get(x.key as DefaultKey)!;
                  const open = editing === r.key;
                  return (
                    <div key={r.key} className={`defaults-row${open ? " open" : ""}`} data-default={r.key} id={r.key}>
                      <div className="defaults-row-main">
                        <div className="defaults-row-head">
                          <strong>{x.label}</strong>
                          {r.standard === false && <span className="defaults-changed" title={r.standardWords ? `Crewdesk's standard: ${r.standardWords}` : undefined}>Changed</span>}
                        </div>
                        <div className="defaults-summary">{r.summary}</div>
                        <div className="defaults-reach"><span className={`defaults-reach-tag reach-${x.reach}`}>{DEFAULT_REACH_LABELS[x.reach]}</span> <span className="muted">{x.reachWords}</span></div>
                        <div className="defaults-foot muted">
                          {r.exceptions && <button type="button" className="linklike" onClick={() => setList(r.key)}>{r.exceptions.words}</button>}
                          {r.lastChange && <button type="button" className="linklike muted" onClick={() => setHistory({ key: r.key })}>Changed {when(r.lastChange.at)}{r.lastChange.by ? ` by ${r.lastChange.by}` : ""}{r.lastChange.via !== "Company Defaults" ? ` (${r.lastChange.via})` : ""}</button>}
                          {note?.key === r.key && <span className="ok-text" role="status">{note.text}</span>}
                        </div>
                      </div>
                      <div className="defaults-row-actions">
                        {x.editedOn ? <Link className="btn sm" href={x.editedOn}>Open</Link>
                          : r.canEdit ? <button type="button" className={`btn sm${open ? " primary" : ""}`} aria-expanded={open} onClick={() => setEditing(open ? null : r.key)}>{open ? "Close" : "Edit"}</button>
                          : <span className="muted defaults-viewonly" title="Ask an owner or an admin for this area to change it">View only</span>}
                        {r.canEdit && r.standard === false && !open && (
                          <button type="button" className="btn sm" disabled={putBack.busy} title={`Crewdesk's standard: ${r.standardWords}`}
                            onClick={() => confirm(`Put "${x.label}" back to Crewdesk's standard?\n\n${r.standardWords}`) && putBack.run(async () => {
                              replace(await api<Row>(`/company-defaults/${r.key}/put-back`, { method: "POST" }));
                              setNote({ key: r.key, text: "Put back." });
                            })}>Put back</button>
                        )}
                      </div>
                      {open && (
                        <div className="defaults-editor">
                          {x.example && <p className="defaults-example"><strong>For example:</strong> {x.example}</p>}
                          <Editor setting={x} row={r} extras={d.extras}
                            onSaved={(row) => { replace(row); setEditing(null); setNote({ key: row.key, text: "Saved." }); }}
                            onDone={async () => { await refresh(r.key); setEditing(null); }}
                            onCancel={() => setEditing(null)} />
                        </div>
                      )}
                    </div>
                  );
                })}
              </section>
            );
          })}
          <ErrorBox error={putBack.error} />
        </div>
      </div>
      {history && <HistoryDialog only={history.key} onClose={() => setHistory(null)} />}
      {list && <ExceptionsDialog settingKey={list} onClose={() => setList(null)} />}
    </div>
  );
}
/** Keeps the section in the address (so a refresh or a shared link lands there) without jumping. */
function replaceHash(hash: string) {
  try { window.history.replaceState(null, "", `#${hash}`); } catch { /* not allowed: nothing to do */ }
}

/* ── Change history and who has their own ── */

function HistoryDialog({ only, onClose }: { only?: DefaultKey; onClose: () => void }) {
  const [key, setKey] = useState<DefaultKey | "">(only ?? "");
  const h = useApi<{ changes: Change[] }>(`/company-defaults/history${key ? `?key=${key}` : ""}`);
  return (
    <Dialog title="Change History" onClose={onClose} wide>
      <label>Setting
        <select value={key} onChange={(e) => setKey(e.target.value as DefaultKey | "")} style={{ width: "auto" }}>
          <option value="">Every setting</option>
          {SETTINGS.filter((s) => !s.noHistory).map((s) => <option key={s.key} value={s.key}>{s.label}</option>)}
        </select>
      </label>
      <ErrorBox error={h.error} />
      {h.data && (h.data.changes.length ? (
        <div className="defaults-history">
          {h.data.changes.map((c) => (
            <div key={c.id} className="defaults-history-row">
              <div className="muted">{whenTime(c.at)} · {c.by ?? "Someone no longer here"} · {c.via}</div>
              <strong>{c.label}</strong>
              <div><span className="defaults-before">{c.before}</span> → <span>{c.after}</span></div>
            </div>
          ))}
        </div>
      ) : <p className="muted">No changes recorded yet. Changes are kept from when this page was added.</p>)}
      <div className="row"><button type="button" className="btn" onClick={onClose}>Close</button></div>
    </Dialog>
  );
}

function ExceptionsDialog({ settingKey, onClose }: { settingKey: DefaultKey; onClose: () => void }) {
  const l = useApi<{ label: string; words: string; more: boolean; rows: { id: string; kind: "customer" | "property"; name: string; detail: string }[] }>(`/company-defaults/${settingKey}/exceptions`);
  return (
    <Dialog title={l.data?.label ?? "Customers"} onClose={onClose}>
      <ErrorBox error={l.error} />
      {l.data && (
        <>
          <p className="muted" style={{ margin: 0 }}>{l.data.words}. They keep their own when the company setting changes; change one on their page.</p>
          <div className="defaults-exceptions">
            {l.data.rows.map((r) => (
              <div key={`${r.kind}-${r.id}`} className="row" style={{ justifyContent: "space-between" }}>
                <Link href={`/${r.kind === "customer" ? "customers" : "properties"}/${r.id}`}>{r.name}{r.kind === "property" ? " (property)" : ""}</Link>
                <span className="muted">{r.detail}</span>
              </div>
            ))}
          </div>
          {l.data.more && <p className="muted" style={{ margin: 0 }}>The first 500 are listed.</p>}
        </>
      )}
      <div className="row"><button type="button" className="btn" onClick={onClose}>Close</button></div>
    </Dialog>
  );
}

/* ── Editors: one setting at a time ── */

type EditorProps = { setting: DefaultSetting; row: Row; extras: Extras; onSaved: (row: Row) => void; onDone: () => void; onCancel: () => void };

/** Save and Cancel for a setting edited on this page. */
function Form<T>({ row, initial, onSaved, onCancel, check, children }: {
  row: Row; initial: T; onSaved: (row: Row) => void; onCancel: () => void; check?: (v: T) => string | null; children: (v: T, set: (next: T) => void) => ReactNode;
}) {
  const [v, setV] = useState<T>(initial);
  const act = useAction();
  return (
    <form className="stack" style={{ gap: 10 }} onSubmit={(e) => {
      e.preventDefault();
      act.run(async () => {
        const bad = check?.(v);
        if (bad) throw new Error(bad);
        onSaved(await api<Row>(`/company-defaults/${row.key}`, { method: "PUT", body: { value: v } }));
      });
    }}>
      {children(v, setV)}
      <ErrorBox error={act.error} />
      <div className="row"><button className="btn primary" disabled={act.busy}>{act.busy ? "Saving…" : "Save"}</button><button type="button" className="btn" onClick={onCancel}>Cancel</button></div>
    </form>
  );
}
/** A setting with its own screen, shown here as it is (it saves itself), then Done. */
function Embedded({ children, onDone }: { children: ReactNode; onDone: () => void }) {
  return (
    <div className="stack defaults-embedded" style={{ gap: 10 }}>
      {children}
      <div className="row"><button type="button" className="btn" onClick={onDone}>Done</button></div>
    </div>
  );
}
const Check = ({ checked, onChange, children }: { checked: boolean; onChange: (v: boolean) => void; children: ReactNode }) => (
  <label className="check"><input type="checkbox" checked={checked} onChange={(e) => onChange(e.target.checked)} /> {children}</label>
);
const Hint = ({ children }: { children: ReactNode }) => <p className="muted" style={{ margin: 0, fontSize: 13 }}>{children}</p>;
const money = (cents: number) => (cents ? (cents / 100).toFixed(2) : "");
const cents = (s: string) => Math.round(Number(String(s).replace(/[$,]/g, "")) * 100) || 0;
const int = (s: string) => Math.round(Number(s) || 0);

function Editor(p: EditorProps) {
  const { me } = useAuth();
  const { row, onSaved, onCancel } = p;
  const v = row.value as never;
  const f = { row, onSaved, onCancel };
  switch (row.key) {
    case "terms": {
      const opts = [...new Set([0, 7, 10, 15, 30, 45, 60, v as number])].sort((a, b) => a - b);
      return <Form<number> {...f} initial={v}>{(x, set) => (
        <label>Usual terms<select value={x} onChange={(e) => set(Number(e.target.value))} style={{ width: "auto" }}>
          {opts.map((d) => <option key={d} value={d}>{d === 0 ? "Due on receipt" : `Net ${d} (due in ${d} days)`}</option>)}
        </select></label>
      )}</Form>;
    }
    case "nextInvoiceNumber":
      return <Form<string> {...f} initial={String(v)} check={(x) => (int(x) > 0 ? null : "Enter a number above 0")}>{(x, set) => (
        <><label>Next invoice number<input type="number" min={1} value={x} onChange={(e) => set(e.target.value)} style={{ width: 160 }} /></label>
          <Hint>At switch-over, set this to follow Service Autopilot&apos;s last number.</Hint></>
      )}</Form>;
    case "autoApplyCredits":
      return <Form<boolean> {...f} initial={v}>{(x, set) => <Check checked={x} onChange={set}>Use a customer&apos;s credit on their invoices automatically when the invoices are sent</Check>}</Form>;
    case "salesTax": {
      type T = CompanyDefaultValues["salesTax"];
      const t = v as T;
      return <Form<T & { rate: string }> {...f} initial={{ ...t, rate: t.defaultTaxRate ? String(t.defaultTaxRate) : "" }}>{(x, set) => (
        <>
          <Check checked={x.taxEnabled} onChange={(on) => set({ ...x, taxEnabled: on })}>Charge sales tax</Check>
          {x.taxEnabled && <div className="formgrid">
            <label>Call it<input maxLength={40} value={x.taxName} onChange={(e) => set({ ...x, taxName: e.target.value })} placeholder="Sales tax" /></label>
            <label>Default tax rate (%)<input inputMode="decimal" value={x.rate} onChange={(e) => set({ ...x, rate: e.target.value, defaultTaxRate: Number(e.target.value) || 0 })} placeholder="8.625" /></label>
          </div>}
          <Hint>Lines for items marked <strong>This is taxable</strong> on the price list get this rate, unless the property or the customer has its own. Tax-exempt customers pay none. For Bigcapital, turn on Sales Tax there too.</Hint>
        </>
      )}</Form>;
    }
    case "lateFees": {
      type T = { enabled: boolean; emailCustomer: boolean; rules: RuleDraft[] };
      const l = v as CompanyDefaultValues["lateFees"];
      return <LateFeesEditor {...f} initial={{ enabled: l.enabled, emailCustomer: l.emailCustomer, rules: l.rules.length ? l.rules.map(toDraft) : [{ days: "30", kind: "amount", value: "" }] } as T} />;
    }
    case "lateFeeAutoCharge":
      return <Form<boolean> {...f} initial={v}>{(x, set) => (
        <>
          <Check checked={x} onChange={set}>When a late fee is added, charge an autopay customer&apos;s balance to their card or bank account on file</Check>
          <Hint>Only customers on autopay (preferred payment Autopay) with a card or bank account on file. The charge is the same one autopay makes: one that fails shows under Payments → Needs attention and follows your failed-payment retries. The late-fee email tells them what was charged. Customers who pay by check, cash or online aren&apos;t charged.</Hint>
        </>
      )}</Form>;
    case "autoSend":
      return <Form<CompanyDefaultValues["autoSend"]> {...f} initial={v}>{(x, set) => (
        <>
          <Check checked={x.enabled} onChange={(on) => set({ ...x, enabled: on })}>Send invoices automatically</Check>
          {x.enabled && <>
            <ScheduleEditor value={x.schedule ?? DEFAULT_SEND_SCHEDULE} onChange={(schedule) => set({ ...x, schedule })} />
            <label>At<select value={x.hour} onChange={(e) => set({ ...x, hour: Number(e.target.value) })} style={{ width: "auto" }}>{HOURS.map(([h, l]) => <option key={h} value={h}>{l}</option>)}</select></label>
            <Check checked={x.invoiceWorkOrders} onChange={(on) => set({ ...x, invoiceWorkOrders: on })}>First make invoices for their finished work orders that aren&apos;t on one yet</Check>
          </>}
          <Hint>On send days, each customer&apos;s draft invoices go out the way they get invoices (text, email and/or the print queue). You get a notification with what was sent and anything that couldn&apos;t be.</Hint>
        </>
      )}</Form>;
    case "newCustomerDelivery":
      return <Form<string> {...f} initial={v}>{(x, set) => (
        <div className="stack" style={{ gap: 6 }}>
          {NEW_CUSTOMER_DELIVERY.map((k) => <label key={k} className="check"><input type="radio" checked={x === k} onChange={() => set(k)} /> {NEW_CUSTOMER_DELIVERY_LABELS[k]}{k === "auto" ? " (Crewdesk's standard)" : ""}</label>)}
          <Hint>Picked for them as they&apos;re added (the form shows it, and it can be changed there). A customer from your website&apos;s form gets texts only if they ticked the texts box.</Hint>
        </div>
      )}</Form>;
    case "estimateDeposit": {
      const dep = v as CompanyDefaultValues["estimateDeposit"];
      type T = { requireFor: CompanyDefaultValues["estimateDeposit"]["requireFor"]; min: string; kind: "amount" | "percent"; value: string };
      const toBody = (x: T) => ({ requireFor: x.requireFor, minTotalCents: cents(x.min), kind: x.kind, value: x.kind === "amount" ? cents(x.value) : Number(x.value) || 0 });
      return <FormMapped<T> {...f} initial={{ requireFor: dep.requireFor, min: money(dep.minTotalCents ?? 0), kind: dep.kind, value: dep.value ? (dep.kind === "amount" ? money(dep.value) : String(dep.value)) : "" }} map={toBody}>{(x, set) => (
        <>
          <label>Require a deposit to accept from<select value={x.requireFor} onChange={(e) => set({ ...x, requireFor: e.target.value as T["requireFor"] })} style={{ width: "auto" }}>
            {DEPOSIT_FOR.map((k) => <option key={k} value={k}>{DEPOSIT_FOR_LABELS[k]}</option>)}
          </select></label>
          {x.requireFor !== "none" && (
            <div className="row" style={{ alignItems: "flex-end" }}>
              <label>On estimates of at least ($)<input inputMode="decimal" value={x.min} onChange={(e) => set({ ...x, min: e.target.value })} placeholder="0.00 (any)" style={{ width: 140 }} /></label>
              <label>Deposit<div className="row" style={{ gap: 4, flexWrap: "nowrap" }}>
                <select value={x.kind} onChange={(e) => set({ ...x, kind: e.target.value as T["kind"] })} aria-label="Deposit type" style={{ width: "auto" }}><option value="percent">%</option><option value="amount">$</option></select>
                <input inputMode="decimal" value={x.value} onChange={(e) => set({ ...x, value: e.target.value })} aria-label="Deposit amount" placeholder={x.kind === "percent" ? "25" : "100.00"} style={{ width: 110 }} />
              </div></label>
            </div>
          )}
          {x.requireFor !== "none" && toBody(x).value > 0 && <Hint>{DEPOSIT_FOR_LABELS[x.requireFor]}: {describeDepositRule(toBody(x))}.{x.requireFor === "new" ? " New means no invoices sent to them yet." : ""}</Hint>}
          <Hint>The customer pays it online as they accept. It goes on their account as a prepayment and is used on their invoices. Without online payments (Integrations → Stripe), they still accept and you&apos;re told to collect it.</Hint>
        </>
      )}</FormMapped>;
    }
    case "startPackagesOnAccept":
      return <Form<boolean> {...f} initial={v}>{(x, set) => (
        <><Check checked={x} onChange={set}>Start a package as soon as the customer accepts its estimate</Check>
          <Hint>The property goes on the package at the quoted prices (each round on the waiting list in its window), and each add-on becomes a one-time work order. Left off, the office clicks Start the Package on the estimate.</Hint></>
      )}</Form>;
    case "estimateReminders": {
      const r = v as CompanyDefaultValues["estimateReminders"];
      type T = { enabled: boolean; first: string; every: string; max: string };
      const n = (s: string) => Math.max(1, int(s) || 1);
      return <FormMapped<T> {...f} initial={{ enabled: r.enabled, first: String(r.firstAfterDays), every: String(r.everyDays), max: String(r.max) }}
        map={(x) => ({ enabled: x.enabled, firstAfterDays: n(x.first), everyDays: n(x.every), max: n(x.max) })}>{(x, set) => (
        <>
          <Check checked={x.enabled} onChange={(on) => set({ ...x, enabled: on })}>Remind customers about estimates they haven&apos;t answered</Check>
          {x.enabled && <div className="row" style={{ alignItems: "flex-end" }}>
            <label>First reminder after (days)<input inputMode="numeric" value={x.first} onChange={(e) => set({ ...x, first: e.target.value })} style={{ width: 90 }} /></label>
            <label>Then every (days)<input inputMode="numeric" value={x.every} onChange={(e) => set({ ...x, every: e.target.value })} style={{ width: 90 }} /></label>
            <label>Up to (reminders)<input inputMode="numeric" value={x.max} onChange={(e) => set({ ...x, max: e.target.value })} style={{ width: 90 }} /></label>
          </div>}
          <Hint>Each goes the way the estimate was sent, using the Estimate reminders templates in Resources → Templates. They stop when the customer answers or the estimate passes its good-until date.</Hint>
        </>
      )}</FormMapped>;
    }
    case "bundleDiscount": {
      const b = v as CompanyDefaultValues["bundleDiscount"];
      type T = { on: boolean; percent: string; min: string };
      return <FormMapped<T> {...f} initial={{ on: !!b, percent: b ? String(b.percent) : "", min: String(b?.minServices ?? 3) }}
        check={(x) => (x.on && !(Number(x.percent) > 0) ? "Give the bundle discount's percent, or untick it" : null)}
        map={(x) => (x.on ? { percent: Number(x.percent), minServices: Math.max(2, int(x.min)) } : null)}>{(x, set) => (
        <>
          <Check checked={x.on} onChange={(on) => set({ ...x, on })}>A percent off when a customer takes several services</Check>
          {x.on && <div className="row" style={{ alignItems: "flex-end" }}>
            <label>Percent off<input inputMode="decimal" value={x.percent} onChange={(e) => set({ ...x, percent: e.target.value })} placeholder="10" style={{ width: 90 }} /></label>
            <label>For this many services or more<input inputMode="numeric" value={x.min} onChange={(e) => set({ ...x, min: e.target.value })} style={{ width: 90 }} /></label>
          </div>}
          <Hint>New estimates get it by themselves once enough different services are on them (a package counts as one). It can be unticked on any one estimate.</Hint>
        </>
      )}</FormMapped>;
    }
    case "requireCardOnFile":
      return <Form<boolean> {...f} initial={v}>{(x, set) => (
        <><Check checked={x} onChange={set}>Require a card or bank account on file before scheduling</Check>
          <Hint>Work orders for customers with nothing on file show &quot;Needs card&quot; on the waiting list and can&apos;t be scheduled until one is added. Excuse one customer or property (with why) on their page.</Hint></>
      )}</Form>;
    case "twoTechPercent":
      return <Embedded onDone={p.onDone}><TwoTechCard /></Embedded>;
    case "crewDay": {
      const c = v as CompanyDefaultValues["crewDay"];
      type T = { load: string; lunch: string; lunchAt: string };
      return <FormMapped<T> {...f} initial={{ load: String(c.loadMinutes), lunch: String(c.lunchMinutes), lunchAt: c.lunchAt }}
        map={(x) => ({ loadMinutes: x.load.trim() || 0, lunchMinutes: x.lunch.trim() || 0, lunchAt: x.lunchAt || "12:00" })}>{(x, set) => (
        <>
          <div className="row" style={{ alignItems: "flex-end" }}>
            <label>Loading up before leaving (minutes)<input inputMode="numeric" value={x.load} onChange={(e) => set({ ...x, load: e.target.value })} style={{ width: 100 }} /></label>
            <label>Lunch (minutes; 0 for none)<input inputMode="numeric" value={x.lunch} onChange={(e) => set({ ...x, lunch: e.target.value })} style={{ width: 100 }} /></label>
            <label>Lunch after the stop that ends at or past<input type="time" value={x.lunchAt} onChange={(e) => set({ ...x, lunchAt: e.target.value })} style={{ width: 140 }} /></label>
          </div>
          <Hint>Time in the day that isn&apos;t a stop or a drive. It moves the arrival times and when the crew is back; it doesn&apos;t count against budgeted hours. Each crew&apos;s usual start time is on the <Link href="/crews">Crews</Link> page, and any one day&apos;s can be changed on the board.</Hint>
        </>
      )}</FormMapped>;
    }
    case "routeEnds": {
      const r = v as CompanyDefaultValues["routeEnds"];
      const biz = p.extras.businessAddress ?? "Business address";
      return <Form<{ startAddress: string; endAddress: string }> {...f} initial={{ startAddress: r.startAddress ?? "", endAddress: r.endAddress ?? "" }}>{(x, set) => (
        <>
          <div className="formgrid">
            <label>Start address<input value={x.startAddress} onChange={(e) => set({ ...x, startAddress: e.target.value })} placeholder={biz} /></label>
            <label>End address<input value={x.endAddress} onChange={(e) => set({ ...x, endAddress: e.target.value })} placeholder={biz} /></label>
          </div>
          <Hint>Left empty, routes use the business address ({biz}). Either can still be changed on any one route.</Hint>
        </>
      )}</Form>;
    }
    case "driveTimes": {
      const dt = v as CompanyDefaultValues["driveTimes"];
      const keyOk = p.extras.trafficKeySaved;
      return <Form<{ routing: CompanyDefaultValues["driveTimes"]["routing"]; roadUrl: string }> {...f} initial={{ routing: dt.routing, roadUrl: dt.roadUrl ?? "" }}>{(x, set) => (
        <>
          <label className="check"><input type="radio" checked={x.routing === "estimate"} onChange={() => set({ ...x, routing: "estimate" })} /> <span><strong>Estimates</strong>: the straight line stretched to road length, at in-town speeds. Nothing leaves Crewdesk.</span></label>
          <label className="check"><input type="radio" checked={x.routing === "road"} onChange={() => set({ ...x, routing: "road" })} /> <span><strong>Real roads</strong>: a routing server works out the drive along the streets. Only map coordinates are sent, never names or addresses.</span></label>
          <label className="check"><input type="radio" checked={x.routing === "traffic"} disabled={!keyOk} onChange={() => set({ ...x, routing: "traffic" })} /> <span><strong>Real roads with traffic</strong>: each drive timed for the hour the crew makes it, using your own HERE or TomTom account.{!keyOk && " Add the key first in the dispatch board's Routing and Capacity (it stays there, with the monthly limit)."}</span></label>
          {x.routing !== "estimate" && <label>Routing server (OSRM-compatible)<input value={x.roadUrl} onChange={(e) => set({ ...x, roadUrl: e.target.value })} placeholder="Left empty: the public OpenStreetMap server" /></label>}
        </>
      )}</Form>;
    }
    case "curbside":
      return <Form<boolean> {...f} initial={v}>{(x, set) => (
        <><Check checked={x} onChange={set}>New routes arrive curbside</Check>
          <Hint>The drive is planned so the truck pulls up on each stop&apos;s own side of the street. It can add a little driving, and needs Real roads.</Hint></>
      )}</Form>;
    case "learnDriveTimes":
      return <Form<boolean> {...f} initial={v}>{(x, set) => (
        <><Check checked={x} onChange={set}>Correct drive times from what the crews&apos; own drives show</Check>
          <Hint>Each Completed tap at one stop and Arrived at the next sets the real time beside the drive that was planned. With enough of them Crewdesk corrects the drives by weekday and time of day. What it has learned shows on the dispatch board. Nothing leaves Crewdesk.</Hint></>
      )}</Form>;
    case "serviceTextsNeedAgreement":
      return <Form<boolean> {...f} initial={v}>{(x, set) => (
        <><Check checked={x} onChange={set}>Send invoices and estimates by text only to customers who have agreed to texts about their service</Check>
          <Hint>{x ? "On: one goes by text only when the customer's own agreement is on record (the texts box on your website's form, or your tick in the Texts box on their page). For a customer without it, Send says why, and invoices that send themselves use email or paper." : "Off: they go by text to any customer set to get them that way, unless they replied STOP. Agreements are still recorded as they come in."}</Hint></>
      )}</Form>;
    case "offersByText": {
      return <Form<CompanyDefaultValues["offersByText"]> {...f} initial={v}>{(x, set) => (
        <>
          <Check checked={x.needAgreement} onChange={(on) => set({ needAgreement: on, inPortal: on && x.inPortal })}>Send offers by text only to customers who have agreed to offers by text</Check>
          {x.needAgreement && <label className="check" style={{ marginLeft: 22 }}><input type="checkbox" checked={x.inPortal} onChange={(e) => set({ ...x, inPortal: e.target.checked })} /> Ask customers in the portal whether they&apos;d like offers and news by text</label>}
          <Hint>{x.needAgreement ? `Before a text goes to several customers you say whether it's about their service or an offer; an offer goes only to customers with their own agreement.${x.inPortal ? ` The portal's box reads: "${textOffersWording(me?.company.name ?? "your company")}"` : ""}` : "Off: a text to several customers goes to every one who can be texted. Customers who replied STOP are always left out."}</Hint>
        </>
      )}</Form>;
    }
    case "stopReply": case "missedCallText": {
      const label = row.key === "stopReply" ? "Text back once when someone replies STOP" : "Text someone whose call wasn't answered";
      return <Form<{ enabled: boolean; message: string }> {...f} initial={v}>{(x, set) => (
        <>
          <Check checked={x.enabled} onChange={(on) => set({ ...x, enabled: on })}>{label}</Check>
          {x.enabled && <textarea rows={2} maxLength={row.key === "stopReply" ? 320 : 480} aria-label={p.setting.label} value={x.message} onChange={(e) => set({ ...x, message: e.target.value })} />}
          <Hint>{row.key === "stopReply" ? "One text, the moment they reply STOP, and nothing after it until they reply START. Check first that Talkroute or the carrier isn't already sending its own." : "Goes when a call to your number is missed or goes to voicemail, at most once per number every 8 hours."}</Hint>
        </>
      )}</Form>;
    }
    case "afterHoursReply": {
      type A = CompanyDefaultValues["afterHoursReply"];
      return <Form<A> {...f} initial={v}>{(x, set) => (
        <>
          <Check checked={x.enabled} onChange={(on) => set({ ...x, enabled: on })}>Answer a text by itself when the office is closed</Check>
          {x.enabled && <>
            <textarea rows={2} maxLength={480} aria-label="After-hours reply" value={x.message} onChange={(e) => set({ ...x, message: e.target.value })} />
            <div className="txt-hours" role="group" aria-label="Office hours">
              {TEXT_DAYS.map((day) => {
                const h = x.hours[day];
                const put = (next: { open: string; close: string } | null) => set({ ...x, hours: { ...x.hours, [day]: next } });
                return (
                  <div key={day} className="txt-hours-row">
                    <label className="check"><input type="checkbox" checked={!!h} onChange={(e) => put(e.target.checked ? { open: "08:00", close: "17:00" } : null)} /> {TEXT_DAY_LABELS[day]}</label>
                    {h ? <><input type="time" aria-label={`${TEXT_DAY_LABELS[day]} opens`} value={h.open} onChange={(e) => put({ ...h, open: e.target.value })} /><span>to</span><input type="time" aria-label={`${TEXT_DAY_LABELS[day]} closes`} value={h.close} onChange={(e) => put({ ...h, close: e.target.value })} /></> : <span className="muted">Closed</span>}
                  </div>
                );
              })}
            </div>
          </>}
          <Hint>Sent once per conversation every 8 hours, never to someone who replied STOP or to your own team. Tags like {"{{CUSTOMER_FIRST_NAME}}"} and {"{{COMPANY_NAME}}"} are filled in.</Hint>
        </>
      )}</Form>;
    }
    case "textsNotify":
      return <TextsNotifyEditor onDone={p.onDone} />;
    case "portalCodes":
      return <Form<boolean> {...f} initial={v}>{(x, set) => (
        <><Check checked={x} onChange={set}>Let customers get their portal sign-in code by text as well as by email</Check>
          <Hint>A code goes only when someone asks for one, only to a mobile number on a customer&apos;s account, never to one that replied STOP, and no more than five times a day to a number.</Hint></>
      )}</Form>;
    case "portalRequests":
      return <Embedded onDone={p.onDone}><PortalRequestChoices /></Embedded>;
    case "paySchedule":
      return <Embedded onDone={p.onDone}><PaySchedule /></Embedded>;
    case "clockLocation":
      return <Form<CompanyDefaultValues["clockLocation"]> {...f} initial={v}>{(x, set) => (
        <>
          <div className="formgrid">
            {(["clockIn", "clockOut"] as const).map((k) => (
              <label key={k}>{k === "clockIn" ? "Clocking in" : "Clocking out"}<select value={x[k]} onChange={(e) => set({ ...x, [k]: e.target.value as typeof x[typeof k] })}>
                {LOCATION_POLICIES.map((l) => <option key={l} value={l}>{LOCATION_POLICY_LABELS[l]}</option>)}
              </select></label>
            ))}
          </div>
          <Hint>Job sites (and how far from one counts as away) are on the <Link href="/job-sites">Job Sites</Link> page.</Hint>
        </>
      )}</Form>;
  }
  return null;
}

/** A form whose fields aren't the value itself: `map` turns them into what's saved. */
function FormMapped<T>({ row, initial, onSaved, onCancel, check, map, children }: {
  row: Row; initial: T; onSaved: (row: Row) => void; onCancel: () => void; check?: (v: T) => string | null; map: (v: T) => unknown; children: (v: T, set: (next: T) => void) => ReactNode;
}) {
  const [v, setV] = useState<T>(initial);
  const act = useAction();
  return (
    <form className="stack" style={{ gap: 10 }} onSubmit={(e) => {
      e.preventDefault();
      act.run(async () => {
        const bad = check?.(v);
        if (bad) throw new Error(bad);
        onSaved(await api<Row>(`/company-defaults/${row.key}`, { method: "PUT", body: { value: map(v) } }));
      });
    }}>
      {children(v, setV)}
      <ErrorBox error={act.error} />
      <div className="row"><button className="btn primary" disabled={act.busy}>{act.busy ? "Saving…" : "Save"}</button><button type="button" className="btn" onClick={onCancel}>Cancel</button></div>
    </form>
  );
}

function LateFeesEditor({ row, initial, onSaved, onCancel }: { row: Row; initial: { enabled: boolean; emailCustomer: boolean; rules: RuleDraft[] }; onSaved: (row: Row) => void; onCancel: () => void }) {
  return (
    <FormMapped<typeof initial> row={row} initial={initial} onSaved={onSaved} onCancel={onCancel}
      check={(x) => (x.enabled && !x.rules.some((r) => r.value) ? "Add at least one late fee step, or turn late fees off" : null)}
      map={(x) => ({ enabled: x.enabled, emailCustomer: x.emailCustomer, rules: x.rules.filter((r) => r.value).map(fromDraft) })}>{(x, set) => (
      <>
        <Check checked={x.enabled} onChange={(on) => set({ ...x, enabled: on })}>Add late fees to unpaid invoices as they get older</Check>
        {x.enabled && <>
          <LateFeeRulesEditor rules={x.rules} onChange={(rules) => set({ ...x, rules })} />
          <Check checked={x.emailCustomer} onChange={(on) => set({ ...x, emailCustomer: on })}>Email the customer when a fee is added (with the new balance and a pay link)</Check>
        </>}
        <Hint>Customers use these unless their page says otherwise. To charge fees to autopay customers&apos; cards, see the next setting.</Hint>
      </>
    )}</FormMapped>
  );
}

function TextsNotifyEditor({ onDone }: { onDone: () => void }) {
  const s = useApi<TextingSettings>("/texting/settings");
  if (!s.data) return <ErrorBox error={s.error} />;
  return <Embedded onDone={onDone}><NotifyPicker settings={s.data} onSaved={s.reload} /></Embedded>;
}
