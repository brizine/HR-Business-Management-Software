"use client";
import { useEffect, useRef, useState, type ReactNode } from "react";
import Link from "next/link";
import {
  CONTACT_LABELS, CONTACT_METHODS, CUSTOMER_KIND_LABELS, CUSTOMER_KINDS, DELIVERY_LABELS, DELIVERY_METHODS, TAG_COLORS, cancelEffectsText, customDefault, defaultDelivery, followPropertyTotal, formatPhoneTyping,
  type CancelEffects, type CustomerContactInput, type CustomValues,
  type NewCustomerDelivery,
} from "@crewdesk/shared";
import { api } from "@/lib/api";
import { useMenus } from "@/components/menu-select";
import { useApi } from "@/lib/hooks";
import { ErrorBox } from "@/components/ui";
import { useAuth } from "@/lib/auth";
import { termsWords, usualTax, usualTaxWords, useUsualBilling, type UsualBilling } from "@/lib/inherited";
import { CustomFieldInputs, FieldInput, NewFieldModal, fieldsChanged, useCustomFields } from "./custom-fields";

export interface Tag { id: string; name: string; color: string; description?: string | null; archived: boolean; customers?: number; properties?: number }

/** The company's customer and property tags. */
export function useTags() {
  const { data, reload } = useApi<Tag[]>("/crm/tags");
  return { tags: data ?? [], reload };
}

export function TagChip({ tag, children }: { tag: Pick<Tag, "name" | "color">; children?: ReactNode }) {
  return <span className={`tag tag-${tag.color}`}>{tag.name}{children}</span>;
}

/** The tags on a record, in the company's tag order. */
export function TagChips({ ids, tags }: { ids: string[] | null | undefined; tags: Tag[] }) {
  const list = tags.filter((t) => ids?.includes(t.id));
  if (!list.length) return null;
  return <span className="tag-list">{list.map((t) => <TagChip key={t.id} tag={t} />)}</span>;
}

/** Click tags to put them on or take them off (archived tags only show if already on). */
export function TagPicker({ value, onChange, tags, label = "Tags" }: { value: string[]; onChange: (ids: string[]) => void; tags: Tag[]; label?: string }) {
  const shown = tags.filter((t) => !t.archived || value.includes(t.id));
  return (
    <fieldset className="tag-picker">
      <legend>{label}</legend>
      {shown.length ? shown.map((t) => {
        const on = value.includes(t.id);
        return (
          <button key={t.id} type="button" aria-pressed={on} className={`tag tag-${t.color} tag-toggle ${on ? "on" : ""}`}
            onClick={() => onChange(on ? value.filter((x) => x !== t.id) : [...value, t.id])}>
            {on ? "✓ " : ""}{t.name}
          </button>
        );
      }) : <span className="muted">No tags yet. Admins add them in Settings → Lists & Fields → Tags.</span>}
    </fieldset>
  );
}

export type TagFilterState = { all: string[]; not: string[] };

/** A filter by tags: click once to require a tag, twice to exclude it, again to clear. */
export function TagFilter({ value, onChange, tags, label = "Tags", requireOnly }: { value: TagFilterState; onChange: (v: TagFilterState) => void; tags: Tag[]; label?: string; requireOnly?: boolean }) {
  if (!tags.length) return null;
  const cycle = (id: string) => {
    if (requireOnly) onChange({ all: value.all.includes(id) ? value.all.filter((x) => x !== id) : [...value.all, id], not: [] });
    else if (value.all.includes(id)) onChange({ all: value.all.filter((x) => x !== id), not: [...value.not, id] });
    else if (value.not.includes(id)) onChange({ all: value.all, not: value.not.filter((x) => x !== id) });
    else onChange({ all: [...value.all, id], not: value.not });
  };
  return (
    <fieldset className="tag-picker tag-filter">
      <legend>{label} <span className="muted">{requireOnly ? "(click to require)" : "(click: has it · again: doesn't · again: either)"}</span></legend>
      {tags.filter((t) => !t.archived).map((t) => {
        const state = value.all.includes(t.id) ? "on" : value.not.includes(t.id) ? "not" : "";
        return (
          <button key={t.id} type="button" className={`tag tag-${t.color} tag-toggle ${state}`} aria-label={`${t.name}: ${state === "on" ? "has it" : state === "not" ? "doesn't have it" : "either"}`} onClick={() => cycle(t.id)}>
            {state === "on" ? "✓ " : state === "not" ? "✕ " : ""}{t.name}
          </button>
        );
      })}
    </fieldset>
  );
}

