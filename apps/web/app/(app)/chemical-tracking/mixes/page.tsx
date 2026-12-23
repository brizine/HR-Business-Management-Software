"use client";
import { useState } from "react";
import { describeRate, formatRateAmount, overLabelMax, round3, type EnteredRate } from "@crewdesk/shared";
import { RateEntry, draftFrom, draftPer1000, fitDraft, rateBody, type RateDraft } from "@/components/rate-entry";
import { api } from "@/lib/api";
import { useAction, useApi } from "@/lib/hooks";
import { Empty, ErrorBox, PageHead } from "@/components/ui";
import type { Method } from "../products/page";
import { TO_BIN } from "@/lib/bin";

interface MixItem { productId: string; productName: string; unit: string; ratePer1000: number; entered: EnteredRate | null; productActive: boolean }
interface Mix { id: string; name: string; applicationMethodId: string | null; methodName: string | null; notes: string | null; active: boolean; items: MixItem[] }
interface Product { id: string; name: string; useUnit: string; active: boolean; labelMaxPer1000: number | null; rates: { amountPer1000: number; entered: EnteredRate | null; applicationMethodId: string | null }[] }

const short = (unit: string) => formatRateAmount(1, unit).replace(/^1 /, "");
const r3 = (n: number) => +n.toFixed(3);

/**
 * Mixes: products that go in one tank together (e.g. a pre-emergent, a broadleaf and a surfactant),
 * each at its rate, applied one way. Techs add the whole mix in one tap when they complete a work
 * order; the record still lists every product, with the mix's name.
 */
export default function Mixes() {
  const list = useApi<Mix[]>("/chemical-tracking/mixes");
  const methods = useApi<Method[]>("/chemical-tracking/methods");
  const [editing, setEditing] = useState<Mix | "new" | null>(null);
  const rows = list.data ?? [];
  const gal = (id: string | null) => methods.data?.find((m) => m.id === id)?.galPer1000 ?? null;
  return (
    <>
      <PageHead title="Mixes" sub="Products that go in one tank together, each at its rate. Techs add the whole mix in one tap instead of each product, so nothing gets left off or entered at the wrong rate.">
        <button className="btn primary" onClick={() => setEditing("new")}>Add mix</button>
      </PageHead>
      {editing && <MixForm key={editing === "new" ? "new" : editing.id} mix={editing === "new" ? null : editing} methods={methods.data ?? []} onDone={() => { setEditing(null); list.reload(); }} />}
      <ErrorBox error={list.error} />
      <div className="card tablewrap">
        {rows.length ? (
          <table>
            <thead><tr><th>Mix</th><th>Applied with</th><th>Products and rates</th><th /></tr></thead>
            <tbody>{rows.map((m) => {
              const g = gal(m.applicationMethodId);
              return (
                <tr key={m.id} style={{ opacity: m.active ? 1 : 0.6 }}>
                  <td><strong>{m.name}</strong>{!m.active && <> <span className="badge">off</span></>}{m.notes && <div className="muted">{m.notes}</div>}</td>
                  <td>{m.methodName ?? <span className="badge warn">no method</span>}</td>
                  <td>{m.items.map((i) => (
                    <div key={i.productId}>{i.productName} <span className="muted">{describeRate({ amountPer1000: i.ratePer1000, entered: i.entered }, i.unit)}{g ? ` · ${r3(i.ratePer1000 / g)} ${short(i.unit)} per gal of spray` : ""}</span>{!i.productActive && <> <span className="badge">retired</span></>}</div>
                  ))}</td>
                  <td><button className="btn" onClick={() => setEditing(m)}>Edit</button></td>
                </tr>
              );
            })}</tbody>
          </table>
        ) : list.loading ? <Empty>Loading…</Empty> : <Empty>No mixes yet. Add the tank mixes your techs put down, like a pre-emergent with a broadleaf and a surfactant.</Empty>}
      </div>
    </>
  );
}

