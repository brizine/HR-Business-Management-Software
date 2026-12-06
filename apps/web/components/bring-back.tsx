"use client";
import Link from "next/link";
import { useState, type ReactNode } from "react";
import { formatMoney, priceChangeText, type BringBackItem, type BringBackPrices, type BringBackResult } from "@crewdesk/shared";
import { api, fmtDate } from "@/lib/api";
import { useApi } from "@/lib/hooks";
import { ErrorBox } from "@/components/ui";

/**
 * Bring back: what was cancelled with a customer, a property or a package, kept with its prices and notes. The office
 * ticks what comes back (nothing is ticked to begin with), and for each one whose price has changed since, picks the
 * price it had or today's. Packages restart with the rounds still to come, work orders go back on the waiting list,
 * repeating work orders carry on.
 */

export type BringBackScope = { customerId: string } | { propertyId: string };
const urlOf = (s: BringBackScope) => ("customerId" in s ? `/customers/${s.customerId}/bring-back` : `/properties/${s.propertyId}/bring-back`);
const KIND: Record<BringBackItem["kind"], string> = { package: "Package", series: "Repeating work order", workOrder: "Work order" };
const keyOf = (i: Pick<BringBackItem, "kind" | "id">) => `${i.kind}:${i.id}`;

/** What was cancelled for a customer (or at a property) and hasn't come back. */
export function useBringBack(scope: BringBackScope | null) {
  return useApi<{ items: BringBackItem[] }>(scope ? urlOf(scope) : null);
}

