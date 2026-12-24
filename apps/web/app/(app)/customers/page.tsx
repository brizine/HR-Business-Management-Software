"use client";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { Suspense, useEffect, useMemo, useRef, useState } from "react";
import { CUSTOMER_PAGE_SIZES, DEFAULT_CUSTOMER_COLUMNS, cancelEffectsText, describeFilter, filterField, parseCustomerFilters, type CustomerFilter } from "@crewdesk/shared";
import { api } from "@/lib/api";
import { AlreadyHere, useAddAnyway, type PersonLookup } from "@/components/already-here";
import { useAuth } from "@/lib/auth";
import { useAction, useApi, useNewForm } from "@/lib/hooks";
import { Empty, ErrorBox, PageHead } from "@/components/ui";
import { Icon } from "@/components/icons";
import { Pager } from "@/components/pager";
import { useCustomFields } from "@/components/custom-fields";
import {
  BUILT_IN_VIEWS, Cell, ColumnPicker, CrmTabs, FilterChips, FilterEditor, Popover, allColumns, automationNamer, cellText, readLocal, useAutomationNames, writeLocal, type Col, type ListView,
} from "@/components/customer-list";
import { CopyPhones, EmailComposer } from "@/components/customer-messages";
import { BulkText } from "@/components/texting";
import { DocumentSender } from "@/components/marketing-docs";
import { CancelForm, CustomerFields, PropertyFields, customerBody, customerFormValue, propertyBody, propertyFormValue, useTags } from "@/components/customers";

const TABS = [["active", "Customers"], ["lead", "Leads"], ["cancelled", "Inactive"], ["all", "All"]] as const;
const SIZES = CUSTOMER_PAGE_SIZES;
const SIZE_KEY = "crewdesk.customers.rows";
type ListResponse = { total: number; rows: any[]; counts: { active: number; lead: number; cancelled: number; current: number; all: number } };

/**
 * The Customers list, laid out like Homeworks' but compact: one header row (tabs, Export, Print,
 * New), one filter card (counts by status as small tabs, quick search, filter rules shown as chips,
 * saved views, columns), then the list with checkboxes for bulk actions, sortable columns and pages.
 * Everything chosen is kept in the address, so Back, refresh and sharing a link keep the view.
 */
