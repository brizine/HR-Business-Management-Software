"use client";
import { useEffect, useMemo, useRef, useState } from "react";
import {
  INCOME_ACCOUNTS, INVOICE_STATUS_LABELS, formatMoney, formatPhone, formatPhoneTyping, invoiceTotals, lineAmount, lineTaxRate, priceFor, taxRateFor, type EstimateDepositSettings, type InvoiceStatus, lineTextFor, rewordForArea, withAreaNote, visitNumber,
} from "@crewdesk/shared";
import Link from "next/link";
import { api, fmtDate, today } from "@/lib/api";
import { useApi } from "@/lib/hooks";
import { ErrorBox } from "@/components/ui";
import { BoxTools, useBoxTab } from "@/components/box-tools";
import { CustomerPicker } from "@/components/customers";
import { LineAreaPicker, areaDraft, areaValue, draftSqFt, serviceArea, useSizes, usesLawnArea, wholeLawn, type AreaDraft } from "@/components/line-area";
import { currentProperties } from "@/lib/properties";
import { useAgreementAsk, type TextAgreement } from "@/components/text-agreement";

export interface ServiceType { id: string; name: string; kind?: string; unit?: string | null; description: string | null; invoiceDescription?: string | null; pricing: string; priceCents: number; minimumCents: number; brackets: { upToSqFt: number | null; priceCents: number }[]; incomeAccountCode: string; active: boolean; taxable?: boolean; setupMinutes?: number | null; minutesPer1000?: number | null; tiers?: { fromSqFt: number; ratePer1000Cents: number }[]; bandSizeSqFt?: number | null; bandPricePoint?: number; roundToCents?: number; maxAutoSqFt?: number | null; targetCentsPerHour?: number | null; chemical?: boolean; applicationSite?: string | null; treatedArea?: string | null; onlinePricing?: string | null; onlinePercent?: number | null; onlineMatrix?: { minimumCents: number; tiers: { fromSqFt: number; ratePer1000Cents: number }[]; bandSizeSqFt: number | null; bandPricePoint: 0 | 0.5 | 1; roundToCents: number; maxAutoSqFt: number | null } | null;
  /** In the full list (?all=1): used anywhere (work orders, estimates, invoices, packages…), so it can't be deleted. */
  inUse?: boolean;
  /** The property size its lines are priced from: "whole" (Total ft), "front", "back", "other" or "cf:<field id>". */
  defaultLawnArea?: string | null;
  /** Products it applies, and their cost per 1,000 sq ft today (null: no products). */
  products?: ServiceProductLink[]; materialPer1000Cents?: number | null; materialMissingCost?: number }
export interface ServiceProductLink { id: string; productId: string; productRateId: string; startDate: string | null; endDate: string | null; productName: string; rateName: string; amountPer1000: number; unit: string; costPer1000Cents: number | null; applies: boolean }

/** Unpaid, Overdue, Partly paid, Paid, Draft or Void, colored. */
export function InvoiceStatus({ status, overdue }: { status: string; overdue?: boolean }) {
  if (overdue) return <span className="badge bad">Overdue</span>;
  const tone = status === "paid" ? "ok" : status === "void" ? "bad" : status === "draft" ? "" : "warn";
  return <span className={`badge ${tone}`}>{INVOICE_STATUS_LABELS[status as InvoiceStatus] ?? status}</span>;
}

/** Dollars typed by a person → cents ("45", "45.5", "$1,250.00"). */
export const toCents = (s: string) => {
  const n = Number(String(s).replace(/[$,\s]/g, ""));
  return Number.isFinite(n) ? Math.round(n * 100) : NaN;
};
export const dollars = (c: number) => (c / 100).toFixed(2);

/** `area`: the part of the lawn the line was priced from. */
/** `date`: the Service Date (when the work was done); a new line starts on the invoice's date. */
type Line = { serviceTypeId: string | null; description: string; quantity: string; price: string; incomeAccountCode: string; tax: string; area: AreaDraft; date: string };
const blankLine = (date = ""): Line => ({ serviceTypeId: null, description: "", quantity: "1", price: "", incomeAccountCode: "4000", tax: "", area: wholeLawn(), date });
const taxText = (r: number | null | undefined) => (r ? String(Number(r.toFixed(3))) : "");

/** The company's billing settings (sales tax on or off, its name and default rate). */
export function useBillingSettings() {
  return useApi<{ taxEnabled: boolean; taxName: string; defaultTaxRate: number; estimateDeposit?: EstimateDepositSettings; bundleDiscount?: { minServices: number; percent: number } | null }>("/invoices/settings");
}

export interface InvoiceFormValue {
  customer: { id: string; name: string } | null; propertyId: string; issueDate: string; dueDate: string; poNumber: string; notes: string;
  discountKind: "none" | "amount" | "percent"; discount: string; lines: Line[];
  /** Late fees already on the invoice: shown, but only "Waive" on the invoice page takes one off. */
  lateFees?: { description: string; cents: number }[];
}

