"use client";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { MoveWorkTicks, type AssignCounts } from "@/components/assign-truck";
import {
  NOTICE_CHANNELS, NOTICE_CHANNEL_LABELS, NOTIFY_BEFORE, NOTIFY_BEFORE_LABELS, PROPERTY_TREAT, PROPERTY_TREAT_LABELS, followPropertyTotal, formatCustomValue, formatTaxRate, propertyFieldValues,
  type CustomFieldDef, type CustomValue, type CustomValues, type NotifyBefore, type PreferredPayment,
} from "@crewdesk/shared";
import { api } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { useAction, useApi } from "@/lib/hooks";
import { FieldInput, NewFieldModal, fieldsChanged, useCustomFields } from "./custom-fields";
import { PropertyTypeSelect, TagChips, TagPicker, propertyBody, propertyFormValue } from "./customers";
import { Icon } from "./icons";
import { PropertyImage } from "./property-image";
import { PropertyMap } from "./property-map";
import { PropertyPaymentFields } from "@/components/payment-methods";
import { ErrorBox } from "./ui";
import { CardExemptToggle } from "./waitlist";
import { BoxTools } from "@/components/box-tools";
import { Inherited, usualTax, useUsualBilling } from "@/lib/inherited";

/**
 * The Property box. Everything about the property is here (there is no other Edit for it): its address, label,
 * tags and sales tax rate, and every custom field. Everything in it is one item in one grid, so the layout editor
 * can move or hide each: every custom field (Crewdesk's own, such as Map Code, Gate Code and the sizes, and the ones
 * the company added), the Pin Location (its map), the Measurement (its saved Property Measure), the tags, the scheduling
 * choices and the card-on-file switch. Edit turns the fields into boxes to type in; Save writes them to the property.
 * Each is a cell of the same size, so they sit side by side: the map and the measurement open across the box from a
 * link, and only the open map or measurement and the card warning take a whole row. Access Notes and Notes are always
 * the box's last rows, across it: however long they grow, nothing above them moves.
 */

type Tag = Parameters<typeof TagChips>[0]["tags"][number];
type Property = {
  id: string; street: string; city?: string | null; state?: string | null; zip?: string | null; name?: string | null; propertyType?: string | null; taxRate?: number | null;
  status: string; tagIds: string[]; custom?: CustomValues | null;
  lat?: number | null; lng?: number | null;
  mapCode: string | null; mapCodeManual: boolean; frontSqFt: number | null; backSqFt: number | null; otherSqFt: number | null; lawnSqFt: number | null;
  gateCode: string | null; pets: string | null; accessNotes: string | null; notes: string | null;
  measurementId: string | null; preferredCrewId?: string | null; notifyBefore?: NotifyBefore | null; chemicalNotice?: string | null; lawnArea?: string | null;
  cardExemptReason?: string | null; cardExemptAt?: string | null;
  /** Why it has no card on file that counts (only when one is required and it isn't exempt). */
  needsCard?: string | null;
  preferredPayment?: PreferredPayment | null; paymentMethodId?: string | null; billingEmail?: string | null;
  assignments?: {
    customerId: string; role: string; endDate: string | null; kind?: string; name?: string; preferredPayment?: PreferredPayment; email?: string | null; billingEmail?: string | null;
    taxExempt?: boolean; taxRate?: number | null; notifyBefore?: NotifyBefore | null;
  }[];
};

/**
 * The Pin Location and the Measurement: a cell like the others, its title above and a link below it (Add … when there's
 * none yet, View … when there is). The link opens the map or the image across the whole box, under the cell's title, and
 * Hide folds it back to the cell. It starts folded each time the page opens. Without a way to add one (a cancelled
 * property) and nothing there, the cell says None.
 */
function PanelCell({ lkey, label, noun, has, canAdd, children }: {
  lkey: string; label: string; noun: string; has: boolean; canAdd: boolean;
  /** The panel, given a way to fold it back (when adding was cancelled) and whether it opened to add one. */
  children: (close: () => void, adding: boolean) => ReactNode;
}) {
  const [open, setOpen] = useState(false);
  const [adding, setAdding] = useState(false);
  const panel = `prop-panel-${lkey}`;
  const show = (on: boolean) => { setOpen(on); setAdding(on && !has); };
  return (
    <div className={`prop-item${open ? " wide" : ""}`} aria-label={label} data-lkey={lkey}>
      <div className="prop-label">{label}</div>
      <div className="prop-value">
        {has || canAdd ? (
          <button type="button" className="linkbtn prop-link" aria-expanded={open} aria-controls={panel} onClick={() => show(!open)}
            title={open ? `Fold the ${noun} away` : has ? `Show the ${noun}` : `Add the ${noun}`}>
            {open ? `Hide ${noun}` : `${has ? "View" : "Add"} ${noun}`}
          </button>
        ) : <span className="muted">None</span>}
      </div>
      {open && <div id={panel} className="prop-panel">{children(() => show(false), adding)}</div>}
    </div>
  );
}

