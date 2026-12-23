"use client";
import { useEffect, useState } from "react";
import { deletingIsOn } from "@crewdesk/shared";
import { ErrorBox } from "@/components/ui";
import { api } from "@/lib/api";
import { useAction, useApi } from "@/lib/hooks";
import { useAuth } from "@/lib/auth";

type Preview = { name: string; goes: { what: string; count: number }[]; stays: string[]; blockers: { what: string; count: number }[] };

/**
 * Whether the signed-in person can delete what is the owner's alone, right now: the owner, with deleting switched on
 * (Settings → Recycle Bin). Off, as it usually is, none of those Delete buttons are shown, so nothing is deleted by a
 * slip. It turns false by itself at the moment the switch turns itself off.
 */
export function useCanDelete() {
  const { me } = useAuth();
  const owner = me?.user.role === "owner";
  const on = !!me?.company.deletingOn;
  const offAt = me?.company.deletingOffAt ?? null;
  const [, tick] = useState(0);
  useEffect(() => {
    if (!owner || !on || !offAt) return;
    const ms = new Date(offAt).getTime() - Date.now();
    if (ms <= 0) return;
    const t = setTimeout(() => tick((n) => n + 1), Math.min(ms + 500, 2_000_000_000));
    return () => clearTimeout(t);
  }, [owner, on, offAt]);
  return owner && deletingIsOn(me?.company);
}

/** The kinds of record the owner can delete with what goes with them, and what each is called. */
const KINDS: Record<string, { noun: string; own?: (id: string) => string }> = {
  customer: { noun: "customer", own: (id) => `/customers/${id}` },
  property: { noun: "property", own: (id) => `/properties/${id}` },
  employee: { noun: "employee" },
  asset: { noun: "vehicle or equipment record" },
  repair_order: { noun: "repair order" },
  inspection: { noun: "inspection" },
  applicant: { noun: "applicant" },
};

/**
 * The owner deletes a record that has history (a duplicate, or one entered by mistake). The box lists what goes with
 * it, what stays and what stops it (money or pay history on record). Everything that goes is one item in the Recycle
 * Bin, so it can be put back together.
 */
export function DeleteWithHistory({ kind, id, onClose, onDone }: { kind: keyof typeof KINDS & string; id: string; onClose: () => void; onDone: () => void }) {
  const k = KINDS[kind];
  const noun = k.noun;
  const money = !!k.own;
  const preview = useApi<Preview>(k.own ? `${k.own(id)}/deletion` : `/recycle-bin/deletion?kind=${kind}&id=${id}`);
  const act = useAction();
  const d = preview.data;
  const go = () => act.run(async () => { await (k.own ? api(`${k.own(id)}/delete`, { body: {} }) : api("/recycle-bin/delete", { body: { kind, id } })); onDone(); });
  return (
    <div className="cal-modal-backdrop" onMouseDown={(ev) => { if (ev.target === ev.currentTarget) onClose(); }}>
      <div className="cal-modal card stack" role="dialog" aria-modal="true" aria-label={`Delete ${noun}`} style={{ width: "min(620px, 100%)" }} data-delete-with-history>
        <h2 style={{ margin: 0 }}>Delete {d ? d.name : `this ${noun}`}?</h2>
        <p style={{ margin: 0 }}>For one entered by mistake, such as a duplicate. The {noun} comes off every list, count and report, and goes to the <strong>Recycle Bin</strong> (Settings) as one item, where you can put it back.{money ? ` To keep the history of a real ${noun}, use Make inactive instead.` : ""}</p>
        {!d ? (preview.error ? null : <p className="muted" style={{ margin: 0 }}>Checking what goes with it…</p>) : (
          <>
            {d.blockers.length > 0 ? (
              <>
                <p style={{ margin: 0 }}><strong>This {noun} can&apos;t be deleted{d.blockers.some((b) => b.count) ? `: there is ${money ? "money" : "history"} on record.` : "."}</strong></p>
                <ul style={{ margin: 0 }}>{d.blockers.map((b) => <li key={b.what}>{b.count ? `${b.count} ${b.what}` : b.what}</li>)}</ul>
                {d.blockers.some((b) => b.count) && <p className="muted" style={{ margin: 0, fontSize: 13 }}>{money ? "Use Make inactive instead, which keeps the history." : "Delete those first if they were mistakes too, or keep the record and make it inactive."}</p>}
              </>
            ) : (
              <>
                <p style={{ margin: 0 }}><strong>{d.goes.length ? `Deleted with the ${noun}:` : `Nothing else is on this ${noun}.`}</strong></p>
                {d.goes.length > 0 && <ul style={{ margin: 0 }}>{d.goes.map((g) => <li key={g.what}>{g.count} {g.what}</li>)}</ul>}
              </>
            )}
            {d.stays.length > 0 && d.blockers.length === 0 && (
              <>
                <p style={{ margin: 0 }}><strong>Stays:</strong></p>
                <ul style={{ margin: 0 }}>{d.stays.map((x) => <li key={x}>{x}</li>)}</ul>
              </>
            )}
          </>
        )}
        <ErrorBox error={act.error ?? preview.error} />
        <div className="row" style={{ gap: 8 }}>
          {d && d.blockers.length === 0 && <button type="button" className="btn danger" disabled={act.busy} onClick={go}>{act.busy ? "Deleting…" : d.goes.length ? `Delete this ${noun} and what's listed` : `Delete this ${noun}`}</button>}
          <button type="button" className="btn" onClick={onClose}>{d && d.blockers.length ? "Close" : "Cancel"}</button>
        </div>
      </div>
    </div>
  );
}