export function invoiceFormValue(inv?: any, customer?: { id: string; name: string } | null): InvoiceFormValue {
  if (!inv) return { customer: customer ?? null, propertyId: "", issueDate: today(), dueDate: "", poNumber: "", notes: "", discountKind: "none", discount: "", lines: [blankLine(today())] };
  return {
    customer: { id: inv.customer.id, name: inv.customer.name }, propertyId: inv.propertyId ?? "", issueDate: inv.issueDate, dueDate: inv.dueDate,
    poNumber: inv.poNumber ?? "", notes: inv.notes ?? "", discountKind: inv.discountKind,
    discount: inv.discountKind === "amount" ? dollars(inv.discountValue) : inv.discountKind === "percent" ? String(inv.discountValue) : "",
    lateFees: inv.lines.filter((l: any) => l.isLateFee).map((l: any) => ({ description: l.description, cents: l.amountCents })),
    lines: inv.lines.filter((l: any) => !l.isLateFee).map((l: any) => ({ serviceTypeId: l.serviceTypeId, description: l.description, quantity: String(l.quantity), price: dollars(l.unitPriceCents), incomeAccountCode: l.incomeAccountCode, tax: taxText(l.taxRate), area: areaDraft(l), date: l.serviceDate ?? "" })),
  };
}

/** The value as the API wants it, or an error message. */
export function invoiceBody(v: InvoiceFormValue): { body?: Record<string, unknown>; error?: string } {
  if (!v.customer) return { error: "Choose the customer" };
  const lines = [];
  for (const [i, l] of v.lines.entries()) {
    if (!l.description.trim() && !l.price) continue;
    const quantity = Number(l.quantity), unitPriceCents = toCents(l.price);
    if (!l.description.trim()) return { error: `Line ${i + 1} needs a description` };
    if (!(quantity > 0)) return { error: `Line ${i + 1}: enter a quantity` };
    if (!Number.isFinite(unitPriceCents)) return { error: `Line ${i + 1}: enter a price` };
    const taxRate = l.tax.trim() ? Number(l.tax) : 0;
    if (!(taxRate >= 0 && taxRate <= 30)) return { error: `Line ${i + 1}: the tax rate must be 0 to 30%` };
    if (l.date && !/^\d{4}-\d{2}-\d{2}$/.test(l.date)) return { error: `Line ${i + 1}: check the service date` };
    lines.push({ serviceTypeId: l.serviceTypeId, description: l.description.trim(), quantity: Math.round(quantity * 100) / 100, unitPriceCents, incomeAccountCode: l.incomeAccountCode, taxRate, serviceDate: l.date || null, ...areaValue(l.area) });
  }
  if (!lines.length) return { error: "Add at least one line" };
  const discountValue = v.discountKind === "amount" ? toCents(v.discount || "0") : v.discountKind === "percent" ? Number(v.discount || 0) : 0;
  if (!Number.isFinite(discountValue)) return { error: "Check the discount" };
  return {
    body: {
      customerId: v.customer.id, propertyId: v.propertyId || null, issueDate: v.issueDate || undefined, dueDate: v.dueDate || undefined,
      poNumber: v.poNumber || undefined, notes: v.notes || undefined, discountKind: v.discountKind, discountValue, lines,
    },
  };
}