/** Query-string parts for a tag filter (`prefix` "customer" makes customerTags=…). */
export function tagQuery(v: TagFilterState, prefix?: "customer") {
  const out: string[] = [];
  if (v.all.length) out.push(`${prefix ? "customerTags" : "tags"}=${v.all.join(",")}`);
  if (v.not.length && !prefix) out.push(`notTags=${v.not.join(",")}`);
  return out;
}

const blank = (v: unknown) => (v == null ? "" : String(v));
const num = (v: string) => (v.trim() === "" ? null : Number(v.replace(/,/g, "")));

export interface CustomerFormValue {
  kind: string; firstName: string; lastName: string; companyName: string; email: string; phone: string; altPhone: string;
  /** Bill to email: invoices, receipts and billing notices go here (blank: `email`). */
  billingEmail: string;
  billingStreet: string; billingCity: string; billingState: string; billingZip: string; delivery: string[]; source: string;
  /** Preferred contact for everything that isn't an invoice or estimate; none: it follows `delivery`. */
  preferredContact: string[];
  poRequired: boolean; notes: string; status: string; tagIds: string[]; contacts: CustomerContactInput[];
  custom: CustomValues; newRecord: boolean;
  /** A new customer's delivery follows what's entered (text with a cell phone, else email, else paper) until someone ticks a box. */
  deliveryAuto: boolean;
  taxExempt: boolean; taxExemptNumber: string; taxRate: string;
  title: string; county: string; discountPercent: string; termsDays: string; invoiceNotes: string;
}

/** A blank "other contact" for the forms. */
export const NEW_CONTACT: CustomerContactInput = { name: "", relation: "", email: "", phone: "", otherPhone: "", getsInvoices: false, notify: false };

export function customerFormValue(c?: any): CustomerFormValue {
  return {
    kind: c?.kind ?? "residential", firstName: blank(c?.firstName), lastName: blank(c?.lastName), companyName: blank(c?.companyName),
    email: blank(c?.email), billingEmail: blank(c?.billingEmail), phone: blank(c?.phone), altPhone: blank(c?.altPhone), billingStreet: blank(c?.billingStreet),
    billingCity: blank(c?.billingCity), billingState: c?.billingState ?? "OK", billingZip: blank(c?.billingZip), delivery: c?.delivery ?? defaultDelivery({}), preferredContact: c?.preferredContact ?? [],
    source: blank(c?.source), poRequired: !!c?.poRequired, notes: blank(c?.notes), status: c?.status === "lead" ? "lead" : "active",
    tagIds: c?.tagIds ?? [], contacts: (c?.contacts ?? []).map((k: any) => ({ id: k.id, name: k.name, relation: k.relation ?? "", email: k.email ?? "", phone: k.phone ?? "", otherPhone: k.otherPhone ?? "", getsInvoices: !!k.getsInvoices, notify: !!k.notify })),
    custom: c?.custom ?? {}, newRecord: !c, deliveryAuto: !c,
    taxExempt: !!c?.taxExempt, taxExemptNumber: blank(c?.taxExemptNumber), taxRate: c?.taxRate != null ? String(c.taxRate) : "",
    title: blank(c?.title), county: blank(c?.county), discountPercent: c?.discountPercent ? String(c.discountPercent) : "",
    termsDays: c?.termsDays != null ? String(c.termsDays) : "", invoiceNotes: blank(c?.invoiceNotes),
  };
}

