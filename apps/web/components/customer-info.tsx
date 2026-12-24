"use client";
import { useEffect, useRef, useState, type ReactNode } from "react";
import {
  CONTACT_LABELS, CONTACT_METHODS, CUSTOMER_KINDS, CUSTOMER_KIND_LABELS, DELIVERY_LABELS, DELIVERY_METHODS, NOTIFY_BEFORE, NOTIFY_BEFORE_LABELS,
  formatAddress, formatCustomValue, formatPhone, formatPhoneTyping,
  type ContactMethod, type CustomFieldDef, type CustomValue, type CustomerKind, type DeliveryMethod, type NotifyBefore,
} from "@crewdesk/shared";
import { api, fmtDate } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { TO_BIN } from "@/lib/bin";
import { useAction, useApi } from "@/lib/hooks";
import { Inherited, termsWords, usualTax, usualTaxWords, useUsualBilling } from "@/lib/inherited";
import { TextPerson, TextsAgreed } from "./contact-texting";
import { FieldInput, NewFieldModal, fieldsChanged, useCustomFields } from "./custom-fields";
import { Icon } from "./icons";
import { Inline, InlineItem, InlineTags, type Undo } from "./inline-edit";
import { useMenus } from "./menu-select";
import { AutopayToggle, PreferredPaymentSelect } from "./payment-methods";
import { ErrorBox } from "./ui";
import { CardExemptToggle } from "./waitlist";

/** An email that, in a narrow cell, wraps after the @ rather than in the middle of a word (nothing extra is copied). */
const wrapEmail = (email: string) => { const at = email.indexOf("@"); return at < 0 ? email : <>{email.slice(0, at + 1)}<wbr />{email.slice(at + 1)}</>; };
const ten = (v: unknown) => String(v ?? "").replace(/\D/g, "").slice(-10);

type Contact = { id?: string; name: string; relation: string; phone: string; otherPhone: string; email: string; getsInvoices: boolean; notify: boolean };
const contactDraft = (k?: any): Contact => ({
  id: k?.id, name: k?.name ?? "", relation: k?.relation ?? "", phone: k?.phone ?? "", otherPhone: k?.otherPhone ?? "", email: k?.email ?? "",
  getsInvoices: !!k?.getsInvoices, notify: !!k?.notify,
});

/**
 * Customer Info (was Main Info): everything about the customer, and the one place to change it. Every detail is one
 * item in one grid, so the layout editor can move or hide each. There is no Edit and no Save: click a value and it
 * becomes a box to type in, and that one change is saved when you leave it (see inline-edit). A name and a billing
 * address each save as one change; the ticks, menus and the card switch save as soon as they're changed. Each save
 * names what changed, so the server makes it on the customer as they stand: never the whole customer.
 * `editAsk`: bumped elsewhere on the page (Invoice Settings' Change) to bring this box and its invoice boxes up.
 */
