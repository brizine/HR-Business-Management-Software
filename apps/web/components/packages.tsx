"use client";
import { BringBackPicker } from "@/components/bring-back";
import Link from "next/link";
import { Fragment, useEffect, useMemo, useRef, useState } from "react";
import {
  asTreatedArea, type TreatedArea, PACKAGE_YARDS, PACKAGE_YARD_LABELS, YARDS, YARD_LABELS, type PackageYard, type Yard,
  PACKAGE_PRICE_CHANGE_LABELS, PACKAGE_RENEWALS, PACKAGE_RENEWAL_LABELS, PACKAGE_RENEW_WARNING_DAYS, PRICE_NOTICE_TAGS, PRICE_ROUNDINGS, PRICE_ROUNDING_LABELS, PRICING_DEFINITIONS, PRICING_LABELS, PROPERTY_PACKAGE_STATUS_LABELS, formatAddress, formatMoney, formatPhone, lineAmount, packageToLines,
  defaultPriceNotice, roundMissed, tripChargeFor, visitNumber,
  type PackagePriceChange, type PackageRenewal, type PriceNotice, type PricingKind, type PropertyPackageStatus,
} from "@crewdesk/shared";
import { TreatedAreaPicker } from "./line-area";
import { api, fmtDate } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { useAction, useApi } from "@/lib/hooks";
import { CancelForm, CustomerPicker } from "./customers";
import { Icon } from "./icons";
import { dollars, toCents, useServices } from "./invoices";
import { Empty, ErrorBox } from "./ui";
import { Grip, useDragOrder } from "./drag-order";

export interface PackageRound { id?: string; name: string; description?: string; serviceTypeId: string | null; quantity?: number; startDate: string | null; endDate: string | null; minDays: number | null; budgetedHours: number | null; unitPriceCents: number | null; notes: string | null }
export interface Package {
  id: string; name: string; description: string | null; renewalDate: string | null; lawnArea?: string | null; active: boolean; startDate: string | null; endDate: string | null; propertyCount: number; rounds: PackageRound[];
  /** Days to the renewal date (negative once passed), and how many properties wait on a call to renew. */
  daysToRenewal?: number | null; toCall?: number; renewedAt?: string | null;
}
type OnPackage = {
  id: string; status: PropertyPackageStatus; renewal: PackageRenewal; property: { id: string; address: string; mapCode: string | null }; customer: { id: string; name: string; phone?: string | null };
  crew: { id: string; name: string } | null; totalCents: number; callToRenew?: boolean; season?: string | null; renewedIntoId?: string | null;
};

const STATUS_TONE: Record<PropertyPackageStatus, string> = { active: "ok", paused: "warn", cancelled: "", ended: "", pending: "info" };

/** Due for renewal: an active package whose renewal date is within 30 days, or past. */
const due = (p: Package) => p.active && p.daysToRenewal != null && p.daysToRenewal <= PACKAGE_RENEW_WARNING_DAYS;
const whenRenews = (p: Package) => p.daysToRenewal == null ? "" : p.daysToRenewal < 0 ? `its renewal date (${fmtDate(p.renewalDate)}) has passed` : p.daysToRenewal === 0 ? "it renews today" : `it renews ${fmtDate(p.renewalDate)} (in ${p.daysToRenewal} day${p.daysToRenewal === 1 ? "" : "s"})`;

/**
 * Packages: season programs (like Service Autopilot's master packages). Each is a list of rounds,
 * a price-list service with the window it's done in. On the Products & services page; they're put
 * on a property with Add work order → Package Work Order, and listed in the property's and the customer's
 * Work orders boxes.
 */
export function PackagesCard() {
  const { can } = useAuth();
  const admin = can("admin", "customers");
  const list = useApi<Package[]>("/packages?all=1");
  const services = useServices(true);
  const [show, setShow] = useState<"active" | "inactive" | "all">("active");
  const [editing, setEditing] = useState<Package | "new" | null>(null);
  // Renewing one, working through the properties on one waiting on a call, or changing everyone's prices on one.
  const [panel, setPanel] = useState<{ kind: "renew" | "call" | "prices"; pkg: Package } | null>(null);
  const copy = useAction();
  const rows = (list.data ?? []).filter((p) => show === "all" || p.active === (show === "active"));
  const inactive = (list.data ?? []).filter((p) => !p.active).length;
  const dueNow = (list.data ?? []).filter(due);
  // From the warning (?renew=<id>): open that package's renewal (or its list to call).
  useEffect(() => {
    if (!list.data) return;
    let id: string | null = null;
    try { id = new URLSearchParams(window.location.search).get("renew"); } catch { /* no URL */ }
    const p = id ? list.data.find((x) => x.id === id) : null;
    if (!p) return;
    setPanel({ kind: admin && due(p) ? "renew" : "call", pkg: p });
    document.getElementById("packages")?.scrollIntoView({ block: "start" });
  }, [!!list.data]); // eslint-disable-line react-hooks/exhaustive-deps
  const open = (kind: "renew" | "call" | "prices", pkg: Package) => { setEditing(null); setPanel({ kind, pkg }); };
  return (
    <div className="card" id="packages">
      <div className="row" style={{ justifyContent: "space-between" }}>
        <div>
          <h2 style={{ margin: 0 }}>Packages</h2>
          <p className="muted" style={{ margin: "2px 0 0" }}>Season programs: a list of rounds, each a service with the dates it&apos;s done between. Put one on a property (<strong>Add work order</strong> on the property&apos;s page, then <strong>Package Work Order</strong>) and every round goes on the waiting list in its window.</p>
        </div>
        {admin && !editing && <button className="btn" onClick={() => setEditing("new")}><Icon name="plus" size={14} /> Add package</button>}
      </div>
      {dueNow.map((p) => (
        <p key={p.id} className="notice warn" style={{ margin: "12px 0 0" }}>
          <strong>{p.name}</strong> is due for renewal: {whenRenews(p)}. Renewing sets next season&apos;s dates, renews everyone on Auto renew at the same prices, and lists the Call to renew ones.
          {admin ? <> <button type="button" className="linkbtn" onClick={() => open("renew", p)}>Renew it</button></> : " An admin renews it."}
        </p>
      ))}
      {editing && <div style={{ marginTop: 12 }}><PackageForm key={editing === "new" ? "new" : editing.id} pkg={editing === "new" ? null : editing} onDone={() => { setEditing(null); list.reload(); }} /></div>}
      {panel?.kind === "renew" && <RenewPackage key={`r${panel.pkg.id}`} pkg={panel.pkg} onClose={() => setPanel(null)} onChanged={list.reload} />}
      {panel?.kind === "call" && <CallToRenew key={`c${panel.pkg.id}`} pkg={panel.pkg} onClose={() => setPanel(null)} onChanged={list.reload} />}
      {panel?.kind === "prices" && <ChangePackagePrices key={`p${panel.pkg.id}`} pkg={panel.pkg} onClose={() => setPanel(null)} />}
      <ErrorBox error={copy.error} />
      <div className="tabs" role="tablist" aria-label="Packages" style={{ margin: "12px 0 4px" }}>
        {(["active", "inactive", "all"] as const).map((k) => (
          <button key={k} type="button" role="tab" aria-selected={show === k} onClick={() => setShow(k)}>{k === "active" ? "Active" : k === "inactive" ? `Inactive${inactive ? ` (${inactive})` : ""}` : "All"}</button>
        ))}
      </div>
      {rows.length ? (
        <div className="tablewrap">
          <table>
            <thead><tr><th>Package</th><th>Rounds</th><th>Start</th><th>End</th><th>Renewal</th><th>Properties</th>{admin && <th />}</tr></thead>
            <tbody>{rows.map((p) => {
              const noWindow = p.rounds.some((r) => !r.startDate || !r.endDate || !r.serviceTypeId);
              return (
                <tr key={p.id} style={{ opacity: p.active ? 1 : 0.65 }}>
                  <td>
                    <strong>{p.name}</strong>{!p.active && <span className="badge" style={{ marginLeft: 6 }}>inactive</span>}
                    {noWindow && <span className="badge warn" style={{ marginLeft: 6 }} title="From before packages had rounds with dates. Edit it and give each round a service and a window, or delete it.">needs dates</span>}
                    {p.description && <div className="muted">{p.description}</div>}
                    {(due(p) || !!p.toCall) && (
                      <div className="row" style={{ gap: 6, marginTop: 2 }}>
                        {due(p) && <span className="badge warn" title={`Its renewal date is within ${PACKAGE_RENEW_WARNING_DAYS} days`}>{p.daysToRenewal! < 0 ? "Renewal date passed" : "Due for renewal"}</span>}
                        {!!p.toCall && <button type="button" className="linkbtn" style={{ fontSize: 13 }} onClick={() => open("call", p)}>{p.toCall} to call about renewing</button>}
                      </div>
                    )}
                  </td>
                  <td title={p.rounds.map((r) => `${r.name}: ${fmtDate(r.startDate)} – ${fmtDate(r.endDate)}`).join("\n")}>{p.rounds.length}</td>
                  <td>{fmtDate(p.startDate)}</td>
                  <td>{fmtDate(p.endDate)}</td>
                  <td className={due(p) ? "warn-text" : undefined}>{fmtDate(p.renewalDate)}</td>
                  <td>{p.propertyCount || <span className="muted">0</span>}</td>
                  {admin && (
                    <td className="row">
                      {p.active && (p.renewalDate || due(p)) && <button className={`btn${due(p) ? " primary" : ""}`} title="Set next season's dates and renew the properties on it" onClick={() => open("renew", p)}>Renew</button>}
                      <button className="btn" title="One price change for every property on it: see who changes first" onClick={() => open("prices", p)}>Change prices</button>
                      <button className="btn" onClick={() => { setPanel(null); setEditing(p); }}>Edit</button>
                      <button className="btn" disabled={copy.busy} title="Start a new package with the same rounds, to change into another program" onClick={() => copy.run(async () => { const made = await api<Package>(`/packages/${p.id}/copy`, { method: "POST" }); await list.reload(); setEditing(made); })}>Copy</button>
                    </td>
                  )}
                </tr>
              );
            })}</tbody>
          </table>
        </div>
      ) : list.data && !editing ? <Empty>{show === "active" ? <>No packages yet.{admin ? " For example a lawn program: Early Spring, Spring, Early Summer, Summer, Early Fall and Fall." : " An admin adds them."}</> : "None."}</Empty> : null}
      {!services.loading && !services.list.length && admin && <p className="muted">Add your services above first: every round of a package is one of them.</p>}
    </div>
  );
}

type RenewalPreview = {
  today: string; renewalDate: string | null;
  package: { id: string; name: string; renewalDate: string | null };
  rounds: { id: string; name: string; service: string | null; startDate: string | null; endDate: string | null; nextStart: string | null; nextEnd: string | null }[];
  counts: { renewed: number; prepaid: number; auto: number; call: number; paused: number; none: number; inactive: number };
};
type RenewResult = {
  renewed: number; prepaid: number; workOrders: number; toCall: number; ended: number;
  problems: { id: string; problem: string; customer: { id: string; name: string } | null; property: { id: string; address: string } | null }[];
};
const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

/**
 * Renewing a package for next season: each round's new dates (a year on to start with) and the next renewal date,
 * then everyone on Auto renew is renewed at the same rounds and prices, and the Call to renew ones are listed to call.
 */
function RenewPackage({ pkg, onClose, onChanged }: { pkg: Package; onClose: () => void; onChanged: () => void }) {
  const preview = useApi<RenewalPreview>(`/packages/${pkg.id}/renewal`);
  const [dates, setDates] = useState<Record<string, { start: string; end: string }>>({});
  const [renewalDate, setRenewalDate] = useState("");
  const [done, setDone] = useState<RenewResult | null>(null);
  const run = useAction();
  const p = preview.data;
  useEffect(() => {
    if (!p) return;
    setDates(Object.fromEntries(p.rounds.map((r) => [r.id, { start: r.nextStart ?? "", end: r.nextEnd ?? "" }])));
    setRenewalDate(p.renewalDate ?? "");
  }, [p]);
  const set = (id: string, patch: Partial<{ start: string; end: string }>) => setDates((d) => ({ ...d, [id]: { ...d[id], ...patch } }));
  const c = p?.counts;
  const toCall = c ? c.call + c.paused : 0;
  return (
    <div className="card stack" style={{ marginTop: 12, border: "1px solid var(--border)" }} aria-label={`Renew ${pkg.name}`}>
      <div className="row" style={{ justifyContent: "space-between" }}>
        <h3 style={{ margin: 0 }}>Renew {pkg.name}</h3>
        <button type="button" className="btn" onClick={onClose}>Close</button>
      </div>
      <ErrorBox error={preview.error} />
      {!p && !preview.error && <p className="muted" style={{ margin: 0 }}>Loading…</p>}
      {p && !done && (
        <form className="stack" onSubmit={(e) => {
          e.preventDefault();
          const n = c!.auto + c!.prepaid;
          const words = n ? `${plural(n, "property", "properties")} ${n === 1 ? "gets" : "get"} next season's rounds on the waiting list now.` : "Nobody is on Auto renew, so no work orders are made now.";
          if (!confirm(`Renew ${pkg.name} for next season? ${words}`)) return;
          run.run(async () => {
            const r = await api<RenewResult>(`/packages/${pkg.id}/renew`, { body: { renewalDate, rounds: p.rounds.map((x) => ({ id: x.id, startDate: dates[x.id]?.start, endDate: dates[x.id]?.end })) } });
            setDone(r);
            onChanged();
          });
        }}>
          <p className="muted" style={{ margin: 0 }}>Next season&apos;s dates start a year on from this season&apos;s. Change any you need to.</p>
          <div className="tablewrap">
            <table className="invoice-lines package-rounds">
              <thead><tr><th>Round</th><th>This season</th><th>Next season starts</th><th>Next season ends</th></tr></thead>
              <tbody>{p.rounds.map((r) => (
                <tr key={r.id}>
                  <td><strong>{r.name}</strong>{r.service && r.service !== r.name && <div className="muted" style={{ fontSize: 12 }}>{r.service}</div>}</td>
                  <td className="muted">{fmtDate(r.startDate)} – {fmtDate(r.endDate)}</td>
                  <td><input type="date" aria-label={`${r.name} next season start`} required value={dates[r.id]?.start ?? ""} onChange={(e) => set(r.id, { start: e.target.value })} /></td>
                  <td><input type="date" aria-label={`${r.name} next season end`} required min={dates[r.id]?.start || undefined} value={dates[r.id]?.end ?? ""} onChange={(e) => set(r.id, { end: e.target.value })} /></td>
                </tr>
              ))}</tbody>
            </table>
          </div>
          <div className="formgrid">
            <label style={{ maxWidth: 260 }} title="When next season ends: you're reminded 30 days before it to renew again">Next renewal date<input type="date" value={renewalDate} onChange={(e) => setRenewalDate(e.target.value)} /></label>
          </div>
          <div>
            <strong>Who&apos;s on it this season</strong>
            <ul style={{ margin: "4px 0 0", paddingLeft: 20 }}>
              {c!.prepaid > 0 && <li><strong>{plural(c!.prepaid, "property", "properties")} waiting on this renewal</strong> (a prepay offer accepted): started now with these dates, at the prices they accepted.</li>}
              <li><strong>{plural(c!.auto, "property", "properties")} on Auto renew</strong> renewed now: the same rounds at the prices they pay now, each on the waiting list in its new window.</li>
              {c!.call + c!.paused > 0 && <li><strong>{plural(c!.call, "on Call to renew", "on Call to renew")}</strong>{c!.paused ? <> and <strong>{c!.paused} paused</strong></> : null} go on a list for you to call, and renew from there.</li>}
              {c!.none > 0 && <li><strong>{plural(c!.none, "on Do not renew", "on Do not renew")}</strong> end with this season.</li>}
              {c!.inactive > 0 && <li>{plural(c!.inactive, "inactive property", "inactive properties")} end with this season.</li>}
            </ul>
          </div>
          <p className="muted" style={{ margin: 0 }}>This season&apos;s work orders aren&apos;t touched: any still to do stay on the waiting list.</p>
          <ErrorBox error={run.error} />
          <div className="row">
            <button className="btn primary" disabled={run.busy}>{run.busy ? "Renewing…" : c!.auto + c!.prepaid ? `Renew ${plural(c!.auto + c!.prepaid, "property", "properties")}` : "Renew package"}</button>
            <button type="button" className="btn" onClick={onClose}>Cancel</button>
          </div>
        </form>
      )}
      {done && (
        <>
          <p className="notice" role="status" style={{ margin: 0 }}>
            {pkg.name} renewed. {plural(done.renewed, "property", "properties")} renewed, with {plural(done.workOrders, "round")} on the waiting list.
            {done.prepaid ? ` ${plural(done.prepaid, "property", "properties")} that accepted a prepay offer started too.` : ""}
            {done.ended ? ` ${plural(done.ended, "property", "properties")} ended with the season.` : ""}
            {done.toCall ? ` ${plural(done.toCall, "property", "properties")} to call below.` : ""}
          </p>
          {done.problems.length > 0 && (
            <div className="notice warn" style={{ margin: 0 }}>
              <strong>Couldn&apos;t renew {plural(done.problems.length, "property", "properties")} on Auto renew</strong>, so they&apos;re on the list to call:
              <ul style={{ margin: "4px 0 0", paddingLeft: 20 }}>
                {done.problems.map((x) => <li key={x.id}>{x.customer ? <Link href={`/customers/${x.customer.id}`}>{x.customer.name}</Link> : "A property"}{x.property ? `, ${x.property.address}` : ""}: {x.problem}</li>)}
              </ul>
            </div>
          )}
          {done.toCall > 0 && <CallToRenew pkg={pkg} embedded onChanged={onChanged} />}
        </>
      )}
    </div>
  );
}

