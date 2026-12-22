"use client";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { CUSTOMER_PAGE_SIZES } from "@crewdesk/shared";
import { statusWord } from "@crewdesk/shared";
import { api } from "@/lib/api";
import { useAction, useApi, useNewForm } from "@/lib/hooks";
import { Badge, Empty, ErrorBox, PageHead } from "@/components/ui";
import { CustomerPicker, PropertyFields, TagChips, TagFilter, propertyBody, propertyFormValue, tagQuery, useTags, type TagFilterState } from "@/components/customers";
import { CrmTabs, Popover, useAutomationNames } from "@/components/customer-list";
import { AssignTruckDialog } from "@/components/assign-truck";
import { Pager } from "@/components/pager";

const SIZES = CUSTOMER_PAGE_SIZES;
const STATUS_TABS = [["active", "Active"], ["lead", "Leads"], ["cancelled", "Inactive"], ["all", "All"]] as const;

export default function Properties() {
  const router = useRouter();
  const { tags } = useTags();
  const [q, setQ] = useState("");
  const [query, setQuery] = useState("");
  const [status, setStatus] = useState("active");
  const [mapCode, setMapCode] = useState("");
  // The company's map codes, offered as you type (a code, or "none").
  const mapCodeList = useApi<{ codes: { code: string; name: string | null }[] }>("/map-codes/summary");
  const [tagFilter, setTagFilter] = useState<TagFilterState>({ all: [], not: [] });
  const [customerTags, setCustomerTags] = useState<TagFilterState>({ all: [], not: [] });
  // An automation turned off here (its Automations card), or not: one automation, or any.
  const [auto, setAuto] = useState("");
  const [autoIs, setAutoIs] = useState<"off" | "on">("off");
  // Its assigned truck: one truck, or "none".
  const [truck, setTruck] = useState("");
  // The bill-to customer's cell phone: on file or not.
  const [cell, setCell] = useState("");
  // The page and rows per page; a change of search or filters goes back to page 1.
  const [page, setPage] = useState(1);
  const [size, setSize] = useState<number>(50);
  const trucks = useApi<{ id: string; name: string; color: string }[]>("/crews");
  const truckName = (id: string | null) => (id ? trucks.data?.find((t) => t.id === id)?.name ?? "A truck no longer running" : null);
  const [assigning, setAssigning] = useState(false);
  const automations = useAutomationNames(true).filter((a) => a.property);
  // From Resources → Automations ("Off for 2 properties"): the list opens already filtered.
  useEffect(() => {
    const u = new URL(window.location.href);
    const off = u.searchParams.get("automationOff"), on = u.searchParams.get("automationOn");
    if (off || on) { setAuto((off || on)!); setAutoIs(off ? "off" : "on"); }
    if (["active", "lead", "cancelled", "all"].includes(u.searchParams.get("status") ?? "")) setStatus(u.searchParams.get("status")!);
  }, []);
  const [adding, setAdding] = useState(false);
  useNewForm(() => setAdding(true));
  useEffect(() => { const t = setTimeout(() => setQuery(q), 250); return () => clearTimeout(t); }, [q]);
  const filterParams = [
    `status=${status}`, ...(query.trim() ? [`q=${encodeURIComponent(query.trim())}`] : []), ...(mapCode.trim() ? [`mapCode=${encodeURIComponent(mapCode.trim())}`] : []),
    ...tagQuery(tagFilter), ...tagQuery(customerTags, "customer"), ...(auto ? [`${autoIs === "off" ? "automationOff" : "automationOn"}=${encodeURIComponent(auto)}`] : []),
    ...(truck ? [`truck=${encodeURIComponent(truck)}`] : []), ...(cell ? [`cell=${cell}`] : []),
  ].join("&");
  useEffect(() => { setPage(1); }, [filterParams]);
  const params = filterParams; // what the bulk actions match: the search and filters, every page
  const list = useApi<{ total: number; rows: any[]; counts: { active: number; lead: number; cancelled: number; all: number } }>(`/properties?${params}&limit=${size}&offset=${(page - 1) * size}`);
  const counts = list.data?.counts;
  const filtering = !!query.trim() || status !== "active" || !!mapCode.trim() || !!auto || !!truck || !!cell || tagFilter.all.length + tagFilter.not.length + customerTags.all.length > 0;
  // Ticked properties (or everything the filters match), for turning an automation off or on for many at once.
  const [picked, setPicked] = useState<string[]>([]);
  const [allMatching, setAllMatching] = useState(false);
  const [bulkAuto, setBulkAuto] = useState("");
  const [bulkNote, setBulkNote] = useState<string | null>(null);
  const bulk = useAction();
  useEffect(() => { setPicked([]); setAllMatching(false); }, [params]);
  const shownRows = list.data?.rows ?? [];
  const total = list.data?.total ?? 0;
  const selCount = allMatching ? total : picked.length;
  const allOnPage = shownRows.length > 0 && shownRows.every((p) => picked.includes(p.id));
  // The automation picked in the filter is the likely one to switch.
  const chosen = automations.find((a) => a.id === (bulkAuto || (auto !== "any" ? auto : "")));
  // A tag put on, or taken off, the ticked properties (or every one the filters match).
  const [tagMenu, setTagMenu] = useState<null | "add" | "remove">(null);
  const tagThem = (t: { id: string; name: string }, action: "add" | "remove") => {
    setTagMenu(null);
    if (!selCount) return;
    bulk.run(async () => {
      const r = await api<{ changed: number; of: number }>("/crm/tags/apply", { body: { tagId: t.id, action, ...(allMatching ? { propertyMatch: Object.fromEntries(new URLSearchParams(params)) } : { propertyIds: picked }) } });
      const same = r.of - r.changed;
      setBulkNote(`${action === "add" ? "Tagged" : "Took"} "${t.name}" ${action === "add" ? "on" : "off"} ${r.changed.toLocaleString()} ${r.changed === 1 ? "property" : "properties"}${same > 0 ? ` (${same.toLocaleString()} already ${action === "add" ? "had it" : "didn't have it"})` : ""}.`);
      setPicked([]); setAllMatching(false); list.reload();
    });
  };
  const switchThem = (on: boolean) => {
    if (!chosen || !selCount) return;
    const n = `${selCount.toLocaleString()} ${selCount === 1 ? "property" : "properties"}`;
    if (!confirm(on ? `Turn "${chosen.name}" back on for ${n}?` : `Turn "${chosen.name}" off for ${n}? Anything it still has waiting for them is stopped.`)) return;
    bulk.run(async () => {
      const r = await api<{ changed: number; already: number; stopped: number }>(`/automations/${chosen.id}/properties`, { body: { on, ...(allMatching ? { match: Object.fromEntries(new URLSearchParams(params)) } : { ids: picked }) } });
      setBulkNote(`"${chosen.name}" is ${on ? "back on" : "off"} for ${r.changed.toLocaleString()} ${r.changed === 1 ? "property" : "properties"}${r.already ? ` (${r.already.toLocaleString()} already ${r.already === 1 ? "was" : "were"})` : ""}.${r.stopped ? ` ${r.stopped} waiting ${r.stopped === 1 ? "run was" : "runs were"} stopped.` : ""}`);
      setPicked([]); setAllMatching(false); list.reload();
    });
  };

  return (
    <>
      <PageHead title="Properties" sub={<CrmTabs at="properties" />}>
        <Link className="btn" href="/customers">Customers</Link>
        <button className="btn primary" onClick={() => setAdding(!adding)}>Add property</button>
      </PageHead>
      {adding && <AddProperty tags={tags} onCancel={() => setAdding(false)} onSaved={(id) => router.push(`/properties/${id}`)} />}
      <form className="card filters" role="search" aria-label="Filter properties" onSubmit={(e) => e.preventDefault()}>
        <div className="row" style={{ width: "100%", justifyContent: "space-between", alignItems: "center", gap: 10, flexWrap: "wrap" }}>
          <div className="cl-stats" role="tablist" aria-label="Status">
            {STATUS_TABS.map(([k, l]) => (
              <button key={k} type="button" role="tab" aria-selected={status === k} className={status === k ? "on" : ""} onClick={() => setStatus(k)}>
                {l} <b>{counts ? counts[k].toLocaleString() : "·"}</b>
              </button>
            ))}
          </div>
          <div className="cl-total" role="status" aria-live="polite">
            {list.data ? <><b>{total.toLocaleString()}</b> {total === 1 ? "result" : "results"}{filtering ? " for these filters" : ""}{total > size ? ` · page ${page.toLocaleString()} of ${Math.ceil(total / size).toLocaleString()}` : ""}</> : "Counting…"}
          </div>
        </div>
        <label>Search
          <input type="search" placeholder="Address, ZIP, label or customer" value={q} onChange={(e) => setQ(e.target.value)} />
        </label>
        <label>Map Code starts with
          <input value={mapCode} list="property-map-codes" placeholder="e.g. 80, or none" onChange={(e) => setMapCode(e.target.value)} />
          <datalist id="property-map-codes">
            {(mapCodeList.data?.codes ?? []).map((c) => <option key={c.code} value={c.code}>{c.name ?? ""}</option>)}
            <option value="none">No Map Code</option>
          </datalist>
        </label>
        <label>Assigned truck
          <select value={truck} onChange={(e) => setTruck(e.target.value)}>
            <option value="">Not filtered</option>
            <option value="none">No assigned truck</option>
            {(trucks.data ?? []).map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
          </select>
        </label>
        <label>Cell phone
          <select value={cell} onChange={(e) => setCell(e.target.value)} title="The bill-to customer's Cell Phone" data-cell-filter>
            <option value="">Not filtered</option>
            <option value="with">With a cell phone</option>
            <option value="without">Without a cell phone</option>
          </select>
        </label>
        <label>Automation
          <select value={auto} onChange={(e) => setAuto(e.target.value)} title="Properties with an automation turned off on their own Automations card">
            <option value="">Not filtered</option>
            <option value="any">Any automation</option>
            {automations.map((a) => <option key={a.id} value={a.id}>{a.name}{a.enabled ? "" : " (off for everyone)"}</option>)}
          </select>
        </label>
        {auto && (
          <label>Is
            <select value={autoIs} onChange={(e) => setAutoIs(e.target.value as "off" | "on")} aria-label="Turned off here or not">
              <option value="off">Turned off here</option>
              <option value="on">Not turned off here</option>
            </select>
          </label>
        )}
        {filtering && <button type="button" className="btn" onClick={() => { setQ(""); setStatus("active"); setMapCode(""); setAuto(""); setAutoIs("off"); setTruck(""); setCell(""); setTagFilter({ all: [], not: [] }); setCustomerTags({ all: [], not: [] }); }}>Clear filters</button>}
        <TagFilter value={tagFilter} onChange={setTagFilter} tags={tags} label="Property tags" />
        <TagFilter value={customerTags} onChange={setCustomerTags} tags={tags} label="Bill-to customer's tags" requireOnly />
      </form>
      <ErrorBox error={list.error ?? bulk.error} />
      {bulkNote && <p className="notice" role="status" data-bulk-note="">{bulkNote} <button type="button" className="linkbtn" onClick={() => setBulkNote(null)}>OK</button></p>}
      {selCount > 0 && (
        <div className="card row" style={{ flexWrap: "wrap", gap: 10, alignItems: "flex-end" }} data-bulk-bar="" role="group" aria-label="For the ticked properties">
          <strong>{allMatching ? `All ${total.toLocaleString()} that match` : `${selCount.toLocaleString()} ticked`}</strong>
          {!allMatching && total > picked.length && <button type="button" className="linkbtn" onClick={() => setAllMatching(true)}>Select all {total.toLocaleString()} that match (every page)</button>}
          <button type="button" className="btn primary" disabled={bulk.busy || !trucks.data} onClick={() => setAssigning(true)}>Set assigned truck…</button>
          <label style={{ width: 260 }}>Automation
            <select value={chosen?.id ?? ""} onChange={(e) => setBulkAuto(e.target.value)} aria-label="Automation to turn off or on">
              <option value="">Pick an automation…</option>
              {automations.map((a) => <option key={a.id} value={a.id}>{a.name}{a.enabled ? "" : " (off for everyone)"}</option>)}
            </select>
          </label>
          <button type="button" className="btn" disabled={!chosen || bulk.busy} onClick={() => switchThem(false)}>Turn off for these</button>
          <button type="button" className="btn" disabled={!chosen || bulk.busy} onClick={() => switchThem(true)}>Turn on for these</button>
          <span className="row" style={{ gap: 6, borderLeft: "1px solid var(--line)", paddingLeft: 10 }} data-bulk-tags="">
            <Popover label="Add tag ▾" open={tagMenu === "add"} setOpen={(o) => setTagMenu(o ? "add" : null)}>
              <div className="cl-menu">{tags.filter((t) => !t.archived).map((t) => <button key={t.id} type="button" disabled={bulk.busy} onClick={() => tagThem(t, "add")}>{t.name}</button>)}{!tags.some((t) => !t.archived) && <span className="muted">No tags yet (Settings → Lists & Fields → Tags).</span>}</div>
            </Popover>
            <Popover label="Remove tag ▾" open={tagMenu === "remove"} setOpen={(o) => setTagMenu(o ? "remove" : null)}>
              <div className="cl-menu">{tags.map((t) => <button key={t.id} type="button" disabled={bulk.busy} onClick={() => tagThem(t, "remove")}>{t.name}</button>)}{!tags.length && <span className="muted">No tags yet.</span>}</div>
            </Popover>
          </span>
          <button type="button" className="btn" onClick={() => { setPicked([]); setAllMatching(false); }}>Clear</button>
        </div>
      )}
      {assigning && trucks.data && (
        <AssignTruckDialog who={allMatching ? { match: Object.fromEntries(new URLSearchParams(params)) } : { propertyIds: picked }} count={selCount}
          label={allMatching ? `All ${total.toLocaleString()} that match the list's search and filters` : `${selCount.toLocaleString()} ticked`} trucks={trucks.data}
          onClose={() => setAssigning(false)} onDone={(m) => { setAssigning(false); setBulkNote(m); setPicked([]); setAllMatching(false); list.reload(); }} />
      )}
      <div className="card tablewrap">
        {list.data?.rows.length ? (
          <table>
            <thead><tr>
              <th style={{ width: 28 }}><input type="checkbox" aria-label="Tick every property on this page" checked={allMatching || allOnPage} onChange={(e) => { setAllMatching(false); setPicked(e.target.checked ? shownRows.map((p) => p.id) : []); }} /></th>
              <th>Address</th><th>Bill-to</th><th>MC</th><th>Lawn</th><th>Assigned truck</th><th>Tags</th><th>Status</th>
            </tr></thead>
            <tbody>{list.data.rows.map((p) => (
              <tr key={p.id}>
                <td><input type="checkbox" aria-label={`Tick ${p.street}`} checked={allMatching || picked.includes(p.id)} onChange={(e) => { setAllMatching(false); setPicked(e.target.checked ? [...new Set([...picked, p.id])] : (allMatching ? shownRows.map((x) => x.id) : picked).filter((x) => x !== p.id)); }} /></td>
                <td><Link href={`/properties/${p.id}`}><strong>{p.street}</strong></Link>{p.name && <div className="muted">{p.name}</div>}<div className="muted">{[p.city, p.zip].filter(Boolean).join(" ")}</div>{p.automationsOff && <div className="hw-row-note" data-automations-off="">Automations off: {p.automationsOff}</div>}</td>
                <td>{p.billTo ? <Link href={`/customers/${p.billTo.id}`}>{p.billTo.name}</Link> : <span className="muted">No bill-to</span>}</td>
                <td>{p.mapCode ?? <span className="muted">No MC</span>}</td>
                <td>{p.lawnSqFt ? `${Math.round(p.lawnSqFt).toLocaleString()} sq ft` : "—"}</td>
                <td>{truckName(p.assignedCrewId) ?? <span className="muted">None</span>}</td>
                <td><TagChips ids={p.tagIds} tags={tags} /></td>
                <td><Badge value={p.status} text={statusWord(p.status)} /></td>
              </tr>
            ))}</tbody>
          </table>
        ) : list.loading ? <Empty>Loading…</Empty> : <Empty>{filtering ? "No properties match your filters." : "No properties yet."}</Empty>}
        <Pager total={total} page={page} size={size} sizes={SIZES} what="properties" onPage={setPage} onSize={(n) => { setSize(n); setPage(1); }} />
      </div>
    </>
  );
}

function AddProperty({ tags, onCancel, onSaved }: { tags: any[]; onCancel: () => void; onSaved: (id: string) => void }) {
  const [value, setValue] = useState(propertyFormValue());
  const [billTo, setBillTo] = useState<{ id: string; name: string } | null>(null);
  const { busy, error, run } = useAction();
  return (
    <form className="card stack" onSubmit={(e) => {
      e.preventDefault();
      run(async () => { const p = await api<{ id: string }>("/properties", { body: { ...propertyBody(value), ...(billTo ? { billToCustomerId: billTo.id } : {}) } }); onSaved(p.id); });
    }}>
      <h2 style={{ fontSize: 16, margin: 0 }}>New Property</h2>
      <PropertyFields value={value} onChange={setValue} tags={tags} />
      {billTo ? (
        <div className="row">Bill-to: <strong>{billTo.name}</strong><button type="button" className="btn" onClick={() => setBillTo(null)}>Change</button></div>
      ) : <CustomerPicker label="Bill-to customer (who gets the invoices; can be added later)" onPick={setBillTo} />}
      <ErrorBox error={error} />
      <div className="row"><button className="btn primary" disabled={busy}>Save property</button><button type="button" className="btn" onClick={onCancel}>Cancel</button></div>
    </form>
  );
}
