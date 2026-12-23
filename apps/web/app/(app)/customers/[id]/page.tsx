"use client";
import { DeleteWithHistory, useCanDelete } from "@/components/delete-with-history";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { use, useEffect, useState } from "react";
import {
  CUSTOMER_KIND_LABELS, customerName, statusWord, PROPERTY_ROLE_LABELS,
  cancelEffectsText, type CancelEffects, type CustomerKind, type PropertyRole } from "@crewdesk/shared";
import { api, fmtDate } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { useAction, useApi } from "@/lib/hooks";
import { LinkedTodos } from "@/components/todos";
import { Badge, Empty, ErrorBox, PageHead } from "@/components/ui";
import { Icon } from "@/components/icons";
import { CustomerBilling } from "@/components/invoices";
import { CreditForm } from "@/components/credits";
import { CustomerLevelBilling } from "@/components/level-billing";
import { CancelEffectsList, CancelForm, ReactivateForm, PropertyFields, TagChips, propertyBody, propertyFormValue, useTags } from "@/components/customers";
import { CopyPhones, CustomerEmails, EmailComposer } from "@/components/customer-messages";
import { NewEmailCard } from "@/components/email-replies";
import { PaymentMethodsCard, useAutopayChanged } from "@/components/payment-methods";
import { AddPaymentModal } from "@/components/add-payment";
import { LinkedEstimates } from "@/components/estimates";
import { Popover, readLocal, writeLocal } from "@/components/customer-list";
import { VisitFiles } from "@/components/visit-files";
import { CustomerCalls, CustomerTexts } from "@/components/texting";
import { CustomerAutomations } from "@/components/automations";
import { CustomerForms } from "@/components/visit-forms";
import { BringBackPicker } from "@/components/bring-back";
import { AccountPanel, CallNotes, PowerButton, ReachButtons, CustomerNotesBox, InvoiceDefaultsBox, PaymentsAndCredits, PortalBox, StatsBox, Timeline, WorkOrdersBox } from "@/components/customer-page";
import { BoxTools, useBoxTab } from "@/components/box-tools";
import { CustomerInfoBox } from "@/components/customer-info";
import { DuplicateAddressNotice, duplicateFrom, type ExistingProperty } from "@/components/property-move";

/**
 * A customer's page, laid out like Homeworks': Send, Create and More menus; tabs for details,
 * communication, and photos and documents; and two columns of boxes (main info, notes, work orders,
 * properties, estimates, invoices, payments, delivery, custom fields and stats on the left; the
 * account, call notes, timeline, cards on file, invoice settings, portal, contacts, prepayments
 * and credits on the right).
 */
