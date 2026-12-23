"use client";
import Link from "next/link";
import { useCanDelete } from "@/components/delete-with-history";
import { useRouter } from "next/navigation";
import { use, useState } from "react";
import { CONTACT_PHONES, FORM_OF_CONTACT_LABELS, PRIORITY_LABELS, VISIT_BILLING_LABELS, type FormOfContact, formatMoney, formatPhone, formatRateAmount, formatTaxRate, taxFor, visitNumber } from "@crewdesk/shared";
import { api, fmtDate, fmtDateTime } from "@/lib/api";
import { BackToWaitlist, windowText } from "@/components/waitlist";
import { WorkOrderWeather } from "@/components/weather";
import { useAction, useApi } from "@/lib/hooks";
import { ErrorBox, PageHead } from "@/components/ui";
import { CrewButtons, VisitForm, VisitStatus, VisitTags, crewNames, trackedLabel, visitWhen, type Visit } from "@/components/visits";
import { CallbackBadge, CallbackBox, CorrectTimes, type VisitExtras } from "@/components/visit-extras";
import { TechNotesBox, TechNotesList } from "@/components/tech-notes";
import { VisitFiles } from "@/components/visit-files";
import { VisitFieldNotes } from "@/components/field-notes";
import { areaSummary, useSizes } from "@/components/line-area";
import { WorkOrderForms } from "@/components/visit-forms";
import { useAuth } from "@/lib/auth";
import { CustomFacts, CustomFieldsCard } from "@/components/custom-fields";
import { SeriesBox, type SeriesInfo } from "@/components/visit-series";
import { BringBackPicker } from "@/components/bring-back";
import { openPdfTab } from "@/components/route-sheets";
import { BoxTools } from "@/components/box-tools";

type Detail = Visit & Omit<VisitExtras, "id" | "number" | "status" | "startedAt" | "completedAt"> & {
  seriesLeft: number; series: SeriesInfo | null; today: string; canManage: boolean; isCrew: boolean;
  /** Notes its crew sent the office from this stop (the office sees all; a tech their own). */
  fieldNotes?: { id: string; body: string; scope: "visit" | "property"; by: string | null; at: string; reviewed: boolean; shared: boolean }[];
};

