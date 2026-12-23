"use client";
import { ErrorBox } from "@/components/ui";
import { api } from "@/lib/api";
import { useAction, useApi } from "@/lib/hooks";
import { useAuth } from "@/lib/auth";

type Preview = { name: string; goes: { what: string; count: number }[]; stays: string[]; blockers: { what: string; count: number }[] };

/** Whether the signed-in person is the owner: the only one who can delete a customer or property that has history. */
export function useIsOwner() { return useAuth().me?.user.role === "owner"; }

/**
 * The owner deletes a customer or a property that has history (a duplicate, or one entered by mistake). The box lists
 * what goes with it, what stays and what stops it (money on record). Everything that goes is one item in the Recycle
 * Bin, so it can be put back together.
 */
export function DeleteWithHistory({ kind, id, onClose, onDone }: { kind: "customer" | "property"; id: string; onClose: () => void; onDone: () => void }) {
  const base = kind === "customer" ? `/customers/${id}` : `/properties/${id}`;
  const preview = useApi<Preview>(`${base}/deletion`);
  const act = useAction();
  const d = preview.data;
  const go = () => act.run(async () => { await api(`${base}/delete`, { body: {} }); onDone(); });
  return (
    <div className="cal-modal-backdrop" onMouseDown={(ev) => { if (ev.target === ev.currentTarget) onClose(); }}>
      <div className="cal-modal card stack" role="dialog" aria-modal="true" aria-label={`Delete ${kind}`} style={{ width: "min(620px, 100%)" }} data-delete-with-history>
        <h2 style={{ margin: 0 }}>Delete {d ? d.name : `this ${kind}`}?</h2>
        <p style={{ margin: 0 }}>For a {kind} entered by mistake, such as a duplicate. The {kind} comes off every list, count and report, and goes to the <strong>Recycle Bin</strong> (Settings) as one item, where you can put it back. To keep the history of a real {kind}, use Make inactive instead.</p>
        {!d ? (preview.error ? null : <p className="muted" style={{ margin: 0 }}>Checking what goes with it…</p>) : (
          <>
            {d.blockers.length > 0 ? (
              <>
                <p style={{ margin: 0 }}><strong>This {kind} can&apos;t be deleted: there is money on record.</strong></p>
                <ul style={{ margin: 0 }}>{d.blockers.map((b) => <li key={b.what}>{b.count} {b.what}</li>)}</ul>
                <p className="muted" style={{ margin: 0, fontSize: 13 }}>Use Make inactive instead, which keeps the history.</p>
              </>
            ) : (
              <>
                <p style={{ margin: 0 }}><strong>{d.goes.length ? `Deleted with the ${kind}:` : `Nothing else is on this ${kind}.`}</strong></p>
                {d.goes.length > 0 && <ul style={{ margin: 0 }}>{d.goes.map((g) => <li key={g.what}>{g.count} {g.what}</li>)}</ul>}
              </>
            )}
            {d.stays.length > 0 && d.blockers.length === 0 && (
              <>
                <p style={{ margin: 0 }}><strong>Stays:</strong></p>
                <ul style={{ margin: 0 }}>{d.stays.map((s) => <li key={s}>{s}</li>)}</ul>
              </>
            )}
          </>
        )}
        <ErrorBox error={act.error ?? preview.error} />
        <div className="row" style={{ gap: 8 }}>
          {d && d.blockers.length === 0 && <button type="button" className="btn danger" disabled={act.busy} onClick={go}>{act.busy ? "Deleting…" : d.goes.length ? `Delete this ${kind} and what's listed` : `Delete this ${kind}`}</button>}
          <button type="button" className="btn" onClick={onClose}>{d && d.blockers.length ? "Close" : "Cancel"}</button>
        </div>
      </div>
    </div>
  );
}