/** Name, contact details, billing address, delivery, source, tags and extra contacts. */
export function CustomerFields({ value, onChange, tags, showStatus }: { value: CustomerFormValue; onChange: (v: CustomerFormValue) => void; tags: Tag[]; showStatus?: boolean }) {
  const sources = useMenus().leadSources;
  const { can } = useAuth();
  // How new customers get invoices (Settings → Company Defaults), picked for them until someone chooses.
  const company = useApi<{ newCustomerDelivery?: NewCustomerDelivery } & UsualBilling>(value.deliveryAuto || can("manager", "customers") ? "/invoices/settings" : null).data;
  const prefer = company?.newCustomerDelivery;
  // What a box left blank uses, named in it: their email, your usual terms and tax rate.
  const usual = company && typeof company.termsDays === "number" ? company : null;
  const set = (patch: Partial<CustomerFormValue>) => {
    const next = { ...value, ...patch };
    onChange(next.deliveryAuto && !patch.delivery ? { ...next, delivery: defaultDelivery(next, prefer) } : next);
  };
  const text = (key: keyof CustomerFormValue, label: string, props: Record<string, unknown> = {}) => (
    <label>{label}<input value={value[key] as string} onChange={(e) => set({ [key]: e.target.value } as Partial<CustomerFormValue>)} {...props} /></label>
  );
  const phone = (key: "phone" | "altPhone", label: string) => (
    <label>{label}<input type="tel" value={value[key]} onChange={(e) => set({ [key]: formatPhoneTyping(e.target.value) })} autoComplete="off" /></label>
  );
  const setContact = (i: number, patch: Partial<CustomerContactInput>) => set({ contacts: value.contacts.map((k, j) => (j === i ? { ...k, ...patch } : k)) });
  return (
    <div className="stack">
      <div className="formgrid">
        <label>Customer type
          <select value={value.kind} onChange={(e) => set({ kind: e.target.value })}>
            {CUSTOMER_KINDS.map((k) => <option key={k} value={k}>{CUSTOMER_KIND_LABELS[k]}</option>)}
          </select>
        </label>
        {value.kind !== "residential" && text("companyName", value.kind === "hoa" ? "HOA name" : "Company name", { required: true })}
        {text("title", "Title", { placeholder: "Mr., Mrs., Dr.", maxLength: 20 })}
        {text("firstName", value.kind === "residential" ? "First name" : "Contact first name", { autoComplete: "off" })}
        {text("lastName", value.kind === "residential" ? "Last name" : "Contact last name", { autoComplete: "off" })}
        {value.kind === "residential" && text("companyName", "Company (optional)")}
        {showStatus && (
          <label>Status
            <select value={value.status} onChange={(e) => set({ status: e.target.value })}>
              <option value="active">Active customer</option>
              <option value="lead">Lead (hasn&apos;t bought yet)</option>
            </select>
          </label>
        )}
      </div>
      <div className="formgrid">
        {text("email", "Email", { type: "email", autoComplete: "off" })}
        {text("billingEmail", "Bill to email", { type: "email", autoComplete: "off", placeholder: value.email.trim() ? `${value.email.trim()} (same as email)` : "Same as email", title: "Invoices, receipts and billing notices go here. Leave blank to use their email." })}
        {phone("phone", "Cell phone")}
        {phone("altPhone", "Other phone")}
        <label>How they heard about us
          <input list="lead-sources" value={value.source} onChange={(e) => set({ source: e.target.value })} />
          <datalist id="lead-sources">{sources.map((s) => <option key={s} value={s} />)}</datalist>
        </label>
      </div>
      <div className="formgrid">
        {text("billingStreet", "Billing address")}
        {text("billingCity", "City")}
        {text("billingState", "State", { maxLength: 2 })}
        {text("billingZip", "ZIP", { inputMode: "numeric" })}
        {text("county", "County", { maxLength: 60 })}
      </div>
      <fieldset className="checks">
        <legend>Send invoices and estimates by</legend>
        {DELIVERY_METHODS.map((m) => (
          <label key={m} className="check">
            <input type="checkbox" checked={value.delivery.includes(m)} onChange={(e) => set({ delivery: e.target.checked ? [...value.delivery, m] : value.delivery.filter((x) => x !== m), deliveryAuto: false })} />
            {DELIVERY_LABELS[m]}
          </label>
        ))}
        {value.kind !== "residential" && (
          <label className="check"><input type="checkbox" checked={value.poRequired} onChange={(e) => set({ poRequired: e.target.checked })} /> Needs a PO number on invoices</label>
        )}
      </fieldset>
      <fieldset className="checks">
        <legend>Preferred contact <span className="muted">(for everything else: notices and automations)</span></legend>
        {CONTACT_METHODS.map((m) => (
          <label key={m} className="check">
            <input type="checkbox" checked={value.preferredContact.includes(m)} onChange={(e) => set({ preferredContact: e.target.checked ? [...value.preferredContact, m] : value.preferredContact.filter((x) => x !== m) })} />
            {CONTACT_LABELS[m]}
          </label>
        ))}
        {!value.preferredContact.length && <span className="muted">Nothing ticked: messages go the way their invoices do.</span>}
      </fieldset>
      <fieldset className="contacts">
        <legend>Sales tax</legend>
        <label className="check"><input type="checkbox" checked={value.taxExempt} onChange={(e) => set({ taxExempt: e.target.checked })} /> Tax exempt <span className="muted">(an HOA, church, school or reseller: no sales tax on their invoices)</span></label>
        <div className="formgrid">
          {value.taxExempt
            ? <label>Exemption certificate number<input maxLength={60} value={value.taxExemptNumber} onChange={(e) => set({ taxExemptNumber: e.target.value })} placeholder="Optional" /></label>
            : <label>Their own tax rate (%)<input inputMode="decimal" value={value.taxRate} onChange={(e) => set({ taxRate: e.target.value })} placeholder={usual ? usualTaxWords(usual) : "Blank: your usual rate"} /></label>}
        </div>
      </fieldset>
      <fieldset className="contacts">
        <legend>Their invoices and estimates <span className="muted">(defaults for new ones)</span></legend>
        <div className="formgrid">
          <label>Discount %<input inputMode="decimal" value={value.discountPercent} onChange={(e) => set({ discountPercent: e.target.value })} placeholder="0" /></label>
          <label>Days to pay<input inputMode="numeric" value={value.termsDays} onChange={(e) => set({ termsDays: e.target.value })} placeholder={usual ? `${termsWords(usual.termsDays)} (your usual terms)` : "Blank: your usual terms"} /></label>
        </div>
        <label>Notes on their invoices<textarea rows={2} maxLength={2000} value={value.invoiceNotes} onChange={(e) => set({ invoiceNotes: e.target.value })} placeholder="e.g. Gate code 1234. Bill to the HOA office." /></label>
      </fieldset>
      <TagPicker value={value.tagIds} onChange={(tagIds) => set({ tagIds })} tags={tags} />
      <label>Notes<textarea rows={2} value={value.notes} onChange={(e) => set({ notes: e.target.value })} /></label>
      <fieldset className="contacts">
        <legend>Other contacts <span className="muted">(spouse, property manager, accounts payable)</span></legend>
        {value.contacts.map((k, i) => (
          <div key={i} className="formgrid contact-row">
            <label>Name<input value={k.name} required onChange={(e) => setContact(i, { name: e.target.value })} /></label>
            <label>Relation<input value={k.relation ?? ""} onChange={(e) => setContact(i, { relation: e.target.value })} placeholder="Spouse" /></label>
            <label>Cell phone<input type="tel" value={k.phone ?? ""} onChange={(e) => setContact(i, { phone: formatPhoneTyping(e.target.value) })} /></label>
            <label>Other phone<input type="tel" value={k.otherPhone ?? ""} onChange={(e) => setContact(i, { otherPhone: formatPhoneTyping(e.target.value) })} /></label>
            <label>Email<input type="email" value={k.email ?? ""} onChange={(e) => setContact(i, { email: e.target.value })} /></label>
            <label className="check"><input type="checkbox" checked={k.getsInvoices} onChange={(e) => setContact(i, { getsInvoices: e.target.checked })} /> Copy on invoices</label>
            <label className="check" title="Reminders before a visit, On my way and the other service notifications the customer gets: by text to their cell phone (once they've agreed to texts), else by email"><input type="checkbox" checked={!!k.notify} onChange={(e) => setContact(i, { notify: e.target.checked })} /> Service notifications</label>
            <button type="button" className="btn" onClick={() => set({ contacts: value.contacts.filter((_, j) => j !== i) })}>Remove</button>
          </div>
        ))}
        <button type="button" className="btn" onClick={() => set({ contacts: [...value.contacts, NEW_CONTACT] })}>Add a contact</button>
      </fieldset>
      <CustomFieldInputs target="customer" values={value.custom} onChange={(custom) => set({ custom })} fresh={value.newRecord} />
    </div>
  );
}