type BulkRow = {
  enrollmentId: string; customer: { id: string; name: string }; property: { id: string; address: string }; kind: PackagePriceChange;
  paused: boolean; toCall: boolean; levelBilling: boolean; prepaid: boolean;
  rounds: { roundId: string; name: string; toldFromCents: number; toldToCents: number }[];
  comingFromCents: number; comingToCents: number; renewsFromCents: number; renewsToCents: number;
};
type ToldHow = "email" | "text" | "both" | "none";
type BulkPreview = {
  rows: BulkRow[];
  skipped: { enrollmentId: string; customer: { id: string; name: string }; property: { id: string; address: string }; reason: string }[];
  notice: { texting: boolean; email: boolean; how: Record<string, { how: ToldHow; why: string | null }>; sample: { name: string; subject: string; email: string; text: string } | null };
};
type PriceRun = {
  id: string; at: string; by: string | null; kind: PackagePriceChange; changeBy: "percent" | "amount"; value: number; roundTo: number; roundNames: string[] | null;
  properties: number; rounds: number; workOrders: number;
  notice: { subject: string; waiting: number; held: number; sent: number; skipped: number; failed: number; notSent: { customer: { id: string; name: string }; detail: string | null }[] } | null;
};
/** A change across a package in a few words: "Raised 5% from next season, rounded to the nearest 25¢". */
const runText = (r: PriceRun) =>
  `${r.value < 0 ? "Lowered" : "Raised"} ${r.changeBy === "percent" ? `${Math.abs(r.value)}%` : `${formatMoney(Math.abs(r.value))} a round`} ${PACKAGE_PRICE_CHANGE_LABELS[r.kind].toLowerCase()}`
  + `${r.roundTo !== 1 ? `, rounded to ${PRICE_ROUNDING_LABELS[r.roundTo]}` : ""}${r.roundNames?.length ? ` (${r.roundNames.join(", ")} only)` : ""}`;
const fromTo = (a: number, b: number) => (a === b ? <span className="muted">{formatMoney(a)}</span> : <>{formatMoney(a)} → <strong>{formatMoney(b)}</strong></>);
const TOLD: Record<ToldHow, string> = { email: "Email", text: "Text", both: "Email and text", none: "Not sent" };
const sampleBox = { whiteSpace: "pre-wrap", border: "1px solid var(--border)", borderRadius: 8, padding: 10, fontSize: 13, margin: 0 } as const;

/**
 * One price change for every property on a package: a percentage or an amount a round, from now on, from next season
 * or for this season only. It shows who would change first; telling the customers is a box to tick, off to start with.
 */
function ChangePackagePrices({ pkg, onClose }: { pkg: Package; onClose: () => void }) {
  const all = pkg.rounds.filter((r) => r.id);
  const [kind, setKind] = useState<PackagePriceChange>("renewal");
  const [up, setUp] = useState(true);
  const [amount, setAmount] = useState("");
  const [unit, setUnit] = useState<"percent" | "amount">("percent");
  const [roundTo, setRoundTo] = useState(1);
  const [roundIds, setRoundIds] = useState<string[]>(() => all.map((r) => r.id!));
  const [plan, setPlan] = useState<BulkPreview | null>(null);
  const [ticked, setTicked] = useState<Set<string>>(new Set());
  const [tell, setTell] = useState(false);
  const [wording, setWording] = useState<PriceNotice>(() => defaultPriceNotice("renewal"));
  const [edited, setEdited] = useState(false);
  const [sample, setSample] = useState<BulkPreview["notice"]["sample"]>(null);
  const [done, setDone] = useState<{ id: string; properties: number; rounds: number; workOrders: number; notifying: boolean; kind: PackagePriceChange } | null>(null);
  const look = useAction();
  const show = useAction();
  const save = useAction();
  const runs = useApi<{ items: PriceRun[] }>(`/packages/${pkg.id}/price-runs`);
  const polls = useRef(0);

  const n = unit === "percent" ? Number(amount) : toCents(amount);
  const ready = amount.trim() !== "" && Number.isFinite(n) && n > 0 && roundIds.length > 0;
  const body = { kind, by: unit, value: (up ? 1 : -1) * n, roundTo, ...(roundIds.length < all.length ? { roundIds } : {}) };
  // Anything about the change itself, changed: the list below is of the old one, so it goes.
  const again = () => { setPlan(null); setSample(null); setDone(null); look.setError(null); save.setError(null); };
  const pick = (k: PackagePriceChange) => { setKind(k); if (!edited) setWording(defaultPriceNotice(k)); again(); };
  const word = (patch: Partial<PriceNotice>) => { setWording((w) => ({ ...w, ...patch })); setEdited(true); setSample(null); };

  const rows = plan?.rows ?? [];
  const mine = rows.filter((r) => ticked.has(r.enrollmentId));
  const ids = mine.map((r) => r.enrollmentId);
  const sum = (of: (r: BulkRow) => number) => mine.reduce((s, r) => s + of(r), 0);
  const told = (customerId: string) => plan?.notice.how[customerId] ?? { how: "none" as ToldHow, why: null };
  const custs = [...new Set(mine.map((r) => r.customer.id))];
  const byEmail = custs.filter((c) => told(c).how === "email" || told(c).how === "both").length;
  const byText = custs.filter((c) => told(c).how === "text" || told(c).how === "both").length;
  const unreached = custs.filter((c) => told(c).how === "none").length;
  const tick = (id: string, on: boolean) => { setTicked((t) => { const s = new Set(t); if (on) s.add(id); else s.delete(id); return s; }); setSample(null); };

  const preview = `/packages/${pkg.id}/prices/preview`;
  const find = () => look.run(async () => {
    const p = await api<BulkPreview>(preview, { body });
    setPlan(p);
    setTicked(new Set(p.rows.map((r) => r.enrollmentId)));
    setSample(null);
    setDone(null);
  });
  const showSample = () => show.run(async () => setSample((await api<BulkPreview>(preview, { body: { ...body, enrollmentIds: ids, notify: wording } })).notice.sample));
  const submit = () => {
    const reached = custs.length - unreached;
    const words = !tell ? " Nothing is sent to the customers."
      : ` ${plural(reached, "customer")} ${reached === 1 ? "is" : "are"} told now${unreached ? `; ${unreached} can't be reached and ${unreached === 1 ? "is" : "are"} listed afterwards for you to call` : ""}.`;
    if (!confirm(`Change prices for ${plural(mine.length, "property", "properties")} on ${pkg.name}, ${PACKAGE_PRICE_CHANGE_LABELS[kind].toLowerCase()}?${words}`)) return;
    save.run(async () => {
      const r = await api<{ id: string; properties: number; rounds: number; workOrders: number; notifying: boolean }>(`/packages/${pkg.id}/prices`, { body: { ...body, enrollmentIds: ids, ...(tell ? { notify: wording } : {}) } });
      setDone({ ...r, kind });
      setPlan(null);
      setSample(null);
      setTell(false);
      setAmount("");
      polls.current = 0;
      await runs.reload();
    });
  };
  // While notices are going out, the record below is read again every few seconds.
  const going = (runs.data?.items ?? []).some((r) => r.notice && r.notice.waiting - r.notice.held > 0);
  useEffect(() => {
    if (!going || polls.current >= 60) return;
    const t = setTimeout(() => { polls.current += 1; runs.reload(); }, 3000);
    return () => clearTimeout(t);
  }, [going, runs.data]); // eslint-disable-line react-hooks/exhaustive-deps

  const items = runs.data?.items ?? [];
  return (
    <div className="card stack" style={{ marginTop: 12, border: "1px solid var(--border)" }} aria-label={`Change prices on ${pkg.name}`} data-bulk-prices data-lkey="change-prices">
      <div className="row" style={{ justifyContent: "space-between" }}>
        <h3 style={{ margin: 0 }}>Change prices: {pkg.name}</h3>
        <button type="button" className="btn" onClick={onClose}>Close</button>
      </div>
      <p className="muted" style={{ margin: 0 }}>One change for every property on this package. Each property&apos;s own price for a round is raised or lowered, so a property that pays more or less than the others keeps its difference. You see who changes, and by how much, before anything is changed.</p>
      <form className="stack" onSubmit={(ev) => { ev.preventDefault(); if (ready) find(); }}>
        <div className="stack" role="radiogroup" aria-label="When the change starts" style={{ gap: 6 }}>
          <label className="check"><input type="radio" name={`bulk-kind-${pkg.id}`} checked={kind === "renewal"} onChange={() => pick("renewal")} /> <span><strong>From next season</strong>: what each property renews at. This season&apos;s rounds and work orders stay as they are.</span></label>
          <label className="check"><input type="radio" name={`bulk-kind-${pkg.id}`} checked={kind === "permanent"} onChange={() => pick("permanent")} /> <span><strong>From now on</strong>: this season&apos;s rounds still to come take it, and so does every renewal.</span></label>
          <label className="check"><input type="radio" name={`bulk-kind-${pkg.id}`} checked={kind === "temporary"} onChange={() => pick("temporary")} /> <span><strong>This season only</strong>: the rounds still to come take it; at renewal each goes back to its regular price.</span></label>
        </div>
        <div className="row" style={{ flexWrap: "wrap", gap: 8, alignItems: "center" }}>
          <select aria-label="Raise or lower" value={up ? "up" : "down"} onChange={(ev) => { setUp(ev.target.value === "up"); again(); }} style={{ width: "auto" }}><option value="up">Raise</option><option value="down">Lower</option></select>
          <span>every round by</span>
          <input aria-label="How much" inputMode="decimal" placeholder={unit === "percent" ? "5" : "2.00"} value={amount} onChange={(ev) => { setAmount(ev.target.value); again(); }} style={{ width: 90 }} />
          <select aria-label="Percent or dollars" value={unit} onChange={(ev) => { setUnit(ev.target.value as "percent" | "amount"); again(); }} style={{ width: "auto" }}><option value="percent">%</option><option value="amount">$ a round</option></select>
          <label className="row" style={{ gap: 6 }}>rounded to
            <select aria-label="Round each new price to" value={roundTo} onChange={(ev) => { setRoundTo(Number(ev.target.value)); again(); }} style={{ width: "auto" }}>{PRICE_ROUNDINGS.map((r) => <option key={r} value={r}>{PRICE_ROUNDING_LABELS[r]}</option>)}</select>
          </label>
        </div>
        {all.length > 1 && (
          <div className="row" style={{ flexWrap: "wrap", gap: "4px 14px" }} role="group" aria-label="Which rounds">
            <span className="muted">Rounds:</span>
            {all.map((r) => (
              <label key={r.id} className="check"><input type="checkbox" checked={roundIds.includes(r.id!)} onChange={(ev) => { setRoundIds((x) => (ev.target.checked ? [...x, r.id!] : x.filter((y) => y !== r.id))); again(); }} /> {r.name}</label>
            ))}
          </div>
        )}
        <p className="muted" style={{ margin: 0, fontSize: 13 }}>Worked from each property&apos;s regular price for the round. A round priced at $0.00 is left alone, and so is a round that&apos;s already started, done or invoiced this season (a change from now on still sets what it renews at).</p>
        <ErrorBox error={look.error} />
        {!plan && <div className="row"><button className="btn primary" disabled={!ready || look.busy}>{look.busy ? "Looking…" : "Show who changes"}</button></div>}
      </form>
      {done && (
        <p className="notice" role="status" style={{ margin: 0 }}>
          {pkg.name}: prices changed for {plural(done.properties, "property", "properties")} ({plural(done.rounds, "round")}) {PACKAGE_PRICE_CHANGE_LABELS[done.kind].toLowerCase()}. {done.kind === "renewal" ? "This season's work orders stay as they are." : `${plural(done.workOrders, "work order")} updated.`}
          {done.notifying ? " The notices are going out now: how they went is under Price changes so far, below." : " Nothing was sent to the customers."}
        </p>
      )}
      {plan && !rows.length && <p className="notice warn" style={{ margin: 0 }}>No property on this package would get a different price.</p>}
      {plan && rows.length > 0 && (
        <>
          <div data-price-totals>
            <strong>{plural(mine.length, "property", "properties")}</strong> of {plural(custs.length, "customer")} {mine.length === 1 ? "changes" : "change"}.
            {kind !== "renewal" && <> This season, still to come: {fromTo(sum((r) => (r.toCall ? 0 : r.comingFromCents)), sum((r) => (r.toCall ? 0 : r.comingToCents)))}.</>}
            {kind !== "temporary" && <> A season at renewal: {fromTo(sum((r) => r.renewsFromCents), sum((r) => r.renewsToCents))}.</>}
          </div>
          <div className="tablewrap" style={{ maxHeight: 440, overflowY: "auto" }}>
            <table data-price-plan>
              <thead><tr>
                <th style={{ width: 28 }}><input type="checkbox" aria-label="Every property" checked={mine.length === rows.length} onChange={(ev) => { setTicked(new Set(ev.target.checked ? rows.map((r) => r.enrollmentId) : [])); setSample(null); }} /></th>
                <th>Customer</th><th>Property</th><th>This season, still to come</th><th>Renews at, a season</th>{tell && <th>Told by</th>}
              </tr></thead>
              <tbody>{rows.map((r) => {
                const on = ticked.has(r.enrollmentId);
                const t = told(r.customer.id);
                return (
                  <tr key={r.enrollmentId} style={{ opacity: on ? 1 : 0.55 }} title={r.rounds.map((x) => `${x.name}: ${formatMoney(x.toldFromCents)} → ${formatMoney(x.toldToCents)}`).join("\n")}>
                    <td><input type="checkbox" aria-label={`Change ${r.customer.name}, ${r.property.address}`} checked={on} onChange={(ev) => tick(r.enrollmentId, ev.target.checked)} /></td>
                    <td><Link href={`/customers/${r.customer.id}`}>{r.customer.name}</Link></td>
                    <td>
                      <Link href={`/properties/${r.property.id}`}>{r.property.address}</Link>
                      {r.paused && <span className="badge warn" style={{ marginLeft: 6 }} title="Paused: its rounds on hold take the price, and go back on the waiting list when it's resumed">Paused</span>}
                      {r.toCall && <span className="badge" style={{ marginLeft: 6 }} title="Its season is over and it's waiting on a call about renewing: only what it renews at changes">To call</span>}
                      {r.levelBilling && <span className="badge lb" style={{ marginLeft: 6 }} title="Billed by a level billing agreement: the amount billed each month doesn't change">Level billing</span>}
                      {r.prepaid && <span className="badge" style={{ marginLeft: 6 }} title="Has a prepayment for this package with money left: what was prepaid isn't changed or refunded">Prepaid</span>}
                    </td>
                    <td>{r.toCall ? <span className="muted">Season over</span> : fromTo(r.comingFromCents, r.comingToCents)}</td>
                    <td>{fromTo(r.renewsFromCents, r.renewsToCents)}</td>
                    {tell && <td>{t.how === "none" ? <span className="warn-text">Not sent: {t.why ?? "can't be reached"}</span> : TOLD[t.how]}</td>}
                  </tr>
                );
              })}</tbody>
            </table>
          </div>
          {plan.skipped.length > 0 && (
            <details className="package-fold" data-price-skipped>
              <summary>{plural(plan.skipped.length, "property", "properties")} on the package not changed</summary>
              <ul className="package-lines">
                {plan.skipped.map((x) => <li key={x.enrollmentId}><Link href={`/customers/${x.customer.id}`}>{x.customer.name}</Link>, {x.property.address}: {x.reason}</li>)}
              </ul>
            </details>
          )}
          <label className="check"><input type="checkbox" checked={tell} onChange={(ev) => { setTell(ev.target.checked); setSample(null); }} /> <span><strong>Tell the customers about it</strong>. Leave this unticked and nothing is sent.</span></label>
          {tell && (
            <div className="stack" data-price-notice style={{ borderLeft: "3px solid var(--border)", paddingLeft: 12 }}>
              {!plan.notice.email && !plan.notice.texting && <p className="notice warn" style={{ margin: 0 }}>Email isn&apos;t set up on this server and texting isn&apos;t connected, so nothing can be sent. The prices can still be changed.</p>}
              <p className="muted" style={{ margin: 0 }} data-price-reach>
                Each customer gets one notice, by their preferred contact, listing each of their properties with its old and new price.
                Of {plural(custs.length, "customer")}: {byEmail} by email, {byText} by text{unreached ? <>, and <strong>{unreached} can&apos;t be reached</strong> (they&apos;re listed afterwards for you to call)</> : null}.
                A text goes out between 9 AM and 6 PM; one made later waits for the morning.
              </p>
              <label>Email subject<input maxLength={200} value={wording.subject} onChange={(ev) => word({ subject: ev.target.value })} /></label>
              <label>Message above the prices<textarea rows={4} maxLength={4000} value={wording.intro} onChange={(ev) => word({ intro: ev.target.value })} /></label>
              <label>Message below the prices<textarea rows={3} maxLength={4000} value={wording.outro} onChange={(ev) => word({ outro: ev.target.value })} /></label>
              <label>Text message (a line for each property, with its old and new price, is added after it)<textarea rows={2} maxLength={600} value={wording.text} onChange={(ev) => word({ text: ev.target.value })} /></label>
              <p className="muted" style={{ margin: 0, fontSize: 13 }}>Tags you can use: {PRICE_NOTICE_TAGS.map((t) => `{{${t}}}`).join("  ")}</p>
              <ErrorBox error={show.error} />
              <div className="row">
                <button type="button" className="btn" disabled={show.busy || !mine.length} onClick={showSample}>{show.busy ? "Loading…" : sample ? "Show the sample again" : "Show a sample"}</button>
                {edited && <button type="button" className="linkbtn" onClick={() => { setWording(defaultPriceNotice(kind)); setEdited(false); setSample(null); }}>Back to the wording it started with</button>}
              </div>
              {sample && (
                <div className="stack" data-price-sample style={{ gap: 6 }}>
                  <strong>As {sample.name} would get it</strong>
                  <div className="muted" style={{ fontSize: 13 }}>By email. Subject: {sample.subject}</div>
                  <pre style={sampleBox}>{sample.email}</pre>
                  <div className="muted" style={{ fontSize: 13 }}>By text</div>
                  <pre style={sampleBox}>{sample.text}</pre>
                </div>
              )}
            </div>
          )}
          <ErrorBox error={save.error} />
          <div className="row">
            <button type="button" className="btn primary" disabled={save.busy || !mine.length} onClick={submit}>{save.busy ? "Changing…" : `Change prices for ${plural(mine.length, "property", "properties")}${tell ? " and tell the customers" : ""}`}</button>
            <button type="button" className="btn" onClick={onClose}>Cancel</button>
          </div>
        </>
      )}
      <ErrorBox error={runs.error} />
      {items.length > 0 && (
        <details className="package-fold" data-price-runs open={!!done}>
          <summary>Price changes so far ({items.length})</summary>
          <ul className="package-lines">
            {items.map((r) => (
              <li key={r.id}>
                <span className="muted">{fmtDate(String(r.at).slice(0, 10))}{r.by ? ` · ${r.by}` : ""} · </span>
                <strong style={{ fontWeight: 600 }}>{runText(r)}</strong>: {plural(r.properties, "property", "properties")}, {plural(r.rounds, "round")}{r.kind === "renewal" ? "" : `, ${plural(r.workOrders, "work order")} updated`}.
                {r.notice ? (
                  <>
                    {" "}Customers told: {r.notice.sent} sent
                    {r.notice.waiting - r.notice.held > 0 ? `, ${r.notice.waiting - r.notice.held} going out now` : ""}
                    {r.notice.held > 0 ? `, ${r.notice.held} by text waiting for 9 AM to 6 PM` : ""}
                    {r.notice.notSent.length > 0 ? `, ${r.notice.notSent.length} not sent:` : "."}
                    {r.notice.notSent.length > 0 && (
                      <ul style={{ margin: "2px 0 4px", paddingLeft: 18 }}>
                        {r.notice.notSent.map((x) => <li key={x.customer.id}><Link href={`/customers/${x.customer.id}`}>{x.customer.name}</Link>{x.detail ? `: ${x.detail}` : ""}</li>)}
                      </ul>
                    )}
                  </>
                ) : " Customers weren't told."}
              </li>
            ))}
          </ul>
        </details>
      )}
    </div>
  );
}

