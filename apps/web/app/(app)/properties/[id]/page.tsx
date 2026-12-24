"use client";
import { DeleteWithHistory, useCanDelete } from "@/components/delete-with-history";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { Suspense, use, useState } from "react";
import { PROPERTY_ROLE_LABELS, cancelEffectsText, formatAddress, formatPhone, statusWord, type CancelEffects, type PropertyRole } from "@crewdesk/shared";
import { api, fmtDate } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { useAction, useApi } from "@/lib/hooks";
import { LinkedTodos } from "@/components/todos";
import { LinkedEstimates } from "@/components/estimates";
import { WorkOrdersBox } from "@/components/work-orders-box";
import { BringBackPicker } from "@/components/bring-back";
import { Badge, ErrorBox, PageHead } from "@/components/ui";
import { CancelEffectsList, CancelForm, ReactivateForm, CustomerPicker, useTags } from "@/components/customers";
import { CreditForm } from "@/components/credits";
import { PropertyBox } from "@/components/property-box";
import { MoveProperty } from "@/components/property-move";
import { AccountPanel, PowerButton, ReachButtons } from "@/components/customer-page";
import { PaymentsList } from "@/components/payments-box";
import { Popover } from "@/components/customer-list";
import { Icon } from "@/components/icons";
import { AddPaymentModal } from "@/components/add-payment";
import { CopyPhones, EmailComposer } from "@/components/customer-messages";
import { NewEmailCard } from "@/components/email-replies";
import { ContactForm, ContactRow, PastContact, type PropertyContact } from "@/components/property-contacts";
import { PropertyAutomations } from "@/components/automations";
import { PropertyFieldNotes, PropertyPhotos } from "@/components/field-notes";
import { TextsAgreed } from "@/components/contact-texting";
import { BoxTools } from "@/components/box-tools";

export default function PropertyDetail({ params }: { params: Promise<{ id: string }> }) {
  return <Suspense><PropertyDetailInner params={params} /></Suspense>;
}