/** The form value as the API wants it (blank strings left out). */
export function customerBody(v: CustomerFormValue) {
  const strip = (o: Record<string, unknown>) => Object.fromEntries(Object.entries(o).filter(([, x]) => x !== ""));
  return {
    ...strip({ ...v, contacts: undefined, newRecord: undefined, deliveryAuto: undefined, taxRate: undefined, taxExemptNumber: undefined, discountPercent: undefined, termsDays: undefined }), contacts: v.contacts.map((k) => strip(k as Record<string, unknown>)),
    discountPercent: Number(v.discountPercent) || 0, termsDays: v.termsDays.trim() === "" ? null : Number(v.termsDays),
    // Blank clears these.
    taxRate: v.taxRate.trim() === "" ? null : Number(v.taxRate), taxExemptNumber: v.taxExempt && v.taxExemptNumber.trim() ? v.taxExemptNumber.trim() : null,
  };
}

export interface PropertyFormValue {
  name: string; propertyType: string; street: string; city: string; state: string; zip: string; mapCode: string; frontSqFt: string; backSqFt: string; otherSqFt: string; lawnSqFt: string;
  measurementId: string | null; measurementName: string; gateCode: string; pets: string; accessNotes: string; notes: string; tagIds: string[];
  lat: number | null; lng: number | null; custom: CustomValues; newRecord: boolean; taxRate: string;
}