/** The properties on a package whose season is over, waiting on a call: renew each at last season's prices, or not. */
function CallToRenew({ pkg, embedded, onClose, onChanged }: { pkg: Package; embedded?: boolean; onClose?: () => void; onChanged: () => void }) {
  const detail = useApi<{ properties: OnPackage[] }>(`/packages/${pkg.id}`);
  const [note, setNote] = useState<string | null>(null);
  const act = useAction();
  const rows = (detail.data?.properties ?? []).filter((x) => x.callToRenew);
  const decide = (x: OnPackage, renew: boolean) => act.run(async () => {
    if (renew) {
      const r = await api<{ created: number; packageName: string }>(`/packages/enrollments/${x.id}/renew`, { method: "POST" });
      setNote(`${x.customer.name} renewed: ${plural(r.created, "round")} on the waiting list.`);
    } else {
      await api(`/packages/enrollments/${x.id}/no-renew`, { method: "POST" });
      setNote(`${x.customer.name} isn't renewing: off the list, and set to Do not renew.`);
    }
    await detail.reload();
    onChanged();
  });
  const body = (
    <>
      <p className="muted" style={{ margin: 0 }}>Their season is over and they weren&apos;t renewed automatically (Call to renew, paused, or something in the way). Call each one: <strong>Renew</strong> puts them on next season at last season&apos;s rounds and prices.</p>
      {note && <p className="notice" role="status" style={{ margin: 0 }}>{note}</p>}
      <ErrorBox error={act.error ?? detail.error} />
      {rows.length ? (
        <div className="tablewrap">
          <table>
            <thead><tr><th>Customer</th><th>Phone</th><th>Property</th><th>Set to</th><th style={{ textAlign: "right" }}>Last season</th><th /></tr></thead>
            <tbody>{rows.map((x) => (
              <tr key={x.id}>
                <td><Link href={`/customers/${x.customer.id}`}>{x.customer.name}</Link></td>
                <td>{x.customer.phone ? <a href={`tel:${x.customer.phone}`}>{formatPhone(x.customer.phone)}</a> : <span className="muted">—</span>}</td>
                <td><Link href={`/properties/${x.property.id}`}>{x.property.address}</Link></td>
                <td>{PACKAGE_RENEWAL_LABELS[x.renewal] ?? x.renewal}</td>
                <td style={{ textAlign: "right" }}>{formatMoney(x.totalCents)}</td>
                <td className="row nowrap">
                  <button type="button" className="btn primary" disabled={act.busy} onClick={() => decide(x, true)}>Renew</button>
                  <button type="button" className="btn" disabled={act.busy} onClick={() => confirm(`${x.customer.name} isn't renewing ${pkg.name}? They come off the list.`) && decide(x, false)}>Not renewing</button>
                </td>
              </tr>
            ))}</tbody>
          </table>
        </div>
      ) : detail.data ? <p className="muted" style={{ margin: 0 }}>Nobody left to call.</p> : null}
    </>
  );
  if (embedded) return <div className="stack"><h3 style={{ margin: "8px 0 0", fontSize: 15 }}>To Call About Renewing</h3>{body}</div>;
  return (
    <div className="card stack" style={{ marginTop: 12, border: "1px solid var(--border)" }} aria-label={`${pkg.name}: to call about renewing`}>
      <div className="row" style={{ justifyContent: "space-between" }}>
        <h3 style={{ margin: 0 }}>{pkg.name}: To Call About Renewing</h3>
        {onClose && <button type="button" className="btn" onClick={onClose}>Close</button>}
      </div>
      {body}
    </div>
  );
}

/** `key`: the row's own, so it can be dragged (an existing round's id; a new one's made up). */
type RoundDraft = { key: string; id?: string; name: string; serviceTypeId: string; startDate: string; endDate: string; minDays: string; hours: string; price: string; notes: string; showNotes: boolean };
let draftKeys = 0;
const roundDraft = (r?: PackageRound): RoundDraft => ({
  key: r?.id ?? `new-${++draftKeys}`, id: r?.id, name: r?.name ?? "", serviceTypeId: r?.serviceTypeId ?? "", startDate: r?.startDate ?? "", endDate: r?.endDate ?? "", minDays: r?.minDays != null ? String(r.minDays) : "",
  hours: r?.budgetedHours != null ? String(r.budgetedHours) : "", price: r?.unitPriceCents != null ? dollars(r.unitPriceCents) : "", notes: r?.notes ?? "", showNotes: !!r?.notes,
});

function PackageForm({ pkg, onDone }: { pkg: Package | null; onDone: () => void }) {
  const services = useServices(false);
  const all = useServices(true);
  const [name, setName] = useState(pkg?.name ?? "");
  const [description, setDescription] = useState(pkg?.description ?? "");
  const [renewalDate, setRenewalDate] = useState(pkg?.renewalDate ?? "");
  const [lawnArea, setLawnArea] = useState<string>(pkg?.lawnArea ?? "");
  const [active, setActive] = useState(pkg?.active ?? true);
  const [rounds, setRounds] = useState<RoundDraft[]>(pkg?.rounds.length ? pkg.rounds.map(roundDraft) : [roundDraft()]);
  const [moved, setMoved] = useState<number | null>(null);
  const save = useAction();
  const del = useAction();
  const setRound = (i: number, patch: Partial<RoundDraft>) => setRounds((rs) => rs.map((r, j) => (j === i ? { ...r, ...patch } : r)));
  // Rounds are dragged into order (the order they're listed and made in); it's kept when the package is saved.
  const drag = useDragOrder(rounds.map((r) => r.key), (keys) => setRounds((rs) => keys.map((k) => rs.find((r) => r.key === k)!).filter(Boolean)));
  /** The ↓ buttons: this row's value for every round below it. */
  const fillDown = (i: number, key: "minDays" | "hours" | "price") => setRounds((rs) => rs.map((r, j) => (j > i ? { ...r, [key]: rs[i][key] } : r)));
  // A round's service that has since been made inactive still shows in its own box.
  // Rounds are services (products are sold by the unit on work orders, estimates and invoices).
  const choices = (id: string) => [...services.list.filter((s) => s.kind !== "product"), ...all.list.filter((s) => s.id === id && !services.list.some((x) => x.id === id && x.kind !== "product"))];
  return (
    <form className="stack todo-form" onSubmit={(e) => {
      e.preventDefault();
      save.run(async () => {
        const body = {
          name, description, renewalDate, lawnArea: lawnArea || null, active,
          rounds: rounds.filter((r) => r.name.trim() || r.serviceTypeId).map((r) => ({
            id: r.id, name: r.name.trim(), serviceTypeId: r.serviceTypeId, startDate: r.startDate, endDate: r.endDate, minDays: r.minDays.trim() === "" ? null : Number(r.minDays),
            budgetedHours: r.hours.trim() === "" ? null : Number(r.hours), unitPriceCents: r.price.trim() === "" ? null : toCents(r.price), notes: r.notes,
          })),
        };
        if (pkg) {
          const r = await api<{ updatedWorkOrders: number }>(`/packages/${pkg.id}`, { method: "PUT", body });
          if (r.updatedWorkOrders) { setMoved(r.updatedWorkOrders); return; }
        } else await api("/packages", { body });
        onDone();
      });
    }}>
      <div className="formgrid">
        <label>Package name *<input required maxLength={120} value={name} onChange={(e) => setName(e.target.value)} placeholder="Eco Lawn Service" /></label>
        <label>Description (optional)<input maxLength={1000} value={description} onChange={(e) => setDescription(e.target.value)} placeholder="Weed control & fertilization, 6 rounds" /></label>
        <label title="When this season ends: you're reminded 30 days before it to renew the package for next season">Renewal date<input type="date" value={renewalDate} onChange={(e) => setRenewalDate(e.target.value)} /></label>
        <label title="Where every round of this package is done, whatever its service says. Blank: each round goes by its service (flea & tick: the back yard), then the property's Where to treat.">Where to treat
          <select value={lawnArea} onChange={(e) => setLawnArea(e.target.value)}>
            <option value="">Each service&apos;s own, then the property&apos;s</option>
            {YARDS.filter((y) => y !== "whole").map((y) => <option key={y} value={y}>{YARD_LABELS[y]} (every round)</option>)}
          </select>
        </label>
      </div>
      <div className="tablewrap">
        <table className="invoice-lines package-rounds">
          <thead><tr>
            <th className="drag-col" aria-label="Order" />
            <th style={{ minWidth: 150 }}>Round</th><th style={{ minWidth: 170 }}>Service</th><th>Start</th><th>End</th>
            <th style={{ width: 96 }} title="At least this many days after the property's last service">Min. days</th>
            <th style={{ width: 96 }} title="Budgeted hours on the round's work order, used until the property has a timed visit of this service (then its real times). Blank: worked out from the lawn's size">Hours</th>
            <th style={{ width: 150 }} title="Blank: the service's price for each property's lawn">Rate</th><th style={{ width: 80 }} />
          </tr></thead>
          <tbody ref={drag.box}>{drag.sorted(rounds, (r) => r.key).map((r) => {
            const i = rounds.indexOf(r);
            const s = all.list.find((x) => x.id === r.serviceTypeId);
            const n = i + 1;
            const down = (key: "minDays" | "hours" | "price", what: string) => i < rounds.length - 1 && r[key].trim() !== "" && (
              <button type="button" className="btn fill-down" title={`Use this ${what} for every round below`} aria-label={`Use round ${n}'s ${what} for every round below`} onClick={() => fillDown(i, key)}>↓</button>
            );
            return (
              <Fragment key={r.key}>
                <tr {...drag.row(r.key)}>
                  <td className="drag-col"><Grip drag={drag} id={r.key} name={r.name || `Round ${n}`} /></td>
                  <td><input aria-label={`Round ${n} name`} required={!!r.serviceTypeId} maxLength={120} value={r.name} onChange={(e) => setRound(i, { name: e.target.value })} placeholder="Early Spring" /></td>
                  <td>
                    <select aria-label={`Round ${n} service`} required value={r.serviceTypeId} onChange={(e) => {
                      const svc = all.list.find((x) => x.id === e.target.value);
                      setRound(i, { serviceTypeId: e.target.value, name: r.name.trim() ? r.name : svc?.name ?? "" });
                    }}>
                      <option value="">Pick a service…</option>
                      {choices(r.serviceTypeId).map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}
                    </select>
                  </td>
                  <td><input aria-label={`Round ${n} start`} type="date" required value={r.startDate} onChange={(e) => setRound(i, { startDate: e.target.value })} /></td>
                  <td><input aria-label={`Round ${n} end`} type="date" required min={r.startDate || undefined} value={r.endDate} onChange={(e) => setRound(i, { endDate: e.target.value })} /></td>
                  <td><div className="row nowrap"><input aria-label={`Round ${n} minimum days`} inputMode="numeric" placeholder="0" value={r.minDays} onChange={(e) => setRound(i, { minDays: e.target.value })} />{down("minDays", "minimum days")}</div></td>
                  <td><div className="row nowrap"><input aria-label={`Round ${n} budgeted hours`} inputMode="decimal" placeholder="Auto" value={r.hours} onChange={(e) => setRound(i, { hours: e.target.value })} />{down("hours", "hours")}</div></td>
                  <td>
                    <div className="row nowrap"><input aria-label={`Round ${n} rate`} inputMode="decimal" placeholder={s ? PRICING_LABELS[s.pricing as PricingKind] ?? "Price list" : "Price list"} value={r.price} onChange={(e) => setRound(i, { price: e.target.value })}
                      title={s ? `${PRICING_LABELS[s.pricing as PricingKind] ?? ""}: ${(PRICING_DEFINITIONS[s.pricing as PricingKind] ?? "").toLowerCase()}. Leave it blank to price each property's lawn this way, or type a rate for every property.` : undefined} />{down("price", "rate")}</div>
                  </td>
                  <td>
                    <div className="row nowrap">
                      <button type="button" className="btn" title="Notes for the crew, on this round's work orders" aria-label={`Round ${n} notes`} aria-expanded={r.showNotes} onClick={() => setRound(i, { showNotes: !r.showNotes })}><Icon name="messages" size={14} /></button>
                      <button type="button" className="btn" aria-label={`Remove round ${n}`} onClick={() => setRounds((rs) => (rs.length > 1 ? rs.filter((_, j) => j !== i) : [roundDraft()]))}>✕</button>
                    </div>
                  </td>
                </tr>
                {r.showNotes && (
                  <tr><td /><td colSpan={8}><input aria-label={`Round ${n} notes for the crew`} maxLength={2000} value={r.notes} onChange={(e) => setRound(i, { notes: e.target.value })} placeholder={`Notes for the crew on ${r.name || "this round"} (goes on its work orders)`} /></td></tr>
                )}
              </Fragment>
            );
          })}</tbody>
        </table>
      </div>
      <div>
        {/* A new round starts from the one above: same service, minimum days, hours and rate. */}
        <button type="button" className="btn" onClick={() => setRounds((rs) => { const last = rs[rs.length - 1]; return [...rs, { ...roundDraft(), serviceTypeId: last?.serviceTypeId ?? "", minDays: last?.minDays ?? "", hours: last?.hours ?? "", price: last?.price ?? "" }]; })}><Icon name="plus" size={14} /> Add round</button>
      </div>
      <p className="muted" style={{ margin: 0 }}>A round is on the waiting list from its start date and due by its end date. Leave the rate blank to price it for each property&apos;s lawn from the price list. Drag a round by its handle to change the order.</p>
      <label className="check"><input type="checkbox" checked={active} onChange={(e) => setActive(e.target.checked)} /> Active (an inactive package can&apos;t be put on more properties; the ones already on it keep running)</label>
      <ErrorBox error={save.error || del.error} />
      {moved != null && <p className="notice" role="status">Saved. {moved} work order{moved === 1 ? "" : "s"} still on the waiting list {moved === 1 ? "was" : "were"} updated to match (dates, name, service, notes or hours). Ones already scheduled, done or invoiced were left alone, and prices stay as they are. <button type="button" className="btn" onClick={onDone}>Done</button></p>}
      <div className="row">
        <button className="btn primary" disabled={save.busy}>{save.busy ? "Saving…" : pkg ? "Save package" : "Add package"}</button>
        <button type="button" className="btn" onClick={onDone}>Cancel</button>
        {pkg && <button type="button" className="btn danger" style={{ marginLeft: "auto" }} disabled={del.busy}
          onClick={() => confirm(`Delete the ${pkg.name} package? It goes to the Recycle Bin, where the owner can put it back.`) && del.run(async () => { await api(`/packages/${pkg.id}`, { method: "DELETE" }); onDone(); })}>Delete</button>}
      </div>
      {pkg && <PropertiesOnPackage packageId={pkg.id} />}
    </form>
  );
}

