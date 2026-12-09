"use client";
import { useState } from "react";
import {
  MIX_UNITS, ODAFF_RULE, PEST_TARGET_MAX, PRODUCT_TYPES, PRODUCT_TYPE_LABELS,
  SIGNAL_WORDS, SIGNAL_WORD_LABELS, costPerUseUnitCents, describeRate, familyOf, formatMoney, formatRateAmount, overLabelMax, rateCostPer1000Cents, round3,
  type EnteredAmount, type EnteredRate, type ProductType,
} from "@crewdesk/shared";
import { RateEntry, SizeEntry, blankDraft, draftFrom, draftPer1000, fitDraft, fitSize, rateBody, sizeBody, sizeDraftFrom, sizeInUseUnit, type RateDraft } from "@/components/rate-entry";
import { useAction, useApi, useNewForm } from "@/lib/hooks";
import { API_URL, api, fmtDate } from "@/lib/api";
import { Empty, ErrorBox, PageHead } from "@/components/ui";
import { toCents } from "@/components/invoices";

interface Rate { id: string; name: string; amountPer1000: number; entered: EnteredRate | null; method: string; carrierGalPer1000: number | null; applicationMethodId: string | null }
export interface Method { id: string; name: string; galPer1000: number | null; active: boolean; sortOrder: number; timesUsed: number }
interface Cost { id: string; costPerPurchaseUnitCents: number; vendor: string | null; effectiveFrom: string }
interface Product {
  id: string; name: string; productType: string; epaRegNo: string | null; restrictedUse: boolean; signalWord: string;
  reiHours: number | null; targets: string[]; useUnit: string; purchaseUnitName: string | null; purchaseUnitSize: number | null;
  labelMaxPer1000: number | null; labelMaxEntered: EnteredRate | null; purchaseSizeEntered: EnteredAmount | null; customerNote: string | null; trackRecords: boolean; active: boolean;
  requiredAdjuvant: string | null; requiredDriftAgent: string | null;
  rates: Rate[]; costs: Cost[]; currentCost: Omit<Cost, "id"> | null; costPerUseUnitCents: number | null;
  /** Its current label (the newest uploaded), if any. */
  labelId?: string | null;
}

/** Fractional cents (a few cents of product per 1,000 sq ft) shown to the cent, or to a tenth of a cent when small. */
const money = (c: number) => (c < 100 && c % 1 ? `$${(c / 100).toFixed(3)}` : formatMoney(Math.round(c)));
const short = (unit: string) => formatRateAmount(1, unit).replace(/^1 /, "");