/** Customer, service address, dates, PO number, lines from the price list (priced from the lawn size), discount and notes. */
export function InvoiceFields({ value, onChange, lockCustomer, fresh }: { value: InvoiceFormValue; onChange: (v: InvoiceFormValue) => void; lockCustomer?: boolean; fresh?: boolean }) {
  const set = (patch: Partial<InvoiceFormValue>) => onChange({ ...value, ...patch });
  const services = useApi<ServiceType[]>("/service-types");
  const customer = useApi<any>(value.customer ? `/customers/${value.customer.id}` : null);
  const properties: any[] = currentProperties(customer.data?.properties);
  const property = properties.find((p) => p.id === value.propertyId);
  // A customer with one property gets it picked automatically; a new invoice starts with their discount.
  const discounted = useRef<string | null>(null);
  useEffect(() => {
    if (!customer.data) return;
    const patch: Partial<InvoiceFormValue> = {};
    if (!value.propertyId && properties.length === 1) patch.propertyId = properties[0].id;
    if (fresh && discounted.current !== customer.data.id && value.discountKind === "none" && customer.data.discountPercent > 0) {
      patch.discountKind = "percent"; patch.discount = String(customer.data.discountPercent);
    }
    discounted.current = customer.data.id;
    if (Object.keys(patch).length) set(patch);
  }, [customer.data]); // eslint-disable-line react-hooks/exhaustive-deps
  const setLine = (i: number, patch: Partial<Line>) => set({ lines: value.lines.map((l, j) => (j === i ? { ...l, ...patch } : l)) });
  // Sales tax: the rate for this customer and property (property, then customer, then the default; exempt: none).
  const billing = useBillingSettings();
  const settings = billing.data ?? { taxEnabled: false, taxName: "Sales tax", defaultTaxRate: 0 };
  const rate = taxRateFor({ settings, customer: customer.data, property });
  const showTax = settings.taxEnabled || value.lines.some((l) => Number(l.tax) > 0);
  // A different customer or property: taxable lines take its rate.
  const lastRate = useRef<number | null>(null);
  useEffect(() => {
    if (!billing.data || !customer.data) return;
    if (lastRate.current !== null && lastRate.current !== rate) {
      set({ lines: value.lines.map((l) => (services.data?.find((x) => x.id === l.serviceTypeId)?.taxable ? { ...l, tax: taxText(rate) } : l)) });
    }
    lastRate.current = rate;
  }, [rate, billing.data, customer.data]); // eslint-disable-line react-hooks/exhaustive-deps
  // The property sizes a line can be priced from (the company's number fields on properties).
  const sizes = useSizes();
  const pickService = (i: number, id: string) => {
    if (!id) return setLine(i, { serviceTypeId: null });
    const s = services.data?.find((x) => x.id === id);
    if (!s) return;
    // The size the service is priced from, to start with.
    const area = serviceArea(s);
    const price = priceFor(s, draftSqFt(area, property));
    setLine(i, { serviceTypeId: s.id, area, description: value.lines[i].description || withAreaNote(lineTextFor(s, "invoice"), areaValue(area), sizes.names), price: price != null ? dollars(price) : value.lines[i].price, incomeAccountCode: s.incomeAccountCode, tax: taxText(lineTaxRate(s.taxable, rate)) });
  };
  /** A line for another part of the lawn: priced from that size, and its wording says so (unless somebody reworded it). */
  const setArea = (i: number, area: AreaDraft) => {
    const l = value.lines[i];
    const s = services.data?.find((x) => x.id === l.serviceTypeId);
    const price = s ? priceFor(s, draftSqFt(area, property)) : null;
    setLine(i, { area, description: s ? rewordForArea(l.description, [lineTextFor(s, "invoice"), s.name], areaValue(l.area), areaValue(area), sizes.names) : l.description, ...(s && s.pricing !== "flat" && price != null ? { price: dollars(price) } : {}) });
  };
  const parsed = value.lines.map((l) => ({ quantity: Number(l.quantity) || 0, unitPriceCents: toCents(l.price) || 0, taxRate: Number(l.tax) || 0 }));
  const lateFees = value.lateFees ?? [];
  const totals = invoiceTotals([...parsed, ...lateFees.map((f) => ({ quantity: 1, unitPriceCents: f.cents, isLateFee: true }))], value.discountKind, value.discountKind === "amount" ? toCents(value.discount || "0") || 0 : Number(value.discount) || 0);
  const needsPo = !!customer.data?.poRequired;

  return (
    <div className="stack">
      <div className="formgrid">
        {value.customer ? (
          <label>Customer
            <div className="row" style={{ minHeight: 36 }}><strong>{value.customer.name}</strong>{!lockCustomer && <button type="button" className="btn" onClick={() => set({ customer: null, propertyId: "" })}>Change</button>}</div>
          </label>
        ) : <CustomerPicker onPick={(c) => set({ customer: c, propertyId: "" })} label="Customer (bill-to)" />}
        {value.customer && (
          <label>Service address
            <select value={value.propertyId} onChange={(e) => set({ propertyId: e.target.value })}>
              <option value="">None (not for one property)</option>
              {properties.map((p) => <option key={p.id} value={p.id}>{p.street}{p.name ? ` (${p.name})` : ""}{p.lawnSqFt ? ` · ${Math.round(p.lawnSqFt).toLocaleString()} sq ft` : ""}</option>)}
            </select>
          </label>
        )}
        <label>Invoice date<input type="date" value={value.issueDate} onChange={(e) => set({ issueDate: e.target.value })} /></label>
        <label>Due date<input type="date" value={value.dueDate} onChange={(e) => set({ dueDate: e.target.value })} /><span className="muted" style={{ fontSize: 12 }}>Blank: your usual terms</span></label>
        <label>PO number{needsPo ? " (required)" : ""}<input value={value.poNumber} onChange={(e) => set({ poNumber: e.target.value })} required={needsPo} /></label>
      </div>

      <div className="tablewrap">
        <table className="invoice-lines">
          <thead><tr><th style={{ width: 150 }}>Service Date</th><th style={{ width: "24%" }}>Service</th><th>Description</th><th style={{ width: 80 }}>Qty</th><th style={{ width: 110 }}>Price</th>{showTax && <th style={{ width: 90 }}>Tax %</th>}<th style={{ width: 110, textAlign: "right" }}>Amount</th><th style={{ width: 40 }} /></tr></thead>
          <tbody>{value.lines.map((l, i) => {
            const s = services.data?.find((x) => x.id === l.serviceTypeId);
            const unpriced = s && priceFor(s, draftSqFt(l.area, property)) == null;
            return (
              <tr key={i}>
                <td><input type="date" aria-label={`Line ${i + 1} service date`} value={l.date} onChange={(e) => setLine(i, { date: e.target.value })} /></td>
                <td>
                  <select aria-label={`Line ${i + 1} service`} value={l.serviceTypeId ?? ""} onChange={(e) => pickService(i, e.target.value)}>
                    <option value="">Custom line</option>
                    <ServiceOptions list={services.data ?? []} />
                  </select>
                  {usesLawnArea(s) && <LineAreaPicker label={`Line ${i + 1} lawn area`} value={l.area} onChange={(a) => setArea(i, a)} property={property} sizes={sizes} />}
                  {s && unpriced && <div className="muted" style={{ fontSize: 12 }}>Add the lawn size to price it</div>}
                  {!s && (
                    <select aria-label={`Line ${i + 1} income account`} value={l.incomeAccountCode} onChange={(e) => setLine(i, { incomeAccountCode: e.target.value })} style={{ marginTop: 4 }}>
                      {INCOME_ACCOUNTS.map((a) => <option key={a.code} value={a.code}>{a.code} {a.name}</option>)}
                    </select>
                  )}
                </td>
                <td><input aria-label={`Line ${i + 1} description`} value={l.description} onChange={(e) => setLine(i, { description: e.target.value })} /></td>
                <td><input aria-label={`Line ${i + 1} quantity`} inputMode="decimal" value={l.quantity} onChange={(e) => setLine(i, { quantity: e.target.value })} /></td>
                <td><input aria-label={`Line ${i + 1} price`} inputMode="decimal" placeholder="0.00" value={l.price} onChange={(e) => setLine(i, { price: e.target.value })} /></td>
                {showTax && <td><input aria-label={`Line ${i + 1} tax rate`} inputMode="decimal" placeholder="0" value={l.tax} onChange={(e) => setLine(i, { tax: e.target.value })} /></td>}
                <td style={{ textAlign: "right" }}>{formatMoney(lineAmount(parsed[i]))}</td>
                <td>{value.lines.length > 1 && <button type="button" className="btn" aria-label={`Remove line ${i + 1}`} onClick={() => set({ lines: value.lines.filter((_, j) => j !== i) })}>✕</button>}</td>
              </tr>
            );
          })}
          {lateFees.map((f, i) => (
            <tr key={`fee-${i}`} className="muted">
              <td /><td>Late fee</td><td colSpan={showTax ? 4 : 3}>{f.description} <span style={{ fontSize: 12 }}>(not discounted; waive it on the invoice page)</span></td>
              <td style={{ textAlign: "right" }}>{formatMoney(f.cents)}</td><td />
            </tr>
          ))}</tbody>
        </table>
      </div>
      <div><button type="button" className="btn" onClick={() => set({ lines: [...value.lines, blankLine(value.lines[value.lines.length - 1]?.date || value.issueDate)] })}>Add a line</button></div>

      <div className="invoice-foot">
        <label>Notes on the invoice<textarea rows={3} value={value.notes} onChange={(e) => set({ notes: e.target.value })} placeholder="Thank you! Round 2 is coming in April." /></label>
        <div className="invoice-totals">
          <div className="row" style={{ justifyContent: "flex-end" }}>
            <label style={{ width: 130 }}>Discount
              <select value={value.discountKind} onChange={(e) => set({ discountKind: e.target.value as InvoiceFormValue["discountKind"] })}>
                <option value="none">None</option><option value="amount">Amount ($)</option><option value="percent">Percent (%)</option>
              </select>
            </label>
            {value.discountKind !== "none" && <label style={{ width: 100 }}>{value.discountKind === "amount" ? "$" : "%"}<input inputMode="decimal" value={value.discount} onChange={(e) => set({ discount: e.target.value })} /></label>}
          </div>
          <dl className="facts totals">
            <dt>Subtotal</dt><dd>{formatMoney(totals.subtotalCents)}</dd>
            {totals.discountCents > 0 && <><dt>Discount</dt><dd>-{formatMoney(totals.discountCents)}</dd></>}
            {(showTax || totals.taxCents > 0) && <><dt>{settings.taxName || "Sales tax"}</dt><dd>{formatMoney(totals.taxCents)}</dd></>}
            <dt><strong>Total</strong></dt><dd><strong>{formatMoney(totals.totalCents)}</strong></dd>
          </dl>
        </div>
      </div>
    </div>
  );
}