export default function CustomerDetail({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params);
  const { can } = useAuth();
  const router = useRouter();
  const { tags, reload: reloadTags } = useTags();
  const customer = useApi<any>(`/customers/${id}`);
  // Autopay switched on or off (either switch): Preferred payment follows it, so the customer is read again.
  useAutopayChanged(id, () => customer.reload());
  // Made inactive or reactivated: their work orders, packages, autopay and tags changed with it, so those boxes are read again.
  const [endedVersion, setEndedVersion] = useState(0);
  // Bumped to bring Customer Info and its invoice boxes up from elsewhere on the page (Invoice Settings' Change).
  const [editAsk, setEditAsk] = useState(0);
  const [cancelling, setCancelling] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const canDelete = useCanDelete();
  // Reactivate found cancelled work to offer: the Bring back list shows before anything is changed.
  const [reactivating, setReactivating] = useState(false);
  // The power button on an inactive customer: Reactivate is asked first.
  const [askReactivate, setAskReactivate] = useState(false);
  const [addingProperty, setAddingProperty] = useState(false);
  const [propNote, setPropNote] = useState<string | null>(null);
  // Whether Map Codes come from the outlines on the map (Settings → Map Codes): then a property without one is flagged.
  const autoCodes = !!useApi<{ auto: boolean }>("/map-codes").data?.auto;
  const [showPast, setShowPast] = useState(false);
  // The Properties box shows all their properties, or only the active or inactive ones (remembered for each person).
  const [propTab, setPropTab] = useBoxTab<PropTab>("customer-properties", "all", PROP_TABS);
  const [creditVersion, setCreditVersion] = useState(0);
  // A payment refunded, voided or taken back in the Payments box: the invoices above it are read again.
  const [payVersion, setPayVersion] = useState(0);
  const [tab, setTab] = useState<"details" | "communication" | "payments" | "files" | "automations">("details");
  const [panel, setPanel] = useState<null | "email" | "template" | "text">(null);
  const [paying, setPaying] = useState(false);
  const [crediting, setCrediting] = useState(false);
  const texting = useApi<{ connected: boolean }>("/texting/settings");
  const [textFocus, setTextFocus] = useState(0);
  // From the Texts page: open Communication at the texts.
  useEffect(() => {
    const url = new URL(window.location.href);
    if (url.searchParams.get("tab") === "communication") { setTab("communication"); if (url.searchParams.get("texts")) setTextFocus((n) => n + 1); window.history.replaceState(window.history.state, "", url.pathname); }
    // From a property's Automations card: open at the customer's own switches.
    if (url.searchParams.get("tab") === "automations") { setTab("automations"); window.history.replaceState(window.history.state, "", url.pathname); }
    if (url.searchParams.get("tab") === "payments") { setTab("payments"); window.history.replaceState(window.history.state, "", url.pathname); }
  }, []);
  const [open, setOpen] = useState<string | null>(null);
  // The Customer Info box's Show more / Show less, as it was last left (on this browser), for every customer.
  const [more, setMoreState] = useState(() => readLocal("customer-info-more", false));
  const setMore = (v: boolean) => { setMoreState(v); writeLocal("customer-info-more", v); };
  const [version, setVersion] = useState(0);
  const [notice, setNotice] = useState<string | null>(null);
  const action = useAction();
  const c = customer.data;
  if (customer.error) return <><PageHead title="Customer" /><ErrorBox error={customer.error} /></>;
  if (!c) return <PageHead title="Customer" sub="Loading…" />;
  // On a property as both its bill-to and its resident: one row, saying both (the bill-to's comes first).
  const current = c.properties.filter((p: any) => !p.endDate).reduce((list: any[], p: any) => { const had = list.find((x) => x.id === p.id); if (had) had.both = had.role !== p.role; else list.push({ ...p }); return list; }, []);
  const past = c.properties.filter((p: any) => p.endDate);
  const propCounts: Record<PropTab, any[]> = {
    all: current, active: current.filter((p: any) => p.status === "active"), lead: current.filter((p: any) => p.status === "lead"), inactive: current.filter((p: any) => p.status === "cancelled"),
  };
  const shownProps = propCounts[propTab] ?? current;
  const toggle = (k: string) => (o: boolean) => setOpen(o ? k : null);
  const reload = () => { customer.reload(); setVersion((v) => v + 1); };
  const reloadAll = () => { reload(); reloadTags(); setEndedVersion((v) => v + 1); };
  const viewAs = () => {
    // Open the tab now (browsers block tabs opened after a wait), then point it at the portal.
    const w = window.open("about:blank", "_blank");
    action.run(async () => {
      try { await api("/portal/view-as", { body: { customerId: id } }); } catch (e) { w?.close(); throw e; }
      if (w) w.location.href = "/portal"; else window.location.href = "/portal";
    });
  };
  const propOptions = current.filter((p: any) => p.status !== "cancelled");
  // Admins can delete a lead, a sample customer or one with no properties (from the Make inactive or Reactivate box).
  const deletable = can("admin", "customers") && (c.status === "lead" || c.sample || c.properties.length === 0);
  const remove = () => { if (confirm(`Delete ${c.name}? They go to the Recycle Bin, where the owner can put them back.`)) action.run(async () => { await api(`/customers/${id}`, { method: "DELETE" }); router.push("/customers"); }); };
  const reactivate = () => action.run(async () => {
    // Anything cancelled with them is offered first; with nothing to offer, they're simply active again.
    const kept = await api<{ items: unknown[] }>(`/customers/${id}/bring-back`);
    setAskReactivate(false);
    if (kept.items.length) { setReactivating(true); return; }
    await api(`/customers/${id}/reactivate`, { method: "POST" }); reloadAll();
    setNotice(`${c.name} is active again.`);
  });

  return (
    <>
      <PageHead title={c.name} back="/customers"
        sub={<>#{c.number}{c.kind !== "residential" && <> · {CUSTOMER_KIND_LABELS[c.kind as CustomerKind]}</>} · <Badge value={c.status} text={statusWord(c.status)} />{c.sample && <> · <span className="tag tag-gray">Sample</span></>}</>}>
        {/* The envelope writes to any address on their file (the email box offers them all). */}
        <ReachButtons name={c.name} phone={c.phone || c.altPhone} email={c.email || c.billingEmail || c.contacts?.find((k: any) => k.email)?.email}
          onText={() => { if (texting.data?.connected) { setTab("communication"); setTextFocus((n) => n + 1); } else setPanel("text"); }}
          onEmail={() => setPanel("email")} />
        <button type="button" className="btn head-icon no-print" disabled={action.busy} aria-label="View as customer" title="View as customer: their customer portal as they see it (new window)" onClick={viewAs}><Icon name="eye" size={17} /></button>
        <Popover label={<>Create ▾</>} open={open === "create"} setOpen={toggle("create")} align="right" buttonClass="btn primary no-print">
          <div className="cl-menu">
            <Link href={`/visits/new?customerId=${id}`}>Work order</Link>
            <button type="button" onClick={() => { setPaying(true); setOpen(null); }}>Payment…</button>
            <Link href={`/estimates/new?customerId=${id}`}>Estimate</Link>
            <Link href={`/invoices/new?customerId=${id}`}>Invoice</Link>
            <Link href={`/todos?new=1&customerId=${id}`}>To-do</Link>
            {c.status !== "cancelled" && <button type="button" onClick={() => { setAddingProperty(true); setTab("details"); setOpen(null); }}>Property</button>}
            <button type="button" onClick={() => { setCrediting(true); setOpen(null); }}>Credit…</button>
          </div>
        </Popover>
        <PowerButton active={c.status !== "cancelled"} what="customer" disabled={action.busy}
          onClick={() => { if (c.status !== "cancelled") { setCancelling(true); setAskReactivate(false); } else { setAskReactivate(true); setCancelling(false); } }} />
        {canDelete && <button type="button" className="btn danger" title="Delete this customer and what goes with them, to the Recycle Bin (the owner only)" onClick={() => setDeleting(true)}>Delete…</button>}
      </PageHead>
      {deleting && <DeleteWithHistory kind="customer" id={id} onClose={() => setDeleting(false)} onDone={() => router.push("/customers")} />}
      <ErrorBox error={action.error} />
      {notice && <div className="notice" role="status">{notice} <button type="button" className="linkbtn" onClick={() => setNotice(null)}>OK</button></div>}
      {panel === "email" && (
        <NewEmailCard key={id} customerId={id} name={c.name} here onClose={() => setPanel(null)} onTemplate={() => setPanel("template")}
          onSent={(to) => { setPanel(null); setNotice(`Email sent to ${to}. It's on the timeline and in their Email conversation.`); reload(); }} />
      )}
      {panel === "template" && (
        <EmailComposer selection={{ ids: [id] }} audience={c.name} onClose={() => setPanel(null)}
          onSent={() => { setPanel(null); setNotice(`Emailing ${c.name}. It shows on the timeline and in their Email conversation once it's gone.`); setTimeout(reload, 3000); }} />
      )}
      {panel === "text" && <CopyPhones selection={{ ids: [id] }} onClose={() => setPanel(null)} />}
      {crediting && (
        <CreditForm customerId={id} properties={propOptions.map((p: any) => ({ id: p.id, address: [p.street, p.city].filter(Boolean).join(", ") }))}
          onDone={() => { setCrediting(false); setNotice(`Credit added for ${c.name}. It's under Credits.`); setCreditVersion((v) => v + 1); }} onClose={() => setCrediting(false)} />
      )}
      {paying && <AddPaymentModal start={{ customerId: id }} onClose={() => setPaying(false)} onDone={(m) => { setPaying(false); setNotice(m); setCreditVersion((v) => v + 1); }} />}
      {askReactivate && (
        <ReactivateForm title={`Reactivate ${c.name}`} busy={action.busy} onReactivate={reactivate} onClose={() => setAskReactivate(false)}
          note="They become an active customer again. Anything cancelled with them is listed next, to tick what comes back; nothing comes back on its own."
          onDelete={deletable ? remove : undefined} deleteTip="Delete this customer (a lead, a sample customer or one with no properties)" />
      )}
      {reactivating && (
        <BringBackPicker scope={{ customerId: id }} title={`Reactivate ${c.name}`} submitLabel="Reactivate and bring back" noneLabel="Reactivate only" closeLabel="Keep inactive"
          note="This is what was cancelled with them, kept with its prices and notes. Tick what should come back: packages restart with the rounds still to come, work orders go back on the waiting list. Anything left unticked stays here (Work Orders → Cancelled) to bring back later."
          before={() => api(`/customers/${id}/reactivate`, { method: "POST" })}
          onClose={() => setReactivating(false)}
          onDone={(m) => { setReactivating(false); setNotice([`${c.name} is active again.`, m ?? "Nothing was brought back: what was cancelled is under Work Orders → Cancelled."].join(" ")); reloadAll(); }} />
      )}
      {cancelling && (
        <>
          <CancelForm what="customer" preview={`/customers/${id}/cancel-preview`} onClose={() => setCancelling(false)}
            onDelete={deletable ? () => { setCancelling(false); remove(); } : undefined} deleteTip="Delete this customer instead (a lead, a sample customer or one with no properties)"
            note="Properties they're the bill-to for are made inactive too; properties where they're only a resident stay as they are. They get the Cancelled tag. Work orders already done, started, or dated on or before the effective date are left alone."
            onSubmit={async (body) => {
              const r = await api<{ effects: CancelEffects }>(`/customers/${id}/cancel`, { body });
              const { ended, notes } = cancelEffectsText(r.effects);
              setNotice([`${c.name} is inactive.`, ended.length ? `Ended: ${ended.join("; ")}.` : "", ...notes].filter(Boolean).join(" "));
              reloadAll();
            }} />
        </>
      )}

      <div className="tabs cp-tabs no-print" role="tablist" aria-label="Customer sections">
        {([["details", "Customer details"], ["communication", "Communication"], ["payments", "Payments"], ["files", "Photos & documents"], ["automations", "Automations"]] as const).map(([k, l]) => (
          <button key={k} type="button" role="tab" aria-selected={tab === k} onClick={() => setTab(k)}>{l}</button>
        ))}
      </div>

      {tab === "automations" && <CustomerAutomations customerId={id} name={c.name} />}
      {/* Payments, across the page: every payment and prepayment, each refunded in place, then their credits. */}
      {tab === "payments" && (
        <PaymentsAndCredits onAddPayment={() => setPaying(true)} onAddCredit={() => { setCrediting(true); window.scrollTo({ top: 0, behavior: "smooth" }); }} fullLength customerId={id} key={`pays-tab-${creditVersion}`} showProperty={current.length + past.length > 1} onCreditsChanged={() => setCreditVersion((v) => v + 1)}
          onPaymentsChanged={() => { setPayVersion((v) => v + 1); setVersion((v) => v + 1); }} />
      )}
      {tab === "communication" && (
        <div className="cp-grid" data-lcolumns="" data-lkey="communication columns">
          <div className="cp-col">
            <CustomerTexts key={textFocus} customerId={id} focus={textFocus > 0} />
            <CustomerCalls customerId={id} />
            <CallNotes customerId={id} customerName={c.name} onSaved={() => setVersion((v) => v + 1)} />
            <CustomerEmails customerId={id} />
          </div>
          <div className="cp-col"><Timeline customerId={id} version={version} title="Calls, Messages, Emails and Notes" filter /></div>
        </div>
      )}
      {tab === "files" && (
        <div className="card"><VisitFiles base={`/customers/${id}`} canAdd canManage /></div>
      )}
      {tab === "details" && (
        // Two columns of boxes; in the layout editor each box moves up or down its column, or to the other one.
        <>
        {/* Customer Info across the top, with their account at its right; then two columns of boxes. */}
        <CustomerInfoBox customer={c} tags={tags} more={more} setMore={setMore} onSaved={reload} editAsk={editAsk}
          aside={<AccountPanel key={`acct-${creditVersion}-${version}`} customerId={id} onChanged={(m) => { setNotice(m); setCreditVersion((v) => v + 1); }}
            onAddCredit={() => { setCrediting(true); window.scrollTo({ top: 0, behavior: "smooth" }); }} />} />
        <div className="cp-grid" data-lcolumns="" data-lkey="detail columns">
          <div className="cp-col">
            <CustomerNotesBox key={`notes-${c.updatedAt}`} customer={c} onSaved={reload} />
            <WorkOrdersBox key={`wo-${endedVersion}`} customerId={id} inactive={c.status === "cancelled"} onBroughtBack={(m) => { setNotice(m); reloadAll(); }} />
            <CustomerForms customerId={id} />
            <div className="card">
              <div className="row box-head">
                <h2 className="cp-h">Properties</h2>
                {c.status !== "cancelled" && <button className="btn no-print" onClick={() => setAddingProperty(!addingProperty)}>Add a property</button>}
                <BoxTools name="Properties" />
              </div>
              {addingProperty && <AddProperty customerId={id} customerName={c.name} tags={tags} onDone={(made) => {
                setAddingProperty(false); reload();
                // Added where no map code reaches (or where the map can't find it): say so now, not when it's being routed.
                setPropNote(made && autoCodes && !made.mapCode
                  ? made.lat != null
                    ? `${made.street} is outside every map code, so it has no Map Code (No MC). Open it to set one by hand, or stretch an outline over it under Settings → Map Codes.`
                    : `${made.street} couldn't be found on the map yet, so it has no pin and no Map Code. Open it and set its pin under Pin Location.`
                  : null);
              }} />}
              {propNote && <p className="notice warn" role="status">{propNote}</p>}
              {current.length > 0 && (
                <div className="cl-stats" role="tablist" aria-label="Properties" style={{ marginTop: 8 }} data-properties-filter>
                  {PROP_TABS.map((k) => (
                    <button key={k} type="button" role="tab" aria-selected={propTab === k} className={propTab === k ? "on" : ""} onClick={() => setPropTab(k)}>{PROP_TAB_LABELS[k]} <b>{propCounts[k].length}</b></button>
                  ))}
                </div>
              )}
              {shownProps.length ? <PropertyTable rows={shownProps} tags={tags} autoCodes={autoCodes} />
                : <Empty>{!current.length ? "Not on any property yet." : `No ${PROP_TAB_LABELS[propTab].toLowerCase()} properties.`}</Empty>}
              {past.length > 0 && (
                <>
                  <button className="btn" onClick={() => setShowPast(!showPast)}>{showPast ? "Hide" : "Show"} past properties ({past.length})</button>
                  {showPast && <PropertyTable rows={past} tags={tags} past />}
                </>
              )}
            </div>
            <LinkedEstimates customerId={id} />
            <CustomerBilling customerId={id} key={`billing-${creditVersion}-${payVersion}`} hideSummary />
            <PaymentsAndCredits onAddPayment={() => setPaying(true)} onAddCredit={() => { setCrediting(true); window.scrollTo({ top: 0, behavior: "smooth" }); }} customerId={id} key={`pays-${creditVersion}`} showProperty={current.length + past.length > 1} onCreditsChanged={() => setCreditVersion((v) => v + 1)}
              onPaymentsChanged={() => { setPayVersion((v) => v + 1); setVersion((v) => v + 1); }} />
            <StatsBox customerId={id} />
            <LinkedTodos customerId={id} customer={{ id, name: customerName(c) }} />
          </div>
          <div className="cp-col">
            <CallNotes customerId={id} customerName={c.name} onSaved={() => setVersion((v) => v + 1)} />
            <Timeline customerId={id} version={version} />
            <PaymentMethodsCard key={`pm-${endedVersion}`} customerId={id} customerName={c.name} onNotice={setNotice}
              needsCard={(c.properties ?? []).filter((p: any) => p.needsCard).map((p: any) => ({ street: p.street, why: p.needsCard }))} />
            <InvoiceDefaultsBox customer={c} onEdit={() => setEditAsk((n) => n + 1)} onSaved={reload} />
            <PortalBox customer={c} busy={action.busy} onViewAs={viewAs} />
            <CustomerLevelBilling customerId={id} />
            {c.cancellations.length > 0 && (
              <div className="card">
                <div className="box-head"><h2 className="cp-h">Made Inactive</h2><BoxTools name="Made Inactive" /></div>
                <ul className="plain-list">
                  {c.cancellations.map((x: any) => (
                    <li key={x.id}>
                      <strong>{x.reasonLabel}</strong> <span className="muted">effective {fmtDate(x.effectiveDate)}{x.reactivatedAt ? ` · reactivated ${fmtDate(x.reactivatedAt)}` : ""}</span>
                      {x.comment && <div>{x.comment}</div>}
                      <CancelEffectsList effects={x.effects} />
                    </li>
                  ))}
                </ul>
              </div>
            )}
            <div className="card" data-ltitle="Photos & Documents"><VisitFiles base={`/customers/${id}`} canAdd canManage /></div>
          </div>
        </div>
        </>
      )}
    </>
  );
}

/** The Properties box's filter: every property they're on now, or only the active (or inactive) ones. */
const PROP_TABS = ["all", "active", "lead", "inactive"] as const;
type PropTab = (typeof PROP_TABS)[number];
const PROP_TAB_LABELS: Record<PropTab, string> = { all: "All", active: "Active", lead: "Lead", inactive: "Inactive" };

function PropertyTable({ rows, tags, past, autoCodes }: { rows: any[]; tags: any[]; past?: boolean; /** Map Codes come from the outlines: a property without one is flagged. */ autoCodes?: boolean }) {
  return (
    <div className="tablewrap">
      <table>
        <thead><tr><th>Address</th><th>Type</th><th>Role</th><th>Lawn</th><th>Last serviced</th><th>Next service</th><th>Tags</th><th>{past ? "Dates" : "Status"}</th></tr></thead>
        <tbody>{rows.map((p) => (
          <tr key={p.assignmentId}>
            <td><Link href={`/properties/${p.id}`}><strong>{p.street}</strong></Link>{p.name && <div className="muted">{p.name}</div>}<div className="muted">{[p.city, p.zip].filter(Boolean).join(" ")}</div>
              {p.needsCard && !past && <div><span className="badge warn" data-tip={`${p.needsCard}. Its work can't be scheduled until one is added, or the requirement is turned off for it.`}>Needs card on file</span></div>}</td>
            <td data-prop-type>{p.propertyType || "—"}</td>
            <td>{p.both ? "Bill-to and resident" : PROPERTY_ROLE_LABELS[p.role as PropertyRole]}</td>
            <td className="nowrap">{p.lawnSqFt ? `${Math.round(p.lawnSqFt).toLocaleString()} sq ft` : "—"}{p.mapCode ? <div className="muted">MC {p.mapCode}</div> : autoCodes && !past && p.status !== "cancelled" ? <div><span className="badge warn" title="Outside every map code's outline, or not on the map yet. Open the property to see which.">No MC</span></div> : null}</td>
            <td className="nowrap">{p.lastService ? fmtDate(p.lastService) : "—"}</td>
            <td className="nowrap">{p.nextService ? fmtDate(p.nextService) : "—"}</td>
            <td><TagChips ids={p.tagIds} tags={tags} /></td>
            <td>{past ? `${fmtDate(p.startDate)} – ${fmtDate(p.endDate)}` : <Badge value={p.status} text={statusWord(p.status)} />}</td>
          </tr>
        ))}</tbody>
      </table>
    </div>
  );
}

function AddProperty({ customerId, customerName, tags, onDone }: { customerId: string; customerName: string; tags: any[]; onDone: (made?: { street: string; lat: number | null; mapCode: string | null }) => void }) {
  const [value, setValue] = useState(propertyFormValue());
  const [role, setRole] = useState<"bill_to" | "resident">("bill_to");
  const [dup, setDup] = useState<ExistingProperty | null>(null);
  const { busy, error, run } = useAction();
  const submit = (allowDuplicate = false) => {
    const body = { ...propertyBody(value), ...(role === "bill_to" ? { billToCustomerId: customerId } : { residentIds: [customerId] }), checkDuplicate: true, allowDuplicate };
    setDup(null);
    run(async () => {
      try { onDone(await api("/properties", { body })); }
      catch (e) { const d = duplicateFrom(e); if (d) { setDup(d); return; } throw e; }
    });
  };
  return (
    <form className="card inset stack" style={{ marginTop: 12 }} onSubmit={(e) => { e.preventDefault(); submit(); }}>
      <p className="muted" style={{ margin: 0 }}>A new service address. An address already in Crewdesk is refused here: open that property and move it to this customer instead.</p>
      {dup && <DuplicateAddressNotice existing={dup} forCustomer={{ id: customerId, name: customerName }} onAddAnyway={() => submit(true)} />}
      <PropertyFields value={value} onChange={setValue} tags={tags} />
      <label>This customer is the
        <select value={role} onChange={(e) => setRole(e.target.value as "bill_to" | "resident")}>
          <option value="bill_to">Bill-to (gets the invoices)</option>
          <option value="resident">Resident (tenant; gets reminders)</option>
        </select>
      </label>
      <ErrorBox error={error} />
      <div className="row"><button className="btn primary" disabled={busy}>Add property</button><button type="button" className="btn" onClick={() => onDone()}>Cancel</button></div>
    </form>
  );
}