function PropertyDetailInner({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params);
  const { can } = useAuth();
  const router = useRouter();
  const { tags } = useTags();
  // Made inactive: its work orders and packages went with it, so that box is read again.
  const [endedVersion, setEndedVersion] = useState(0);
  const property = useApi<any>(`/properties/${id}`);
  const [cancelling, setCancelling] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const canDelete = useCanDelete();
  // Reactivate found cancelled work to offer: the Bring back list shows before anything is changed.
  const [reactivating, setReactivating] = useState(false);
  // The power button on an inactive property: Reactivate is asked first.
  const [askReactivate, setAskReactivate] = useState(false);
  const [assigning, setAssigning] = useState(false);
  // ?move=<customerId>&moveName=…: "Move it here" from a refused duplicate address opens the move with that customer picked.
  const search = useSearchParams();
  const [moving, setMoving] = useState<boolean>(!!search.get("move"));
  const movePreset = search.get("move") ? { id: search.get("move")!, name: search.get("moveName") ?? "that customer" } : null;
  const [addingContact, setAddingContact] = useState(false);
  const [showPast, setShowPast] = useState(false);
  const [crediting, setCrediting] = useState(false);
  const [creditNote, setCreditNote] = useState<string | null>(null);
  const [cancelNote, setCancelNote] = useState<string | null>(null);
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
  // Admins can delete a sample property or one nobody is on (from the Make inactive or Reactivate box).
  const deletable = can("admin", "customers") && (p.sample || p.assignments.length === 0);
  const remove = () => { if (confirm("Delete this property? It goes to the Recycle Bin, where the owner can put it back.")) action.run(async () => { await api(`/properties/${id}`, { method: "DELETE" }); router.push("/properties"); }); };
  // Active (being serviced) or Lead (not yet): the office can set it; booking work makes a Lead Active by itself.
  const setStatus = (status: "active" | "lead") => action.run(async () => {
    await api(`/properties/${id}/status`, { body: { status } }); property.reload();
    setCancelNote(status === "lead" ? "This property is a lead now: not being serviced." : "This property is active now.");
  });
  const reactivate = () => action.run(async () => {
    // Anything cancelled here is offered first; with nothing to offer, it's simply active again.
    const kept = await api<{ items: unknown[] }>(`/properties/${id}/bring-back`);
    setAskReactivate(false);
    if (kept.items.length) { setReactivating(true); return; }
    await api(`/properties/${id}/reactivate`, { method: "POST" }); property.reload(); setEndedVersion((v) => v + 1);
    setCancelNote("This property is active again.");
  });

  return (
    <>
      <PageHead title={p.street} back="/properties" titleLink={{ href: mapsLink, tip: "Open this address in Google Maps (new window)" }}
        sub={<>{[p.name, [p.city, p.state, p.zip].filter(Boolean).join(" "), p.propertyType].filter(Boolean).join(" · ")} · <Badge value={p.status} text={statusWord(p.status)} />
          {p.status !== "cancelled" && <> <button type="button" className="linkbtn no-print" data-property-status={p.status === "lead" ? "active" : "lead"} disabled={action.busy} onClick={() => setStatus(p.status === "lead" ? "active" : "lead")}
            title={p.status === "lead" ? "Being serviced now: mark it Active (booking work here does this by itself)" : "Not being serviced (say, an address a customer asked about): mark it a Lead"}>
            {p.status === "lead" ? "Make active" : "Make it a lead"}</button></>}{p.sample && <> · <span className="tag tag-gray">Sample</span></>}
          {p.needsCard && <> · <span className="badge warn" data-tip={`${p.needsCard}. Its work can't be scheduled until one is added, or the requirement is turned off for it (Property Info).`}>Needs card on file</span></>}</>}>
        {/* Call, text and email the bill-to (the customer who gets this property's invoices), on any number or address on their file. */}
        <ReachButtons name={billTo?.name ?? ""} phone={billTo?.phone || billTo?.altPhone} email={billTo?.email || billTo?.billingEmail || billTo?.contactEmail} missing={billTo ? undefined : "No bill-to yet: add one under People"}
          onText={() => {
            if (!billTo) return;
            if (texting.data?.connected) action.run(async () => { const t = await api<{ id: string }>("/texting/threads/open", { body: { customerId: billTo.customerId } }); router.push(`/texts?thread=${t.id}`); });
            else setPanel("text");
          }}
          onEmail={() => setPanel("email")} />
        <a className="btn head-icon no-print" href={mapsLink} target="_blank" rel="noopener noreferrer" aria-label="Open in Google Maps" title="Open this address in Google Maps (new window)"><Icon name="pin" size={17} /></a>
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
        <PowerButton active={p.status !== "cancelled"} what="property" disabled={action.busy}
          onClick={() => { if (p.status !== "cancelled") { setCancelling(true); setAskReactivate(false); } else { setAskReactivate(true); setCancelling(false); } }} />
        {canDelete && <button type="button" className="btn danger" title="Delete this property and what goes with it, to the Recycle Bin (the owner only)" onClick={() => setDeleting(true)}>Delete…</button>}
      </PageHead>
      {deleting && <DeleteWithHistory kind="property" id={id} onClose={() => setDeleting(false)} onDone={() => router.push("/properties")} />}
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
      {cancelNote && <p className="notice" role="status">{cancelNote} <button type="button" className="linkbtn" onClick={() => setCancelNote(null)}>OK</button></p>}
      {askReactivate && (
        <ReactivateForm title="Reactivate This Property" busy={action.busy} onReactivate={reactivate} onClose={() => setAskReactivate(false)}
          note="It becomes an active property again. Anything cancelled here is listed next, to tick what comes back; nothing comes back on its own."
          onDelete={deletable ? remove : undefined} deleteTip="Delete this property (a sample property or one nobody is on)" />
      )}
      {reactivating && (
        <BringBackPicker scope={{ propertyId: id }} title="Reactivate This Property" submitLabel="Reactivate and bring back" noneLabel="Reactivate only" closeLabel="Keep inactive"
          note="This is what was cancelled here, kept with its prices and notes. Tick what should come back: packages restart with the rounds still to come, work orders go back on the waiting list. Anything left unticked stays under Work Orders → Cancelled to bring back later."
          before={() => api(`/properties/${id}/reactivate`, { method: "POST" })}
          onClose={() => setReactivating(false)}
          onDone={(m) => { setReactivating(false); setCancelNote(["This property is active again.", m ?? "Nothing was brought back: what was cancelled is under Work Orders → Cancelled."].join(" ")); property.reload(); setEndedVersion((v) => v + 1); }} />
      )}
      {cancelling && (
        <CancelForm what="property" preview={`/properties/${id}/cancel-preview`} onClose={() => setCancelling(false)}
          onDelete={deletable ? () => { setCancelling(false); remove(); } : undefined} deleteTip="Delete this property instead (a sample property or one nobody is on)"
          note="Only this property: the customer stays active, and so do their other properties. Work orders already done, started, or dated on or before the effective date are left alone."
          onSubmit={async (body) => {
            const r = await api<{ effects: CancelEffects }>(`/properties/${id}/cancel`, { body });
            const { ended, notes } = cancelEffectsText(r.effects);
            setCancelNote(["This property is inactive.", ended.length ? `Ended: ${ended.join("; ")}.` : "", ...notes].filter(Boolean).join(" "));
            property.reload(); setEndedVersion((v) => v + 1);
          }} />
      )}
      {crediting && billTo && (
        <>
          <p className="muted" style={{ margin: "0 0 6px" }}>Credit for <strong>{billTo.name}</strong> (the bill-to), for this property&apos;s invoices.</p>
          <CreditForm customerId={billTo.customerId} properties={[{ id, address: formatAddress(p) }]} propertyId={id}
            onDone={() => { setCrediting(false); setCreditNote(`Credit added for ${billTo.name}. It's on their page under Credits.`); setAcctVersion((v) => v + 1); }} onClose={() => setCrediting(false)} />
        </>
      )}
      {creditNote && <p className="notice" role="status">{creditNote} <Link href={`/customers/${billTo?.customerId}`}>Open {billTo?.name}</Link></p>}
      <>
        {/* Property Info across the top, with this property's account only at its right. */}
        <PropertyBox property={p} tags={tags} onSaved={property.reload}
          aside={billTo && can("manager", "customers") ? <AccountPanel key={acctVersion} customerId={billTo.customerId} propertyId={id} onChanged={(m) => setCreditNote(m)}
            onAddCredit={() => { setCrediting(true); window.scrollTo({ top: 0, behavior: "smooth" }); }} /> : undefined} />
        <div className="grid cols-2">
          <div className="card">
            <div className="row box-head">
              <h2 style={{ fontSize: 16, margin: 0 }}>People</h2>
              {active && (
                <div className="row">
                  <button className="btn" title="Add a tenant, or anyone else to reach about this address, without making them a customer. They can be ticked to get this property's service notifications." onClick={() => { setAddingContact(true); setAssigning(false); }}>Add contact</button>
                  <button className="btn" title="Put an existing customer on this property: as the bill-to who gets the invoices, or as a resident" onClick={() => { setAssigning(!assigning); setAddingContact(false); setMoving(false); }}>Add a customer</button>
                  {billTo && can("admin", "customers") && <button className="btn" title="This property belongs to a different customer: move it, with what's on it, to them" onClick={() => { setMoving(!moving); setAssigning(false); setAddingContact(false); }}>Move to another customer</button>}
                </div>
              )}
              <BoxTools name="People" />
            </div>
            {!billTo && <p className="warn-text">No bill-to yet: nobody gets invoices for this property.</p>}
            <p className="muted" style={{ margin: "6px 0 0", fontSize: 12 }}><strong>Bill-to</strong> gets the invoices; <strong>Resident</strong> is a customer who lives here. If this property should belong to someone else entirely, use Move to another customer rather than adding them.</p>
            {addingContact && <ContactForm propertyId={id} onDone={(saved) => { setAddingContact(false); if (saved) property.reload(); }} />}
            {moving && billTo && <MoveProperty propertyId={id} fromName={billTo.name} preset={movePreset} onDone={(said) => { setMoving(false); if (said) { setCreditNote(said); property.reload(); setAcctVersion((v) => v + 1); } }} />}
            {assigning && <AssignPerson propertyId={id} hasBillTo={!!billTo} own={[p.billingEmail ? `bill to email (${p.billingEmail})` : null, p.paymentMethodId ? "card" : null, p.preferredPayment ? "preferred payment" : null, p.cardExemptAt ? "“don’t require a card on file” switch" : null].filter((x): x is string => !!x)} autosOff={(p.automationsOff ?? []).map((a: { name: string }) => a.name)} current={current.map((a: any) => ({ customerId: a.customerId, role: a.role }))} onDone={() => { setAssigning(false); property.reload(); }} />}
            <ul className="plain-list" style={{ marginTop: 12 }}>
              {/* The bill-to who also lives here is one row saying both, not two. */}
              {current.filter((a: any) => !(a.role === "resident" && a.customerId === billTo?.customerId)).map((a: any) => {
                const livesHere = a.role === "bill_to" ? current.find((x: any) => x.role === "resident" && x.customerId === a.customerId) : null;
                return (
                  <li key={a.assignmentId} data-person={a.role}>
                    <span className={`badge ${a.role === "bill_to" ? "ok" : ""}`}>{PROPERTY_ROLE_LABELS[a.role as PropertyRole]}</span>{livesHere && <> <span className="badge" data-also-resident>Resident</span></>}{" "}
                    <Link href={`/customers/${a.customerId}`}><strong>{a.name}</strong></Link> <span className="muted">since {fmtDate(a.startDate)}</span>
                    <div className="muted">{[a.email, a.phone && formatPhone(a.phone)].filter(Boolean).join(" · ")}</div>
                    <div className="row people-texts">
                      <TextsAgreed who={a.name} at={a.textServiceAt} optedOut={a.textOptOutAt} cell={a.phone || a.altPhone} path={`/texting/customers/${a.customerId}/service`} onChanged={property.reload} />
                    </div>
                    {a.role === "resident" && (
                      <button className="btn" style={{ marginTop: 4 }} disabled={action.busy} onClick={() => confirm(`${a.name} no longer lives here?`) && action.run(async () => {
                        await api(`/properties/${id}/assignments/${a.assignmentId}/end`, { body: {} }); property.reload();
                      })}>Moved out (keep as history)</button>
                    )}
                    {a.role === "bill_to" && active && (livesHere ? (
                      <button className="btn" style={{ marginTop: 4 }} disabled={action.busy} title="Untick: they pay for this property but don't live at it (a landlord, an HOA). They stay its bill-to either way." onClick={() => confirm(`Mark ${a.name} as not living at this address? They stay its bill-to; nothing else changes.`) && action.run(async () => {
                        await api(`/properties/${id}/assignments/${livesHere.assignmentId}/end`, { body: {} }); property.reload();
                      })}>☑ Lives at this address</button>
                    ) : (
                      <button className="btn" style={{ marginTop: 4 }} disabled={action.busy} title="Tick: they pay for this property and live at it. Just a label for the office; it doesn't change billing." onClick={() => action.run(async () => {
                        await api(`/properties/${id}/assign`, { body: { customerId: a.customerId, role: "resident" } }); property.reload();
                      })}>☐ Lives at this address</button>
                    ))}
                  </li>
                );
              })}
              {contacts.map((c) => <ContactRow key={c.id} propertyId={id} contact={c} canEdit={active} onChanged={property.reload} textingFor={texting.data?.connected ? billTo?.customerId : null} />)}
            </ul>
            {past.length + pastContacts.length > 0 && (
              <>
                <button className="btn" style={{ marginTop: 12 }} onClick={() => setShowPast(!showPast)}>{showPast ? "Hide" : "Show"} history ({past.length + pastContacts.length})</button>
                {showPast && (
                  <ul className="plain-list" style={{ marginTop: 8 }}>
                    {past.map((a: any) => (
                      <li key={a.assignmentId} className="muted">
                        {PROPERTY_ROLE_LABELS[a.role as PropertyRole]}: <Link href={`/customers/${a.customerId}`}>{a.name}</Link> · {fmtDate(a.startDate)} – {fmtDate(a.endDate)}
                        {can("admin", "customers") && <> · <button type="button" className="linkbtn" disabled={action.busy} title="Take this line out of the history (added by mistake, say). The customer and property aren't changed." onClick={() => confirm(`Remove “${PROPERTY_ROLE_LABELS[a.role as PropertyRole]}: ${a.name}, ${fmtDate(a.startDate)} – ${fmtDate(a.endDate)}” from this property's history?`) && action.run(async () => {
                          await api(`/properties/${id}/assignments/${a.assignmentId}`, { method: "DELETE" }); property.reload();
                        })}>Remove</button></>}
                      </li>
                    ))}
                    {pastContacts.map((c) => <PastContact key={c.id} propertyId={id} contact={c} canEdit={active} onChanged={property.reload} />)}
                  </ul>
                )}
              </>
            )}
          </div>
          {/* Read again when the bill-to changes: the property's own switches come back on for a new one. */}
          {can("manager", "customers") && <PropertyAutomations key={billTo?.customerId ?? "nobody"} propertyId={id} />}
        </div>
        </>
      {can("manager", "customers") && (
        <div className="card stack" data-lheight-default="medium" style={{ marginTop: 16 }} data-property-payments>
          <div className="row box-head">
            <h2 style={{ fontSize: 16, margin: 0 }}>Payments</h2>
            {/* For the bill-to, with this property picked: the same Add Payment box and credit form as Create. */}
            {billTo && <button type="button" className="btn no-print" onClick={() => setPaying(true)}>Add payment</button>}
            {billTo && <button type="button" className="btn no-print" onClick={() => { setCrediting(true); window.scrollTo({ top: 0, behavior: "smooth" }); }}>Add credit</button>}
            <Link className="btn no-print" href={`/payments?propertyId=${id}`}>All payments</Link>
            <BoxTools name="Payments" />
          </div>
          <p className="muted" style={{ margin: 0 }}>
            Payments on this property&apos;s invoices, and prepayments made for it: refund, void or take one back right here.
            {billTo && <> What {billTo.name} paid for other properties, and prepayments that aren&apos;t for one property, are on <Link href={`/customers/${billTo.customerId}`}>their page</Link>.</>}
          </p>
          {/* Read again when a payment or credit is added from this page. */}
          <PaymentsList key={`pays-${acctVersion}`} scope={{ propertyId: id }} onChanged={() => setAcctVersion((v) => v + 1)} />
        </div>
      )}
      {can("manager", "customers") && <div style={{ marginTop: 16 }}><LinkedEstimates propertyId={id} newFor={billTo ? { customerId: billTo.customerId } : null} /></div>}
      <div style={{ marginTop: 16 }}>
        <WorkOrdersBox key={`wo-${endedVersion}`} propertyId={id} billToId={billTo?.customerId ?? null} onBroughtBack={(m) => { setCancelNote(m); property.reload(); setEndedVersion((v) => v + 1); }} />
        <LinkedTodos propertyId={id} customer={(billTo ?? current[0]) ? { id: (billTo ?? current[0]).customerId, name: (billTo ?? current[0]).name } : null} />
      </div>
      {can("manager", "customers") && <div style={{ marginTop: 16 }}><PropertyFieldNotes propertyId={id} onShared={property.reload} /></div>}
      <div style={{ marginTop: 16 }}><PropertyPhotos propertyId={id} /></div>
      {p.cancellations.length > 0 && (
        <div className="card" style={{ marginTop: 16 }}>
          <div className="box-head"><h2 style={{ fontSize: 16, marginTop: 0 }}>Made Inactive</h2><BoxTools name="Made Inactive" /></div>
          <ul className="plain-list">
            {p.cancellations.map((x: any) => (
              <li key={x.id}>
                <strong>{x.reasonLabel}</strong> <span className="muted">effective {fmtDate(x.effectiveDate)}{x.reactivatedAt ? ` · reactivated ${fmtDate(x.reactivatedAt)}` : ""}</span>
                {x.comment && <div>{x.comment}</div>}
                <CancelEffectsList effects={x.effects} />
              </li>
            ))}
          </ul>
        </div>
      )}
    </>
  );
}

