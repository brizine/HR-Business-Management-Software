"use client";
import { useEffect, useState } from "react";
import { api } from "@/lib/api";
import { Dialog } from "@/components/dispatch/beta-parts";

/* Setting the assigned truck on properties (the Properties list's ticked ones or all that match; one property from its
   Property Info), and what goes with it. The server side is lib/assignedTruck.ts. */

export type AssignCounts = {
  properties: number; changing: number; already: number; now: Record<string, number>;
  packages: number; packageRounds: number; series: number; seriesUpcoming: number; waiting: number; stay: number;
  applied: boolean; moved?: { packages: number; series: number; workOrders: number };
};
type Who = { propertyIds: string[] } | { match: Record<string, string> };
const plural = (n: number, one: string, many = `${one}s`) => `${n.toLocaleString()} ${n === 1 ? one : many}`;

/** What else goes with the property's work when its truck is set: the ticks, with how many each moves. */
export function MoveWorkTicks({ counts, truckName, ticks, setTicks }: { counts: AssignCounts; truckName: string; ticks: { packages: boolean; series: boolean; waiting: boolean }; setTicks: (t: { packages: boolean; series: boolean; waiting: boolean }) => void }) {
  const rows = [
    counts.packages > 0 && { k: "packages" as const, title: "Packages", sub: `${plural(counts.packages, "package")} go on ${truckName}${counts.packageRounds ? `, with ${plural(counts.packageRounds, "waiting round")}` : ""}.` },
    counts.series > 0 && { k: "series" as const, title: "Recurring work orders", sub: `${plural(counts.series, "series", "series")}: ${counts.seriesUpcoming ? `${plural(counts.seriesUpcoming, "work order")} from tomorrow on, and the ones made later,` : "the ones made from now on"} go on ${truckName}.` },
    counts.waiting > 0 && { k: "waiting" as const, title: "Waiting-list work orders", sub: `${plural(counts.waiting, "work order")} not yet on a day go on ${truckName}.` },
  ].filter(Boolean) as { k: "packages" | "series" | "waiting"; title: string; sub: string }[];
  if (!rows.length && !counts.stay) return null;
  return (
    <div className="at-ticks">
      {rows.length > 0 && <strong>Also put their work on {truckName}</strong>}
      {rows.map((r) => (
        <label key={r.k} className="at-tick">
          <input type="checkbox" checked={ticks[r.k]} onChange={(e) => setTicks({ ...ticks, [r.k]: e.target.checked })} />
          <span><b>{r.title}</b> <span className="muted">{r.sub}</span></span>
        </label>
      ))}
      {counts.stay > 0 && <p className="muted at-stay">Work orders already on a day stay where they are ({counts.stay.toLocaleString()}). The dispatch boards mark them &quot;Assigned truck: {truckName}&quot; so you can move them.</p>}
    </div>
  );
}

/** Done: what was set and moved. */
export const assignedText = (r: AssignCounts, truckName: string | null) => {
  if (!truckName) return `Cleared the assigned truck on ${plural(r.changing, "property", "properties")}.`;
  const moved = [r.moved?.packages ? plural(r.moved.packages, "package") : "", r.moved?.series ? plural(r.moved.series, "recurring series", "recurring series") : "", r.moved?.workOrders ? plural(r.moved.workOrders, "work order") : ""].filter(Boolean);
  return `${truckName} is the assigned truck on ${plural(r.properties, "property", "properties")}${r.already ? ` (${r.already.toLocaleString()} already had it)` : ""}.${moved.length ? ` Also moved: ${moved.join(", ")}.` : ""}`;
};

/** "Set assigned truck" for many properties: pick the truck, see what changes, tick what goes with it. */
export function AssignTruckDialog({ who, count, label, trucks, onClose, onDone }: {
  who: Who; count: number; label: string; trucks: { id: string; name: string; color: string }[];
  onClose: () => void; onDone: (message: string) => void;
}) {
  const [pick, setPick] = useState<string | null>(trucks[0]?.id ?? null);
  const [counts, setCounts] = useState<AssignCounts | null>(null);
  const [ticks, setTicks] = useState({ packages: true, series: true, waiting: true });
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const body = { crewId: pick, ...who, ...ticks };
  const key = JSON.stringify({ pick, who });
  useEffect(() => {
    setCounts(null);
    api<AssignCounts>("/trucks/assign-properties/preview", { method: "POST", body }).then(setCounts).catch((e) => setError((e as Error).message));
  }, [key]); // eslint-disable-line react-hooks/exhaustive-deps
  const truck = trucks.find((t) => t.id === pick);
  const apply = async () => {
    setBusy(true);
    try { onDone(assignedText(await api<AssignCounts>("/trucks/assign-properties", { method: "POST", body }), truck?.name ?? null)); }
    catch (e) { setError((e as Error).message); setBusy(false); }
  };
  return (
    <Dialog title={`Set the assigned truck for ${plural(count, "property", "properties")}`} onClose={onClose} width={600}
      footer={<>
        <span style={{ flex: 1 }} />
        <button type="button" className="dx-btn" onClick={onClose}>Cancel</button>
        <button type="button" className="dx-btn dark" disabled={busy || !counts} onClick={apply}>{truck ? `Set ${truck.name} on ${plural(count, "property", "properties")}` : `Clear it on ${plural(count, "property", "properties")}`}</button>
      </>}>
      <div className="at-dialog">
        <p className="muted" style={{ margin: 0 }}>{label}{counts ? `. Right now: ${Object.entries(counts.now).map(([n, c]) => `${c.toLocaleString()} ${n === "None" ? "have none" : n}`).join(" · ")}` : ""}</p>
        {error && <div className="td-warn" role="alert">{error}</div>}
        <div className="at-choices" role="radiogroup" aria-label="Assigned truck">
          {trucks.map((t) => (
            <button key={t.id} type="button" role="radio" aria-checked={pick === t.id} className={`td-pill${pick === t.id ? " on" : ""}`} onClick={() => setPick(t.id)}><span className="wl-dot" style={{ background: t.color }} />{t.name}</button>
          ))}
          <button type="button" role="radio" aria-checked={pick === null} className={`td-pill${pick === null ? " on" : ""}`} onClick={() => setPick(null)}>No assigned truck</button>
        </div>
        {counts && <p style={{ margin: 0 }}>{truck ? `${plural(counts.changing, "property", "properties")} change to ${truck.name}; ${counts.already.toLocaleString()} already have it.` : `Clears it on ${plural(counts.changing, "property", "properties")}. Their work stays where it is.`}</p>}
        {counts && truck && <MoveWorkTicks counts={counts} truckName={truck.name} ticks={ticks} setTicks={setTicks} />}
      </div>
    </Dialog>
  );
}