/** Under the package form: who's on it. */
function PropertiesOnPackage({ packageId }: { packageId: string }) {
  const detail = useApi<{ properties: OnPackage[] }>(`/packages/${packageId}`);
  type Show = "active" | "pending" | "paused" | "call" | "ended" | "cancelled";
  const [show, setShow] = useState<Show>("active");
  const all = detail.data?.properties ?? [];
  const tab = (x: OnPackage): Show => (x.callToRenew ? "call" : x.status);
  const rows = all.filter((x) => tab(x) === show);
  const count = (s: Show) => all.filter((x) => tab(x) === s).length;
  const label = (s: Show) => (s === "call" ? "To call about renewing" : s === "ended" ? "Past seasons" : s === "pending" ? "Next season (prepaid)" : PROPERTY_PACKAGE_STATUS_LABELS[s]);
  if (!detail.data) return null;
  return (
    <div style={{ borderTop: "1px solid var(--border)", paddingTop: 12 }}>
      <h3 style={{ margin: 0, fontSize: 15 }}>Properties on This Package</h3>
      <div className="tabs" role="tablist" aria-label="Properties on this package" style={{ margin: "6px 0" }}>
        {(["active", "pending", "paused", "call", "ended", "cancelled"] as const).filter((s) => s === "active" || count(s) > 0).map((s) => <button key={s} type="button" role="tab" aria-selected={show === s} onClick={() => setShow(s)}>{label(s)} ({count(s)})</button>)}
      </div>
      {rows.length ? (
        <div className="tablewrap" style={{ maxHeight: 320, overflowY: "auto" }}>
          <table>
            <thead><tr><th>Customer</th><th>Property</th><th>MC</th><th>Renewal</th><th>Truck</th><th style={{ textAlign: "right" }}>Season</th></tr></thead>
            <tbody>{rows.map((x) => (
              <tr key={x.id}>
                <td><Link href={`/customers/${x.customer.id}`}>{x.customer.name}</Link>{x.season && (show === "ended" || show === "call") ? <span className="muted"> · {x.season}</span> : null}</td>
                <td><Link href={`/properties/${x.property.id}`}>{x.property.address}</Link></td>
                <td>{x.property.mapCode ?? <span className="muted">—</span>}</td>
                <td>{PACKAGE_RENEWAL_LABELS[x.renewal] ?? x.renewal}</td>
                <td>{x.crew?.name ?? <span className="muted">—</span>}</td>
                <td style={{ textAlign: "right" }}>{formatMoney(x.totalCents)}</td>
              </tr>
            ))}</tbody>
          </table>
        </div>
      ) : <p className="muted" style={{ margin: 0 }}>None.</p>}
    </div>
  );
}

// ---- A property's packages ----

type PropertyOption = { id: string; address: string; /** Its assigned truck (a new package starts on it). */ preferredCrewId?: string | null; mapCode?: string | null; lawnSqFt?: number | null; frontSqFt?: number | null; backSqFt?: number | null; otherSqFt?: number | null; custom?: Record<string, unknown> | null };
type RoundOnProperty = { roundId: string; name: string; service: string | null; startDate: string | null; endDate: string | null; minDays: number | null; included: boolean; quantity: number; /** This season's price, and the regular one (what it renews at). */ unitPriceCents: number | null; regularPriceCents?: number | null; budgetedHours: number | null; amountCents: number; visit: { invoiced?: boolean; id: string; number: number; status: string; date: string | null } | null;
  /** The size it's done on here (null: its service's own); `followsYard`: the package's yard choice applies to it. */ lawnArea?: string | null; followsYard?: boolean;
  /** Edit package: whether next season's gets it, when that differs (true: skipped this season only; false: kept now, skipped from next season). */
  renewsIncluded?: boolean | null };
type Enrollment = {
  id: string; propertyId: string; packageId: string | null; packageName: string; renewal: PackageRenewal; status: PropertyPackageStatus; notes: string | null; startedOn: string; crew: { id: string; name: string } | null;
  property: { id: string; address: string }; rounds: RoundOnProperty[]; totalCents: number; levelAgreementId?: string | null;
  /** The yard its lawn rounds are on: the entire lawn, the front or back yard only ("mixed" when they differ). */
  yard?: PackageYard | "mixed" | null;
  /** What "Follows the property" means here: the package's own area or the property's master. */
  inherited?: { lawnArea: string; source: "package" | "property" } | null;
  /** Renewal: its season (by its rounds' dates), waiting on a call, and the seasons before and after it. */
  season?: string | null; callToRenew?: boolean; renewedFromId?: string | null; renewedIntoId?: string | null;
  /** Why it was cancelled (asked for every time since December 2026; older ones have none). */
  cancelled?: { reason: string; effectiveDate: string; comment: string | null; by: string | null } | null;
  /** Its notes for the tech that haven't ended (Edit package → Notes for the tech). */
  techNotes?: number;
};
type Crew = { id: string; name: string; active: boolean };

/** This season's price isn't the regular one: a temporary price, or a round done before a permanent change. */
const offRegular = (r: RoundOnProperty) => r.regularPriceCents != null && r.unitPriceCents != null && r.regularPriceCents !== r.unitPriceCents;
/** Its price can still change this season: no work order (or only a cancelled one), or one that's waiting, scheduled or on hold, and not invoiced. */
const roundOpen = (r: RoundOnProperty) => !r.visit || r.visit.status === "cancelled" || ((r.visit.status === "open" || r.visit.status === "held") && !r.visit.invoiced);

/** Where a round stands for this property, in a few words. */
function roundStatus(e: Enrollment, r: RoundOnProperty, today: string) {
  if (!r.included) return "Not included";
  if (r.visit) {
    if (r.visit.status === "cancelled") return "Cancelled";
    if (r.visit.status === "held") return e.status === "paused" ? "On hold" : "On hold (its months went by while it was paused)";
    if (r.visit.status === "completed") return "Done";
    if (r.visit.status === "skipped") return "Skipped";
    if (r.visit.status === "on_site") return "On site";
    return r.visit.date ? `Scheduled ${fmtDate(r.visit.date)}` : "On the waiting list";
  }
  if (e.status === "cancelled") return "Cancelled";
  if (e.status === "pending") return "Goes on the waiting list when the package is renewed";
  if (roundMissed(r, today)) return "Missed";
  if (e.status === "ended") return "Not done";
  return e.status === "paused" ? "Paused" : "No work order";
}

/** The packages a property (or all of a customer's properties) is on: the ones running or paused, and the cancelled ones. */
export function usePackagesOn(q: { propertyId?: string; customerId?: string }) {
  const { can } = useAuth();
  const manager = can("manager", "customers");
  const list = useApi<{ today: string; items: Enrollment[] }>(!manager ? null : q.customerId ? `/packages/enrollments?customerId=${q.customerId}` : q.propertyId ? `/packages/enrollments?propertyId=${q.propertyId}` : null);
  const items = list.data?.items ?? [];
  // Current: running or paused, or a season that's over waiting on a call to renew. Past: cancelled, and seasons over.
  const isCurrent = (e: Enrollment) => e.status === "active" || e.status === "paused" || e.status === "pending" || !!e.callToRenew;
  return { manager, loaded: !!list.data, today: list.data?.today ?? "", current: items.filter(isCurrent), past: items.filter((e) => !isCurrent(e)), reload: list.reload };
}

/**
 * Those packages as cards (Edit package, Pause and Cancel on each). No card or heading of its own: it sits inside the
 * Work Orders box. `currentOnly`: just the running, paused and next-season ones (the box's All tab).
 */
export function PackageRows({ on, showProperty, currentOnly, onChanged }: { on: ReturnType<typeof usePackagesOn>; /** Say which property each is on (a customer with several). */ showProperty: boolean; currentOnly?: boolean; onChanged?: () => void }) {
  const [showPast, setShowPast] = useState(false);
  const [note, setNote] = useState<string | null>(null);
  // Pausing, cancelling or skipping a service changes the waiting list, so the work orders listed next to it change too.
  const changed = (msg?: string) => { on.reload(); setNote(msg ?? null); onChanged?.(); };
  const cards = (list: Enrollment[]) => <ul className="pkg-cards">{list.map((e) => <EnrollmentRow key={e.id} e={e} today={on.today} showProperty={showProperty} onChanged={changed} />)}</ul>;
  return (
    <>
      {note && <p className="notice" role="status" style={{ margin: "6px 0 0" }}>{note}</p>}
      {on.current.length > 0 && cards(on.current)}
      {!currentOnly && on.past.length > 0 && (
        <>
          <button className="btn" style={{ marginTop: 8 }} onClick={() => setShowPast(!showPast)}>{showPast ? "Hide" : "Show"} past seasons and cancelled packages ({on.past.length})</button>
          {showPast && cards(on.past)}
        </>
      )}
    </>
  );
}

/**
 * Add work order → Package Work Order: the property (known from its page, or picked from the customer's),
 * then the package and its rounds. Each round becomes a work order on the waiting list.
 */
export function PackageWorkOrder({ customer: given, propertyId, onCancel, onDone }: {
  customer?: { id: string; name: string } | null; propertyId?: string;
  onCancel: () => void; onDone: (added: { packageName: string; property: { id: string; address: string } }, created: number) => void;
}) {
  const [customer, setCustomer] = useState<{ id: string; name: string } | null>(given ?? null);
  // From a property's page: that property, whoever its bill-to is. Otherwise the customer's own properties.
  const one = useApi<any>(propertyId ? `/properties/${propertyId}` : null);
  const detail = useApi<any>(!propertyId && customer ? `/customers/${customer.id}` : null);
  const on = useApi<{ today: string; items: Enrollment[] }>(propertyId ? `/packages/enrollments?propertyId=${propertyId}` : customer ? `/packages/enrollments?customerId=${customer.id}` : null);
  const sizes = (p: any) => ({ mapCode: p.mapCode ?? null, lawnSqFt: p.lawnSqFt, frontSqFt: p.frontSqFt, backSqFt: p.backSqFt, otherSqFt: p.otherSqFt, custom: p.custom, preferredCrewId: p.preferredCrewId ?? null });
  const properties: PropertyOption[] = propertyId
    ? (one.data ? [{ id: one.data.id, address: formatAddress(one.data), ...sizes(one.data) }] : [])
    // A package's work orders are for the bill-to, so only the properties this customer pays for.
    : (detail.data?.properties ?? []).filter((p: any) => !p.endDate && p.status !== "cancelled" && p.role === "bill_to").map((p: any) => ({ id: p.id, address: [p.street, p.city].filter(Boolean).join(", "), ...sizes(p) }));
  const loading = propertyId ? !one.data && !one.error : !!customer && !detail.data && !detail.error;
  return (
    <div className="card stack">
      <h2 style={{ margin: 0 }}>New Package Work Order</h2>
      <p className="muted" style={{ margin: 0 }}>A package is a season of rounds. Each round you include becomes a work order on the waiting list, eligible from the round&apos;s start date and due by its end.</p>
      {propertyId ? (
        one.data && <div><span className="todo-label">Property</span><div><strong>{formatAddress(one.data)}</strong></div></div>
      ) : customer ? (
        <div className="stack" style={{ gap: 4 }}>
          <span className="todo-label">Customer *</span>
          <div className="row"><strong>{customer.name}</strong><button type="button" className="linkbtn" onClick={() => setCustomer(null)}>Change</button></div>
        </div>
      ) : (
        <>
          <CustomerPicker label="Customer *" onPick={(c) => setCustomer({ id: c.id, name: c.name })} />
          <div className="row"><button type="button" className="btn" onClick={onCancel}>Cancel</button></div>
        </>
      )}
      <ErrorBox error={one.error ?? detail.error ?? on.error} />
      {loading && <p className="muted" style={{ margin: 0 }}>Loading…</p>}
      {!loading && (propertyId || customer) && !properties.length && !(one.error ?? detail.error) && (
        <>
          <p className="warn-text" style={{ margin: 0 }}>{customer?.name ?? "This customer"} isn&apos;t the bill-to on an active property, so there&apos;s nowhere to put a package. Add a property on their page first.</p>
          <div className="row"><button type="button" className="btn" onClick={onCancel}>Cancel</button></div>
        </>
      )}
      {properties.length > 0 && on.data && (
        <AddPackage key={propertyId ?? customer?.id} properties={properties} taken={on.data.items.filter((e) => e.status === "active" || e.status === "paused")} today={on.data.today} onClose={onCancel} onDone={onDone} />
      )}
    </div>
  );
}

/** A package's services at the property in a line: what's to do and done, what's skipped at this property, and its notes for the tech. */
function servicesSummary(e: Enrollment, today: string) {
  const inc = e.rounds.filter((r) => r.included);
  const done = inc.filter((r) => r.visit && (r.visit.status === "completed" || r.visit.status === "skipped")).length;
  const missed = inc.filter((r) => (!r.visit || r.visit.status === "cancelled") && e.status !== "pending" && roundMissed(r, today)).length;
  const left = inc.length - done - missed;
  const skipped = e.rounds.filter((r) => !r.included && !r.renewsIncluded).map((r) => r.name);
  const skippedOnce = e.rounds.filter((r) => !r.included && r.renewsIncluded).map((r) => r.name);
  const nextOff = e.rounds.filter((r) => r.included && r.renewsIncluded === false).map((r) => r.name);
  const n = e.rounds.length;
  return [
    `${n} service${n === 1 ? "" : "s"}: ${left} ${e.status === "ended" || e.status === "cancelled" ? "not done" : "to do"}`, `${done} done`, missed ? `${missed} missed` : null,
    skipped.length ? `skipped every season (${skipped.join(", ")})` : null,
    skippedOnce.length ? `skipped this season only (${skippedOnce.join(", ")})` : null,
    nextOff.length ? `off from next season (${nextOff.join(", ")})` : null,
    e.techNotes ? `${e.techNotes} note${e.techNotes === 1 ? "" : "s"} for the tech` : null,
  ].filter(Boolean).join(" · ");
}

/**
 * A package on a property as a card: its season, status, crew and total, a line saying where its services stand
 * (it unfolds into them), and Edit package, Pause or Resume, and Cancel. Edit package opens the pop-up with its
 * services, notes for the tech and settings.
 */
