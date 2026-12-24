"use client";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { Suspense, useEffect, useMemo, useRef, useState } from "react";
import { PROPERTY_PAGE_SIZES, PROPERTY_TREAT_LABELS, parsePropertyFilters, propertyFilterFields, statusWord, type PropertyFilter } from "@crewdesk/shared";
import { api } from "@/lib/api";
import { AlreadyHere, useAddAnyway } from "@/components/already-here";
import { useAuth } from "@/lib/auth";
import { useAction, useApi, useNewForm } from "@/lib/hooks";
import { Badge, Empty, ErrorBox, PageHead } from "@/components/ui";
import { Icon } from "@/components/icons";
import { useCustomFields } from "@/components/custom-fields";
import { CustomerPicker, PropertyFields, TagChips, propertyBody, propertyFormValue, useTags } from "@/components/customers";
import { CrmTabs, FilterChips, FilterEditor, Popover, readLocal, useAutomationNames, writeLocal } from "@/components/customer-list";
import { AssignTruckDialog } from "@/components/assign-truck";
import { Pager } from "@/components/pager";

const TABS = [["active", "Active"], ["lead", "Leads"], ["cancelled", "Inactive"], ["all", "All"]] as const;
const SIZES = PROPERTY_PAGE_SIZES;
const SIZE_KEY = "crewdesk.properties.rows";
type ListResponse = { total: number; rows: any[]; counts: { active: number; lead: number; cancelled: number; all: number } };
/** A saved view: the tab, quick search and filter rules together. */
interface PropertyView { name: string; status: string; q: string; filters: PropertyFilter[] }
const BUILT_IN_VIEWS: PropertyView[] = [
  { name: "No Map Code", status: "active", q: "", filters: [{ f: "mapCode", op: "blank" }] },
  { name: "No assigned truck", status: "active", q: "", filters: [{ f: "truck", op: "is", v: ["none"] }] },
  { name: "Bill-to without a cell phone", status: "active", q: "", filters: [{ f: "cellPhone", op: "without" }] },
  { name: "No bill-to customer", status: "all", q: "", filters: [{ f: "hasBillTo", op: "no" }] },
  { name: "An automation turned off here", status: "active", q: "", filters: [{ f: "automationOff", op: "off" }] },
  { name: "Commercial and HOA", status: "active", q: "", filters: [{ f: "propertyType", op: "is", v: ["Commercial", "HOA"] }] },
  { name: "Front yard only", status: "active", q: "", filters: [{ f: "lawnArea", op: "is", v: ["front"] }] },
  { name: "Part of the lawn (see notes)", status: "active", q: "", filters: [{ f: "lawnArea", op: "is", v: ["partial"] }] },
];