export function CustomerInfoBox({ customer: c, tags, more, setMore, onSaved, aside, editAsk = 0 }: {
  customer: any; tags: any[]; more: boolean; setMore: (v: boolean) => void; onSaved: () => unknown;
  /** Their account, at the box's right. */ aside?: ReactNode; editAsk?: number;
}) {
  const sources = useMenus().leadSources;
  const { can } = useAuth();
  const admin = can("admin");
  const act = useAction();
  const fieldList = useCustomFields("customer");
  const textingOn = !!useApi<{ connected: boolean }>("/texting/settings").data?.connected;
  const fields: CustomFieldDef[] = fieldList.data ?? [];
  const [addingField, setAddingField] = useState(false);
  const [addingContact, setAddingContact] = useState(false);
  const [reason, setReason] = useState("");
  const [exempting, setExempting] = useState(false);
  const person = [c.title, c.firstName, c.lastName].filter(Boolean).join(" ");
  const active = c.status !== "cancelled";
  const business = c.kind !== "residential";
  const boxRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!editAsk) return;
    setMore(true);
    boxRef.current?.scrollIntoView({ behavior: "smooth", block: "start" });
  }, [editAsk]); // eslint-disable-line react-hooks/exhaustive-deps

  /** One change to the boxes named, made on the customer as they stand. Gives back how to undo it. */
  const change = async (patch: Record<string, unknown>): Promise<Undo> => {
    const r = await api<{ was: Record<string, unknown> }>(`/customers/${c.id}/quick`, { method: "PUT", body: { change: patch } });
    return () => api(`/customers/${c.id}/quick`, { method: "PUT", body: { change: r.was } });
  };
  /** One of the company's own fields: the others keep their values. */
  const customValue = async (id: string, v: unknown): Promise<Undo> => {
    const old = c.custom?.[id] ?? "";
    await api(`/custom-fields/values/customer/${c.id}`, { method: "PUT", body: { values: { [id]: v } } });
    return () => api(`/custom-fields/values/customer/${c.id}`, { method: "PUT", body: { values: { [id]: old } } });
  };

  /** A detail with one box to type in. */
  const box = (label: string, key: string, view: ReactNode, o: { value?: string; props?: Record<string, unknown>; phone?: boolean; ask?: (v: string) => string | null; hint?: ReactNode; wide?: boolean } = {}) => (
    <InlineItem key={key} label={label} name={key} canEdit={active} wide={o.wide} value={{ [key]: o.value ?? c[key] ?? "" } as Record<string, string>} view={view} onSaved={onSaved} hint={o.hint}
      save={(d) => change(d)} ask={o.ask ? (d) => o.ask!(String(d[key] ?? "")) : undefined}>
      {(d, set) => <input aria-label={label} autoComplete="off" value={d[key] ?? ""} onChange={(e) => set({ [key]: o.phone ? formatPhoneTyping(e.target.value) : e.target.value })} {...(o.phone ? { type: "tel" } : {})} {...o.props} />}
    </InlineItem>
  );
  /** A detail that only shows. */
  const shown = (label: string, view: ReactNode) => (
    <div key={label} className="prop-item" aria-label={label}><div className="prop-label">{label}</div><div className="prop-value">{view || <span className="muted">—</span>}</div></div>
  );

  // Each tick saves by itself: the server changes that one box on the record as it stands (not on the copy this page
  // loaded) and answers with what is now saved, shown here at once, with "Saved" or the reason it wasn't under the boxes.
  const [ticked, setTicked] = useState<{ delivery: DeliveryMethod[]; contact: ContactMethod[] } | null>(null);
  const [tickNote, setTickNote] = useState<{ what: "delivery" | "contact"; ok: boolean; text: string } | null>(null);
  const [ticking, setTicking] = useState(false);
  const savedKey = `${(c.delivery ?? []).join()}|${(c.preferredContact ?? []).join()}`;
  useEffect(() => { setTicked(null); }, [savedKey]);
  useEffect(() => {
    if (!tickNote?.ok) return;
    const t = setTimeout(() => setTickNote(null), 6000);
    return () => clearTimeout(t);
  }, [tickNote]);
  const tick = async (what: "delivery" | "contact", method: string, on: boolean) => {
    setTicking(true); setTickNote(null);
    try {
      const r = await api<{ delivery: DeliveryMethod[]; preferredContact: ContactMethod[] }>(`/customers/${c.id}/quick`, { method: "PUT", body: what === "delivery" ? { delivery: { method, on } } : { preferredContact: { method, on } } });
      setTicked({ delivery: r.delivery, contact: r.preferredContact });
      setTickNote({ what, ok: true, text: "Saved" });
      onSaved();
    } catch (e) {
      setTickNote({ what, ok: false, text: (e as Error).message });
    } finally { setTicking(false); }
  };
  const tickNoteFor = (what: "delivery" | "contact") => tickNote?.what === what && (tickNote.ok
    ? <div className="tick-saved" data-tick-note role="status">✓ Saved</div>
    : <div className="error" data-tick-note role="alert">Not saved: {tickNote.text}</div>);
  const delivery: DeliveryMethod[] = ticked?.delivery ?? c.delivery;
  // Preferred contact works the same way; nothing ticked means messages go the way their invoices do.
  const contact: string[] = (ticked?.contact ?? c.preferredContact) ?? [];
  const notify = (v: NotifyBefore) => act.run(async () => { await api(`/waitlist/customer/${c.id}`, { method: "PUT", body: { notifyBefore: v } }); onSaved(); });
  // The company's usual terms and tax rate: shown in the fields left blank, which use them.
  const usual = useUsualBilling();
  const exempt = (on: boolean) => act.run(async () => {
    await api("/waitlist/card-exempt", { method: "PUT", body: { customerId: c.id, exempt: on, reason: on ? reason : undefined } });
    setExempting(false); setReason(""); onSaved();
  });
  const agreedToTexts = !!(c.textOffersAt || c.textServiceAt);

  /** One other contact, as its row reads and as it is changed (its boxes save together when the row is left). */
  const contactBoxes = (d: Contact, set: (p: Partial<Contact>) => void, removable?: () => void) => (
    <div className="cinfo-contact">
      <input aria-label="Contact name" placeholder="Name" autoComplete="off" value={d.name} onChange={(e) => set({ name: e.target.value })} />
      <input aria-label="Relation" placeholder="Relation (e.g. Spouse)" value={d.relation} onChange={(e) => set({ relation: e.target.value })} />
      <input type="tel" aria-label="Contact cell phone" placeholder="Cell phone" autoComplete="off" value={d.phone} onChange={(e) => set({ phone: formatPhoneTyping(e.target.value) })} />
      <input type="tel" aria-label="Contact other phone" placeholder="Other phone" autoComplete="off" value={d.otherPhone} onChange={(e) => set({ otherPhone: formatPhoneTyping(e.target.value) })} />
      <input type="email" aria-label="Contact email" placeholder="Email" autoComplete="off" value={d.email} onChange={(e) => set({ email: e.target.value })} />
      <label className="check"><input type="checkbox" checked={d.getsInvoices} onChange={(e) => set({ getsInvoices: e.target.checked })} /> Copy on invoices</label>
      <label className="check" title="Reminders before a visit, On my way and the other service notifications the customer gets: by text to their cell phone (once they've agreed to texts), else by email"><input type="checkbox" checked={d.notify} onChange={(e) => set({ notify: e.target.checked })} /> Service notifications</label>
      {removable && <button type="button" className="btn" onClick={removable}>Remove</button>}
    </div>
  );
  const contactBody = ({ id: _id, ...k }: Contact) => Object.fromEntries(Object.entries(k).filter(([, v]) => v !== ""));

  return (
    // data-lkey: it was called Main Info; the key keeps its place in layouts saved under that name.
    <div className="card stack" data-lkey="Main Info" ref={boxRef}>
      <div className="row" style={{ justifyContent: "space-between" }}>
        <h2 className="cp-h">Customer Info</h2>
        <div className="row">
          {admin && <button type="button" className="btn no-print" title="Add your own field to every customer" onClick={() => setAddingField(true)}><Icon name="plus" size={14} /> Add custom field</button>}
        </div>
      </div>
      {active && <p className="muted no-print inline-how" data-inline-how>Click anything here to change it. It saves by itself when you click away or press Enter; Esc puts back what was there.</p>}
      <div className="info-split">
      <div className="info-main">
      {/* key: another customer opened in the same box starts with nothing half-typed. */}
      <div className="grid prop-items cinfo-items" key={c.id}>
        {/* What kind of client they are (a person, a business or an HOA); a property's own type is its Property Type. */}
        <InlineItem label="Customer type" name="kind" canEdit={active} value={{ kind: c.kind as string, companyName: (c.companyName ?? "") as string }} view={CUSTOMER_KIND_LABELS[c.kind as CustomerKind] ?? c.kind} onSaved={onSaved}
          save={(d) => change(d)} hint={!c.companyName ? "A business or an HOA needs its name." : undefined}>
          {(d, set, ctl) => (
            <>
              <select aria-label="Customer type" value={d.kind} onChange={(e) => {
                const next = { ...d, kind: e.target.value };
                set(next);
                // A person, or a business that already has its name: nothing more to ask, so it's saved now.
                if (next.kind === "residential" || next.companyName.trim()) ctl.commit(next);
              }}>
                {CUSTOMER_KINDS.map((k) => <option key={k} value={k}>{CUSTOMER_KIND_LABELS[k]}</option>)}
              </select>
              {d.kind !== "residential" && !String(c.companyName ?? "").trim() && (
                <input aria-label={d.kind === "hoa" ? "HOA name" : "Company name"} placeholder={d.kind === "hoa" ? "HOA name" : "Company name"} autoFocus value={d.companyName} onChange={(e) => set({ companyName: e.target.value })} />
              )}
            </>
          )}
        </InlineItem>
        {business
          ? box(c.kind === "hoa" ? "HOA name" : "Company name", "companyName", c.companyName)
          : c.companyName && box("Company", "companyName", c.companyName, { props: { placeholder: "Optional" } })}
        {/* A lead becomes a customer here (or when they accept an estimate). */}
        {c.status === "lead" && (
          <InlineItem label="Status" name="status" canEdit value={{ status: "lead" as string }} view="Lead (hasn't bought yet)" onSaved={onSaved} save={(d) => change(d)}
            ask={() => `Make ${c.name} a customer? Their properties here become Active. If they have a cell phone, offers by text are ticked, as when a lead accepts an estimate.`}>
            {(d, set, ctl) => (
              <select aria-label="Status" value={d.status} data-customer-status onChange={(e) => { const next = { status: e.target.value }; set(next); ctl.commit(next); }}>
                <option value="lead">Lead (hasn&apos;t bought yet)</option>
                <option value="active">Active customer</option>
              </select>
            )}
          </InlineItem>
        )}
        <InlineItem label={business ? "Contact" : "Name"} name="name" canEdit={active} wideOpen value={{ title: (c.title ?? "") as string, firstName: (c.firstName ?? "") as string, lastName: (c.lastName ?? "") as string }}
          view={person} onSaved={onSaved} save={(d) => change(d)}>
          {(d, set) => (
            <div className="row nowrap" style={{ gap: 6 }}>
              <input aria-label="Title" placeholder="Title" maxLength={20} style={{ maxWidth: 70 }} value={d.title} onChange={(e) => set({ title: e.target.value })} />
              <input aria-label="First name" placeholder="First" autoComplete="off" value={d.firstName} onChange={(e) => set({ firstName: e.target.value })} />
              <input aria-label="Last name" placeholder="Last" autoComplete="off" value={d.lastName} onChange={(e) => set({ lastName: e.target.value })} />
            </div>
          )}
        </InlineItem>
        {box("Cell Phone", "phone", c.phone ? (
          <>
            <a href={`tel:${c.phone}`}>{formatPhone(c.phone)}</a>
            <div className="people-texts"><TextsAgreed who={person || c.name} at={c.textServiceAt} optedOut={c.textOptOutAt} cell={c.phone || c.altPhone} path={`/texting/customers/${c.id}/service`} onChanged={onSaved} /></div>
          </>
        ) : null, {
          phone: true,
          // The agreement was given for one number: a different one has none behind it.
          ask: (v) => (agreedToTexts && ten(v) !== ten(c.phone)
            ? `${person || c.name} agreed to texts on ${formatPhone(c.phone)}. The agreement was for that number, so it ends with this change, and they would need to agree again on the new one. Change the cell phone?`
            : null),
        })}
        {box("Other Phone", "altPhone", c.altPhone ? <a href={`tel:${c.altPhone}`}>{formatPhone(c.altPhone)}</a> : null, { phone: true })}
        {box("Email", "email", c.email ? <a href={`mailto:${c.email}`}>{wrapEmail(c.email)}</a> : null, { props: { type: "email" } })}
        {/* Invoices, receipts and billing notices go here; blank: their email. A property can have its own (Property Info). */}
        {box("Bill to email", "billingEmail", c.billingEmail ? <a href={`mailto:${c.billingEmail}`}>{wrapEmail(c.billingEmail)}</a> : c.email ? <Inherited value={<a href={`mailto:${c.email}`}>{wrapEmail(c.email)}</a>} from="same as email" below /> : null,
          { props: { type: "email", placeholder: c.email ? `${c.email} (same as email)` : "Same as email" } })}
        <InlineItem label="Billing address" name="billingAddress" canEdit={active} wide onSaved={onSaved} save={(d) => change(d)}
          value={{ billingStreet: (c.billingStreet ?? "") as string, billingCity: (c.billingCity ?? "") as string, billingState: (c.billingState ?? "") as string, billingZip: (c.billingZip ?? "") as string }}
          view={formatAddress({ street: c.billingStreet, city: c.billingCity, state: c.billingState, zip: c.billingZip })}>
          {(d, set) => (
            <div className="stack" style={{ gap: 6 }}>
              <input aria-label="Billing street" placeholder="Street" value={d.billingStreet} onChange={(e) => set({ billingStreet: e.target.value })} />
              <div className="row nowrap" style={{ gap: 6 }}>
                <input aria-label="City" placeholder="City" value={d.billingCity} onChange={(e) => set({ billingCity: e.target.value })} />
                <input aria-label="State" placeholder="ST" maxLength={2} style={{ maxWidth: 60 }} value={d.billingState} onChange={(e) => set({ billingState: e.target.value.toUpperCase() })} />
                <input aria-label="ZIP" placeholder="ZIP" inputMode="numeric" style={{ maxWidth: 90 }} value={d.billingZip} onChange={(e) => set({ billingZip: e.target.value })} />
              </div>
            </div>
          )}
        </InlineItem>
        <InlineTags ids={c.tagIds} tags={tags} canEdit={active} onSaved={onSaved} toggle={(id, on) => api(`/customers/${c.id}/quick`, { method: "PUT", body: { tag: { id, on } } })} />
        <div className="prop-item" aria-label="Preferred payment">
          <div className="prop-label">Preferred payment</div>
          <PreferredPaymentSelect customerId={c.id} value={c.preferredPayment} onSaved={onSaved} />
          {/* The same switch as in Cards & Bank Accounts on File: either one turns autopay on or off. */}
          <AutopayToggle customerId={c.id} />
        </div>
        <div className="prop-item" aria-label="Invoice delivery">
          <div className="prop-label">Invoice delivery</div>
          <div className="row" style={{ gap: 12 }}>
            {DELIVERY_METHODS.map((m) => (
              <label key={m} className="check"><input type="checkbox" disabled={ticking || act.busy || !active} checked={delivery.includes(m)} onChange={(e) => void tick("delivery", m, e.target.checked)} /> {DELIVERY_LABELS[m]}</label>
            ))}
          </div>
          {tickNoteFor("delivery")}
        </div>
        <div className="prop-item" aria-label="Preferred contact">
          <div className="prop-label" title="How they'd rather hear from you about anything that isn't an invoice or estimate. Automations with a &quot;Message Customer&quot; step and the Set up autopay link follow it.">Preferred contact</div>
          <div className="row" style={{ gap: 12, flexWrap: "wrap" }}>
            {CONTACT_METHODS.map((m) => (
              <label key={m} className="check"><input type="checkbox" disabled={ticking || act.busy || !active} checked={contact.includes(m)} onChange={(e) => void tick("contact", m, e.target.checked)} /> {CONTACT_LABELS[m]}</label>
            ))}
          </div>
          {tickNoteFor("contact")}
          {!contact.length && <div className="muted" style={{ fontSize: 13 }}>Nothing ticked: as their invoices are sent.</div>}
        </div>
        <div className="prop-item" aria-label="Pre Visit Notification">
          <label className="prop-label" htmlFor="cust-notify">Pre Visit Notification</label>
          <select id="cust-notify" value={c.notifyBefore ?? "none"} disabled={act.busy} onChange={(e) => notify(e.target.value as NotifyBefore)}>
            {NOTIFY_BEFORE.map((n) => <option key={n} value={n}>{NOTIFY_BEFORE_LABELS[n]}</option>)}
          </select>
        </div>
        <div className="prop-item wide" aria-label="Card on file">
          <CardExemptToggle what="customer" on={!!c.cardExemptAt} reason={c.cardExemptReason ?? ""} placeholder="Why (e.g. net 30, pays by check)" busy={act.busy}
            exempting={exempting} setExempting={setExempting} draft={reason} setDraft={setReason} onSave={exempt} />
        </div>
        {/* The company's own fields for customers: each is one value, saved by itself. */}
        {fields.map((f) => (
          <InlineItem key={f.id} label={f.name} name={`cf-${f.id}`} canEdit={active} value={{ v: (c.custom?.[f.id] ?? "") as CustomValue | "" }} view={formatCustomValue(f, c.custom?.[f.id])} onSaved={onSaved}
            save={(_, d) => customValue(f.id, d.v)}>
            {(d, set, ctl) => <FieldInput f={f} value={d.v === "" ? undefined : d.v} onChange={(v) => { set({ v }); if (f.type === "checkbox" || f.type === "select") ctl.commit({ v }); }} />}
          </InlineItem>
        ))}
        {/* Spouse, property manager, accounts payable: each is its own row, saved by itself when the row is left. */}
        <div className="prop-item wide" aria-label="Other contacts">
          <div className="prop-label">Other contacts <span className="muted">(spouse, property manager, accounts payable)</span></div>
          {c.contacts.length > 0 && (
            <ul className="plain-list cinfo-contacts">
              {c.contacts.map((k: any) => (
                <li key={k.id} data-contact={k.name}>
                  <Inline label={`contact ${k.name}`} canEdit={active} value={contactDraft(k)} onSaved={onSaved}
                    save={async (_, d) => { await api(`/customers/${c.id}/contacts/${k.id}`, { method: "PUT", body: contactBody(d) }); }}
                    ask={(ch) => (k.textServiceAt && "phone" in ch && ten(ch.phone) !== ten(k.phone)
                      ? `${k.name} agreed to texts on ${formatPhone(k.phone)}. The agreement was for that number, so it ends with this change. Change the cell phone?` : null)}
                    view={(
                      <>
                        <strong>{k.name}</strong>{k.relation && <span className="muted"> · {k.relation}</span>}{k.getsInvoices && <span className="badge" style={{ marginLeft: 6 }}>gets invoices</span>}
                        {k.notify && <span className="badge ok" style={{ marginLeft: 6 }} title="Gets the customer's service notifications: by text to their cell phone once they've agreed to texts, else by email">Service notifications</span>}
                        {(k.email || k.phone || k.otherPhone) && (
                          <div className="muted">
                            {[
                              k.phone && <span key="c">Cell <a href={`tel:${k.phone}`}>{formatPhone(k.phone)}</a></span>,
                              k.otherPhone && <span key="o">Other <a href={`tel:${k.otherPhone}`}>{formatPhone(k.otherPhone)}</a></span>,
                              k.email && <a key="e" href={`mailto:${k.email}`}>{k.email}</a>,
                            ].filter(Boolean).flatMap((x, i) => (i ? [" · ", x] : [x]))}
                          </div>
                        )}
                      </>
                    )}>
                    {(d, set, ctl) => contactBoxes(d, set, () => {
                      if (!confirm(`Remove ${k.name} from ${c.name}'s contacts? ${TO_BIN}`)) return;
                      ctl.cancel();
                      void act.run(async () => { await api(`/customers/${c.id}/contacts/${k.id}`, { method: "DELETE" }); await onSaved(); });
                    })}
                  </Inline>
                  <div className="row people-texts">
                    <TextsAgreed who={k.name} at={k.textServiceAt} optedOut={k.textOptOutAt} cell={k.phone} path={`/texting/customers/${c.id}/contacts/${k.id}/service`} onChanged={onSaved} />
                    {textingOn && k.phone && !k.textOptOutAt && <TextPerson customerId={c.id} phone={k.phone} who={k.name} />}
                  </div>
                </li>
              ))}
            </ul>
          )}
          {!c.contacts.length && !addingContact && <div className="prop-value"><span className="muted">None</span></div>}
          {addingContact && (
            <Inline label="new contact" startOpen value={contactDraft()} onSaved={onSaved} onClose={() => setAddingContact(false)} view={null}
              hint="Type their name and anything else you have. It's added when you click away or press Enter; Esc leaves it out."
              save={async (_, d) => { await api(`/customers/${c.id}/contacts`, { method: "POST", body: contactBody(d) }); }}>
              {(d, set) => contactBoxes(d, set)}
            </Inline>
          )}
          {active && !addingContact && <div><button type="button" className="btn no-print" data-add-contact onClick={() => setAddingContact(true)}>Add a contact</button></div>}
        </div>
        {more && (
          <>
            {shown("Customer #", String(c.number))}
            {!business && !c.companyName && box("Company", "companyName", null, { props: { placeholder: "Optional" } })}
            {box("County", "county", c.county, { props: { maxLength: 60 } })}
            <InlineItem label="Heard about us" name="source" canEdit={active} value={{ source: (c.source ?? "") as string }} view={c.source} onSaved={onSaved} save={(d) => change(d)}>
              {(d, set) => (
                <>
                  <input aria-label="Heard about us" list="info-lead-sources" value={d.source} onChange={(e) => set({ source: e.target.value })} />
                  <datalist id="info-lead-sources">{sources.map((x) => <option key={x} value={x} />)}</datalist>
                </>
              )}
            </InlineItem>
            {shown("Customer since", fmtDate(c.createdAt))}
            <InlineItem label="Tax exempt" name="taxExempt" canEdit={active} value={{ taxExempt: !!c.taxExempt, taxExemptNumber: (c.taxExemptNumber ?? "") as string }} onSaved={onSaved} save={(d) => change(d)}
              view={c.taxExempt ? `Yes${c.taxExemptNumber ? ` (${c.taxExemptNumber})` : ""}` : "No"}>
              {(d, set, ctl) => (
                <div className="stack" style={{ gap: 6 }}>
                  <label className="check"><input type="checkbox" checked={d.taxExempt} onChange={(e) => { const next = { ...d, taxExempt: e.target.checked }; set(next); if (!next.taxExempt) ctl.commit(next); }} /> Tax exempt</label>
                  {d.taxExempt && <input aria-label="Exemption certificate number" placeholder="Certificate # (optional)" maxLength={60} value={d.taxExemptNumber} onChange={(e) => set({ taxExemptNumber: e.target.value })} />}
                </div>
              )}
            </InlineItem>
            {box("Discount", "discountPercent", c.discountPercent ? `${c.discountPercent}%` : "None", { value: c.discountPercent ? String(c.discountPercent) : "", props: { inputMode: "decimal", placeholder: "0", "aria-label": "Discount %" } })}
            {/* Their own rate, when they aren't exempt (blank: the property's, else the company's). */}
            {!c.taxExempt && box("Sales tax rate", "taxRate", c.taxRate != null ? `${c.taxRate}%` : usual ? <Inherited {...usualTax(usual)} /> : <span className="muted">The usual rate</span>,
              { value: c.taxRate != null ? String(c.taxRate) : "", props: { inputMode: "decimal", placeholder: usual ? usualTaxWords(usual) : "Blank: your usual rate", "aria-label": "Their own tax rate (%)" } })}
            {box("Days to pay", "termsDays", c.termsDays != null ? termsWords(c.termsDays) : usual ? <Inherited value={termsWords(usual.termsDays)} from="your usual terms" /> : <span className="muted">Your usual terms</span>,
              { value: c.termsDays != null ? String(c.termsDays) : "", props: { inputMode: "numeric", placeholder: usual ? `${termsWords(usual.termsDays)} (your usual terms)` : "Blank: your usual terms" } })}
            <InlineItem label="PO number" name="poRequired" canEdit={active} value={{ poRequired: !!c.poRequired }} view={c.poRequired ? "Needed on every invoice" : "Not needed"} onSaved={onSaved} save={(d) => change(d)}>
              {(d, set, ctl) => (
                <label className="check"><input type="checkbox" checked={d.poRequired} onChange={(e) => { const next = { poRequired: e.target.checked }; set(next); ctl.commit(next); }} /> Needs a PO number on invoices</label>
              )}
            </InlineItem>
            <InlineItem label="Notes on invoices" name="invoiceNotes" canEdit={active} wideOpen wide={(c.invoiceNotes ?? "").length > 60} value={{ invoiceNotes: (c.invoiceNotes ?? "") as string }} onSaved={onSaved} save={(d) => change(d)}
              view={c.invoiceNotes ? <span style={{ whiteSpace: "pre-wrap" }}>{c.invoiceNotes}</span> : null} hint="Ctrl+Enter saves; so does clicking away.">
              {(d, set) => <textarea aria-label="Notes on invoices" rows={2} maxLength={2000} value={d.invoiceNotes} placeholder="e.g. Gate code 1234. Bill to the HOA office." onChange={(e) => set({ invoiceNotes: e.target.value })} />}
            </InlineItem>
          </>
        )}
      </div>
      <ErrorBox error={act.error} />
      <div><button type="button" className="btn no-print" onClick={() => setMore(!more)}>{more ? "Show less" : "Show more"}</button></div>
      </div>
      {aside}
      </div>
      {addingField && <NewFieldModal appliesTo="customer" onClose={() => setAddingField(false)} onSaved={() => { setAddingField(false); fieldsChanged(); }} />}
    </div>
  );
}