function EnrollmentRow({ e, today, showProperty, onChanged }: { e: Enrollment; today: string; showProperty: boolean; onChanged: (msg?: string) => void }) {
  const [editing, setEditing] = useState(false);
  const action = useAction();
  /** Pause or cancel: says what came off the waiting list, and what's left for the office to look at. */
  const [cancelling, setCancelling] = useState(false);
  const [bringing, setBringing] = useState(false);
  const stopped = (what: "pause" | "cancel", r: { removed: number; stillScheduled: number }) =>
    onChanged(`${e.packageName} ${what === "pause" ? "paused" : "cancelled"}: ${r.removed} round${r.removed === 1 ? "" : "s"} taken off the waiting list${!r.removed ? "" : what === "cancel" ? " and kept as Cancelled (Bring back, on the cancelled package, puts them back)" : " and put on hold, with their notes and prices (Resume puts them back)"}.${r.stillScheduled ? ` ${r.stillScheduled} work order${r.stillScheduled === 1 ? " already has" : "s already have"} a date and ${r.stillScheduled === 1 ? "was" : "were"} left alone: open ${r.stillScheduled === 1 ? "it" : "them"} below to decide.` : ""}`);
  const pause = () => action.run(async () => stopped("pause", await api(`/packages/enrollments/${e.id}/pause`, { method: "POST" })));
  const ended = e.status === "ended";
  /** A season that's over: renew it (last season's rounds and prices), or not. */
  const decide = (renew: boolean) => action.run(async () => {
    if (renew) {
      const r = await api<{ created: number }>(`/packages/enrollments/${e.id}/renew`, { method: "POST" });
      onChanged(`${e.packageName} renewed for next season: ${r.created} round${r.created === 1 ? "" : "s"} on the waiting list.`);
    } else {
      await api(`/packages/enrollments/${e.id}/no-renew`, { method: "POST" });
      onChanged(`${e.packageName} isn't being renewed here.`);
    }
  });
  const rounds = (
    <ul className="package-lines">
      {e.rounds.map((r) => (
        <li key={r.roundId} className={r.included ? "" : "muted"}>
          <strong style={{ fontWeight: 600 }}>{r.name}</strong>
          <span className="muted"> · {e.status === "pending" ? "next season" : `${fmtDate(r.startDate)} – ${fmtDate(r.endDate)}`}{r.included && r.amountCents ? ` · ${formatMoney(r.amountCents)}${offRegular(r) ? ` this season (regular ${formatMoney(lineAmount({ quantity: r.quantity, unitPriceCents: r.regularPriceCents! }))})` : ""}` : ""} · </span>
          {r.visit && r.included ? <Link href={`/visits/${r.visit.id}`}>{visitNumber(r.visit.number)} {roundStatus(e, r, today)}</Link> : <span className="muted">{roundStatus(e, r, today)}</span>}
        </li>
      ))}
    </ul>
  );
  const editable = e.status === "active" || e.status === "paused" || e.status === "pending";
  return (
    <li className="pkg-card" data-package-card data-status={e.status} style={{ opacity: e.status === "cancelled" || (ended && !e.callToRenew) ? 0.75 : 1 }}>
      <div className="pkg-card-head">
        <div style={{ minWidth: 0 }}>
          <strong>{e.packageName}</strong>{e.status === "pending" ? <span className="muted"> · next season</span> : e.season && <span className="muted"> · {e.season} season</span>} <span className={`badge ${STATUS_TONE[e.status]}`}>{PROPERTY_PACKAGE_STATUS_LABELS[e.status]}</span>
          {(e.yard === "front" || e.yard === "back" || e.yard === "partial") && <> <span className="badge lb" data-package-yard title="Its lawn rounds are priced from and done on this part of the yard; change it in Edit package → Settings → Edit prices">{YARD_LABELS[e.yard]}</span></>}
          {e.callToRenew && <> <span className="badge warn" title="Its season is over and it wasn't renewed automatically: renew it, or not">To call about renewing</span></>}
          {e.renewedIntoId && <span className="muted" style={{ fontSize: 13 }}> · renewed for next season</span>}
          <div className="muted" style={{ fontSize: 13 }}>
            {[showProperty ? e.property.address : null, PACKAGE_RENEWAL_LABELS[e.renewal] ?? e.renewal, e.crew ? e.crew.name : "No truck", `${formatMoney(e.totalCents)} ${ended ? "that" : e.status === "pending" ? "next" : "this"} season`, `since ${fmtDate(e.startedOn)}`].filter(Boolean).join(" · ")}
          </div>
          <details className="package-fold"><summary data-services-summary>{servicesSummary(e, today)}</summary>{rounds}</details>
          {e.status === "pending" && <div style={{ fontSize: 13 }}>Next season&apos;s, accepted ahead (a prepay offer). Nothing is on the waiting list yet: it starts, with next season&apos;s dates, when you renew {e.packageName}.</div>}
          {e.notes && <div style={{ fontSize: 13 }}>{e.notes}</div>}
          {e.levelAgreementId && <div style={{ fontSize: 13 }}><span className="badge lb">LB</span> Billed by a <Link href={`/level-billing/${e.levelAgreementId}`}>level billing agreement</Link>: its rounds aren&apos;t invoiced one by one.</div>}
        </div>
        <span className="row pkg-card-actions">
          {editable && <button type="button" className="btn" onClick={() => setEditing(true)} title="Its services (tick or untick them here), notes for the tech, truck, renewal and prices">Edit package</button>}
          {ended && !e.renewedIntoId && (
            <>
              <button className="btn primary" disabled={action.busy} title="Next season's rounds at their regular prices, on the waiting list (a temporary price isn't carried over)" onClick={() => decide(true)}>Renew</button>
              {e.callToRenew && <button className="btn" disabled={action.busy} onClick={() => confirm(`Not renewing ${e.packageName} here? It comes off the list to call.`) && decide(false)}>Not renewing</button>}
            </>
          )}
          {e.status === "cancelled" && !e.renewedIntoId && (
            <button className="btn" title="Start it again with the rounds still to come, at the price it had or today's" onClick={() => setBringing(!bringing)}>Bring back…</button>
          )}
          {e.status === "active" && <button className="btn" disabled={action.busy} title="Takes its rounds off the waiting list and holds them, as they are, until you resume it" onClick={() => confirm(`Pause ${e.packageName}? Its rounds come off the waiting list and are held, with their notes and prices, until you resume it.`) && pause()}>Pause</button>}
          {e.status === "paused" && <button className="btn primary" disabled={action.busy} onClick={() => action.run(async () => { const r = await api<{ created: number; stillHeld?: number }>(`/packages/enrollments/${e.id}/resume`, { method: "POST" }); onChanged(`${e.packageName} resumed: ${r.created} round${r.created === 1 ? "" : "s"} back on the waiting list.${r.stillHeld ? ` ${r.stillHeld} round${r.stillHeld === 1 ? "'s months" : "s' months"} went by while it was paused, so ${r.stillHeld === 1 ? "it stays" : "they stay"} on hold: open ${r.stillHeld === 1 ? "it" : "them"} below to put ${r.stillHeld === 1 ? "it" : "them"} on the waiting list anyway, or delete ${r.stillHeld === 1 ? "it" : "them"}.` : ""}`); })}>Resume</button>}
          {editable && <button className="btn danger" disabled={action.busy} onClick={() => setCancelling(!cancelling)}>Cancel</button>}
        </span>
      </div>
      {e.status === "cancelled" && e.cancelled && (
        <div style={{ fontSize: 13 }} data-cancel-reason>
          <span className="muted">Cancelled:</span> {e.cancelled.reason} <span className="muted">· effective {fmtDate(e.cancelled.effectiveDate)}{e.cancelled.by ? ` · by ${e.cancelled.by}` : ""}</span>
          {e.cancelled.comment && <div>{e.cancelled.comment}</div>}
        </div>
      )}
      <ErrorBox error={action.error} />
      {bringing && (
        <BringBackPicker scope={{ propertyId: e.propertyId }} only={{ kind: "package", id: e.id }} title={`Bring Back ${e.packageName}`} closeLabel="Leave it cancelled"
          onClose={() => setBringing(false)} onDone={(m) => { setBringing(false); onChanged(m ?? undefined); }} />
      )}
      {cancelling && (
        <CancelForm what="package" title={`Cancel ${e.packageName}${e.status === "pending" ? " (next season)" : ""}`} submitLabel="Cancel the package" keepLabel="Keep it" onClose={() => setCancelling(false)}
          note={e.status === "pending"
            ? "It won't start when the package is renewed. The reason is kept with the package."
            : "Its rounds come off the waiting list and are kept as Cancelled, with their prices and notes; a work order that already has a date is left for you to decide. If they change their mind, Bring back (on the cancelled package) starts it again. The reason is kept with the package."}
          onSubmit={async (body) => stopped("cancel", await api(`/packages/enrollments/${e.id}/cancel`, { body }))} />
      )}
      {editing && <EditPackage e={e} today={today} onClose={() => setEditing(false)} onChanged={onChanged} />}
    </li>
  );
}

/* ── Edit package: the pop-up on a package's card (Services, Notes for the tech, Settings) ── */

type PackageNote = {
  id: string; body: string; scope: "package" | "service" | "round"; serviceTypeIds: string[]; roundIds: string[]; startDate: string | null; endDate: string | null;
  scopeLabel: string; dates: string; inEffect: boolean; createdBy: string | null; createdAt: string; seenBy: { name: string; at: string; workOrder: number }[];
};
type PackageNotes = { notes: PackageNote[]; rounds: { id: string; name: string }[] };
type RoundsChanged = { skipped: string[]; back: string[]; takenOffSchedule: string[]; skippedFromNextSeason: string[]; monthsPassed: string[] };
type EditTab = "services" | "notes" | "settings";
/** The parts of the pop-up that can hold unsaved changes: the three tabs, and Edit prices (inside Settings). */
type EditPart = EditTab | "prices";
const EDIT_PARTS: EditPart[] = ["services", "notes", "settings", "prices"];
const EDIT_PART_NAMES: Record<EditPart, string> = { services: "Services", notes: "Notes for the tech", settings: "Settings", prices: "Prices" };
const partTab = (k: EditPart): EditTab => (k === "prices" ? "settings" : k);
/**
 * What a part hands the pop-up's one Save: why its changes can't be saved yet (null when they can), and the save
 * itself, which throws when the server refuses and answers with what to tell the person.
 */
type PartSaver = { blocked: () => string | null; save: () => Promise<string | void> };

function EditPackage({ e, today, onClose, onChanged }: { e: Enrollment; today: string; onClose: () => void; onChanged: (msg?: string) => void }) {
  const [tab, setTab] = useState<EditTab>("services");
  // What the last save of the Services tab changed (kept here: the tab starts again from the saved package).
  const [said, setSaid] = useState<string | null>(null);
  // Which parts hold changes that haven't been saved. Every tab stays in memory while the pop-up is open, so
  // what was typed on one is still there after a look at another; closing the pop-up is what drops it.
  const [unsaved, setUnsaved] = useState<Record<EditPart, boolean>>({ services: false, notes: false, settings: false, prices: false });
  const mark = useMemo(() => {
    const one = (k: EditPart) => (on: boolean) => setUnsaved((u) => (u[k] === on ? u : { ...u, [k]: on }));
    return { services: one("services"), notes: one("notes"), settings: one("settings"), prices: one("prices") };
  }, []);
  // One Save, on every tab, for whatever is unsaved on any of them. Each part keeps its saver here up to date.
  const savers = useRef<Partial<Record<EditPart, PartSaver | null>>>({});
  const keep = useMemo(() => {
    const one = (k: EditPart) => (saver: PartSaver | null) => { savers.current[k] = saver; };
    return { services: one("services"), notes: one("notes"), settings: one("settings"), prices: one("prices") };
  }, []);
  const [saving, setSaving] = useState(false);
  const [result, setResult] = useState<{ ok: boolean; text: string } | null>(null);
  const pending = EDIT_PARTS.filter((k) => unsaved[k]);
  // A new change after a save: the "Saved" line was about the last one.
  const waiting = pending.length > 0;
  useEffect(() => { if (waiting) setResult((r) => (r?.ok ? null : r)); }, [waiting]);
  const saveAll = async () => {
    const todo = EDIT_PARTS.filter((k) => unsaved[k] && savers.current[k]);
    if (!todo.length || saving) return;
    // Anything that still needs an answer first: nothing is saved until every part can be.
    for (const k of todo) {
      const why = savers.current[k]!.blocked();
      if (why) { setTab(partTab(k)); setResult({ ok: false, text: `Nothing was saved yet. ${EDIT_PART_NAMES[k]}: ${why}` }); return; }
    }
    setSaving(true); setResult(null);
    const done: string[] = [];
    try {
      for (const k of todo) {
        try {
          const told = await savers.current[k]?.save();
          done.push(`${EDIT_PART_NAMES[k]}: ${told || "saved."}`);
        } catch (err) {
          setTab(partTab(k));
          setResult({ ok: false, text: `${done.length ? `Saved so far. ${done.join(" ")} ` : ""}${EDIT_PART_NAMES[k]} wasn't saved: ${(err as Error).message}` });
          return;
        }
      }
      setResult({ ok: true, text: `Saved. ${done.join(" ")}` });
    } finally { setSaving(false); }
  };
  const notes = useApi<PackageNotes>(`/packages/enrollments/${e.id}/tech-notes`);
  const count = notes.data?.notes.length ?? e.techNotes ?? 0;
  useEffect(() => {
    const key = (ev: KeyboardEvent) => { if (ev.key === "Escape") onClose(); };
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  }, [onClose]);
  // A change re-reads the package: the Services tick boxes start again from what was saved.
  const roundsKey = e.rounds.map((r) => `${r.roundId}:${r.included}:${r.renewsIncluded}:${r.visit?.status ?? ""}:${r.visit?.date ?? ""}`).join("|");
  const tabs: [EditTab, string][] = [["services", "Services"], ["notes", `Notes for the tech${count ? ` (${count})` : ""}`], ["settings", "Settings"]];
  return (
    <div className="cal-modal-backdrop" onMouseDown={(ev) => { if (ev.target === ev.currentTarget) onClose(); }}>
      <div className="cal-modal card stack edit-package" role="dialog" aria-modal="true" aria-label={`Edit package: ${e.packageName}`} style={{ width: "min(880px, 100%)" }}>
        <div className="row" style={{ justifyContent: "space-between", alignItems: "flex-start", flexWrap: "nowrap" }}>
          <div style={{ minWidth: 0 }}>
            <h2 style={{ margin: 0 }}>Edit package: {e.packageName}</h2>
            <div className="muted" style={{ fontSize: 13 }}>
              {[e.property.address, e.status === "pending" ? "next season" : e.season ? `${e.season} season` : null].filter(Boolean).join(" · ")} · <span className={`badge ${STATUS_TONE[e.status]}`}>{PROPERTY_PACKAGE_STATUS_LABELS[e.status]}</span> · since {fmtDate(e.startedOn)}
            </div>
          </div>
          <button type="button" className="btn" aria-label="Close" onClick={onClose}>×</button>
        </div>
        <div className="tabs" role="tablist" aria-label="Edit package">
          {tabs.map(([k, l]) => (
            <button key={k} type="button" role="tab" aria-selected={tab === k} onClick={() => setTab(k)} title={pending.some((p) => partTab(p) === k) ? "Has changes that aren't saved yet" : undefined}>
              {l}{pending.some((p) => partTab(p) === k) && <span className="tab-unsaved" aria-label="not saved yet"> ●</span>}
            </button>
          ))}
        </div>
        {/* All three stay mounted (the others hidden), so switching tabs doesn't lose what was typed. */}
        <div role="tabpanel" data-edit-tab="services" style={{ display: tab === "services" ? undefined : "none" }}><PackageServices key={roundsKey} e={e} today={today} said={said} onSaid={setSaid} onChanged={onChanged} onUnsaved={mark.services} onSaver={keep.services} /></div>
        <div role="tabpanel" data-edit-tab="notes" style={{ display: tab === "notes" ? undefined : "none" }}><PackageTechNotes e={e} info={notes} onChanged={() => onChanged()} onUnsaved={mark.notes} onSaver={keep.notes} /></div>
        <div role="tabpanel" data-edit-tab="settings" style={{ display: tab === "settings" ? undefined : "none" }}><PackageSettings e={e} today={today} onChanged={onChanged} onUnsaved={mark.settings} onSaver={keep.settings} onPricesUnsaved={mark.prices} onPricesSaver={keep.prices} onSaveAll={saveAll} /></div>
        {/* The one Save: the same on every tab, for whatever is unsaved on any of them. */}
        <div className="edit-package-foot stack" data-edit-save>
          {result && <p className={result.ok ? "notice" : "error"} role={result.ok ? "status" : "alert"} style={{ margin: 0 }} data-edit-save-result>{result.text}</p>}
          <div className="row" style={{ justifyContent: "space-between", flexWrap: "wrap", gap: 8 }}>
            <span className={pending.length ? undefined : "muted"} style={{ fontSize: 13 }} data-edit-pending>
              {pending.length ? <>Not saved yet: <strong>{pending.map((k) => EDIT_PART_NAMES[k]).join(", ")}</strong></> : "Nothing waiting to be saved."}
            </span>
            <span className="row">
              <button type="button" className="btn primary" disabled={saving || !pending.length} onClick={saveAll} title="Saves the changes on every tab">{saving ? "Saving…" : "Save"}</button>
              <button type="button" className="btn" onClick={onClose}>Close</button>
            </span>
          </div>
        </div>
      </div>
    </div>
  );
}

/** What a save changed, in sentences. */
function roundsChangedText(c: RoundsChanged, running: boolean) {
  const list = (xs: string[]) => xs.join(", ");
  return [
    c.skipped.length ? `Skipped every season: ${list(c.skipped)}${running ? " (its work order is kept as Cancelled; tick it again to put it back)" : ""}.` : null,
    c.takenOffSchedule.length ? `Taken off the schedule: ${list(c.takenOffSchedule)}.` : null,
    c.skippedFromNextSeason.length ? `Kept this season, skipped from next season on: ${list(c.skippedFromNextSeason)}.` : null,
    c.back.length ? `Back on: ${list(c.back)}.` : null,
    c.monthsPassed.length ? `${list(c.monthsPassed)}: ${c.monthsPassed.length === 1 ? "its" : "their"} months have gone by, so no work order was made (add one by hand if it's still wanted).` : null,
  ].filter(Boolean).join(" ") || "Nothing changed.";
}

/**
 * Edit package → Services: a tick box for each of the package's services at this property. Unticking skips it here:
 * its work order comes off the waiting list and is kept as Cancelled; ticking it again puts the same one back.
 * Done, started or invoiced ones can't be skipped. One with a date asks first. Skipping is for this season and the
 * renewals (until it's ticked again), or this season only.
 */