function MixForm({ mix, methods, onDone }: { mix: Mix | null; methods: Method[]; onDone: () => void }) {
  const catalog = useApi<Product[]>("/products");
  const [name, setName] = useState(mix?.name ?? "");
  const [methodId, setMethodId] = useState(mix?.applicationMethodId ?? methods.find((m) => m.active && m.galPer1000 != null)?.id ?? "");
  const [notes, setNotes] = useState(mix?.notes ?? "");
  const [active, setActive] = useState(mix?.active ?? true);
  const [items, setItems] = useState<{ productId: string; draft: RateDraft | null }[]>(mix?.items.map((i) => ({ productId: i.productId, draft: draftFrom(i.entered, i.ratePer1000, i.unit) })) ?? [{ productId: "", draft: null }]);
  const { busy, error, run, setError } = useAction();
  const products = (catalog.data ?? []).filter((p) => p.active || items.some((i) => i.productId === p.id));
  const usable = methods.filter((m) => m.active || m.id === methodId);
  const g = methods.find((m) => m.id === methodId)?.galPer1000 ?? null;
  /** A product's own rate for this method (else its first rate), as it was typed, to start from. */
  const startRate = (id: string, method: string): RateDraft | null => {
    const p = catalog.data?.find((x) => x.id === id);
    if (!p) return null;
    const r = p.rates.find((x) => x.applicationMethodId === method) ?? p.rates[0];
    return fitDraft(draftFrom(r?.entered, r?.amountPer1000 ?? null, p.useUnit), p.useUnit);
  };
  const useUnitOf = (id: string) => catalog.data?.find((x) => x.id === id)?.useUnit ?? null;
  const upd = (n: number, patch: Partial<(typeof items)[number]>) => setItems(items.map((x, j) => (j === n ? { ...x, ...patch } : x)));
  const save = () => run(async () => {
    const used = items.filter((i) => i.productId);
    if (used.some((i) => !i.draft || !((draftPer1000(i.draft, useUnitOf(i.productId) ?? "") ?? 0) > 0))) return setError("Enter the rate for each product");
    // Each rate as typed (per acre or per 1,000 sq ft); an untouched older one as it was.
    const body = { name, applicationMethodId: methodId, notes, active, items: used.map((i) => {
      const b = rateBody(i.draft!);
      return { productId: i.productId, ...(b.entered ? { entered: b.entered } : { ratePer1000: b.per1000 }) };
    }) };
    await api(mix ? `/chemical-tracking/mixes/${mix.id}` : "/chemical-tracking/mixes", { method: mix ? "PUT" : "POST", body });
    onDone();
  });
  const remove = () => run(async () => { if (mix && confirm(`Remove the ${mix.name} mix? Records already made keep their products. ${TO_BIN}`)) { await api(`/chemical-tracking/mixes/${mix.id}`, { method: "DELETE" }); onDone(); } });
  return (
    <form className="card stack" data-lkey="new-mix" style={{ marginBottom: 16 }} onSubmit={(e) => { e.preventDefault(); save(); }}>
      <h3 style={{ margin: 0 }}>{mix ? `Edit ${mix.name}` : "New Mix"}</h3>
      <div className="formgrid">
        <label>Name<input value={name} onChange={(e) => setName(e.target.value)} required placeholder="e.g. Early Spring pre-em + broadleaf" /></label>
        <label>Applied with
          <select value={methodId} onChange={(e) => setMethodId(e.target.value)}>
            <option value="">Pick a method…</option>
            {usable.map((m) => <option key={m.id} value={m.id}>{m.name}</option>)}
          </select>
        </label>
      </div>
      <fieldset className="contacts">
        <legend>Products <span className="muted">(rates per acre or per 1,000 sq ft, as the label prints them)</span></legend>
        {items.map((it, n) => {
          const p = catalog.data?.find((x) => x.id === it.productId);
          const per1000 = p && it.draft ? draftPer1000(it.draft, p.useUnit) : null;
          const over = per1000 != null && overLabelMax(per1000, p?.labelMaxPer1000);
          return (
            <div key={n} className="row" data-lgroup="product">
              <label style={{ flex: 1, minWidth: 220 }}>Product
                <select value={it.productId} onChange={(e) => upd(n, { productId: e.target.value, draft: startRate(e.target.value, methodId) })}>
                  <option value="">Pick a product…</option>
                  {products.map((x) => <option key={x.id} value={x.id} disabled={x.id !== it.productId && items.some((i) => i.productId === x.id)}>{x.name}</option>)}
                </select>
              </label>
              <div style={{ width: 330 }}>
                {p && it.draft ? <RateEntry name={`${p.name} rate`} label="Rate" value={it.draft} onChange={(d) => upd(n, { draft: d })} useUnit={p.useUnit} />
                  : <label>Rate<input disabled placeholder="Pick a product first" /></label>}
              </div>
              <div className="muted" style={{ alignSelf: "flex-end", minWidth: 150, paddingBottom: 8 }}>
                {over ? <span className="bad-text">over the label max ({round3(p!.labelMaxPer1000!)} {short(p!.useUnit)} per 1,000)</span> : p && g && per1000 ? `${r3(per1000 / g)} ${short(p.useUnit)} per gal of water` : ""}
              </div>
              {items.length > 1 && <button type="button" className="btn" style={{ alignSelf: "flex-end" }} onClick={() => setItems(items.filter((_, j) => j !== n))}>Remove</button>}
            </div>
          );
        })}
        <div><button type="button" className="btn" onClick={() => setItems([...items, { productId: "", draft: null }])}>Add a product</button></div>
      </fieldset>
      <label>Notes for the tech <span className="muted">(optional)</span><input value={notes} onChange={(e) => setNotes(e.target.value)} placeholder="e.g. Add the surfactant last" /></label>
      <label className="check"><input type="checkbox" checked={active} onChange={(e) => setActive(e.target.checked)} /> Active <span className="muted">(untick to hide it from techs)</span></label>
      <ErrorBox error={error ?? catalog.error} />
      <div className="row">
        <button className="btn primary" disabled={busy}>{busy ? "Saving…" : "Save"}</button>
        <button type="button" className="btn" onClick={onDone}>Cancel</button>
        {mix && <button type="button" className="btn" disabled={busy} onClick={remove} style={{ marginLeft: "auto" }}>Remove mix</button>}
      </div>
    </form>
  );
}
