"use client";
import { DeleteWithHistory, useCanDelete } from "@/components/delete-with-history";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { use, useEffect, useRef, useState } from "react";
import {
  CONTACT_LABELS, CONTACT_METHODS, CUSTOMER_KINDS, CUSTOMER_KIND_LABELS, DELIVERY_LABELS, DELIVERY_METHODS, NOTIFY_BEFORE, NOTIFY_BEFORE_LABELS, customerName, statusWord, PROPERTY_ROLE_LABELS,
  cancelEffectsText, formatAddress, formatCustomValue, formatPhone, formatPhoneTyping, type CancelEffects, type ContactMethod, type CustomerKind, type DeliveryMethod, type NotifyBefore, type PropertyRole,
} from "@crewdesk/shared";
import { useMenus } from "@/components/menu-select";
import { api, fmtDate } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { useAction, useApi } from "@/lib/hooks";
import { Inherited, termsWords, usualTax, usualTaxWords, useUsualBilling } from "@/lib/inherited";
import { LinkedTodos } from "@/components/todos";
import { Badge, Empty, ErrorBox, PageHead } from "@/components/ui";
import { Icon } from "@/components/icons";
import { CustomerBilling } from "@/components/invoices";
import { CreditForm } from "@/components/credits";
import { CustomerLevelBilling } from "@/components/level-billing";
import { CancelEffectsList, CancelForm, ReactivateForm, NEW_CONTACT, PropertyFields, TagChips, TagPicker, customerBody, customerFormValue, propertyBody, propertyFormValue, useTags } from "@/components/customers";
import { FieldInput, NewFieldModal, fieldsChanged, useCustomFields } from "@/components/custom-fields";
import { CopyPhones, CustomerEmails, EmailComposer } from "@/components/customer-messages";
import { NewEmailCard } from "@/components/email-replies";
import { AutopayToggle, PaymentMethodsCard, PreferredPaymentSelect, useAutopayChanged } from "@/components/payment-methods";
import { AddPaymentModal } from "@/components/add-payment";
import { LinkedEstimates } from "@/components/estimates";
import { Popover, readLocal, writeLocal } from "@/components/customer-list";
import { VisitFiles } from "@/components/visit-files";
import { CustomerCalls, CustomerTexts } from "@/components/texting";
import { CustomerAutomations } from "@/components/automations";
import { CardExemptToggle } from "@/components/waitlist";
import { CustomerForms } from "@/components/visit-forms";
import { BringBackPicker } from "@/components/bring-back";
import { AccountPanel, CallNotes, PowerButton, ReachButtons, CustomerNotesBox, InvoiceDefaultsBox, PaymentsAndCredits, PortalBox, StatsBox, Timeline, WorkOrdersBox } from "@/components/customer-page";
import { TextPerson, TextsAgreed } from "@/components/contact-texting";
import { BoxTools, useBoxTab } from "@/components/box-tools";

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
  // Bumped to open Customer Info's Edit details from elsewhere on the page (Invoice Settings' Change).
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
              {addingProperty && <AddProperty customerId={id} tags={tags} onDone={(made) => {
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

/**
 * Customer Info (was Main Info): like the Property Info box, every detail is one item in one grid (so the layout
 * editor can move or hide each), and Edit details turns them into boxes to type in, saved together (the custom
 * fields with them). Preferred payment, invoice delivery, preferred contact, the pre-visit notice and the
 * card-on-file switch save as soon as they're changed (each by its own small save, never the whole customer).
 */
/** An email that, in a narrow cell, wraps after the @ rather than in the middle of a word (nothing extra is copied). */
const wrapEmail = (email: string) => { const at = email.indexOf("@"); return at < 0 ? email : <>{email.slice(0, at + 1)}<wbr />{email.slice(at + 1)}</>; };

/**
 * Customer Info: everything about the customer, and the one place to change it (there's no other Edit for a
 * customer). `editAsk`: bumped elsewhere on the page (Invoice Settings' Change) to open Edit details here.
 */
function CustomerInfoBox({ customer: c, tags, more, setMore, onSaved, aside, editAsk = 0 }: { customer: any; tags: any[]; more: boolean; setMore: (v: boolean) => void; onSaved: () => void; /** Their account, at the box's right. */ aside?: React.ReactNode; editAsk?: number }) {
  const sources = useMenus().leadSources;
  const { can } = useAuth();
  const admin = can("admin");
  const [editing, setEditing] = useState<ReturnType<typeof customerFormValue> | null>(null);
  const save = useAction();
  const act = useAction();
  const fieldList = useCustomFields("customer");
  const textingOn = !!useApi<{ connected: boolean }>("/texting/settings").data?.connected;
  const fields = fieldList.data ?? [];
  const [addingField, setAddingField] = useState(false);
  const [reason, setReason] = useState("");
  const [exempting, setExempting] = useState(false);
  const person = [c.title, c.firstName, c.lastName].filter(Boolean).join(" ");
  const active = c.status !== "cancelled";
  const boxRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!editAsk || !active) return;
    setEditing(customerFormValue(c));
    boxRef.current?.scrollIntoView({ behavior: "smooth", block: "start" });
  }, [editAsk]); // eslint-disable-line react-hooks/exhaustive-deps
  const kind = editing ? editing.kind : c.kind;
  const set = (patch: Partial<ReturnType<typeof customerFormValue>>) => setEditing((v) => (v ? { ...v, ...patch } : v));
  const item = (label: string, view: React.ReactNode, edit?: React.ReactNode, o: { wide?: boolean; key?: string } = {}) => (
    <div key={o.key ?? label} className={`prop-item${o.wide ? " wide" : ""}`} aria-label={label}>
      <div className="prop-label">{label}</div>
      {editing && edit !== undefined ? edit : <div className="prop-value">{view || <span className="muted">—</span>}</div>}
    </div>
  );
  const input = (key: keyof ReturnType<typeof customerFormValue>, label: string, props: Record<string, unknown> = {}) => (
    <input aria-label={label} value={(editing?.[key] as string) ?? ""} onChange={(e) => set({ [key]: e.target.value } as never)} {...props} />
  );
  const phoneInput = (key: "phone" | "altPhone", label: string) => (
    <input type="tel" aria-label={label} autoComplete="off" value={editing?.[key] ?? ""} onChange={(e) => set({ [key]: formatPhoneTyping(e.target.value) })} />
  );
  const showMore = more || !!editing;
  // Ticked while editing, the boxes are part of what Save details sends. Otherwise each tick saves by itself: the
  // server changes that one box on the record as it stands (not on the copy this page loaded) and answers with what
  // is now saved, shown here at once, with "Saved" or the reason it wasn't right under the boxes.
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
  const tickNoteFor = (what: "delivery" | "contact") => editing
    ? <div className="muted" data-tick-note style={{ fontSize: 13 }}>Saved when you press Save details.</div>
    : tickNote?.what === what && (tickNote.ok
      ? <div className="tick-saved" data-tick-note role="status">✓ Saved</div>
      : <div className="error" data-tick-note role="alert">Not saved: {tickNote.text}</div>);
  const delivery: DeliveryMethod[] = editing ? editing.delivery : ticked?.delivery ?? c.delivery;
  const tickDelivery = (m: DeliveryMethod, on: boolean) => {
    if (editing) return set({ delivery: on ? [...delivery, m] : delivery.filter((x) => x !== m) });
    void tick("delivery", m, on);
  };
  // Preferred contact works the same way; nothing ticked means messages go the way their invoices do.
  const contact: string[] = (editing ? editing.preferredContact : ticked?.contact ?? c.preferredContact) ?? [];
  const tickContact = (m: ContactMethod, on: boolean) => {
    if (editing) return set({ preferredContact: on ? [...contact, m] : contact.filter((x) => x !== m) });
    void tick("contact", m, on);
  };
  const notify = (v: NotifyBefore) => act.run(async () => { await api(`/waitlist/customer/${c.id}`, { method: "PUT", body: { notifyBefore: v } }); onSaved(); });
  // The company's usual terms and tax rate: shown in the fields left blank, which use them.
  const usual = useUsualBilling();
  const ownEmail = (editing ? editing.email : c.email)?.trim() || "";
  const exempt = (on: boolean) => act.run(async () => {
    await api("/waitlist/card-exempt", { method: "PUT", body: { customerId: c.id, exempt: on, reason: on ? reason : undefined } });
    setExempting(false); setReason(""); onSaved();
  });
  return (
    // data-lkey: it was called Main Info; the key keeps its place in layouts saved under that name.
    <div className="card stack" data-lkey="Main Info" ref={boxRef}>
      <div className="row" style={{ justifyContent: "space-between" }}>
        <h2 className="cp-h">Customer Info</h2>
        <div className="row">
          {active && !editing && <button type="button" className="btn no-print" data-edit-customer title="Change anything about them: name, phone numbers, email, billing address, tags, invoice defaults, custom fields and the rest" onClick={() => setEditing(customerFormValue(c))}>Edit details</button>}
          {admin && !editing && <button type="button" className="btn no-print" title="Add your own field to every customer" onClick={() => setAddingField(true)}><Icon name="plus" size={14} /> Add custom field</button>}
        </div>
      </div>
      <div className="info-split">
      <div className="info-main">
      <div className="grid prop-items cinfo-items">
        {/* What kind of client they are (a person, a business or an HOA); a property's own type is its Property Type. */}
        {item("Customer type", CUSTOMER_KIND_LABELS[c.kind as CustomerKind] ?? c.kind, editing && (
          <select aria-label="Customer type" value={editing.kind} onChange={(e) => set({ kind: e.target.value })}>
            {CUSTOMER_KINDS.map((k) => <option key={k} value={k}>{CUSTOMER_KIND_LABELS[k]}</option>)}
          </select>
        ))}
        {kind !== "residential"
          ? item(kind === "hoa" ? "HOA name" : "Company name", c.companyName, editing && input("companyName", "Company name", { required: true }))
          : (c.companyName || editing) && item("Company", c.companyName, editing && input("companyName", "Company (optional)", { placeholder: "Optional" }))}
        {/* A lead becomes a customer here (or when they accept an estimate). */}
        {c.status === "lead" && item("Status", "Lead (hasn't bought yet)", editing && (
          <select aria-label="Status" value={editing.status} onChange={(e) => set({ status: e.target.value })} data-customer-status>
            <option value="lead">Lead (hasn&apos;t bought yet)</option>
            <option value="active">Active customer</option>
          </select>
        ))}
        {item(c.kind !== "residential" ? "Contact" : "Name", person, editing && (
          <div className="row nowrap" style={{ gap: 6 }}>
            {input("title", "Title", { placeholder: "Title", maxLength: 20, style: { maxWidth: 70 } })}
            {input("firstName", "First name", { placeholder: "First", autoComplete: "off" })}
            {input("lastName", "Last name", { placeholder: "Last", autoComplete: "off" })}
          </div>
        ), { wide: !!editing })}
        {item("Cell Phone", c.phone ? (
          <>
            <a href={`tel:${c.phone}`}>{formatPhone(c.phone)}</a>
            <div className="people-texts"><TextsAgreed who={person || c.name} at={c.textServiceAt} optedOut={c.textOptOutAt} cell={c.phone || c.altPhone} path={`/texting/customers/${c.id}/service`} onChanged={onSaved} /></div>
          </>
        ) : null, editing && phoneInput("phone", "Cell Phone"))}
        {item("Other Phone", c.altPhone ? <a href={`tel:${c.altPhone}`}>{formatPhone(c.altPhone)}</a> : null, editing && phoneInput("altPhone", "Other Phone"))}
        {item("Email", c.email ? <a href={`mailto:${c.email}`}>{wrapEmail(c.email)}</a> : null, editing && input("email", "Email", { type: "email", autoComplete: "off" }))}
        {/* Invoices, receipts and billing notices go here; blank: their email. A property can have its own (Property Info). */}
        {item("Bill to email", c.billingEmail ? <a href={`mailto:${c.billingEmail}`}>{wrapEmail(c.billingEmail)}</a> : c.email ? <Inherited value={<a href={`mailto:${c.email}`}>{wrapEmail(c.email)}</a>} from="same as email" /> : null,
          editing && input("billingEmail", "Bill to email", { type: "email", autoComplete: "off", placeholder: ownEmail ? `${ownEmail} (same as email)` : "Same as email" }))}
        {item("Billing address", formatAddress({ street: c.billingStreet, city: c.billingCity, state: c.billingState, zip: c.billingZip }), editing && (
          <div className="stack" style={{ gap: 6 }}>
            {input("billingStreet", "Billing street", { placeholder: "Street" })}
            <div className="row nowrap" style={{ gap: 6 }}>
              {input("billingCity", "City", { placeholder: "City" })}
              {input("billingState", "State", { placeholder: "ST", maxLength: 2, style: { maxWidth: 60 } })}
              {input("billingZip", "ZIP", { placeholder: "ZIP", inputMode: "numeric", style: { maxWidth: 90 } })}
            </div>
          </div>
        ), { wide: true })}
        {item("Tags", <><TagChips ids={c.tagIds} tags={tags} />{!c.tagIds.length && <span className="muted">—</span>}</>, editing && <TagPicker label="" value={editing.tagIds} onChange={(tagIds) => set({ tagIds })} tags={tags} />, { wide: !!editing })}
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
              <label key={m} className="check"><input type="checkbox" disabled={ticking || act.busy || (!active && !editing)} checked={delivery.includes(m)} onChange={(e) => tickDelivery(m, e.target.checked)} /> {DELIVERY_LABELS[m]}</label>
            ))}
          </div>
          {tickNoteFor("delivery")}
        </div>
        <div className="prop-item" aria-label="Preferred contact">
          <div className="prop-label" title="How they'd rather hear from you about anything that isn't an invoice or estimate. Automations with a &quot;Message Customer&quot; step and the Set up autopay link follow it.">Preferred contact</div>
          <div className="row" style={{ gap: 12, flexWrap: "wrap" }}>
            {CONTACT_METHODS.map((m) => (
              <label key={m} className="check"><input type="checkbox" disabled={ticking || act.busy || (!active && !editing)} checked={contact.includes(m)} onChange={(e) => tickContact(m, e.target.checked)} /> {CONTACT_LABELS[m]}</label>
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
        {/* The company's own fields for customers, edited with the rest under Edit details. */}
        {fields.map((f) => (
          <div key={f.id} className="prop-item" aria-label={f.name}>
            <label className="prop-label" htmlFor={editing ? `cf-${f.id}` : undefined}>{f.name}</label>
            {editing
              ? <FieldInput f={f} value={editing.custom[f.id]} onChange={(v) => set({ custom: { ...editing.custom, [f.id]: v } })} />
              : <div className="prop-value">{formatCustomValue(f, c.custom?.[f.id]) || <span className="muted">—</span>}</div>}
          </div>
        ))}
        {/* Spouse, property manager, accounts payable: edited here under Edit details, saved with the rest. */}
        <div className="prop-item wide" aria-label="Other contacts">
          <div className="prop-label">Other contacts{editing && <span className="muted"> (spouse, property manager, accounts payable)</span>}</div>
          {editing ? (
            <div className="cinfo-contacts-edit">
              {editing.contacts.map((k, i) => {
                const setContact = (patch: Partial<typeof k>) => set({ contacts: editing.contacts.map((x, j) => (j === i ? { ...x, ...patch } : x)) });
                return (
                  <div key={i} className="cinfo-contact">
                    <input aria-label="Contact name" placeholder="Name" autoComplete="off" value={k.name} onChange={(e) => setContact({ name: e.target.value })} />
                    <input aria-label="Relation" placeholder="Relation (e.g. Spouse)" value={k.relation ?? ""} onChange={(e) => setContact({ relation: e.target.value })} />
                    <input type="tel" aria-label="Contact cell phone" placeholder="Cell phone" autoComplete="off" value={k.phone ?? ""} onChange={(e) => setContact({ phone: formatPhoneTyping(e.target.value) })} />
                    <input type="tel" aria-label="Contact other phone" placeholder="Other phone" autoComplete="off" value={k.otherPhone ?? ""} onChange={(e) => setContact({ otherPhone: formatPhoneTyping(e.target.value) })} />
                    <input type="email" aria-label="Contact email" placeholder="Email" autoComplete="off" value={k.email ?? ""} onChange={(e) => setContact({ email: e.target.value })} />
                    <label className="check"><input type="checkbox" checked={k.getsInvoices} onChange={(e) => setContact({ getsInvoices: e.target.checked })} /> Copy on invoices</label>
                    <label className="check" title="Reminders before a visit, On my way and the other service notifications the customer gets: by text to their cell phone (once they've agreed to texts), else by email"><input type="checkbox" checked={!!k.notify} onChange={(e) => setContact({ notify: e.target.checked })} /> Service notifications</label>
                    <button type="button" className="btn" onClick={() => set({ contacts: editing.contacts.filter((_, j) => j !== i) })}>Remove</button>
                  </div>
                );
              })}
              <div><button type="button" className="btn" onClick={() => set({ contacts: [...editing.contacts, NEW_CONTACT] })}>Add a contact</button></div>
            </div>
          ) : c.contacts.length ? (
            <ul className="plain-list cinfo-contacts">
              {c.contacts.map((k: any) => (
                <li key={k.id} data-contact={k.name}>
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
                  <div className="row people-texts">
                    <TextsAgreed who={k.name} at={k.textServiceAt} optedOut={k.textOptOutAt} cell={k.phone} path={`/texting/customers/${c.id}/contacts/${k.id}/service`} onChanged={onSaved} />
                    {textingOn && k.phone && !k.textOptOutAt && <TextPerson customerId={c.id} phone={k.phone} who={k.name} />}
                  </div>
                </li>
              ))}
            </ul>
          ) : <div className="prop-value"><span className="muted">None{active ? ". Add a spouse, property manager or accounts payable contact with Edit details." : ""}</span></div>}
        </div>
        {showMore && (
          <>
            {item("Customer #", String(c.number))}
            {item("County", c.county, editing && input("county", "County", { maxLength: 60 }))}
            {item("Heard about us", c.source, editing && (
              <>
                {input("source", "Heard about us", { list: "info-lead-sources" })}
                <datalist id="info-lead-sources">{sources.map((x) => <option key={x} value={x} />)}</datalist>
              </>
            ))}
            {item("Customer since", fmtDate(c.createdAt))}
            {item("Tax exempt", c.taxExempt ? `Yes${c.taxExemptNumber ? ` (${c.taxExemptNumber})` : ""}` : "No", editing && (
              <div className="stack" style={{ gap: 6 }}>
                <label className="check"><input type="checkbox" checked={editing.taxExempt} onChange={(e) => set({ taxExempt: e.target.checked })} /> Tax exempt</label>
                {editing.taxExempt && input("taxExemptNumber", "Exemption certificate number", { placeholder: "Certificate # (optional)", maxLength: 60 })}
              </div>
            ))}
            {item("Discount", c.discountPercent ? `${c.discountPercent}%` : "None", editing && input("discountPercent", "Discount %", { inputMode: "decimal", placeholder: "0" }))}
            {/* Their own rate, when they aren't exempt (blank: the property's, else the company's). */}
            {!(editing ? editing.taxExempt : c.taxExempt) && item("Sales tax rate", c.taxRate != null ? `${c.taxRate}%` : usual ? <Inherited {...usualTax(usual)} /> : <span className="muted">The usual rate</span>,
              editing && input("taxRate", "Their own tax rate (%)", { inputMode: "decimal", placeholder: usual ? usualTaxWords(usual) : "Blank: your usual rate" }))}
            {item("Days to pay", c.termsDays != null ? termsWords(c.termsDays) : usual ? <Inherited value={termsWords(usual.termsDays)} from="your usual terms" /> : <span className="muted">Your usual terms</span>,
              editing && input("termsDays", "Days to pay", { inputMode: "numeric", placeholder: usual ? `${termsWords(usual.termsDays)} (your usual terms)` : "Blank: your usual terms" }))}
            {item("PO number", c.poRequired ? "Needed on every invoice" : "Not needed", editing && (
              <label className="check"><input type="checkbox" checked={editing.poRequired} onChange={(e) => set({ poRequired: e.target.checked })} /> Needs a PO number on invoices</label>
            ))}
            {item("Notes on invoices", c.invoiceNotes ? <span style={{ whiteSpace: "pre-wrap" }}>{c.invoiceNotes}</span> : null, editing && (
              <textarea aria-label="Notes on invoices" rows={2} maxLength={2000} value={editing.invoiceNotes} placeholder="e.g. Gate code 1234. Bill to the HOA office." onChange={(e) => set({ invoiceNotes: e.target.value })} />
            ), { wide: !!editing || (c.invoiceNotes ?? "").length > 60 })}
          </>
        )}
        {editing && (
          <div className="prop-item wide" aria-label="Save details">
            <ErrorBox error={save.error} />
            <div className="row">
              <button type="button" className="btn primary" disabled={save.busy} onClick={() => save.run(async () => {
                if (editing.contacts.some((k) => !k.name.trim())) throw new Error("Each other contact needs a name (or Remove it).");
                // The whole customer goes back (delivery and the rest as they were), with these changes.
                await api(`/customers/${c.id}`, { method: "PUT", body: customerBody(editing) });
                setEditing(null); onSaved();
              })}>{save.busy ? "Saving…" : "Save details"}</button>
              <button type="button" className="btn" onClick={() => setEditing(null)}>Cancel</button>
            </div>
          </div>
        )}
      </div>
      <ErrorBox error={act.error} />
      {!editing && <div><button type="button" className="btn no-print" onClick={() => setMore(!more)}>{more ? "Show less" : "Show more"}</button></div>}
      </div>
      {aside}
      </div>
      {addingField && <NewFieldModal appliesTo="customer" onClose={() => setAddingField(false)} onSaved={() => { setAddingField(false); fieldsChanged(); }} />}
    </div>
  );
}

function AddProperty({ customerId, tags, onDone }: { customerId: string; tags: any[]; onDone: (made?: { street: string; lat: number | null; mapCode: string | null }) => void }) {
  const [value, setValue] = useState(propertyFormValue());
  const [role, setRole] = useState<"bill_to" | "resident">("bill_to");
  const { busy, error, run } = useAction();
  return (
    <form className="card inset stack" style={{ marginTop: 12 }} onSubmit={(e) => {
      e.preventDefault();
      const body = { ...propertyBody(value), ...(role === "bill_to" ? { billToCustomerId: customerId } : { residentIds: [customerId] }) };
      run(async () => { onDone(await api("/properties", { body })); });
    }}>
      <p className="muted" style={{ margin: 0 }}>A new service address. To put this customer on an address that&apos;s already in Crewdesk, open that property and use &quot;Add a person&quot;.</p>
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
