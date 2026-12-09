"use client";
import { useEffect, useState } from "react";
import Link from "next/link";
import {
  TYPED_RATE, describeRate, entryUnitOf, formatAmount, formatEntered, formatRateAmount, productForTank, round3, tankCoversSqFt, tankRate,
  tankRateChoices, totalsByUnit, type EnteredRate, type SavedTankRate, type TankRate,
} from "@crewdesk/shared";
import { useApi } from "@/lib/hooks";
import { Empty, ErrorBox, PageHead } from "@/components/ui";
import { RateEntry, rateBody, type RateDraft } from "@/components/rate-entry";

interface Product { id: string; name: string; unit: string; applied: "spray" | "dry"; tank?: boolean; labelId: string | null; labelMaxPer1000: number | null; labelMaxEntered: EnteredRate | null; rates: SavedTankRate[] }
interface MixItem { productId: string; productName: string; unit: string; ratePer1000: number; entered: EnteredRate | null }
interface Mix { id: string; name: string; notes: string | null; methodId: string | null; items: MixItem[] }
interface Data { methods: { id: string; name: string; galPer1000: number | null }[]; products: Product[]; noRates?: Product[]; mixes: Mix[]; canOpenOriginal: boolean; canChangeRates: boolean }
type Row = { key: string; name: string; unit: string; product: Product | null; mix: { ratePer1000: number; entered: EnteredRate | null } | null; rate: TankRate };

const PICK_PRODUCTS = "products";
const short = (unit: string) => formatRateAmount(1, unit).replace(/^1 /, "");
const num = (v: string) => (v.trim() === "" ? NaN : Number(v.replace(/,/g, "")));
const tankKey = (methodId: string) => `tank-calculator.tank.${methodId}`;
const remembered = (methodId: string) => { try { const v = Number(localStorage.getItem(tankKey(methodId))); return v > 0 ? String(v) : ""; } catch { return ""; } };
const remember = (methodId: string, gallons: number) => { try { localStorage.setItem(tankKey(methodId), String(gallons)); } catch { /* private window */ } };
/** A rate to start typing from: the one in use, as it was typed, else per 1,000 in the product's unit. */
const draftOf = (r: TankRate, unit: string): RateDraft =>
  r.entered ? { amount: String(r.entered.amount), unit: r.entered.unit, per: r.entered.per }
    : { amount: r.ratePer1000 != null ? String(round3(r.ratePer1000)) : "", unit: entryUnitOf(unit), per: "1000" };

/**
 * The Spray Mix Calculator, built on Chemical Tracking: pick a saved mix (or products), one of the spray methods and
 * the gallons in the tank, and it shows the ground the tank covers and how much of each product goes in. Each
 * product's rate can be picked for this tank: the mix's rate, any rate saved on the product, or one typed per acre or
 * per 1,000 sq ft (labels often give a range). Nothing here is saved; rates are kept in Chemical Tracking. The
 * original calculator (its own sheets and per-acre rates) is kept for the owner and the people ticked on the Permissions page.
 */