/** Who else a Send box can text: the customer's contacts with a cell phone, and whether a number needs an agreement. */
export type TextPicks = { held: boolean; /** The customer's own Agreed to texts. */ agreed?: boolean; contacts: { name: string; relation: string | null; phone: string; agreed: boolean; optedOut: boolean }[] };
const ten = (v: string | null | undefined) => (v ?? "").replace(/\D/g, "").slice(-10);
/**
 * A number typed in place of the customer's: whether it's someone else's, the contact it belongs to, and whether
 * (with texts held to people who agreed) the office has to say that they asked for this copy.
 */
/**
 * Who a Send box's text goes to, for the question asked when their Agreed to texts is off: the customer (their own
 * number), one of their contacts, or a typed number nobody on file has (nothing to switch on; when the company holds
 * these texts, "They asked for this copy" covers it instead, so nothing is asked).
 */
export function textWho(customer: string, picks: TextPicks, other: ReturnType<typeof otherNumber>, phone: string): { who: TextAgreement; canRecord: boolean } {
  if (!other.isOther) return { who: { agreed: picks.agreed !== false, name: customer }, canRecord: true };
  if (other.contact) return { who: { agreed: other.contact.agreed, name: other.contact.name, contact: true }, canRecord: true };
  return { who: picks.held ? null : { agreed: false, name: formatPhone(phone) }, canRecord: false };
}
export function otherNumber(phone: string, mobile: string | null | undefined, picks: TextPicks) {
  const n = ten(phone);
  const isOther = n.length === 10 && n !== ten(mobile);
  const contact = isOther ? picks.contacts.find((k) => ten(k.phone) === n) ?? null : null;
  return { isOther, contact, needsAsk: isOther && picks.held && !contact?.agreed };
}
/** "Text a different number instead": their contacts a tap away, and "They asked for this copy" for anyone else. */
export function TextToOther({ phone, setPhone, placeholder, picks, other, asked, setAsked, customer, label = "Text a different number instead (optional)" }: {
  phone: string; setPhone: (v: string) => void; placeholder: string; picks: TextPicks; other: ReturnType<typeof otherNumber>;
  asked: boolean; setAsked: (v: boolean) => void; customer: string; label?: string;
}) {
  return (
    <div className="stack" style={{ gap: 6 }}>
      <div className="formgrid">
        <label>{label}<input type="tel" value={phone} onChange={(e) => { setPhone(formatPhoneTyping(e.target.value)); setAsked(false); }} placeholder={placeholder} /></label>
      </div>
      {picks.contacts.length > 0 && (
        <div className="row text-picks" style={{ gap: 6, flexWrap: "wrap", fontSize: 13 }}>
          <span className="muted">Their contacts:</span>
          {picks.contacts.map((k) => (
            <button key={`${k.name}-${k.phone}`} type="button" className="btn sm" disabled={k.optedOut} onClick={() => { setPhone(formatPhone(k.phone)); setAsked(false); }}
              title={k.optedOut ? `${k.name} replied STOP` : k.agreed ? `${k.name} agreed to texts` : picks.held ? `${k.name} hasn't agreed to texts: tick "They asked for this copy" if they did` : undefined}>
              {k.name}{k.relation ? ` (${k.relation.toLowerCase()})` : ""} {formatPhone(k.phone)}{k.optedOut ? " · replied STOP" : k.agreed ? " · agreed" : ""}
            </button>
          ))}
        </div>
      )}
      {other.needsAsk && (
        <label className="check">
          <input type="checkbox" checked={asked} onChange={(e) => setAsked(e.target.checked)} /> They asked for this copy at {formatPhone(phone)}
          <span className="muted"> (kept on {customer}&apos;s record, with the date and your name: their asking is their agreement for this one text)</span>
        </label>
      )}
    </div>
  );
}