/** The product list: chemicals and fertilizers, once each, for budgeting and chemical records. */
export default function Products() {
  // Everyone who can open Chemical Tracking keeps the product list.
  const admin = true;
  const [q, setQ] = useState("");
  const [all, setAll] = useState(false);
  const list = useApi<Product[]>(`/products?${new URLSearchParams({ ...(all ? { all: "1" } : {}), ...(q.trim() ? { q: q.trim() } : {}) })}`);
  const [editing, setEditing] = useState<Product | "new" | null>(null);
  useNewForm(() => { if (admin) setEditing("new"); });
  const rows = list.data ?? [];
  return (
    <>
      <PageHead title="Products"
        sub="Chemicals and fertilizers, listed once each with their rates for each application method and their costs. Budgets, estimates and chemical records use these, never the Spray Mix Calculator.">
        {admin && <button className="btn primary" onClick={() => setEditing("new")}>Add product</button>}
      </PageHead>
      {editing && <ProductForm key={editing === "new" ? "new" : editing.id} product={editing === "new" ? null : editing} onDone={(saved) => { setEditing(saved ?? null); list.reload(); }} onClose={() => { setEditing(null); list.reload(); }} />}
      <div className="row" style={{ marginBottom: 12 }}>
        <input type="search" placeholder="Search name or EPA #" value={q} onChange={(e) => setQ(e.target.value)} style={{ maxWidth: 320 }} />
        <label className="check"><input type="checkbox" checked={all} onChange={(e) => setAll(e.target.checked)} /> Show inactive</label>
      </div>
      <ErrorBox error={list.error} />
      <div className="card tablewrap">
        {rows.length ? (
          <table>
            <thead><tr><th>Product</th><th>Type</th><th>Rates</th><th>Cost</th><th>Records</th>{admin && <th />}</tr></thead>
            <tbody>{rows.map((p) => (
              <tr key={p.id} style={{ opacity: p.active ? 1 : 0.6 }}>
                <td>
                  <strong>{p.name}</strong>
                  {p.epaRegNo && <div className="muted">EPA {p.epaRegNo}</div>}
                </td>
                <td>{PRODUCT_TYPE_LABELS[p.productType as ProductType] ?? p.productType}</td>
                <td>{p.rates.length ? p.rates.map((r) => {
                  const c = rateCostPer1000Cents(r.amountPer1000, p.costPerUseUnitCents);
                  return <div key={r.id}>{r.name}: {describeRate(r, p.useUnit)}{c != null && <span className="muted"> · {money(c)}</span>}</div>;
                }) : <span className="muted">No rates yet</span>}</td>
                <td>{p.currentCost ? (
                  <>
                    {formatMoney(p.currentCost.costPerPurchaseUnitCents)}{p.purchaseUnitName ? ` / ${p.purchaseUnitName}` : ""}
                    {p.costPerUseUnitCents != null && <div className="muted">{money(p.costPerUseUnitCents)} per {short(p.useUnit)}</div>}
                  </>
                ) : <span className="badge warn">no cost</span>}</td>
                <td>
                  {p.trackRecords ? <span className="badge ok">tracked</span> : <span className="muted">not tracked</span>}
                  {p.trackRecords && !p.labelId && <> <span className="badge warn" title="Upload its label (Edit): techs open it from the app">no label</span></>}
                  {p.restrictedUse && <> <span className="badge bad">RUP</span></>}
                  {!p.active && <> <span className="badge">inactive</span></>}
                </td>
                {admin && <td><button className="btn" onClick={() => setEditing(p)}>Edit</button></td>}
              </tr>
            ))}</tbody>
          </table>
        ) : list.loading ? <Empty>Loading…</Empty> : <Empty>{q ? "No products match." : "No products yet. Add the chemicals and fertilizers you apply."}</Empty>}
      </div>
    </>
  );
}

const num = (v: string) => (v.trim() === "" ? null : Number(v.replace(/[,\s]/g, "")));
const str = (n: number | null | undefined) => (n == null ? "" : String(n));

interface RateRow { id?: string; name: string; draft: RateDraft; methodId: string }

/**
 * A product: what chemical records need, then its rates and cost. Rates are typed the way the label prints them,
 * per acre (the industry's way, the default for a new rate) or per 1,000 sq ft, in pints, quarts, fl oz, lb or oz;
 * Crewdesk keeps each as product per 1,000 sq ft in the "Measured in" unit, which is what techs see in the field.
 */