function PackageServices({ e, today, said, onSaid, onChanged, onUnsaved, onSaver }: { e: Enrollment; today: string; said: string | null; onSaid: (text: string | null) => void; onChanged: (msg?: string) => void; onUnsaved?: (on: boolean) => void; onSaver?: (saver: PartSaver | null) => void }) {
  const running = e.status === "active" || e.status === "paused";
  const [on, setOn] = useState<Record<string, boolean>>(() => Object.fromEntries(e.rounds.map((r) => [r.roundId, r.included])));
  const [dated, setDated] = useState<Record<string, "remove" | "keep">>({});
  const [scope, setScope] = useState<"renewals" | "season">("renewals");
  const save = useAction();
  const isOn = (r: RoundOnProperty) => on[r.roundId] ?? r.included;
  const locked = (r: RoundOnProperty) => r.included && !!r.visit && r.visit.status !== "cancelled" && (r.visit.status === "completed" || r.visit.status === "skipped" || r.visit.status === "on_site" || !!r.visit.invoiced);
  const scheduled = (r: RoundOnProperty) => r.included && r.visit?.status === "open" && !!r.visit.date;
  const unpriced = (r: RoundOnProperty) => !r.included && r.unitPriceCents == null;
  const changes = e.rounds.filter((r) => isOn(r) !== r.included);
  // Sent and taken by the server: nothing is waiting, though the package shown here is re-read a moment later.
  const [sent, setSent] = useState(false);
  const anyChanges = changes.length > 0 && !sent;
  useEffect(() => { onUnsaved?.(anyChanges); return () => onUnsaved?.(false); }, [anyChanges, onUnsaved]);
  const unticking = changes.filter((r) => !isOn(r));
  const asks = unticking.filter(scheduled);
  const unanswered = asks.filter((r) => !dated[r.roundId]);
  const keepThisSeasonOnly = scope === "season" && asks.some((r) => dated[r.roundId] === "keep");
  // The server refuses a choice that leaves nothing on, now or at renewal.
  const noneLeft = scope === "renewals" && !e.rounds.some((r) => isOn(r) || (scheduled(r) && dated[r.roundId] === "keep") || (!r.included && !!r.renewsIncluded && !unticking.includes(r)));
  const amountOf = (r: RoundOnProperty) => (r.included ? r.amountCents : r.unitPriceCents != null && !(running && roundMissed(r, today)) ? lineAmount({ quantity: r.quantity, unitPriceCents: r.unitPriceCents }) : 0);
  const total = e.rounds.filter((r) => isOn(r) || (scheduled(r) && dated[r.roundId] === "keep")).reduce((s, r) => s + amountOf(r), 0);
  const all = e.rounds.reduce((s, r) => s + amountOf(r), 0);
  const put = async (body: { scope?: "renewals" | "season"; rounds: { roundId: string; included: boolean; dated?: "remove" | "keep" }[] }) => {
    const r = await api<{ changed: RoundsChanged }>(`/packages/enrollments/${e.id}/rounds`, { method: "PUT", body });
    const text = roundsChangedText(r.changed, running);
    onSaid(text);
    onChanged(`${e.packageName}: ${text}`);
    return text;
  };
  // The links on a row ("Keep it off at renewals too") save that one thing at once.
  const send = (body: Parameters<typeof put>[0]) => save.run(() => put(body));
  // The tick boxes wait for the pop-up's Save.
  const blocked = () => (unanswered.length > 0 ? `say whether to take ${unanswered.map((r) => r.name).join(" and ")} off the schedule.`
    : keepThisSeasonOnly ? "skipping a service this season only while it stays on the schedule changes nothing. Take it off the schedule, or skip it for renewals too."
    : noneLeft && changes.length > 0 ? "that skips every service. Pause or cancel the package instead." : null);
  const saveTicks = async () => {
    const text = await put({ scope, rounds: changes.map((r) => ({ roundId: r.roundId, included: isOn(r), ...(scheduled(r) && !isOn(r) ? { dated: dated[r.roundId] } : {}) })) });
    setSent(true);
    return text;
  };
  useEffect(() => { onSaver?.(anyChanges ? { blocked, save: saveTicks } : null); });
  useEffect(() => () => onSaver?.(null), [onSaver]);
  const status = (r: RoundOnProperty) => {
    const wo = r.visit ? visitNumber(r.visit.number) : null;
    if (isOn(r) && !r.included) {
      if (!running) return "Back on when you save";
      if (roundMissed(r, today)) return "Back on when you save, but its months have gone by: no work order is made";
      return e.status === "paused" ? "Back on when you save: on hold with the rest until the package is resumed" : `Back on when you save: ${r.visit?.status === "cancelled" ? `${wo} goes` : "it goes"} back on the waiting list`;
    }
    if (!isOn(r) && r.included) {
      if (scheduled(r)) return dated[r.roundId] === "keep" ? `${wo} stays on the schedule; skipped from next season on` : `Skipped when you save: ${wo} comes off the schedule and is kept as Cancelled`;
      return running && r.visit ? `Skipped when you save: ${wo} comes off the waiting list and is kept as Cancelled` : "Skipped when you save";
    }
    if (!r.included) return `${r.renewsIncluded ? "Skipped this season only (back at renewal)" : "Skipped every season"}${wo && r.visit?.status === "cancelled" ? ` · ${wo} kept as Cancelled` : ""}${unpriced(r) ? " · no price for this lawn" : ""}`;
    const where = r.visit ? `${wo} · ${roundStatus(e, r, today)}` : roundStatus(e, r, today);
    return `${where}${locked(r) ? " · can't be skipped" : ""}${r.renewsIncluded === false ? " · off from next season" : ""}`;
  };
  return (
    <div className="stack" data-package-services>
      <p className="muted" style={{ margin: 0, fontSize: 13 }}>
        Untick a service to skip it at this property{running ? ": its work order comes off the waiting list and is kept as Cancelled (tick it again to put the same one back)" : ""}. Done, started and invoiced ones can&apos;t be skipped.
      </p>
      <ul className="pkg-svcs">
        {e.rounds.map((r) => {
          const ticked = isOn(r);
          const ask = scheduled(r) && !ticked;
          return (
            <li key={r.roundId} className={`pkg-svc${ticked ? "" : " off"}`} data-round={r.name}>
              <div className="pkg-svc-row">
                <label className="check pkg-svc-name">
                  <input type="checkbox" checked={ticked} disabled={save.busy || locked(r) || (unpriced(r) && !ticked) || (!running && e.status !== "pending")}
                    onChange={(ev) => { setOn({ ...on, [r.roundId]: ev.target.checked }); setSent(false); onSaid(null); }} aria-label={`${r.name} at this property`} />
                  <span><strong>{r.name}</strong> <span className="muted">· {e.status === "pending" ? "next season" : `${fmtDate(r.startDate)} – ${fmtDate(r.endDate)}`}</span></span>
                </label>
                <span className="pkg-svc-status muted">
                  {status(r)}
                  {!r.included && ticked === r.included && running && (
                    <> · <button type="button" className="linkbtn" disabled={save.busy} onClick={() => send({ scope: r.renewsIncluded ? "renewals" : "season", rounds: [{ roundId: r.roundId, included: false }] })}>
                      {r.renewsIncluded ? "Keep it off at renewals too" : "Back at renewal (this season only)"}
                    </button></>
                  )}
                  {r.included && ticked && r.renewsIncluded === false && (
                    <> · <button type="button" className="linkbtn" disabled={save.busy} onClick={() => send({ rounds: [{ roundId: r.roundId, included: true }] })}>Keep it next season too</button></>
                  )}
                </span>
                <span className="pkg-svc-price" style={ticked ? undefined : { color: "var(--muted)", textDecoration: "line-through" }}>{r.unitPriceCents != null ? formatMoney(amountOf(r) || lineAmount({ quantity: r.quantity, unitPriceCents: r.unitPriceCents })) : "—"}</span>
              </div>
              {ask && (
                <div className="pkg-svc-ask" role="radiogroup" aria-label={`${r.name}: it's on the schedule`}>
                  <span>{visitNumber(r.visit!.number)} ({r.name}) is on the schedule for {fmtDate(r.visit!.date!)}. Take it off the schedule too?</span>
                  <label className="check"><input type="radio" name={`dated-${r.roundId}`} checked={dated[r.roundId] === "remove"} onChange={() => setDated({ ...dated, [r.roundId]: "remove" })} /> Take it off</label>
                  <label className="check" title={scope === "season" ? "Skipping it this season only while it stays on the schedule changes nothing" : undefined}>
                    <input type="radio" name={`dated-${r.roundId}`} disabled={scope === "season"} checked={dated[r.roundId] === "keep"} onChange={() => setDated({ ...dated, [r.roundId]: "keep" })} /> Leave it on, and skip it from next season
                  </label>
                </div>
              )}
            </li>
          );
        })}
      </ul>
      {unticking.length > 0 && (
        <fieldset className="contacts" role="radiogroup" aria-label="Skipping is for">
          <legend>Skipping is for</legend>
          <label className="check"><input type="radio" name="skip-scope" checked={scope === "renewals"} onChange={() => setScope("renewals")} /> This season and renewals (until ticked again)</label>
          <label className="check"><input type="radio" name="skip-scope" checked={scope === "season"} onChange={() => { setScope("season"); setDated(Object.fromEntries(Object.entries(dated).filter(([, v]) => v !== "keep"))); }} /> This season only</label>
        </fieldset>
      )}
      <div className="row" style={{ justifyContent: "space-between" }}>
        <span>This season at this property: <strong data-season-total>{formatMoney(total)}</strong>{total !== all && <span className="muted"> (all {e.rounds.length}: {formatMoney(all)})</span>}</span>
      </div>
      {e.levelAgreementId && changes.length > 0 && (
        <p className="warn-text" style={{ margin: 0 }}>This package is billed by a <Link href={`/level-billing/${e.levelAgreementId}`}>level billing agreement</Link>: its monthly amount isn&apos;t changed by this. Open the agreement to change it.</p>
      )}
      {unanswered.length > 0 && <p className="warn-text" style={{ margin: 0 }}>Say whether to take {unanswered.map((r) => r.name).join(" and ")} off the schedule.</p>}
      {noneLeft && changes.length > 0 && <p className="warn-text" style={{ margin: 0 }}>That skips every service. Pause or cancel the package instead.</p>}
      {said && <p className="notice" role="status" style={{ margin: 0 }}>{said}</p>}
      <ErrorBox error={save.error} />
      {anyChanges && (
        <div className="row">
          <button type="button" className="btn" disabled={save.busy} onClick={() => { setOn(Object.fromEntries(e.rounds.map((r) => [r.roundId, r.included]))); setDated({}); }}>Undo changes</button>
          <span className="muted" style={{ fontSize: 13 }}>Not saved until you press Save, below.</span>
        </div>
      )}
    </div>
  );
}

type NoteDraft = { id?: string; body: string; scope: "package" | "round" | "service"; roundIds: string[]; serviceTypeIds: string[]; when: "ongoing" | "dates"; startDate: string; endDate: string };
const blankNote = (): NoteDraft => ({ body: "", scope: "package", roundIds: [], serviceTypeIds: [], when: "ongoing", startDate: "", endDate: "" });

/**
 * Edit package → Notes for the tech: the package's own notes at this property. Each is for every service (Master)
 * or only some of them, ongoing or between dates. They pop up for the tech on Arrived, on the work orders they're for.
 */
function PackageTechNotes({ e, info, onChanged, onUnsaved, onSaver }: { e: Enrollment; info: ReturnType<typeof useApi<PackageNotes>>; onChanged: () => void; onUnsaved?: (on: boolean) => void; onSaver?: (saver: PartSaver | null) => void }) {
  const [draft, setDraft] = useState<NoteDraft | null>(null);
  const act = useAction();
  const d = info.data;
  const url = `/packages/enrollments/${e.id}/tech-notes`;
  const names = (ids: string[]) => ids.map((id) => d?.rounds.find((r) => r.id === id)?.name ?? "a removed service").join(", ");
  // A note being written or changed is waiting to be saved; a new one with nothing typed yet isn't.
  const was = draft?.id ? d?.notes.find((n) => n.id === draft.id) : null;
  const same = (a: string[], b: string[]) => a.length === b.length && a.every((x) => b.includes(x));
  const unchanged = !!draft && !!was && draft.body === was.body && draft.scope === was.scope && same(draft.roundIds, was.roundIds)
    && (draft.when === "dates" ? draft.startDate : "") === (was.startDate ?? "") && (draft.when === "dates" ? draft.endDate : "") === (was.endDate ?? "");
  const drafting = !!draft && (draft.id ? !unchanged : !!draft.body.trim());
  useEffect(() => { onUnsaved?.(drafting); return () => onUnsaved?.(false); }, [drafting, onUnsaved]);
  const putNote = async () => {
    if (!draft) return;
    const body = {
      body: draft.body, scope: draft.scope, roundIds: draft.scope === "round" ? draft.roundIds : [], serviceTypeIds: draft.scope === "service" ? draft.serviceTypeIds : [],
      startDate: draft.when === "dates" ? draft.startDate || null : null, endDate: draft.when === "dates" ? draft.endDate || null : null,
    };
    await api(draft.id ? `${url}/${draft.id}` : url, { method: draft.id ? "PUT" : "POST", body });
    const told = draft.id ? "the note was changed." : "the note was added.";
    setDraft(null);
    info.reload();
    onChanged();
    return told;
  };
  const save = () => act.run(putNote);
  const remove = (n: PackageNote) => act.run(async () => {
    await api(`${url}/${n.id}`, { method: "DELETE" });
    info.reload();
    onChanged();
  });
  const edit = (n: PackageNote) => setDraft({ id: n.id, body: n.body, scope: n.scope, roundIds: n.roundIds, serviceTypeIds: n.serviceTypeIds, when: n.startDate || n.endDate ? "dates" : "ongoing", startDate: n.startDate ?? "", endDate: n.endDate ?? "" });
  const badDates = draft?.when === "dates" && (!draft.startDate && !draft.endDate || (!!draft.startDate && !!draft.endDate && draft.endDate < draft.startDate));
  const editingNote = draft?.id ? d?.notes.find((n) => n.id === draft.id) : null;
  const blocked = () => (!draft ? null : !draft.body.trim() ? "the note has no words in it. Type it, or press Cancel on it."
    : draft.scope === "round" && !draft.roundIds.length ? "tick the services the note is for, or choose Every service."
    : badDates ? "check the note's dates: give a From or a To day, with To after From." : null);
  useEffect(() => { onSaver?.(drafting ? { blocked, save: putNote } : null); });
  useEffect(() => () => onSaver?.(null), [onSaver]);
  const form = draft && (
    <div className="stack tech-note-form" data-package-note-form>
      <label>{draft.id ? "Note for the tech" : "New note for the tech"}<textarea autoFocus maxLength={2000} value={draft.body} onChange={(ev) => setDraft({ ...draft, body: ev.target.value })} placeholder="Water the plugs well after aerating." /></label>
      <fieldset className="contacts">
        <legend>For</legend>
        <label className="check"><input type="radio" name="pkg-note-for" checked={draft.scope === "package"} onChange={() => setDraft({ ...draft, scope: "package" })} /> Every service in the package (Master note)</label>
        <label className="check"><input type="radio" name="pkg-note-for" checked={draft.scope === "round"} onChange={() => setDraft({ ...draft, scope: "round" })} /> Only these services:</label>
        <div className="round-chips" aria-label="The services it's for">
          {(d?.rounds ?? []).map((r) => (
            <label key={r.id} className={`check chip${draft.roundIds.includes(r.id) ? " on" : ""}`}>
              <input type="checkbox" checked={draft.roundIds.includes(r.id)}
                onChange={(ev) => setDraft({ ...draft, scope: "round", roundIds: ev.target.checked ? [...draft.roundIds, r.id] : draft.roundIds.filter((x) => x !== r.id) })} /> {r.name}
            </label>
          ))}
        </div>
        {editingNote?.scope === "service" && (
          <label className="check"><input type="radio" name="pkg-note-for" checked={draft.scope === "service"} onChange={() => setDraft({ ...draft, scope: "service" })} /> As it was written: {editingNote.scopeLabel}</label>
        )}
      </fieldset>
      <fieldset className="contacts">
        <legend>When</legend>
        <label className="check"><input type="radio" name="pkg-note-when" checked={draft.when === "ongoing"} onChange={() => setDraft({ ...draft, when: "ongoing" })} /> Ongoing</label>
        <div className="note-dates">
          <label className="check"><input type="radio" name="pkg-note-when" checked={draft.when === "dates"} onChange={() => setDraft({ ...draft, when: "dates" })} /> From</label>
          <input type="date" aria-label="From date" value={draft.startDate} onChange={(ev) => setDraft({ ...draft, when: "dates", startDate: ev.target.value })} />
          <span>to</span>
          <input type="date" aria-label="To date" value={draft.endDate} min={draft.startDate || undefined} onChange={(ev) => setDraft({ ...draft, when: "dates", endDate: ev.target.value })} />
        </div>
        {draft.when === "dates" && <span className="muted" style={{ fontSize: 13 }}>Leave either one blank: from a day on, or until a day.</span>}
      </fieldset>
      <div className="row">
        <button type="button" className="btn primary" disabled={act.busy || !draft.body.trim() || (draft.scope === "round" && !draft.roundIds.length) || badDates} onClick={save}>{draft.id ? "Save note" : "Add note"}</button>
        <button type="button" className="btn" onClick={() => setDraft(null)}>Cancel</button>
      </div>
    </div>
  );
  if (!d) return info.error ? <ErrorBox error={info.error} /> : <p className="muted" style={{ margin: 0 }}>Loading…</p>;
  return (
    <div className="stack" data-package-notes>
      <p className="muted" style={{ margin: 0, fontSize: 13 }}>Shown to the tech when they tap Arrived on this package&apos;s work orders, while the dates allow.</p>
      {!d.notes.length && !draft && <p className="muted" style={{ margin: 0 }}>No notes for the tech on this package yet.</p>}
      {d.notes.map((n) => draft?.id === n.id ? <Fragment key={n.id}>{form}</Fragment> : (
        <div key={n.id} className="tech-note pkg-note" data-package-note style={{ opacity: n.inEffect ? 1 : 0.65 }}>
          <div className="row" style={{ justifyContent: "space-between" }}>
            <span>
              <span className="badge lb">{n.scope === "package" ? "Master · every service" : n.scope === "round" ? names(n.roundIds) : n.scopeLabel}</span>{" "}
              <span className="muted" style={{ fontSize: 13 }}>{n.dates || "Ongoing"}{n.inEffect ? "" : " · not showing today"}</span>
            </span>
            <span className="row" style={{ gap: 10 }}>
              <button type="button" className="linkbtn" disabled={act.busy} onClick={() => edit(n)}>Edit</button>
              <button type="button" className="linkbtn" disabled={act.busy} onClick={() => confirm("Remove this note? It comes off every work order it's on.") && remove(n)}>Remove</button>
            </span>
          </div>
          <p style={{ margin: 0, whiteSpace: "pre-wrap" }}>{n.body}</p>
          <div className="muted" style={{ fontSize: 12 }}>
            {n.seenBy.length ? `Read by ${n.seenBy.map((s) => `${s.name} on ${new Date(s.at).toLocaleDateString([], { month: "numeric", day: "numeric" })} (${visitNumber(s.workOrder)})`).join(", ")}` : "Not read yet"}
            {n.createdBy ? ` · added by ${n.createdBy} ${fmtDate(n.createdAt.slice(0, 10))}` : ""}
          </div>
        </div>
      ))}
      {draft && !draft.id && form}
      {!draft && <div><button type="button" className="btn" onClick={() => setDraft(blankNote())}>Add a note</button></div>}
      <ErrorBox error={act.error} />
    </div>
  );
}