/**
 * Choose how to send: a text with the pay link (ticked whenever the customer can get one), email (to the customer, or
 * another address) and/or paper (print queue). Email is ticked when a text can't go, when they asked for both, or when
 * contacts get copies; paper when they asked for it or nothing else can go. When its bill was already left on the door
 * (printed with the route sheets, for the same amount), "Left on the door" is ticked instead of paper.
 */
export function SendPanel({ invoice, onDone, onClose }: { invoice: any; onDone: (msg?: string) => void; onClose: () => void }) {
  const cust = invoice.customer;
  // Where it's emailed: the property's bill to email, else the customer's, else their email.
  const billEmail: string | null = cust.billEmail ?? cust.email ?? null;
  const pref: string[] = cust.delivery ?? [];
  // Their own STOP stops texts to their number; a different one (a relative who asked) can still be texted.
  const canText = !!invoice.texting;
  const textable = canText && !!cust.mobile && !cust.textOptOut;
  const picks: TextPicks = cust.textPicks ?? { held: false, contacts: [] };
  const [text, setText] = useState(textable);
  const [email, setEmail] = useState(!!billEmail && (!textable || (pref.includes("email") && pref.includes("text")) || !!cust.copies?.length));
  // The bills printed for its work orders to hang on the door, and whether they come to this invoice's total.
  const door: { matches: boolean; workOrders: { number: string; printedAt: string; cents: number }[] } | null = invoice.doorBills ?? null;
  const [left, setLeft] = useState(!!door?.matches);
  const [paper, setPaper] = useState(!door?.matches && (pref.includes("paper") || (!textable && !billEmail)));
  const [phone, setPhone] = useState("");
  const [asked, setAsked] = useState(false);
  const other = otherNumber(phone, cust.mobile, picks);
  const [to, setTo] = useState("");
  const [message, setMessage] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const agreement = useAgreementAsk();
  const resend = !!invoice.number;
  const why = !invoice.texting ? "texting isn't connected (Settings → Integrations)" : cust.textOptOut ? "they replied STOP: text a different number, or send it by email or paper" : null;
  return (
    <form className="card stack" onSubmit={async (e) => {
      e.preventDefault();
      const via = [text && "text", email && "email", paper && "paper", left && "door"].filter(Boolean) as string[];
      if (!via.length) return setError(door ? "Choose text, email, paper or left on the door" : "Choose text, email or paper");
      if (text && other.needsAsk && !asked) return setError(`Tick "They asked for this copy" if they did. ${formatPhone(phone)} has no agreement to texts on file.`);
      setBusy(true); setError(null);
      try {
        // Agreed to texts switched off for whoever it's texted to: asked first, and their yes is recorded before it goes.
        if (text) {
          const t = textWho(cust.name, picks, other, phone);
          const c = await agreement.ask(t.who, { held: picks.held, canRecord: t.canRecord });
          if (!c) return;
          if (c === "agreed") await api(`/texting/customers/${cust.id}/agree`, { body: { phone: other.isOther ? phone : null } });
        }
        const r = await api<{ textError?: string | null }>(`/invoices/${invoice.id}/send`, { body: { via, textTo: text ? phone || undefined : undefined, textAsked: text && other.needsAsk ? asked : undefined, emailTo: email ? to || undefined : undefined, message: message || undefined } });
        const went = [text && !r.textError && "texted", email && "emailed", paper && "added to the print queue", left && "marked as left on the door"].filter(Boolean);
        onDone(r.textError ? `${went.length ? `Sent (${went.join(" and ")}), but the` : "Sent, but the"} text didn't go: ${r.textError}` : `Sent: ${went.join(" and ")}.`);
      } catch (err) { setError((err as Error).message); } finally { setBusy(false); }
    }}>
      {agreement.dialog}
      <h2 style={{ fontSize: 16, margin: 0 }}>{resend ? "Send Again" : "Send Invoice"}</h2>
      {!resend && <p className="muted" style={{ margin: 0 }}>Sending gives the invoice its number.</p>}
      <label className="check"><input type="checkbox" checked={text} disabled={!canText} onChange={(e) => setText(e.target.checked)} /> Text the pay link to {cust.mobile ? formatPhone(cust.mobile) : <em>no mobile number on file</em>}{why && <span className="muted"> (not now: {why})</span>}</label>
      {text && <TextToOther phone={phone} setPhone={setPhone} placeholder={cust.mobile ? "Another mobile number" : "Mobile number"} picks={picks} other={other} asked={asked} setAsked={setAsked} customer={cust.name} />}
      <label className="check"><input type="checkbox" checked={email} onChange={(e) => setEmail(e.target.checked)} /> Email the PDF to {billEmail ?? <em>no email on file</em>}{cust.copies?.length ? `, copying ${cust.copies.map((c: any) => c.email).join(", ")}` : ""}</label>
      {email && (
        <div className="formgrid">
          <label>Send to a different address instead (optional)<input type="email" value={to} onChange={(e) => setTo(e.target.value)} placeholder="Another email address" /></label>
          <label>Message (optional)<textarea rows={2} value={message} onChange={(e) => setMessage(e.target.value)} /></label>
        </div>
      )}
      <label className="check"><input type="checkbox" checked={paper} onChange={(e) => setPaper(e.target.checked)} /> Paper: add it to the print queue to mail</label>
      {door && (
        <label className="check">
          <input type="checkbox" checked={left} onChange={(e) => setLeft(e.target.checked)} /> Left on the door: its bill was printed with the route sheets
          {" "}({door.workOrders.map((w) => `${w.number} on ${fmtDate(w.printedAt)}`).join(", ")}), so it isn&apos;t mailed
          {!door.matches && <span className="warn-text"> (that bill came to {formatMoney(door.workOrders.reduce((s, w) => s + w.cents, 0))}, not this invoice&apos;s {formatMoney(invoice.totalCents)}: mail this one)</span>}
        </label>
      )}
      <ErrorBox error={error} />
      <div className="row"><button className="btn primary" disabled={busy}>{resend ? "Send again" : "Send"}</button><button type="button" className="btn" onClick={onClose}>Cancel</button></div>
    </form>
  );
}