function ProductForm({ product, onDone, onClose }: { product: Product | null; onDone: (saved?: Product) => void; onClose: () => void }) {
  const p = product;
  const [f, setF] = useState({
    name: p?.name ?? "", productType: (p?.productType ?? "herbicide") as ProductType, epaRegNo: p?.epaRegNo ?? "", restrictedUse: p?.restrictedUse ?? false,
    signalWord: p?.signalWord ?? "none", reiHours: str(p?.reiHours), targets: p?.targets ?? ([] as string[]),
    useUnit: p?.useUnit ?? "ounces liquid", purchaseUnitName: p?.purchaseUnitName ?? "",
    customerNote: p?.customerNote ?? "", trackRecords: p?.trackRecords ?? true, active: p?.active ?? true,
    requiredAdjuvant: p?.requiredAdjuvant ?? "", requiredDriftAgent: p?.requiredDriftAgent ?? "",
  });
  const set = <K extends keyof typeof f>(k: K, v: (typeof f)[K]) => setF((x) => ({ ...x, [k]: v }));
  const useUnit = f.useUnit;
  const methods = useApi<Method[]>("/chemical-tracking/methods");
  const methodList = (methods.data ?? []).filter((m) => m.active || (p?.rates ?? []).some((r) => r.applicationMethodId === m.id));
  // A new rate or label max starts per acre, the way labels print them.
  const perAcre = (d: RateDraft): RateDraft => ({ ...d, per: "acre" });
  const [labelMax, setLabelMax] = useState<RateDraft>(() => (p ? draftFrom(p.labelMaxEntered, p.labelMaxPer1000, useUnit) : perAcre(blankDraft(useUnit))));
  const [size, setSize] = useState(() => sizeDraftFrom(p?.purchaseSizeEntered, p?.purchaseUnitSize, useUnit));
  const [rates, setRates] = useState<RateRow[]>(() => (p?.rates.length
    ? p.rates.map((r) => ({ id: r.id, name: r.name, draft: draftFrom(r.entered, r.amountPer1000, useUnit), methodId: r.applicationMethodId ?? "" }))
    : [{ name: "", draft: perAcre(blankDraft(useUnit)), methodId: "" }]));
  const [cost, setCost] = useState({ amount: "", vendor: "", from: new Date().toISOString().slice(0, 10) });
  const [nitrogen, setNitrogen] = useState({ pct: "", lbN: "1" });
  /** A new product's label, uploaded as soon as the product is saved. */
  const [labelFile, setLabelFile] = useState<File | null>(null);
  const { busy, error, run, setError } = useAction();
  const unit = short(useUnit);
  const perUse = p?.currentCost ? costPerUseUnitCents(p.currentCost.costPerPurchaseUnitCents, sizeInUseUnit(size, useUnit)) : null;
  const maxPer1000 = draftPer1000(labelMax, useUnit);
  /** "Measured in" changed: every rate is sent as typed from now on, and a unit the new one can't take moves to its own. */
  const changeUnit = (u: string) => {
    set("useUnit", u);
    setLabelMax((d) => fitDraft(d, u));
    setSize((d) => fitSize(d, u));
    setRates((list) => list.map((r) => ({ ...r, draft: fitDraft(r.draft, u) })));
  };
  const nPct = num(nitrogen.pct), nLb = num(nitrogen.lbN);
  const fromN = nPct && nPct > 0 && nLb && nLb > 0 ? nLb / (nPct / 100) : null;
  const addFromN = () => {
    if (fromN == null) return;
    const row: RateRow = { name: `${nLb} lb N`, draft: { amount: String(round3(fromN)), unit: "lb", per: "1000" }, methodId: methodList.find((m) => m.galPer1000 == null)?.id ?? "" };
    const blank = rates.findIndex((r) => !r.draft.amount.trim() && !r.name.trim());
    setRates(blank >= 0 ? rates.map((r, i) => (i === blank ? row : r)) : [...rates, row]);
  };

  const save = () => run(async () => {
    if (!f.name.trim()) return setError("Name the product");
    const usedRates = rates.filter((r) => r.name.trim() || r.draft.amount.trim());
    if (usedRates.some((r) => draftPer1000(r.draft, useUnit) == null)) return setError("Enter each rate in a unit this product is measured by");
    // A rate with no name is called by its method, else Standard (then Rate 2, Rate 3…), never twice the same.
    const taken = new Set(usedRates.map((r) => r.name.trim().toLowerCase()).filter(Boolean));
    const nameFor = (r: RateRow, i: number) => {
      if (r.name.trim()) return r.name.trim();
      const base = methodList.find((m) => m.id === r.methodId)?.name ?? (i === 0 ? "Standard" : `Rate ${i + 1}`);
      let name = base, k = 2;
      while (taken.has(name.toLowerCase())) name = `${base} ${k++}`;
      taken.add(name.toLowerCase());
      return name;
    };
    const max = rateBody(labelMax), held = sizeBody(size);
    const body = {
      ...f,
      reiHours: num(f.reiHours),
      labelMaxEntered: max.entered, labelMaxPer1000: max.per1000,
      purchaseSizeEntered: held.entered, purchaseUnitSize: held.size,
      // The method is the one it's usually applied with (the water); none: any method, the same rate.
      rates: usedRates.map((r, i) => {
        const b = rateBody(r.draft);
        return { ...(r.id ? { id: r.id } : {}), name: nameFor(r, i), entered: b.entered, ...(b.per1000 != null ? { amountPer1000: b.per1000 } : {}), applicationMethodId: r.methodId || null };
      }),
    };
    const saved = await api<Product>(p ? `/products/${p.id}` : "/products", { method: p ? "PUT" : "POST", body });
    if (!p && cost.amount.trim()) {
      await api(`/products/${saved.id}/costs`, { method: "POST", body: { costPerPurchaseUnitCents: toCents(cost.amount), vendor: cost.vendor, effectiveFrom: cost.from } });
    }
    if (!p && labelFile) {
      const fd = new FormData();
      fd.append("file", labelFile);
      try { await api(`/chemical-records/labels/${saved.id}`, { method: "POST", body: fd }); } catch (e) {
        // The product is saved; only the label didn't go. It opens for editing, where the label can be tried again.
        window.alert(`${saved.name} was saved, but its label couldn't be uploaded: ${(e as Error).message}. Upload it again under Product label.`);
        return onDone(saved);
      }
    }
    onDone();
  });
  const addCost = () => run(async () => {
    if (!p || !cost.amount.trim()) return setError("Enter the cost");
    const saved = await api<Product>(`/products/${p.id}/costs`, { method: "POST", body: { costPerPurchaseUnitCents: toCents(cost.amount), vendor: cost.vendor, effectiveFrom: cost.from } });
    setCost({ ...cost, amount: "" });
    onDone(saved);
  });
  const removeCost = (id: string) => run(async () => { if (p) onDone(await api<Product>(`/products/${p.id}/costs/${id}`, { method: "DELETE" })); });
  const heldSize = sizeInUseUnit(size, useUnit);

  return (
    // data-lkey: one page layout for this form, whether it's a new product or any product being edited.
    <form className="card stack" data-lkey="new-product" onSubmit={(e) => { e.preventDefault(); save(); }}>
      <h3 style={{ margin: 0 }}>{p ? `Edit ${p.name}` : "New Product"}</h3>
      <div className="formgrid">
        <label><span>Name <span className="muted">(complete trade name)</span></span><input value={f.name} onChange={(e) => set("name", e.target.value)} required placeholder="e.g. Resolute 4FL" /></label>
        <label>EPA registration #<input value={f.epaRegNo} onChange={(e) => set("epaRegNo", e.target.value)} placeholder="e.g. 432-1507" /></label>
        <label>Type<select value={f.productType} onChange={(e) => set("productType", e.target.value as ProductType)}>{PRODUCT_TYPES.map((t) => <option key={t} value={t}>{PRODUCT_TYPE_LABELS[t]}</option>)}</select></label>
        <label>Signal word<select value={f.signalWord} onChange={(e) => set("signalWord", e.target.value)}>{SIGNAL_WORDS.map((w) => <option key={w} value={w}>{SIGNAL_WORD_LABELS[w]}</option>)}</select></label>
      </div>

      <fieldset className="contacts">
        <legend>For chemical records <span className="muted">(what Oklahoma requires on each application record, {ODAFF_RULE})</span></legend>
        <TargetsPicker value={f.targets} onChange={(t) => set("targets", t)} />
        <div className="formgrid">
          <label>Re-entry interval (hours)<input inputMode="decimal" value={f.reiHours} onChange={(e) => set("reiHours", e.target.value)} /></label>
          <label><span>Adjuvant the label requires <span className="muted">(if any)</span></span><input value={f.requiredAdjuvant} onChange={(e) => set("requiredAdjuvant", e.target.value)} placeholder="e.g. a nonionic surfactant product name" /></label>
          <label><span>Drift agent the label requires <span className="muted">(if any)</span></span><input value={f.requiredDriftAgent} onChange={(e) => set("requiredDriftAgent", e.target.value)} /></label>
        </div>
        <label className="check"><input type="checkbox" checked={f.restrictedUse} onChange={(e) => set("restrictedUse", e.target.checked)} /> Restricted use pesticide (RUP)</label>
        {p ? <ProductLabels productId={p.id} /> : (
          <div className="stack" style={{ gap: 6 }}>
            <strong>Product label</strong>
            <label style={{ maxWidth: 420 }}><span>The label <span className="muted">(PDF or photo; uploaded when you save)</span></span>
              <input type="file" accept="application/pdf,image/*" onChange={(e) => setLabelFile(e.target.files?.[0] ?? null)} />
            </label>
            {f.trackRecords && !labelFile && <span className="badge warn" style={{ alignSelf: "flex-start", justifySelf: "start" }}>no label yet: techs open it from the app, and chemical records link to it</span>}
          </div>
        )}
        <label className="check"><input type="checkbox" checked={f.trackRecords} onChange={(e) => set("trackRecords", e.target.checked)} /> Record every application (state chemical records)</label>
      </fieldset>

      <fieldset className="contacts">
        <legend>Application rates <span className="muted">(type them as the label prints them: per acre or per 1,000 sq ft)</span></legend>
        <div className="formgrid">
          <label><span>Measured in <span className="muted">(the unit techs see rates and amounts in)</span></span>
            <select value={useUnit} onChange={(e) => changeUnit(e.target.value)}>{MIX_UNITS.map((u) => <option key={u} value={u}>{u}</option>)}</select>
          </label>
          <RateEntry name="Label max" label={<>Label max per application <span className="muted">(optional)</span></>} value={labelMax} onChange={setLabelMax} useUnit={useUnit} />
        </div>
        <div className="rate-rows">
          {rates.map((r, i) => {
            const per1000 = draftPer1000(r.draft, useUnit);
            const c = per1000 != null ? rateCostPer1000Cents(per1000, perUse) : null;
            const over = per1000 != null && overLabelMax(per1000, maxPer1000);
            const upd = (patch: Partial<RateRow>) => setRates(rates.map((x, j) => (j === i ? { ...x, ...patch } : x)));
            return (
              <div key={r.id ?? `new-${i}`} className="rate-line" data-lgroup="rate">
                <RateEntry name={`Rate ${i + 1}`} label="Rate" value={r.draft} onChange={(d) => upd({ draft: d })} useUnit={useUnit} />
                <label>Usually applied with<select value={r.methodId} onChange={(e) => upd({ methodId: e.target.value })}>
                  <option value="">Any method</option>
                  {methodList.map((m) => <option key={m.id} value={m.id}>{m.name}{m.active ? "" : " (off)"}</option>)}
                </select></label>
                <label><span>Name <span className="muted">(optional)</span></span><input value={r.name} onChange={(e) => upd({ name: e.target.value })} placeholder="e.g. High, Spot spray" /></label>
                <div className="muted" style={{ alignSelf: "center", minWidth: 110 }}>
                  {over ? <span className="bad-text">over the label max</span> : c != null && per1000 ? `${money(c)} / 1,000` : ""}
                </div>
                {rates.length > 1 ? <button type="button" className="btn" style={{ alignSelf: "center" }} onClick={() => setRates(rates.filter((_, j) => j !== i))}>Remove</button> : <span />}
              </div>
            );
          })}
        </div>
        <div><button type="button" className="btn" onClick={() => setRates([...rates, { name: "", draft: perAcre(blankDraft(useUnit)), methodId: "" }])}>Add a rate</button></div>
        {f.productType === "fertilizer" && familyOf(useUnit) === "weight" && (
          <div className="n-helper">
            <strong style={{ width: "100%" }}>Rate from nitrogen</strong>
            <label>Nitrogen (N) %<input inputMode="decimal" value={nitrogen.pct} onChange={(e) => setNitrogen({ ...nitrogen, pct: e.target.value })} placeholder="e.g. 24" /></label>
            <label>lb of N per 1,000 sq ft<input inputMode="decimal" value={nitrogen.lbN} onChange={(e) => setNitrogen({ ...nitrogen, lbN: e.target.value })} /></label>
            <span className="muted" style={{ alignSelf: "center" }}>{fromN != null ? `= ${round3(fromN)} lb of product per 1,000 sq ft` : "the first number of the analysis (24-0-11: 24)"}</span>
            <button type="button" className="btn" disabled={fromN == null} onClick={addFromN}>Add as a rate</button>
          </div>
        )}
        <p className="muted" style={{ margin: 0 }}>
          A rate is the product itself (not the water) for that area. Techs pick how they sprayed it in the field: the spray volume changes, the rate doesn&apos;t.
          Add another rate only when you use a different amount, like a stronger backpack spot rate or a High and a Low.
          Techs see each rate per 1,000 sq ft in {unit}. Spray volumes are on the Application Methods tab.
        </p>
      </fieldset>

      <label><span>Note for the customer <span className="muted">(in the after-application notice: email, text or printed door hanger)</span></span><textarea rows={2} value={f.customerNote} onChange={(e) => set("customerNote", e.target.value)} placeholder="e.g. Water in within 24 hours. Keep pets off until dry." /></label>

      <fieldset className="contacts">
        <legend>Cost <span className="muted">(optional: for the cost of each work order and budgets)</span></legend>
        <div className="formgrid">
          <label>Bought as<input value={f.purchaseUnitName} onChange={(e) => set("purchaseUnitName", e.target.value)} placeholder="e.g. 2.5 gal jug, 50 lb bag" /></label>
          <SizeEntry label={<>Which holds <span className="muted">(e.g. 2.5 gallons)</span></>} value={size} onChange={setSize} useUnit={useUnit} />
        </div>
        {p && p.costs.length > 0 && (
          <table>
            <thead><tr><th>From</th><th>Cost</th><th>Per {unit}</th><th>Vendor</th><th /></tr></thead>
            <tbody>{p.costs.map((c) => {
              const per = costPerUseUnitCents(c.costPerPurchaseUnitCents, heldSize);
              const current = p.currentCost?.effectiveFrom === c.effectiveFrom && p.currentCost.costPerPurchaseUnitCents === c.costPerPurchaseUnitCents;
              return (
                <tr key={c.id}>
                  <td>{c.effectiveFrom} {current && <span className="badge ok">current</span>}</td>
                  <td>{formatMoney(c.costPerPurchaseUnitCents)}</td>
                  <td>{per == null ? "" : money(per)}</td>
                  <td>{c.vendor ?? ""}</td>
                  <td><button type="button" className="btn" disabled={busy} onClick={() => removeCost(c.id)}>Remove</button></td>
                </tr>
              );
            })}</tbody>
          </table>
        )}
        <div className="row">
          {/* data-lkey: "Cost" on a new product and "New cost" on one being edited are the same field in the page layout. */}
          <label data-lkey="cost" style={{ width: 170 }}>{p ? "New cost" : "Cost"} per {f.purchaseUnitName || "purchase unit"} ($)<input inputMode="decimal" value={cost.amount} onChange={(e) => setCost({ ...cost, amount: e.target.value })} /></label>
          <label style={{ width: 170 }}>From<input type="date" value={cost.from} onChange={(e) => setCost({ ...cost, from: e.target.value })} /></label>
          <label style={{ flex: 1 }}>Vendor<input value={cost.vendor} onChange={(e) => setCost({ ...cost, vendor: e.target.value })} /></label>
          {p && <button type="button" className="btn" style={{ alignSelf: "flex-end" }} disabled={busy} onClick={addCost}>Add cost</button>}
        </div>
        <p className="muted" style={{ margin: 0 }}>A new cost applies from its date on; earlier work orders keep the cost of their day.</p>
      </fieldset>

      <label className="check"><input type="checkbox" checked={f.active} onChange={(e) => set("active", e.target.checked)} /> Active <span className="muted">(untick to make it inactive)</span></label>
      <ErrorBox error={error} />
      <div className="row">
        <button className="btn primary" disabled={busy}>{busy ? "Saving…" : "Save"}</button>
        <button type="button" className="btn" onClick={onClose}>{p ? "Close" : "Cancel"}</button>
      </div>
    </form>
  );
}