export function propertyFormValue(p?: any): PropertyFormValue {
  return {
    name: blank(p?.name), propertyType: blank(p?.propertyType), street: blank(p?.street), city: blank(p?.city), state: p?.state ?? "OK", zip: blank(p?.zip), mapCode: blank(p?.mapCode),
    frontSqFt: blank(p?.frontSqFt != null ? Math.round(p.frontSqFt) : ""), backSqFt: blank(p?.backSqFt != null ? Math.round(p.backSqFt) : ""),
    otherSqFt: blank(p?.otherSqFt != null ? Math.round(p.otherSqFt) : ""), lawnSqFt: blank(p?.lawnSqFt != null ? Math.round(p.lawnSqFt) : ""),
    measurementId: p?.measurementId ?? null, measurementName: p?.measurement?.name ?? "", gateCode: blank(p?.gateCode), pets: blank(p?.pets),
    accessNotes: blank(p?.accessNotes), notes: blank(p?.notes), tagIds: p?.tagIds ?? [], lat: p?.lat ?? null, lng: p?.lng ?? null,
    custom: p?.custom ?? {}, newRecord: !p, taxRate: p?.taxRate != null ? String(p.taxRate) : "",
  };
}

export function propertyBody(v: PropertyFormValue) {
  // The total goes as typed; left blank, the server adds up front + back + other.
  const out: Record<string, unknown> = {
    street: v.street, state: v.state || "OK", tagIds: v.tagIds, frontSqFt: num(v.frontSqFt), backSqFt: num(v.backSqFt), otherSqFt: num(v.otherSqFt), lawnSqFt: num(v.lawnSqFt),
    measurementId: v.measurementId, lat: v.lat, lng: v.lng, custom: v.custom, taxRate: v.taxRate.trim() === "" ? null : Number(v.taxRate),
  };
  // Sent even when blank: an emptied box clears the field (a new property just starts without it).
  for (const k of ["name", "propertyType", "city", "zip", "mapCode", "gateCode", "pets", "accessNotes", "notes"] as const) out[k] = v[k].trim();
  return out;
}

/**
 * A property's details on a form: every custom field, Crewdesk's own (Map Code, the sizes, Gate
 * Code, Pets, the notes) and the company's, in the company's order. Crewdesk's own are kept in the
 * form's own values; the rest in its custom values.
 */
function PropertyFieldInputs({ value, onChange }: { value: PropertyFormValue; onChange: (v: PropertyFormValue) => void }) {
  const { can } = useAuth();
  const admin = can("admin");
  const list = useCustomFields("property");
  const fields = list.data ?? [];
  const [adding, setAdding] = useState(false);
  const filled = useRef(false);
  const unified = (): CustomValues => ({ ...value.custom, ...Object.fromEntries(fields.filter((f) => f.builtin).map((f) => [f.id, value[f.builtin!] ?? ""])) });
  const apply = (next: CustomValues) => {
    const custom: CustomValues = {};
    const own: Partial<PropertyFormValue> = {};
    for (const f of fields) {
      const v = next[f.id];
      if (f.builtin) own[f.builtin] = v === undefined || v === null ? "" : String(v);
      else if (v !== undefined) custom[f.id] = v;
    }
    onChange({ ...value, ...own, custom });
  };
  // A new property starts with each of the company's fields at its default.
  useEffect(() => {
    if (!value.newRecord || filled.current || !list.data) return;
    filled.current = true;
    const next = unified();
    for (const f of list.data) if (!f.builtin && !f.transferable && (next[f.id] === undefined || next[f.id] === "")) { const d = customDefault(f); if (d !== null) next[f.id] = d; }
    apply(next);
  }, [list.data]); // eslint-disable-line react-hooks/exhaustive-deps
  if (!list.data) return null;
  const now = unified();
  return (
    <fieldset className="cf-box">
      <legend>Property details</legend>
      <div className="cf-grid">
        {fields.map((f) => (
          <div key={f.id} className="cf-row">
            <label htmlFor={`cf-${f.id}`} className="cf-label">{f.name}</label>
            <FieldInput f={f} value={now[f.id]} onChange={(v) => apply(followPropertyTotal(fields, now, { ...now, [f.id]: v }))}
              placeholder={f.builtin === "lawnSqFt" ? "Blank: front + back + other" : f.builtin === "mapCode" ? "e.g. 801" : f.builtin === "pets" ? "Dog in back yard" : undefined} />
          </div>
        ))}
      </div>
      <div className="row cf-actions">
        <span className="muted" style={{ fontSize: 13 }}>Total ft follows the front, back and other sizes until you type your own.</span>
        {admin && <button type="button" className="btn" onClick={() => setAdding(true)}>Add custom field</button>}
      </div>
      {adding && <NewFieldModal appliesTo="property" onClose={() => setAdding(false)} onSaved={() => { setAdding(false); fieldsChanged(); }} />}
    </fieldset>
  );
}

