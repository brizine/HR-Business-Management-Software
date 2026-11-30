"use client";
import { useMemo, useState } from "react";
import { TREATED_AREAS, TREATED_AREA_LABELS, asTreatedArea, formatRateAmount, type TreatedArea } from "@crewdesk/shared";
import { api } from "@/lib/api";
import { useAction } from "@/lib/hooks";
import { ErrorBox } from "@/components/ui";

/** What GET /visits/:id/chemicals returns. */
export interface ChemicalOptions {
  chemical: boolean;
  areaSqFt: number | null;
  site: string | null;
  /** Each treated area the work order's chemicals go on (Lawn, Trees & Shrubs, Bare Ground): its size and site. Each makes its own record. */
  areas?: { treatedArea: TreatedArea; label: string; areaSqFt: number | null; site: string | null }[];
  methods: { id: string; name: string; galPer1000: number | null }[];
  items: { productId: string; productName: string; unit: string; used: boolean; methodId: string | null; ratePer1000: number; amount: number | null; mixName?: string | null; treatedArea?: TreatedArea }[];
  products: { id: string; name: string; unit: string; ratePer1000: number | null; defaultMethodId: string | null; byMethod: Record<string, number | null> }[];
  /** Products that go in one tank together: added in one go. */
  mixes?: { id: string; name: string; notes: string | null; methodId: string | null; items: { productId: string; ratePer1000: number }[] }[];
}
interface Item { productId: string; name: string; unit: string; used: boolean; methodId: string; rate: string; amount: string; edited: boolean; mixName: string | null; treatedArea: TreatedArea }
type AreaDraft = { size: string; site: string };
export interface ChemicalCompletion {
  areaSqFt: number | null; site: string | null;
  areas: { treatedArea: TreatedArea; areaSqFt: number | null; site: string | null }[];
  items: { productId: string; used: boolean; methodId: string; ratePer1000: number; amount: number; mixName: string | null; treatedArea: TreatedArea }[];
}

const num = (v: string) => (v.trim() === "" ? NaN : Number(v.replace(/,/g, "")));
const fmt = (n: number | null | undefined, d = 3) => (n == null || !Number.isFinite(n) ? "" : String(Math.round(n * 10 ** d) / 10 ** d));

/** Whether completing this work order needs the chemicals step, and what to prefill it with. */
export const loadChemicalOptions = (visitId: string) => api<ChemicalOptions>(`/visits/${visitId}/chemicals`);

/**
 * The chemicals step when a chemical work order is marked completed on the website, the same as
 * the phone's: each product prefilled as used, with its usual method and the amount for its area.
 * Change the method (its rate fills in), the amount, the treated area it went on, each area's size
 * or site; mark one not used; add any product. Each treated area (Lawn, Trees & Shrubs, Bare Ground)
 * makes its own chemical record from what's saved here.
 */
