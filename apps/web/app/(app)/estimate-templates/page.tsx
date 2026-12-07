"use client";
import { useState } from "react";
import { ESTIMATE_DEPOSIT_MODES, formatMoney } from "@crewdesk/shared";
import { api } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { useAction, useApi } from "@/lib/hooks";
import { Empty, ErrorBox, PageHead } from "@/components/ui";
import { TemplatesTabs } from "@/components/templates-tabs";
import { LayoutPicks } from "@/components/estimate-layout-editor";
import { ServiceOptions } from "@/components/invoices";

type TLine = { serviceTypeId: string | null; packageId?: string | null; description: string; quantity: number; unitPriceCents: number | null; visits: number; optional: boolean; selected: boolean; recommended: boolean };
type Template = {
  layoutId?: string | null; textLayoutId?: string | null;
  id: string; name: string; title: string | null; packageId: string | null; package: { id: string; name: string; active: boolean } | null; lines: TLine[];
  customerNotes: string | null; terms: string | null; validDays: number | null; depositMode: string; depositKind: string | null; depositValue: number | null; active: boolean;
};
type Draft = { serviceTypeId: string; packageId: string; description: string; quantity: string; price: string; visits: string; optional: boolean; selected: boolean; recommended: boolean };
const DEPOSIT_LABELS: Record<string, string> = { default: "The company's rule", none: "No deposit", custom: "Its own" };

/**
 * Resources → Templates → Estimate Templates: a package (always included) and add-on services the customer can tick, ready to
 * quote. On a new estimate, "Start from template" fills it in, priced from the property's lawn size.
 */
export default function EstimateTemplatesPage() {
  const { can } = useAuth();
  const list = useApi<Template[]>(can("manager", "customers") ? "/estimate-templates" : null);
  const [editing, setEditing] = useState<Template | "new" | null>(null);
  const act = useAction();
  if (!can("manager", "customers")) return <><PageHead title="Estimate Templates" /><p className="muted">Estimate templates need Customers &amp; billing access.</p></>;
  return (
    <>
      <PageHead title="Estimate Templates" sub="A package and add-ons ready to quote. On a new estimate, Start from template fills it in, priced from the property's lawn size.">
        <button className="btn primary" onClick={() => setEditing("new")}>New Template</button>
      </PageHead>
      <TemplatesTabs current="estimates" />
      {editing && <TemplateForm t={editing === "new" ? null : editing} onDone={() => { setEditing(null); list.reload(); }} />}
      <ErrorBox error={list.error || act.error} />
      <div className="card">
        {list.data?.length ? (
          <div className="tablewrap">
            <table>
              <thead><tr><th>Name</th><th>Package</th><th>Add-ons</th><th>Good for</th><th /></tr></thead>
              <tbody>{list.data.map((t) => (
                <tr key={t.id} className={t.active ? undefined : "muted"}>
                  <td><strong>{t.name}</strong>{t.title && <div className="muted" style={{ fontSize: 13 }}>{t.title}</div>}{!t.active && <span className="badge" style={{ marginLeft: 6 }}>Inactive</span>}</td>
                  <td>{t.package ? t.package.name : <span className="muted">None</span>}</td>
                  <td>{t.lines.length ? t.lines.map((l) => (l.packageId ? `${l.description} (package)` : l.description)).join(", ") : <span className="muted">None</span>}</td>
                  <td>{t.validDays ? `${t.validDays} days` : "No end"}</td>
                  <td className="row" style={{ justifyContent: "flex-end" }}>
                    <button className="btn" onClick={() => setEditing(t)}>Edit</button>
                    <button className="btn danger" disabled={act.busy} onClick={() => confirm(`Delete the template ${t.name}? Estimates made from it stay as they are.`) && act.run(async () => { await api(`/estimate-templates/${t.id}`, { method: "DELETE" }); list.reload(); })}>Delete</button>
                  </td>
                </tr>
              ))}</tbody>
            </table>
          </div>
        ) : list.data ? <Empty>No templates yet. Make one here, or use Save as Template on any estimate.</Empty> : null}
      </div>
    </>
  );
}