/**
 * Access Notes and Notes: always the last rows of the box, across its whole width, whatever order the layout gives
 * the rest. As cells among the others they took a row of their own once they ran long, and every field after them
 * moved.
 */
const isNote = (f: CustomFieldDef) => f.builtin === "accessNotes" || f.builtin === "notes";

/** A note's words: the first few lines, with Show more when there are more, so a long note can't stretch the box. */
function NoteText({ text }: { text: string }) {
  const ref = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useState(false);
  const [more, setMore] = useState(false);
  useEffect(() => {
    const el = ref.current;
    if (!el || open) return;
    const check = () => setMore(el.scrollHeight > el.clientHeight + 1);
    check();
    const seen = new ResizeObserver(check);
    seen.observe(el);
    return () => seen.disconnect();
  }, [text, open]);
  return (
    <>
      <div ref={ref} className={`prop-note-text${open ? "" : " clamped"}`} data-note-text>{text}</div>
      {(more || open) && <button type="button" className="linkbtn prop-note-more no-print" aria-expanded={open} onClick={() => setOpen(!open)}>{open ? "Show less" : "Show more"}</button>}
    </>
  );
}

/** The property's own details edited beside its fields: the address, the label, the tags and the sales tax rate. */
type Core = { street: string; city: string; state: string; zip: string; name: string; propertyType: string; taxRate: string; tagIds: string[] };
const coreOf = (p: Property): Core => ({
  street: p.street ?? "", city: p.city ?? "", state: p.state ?? "OK", zip: p.zip ?? "", name: p.name ?? "", propertyType: p.propertyType ?? "",
  taxRate: p.taxRate != null ? String(p.taxRate) : "", tagIds: p.tagIds ?? [],
});

