"use client";
import { useEffect, useState } from "react";
import Link from "next/link";
import { describeRate, formatAmount, formatEntered, formatRateAmount, productForTank, tankCoversSqFt, totalsByUnit, type EnteredRate } from "@crewdesk/shared";
import { useApi } from "@/lib/hooks";
import { Empty, ErrorBox, PageHead } from "@/components/ui";

interface Rate { id: string; name: string; ratePer1000: number; entered: EnteredRate | null; methodId: string | null }
interface Product { id: string; name: string; unit: string; applied: "spray" | "dry"; labelId: string | null; rates: Rate[] }
interface MixItem { productId: string; productName: string; unit: string; ratePer1000: number; entered: EnteredRate | null }
interface Mix { id: string; name: string; notes: string | null; methodId: string | null; items: MixItem[] }
interface Data { methods: { id: string; name: string; galPer1000: number | null }[]; products: Product[]; mixes: Mix[]; canOpenOriginal: boolean; canChangeRates: boolean }
type Row = { key: string; name: string; unit: string; ratePer1000: number; entered: EnteredRate | null };

const PICK_PRODUCTS = "products";
const short = (unit: string) => formatRateAmount(1, unit).replace(/^1 /, "");
const num = (v: string) => (v.trim() === "" ? NaN : Number(v.replace(/,/g, "")));
const tankKey = (methodId: string) => `tank-calculator.tank.${methodId}`;
const remembered = (methodId: string) => { try { const v = Number(localStorage.getItem(tankKey(methodId))); return v > 0 ? String(v) : ""; } catch { return ""; } };
const remember = (methodId: string, gallons: number) => { try { localStorage.setItem(tankKey(methodId), String(gallons)); } catch { /* private window */ } };

/**
 * The Spray Mix Calculator, built on Chemical Tracking: pick a mix (or products), one of the spray methods and the
 * gallons in the tank, and it shows the ground the tank covers and how much of each product goes in, from the same
 * rates per 1,000 sq ft techs record with. Rates are changed in Chemical Tracking → Products and Mixes. The original
 * calculator (its own sheets and per-acre rates) is kept for the owner and the people ticked on the Permissions page.
 */
export default function SprayMix() {
  const { data, error } = useApi<Data>("/tank-calculator");
  const [pick, setPick] = useState("");
  const [methodId, setMethodId] = useState("");
  const [tank, setTank] = useState("");
  /** Products mode: each ticked product and the rate picked for it. */
  const [chosen, setChosen] = useState<Record<string, string>>({});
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
  const sprayProducts = data.products.filter((p) => p.applied === "spray");
  const rateOf = (p: Product, rateId?: string) => p.rates.find((r) => r.id === rateId) ?? p.rates.find((r) => r.methodId === methodId) ?? p.rates[0];
  const rows: Row[] = mix
    ? mix.items.map((i) => ({ key: i.productId, name: i.productName, unit: i.unit, ratePer1000: i.ratePer1000, entered: i.entered }))
    : sprayProducts.filter((p) => chosen[p.id] !== undefined).map((p) => { const r = rateOf(p, chosen[p.id]); return { key: p.id, name: p.name, unit: p.unit, ratePer1000: r.ratePer1000, entered: r.entered }; });
  const gallons = num(tank);
  const covers = tankCoversSqFt(gallons, method?.galPer1000);
  const amounts = rows.map((r) => ({ product: { unit: short(r.unit) }, needed: covers == null ? NaN : productForTank(r.ratePer1000, covers) }));
  const totals = totalsByUnit(amounts);

  return (
    <>
      <PageHead title="Spray Mix Calculator" sub="Pick what you're mixing, how it's sprayed and the gallons in the tank. Amounts come from the rates in Chemical Tracking, the same ones techs record with.">
        <button className="btn noprint" onClick={() => window.print()}>Print</button>
        <Link className="btn noprint" href="/product-labels">Product labels</Link>
        {data.canOpenOriginal && <Link className="btn noprint" href="/spray-mix/original">Original calculator</Link>}
      </PageHead>
      {!data.products.length ? (
        <Empty>No products with rates yet. Add them in Chemical Tracking → Products, and tank mixes under Mixes.</Empty>
      ) : (
        <div className="tank-calc">
          <div className="card stack">
            <label>What you&apos;re mixing
              <select value={pick} onChange={(e) => setPick(e.target.value)} aria-label="What you're mixing">
                {data.mixes.map((m) => <option key={m.id} value={`mix:${m.id}`}>Mix: {m.name}</option>)}
                <option value={PICK_PRODUCTS}>Products I pick</option>
              </select>
            </label>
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
                {sprayProducts.map((p) => {
                  const on = chosen[p.id] !== undefined;
                  return (
                    <div key={p.id} className="row" style={{ gap: 8 }}>
                      <label className="check" style={{ flex: 1, minWidth: 200 }}>
                        <input type="checkbox" checked={on} onChange={(e) => setChosen((c) => { const n = { ...c }; if (e.target.checked) n[p.id] = rateOf(p).id; else delete n[p.id]; return n; })} /> {p.name}
                      </label>
                      {on && p.rates.length > 1 && (
                        <select aria-label={`${p.name} rate`} value={chosen[p.id]} onChange={(e) => setChosen((c) => ({ ...c, [p.id]: e.target.value }))} style={{ width: "auto" }}>
                          {p.rates.map((r) => <option key={r.id} value={r.id}>{r.name}</option>)}
                        </select>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
            {mix?.notes && <p className="muted" style={{ margin: 0 }}>{mix.notes}</p>}
          </div>
          <div className="card stack tank-result" aria-live="polite">
            <h2 style={{ margin: 0 }}>{covers != null ? `${formatEntered(gallons)} gal covers ${Math.round(covers).toLocaleString("en-US")} sq ft` : "Enter the gallons in the tank"}</h2>
            {covers != null && <p className="muted" style={{ margin: 0 }}>{(covers / 43_560).toFixed(2)} acres at {method?.galPer1000} gal per 1,000 sq ft ({method?.name})</p>}
            {rows.length ? (
              <div className="tablewrap">
                <table>
                  <thead><tr><th>Product</th><th>Rate</th><th style={{ textAlign: "right" }}>In the tank</th></tr></thead>
                  <tbody>
                    {rows.map((r, i) => (
                      <tr key={r.key}>
                        <td><strong>{r.name}</strong></td>
                        <td className="muted">{describeRate({ amountPer1000: r.ratePer1000, entered: r.entered }, r.unit)}</td>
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
            <p className="muted" style={{ margin: 0, fontSize: 13 }}>
              Rates are changed in {data.canChangeRates ? <Link href="/chemical-tracking/products">Chemical Tracking → Products</Link> : "Chemical Tracking → Products"} and Mixes; techs record with the same rates.
            </p>
          </div>
        </div>
      )}
    </>
  );
}
