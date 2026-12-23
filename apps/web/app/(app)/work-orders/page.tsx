"use client";
import { DeleteWithHistory, useCanDelete } from "@/components/delete-with-history";
import { Suspense, useEffect, useState } from "react";
import { useSearchParams } from "next/navigation";
import { WORK_ORDER_STATUSES } from "@crewdesk/shared";
import { api, fmtDate, money } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { useAction, useApi, useNewForm } from "@/lib/hooks";
import { Badge, Empty, ErrorBox, PageHead, formValues } from "@/components/ui";
import { LabeledSelect } from "@/components/menu-select";
import { useMenuData } from "@/lib/menus";

const fmtNum = (n: number) => Math.round(n).toLocaleString();
const DUE_LABEL = { upcoming: "Upcoming", due_soon: "Coming due", overdue: "Due now" } as const;
const DUE_CLASS = { upcoming: "", due_soon: "warn", overdue: "bad" } as const;

/** Due date and/or mileage and engine hours, with how far off each is. */
function DueCell({ w, due }: { w: any; due: { status: "upcoming" | "due_soon" | "overdue"; notes: string[] } | null }) {
  const parts = [w.dueDate && fmtDate(w.dueDate), w.dueOdometer != null && `${fmtNum(w.dueOdometer)} mi`, w.dueHours != null && `${fmtNum(w.dueHours)} hrs`].filter(Boolean);
  if (!parts.length) return <>—</>;
  return (
    <div>
      <div>{parts.join(" or ")}</div>
      {due && <div title={due.notes.join("; ")}><span className={`badge ${DUE_CLASS[due.status]}`}>{DUE_LABEL[due.status]}</span> <span className="muted" style={{ fontSize: 12 }}>{due.notes[0]}</span></div>}
    </div>
  );
}

/** When it's due: a date, an odometer reading, engine hours, or any mix (whichever comes first). */
function DueFields({ w, meter }: { w?: any; meter?: { odometer: number; engineHours: number } | null }) {
  return (
    <>
      <label>Due date<input name="dueDate" type="date" defaultValue={w?.dueDate ?? ""} /></label>
      <label>Due at mileage
        <input name="dueOdometer" type="number" min="0" step="1" defaultValue={w?.dueOdometer ?? ""} placeholder="e.g. 45000" />
        {meter && <span className="muted" style={{ fontSize: 12 }}>Now {fmtNum(meter.odometer)} mi</span>}
      </label>
      <label>Due at engine hours
        <input name="dueHours" type="number" min="0" step="0.1" defaultValue={w?.dueHours ?? ""} placeholder="e.g. 1250" />
        {meter && <span className="muted" style={{ fontSize: 12 }}>Now {fmtNum(meter.engineHours)} hrs</span>}
      </label>
    </>
  );
}