/** Puts a customer on the property: as the new bill-to (the old one's time ends) or as a resident. */
function AssignPerson({ propertyId, hasBillTo, own, autosOff, current, onDone }: { propertyId: string; hasBillTo: boolean; own: string[]; /** The automations turned off for this property (they come back on for a new bill-to). */ autosOff: string[]; /** Who's on the property now: someone can be added in the role they don't have yet (a bill-to who also lives here). */ current: { customerId: string; role: string }[]; onDone: () => void }) {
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
        : <CustomerPicker onPick={setWho} exclude={current.filter((a) => a.role === role).map((a) => a.customerId)} label="Customer (someone who isn't a customer, such as a tenant, goes under Add contact)" />}
      <div className="formgrid">
        <label>As the
          <select value={role} onChange={(e) => setRole(e.target.value as "bill_to" | "resident")}>
            <option value="bill_to">{hasBillTo ? "New bill-to (replaces the current one)" : "Bill-to (gets the invoices)"}</option>
            <option value="resident">Resident (a customer who lives here)</option>
          </select>
        </label>
        <label>Starting<input type="date" value={startDate} onChange={(e) => setStartDate(e.target.value)} /></label>
      </div>
      {role === "bill_to" && hasBillTo && <p className="muted" style={{ margin: 0 }}>The current bill-to&apos;s time ends the day before. Past invoices stay with them; the property&apos;s history stays with the property.{own.length ? ` This property's own ${own.length > 1 ? `${own.slice(0, -1).join(", ")} and ${own[own.length - 1]}` : own[0]} belonged to the current bill-to and will be cleared, so its invoices go to the new one.` : ""}{autosOff.length ? ` ${autosOff.length === 1 ? `"${autosOff[0]}" is` : `${autosOff.slice(0, -1).map((n) => `"${n}"`).join(", ")} and "${autosOff[autosOff.length - 1]}" are`} turned off for this property (Automations) and will be turned back on, so the new bill-to gets what everyone gets. Turn ${autosOff.length === 1 ? "it" : "them"} off again afterwards if ${autosOff.length === 1 ? "it" : "they"} should stay off.` : ""}</p>}
      {who && current.some((a) => a.customerId === who.id && a.role !== role) && <p className="muted" style={{ margin: 0 }}>{who.name} is already this property&apos;s {role === "bill_to" ? "resident" : "bill-to"}. They&apos;ll be both.</p>}
      {who && current.some((a) => a.customerId === who.id && a.role === role) && <p className="warn-text" style={{ margin: 0 }}>{who.name} is already this property&apos;s {role === "bill_to" ? "bill-to" : "resident"}.</p>}
      <ErrorBox error={error} />
      <div className="row"><button className="btn primary" disabled={busy || !who}>Add</button><button type="button" className="btn" onClick={onDone}>Cancel</button></div>
    </form>
  );
}