/** Edit package → Settings: crew, what happens when the season ends, notes for the office, prices and level billing. */
function PackageSettings({ e, today, onChanged, onUnsaved, onSaver, onPricesUnsaved, onPricesSaver, onSaveAll }: {
  e: Enrollment; today: string; onChanged: (msg?: string) => void; onUnsaved?: (on: boolean) => void; onSaver?: (saver: PartSaver | null) => void;
  /** Edit prices, inside this tab, has its own changes and its own saver. */
  onPricesUnsaved?: (on: boolean) => void; onPricesSaver?: (saver: PartSaver | null) => void;
  /** The pop-up's Save (Enter in a box here presses it). */
  onSaveAll?: () => void;
}) {
  const [renewal, setRenewal] = useState<PackageRenewal>(e.renewal);
  const [crewId, setCrewId] = useState(e.crew?.id ?? "");
  const [notes, setNotes] = useState(e.notes ?? "");
  const [pricing, setPricing] = useState(false);
  const [said, setSaid] = useState<string | null>(null);
  const save = useAction();
  const running = e.status === "active" || e.status === "paused";
  // What was last sent and taken: nothing is waiting, though the package shown here is re-read a moment later.
  const [sent, setSent] = useState<string | null>(null);
  const now = JSON.stringify([renewal, crewId, notes]);
  const changed = (renewal !== e.renewal || crewId !== (e.crew?.id ?? "") || notes !== (e.notes ?? "")) && now !== sent;
  useEffect(() => { onUnsaved?.(changed); return () => onUnsaved?.(false); }, [changed, onUnsaved]);
  const put = async () => {
    await api(`/packages/enrollments/${e.id}`, { method: "PUT", body: { renewal, crewId, notes } });
    setSent(now);
    setSaid("Saved.");
    onChanged(`${e.packageName}: settings saved.`);
    return "saved.";
  };
  useEffect(() => { onSaver?.(changed ? { blocked: () => null, save: put } : null); });
  useEffect(() => () => onSaver?.(null), [onSaver]);
  // "Follows the property" says what that comes to today (the property's Where to treat, or the package's own area).
  const inheritedLabel = e.inherited ? `${YARD_LABELS[(e.inherited.lawnArea as Yard) in YARD_LABELS ? (e.inherited.lawnArea as Yard) : "whole"]} (follows the ${e.inherited.source === "package" ? "package" : "property"})` : PACKAGE_YARD_LABELS.inherit;
  const yard = e.yard === "mixed" ? "Some rounds on part of the yard" : (e.yard ?? "inherit") === "inherit" ? inheritedLabel : PACKAGE_YARD_LABELS[e.yard ?? "inherit"];
  return (
    <div className="stack" data-package-settings>
      <form className="stack" onSubmit={(ev) => { ev.preventDefault(); if (onSaveAll) onSaveAll(); else save.run(put); }}>
        <div className="formgrid">
          <label title="Also goes on this package's work orders still on the waiting list">Truck<CrewSelect value={crewId} onChange={setCrewId} /></label>
          <label>When the season ends<select value={renewal} onChange={(ev) => setRenewal(ev.target.value as PackageRenewal)}>{PACKAGE_RENEWALS.map((r) => <option key={r} value={r}>{PACKAGE_RENEWAL_LABELS[r]}</option>)}</select></label>
          <label>Yard<input readOnly value={yard} title="Change it with Edit prices, below" /></label>
        </div>
        <label>Notes for the office <span className="muted">(optional; the tech doesn&apos;t see these)</span><textarea maxLength={2000} value={notes} onChange={(ev) => setNotes(ev.target.value)} /></label>
        {said && !changed && !onSaveAll && <p className="notice" role="status" style={{ margin: 0 }}>{said}</p>}
        <ErrorBox error={save.error} />
        {changed && (
          <div className="row">
            {!onSaveAll && <button className="btn primary" disabled={save.busy}>{save.busy ? "Saving…" : "Save"}</button>}
            <button type="button" className="btn" onClick={() => { setRenewal(e.renewal); setCrewId(e.crew?.id ?? ""); setNotes(e.notes ?? ""); }}>Undo changes</button>
            {onSaveAll && <span className="muted" style={{ fontSize: 13 }}>Not saved until you press Save, below.</span>}
          </div>
        )}
      </form>
      {running && (
        <div className="stack" style={{ gap: 6, borderTop: "1px solid var(--border)", paddingTop: 10 }}>
          <div className="row" style={{ justifyContent: "space-between" }}>
            <span className="muted" style={{ fontSize: 13 }}>Prices: each service&apos;s regular price and this season&apos;s, with their history, and the yard it&apos;s done on.</span>
            {!pricing && <button type="button" className="btn" onClick={() => setPricing(true)}>Edit prices…</button>}
          </div>
          {pricing && <EditPrices e={e} today={today} onClose={() => setPricing(false)} onDone={(msg) => { setPricing(false); onChanged(msg); }} onUnsaved={onPricesUnsaved} onSaver={onPricesSaver} />}
        </div>
      )}
      {running && (
        <div style={{ fontSize: 13, borderTop: "1px solid var(--border)", paddingTop: 10 }}>
          {e.levelAgreementId
            ? <><span className="badge lb">LB</span> Billed by a <Link href={`/level-billing/${e.levelAgreementId}`}>level billing agreement</Link>.</>
            : e.totalCents > 0 && <Link className="btn" href={`/level-billing/new?propertyPackageId=${e.id}&propertyId=${e.propertyId}`} title="Bill this package the same amount every month instead of round by round">Bill with Level Billing</Link>}
        </div>
      )}
    </div>
  );
}