export function PropertyBox({ property: p, tags, onSaved, aside }: { property: Property; tags: Tag[]; onSaved: () => void; /** The property's account, at the box's right. */ aside?: React.ReactNode }) {
  const { can } = useAuth();
  const admin = can("admin");
  const active = p.status !== "cancelled";
  const billTo = p.assignments?.find((a) => a.role === "bill_to" && !a.endDate) ?? null;
  // The rate this property uses while its own is blank: the customer's (none if they're exempt), else the company's.
  const usual = useUsualBilling();
  const taxInUse: { value: string; from: string } | null = usual && !usual.taxEnabled ? { value: "No sales tax", from: "turned off" }
    : billTo?.taxExempt ? { value: "None", from: "the customer is tax exempt" }
    : billTo?.taxRate != null ? { value: formatTaxRate(billTo.taxRate), from: "the customer's rate" }
    : usual ? usualTax(usual) : null;
  const list = useCustomFields("property");
  const fields = list.data ?? [];
  const values = propertyFieldValues(fields, p);
  const [editing, setEditing] = useState<CustomValues | null>(null);
  const [core, setCore] = useState<Core>(() => coreOf(p));
  const setC = (patch: Partial<Core>) => setCore((c) => ({ ...c, ...patch }));
  const startEdit = () => { setEditing({ ...values }); setCore(coreOf(p)); };
  const [adding, setAdding] = useState(false);
  const save = useAction();
  const act = useAction();
  const crews = useApi<{ id: string; name: string; active: boolean }[]>("/crews");
  // Whether Map Codes come from the outlines on the map (Settings → Map Codes).
  const mapCodes = useApi<{ auto: boolean }>("/map-codes");
  const autoCodes = !!mapCodes.data?.auto;
  const hasPin = p.lat != null && p.lng != null;
  const [reason, setReason] = useState("");
  const [exempting, setExempting] = useState(false);
  // Another property opened in the same box: drop any half-made edit.
  useEffect(() => { setEditing(null); }, [p.id]);

  const [treatNote, setTreatNote] = useState<string | null>(null);
  const prefs = (patch: { notifyBefore?: NotifyBefore | null; preferredCrewId?: string | null }) => act.run(async () => {
    await api(`/waitlist/property/${p.id}`, { method: "PUT", body: { notifyBefore: p.notifyBefore ?? null, preferredCrewId: p.preferredCrewId ?? null, ...patch } }); onSaved();
  });
  // A new assigned truck: when the property has work that could go with it (its packages, recurring and waiting-list
  // work orders), say how much and ask; otherwise it's set at once.
  const [truckAsk, setTruckAsk] = useState<{ crewId: string; counts: AssignCounts; ticks: { packages: boolean; series: boolean; waiting: boolean } } | null>(null);
  const setTruck = (crewId: string | null, ticks: { packages: boolean; series: boolean; waiting: boolean }) => act.run(async () => {
    await api("/trucks/assign-properties", { method: "POST", body: { crewId, propertyIds: [p.id], ...ticks } });
    setTruckAsk(null); onSaved();
  });
  const chooseTruck = (crewId: string | null) => act.run(async () => {
    if (!crewId) { await api("/trucks/assign-properties", { method: "POST", body: { crewId: null, propertyIds: [p.id] } }); setTruckAsk(null); onSaved(); return; }
    const counts = await api<AssignCounts>("/trucks/assign-properties/preview", { method: "POST", body: { crewId, propertyIds: [p.id] } });
    if (counts.packages + counts.series + counts.waiting === 0) { await api("/trucks/assign-properties", { method: "POST", body: { crewId, propertyIds: [p.id] } }); setTruckAsk(null); onSaved(); return; }
    setTruckAsk({ crewId, counts, ticks: { packages: true, series: true, waiting: true } });
  });
  const exempt = (on: boolean) => act.run(async () => { await api("/waitlist/card-exempt", { method: "PUT", body: { propertyId: p.id, exempt: on, reason: on ? reason : undefined } }); setExempting(false); setReason(""); onSaved(); });
  const set = (id: string, v: CustomValue | "") => setEditing((cur) => (cur ? followPropertyTotal(fields, cur, { ...cur, [id]: v }) : cur));

  return (
    <div className="card stack">
      <div className="row box-head">
        <h2 style={{ fontSize: 16, margin: 0 }}>Property Info</h2>
        <div className="row">
          {active && !editing && <button type="button" className="btn" data-edit-property title="Change anything about this property: its address, label, tags, sales tax rate, Map Code, sizes, Gate Code, notes and your own fields" onClick={startEdit}>Edit details</button>}
          {admin && !editing && <button type="button" className="btn" title="Add your own field to every property" onClick={() => setAdding(true)}><Icon name="plus" size={14} /> Add custom field</button>}
        </div>
        <BoxTools name="Property Info" />
      </div>
      <div className="info-split">
      <div className="info-main">
      <div className="grid prop-items pinfo-items">
        {/* The address: four boxes across the box while it's being changed. A new address gets a new map pin. */}
        <div className={`prop-item${editing ? " wide" : ""}`} aria-label="Service address" data-lkey="service-address">
          <div className="prop-label">Service Address</div>
          {editing ? (
            <div className="prop-address-edit">
              <input aria-label="Street" value={core.street} required autoComplete="off" onChange={(e) => setC({ street: e.target.value })} data-core="street" />
              <input aria-label="City" placeholder="City" value={core.city} onChange={(e) => setC({ city: e.target.value })} data-core="city" />
              <input aria-label="State" placeholder="ST" maxLength={2} value={core.state} onChange={(e) => setC({ state: e.target.value.toUpperCase() })} data-core="state" />
              <input aria-label="ZIP" placeholder="ZIP" inputMode="numeric" value={core.zip} onChange={(e) => setC({ zip: e.target.value })} data-core="zip" />
            </div>
          ) : (
            <div className="prop-value">{p.street}<div className="muted" style={{ fontSize: 13 }}>{[p.city, [p.state, p.zip].filter(Boolean).join(" ")].filter(Boolean).join(", ")}</div></div>
          )}
        </div>
        <div className="prop-item" aria-label="Label" data-lkey="label">
          <label className="prop-label" htmlFor={editing ? "prop-name" : undefined} title="A name for the property, shown under its address: Rental A, Clubhouse…">Label</label>
          {editing ? <input id="prop-name" value={core.name} maxLength={120} placeholder="Rental A, Clubhouse…" onChange={(e) => setC({ name: e.target.value })} data-core="name" />
            : <div className="prop-value" data-label-value>{p.name || <span className="muted">—</span>}</div>}
        </div>
        {/* Residential, Commercial, HOA, Rental…: the property's own type, from the company's Property Types list. */}
        <div className="prop-item" aria-label="Property type" data-lkey="property-type">
          <label className="prop-label" htmlFor={editing ? "prop-type" : undefined}>Property Type</label>
          {editing ? <PropertyTypeSelect id="prop-type" label={null} value={core.propertyType} onChange={(propertyType) => setC({ propertyType })} />
            : <div className="prop-value" data-prop-type>{p.propertyType || <span className="muted">—</span>}</div>}
        </div>
        {fields.map((f) => {
          const v = editing ? editing[f.id] : values[f.id];
          return (
            <div key={f.id} className={`prop-item${isNote(f) ? " wide prop-note" : ""}`} aria-label={f.name} data-note={isNote(f) ? f.builtin : undefined} data-lpinned={isNote(f) ? "1" : undefined}>
              <label className="prop-label" htmlFor={editing ? `cf-${f.id}` : undefined}>{f.name}</label>
              {editing ? <FieldInput f={f} value={v} onChange={(x) => set(f.id, x)} /> : isNote(f) ? (
                <div className="prop-value">{typeof v === "string" && v.trim() ? <NoteText text={v} /> : <span className="muted">—</span>}</div>
              ) : (
                <div className="prop-value">
                  {/* With automatic map codes on, no code means the pin is outside every outline (or there's no pin to go by). */}
                  {f.builtin === "mapCode" && autoCodes && !p.mapCode
                    ? <span className="badge warn" title={hasPin ? "Its pin is outside every map code's outline. Type a code to set one by hand, or stretch an outline over it (Settings → Map Codes)." : "It has no pin on the map, so no outline can place it. Set its pin under Pin Location."}>No MC</span>
                    : formatCustomValue(f, v) || <span className="muted">—</span>}
                  {f.builtin === "mapCode" && autoCodes && !p.mapCode && <div className="muted" style={{ fontSize: 12.5 }}>{hasPin ? "Outside every map code" : "Not on the map yet"}</div>}
                  {f.builtin === "mapCode" && p.mapCode && p.mapCodeManual && <span className="muted"> (set by hand)</span>}
                  {f.builtin === "mapCode" && p.mapCode && p.mapCodeManual && autoCodes && active && (
                    <div><button type="button" className="linkbtn" style={{ fontSize: 12.5 }} disabled={act.busy} title="Drop the code typed by hand and take the code of the outline its pin is in"
                      onClick={() => act.run(async () => { await api(`/properties/${p.id}/map-code/auto`, { method: "POST" }); onSaved(); })}>Back to automatic</button></div>
                  )}
                </div>
              )}
            </div>
          );
        })}
        {/* Tags and the sales tax rate: changed with the rest under Edit details. */}
        <div className={`prop-item${editing ? " wide" : ""}`} aria-label="Tags">
          {editing ? <TagPicker value={core.tagIds} onChange={(tagIds) => setC({ tagIds })} tags={tags} label="Tags" />
            : <><div className="prop-label">Tags</div><div className="prop-value"><TagChips ids={p.tagIds} tags={tags} />{!p.tagIds.length && <span className="muted">—</span>}</div></>}
        </div>
        <div className="prop-item" aria-label="Sales tax rate" data-lkey="sales-tax-rate">
          <label className="prop-label" htmlFor={editing ? "prop-tax" : undefined}>Sales Tax Rate</label>
          {editing ? <input id="prop-tax" inputMode="decimal" value={core.taxRate} placeholder={taxInUse ? `${taxInUse.value} (${taxInUse.from})` : "Blank: the customer's, else the company's"} onChange={(e) => setC({ taxRate: e.target.value })} data-core="taxRate" />
            : <div className="prop-value">{p.taxRate != null ? formatTaxRate(p.taxRate) : taxInUse ? <Inherited value={taxInUse.value} from={taxInUse.from} /> : <span className="muted">The customer&apos;s, else the company&apos;s</span>}</div>}
        </div>
        {editing && (
          <div className="prop-item wide prop-save" aria-label="Save details" data-lpinned="1">
            <ErrorBox error={save.error} />
            <div className="row">
              <button type="button" className="btn primary" disabled={save.busy || !core.street.trim()} onClick={() => save.run(async () => {
                // The fields first (every one is sent, so one that was emptied is cleared), then the address, label, tags
                // and tax rate on top of the property as the fields left it, so nothing just typed is undone.
                await api(`/custom-fields/values/property/${p.id}`, { method: "PUT", body: { values: Object.fromEntries(fields.map((f) => [f.id, editing[f.id] ?? ""])) } });
                if (JSON.stringify(core) !== JSON.stringify(coreOf(p))) {
                  const fresh = await api<any>(`/properties/${p.id}`);
                  await api(`/properties/${p.id}`, { method: "PUT", body: propertyBody({ ...propertyFormValue(fresh), ...core }) });
                }
                setEditing(null); onSaved();
              })}>{save.busy ? "Saving…" : "Save details"}</button>
              <button type="button" className="btn" onClick={() => setEditing(null)}>Cancel</button>
              <span className="muted" style={{ fontSize: 13 }}>Total ft follows the front, back and other sizes until you type your own. A new address gets a new map pin.</span>
            </div>
          </div>
        )}
        {/* data-lkey: these two were renamed; the key keeps their place in layouts saved under the old names. key: another property starts folded. */}
        <PanelCell key={`pin-${p.id}`} lkey="map" label="Pin Location" noun="Pin Location" has={hasPin} canAdd={active}>
          {(close, adding) => <PropertyMap property={p} canEdit={active} onChanged={onSaved} startFinding={adding} onCancel={close} />}
        </PanelCell>
        <PanelCell key={`image-${p.id}`} lkey="property-image" label="Measurement" noun="Measurement" has={!!p.measurementId} canAdd={active}>
          {(close, adding) => <PropertyImage property={p} canEdit={active} onChanged={onSaved} startPicking={adding} onCancel={close} />}
        </PanelCell>
        {/* data-lkey: it was called "Preferred crew"; the key keeps its place in layouts saved under that name. */}
        <div className="prop-item" aria-label="Assigned truck" data-lkey="Preferred crew">
          <label className="prop-label" htmlFor="prop-crew">Assigned truck</label>
          <select id="prop-crew" value={truckAsk?.crewId ?? p.preferredCrewId ?? ""} disabled={act.busy} onChange={(e) => chooseTruck(e.target.value || null)}>
            <option value="">None</option>
            {(crews.data ?? []).map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
          </select>
          <span className="muted prop-hint">New work orders, packages and recurring work orders here start on it.</span>
          {truckAsk && (
            <div className="at-ask" role="group" aria-label="Also move this property's work">
              <MoveWorkTicks counts={truckAsk.counts} truckName={crews.data?.find((c) => c.id === truckAsk.crewId)?.name ?? "the truck"} ticks={truckAsk.ticks} setTicks={(t) => setTruckAsk({ ...truckAsk, ticks: t })} />
              <div className="row" style={{ gap: 8 }}>
                <button type="button" className="btn primary" disabled={act.busy} onClick={() => setTruck(truckAsk.crewId, truckAsk.ticks)}>Save</button>
                <button type="button" className="btn" disabled={act.busy} onClick={() => setTruck(truckAsk.crewId, { packages: false, series: false, waiting: false })}>Just the property</button>
                <button type="button" className="linkbtn" onClick={() => setTruckAsk(null)}>Cancel</button>
              </div>
            </div>
          )}
        </div>
        <div className="prop-item" aria-label="Pre Visit Notification">
          <label className="prop-label" htmlFor="prop-notify">Pre Visit Notification</label>
          <select id="prop-notify" value={p.notifyBefore ?? ""} disabled={act.busy} onChange={(e) => prefs({ notifyBefore: (e.target.value || null) as NotifyBefore | null })}>
            <option value="">Same as the customer{billTo?.notifyBefore ? ` (${NOTIFY_BEFORE_LABELS[billTo.notifyBefore]})` : ""}</option>
            {NOTIFY_BEFORE.map((x) => <option key={x} value={x}>{NOTIFY_BEFORE_LABELS[x]}</option>)}
          </select>
        </div>
        {/* The master for the whole-lawn services here; a package, the package or the service can still say otherwise. */}
        <div className="prop-item" aria-label="Where to treat">
          <label className="prop-label" htmlFor="prop-treat" title="Where every entire-lawn service is done at this property, unless the customer's package, the package or the service says otherwise">Where to treat</label>
          <select id="prop-treat" value={p.lawnArea ?? "whole"} disabled={act.busy}
            onChange={(e) => act.run(async () => {
              const r = await api<{ workOrders: number }>(`/properties/${p.id}/lawn-area`, { method: "PUT", body: { lawnArea: e.target.value } });
              setTreatNote(r.workOrders ? `${r.workOrders} upcoming work order${r.workOrders === 1 ? "" : "s"} here now follow${r.workOrders === 1 ? "s" : ""} it. Work already started, and lines set by hand, were left alone.` : "No upcoming work orders here needed changing.");
              onSaved();
            })}>
            {PROPERTY_TREAT.map((x) => <option key={x} value={x}>{PROPERTY_TREAT_LABELS[x]}</option>)}
          </select>
          {((p.lawnArea === "front" && p.frontSqFt == null) || (p.lawnArea === "back" && p.backSqFt == null)) && (
            <span className="badge warn" role="status">No {p.lawnArea === "front" ? "Front" : "Back"} Lawn ft on file: lines here can&apos;t be priced from it. Fill it in with Edit details.</span>
          )}
          {treatNote && <span className="muted prop-hint" role="status">{treatNote}</span>}
          <span className="muted prop-hint">
            {p.lawnArea === "partial" ? "Priced from the total; the tech is told to read the notes for where."
              : p.lawnArea === "front" || p.lawnArea === "back" ? `Priced from and done on the ${p.lawnArea} yard only. A package or service for another part of the yard (flea & tick in the back) still goes there.`
              : "Every entire-lawn service here. A customer's package, a package or a service can still say otherwise."}
          </span>
        </div>
        {/* data-lkey: it was called "After a chemical application"; the key keeps its place in layouts saved under that name. */}
        <div className="prop-item" aria-label="Chemical Notice" data-lkey="After a chemical application">
          <label className="prop-label" htmlFor="prop-chem" title="How the customer hears after a chemical application here">Chemical Notice</label>
          <select id="prop-chem" value={p.chemicalNotice ?? "none"} disabled={act.busy}
            onChange={(e) => act.run(async () => { await api(`/properties/${p.id}/chemical-notice`, { method: "PUT", body: { chemicalNotice: e.target.value } }); onSaved(); })}>
            {NOTICE_CHANNELS.map((c) => <option key={c} value={c}>{NOTICE_CHANNEL_LABELS[c]}</option>)}
          </select>
        </div>
        {/* How this property pays: the customer's way unless it has its own, and the card it pays with. */}
        <PropertyPaymentFields propertyId={p.id} customerId={billTo?.customerId ?? null} preferredPayment={p.preferredPayment ?? null}
          customerPreferred={billTo?.preferredPayment ?? null} paymentMethodId={p.paymentMethodId ?? null}
          billingEmail={p.billingEmail ?? null} customerBillEmail={billTo?.billingEmail?.trim() || billTo?.email?.trim() || null} onSaved={onSaved} />
        {/* A cell like the rest; across the whole box while it has more to say (the warning, or the reason being typed). */}
        <div className={`prop-item${p.needsCard || exempting ? " wide" : ""}`} aria-label="Card on file">
          <div className="prop-label">Card on File</div>
          {/* The requirement is on and nothing on file covers this property: its work can't be scheduled yet. */}
          {p.needsCard && (
            <div className="notice warn" role="status" style={{ margin: "0 0 6px" }}>
              <span className="badge warn">Needs card on file</span> {p.needsCard}. Add one under Payment methods on the customer&apos;s page, pick it as this property&apos;s card above, or turn the requirement off for this property below.
            </div>
          )}
          <CardExemptToggle what="property" on={!!p.cardExemptAt} reason={p.cardExemptReason ?? ""} placeholder="Why (e.g. commercial account, net 30)" busy={act.busy}
            exempting={exempting} setExempting={setExempting} draft={reason} setDraft={setReason} onSave={exempt} label="Don't require one" />
        </div>
      </div>
      <ErrorBox error={act.error} />
      </div>
      {aside}
      </div>
      {adding && <NewFieldModal appliesTo="property" onClose={() => setAdding(false)} onSaved={() => { setAdding(false); fieldsChanged(); }} />}
    </div>
  );
}
