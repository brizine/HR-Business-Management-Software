"use client";
import { useEffect, useState } from "react";
import { api } from "@/lib/api";
import { useAction } from "@/lib/hooks";
import { ErrorBox } from "@/components/ui";
import { CustomerPicker } from "@/components/customers";

type Mode = "correction" | "handover";
type Preview = { property: { id: string; address: string }; from: { id: string; name: string }; to: { id: string; name: string }; mode: Mode; moves: string[]; stays: string[]; notes: string[] };

/**
 * Move a property to another customer (admins). Two reasons, which decide what goes with it:
 * - it was on the wrong customer (an import mistake, or added under the wrong name): everything goes, invoices and
 *   payments included, and the wrong customer's time on it is erased;
 * - who pays is changing: the old customer keeps what they were invoiced; only what's still to come moves.
 * The preview lists exactly what would move before anything is changed.
 */
export function MoveProperty({ propertyId, fromName, preset, onDone }: { propertyId: string; fromName: string; /** A customer to start with (from "Move it here" on a refused duplicate). */ preset?: { id: string; name: string } | null; onDone: (said: string | null) => void }) {
  const [who, setWho] = useState<{ id: string; name: string } | null>(preset ?? null);
  const [mode, setMode] = useState<Mode | null>(null);
  const [preview, setPreview] = useState<Preview | null>(null);
  const [previewError, setPreviewError] = useState<string | null>(null);
  const act = useAction();
  useEffect(() => {
    setPreview(null); setPreviewError(null);
    if (!who || !mode) return;
    let gone = false;
    api<Preview>(`/properties/${propertyId}/move-preview?customerId=${who.id}&mode=${mode}`).then((p) => { if (!gone) setPreview(p); }).catch((e) => { if (!gone) setPreviewError((e as Error).message); });
    return () => { gone = true; };
  }, [who, mode, propertyId]);
  const go = () => who && mode && act.run(async () => {
    const r = await api<Preview>(`/properties/${propertyId}/move`, { body: { customerId: who.id, mode } });
    onDone(`${r.property.address} is now ${r.to.name}'s${mode === "correction" ? `; ${r.from.name} no longer shows it` : `; ${r.from.name} keeps what they were invoiced`}.`);
  });
  return (
    <form className="card inset stack" style={{ marginTop: 12 }} onSubmit={(e) => { e.preventDefault(); go(); }}>
      <div><strong>Move this property to another customer</strong><div className="muted" style={{ fontSize: 13 }}>It's {fromName}'s now. Pick who it should belong to, then why.</div></div>
      {who ? <div className="row"><strong>{who.name}</strong><button type="button" className="btn" onClick={() => { setWho(null); setMode(null); }}>Change</button></div>
        : <CustomerPicker onPick={setWho} exclude={[]} label="To which customer" />}
      {who && (
        <div className="stack" style={{ gap: 6 }}>
          <label className="check" style={{ alignItems: "flex-start" }}>
            <input type="radio" name="move-mode" checked={mode === "correction"} onChange={() => setMode("correction")} />
            <span><strong>This property was on the wrong customer</strong><br /><span className="muted" style={{ fontSize: 13 }}>A mistake (the import, or added under the wrong name). Everything at it goes to {who.name}: work orders, packages, estimates, invoices and their payments, credits, history. {fromName}'s time on it is erased.</span></span>
          </label>
          <label className="check" style={{ alignItems: "flex-start" }}>
            <input type="radio" name="move-mode" checked={mode === "handover"} onChange={() => setMode("handover")} />
            <span><strong>Changing who pays from now on</strong><br /><span className="muted" style={{ fontSize: 13 }}>New owner, HOA takes over, tenant now pays. {fromName} keeps what they were invoiced, their payments and credits. Open work orders, the running package and anything not yet invoiced go to {who.name}, who is its bill-to from today.</span></span>
          </label>
        </div>
      )}
      {previewError && <ErrorBox error={previewError} />}
      {preview && (
        <div className="stack" style={{ gap: 4, fontSize: 14 }}>
          <div><strong>What moves to {preview.to.name}</strong>{preview.moves.length ? <ul style={{ margin: "2px 0 0", paddingLeft: 18 }}>{preview.moves.map((m) => <li key={m}>{m}</li>)}</ul> : <div className="muted">Only the property itself: nothing is on it for {preview.from.name}.</div>}</div>
          {preview.stays.length > 0 && <div><strong>What stays with {preview.from.name}</strong><ul style={{ margin: "2px 0 0", paddingLeft: 18 }}>{preview.stays.map((m) => <li key={m}>{m}</li>)}</ul></div>}
          {preview.notes.map((m) => <div key={m} className="muted">{m}</div>)}
        </div>
      )}
      <ErrorBox error={act.error} />
      <div className="row">
        <button type="submit" className="btn primary" disabled={!preview || act.busy}>{mode === "correction" ? "Move it, it was never theirs" : "Move it"}</button>
        <button type="button" className="btn" disabled={act.busy} onClick={() => onDone(null)}>Cancel</button>
      </div>
    </form>
  );
}
