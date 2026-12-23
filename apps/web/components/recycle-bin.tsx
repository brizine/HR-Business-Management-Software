"use client";
import { useEffect, useState } from "react";
import { binKindLabel } from "@crewdesk/shared";
import { Empty, ErrorBox } from "@/components/ui";
import { useCanDelete } from "@/components/delete-with-history";
import { DeletingSwitch } from "@/components/deleting-switch";
import { api } from "@/lib/api";
import { useAction, useApi } from "@/lib/hooks";

type Item = { id: string; kind: string; label: string; detail: string | null; deletedBy: string | null; deletedAt: string; rows: number };
type Listing = { items: Item[]; more: boolean; kinds: { kind: string; count: number }[]; total: number };
const when = (iso: string) => new Date(iso).toLocaleString([], { month: "short", day: "numeric", year: "numeric", hour: "numeric", minute: "2-digit" });
const things = (n: number) => `${n} ${n === 1 ? "item" : "items"}`;

/**
 * The owner's Recycle Bin: everything deleted in Crewdesk that goes here, newest first. Put back returns an item as it
 * was; Delete for good removes it from the bin, the ticked ones or all of them. Nothing leaves the bin by itself.
 */
export function RecycleBin() {
  const [kind, setKind] = useState("");
  const [typed, setTyped] = useState("");
  const [q, setQ] = useState("");
  const [limit, setLimit] = useState(100);
  const [ticked, setTicked] = useState<Set<string>>(new Set());
  const [note, setNote] = useState<string | null>(null);
  useEffect(() => { const t = setTimeout(() => setQ(typed.trim()), 300); return () => clearTimeout(t); }, [typed]);
  const list = useApi<Listing>(`/recycle-bin?limit=${limit}${kind ? `&kind=${encodeURIComponent(kind)}` : ""}${q ? `&q=${encodeURIComponent(q)}` : ""}`);
  const act = useAction();
  // Deleting for good follows the owner's switch, like every other delete that is the owner's alone.
  const canDelete = useCanDelete();
  const items = list.data?.items ?? [];
  const shown = new Set(items.map((i) => i.id));
  const picked = [...ticked].filter((id) => shown.has(id));
  const allTicked = items.length > 0 && picked.length === items.length;
  const done = (text: string) => { setNote(text); setTicked(new Set()); list.reload(); };
  const filtered = !!(kind || q);

  const putBack = (i: Item) => act.run(async () => { await api(`/recycle-bin/${i.id}/restore`, { body: {} }); done(`Put back: ${i.label}.`); });
  const purge = (ids: string[], ask: string) => {
    if (!confirm(`${ask}\n\nThis can't be undone: once deleted for good, it can't be put back.`)) return;
    act.run(async () => { const r = await api<{ deleted: number }>("/recycle-bin/purge", { body: { ids } }); done(`Deleted for good: ${things(r.deleted)}.`); });
  };
  const empty = () => {
    const n = kind ? list.data?.kinds.find((k) => k.kind === kind)?.count ?? 0 : list.data?.total ?? 0;
    const what = kind ? `every ${binKindLabel(kind).toLowerCase()} in the Recycle Bin (${things(n)})` : `everything in the Recycle Bin (${things(n)})`;
    if (!confirm(`Delete ${what} for good?\n\nThis can't be undone: nothing deleted here can be put back.`)) return;
    act.run(async () => { const r = await api<{ deleted: number }>("/recycle-bin/purge", { body: kind ? { all: true, kind } : { all: true } }); done(`Deleted for good: ${things(r.deleted)}.`); });
  };

  return (
    <div className="stack" data-recycle-bin>
      <DeletingSwitch />
      <div className="card stack">
        <p style={{ margin: 0 }}>What has been deleted in Crewdesk, by anyone. Only the owner sees this page. A deleted item is off every list, count and report; <strong>Put back</strong> returns it as it was. Items stay here until you delete them for good.</p>
        <div className="row" style={{ gap: 8, flexWrap: "wrap", alignItems: "flex-end" }}>
          <label style={{ minWidth: 180 }}>Show
            <select value={kind} onChange={(e) => { setKind(e.target.value); setLimit(100); }}>
              <option value="">Everything ({list.data?.total ?? 0})</option>
              {(list.data?.kinds ?? []).map((k) => <option key={k.kind} value={k.kind}>{binKindLabel(k.kind)} ({k.count})</option>)}
            </select>
          </label>
          <label style={{ flex: 1, minWidth: 200 }}>Search
            <input value={typed} onChange={(e) => setTyped(e.target.value)} placeholder="A name, a date, who deleted it" />
          </label>
          {canDelete && <>
            <button type="button" className="btn danger" disabled={act.busy || picked.length === 0} onClick={() => purge(picked, `Delete the ${things(picked.length)} you ticked for good?`)}>Delete ticked for good{picked.length ? ` (${picked.length})` : ""}</button>
            <button type="button" className="btn danger" disabled={act.busy || !(list.data?.total)} onClick={empty}>{kind ? `Empty these (${binKindLabel(kind)})` : "Empty the Recycle Bin"}</button>
          </>}
        </div>
        {!canDelete && (list.data?.total ?? 0) > 0 && <p className="muted" style={{ margin: 0, fontSize: 13 }}>To delete anything here for good, turn <strong>Deleting</strong> on above. <strong>Put back</strong> works either way.</p>}
        {note && <p role="status" style={{ margin: 0 }}>{note}</p>}
        <ErrorBox error={act.error ?? list.error} />
      </div>
      {list.data && items.length === 0 ? (
        <Empty>{filtered ? "Nothing in the Recycle Bin matches." : "The Recycle Bin is empty."}</Empty>
      ) : items.length > 0 && (
        <div className="card" style={{ padding: 0, overflowX: "auto" }}>
          <table>
            <thead><tr>
              <th style={{ width: 32 }}><input type="checkbox" aria-label="Tick all shown" checked={allTicked} onChange={() => setTicked(allTicked ? new Set() : new Set(items.map((i) => i.id)))} /></th>
              <th>What</th><th>Deleted</th><th>By</th><th />
            </tr></thead>
            <tbody>{items.map((i) => (
              <tr key={i.id} data-bin-item={i.kind}>
                <td><input type="checkbox" aria-label={`Tick ${i.label}`} checked={ticked.has(i.id)} onChange={() => setTicked((s) => { const n = new Set(s); if (n.has(i.id)) n.delete(i.id); else n.add(i.id); return n; })} /></td>
                <td><strong>{i.label}</strong>{i.detail && <div className="muted" style={{ fontSize: 13 }}>{i.detail}</div>}</td>
                <td style={{ whiteSpace: "nowrap" }}>{when(i.deletedAt)}</td>
                <td>{i.deletedBy ?? "—"}</td>
                <td className="row" style={{ gap: 6, justifyContent: "flex-end", flexWrap: "nowrap" }}>
                  <button type="button" className="btn sm primary" disabled={act.busy} onClick={() => putBack(i)}>Put back</button>
                  {canDelete && <button type="button" className="btn sm danger" disabled={act.busy} onClick={() => purge([i.id], `Delete "${i.label}" for good?`)}>Delete for good</button>}
                </td>
              </tr>
            ))}</tbody>
          </table>
        </div>
      )}
      {list.data?.more && <div><button type="button" className="btn" onClick={() => setLimit((n) => Math.min(200, n + 100))} disabled={limit >= 200}>{limit >= 200 ? "Showing the newest 200: search or filter to find older ones" : "Show more"}</button></div>}
    </div>
  );
}