export function ChemicalsStep({ options, busy, error, onSave, onCancel }: {
  options: ChemicalOptions; busy: boolean; error?: string | null;
  onSave: (notes: string, chemicals: ChemicalCompletion) => void;
  onCancel: () => void;
}) {
  // Older servers send one area and site; it's the lawn's.
  const given = options.areas?.length ? options.areas : [{ treatedArea: "lawn" as TreatedArea, label: TREATED_AREA_LABELS.lawn, areaSqFt: options.areaSqFt, site: options.site }];
  const first = given[0].treatedArea;
  const [areas, setAreas] = useState<Record<string, AreaDraft>>(() => Object.fromEntries(given.map((a) => [a.treatedArea, { size: fmt(a.areaSqFt, 0), site: a.site ?? "" }])));
  const sizeOf = (k: TreatedArea) => areas[k]?.size ?? "";
  const [notes, setNotes] = useState("");
  const [adding, setAdding] = useState("");
  const rateFor = (productId: string, methodId: string | null, fallback: number | null) => {
    const p = options.products.find((x) => x.id === productId);
    return ((methodId ? p?.byMethod[methodId] : null) ?? p?.ratePer1000 ?? fallback) ?? 0;
  };
  const amountFor = (rate: number, a: string) => (Number.isFinite(num(a)) ? (rate * num(a)) / 1000 : NaN);
  const [items, setItems] = useState<Item[]>(() => options.items.map((i) => {
    const treatedArea = i.treatedArea ?? first;
    const size = fmt(given.find((a) => a.treatedArea === treatedArea)?.areaSqFt, 0);
    return {
      productId: i.productId, name: i.productName, unit: i.unit, used: true, methodId: i.methodId ?? options.methods[0]?.id ?? "",
      rate: fmt(i.ratePer1000), amount: fmt(i.amount ?? amountFor(i.ratePer1000, size)), edited: false, mixName: i.mixName ?? null, treatedArea,
    };
  }));
  const update = (n: number, patch: Partial<Item>) => setItems((list) => list.map((x, j) => (j === n ? { ...x, ...patch } : x)));
  const changeMethod = (n: number, methodId: string) => {
    const it = items[n];
    const rate = rateFor(it.productId, methodId, num(it.rate));
    update(n, { methodId, rate: fmt(rate), amount: it.edited ? it.amount : fmt(amountFor(rate, sizeOf(it.treatedArea))) });
  };
  const changeRate = (n: number, rate: string) => {
    const it = items[n];
    update(n, { rate, amount: it.edited ? it.amount : fmt(amountFor(num(rate), sizeOf(it.treatedArea))) });
  };
  /** Moving a product to another area: that area's size works out its amount (a new area starts blank, to fill in). */
  const changeTreated = (n: number, treatedArea: TreatedArea) => {
    const it = items[n];
    if (!areas[treatedArea]) setAreas((a) => ({ ...a, [treatedArea]: { size: "", site: "" } }));
    update(n, { treatedArea, amount: it.edited ? it.amount : fmt(amountFor(num(it.rate), sizeOf(treatedArea))) });
  };
  const changeSize = (k: TreatedArea, size: string) => {
    setAreas((a) => ({ ...a, [k]: { ...(a[k] ?? { site: "" }), size } }));
    setItems((list) => list.map((x) => (x.edited || x.treatedArea !== k ? x : { ...x, amount: fmt(amountFor(num(x.rate), size)) })));
  };
  const add = (id: string) => {
    const p = options.products.find((x) => x.id === id);
    if (!p) return;
    const methodId = p.defaultMethodId ?? options.methods[0]?.id ?? "";
    const rate = rateFor(id, methodId, p.ratePer1000);
    setItems((list) => [...list, { productId: id, name: p.name, unit: p.unit, used: true, methodId, rate: fmt(rate), amount: fmt(amountFor(rate, sizeOf(first))), edited: false, mixName: null, treatedArea: first }]);
    setAdding("");
  };
  /** A whole mix in one go: each product at the mix's rate, applied the mix's way (a product already listed takes the mix's). */
  const addMix = (id: string) => {
    const m = options.mixes?.find((x) => x.id === id);
    if (!m) return;
    setItems((list) => {
      let next = [...list];
      for (const mi of m.items) {
        const p = options.products.find((x) => x.id === mi.productId);
        if (!p) continue;
        const methodId = m.methodId ?? p.defaultMethodId ?? options.methods[0]?.id ?? "";
        const at = next.findIndex((x) => x.productId === p.id);
        const treatedArea = at >= 0 ? next[at].treatedArea : first;
        const row: Item = { productId: p.id, name: p.name, unit: p.unit, used: true, methodId, rate: fmt(mi.ratePer1000), amount: fmt(amountFor(mi.ratePer1000, sizeOf(treatedArea))), edited: false, mixName: m.name, treatedArea };
        next = at >= 0 ? next.map((x, j) => (j === at ? row : x)) : [...next, row];
      }
      return next;
    });
    setAddingMix("");
  };
  const [addingMix, setAddingMix] = useState("");
  const setMixUsed = (mixName: string, used: boolean) => setItems((list) => list.map((x) => (x.mixName === mixName ? { ...x, used } : x)));
  const setMixArea = (mixName: string, treatedArea: TreatedArea) => {
    if (!areas[treatedArea]) setAreas((a) => ({ ...a, [treatedArea]: { size: "", site: "" } }));
    setItems((list) => list.map((x) => (x.mixName === mixName ? { ...x, treatedArea, amount: x.edited ? x.amount : fmt(amountFor(num(x.rate), sizeOf(treatedArea))) } : x)));
  };
  const removeMix = (mixName: string) => setItems((list) => list.filter((x) => x.mixName !== mixName));
  const addable = useMemo(() => options.products.filter((p) => !items.some((i) => i.productId === p.id)), [options.products, items]);
  // The areas with something on them (or the work order's own, when nothing's listed yet), in the usual order.
  const inUse = TREATED_AREAS.filter((k) => items.some((i) => i.used && i.treatedArea === k) || (given.some((a) => a.treatedArea === k) && !items.some((i) => i.used)));
  const shown = inUse.length ? inUse : [first];
  const bad = items.some((i) => i.used && (!i.methodId || !Number.isFinite(num(i.amount)) || !Number.isFinite(num(i.rate))));
  const sizeValue = (k: TreatedArea) => (Number.isFinite(num(sizeOf(k))) && num(sizeOf(k)) > 0 ? num(sizeOf(k)) : null);
  const save = () => onSave(notes, {
    areaSqFt: sizeValue(shown[0]), site: areas[shown[0]]?.site.trim() || null,
    areas: shown.map((k) => ({ treatedArea: k, areaSqFt: sizeValue(k), site: areas[k]?.site.trim() || null })),
    items: items.map((i) => ({ productId: i.productId, used: i.used, methodId: i.methodId, ratePer1000: i.used ? num(i.rate) : 0, amount: i.used ? num(i.amount) : 0, mixName: i.mixName, treatedArea: i.treatedArea })),
  });
  const treatedPick = (value: TreatedArea, onChange: (v: TreatedArea) => void, label: string) => (
    <label>Treated area
      <select aria-label={label} value={value} onChange={(e) => onChange(asTreatedArea(e.target.value))}>
        {TREATED_AREAS.map((a) => <option key={a} value={a}>{TREATED_AREA_LABELS[a]}</option>)}
      </select>
    </label>
  );

  const productRow = (it: Item, n: number, inMix = false) => {
    const unit = formatRateAmount(1, it.unit).replace(/^1 /, "");
    return (
      <fieldset key={`${it.productId}-${n}`} className="contacts" style={{ opacity: it.used ? 1 : 0.6 }}>
        <legend>
          <label className="check" style={{ fontWeight: 600 }}>
            <input type="checkbox" checked={it.used} onChange={(e) => update(n, { used: e.target.checked })} /> {it.name}
          </label>
        </legend>
        {it.used ? (
          <div className="formgrid">
            {!inMix && treatedPick(it.treatedArea, (v) => changeTreated(n, v), `${it.name} treated area`)}
            <label>How it was applied
              <select value={it.methodId} onChange={(e) => changeMethod(n, e.target.value)}>
                {!it.methodId && <option value="">Pick a method…</option>}
                {options.methods.map((m) => <option key={m.id} value={m.id}>{m.name}</option>)}
              </select>
            </label>
            <label>Rate ({unit} / 1,000 sq ft)<input inputMode="decimal" value={it.rate} onChange={(e) => changeRate(n, e.target.value)} /></label>
            <label>Amount used ({unit})<input inputMode="decimal" value={it.amount} onChange={(e) => update(n, { amount: e.target.value, edited: true })} /></label>
          </div>
        ) : <p className="muted" style={{ margin: 0 }}>Not used</p>}
      </fieldset>
    );
  };

  return (
    <div className="stack chem-step">
      <div>
        <h3 style={{ margin: 0 }}>Chemicals Applied</h3>
        <p className="muted" style={{ margin: "2px 0 0" }}>Check what went down. This goes on the state record{shown.length > 1 ? "s: one for each treated area" : ""}.</p>
      </div>
      {items.length === 0 && <p className="muted" style={{ margin: 0 }}>No products on this service. Add what was applied below.</p>}
      {items.map((it, n) => (it.mixName ? null : productRow(it, n)))}
      {[...new Set(items.filter((i) => i.mixName).map((i) => i.mixName!))].map((mixName) => {
        const rows = items.map((it, n) => [it, n] as const).filter(([it]) => it.mixName === mixName);
        const used = rows.some(([it]) => it.used);
        const notes = options.mixes?.find((m) => m.name === mixName)?.notes;
        return (
          <fieldset key={mixName} className="contacts chem-mix">
            <legend>
              <label className="check" style={{ fontWeight: 600 }}>
                <input type="checkbox" checked={used} onChange={(e) => setMixUsed(mixName, e.target.checked)} /> Mix: {mixName}
              </label>
            </legend>
            {notes && <p className="muted" style={{ margin: 0 }}>{notes}</p>}
            {used && <div className="formgrid">{treatedPick(rows[0][0].treatedArea, (v) => setMixArea(mixName, v), `Mix ${mixName} treated area`)}</div>}
            {rows.map(([it, n]) => productRow(it, n, true))}
            <div><button type="button" className="linkbtn" onClick={() => removeMix(mixName)}>Remove this mix</button></div>
          </fieldset>
        );
      })}
      {(options.mixes?.length ?? 0) > 0 && (
        <label style={{ maxWidth: 360 }}>Add a mix <span className="muted">(every product in it, at its rate)</span>
          <select value={addingMix} onChange={(e) => addMix(e.target.value)}>
            <option value="">Pick a mix…</option>
            {options.mixes!.map((m) => <option key={m.id} value={m.id}>{m.name}</option>)}
          </select>
        </label>
      )}
      {addable.length > 0 && (
        <label style={{ maxWidth: 360 }}>Add a product <span className="muted">(spot treatment, anything else applied)</span>
          <select value={adding} onChange={(e) => add(e.target.value)}>
            <option value="">Pick a product…</option>
            {addable.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
          </select>
        </label>
      )}
      {shown.map((k) => (
        <div key={k} className="stack" style={{ gap: 4 }}>
          {shown.length > 1 && <strong>{TREATED_AREA_LABELS[k]}</strong>}
          <div className="formgrid">
            <label>{shown.length > 1 ? `${TREATED_AREA_LABELS[k]}: area treated (sq ft)` : "Area treated (sq ft)"}<input inputMode="numeric" value={sizeOf(k)} onChange={(e) => changeSize(k, e.target.value)} /></label>
            <label>{shown.length > 1 ? `${TREATED_AREA_LABELS[k]}: site` : "Site"}<input value={areas[k]?.site ?? ""} onChange={(e) => setAreas((a) => ({ ...a, [k]: { ...(a[k] ?? { size: "" }), site: e.target.value } }))} placeholder={TREATED_AREA_LABELS[k]} /></label>
          </div>
        </div>
      ))}
      <label>Notes about the work (optional)<textarea value={notes} onChange={(e) => setNotes(e.target.value)} placeholder="Applied round 3; back gate was open" /></label>
      {bad && <p className="warn-text" style={{ margin: 0 }}>Pick how each product was applied and enter its rate and amount.</p>}
      <ErrorBox error={error} />
      <div className="row">
        <button type="button" className="btn primary" disabled={busy || bad} onClick={save}>Mark completed</button>
        <button type="button" className="btn" onClick={onCancel}>Cancel</button>
      </div>
    </div>
  );
}

/**
 * Completing from somewhere small (the calendar's pop-up): checks whether it's a chemical work
 * order and, if so, shows the step in a window over the page. Otherwise completes it right away.
 */
export function useCompleteVisit(onDone: () => void) {
  const [step, setStep] = useState<{ visitId: string; options: ChemicalOptions } | null>(null);
  const act = useAction();
  const start = (visitId: string) => act.run(async () => {
    const options = await loadChemicalOptions(visitId);
    if (options.chemical) { setStep({ visitId, options }); return; }
    await api(`/visits/${visitId}/complete`, { method: "POST", body: {} });
    onDone();
  });
  const finish = (notes: string, chemicals: ChemicalCompletion) => act.run(async () => {
    if (!step) return;
    await api(`/visits/${step.visitId}/complete`, { method: "POST", body: { notes: notes.trim() || undefined, chemicals } });
    setStep(null);
    onDone();
  });
  const dialog = step ? (
    <div className="chem-overlay" role="dialog" aria-modal="true" aria-label="Chemicals applied" onMouseDown={(e) => { if (e.target === e.currentTarget && !act.busy) setStep(null); }}>
      <div className="card chem-dialog">
        <ChemicalsStep options={step.options} busy={act.busy} error={act.error} onSave={finish} onCancel={() => setStep(null)} />
      </div>
    </div>
  ) : null;
  return { start, busy: act.busy, error: step ? null : act.error, dialog };
}