function Properties() {
  const { me } = useAuth();
  const router = useRouter();
  const params = useSearchParams();
  const { tags } = useTags();
  const custom = useCustomFields("property").data ?? [];
  const trucks = useApi<{ id: string; name: string; color: string }[]>("/crews");
  const truckName = (id: string | null) => (id ? trucks.data?.find((t) => t.id === id)?.name ?? "A truck no longer running" : null);
  const fields = useMemo(() => propertyFilterFields(trucks.data ?? []), [trucks.data]);
  const uid = me?.user.id ?? "anon";
  // The view lives in the address, as on the Customers list: tab, quick search, filter rules, page and rows per page.
  const status = params.get("status") ?? "active";
  const filters = useMemo(() => parsePropertyFilters(params.get("f")), [params]);
  // Rows per page: remembered on this browser (a size in the address, from an old link, still wins).
  // Read before the first fetch, so coming back to ?page=3 asks for the right 25 (not 50, then 25 a moment later).
  const [savedSize, setSavedSize] = useState(() => { if (typeof window === "undefined") return 50; const n = readLocal<number>(SIZE_KEY, 50); return SIZES.includes(n as never) ? n : 50; });
  const size = SIZES.includes(Number(params.get("size")) as never) ? Number(params.get("size")) : savedSize;
  const page = Math.max(1, Number(params.get("page")) || 1);
  const [q, setQ] = useState(params.get("q") ?? "");
  const live = useRef(params.toString());
  useEffect(() => { live.current = params.toString(); }, [params]);
  const setView = (patch: Record<string, string | null>, keepPage = false) => {
    const u = new URLSearchParams(live.current);
    for (const [k, v] of Object.entries(patch)) { if (v === null || v === "") u.delete(k); else u.set(k, v); }
    if (!keepPage) u.delete("page");
    live.current = u.toString();
    router.replace(`/properties${u.toString() ? `?${u}` : ""}`, { scroll: false });
  };
  const setFilters = (f: PropertyFilter[]) => setView({ f: f.length ? JSON.stringify(f) : null });
  useEffect(() => {
    const t = setTimeout(() => { if (q !== (params.get("q") ?? "")) setView({ q: q.trim() || null }); }, 300);
    return () => clearTimeout(t);
  }, [q]); // eslint-disable-line react-hooks/exhaustive-deps
  // Links from elsewhere: Resources → Automations ("Off for 2 properties") arrives with ?automationOff=<id>, the
  // top bar's + New → Property with ?new=1. Each becomes the list's own state.
  useEffect(() => {
    const off = params.get("automationOff"), on = params.get("automationOn");
    if (off || on) setView({ automationOff: null, automationOn: null, f: JSON.stringify([...filters, { f: "automationOff", op: off ? "off" : "on", v: (off || on) === "any" ? null : off || on }]) });
    if (params.get("new")) { setAdding(true); setView({ new: null }); }
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const query = useMemo(() => {
    const u = new URLSearchParams({ status });
    if (params.get("q")) u.set("q", params.get("q")!);
    if (filters.length) u.set("filters", JSON.stringify(filters));
    return u.toString();
  }, [status, filters, params]);
  const list = useApi<ListResponse>(`/properties?${query}&limit=${size}&offset=${(page - 1) * size}`);
  const counts = list.data?.counts;
  const rows = list.data?.rows ?? [];
  const total = list.data?.total ?? 0;
  const filtering = filters.length > 0 || !!params.get("q");
  // What a bulk action means by "all that match": the same tab, search and rules, every page.
  const match = Object.fromEntries(new URLSearchParams(query));

  // Saved views (this person's, in this browser) and the ready-made ones.
  const viewsKey = `crewdesk.properties.views.${uid}`;
  const [views, setViews] = useState<PropertyView[]>([]);
  useEffect(() => { setViews(readLocal(viewsKey, [])); }, [viewsKey]);
  const applyView = (v: PropertyView) => {
    setQ(v.q);
    const u = new URLSearchParams();
    if (v.status !== "active") u.set("status", v.status);
    if (v.q) u.set("q", v.q);
    if (v.filters.length) u.set("f", JSON.stringify(v.filters));
    if (size !== 50) u.set("size", String(size));
    live.current = u.toString();
    router.replace(`/properties${u.toString() ? `?${u}` : ""}`, { scroll: false });
    setOpen(null);
  };
  const saveView = () => {
    const name = prompt("Name this view", "")?.trim();
    if (!name) return;
    const next = [...views.filter((v) => v.name !== name), { name, status, q: params.get("q") ?? "", filters }];
    setViews(next); writeLocal(viewsKey, next);
    setOpen(null);
    setNotice(`Saved the view “${name}”. Find it under Views.`);
  };
  const deleteView = (name: string) => { const next = views.filter((v) => v.name !== name); setViews(next); writeLocal(viewsKey, next); };

  const [open, setOpen] = useState<string | null>(null);
  const toggle = (k: string) => (o: boolean) => setOpen(o ? k : null);
  const editing = open?.startsWith("filter:") ? Number(open.slice(7)) : null;
  const [notice, setNotice] = useState<string | null>(null);
  const automations = useAutomationNames(true).filter((a) => a.property);

  // Ticked properties (or everything the list matches), for the assigned truck, an automation or a tag at once.
  const [picked, setPicked] = useState<string[]>([]);
  const [allMatching, setAllMatching] = useState(false);
  const [bulkAuto, setBulkAuto] = useState("");
  const bulk = useAction();
  useEffect(() => { setPicked([]); setAllMatching(false); }, [query]);
  const selCount = allMatching ? total : picked.length;
  const allOnPage = rows.length > 0 && rows.every((p) => picked.includes(p.id));
  const clearSelection = () => { setPicked([]); setAllMatching(false); };
  const who = allMatching ? { match } : { propertyIds: picked };
  // The automation named in a filter rule is the likely one to switch.
  const ruleAuto = filters.find((r) => r.f === "automationOff");
  const chosen = automations.find((a) => a.id === (bulkAuto || (typeof ruleAuto?.v === "string" ? ruleAuto.v : "")));
  const [tagMenu, setTagMenu] = useState<null | "add" | "remove">(null);
  const tagThem = (t: { id: string; name: string }, action: "add" | "remove") => {
    setTagMenu(null);
    if (!selCount) return;
    bulk.run(async () => {
      const r = await api<{ changed: number; of: number }>("/crm/tags/apply", { body: { tagId: t.id, action, ...(allMatching ? { propertyMatch: match } : { propertyIds: picked }) } });
      const same = r.of - r.changed;
      setNotice(`${action === "add" ? "Tagged" : "Took"} "${t.name}" ${action === "add" ? "on" : "off"} ${r.changed.toLocaleString()} ${r.changed === 1 ? "property" : "properties"}${same > 0 ? ` (${same.toLocaleString()} already ${action === "add" ? "had it" : "didn't have it"})` : ""}.`);
      clearSelection(); list.reload();
    });
  };
  const switchThem = (on: boolean) => {
    if (!chosen || !selCount) return;
    const n = `${selCount.toLocaleString()} ${selCount === 1 ? "property" : "properties"}`;
    if (!confirm(on ? `Turn "${chosen.name}" back on for ${n}?` : `Turn "${chosen.name}" off for ${n}? Anything it still has waiting for them is stopped.`)) return;
    bulk.run(async () => {
      const r = await api<{ changed: number; already: number; stopped: number }>(`/automations/${chosen.id}/properties`, { body: { on, ...(allMatching ? { match } : { ids: picked }) } });
      setNotice(`"${chosen.name}" is ${on ? "back on" : "off"} for ${r.changed.toLocaleString()} ${r.changed === 1 ? "property" : "properties"}${r.already ? ` (${r.already.toLocaleString()} already ${r.already === 1 ? "was" : "were"})` : ""}.${r.stopped ? ` ${r.stopped} waiting ${r.stopped === 1 ? "run was" : "runs were"} stopped.` : ""}`);
      clearSelection(); list.reload();
    });
  };
  const [assigning, setAssigning] = useState(false);
  const [adding, setAdding] = useState(false);
  useNewForm(() => setAdding(true));

  return (
    <>
      <PageHead title="Properties" sub={<CrmTabs at="properties" />}>
        <Link className="btn" href="/customers">Customers</Link>
        <button className="btn primary" onClick={() => setAdding(!adding)}><Icon name="plus" size={14} /> Add property</button>
      </PageHead>
      {adding && <AddProperty tags={tags} onCancel={() => setAdding(false)} onSaved={(id) => router.push(`/properties/${id}`)} />}
      {notice && <div className="notice" role="status">{notice} <button type="button" className="linkbtn" onClick={() => setNotice(null)}>OK</button></div>}

      <section className="card cl-bar no-print" aria-label="Find properties">
        <div className="cl-bar-row">
          <div className="cl-stats" role="tablist" aria-label="Status">
            {TABS.map(([k, l]) => (
              <button key={k} type="button" role="tab" aria-selected={status === k} className={status === k ? "on" : ""} onClick={() => setView({ status: k === "active" ? null : k })}>
                {l} <b>{counts ? counts[k].toLocaleString() : "·"}</b>
              </button>
            ))}
          </div>
          <input className="cl-search" type="search" placeholder="Quick search: address, ZIP, label or customer" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Quick property search" />
          <Popover label={<><Icon name="plus" size={14} /> Filter</>} open={open === "filter:new"} setOpen={toggle("filter:new")} className="cl-pop-wide">
            <FilterEditor custom={custom} tags={tags} services={[]} fields={fields} onCancel={() => setOpen(null)} onApply={(r) => { setFilters([...filters, r]); setOpen(null); }} />
          </Popover>
          <Popover label={<>Views ▾</>} open={open === "views"} setOpen={toggle("views")} align="right">
            <div className="cl-menu">
              <div className="todo-label">Ready-made</div>
              {BUILT_IN_VIEWS.map((v) => <button key={v.name} type="button" onClick={() => applyView(v)}>{v.name}</button>)}
              {views.length > 0 && <div className="todo-label">Yours</div>}
              {views.map((v) => (
                <div key={v.name} className="cl-menu-row">
                  <button type="button" onClick={() => applyView(v)}>{v.name}</button>
                  <button type="button" className="cl-chip-x" aria-label={`Delete the view ${v.name}`} onClick={() => deleteView(v.name)}>✕</button>
                </div>
              ))}
              <hr />
              <button type="button" onClick={saveView}>Save this view…</button>
              <button type="button" onClick={() => applyView({ name: "", status: "active", q: "", filters: [] })}>Reset to all properties</button>
            </div>
          </Popover>
        </div>
        <FilterChips filters={filters} custom={custom} tags={tags} services={[]} fields={fields} onEdit={(i) => setOpen(`filter:${i}`)}
          onRemove={(i) => setFilters(filters.filter((_, j) => j !== i))} onClear={() => setFilters([])} />
        {editing !== null && filters[editing] && (
          <div className="cl-pop cl-pop-inline cl-pop-wide">
            <FilterEditor key={editing} initial={filters[editing]} custom={custom} tags={tags} services={[]} fields={fields} onCancel={() => setOpen(null)}
              onApply={(r) => { setFilters(filters.map((x, j) => (j === editing ? r : x))); setOpen(null); }} onRemove={() => { setFilters(filters.filter((_, j) => j !== editing)); setOpen(null); }} />
          </div>
        )}
        <div className="cl-total" role="status" aria-live="polite">
          {list.data ? <><b>{total.toLocaleString()}</b> {total === 1 ? "result" : "results"}{filtering ? " for these filters" : ""}{total > size ? ` · page ${page.toLocaleString()} of ${Math.ceil(total / size).toLocaleString()}` : ""}</> : "Counting…"}
        </div>
      </section>

      <ErrorBox error={list.error ?? bulk.error} />
      {assigning && trucks.data && (
        <AssignTruckDialog who={who} count={selCount}
          label={allMatching ? `All ${total.toLocaleString()} that match the list's search and filters` : `${selCount.toLocaleString()} ticked`} trucks={trucks.data}
          onClose={() => setAssigning(false)} onDone={(m) => { setAssigning(false); setNotice(m); clearSelection(); list.reload(); }} />
      )}
      <div className="card tablewrap cl-table-card">
        {selCount > 0 && (
          <div className="cl-bulk no-print" role="toolbar" aria-label="With the selected properties">
            <strong>{allMatching ? `All ${selCount.toLocaleString()} matching selected` : `${selCount.toLocaleString()} selected`}</strong>
            {!allMatching && allOnPage && total > rows.length && <button type="button" className="linkbtn" onClick={() => setAllMatching(true)}>Select all {total.toLocaleString()} matching</button>}
            {allMatching && <button type="button" className="linkbtn" onClick={() => setAllMatching(false)}>Just this page</button>}
            <button type="button" className="btn" disabled={bulk.busy || !trucks.data} onClick={() => setAssigning(true)}>Set assigned truck…</button>
            <Popover label="Add tag ▾" open={tagMenu === "add"} setOpen={(o) => setTagMenu(o ? "add" : null)}>
              <div className="cl-menu">{tags.filter((t) => !t.archived).map((t) => <button key={t.id} type="button" disabled={bulk.busy} onClick={() => tagThem(t, "add")}>{t.name}</button>)}{!tags.some((t) => !t.archived) && <span className="muted">No tags yet (Settings → Lists & Fields → Tags).</span>}</div>
            </Popover>
            <Popover label="Remove tag ▾" open={tagMenu === "remove"} setOpen={(o) => setTagMenu(o ? "remove" : null)}>
              <div className="cl-menu">{tags.map((t) => <button key={t.id} type="button" disabled={bulk.busy} onClick={() => tagThem(t, "remove")}>{t.name}</button>)}{!tags.length && <span className="muted">No tags yet.</span>}</div>
            </Popover>
            <Popover label="Automation ▾" open={open === "bulkauto"} setOpen={toggle("bulkauto")} className="cl-pop-wide">
              <div className="stack" style={{ gap: 8 }}>
                <label>Which automation
                  <select value={chosen?.id ?? ""} onChange={(e) => setBulkAuto(e.target.value)} aria-label="Automation to turn off or on">
                    <option value="">Pick an automation…</option>
                    {automations.map((a) => <option key={a.id} value={a.id}>{a.name}{a.enabled ? "" : " (off for everyone)"}</option>)}
                  </select>
                </label>
                <div className="row">
                  <button type="button" className="btn" disabled={!chosen || bulk.busy} onClick={() => { setOpen(null); switchThem(false); }}>Turn off for these</button>
                  <button type="button" className="btn" disabled={!chosen || bulk.busy} onClick={() => { setOpen(null); switchThem(true); }}>Turn on for these</button>
                </div>
              </div>
            </Popover>
            <button type="button" className="linkbtn" onClick={clearSelection}>Clear</button>
          </div>
        )}
        {rows.length ? (
          <table className="cl-table">
            <thead><tr>
              <th className="no-print cl-check"><input type="checkbox" aria-label="Select all on this page" checked={allMatching || allOnPage} onChange={(e) => { setAllMatching(false); setPicked(e.target.checked ? rows.map((p) => p.id) : []); }} /></th>
              <th>Address</th><th>Bill-to</th><th>MC</th><th>Lawn</th><th>Treat</th><th>Assigned truck</th><th>Tags</th><th>Status</th>
            </tr></thead>
            <tbody>{rows.map((p) => (
              <tr key={p.id} className={allMatching || picked.includes(p.id) ? "picked" : undefined}>
                <td className="no-print cl-check"><input type="checkbox" aria-label={`Select ${p.street}`} checked={allMatching || picked.includes(p.id)} onChange={(e) => {
                  const base = allMatching ? rows.map((x) => x.id) : picked;
                  setAllMatching(false);
                  setPicked(e.target.checked ? [...new Set([...base, p.id])] : base.filter((x) => x !== p.id));
                }} /></td>
                <td><Link href={`/properties/${p.id}`}><strong>{p.street}</strong></Link>{p.name && <div className="muted">{p.name}</div>}<div className="muted">{[p.city, p.zip].filter(Boolean).join(" ")}</div>{p.automationsOff && <div className="hw-row-note" data-automations-off="">Automations off: {p.automationsOff}</div>}</td>
                <td>{p.billTo ? <Link href={`/customers/${p.billTo.id}`}>{p.billTo.name}</Link> : <span className="muted">No bill-to</span>}</td>
                <td>{p.mapCode ?? <span className="muted">No MC</span>}</td>
                <td>{p.lawnSqFt ? `${Math.round(p.lawnSqFt).toLocaleString()} sq ft` : "—"}</td>
                <td>{p.lawnArea && p.lawnArea !== "whole" ? <span className="badge lb">{PROPERTY_TREAT_LABELS[p.lawnArea as keyof typeof PROPERTY_TREAT_LABELS] ?? p.lawnArea}</span> : <span className="muted">Entire</span>}</td>
                <td>{truckName(p.assignedCrewId) ?? <span className="muted">None</span>}</td>
                <td><TagChips ids={p.tagIds} tags={tags} /></td>
                <td><Badge value={p.status} text={statusWord(p.status)} /></td>
              </tr>
            ))}</tbody>
          </table>
        ) : list.loading ? <Empty>Loading…</Empty> : <Empty>{filtering ? "No properties match. Change or clear the filters." : status === "lead" ? "No lead properties." : "No properties yet. Add one with Add property."}</Empty>}
        <Pager total={total} page={page} size={size} sizes={SIZES} what="properties"
          onPage={(n) => setView({ page: n > 1 ? String(n) : null }, true)} onSize={(n) => { writeLocal(SIZE_KEY, n); setSavedSize(n); setView({ size: null }); }} />
      </div>
    </>
  );
}

function AddProperty({ tags, onCancel, onSaved }: { tags: any[]; onCancel: () => void; onSaved: (id: string) => void }) {
  const [value, setValue] = useState(propertyFormValue());
  const [billTo, setBillTo] = useState<{ id: string; name: string } | null>(null);
  const { busy, error, run } = useAction();
  // What is already at this address: the same place entered twice is two places to schedule and bill.
  const dup = useAddAnyway();
  const look = { street: value.street, zip: value.zip };
  return (
    <form className="card stack" onSubmit={(e) => {
      e.preventDefault();
      run(async () => {
        if (!(await dup.ok({ places: look }, "this property"))) return;
        const p = await api<{ id: string }>("/properties", { body: { ...propertyBody(value), ...(billTo ? { billToCustomerId: billTo.id } : {}) } }); onSaved(p.id);
      });
    }}>
      <h2 style={{ fontSize: 16, margin: 0 }}>New Property</h2>
      <PropertyFields value={value} onChange={setValue} tags={tags} />
      <AlreadyHere places={look} />
      {billTo ? (
        <div className="row">Bill-to: <strong>{billTo.name}</strong><button type="button" className="btn" onClick={() => setBillTo(null)}>Change</button></div>
      ) : <CustomerPicker label="Bill-to customer (who gets the invoices; can be added later)" onPick={setBillTo} />}
      <ErrorBox error={error} />
      <div className="row"><button className="btn primary" disabled={busy}>Save property</button><button type="button" className="btn" onClick={onCancel}>Cancel</button></div>
      {dup.dialog}
    </form>
  );
}

export default function Page() {
  return <Suspense><Properties /></Suspense>;
}