/**
 * Targets: tick what the product is for (the target pest on each chemical record) from the company's list. The list
 * is the company's: add to it here, or Edit list to rename or take targets off. A rename follows onto every product
 * ticked with it; one taken off the list stays on the products that have it.
 */
function TargetsPicker({ value, onChange }: { value: string[]; onChange: (next: string[]) => void }) {
  const list = useApi<{ targets: string[] }>("/chemical-tracking/targets");
  const [adding, setAdding] = useState("");
  const [editing, setEditing] = useState<{ was: string | null; name: string }[] | null>(null);
  const act = useAction();
  const same = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();
  const mine = list.data?.targets ?? [];
  // Its own ticks show even if they've since come off the list.
  const options = [...mine, ...value.filter((v) => !mine.some((t) => same(t, v)))];
  const has = (t: string) => value.some((v) => same(v, t));
  const toggle = (t: string) => onChange(has(t) ? value.filter((v) => !same(v, t)) : [...value, t]);
  const add = () => act.run(async () => {
    const name = adding.trim();
    if (!name) return;
    const there = mine.find((t) => same(t, name));
    if (!there) await api("/chemical-tracking/targets", { method: "PUT", body: { targets: [...mine, name] } });
    await list.reload();
    if (!has(there ?? name)) onChange([...value, there ?? name]);
    setAdding("");
  });
  const saveList = () => act.run(async () => {
    const rows = (editing ?? []).map((r) => ({ ...r, name: r.name.trim() })).filter((r) => r.name);
    const renames = rows.filter((r) => r.was && r.was !== r.name).map((r) => ({ from: r.was!, to: r.name }));
    await api("/chemical-tracking/targets", { method: "PUT", body: { targets: rows.map((r) => r.name), renames } });
    onChange(value.map((v) => renames.find((r) => r.from === v)?.to ?? v));
    await list.reload();
    setEditing(null);
  });
  return (
    <div className="stack" style={{ gap: 6 }}>
      <span>Targets <span className="muted">(weeds, pests or diseases it&apos;s for: each record&apos;s target pest)</span></span>
      {editing ? (
        <div className="stack" style={{ gap: 6 }}>
          <span className="muted">Rename a target and it changes on every product ticked with it. Taking one off the list leaves it on the products that have it.</span>
          {editing.map((r, i) => (
            <div key={i} className="row nowrap" style={{ maxWidth: 420 }}>
              <input aria-label={`Target ${i + 1}`} maxLength={PEST_TARGET_MAX} value={r.name} onChange={(e) => setEditing(editing.map((x, j) => (j === i ? { ...x, name: e.target.value } : x)))} />
              <button type="button" className="btn" aria-label={`Take ${r.name || "this target"} off the list`} onClick={() => setEditing(editing.filter((_, j) => j !== i))}>✕</button>
            </div>
          ))}
          <div className="row">
            <button type="button" className="btn" onClick={() => setEditing([...editing, { was: null, name: "" }])}>Add a target</button>
            <button type="button" className="btn primary" disabled={act.busy} onClick={saveList}>{act.busy ? "Saving…" : "Save list"}</button>
            <button type="button" className="btn" onClick={() => setEditing(null)}>Cancel</button>
          </div>
        </div>
      ) : (
        <>
          <div className="target-ticks">
            {options.map((t) => <label key={t} className="check"><input type="checkbox" checked={has(t)} onChange={() => toggle(t)} /> {t}</label>)}
            {list.data && !options.length && <span className="muted">No targets yet. Add one below.</span>}
          </div>
          <div className="row nowrap" style={{ maxWidth: 520 }}>
            <input aria-label="New target" maxLength={PEST_TARGET_MAX} placeholder="Add a target, e.g. Henbit" value={adding} onChange={(e) => setAdding(e.target.value)}
              onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); add(); } }} />
            <button type="button" className="btn" disabled={act.busy || !adding.trim()} onClick={add}>Add</button>
            <button type="button" className="btn" style={{ whiteSpace: "nowrap" }} disabled={!list.data} onClick={() => setEditing(mine.map((t) => ({ was: t, name: t })))}>Edit list</button>
          </div>
        </>
      )}
      <ErrorBox error={act.error ?? list.error} />
    </div>
  );
}

