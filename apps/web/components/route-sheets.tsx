"use client";
import { useEffect, useState } from "react";
import { formatMoney } from "@crewdesk/shared";
import { API_URL, ApiError } from "@/lib/api";
import { useAction, useApi } from "@/lib/hooks";
import { ErrorBox } from "./ui";

type Techs = { people: { id: string; name: string }[]; unassigned: number };
type DoorBill = { visitId: string; number: string; employeeIds: string[]; customerName: string; address: string; totalCents: number; prepaidCents: number; autopayCents: number; dueCents: number; printedAt: string | null };
/** "(prepaid)", "(autopay)", "(prepaid $20.00, $25.00 to pay)": what pays a door bill, when the customer doesn't. */
const paidBy = (b: DoorBill) => {
  const by = [b.prepaidCents > 0 && "prepaid", b.autopayCents > 0 && "autopay"].filter(Boolean).join(" + ");
  if (!by) return null;
  return b.dueCents > 0 ? ` (${by} ${formatMoney(b.prepaidCents + b.autopayCents)}, ${formatMoney(b.dueCents)} to pay)` : ` (${by})`;
};
type DoorBills = { bills: DoorBill[]; skipped: { visitId: string; number: string; customerName: string; address: string; reason: string }[] };

/**
 * Opens the route sheet PDF in a new tab (opened at the click, so it isn't blocked), or saves it when a
 * tab can't be opened. `employeeIds` empty: everyone's, and a sheet of the work nobody is on. `doorBills`: the work
 * orders whose door hanger bill prints after their tech's sheet.
 */
async function openRouteSheets(date: string, employeeIds: string[], doorBills: string[] = []) {
  const qs = new URLSearchParams({ date, ...(employeeIds.length ? { employeeId: employeeIds.join(",") } : {}), ...(doorBills.length ? { doorBills: doorBills.join(",") } : {}) });
  return openPdfTab(`/visits/route-sheet.pdf?${qs}`, `route-sheets-${date}.pdf`, "Couldn't make the route sheets");
}

/** Opens a PDF from Crewdesk in a new tab (opened at the click, so it isn't blocked), or saves it when a tab can't be opened. */
export async function openPdfTab(path: string, fileName: string, failed: string) {
  const tab = window.open("", "_blank");
  try {
    const res = await fetch(`${API_URL}${path}`, { credentials: "include", headers: { "x-crewdesk-client": "web" } });
    if (!res.ok) throw new ApiError(res.status, (await res.json().catch(() => ({}))).error ?? failed);
    const url = URL.createObjectURL(await res.blob());
    if (tab) tab.location.href = url;
    else { const a = document.createElement("a"); a.href = url; a.download = fileName; a.click(); }
    setTimeout(() => URL.revokeObjectURL(url), 60_000);
  } catch (e) {
    tab?.close();
    throw e;
  }
}

/** One person's own route sheet for a day (a tech on My Day). */
export function MyRouteSheetButton({ date, employeeId }: { date: string; employeeId: string }) {
  const act = useAction();
  return (
    <>
      <button type="button" className="btn" disabled={act.busy} title="Your stops for the day in order, with the address, who's there, phone numbers, each service's size and every note" onClick={() => act.run(() => openRouteSheets(date, [employeeId]))}>My route sheet</button>
      {act.error && <ErrorBox error={act.error} />}
    </>
  );
}

/**
 * The office's route sheets: pick the day and whose (everyone with work that day, ticked to start); each
 * tech's sheet prints on its own pages, in the order of their route on the dispatch board.
 */
export function RouteSheetsButton({ date: start }: { date: string }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button type="button" className="btn" onClick={() => setOpen(true)} title="Print each tech's route sheet for a day, and door hanger invoices">Rt/Inv sheets</button>
      {open && <RouteSheetsDialog start={start} onClose={() => setOpen(false)} />}
    </>
  );
}