export default function WorkOrder({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params);
  // The names of the property's size fields, for a line priced from one of them.
  const sizes = useSizes();
  const router = useRouter();
  const data = useApi<Detail>(`/visits/${id}`);
  const [editing, setEditing] = useState(false);
  const [bringing, setBringing] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const act = useAction();
  const { me } = useAuth();
  const canDelete = useCanDelete();
  const v = data.data;
  if (data.error) return <><PageHead title="Work Order" /><ErrorBox error={data.error} /></>;
  if (!v) return <PageHead title="Work Order" sub="Loading…" />;
  const update = (next: Visit) => data.setData({ ...v, ...next });
  const mapUrl = v.property ? (v.property.lat != null ? `https://www.google.com/maps/search/?api=1&query=${v.property.lat},${v.property.lng}` : `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(v.property.address)}`) : null;
  const remove = (scope: "one" | "following") => act.run(async () => { await api(`/visits/${v.id}?scope=${scope}`, { method: "DELETE" }); router.push("/visits"); });
  // On level billing, only the lines its agreement doesn't cover are invoiced from the work order.
  const canInvoice = v.canManage && (v.billing === "invoice" || (v.billing === "level" && v.lines.some((l) => !l.covered))) && !v.invoiced && v.status !== "skipped" && v.status !== "cancelled" && v.status !== "held" && v.lines.length > 0;
  // Cancelled with its customer, property or package: kept for its history, and nothing is done to it until it's brought back.
  // On hold (its package is paused, or was when the round's months went by): the same, until it's put back.
  const held = v.status === "held";
  const gone = v.status === "cancelled" || held;
  const unhold = () => act.run(async () => { update(await api<Visit>(`/visits/${v.id}/unhold`, { method: "POST" })); setNotice("It's on the waiting list."); });

  return (
    <>
      <PageHead title={`${visitNumber(v.number)} ${v.title}`} back="/visits"
        sub={<><VisitStatus v={v} />{v.kind === "callback" && <> <CallbackBadge kind={v.kind} /></>} · {visitWhen(v)}{v.seriesId ? ` · ${v.repeatLabel ?? "repeats"}` : ""}{v.tags?.length ? <> · <VisitTags v={v} /></> : null}</>}>
        {mapUrl && <a className="btn" href={mapUrl} target="_blank" rel="noopener noreferrer">Directions</a>}
        {v.canManage && !editing && !gone && <button className="btn" onClick={() => setEditing(true)}>Edit</button>}
        {v.canManage && v.status === "cancelled" && !v.cancelled?.with && <button className="btn primary" onClick={() => setBringing(!bringing)}>Bring back…</button>}
        {v.canManage && held && !v.held?.paused && <button className="btn primary" disabled={act.busy} onClick={unhold}>Put on the waiting list</button>}
        {canInvoice && v.status !== "completed" && (
          <button className="btn" disabled={act.busy} title="This work order's bill, to leave on the customer's door (for a customer with no cell phone or email). When its invoice is sent, it counts as delivered and isn't mailed."
            onClick={() => act.run(() => openPdfTab(`/visits/${v.id}/door-bill.pdf`, `door-bill-${visitNumber(v.number)}.pdf`, "Couldn't make the bill"))}>Print door bill</button>
        )}
        {canInvoice && (
          <button className="btn primary" disabled={act.busy} onClick={() => act.run(async () => { const r = await api<{ invoiceId: string }>(`/visits/${v.id}/invoice`, { method: "POST" }); router.push(`/invoices/${r.invoiceId}`); })}>Create invoice</button>
        )}
      </PageHead>
      <ErrorBox error={act.error} />
      {notice && <div className="notice" role="status">{notice} <button type="button" className="linkbtn" onClick={() => setNotice(null)}>OK</button></div>}
      {held && (
        <div className="card stack" data-held-wo style={{ marginBottom: 16 }}>
          <div><strong>This work order is on hold</strong>{v.held?.paused ? <>: {v.held.packageName ?? "its package"} is paused.</> : "."}</div>
          <div className="muted">
            It&apos;s kept as it was, with its prices, notes and photos, off the waiting list and the schedule, and it can&apos;t be invoiced.{" "}
            {v.held?.paused
              ? <>Resume the package{v.property ? <> on <Link href={`/properties/${v.property.id}`}>the property&apos;s page</Link></> : null} (Work Orders) and it goes back on the waiting list.</>
              : v.held?.passed
                ? <>Its months went by while {v.held.packageName ?? "its package"} was paused, so Resume left it here.{v.canManage ? " Put it on the waiting list to do it late, or delete it." : ""}</>
                : <>{v.held?.packageName ?? "Its package"} isn&apos;t paused any more.{v.canManage ? " Put it on the waiting list, or delete it." : ""}</>}
          </div>
        </div>
      )}
      {v.status === "cancelled" && (
        <div className="card stack" data-cancelled-wo style={{ marginBottom: 16 }}>
          <div>
            <strong>This work order was cancelled</strong>
            {v.cancelled?.effectiveDate ? <> effective {fmtDate(v.cancelled.effectiveDate)}</> : null}{v.cancelled?.reason ? <>: {v.cancelled.reason}</> : null}{v.cancelled?.by ? <span className="muted"> · by {v.cancelled.by}</span> : null}.
            {v.cancelled?.comment && <div style={{ whiteSpace: "pre-wrap" }}>{v.cancelled.comment}</div>}
          </div>
          <div className="muted">
            {v.cancelled?.wasOn ? `It was scheduled for ${fmtDate(v.cancelled.wasOn)}.` : "It was on the waiting list."} It&apos;s kept with its prices, notes and photos, off the schedule and the waiting list, and is never invoiced.{" "}
            {v.canManage && (v.cancelled?.with === "package"
              ? <>It&apos;s a round of a package: bring the package back{v.property ? <> from <Link href={`/properties/${v.property.id}`}>the property&apos;s page</Link></> : null} (Work Orders, under the cancelled packages) and its rounds still to come return with it.</>
              : v.cancelled?.with === "series"
                ? <>It&apos;s one of a repeating work order: bring that back from <Link href={`/customers/${v.customer.id}`}>the customer&apos;s page</Link> (Work Orders → Cancelled).</>
                : <>Bring back puts it on the waiting list again, at the price it had or today&apos;s.</>)}
          </div>
          {bringing && (
            <BringBackPicker bare scope={{ customerId: v.customer.id }} only={{ kind: "workOrder", id: v.id }} closeLabel="Leave it cancelled"
              onClose={() => setBringing(false)} onDone={(m) => { setBringing(false); setNotice(m); data.reload(); }} />
          )}
        </div>
      )}
      {editing ? (
        <VisitForm visit={v} onCancel={() => setEditing(false)} onSaved={() => { setEditing(false); data.reload(); }} />
      ) : (
        <div className="grid cols-2">
          <div className="card stack">
            <div className="box-head"><h2 style={{ margin: 0 }}>Where and Who</h2><BoxTools name="Where and Who" /></div>
            <dl className="facts">
              <dt>Customer</dt><dd>{v.canManage ? <Link href={`/customers/${v.customer.id}`}>{v.customer.name}</Link> : v.customer.name}{v.customer.phone ? ` · ${v.customer.phone}` : ""}</dd>
              {v.property && <><dt>Property</dt><dd>{v.canManage ? <Link href={`/properties/${v.property.id}`}>{v.property.address}</Link> : v.property.address}{v.property.name ? ` (${v.property.name})` : ""}</dd></>}
              {v.property?.gateCode && <><dt>Gate code</dt><dd>{v.property.gateCode}</dd></>}
              {v.property?.pets && <><dt>Pets</dt><dd>{v.property.pets}</dd></>}
              {v.property?.accessNotes && <><dt>Access</dt><dd>{v.property.accessNotes}</dd></>}
              {(v.property?.contacts ?? []).map((k, i) => (
                <div key={i} style={{ display: "contents" }}>
                  <dt>{k.relation}</dt>
                  <dd>
                    {k.name}{k.nickname && k.nickname !== k.name && <span className="muted"> “{k.nickname}”</span>}
                    {CONTACT_PHONES.filter(([key]) => k[key]).map(([key, label]) => <span key={key}> · {label} <a href={`tel:${k[key]}`}>{formatPhone(k[key]!)}</a></span>)}
                    {k.email && <> · <a href={`mailto:${k.email}`}>{k.email}</a></>}
                    {k.formOfContact && <span className="muted"> · prefers {FORM_OF_CONTACT_LABELS[k.formOfContact as FormOfContact]?.toLowerCase()}</span>}
                    {k.notes && <div className="muted" style={{ whiteSpace: "pre-wrap" }}>{k.notes}</div>}
                  </dd>
                </div>
              ))}
              {v.property?.lawnSqFt && <><dt>Lawn</dt><dd>{Math.round(v.property.lawnSqFt).toLocaleString()} sq ft</dd></>}
              <CustomFacts target="property" values={v.property?.custom} />
              {v.location && <><dt>Location</dt><dd>{v.location}</dd></>}
              <dt>When</dt><dd>{visitWhen(v)}</dd>
              <dt>Truck</dt><dd>{v.crew && <span className="visit-dot" style={{ background: v.crew.color }} />}{crewNames(v) || "No truck yet"}</dd>
              {v.budgetedHours != null && <><dt>Budgeted</dt><dd>{v.budgetedHours} hour{v.budgetedHours === 1 ? "" : "s"}</dd></>}
              {v.releaseOn && <><dt>Eligible from</dt><dd>{fmtDate(v.releaseOn)}</dd></>}
              {v.dueBy && <><dt>Due by</dt><dd>{fmtDate(v.dueBy)}</dd></>}
              {v.minDaysAfterLast && <><dt>Minimum gap</dt><dd>{v.minDaysAfterLast} days after the last service</dd></>}
              {v.priority && v.priority !== "normal" && <><dt>Priority</dt><dd>{PRIORITY_LABELS[v.priority]}</dd></>}
              {v.windowStart && <><dt>Appointment</dt><dd>{windowText(v.windowStart, v.windowEnd ?? null)}</dd></>}
              {v.earlyReason && <><dt>Scheduled early</dt><dd>{v.earlyReason}</dd></>}
              {v.backReason && !v.date && <><dt>Back on the waiting list</dt><dd>{v.backReason}</dd></>}
              {v.notes && <><dt>Notes</dt><dd style={{ whiteSpace: "pre-wrap" }}>{v.notes}</dd></>}
              {!v.canManage && !!v.techNotes?.length && <><dt>For the tech</dt><dd><TechNotesList notes={v.techNotes} /></dd></>}
            </dl>
            {(v.canManage || v.isCrew) && !gone && <CrewButtons v={v} onChange={update} />}
            {v.canManage && v.date && (v.status === "open" || v.status === "on_site") && <BackToWaitlist visitId={v.id} onDone={data.reload} />}
            {v.canManage && !v.date && v.status === "open" && <p className="muted" style={{ margin: 0 }}>No date yet: it&apos;s on the <Link href="/waitlist">waiting list</Link>.</p>}
          </div>
          <div className="card stack">
            <div className="box-head"><h2 style={{ margin: 0 }}>Work and Billing</h2><BoxTools name="Work and Billing" /></div>
            <table className="pt-lines">
              <tbody>{v.lines.map((l) => (
                <tr key={l.id}><td>{l.description}{areaSummary(l, v.property, sizes.names) ? <span className="muted"> · {areaSummary(l, v.property, sizes.names)}</span> : null}{l.quantity !== 1 ? ` × ${l.quantity}` : ""}{l.budgetedHours ? <span className="muted"> · {l.budgetedHours} h</span> : null}{v.canManage && l.taxRate ? <span className="muted"> · taxed {formatTaxRate(l.taxRate)}</span> : null}{l.covered && <span className="muted"> · included in level billing</span>}</td>
                  {v.canManage && <td className={`num${l.covered ? " line-covered" : ""}`}>{formatMoney(l.amountCents)}</td>}</tr>
              ))}</tbody>
              {v.canManage && (() => {
                const tax = taxFor(v.lines.map((l) => ({ quantity: l.quantity, unitPriceCents: l.unitPriceCents ?? 0, taxRate: l.taxRate ?? 0 })));
                return (
                  <tfoot>
                    {tax > 0 && <tr><td>Sales tax</td><td className="num">{formatMoney(tax)}</td></tr>}
                    <tr className="total"><td>Total</td><td className="num">{formatMoney((v.totalCents ?? 0) + tax)}</td></tr>
                  </tfoot>
                );
              })()}
            </table>
            {!v.lines.length && <p className="muted" style={{ margin: 0 }}>No line items.</p>}
            <dl className="facts">
              <dt>Billing</dt><dd>{v.levelAgreement
                ? <><span className="badge lb">{v.levelAgreement.label}</span> {v.canManage ? <Link href={`/level-billing/${v.levelAgreement.id}`}>{v.levelAgreement.name}</Link> : v.levelAgreement.name}{v.canManage && v.billableCents != null && <span className="muted"> · {v.billableCents ? `${formatMoney(v.billableCents)} invoiced from this work order` : "nothing else to invoice"}</span>}</>
                : VISIT_BILLING_LABELS[v.billing]}</dd>
              {v.invoice && <><dt>Invoice</dt><dd><Link href={`/invoices/${v.invoice.id}`}>{v.invoice.number ? `Invoice ${v.invoice.number}` : "Draft invoice"}</Link> · {v.invoice.status}{v.invoice.billedTo && <span data-billed-to> · billed to <Link href={`/customers/${v.invoice.billedTo.id}`}>{v.invoice.billedTo.name}</Link>, the bill-to on the service date</span>}</dd></>}
              {v.startedAt && <><dt>Arrived</dt><dd>{fmtDateTime(v.startedAt)}</dd></>}
              {v.status === "on_site" && v.pausedAt && <><dt>Stopped for now</dt><dd data-stopped-fact="">{fmtDateTime(v.pausedAt)}{v.pauseReason ? `: ${v.pauseReason}` : ""}{v.workedMinutes != null && Math.round(v.workedMinutes) > 0 ? ` · ${trackedLabel(Math.round(v.workedMinutes))} worked so far` : ""}</dd></>}
              {v.resumedAt && !(v.status === "on_site" && v.pausedAt) && <><dt>Started again</dt><dd>{fmtDateTime(v.resumedAt)}{v.status === "on_site" && v.workedMinutes != null ? ` · ${trackedLabel(Math.round(v.workedMinutes))} worked so far` : ""}</dd></>}
              {v.completedAt && <><dt>Completed</dt><dd>{fmtDateTime(v.completedAt)}{v.finishedBy ? ` by ${v.finishedBy}` : ""}{v.trackedMinutes != null ? ` · ${trackedLabel(v.trackedMinutes)} on site` : ""}{v.timedMinutes != null && v.trackedMinutes != null && v.timedMinutes < v.trackedMinutes ? ` (counts as ${trackedLabel(v.timedMinutes)} in budgeted hours: it was side by side with another stop)` : ""}</dd></>}
              {v.skippedAt && <><dt>Skipped</dt><dd>{fmtDateTime(v.skippedAt)}{v.finishedBy ? ` by ${v.finishedBy}` : ""}: {v.skipReason}</dd></>}
              {v.canManage && (v.status === "completed" || (v.status === "on_site" && !v.pausedAt)) && (
                <><dt>Times</dt><dd className="stack" style={{ gap: 6 }}><CorrectTimes v={v} onDone={(next, m) => { update(next as Visit); setNotice(m); }} /></dd></>
              )}
              {v.completionNotes && <><dt>Crew notes</dt><dd style={{ whiteSpace: "pre-wrap" }}>{v.completionNotes}</dd></>}
              {v.createdBy && <><dt>Made by</dt><dd>{v.createdBy}</dd></>}
            </dl>
            {/* A finished work order is the owner's to delete. Whatever is deleted goes to the Recycle Bin. */}
            {v.canManage && !v.invoiced && (v.status !== "completed" || canDelete) && (
              <div className="row">
                {v.seriesId && !gone ? (
                  <>
                    <button className="btn danger" disabled={act.busy} onClick={() => confirm("Delete just this work order? It goes to the Recycle Bin, where the owner can put it back.") && remove("one")}>Delete this one</button>
                    <button className="btn danger" disabled={act.busy} onClick={() => confirm(`Delete this one and the later open ones (${v.seriesLeft})? They go to the Recycle Bin together, where the owner can put them back.`) && remove("following")}>Delete this and later</button>
                  </>
                ) : <button className="btn danger" disabled={act.busy} onClick={() => confirm((held ? "Delete this work order? Its prices and notes go with it." : gone ? "Delete this cancelled work order? Its prices and notes go with it." : "Delete this work order?") + " It goes to the Recycle Bin, where the owner can put it back.") && remove("one")}>Delete</button>}
              </div>
            )}
          </div>
        </div>
      )}
      {!editing && !!v.fieldNotes?.length && <div style={{ marginTop: 16 }}><VisitFieldNotes notes={v.fieldNotes} canReview={v.canManage} onChanged={data.reload} /></div>}
      {!editing && v.canManage && <div style={{ marginTop: 16 }}><TechNotesBox visitId={v.id} /></div>}
      {!editing && v.series && <div style={{ marginTop: 16 }}><SeriesBox series={v.series} visitId={v.id} visitDate={v.date} today={v.today} canManage={v.canManage} onChanged={data.reload} /></div>}
      {!editing && !!v.forms?.length && <div style={{ marginTop: 16 }}><WorkOrderForms visitId={v.id} forms={v.forms} onChanged={data.reload} /></div>}
      {!editing && me?.access?.chemicalTracking && v.status === "completed" && <div style={{ marginTop: 16 }}><WorkOrderWeather visitId={v.id} /></div>}
      {!editing && <CallbackBox v={v} canManage={v.canManage} onMade={(made) => { setNotice(`Callback ${visitNumber(made.number)} made.`); data.reload(); }} />}
      {!editing && v.status === "completed" && <VisitProducts visitId={v.id} completedAt={v.completedAt} />}
      {!editing && me?.access?.chemicalTracking && v.status === "completed" && <ChemicalRecordLink visitId={v.id} completedAt={v.completedAt} />}
      {!editing && <div style={{ marginTop: 16 }}><CustomFieldsCard target="workorder" id={v.id} canEdit={v.canManage || v.isCrew} values={v.custom ?? {}} onSaved={(custom) => update({ ...v, custom })} /></div>}
      {!editing && <div style={{ marginTop: 16 }}><VisitFiles visitId={v.id} canAdd={v.canManage || v.isCrew} canManage={v.canManage} meId={me?.user.id} /></div>}
    </>
  );
}

