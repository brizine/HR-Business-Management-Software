"use client";
import Link from "next/link";
import { useState } from "react";
import { TODO_COLORS, isInactive } from "@crewdesk/shared";
import { api } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { useAction, useApi, useNewForm } from "@/lib/hooks";
import { Empty, ErrorBox, PageHead } from "@/components/ui";
import { TimeField } from "@/components/time-field";
import { TO_BIN } from "@/lib/bin";

interface Crew {
  id: string; name: string; color: string; leadId: string | null; assetId: string | null; assetName: string | null; notes: string | null; active: boolean; dailyHours?: number; startTime?: string;
  members: { id: string; firstName: string; lastName: string; title: string | null; status: string }[]; memberIds: string[];
}

/** Crews (like Homeworks'): named teams with a lead, members and their truck. Work orders go to a crew. */
export default function Crews() {
  const { can } = useAuth();
  const manager = can("manager", "customers");
  const list = useApi<Crew[]>("/crews?all=1");
  const [editing, setEditing] = useState<Crew | "new" | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const tie = useAction();
  useNewForm(() => { if (manager) setEditing("new"); });
  /** One click: the same-named Fleet asset, or a new vehicle named after the truck. */
  const addToFleet = (c: Crew) => tie.run(async () => {
    const r = await api<Crew & { created: boolean }>(`/crews/${c.id}/vehicle`, { method: "POST", body: {} });
    list.reload();
    setNotice(r.created ? `Added “${r.assetName}” to Fleet as ${c.name}'s vehicle. Fill in its plate, VIN and mileage on its Fleet page.` : `${c.name} is now tied to “${r.assetName}” in Fleet.`);
  });
  const crews = list.data ?? [];
  return (
    <>
      <PageHead title="Trucks & Crews" sub="The trucks work orders go to: who rides each one (the lead first) and the vehicle it takes. Each truck is tied to its vehicle in Fleet (same name links them by itself); Fleet keeps the mileage, maintenance and inspections. One day can be changed on the dispatch boards.">
        <Link className="btn" href="/visits">Work orders</Link>
        {manager && <button className="btn primary" onClick={() => setEditing("new")}>Add truck</button>}
      </PageHead>
      {notice && <div className="notice" role="status">{notice} <button type="button" className="linkbtn" onClick={() => setNotice(null)}>OK</button></div>}
      {editing && (
        <CrewForm crew={editing === "new" ? null : editing} onCancel={() => setEditing(null)} onDeleted={() => { setEditing(null); list.reload(); setNotice("Truck deleted. Its work orders keep their people."); }}
          onSaved={(c, updated) => { setEditing(null); list.reload(); setNotice(`Saved ${c.name}.${updated ? ` ${updated} open work order${updated === 1 ? "" : "s"} updated with the new people.` : ""}`); }} />
      )}
      <ErrorBox error={list.error ?? tie.error} />
      {crews.length ? (
        <div className="crew-grid" data-lkeep="1">
          {crews.map((c) => (
            <div key={c.id} className="card crew-card" style={{ borderTopColor: c.color, opacity: c.active ? 1 : 0.6 }}>
              <div className="row" style={{ justifyContent: "space-between" }}>
                <h2 style={{ margin: 0 }}><span className="visit-dot" style={{ background: c.color }} />{c.name}</h2>
                {!c.active && <span className="badge">inactive</span>}
              </div>
              <ul className="plain-list crew-members">
                {c.members.map((m) => (
                  <li key={m.id}>{m.firstName} {m.lastName}{m.id === c.leadId ? <span className="badge" style={{ marginLeft: 6 }}>lead</span> : null}{m.title ? <span className="muted"> · {m.title}</span> : null}</li>
                ))}
                {!c.members.length && <li className="muted">Nobody on this truck yet</li>}
              </ul>
              {c.assetId && c.assetName ? <div className="muted">Vehicle in Fleet: <Link href={`/fleet/${c.assetId}`}>{c.assetName}</Link></div>
                : c.active ? <div className="muted" title="Fleet is where the vehicle's plate, mileage, maintenance and inspections live. Tie this truck to it so the two aren't strangers.">No vehicle in Fleet yet{manager ? <> · <button type="button" className="linkbtn" disabled={tie.busy} onClick={() => addToFleet(c)}>Add to Fleet</button> <span title="Takes the Fleet asset with this truck's name if there is one, otherwise adds a new vehicle named after it.">ⓘ</span></> : ""}</div> : null}
              {c.notes && <div className="muted" style={{ whiteSpace: "pre-wrap" }}>{c.notes}</div>}
              <div className="row">
                <Link className="btn" href={`/visits?crew=${c.id}`}>Work orders</Link>
                {manager && <button className="btn" onClick={() => setEditing(c)}>Edit</button>}
              </div>
            </div>
          ))}
        </div>
      ) : list.data ? <div className="card"><Empty>No trucks yet.{manager ? " Add one for each truck you send out, like “Truck 1” or “Spray truck”." : ""}</Empty></div> : null}
    </>
  );
}