function WorkOrderEditor({ wo, meter, employees, canManage, onDone }: { wo: any; meter: { odometer: number; engineHours: number } | null; employees: any[]; canManage: boolean; onDone: () => void }) {
  const { busy, error, run } = useAction();
  return (
    <form className="stack" onSubmit={(e) => {
      e.preventDefault();
      const { partsCost, laborCost, ...v } = formValues(e.currentTarget);
      if (partsCost != null) v.partsCostCents = Math.round(partsCost * 100);
      if (laborCost != null) v.laborCostCents = Math.round(laborCost * 100);
      if (canManage) {
        v.assignedToId ??= null;
        // A cleared box removes that due point.
        v.dueDate ??= null;
        v.dueOdometer ??= null;
        v.dueHours ??= null;
      }
      run(async () => { await api(`/work-orders/${wo.id}`, { method: "PATCH", body: v }); onDone(); });
    }}>
      {wo.description && <pre style={{ whiteSpace: "pre-wrap", margin: 0, font: "inherit" }} className="muted">{wo.description}</pre>}
      <div className="formgrid">
        <label>Status<LabeledSelect menu="workOrderStatus" values={WORK_ORDER_STATUSES} name="status" defaultValue={wo.status} /></label>
        {canManage && (
          <label>Assigned to
            <select name="assignedToId" defaultValue={wo.assignedToId ?? ""}>
              <option value="">Unassigned</option>
              {employees.map((e) => <option key={e.id} value={e.id}>{e.firstName} {e.lastName}</option>)}
            </select>
          </label>
        )}
        {canManage && <DueFields w={wo} meter={meter} />}
        <label>Labor hours<input name="laborHours" type="number" step="0.1" min="0" defaultValue={wo.laborHours ?? ""} /></label>
        <label>Parts cost ($)<input name="partsCost" type="number" step="0.01" min="0" defaultValue={wo.partsCostCents ? wo.partsCostCents / 100 : ""} /></label>
        <label>Labor cost ($)<input name="laborCost" type="number" step="0.01" min="0" defaultValue={wo.laborCostCents ? wo.laborCostCents / 100 : ""} /></label>
        <label>Vendor / shop<input name="vendor" defaultValue={wo.vendor ?? ""} /></label>
        <label>Odometer at completion<input name="completedOdometer" type="number" min="0" /></label>
        <label>Hours at completion<input name="completedHours" type="number" min="0" step="0.1" /></label>
      </div>
      <label>Resolution notes<textarea name="resolutionNotes" defaultValue={wo.resolutionNotes ?? ""} /></label>
      <ErrorBox error={error} />
      <div><button className="btn primary" disabled={busy}>Save</button></div>
    </form>
  );
}

const NO_FILTERS = { q: "", asset: "", priority: "", assigned: "", due: "" };
const NONE = "__none";
const PRIORITIES = ["low", "medium", "high", "critical"];

