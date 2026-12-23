"use client";
import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import {
  asTreatedArea, hasLawnSize, type TreatedArea,
  ESTIMATE_STATUS_LABELS, INCOME_ACCOUNTS, formatPhoneTyping, bundleDiscountLabel, depositCents, describeDepositRule, estimateDiscountLabel, estimateLineAmount, estimateTotals, formatMoney, lineMaterialCents, lineTaxRate, priceFor, taxRateFor, type EstimateStatus as Status, lineTextFor, rewordForArea, withAreaNote, YARDS, YARD_LABELS, followsYard, yardOf, type Yard,
} from "@crewdesk/shared";
import { api, fmtDate, today } from "@/lib/api";
import { AlreadyHere, useAddAnyway, type PersonLookup } from "./already-here";
import { useMenus } from "@/components/menu-select";
import { useAction, useApi } from "@/lib/hooks";
import { Empty, ErrorBox } from "@/components/ui";
import { LayoutPicks } from "@/components/estimate-layout-editor";
import { CustomerPicker } from "@/components/customers";
import { ServiceOptions, dollars, toCents, useBillingSettings, type ServiceType } from "@/components/invoices";
import { LineAreaPicker, TreatedAreaPicker, areaDraft, areaValue, draftSqFt, serviceArea, useSizes, usesLawnArea, wholeLawn, type AreaDraft } from "@/components/line-area";
import { BoxTools } from "@/components/box-tools";
import { currentProperties } from "@/lib/properties";
import { DateTimeField, localDateTime } from "./time-field";

/** Draft, Pending, Accepted, Declined, Changes requested (and Expired), colored. */
export function EstimateStatus({ status, expired }: { status: string; expired?: boolean }) {
  if (expired) return <span className="badge bad">Expired</span>;
  const tone = status === "accepted" ? "ok" : status === "declined" ? "bad" : status === "draft" ? "" : "warn";
  return <span className={`badge ${tone}`}>{ESTIMATE_STATUS_LABELS[status as Status] ?? status}</span>;
}

type Line = {
  id?: string; serviceTypeId: string | null; propertyId: string; description: string; quantity: string; price: string; visits: string; tax: string;
  incomeAccountCode: string; cost: string; hours: string; optional: boolean; selected: boolean; recommended: boolean; more: boolean;
  /** "Our cost" from the service's products (kept up to date while open) rather than typed in. */
  costAuto: boolean;
  /** The part of the lawn the line is for (its price and cost come from that size). */
  area: AreaDraft;
  /** What it treats (its chemical record's area); the service's to start with. */
  treatedArea: TreatedArea;
  /** A package's round. A package is one choice: always included, or an optional add-on the customer ticks whole. */
  packageId?: string | null; packageRoundId?: string | null; packageName?: string | null;
  /** Put on by "Start from template" (that template's id): picking another template swaps these lines, never adds twice. */
  fromTemplate?: string | null;
};
const blankLine = (): Line => ({ serviceTypeId: null, propertyId: "", description: "", quantity: "1", price: "", visits: "1", tax: "", incomeAccountCode: "4000", cost: "", hours: "", optional: false, selected: true, recommended: false, more: false, costAuto: false, area: wholeLawn(), treatedArea: "lawn" });
const taxText = (r: number | null | undefined) => (r ? String(Number(r.toFixed(3))) : "");
const fromLine = (l: any): Line => ({
  id: l.id, serviceTypeId: l.serviceTypeId, propertyId: l.propertyId ?? "", description: l.description, quantity: String(l.quantity), price: dollars(l.unitPriceCents), visits: String(l.visits ?? 1),
  tax: taxText(l.taxRate), incomeAccountCode: l.incomeAccountCode ?? "4000", cost: l.costCents != null ? dollars(l.costCents) : "", hours: l.budgetedHours != null ? String(l.budgetedHours) : "",
  area: areaDraft(l), treatedArea: asTreatedArea(l.treatedArea), costAuto: !!l.costAuto, optional: l.optional, selected: l.selected, recommended: l.recommended, more: l.costCents != null || l.budgetedHours != null || l.optional || l.recommended || !!l.propertyId,
  packageId: l.packageId ?? null, packageRoundId: l.packageRoundId ?? null, packageName: l.packageName ?? null,
});

/**
 * A new lead, entered without leaving the estimate: their name, a phone number or an email, and the service address.
 * Adding them makes the lead and the property (with them as its bill-to) and carries on with the estimate.
 */
function NewLead({ onAdded, onCancel }: { onAdded: (c: { id: string; name: string; propertyId: string | null }) => void; onCancel: () => void }) {
  const sources = useMenus().leadSources;
  const [f, setF] = useState({ firstName: "", lastName: "", phone: "", email: "", street: "", city: "", state: "OK", zip: "", source: "" });
  const add = useAction();
  // Whoever may already be this person: the estimate can go to them instead of a second record.
  const dup = useAddAnyway();
  const look: PersonLookup = { phone: f.phone, email: f.email, first: f.firstName, last: f.lastName, street: f.street, zip: f.zip };
  const field = (k: keyof typeof f, label: string, more: React.InputHTMLAttributes<HTMLInputElement> = {}) => (
    <label>{label}<input value={f[k]} onChange={(e) => setF({ ...f, [k]: k === "phone" ? formatPhoneTyping(e.target.value) : e.target.value })} {...more} /></label>
  );
  const run = () => add.run(async () => {
    if (!f.firstName.trim() && !f.lastName.trim()) throw new Error("Enter their name");
    if (!f.phone.trim() && !f.email.trim()) throw new Error("Enter a phone number or an email, so the estimate can be sent");
    if (!f.street.trim()) throw new Error("Enter the service address");
    if (!(await dup.ok({ people: look }, "this lead"))) return;
    const c = await api<{ id: string; name: string; propertyId: string | null }>("/customers", {
      body: {
        status: "lead", firstName: f.firstName, lastName: f.lastName, phone: f.phone, email: f.email, source: f.source || undefined,
        // A blank state is the usual one, as on the other property forms.
        property: { street: f.street, city: f.city, state: f.state.trim() || "OK", zip: f.zip },
      },
    });
    onAdded(c);
  });
  return (
    <div className="card stack" data-new-lead style={{ background: "var(--panel-2, transparent)" }}>
      <div><strong>New lead</strong> <span className="muted">· goes on the Customers list as a lead. They become a customer when they accept.</span></div>
      <AlreadyHere people={look} useLabel="Use them for this estimate" onUse={(m) => onAdded({ id: m.id, name: m.name, propertyId: null })} />
      <div className="formgrid">
        {field("firstName", "First name", { maxLength: 100, autoFocus: true })}
        {field("lastName", "Last name", { maxLength: 100 })}
        {field("phone", "Cell phone", { inputMode: "tel", maxLength: 30 })}
        {field("email", "Email", { type: "email", maxLength: 200 })}
        {field("street", "Service address *", { maxLength: 200, autoComplete: "off" })}
        {field("city", "City", { maxLength: 100 })}
        {field("state", "State", { maxLength: 2 })}
        {field("zip", "ZIP", { inputMode: "numeric", maxLength: 10 })}
        <label>How they heard about us
          <select value={f.source} onChange={(e) => setF({ ...f, source: e.target.value })}>
            <option value="">Not asked</option>
            {sources.map((x) => <option key={x} value={x}>{x}</option>)}
          </select>
        </label>
      </div>
      <ErrorBox error={add.error} />
      <div className="row">
        <button type="button" className="btn primary" disabled={add.busy} onClick={run}>Add the lead and carry on</button>
        <button type="button" className="btn" onClick={onCancel}>Pick an existing customer instead</button>
      </div>
      {dup.dialog}
    </div>
  );
}