/** The product's labels (PDF or photo), newest first; each chemical record links the one in force that day. */
function ProductLabels({ productId }: { productId: string }) {
  const labels = useApi<{ id: string; fileName: string; sizeBytes: number; createdAt: string }[]>(`/chemical-records/labels/${productId}`);
  const act = useAction();
  const upload = (file: File | undefined) => file && act.run(async () => {
    const fd = new FormData();
    fd.append("file", file);
    await api(`/chemical-records/labels/${productId}`, { method: "POST", body: fd });
    labels.reload();
  });
  const list = labels.data ?? [];
  return (
    <div className="stack" style={{ gap: 6 }}>
      <strong>Product label</strong>
      {list.length ? list.map((l, i) => (
        <div key={l.id}><a href={`${API_URL}/chemical-records/label-files/${l.id}`} target="_blank" rel="noreferrer">{l.fileName}</a> <span className="muted">uploaded {fmtDate(l.createdAt)}{i === 0 ? " · current" : ""}</span></div>
      )) : <span className="badge warn" style={{ alignSelf: "flex-start" }}>no label on file</span>}
      <label style={{ maxWidth: 360 }}><span>{list.length ? "Upload a newer label" : "Upload the label"} <span className="muted">(PDF or photo; older ones are kept)</span></span>
        <input type="file" accept="application/pdf,image/*" disabled={act.busy} onChange={(e) => upload(e.target.files?.[0])} />
      </label>
      <ErrorBox error={act.error} />
    </div>
  );
}
