"use client";
import Link from "next/link";
import { useEffect, useState } from "react";
import { hasRole } from "@crewdesk/shared";
import { api, fmtDate } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { useAction, useApi } from "@/lib/hooks";
import { Badge, ErrorBox } from "./ui";

type PasscodeInfo = { has: boolean; setAt: string | null; setBy: string | null; lastShownAt: string | null; lastShownBy: string | null };
/** How long a shown passcode stays on the screen before it is hidden again. */
const SHOWN_FOR_MS = 30_000;

/** Owners and admins, by their own role: a manager's level in an area doesn't open passcodes. */
export function useOpensPasscodes() {
  const { me } = useAuth();
  return !!me && hasRole(me.user.role, "admin");
}

/**
 * A device's passcode (what unlocks a tablet): hidden until Show is clicked, and hidden again half a minute later.
 * Only drawn for owners and admins; the server keeps it encrypted and writes down each showing.
 */
export function AssetPasscode({ assetId, what = "passcode" }: { assetId: string; what?: string }) {
  const opens = useOpensPasscodes();
  const info = useApi<PasscodeInfo>(opens ? `/assets/${assetId}/passcode` : null);
  const act = useAction();
  const [shown, setShown] = useState<string | null>(null);
  const [typing, setTyping] = useState<string | null>(null);
  useEffect(() => {
    if (shown == null) return;
    const t = setTimeout(() => setShown(null), SHOWN_FOR_MS);
    return () => clearTimeout(t);
  }, [shown]);
  if (!opens || !info.data) return opens && info.error ? <ErrorBox error={info.error} /> : null;
  const d = info.data;
  const show = () => act.run(async () => { setShown((await api<{ passcode: string }>(`/assets/${assetId}/passcode/show`, { method: "POST" })).passcode); info.reload(); });
  const save = () => act.run(async () => {
    info.setData(await api<PasscodeInfo>(`/assets/${assetId}/passcode`, { method: "PUT", body: { passcode: typing ?? "" } }));
    setTyping(null); setShown(null);
  });
  const remove = () => act.run(async () => { info.setData(await api<PasscodeInfo>(`/assets/${assetId}/passcode`, { method: "DELETE" })); setShown(null); });
  return (
    <div className="stack asset-passcode" style={{ gap: 4 }} data-asset-passcode>
      {typing != null ? (
        <form className="row" style={{ gap: 6, flexWrap: "wrap" }} onSubmit={(ev) => { ev.preventDefault(); save(); }}>
          <input autoFocus aria-label={`The ${what}`} value={typing} onChange={(ev) => setTyping(ev.target.value)} maxLength={64} autoComplete="off" spellCheck={false} placeholder={`Type the ${what}`} style={{ width: 200, fontFamily: "ui-monospace, monospace" }} />
          <button className="btn primary sm" disabled={act.busy || !typing.trim()}>Save</button>
          <button type="button" className="btn sm" onClick={() => setTyping(null)}>Cancel</button>
        </form>
      ) : d.has ? (
        <div className="row" style={{ gap: 8, flexWrap: "wrap", alignItems: "center" }}>
          <strong>Passcode:</strong>
          {shown != null
            ? <code data-passcode-shown style={{ fontSize: 16, letterSpacing: 1, userSelect: "all" }}>{shown}</code>
            : <span aria-label="hidden" style={{ letterSpacing: 2 }}>••••••</span>}
          {shown != null
            ? <button type="button" className="btn sm" onClick={() => setShown(null)}>Hide</button>
            : <button type="button" className="btn sm" disabled={act.busy} onClick={show} title="Shows it for half a minute. It is written down that you looked.">Show</button>}
          <button type="button" className="linkbtn" onClick={() => setTyping("")}>Change</button>
          <button type="button" className="linkbtn" disabled={act.busy} onClick={() => confirm(`Remove the ${what} kept here? (It doesn't change the device itself.)`) && remove()}>Remove</button>
        </div>
      ) : (
        <div className="row" style={{ gap: 8, alignItems: "center" }}>
          <strong>Passcode:</strong> <span className="muted">none kept</span>
          <button type="button" className="btn sm" onClick={() => setTyping("")}>Add passcode</button>
        </div>
      )}
      {d.has && (
        <div className="muted" style={{ fontSize: 12 }}>
          {[d.setAt ? `Set ${fmtDate(d.setAt)}${d.setBy ? ` by ${d.setBy}` : ""}` : null, d.lastShownAt ? `last shown ${fmtDate(d.lastShownAt)}${d.lastShownBy ? ` to ${d.lastShownBy}` : ""}` : "not shown to anyone yet"].filter(Boolean).join(" · ")}
        </div>
      )}
      <ErrorBox error={act.error} />
    </div>
  );
}

type Assigned = { id: string; name: string; type: string; make: string | null; model: string | null; year: number | null; serialNumber: string | null; status: string; hasPasscode?: boolean };
/** A kind of asset that is unlocked with a passcode and has no odometer or fuel: a tablet, a phone, a laptop. */
const DEVICE = /tablet|ipad|phone|laptop|computer/i;
export const isDeviceType = (type: string) => DEVICE.test(type);

/**
 * On a person's page: what's assigned to them under Fleet (their tablet, their truck…). An owner or admin also gets
 * each device's passcode here, hidden until Show is clicked.
 */
export function AssignedEquipment({ employeeId, firstName, manages }: { employeeId: string; firstName: string; /** A people or fleet manager: told when nothing is assigned. */ manages: boolean }) {
  const list = useApi<Assigned[]>(`/assets/assigned/${employeeId}`);
  const opens = useOpensPasscodes();
  if (!list.data) return null;
  if (!list.data.length && !manages) return null;
  return (
    <div className="card stack" data-assigned-equipment>
      <h2 style={{ margin: 0 }}>Assigned Equipment</h2>
      {!list.data.length && <p className="muted" style={{ margin: 0 }}>Nothing is assigned to {firstName}. To assign a tablet or a truck, open it under <Link href="/fleet">Fleet</Link>, click Edit and pick {firstName} under Assigned to.</p>}
      {list.data.map((a) => (
        <div key={a.id} className="stack" style={{ gap: 4, paddingTop: 8, borderTop: "1px solid var(--border)" }}>
          <div className="row" style={{ gap: 8, flexWrap: "wrap", alignItems: "baseline" }}>
            <Link href={`/fleet/${a.id}`}><strong>{a.name}</strong></Link>
            <span className="muted">{[a.type.replace(/_/g, " "), [a.year, a.make, a.model].filter(Boolean).join(" "), a.serialNumber ? `S/N ${a.serialNumber}` : null].filter(Boolean).join(" · ")}</span>
            {a.status !== "active" && <Badge value={a.status} menu="assetStatus" />}
          </div>
          {opens && (a.hasPasscode || DEVICE.test(a.type)) && <AssetPasscode assetId={a.id} />}
        </div>
      ))}
    </div>
  );
}