/** A price-list item as a picker shows it: a product with its unit ("Mulch (per bag)"). */
export const itemLabel = (x: Pick<ServiceType, "name" | "kind" | "unit">) => (x.kind === "product" && x.unit ? `${x.name} (per ${x.unit})` : x.name);

/** A line's service picker: the price list's services, then its products, each in their own group. */
export function ServiceOptions({ list }: { list: Pick<ServiceType, "id" | "name" | "kind" | "unit">[] }) {
  const services = list.filter((x) => x.kind !== "product"), products = list.filter((x) => x.kind === "product");
  if (!products.length) return <>{services.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}</>;
  return (
    <>
      <optgroup label="Services">{services.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}</optgroup>
      <optgroup label="Products">{products.map((x) => <option key={x.id} value={x.id}>{itemLabel(x)}</option>)}</optgroup>
    </>
  );
}

export function useServices(all = false) {
  const r = useApi<ServiceType[]>(`/service-types${all ? "?all=1" : ""}`);
  return useMemo(() => ({ ...r, list: r.data ?? [] }), [r]);
}

const INV_TABS = ["all", "open", "paid", "draft", "uninvoiced"] as const;
type InvTab = (typeof INV_TABS)[number];
type InvoiceSummary = { outstandingCents: number; pastDueCents: number; draftCount: number; paidThisYearCents: number; creditCents: number; prepaidCents: number; counts?: { all: number; open: number; paid: number; draft: number } };
/** A work order waiting to be invoiced, as the work order list gives it. */
type Waiting = { id: string; number: number; title: string; date: string | null; totalCents: number | null; billableCents?: number | null; property?: { address: string } | null };