/** New or changed estimate, laid out like Homeworks': details, lines (with visits, optional and recommended lines, cost and hours), totals with profit, terms and notes. */
/** The company's deposit rule in words, for the form's "Company default (…)". */
function companyDeposit(settings: any) {
  const d = settings?.estimateDeposit;
  if (!d || d.requireFor === "none") return "none";
  return `${describeDepositRule(d)}${d.requireFor === "new" ? ", new customers" : ""}`;
}
function companyRule(settings: any) {
  const d = settings?.estimateDeposit;
  return d && d.requireFor !== "none" && d.value > 0 ? { kind: d.kind, value: d.value, minTotalCents: d.minTotalCents } : null;
}

export function EstimateForm({ estimate, preset, onSaved, onCancel }: { estimate?: any; preset?: { customer?: { id: string; name: string }; propertyId?: string; internalNotes?: string; yard?: Yard; requestedAt?: string }; onSaved: (e: any) => void; onCancel: () => void }) {
  const [customer, setCustomer] = useState<{ id: string; name: string } | null>(estimate ? { id: estimate.customer.id, name: estimate.customer.name } : preset?.customer ?? null);
  const [propertyId, setPropertyId] = useState<string>(estimate?.propertyId ?? preset?.propertyId ?? "");
  const [title, setTitle] = useState(estimate?.title ?? "");
  const [newLead, setNewLead] = useState(false);
  const [issueDate, setIssueDate] = useState(estimate?.issueDate ?? today());
  const [validUntil, setValidUntil] = useState(estimate?.validUntil ?? "");
  const [poNumber, setPoNumber] = useState(estimate?.poNumber ?? "");
  // The estimate's own discount: a percent, or a dollar amount.
  const [discountKind, setDiscountKind] = useState<"percent" | "amount">(estimate?.discountAmountCents > 0 ? "amount" : "percent");
  const [discount, setDiscount] = useState(estimate?.discountAmountCents > 0 ? (estimate.discountAmountCents / 100).toFixed(2) : estimate?.discountPercent ? String(estimate.discountPercent) : "");
  // The bundle discount: on a new estimate when the company has a rule; an estimate keeps the rule it was made under.
  const [bundleOn, setBundleOn] = useState<boolean>(estimate ? !!estimate.bundle : true);
  // When they asked for it: a new estimate starts at when the request came in (from a website request or a text), else
  // now; change it if they asked earlier. Shown in this computer's time.
  const [requested, setRequested] = useState<string>(estimate ? localDateTime(estimate.requestedAt) : localDateTime(preset?.requestedAt ?? new Date()));
  const [lines, setLines] = useState<Line[]>(estimate?.lines?.length ? estimate.lines.map(fromLine) : [blankLine()]);
  // The yard it's for (entire lawn, front yard only, back yard only): new lines start on it (from a website request
  // that asked for the front yard, front yard only).
  const [yardPick, setYardPick] = useState<Yard>(preset?.yard ?? "whole");
  const [terms, setTerms] = useState(estimate?.terms ?? "");
  const [customerNotes, setCustomerNotes] = useState(estimate?.customerNotes ?? "");
  const [internalNotes, setInternalNotes] = useState(estimate?.internalNotes ?? preset?.internalNotes ?? "");
  const [depositMode, setDepositMode] = useState<string>(estimate?.depositMode ?? "default");
  const [looks, setLooks] = useState({ layoutId: estimate?.layoutId ?? "", textLayoutId: estimate?.textLayoutId ?? "" });
  const [depositKind, setDepositKind] = useState<"amount" | "percent">(estimate?.depositKind ?? "percent");
  const [depositValue, setDepositValue] = useState<string>(estimate?.depositValue != null ? (estimate.depositKind === "amount" ? (estimate.depositValue / 100).toFixed(2) : String(estimate.depositValue)) : "");
  const save = useAction();
  const services = useApi<ServiceType[]>("/service-types");
  const pkgs = useApi<{ id: string; name: string; active: boolean; rounds: any[] }[]>("/packages");
  const detail = useApi<any>(customer ? `/customers/${customer.id}` : null);
  const properties: any[] = currentProperties(detail.data?.properties);
  const property = properties.find((p) => p.id === propertyId);
  useEffect(() => {
    if (!detail.data) return;
    if (!propertyId && properties.length === 1) setPropertyId(properties[0].id);
    // A new estimate starts with the customer's own discount.
    if (!estimate && !discount && detail.data.discountPercent > 0) setDiscount(String(detail.data.discountPercent));
  }, [detail.data]); // eslint-disable-line react-hooks/exhaustive-deps
  const billing = useBillingSettings();
  const settings = billing.data ?? { taxEnabled: false, taxName: "Sales tax", defaultTaxRate: 0 };
  const rate = taxRateFor({ settings, customer: detail.data, property });
  const showTax = settings.taxEnabled || lines.some((l) => Number(l.tax) > 0);
  const lastRate = useRef<number | null>(null);
  useEffect(() => {
    if (!billing.data || !detail.data) return;
    if (lastRate.current !== null && lastRate.current !== rate) setLines((ls) => ls.map((l) => (services.data?.find((x) => x.id === l.serviceTypeId)?.taxable ? { ...l, tax: taxText(rate) } : l)));
    lastRate.current = rate;
  }, [rate, billing.data, detail.data]); // eslint-disable-line react-hooks/exhaustive-deps
  const setLine = (i: number, patch: Partial<Line>) => setLines((ls) => ls.map((l, j) => (j === i ? { ...l, ...patch } : l)));
  /** A package is one choice: its rounds share optional, starts ticked and recommended. */
  const setPackage = (packageId: string, patch: Partial<Line>) => setLines((ls) => ls.map((l) => (l.packageRoundId && l.packageId === packageId ? { ...l, ...patch } : l)));
  // The property sizes a line can be priced from (the company's number fields on properties).
  const sizes = useSizes();
  const propFor = (l: Line) => properties.find((p) => p.id === (l.propertyId || propertyId)) ?? null;
  /** The square feet a line is for: its part of the lawn at its address. */
  const lawnFor = (l: Line, area: AreaDraft = l.area) => draftSqFt(area, propFor(l));
  /**
   * Why a line has no price: a service priced by lawn size with nothing in Rate, because there's no size to price it
   * from (no address picked, a lawn not measured, no size for its part of the lawn) or its price list has none for
   * that size. Null when it has a price (0 typed counts), or isn't priced by size (a custom line or a flat price).
   * Such a line can't be saved: it would go to the customer at $0.00.
   */
  const unpricedWhy = (l: Line): string | null => {
    if (l.price.trim()) return null;
    const s = services.data?.find((x) => x.id === l.serviceTypeId);
    if (!s || s.pricing === "flat") return null;
    const p = propFor(l);
    if (l.area.lawnArea === "custom") return "Type this line's size in sq ft, or type a price.";
    if (!p) return "Pick the service address to price it from the lawn, or type a price.";
    if (!hasLawnSize(p)) return "This property has no lawn size yet: measure it, or type a price.";
    const sq = lawnFor(l);
    if (sq == null || sq <= 0) return `This property has no ${sizes.names[l.area.lawnArea] ?? "size"} to price it from: add it on the property, or type a price.`;
    return `The price list has no price for ${Math.round(sq).toLocaleString("en-US")} sq ft: type a price.`;
  };
  /** The part of the lawn a new line for this service starts on: the estimate's yard for a whole-lawn service, else the service's own. */
  const areaFor = (s: ServiceType | null | undefined): AreaDraft => (followsYard(s) && yardPick !== "whole" ? areaDraft({ lawnArea: yardPick }) : serviceArea(s));
  // The yard the lines are on now (each line can still be changed on its own: then it's "mixed").
  const lawnLines = lines.filter((l) => followsYard(services.data?.find((x) => x.id === l.serviceTypeId)));
  const yardNow = lawnLines.length ? yardOf(lawnLines.map((l) => l.area.lawnArea)) : yardPick;
  const pickService = (i: number, id: string) => {
    if (!id) return setLine(i, { serviceTypeId: null });
    const s = services.data?.find((x) => x.id === id);
    if (!s) return;
    // The service's own part of the lawn (whole, front or back), or the estimate's yard, to start with.
    const area = areaFor(s);
    const price = priceFor(s, lawnFor(lines[i], area));
    // Our cost (each): the service's products for this lawn, at today's prices.
    const material = lineMaterialCents(s, lawnFor(lines[i], area));
    setLine(i, {
      serviceTypeId: s.id, area, treatedArea: asTreatedArea(s.treatedArea), description: lines[i].description || withAreaNote(lineTextFor(s, "estimate"), areaValue(area), sizes.names), price: price != null ? dollars(price) : lines[i].price, incomeAccountCode: s.incomeAccountCode, tax: taxText(lineTaxRate(s.taxable, rate)),
      cost: material != null ? dollars(material) : lines[i].cost, costAuto: material != null || (lines[i].costAuto && !lines[i].cost.trim()),
    });
  };
  /** A line on another part of the lawn: priced and costed from that size, and its wording says so (unless somebody reworded it). */
  const areaPatch = (l: Line, s: ServiceType, area: AreaDraft): Partial<Line> => {
    const price = priceFor(s, lawnFor(l, area));
    const material = lineMaterialCents(s, lawnFor(l, area));
    // A package round's line is worded with the round's own name: that's one of its automatic wordings too.
    const roundName = l.packageRoundId ? (pkgs.data ?? []).flatMap((p) => p.rounds).find((r: any) => r.id === l.packageRoundId)?.description : null;
    return {
      area, description: rewordForArea(l.description, [lineTextFor(s, "estimate"), s.name, roundName], areaValue(l.area), areaValue(area), sizes.names),
      ...(s.pricing !== "flat" ? { price: price != null ? dollars(price) : "" } : {}),
      ...(l.costAuto || !l.cost.trim() ? { cost: material != null ? dollars(material) : "", costAuto: material != null } : {}),
    };
  };
  const setArea = (i: number, area: AreaDraft) => {
    const l = lines[i];
    const s = services.data?.find((x) => x.id === l.serviceTypeId);
    if (!s) return setLine(i, { area });
    setLine(i, areaPatch(l, s, area));
  };
  /**
   * The estimate's yard: every line for a whole-lawn service goes on it, re-priced for that size (a service that's
   * for the back yard already, like flea & tick, keeps its own). A price somebody typed is replaced by the price list's.
   */
  const chooseYard = (y: Yard) => {
    setYardPick(y);
    setLines((ls) => ls.map((l) => {
      const s = services.data?.find((x) => x.id === l.serviceTypeId);
      if (!s || !followsYard(s)) return l;
      const area = y === "whole" ? serviceArea(s) : areaDraft({ lawnArea: y });
      return area.lawnArea === l.area.lawnArea ? l : { ...l, ...areaPatch(l, s, area) };
    }));
  };
  /** A package's rounds as lines (always included unless it's an optional add-on), each priced from the part of the lawn its service covers. */
  const packageLinesFor = (id: string, flags: { optional: boolean; selected: boolean; recommended: boolean } = { optional: false, selected: true, recommended: false }): Line[] => {
    const p = pkgs.data?.find((x) => x.id === id);
    if (!p) return [];
    // A line for each of the package's rounds, named for the round.
    const added = p.rounds.map((l: any) => {
      const s = services.data?.find((x) => x.id === l.serviceTypeId);
      // Each line is priced from the part of the lawn its service covers (or the estimate's yard), and says so.
      const area = areaFor(s);
      const price = l.unitPriceCents ?? (s ? priceFor(s, draftSqFt(area, property)) : null);
      const material = s ? lineMaterialCents(s, draftSqFt(area, property)) : null;
      return {
        ...blankLine(), area, treatedArea: asTreatedArea(s?.treatedArea), serviceTypeId: l.serviceTypeId ?? null, description: withAreaNote(l.description ?? s?.name ?? "", areaValue(area), sizes.names), quantity: String(l.quantity ?? 1), price: price != null ? dollars(price) : "", incomeAccountCode: s?.incomeAccountCode ?? "4000", tax: taxText(lineTaxRate(s?.taxable, rate)), hours: l.budgetedHours != null ? String(l.budgetedHours) : "", cost: material != null ? dollars(material) : "", costAuto: material != null,
        // Part of the package: accepted, it starts the package on the property.
        packageId: p.id, packageRoundId: l.id, packageName: p.name, ...flags, more: false,
      };
    });
    return added;
  };
  // A package goes on once (for this address): picking it again would start it twice once accepted.
  const [pkgNote, setPkgNote] = useState<string | null>(null);
  const addPackage = (id: string) => {
    const p = pkgs.data?.find((x) => x.id === id);
    if (lines.some((l) => l.packageId === id && !l.propertyId)) { setPkgNote(`${p?.name ?? "That package"} is already on this estimate.`); return; }
    setPkgNote(null);
    const added = packageLinesFor(id);
    setLines((ls) => [...ls.filter((l) => l.description.trim() || l.price), ...added]);
  };
  // Estimate templates (Resources → Templates → Estimate Templates): a package and add-ons, priced from this property's lawn.
  const templates = useApi<any[]>(estimate ? null : "/estimate-templates?active=1");
  const [templateNote, setTemplateNote] = useState<string | null>(null);
  // The template picked (the menu keeps showing it), and the words it filled in, so another pick can swap them.
  const [templateId, setTemplateId] = useState("");
  const [templateFilled, setTemplateFilled] = useState<{ title?: string; customerNotes?: string; terms?: string }>({});
  /**
   * Start from template: its lines go on, marked as its own. Picking the same one again does nothing; picking another
   * (after a yes) takes the first one's lines off and puts the new one's on, and "No template" takes them off. Lines
   * somebody added themselves always stay.
   */
  const applyTemplate = (id: string) => {
    if (id === templateId) return;
    const prev = templates.data?.find((x) => x.id === templateId) ?? null;
    const t = id ? templates.data?.find((x) => x.id === id) ?? null : null;
    if (id && !t) return;
    if (prev && !confirm(t
      ? `Switch to ${t.name}? The lines ${prev.name} put on come off and ${t.name}'s go on instead. Lines you added yourself stay.`
      : `Take off the lines ${prev.name} put on? Lines you added yourself stay.`)) return;
    const others = (ls: Line[]) => ls.filter((l) => !l.fromTemplate && (l.description.trim() || l.price));
    // Words the first template filled in that nobody has changed since go with it.
    const was = templateFilled;
    const swap = (cur: string, filled: string | undefined, next: string | null | undefined, set: (v: string) => void): string | undefined => {
      if (cur && cur !== filled) return undefined;
      set(next ?? "");
      return next || undefined;
    };
    if (prev) {
      if (prev.depositMode !== "default" && (!t || t.depositMode === "default")) setDepositMode("default");
      if ((prev.layoutId || prev.textLayoutId) && !(t?.layoutId || t?.textLayoutId)) setLooks({ layoutId: "", textLayoutId: "" });
    }
    if (!t) {
      setLines((ls) => { const k = others(ls); return k.length ? k : [blankLine()]; });
      swap(title, was.title, null, setTitle); swap(customerNotes, was.customerNotes, null, setCustomerNotes); swap(terms, was.terms, null, setTerms);
      setTemplateFilled({}); setTemplateId(""); setTemplateNote(null);
      return;
    }
    // An optional add-on this property can't be priced for, though its lawn has a size, is for a part of the lawn it
    // doesn't have (flea & tick on the back yard of a lot with no back yard): it's left off rather than shown at $0.00.
    const measured = hasLawnSize(property);
    const noSize: string[] = [];
    const extra: Line[] = t.lines.flatMap((tl: any): Line[] => {
      // An add-on package: its rounds, ticked whole.
      if (tl.packageId) {
        const rounds = packageLinesFor(tl.packageId, { optional: !!tl.optional, selected: !!tl.optional && !!tl.selected, recommended: !!tl.recommended });
        if (tl.optional && measured && rounds.some((l) => !l.price)) { noSize.push(rounds[0]?.packageName ?? tl.description ?? "An add-on"); return []; }
        return rounds;
      }
      const s = services.data?.find((x) => x.id === tl.serviceTypeId);
      const area = s ? areaFor(s) : wholeLawn();
      const price = tl.unitPriceCents ?? (s ? priceFor(s, draftSqFt(area, property)) : null);
      if (tl.optional && measured && price == null) { noSize.push(tl.description); return []; }
      const material = s ? lineMaterialCents(s, draftSqFt(area, property)) : null;
      return [{
        ...blankLine(), area, treatedArea: asTreatedArea(s?.treatedArea), serviceTypeId: tl.serviceTypeId ?? null, description: tl.description, quantity: String(tl.quantity ?? 1), visits: String(tl.visits ?? 1),
        price: price != null ? dollars(price) : "", incomeAccountCode: s?.incomeAccountCode ?? "4000", tax: taxText(lineTaxRate(s?.taxable, rate)),
        cost: material != null ? dollars(material) : "", costAuto: material != null, optional: !!tl.optional, selected: !!tl.selected, recommended: !!tl.recommended, more: !!(tl.optional || tl.recommended),
      }];
    });
    const added = [...(t.packageId ? packageLinesFor(t.packageId) : []), ...extra].map((l) => ({ ...l, fromTemplate: t.id }));
    setLines((ls) => [...others(ls), ...added]);
    setTemplateId(t.id);
    if (t.layoutId || t.textLayoutId) setLooks({ layoutId: t.layoutId ?? "", textLayoutId: t.textLayoutId ?? "" });
    setTemplateFilled({
      title: swap(title, was.title, t.title, setTitle),
      customerNotes: swap(customerNotes, was.customerNotes, t.customerNotes, setCustomerNotes),
      terms: swap(terms, was.terms, t.terms, setTerms),
    });
    if (t.validDays) { const d = new Date(`${issueDate}T12:00:00Z`); d.setUTCDate(d.getUTCDate() + t.validDays); setValidUntil(d.toISOString().slice(0, 10)); }
    if (t.depositMode !== "default") { setDepositMode(t.depositMode); if (t.depositMode === "custom") { setDepositKind(t.depositKind ?? "percent"); setDepositValue(t.depositValue != null ? (t.depositKind === "amount" ? (t.depositValue / 100).toFixed(2) : String(t.depositValue)) : ""); } }
    // What came in with no price (services priced by size, with nothing to price them from), so the note says so.
    const unpriced = added.filter((l) => !l.price && services.data?.find((x) => x.id === l.serviceTypeId)?.pricing !== "flat" && !!l.serviceTypeId).length;
    const these = `${unpriced} line${unpriced === 1 ? "" : "s"}`;
    setTemplateNote(
      (!property ? `${t.name} added. Pick the service address to price it from the lawn size.`
        : !measured && unpriced ? `${t.name} added, but this property has no lawn size yet, so ${these} priced by size ${unpriced === 1 ? "has" : "have"} no price: measure it, or type the prices.`
        : unpriced ? `${t.name} added, priced for this property's lawn, except ${these} it has no size for: type ${unpriced === 1 ? "its price" : "their prices"}.`
        : `${t.name} added, priced for this property's lawn.`)
      + (noSize.length ? ` Left off (this property has no size to price ${noSize.length === 1 ? "it" : "them"}, a back yard say): ${noSize.join(", ")}.` : ""));
  };
  const parsed = lines.map((l) => ({
    id: l.id, quantity: Number(l.quantity) || 0, unitPriceCents: toCents(l.price) || 0, visits: Math.max(1, Math.round(Number(l.visits) || 1)), taxRate: Number(l.tax) || 0,
    costCents: l.cost.trim() ? toCents(l.cost) : null, budgetedHours: l.hours.trim() ? Number(l.hours) : null, optional: l.optional, selected: l.selected,
  }));
  const bundleRule: { minServices: number; percent: number } | null = estimate?.bundle ? { minServices: estimate.bundle.minServices, percent: estimate.bundle.percent } : billing.data?.bundleDiscount ?? null;
  const own = discountKind === "amount" ? { amountCents: toCents(discount || "0") || 0 } : { percent: Number(discount) || 0 };
  // What counts toward the bundle: each package once, each other service once (lines with nothing typed don't count).
  const totals = estimateTotals(
    parsed.map((p, i) => ({ ...p, serviceTypeId: lines[i].serviceTypeId, packageId: lines[i].packageId, packageRoundId: lines[i].packageRoundId, description: lines[i].description }))
      .filter((_, i) => lines[i].description.trim() || lines[i].price),
    { ...own, bundle: bundleOn ? bundleRule : null },
  );

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    save.run(async () => {
      if (!customer) throw new Error("Pick the customer");
      // A service priced by size with no price would go to the customer at $0.00.
      const unpriced = lines.map((l, i) => ({ i, l, why: unpricedWhy(l) })).filter((x) => x.why && x.l.description.trim());
      if (unpriced.length) {
        const [first] = unpriced;
        throw new Error(`Line ${first.i + 1} (${first.l.description.trim()}) has no price. ${first.why}${unpriced.length > 1 ? ` ${unpriced.length - 1} more line${unpriced.length === 2 ? " has" : "s have"} no price too.` : ""}`);
      }
      const out = [];
      for (const [i, l] of lines.entries()) {
        if (!l.description.trim() && !l.price) continue;
        const p = parsed[i];
        if (!l.description.trim()) throw new Error(`Line ${i + 1} needs a description`);
        if (!(p.quantity > 0)) throw new Error(`Line ${i + 1}: enter a quantity`);
        if (!Number.isFinite(toCents(l.price || "0"))) throw new Error(`Line ${i + 1}: check the price`);
        out.push({
          ...p, quantity: Math.round(p.quantity * 100) / 100, serviceTypeId: l.serviceTypeId, propertyId: l.propertyId || null, description: l.description.trim(), incomeAccountCode: l.incomeAccountCode, recommended: l.recommended, costAuto: l.costAuto && !!l.serviceTypeId, ...areaValue(l.area), ...(l.serviceTypeId ? { treatedArea: l.treatedArea } : {}),
          packageId: l.packageId ?? null, packageRoundId: l.packageRoundId ?? null,
        });
      }
      if (!out.length) throw new Error("Add at least one line");
      // A package goes on once per address (the server says the same): picked twice, it would start twice.
      const seen = new Set<string>();
      for (const l of lines) {
        if (!l.packageRoundId || (!l.description.trim() && !l.price)) continue;
        const key = `${l.packageRoundId}|${l.propertyId || ""}`;
        if (seen.has(key)) throw new Error(`${l.packageName ?? "A package"} is on this estimate twice. Take one of them off (all of its rounds), then save.`);
        seen.add(key);
      }
      const body = {
        customerId: customer.id, propertyId: propertyId || null, title, issueDate, validUntil: validUntil || null, poNumber,
        discountPercent: discountKind === "percent" ? Number(discount) || 0 : 0, discountAmountCents: discountKind === "amount" ? toCents(discount || "0") || 0 : 0,
        ...(bundleRule ? { bundle: bundleOn } : {}),
        requestedAt: requested ? new Date(requested).toISOString() : null, lines: out, terms, customerNotes, internalNotes,
        layoutId: looks.layoutId || null, textLayoutId: looks.textLayoutId || null,
        depositMode, depositKind: depositMode === "custom" ? depositKind : null,
        depositValue: depositMode === "custom" ? (depositKind === "amount" ? toCents(depositValue || "0") : Number(depositValue) || 0) : null,
      };
      onSaved(estimate ? await api(`/estimates/${estimate.id}`, { method: "PUT", body }) : await api("/estimates", { body }));
    });
  };

  return (
    <form className="card stack est-form" data-lkey="new-estimate" onSubmit={submit}>
      <h2 style={{ margin: 0, fontSize: 18 }}>{estimate ? `Edit Estimate ${estimate.number}` : "New Estimate"}</h2>
      <label>Estimate title or description (optional)<input maxLength={300} value={title} onChange={(e) => setTitle(e.target.value)} placeholder="2027 lawn care program" /></label>
      {!customer && newLead && <NewLead onCancel={() => setNewLead(false)} onAdded={(c) => { setCustomer({ id: c.id, name: c.name }); setPropertyId(c.propertyId ?? ""); setNewLead(false); }} />}
      <div className="formgrid">
        {customer ? (
          <div className="stack" style={{ gap: 4 }}>
            <span className="todo-label">Customer *</span>
            <div className="row"><strong>{customer.name}</strong>{!estimate && <button type="button" className="linkbtn" onClick={() => { setCustomer(null); setPropertyId(""); }}>Change</button>}</div>
          </div>
        ) : newLead ? null : (
          <div className="stack" style={{ gap: 4 }}>
            <CustomerPicker label="Customer *" onPick={(c) => { setCustomer({ id: c.id, name: c.name }); setPropertyId(""); }} />
            <button type="button" className="linkbtn" style={{ alignSelf: "flex-start" }} onClick={() => setNewLead(true)}>+ New lead (someone who isn&apos;t in Crewdesk yet)</button>
          </div>
        )}
        {customer && (
          <label>Service address
            <select value={propertyId} onChange={(e) => setPropertyId(e.target.value)}>
              <option value="">None (not for one property)</option>
              {properties.map((p) => <option key={p.id} value={p.id}>{p.street}{p.name ? ` (${p.name})` : ""}{p.lawnSqFt ? ` · ${Math.round(p.lawnSqFt).toLocaleString()} sq ft` : ""}</option>)}
            </select>
          </label>
        )}
        {/* Right after the address: a template prices its lines from the address's lawn size. */}
        {!estimate && (templates.data ?? []).length > 0 && (
          <label>Start from template
            <select value={templateId} onChange={(e) => applyTemplate(e.target.value)} disabled={!templateId && (!customer || (properties.length > 0 && !propertyId))} data-template-pick>
              <option value="">{templateId ? "No template (take its lines off)" : !customer ? "Pick the customer first" : properties.length > 0 && !propertyId ? "Pick the service address first" : "Pick a template…"}</option>
              {(templates.data ?? []).map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
            </select>
            {templateNote && <span className="muted" style={{ fontSize: 13 }}>{templateNote}</span>}
          </label>
        )}
        <label>Estimate date<input type="date" value={issueDate} onChange={(e) => setIssueDate(e.target.value)} /></label>
        <label>Good until<input type="date" value={validUntil} onChange={(e) => setValidUntil(e.target.value)} /><span className="muted" style={{ fontSize: 12 }}>Blank: no end date</span></label>
        <label>P.O. number<input maxLength={60} value={poNumber} onChange={(e) => setPoNumber(e.target.value)} /></label>
        <label>Discount
          <span className="row" style={{ gap: 6, flexWrap: "nowrap" }}>
            <select aria-label="Discount as" value={discountKind} onChange={(e) => { setDiscountKind(e.target.value as "percent" | "amount"); setDiscount(""); }} style={{ width: 74 }}>
              <option value="percent">%</option><option value="amount">$</option>
            </select>
            <input inputMode="decimal" aria-label={discountKind === "amount" ? "Discount in dollars" : "Discount percent"} value={discount} onChange={(e) => setDiscount(e.target.value)} placeholder={discountKind === "amount" ? "0.00" : "0"} style={{ minWidth: 0 }} />
          </span>
        </label>
        <label>When they asked for it<DateTimeField value={requested} onChange={setRequested} />
          {!estimate && <span className="muted field-hint">{preset?.requestedAt ? "When their request came in" : "Filled in with now"}: change it if they asked at another time.</span>}</label>
      </div>

      <div className="row est-yard" style={{ alignItems: "flex-end" }} data-estimate-yard>
        <label>Yard
          <select value={yardNow ?? "whole"} onChange={(e) => e.target.value !== "mixed" && chooseYard(e.target.value as Yard)} style={{ width: "auto" }}>
            {YARDS.map((y) => <option key={y} value={y}>{YARD_LABELS[y]}</option>)}
            {yardNow === "mixed" && <option value="mixed">Mixed (lines differ)</option>}
          </select>
        </label>
        <span className="muted" style={{ fontSize: 13 }}>
          {yardNow === "front" || yardNow === "back"
            ? `Lawn services are priced from ${yardNow === "front" ? "Front" : "Back"} Lawn ft and say "(${yardNow} yard only)"; accepted, the package keeps it.`
            : "Front yard only or back yard only re-prices every lawn service for that part. Services for one part already (flea & tick) keep theirs."}
        </span>
      </div>
      <div className="est-lines">
        {lines.map((l, i) => {
          const s = services.data?.find((x) => x.id === l.serviceTypeId);
          const why = unpricedWhy(l);
          return (
            <div key={i} className={`est-line${l.optional && !l.packageRoundId ? " optional" : ""}${l.packageRoundId ? " est-pkg" : ""}`}>
              {l.packageRoundId && (i === 0 || lines[i - 1].packageId !== l.packageId) && (
                <div className="est-pkg-head">
                  <div><span className="badge lb">Package</span> <strong>{l.packageName ?? "Package"}</strong> <span className="muted">· {l.optional ? "an add-on: the customer takes all its rounds or none" : "its rounds are always included; the customer can't untick them"}</span></div>
                  <div className="row" style={{ gap: 14, marginTop: 4 }}>
                    <label className="check"><input type="checkbox" checked={l.optional} onChange={(e) => setPackage(l.packageId!, { optional: e.target.checked, selected: e.target.checked ? false : true })} /> Optional add-on</label>
                    {l.optional && <label className="check"><input type="checkbox" checked={l.selected} onChange={(e) => setPackage(l.packageId!, { selected: e.target.checked })} /> Starts ticked</label>}
                    <label className="check"><input type="checkbox" checked={l.recommended} onChange={(e) => setPackage(l.packageId!, { recommended: e.target.checked })} /> Recommended</label>
                  </div>
                </div>
              )}
              <div className="est-line-main">
                <div className="stack" style={{ gap: 4 }}>
                  <select aria-label={`Line ${i + 1} service`} value={l.serviceTypeId ?? ""} onChange={(e) => pickService(i, e.target.value)}>
                    <option value="">Custom line</option>
                    <ServiceOptions list={(services.data ?? []).filter((x) => x.active || x.id === l.serviceTypeId)} />
                  </select>
                  <input aria-label={`Line ${i + 1} description`} value={l.description} onChange={(e) => setLine(i, { description: e.target.value })} placeholder="Description" />
                  {usesLawnArea(s) && <LineAreaPicker label={`Line ${i + 1} lawn area`} value={l.area} onChange={(a) => setArea(i, a)} property={propFor(l)} sizes={sizes} />}
                  {s && <TreatedAreaPicker label={`Line ${i + 1} chemical treated area`} value={l.treatedArea} onChange={(treatedArea) => setLine(i, { treatedArea })} />}
                </div>
                <label>Qty<input aria-label={`Line ${i + 1} quantity`} inputMode="decimal" value={l.quantity} onChange={(e) => setLine(i, { quantity: e.target.value })} /></label>
                <label>Rate<input aria-label={`Line ${i + 1} price`} aria-invalid={why ? true : undefined} inputMode="decimal" placeholder={why ? "No price" : "0.00"} value={l.price} onChange={(e) => setLine(i, { price: e.target.value })} /></label>
                <label>Visits<input aria-label={`Line ${i + 1} visits`} inputMode="numeric" value={l.visits} onChange={(e) => setLine(i, { visits: e.target.value })} /></label>
                {showTax && <label>Tax %<input aria-label={`Line ${i + 1} tax rate`} inputMode="decimal" placeholder="0" value={l.tax} onChange={(e) => setLine(i, { tax: e.target.value })} /></label>}
                <div className="est-amount"><span className="todo-label">Total</span><strong>{formatMoney(estimateLineAmount(parsed[i]))}</strong></div>
                <div className="row" style={{ gap: 4, alignSelf: "end" }}>
                  <button type="button" className="btn" aria-expanded={l.more} title="Optional, recommended, cost, hours, address" onClick={() => setLine(i, { more: !l.more })}>{l.more ? "Less" : "More"}</button>
                  {lines.length > 1 && <button type="button" className="btn" aria-label={`Remove line ${i + 1}`} onClick={() => setLines(lines.filter((_, j) => j !== i))}>✕</button>}
                </div>
              </div>
              {why && <p className="est-unpriced" role="alert">No price: {why}</p>}
              {l.more && (
                <div className="est-line-more">
                  {l.packageRoundId
                    ? <span className="muted" style={{ fontSize: 13 }}>Part of {l.packageName ?? "the package"}{l.optional ? ", an optional add-on (ticked whole)." : ": always included."}</span>
                    : <label className="check"><input type="checkbox" checked={l.optional} onChange={(e) => setLine(i, { optional: e.target.checked })} /> Optional add-on (the customer chooses)</label>}
                  {l.optional && !l.packageRoundId && <label className="check"><input type="checkbox" checked={l.selected} onChange={(e) => setLine(i, { selected: e.target.checked })} /> Starts ticked</label>}
                  {!l.packageRoundId && <label className="check"><input type="checkbox" checked={l.recommended} onChange={(e) => setLine(i, { recommended: e.target.checked })} /> Recommended</label>}
                  {properties.length > 1 && (
                    <label>Address
                      <select value={l.propertyId} onChange={(e) => setLine(i, { propertyId: e.target.value })}>
                        <option value="">The estimate&apos;s</option>
                        {properties.map((p) => <option key={p.id} value={p.id}>{p.street}</option>)}
                      </select>
                    </label>
                  )}
                  <label>Our cost (each)<input inputMode="decimal" placeholder="0.00" value={l.cost} onChange={(e) => setLine(i, { cost: e.target.value, costAuto: false })} />
                    {l.costAuto && <span className="muted" style={{ fontSize: 12 }}>From the service&apos;s products; stays up to date while the estimate is open</span>}</label>
                  <label>Hours per visit<input inputMode="decimal" value={l.hours} onChange={(e) => setLine(i, { hours: e.target.value })} /></label>
                  {!s && (
                    <label>Income account
                      <select value={l.incomeAccountCode} onChange={(e) => setLine(i, { incomeAccountCode: e.target.value })}>
                        {INCOME_ACCOUNTS.map((a) => <option key={a.code} value={a.code}>{a.code} {a.name}</option>)}
                      </select>
                    </label>
                  )}
                </div>
              )}
            </div>
          );
        })}
      </div>
      <div className="row">
        <button type="button" className="btn" onClick={() => setLines([...lines, blankLine()])}>Add line</button>
        {(pkgs.data ?? []).some((p) => p.active) && (
          <select aria-label="Add a package" value="" onChange={(e) => addPackage(e.target.value)} style={{ width: "auto" }}>
            <option value="">Add package…</option>
            {(pkgs.data ?? []).filter((p) => p.active).map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
          </select>
        )}
        {pkgNote && <span role="status" data-pkg-note style={{ color: "var(--warn)", fontSize: 13 }}>{pkgNote}</span>}
      </div>

      <div className="est-totals">
        <dl className="facts totals">
          <dt>Subtotal</dt><dd>{formatMoney(totals.subtotalCents)}</dd>
          {totals.ownDiscountCents > 0 && <><dt>{estimateDiscountLabel(own)}</dt><dd>-{formatMoney(totals.ownDiscountCents)}</dd></>}
          {totals.bundleCents > 0 && totals.bundle && <><dt>{bundleDiscountLabel(totals.bundle)}</dt><dd>-{formatMoney(totals.bundleCents)}</dd></>}
          {(showTax || totals.taxCents > 0) && <><dt>{settings.taxName || "Sales tax"}</dt><dd>{formatMoney(totals.taxCents)}</dd></>}
          <dt><strong>Total</strong></dt><dd><strong>{formatMoney(totals.totalCents)}</strong></dd>
        </dl>
        {bundleRule && (
          <div className="stack" style={{ gap: 2 }} data-bundle>
            <label className="check"><input type="checkbox" checked={bundleOn} onChange={(e) => setBundleOn(e.target.checked)} /> Bundle discount: {Number(bundleRule.percent.toFixed(2))}% off with {bundleRule.minServices} or more services</label>
            {bundleOn && totals.bundle && (
              <span className="muted" style={{ fontSize: 13 }}>
                {totals.bundle.applies ? `${totals.bundle.services} services are ticked, so it's on.` : `${totals.bundle.services} service${totals.bundle.services === 1 ? " is" : "s are"} ticked: ${totals.bundle.more} more and it's on. The customer sees that as they tick add-ons.`} A package counts as one service.
              </span>
            )}
          </div>
        )}
        <dl className="facts totals est-internal" aria-label="For the office only">
          <dt>Per visit</dt><dd>{formatMoney(totals.visitsRevenueCents)}</dd>
          <dt>Budgeted hours</dt><dd>{totals.hours}</dd>
          <dt>Our cost</dt><dd>{formatMoney(totals.costCents)}</dd>
          <dt><strong>Estimated profit</strong></dt><dd><strong>{formatMoney(totals.profitCents)}</strong>{totals.costCents > 0 ? ` (${totals.marginPercent}%)` : ""}</dd>
        </dl>
      </div>
      {totals.optionalCount > 0 && <p className="muted" style={{ margin: 0, fontSize: 13 }}>Totals include the optional lines that start ticked; the customer can change them when they accept.</p>}

      <div className="grid cols-2">
        <label>Terms<textarea rows={4} value={terms} onChange={(e) => setTerms(e.target.value)} placeholder="Good for 30 days. Price includes all materials." /></label>
        <label>Notes for the customer<textarea rows={4} value={customerNotes} onChange={(e) => setCustomerNotes(e.target.value)} /></label>
      </div>
      <div className="grid cols-2"><LayoutPicks offer={!!estimate?.prepay} layoutId={looks.layoutId} textLayoutId={looks.textLayoutId} onChange={setLooks} /></div>
      <div className="row est-deposit" style={{ alignItems: "flex-end" }}>
        <label>Deposit to accept
          <select value={depositMode} onChange={(e) => setDepositMode(e.target.value)} style={{ width: "auto" }}>
            <option value="default">Company default ({companyDeposit(billing.data)})</option>
            <option value="none">No deposit</option>
            <option value="custom">Its own deposit</option>
          </select>
        </label>
        {depositMode === "custom" && (
          <>
            <label>Type<select value={depositKind} onChange={(e) => setDepositKind(e.target.value as "amount" | "percent")} style={{ width: "auto" }}><option value="percent">% of the accepted total</option><option value="amount">$ amount</option></select></label>
            <label>{depositKind === "amount" ? "Amount ($)" : "Percent"}<input inputMode="decimal" value={depositValue} onChange={(e) => setDepositValue(e.target.value)} style={{ width: 110 }} aria-label="Deposit" /></label>
          </>
        )}
        {(() => {
          const rule = depositMode === "custom" ? (Number(depositValue) > 0 ? { kind: depositKind, value: depositKind === "amount" ? toCents(depositValue) : Number(depositValue), minTotalCents: 0 } : null)
            : depositMode === "none" ? null : companyRule(billing.data);
          const cents = depositCents(rule, totals.totalCents);
          return cents > 0 ? <span className="muted" style={{ paddingBottom: 8 }}>{formatMoney(cents)} at this total{depositMode === "default" && billing.data?.estimateDeposit?.requireFor === "new" ? " (if they're a new customer)" : ""}</span> : null;
        })()}
      </div>
      <label>Internal notes (only the office sees these)<textarea rows={3} value={internalNotes} onChange={(e) => setInternalNotes(e.target.value)} /></label>
      <ErrorBox error={save.error} />
      <div className="row">
        <button className="btn primary" disabled={save.busy}>{save.busy ? "Saving…" : "Save estimate"}</button>
        <button type="button" className="btn" onClick={onCancel}>Cancel</button>
      </div>
    </form>
  );
}

/** On a customer's page: their estimates. */
/**
 * The Estimates box: a customer's estimates (their page), or a property's (its page, whoever each was for: the
 * customer column shows when it has had more than one). New estimate starts one for them, at the property when
 * there is one.
 */
export function LinkedEstimates({ customerId, propertyId, newFor }: { customerId?: string; propertyId?: string; newFor?: { customerId: string } | null }) {
  const list = useApi<{ rows: any[] }>(`/estimates?${propertyId ? `propertyId=${propertyId}` : `customerId=${customerId}`}&limit=20`);
  const rows = list.data?.rows ?? [];
  const who = new Set(rows.map((e) => e.customer?.id)).size > 1;
  const start = propertyId ? (newFor ? `/estimates/new?customerId=${newFor.customerId}&propertyId=${propertyId}` : null) : `/estimates/new?customerId=${customerId}`;
  return (
    <div className="card" data-lheight-default="medium" data-linked-estimates>
      <div className="row box-head">
        <h2 style={{ fontSize: 16, margin: 0 }}>Estimates</h2>
        {start && <Link className="btn no-print" href={start}>New estimate</Link>}
        <BoxTools name="Estimates" />
      </div>
      {rows.length ? (
        <div className="tablewrap">
          <table>
            <thead><tr><th>#</th><th>Date</th>{who && <th>Customer</th>}<th>Title</th><th className="num">Total</th><th>Status</th></tr></thead>
            <tbody>{rows.map((e) => (
              <tr key={e.id}>
                <td><Link href={`/estimates/${e.id}`}>{e.number}</Link></td>
                <td className="nowrap">{fmtDate(e.issueDate)}</td>
                {who && <td><Link href={`/customers/${e.customer.id}`}>{e.customer.name}</Link></td>}
                <td>{e.title ?? <span className="muted">—</span>}</td>
                <td className="num">{formatMoney(e.totalCents)}</td>
                <td><EstimateStatus status={e.status} expired={e.expired} /></td>
              </tr>
            ))}</tbody>
          </table>
        </div>
      ) : <Empty>{propertyId && !newFor ? "No estimates for this property yet. Add a bill-to under People to start one." : "No estimates yet."}</Empty>}
    </div>
  );
}
