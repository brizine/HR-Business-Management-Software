"use client";
import { useMemo, useState } from "react";
import {
  TREATED_AREAS, TREATED_AREA_LABELS, amountInSpray, amountOn, asTreatedArea, checkApplied, fmtGallons, fmtStepAmount, fmtStepRate, formatRateAmount,
  methodsFor, perGallonOf, sprayFor, type TreatedArea,
} from "@crewdesk/shared";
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
  /** applied: sprayed or spread (its methods come first); labelMaxPer1000: the most the label allows; byMethod: a method's own rate. */
  products: { id: string; name: string; unit: string; ratePer1000: number | null; defaultMethodId: string | null; byMethod: Record<string, number | null>; applied?: "spray" | "dry"; labelMaxPer1000?: number | null }[];
  /** Products that go in one tank together: added in one go. */
  mixes?: { id: string; name: string; notes: string | null; methodId: string | null; items: { productId: string; ratePer1000: number }[] }[];
}
/** base: the rate it started at (the service's, the mix's), which it goes back to when it leaves a method with its own rate. spray: gallons of spray, as shown or typed. */
interface Item { productId: string; name: string; unit: string; used: boolean; methodId: string; rate: string; base: number; amount: string; spray: string; edited: boolean; mixName: string | null; treatedArea: TreatedArea }
type AreaDraft = { size: string; site: string };
export interface ChemicalCompletion {
  areaSqFt: number | null; site: string | null;
  areas: { treatedArea: TreatedArea; areaSqFt: number | null; site: string | null }[];
  items: { productId: string; used: boolean; methodId: string; ratePer1000: number; amount: number; mixName: string | null; treatedArea: TreatedArea }[];
}

const num = (v: string) => (v.trim() === "" ? NaN : Number(v.replace(/,/g, "")));
const short = (unit: string) => formatRateAmount(1, unit).replace(/^1 /, "");

/** Whether completing this work order needs the chemicals step, and what to prefill it with. */
export const loadChemicalOptions = (visitId: string) => api<ChemicalOptions>(`/visits/${visitId}/chemicals`);

/**
 * The chemicals step when a chemical work order is marked completed on the website, the same as the phone's: the
 * area treated first (every amount is worked out from it), then each product prefilled as used, with its usual method
 * (a sprayed product's spray volumes first), its rate per 1,000 sq ft, the amount used and, when sprayed, the gallons
 * of spray (typing those works the amount out from the mix strength). Mark one not used; add any product. A rate over
 * the label maximum is shown in red and asked about. Each treated area (Lawn, Trees & Shrubs, Bare Ground) makes its
 * own chemical record from what's saved here.
 */
