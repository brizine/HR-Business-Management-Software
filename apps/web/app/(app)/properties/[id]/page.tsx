"use client";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { use, useState } from "react";
import { PROPERTY_ROLE_LABELS, formatAddress, formatPhone, statusWord, type PropertyRole } from "@crewdesk/shared";
import { api, fmtDate } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { useAction, useApi } from "@/lib/hooks";
import { LinkedTodos } from "@/components/todos";
import { LinkedVisits } from "@/components/visits";
import { Badge, ErrorBox, PageHead } from "@/components/ui";
import { CancelForm, CustomerPicker, PropertyFields, propertyBody, propertyFormValue, useTags } from "@/components/customers";
import { CreditForm } from "@/components/credits";
import { PropertyBox } from "@/components/property-box";
import { AccountPanel, ReachButtons } from "@/components/customer-page";
import { Popover } from "@/components/customer-list";
import { Icon } from "@/components/icons";
import { AddPaymentModal } from "@/components/add-payment";
import { CopyPhones, EmailComposer } from "@/components/customer-messages";
import { NewEmailCard } from "@/components/email-replies";
import { ContactForm, ContactRow, PastContact, type PropertyContact } from "@/components/property-contacts";

export default function PropertyDetail({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params);
  const { can } = useAuth();
  const router = useRouter();
  const { tags } = useTags();
  const property = useApi<any>(`/properties/${id}`);
  const [editing, setEditing] = useState(false);
  const [cancelling, setCancelling] = useState(false);
  const [assigning, setAssigning] = useState(false);
  const [addingContact, setAddingContact] = useState(false);
  const [showPast, setShowPast] = useState(false);
  const [crediting, setCrediting] = useState(false);
  const [creditNote, setCreditNote] = useState<string | null>(null);
  const [open, setOpen] = useState<string | null>(null);
  const [panel, setPanel] = useState<null | "email" | "template" | "text">(null);
  const [paying, setPaying] = useState(false);
  // Bumped after a payment or credit from the top, so the account panel shows it.
  const [acctVersion, setAcctVersion] = useState(0);
  const texting = useApi<{ connected: boolean }>("/texting/settings");
  const action = useAction();
  const p = property.data;
  if (property.error) return <><PageHead title="Property" /><ErrorBox error={property.error} /></>;
  if (!p) return <PageHead title="Property" sub="Loading…" />;
  const current = p.assignments.filter((a: any) => !a.endDate);
  const past = p.assignments.filter((a: any) => a.endDate);
  // Tenants and other contacts who aren't customers.
  const contacts: PropertyContact[] = (p.contacts ?? []).filter((c: PropertyContact) => !c.endDate);
  const pastContacts: PropertyContact[] = (p.contacts ?? []).filter((c: PropertyContact) => c.endDate);
  const active = p.status !== "cancelled";
  const billTo = current.find((a: any) => a.role === "bill_to");
  const mapsLink = p.lat != null && p.lng != null ? `https://www.google.com/maps/search/?api=1&query=${p.lat},${p.lng}` : `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(formatAddress(p))}`;

  return (
    <>
      <PageHead title={p.street} before={<Link className="btn" href="/properties" aria-label="Back to properties">←</Link>}
        sub={<>{[p.name, [p.city, p.state, p.zip].filter(Boolean).join(" ")].filter(Boolean).join(" · ")} · <Badge value={p.status} text={statusWord(p.status)} />{p.sample && <> · <span className="tag tag-gray">Sample</span></>}
          {p.needsCard && <> · <span className="badge warn" data-tip={`${p.needsCard}. Its work can't be scheduled until one is added, or the requirement is turned off for it (Property Info).`}>Needs card on file</span></>}</>}>
        {/* Call, text and email the bill-to (the customer who gets this property's invoices). */}
        <ReachButtons name={billTo?.name ?? ""} phone={billTo?.phone} email={billTo?.email} missing={billTo ? undefined : "No bill-to yet: add one under People"}
          onText={() => {
            if (!billTo) return;
            if (texting.data?.connected) action.run(async () => { const t = await api<{ id: string }>("/texting/threads/open", { body: { customerId: billTo.customerId } }); router.push(`/texts?thread=${t.id}`); });
            else setPanel("text");
          }}
          onEmail={() => setPanel("email")} />
        {p.status !== "cancelled" && <button className="btn" onClick={() => setEditing(!editing)}>Edit</button>}
        <Popover label={<>Create ▾</>} open={open === "create"} setOpen={(o) => setOpen(o ? "create" : null)} align="right" buttonClass="btn primary">
          <div className="cl-menu">
            <Link href={`/visits/new?${billTo ? `customerId=${billTo.customerId}&` : ""}propertyId=${id}`}>Work order</Link>
            {billTo && <button type="button" onClick={() => { setPaying(true); setOpen(null); }}>Payment…</button>}
            {billTo && <Link href={`/estimates/new?customerId=${billTo.customerId}&propertyId=${id}`}>Estimate</Link>}
            {billTo && <Link href={`/invoices/new?customerId=${billTo.customerId}&propertyId=${id}`}>Invoice</Link>}
            <Link href={`/todos?new=1&${billTo ? `customerId=${billTo.customerId}&` : ""}propertyId=${id}`}>To-do</Link>
            {billTo && can("manager", "customers") && <button type="button" onClick={() => { setCrediting(true); setOpen(null); }}>Credit…</button>}
          </div>
        </Popover>
        <Popover label={<Icon name="more" size={16} />} title="More" open={open === "more"} setOpen={(o) => setOpen(o ? "more" : null)} align="right" buttonClass="btn">
          <div className="cl-menu">
            <a href={mapsLink} target="_blank" rel="noopener noreferrer" onClick={() => setOpen(null)}>Open in Google Maps</a>
            {p.status !== "cancelled"
              ? <button type="button" className="bad-text" onClick={() => { setCancelling(true); setOpen(null); }}>Make inactive…</button>
              : <button type="button" disabled={action.busy} onClick={() => { setOpen(null); action.run(async () => { await api(`/properties/${id}/reactivate`, { method: "POST" }); property.reload(); }); }}>Reactivate</button>}
            {can("admin", "customers") && (p.sample || p.assignments.length === 0) && (
              <button type="button" className="bad-text" disabled={action.busy} onClick={() => { setOpen(null); if (confirm("Delete this property? This can't be undone.")) action.run(async () => { await api(`/properties/${id}`, { method: "DELETE" }); router.push("/properties"); }); }}>Delete</button>
            )}
          </div>
        </Popover>
      </PageHead>
      <ErrorBox error={action.error} />
      {panel === "email" && billTo && (
        <NewEmailCard key={billTo.customerId} customerId={billTo.customerId} name={billTo.name} onClose={() => setPanel(null)} onTemplate={() => setPanel("template")}
          onSent={(to) => { setPanel(null); setCreditNote(`Email sent to ${to}. It's on their timeline and in their Email conversation.`); }} />
      )}
      {panel === "template" && billTo && (
        <EmailComposer selection={{ ids: [billTo.customerId] }} audience={billTo.name} onClose={() => setPanel(null)}
          onSent={() => { setPanel(null); setCreditNote(`Emailing ${billTo.name}. It shows on their timeline and in their Email conversation once it's gone.`); }} />
      )}
      {panel === "text" && billTo && <CopyPhones selection={{ ids: [billTo.customerId] }} onClose={() => setPanel(null)} />}
      {paying && billTo && <AddPaymentModal start={{ customerId: billTo.customerId, propertyId: id }} onClose={() => setPaying(false)} onDone={(m) => { setPaying(false); setCreditNote(m); setAcctVersion((v) => v + 1); }} />}
      {cancelling && <CancelForm what="property" onClose={() => setCancelling(false)} onSubmit={async (body) => { await api(`/properties/${id}/cancel`, { body }); property.reload(); }} />}
      {crediting && billTo && (
        <>
          <p className="muted" style={{ margin: "0 0 6px" }}>Credit for <strong>{billTo.name}</strong> (the bill-to), for this property&apos;s invoices.</p>
          <CreditForm customerId={billTo.customerId} properties={[{ id, address: formatAddress(p) }]} propertyId={id}
            onDone={() => { setCrediting(false); setCreditNote(`Credit added for ${billTo.name}. It's on their page under Credits.`); setAcctVersion((v) => v + 1); }} onClose={() => setCrediting(false)} />
        </>
      )}
      {creditNote && <p className="notice" role="status">{creditNote} <Link href={`/customers/${billTo?.customerId}`}>Open {billTo?.name}</Link></p>}
      {editing ? <EditProperty property={p} tags={tags} onDone={() => { setEditing(false); property.reload(); }} /> : (
        <>
        {/* Property Info across the top, with this property's account only at its right. */}
        <PropertyBox property={p} tags={tags} onSaved={property.reload}
          aside={billTo && can("manager", "customers") ? <AccountPanel key={acctVersion} customerId={billTo.customerId} propertyId={id} onChanged={(m) => setCreditNote(m)}
            onAddCredit={() => { setCrediting(true); window.scrollTo({ top: 0, behavior: "smooth" }); }} /> : undefined} />
        <div className="grid cols-2">
          <div className="card">
            <div className="row" style={{ justifyContent: "space-between" }}>
              <h2 style={{ fontSize: 16, margin: 0 }}>People</h2>
              {active && (
                <div className="row">
                  <button className="btn" title="Add a tenant, or anyone else to reach about this address, without making them a customer. They can be ticked to get this property's service notifications." onClick={() => { setAddingContact(true); setAssigning(false); }}>Add contact</button>
                  <button className="btn" title="Put an existing customer on this property: as the bill-to who gets the invoices, or as a resident" onClick={() => { setAssigning(!assigning); setAddingContact(false); }}>Add a customer</button>
                </div>
              )}
            </div>
            {!billTo && <p className="warn-text">No bill-to yet: nobody gets invoices for this property.</p>}
            {addingContact && <ContactForm propertyId={id} onDone={(saved) => { setAddingContact(false); if (saved) property.reload(); }} />}
            {assigning && <AssignPerson propertyId={id} hasBillTo={!!billTo} own={[p.billingEmail ? `bill to email (${p.billingEmail})` : null, p.paymentMethodId ? "card" : null, p.preferredPayment ? "preferred payment" : null, p.cardExemptAt ? "“don’t require a card on file” switch" : null].filter((x): x is string => !!x)} exclude={current.map((a: any) => a.customerId)} onDone={() => { setAssigning(false); property.reload(); }} />}
            <ul className="plain-list" style={{ marginTop: 12 }}>
              {current.map((a: any) => (
                <li key={a.assignmentId}>
                  <span className={`badge ${a.role === "bill_to" ? "ok" : ""}`}>{PROPERTY_ROLE_LABELS[a.role as PropertyRole]}</span>{" "}
                  <Link href={`/customers/${a.customerId}`}><strong>{a.name}</strong></Link> <span className="muted">since {fmtDate(a.startDate)}</span>
                  <div className="muted">{[a.email, a.phone && formatPhone(a.phone)].filter(Boolean).join(" · ")}</div>
                  {a.role === "resident" && (
                    <button className="btn" style={{ marginTop: 4 }} disabled={action.busy} onClick={() => confirm(`${a.name} no longer lives here?`) && action.run(async () => {
                      await api(`/properties/${id}/assignments/${a.assignmentId}/end`, { body: {} }); property.reload();
                    })}>Moved out</button>
                  )}
                </li>
              ))}
              {contacts.map((c) => <ContactRow key={c.id} propertyId={id} contact={c} canEdit={active} onChanged={property.reload} />)}
            </ul>
            {past.length + pastContacts.length > 0 && (
              <>
                <button className="btn" style={{ marginTop: 12 }} onClick={() => setShowPast(!showPast)}>{showPast ? "Hide" : "Show"} history ({past.length + pastContacts.length})</button>
                {showPast && (
                  <ul className="plain-list" style={{ marginTop: 8 }}>
                    {past.map((a: any) => (
                      <li key={a.assignmentId} className="muted">
                        {PROPERTY_ROLE_LABELS[a.role as PropertyRole]}: <Link href={`/customers/${a.customerId}`}>{a.name}</Link> · {fmtDate(a.startDate)} – {fmtDate(a.endDate)}
                      </li>
                    ))}
                    {pastContacts.map((c) => <PastContact key={c.id} propertyId={id} contact={c} canEdit={active} onChanged={property.reload} />)}
                  </ul>
                )}
              </>
            )}
          </div>
        </div>
        </>
      )}
      <div style={{ marginTop: 16 }}>
        <LinkedVisits propertyId={id} />
        <LinkedTodos propertyId={id} customer={(billTo ?? current[0]) ? { id: (billTo ?? current[0]).customerId, name: (billTo ?? current[0]).name } : null} />
      </div>
      {p.cancellations.length > 0 && (
        <div className="card" style={{ marginTop: 16 }}>
          <h2 style={{ fontSize: 16, marginTop: 0 }}>Made Inactive</h2>
          <ul className="plain-list">
            {p.cancellations.map((x: any) => (
              <li key={x.id}>
                <strong>{x.reasonLabel}</strong> <span className="muted">effective {fmtDate(x.effectiveDate)}{x.reactivatedAt ? ` · reactivated ${fmtDate(x.reactivatedAt)}` : ""}</span>
                {x.comment && <div>{x.comment}</div>}
              </li>
            ))}
          </ul>
        </div>
      )}
    </>
  );
}