export default function SprayMix() {
  const { data, error } = useApi<Data>("/tank-calculator");
  const [pick, setPick] = useState("");
  const [methodId, setMethodId] = useState("");
  const [tank, setTank] = useState("");
  /** Products mode: the products ticked. */
  const [ticked, setTicked] = useState<Record<string, boolean>>({});
  /** The rate picked for each product (the mix's, a saved rate's id, or typed), and what was typed. */
  const [choice, setChoice] = useState<Record<string, string>>({});
  const [typed, setTyped] = useState<Record<string, RateDraft>>({});
  const spray = (data?.methods ?? []).filter((m) => m.galPer1000 != null);
  const mix = data?.mixes.find((m) => `mix:${m.id}` === pick) ?? null;

  // Start on the first mix (or products), sprayed the mix's way (else the first spray method), with the tank last used.
  useEffect(() => {
    if (!data || pick) return;
    setPick(data.mixes[0] ? `mix:${data.mixes[0].id}` : PICK_PRODUCTS);
  }, [data, pick]);
  useEffect(() => {
    if (!data || !pick) return;
    const own = mix?.methodId && spray.some((m) => m.id === mix.methodId) ? mix.methodId : null;
    const next = own ?? (spray.some((m) => m.id === methodId) ? methodId : spray[0]?.id ?? "");
    setMethodId(next);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [data, pick]);
  useEffect(() => { if (methodId) setTank(remembered(methodId)); }, [methodId]);

  if (!data) return <><PageHead title="Spray Mix Calculator" /><ErrorBox error={error} /></>;
  const method = spray.find((m) => m.id === methodId) ?? null;
  const all = [...data.products, ...(data.noRates ?? [])].sort((a, b) => a.name.localeCompare(b.name));
  const byId = new Map(all.map((p) => [p.id, p]));
  // What can go in a tank: not a product only ever spread dry (older answers: the sprayed ones).
  const tankProducts = all.filter((p) => p.tank ?? p.applied === "spray");
  const rateFor = (productId: string, unit: string, mixRate: Row["mix"]): TankRate => {
    const p = byId.get(productId);
    const d = typed[productId];
    return tankRate(choice[productId], { unit, mix: mixRate, rates: p?.rates ?? [], typed: d ? rateBody(d).entered : null, methodId, labelMaxPer1000: p?.labelMaxPer1000 ?? null });
  };
  const rows: Row[] = mix
    ? mix.items.map((i) => { const m = { ratePer1000: i.ratePer1000, entered: i.entered }; return { key: i.productId, name: i.productName, unit: i.unit, product: byId.get(i.productId) ?? null, mix: m, rate: rateFor(i.productId, i.unit, m) }; })
    : tankProducts.filter((p) => ticked[p.id]).map((p) => ({ key: p.id, name: p.name, unit: p.unit, product: p, mix: null, rate: rateFor(p.id, p.unit, null) }));
  const gallons = num(tank);
  const covers = tankCoversSqFt(gallons, method?.galPer1000);
  const amounts = rows.map((r) => ({ product: { unit: short(r.unit) }, needed: covers == null || r.rate.ratePer1000 == null ? NaN : productForTank(r.rate.ratePer1000, covers) }));
  const totals = totalsByUnit(amounts.filter((a) => Number.isFinite(a.needed)));
  const pickRate = (r: Row, value: string) => {
    setChoice((c) => ({ ...c, [r.key]: value }));
    // Typing starts from the rate in use, so a range is a small change away.
    if (value === TYPED_RATE && !typed[r.key]) setTyped((t) => ({ ...t, [r.key]: draftOf(r.rate, r.unit) }));
  };
  /** Print only the box with the products and amounts. */
  const printResult = () => {
    document.body.classList.add("printing-tank");
    const done = () => { document.body.classList.remove("printing-tank"); window.removeEventListener("afterprint", done); };
    window.addEventListener("afterprint", done);
    window.print();
    setTimeout(done, 1000);
  };
  const maxText = (p: Product | null) => (p?.labelMaxPer1000 != null ? describeRate({ amountPer1000: p.labelMaxPer1000, entered: p.labelMaxEntered }, p.unit) : "");

  return (
    <>
      <PageHead title="Spray Mix Calculator" sub="Pick what you're mixing, how it's sprayed, the gallons in the tank and the rate for each product. Rates come from Chemical Tracking, the same ones techs record with, or type one for this tank.">
        <Link className="btn noprint" href="/product-labels">Product labels</Link>
        {data.canOpenOriginal && <Link className="btn noprint" href="/spray-mix/original">Original calculator</Link>}
      </PageHead>
      {!all.length ? (
        <Empty>No products yet. Add them in Chemical Tracking → Products, and tank mixes under Mixes.</Empty>
      ) : (
        <div className="tank-calc">
          <div className="card stack">
            <div className="stack" style={{ gap: 6 }}>
              <span className="tank-label">What you&apos;re mixing</span>
              {/* The saved tank mixes, each with its products; or tick products yourself. */}
              <div className="tank-methods tank-mixes" role="radiogroup" aria-label="What you're mixing">
                {data.mixes.map((m) => (
                  <button key={m.id} type="button" role="radio" aria-checked={pick === `mix:${m.id}`} className={`tank-method${pick === `mix:${m.id}` ? " on" : ""}`} onClick={() => setPick(`mix:${m.id}`)}>
                    <strong>{m.name}</strong><span>{m.items.map((i) => i.productName).join(", ")}</span>
                  </button>
                ))}
                <button type="button" role="radio" aria-checked={pick === PICK_PRODUCTS} className={`tank-method${pick === PICK_PRODUCTS ? " on" : ""}`} onClick={() => setPick(PICK_PRODUCTS)}>
                  <strong>Products I pick</strong><span>Tick the products yourself</span>
                </button>
              </div>
              <span className="muted" style={{ fontSize: 13 }}>
                {data.mixes.length
                  ? <>A saved mix brings in its products, their rates and its spray method; mixes are made in {data.canChangeRates ? <Link href="/chemical-tracking/mixes">Chemical Tracking → Mixes</Link> : "Chemical Tracking → Mixes"}. Or choose <strong>Products I pick</strong>.</>
                  : <>No saved tank mixes yet. Make them in {data.canChangeRates ? <Link href="/chemical-tracking/mixes">Chemical Tracking → Mixes</Link> : "Chemical Tracking → Mixes"} (a name, its products and rates, and how it&apos;s sprayed) and they&apos;re listed here.</>}
              </span>
            </div>
            <div className="stack" style={{ gap: 6 }}>
              <span className="tank-label">How it&apos;s sprayed</span>
              <div className="tank-methods" role="radiogroup" aria-label="How it's sprayed">
                {spray.map((m) => (
                  <button key={m.id} type="button" role="radio" aria-checked={m.id === methodId} className={`tank-method${m.id === methodId ? " on" : ""}`} onClick={() => setMethodId(m.id)}>
                    <strong>{m.name}</strong><span>{m.galPer1000} gal per 1,000 sq ft</span>
                  </button>
                ))}
              </div>
            </div>
            <label style={{ maxWidth: 220 }}>Gallons in the tank
              <input inputMode="decimal" value={tank} placeholder="e.g. 100" onChange={(e) => { setTank(e.target.value); if (num(e.target.value) > 0) remember(methodId, num(e.target.value)); }} />
            </label>
            {!mix && (
              <div className="stack" style={{ gap: 4 }}>
                <span className="tank-label">Products</span>
                {/* Spread in even columns across the box, filling each row before the next. */}
                <div className="tank-products">
                  {tankProducts.map((p) => (
                    <label key={p.id} className="check">
                      <input type="checkbox" checked={!!ticked[p.id]} onChange={(e) => setTicked((c) => ({ ...c, [p.id]: e.target.checked }))} /> {p.name}
                    </label>
                  ))}
                </div>
              </div>
            )}
            {rows.length > 0 && (
              <div className="stack tank-rates" style={{ gap: 8 }}>
                <span className="tank-label">Rate for each product</span>
                <div className="tank-rate-grid">
                {rows.map((r) => (
                  <div key={r.key} className="tank-rate" data-rate-for={r.name}>
                    <label>{r.name}
                      <select aria-label={`${r.name} rate`} value={r.rate.choice} onChange={(e) => pickRate(r, e.target.value)}>
                        {tankRateChoices({ unit: r.unit, mix: r.mix, rates: r.product?.rates ?? [] }).map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
                      </select>
                    </label>
                    {r.rate.choice === TYPED_RATE && (
                      <RateEntry name={`${r.name} rate`} label="Rate for this tank" useUnit={r.unit}
                        value={typed[r.key] ?? draftOf(r.rate, r.unit)} onChange={(v) => setTyped((t) => ({ ...t, [r.key]: v }))} />
                    )}
                    {r.product?.labelMaxPer1000 != null && <span className="muted" style={{ fontSize: 12 }}>Label maximum: {maxText(r.product)}</span>}
                  </div>
                ))}
                </div>
              </div>
            )}
            {mix?.notes && <p className="muted" style={{ margin: 0 }}>{mix.notes}</p>}
          </div>
          <div className="card stack tank-result" aria-live="polite">
            {/* On paper only: what this sheet is for. */}
            <p className="tank-print-head">Spray Mix · {mix ? mix.name : "Products picked"} · {method?.name ?? ""} · {new Date().toLocaleDateString("en-US")}</p>
            {/* Print sits in this box's top right corner: it prints just this box. */}
            <div className="tank-result-head">
              <h2 style={{ margin: 0 }}>{covers != null ? `${formatEntered(gallons)} gal covers ${Math.round(covers).toLocaleString("en-US")} sq ft` : "Enter the gallons in the tank"}</h2>
              <button type="button" className="btn noprint" onClick={printResult} title="Print this box: the products, their rates and the amounts in the tank">Print</button>
            </div>
            {covers != null && <p className="muted" style={{ margin: 0 }}>{(covers / 43_560).toFixed(2)} acres at {method?.galPer1000} gal per 1,000 sq ft ({method?.name})</p>}
            {rows.length ? (
              <div className="tablewrap">
                <table className="tank-table">
                  <thead><tr><th>Product</th><th>Rate</th><th style={{ textAlign: "right" }}>In the tank</th></tr></thead>
                  <tbody>
                    {rows.map((r, i) => (
                      // Every other product in yellow, as on the original calculator, so the eye can follow a row across.
                      <tr key={r.key} className={i % 2 ? "stripe" : undefined}>
                        <td><strong>{r.name}</strong></td>
                        <td className="muted">
                          {r.rate.ratePer1000 != null ? describeRate({ amountPer1000: r.rate.ratePer1000, entered: r.rate.entered }, r.unit) : "Type a rate"}
                          {r.rate.choice === TYPED_RATE && r.rate.ratePer1000 != null && <> (typed for this tank)</>}
                          {r.rate.over && <div className="bad-text" role="alert">Over the label maximum of {maxText(r.product)}</div>}
                        </td>
                        <td className="tank-amount">{Number.isFinite(amounts[i].needed) ? <>{formatAmount(amounts[i].needed)} <span>{short(r.unit)}</span></> : "—"}</td>
                      </tr>
                    ))}
                  </tbody>
                  {covers != null && rows.length > 1 && (
                    <tfoot><tr><th colSpan={2}>Total</th><td className="tank-amount">{totals.map((x) => <div key={x.unit}>{formatAmount(x.amount)} <span>{x.unit}</span></div>)}</td></tr></tfoot>
                  )}
                </table>
              </div>
            ) : <p className="muted" style={{ margin: 0 }}>{mix ? "This mix has no active products." : "Tick the products you're mixing."}</p>}
            <p className="muted noprint" style={{ margin: 0, fontSize: 13 }}>
              Saved rates are changed in {data.canChangeRates ? <Link href="/chemical-tracking/products">Chemical Tracking → Products</Link> : "Chemical Tracking → Products"} and Mixes; techs record with the same rates. A rate picked or typed here is for this tank only.
            </p>
          </div>
        </div>
      )}
    </>
  );
}
