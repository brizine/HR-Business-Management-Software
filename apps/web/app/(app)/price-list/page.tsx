"use client";
import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import {
  TREATED_AREAS, TREATED_AREA_LABELS, asTreatedArea, type TreatedArea, INCOME_ACCOUNTS, PRICING_DEFINITIONS, PRICING_LABELS, PRICING_OFFERED, describePricing, formatMoney, formatRateAmount, priceFor, pricingChoices, sizeMinutes, tieredBreakdown, type PricedService, type PricingKind,
  describeOnlinePricing, onlinePriceFor, type OnlineMatrix, type OnlinePricing } from "@crewdesk/shared";
import { api } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { useAction, useApi, useNewForm } from "@/lib/hooks";
import { Needs } from "@/components/needs";
import { Empty, ErrorBox, PageHead } from "@/components/ui";
import { Grip, useDragOrder } from "@/components/drag-order";
import { readLocal, writeLocal } from "@/components/customer-list";
import { ServiceChemicalsEditor, chemicalsOf, emptyChemicals, saveServiceChemicals, useChemicalCatalog, type ChemicalService, type ServiceChemicals } from "@/components/service-products";
import { dollars, toCents, useServices, type ServiceType } from "@/components/invoices";
import { useSizes } from "@/components/line-area";
import { PackagesCard } from "@/components/packages";
import { TO_BIN } from "@/lib/bin";

export default function PriceListPage() {
  return <Needs area="customers" title="Products &amp; Services"><PriceList /></Needs>;
}

/** The price list: services and products. Everyone in Customers & billing sees it; admins change it. */
function PriceList() {
  const { can } = useAuth();
  const admin = can("admin", "customers");
  const services = useServices(true);
  // A service or product being changed, a new one, or a new one started as a copy of another.
  const [editing, setEditing] = useState<ServiceType | "new" | "new-product" | { copy: ServiceType } | null>(null);
  const formKey = editing == null ? "" : typeof editing === "string" ? editing : "copy" in editing ? `copy-${editing.copy.id}` : editing.id;
  const formKind = editing === "new-product" ? "product" : editing && typeof editing === "object" ? (("copy" in editing ? editing.copy : editing).kind === "product" ? "product" : "service") : "service";
  useNewForm(() => { if (admin) setEditing("new"); });
  const action = useAction();
  const [bulk, setBulk] = useState(false);
  const list = services.list.filter((s) => s.kind !== "product");
  const products = services.list.filter((s) => s.kind === "product");
  const order = (ids: string[]) => action.run(async () => { await api("/service-types/order", { method: "PUT", body: { ids } }); await services.reload(); });
  const drag = useDragOrder(list.map((s) => s.id), order, { disabled: !admin, busy: action.busy });
  const dragProducts = useDragOrder(products.map((s) => s.id), order, { disabled: !admin, busy: action.busy });
  const edit = (to: typeof editing) => { setEditing(to); window.scrollTo({ top: 0, behavior: "smooth" }); };
  const account = (code: string) => INCOME_ACCOUNTS.find((a) => a.code === code);
  // Two services with the same name (from before names had to differ): flagged, to rename or delete one.
  const key = (n: string) => n.trim().replace(/\s+/g, " ").toLowerCase();
  const twice = new Set(list.map((s) => key(s.name)).filter((k, i, all) => all.indexOf(k) !== i));
  return (
    <>
      <PageHead title="Products & Services"
        sub="Your price list: the services you sell and how each is priced, and the products you sell by the unit. Invoices, work orders and estimates fill in the price (a service's from the property's lawn size).">
        {admin && <button className="btn primary" onClick={() => edit("new")}>Add service</button>}
        {admin && <button className="btn" onClick={() => edit("new-product")}>Add product</button>}
      </PageHead>
      {editing && <ServiceForm key={formKey} kind={formKind} service={typeof editing === "string" || "copy" in editing ? null : editing} copyFrom={typeof editing === "object" && "copy" in editing ? editing.copy : null} onDone={() => { setEditing(null); services.reload(); }} />}
      <ErrorBox error={action.error} />
      <div className="card tablewrap">
        <div className="row" style={{ justifyContent: "space-between", alignItems: "center" }}>
          <h2 style={{ margin: "0 0 4px" }}>Services</h2>
          {admin && <button className="btn" data-online-bulk-open onClick={() => setBulk(!bulk)}>Customer-measured prices…</button>}
        </div>
        {bulk && <OnlineBulk onSaved={() => services.reload()} onDone={() => setBulk(false)} />}
        {list.length ? (
          <table>
            <thead><tr>{admin && <th className="drag-col" aria-label="Order" />}<th>Service</th><th>Priced</th><th>Income account</th><th>Taxable</th><th>Status</th>{admin && <th />}</tr></thead>
            <tbody ref={drag.box}>{drag.sorted(list, (s) => s.id).map((s) => (
              <tr key={s.id} {...drag.row(s.id)} style={{ opacity: s.active ? 1 : 0.6 }}>
                {admin && <td className="drag-col"><Grip drag={drag} id={s.id} name={s.name} /></td>}
                <td><strong>{s.name}</strong>{twice.has(key(s.name)) && <span className="badge warn" style={{ marginLeft: 6 }} title="Another service has this name. Rename one, or delete the extra (if it isn't used) or mark it inactive">same name</span>}{s.chemical && <span className="badge" style={{ marginLeft: 6 }} title="Keeps chemical application records">chemical</span>}{s.description && <div className="muted">{s.description}</div>}</td>
                <td title={`${PRICING_DEFINITIONS[s.pricing as PricingKind] ?? ""}: ${describePricing(s)}`}>{PRICING_LABELS[s.pricing as PricingKind] ?? s.pricing}
                  {s.pricing !== "flat" && s.onlinePricing && s.onlinePricing !== "same" && <div className="muted" style={{ fontSize: 12 }} data-online-note title="The instant estimate's price for a lawn the customer shaded themselves">Customer-measured: {describeOnlinePricing(s)}</div>}
                </td>
                <td>{s.incomeAccountCode} {account(s.incomeAccountCode)?.name ?? ""}</td>
                <td>{s.taxable ? "Yes" : <span className="muted">No</span>}</td>
                <td>{s.active ? <span className="badge ok">active</span> : <span className="badge">inactive</span>}</td>
                {admin && (
                  <td className="row">
                    <button className="btn" onClick={() => edit(s)}>Edit</button>
                    <button className="btn" title="Start a new service with everything this one has: pricing, time estimate, products and mixes" onClick={() => edit({ copy: s })}>Copy</button>
                  </td>
                )}
              </tr>
            ))}</tbody>
          </table>
        ) : services.loading ? <Empty>Loading…</Empty> : <Empty>No services yet.{admin ? " Add your lawn programs, pest control and one-time services." : " An admin adds them."}</Empty>}
      </div>
      <div className="card" id="products" style={{ marginTop: 16 }}>
        <div className="row" style={{ justifyContent: "space-between" }}>
          <div>
            <h2 style={{ margin: 0 }}>Products</h2>
            <p className="muted" style={{ margin: "2px 0 0" }}>What you sell by the unit, chemical or not: a bag of mulch or seed, bait stations, a pound of fertilizer. They go on work orders, estimates and invoices like services, at one price per unit. (Chemical Tracking&apos;s products are the chemicals you apply, for records and costs; a product here can be a chemical application too.)</p>
          </div>
          {admin && <button className="btn" onClick={() => edit("new-product")}>Add product</button>}
        </div>
        {products.length ? (
          <div className="tablewrap" style={{ marginTop: 8 }}>
            <table>
              <thead><tr>{admin && <th className="drag-col" aria-label="Order" />}<th>Product</th><th>Price</th><th>Income account</th><th>Taxable</th><th>Status</th>{admin && <th />}</tr></thead>
              <tbody ref={dragProducts.box}>{dragProducts.sorted(products, (s) => s.id).map((s) => (
                <tr key={s.id} {...dragProducts.row(s.id)} style={{ opacity: s.active ? 1 : 0.6 }}>
                  {admin && <td className="drag-col"><Grip drag={dragProducts} id={s.id} name={s.name} /></td>}
                  <td><strong>{s.name}</strong>{s.chemical && <span className="badge" style={{ marginLeft: 6 }} title="Applying it keeps chemical application records">chemical</span>}{s.description && <div className="muted">{s.description}</div>}</td>
                  <td>{formatMoney(s.priceCents)}{s.unit ? <span className="muted"> / {s.unit}</span> : null}</td>
                  <td>{s.incomeAccountCode} {account(s.incomeAccountCode)?.name ?? ""}</td>
                  <td>{s.taxable ? "Yes" : <span className="muted">No</span>}</td>
                  <td>{s.active ? <span className="badge ok">active</span> : <span className="badge">inactive</span>}</td>
                  {admin && (
                    <td className="row">
                      <button className="btn" onClick={() => edit(s)}>Edit</button>
                      <button className="btn" title="Start a new product with everything this one has" onClick={() => edit({ copy: s })}>Copy</button>
                    </td>
                  )}
                </tr>
              ))}</tbody>
            </table>
          </div>
        ) : services.loading ? null : <Empty>No products yet.{admin ? " Add what you sell by the unit: mulch, grass seed, bait stations, a bag of fertilizer." : " An admin adds them."}</Empty>}
      </div>
      <PackagesCard />
    </>
  );
}