function RouteSheetsDialog({ start, onClose }: { start: string; onClose: () => void }) {
  const [date, setDate] = useState(start);
  const techs = useApi<{ techs: Techs; doorBills?: DoorBills }>(date ? `/visits/route-sheet?date=${date}` : null);
  const [picked, setPicked] = useState<Set<string> | null>(null);
  const [billsPicked, setBillsPicked] = useState<Set<string> | null>(null);
  const act = useAction();
  const people = techs.data?.techs.people ?? [];
  // Everyone with work that day, ticked to start (again when the day changes).
  useEffect(() => { setPicked(null); setBillsPicked(null); }, [date]);
  const chosen = picked ?? new Set(people.map((p) => p.id));
  const all = people.length > 0 && people.every((p) => chosen.has(p.id));
  // Door hanger bills: the ones not printed yet are ticked to start; each prints after its tech's sheet, so only when that sheet does.
  const door = techs.data?.doorBills ?? { bills: [], skipped: [] };
  const billsChosen = billsPicked ?? new Set(door.bills.filter((b) => !b.printedAt).map((b) => b.visitId));
  const sheetPrints = (b: DoorBill) => all || b.employeeIds.some((id) => chosen.has(id));
  const printingBills = door.bills.filter((b) => billsChosen.has(b.visitId) && sheetPrints(b));
  const toggleBill = (id: string, on: boolean) => setBillsPicked(() => { const next = new Set(billsChosen); if (on) next.add(id); else next.delete(id); return next; });
  const at = (iso: string) => new Date(iso).toLocaleString([], { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });
  const toggle = (id: string, on: boolean) => setPicked(() => { const next = new Set(chosen); if (on) next.add(id); else next.delete(id); return next; });
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") onClose(); };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [onClose]);
  return (
    <div className="cal-modal-backdrop" onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div className="cal-modal card stack route-sheets-modal" role="dialog" aria-label="Route sheets">
        <div className="row" style={{ justifyContent: "space-between" }}>
          <h2 style={{ margin: 0 }}>Route Sheets</h2>
          <button type="button" className="btn" onClick={onClose} aria-label="Close">✕</button>
        </div>
        <p className="muted" style={{ margin: 0, fontSize: 13 }}>
          Each tech&apos;s stops in the order of their route (else by time), with the address, the customer and any tenants with their phone numbers,
          each service with its size, and every note: notes for the tech, the work order&apos;s, access, gate code, pets and the property&apos;s. One tech per page.
        </p>
        <label style={{ maxWidth: 220 }}>Day<input type="date" value={date} onChange={(e) => setDate(e.target.value)} /></label>
        <ErrorBox error={techs.error} />
        {techs.data && !people.length && !techs.data.techs.unassigned && <p className="muted" style={{ margin: 0 }}>Nobody has work on this day.</p>}
        {people.length > 0 && (
          <fieldset className="contacts">
            <legend>Whose</legend>
            <label className="check"><input type="checkbox" checked={all} onChange={(e) => setPicked(e.target.checked ? new Set(people.map((p) => p.id)) : new Set())} /> <strong>Everyone</strong></label>
            {people.map((p) => (
              <label key={p.id} className="check"><input type="checkbox" checked={chosen.has(p.id)} onChange={(e) => toggle(p.id, e.target.checked)} /> {p.name}</label>
            ))}
          </fieldset>
        )}
        {!!techs.data?.techs.unassigned && (
          <p className="muted" style={{ margin: 0, fontSize: 13 }}>
            {techs.data.techs.unassigned} work order{techs.data.techs.unassigned === 1 ? " has" : "s have"} nobody on {techs.data.techs.unassigned === 1 ? "it" : "them"}: {all ? "they print on a sheet of their own." : "tick Everyone to print them too."}
          </p>
        )}
        {(door.bills.length > 0 || door.skipped.length > 0) && (
          <fieldset className="contacts door-bills" data-door-bills>
            <legend>Door hanger bills</legend>
            <p className="muted" style={{ margin: "0 0 6px", fontSize: 13 }}>
              For customers with no cell phone or email: the bill for the day&apos;s service prints after their tech&apos;s route sheet, in stop order, to leave on the door.
              When the invoice is sent, it counts as delivered and isn&apos;t mailed.
            </p>
            {door.bills.map((b) => (
              <label key={b.visitId} className="check">
                <input type="checkbox" checked={billsChosen.has(b.visitId)} onChange={(e) => toggleBill(b.visitId, e.target.checked)} />
                <span>
                  <strong>{b.customerName}</strong> · {b.address} · {b.number} · {formatMoney(b.totalCents)}
                  {paidBy(b) && <span className="muted">{paidBy(b)}</span>}
                  {b.printedAt && <span className="muted"> (printed {at(b.printedAt)})</span>}
                  {billsChosen.has(b.visitId) && !sheetPrints(b) && <span className="warn-text"> (their tech&apos;s sheet isn&apos;t ticked, so it won&apos;t print)</span>}
                </span>
              </label>
            ))}
            {door.skipped.length > 0 && (
              <details>
                <summary className="muted" style={{ fontSize: 13 }}>{door.skipped.length} other stop{door.skipped.length === 1 ? "" : "s"} with no cell phone or email get{door.skipped.length === 1 ? "s" : ""} no door bill</summary>
                <ul className="plain-list" style={{ fontSize: 13, margin: "6px 0 0" }}>
                  {door.skipped.map((s) => <li key={s.visitId}><strong>{s.customerName}</strong> · {s.address} · {s.number}: {s.reason}</li>)}
                </ul>
              </details>
            )}
          </fieldset>
        )}
        <ErrorBox error={act.error} />
        <div className="row">
          <button type="button" className="btn primary" disabled={act.busy || (!all && !chosen.size) || (!people.length && !techs.data?.techs.unassigned)}
            onClick={() => act.run(async () => { await openRouteSheets(date, all ? [] : [...chosen], printingBills.map((b) => b.visitId)); setBillsPicked(new Set()); techs.reload?.(); })}>
            {printingBills.length ? `Print with ${printingBills.length} door bill${printingBills.length === 1 ? "" : "s"}` : "Print"}
          </button>
          <button type="button" className="btn" onClick={onClose}>Cancel</button>
        </div>
      </div>
    </div>
  );
}