function TemplateForm({ t, onDone }: { t: Template | null; onDone: () => void }) {
  const services = useApi<{ id: string; name: string; active: boolean }[]>("/service-types");
  const pkgs = useApi<{ id: string; name: string; active: boolean; rounds: { id: string; name: string; unitPriceCents: number | null }[] }[]>("/packages?all=1");
  const [name, setName] = useState(t?.name ?? "");
  const [title, setTitle] = useState(t?.title ?? "");
  const [packageId, setPackageId] = useState(t?.packageId ?? "");
  const [lines, setLines] = useState<Draft[]>((t?.lines ?? []).map((l) => ({
    serviceTypeId: l.serviceTypeId ?? "", packageId: l.packageId ?? "", description: l.description, quantity: String(l.quantity), price: l.unitPriceCents != null ? (l.unitPriceCents / 100).toFixed(2) : "",
    visits: String(l.visits), optional: l.optional, selected: l.selected, recommended: l.recommended,
  })));
  const [notes, setNotes] = useState(t?.customerNotes ?? "");
  const [terms, setTerms] = useState(t?.terms ?? "");
  const [validDays, setValidDays] = useState(t?.validDays ? String(t.validDays) : "");
  const [depositMode, setDepositMode] = useState(t?.depositMode ?? "default");
  const [depositKind, setDepositKind] = useState<"amount" | "percent">((t?.depositKind as "amount" | "percent") ?? "percent");
  const [depositValue, setDepositValue] = useState(t?.depositValue != null ? (t.depositKind === "amount" ? (t.depositValue / 100).toFixed(2) : String(t.depositValue)) : "");
  const [active, setActive] = useState(t?.active ?? true);
  const [looks, setLooks] = useState({ layoutId: t?.layoutId ?? "", textLayoutId: t?.textLayoutId ?? "" });
  const act = useAction();
  const set = (i: number, patch: Partial<Draft>) => setLines((ls) => ls.map((l, k) => (k === i ? { ...l, ...patch } : l)));
  const pkg = pkgs.data?.find((p) => p.id === packageId);
  const cents = (v: string) => Math.round((Number(v.replace(/[$,\s]/g, "")) || 0) * 100);
  return (
    <form className="card stack" data-lkey="new-template" onSubmit={(e) => {
      e.preventDefault();
      act.run(async () => {
        const body = {
          name, title: title || null, packageId: packageId || null, customerNotes: notes || null, terms: terms || null, validDays: validDays ? Number(validDays) : null, active,
          layoutId: looks.layoutId || null, textLayoutId: looks.textLayoutId || null,
          depositMode, depositKind: depositMode === "custom" ? depositKind : null, depositValue: depositMode === "custom" ? (depositKind === "amount" ? cents(depositValue) : Number(depositValue) || 0) : null,
          lines: lines.filter((l) => l.description.trim()).map((l) => ({
            serviceTypeId: l.packageId ? null : l.serviceTypeId || null, packageId: l.packageId || null, description: l.description.trim(), quantity: Number(l.quantity) || 1, unitPriceCents: l.packageId || !l.price.trim() ? null : cents(l.price),
            visits: Math.max(1, Math.round(Number(l.visits) || 1)), optional: l.optional, selected: l.optional && l.selected, recommended: l.recommended,
          })),
        };
        await api(t ? `/estimate-templates/${t.id}` : "/estimate-templates", { method: t ? "PUT" : "POST", body });
        onDone();
      });
    }}>
      <h2 style={{ fontSize: 16, margin: 0 }}>{t ? `Edit ${t.name}` : "New Template"}</h2>
      <div className="formgrid">
        <label>Template name *<input required maxLength={120} value={name} onChange={(e) => setName(e.target.value)} placeholder="Eco Lawn Program + add-ons" /></label>
        <label>Estimate title (the customer sees it)<input maxLength={300} value={title} onChange={(e) => setTitle(e.target.value)} placeholder="2027 lawn care program" /></label>
        <label>Package
          <select value={packageId} onChange={(e) => setPackageId(e.target.value)}>
            <option value="">None</option>
            {(pkgs.data ?? []).filter((p) => p.active || p.id === packageId).map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
          </select>
          <span className="muted field-hint">{pkg ? `Its ${pkg.rounds.length} rounds go on the estimate, always included (the customer can't untick them).` : "Its rounds go on the estimate, always included."}</span>
        </label>
      </div>
      <div className="stack" style={{ gap: 6 }}>
        <span className="todo-label">Add-ons: services and packages</span>
        <span className="muted field-hint">Leave a service&apos;s price blank to price it from each property&apos;s lawn size. Optional add-ons are the ones the customer ticks; a package is ticked whole (all its rounds).</span>
        {lines.length > 0 && (
          <div className="tablewrap">
            <table className="lb-services">
              <thead><tr><th>Service</th><th>Name on the estimate</th><th style={{ width: 70 }}>Qty</th><th style={{ width: 70 }}>Visits</th><th style={{ width: 110 }}>Price each</th><th>Customer</th><th style={{ width: 40 }} /></tr></thead>
              <tbody>{lines.map((l, i) => l.packageId ? (
                <tr key={i}>
                  <td><select aria-label={`Add-on ${i + 1} package`} value={l.packageId} onChange={(e) => { const p = pkgs.data?.find((x) => x.id === e.target.value); set(i, { packageId: e.target.value, description: p?.name ?? l.description }); }}>
                    {(pkgs.data ?? []).filter((p) => (p.active && p.id !== packageId) || p.id === l.packageId).map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
                  </select></td>
                  <td><input aria-label={`Add-on ${i + 1} name`} required value={l.description} onChange={(e) => set(i, { description: e.target.value })} /></td>
                  <td colSpan={3} className="muted" style={{ fontSize: 13 }}>Package: {pkgs.data?.find((p) => p.id === l.packageId)?.rounds.length ?? 0} rounds, priced per application for each lawn</td>
                  <td className="stack" style={{ gap: 2 }}>
                    <label className="check"><input type="checkbox" checked={l.optional} onChange={(e) => set(i, { optional: e.target.checked })} /> Optional</label>
                    {l.optional && <label className="check"><input type="checkbox" checked={l.selected} onChange={(e) => set(i, { selected: e.target.checked })} /> Starts ticked</label>}
                    <label className="check"><input type="checkbox" checked={l.recommended} onChange={(e) => set(i, { recommended: e.target.checked })} /> Recommended</label>
                  </td>
                  <td><button type="button" className="btn" aria-label={`Take off add-on ${i + 1}`} onClick={() => setLines((ls) => ls.filter((_, k) => k !== i))}>×</button></td>
                </tr>
              ) : (
                <tr key={i}>
                  <td><select aria-label={`Add-on ${i + 1} service`} value={l.serviceTypeId} onChange={(e) => { const s = services.data?.find((x) => x.id === e.target.value); set(i, { serviceTypeId: e.target.value, description: !l.description || services.data?.some((x) => x.name === l.description) ? s?.name ?? "" : l.description }); }}>
                    <option value="">Custom line</option>
                    <ServiceOptions list={(services.data ?? []).filter((s) => s.active || s.id === l.serviceTypeId)} />
                  </select></td>
                  <td><input aria-label={`Add-on ${i + 1} name`} required value={l.description} onChange={(e) => set(i, { description: e.target.value })} /></td>
                  <td><input aria-label={`Add-on ${i + 1} quantity`} inputMode="decimal" value={l.quantity} onChange={(e) => set(i, { quantity: e.target.value })} /></td>
                  <td><input aria-label={`Add-on ${i + 1} visits`} inputMode="numeric" value={l.visits} onChange={(e) => set(i, { visits: e.target.value })} /></td>
                  <td><input aria-label={`Add-on ${i + 1} price`} inputMode="decimal" value={l.price} onChange={(e) => set(i, { price: e.target.value })} placeholder={l.serviceTypeId ? "From lawn size" : "0.00"} /></td>
                  <td className="stack" style={{ gap: 2 }}>
                    <label className="check"><input type="checkbox" checked={l.optional} onChange={(e) => set(i, { optional: e.target.checked })} /> Optional</label>
                    {l.optional && <label className="check"><input type="checkbox" checked={l.selected} onChange={(e) => set(i, { selected: e.target.checked })} /> Starts ticked</label>}
                    <label className="check"><input type="checkbox" checked={l.recommended} onChange={(e) => set(i, { recommended: e.target.checked })} /> Recommended</label>
                  </td>
                  <td><button type="button" className="btn" aria-label={`Take off add-on ${i + 1}`} onClick={() => setLines((ls) => ls.filter((_, k) => k !== i))}>×</button></td>
                </tr>
              ))}</tbody>
            </table>
          </div>
        )}
        <div className="row">
          <button type="button" className="btn" onClick={() => setLines((ls) => [...ls, { serviceTypeId: "", packageId: "", description: "", quantity: "1", price: "", visits: "1", optional: true, selected: false, recommended: false }])}>Add a service</button>
          <select aria-label="Add a package" value="" style={{ width: "auto" }} onChange={(e) => { const p = pkgs.data?.find((x) => x.id === e.target.value); if (p) setLines((ls) => [...ls, { serviceTypeId: "", packageId: p.id, description: p.name, quantity: "1", price: "", visits: "1", optional: true, selected: false, recommended: false }]); }}>
            <option value="">Add a package…</option>
            {(pkgs.data ?? []).filter((p) => p.active && p.id !== packageId && !lines.some((l) => l.packageId === p.id)).map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
          </select>
        </div>
      </div>
      <div className="formgrid">
        <label>Good for (days)<input inputMode="numeric" value={validDays} onChange={(e) => setValidDays(e.target.value)} placeholder="No end" /></label>
        <LayoutPicks layoutId={looks.layoutId} textLayoutId={looks.textLayoutId} onChange={setLooks} />
        <label>Deposit to accept
          <select value={depositMode} onChange={(e) => setDepositMode(e.target.value)}>{ESTIMATE_DEPOSIT_MODES.map((m) => <option key={m} value={m}>{DEPOSIT_LABELS[m] ?? m}</option>)}</select>
        </label>
        {depositMode === "custom" && (
          <label>Deposit
            <div className="row" style={{ gap: 4, flexWrap: "nowrap" }}>
              <select value={depositKind} onChange={(e) => setDepositKind(e.target.value as "amount" | "percent")} aria-label="Deposit type" style={{ width: "auto" }}><option value="percent">%</option><option value="amount">$</option></select>
              <input inputMode="decimal" value={depositValue} onChange={(e) => setDepositValue(e.target.value)} aria-label="Deposit amount" />
            </div>
          </label>
        )}
      </div>
      <label>Notes the customer sees<textarea rows={2} maxLength={5000} value={notes} onChange={(e) => setNotes(e.target.value)} /></label>
      <label>Terms<textarea rows={2} maxLength={5000} value={terms} onChange={(e) => setTerms(e.target.value)} /></label>
      <label className="check"><input type="checkbox" checked={active} onChange={(e) => setActive(e.target.checked)} /> Offered on new estimates</label>
      <ErrorBox error={act.error} />
      <div className="row"><button className="btn primary" disabled={act.busy}>{act.busy ? "Saving…" : "Save Template"}</button><button type="button" className="btn" onClick={onDone}>Cancel</button></div>
      {pkg && <p className="muted" style={{ margin: 0, fontSize: 13 }}>{pkg.name}: {pkg.rounds.map((r) => r.name).join(", ")}{pkg.rounds.some((r) => r.unitPriceCents != null) ? ` (set prices: ${pkg.rounds.filter((r) => r.unitPriceCents != null).map((r) => formatMoney(r.unitPriceCents!)).join(", ")})` : " (priced from the lawn size)"}.</p>}
    </form>
  );
}