/** What each way of pricing does, in a sentence (under the Priced box). */
const PRICING_HELP: Record<PricingKind, string> = {
  flat: "One price for every lawn, whatever its size.",
  per_thousand: "The lawn's size times one rate per 1,000 sq ft, never less than the minimum. The price rises smoothly with every square foot.",
  bracket: "A fixed price for each size range, typed in by you (up to 5,000 sq ft $60, up to 8,000 sq ft $75, anything bigger $95). A lawn pays the price of the first range it fits in. No rate is worked out, so every lawn in a range pays the same and the price jumps from one range to the next.",
  tiered: "A minimum for small lawns, then a rate per 1,000 sq ft that changes at the sizes you set. Each rate is charged only on the square feet inside its own tier, so a bigger lawn never costs less.",
};

function ServiceForm({ kind, service, copyFrom, onDone }: { kind: "service" | "product"; service: ServiceType | null; copyFrom?: ServiceType | null; onDone: () => void }) {
  const { me } = useAuth();
  // A product: one price per unit, no lawn pricing or time estimate.
  const product = kind === "product";
  const noun = product ? "Product" : "Service";
  const chemAccess = !!me?.access?.chemicalTracking;
  // A copy starts from everything the other service has, under a new name.
  const from = service ?? copyFrom ?? null;
  const [name, setName] = useState(service?.name ?? (copyFrom ? `${copyFrom.name} (copy)` : ""));
  const [description, setDescription] = useState(from?.description ?? "");
  const [invoiceDescription, setInvoiceDescription] = useState(from?.invoiceDescription ?? "");
  const [pricing, setPricing] = useState<PricingKind>((from?.pricing as PricingKind) ?? "flat");
  const [price, setPrice] = useState(from ? dollars(from.priceCents) : "");
  const [minimum, setMinimum] = useState(from?.minimumCents ? dollars(from.minimumCents) : "");
  const [brackets, setBrackets] = useState<{ upTo: string; price: string }[]>(
    from?.brackets.length ? from.brackets.map((b) => ({ upTo: b.upToSqFt == null ? "" : String(b.upToSqFt), price: dollars(b.priceCents) })) : [{ upTo: "5000", price: "" }, { upTo: "", price: "" }],
  );
  const [incomeAccountCode, setIncome] = useState(from?.incomeAccountCode ?? (product ? "4950" : "4000"));
  const [unit, setUnit] = useState(from?.unit ?? "");
  const [active, setActive] = useState(service?.active ?? true);
  const [taxable, setTaxable] = useState(from?.taxable ?? false);
  const [chemical, setChemical] = useState(from?.chemical ?? false);
  const [lawnArea, setLawnArea] = useState(from?.defaultLawnArea ?? "whole");
  const [treatedArea, setTreatedArea] = useState<TreatedArea>(asTreatedArea(from?.treatedArea));
  // The property sizes a service can be priced from (the company's number fields on properties).
  const sizes = useSizes();
  const [tiers, setTiers] = useState<{ from: string; rate: string }[]>(
    from?.tiers?.length ? from.tiers.map((t) => ({ from: String(t.fromSqFt), rate: dollars(t.ratePer1000Cents) })) : [{ from: "3000", rate: "" }, { from: "6000", rate: "" }, { from: "10000", rate: "" }],
  );
  // A new service prices each lawn at its exact size, so the chart matches a sum done by hand. Steps are a choice.
  const [bandSize, setBandSize] = useState(from?.bandSizeSqFt != null ? String(from.bandSizeSqFt) : "");
  const [pricePoint, setPricePoint] = useState(String(from?.bandPricePoint ?? 0.5));
  const [roundTo, setRoundTo] = useState(String(from?.roundToCents ?? 50));
  const [maxAuto, setMaxAuto] = useState(from?.maxAutoSqFt != null ? String(from.maxAutoSqFt) : "");
  const [target, setTarget] = useState(from?.targetCentsPerHour != null ? dollars(from.targetCentsPerHour) : "");
  const [setupMin, setSetupMin] = useState(from?.setupMinutes != null ? String(from.setupMinutes) : "");
  const [per1000, setPer1000] = useState(from?.minutesPer1000 != null ? String(from.minutesPer1000) : "");
  // The instant estimate's price for a lawn the customer shaded themselves.
  const [onlineMode, setOnlineMode] = useState<OnlinePricing>((from?.onlinePricing as OnlinePricing) ?? "same");
  const [onlinePct, setOnlinePct] = useState(from?.onlinePercent ? String(from.onlinePercent) : "");
  const [own, setOwn] = useState<MatrixDraft | null>(from?.onlineMatrix ? matrixDraft(from.onlineMatrix) : null);
  const { busy, error, run, setError } = useAction();

  // The products and mixes it applies (Chemical Tracking's, for the people who can open it).
  const source = useChemicalCatalog(chemAccess);
  const chemList = useApi<ChemicalService[]>(chemAccess ? "/chemical-tracking/services" : null);
  const [chem, setChem] = useState<ServiceChemicals | null>(null);
  // An edited service's products are only written back when they were changed here.
  const [chemTouched, setChemTouched] = useState(false);
  useEffect(() => {
    if (chem || !chemList.data) return;
    const mine = from ? chemList.data.find((x) => x.id === from.id) : undefined;
    setChem(mine ? chemicalsOf(mine) : emptyChemicals(chemical));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [chemList.data]);
  const hasChemicals = !!chem && (chem.links.some((l) => l.productId) || chem.mixes.some((m) => m.mixId));
  const changeChem = (v: ServiceChemicals) => { setChem(v); setChemTouched(true); };
  /** Ticking it starts the site at "Turf", as Chemical Tracking does. */
  const tickChemical = (on: boolean) => {
    setChemical(on);
    if (on && chem && !chem.site.trim()) changeChem({ ...chem, site: "Turf" });
  };
  // A new service that saved but whose products didn't: the next Save updates it instead of adding it twice.
  const createdId = useRef<string | null>(null);

  // Material comes from Chemical Tracking (the service's products and today's costs).
  const materialPer1000 = from?.materialPer1000Cents ?? null;
  const num = (v: string) => Number(v.replace(/[,\s]/g, ""));
  /** The volume-discount fields as the API takes them, from what's typed so far. */
  const tieredDraft = () => {
    const list = tiers.filter((t) => t.from.trim() && t.rate.trim());
    return {
      minimumCents: minimum.trim() ? toCents(minimum) : null,
      tiers: list.map((t) => ({ fromSqFt: num(t.from), ratePer1000Cents: toCents(t.rate) })),
      bandSizeSqFt: bandSize.trim() ? num(bandSize) : null,
      bandPricePoint: Number(pricePoint),
      roundToCents: Number(roundTo),
      maxAutoSqFt: maxAuto.trim() ? num(maxAuto) : null,
    };
  };
  const timing = { setupMinutes: setupMin.trim() === "" ? null : Number(setupMin), minutesPer1000: per1000.trim() === "" ? null : Number(per1000), targetCents: target.trim() ? toCents(target) : null, materialPer1000Cents: materialPer1000 };
  return (
    <form className="card stack" data-lkey={`new-${noun}`} onSubmit={(e) => {
      e.preventDefault();
      const body: Record<string, unknown> = {
        name, kind, unit: product ? unit.trim() || null : null, description: description.trim() || null, invoiceDescription: invoiceDescription.trim() || null, pricing: product ? "flat" : pricing, incomeAccountCode, active, taxable, chemical,
        defaultLawnArea: lawnArea, treatedArea, priceCents: 0, minimumCents: 0, brackets: [],
        setupMinutes: product || setupMin.trim() === "" ? null : Number(setupMin), minutesPer1000: product || per1000.trim() === "" ? null : Number(per1000),
        targetCentsPerHour: !product && target.trim() ? toCents(target) : null,
      };
      if (product) {
        const p = toCents(price);
        if (!Number.isFinite(p) || p < 0) return setError("Enter the price");
        body.priceCents = p;
      } else if (pricing === "tiered") {
        const t = tieredDraft();
        if (t.minimumCents == null) return setError("Enter the minimum charge");
        Object.assign(body, t);
      } else if (pricing !== "bracket") {
        const p = toCents(price);
        if (!Number.isFinite(p) || p < 0) return setError("Enter the price");
        body.priceCents = p;
        if (pricing === "per_thousand") body.minimumCents = minimum ? toCents(minimum) : 0;
      } else {
        const list = brackets.filter((b) => b.price.trim());
        body.brackets = list.map((b, i) => ({ upToSqFt: i === list.length - 1 && !b.upTo.trim() ? null : Number(b.upTo.replace(/,/g, "")), priceCents: toCents(b.price) }));
      }
      if (!product && pricing !== "flat") {
        body.onlinePricing = onlineMode;
        body.onlinePercent = onlineMode === "percent" ? Number(onlinePct) || 0 : 0;
        if (onlineMode === "percent" && !Number.isFinite(Number(onlinePct))) return setError("Type the customer-measured percent as a number");
        const m = own ? matrixOf(own) : null;
        if (onlineMode === "own" && (!m || m.minimumCents == null || !m.tiers.length)) return setError("Fill in the customer-measured rate matrix: its minimum and at least one tier");
        body.onlineMatrix = m && m.minimumCents != null && m.tiers.length ? m : null;
      }
      run(async () => {
        const id = service?.id ?? createdId.current;
        const saved = await api<{ id: string }>(id ? `/service-types/${id}` : "/service-types", { method: id ? "PUT" : "POST", body });
        if (!service) createdId.current = saved.id;
        // Its products and mixes: a new or copied service takes what's here; an edited one only what was changed here.
        if (chemAccess && chem && (service ? chemical && chemTouched : chemical || hasChemicals)) await saveServiceChemicals(saved.id, chem);
        onDone();
      });
    }}>
      <h2 style={{ fontSize: 16, margin: 0 }}>{service ? `Edit ${noun}` : copyFrom ? `New ${noun}, Copied from ${copyFrom.name}` : `New ${noun}`}</h2>
      {copyFrom && <p className="muted" style={{ margin: 0 }}>Everything is copied: the {product ? "price" : "pricing, the time estimate"}{chemAccess ? ", the invoice description and its products and mixes" : " and the invoice description"}. Change what differs, give it its own name, and save. {copyFrom.name} stays as it is.</p>}
      <div className="formgrid">
        <label>Name<input required value={name} onChange={(e) => setName(e.target.value)} placeholder={product ? "Mulch, hardwood" : "Fertilizer & weed control round"} /></label>
        <label>Income account
          <select value={incomeAccountCode} onChange={(e) => setIncome(e.target.value)}>{INCOME_ACCOUNTS.map((a) => <option key={a.code} value={a.code}>{a.code} {a.name}</option>)}</select>
        </label>
      </div>
      <label>Invoice description <span className="muted">(what customers read on the invoice and estimate line; the name is used when this is empty)</span>
        <textarea rows={2} maxLength={500} value={invoiceDescription} onChange={(e) => setInvoiceDescription(e.target.value)} placeholder="Granular fertilizer with pre-emergent and broadleaf weed control" />
      </label>
      {product && (
        <div className="formgrid">
          <label>Price per unit ($)<input inputMode="decimal" value={price} onChange={(e) => setPrice(e.target.value)} required /></label>
          <label><span>Unit <span className="muted">(what one is)</span></span><input maxLength={30} value={unit} onChange={(e) => setUnit(e.target.value)} placeholder="bag, lb, each, bale" /></label>
        </div>
      )}
      {!product && <div className="formgrid">
        <label>Priced
          <select value={pricing} onChange={(e) => setPricing(e.target.value as PricingKind)} title={PRICING_DEFINITIONS[pricing]}>
            {pricingChoices(from?.pricing).map((k) => <option key={k} value={k} title={PRICING_DEFINITIONS[k]}>{PRICING_LABELS[k]}{PRICING_OFFERED.includes(k) ? "" : " (no longer offered)"}</option>)}
          </select>
        </label>
        {pricing === "flat" && <label>Price ($)<input inputMode="decimal" value={price} onChange={(e) => setPrice(e.target.value)} required /></label>}
        {pricing === "tiered" && <label>Minimum charge ($)<input inputMode="decimal" value={minimum} onChange={(e) => setMinimum(e.target.value)} required /></label>}
        {pricing === "per_thousand" && <>
          <label>Per 1,000 sq ft ($)<input inputMode="decimal" value={price} onChange={(e) => setPrice(e.target.value)} required /></label>
          <label>Minimum charge ($)<input inputMode="decimal" value={minimum} onChange={(e) => setMinimum(e.target.value)} placeholder="optional" /></label>
        </>}
      </div>}
      {!product && <p className="muted" style={{ margin: 0, fontSize: 13 }}>
        <strong>{PRICING_LABELS[pricing]}</strong> ({PRICING_DEFINITIONS[pricing].toLowerCase()}): {PRICING_HELP[pricing]}
        {!PRICING_OFFERED.includes(pricing) && " This way of pricing is no longer offered for new services. This service keeps it, and prices lawns as before, until you pick another."}
      </p>}
      {!product && pricing === "per_thousand" && (
        <RateChart service={{ pricing: "per_thousand", priceCents: Number.isFinite(toCents(price)) ? toCents(price) : 0, minimumCents: minimum.trim() ? toCents(minimum) : 0, brackets: [] }} {...timing} />
      )}
      {!product && pricing === "bracket" && (
        <fieldset className="contacts">
          <legend>Price by lawn size <span className="muted">(leave the last size empty for "anything bigger")</span></legend>
          {brackets.map((b, i) => (
            <div key={i} className="row">
              <label style={{ width: 170 }}>Up to (sq ft)<input inputMode="numeric" value={b.upTo} onChange={(e) => setBrackets(brackets.map((x, j) => (j === i ? { ...x, upTo: e.target.value } : x)))} placeholder={i === brackets.length - 1 ? "anything bigger" : ""} /></label>
              <label style={{ width: 130 }}>Price ($)<input inputMode="decimal" value={b.price} onChange={(e) => setBrackets(brackets.map((x, j) => (j === i ? { ...x, price: e.target.value } : x)))} /></label>
              {brackets.length > 1 && <button type="button" className="btn" style={{ alignSelf: "flex-end" }} onClick={() => setBrackets(brackets.filter((_, j) => j !== i))}>Remove</button>}
            </div>
          ))}
          <div><button type="button" className="btn" onClick={() => setBrackets([...brackets, { upTo: "", price: "" }])}>Add a size</button></div>
        </fieldset>
      )}
      {!product && pricing === "tiered" && (() => {
        const draft = tieredDraft();
        return (
          <fieldset className="contacts">
            <legend>Rate Matrix <span className="muted">(each rate applies only to the sq ft inside its tier, so a bigger lawn never costs less)</span></legend>
            {tiers.map((t, i) => (
              <div key={i} className="row">
                <label style={{ width: 210 }}>{i === 0 ? "Minimum covers up to (sq ft)" : "Next tier from (sq ft)"}<input inputMode="numeric" value={t.from} onChange={(e) => setTiers(tiers.map((x, j) => (j === i ? { ...x, from: e.target.value } : x)))} /></label>
                <label style={{ width: 170 }}>{i === 0 ? "Then per 1,000 sq ft ($)" : "Per 1,000 sq ft ($)"}<input inputMode="decimal" value={t.rate} onChange={(e) => setTiers(tiers.map((x, j) => (j === i ? { ...x, rate: e.target.value } : x)))} /></label>
                {tiers.length > 1 && <button type="button" className="btn" style={{ alignSelf: "flex-end" }} onClick={() => setTiers(tiers.filter((_, j) => j !== i))}>Remove</button>}
              </div>
            ))}
            <div><button type="button" className="btn" onClick={() => setTiers([...tiers, { from: "", rate: "" }])}>Add a tier</button></div>
            {draft.tiers.some((t, i) => i > 0 && t.ratePer1000Cents > draft.tiers[i - 1].ratePer1000Cents) && (
              <p className="muted" style={{ margin: 0, fontSize: 13 }}>
                {draft.tiers.map((t, i) => (i > 0 && t.ratePer1000Cents > draft.tiers[i - 1].ratePer1000Cents ? `From ${t.fromSqFt.toLocaleString("en-US")} sq ft the rate goes up (${formatMoney(draft.tiers[i - 1].ratePer1000Cents)} to ${formatMoney(t.ratePer1000Cents)}). ` : "")).join("")}
                That&apos;s allowed: a bigger lawn still never costs less. Check it&apos;s what you meant.
              </p>
            )}
            <div className="formgrid">
              <label>Price in steps of (sq ft)<input inputMode="numeric" value={bandSize} onChange={(e) => setBandSize(e.target.value)} placeholder="empty = each lawn's exact size" /></label>
              {bandSize.trim() && <label>Price each step at
                <select value={pricePoint} onChange={(e) => setPricePoint(e.target.value)}><option value="0">Its smallest size</option><option value="0.5">Its middle (fairest)</option><option value="1">Its largest size</option></select>
              </label>}
              <label>Round prices to
                <select value={roundTo} onChange={(e) => setRoundTo(e.target.value)}><option value="1">the cent</option><option value="25">$0.25</option><option value="50">$0.50</option><option value="100">$1.00</option></select>
              </label>
              <label>Price by hand above (sq ft)<input inputMode="numeric" value={maxAuto} onChange={(e) => setMaxAuto(e.target.value)} placeholder="optional" /></label>
            </div>
            <RateChart service={{ pricing: "tiered", priceCents: 0, brackets: [], ...draft, minimumCents: draft.minimumCents ?? 0 }} {...timing} />
          </fieldset>
        );
      })()}
      {!product && pricing !== "flat" && (() => {
        const regular: PricedService = pricing === "tiered" ? { pricing: "tiered", priceCents: 0, brackets: [], ...tieredDraft(), minimumCents: tieredDraft().minimumCents ?? 0 }
          : pricing === "per_thousand" ? { pricing, priceCents: Number.isFinite(toCents(price)) ? toCents(price) : 0, minimumCents: minimum.trim() ? toCents(minimum) : 0, brackets: [] }
          : { pricing, priceCents: 0, minimumCents: 0, brackets: brackets.filter((b) => b.price.trim()).map((b, i, l) => ({ upToSqFt: i === l.length - 1 && !b.upTo.trim() ? null : Number(b.upTo.replace(/,/g, "")), priceCents: toCents(b.price) })) };
        const m = own ? matrixOf(own) : null;
        const online = { ...regular, onlinePricing: onlineMode, onlinePercent: Number(onlinePct) || 0, onlineMatrix: m && m.minimumCents != null && m.tiers.length ? (m as OnlineMatrix) : null };
        const choose = (mode: OnlinePricing) => {
          setOnlineMode(mode);
          // Its own matrix starts as a copy of the regular one.
          if (mode === "own" && !own) setOwn(pricing === "tiered" ? { minimum, tiers: tiers.map((t) => ({ ...t })), bandSize, pricePoint, roundTo, maxAuto } : { minimum: minimum || "", tiers: [{ from: "3000", rate: "" }, { from: "6000", rate: "" }], bandSize: "", pricePoint: "0.5", roundTo: "50", maxAuto: "" });
        };
        return (
          <fieldset className="contacts" data-online-pricing>
            <legend>Customer-measured price <span className="muted">(the website&apos;s instant estimate, for a lawn the customer shaded themselves, until the office verifies it)</span></legend>
            <div className="row" style={{ gap: 16, flexWrap: "wrap" }}>
              <label className="check"><input type="radio" name="online" checked={onlineMode === "same"} onChange={() => choose("same")} /> Same as regular</label>
              <label className="check"><input type="radio" name="online" checked={onlineMode === "percent"} onChange={() => choose("percent")} /> Regular, plus or minus a percent</label>
              <label className="check"><input type="radio" name="online" checked={onlineMode === "own"} onChange={() => choose("own")} /> Its own rate matrix</label>
            </div>
            {onlineMode === "percent" && (
              <label style={{ maxWidth: 260 }}>Percent <span className="muted">(+8 for 8% more, -5 for 5% less)</span>
                <input data-online-percent inputMode="decimal" value={onlinePct} onChange={(e) => setOnlinePct(e.target.value)} placeholder="e.g. 8" />
              </label>
            )}
            {onlineMode === "own" && own && <MatrixEditor value={own} onChange={setOwn} />}
            <p className="muted" style={{ margin: 0, fontSize: 13 }}>
              {onlineMode === "percent" ? "Follows the regular price by itself whenever you change it." : onlineMode === "own" ? "Kept separate from the regular price: change both when your prices change." : "The instant estimate quotes the regular price."}
              {" "}Once a customer accepts, the price is theirs: neither price changes it.
            </p>
            <div className="tablewrap"><table data-online-compare style={{ maxWidth: 520 }}>
              <thead><tr><th>Lawn</th><th>Regular</th><th>Customer-measured</th></tr></thead>
              <tbody>{[5000, 10000, 15000, 20000].map((sq) => {
                const a = priceFor(regular, sq), b = onlinePriceFor(online, sq);
                return <tr key={sq}><td>{sq.toLocaleString("en-US")} sq ft</td><td>{a == null ? "—" : formatMoney(a)}</td><td>{b == null ? "—" : formatMoney(b)}</td></tr>;
              })}</tbody>
            </table></div>
          </fieldset>
        );
      })()}
      {(!product || chemical) && <label style={{ maxWidth: 560 }}>{product ? "Treated area size from" : "Priced from"} <span className="muted">(the property field its size comes from, for the price, the time and the product amounts. Any number field on properties can be used; add more in Resources → Custom fields. A line can still be switched to another field, or to a typed size, for one customer.)</span>
        <select value={lawnArea} onChange={(e) => setLawnArea(e.target.value)}>
          {sizes.choices.map((c) => <option key={c.key} value={c.key}>{c.name}</option>)}
          {!sizes.choices.some((c) => c.key === lawnArea) && <option value={lawnArea}>A field that&apos;s been deleted</option>}
        </select>
      </label>}
      {(!product || chemical) && <label style={{ maxWidth: 560 }}>Chemical treated area <span className="muted">(what its lines treat to start with; each work order, estimate or package line can change it. Chemical records are made one per treated area)</span>
        <select value={treatedArea} onChange={(e) => setTreatedArea(asTreatedArea(e.target.value))}>
          {TREATED_AREAS.map((a) => <option key={a} value={a}>{TREATED_AREA_LABELS[a]}</option>)}
        </select>
      </label>}
      <label className="check"><input type="checkbox" checked={chemical} onChange={(e) => tickChemical(e.target.checked)} /> Chemical application <span className="muted">({product ? "applying this product" : "this service"} keeps chemical application records; see {chemAccess ? <Link href="/chemical-tracking">Chemical Tracking</Link> : "Chemical Tracking"})</span></label>
      {chemical && chemAccess ? (
        <fieldset className="contacts">
          <legend>Products applied <span className="muted">(the chemicals {product ? "it is" : "this service puts down"}, from Chemical Tracking; sets its material cost and what the tech sees prefilled)</span></legend>
          {chem ? <ServiceChemicalsEditor value={chem} onChange={changeChem} source={source} /> : <span className="muted">{chemList.error ?? "Loading…"}</span>}
        </fieldset>
      ) : <MaterialSummary service={from} note={chemical && !chemAccess ? "Its products are set in Chemical Tracking by the people allowed in there." : undefined} />}
      {!product && <fieldset className="contacts">
        <legend>Time estimate <span className="muted">(for the waiting list until a property has its own history)</span></legend>
        <div className="formgrid">
          <label>Setup minutes<input inputMode="numeric" value={setupMin} onChange={(e) => setSetupMin(e.target.value.replace(/\D/g, "").slice(0, 3))} placeholder="e.g. 5" /></label>
          <label>Minutes per 1,000 sq ft<input inputMode="decimal" value={per1000} onChange={(e) => setPer1000(e.target.value)} placeholder="e.g. 3" /></label>
        </div>
        <div className="formgrid">
          <label>Target $ per man-hour<input inputMode="decimal" value={target} onChange={(e) => setTarget(e.target.value)} placeholder="optional, e.g. 180" /></label>
        </div>
        {(setupMin || per1000) && <p className="muted" style={{ margin: 0 }}>A 10,000 sq ft lawn ≈ {Math.round((Number(setupMin) || 0) + (Number(per1000) || 0) * 10)} min.</p>}
      </fieldset>}
      <label>Notes for your team <span className="muted">(optional; shown under the name on this list, never to customers)</span><input value={description} onChange={(e) => setDescription(e.target.value)} /></label>
      <label className="check"><input type="checkbox" checked={taxable} onChange={(e) => setTaxable(e.target.checked)} /> This is taxable <span className="muted">(gets the sales tax rate on work orders and invoices once sales tax is on)</span></label>
      {service && <label className="check"><input type="checkbox" checked={!active} onChange={(e) => setActive(!e.target.checked)} /> Inactive (kept on past invoices, not offered for new ones)</label>}
      <ErrorBox error={error} />
      <div className="row">
        <button className="btn primary" disabled={busy}>{busy ? "Saving…" : "Save"}</button><button type="button" className="btn" onClick={onDone}>Cancel</button>
        {service && service.inUse === false && (
          <button type="button" className="btn danger" disabled={busy} style={{ marginLeft: "auto" }} title={`Only a ${noun.toLowerCase()} nothing uses can be deleted`}
            onClick={() => confirm(`Delete ${service.name}? Nothing uses it yet, so nothing else changes. ${TO_BIN}`) && run(async () => { await api(`/service-types/${service.id}`, { method: "DELETE" }); onDone(); })}>Delete</button>
        )}
        {service?.inUse && <span className="muted" style={{ marginLeft: "auto", fontSize: 13 }}>In use, so it can&apos;t be deleted. Mark it inactive instead.</span>}
      </div>
    </form>
  );
}

/** The most rows the chart draws; a finer rate card is shown at a coarser step and says so. */
const CHART_ROWS_MAX = 240;
/** About an acre: where the chart stops when the service has no "price by hand above". */
const CHART_TOP = 44000;
type ChartRow = { label: string; sqFt: number; from?: number; to?: number };

/** Every size the rate card prices, in order: one row per step (or per 500 sq ft at exact size, per 1,000 for a single rate). */
function chartRows(s: PricedService): { rows: ChartRow[]; step: number; coarser: boolean; top: number } {
  const n = (v: number) => v.toLocaleString("en-US");
  if (s.pricing === "per_thousand") {
    const rows: ChartRow[] = [];
    for (let size = 1000; size <= CHART_TOP; size += 1000) rows.push({ label: n(size), sqFt: size });
    return { rows, step: 1000, coarser: false, top: CHART_TOP };
  }
  const tiers = s.tiers ?? [];
  if (!tiers.length) return { rows: [], step: 0, coarser: false, top: 0 };
  const covers = tiers[0].fromSqFt;
  const top = s.maxAutoSqFt ?? Math.max(tiers[tiers.length - 1].fromSqFt + 10000, CHART_TOP);
  const own = s.bandSizeSqFt ?? null;
  let step = own ?? 500;
  const coarser = (top - covers) / step > CHART_ROWS_MAX;
  if (coarser) step *= Math.ceil((top - covers) / step / CHART_ROWS_MAX);
  const rows: ChartRow[] = [{ label: `Up to ${n(covers)}`, sqFt: covers }];
  for (let from = covers; from < top; from += step) {
    const to = Math.min(from + step, top);
    // In steps, every lawn in the row pays the same; at exact size the row is the lawn of that size.
    rows.push(own && !coarser ? { label: `${n(from + 1)} to ${n(to)}`, sqFt: to, from: from + 1, to } : { label: n(to), sqFt: to });
  }
  return { rows, step, coarser, top };
}

/**
 * The rate chart: what the service charges at every size it prices, with how each price is worked
 * out. It folds away to save room (and remembers that); the heading still says what it covers.
 */
function RateChart({ service, setupMinutes, minutesPer1000, targetCents, materialPer1000Cents }: { service: PricedService; setupMinutes: number | null; minutesPer1000: number | null; targetCents: number | null; materialPer1000Cents: number | null }) {
  const [open, setOpen] = useState<boolean>(() => readLocal("price-chart-open", true));
  const { rows, step: shownStep, coarser, top } = chartRows(service);
  if (!rows.length || (service.pricing === "per_thousand" && !service.priceCents)) return null;
  const timed = setupMinutes != null || minutesPer1000 != null;
  const tiered = service.pricing === "tiered";
  const step = tiered ? service.bandSizeSqFt ?? null : null;
  // A step's middle can fall on a half foot (3,750.5): shown as 3,750.
  const n = (v: number) => Math.floor(v + 1e-9).toLocaleString("en-US");
  const first = priceFor(service, rows[0].sqFt), last = priceFor(service, rows[rows.length - 1].sqFt);
  const covers = tiered ? service.tiers![0].fromSqFt : 0;
  // One lawn worked through, so the chart's numbers can be checked by hand.
  const sampleSize = tiered ? covers + (service.tiers![1] ? service.tiers![1].fromSqFt - covers : 2000) + 2000 : 0;
  const sample = tiered ? tieredBreakdown(service, sampleSize) : null;
  const where = service.bandPricePoint === 0 ? "its smallest size" : service.bandPricePoint === 1 ? "its largest size" : "its middle";
  const minimumUpTo = !tiered && service.minimumCents && service.priceCents ? Math.floor((service.minimumCents * 1000) / service.priceCents) : 0;
  return (
    <details className="rate-chart" open={open} onToggle={(e) => { const o = (e.currentTarget as HTMLDetailsElement).open; if (o !== open) { setOpen(o); writeLocal("price-chart-open", o); } }}>
      <summary>
        <strong>Rate chart</strong>
        <span className="muted"> {rows.length} sizes up to {n(top)} sq ft{first != null && last != null ? `, ${formatMoney(first)} to ${formatMoney(last)}` : ""} · {open ? "click to fold away" : "click to show"}</span>
      </summary>
      <div className="muted" style={{ fontSize: 13, margin: "6px 0 8px" }}>
        {tiered ? (
          <>
            <p style={{ margin: "0 0 4px" }}>
              <strong>How a price is worked out:</strong> lawns up to {n(covers)} sq ft pay the minimum. A bigger lawn pays the minimum, plus each tier&apos;s rate for only the square feet that fall inside that tier (a tier runs from its own size up to the next tier&apos;s).
              {sample && sample.parts.length > 0 && <> For example, a lawn of {n(sampleSize)} sq ft{Math.floor(sample.pricedAtSqFt) !== sampleSize ? ` (priced as ${n(sample.pricedAtSqFt)} sq ft, see below)` : ""}: {formatMoney(sample.minimumCents)} minimum{sample.parts.map((p, i) => <span key={i}> + {n(p.sqFt)} sq ft at {formatMoney(p.ratePer1000Cents)} per 1,000 ({formatMoney(Math.round(p.cents))})</span>)} = {formatMoney(Math.round(sample.exactCents))}{sample.priceCents !== Math.round(sample.exactCents) ? `, rounded to ${formatMoney(sample.priceCents)}` : ""}.</>}
            </p>
            {step ? (
              <p style={{ margin: 0 }}>
                <strong>Steps of {n(step)} sq ft, each priced at {where}:</strong> every lawn in a step pays the same. {service.bandPricePoint === 1 ? "" : <>So a lawn at the top of a step pays a little less than its exact size would: the <strong>Priced as</strong> column shows the size each price was worked out at. </>}
                To price every lawn at its exact size, leave <strong>Price in steps of</strong> empty.
              </p>
            ) : <p style={{ margin: 0 }}>Each lawn is priced at its exact size; the chart shows every {n(shownStep)} sq ft.</p>}
            {coarser && <p style={{ margin: "4px 0 0" }}>The chart shows every {n(shownStep)} sq ft to stay readable; sizes in between are priced the same way.</p>}
            {service.maxAutoSqFt != null && <p style={{ margin: "4px 0 0" }}>Lawns over {n(service.maxAutoSqFt)} sq ft are priced by hand.</p>}
          </>
        ) : (
          <p style={{ margin: 0 }}>
            <strong>How a price is worked out:</strong> the lawn&apos;s size times {formatMoney(service.priceCents)} per 1,000 sq ft{service.minimumCents ? <>, never less than the {formatMoney(service.minimumCents)} minimum (lawns up to {n(minimumUpTo)} sq ft pay the minimum)</> : ""}. For example, 8,000 sq ft: 8 × {formatMoney(service.priceCents)} = {formatMoney(Math.max(service.priceCents * 8, service.minimumCents))}. The chart shows every 1,000 sq ft; sizes in between are priced the same way.
          </p>
        )}
      </div>
      <div className="tablewrap rate-chart-table">
        <table>
          <thead><tr><th>Lawn (sq ft)</th>{step ? <th>Priced as</th> : null}<th>Price</th><th title="The price divided by the lawn's size. With a minimum it is higher than the rate, because the minimum is spread across the lawn.">Average per 1,000</th>{materialPer1000Cents != null && <th>Material</th>}{materialPer1000Cents != null && <th>After material</th>}{timed && <th>Minutes</th>}{timed && <th>Per man-hour</th>}</tr></thead>
          <tbody>{rows.map((row) => {
            const sqFt = row.sqFt;
            const price = priceFor(service, sqFt);
            const min = timed ? sizeMinutes({ setupMinutes, minutesPer1000 }, sqFt) : null;
            const perHour = price != null && min ? Math.round((price * 60) / min) : null;
            const low = perHour != null && targetCents != null && perHour < targetCents;
            const b = step && price != null ? tieredBreakdown(service, sqFt) : null;
            return (
              <tr key={row.label}>
                <td>{row.label}</td>
                {step ? <td className="muted">{b ? n(b.pricedAtSqFt) : ""}</td> : null}
                <td>{price == null ? <span className="muted">priced by hand</span> : formatMoney(price)}</td>
                <td>{price == null ? "" : formatMoney(Math.round((price * 1000) / sqFt))}</td>
                {materialPer1000Cents != null && <td>{formatMoney(Math.round((materialPer1000Cents * sqFt) / 1000))}</td>}
                {materialPer1000Cents != null && <td>{price == null ? "" : `${formatMoney(price - Math.round((materialPer1000Cents * sqFt) / 1000))} (${Math.round(((price - (materialPer1000Cents * sqFt) / 1000) / price) * 100)}%)`}</td>}
                {timed && <td>{min ?? ""}</td>}
                {timed && <td>{perHour == null ? "" : low ? <span className="badge warn">{formatMoney(perHour)} below target</span> : formatMoney(perHour)}</td>}
              </tr>
            );
          })}</tbody>
        </table>
      </div>
    </details>
  );
}

/** The service's products and material cost, kept in Chemical Tracking (restricted); shown here read-only. */
function MaterialSummary({ service, note }: { service: ServiceType | null; note?: string }) {
  const { me } = useAuth();
  const lines = (service?.products ?? []).filter((l) => l.applies);
  const link = me?.access?.chemicalTracking ? <> Change them in <Link href="/chemical-tracking/services">Chemical Tracking → Services</Link>.</> : " Set in Chemical Tracking.";
  return (
    <fieldset className="contacts">
      <legend>Products applied <span className="muted">(budgets material cost)</span></legend>
      {lines.length ? (
        <>
          {lines.map((l) => <div key={l.id}>{l.productName} <span className="muted">{l.rateName}: {formatRateAmount(l.amountPer1000, l.unit)} / 1,000 sq ft</span></div>)}
          {service?.materialPer1000Cents != null && <div><strong>Material today: {formatMoney(Math.round(service.materialPer1000Cents))} per 1,000 sq ft</strong>{service.materialMissingCost ? <span className="muted"> ({service.materialMissingCost} without a cost yet)</span> : null}</div>}
        </>
      ) : <span className="muted">No products on this service.</span>}
      <p className="muted" style={{ margin: 0 }}>{note ?? link}</p>
    </fieldset>
  );
}

/* ───────────── The customer-measured rate matrix ───────────── */

type MatrixDraft = { minimum: string; tiers: { from: string; rate: string }[]; bandSize: string; pricePoint: string; roundTo: string; maxAuto: string };
const num = (v: string) => Number(v.replace(/[,\s]/g, ""));
function matrixDraft(m: OnlineMatrix): MatrixDraft {
  return {
    minimum: dollars(m.minimumCents), tiers: m.tiers.map((t) => ({ from: String(t.fromSqFt), rate: dollars(t.ratePer1000Cents) })),
    bandSize: m.bandSizeSqFt != null ? String(m.bandSizeSqFt) : "", pricePoint: String(m.bandPricePoint ?? 0.5), roundTo: String(m.roundToCents ?? 50), maxAuto: m.maxAutoSqFt != null ? String(m.maxAutoSqFt) : "",
  };
}
/** What the API takes, from what's typed so far (a minimum of null until one is typed). */
function matrixOf(d: MatrixDraft) {
  return {
    minimumCents: d.minimum.trim() ? toCents(d.minimum) : null as unknown as number,
    tiers: d.tiers.filter((t) => t.from.trim() && t.rate.trim()).map((t) => ({ fromSqFt: num(t.from), ratePer1000Cents: toCents(t.rate) })),
    bandSizeSqFt: d.bandSize.trim() ? num(d.bandSize) : null,
    bandPricePoint: Number(d.pricePoint) as 0 | 0.5 | 1,
    roundToCents: Number(d.roundTo),
    maxAutoSqFt: d.maxAuto.trim() ? num(d.maxAuto) : null,
  };
}

/** The customer-measured price's own rate matrix: minimum, tiers, steps, rounding (like the regular one). */
function MatrixEditor({ value: d, onChange }: { value: MatrixDraft; onChange: (d: MatrixDraft) => void }) {
  const set = (patch: Partial<MatrixDraft>) => onChange({ ...d, ...patch });
  return (
    <div className="stack" data-online-matrix>
      <label style={{ maxWidth: 220 }}>Minimum charge ($)<input inputMode="decimal" value={d.minimum} onChange={(e) => set({ minimum: e.target.value })} /></label>
      {d.tiers.map((t, i) => (
        <div key={i} className="row">
          <label style={{ width: 210 }}>{i === 0 ? "Minimum covers up to (sq ft)" : "Next tier from (sq ft)"}<input inputMode="numeric" value={t.from} onChange={(e) => set({ tiers: d.tiers.map((x, j) => (j === i ? { ...x, from: e.target.value } : x)) })} /></label>
          <label style={{ width: 170 }}>{i === 0 ? "Then per 1,000 sq ft ($)" : "Per 1,000 sq ft ($)"}<input inputMode="decimal" value={t.rate} onChange={(e) => set({ tiers: d.tiers.map((x, j) => (j === i ? { ...x, rate: e.target.value } : x)) })} /></label>
          {d.tiers.length > 1 && <button type="button" className="btn" style={{ alignSelf: "flex-end" }} onClick={() => set({ tiers: d.tiers.filter((_, j) => j !== i) })}>Remove</button>}
        </div>
      ))}
      <div><button type="button" className="btn" onClick={() => set({ tiers: [...d.tiers, { from: "", rate: "" }] })}>Add a tier</button></div>
      <div className="formgrid">
        <label>Price in steps of (sq ft)<input inputMode="numeric" value={d.bandSize} onChange={(e) => set({ bandSize: e.target.value })} placeholder="empty = each lawn's exact size" /></label>
        {d.bandSize.trim() && <label>Price each step at
          <select value={d.pricePoint} onChange={(e) => set({ pricePoint: e.target.value })}><option value="0">Its smallest size</option><option value="0.5">Its middle (fairest)</option><option value="1">Its largest size</option></select>
        </label>}
        <label>Round prices to
          <select value={d.roundTo} onChange={(e) => set({ roundTo: e.target.value })}><option value="1">the cent</option><option value="25">$0.25</option><option value="50">$0.50</option><option value="100">$1.00</option></select>
        </label>
        <label>Price by hand above (sq ft)<input inputMode="numeric" value={d.maxAuto} onChange={(e) => set({ maxAuto: e.target.value })} placeholder="optional" /></label>
      </div>
    </div>
  );
}

/** Every size-priced service's customer-measured price at once: the same as regular, or regular plus or minus a percent. */
function OnlineBulk({ onSaved, onDone }: { onSaved: () => void; onDone: () => void }) {
  const act = useAction();
  const [mode, setMode] = useState<"same" | "percent">("percent");
  const [pct, setPct] = useState("");
  const [includeOwn, setIncludeOwn] = useState(false);
  const [done, setDone] = useState<string | null>(null);
  return (
    <div className="notice stack" data-online-bulk style={{ margin: "8px 0" }}>
      <strong>Customer-measured prices for every size-priced service</strong>
      <p className="muted" style={{ margin: 0 }}>The website&apos;s instant estimate quotes these for a lawn the customer shaded themselves, until the office verifies it. Prices customers already accepted don&apos;t change.</p>
      <div className="row" style={{ gap: 16, flexWrap: "wrap", alignItems: "center" }}>
        <label className="check"><input type="radio" name="bulk-online" checked={mode === "same"} onChange={() => setMode("same")} /> Same as regular</label>
        <label className="check"><input type="radio" name="bulk-online" checked={mode === "percent"} onChange={() => setMode("percent")} /> Regular, plus or minus</label>
        {mode === "percent" && <input data-online-bulk-percent inputMode="decimal" style={{ width: 90 }} value={pct} onChange={(e) => setPct(e.target.value)} placeholder="e.g. 8" aria-label="Percent" />}
        {mode === "percent" && <span className="muted">%</span>}
      </div>
      <label className="check"><input type="checkbox" checked={includeOwn} onChange={(e) => setIncludeOwn(e.target.checked)} /> Also services with their own customer-measured rate matrix</label>
      <div className="row">
        <button type="button" className="btn primary" disabled={act.busy || (mode === "percent" && !pct.trim())}
          onClick={() => act.run(async () => {
            const r = await api<{ changed: number; keptOwn: number }>("/service-types/online-pricing", { method: "PUT", body: { mode, percent: mode === "percent" ? Number(pct) : 0, includeOwn } });
            setDone(`Saved for ${r.changed} service${r.changed === 1 ? "" : "s"}.${r.keptOwn ? ` ${r.keptOwn} with their own rate matrix kept it.` : ""}`);
            onSaved();
          })}>Apply to all</button>
        <button type="button" className="btn" onClick={onDone}>Close</button>
      </div>
      {done && <p className="site-saved" role="status" data-online-bulk-done style={{ margin: 0 }}>{done}</p>}
      <ErrorBox error={act.error} />
    </div>
  );
}