/**
 * The property's Property Type, from the company's list (Settings → Lists & Fields → Drop-down Lists). A type taken
 * off the list stays choosable for the property that has it. On a new property, blank lets Crewdesk pick: Commercial
 * for a business's, HOA for an HOA's, else Residential.
 */
export function PropertyTypeSelect({ value, onChange, newRecord, id, label = "Property type" }: { value: string; onChange: (v: string) => void; newRecord?: boolean; id?: string; label?: string | null }) {
  const types = useMenus().propertyTypes;
  const extra = value && !types.includes(value) ? value : null;
  const select = (
    <select id={id} aria-label={label ?? "Property type"} value={value} onChange={(e) => onChange(e.target.value)} data-property-type-select>
      <option value="">{newRecord ? "From the customer (Residential unless a business or HOA)" : "—"}</option>
      {types.map((t) => <option key={t} value={t}>{t}</option>)}
      {extra && <option value={extra}>{extra} (not on the list)</option>}
    </select>
  );
  return label ? <label>{label}{select}</label> : select;
}

/** Address, the property's image (a saved Property Measure, which fills in the sizes), its details and tags. */
export function PropertyFields({ value, onChange, tags }: { value: PropertyFormValue; onChange: (v: PropertyFormValue) => void; tags: Tag[] }) {
  const set = (patch: Partial<PropertyFormValue>) => onChange({ ...value, ...patch });
  const usual = useUsualBilling();
  const text = (key: keyof PropertyFormValue, label: string, props: Record<string, unknown> = {}) => (
    <label>{label}<input value={value[key] as string} onChange={(e) => set({ [key]: e.target.value } as Partial<PropertyFormValue>)} {...props} /></label>
  );
  const whole = (n: number | null | undefined) => (n != null ? String(Math.round(n)) : "");
  return (
    <div className="stack">
      <div className="formgrid">
        {text("street", "Service address", { required: true, autoComplete: "off" })}
        {text("city", "City")}
        {text("state", "State", { maxLength: 2 })}
        {text("zip", "ZIP", { inputMode: "numeric" })}
        {text("name", "Label (optional)", { placeholder: "Rental A, Clubhouse…" })}
        <PropertyTypeSelect value={value.propertyType} onChange={(propertyType) => set({ propertyType })} newRecord={value.newRecord} />
        {text("taxRate", "Sales tax rate here (%)", { inputMode: "decimal", placeholder: usual ? `The customer's rate, else ${usualTax(usual).value}` : "Blank: the customer's, else the company's" })}
      </div>
      <MeasurementPicker value={value} onPick={(m) => {
        if (!m) return set({ measurementId: null, measurementName: "" });
        // The image's sizes: front, back, anything marked neither, and the total after cut-outs.
        const front = m.frontSqFt != null ? Math.round(m.frontSqFt) : null, back = m.backSqFt != null ? Math.round(m.backSqFt) : null, total = Math.round(m.netSqFt);
        const rest = front != null || back != null ? total - (front ?? 0) - (back ?? 0) : 0;
        set({ measurementId: m.id, measurementName: m.name, frontSqFt: whole(front), backSqFt: whole(back), otherSqFt: rest > 0 ? String(rest) : "", lawnSqFt: String(total), lat: value.lat ?? m.lat, lng: value.lng ?? m.lng });
      }} />
      <PropertyFieldInputs value={value} onChange={onChange} />
      <TagPicker value={value.tagIds} onChange={(tagIds) => set({ tagIds })} tags={tags} label="Property tags" />
    </div>
  );
}