/**
 * Customer page: what they owe, and their invoices, in tabs: All, Open (owed), Paid, Drafts, and Not invoiced yet (work
 * orders done but on no invoice: its total is the account box's Uninvoiced, and Make draft invoices bills them). Each
 * invoice lists the work orders it billed. The tab last used is remembered for each person.
 */
export function CustomerBilling({ customerId, hideSummary }: { customerId: string; hideSummary?: boolean }) {
  const summary = useApi<InvoiceSummary>(`/invoices/customer-summary/${customerId}`);
  const [tab, setTab] = useBoxTab<InvTab>("customer-invoices", "all", INV_TABS);
  const [limit, setLimit] = useState(50);
  const list = useApi<{ rows: any[]; total: number }>(tab === "uninvoiced" ? null : `/invoices?status=${tab}&customerId=${customerId}&limit=${limit}&workOrders=1`);
  const waiting = useApi<{ items: Waiting[]; more: boolean }>(`/visits?customerId=${customerId}&invoiceable=true&order=recent&limit=200`);
  const [made, setMade] = useState<React.ReactNode>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const s = summary.data;
  const counts = s?.counts;
  const todo = waiting.data?.items ?? [];
  const todoCents = todo.reduce((t, v) => t + (v.billableCents ?? v.totalCents ?? 0), 0);
  const rows = tab === "uninvoiced" ? [] : list.data?.rows ?? [];
  const tabs: [InvTab, string, number | undefined][] = [
    ["all", "All", counts?.all], ["open", "Open", counts?.open], ["paid", "Paid", counts?.paid], ["draft", "Drafts", counts?.draft], ["uninvoiced", "Not invoiced yet", waiting.data ? todo.length : undefined],
  ];
  const makeDrafts = async () => {
    setBusy(true); setError(null);
    try {
      const r = await api<{ invoices: { id: string }[]; summary: string }>("/visits/invoice", { body: { ids: todo.map((v) => v.id) } });
      setMade(<>Made {r.summary}. <Link href={r.invoices.length === 1 ? `/invoices/${r.invoices[0].id}` : "/invoices?status=draft"}>Review and send {r.invoices.length === 1 ? "it" : "them"}</Link></>);
      waiting.reload(); summary.reload(); list.reload();
    } catch (e) { setError((e as Error).message); } finally { setBusy(false); }
  };
  return (
    <div className="card stack" data-lheight-default="medium">
      <div className="row box-head">
        <h2 style={{ fontSize: 16, margin: 0 }}>{hideSummary ? "Invoices" : "Billing"}</h2>
        {counts && <span className="box-count" data-box-count>{counts.all} {counts.all === 1 ? "invoice" : "invoices"}{counts.open ? ` · ${counts.open} open` : ""}</span>}
        <Link className="btn" href={`/invoices/new?customerId=${customerId}`}>New invoice</Link>
        <BoxTools name={hideSummary ? "Invoices" : "Billing"} />
      </div>
      {s && !hideSummary && (
        <div className="money-box">
          <div><div className="v" style={{ color: s.pastDueCents ? "var(--bad)" : undefined }}>{formatMoney(s.pastDueCents)}</div><div className="l">Past due</div></div>
          <div><div className="v">{formatMoney(s.outstandingCents)}</div><div className="l">Outstanding</div></div>
          <div><div className="v">{formatMoney(s.paidThisYearCents)}</div><div className="l">Paid this year</div></div>
          {s.prepaidCents > 0 || s.creditCents > 0
            ? <div><div className="v ok-text">{formatMoney(s.prepaidCents + s.creditCents)}</div><div className="l">{s.prepaidCents && s.creditCents ? "Prepaid + credit" : s.prepaidCents ? "Prepaid" : "Credit on account"}</div></div>
            : <div><div className="v">{s.draftCount}</div><div className="l">Draft invoices</div></div>}
        </div>
      )}
      <div className="cl-stats" role="tablist" aria-label="Invoices">
        {tabs.map(([k, l, n]) => (
          <button key={k} type="button" role="tab" aria-selected={tab === k} className={tab === k ? "on" : ""} onClick={() => { setTab(k); setLimit(50); setMade(null); }}>
            {l} <b>{n ?? "…"}</b>
          </button>
        ))}
      </div>
      {made && <p className="notice" role="status" style={{ margin: 0 }}>{made}</p>}
      <ErrorBox error={error} />
      {tab === "uninvoiced" ? (
        todo.length ? (
          <>
            <div className="row" style={{ justifyContent: "space-between" }}>
              <span className="muted">Done, but on no invoice yet: <strong>{formatMoney(todoCents)}</strong> (the account box&apos;s Uninvoiced).</span>
              <button type="button" className="btn primary" disabled={busy} title="Makes draft invoices for these (one per property), for you to look over and send" onClick={makeDrafts}>
                {busy ? "Making…" : `Make draft invoice${todo.length === 1 ? "" : "s"}`}
              </button>
            </div>
            <div className="tablewrap">
              <table>
                <thead><tr><th>Done</th><th>Work order</th><th style={{ textAlign: "right" }}>To invoice</th></tr></thead>
                <tbody>{todo.map((v) => (
                  <tr key={v.id} data-uninvoiced>
                    <td className="nowrap">{v.date ? fmtDate(v.date) : "—"}</td>
                    <td><Link href={`/visits/${v.id}`}>{visitNumber(v.number)}</Link> {v.title}{v.property && <div className="muted" style={{ fontSize: 12 }}>{v.property.address}</div>}</td>
                    <td style={{ textAlign: "right" }}>{formatMoney(v.billableCents ?? v.totalCents ?? 0)}</td>
                  </tr>
                ))}</tbody>
              </table>
            </div>
          </>
        ) : waiting.loading ? null : <p className="muted" style={{ margin: 0 }}>Every finished work order is on an invoice.</p>
      ) : rows.length ? (
        <div className="tablewrap">
          <table>
            <thead><tr><th>#</th><th>Date</th><th>Due</th><th style={{ textAlign: "right" }}>Total</th><th style={{ textAlign: "right" }}>Balance</th><th>Status</th></tr></thead>
            <tbody>{rows.map((r) => (
              <tr key={r.id}>
                <td>
                  <Link href={`/invoices/${r.id}`}><strong>{r.number ?? "Draft"}</strong></Link>
                  {r.workOrders?.length > 0 && (
                    <div className="inv-wos" data-invoice-wos>
                      {r.workOrders.map((w: { id: string; number: number; title: string; date: string | null }) => (
                        <Link key={w.id} href={`/visits/${w.id}`} title={`${visitNumber(w.number)} ${w.title}`}>{w.title}{w.date ? ` · ${fmtShort(w.date)}` : ""}</Link>
                      ))}
                    </div>
                  )}
                </td>
                <td>{fmtDate(r.issueDate)}</td><td>{fmtDate(r.dueDate)}</td>
                <td style={{ textAlign: "right" }}>{formatMoney(r.totalCents)}</td>
                <td style={{ textAlign: "right" }}>{r.status === "void" ? "—" : formatMoney(r.balanceCents)}</td>
                <td><InvoiceStatus status={r.status} overdue={r.overdue} /></td>
              </tr>
            ))}</tbody>
          </table>
          {(list.data?.total ?? 0) > rows.length && (
            <button type="button" className="linkbtn" onClick={() => setLimit(limit + 50)}>{list.loading ? "Loading…" : `Show more (${(list.data?.total ?? 0) - rows.length} more)`}</button>
          )}
        </div>
      ) : list.loading ? null : <p className="muted" style={{ margin: 0 }}>{tab === "all" ? "No invoices yet." : `No ${tab === "draft" ? "draft" : tab} invoices.`}</p>}
    </div>
  );
}

/** "Dec 2" (the year only when it isn't this year). */
const fmtShort = (d: string) => {
  const date = new Date(`${d}T12:00:00`);
  return date.toLocaleDateString("en-US", { month: "short", day: "numeric", ...(date.getFullYear() !== new Date().getFullYear() ? { year: "numeric" } : {}) });
};