function EditProperty({ property, tags, onDone }: { property: any; tags: any[]; onDone: () => void }) {
  const [value, setValue] = useState(propertyFormValue(property));
  const { busy, error, run } = useAction();
  return (
    <form className="card stack" onSubmit={(e) => { e.preventDefault(); run(async () => { await api(`/properties/${property.id}`, { method: "PUT", body: propertyBody(value) }); onDone(); }); }}>
      <PropertyFields value={value} onChange={setValue} tags={tags} />
      <ErrorBox error={error} />
      <div className="row"><button className="btn primary" disabled={busy}>Save</button><button type="button" className="btn" onClick={onDone}>Cancel</button></div>
    </form>
  );
}

/** Puts a customer on the property: as the new bill-to (the old one's time ends) or as a resident. */
function AssignPerson({ propertyId, hasBillTo, own, exclude, onDone }: { propertyId: string; hasBillTo: boolean; own: string[]; exclude: string[]; onDone: () => void }) {
  const [who, setWho] = useState<{ id: string; name: string } | null>(null);
  const [role, setRole] = useState<"bill_to" | "resident">(hasBillTo ? "resident" : "bill_to");
  const [startDate, setStartDate] = useState("");
  const { busy, error, run } = useAction();
  return (
    <form className="card inset stack" style={{ marginTop: 12 }} onSubmit={(e) => {
      e.preventDefault();
      if (!who) return;
      run(async () => { await api(`/properties/${propertyId}/assign`, { body: { customerId: who.id, role, ...(startDate ? { startDate } : {}) } }); onDone(); });
    }}>
      {who ? <div className="row"><strong>{who.name}</strong><button type="button" className="btn" onClick={() => setWho(null)}>Change</button></div>
        : <CustomerPicker onPick={setWho} exclude={exclude} label="Customer (someone who isn't a customer, such as a tenant, goes under Add contact)" />}
      <div className="formgrid">
        <label>As the
          <select value={role} onChange={(e) => setRole(e.target.value as "bill_to" | "resident")}>
            <option value="bill_to">{hasBillTo ? "New bill-to (replaces the current one)" : "Bill-to (gets the invoices)"}</option>
            <option value="resident">Resident (a customer who lives here)</option>
          </select>
        </label>
        <label>Starting<input type="date" value={startDate} onChange={(e) => setStartDate(e.target.value)} /></label>
      </div>
      {role === "bill_to" && hasBillTo && <p className="muted" style={{ margin: 0 }}>The current bill-to&apos;s time ends the day before. Past invoices stay with them; the property&apos;s history stays with the property.{own.length ? ` This property's own ${own.length > 1 ? `${own.slice(0, -1).join(", ")} and ${own[own.length - 1]}` : own[0]} belonged to the current bill-to and will be cleared, so its invoices go to the new one.` : ""}</p>}
      <ErrorBox error={error} />
      <div className="row"><button className="btn primary" disabled={busy || !who}>Add</button><button type="button" className="btn" onClick={onDone}>Cancel</button></div>
    </form>
  );
}
