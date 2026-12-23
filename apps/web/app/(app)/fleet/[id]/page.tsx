"use client";
import { DeleteWithHistory, useCanDelete } from "@/components/delete-with-history";
import { isInactive } from "@crewdesk/shared";
import Link from "next/link";
import { use, useState } from "react";
import { api, fmtDate, fmtDateTime, money } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { useAction, useApi } from "@/lib/hooks";
import { Badge, Empty, ErrorBox, PageHead, formValues } from "@/components/ui";
import { AssetFields, assetBody } from "@/components/asset-form";
import { FuelLog, TotalCostOfOwnership } from "@/components/fuel-log";
import { DocumentList } from "@/components/documents";
import { QrCode, assetQrUrl, qrSvg } from "@/components/qr";
import { MaintenanceHistory } from "@/components/maintenance-history";
import { RenewalBadge, ScheduleNoteEditor, ScheduleReminderEditor, leadInUse, leadPlaceholder } from "@/components/maintenance-reminders";
import { CustomFieldsCard } from "@/components/custom-fields";
import { AssetPasscode, isDeviceType, useOpensPasscodes } from "@/components/asset-passcode";
import { TO_BIN } from "@/lib/bin";

export default function AssetDetail({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params);
  const { can } = useAuth();
  const canDelete = useCanDelete();
  const [deleting, setDeleting] = useState(false);
  const asset = useApi(`/assets/${id}`);
  const employees = useApi<any[]>("/employees");
  const [editing, setEditing] = useState(false);
  const [addingSchedule, setAddingSchedule] = useState(false);
  const [remindFor, setRemindFor] = useState<string | null>(null);
  const [noteFor, setNoteFor] = useState<string | null>(null);
  const fleet = useApi<{ renewalRemindDays?: number[]; remindMilesBefore?: number | null; remindHoursBefore?: number | null; remindDaysBefore?: number | null }>("/assets/settings");
  const edit = useAction();
  const sched = useAction();
  const meter = useAction();
  const a = asset.data;
  const opensPasscodes = useOpensPasscodes();
  const device = !!a && isDeviceType(a.type);
  const activeStaff = (employees.data ?? []).filter((e) => !isInactive(e.status));
  const nameOf = (id: string | null) => { const e = id && employees.data?.find((x) => x.id === id); return e ? `${e.firstName} ${e.lastName}` : ""; };
  if (!a) return <ErrorBox error={asset.error} />;

  const createWorkOrder = (s: any) =>
    api("/work-orders", { body: { assetId: a.id, scheduleId: s.id, title: s.name, ...(s.notes ? { description: s.notes } : {}), priority: s.due.status === "overdue" ? "high" : "medium", assignedToId: s.assignedToId ?? null } })
      .then(asset.reload, (e) => alert(e.message));

  return (
    <>
      <PageHead title={a.name} sub={[a.year, a.make, a.model, a.licensePlate, a.vin, a.serialNumber ? `S/N ${a.serialNumber}` : null, a.assignedEmployeeId && nameOf(a.assignedEmployeeId) ? `assigned to ${nameOf(a.assignedEmployeeId)}` : null].filter(Boolean).join(" · ")}>
        <Badge value={a.status} menu="assetStatus" />
        {can("manager", "fleet") && <button className="btn" onClick={() => setEditing(!editing)}>{editing ? "Close" : "Edit"}</button>}
        {canDelete && <button type="button" className="btn danger" title="Delete this record and what goes with it, to the Recycle Bin (the owner only)" onClick={() => setDeleting(true)}>Delete…</button>}
      </PageHead>
      {a.crew ? (
        <p className="muted" style={{ marginTop: -6 }}>Goes out as <Link href="/crews" style={{ fontWeight: 600 }}><span className="visit-dot" style={{ background: a.crew.color }} />{a.crew.name}</Link> on the dispatch board{a.crew.active ? "" : " (inactive truck)"} · <Link href="/dispatch">dispatch board</Link> · <Link href={`/visits?crew=${a.crew.id}`}>its work orders</Link></p>
      ) : a.type === "vehicle" ? (
        <p className="muted" style={{ marginTop: -6 }}>Not tied to a truck yet. Work orders go to trucks (People → <Link href="/crews">Trucks &amp; Crews</Link>); give a truck this vehicle's name, or pick it under Vehicle in Fleet there, and the two are one.</p>
      ) : null}
      {deleting && <DeleteWithHistory kind="asset" id={id} onClose={() => setDeleting(false)} onDone={() => { window.location.href = "/fleet"; }} />}
      {editing && (
        <div className="card">
          <form className="stack" onSubmit={(e) => {
            e.preventDefault();
            const body = assetBody(formValues(e.currentTarget));
            edit.run(async () => { await api(`/assets/${id}`, { method: "PATCH", body }); setEditing(false); asset.reload(); });
          }}>
            <AssetFields initial={a} employees={employees.data ?? []} />
            <ErrorBox error={edit.error} />
            <div><button className="btn primary" disabled={edit.busy}>Save</button></div>
          </form>
        </div>
      )}
      {opensPasscodes && (
        <div className="card stack" style={{ gap: 6 }}>
          <h2 style={{ margin: 0 }}>Passcode</h2>
          <p className="muted" style={{ margin: 0, fontSize: 13 }}>What unlocks it, for a tablet or phone. Kept encrypted; only owners and admins see this box, and each showing is written down.{a.assignedEmployeeId ? ` It also shows on ${nameOf(a.assignedEmployeeId) || "the assigned person"}'s page.` : ""}</p>
          <AssetPasscode assetId={a.id} />
        </div>
      )}
      {/* A tablet or phone has no odometer, engine hours, registration or fuel: those boxes are left off its page. */}
      {!device && <div className="stats">
        <div className="stat"><div className="v">{a.odometer.toLocaleString()}</div><div className="l">Odometer (mi)</div></div>
        <div className="stat"><div className="v">{a.engineHours.toLocaleString()}</div><div className="l">Engine hours</div></div>
        <div className="stat"><div className="v">{money(a.totalMaintenanceCostCents)}</div><div className="l">Lifetime maintenance cost</div></div>
        <div className="stat"><div className="v" style={{ fontSize: 16 }}>{fmtDate(a.registrationExpires)}</div><div className="l">Registration expires</div><RenewalBadge date={a.registrationExpires} remindDays={fleet.data?.renewalRemindDays} /></div>
        <div className="stat"><div className="v" style={{ fontSize: 16 }}>{fmtDate(a.insuranceExpires)}</div><div className="l">Insurance expires</div><RenewalBadge date={a.insuranceExpires} remindDays={fleet.data?.renewalRemindDays} /></div>
      </div>}
      {!device && <div className="card">
        <h2>Log Meter Reading</h2>
        <form className="row" onSubmit={(e) => {
          e.preventDefault();
          const form = e.currentTarget;
          const body = formValues(form);
          meter.run(async () => { await api(`/assets/${id}/meter`, { body }); form.reset(); asset.reload(); });
        }}>
          <input name="odometer" type="number" min="0" placeholder="Odometer" style={{ width: 160 }} />
          <input name="engineHours" type="number" min="0" step="0.1" placeholder="Engine hours" style={{ width: 160 }} />
          <button className="btn" disabled={meter.busy}>Save reading</button>
          <ErrorBox error={meter.error} />
        </form>
      </div>}
      <div className="card">
        <div className="row" style={{ justifyContent: "space-between", marginBottom: 8 }}>
          <h2 style={{ margin: 0 }}>Preventive Maintenance Schedules</h2>
          {can("manager", "fleet") && <button className="btn primary" onClick={() => setAddingSchedule(!addingSchedule)}>{addingSchedule ? "Cancel" : "Add schedule"}</button>}
        </div>
        {addingSchedule && (
          <form className="stack card" onSubmit={(e) => {
            e.preventDefault();
            const body = { ...formValues(e.currentTarget), assetId: id };
            sched.run(async () => { await api("/assets/schedules", { body }); setAddingSchedule(false); asset.reload(); });
          }}>
            <p className="muted" style={{ margin: 0 }}>Whichever interval comes first triggers the service. Leave last-service fields blank to count from today. The person assigned gets its reminders, and repair orders made from it go to them.</p>
            <div className="formgrid">
              <label>Service<input name="name" required placeholder="Oil & filter change" /></label>
              <label>Every X miles<input name="intervalMiles" type="number" min="1" /></label>
              <label>Every X engine hours<input name="intervalHours" type="number" min="1" /></label>
              <label>Every X days<input name="intervalDays" type="number" min="1" /></label>
              <label>Last service date<input name="lastServiceDate" type="date" /></label>
              <label>Last service odometer<input name="lastServiceOdometer" type="number" min="0" /></label>
              <label>Last service hours<input name="lastServiceHours" type="number" min="0" /></label>
              <label>Remind miles before<input name="remindMilesBefore" type="number" min="1" placeholder={leadPlaceholder("miles", fleet.data)} /></label>
              <label>Remind engine hours before<input name="remindHoursBefore" type="number" min="1" step="0.5" placeholder={leadPlaceholder("hours", fleet.data)} /></label>
              <label>Remind days before<input name="remindDaysBefore" type="number" min="1" placeholder={leadPlaceholder("days", fleet.data)} /></label>
              <label>Assign to
                <select name="assignedToId" defaultValue="">
                  <option value="">No one</option>
                  {activeStaff.map((e) => <option key={e.id} value={e.id}>{e.firstName} {e.lastName}</option>)}
                </select>
              </label>
            </div>
            <label>Notes<textarea name="notes" rows={3} maxLength={2000} placeholder="e.g. 5W-30 synthetic, 6 qts, filter #PH3614; done at Main St. Auto" /></label>
            <ErrorBox error={sched.error} />
            <div><button className="btn primary" disabled={sched.busy}>Save schedule</button></div>
          </form>
        )}
        {a.schedules.length ? (
          <div className="tablewrap"><table>
            <thead><tr><th>Service</th><th>Interval</th><th>Last done</th><th>Next due</th><th>Status</th><th>Assigned to</th><th>Reminder</th><th /></tr></thead>
            <tbody>{a.schedules.map((s: any) => [
              <tr key={s.id}>
                <td>
                  {s.name}
                  {s.notes && <div className="muted schedule-note" style={{ fontSize: 13, whiteSpace: "pre-wrap", maxWidth: 260, marginTop: 2 }}>📝 {s.notes}</div>}
                  {can("manager", "fleet") && <div><button className="btn sm" style={{ marginTop: 4 }} onClick={() => setNoteFor(noteFor === s.id ? null : s.id)}>{s.notes ? "Edit note" : "Add note"}</button></div>}
                </td>
                <td className="muted">{[s.intervalMiles && `${s.intervalMiles.toLocaleString()} mi`, s.intervalHours && `${s.intervalHours} hrs`, s.intervalDays && `${s.intervalDays} days`].filter(Boolean).join(" / ")}</td>
                <td>{fmtDate(s.lastServiceDate)}<div className="muted">{s.lastServiceOdometer != null && s.intervalMiles ? `${s.lastServiceOdometer.toLocaleString()} mi` : ""}{s.lastServiceHours != null && s.intervalHours ? ` ${s.lastServiceHours} hrs` : ""}</div></td>
                <td>{[s.due.nextDueOdometer && `${s.due.nextDueOdometer.toLocaleString()} mi`, s.due.nextDueHours && `${s.due.nextDueHours} hrs`, s.due.nextDueDate && fmtDate(s.due.nextDueDate)].filter(Boolean).join(" / ")}</td>
                <td><Badge value={s.due.status} /><div className="muted">{s.due.reasons.join(", ")}</div></td>
                <td>
                  {can("manager", "fleet") ? (
                    <select aria-label={`Who looks after ${s.name}`} value={s.assignedToId ?? ""} style={{ width: 160 }}
                      onChange={(e) => api(`/assets/schedules/${s.id}`, { method: "PATCH", body: { assignedToId: e.target.value || null } }).then(asset.reload, (err) => alert(err.message))}>
                      <option value="">No one</option>
                      {[...activeStaff, ...(employees.data ?? []).filter((e) => e.id === s.assignedToId && !activeStaff.includes(e))].map((e) => <option key={e.id} value={e.id}>{e.firstName} {e.lastName}</option>)}
                    </select>
                  ) : (nameOf(s.assignedToId) || "—")}
                </td>
                <td>
                  <span style={{ fontSize: 13 }} data-lead>{(() => { const l = leadInUse(s, fleet.data); return l.text ? <>{l.text} before{!l.own && <span className="muted"> (default)</span>}</> : <span className="muted">—</span>; })()}</span>
                  {can("manager", "fleet") && <div><button className="btn sm" onClick={() => setRemindFor(remindFor === s.id ? null : s.id)}>Change</button></div>}
                </td>
                <td className="row">
                  {can("manager", "fleet") && <button className="btn sm" onClick={() => createWorkOrder(s)}>Create repair order</button>}
                  {can("manager", "fleet") && <button className="btn sm danger" aria-label="Delete this service schedule" title="Delete this service schedule and its reminders" onClick={() => confirm(`Delete schedule? ${TO_BIN}`) && api(`/assets/schedules/${s.id}`, { method: "DELETE" }).then(asset.reload)}>×</button>}
                </td>
              </tr>,
              noteFor === s.id && (
                <tr key={s.id + "-note"}><td colSpan={8}>
                  <ScheduleNoteEditor schedule={s} onClose={() => setNoteFor(null)} onSaved={() => { setNoteFor(null); asset.reload(); }} />
                </td></tr>
              ),
              remindFor === s.id && (
                <tr key={s.id + "-remind"}><td colSpan={8}>
                  <ScheduleReminderEditor schedule={s} company={fleet.data} onClose={() => setRemindFor(null)} onSaved={() => { setRemindFor(null); asset.reload(); }} />
                </td></tr>
              ),
            ])}</tbody>
          </table></div>
        ) : <Empty>No schedules yet. Add oil changes, inspections, filter swaps and so on.</Empty>}
      </div>
      <MaintenanceHistory asset={a} onChange={asset.reload} />
      {!device && <FuelLog asset={a} onChange={asset.reload} />}
      <TotalCostOfOwnership asset={a} />
      <CustomFieldsCard target="asset" id={a.id} canEdit={can("manager", "fleet")} values={a.custom ?? {}} onSaved={() => asset.reload()} />
      <div className="grid cols-2">
        <div className="card">
          <h2>Repair Orders</h2>
          {a.workOrders.length ? (
            <table><tbody>{a.workOrders.map((w: any) => (
              <tr key={w.id}>
                <td><Link href={`/work-orders?highlight=${w.id}`}>#{w.number} {w.title}</Link><div className="muted">{fmtDate(w.createdAt)}</div></td>
                <td><Badge value={w.status} menu="workOrderStatus" /></td>
                <td>{w.status === "completed" ? money(w.partsCostCents + w.laborCostCents) : <Badge value={w.priority} menu="workOrderPriority" />}</td>
              </tr>
            ))}</tbody></table>
          ) : <Empty>No repair orders.</Empty>}
        </div>
        <div className="card">
          <h2>Inspections</h2>
          {a.inspections.length ? (
            <table><tbody>{a.inspections.map((i: any) => (
              <tr key={i.id}>
                <td>{fmtDateTime(i.createdAt)}</td>
                <td><Badge value={i.passed ? "passed" : "failed"} /></td>
                <td className="muted">{i.items.filter((x: any) => !x.ok).map((x: any) => x.item).join(", ")}</td>
              </tr>
            ))}</tbody></table>
          ) : <Empty>No inspections recorded.</Empty>}
        </div>
      </div>
      <div className="card row" style={{ alignItems: "flex-start", gap: 18 }}>
        <QrCode value={assetQrUrl(a.qrCode)} size={128} />
        <div className="stack" style={{ flex: 1, minWidth: 220 }}>
          <h2 style={{ margin: 0 }}>QR Label</h2>
          <div className="muted">Scanning opens a page to inspect this {a.type.replace(/_/g, " ")}, log a reading or report an issue. No app needed.</div>
          <div>Code <code style={{ letterSpacing: ".05em" }}>{a.qrCode}</code></div>
          <div className="row">
            <Link className="btn" href={`/fleet/labels?ids=${a.id}`}>Print label</Link>
            <button className="btn" onClick={async () => {
              const url = URL.createObjectURL(new Blob([await qrSvg(assetQrUrl(a.qrCode))], { type: "image/svg+xml" }));
              Object.assign(document.createElement("a"), { href: url, download: `${a.name}-qr.svg` }).click();
              URL.revokeObjectURL(url);
            }}>Download SVG</button>
            {can("manager", "fleet") && (
              <button className="btn danger" onClick={() => confirm("Issue a new code? The current label will stop working and you'll need to print a new one.")
                && api(`/assets/${id}/regenerate-code`, { method: "POST" }).then(asset.reload)}>New code</button>
            )}
          </div>
        </div>
      </div>
      <DocumentList assetId={id} title="Asset Documents (Registration, Insurance, Manuals)" />
    </>
  );
}