function CrewSelect({ value, onChange }: { value: string; onChange: (id: string) => void }) {
  const crews = useApi<Crew[]>("/crews?all=1");
  return (
    <select value={value} onChange={(e) => onChange(e.target.value)}>
      <option value="">No truck yet</option>
      {(crews.data ?? []).filter((c) => c.active || c.id === value).map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
    </select>
  );
}

type PriceChangeRow = { id: string; round: string; kind: PackagePriceChange; fromCents: number | null; toCents: number | null; regularFromCents: number | null; regularToCents: number | null; everyone?: boolean; by: string | null; at: string };
const money = (c: number | null) => (c == null ? "no price" : formatMoney(c));
/** One past change, in a sentence. */
function priceChangeText(c: PriceChangeRow) {
  if (c.kind === "temporary") return c.toCents === c.regularToCents ? `back to the regular ${money(c.toCents)} (was ${money(c.fromCents)})` : `${money(c.fromCents)} to ${money(c.toCents)} for this season only (regular ${money(c.regularToCents)})`;
  if (c.kind === "renewal") return `renews at ${money(c.regularToCents)} from next season (was ${money(c.regularFromCents)}); this season stays ${money(c.toCents)}`;
  if (c.fromCents === c.toCents) return `renews at ${money(c.regularToCents)} from now on (was ${money(c.regularFromCents)}); this season stayed ${money(c.toCents)}`;
  return `${money(c.fromCents)} to ${money(c.toCents)} from now on`;
}

/**
 * What the property pays for its rounds, changed once the package is on. Permanent: the regular price from now on (the
 * rounds still to come this season, and every renewal). From next season: what it renews at; this season stays.
 * Temporary: this season only; it renews at the regular price.
 */
function EditPrices({ e, today, onClose, onDone, onUnsaved, onSaver }: { e: Enrollment; today: string; onClose: () => void; onDone: (msg: string) => void; onUnsaved?: (on: boolean) => void; onSaver?: (saver: PartSaver | null) => void }) {
  const rounds = e.rounds.filter((r) => r.included && r.unitPriceCents != null);
  const [kind, setKind] = useState<PackagePriceChange>("permanent");
  // What each box starts on: this season's price for a temporary change, the regular price for the other two.
  const start = (r: RoundOnProperty, k: PackagePriceChange = kind) => (k === "temporary" ? r.unitPriceCents : r.regularPriceCents ?? r.unitPriceCents)!;
  const when = kind === "permanent" ? "from now on" : kind === "renewal" ? "from next season" : "for this season only";
  const fill = (k: PackagePriceChange, of: (r: RoundOnProperty) => number = (r) => start(r, k)) => Object.fromEntries(rounds.map((r) => [r.roundId, dollars(of(r))]));
  const [prices, setPrices] = useState<Record<string, string>>(() => fill("permanent"));
  const [pct, setPct] = useState("");
  const save = useAction();
  const history = useApi<{ items: PriceChangeRow[] }>(`/packages/enrollments/${e.id}/price-changes`);
  // The yard: follows the property (the package's own area, the service's, then the property's Where to treat),
  // or chosen for this customer: entire lawn, front or back yard only, part of the lawn. A new one fills in the
  // price list's prices for it.
  const yardWas: PackageYard | "mixed" = e.yard ?? "inherit";
  const [yard, setYard] = useState<PackageYard | "mixed">(yardWas);
  const [yardNote, setYardNote] = useState<string | null>(null);
  const hasLawnRounds = e.rounds.some((r) => r.included && r.followsYard);
  const pickYard = (y: PackageYard | "mixed") => {
    setYard(y);
    if (y === "mixed") return;
    if (y === yardWas) { setYardPrices({}); setPrices(fill(kind)); setYardNote(null); return; }
    save.run(async () => {
      const r = await api<{ rounds: { roundId: string; follows: boolean; priceListCents: number | null }[] }>(`/packages/enrollments/${e.id}/yard-prices?yard=${y}`);
      const listed = Object.fromEntries(r.rounds.filter((q) => q.follows && q.priceListCents != null).map((q) => [q.roundId, q.priceListCents!]));
      setYardPrices(listed);
      setPrices(fill(kind, (x) => listed[x.roundId] ?? start(x, kind)));
      setYardNote(`${PACKAGE_YARD_LABELS[y]}: the price list's prices for ${y === "front" || y === "back" ? `the ${y} yard` : y === "inherit" ? "what the property follows" : "the entire lawn"} are filled in below. Change them if you like; a price you leave as it was stays.`);
    });
  };
  const yardChanged = yard !== yardWas && yard !== "mixed";
  // A round already started, done or invoiced can't take a temporary price: this season's is what it was charged.
  const locked = (r: RoundOnProperty) => kind === "temporary" && !roundOpen(r);
  const typed = (r: RoundOnProperty) => { const t = (prices[r.roundId] ?? "").trim(); return t === "" ? NaN : toCents(t); };
  const changed = rounds.filter((r) => !locked(r) && typed(r) !== start(r));
  const bad = changed.some((r) => !Number.isFinite(typed(r)) || typed(r) < 0);
  // The price list's prices for a newly picked yard: kept when "how long" is changed after.
  const [yardPrices, setYardPrices] = useState<Record<string, number>>({});
  const pick = (k: PackagePriceChange) => { setKind(k); setPrices(fill(k, (r) => yardPrices[r.roundId] ?? start(r, k))); };
  const byPercent = () => {
    const n = Number(pct);
    if (!pct.trim() || !Number.isFinite(n)) return;
    setPrices(fill(kind, (r) => (locked(r) ? start(r) : Math.max(0, Math.round(start(r) * (1 + n / 100))))));
  };
  const temporary = rounds.filter((r) => offRegular(r) && roundOpen(r));
  const amount = (r: RoundOnProperty, unit: number) => lineAmount({ quantity: r.quantity, unitPriceCents: unit });
  const next = (r: RoundOnProperty) => (changed.includes(r) && Number.isFinite(typed(r)) ? typed(r) : null);
  // Still to come this season (the rounds whose work orders take the price), and what it renews at.
  const coming = rounds.filter((r) => roundOpen(r) && !(roundMissed(r, today) && !r.visit));
  const comingWas = coming.reduce((s, r) => s + amount(r, r.unitPriceCents!), 0);
  const comingNow = coming.reduce((s, r) => s + amount(r, kind === "renewal" ? r.unitPriceCents! : next(r) ?? r.unitPriceCents!), 0);
  const renewsWas = rounds.reduce((s, r) => s + amount(r, r.regularPriceCents ?? r.unitPriceCents!), 0);
  const renewsNow = rounds.reduce((s, r) => s + amount(r, kind !== "temporary" ? next(r) ?? r.regularPriceCents ?? r.unitPriceCents! : r.regularPriceCents ?? r.unitPriceCents!), 0);
  /** Saves the yard and the prices; answers with what changed, in words. */
  const apply = async (): Promise<string> => {
    // The yard first: its work orders still to come are done on the new part of the lawn.
    let yardWords = "";
    if (yardChanged) {
      const y = await api<{ workOrdersChanged: number }>(`/packages/enrollments/${e.id}/yard`, { method: "PUT", body: { yard } });
      // Every choice in its own words ("Follows the property" and "Part of the lawn" are not "back yard only").
      const yardSaid = yard === "inherit" ? "follows the property" : yard === "whole" ? "is for the entire lawn" : yard === "partial" ? "is for part of the lawn" : `is ${yard} yard only`;
      yardWords = `${e.packageName} ${yardSaid} now (${y.workOrdersChanged} work order${y.workOrdersChanged === 1 ? "" : "s"} still to come changed, and every renewal). `;
      if (!changed.length) return `${yardWords}Prices stay as they were.`;
    }
    const r = await api<{ changed: { rounds: number; workOrders: number; leftAlone: number } }>(`/packages/enrollments/${e.id}/prices`, { method: "PUT", body: { kind, rounds: changed.map((x) => ({ roundId: x.roundId, unitPriceCents: typed(x) })) } });
    const c = r.changed;
    if (!c.rounds) return `${yardWords}${e.packageName}: no prices changed.`;
    const head = `${e.packageName}: ${c.rounds} round${c.rounds === 1 ? "" : "s"} changed ${when}. ${kind === "renewal" ? "This season's work orders stay as they are." : `${c.workOrders} work order${c.workOrders === 1 ? "" : "s"} updated.`}`;
    const done = c.leftAlone ? ` ${c.leftAlone} already started, done or invoiced ${c.leftAlone === 1 ? "keeps" : "keep"} what ${c.leftAlone === 1 ? "it was" : "they were"} charged this season.` : "";
    return `${yardWords}${head}${done} ${kind !== "temporary" ? "It renews at the new prices." : "It renews at the regular prices."}`;
  };
  const submit = () => save.run(async () => onDone(await apply()));
  // Inside Edit package, the pop-up's one Save takes these changes too.
  const waiting = changed.length > 0 || yardChanged;
  useEffect(() => { onUnsaved?.(waiting); return () => onUnsaved?.(false); }, [waiting, onUnsaved]);
  useEffect(() => { onSaver?.(waiting ? { blocked: () => (bad ? "check the prices: each needs an amount of 0 or more." : null), save: async () => { const msg = await apply(); onDone(msg); return msg; } } : null); });
  useEffect(() => () => onSaver?.(null), [onSaver]);
  return (
    <form className="stack todo-form" style={{ margin: "8px 0" }} data-edit-prices onSubmit={(ev) => { ev.preventDefault(); submit(); }}>
      <strong>Edit prices: {e.packageName}</strong>
      {hasLawnRounds && (
        <div className="stack" style={{ gap: 4 }} data-package-yard-pick>
          <label className="row" style={{ gap: 8 }}>Yard
            <select value={yard} disabled={save.busy} onChange={(ev) => pickYard(ev.target.value as PackageYard | "mixed")} style={{ width: "auto" }}>
              {PACKAGE_YARDS.map((y) => <option key={y} value={y}>{y === "inherit" && e.inherited ? `${YARD_LABELS[(e.inherited.lawnArea as Yard) in YARD_LABELS ? (e.inherited.lawnArea as Yard) : "whole"]} (follows the ${e.inherited.source === "package" ? "package" : "property"})` : PACKAGE_YARD_LABELS[y]}</option>)}
              {yardWas === "mixed" && <option value="mixed">Mixed (rounds differ)</option>}
            </select>
          </label>
          {yardChanged && <span className="muted" style={{ fontSize: 13 }}>Its lawn rounds are done on {yard === "inherit" ? "whatever the property, the package and each service say" : yard === "whole" ? "the entire lawn" : yard === "partial" ? "part of the lawn (the notes say where)" : `the ${yard} yard only`} from now on: the work orders still to come (product amounts and time with them) and every renewal. Rounds for one part already (flea &amp; tick) keep theirs.</span>}
          {yardNote && yardChanged && <span className="muted" style={{ fontSize: 13 }} data-yard-prices-note>{yardNote}</span>}
        </div>
      )}
      <div className="stack" role="radiogroup" aria-label="How long the change lasts" style={{ gap: 6 }}>
        <label className="check"><input type="radio" name={`price-kind-${e.id}`} checked={kind === "permanent"} onChange={() => pick("permanent")} /> <span><strong>Permanent</strong>: the regular price from now on. This season&apos;s rounds still to come take it, and so does every renewal.</span></label>
        <label className="check"><input type="radio" name={`price-kind-${e.id}`} checked={kind === "renewal"} onChange={() => pick("renewal")} /> <span><strong>From next season</strong>: what it renews at. This season&apos;s rounds and work orders stay as they are.</span></label>
        <label className="check"><input type="radio" name={`price-kind-${e.id}`} checked={kind === "temporary"} onChange={() => pick("temporary")} /> <span><strong>Temporary</strong>: this season only. The rounds still to come take it; when the package renews it goes back to the regular price.</span></label>
      </div>
      {e.levelAgreementId && <p className="notice warn" style={{ margin: 0 }}>This package is billed by a level billing agreement, which bills the same amount every month. Changing prices here changes what the work is worth, not that monthly amount.</p>}
      <div className="row" style={{ flexWrap: "wrap", gap: 8 }}>
        <label className="row" style={{ gap: 6 }}>Change every round by <input aria-label="Percent to change every round by" inputMode="decimal" placeholder="5" value={pct} onChange={(ev) => setPct(ev.target.value)} style={{ width: 70 }} /> %</label>
        <button type="button" className="btn" disabled={!pct.trim() || !Number.isFinite(Number(pct))} onClick={byPercent} title="Fills in each price below; a minus lowers them">Apply</button>
        {kind === "temporary" && temporary.length > 0 && <button type="button" className="btn" onClick={() => setPrices(fill(kind, (r) => (locked(r) ? start(r) : r.regularPriceCents ?? start(r))))} title="Ends the temporary prices on the rounds still to come">Back to the regular prices</button>}
      </div>
      <div className="price-rows">
        {rounds.map((r) => (
          <Fragment key={r.roundId}>
            <div>
              <strong style={{ fontWeight: 600 }}>{r.name}</strong>{r.quantity !== 1 ? <span className="muted"> × {r.quantity}</span> : null}
              <span className="muted"> · {fmtDate(r.startDate)} – {fmtDate(r.endDate)} · {r.visit ? `${visitNumber(r.visit.number)} ` : ""}{roundStatus(e, r, today)}</span>
              <div className="muted" style={{ fontSize: 13 }}>
                Regular {formatMoney(r.regularPriceCents ?? r.unitPriceCents!)}{offRegular(r) ? ` · this season ${formatMoney(r.unitPriceCents!)}` : ""}
                {locked(r) ? " · already started, done or invoiced: a temporary price can't change it" : kind === "permanent" && !roundOpen(r) ? " · already started, done or invoiced: this sets what it renews at" : ""}
              </div>
            </div>
            <input aria-label={`${r.name} price`} inputMode="decimal" disabled={locked(r) || save.busy} value={prices[r.roundId] ?? ""} onChange={(ev) => setPrices((p) => ({ ...p, [r.roundId]: ev.target.value }))} />
          </Fragment>
        ))}
      </div>
      <div className="muted" style={{ fontSize: 13 }} data-price-preview>
        Still to come this season: {formatMoney(comingWas)}{comingNow !== comingWas ? <> → <strong>{formatMoney(comingNow)}</strong></> : null}.{" "}
        Renews at {formatMoney(renewsWas)}{renewsNow !== renewsWas ? <> → <strong>{formatMoney(renewsNow)}</strong></> : null} a season.
        {" "}Nothing is sent to the customer.
      </div>
      <ErrorBox error={save.error ?? (bad ? "Check the prices: each needs an amount of 0 or more." : null)} />
      <div className="row">
        <button className="btn primary" disabled={save.busy || (!changed.length && !yardChanged) || bad}>{save.busy ? "Saving…" : !changed.length ? (yardChanged ? `Change to ${PACKAGE_YARD_LABELS[yard as PackageYard].toLowerCase()}` : "Change prices") : `${yardChanged ? `${PACKAGE_YARD_LABELS[yard as PackageYard]}, and change` : "Change"} ${changed.length} price${changed.length === 1 ? "" : "s"} ${kind === "temporary" ? "for this season" : when}`}</button>
        <button type="button" className="btn" onClick={onClose}>Cancel</button>
      </div>
      {(history.data?.items.length ?? 0) > 0 && (
        <details className="package-fold" data-price-history>
          <summary>Price changes so far ({history.data!.items.length})</summary>
          <ul className="package-lines">
            {history.data!.items.map((c) => <li key={c.id}><span className="muted">{fmtDate(String(c.at).slice(0, 10))}{c.by ? ` · ${c.by}` : ""} · </span><strong style={{ fontWeight: 600 }}>{c.round}</strong>: {priceChangeText(c)}{c.everyone ? <span className="muted"> · with everyone on the package</span> : null}</li>)}
          </ul>
        </details>
      )}
    </form>
  );
}

/** `treatedArea`: what the round treats at this property (its service's to start with). */
type Pick = { include: boolean; quantity: string; price: string; hours: string; scheduleMissed: boolean; treatedArea: TreatedArea };

function AddPackage({ properties, taken, today, onClose, onDone }: { properties: PropertyOption[]; taken: Enrollment[]; today: string; onClose: () => void; onDone: (e: Enrollment, created: number) => void }) {
  const pkgs = useApi<Package[]>("/packages");
  const services = useServices(true);
  const [propertyId, setPropertyId] = useState(properties.length === 1 ? properties[0].id : "");
  const [packageId, setPackageId] = useState("");
  const [renewal, setRenewal] = useState<PackageRenewal>("auto");
  const [crewId, setCrewId] = useState("");
  const [notes, setNotes] = useState("");
  const [picks, setPicks] = useState<Record<string, Pick>>({});
  const save = useAction();
  const property = properties.find((p) => p.id === propertyId) ?? null;
  // It starts on the property's assigned truck.
  const [truckFilled, setTruckFilled] = useState(false);
  useEffect(() => { if (property?.preferredCrewId && (!crewId || truckFilled)) { setCrewId(property.preferredCrewId); setTruckFilled(true); } }, [property?.id]); // eslint-disable-line react-hooks/exhaustive-deps
  const pkg = pkgs.data?.find((p) => p.id === packageId) ?? null;
  // The price list's price for this lawn, round by round (the package's own rate wins).
  const listed = useMemo(() => (pkg && property ? packageToLines(pkg.rounds.map((r) => ({ serviceTypeId: r.serviceTypeId, description: r.name, quantity: 1, unitPriceCents: r.unitPriceCents })), services.list as never, property as never) : []), [pkg, property, services.list]);
  // A new package or property: every round ticked and priced, except ones whose window is already over.
  useEffect(() => {
    if (!pkg) return setPicks({});
    setPicks(Object.fromEntries(pkg.rounds.map((r, i) => [r.id!, {
      include: true, quantity: "1", price: listed[i]?.unitPriceCents != null ? dollars(listed[i].unitPriceCents!) : "", hours: r.budgetedHours != null ? String(r.budgetedHours) : "", scheduleMissed: false,
      treatedArea: asTreatedArea(services.list.find((s) => s.id === r.serviceTypeId)?.treatedArea),
    }])));
  }, [packageId, propertyId, listed.length]); // eslint-disable-line react-hooks/exhaustive-deps
  const setPick = (id: string, patch: Partial<Pick>) => setPicks((ps) => ({ ...ps, [id]: { ...ps[id], ...patch } }));
  const offered = (pkgs.data ?? []).filter((p) => !taken.some((e) => e.packageId === p.id && e.propertyId === propertyId));
  const making = (r: PackageRound) => { const p = picks[r.id!]; return !!p?.include && (!roundMissed(r, today) || p.scheduleMissed); };
  const total = pkg ? pkg.rounds.reduce((s, r) => { const p = picks[r.id!]; const cents = p ? toCents(p.price || "0") : 0; return s + (making(r) && Number.isFinite(cents) ? lineAmount({ quantity: Number(p.quantity) || 0, unitPriceCents: cents }) : 0); }, 0) : 0;
  const count = pkg ? pkg.rounds.filter(making).length : 0;
  const noSize = !!property && !property.lawnSqFt;
  // The property's map code may carry a trip charge: each round's work order gets it as its own line.
  const charges = useApi<{ tripCharges: boolean; codes: { code: string; tripChargeCents: number }[] }>("/map-codes/summary");
  const trip = charges.data?.tripCharges ? tripChargeFor(charges.data.codes, property?.mapCode) : 0;
  return (
    <form className="stack todo-form" style={{ marginTop: 12 }} onSubmit={(e) => {
      e.preventDefault();
      if (!pkg) return;
      save.run(async () => {
        const rounds = pkg.rounds.map((r) => {
          const p = picks[r.id!];
          const cents = p.price.trim() === "" ? null : toCents(p.price);
          if (p.include && cents != null && !Number.isFinite(cents)) throw new Error(`Check the rate for ${r.name}`);
          // Only a treated area changed from the service's is kept for the property (so it follows the service otherwise).
          const own = asTreatedArea(services.list.find((s) => s.id === r.serviceTypeId)?.treatedArea);
          return { roundId: r.id, include: p.include, quantity: Number(p.quantity) || 1, unitPriceCents: cents, budgetedHours: p.hours.trim() === "" ? null : Number(p.hours), scheduleMissed: p.scheduleMissed, treatedArea: r.serviceTypeId && p.treatedArea !== own ? p.treatedArea : null };
        });
        const made = await api<Enrollment & { created: number }>("/packages/enrollments", { body: { propertyId, packageId, renewal, crewId, notes, rounds } });
        onDone(made, made.created);
      });
    }}>
      <div className="formgrid">
        {properties.length > 1 && (
          <label>Property *<select required value={propertyId} onChange={(e) => { setPropertyId(e.target.value); setPackageId(""); }}>
            <option value="">Pick a property…</option>
            {properties.map((p) => <option key={p.id} value={p.id}>{p.address}</option>)}
          </select></label>
        )}
        <label>Package *<select required value={packageId} disabled={!propertyId} onChange={(e) => setPackageId(e.target.value)}>
          <option value="">{pkgs.data && !offered.length ? "No packages to add" : "Pick a package…"}</option>
          {offered.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
        </select></label>
        <label title="What happens when the season ends">When the season ends<select value={renewal} onChange={(e) => setRenewal(e.target.value as PackageRenewal)}>{PACKAGE_RENEWALS.map((r) => <option key={r} value={r}>{PACKAGE_RENEWAL_LABELS[r]}</option>)}</select></label>
        <label title="The truck its rounds go to">Truck<CrewSelect value={crewId} onChange={(v) => { setCrewId(v); setTruckFilled(false); }} />{truckFilled && crewId && crewId === property?.preferredCrewId && <span className="muted" style={{ fontSize: 12 }}>The property&apos;s assigned truck</span>}</label>
        <label>Notes (optional)<input maxLength={2000} value={notes} onChange={(e) => setNotes(e.target.value)} placeholder="Sold by phone, prepaying in March…" /></label>
      </div>
      {pkgs.data && !pkgs.data.length && <p className="muted" style={{ margin: 0 }}>No packages yet. An admin adds them under <Link href="/price-list#packages">Products &amp; services</Link>.</p>}
      {pkg && noSize && <p className="warn-text" style={{ margin: 0 }}>This property has no lawn size yet, so rounds priced from the lawn have no rate. Type the rates, or measure the lawn first.</p>}
      {pkg && (
        <div className="tablewrap">
          <table className="invoice-lines package-rounds">
            <thead><tr><th style={{ width: 44 }} title="Untick a round this property doesn't get">Inc.</th><th>Round</th><th>Window</th><th style={{ width: 70 }}>Min. days</th><th style={{ width: 70 }}>Qty</th><th style={{ width: 130 }}>Rate</th><th style={{ width: 80 }}>Hours</th><th style={{ width: 90, textAlign: "right" }}>Amount</th></tr></thead>
            <tbody>{pkg.rounds.map((r, i) => {
              const p = picks[r.id!];
              if (!p) return null;
              const missed = roundMissed(r, today);
              const on = making(r);
              const cents = toCents(p.price || "0");
              const list = listed[i]?.unitPriceCents ?? null;
              const service = services.list.find((s) => s.id === r.serviceTypeId);
              return (
                <tr key={r.id} style={{ opacity: on ? 1 : 0.6 }}>
                  <td><input type="checkbox" aria-label={`Include ${r.name}`} checked={p.include} onChange={(e) => setPick(r.id!, { include: e.target.checked })} /></td>
                  <td>
                    <strong>{r.name}</strong>{service && service.name !== r.name && <div className="muted" style={{ fontSize: 12 }}>{service.name}</div>}{r.notes && <div className="muted" style={{ fontSize: 12 }}>{r.notes}</div>}
                    {service && p.include && <TreatedAreaPicker label={`${r.name} chemical treated area`} value={p.treatedArea} onChange={(treatedArea) => setPick(r.id!, { treatedArea })} />}
                  </td>
                  <td>
                    {fmtDate(r.startDate)} – {fmtDate(r.endDate)}
                    {missed && p.include && (
                      <div className="missed-round" title="Its window is over. Tick to put it on the waiting list anyway, due now.">
                        <span className="badge warn">Missed</span>
                        <label><input type="checkbox" checked={p.scheduleMissed} onChange={(e) => setPick(r.id!, { scheduleMissed: e.target.checked })} /> Schedule anyway</label>
                      </div>
                    )}
                  </td>
                  <td>{r.minDays ?? <span className="muted">—</span>}</td>
                  <td><input aria-label={`${r.name} quantity`} inputMode="decimal" disabled={!p.include} value={p.quantity} onChange={(e) => setPick(r.id!, { quantity: e.target.value })} /></td>
                  <td>
                    <div className="row nowrap">
                      <input aria-label={`${r.name} rate`} inputMode="decimal" required={p.include} disabled={!p.include} placeholder="0.00" value={p.price} onChange={(e) => setPick(r.id!, { price: e.target.value })} />
                      {i < pkg.rounds.length - 1 && p.price.trim() !== "" && <button type="button" className="btn fill-down" title="Use this rate for every round below" aria-label={`Use ${r.name}'s rate for every round below`} onClick={() => setPicks((ps) => Object.fromEntries(pkg.rounds.map((x, j) => [x.id!, j > i ? { ...ps[x.id!], price: p.price } : ps[x.id!]])))}>↓</button>}
                    </div>
                    {/* Where the rate came from, and a way back to it after a change (like Service Autopilot's rate lookup). */}
                    {list != null && (
                      <div className="muted" style={{ fontSize: 12 }}>
                        {r.unitPriceCents != null ? "Package rate" : "Price list"} {formatMoney(list)}
                        {p.include && cents !== list && <> · <button type="button" className="linklike" onClick={() => setPick(r.id!, { price: dollars(list) })}>use</button></>}
                      </div>
                    )}
                  </td>
                  <td><input aria-label={`${r.name} budgeted hours`} inputMode="decimal" disabled={!p.include} placeholder="Auto" value={p.hours} onChange={(e) => setPick(r.id!, { hours: e.target.value })} /></td>
                  <td style={{ textAlign: "right" }}>{on && Number.isFinite(cents) ? formatMoney(lineAmount({ quantity: Number(p.quantity) || 0, unitPriceCents: cents })) : <span className="muted">—</span>}</td>
                </tr>
              );
            })}</tbody>
            <tfoot>
              <tr><td colSpan={6} className="muted">{count} round{count === 1 ? "" : "s"} will go on the waiting list, each eligible from its start date and due by its end.</td><td style={{ textAlign: "right" }}><strong>Season</strong></td><td style={{ textAlign: "right" }}><strong>{formatMoney(total)}</strong></td></tr>
              {trip > 0 && count > 0 && <tr><td colSpan={6} className="muted">Each round&apos;s work order also gets Map Code {property?.mapCode}&apos;s {formatMoney(trip)} trip charge.</td><td style={{ textAlign: "right" }}>Trip charges</td><td style={{ textAlign: "right" }}>{formatMoney(trip * count)}</td></tr>}
            </tfoot>
          </table>
        </div>
      )}
      <ErrorBox error={save.error} />
      <div className="row">
        <button className="btn primary" disabled={save.busy || !pkg || !count}>{save.busy ? "Adding…" : "Add package"}</button>
        <button type="button" className="btn" onClick={onClose}>Cancel</button>
      </div>
    </form>
  );
}