export function BringBackPicker({ scope, only, title, note, submitLabel = "Bring back", before, noneLabel, closeLabel = "Close", readOnly, bare, onDone, onClose }: {
  scope: BringBackScope;
  /** Just this one (from its own page or row): it starts ticked. */
  only?: Pick<BringBackItem, "kind" | "id">;
  title?: string; note?: ReactNode; submitLabel?: string;
  /** Runs first (making the customer or the property active again). */
  before?: () => Promise<unknown>;
  /** A second button that only runs `before` ("Reactivate only"). */
  noneLabel?: string;
  closeLabel?: string;
  /** Shown for its history only (the customer is still inactive): nothing can be ticked. */
  readOnly?: boolean;
  /** Inside another box: no card of its own. */
  bare?: boolean;
  /** `message`: what came back, in a sentence (null when nothing was asked for). */
  onDone: (message: string | null) => void;
  onClose?: () => void;
}) {
  const list = useBringBack(scope);
  const [picks, setPicks] = useState<Record<string, BringBackPrices>>(only ? { [keyOf(only)]: "old" } : {});
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const items = (list.data?.items ?? []).filter((i) => !only || keyOf(i) === keyOf(only));
  const can = items.filter((i) => !i.blocked);
  const chosen = can.filter((i) => picks[keyOf(i)]);
  const all = can.length > 0 && chosen.length === can.length;
  const set = (i: BringBackItem, v: BringBackPrices | null) => setPicks((p) => { const n = { ...p }; if (v) n[keyOf(i)] = v; else delete n[keyOf(i)]; return n; });
  const run = async (bring: boolean) => {
    setBusy(true); setError(null);
    try {
      await before?.();
      if (!bring) { onDone(null); return; }
      const of = (kind: BringBackItem["kind"]) => chosen.filter((i) => i.kind === kind).map((i) => ({ id: i.id, prices: picks[keyOf(i)] }));
      const r = await api<BringBackResult & { message: string }>(urlOf(scope), { body: { packages: of("package"), series: of("series"), workOrders: of("workOrder") } });
      setPicks({});
      list.reload();
      onDone(r.message);
    } catch (e) { setError((e as Error).message); } finally { setBusy(false); }
  };
  const body = (
    <>
      {title && <h2 style={{ fontSize: 16, margin: 0 }}>{title}</h2>}
      {note && <p className="muted" style={{ margin: 0 }}>{note}</p>}
      {!list.data && !list.error && <p className="muted" style={{ margin: 0 }}>Looking for what was cancelled…</p>}
      {list.data && !items.length && <p className="muted" style={{ margin: 0 }}>{only ? "It isn't there to bring back any more." : "Nothing cancelled is waiting to be brought back."}</p>}
      {items.length > 0 && (
        <ul className="bb-list">
          {items.map((i) => {
            const on = picks[keyOf(i)];
            const change = priceChangeText(i.oldCents, i.currentCents);
            const where = [
              "customerId" in scope ? i.property?.address : i.customer.name,
              i.cancelled.effectiveDate ? `cancelled ${fmtDate(i.cancelled.effectiveDate)}${i.cancelled.reason ? ` (${i.cancelled.reason})` : ""}` : i.cancelled.at ? `cancelled ${fmtDate(i.cancelled.at.slice(0, 10))}` : null,
              i.wasOn ? `was on ${fmtDate(i.wasOn)}` : null,
            ].filter(Boolean).join(" · ");
            return (
              <li key={keyOf(i)} className={`bb-item${i.blocked ? " blocked" : ""}${on ? " on" : ""}`} data-bb={i.kind}>
                <label className="check bb-head">
                  {!readOnly && <input type="checkbox" disabled={!!i.blocked || busy} checked={!!on} onChange={(e) => set(i, e.target.checked ? "old" : null)} aria-label={`Bring back ${i.title}`} />}
                  <span className="bb-title"><strong>{i.title}</strong> <span className="muted">{KIND[i.kind]}{i.detail ? ` · ${i.detail}` : ""}</span></span>
                  <span className="bb-total">{formatMoney(i.oldCents)}{change && <span className="bb-now"> now {formatMoney(i.currentCents)}</span>}</span>
                </label>
                <div className="bb-body">
                  <div className="muted">{where}{i.kind === "workOrder" && !only && <> ·<Link href={`/visits/${i.id}`}>open it</Link></>}</div>
                  {i.notes && <div className="bb-notes">{i.notes}</div>}
                  {i.lines.length > 0 && (
                    <ul className="bb-lines">
                      {i.lines.map((l, n) => (
                        <li key={n}>{l.description}{l.quantity !== 1 ? ` × ${l.quantity}` : ""}: {formatMoney(l.oldCents)}{l.currentCents !== l.oldCents && <span className="bb-now"> ({priceChangeText(l.oldCents, l.currentCents)})</span>}</li>
                      ))}
                    </ul>
                  )}
                  {i.blocked ? <div className="bad-text">Can&apos;t come back: {i.blocked}</div> : <div>{i.comes}</div>}
                  {on && change && (
                    <div className="bb-prices" role="radiogroup" aria-label={`Price for ${i.title}`}>
                      <label className="check"><input type="radio" name={`bb-${keyOf(i)}`} checked={on === "old"} onChange={() => set(i, "old")} /> Keep the old price ({formatMoney(i.oldCents)})</label>
                      <label className="check"><input type="radio" name={`bb-${keyOf(i)}`} checked={on === "current"} onChange={() => set(i, "current")} /> Use today&apos;s price ({formatMoney(i.currentCents)})</label>
                    </div>
                  )}
                </div>
              </li>
            );
          })}
        </ul>
      )}
      <ErrorBox error={error ?? list.error} />
      {!readOnly && (
        <div className="row" style={{ flexWrap: "wrap" }}>
          {can.length > 1 && <label className="check"><input type="checkbox" checked={all} disabled={busy} onChange={(e) => setPicks(e.target.checked ? Object.fromEntries(can.map((i) => [keyOf(i), picks[keyOf(i)] ?? "old"])) : {})} /> Select all</label>}
          {items.length > 0 && <button type="button" className="btn primary" disabled={busy || !chosen.length} onClick={() => run(true)}>{submitLabel}{chosen.length ? ` (${chosen.length})` : ""}</button>}
          {noneLabel && <button type="button" className="btn" disabled={busy} onClick={() => run(false)}>{noneLabel}</button>}
          {onClose && <button type="button" className="btn" disabled={busy} onClick={onClose}>{closeLabel}</button>}
        </div>
      )}
    </>
  );
  return bare ? <div className="stack" data-bring-back>{body}</div> : <div className="card stack" data-bring-back>{body}</div>;
}
