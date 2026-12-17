"use client";
import { useEffect, useMemo, useState, type ReactNode } from "react";
import type { CustomerFilter } from "@crewdesk/shared";
import { api } from "@/lib/api";
import { useAction, useApi } from "@/lib/hooks";
import { ErrorBox } from "@/components/ui";
import { useCustomFields } from "./custom-fields";
import { FilterChips, FilterEditor, Popover } from "./customer-list";
import { useTags, type Tag } from "./customers";

/**
 * Add Group Text (and changing one later): a name, then who's in it, picked from customers (searched
 * and narrowed with the Customers list's filters), properties (their bill-to customer) or the team
 * (all, or one crew). Each list has "Add all" for everyone it shows, so nobody scrolls through every
 * customer. Saved in one go.
 */

type Who = "customer" | "employee";
type Member = { kind: Who; id: string; name: string; detail: string; ok: boolean };
type Row = { id: string | null; name: string; detail: string; ok: boolean; address?: string; propertyId?: string };
type Page = { total: number; rows: Row[] };
export type SavedGroup = { id: string; name: string; textable: number };

const PAGE = 50;
const key = (m: { kind: Who; id: string }) => `${m.kind}:${m.id}`;

export function GroupTextBox({ group, onClose, onSaved }: { group?: { id: string; name: string }; onClose: () => void; onSaved: (g: SavedGroup) => void }) {
  const [name, setName] = useState(group?.name ?? "");
  const [members, setMembers] = useState<Member[]>([]);
  const [tab, setTab] = useState<"customers" | "properties" | "employees">("customers");
  const [note, setNote] = useState<string | null>(null);
  const loaded = useApi<{ members: { kind: string; refId: string | null; name: string; detail: string; ok: boolean }[] }>(group ? `/texting/groups/${group.id}` : null);
  useEffect(() => {
    if (loaded.data) setMembers(loaded.data.members.filter((m) => m.refId).map((m) => ({ kind: m.kind === "employee" ? "employee" : "customer", id: m.refId!, name: m.name, detail: m.detail, ok: m.ok })));
  }, [loaded.data]);
  const inGroup = useMemo(() => new Set(members.map(key)), [members]);
  const has = (kind: Who, id: string | null) => !!id && inGroup.has(`${kind}:${id}`);
  const toggle = (kind: Who, r: Row) => {
    if (!r.id) return;
    setNote(null);
    setMembers((cur) => (cur.some((m) => m.kind === kind && m.id === r.id) ? cur.filter((m) => !(m.kind === kind && m.id === r.id)) : [...cur, { kind, id: r.id!, name: r.name, detail: r.detail, ok: r.ok }]));
  };
  /** Everyone a list matches, added at once (those who can't be texted are left out and counted). */
  const addAll = (kind: Who, rows: Row[]) => {
    const seen = new Set(inGroup);
    const add: Member[] = [];
    let skipped = 0;
    for (const r of rows) {
      if (!r.id || !r.ok) { skipped++; continue; }
      if (seen.has(`${kind}:${r.id}`)) continue;
      seen.add(`${kind}:${r.id}`);
      add.push({ kind, id: r.id, name: r.name, detail: r.detail, ok: true });
    }
    setMembers((cur) => [...cur, ...add]);
    setNote(`Added ${add.length}.${skipped ? ` ${skipped} can't be texted (no mobile number, replied STOP, or no bill-to) and ${skipped === 1 ? "was" : "were"} left out.` : ""}`);
  };
  const save = useAction();
  const submit = () => save.run(async () => {
    const n = name.trim();
    if (!n) throw new Error("Give the group text a name first.");
    if (!members.length) throw new Error("Add at least one customer, property or employee.");
    const body = { name: n, customerIds: members.filter((m) => m.kind === "customer").map((m) => m.id), employeeIds: members.filter((m) => m.kind === "employee").map((m) => m.id) };
    const g = group ? await api<{ id: string; name: string }>(`/texting/groups/${group.id}`, { method: "PUT", body }) : await api<{ id: string; name: string }>("/texting/groups", { body });
    onSaved({ id: g.id, name: g.name, textable: members.filter((m) => m.ok).length });
  });
  const sorted = [...members].sort((a, b) => a.name.localeCompare(b.name));
  const cant = members.filter((m) => !m.ok).length;
  return (
    // Closes only with Cancel or ×: Escape (for a drop-down) or a stray click outside would lose the picks.
    <div className="hw-dialog-backdrop hwd-scroll">
      <div className="hw-dialog gt-dialog" role="dialog" aria-modal="true" aria-label={group ? "Edit Group Text" : "Add Group Text"}>
        <div className="hw-dialog-head"><span>{group ? "Edit Group Text" : "Add Group Text"}</span><button type="button" className="hw-dialog-x" aria-label="Close" onClick={onClose}>×</button></div>
        <div className="hw-dialog-body stack" style={{ gap: 12 }}>
          <label className="gt-name"><span>Group Name <span className="hwf-star">*</span></span>
            <input autoFocus value={name} maxLength={80} placeholder="e.g. Spring aeration, Map 800s, Commercial accounts" onChange={(e) => setName(e.target.value)} />
          </label>
          <div className="gt-split">
            <div className="gt-find">
              <div className="txt-seg" role="tablist" aria-label="Pick from">
                {([["customers", "Customers"], ["properties", "Properties"], ["employees", "Employees"]] as const).map(([k, label]) => (
                  <button key={k} type="button" role="tab" aria-selected={tab === k} className={tab === k ? "on" : ""} onClick={() => { setTab(k); setNote(null); }}>{label}</button>
                ))}
              </div>
              {note && <p className="notice" role="status" style={{ margin: 0 }}>{note}</p>}
              {tab === "customers" && <CustomerPick has={(id) => has("customer", id)} toggle={(r) => toggle("customer", r)} addAll={(rows) => addAll("customer", rows)} />}
              {tab === "properties" && <PropertyPick has={(id) => has("customer", id)} toggle={(r) => toggle("customer", r)} addAll={(rows) => addAll("customer", rows)} />}
              {tab === "employees" && <EmployeePick has={(id) => has("employee", id)} toggle={(r) => toggle("employee", r)} addAll={(rows) => addAll("employee", rows)} />}
            </div>
            <div className="gt-members" aria-label="In this group">
              <div className="gt-members-head">
                <strong>In this group ({members.length})</strong>
                {members.length > 0 && <button type="button" className="linkbtn" onClick={() => { setMembers([]); setNote(null); }}>Remove all</button>}
              </div>
              {cant > 0 && <p className="muted gt-small" style={{ margin: 0 }}>{cant} can&apos;t be texted right now (greyed out) and will be skipped when it&apos;s sent.</p>}
              <ErrorBox error={loaded.error} />
              <ul className="gt-list">
                {sorted.map((m) => (
                  <li key={key(m)} className={m.ok ? "" : "off"}>
                    <span className="gt-who">{m.name}<span className="muted"> · {m.kind === "employee" ? "team · " : ""}{m.detail}</span></span>
                    <button type="button" className="hw-icon-btn danger" aria-label={`Remove ${m.name}`} title="Take out of the group" onClick={() => setMembers((cur) => cur.filter((x) => key(x) !== key(m)))}>×</button>
                  </li>
                ))}
                {!members.length && <li className="none">Nobody yet. Tick people on the left, or use Add all.</li>}
              </ul>
            </div>
          </div>
          <ErrorBox error={save.error} />
        </div>
        <div className="hw-dialog-foot">
          <button type="button" className="btn" onClick={onClose}>Cancel</button>
          <button type="button" className="btn primary" disabled={save.busy} onClick={submit}>{save.busy ? "Saving…" : group ? "Save Group Text" : "Add Group Text"}</button>
        </div>
      </div>
    </div>
  );
}

/** Typing settles for a moment before the list is asked for. */
function useSettled(v: string, ms = 250) {
  const [s, setS] = useState(v);
  useEffect(() => { const t = setTimeout(() => setS(v), ms); return () => clearTimeout(t); }, [v, ms]);
  return s;
}

/** The results: a tick per person (greyed out when they can't be texted), a page at a time, and Add all. */
function Results({ query, has, toggle, addAll, empty, label }: {
  query: string; has: (id: string | null) => boolean; toggle: (r: Row) => void; addAll: (rows: Row[]) => void; empty: string; label: (r: Row) => ReactNode;
}) {
  const [offset, setOffset] = useState(0);
  useEffect(() => setOffset(0), [query]);
  const list = useApi<Page>(`${query}${query.includes("?") ? "&" : "?"}offset=${offset}`);
  const all = useAction();
  const d = list.data;
  const rows = d?.rows ?? [];
  return (
    <div className="stack" style={{ gap: 8 }}>
      <div className="gt-bar">
        <span className="muted gt-small">{d ? `${d.total.toLocaleString()} ${d.total === 1 ? "match" : "matches"}` : "Looking…"}</span>
        <button type="button" className="btn" disabled={!d?.total || all.busy} onClick={() => all.run(async () => addAll((await api<Page>(`${query}${query.includes("?") ? "&" : "?"}all=1`)).rows))}>
          {all.busy ? "Adding…" : `Add all${d?.total ? ` ${d.total.toLocaleString()}` : ""}`}
        </button>
      </div>
      <ErrorBox error={list.error ?? all.error} />
      <ul className="gt-list gt-results">
        {rows.map((r, i) => (
          <li key={`${r.propertyId ?? r.id}-${i}`} className={r.ok ? "" : "off"}>
            <label className="check gt-pick" title={r.ok ? undefined : `Can't be texted: ${r.detail}`}>
              <input type="checkbox" disabled={!r.ok} checked={has(r.id)} onChange={() => toggle(r)} />
              <span className="gt-who">{label(r)}</span>
            </label>
          </li>
        ))}
        {d && !rows.length && <li className="none">{empty}</li>}
      </ul>
      {d && d.total > PAGE && (
        <div className="txt-pager">
          <div className="txt-pager-btns">
            <button type="button" disabled={offset === 0} onClick={() => setOffset(Math.max(0, offset - PAGE))}>Previous</button>
            <button type="button" disabled={offset + PAGE >= d.total} onClick={() => setOffset(offset + PAGE)}>Next</button>
          </div>
          <span className="muted">{offset + 1}-{Math.min(offset + PAGE, d.total)} of {d.total.toLocaleString()}</span>
        </div>
      )}
    </div>
  );
}

const person = (r: Row) => <>{r.name}<span className="muted"> · {r.detail}</span></>;

function CustomerPick({ has, toggle, addAll }: { has: (id: string | null) => boolean; toggle: (r: Row) => void; addAll: (rows: Row[]) => void }) {
  const [q, setQ] = useState("");
  const term = useSettled(q.trim());
  const [filters, setFilters] = useState<CustomerFilter[]>([]);
  const [open, setOpen] = useState<string | null>(null);
  const { tags } = useTags();
  const custom = useCustomFields("customer").data ?? [];
  const services = (useApi<{ id: string; name: string }[]>("/service-types").data ?? []).map((x) => ({ id: x.id, name: x.name }));
  const editing = open?.startsWith("filter:") && open !== "filter:new" ? Number(open.slice(7)) : null;
  const query = `/texting/pick/customers?q=${encodeURIComponent(term)}${filters.length ? `&filters=${encodeURIComponent(JSON.stringify(filters))}` : ""}`;
  return (
    <>
      <div className="gt-tools">
        <input type="search" placeholder="Search name, phone, email or address..." aria-label="Search customers" value={q} onChange={(e) => setQ(e.target.value)} />
        <Popover label="+ Filter" open={open === "filter:new"} setOpen={(o) => setOpen(o ? "filter:new" : null)} align="right" className="cl-pop-wide" title="Narrow it down: tags, type, city, ZIP, a service, balance and more">
          <FilterEditor custom={custom} tags={tags} services={services} onCancel={() => setOpen(null)} onApply={(r) => { setFilters([...filters, r]); setOpen(null); }} />
        </Popover>
      </div>
      <FilterChips filters={filters} custom={custom} tags={tags} services={services} onEdit={(i) => setOpen(`filter:${i}`)} onRemove={(i) => setFilters(filters.filter((_, j) => j !== i))} onClear={() => setFilters([])} />
      {editing != null && filters[editing] && (
        <div className="card inset">
          <FilterEditor key={editing} initial={filters[editing]} custom={custom} tags={tags} services={services} onCancel={() => setOpen(null)}
            onApply={(r) => { setFilters(filters.map((x, j) => (j === editing ? r : x))); setOpen(null); }} onRemove={() => { setFilters(filters.filter((_, j) => j !== editing)); setOpen(null); }} />
        </div>
      )}
      <p className="muted gt-small" style={{ margin: 0 }}>Active customers and leads; add a Status filter for inactive ones.</p>
      <Results query={query} has={has} toggle={toggle} addAll={addAll} label={person} empty="No customers match." />
    </>
  );
}

/** Tags to tick, in a drop-down. */
function TagPick({ label, tags, value, onChange }: { label: string; tags: Tag[]; value: string[]; onChange: (v: string[]) => void }) {
  const [open, setOpen] = useState(false);
  const live = tags.filter((t) => !t.archived);
  return (
    <Popover label={<>{label}{value.length ? ` (${value.length})` : ""} ▾</>} open={open} setOpen={setOpen} title={`${label}: any of the ones ticked`}>
      <div className="cl-checks" style={{ maxHeight: 280, overflow: "auto" }}>
        {live.map((t) => <label key={t.id} className="check"><input type="checkbox" checked={value.includes(t.id)} onChange={(e) => onChange(e.target.checked ? [...value, t.id] : value.filter((x) => x !== t.id))} /> {t.name}</label>)}
        {!live.length && <span className="muted">No tags yet.</span>}
      </div>
      {value.length > 0 && <button type="button" className="linkbtn" onClick={() => onChange([])}>Clear</button>}
    </Popover>
  );
}

function PropertyPick({ has, toggle, addAll }: { has: (id: string | null) => boolean; toggle: (r: Row) => void; addAll: (rows: Row[]) => void }) {
  const [q, setQ] = useState("");
  const [mapCode, setMapCode] = useState("");
  const [tagIds, setTagIds] = useState<string[]>([]);
  const [customerTagIds, setCustomerTagIds] = useState<string[]>([]);
  const term = useSettled(q.trim()), mc = useSettled(mapCode.trim());
  const { tags } = useTags();
  const query = `/texting/pick/properties?q=${encodeURIComponent(term)}&mapCode=${encodeURIComponent(mc)}&tags=${tagIds.join(",")}&customerTags=${customerTagIds.join(",")}`;
  return (
    <>
      <div className="gt-tools">
        <input type="search" placeholder="Search address, city, ZIP or customer..." aria-label="Search properties" value={q} onChange={(e) => setQ(e.target.value)} />
      </div>
      <div className="gt-tools">
        <label className="gt-inline">Map Code starts with<input value={mapCode} maxLength={20} placeholder="e.g. 80" aria-label="Map Code starts with" onChange={(e) => setMapCode(e.target.value)} /></label>
        <TagPick label="Property tags" tags={tags} value={tagIds} onChange={setTagIds} />
        <TagPick label="Customer tags" tags={tags} value={customerTagIds} onChange={setCustomerTagIds} />
      </div>
      <p className="muted gt-small" style={{ margin: 0 }}>Active properties. Each one adds its bill-to customer.</p>
      <Results query={query} has={has} toggle={toggle} addAll={addAll} label={(r) => <><strong>{r.address}</strong><span className="muted"> · {r.id ? `${r.name} · ${r.detail}` : r.detail}</span></>} empty="No properties match." />
    </>
  );
}

function EmployeePick({ has, toggle, addAll }: { has: (id: string | null) => boolean; toggle: (r: Row) => void; addAll: (rows: Row[]) => void }) {
  const [q, setQ] = useState("");
  const [crewId, setCrewId] = useState("");
  const term = useSettled(q.trim());
  const crews = useApi<{ rows: { id: string; name: string }[] }>("/texting/recipients?kind=crews").data?.rows ?? [];
  return (
    <>
      <div className="gt-tools">
        <input type="search" placeholder="Search employees..." aria-label="Search employees" value={q} onChange={(e) => setQ(e.target.value)} />
        <select aria-label="Truck" value={crewId} onChange={(e) => setCrewId(e.target.value)}>
          <option value="">Everyone</option>
          {crews.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
        </select>
      </div>
      <Results query={`/texting/pick/employees?q=${encodeURIComponent(term)}&crewId=${crewId}`} has={has} toggle={toggle} addAll={addAll} label={person} empty="Nobody matches." />
    </>
  );
}