function WorkOrders() {
  const { label } = useMenuData();
  const { me, can } = useAuth();
  const canDelete = useCanDelete();
  const [deleting, setDeleting] = useState<string | null>(null);
  const params = useSearchParams();
  const highlight = params.get("highlight");
  const [status, setStatus] = useState(highlight ? "all" : "active");
  const [mine, setMine] = useState(params.get("mine") === "true");
  const list = useApi<any[]>(`/work-orders?status=${status === "all" ? "" : status}${mine ? "&mine=true" : ""}`);
  const assets = useApi<any[]>("/assets");
  const employees = useApi<any[]>("/employees");
  const [open, setOpen] = useState<string | null>(highlight);
  // Opened from search (?highlight=…): show that repair order, whatever its status, and scroll to it.
  useEffect(() => { if (highlight) { setOpen(highlight); setStatus("all"); } }, [highlight]);
  useEffect(() => { if (highlight && list.data) document.getElementById(`wo-${highlight}`)?.scrollIntoView({ block: "center" }); }, [highlight, list.data]);
  const [creating, setCreating] = useState(false);
  useNewForm(() => setCreating(true));
  const [newAsset, setNewAsset] = useState("");
  const create = useAction();
  const [filters, setFilters] = useState(NO_FILTERS);
  const setFilter = (patch: Partial<typeof NO_FILTERS>) => setFilters((f) => ({ ...f, ...patch }));
  const filtering = Object.values(filters).some(Boolean) || mine || status !== "active";
  const all = list.data ?? [];
  const q = filters.q.trim().toLowerCase();
  const done = (w: any) => w.status === "completed" || w.status === "cancelled";
  const rows = all.filter(({ workOrder: w, assetName, assignee, due }) =>
    // Search: number, title, description, asset, who it's assigned to, vendor and notes.
    (!q || `#${w.number} ${w.number} ${w.title} ${w.description ?? ""} ${assetName ?? ""} ${assignee?.id ? `${assignee.firstName} ${assignee.lastName}` : ""} ${w.vendor ?? ""} ${w.resolutionNotes ?? ""}`.toLowerCase().includes(q)) &&
    (!filters.asset || w.assetId === filters.asset) &&
    (!filters.priority || w.priority === filters.priority) &&
    (!filters.assigned || (filters.assigned === NONE ? !w.assignedToId : w.assignedToId === filters.assigned)) &&
    (!filters.due ||
      (filters.due === "overdue" && due?.status === "overdue") ||
      (filters.due === "week" && due?.status === "due_soon") ||
      (filters.due === "meters" && (w.dueOdometer != null || w.dueHours != null)) ||
      (filters.due === "none" && !w.dueDate && w.dueOdometer == null && w.dueHours == null)));
  const assetsInList = [...new Map(all.map(({ workOrder: w, assetName }) => [w.assetId, assetName ?? "Unknown"])).entries()].sort((a, b) => a[1].localeCompare(b[1]));
  const people = [...new Map(all.filter(({ assignee }) => assignee?.id).map(({ assignee }) => [assignee.id, `${assignee.firstName} ${assignee.lastName}`])).entries()].sort((a, b) => a[1].localeCompare(b[1]));
  const cap = (t: string) => t[0].toUpperCase() + t.slice(1);

  return (
    <>
      <PageHead title="Repair Orders" sub={<span role="status">{list.data ? (rows.length === all.length ? `Repairs and scheduled service · ${all.length} shown` : `Showing ${rows.length} of ${all.length}`) : "Repairs and scheduled service"}</span>}>
        <button className="btn primary" onClick={() => setCreating(!creating)}>{can("manager", "fleet") ? "New repair order" : "Report an issue"}</button>
      </PageHead>
      {deleting && <DeleteWithHistory kind="repair_order" id={deleting} onClose={() => setDeleting(null)} onDone={() => { setDeleting(null); setOpen(null); list.reload(); }} />}
      <form className="card filters" role="search" aria-label="Filter repair orders" onSubmit={(e) => e.preventDefault()}>
        <label>Search
          <input type="search" placeholder="Number, title, asset, person…" value={filters.q} onChange={(e) => setFilter({ q: e.target.value })} />
        </label>
        <label>Status
          <select value={status} onChange={(e) => setStatus(e.target.value)}>
            <option value="active">Active</option>
            {WORK_ORDER_STATUSES.map((s) => <option key={s} value={s}>{cap(label("workOrderStatus", s))}</option>)}
            <option value="all">All</option>
          </select>
        </label>
        <label>Asset
          <select value={filters.asset} onChange={(e) => setFilter({ asset: e.target.value })}>
            <option value="">All assets</option>
            {assetsInList.map(([id, n]) => <option key={id} value={id}>{n}</option>)}
          </select>
        </label>
        <label>Priority
          <select value={filters.priority} onChange={(e) => setFilter({ priority: e.target.value })}>
            <option value="">Any</option>
            {PRIORITIES.map((p) => <option key={p} value={p}>{cap(label("workOrderPriority", p))}</option>)}
          </select>
        </label>
        <label>Assigned to
          <select value={filters.assigned} onChange={(e) => setFilter({ assigned: e.target.value })} disabled={mine}>
            <option value="">Anyone</option>
            {people.map(([id, n]) => <option key={id} value={id}>{n}</option>)}
            <option value={NONE}>Unassigned</option>
          </select>
        </label>
        <label>Due
          <select value={filters.due} onChange={(e) => setFilter({ due: e.target.value })}>
            <option value="">Any time</option>
            <option value="overdue">Due now / overdue</option>
            <option value="week">Coming due</option>
            <option value="meters">Scheduled by mileage or hours</option>
            <option value="none">No due date or mileage</option>
          </select>
        </label>
        <label className="check" style={{ width: "auto", alignSelf: "flex-end", paddingBottom: 9 }}><input type="checkbox" checked={mine} onChange={(e) => { setMine(e.target.checked); if (e.target.checked) setFilter({ assigned: "" }); }} /> Assigned to me</label>
        {filtering && <button type="button" className="btn" onClick={() => { setFilters(NO_FILTERS); setMine(false); setStatus("active"); }}>Clear filters</button>}
      </form>
      {creating && (
        <div className="card">
          <form className="stack" onSubmit={(e) => {
            e.preventDefault();
            const body = formValues(e.currentTarget);
            create.run(async () => { await api("/work-orders", { body }); setCreating(false); list.reload(); });
          }}>
            <div className="formgrid">
              <label>Asset<select name="assetId" required value={newAsset || assets.data?.[0]?.id || ""} onChange={(e) => setNewAsset(e.target.value)}>{assets.data?.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}</select></label>
              <label>Title<input name="title" required placeholder="e.g. Check engine light on" /></label>
              <label>Priority<LabeledSelect menu="workOrderPriority" values={["low", "medium", "high", "critical"]} name="priority" defaultValue="medium" /></label>
              {can("manager", "fleet") && (
                <>
                  <label>Assign to<select name="assignedToId"><option value="">Unassigned</option>{employees.data?.map((e) => <option key={e.id} value={e.id}>{e.firstName} {e.lastName}</option>)}</select></label>
                  <DueFields meter={(() => { const a = assets.data?.find((x) => x.id === (newAsset || assets.data?.[0]?.id)); return a ? { odometer: a.odometer, engineHours: a.engineHours } : null; })()} />
                </>
              )}
            </div>
            <label>Description<textarea name="description" /></label>
            <p className="muted" style={{ margin: 0 }}>
              {can("manager", "fleet") ? "Schedule it by date, mileage, engine hours or any mix: it's due at whichever comes first, and the person assigned and fleet managers are reminded as it gets close. " : ""}
              Critical issues take the asset out of service until the repair order is completed.
            </p>
            <ErrorBox error={create.error} />
            <div><button className="btn primary" disabled={create.busy}>Create</button></div>
          </form>
        </div>
      )}
      <div className="card tablewrap">
        {rows.length ? (
          <table>
            <thead><tr><th>#</th><th>Repair order</th><th>Asset</th><th>Priority</th><th>Assigned</th><th>Due</th><th>Status</th><th>Cost</th></tr></thead>
            <tbody>{rows.map(({ workOrder: w, assetName, assignee, assetMeter, due }) => {
              const editable = can("manager", "fleet") || w.assignedToId === me?.user.id;
              return [
                <tr key={w.id} id={`wo-${w.id}`} onClick={() => editable && setOpen(open === w.id ? null : w.id)} style={{ cursor: editable ? "pointer" : undefined, background: open === w.id ? "var(--info-bg)" : undefined }}>
                  <td>{w.number}</td>
                  <td><strong>{w.title}</strong></td>
                  <td>{assetName}</td>
                  <td><Badge value={w.priority} menu="workOrderPriority" /></td>
                  <td>{assignee?.id ? `${assignee.firstName} ${assignee.lastName}` : "—"}</td>
                  <td><DueCell w={w} due={due} /></td>
                  <td><Badge value={w.status} menu="workOrderStatus" /></td>
                  <td>{w.partsCostCents + w.laborCostCents ? money(w.partsCostCents + w.laborCostCents) : "—"}</td>
                </tr>,
                open === w.id && (
                  <tr key={w.id + "-edit"}><td colSpan={8}>
                    <WorkOrderEditor wo={w} meter={assetMeter} employees={employees.data ?? []} canManage={can("manager", "fleet")} onDone={() => { setOpen(null); list.reload(); }} />
                    {canDelete && <div style={{ marginTop: 8 }}><button type="button" className="btn danger sm" title="Delete this repair order, to the Recycle Bin (the owner only)" onClick={(ev) => { ev.stopPropagation(); setDeleting(w.id); }}>Delete…</button></div>}
                  </td></tr>
                ),
              ];
            })}</tbody>
          </table>
        ) : <Empty>{all.length ? "No repair orders match your filters." : "No repair orders."}</Empty>}
      </div>
    </>
  );
}

export default function Page() {
  return <Suspense><WorkOrders /></Suspense>;
}