interface AppliedProduct { id: string; productName: string; epaRegNo: string | null; rateName: string | null; amountPer1000: number; areaSqFt: number; amount: number; unit: string; costCents?: number | null; costDate: string }

/** What the work order applied, saved when it was completed, with its cost on that day (office only). */
function VisitProducts({ visitId, completedAt }: { visitId: string; completedAt: string | null }) {
  const rows = useApi<AppliedProduct[]>(`/visits/${visitId}/products?c=${completedAt ?? ""}`);
  const list = rows.data ?? [];
  if (!list.length) return null;
  const showCost = list.some((r) => "costCents" in r);
  const total = list.reduce((s, r) => s + (r.costCents ?? 0), 0);
  return (
    <div className="card tablewrap" style={{ marginTop: 16 }}>
      <div className="box-head"><h3 style={{ marginTop: 0 }}>Products Applied</h3><BoxTools name="Products Applied" /></div>
      <table>
        <thead><tr><th>Product</th><th>Rate</th><th>Area</th><th>Amount</th>{showCost && <th>Cost</th>}</tr></thead>
        <tbody>{list.map((r) => (
          <tr key={r.id}>
            <td>{r.productName}{r.epaRegNo && <div className="muted">EPA {r.epaRegNo}</div>}</td>
            <td>{r.rateName ? `${r.rateName}: ` : ""}{formatRateAmount(r.amountPer1000, r.unit)} / 1,000</td>
            <td>{Math.round(r.areaSqFt).toLocaleString("en-US")} sq ft</td>
            <td>{formatRateAmount(r.amount, r.unit)}</td>
            {showCost && <td>{r.costCents == null ? <span className="muted">no cost on {r.costDate}</span> : formatMoney(r.costCents)}</td>}
          </tr>
        ))}</tbody>
        {showCost && <tfoot><tr><td colSpan={4}><strong>Material</strong> <span className="muted">(prices on {list[0].costDate})</span></td><td><strong>{formatMoney(total)}</strong></td></tr></tfoot>}
      </table>
    </div>
  );
}

/** The work order's chemical application record (ODAFF), when it has one. */
function ChemicalRecordLink({ visitId, completedAt }: { visitId: string; completedAt: string | null }) {
  const recs = useApi<{ id: string; issues: string[] }[]>(`/chemical-records?visitId=${visitId}&c=${completedAt ?? ""}`);
  const r = recs.data?.[0];
  if (!r) return null;
  return (
    <div className="card" style={{ marginTop: 16 }}>
      <strong>Chemical application record</strong>{" "}
      {r.issues.length ? <span className="badge warn">{r.issues.length} missing</span> : <span className="badge ok">complete</span>}{" "}
      <Link href={`/chemical-tracking/records/${r.id}`}>Open record</Link>
    </div>
  );
}