export function ChemicalsStep({ options, busy, error, onSave, onCancel }: {
  options: ChemicalOptions; busy: boolean; error?: string | null;
  onSave: (notes: string, chemicals: ChemicalCompletion) => void;
  onCancel: () => void;
}) {
  // Older servers send one area and site; it's the lawn's.
  const given = options.areas?.length ? options.areas : [{ treatedArea: "lawn" as TreatedArea, label: TREATED_AREA_LABELS.lawn, areaSqFt: options.areaSqFt, site: options.site }];
  const first = given[0].treatedArea;
  const [areas, setAreas] = useState<Record<string, AreaDraft>>(() => Object.fromEntries(given.map((a) => [a.treatedArea, { size: a.areaSqFt == null ? "" : String(Math.round(a.areaSqFt)), site: a.site ?? "" }])));
  const sizeOf = (k: TreatedArea) => areas[k]?.size ?? "";
  const [notes, setNotes] = useState("");
  const [adding, setAdding] = useState("");
  const product = (id: string) => options.products.find((x) => x.id === id);
  const galOf = (methodId: string) => options.methods.find((m) => m.id === methodId)?.galPer1000 ?? null;
  /** An item with its amount (and the gallons of spray that carried it) worked out from its rate and area. */
  const worked = (x: Item, size = sizeOf(x.treatedArea)): Item => {
    if (x.edited) return { ...x, spray: fmtGallons(sprayFor(num(x.amount), num(x.rate), galOf(x.methodId))) };
    const amount = Number.isFinite(num(size)) ? amountOn(num(x.rate), num(size)) : NaN;
    return { ...x, amount: fmtStepAmount(amount), spray: fmtGallons(sprayFor(amount, num(x.rate), galOf(x.methodId))) };
  };
  const make = (p: { productId: string; name: string; unit: string; methodId: string; rate: number; mixName: string | null; treatedArea: TreatedArea }, size: string): Item =>
    worked({ productId: p.productId, name: p.name, unit: p.unit, used: true, methodId: p.methodId, rate: fmtStepRate(p.rate), base: p.rate, amount: "", spray: "", edited: false, mixName: p.mixName, treatedArea: p.treatedArea }, size);
  const [items, setItems] = useState<Item[]>(() => options.items.map((i) => {
    const treatedArea = i.treatedArea ?? first;
    const size = given.find((a) => a.treatedArea === treatedArea)?.areaSqFt;
    return make({ productId: i.productId, name: i.productName, unit: i.unit, methodId: i.methodId ?? options.methods[0]?.id ?? "", rate: i.ratePer1000, mixName: i.mixName ?? null, treatedArea }, size == null ? "" : String(size));
  }));
  const update = (n: number, patch: Partial<Item>) => setItems((list) => list.map((x, j) => (j === n ? { ...x, ...patch } : x)));
  const rework = (n: number, patch: Partial<Item>) => setItems((list) => list.map((x, j) => (j === n ? worked({ ...x, ...patch }) : x)));
  /** A method with its own rate for the product changes the rate; leaving one goes back to the starting rate; others keep it. */
  const changeMethod = (n: number, methodId: string) => {
    const it = items[n];
    const own = product(it.productId)?.byMethod?.[methodId];
    const left = product(it.productId)?.byMethod?.[it.methodId];
    rework(n, { methodId, rate: fmtStepRate(own ?? (left != null ? it.base : num(it.rate))) });
  };
  /** Moving a product to another area: that area's size works out its amount (a new area starts blank, to fill in). */
  const changeTreated = (n: number, treatedArea: TreatedArea) => {
    if (!areas[treatedArea]) setAreas((a) => ({ ...a, [treatedArea]: { size: "", site: "" } }));
    setItems((list) => list.map((x, j) => (j === n ? worked({ ...x, treatedArea }, sizeOf(treatedArea)) : x)));
  };
  const changeSize = (k: TreatedArea, size: string) => {
    setAreas((a) => ({ ...a, [k]: { ...(a[k] ?? { site: "" }), size } }));
    setItems((list) => list.map((x) => (x.treatedArea !== k ? x : worked(x, size))));
  };
  /** Gallons sprayed: the product in that much spray, at the strength the tank was mixed for. */
  const changeSpray = (n: number, spray: string) => setItems((list) => list.map((x, j) => {
    if (j !== n) return x;
    const amount = amountInSpray(num(spray), num(x.rate), galOf(x.methodId));
    return { ...x, spray, amount: amount == null || !Number.isFinite(amount) ? x.amount : fmtStepAmount(amount), edited: true };
  }));
  const add = (id: string) => {
    const p = product(id);
    if (!p) return;
    const methodId = p.defaultMethodId ?? options.methods[0]?.id ?? "";
    setItems((list) => [...list, make({ productId: id, name: p.name, unit: p.unit, methodId, rate: p.byMethod?.[methodId] ?? p.ratePer1000 ?? 0, mixName: null, treatedArea: first }, sizeOf(first))]);
    setAdding("");
  };
  /** A whole mix in one go: each product at the mix's rate, applied the mix's way (a product already listed takes the mix's). */
  const addMix = (id: string) => {
    const m = options.mixes?.find((x) => x.id === id);
    if (!m) return;
    setItems((list) => {
      let next = [...list];
      for (const mi of m.items) {
        const p = product(mi.productId);
        if (!p) continue;
        const at = next.findIndex((x) => x.productId === p.id);
        const treatedArea = at >= 0 ? next[at].treatedArea : first;
        const row = make({ productId: p.id, name: p.name, unit: p.unit, methodId: m.methodId ?? p.defaultMethodId ?? options.methods[0]?.id ?? "", rate: mi.ratePer1000, mixName: m.name, treatedArea }, sizeOf(treatedArea));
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
    setItems((list) => list.map((x) => (x.mixName === mixName ? worked({ ...x, treatedArea }, sizeOf(treatedArea)) : x)));
  };
  const removeMix = (mixName: string) => setItems((list) => list.filter((x) => x.mixName !== mixName));
  const addable = useMemo(() => options.products.filter((p) => !items.some((i) => i.productId === p.id)), [options.products, items]);
  // The areas with something on them (or the work order's own, when nothing's listed yet), in the usual order.
  const inUse = TREATED_AREAS.filter((k) => items.some((i) => i.used && i.treatedArea === k) || (given.some((a) => a.treatedArea === k) && !items.some((i) => i.used)));
  const shown = inUse.length ? inUse : [first];
  const bad = items.some((i) => i.used && (!i.methodId || !Number.isFinite(num(i.amount)) || !Number.isFinite(num(i.rate))));
  const sizeValue = (k: TreatedArea) => (Number.isFinite(num(sizeOf(k))) && num(sizeOf(k)) > 0 ? num(sizeOf(k)) : null);
  const checkOf = (it: Item) => checkApplied({ ratePer1000: num(it.rate), amount: num(it.amount), areaSqFt: sizeValue(it.treatedArea), labelMaxPer1000: product(it.productId)?.labelMaxPer1000 });
  const overList = items.filter((i) => i.used && checkOf(i).over);
  const save = () => {
    // Over the label maximum: asked once; the record keeps what was really applied.
    if (overList.length && !confirm(`${overList.map((i) => i.name).join(", ")} ${overList.length === 1 ? "is" : "are"} over the label's maximum rate. Save what was applied anyway?`)) return;
    onSave(notes, {
      areaSqFt: sizeValue(shown[0]), site: areas[shown[0]]?.site.trim() || null,
      areas: shown.map((k) => ({ treatedArea: k, areaSqFt: sizeValue(k), site: areas[k]?.site.trim() || null })),
      items: items.map((i) => ({ productId: i.productId, used: i.used, methodId: i.methodId, ratePer1000: i.used ? num(i.rate) : 0, amount: i.used ? num(i.amount) : 0, mixName: i.mixName, treatedArea: i.treatedArea })),
    });
  };
  const treatedPick = (value: TreatedArea, onChange: (v: TreatedArea) => void, label: string) => (
    <label>Treated area
      <select aria-label={label} value={value} onChange={(e) => onChange(asTreatedArea(e.target.value))}>
        {TREATED_AREAS.map((a) => <option key={a} value={a}>{TREATED_AREA_LABELS[a]}</option>)}
      </select>
    </label>
  );

  const productRow = (it: Item, n: number, inMix = false) => {
    const unit = short(it.unit);
    const p = product(it.productId);
    const { main, other } = methodsFor(options.methods, p?.applied);
    const gal = galOf(it.methodId);
    const check = checkOf(it);
    const perGal = perGallonOf(num(it.rate), gal);
    return (
      <fieldset key={`${it.productId}-${n}`} className="contacts" style={{ opacity: it.used ? 1 : 0.6 }}>
        <legend>
          <label className="check" style={{ fontWeight: 600 }}>
            <input type="checkbox" checked={it.used} onChange={(e) => update(n, { used: e.target.checked })} /> {it.name}
          </label>
        </legend>
        {it.used ? (
          <>
            <div className="formgrid">
              {!inMix && treatedPick(it.treatedArea, (v) => changeTreated(n, v), `${it.name} treated area`)}
              <label>How it was applied
                <select value={it.methodId} onChange={(e) => changeMethod(n, e.target.value)}>
                  {!it.methodId && <option value="">Pick a method…</option>}
                  {main.map((m) => <option key={m.id} value={m.id}>{m.name}</option>)}
                  {other.length > 0 && <optgroup label="Other">{other.map((m) => <option key={m.id} value={m.id}>{m.name}</option>)}</optgroup>}
                </select>
              </label>
              <label>Rate per 1,000 sq ft ({unit})<input inputMode="decimal" value={it.rate} onChange={(e) => rework(n, { rate: e.target.value })} /></label>
              <label>Amount used ({unit})<input inputMode="decimal" value={it.amount} onChange={(e) => update(n, { amount: e.target.value, edited: true, spray: fmtGallons(sprayFor(num(e.target.value), num(it.rate), gal)) })} /></label>
              {gal ? <label>Spray used (gal)<input inputMode="decimal" value={it.spray} onChange={(e) => changeSpray(n, e.target.value)} /></label> : null}
            </div>
            {gal && perGal != null && Number.isFinite(perGal) ? <p className="muted" style={{ margin: 0 }}>Mix {fmtStepRate(perGal)} {unit} per gallon of water ({gal} gal per 1,000 sq ft).</p> : null}
            {check.differs && check.actual != null ? <p className="muted" style={{ margin: 0 }}>Works out to {fmtStepRate(check.actual)} {unit} per 1,000 sq ft on {sizeOf(it.treatedArea)} sq ft.</p> : null}
            {check.over ? <p className="bad-text" style={{ margin: 0, fontWeight: 600 }}>Over the label max of {fmtStepRate(p?.labelMaxPer1000)} {unit} per 1,000 sq ft.</p> : null}
          </>
        ) : <p className="muted" style={{ margin: 0 }}>Not used</p>}
      </fieldset>
    );
  };

  return (
    <div className="stack chem-step">
      <div>
        <h3 style={{ margin: 0 }}>Chemicals Applied</h3>
        <p className="muted" style={{ margin: "2px 0 0" }}>Check the area, then what went down. This goes on the state record{shown.length > 1 ? "s: one for each treated area" : ""}.</p>
      </div>
      {shown.map((k) => (
        <div key={k} className="stack" style={{ gap: 4 }}>
          {shown.length > 1 && <strong>{TREATED_AREA_LABELS[k]}</strong>}
          <div className="formgrid">
            <label>{shown.length > 1 ? `${TREATED_AREA_LABELS[k]}: area treated (sq ft)` : "Area treated (sq ft)"}<input inputMode="numeric" value={sizeOf(k)} onChange={(e) => changeSize(k, e.target.value)} /></label>
            <label>{shown.length > 1 ? `${TREATED_AREA_LABELS[k]}: site` : "Site"}<input value={areas[k]?.site ?? ""} onChange={(e) => setAreas((a) => ({ ...a, [k]: { ...(a[k] ?? { size: "" }), site: e.target.value } }))} placeholder={TREATED_AREA_LABELS[k]} /></label>
          </div>
        </div>
      ))}
      {items.length === 0 && <p className="muted" style={{ margin: 0 }}>No products on this service. Add what was applied below.</p>}
      {items.map((it, n) => (it.mixName ? null : productRow(it, n)))}
      {[...new Set(items.filter((i) => i.mixName).map((i) => i.mixName!))].map((mixName) => {
        const rows = items.map((it, n) => [it, n] as const).filter(([it]) => it.mixName === mixName);
        const used = rows.some(([it]) => it.used);
        const mixNotes = options.mixes?.find((m) => m.name === mixName)?.notes;
        return (
          <fieldset key={mixName} className="contacts chem-mix">
            <legend>
              <label className="check" style={{ fontWeight: 600 }}>
                <input type="checkbox" checked={used} onChange={(e) => setMixUsed(mixName, e.target.checked)} /> Mix: {mixName}
              </label>
            </legend>
            {mixNotes && <p className="muted" style={{ margin: 0 }}>{mixNotes}</p>}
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
      <label>Notes about the work (optional)<textarea value={notes} onChange={(e) => setNotes(e.target.value)} placeholder="Applied round 3; back gate was open" /></label>
      {overList.length > 0 && <p className="bad-text" style={{ margin: 0 }}>Over the label max: {overList.map((i) => i.name).join(", ")}. You&apos;ll be asked before it&apos;s saved.</p>}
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