const NEW_VEHICLE = "__new__";

function CrewForm({ crew, onSaved, onCancel, onDeleted }: { crew: Crew | null; onSaved: (c: Crew, updated: number) => void; onCancel: () => void; onDeleted: () => void }) {
  const [name, setName] = useState(crew?.name ?? "");
  const [color, setColor] = useState(crew?.color ?? TODO_COLORS[0].key);
  const [leadId, setLeadId] = useState(crew?.leadId ?? "");
  const [members, setMembers] = useState<string[]>(crew?.memberIds.filter((id) => id !== crew.leadId) ?? []);
  /** A Fleet asset id, "" for none, or NEW: add a vehicle named after the truck (or take the same-named one). */
  const [assetId, setAssetId] = useState(crew ? crew.assetId ?? "" : NEW_VEHICLE);
  const [notes, setNotes] = useState(crew?.notes ?? "");
  const [active, setActive] = useState(crew?.active ?? true);
  const [dailyHours, setDailyHours] = useState(String(crew?.dailyHours ?? 8));
  const [startTime, setStartTime] = useState(crew?.startTime ?? "08:00");
  const [updateOpen, setUpdateOpen] = useState(true);
  const staff = useApi<any[]>("/employees");
  const assets = useApi<any[]>("/assets");
  const save = useAction();
  const del = useAction();
  const team = (staff.data ?? []).filter((e) => !isInactive(e.status) || members.includes(e.id) || e.id === leadId);
  const plain = (x: string) => x.toLowerCase().replace(/[^a-z0-9]/g, "");
  const sameNamed = (assets.data ?? []).find((a: any) => a.status !== "retired" && (!a.crew || a.crew.id === crew?.id) && plain(a.name) === plain(name) && plain(name));
  const changedPeople = crew && (leadId !== (crew.leadId ?? "") || [...members].sort().join() !== crew.memberIds.filter((id) => id !== crew.leadId).sort().join());
  return (
    <form className="card stack todo-form" data-lkey="new-crew" onSubmit={(e) => {
      e.preventDefault();
      save.run(async () => {
        const body = { name, color, leadId: leadId || null, memberIds: members, assetId: assetId === NEW_VEHICLE ? null : assetId || null, createVehicle: assetId === NEW_VEHICLE, notes, active, dailyHours: Number(dailyHours) || 8, startTime: startTime || "08:00", updateOpenWorkOrders: !!changedPeople && updateOpen };
        const r = crew ? await api<Crew & { workOrdersUpdated?: number }>(`/crews/${crew.id}`, { method: "PUT", body }) : await api<Crew & { workOrdersUpdated?: number }>("/crews", { body });
        onSaved(r, r.workOrdersUpdated ?? 0);
      });
    }}>
      <h2>{crew ? `Edit ${crew.name}` : "New Truck"}</h2>
      <div className="formgrid">
        <label>Name *<input required maxLength={60} value={name} onChange={(e) => setName(e.target.value)} placeholder="Truck 1" /></label>
        <label>Lead
          <select value={leadId} onChange={(e) => { setLeadId(e.target.value); setMembers((m) => m.filter((x) => x !== e.target.value)); }}>
            <option value="">No lead</option>
            {team.map((e) => <option key={e.id} value={e.id}>{e.firstName} {e.lastName}</option>)}
          </select>
        </label>
        <label>Vehicle in Fleet
          <select value={assetId} onChange={(e) => setAssetId(e.target.value)}>
            <option value={NEW_VEHICLE}>{sameNamed ? `Tie to “${sameNamed.name}” (same name in Fleet)` : `Add “${name.trim() || "this truck"}” to Fleet as a new vehicle`}</option>
            <option value="">None</option>
            {(assets.data ?? []).filter((a: any) => a.status !== "retired").map((a: any) => <option key={a.id} value={a.id}>{a.name}{a.crew && a.crew.id !== crew?.id ? ` (${a.crew.name}'s)` : ""}</option>)}
          </select>
          <span className="muted field-hint">The same vehicle on both pages: Fleet keeps its plate, mileage and maintenance; this truck is what work orders go to.</span>
        </label>
        <label>Hours per day<input inputMode="decimal" required value={dailyHours} onChange={(e) => setDailyHours(e.target.value)} /><span className="muted field-hint">On the waiting list&apos;s workload strip</span></label>
        <label>Usual start time<TimeField required value={startTime} onChange={(v) => setStartTime(v)} /><span className="muted field-hint">When this truck&apos;s day starts. Arrival times on the dispatch boards and route sheets count from it; any one day can be changed on the board.</span></label>
      </div>
      <div className="stack" style={{ gap: 4 }}>
        <span className="todo-label">Color (on the calendar and work orders)</span>
        <div className="todo-colors" role="radiogroup" aria-label="Color">
          {TODO_COLORS.map((c) => <button key={c.key} type="button" role="radio" aria-checked={color.toLowerCase() === c.key} aria-label={c.label} title={c.label} style={{ background: c.key }} onClick={() => setColor(c.key)} />)}
        </div>
      </div>
      <div className="stack" style={{ gap: 4 }}>
        <span className="todo-label">Who rides</span>
        <div className="todo-people" role="group" aria-label="Who rides">
          {team.filter((e) => e.id !== leadId).map((e) => (
            <label key={e.id} className="check"><input type="checkbox" checked={members.includes(e.id)} onChange={() => setMembers((m) => (m.includes(e.id) ? m.filter((x) => x !== e.id) : [...m, e.id]))} /> {e.firstName} {e.lastName}{e.title ? <span className="muted"> · {e.title}</span> : null}</label>
          ))}
        </div>
      </div>
      <label>Notes (optional)<textarea maxLength={1000} value={notes} onChange={(e) => setNotes(e.target.value)} placeholder="Licensed applicators; takes the 200-gallon rig" /></label>
      {crew && <label className="check"><input type="checkbox" checked={active} onChange={(e) => setActive(e.target.checked)} /> Active (inactive trucks aren&apos;t offered on new work orders)</label>}
      {changedPeople && <label className="check"><input type="checkbox" checked={updateOpen} onChange={(e) => setUpdateOpen(e.target.checked)} /> Also give this truck&apos;s open work orders (today on) the new people</label>}
      <ErrorBox error={save.error || del.error} />
      <div className="row">
        <button className="btn primary" disabled={save.busy}>{save.busy ? "Saving…" : crew ? "Save" : "Add truck"}</button>
        <button type="button" className="btn" onClick={onCancel}>Cancel</button>
        {crew && <button type="button" className="btn danger" disabled={del.busy} style={{ marginLeft: "auto" }}
          onClick={() => confirm(`Delete ${crew.name}? Its work orders keep their people. ${TO_BIN}`) && del.run(async () => { await api(`/crews/${crew.id}`, { method: "DELETE" }); onDeleted(); })}>Delete truck</button>}
      </div>
    </form>
  );
}