function Customers() {
  const { me } = useAuth();
  const router = useRouter();
  const params = useSearchParams();
  const { tags } = useTags();
  const custom = useCustomFields("customer").data ?? [];
  const services = (useApi<{ id: string; name: string; active: boolean }[]>("/service-types").data ?? []).map((x) => ({ id: x.id, name: x.name }));
  const uid = me?.user.id ?? "anon";
  // The view lives in the address.
  const status = params.get("status") ?? "active";
  const filters = useMemo(() => parseCustomerFilters(params.get("f")), [params]);
  const automationName = automationNamer(useAutomationNames(filters.some((r) => r.f === "automationOff")));
  const sort = params.get("sort") ?? "name";
  const dir = (params.get("dir") === "desc" ? "desc" : "asc") as "asc" | "desc";
  // Rows per page: remembered on this browser (a size in the address, from an old link, still wins).
  // Read before the first fetch, so coming back to ?page=3 asks for the right 25 (not 50, then 25 a moment later).
  const [savedSize, setSavedSize] = useState(() => { if (typeof window === "undefined") return 50; const n = readLocal<number>(SIZE_KEY, 50); return SIZES.includes(n as never) ? n : 50; });
  const size = SIZES.includes(Number(params.get("size")) as never) ? Number(params.get("size")) : savedSize;
  const page = Math.max(1, Number(params.get("page")) || 1);
  const [q, setQ] = useState(params.get("q") ?? "");
  // The address as it is, or is about to be. Each change starts from this, not from the copy a waiting timer
  // was given: a quick search typed just before a filter or a tab is clicked must not undo that click.
  const live = useRef(params.toString());
  useEffect(() => { live.current = params.toString(); }, [params]);
  const setView = (patch: Record<string, string | null>, keepPage = false) => {
    const u = new URLSearchParams(live.current);
    for (const [k, v] of Object.entries(patch)) { if (v === null || v === "") u.delete(k); else u.set(k, v); }
    if (!keepPage) u.delete("page");
    live.current = u.toString();
    router.replace(`/customers${u.toString() ? `?${u}` : ""}`, { scroll: false });
  };
  const setFilters = (f: CustomerFilter[]) => setView({ f: f.length ? JSON.stringify(f) : null });
  // Quick search waits for a pause in typing.
  useEffect(() => {
    const t = setTimeout(() => { if (q !== (params.get("q") ?? "")) setView({ q: q.trim() || null }); }, 300);
    return () => clearTimeout(t);
  }, [q]); // eslint-disable-line react-hooks/exhaustive-deps
  // "See all customers…" from the top bar's search lands here with ?q=.
  const asked = params.get("q");
  useEffect(() => { if (asked !== null && asked !== q) setQ(asked); }, [asked]); // eslint-disable-line react-hooks/exhaustive-deps

  const query = useMemo(() => {
    const u = new URLSearchParams({ status, sort, dir, limit: String(size), offset: String((page - 1) * size) });
    if (params.get("q")) u.set("q", params.get("q")!);
    if (filters.length) u.set("filters", JSON.stringify(filters));
    return u.toString();
  }, [status, sort, dir, size, page, filters, params]);
  const list = useApi<ListResponse>(`/customers?${query}`);
  const counts = list.data?.counts;

  // Columns: each person's own choice and order, kept in this browser.
  const colsKey = `crewdesk.customers.columns.${uid}`;
  const [shown, setShown] = useState<string[]>(DEFAULT_CUSTOMER_COLUMNS);
  useEffect(() => { setShown(readLocal(colsKey, DEFAULT_CUSTOMER_COLUMNS)); }, [colsKey]);
  const cols = allColumns(custom);
  const visible = shown.map((k) => cols.find((c) => c.key === k)).filter((c): c is Col => !!c);
  const saveCols = (k: string[]) => { setShown(k); writeLocal(colsKey, k); };

  // Saved views (this person's, in this browser) and the ready-made ones.
  const viewsKey = `crewdesk.customers.views.${uid}`;
  const [views, setViews] = useState<ListView[]>([]);
  useEffect(() => { setViews(readLocal(viewsKey, [])); }, [viewsKey]);
  const applyView = (v: ListView) => {
    setQ(v.q);
    const u = new URLSearchParams();
    if (v.status !== "active") u.set("status", v.status);
    if (v.q) u.set("q", v.q);
    if (v.filters.length) u.set("f", JSON.stringify(v.filters));
    if (v.sort !== "name") u.set("sort", v.sort);
    if (v.dir === "desc") u.set("dir", "desc");
    if (size !== 50) u.set("size", String(size));
    if (v.columns) saveCols(v.columns);
    router.replace(`/customers${u.toString() ? `?${u}` : ""}`, { scroll: false });
    setOpen(null);
  };
  const saveView = () => {
    const name = prompt("Name this view", "")?.trim();
    if (!name) return;
    const next = [...views.filter((v) => v.name !== name), { name, status, q: params.get("q") ?? "", filters, sort, dir, columns: shown }];
    setViews(next); writeLocal(viewsKey, next);
    setOpen(null);
    setNotice(`Saved the view “${name}”. Find it under Views.`);
  };
  const deleteView = (name: string) => { const next = views.filter((v) => v.name !== name); setViews(next); writeLocal(viewsKey, next); };

  // Popovers: which is open (filter editor for a new rule or rule i, columns, views, menus).
  const [open, setOpen] = useState<string | null>(null);
  const toggle = (k: string) => (o: boolean) => setOpen(o ? k : null);

  // Selection and bulk actions: the ticked rows, or every customer that matches ("Select all 312 matching").
  const [picked, setPicked] = useState<string[]>([]);
  const [allMatching, setAllMatching] = useState(false);
  const [cancelling, setCancelling] = useState(false);
  useEffect(() => { setPicked([]); setAllMatching(false); setCancelling(false); }, [query]);
  useEffect(() => { setSending(null); }, [status, params.get("q"), params.get("f")]); // eslint-disable-line react-hooks/exhaustive-deps
  const rows = list.data?.rows ?? [];
  const allPicked = rows.length > 0 && rows.every((r) => picked.includes(r.id));
  const matchStatus = (["active", "lead", "cancelled", "all"] as const).find((k) => k === status) ?? "all";
  const selection = allMatching ? { match: { status: matchStatus, q: params.get("q") ?? undefined, filters } } : { ids: picked };
  const selCount = allMatching ? list.data?.total ?? 0 : picked.length;
  const clearSelection = () => { setPicked([]); setAllMatching(false); setCancelling(false); };
  // Send: to the selection, or (nothing ticked) everyone the list matches.
  const [sending, setSending] = useState<null | "email" | "phones" | "document" | "text">(null);
  // Texting from here needs Talkroute connected; until then the numbers can be copied out.
  const texting = useApi<{ connected: boolean }>("/texting/settings");
  const textKind = texting.data?.connected ? "text" as const : "phones" as const;
  const sendTo = selCount > 0 ? selection : { match: { status: matchStatus, q: params.get("q") ?? undefined, filters } };
  const sendCount = selCount > 0 ? selCount : list.data?.total ?? 0;
  const audience = (() => {
    if (selCount > 0 && !allMatching) return `${selCount.toLocaleString()} picked customer${selCount === 1 ? "" : "s"}`;
    const tab = TABS.find(([k]) => k === status)?.[1] ?? "All";
    const tagName = (id: string) => tags.find((t) => t.id === id)?.name ?? "a removed tag";
    const serviceName = (id: string) => services.find((x) => x.id === id)?.name ?? "a removed service";
    const parts = [tab, ...filters.map((r) => describeFilter(r, { field: filterField(r.f, custom), tagName, serviceName, automationName }))];
    if (params.get("q")) parts.push(`search "${params.get("q")}"`);
    return parts.join(" · ").slice(0, 300);
  })();
  const openSend = (k: "email" | "phones" | "document" | "text") => { setSending(k); setOpen(null); window.scrollTo({ top: 0, behavior: "smooth" }); };
  const bulk = useAction();
  const runBulk = (body: Record<string, unknown>, done: string) => bulk.run(async () => {
    const r = await api<{ changed: number; skipped: number; propertiesCancelled: number }>("/customers/bulk", { body: { ...selection, ...body } });
    const skippedWhy = body.cancel ? "already inactive" : "inactive, left as they are";
    setNotice(`${done}: ${r.changed.toLocaleString()} changed${r.skipped ? `, ${r.skipped.toLocaleString()} ${skippedWhy}` : ""}${r.propertiesCancelled ? `; ${r.propertiesCancelled.toLocaleString()} of their properties made inactive too` : ""}.`);
    setOpen(null);
    if (body.cancel) clearSelection();
    await list.reload();
  });
  const [notice, setNotice] = useState<string | null>(null);
  const [printOnly, setPrintOnly] = useState<string[] | null>(null);
  useEffect(() => {
    if (!printOnly) return;
    const t = setTimeout(() => { window.print(); setPrintOnly(null); }, 50);
    return () => clearTimeout(t);
  }, [printOnly]);

  // Export: every matching customer (up to 5,000), the columns shown, in order.
  const exporting = useAction();
  const exportCsv = (only?: string[]) => exporting.run(async () => {
    const u = new URLSearchParams(query);
    u.set("export", "1"); u.set("limit", "5000"); u.set("offset", "0");
    const data = only ? { rows: rows.filter((r) => only.includes(r.id)) } : await api<ListResponse>(`/customers?${u}`);
    const cell = (v: string) => { const safe = /^[=+\-@\t\r]/.test(v) ? `'${v}` : v; return /[",\n]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe; };
    const lines = [visible.map((c) => c.label), ...data.rows.map((r) => visible.map((c) => cellText(c, r, tags)))];
    const blob = new Blob([lines.map((l) => l.map(cell).join(",")).join("\n")], { type: "text/csv" });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob); a.download = `customers-${new Date().toISOString().slice(0, 10)}.csv`; a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  });

  const [adding, setAdding] = useState<null | "active" | "lead">(null);
  // The top bar's + New → Customer or Lead.
  useNewForm((kind) => setAdding(kind === "lead" ? "lead" : "active"), ["lead"]);
  const total = list.data?.total ?? 0;
  const sortBy = (k: string) => setView({ sort: k === "name" && sort !== "name" ? null : k, dir: sort === k && dir === "asc" ? "desc" : null }, true);
  const editing = open?.startsWith("filter:") ? Number(open.slice(7)) : null;
  const shownRows = printOnly ? rows.filter((r) => printOnly.includes(r.id)) : rows;

  return (
    <>
      <PageHead title="Customers" sub={<CrmTabs at="customers" />}>
        <Popover label={<>Send ▾</>} title="Email or text the customers on this list (or the ones ticked)" open={open === "send"} setOpen={toggle("send")} align="right" buttonClass="btn no-print">
          <div className="cl-menu">
            <button type="button" disabled={!sendCount} onClick={() => openSend("email")}>Email {sendCount.toLocaleString()} customer{sendCount === 1 ? "" : "s"}…</button>
            <button type="button" disabled={!sendCount} onClick={() => openSend("document")}>Document: email or print letters…</button>
            <button type="button" disabled={!sendCount} onClick={() => openSend(textKind)}>{textKind === "text" ? `Text ${sendCount.toLocaleString()} customer${sendCount === 1 ? "" : "s"}…` : "Text: copy their phone numbers…"}</button>
            <hr />
            <Link href="/customers/messages">Bulk emails sent</Link>
          </div>
        </Popover>
        <button className="btn no-print" disabled={exporting.busy} onClick={() => exportCsv()}><Icon name="download" size={14} /> Export</button>
        <button className="btn no-print" onClick={() => window.print()}><Icon name="print" size={14} /> Print</button>
        <Popover label={<><Icon name="plus" size={14} /> New ▾</>} open={open === "new"} setOpen={toggle("new")} align="right" buttonClass="btn primary no-print">
          <div className="cl-menu">
            <button type="button" onClick={() => { setAdding("active"); setOpen(null); }}>Customer</button>
            <button type="button" onClick={() => { setAdding("lead"); setOpen(null); }}>Lead</button>
            <Link href="/properties?new=1">Property</Link>
          </div>
        </Popover>
      </PageHead>
      <ErrorBox error={exporting.error} />
      {adding && <AddCustomer key={adding} tags={tags} lead={adding === "lead"} onCancel={() => setAdding(null)} onSaved={(id) => router.push(`/customers/${id}`)} />}
      {notice && <div className="notice" role="status">{notice} <button type="button" className="linkbtn" onClick={() => setNotice(null)}>OK</button></div>}
      {sending === "email" && (
        <EmailComposer key={JSON.stringify(sendTo)} selection={sendTo} audience={audience} onClose={() => setSending(null)}
          onSent={(m) => { setSending(null); clearSelection(); setNotice(`Sending to ${m.sending.toLocaleString()} customer${m.sending === 1 ? "" : "s"} now. Follow it under Bulk emails.`); router.push(`/customers/messages/${m.id}`); }} />
      )}
      {sending === "document" && (
        <DocumentSender key={JSON.stringify(sendTo)} selection={sendTo} audience={audience} onClose={() => setSending(null)}
          onSent={(m) => { setSending(null); clearSelection(); setNotice(`Sending to ${m.sending.toLocaleString()} customer${m.sending === 1 ? "" : "s"} now. Follow it under Bulk emails.`); router.push(`/customers/messages/${m.id}`); }} />
      )}
      {sending === "phones" && <CopyPhones key={JSON.stringify(sendTo)} selection={sendTo} onClose={() => setSending(null)} />}
      {sending === "text" && <BulkText key={JSON.stringify(sendTo)} selection={sendTo} audience={audience} onClose={() => setSending(null)} />}

      <section className="card cl-bar no-print" aria-label="Find customers">
        <div className="cl-bar-row">
          <div className="cl-stats" role="tablist" aria-label="Status">
            {TABS.map(([k, l]) => (
              <button key={k} type="button" role="tab" aria-selected={status === k} className={status === k ? "on" : ""} onClick={() => setView({ status: k === "active" ? null : k })}>
                {l} <b>{counts ? counts[k as keyof typeof counts].toLocaleString() : "·"}</b>
              </button>
            ))}
          </div>
          <input className="cl-search" type="search" placeholder="Quick search: name, phone, email, address, #" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Quick customer search" />
          <Popover label={<><Icon name="plus" size={14} /> Filter</>} open={open === "filter:new"} setOpen={toggle("filter:new")} className="cl-pop-wide">
            <FilterEditor custom={custom} tags={tags} services={services} onCancel={() => setOpen(null)} onApply={(r) => { setFilters([...filters, r]); setOpen(null); }} />
          </Popover>
          <Popover label={<>Views ▾</>} open={open === "views"} setOpen={toggle("views")} align="right">
            <div className="cl-menu">
              <div className="todo-label">Ready-made</div>
              {BUILT_IN_VIEWS().map((v) => <button key={v.name} type="button" onClick={() => applyView(v)}>{v.name}</button>)}
              {views.length > 0 && <div className="todo-label">Yours</div>}
              {views.map((v) => (
                <div key={v.name} className="cl-menu-row">
                  <button type="button" onClick={() => applyView(v)}>{v.name}</button>
                  <button type="button" className="cl-chip-x" aria-label={`Delete the view ${v.name}`} onClick={() => deleteView(v.name)}>✕</button>
                </div>
              ))}
              <hr />
              <button type="button" onClick={saveView}>Save this view…</button>
              <button type="button" onClick={() => applyView({ name: "", status: "active", q: "", filters: [], sort: "name", dir: "asc" })}>Reset to all customers</button>
            </div>
          </Popover>
          <Popover label={<>Columns {visible.length}/{cols.length}</>} open={open === "columns"} setOpen={toggle("columns")} align="right" className="cl-pop-wide">
            <ColumnPicker cols={cols} shown={shown} onChange={saveCols} />
          </Popover>
        </div>
        <FilterChips filters={filters} custom={custom} tags={tags} services={services} onEdit={(i) => setOpen(`filter:${i}`)}
          onRemove={(i) => setFilters(filters.filter((_, j) => j !== i))} onClear={() => setFilters([])} />
        <div className="cl-total" role="status" aria-live="polite">
          {list.data ? <><b>{total.toLocaleString()}</b> {total === 1 ? "result" : "results"}{filters.length || params.get("q") ? " for these filters" : ""}{total > size ? ` · page ${page.toLocaleString()} of ${Math.ceil(total / size).toLocaleString()}` : ""}</> : "Counting…"}
        </div>
        {editing !== null && filters[editing] && (
          <div className="cl-pop cl-pop-inline cl-pop-wide">
            <FilterEditor key={editing} initial={filters[editing]} custom={custom} tags={tags} services={services} onCancel={() => setOpen(null)}
              onApply={(r) => { setFilters(filters.map((x, j) => (j === editing ? r : x))); setOpen(null); }} onRemove={() => { setFilters(filters.filter((_, j) => j !== editing)); setOpen(null); }} />
          </div>
        )}
      </section>

      <ErrorBox error={list.error ?? bulk.error} />
      {cancelling && selCount > 0 && (
        <CancelForm what={selCount === 1 ? "1 customer" : `${selCount.toLocaleString()} customers`}
          note="Each one gets the same reason and the Cancelled tag. Properties they're the current bill-to for are made inactive too; anyone already inactive is skipped. For each, the work orders still to come (dated after the effective date, or on the waiting list), their packages, repeating work orders, level billing and automatic payments end. Money paid ahead is not refunded: it's listed under Billing → Payments → Needs attention. Reactivate customers one at a time from their page."
          onSubmit={(cancel) => api("/customers/bulk", { body: { ...selection, cancel } }).then((r: any) => {
            const { ended, notes } = r.effects ? cancelEffectsText(r.effects) : { ended: [], notes: [] };
            setNotice([`Made ${r.changed.toLocaleString()} customer${r.changed === 1 ? "" : "s"} inactive${r.skipped ? ` (${r.skipped.toLocaleString()} already inactive)` : ""}${r.propertiesCancelled ? `; ${r.propertiesCancelled.toLocaleString()} of their properties made inactive too` : ""}.`, ended.length ? `Ended: ${ended.join("; ")}.` : "", ...notes].filter(Boolean).join(" "));
            clearSelection(); list.reload();
          })}
          onClose={() => setCancelling(false)} />
      )}
      <div className="card tablewrap cl-table-card">
        {selCount > 0 && (
          <div className="cl-bulk no-print" role="toolbar" aria-label="With the selected customers">
            <strong>{allMatching ? `All ${selCount.toLocaleString()} matching selected` : `${selCount.toLocaleString()} selected`}</strong>
            {!allMatching && allPicked && total > rows.length && (
              <button type="button" className="linkbtn" onClick={() => setAllMatching(true)}>Select all {total.toLocaleString()} matching</button>
            )}
            {allMatching && <button type="button" className="linkbtn" onClick={() => setAllMatching(false)}>Just this page</button>}
            <Popover label="Add tag ▾" open={open === "addtag"} setOpen={toggle("addtag")}>
              <div className="cl-menu">{tags.filter((t) => !t.archived).map((t) => <button key={t.id} type="button" disabled={bulk.busy} onClick={() => runBulk({ addTagIds: [t.id] }, `Tagged ${t.name}`)}>{t.name}</button>)}{!tags.length && <span className="muted">No tags yet.</span>}</div>
            </Popover>
            <Popover label="Remove tag ▾" open={open === "rmtag"} setOpen={toggle("rmtag")}>
              <div className="cl-menu">{tags.map((t) => <button key={t.id} type="button" disabled={bulk.busy} onClick={() => runBulk({ removeTagIds: [t.id] }, `Took off ${t.name}`)}>{t.name}</button>)}{!tags.length && <span className="muted">No tags yet.</span>}</div>
            </Popover>
            <Popover label="Change status ▾" open={open === "status"} setOpen={toggle("status")}>
              <div className="cl-menu">
                <button type="button" disabled={bulk.busy} onClick={() => runBulk({ status: "active" }, "Marked active")}>Active</button>
                <button type="button" disabled={bulk.busy} onClick={() => runBulk({ status: "lead" }, "Marked as leads")}>Lead</button>
                <hr />
                <button type="button" className="bad-text" onClick={() => { setCancelling(true); setOpen(null); }}>Inactive… (asks why)</button>
              </div>
            </Popover>
            <Popover label="Send ▾" open={open === "bulksend"} setOpen={toggle("bulksend")}>
              <div className="cl-menu">
                <button type="button" onClick={() => openSend("email")}>Email…</button>
                <button type="button" onClick={() => openSend("document")}>Document: email or print letters…</button>
                <button type="button" onClick={() => openSend(textKind)}>{textKind === "text" ? "Text…" : "Text: copy phone numbers…"}</button>
              </div>
            </Popover>
            <button type="button" className="btn" disabled={exporting.busy} onClick={() => exportCsv(allMatching ? undefined : picked)}>Export selected</button>
            {!allMatching && <button type="button" className="btn" onClick={() => setPrintOnly(picked)}>Print selected</button>}
            <button type="button" className="linkbtn" onClick={clearSelection}>Clear</button>
          </div>
        )}
        {shownRows.length ? (
          <table className="cl-table">
            <thead>
              <tr>
                <th className="no-print cl-check"><input type="checkbox" aria-label="Select all on this page" checked={allPicked || allMatching} onChange={(e) => { setAllMatching(false); setPicked(e.target.checked ? rows.map((r) => r.id) : []); }} /></th>
                {visible.map((c) => (
                  <th key={c.key} className={c.align === "right" ? "num" : undefined} aria-sort={sort === c.key ? (dir === "asc" ? "ascending" : "descending") : undefined}>
                    {c.sort ? <button type="button" className="cl-sort" onClick={() => sortBy(c.key)} title={`Sort by ${c.key === "number" ? "customer number" : c.key === "name" ? "last name, A to Z (a business by its name)" : c.label.toLowerCase()}; click again to turn the order around`}>{c.label}{sort === c.key ? (dir === "asc" ? " ▲" : " ▼") : <span className="cl-sort-hint" aria-hidden> ↕</span>}</button> : c.label}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>{shownRows.map((r) => (
              <tr key={r.id} className={allMatching || picked.includes(r.id) ? "picked" : undefined}>
                <td className="no-print cl-check"><input type="checkbox" aria-label={`Select ${r.name}`} checked={allMatching || picked.includes(r.id)} onChange={(e) => {
                  // Unticking one row while "all matching" is on goes back to the ticked rows on this page.
                  const base = allMatching ? rows.map((x) => x.id) : picked;
                  setAllMatching(false);
                  setPicked(e.target.checked ? [...base, r.id] : base.filter((x) => x !== r.id));
                }} /></td>
                {visible.map((c) => <td key={c.key} className={c.align === "right" ? "num" : NO_WRAP.has(c.key) ? "nowrap" : undefined}><Cell col={c} c={r} tags={tags} /></td>)}
              </tr>
            ))}</tbody>
          </table>
        ) : list.loading ? <Empty>Loading…</Empty> : <Empty>{filters.length || params.get("q") ? "No customers match. Change or clear the filters." : status === "lead" ? "No leads." : "No customers yet. Add one with New."}</Empty>}
        <Pager total={total} page={page} size={size} sizes={SIZES} what="customers"
          onPage={(n) => setView({ page: n > 1 ? String(n) : null }, true)} onSize={(n) => { writeLocal(SIZE_KEY, n); setSavedSize(n); setView({ size: null }); }} />
      </div>
    </>
  );
}

function AddCustomer({ tags, lead, onCancel, onSaved }: { tags: any[]; lead?: boolean; onCancel: () => void; onSaved: (id: string) => void }) {
  const [value, setValue] = useState(() => ({ ...customerFormValue(), status: lead ? "lead" : "active" }));
  const [withProperty, setWithProperty] = useState(true);
  const [sameAsBilling, setSameAsBilling] = useState(true);
  const [property, setProperty] = useState(propertyFormValue());
  const { busy, error, run } = useAction();
  const billingAddress = { street: value.billingStreet, city: value.billingCity, state: value.billingState, zip: value.billingZip };
  const prop = sameAsBilling ? { ...property, ...billingAddress } : property;
  // Whoever may already be this person: by phone, email, name, company name, or the service address being added.
  const dup = useAddAnyway();
  const look: PersonLookup = {
    phone: value.phone, altPhone: value.altPhone, email: value.email, billingEmail: value.billingEmail, first: value.firstName, last: value.lastName, company: value.companyName,
    ...(withProperty ? { street: prop.street, zip: prop.zip } : {}),
  };
  return (
    <form className="card stack" onSubmit={(e) => {
      e.preventDefault();
      const body = { ...customerBody(value), ...(withProperty ? { property: propertyBody(prop) } : {}) };
      run(async () => {
        if (!(await dup.ok({ people: look }, value.status === "lead" ? "this lead" : "this customer"))) return;
        const c = await api<{ id: string }>("/customers", { body }); onSaved(c.id);
      });
    }}>
      <h2 style={{ fontSize: 16, margin: 0 }}>{lead ? "New Lead" : "New Customer"}</h2>
      <AlreadyHere people={look} />
      <CustomerFields value={value} onChange={setValue} tags={tags} showStatus />
      <label className="check"><input type="checkbox" checked={withProperty} onChange={(e) => setWithProperty(e.target.checked)} /> Add their service address now (they&apos;ll be its bill-to)</label>
      {withProperty && (
        <div className="card inset stack">
          <label className="check"><input type="checkbox" checked={sameAsBilling} onChange={(e) => {
            // Unticked: the service address starts as the billing address, to change what differs (unless one was typed before).
            if (!e.target.checked && !property.street.trim()) setProperty({ ...property, ...billingAddress });
            setSameAsBilling(e.target.checked);
          }} /> Service address is the billing address</label>
          {sameAsBilling && <p className="muted" style={{ margin: 0 }}>Type it here or in the billing address above: while this is ticked, they&apos;re the same address.</p>}
          <PropertyFields value={sameAsBilling ? { ...property, ...billingAddress } : property}
            onChange={(p) => {
              if (!sameAsBilling) return setProperty(p);
              // Ticked: the address typed here is the billing address too; the rest belongs to the property.
              setProperty({ ...p, street: property.street, city: property.city, state: property.state, zip: property.zip });
              if (p.street !== value.billingStreet || p.city !== value.billingCity || p.state !== value.billingState || p.zip !== value.billingZip) {
                setValue((v) => ({ ...v, billingStreet: p.street, billingCity: p.city, billingState: p.state, billingZip: p.zip }));
              }
            }} tags={tags} />
        </div>
      )}
      <ErrorBox error={error} />
      <div className="row">
        <button className="btn primary" disabled={busy}>Save customer</button>
        <button type="button" className="btn" onClick={onCancel}>Cancel</button>
      </div>
      {dup.dialog}
    </form>
  );
}

/** Short values that read badly when split over two lines. */
const NO_WRAP = new Set(["number", "phone", "altPhone", "status", "type", "since", "lastService", "nextService"]);

export default function Page() {
  return <Suspense><Customers /></Suspense>;
}