/** The property's image on a form: picks a saved Property Measure, which fills in the sizes. */
function MeasurementPicker({ value, onPick }: { value: PropertyFormValue; onPick: (m: any | null) => void }) {
  const [q, setQ] = useState("");
  const [results, setResults] = useState<any[]>([]);
  const [open, setOpen] = useState(false);
  useEffect(() => {
    if (!open) return;
    const t = setTimeout(() => api<any[]>(`/measurements?q=${encodeURIComponent(q || value.street)}`).then(setResults, () => setResults([])), 250);
    return () => clearTimeout(t);
  }, [q, open, value.street]);
  if (value.measurementId && !open) {
    return (
      <div className="row muted">Property image: <strong>{value.measurementName || "(linked)"}</strong>
        <button type="button" className="btn" onClick={() => setOpen(true)}>Change image</button>
        <button type="button" className="btn" onClick={() => onPick(null)} title="Take the image off. The sizes stay as they are.">Remove image</button>
      </div>
    );
  }
  if (!open) return <div><button type="button" className="btn" title="Pick this property's saved Property Measure. Its sizes fill in Front Lawn ft, Back Lawn ft, Other ft and Total ft." onClick={() => setOpen(true)}>Add image</button> <span className="muted">The property&apos;s saved Property Measure; its sizes fill in below.</span></div>;
  return (
    <div className="card inset stack">
      <label>Find a saved Property Measure<input type="search" autoFocus value={q} placeholder={value.street || "Name or address"} onChange={(e) => setQ(e.target.value)} /></label>
      {results.length ? (
        <ul className="pick-list">
          {results.slice(0, 8).map((m) => (
            <li key={m.id}><button type="button" className="linkish" onClick={() => { onPick(m); setOpen(false); }}>
              <strong>{m.name}</strong> <span className="muted">{m.address ?? ""} · {Math.round(m.netSqFt).toLocaleString()} sq ft</span>
            </button></li>
          ))}
        </ul>
      ) : <p className="muted">No saved measurements match. Measure it on the <Link href="/measure">Property Measure</Link> page first.</p>}
      <div><button type="button" className="btn" onClick={() => setOpen(false)}>Close</button></div>
    </div>
  );
}

/** Search for a customer by name or email and pick one. */
export function CustomerPicker({ onPick, label = "Customer", exclude = [] }: { onPick: (c: { id: string; name: string }) => void; label?: string; exclude?: string[] }) {
  const [q, setQ] = useState("");
  const [results, setResults] = useState<any[]>([]);
  useEffect(() => {
    if (q.trim().length < 2) { setResults([]); return; }
    const t = setTimeout(() => api<any[]>(`/properties/customer-search?q=${encodeURIComponent(q)}`).then(setResults, () => setResults([])), 250);
    return () => clearTimeout(t);
  }, [q]);
  const list = results.filter((r) => !exclude.includes(r.id));
  return (
    <div className="stack">
      <label>{label}<input type="search" value={q} placeholder="Type a name or email" onChange={(e) => setQ(e.target.value)} /></label>
      {q.trim().length >= 2 && (list.length ? (
        <ul className="pick-list">
          {list.map((c) => (
            <li key={c.id}><button type="button" className="linkish" onClick={() => { onPick(c); setQ(""); }}>
              <strong>{c.name}</strong> <span className="muted">#{c.number}{c.email ? ` · ${c.email}` : ""}{c.status === "lead" ? " · lead" : ""}</span>
            </button></li>
          ))}
        </ul>
      ) : <p className="muted">No customers match.</p>)}
    </div>
  );
}

/** What making someone inactive ended (or would end), in two short lists. Nothing is shown when there was nothing. */
export function CancelEffectsList({ effects, would }: { effects: CancelEffects | null | undefined; would?: boolean }) {
  if (!effects) return null;
  const { ended, notes } = cancelEffectsText(effects);
  if (!ended.length && !notes.length) return would ? <p className="muted" style={{ margin: 0 }}>Nothing else ends with this: no work orders to come, packages or automatic payments.</p> : null;
  return (
    <div className="cancel-effects" style={{ fontSize: 13 }}>
      {ended.length > 0 && <div><span className="muted">{would ? "This also ends:" : "Ended with it:"}</span> {ended.join("; ")}.</div>}
      {notes.map((n) => <div key={n} className={would ? "warn-text" : "muted"}>{n}</div>)}
    </div>
  );
}

/**
 * Making a customer or property inactive (or cancelling a package) asks for a reason from the list, an effective date
 * and an optional comment. With `preview`, it shows what ends with it before anyone confirms.
 */
export function CancelForm({ what, title, submitLabel = "Make inactive", keepLabel = "Keep active", note, preview, onSubmit, onClose, onDelete, deleteTip }: {
  what: string; title?: string; submitLabel?: string; keepLabel?: string; note?: ReactNode;
  /** Delete instead (admins, and only where a delete is allowed): the page asks to be sure, then deletes. */
  onDelete?: () => void; deleteTip?: string;
  /** Where to ask what would end: /customers/:id/cancel-preview or /properties/:id/cancel-preview. */
  preview?: string;
  onSubmit: (body: { reasonId: string; effectiveDate?: string; comment?: string }) => Promise<unknown>; onClose: () => void;
}) {
  const reasons = useApi<any[]>("/crm/cancel-reasons");
  const [reasonId, setReasonId] = useState("");
  const [date, setDate] = useState("");
  const [comment, setComment] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const reason = reasons.data?.find((r) => r.id === reasonId);
  const would = useApi<{ effectiveDate: string; properties?: number; effects: CancelEffects }>(preview ? `${preview}${date ? `?effectiveDate=${date}` : ""}` : null);
  return (
    <form className="card stack" onSubmit={async (e) => {
      e.preventDefault();
      setBusy(true); setError(null);
      try { await onSubmit({ reasonId, ...(date ? { effectiveDate: date } : {}), ...(comment.trim() ? { comment } : {}) }); onClose(); }
      catch (err) { setError((err as Error).message); } finally { setBusy(false); }
    }}>
      <h2 style={{ fontSize: 16, margin: 0 }}>{title ?? `Make ${what} Inactive`}</h2>
      {note && <p className="muted" style={{ margin: 0 }}>{note}</p>}
      <div className="formgrid">
        <label>Reason
          <select required value={reasonId} onChange={(e) => setReasonId(e.target.value)}>
            <option value="">Choose a reason…</option>
            {(reasons.data ?? []).filter((r) => !r.retired).map((r) => <option key={r.id} value={r.id}>{r.label}{r.initiatedBy === "company" ? " (our decision)" : ""}</option>)}
          </select>
        </label>
        <label>Effective date<input type="date" value={date} onChange={(e) => setDate(e.target.value)} /></label>
      </div>
      <label>Comment{reason?.commentRequired ? " (required)" : ""}<textarea rows={2} required={!!reason?.commentRequired} value={comment} onChange={(e) => setComment(e.target.value)} /></label>
      {preview && (would.data
        ? <div data-cancel-preview>
            {!!would.data.properties && <div style={{ fontSize: 13 }}><span className="muted">Made inactive with them:</span> {would.data.properties} propert{would.data.properties === 1 ? "y" : "ies"} they&apos;re the bill-to for.</div>}
            <CancelEffectsList effects={would.data.effects} would />
          </div>
        : !would.error && <p className="muted" style={{ margin: 0 }}>Checking what ends with this…</p>)}
      <ErrorBox error={error ?? would.error} />
      <div className="row">
        <button className="btn danger" disabled={busy}>{submitLabel}</button>
        <button type="button" className="btn" onClick={onClose}>{keepLabel}</button>
        {onDelete && <button type="button" className="btn danger" style={{ marginLeft: "auto" }} disabled={busy} title={deleteTip} onClick={onDelete}>Delete instead…</button>}
      </div>
    </form>
  );
}

/**
 * Reactivate, asked first: the power button never changes anything in one click. When there's cancelled work to
 * offer, Reactivate goes on to the Bring back list. Admins can delete instead where that's allowed.
 */
export function ReactivateForm({ title, note, busy, onReactivate, onClose, onDelete, deleteTip }: {
  title: string; note: ReactNode; busy?: boolean; onReactivate: () => void; onClose: () => void; onDelete?: () => void; deleteTip?: string;
}) {
  return (
    <div className="card stack" data-reactivate>
      <h2 style={{ fontSize: 16, margin: 0 }}>{title}</h2>
      <p className="muted" style={{ margin: 0 }}>{note}</p>
      <div className="row">
        <button type="button" className="btn primary" disabled={busy} onClick={onReactivate}>Reactivate</button>
        <button type="button" className="btn" onClick={onClose}>Keep inactive</button>
        {onDelete && <button type="button" className="btn danger" style={{ marginLeft: "auto" }} disabled={busy} title={deleteTip} onClick={onDelete}>Delete instead…</button>}
      </div>
    </div>
  );
}

export const TAG_COLOR_CHOICES = TAG_COLORS;
