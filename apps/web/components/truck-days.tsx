"use client";
import { useEffect, useMemo, useState } from "react";
import { TRUCK_DAY_MAX_DAYS } from "@crewdesk/shared";
import { api } from "@/lib/api";
import { Dialog, Ico } from "@/components/dispatch/beta-parts";

/*
 * Trucks on the dispatch boards: each truck's vehicle and people for the day (a change for the day, someone lent to
 * another truck, someone with the day off, warnings), and the "Change for this day" pop-up. The server side is
 * routes/trucks.ts and lib/truckDays.ts.
 */

/** A truck's day that isn't its usual one, or has a warning (the boards' `truckDays`). */
export type TruckDay = {
  date: string; crewId: string; people: string[]; vehicleId: string | null; vehicleName: string | null;
  peopleChanged: boolean; vehicleChanged: boolean; changed: boolean; note: string | null;
  lent: { employeeId: string; crewId: string }[]; off: string[]; warnings: string[];
};
type Truck = { id: string; name: string; memberIds: string[]; truck: string | null };
type Person = { id: string; name: string; firstName?: string };

const dayWord = (d: string, o: Intl.DateTimeFormatOptions = { weekday: "short", month: "short", day: "numeric" }) => new Date(`${d}T12:00:00Z`).toLocaleDateString("en-US", { ...o, timeZone: "UTC" });
const plusDays = (d: string, n: number) => new Date(Date.parse(`${d}T12:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);
const firstOf = (p: Person | undefined) => p?.firstName ?? p?.name.split(" ")[0] ?? "Someone";

/**
 * A truck's vehicle and people on a day, under its name on a board: what's changed for the day (a helper added,
 * someone lent to another truck or with the day off), the note, warnings, and the button to change the day.
 */
export function TruckDayInfo({ truck, date, days, people, trucks, onChange, compact }: {
  truck: Truck; date: string; days: TruckDay[] | undefined; people: Person[]; trucks: { id: string; name: string }[];
  /** Opens the pop-up (no button without it). */
  onChange?: () => void; compact?: boolean;
}) {
  const d = days?.find((x) => x.crewId === truck.id && x.date === date);
  const by = new Map(people.map((p) => [p.id, p]));
  const on = d?.people ?? truck.memberIds;
  const added = on.filter((p) => !truck.memberIds.includes(p));
  const gone = truck.memberIds.filter((p) => !on.includes(p));
  const truckName = (id: string) => trucks.find((t) => t.id === id)?.name ?? "another truck";
  const vehicle = d ? d.vehicleName : truck.truck;
  return (
    <div className={`td-info${compact ? " compact" : ""}`} data-truck-day={truck.id}>
      <div className="td-row"><span className="td-key">Vehicle</span><span>{vehicle ?? <span className="td-muted">None</span>}{d?.vehicleChanged && truck.truck && <span className="td-was"> (usually {truck.truck})</span>}</span></div>
      <div className="td-row"><span className="td-key">People</span>
        <span className="td-chips">
          {on.map((p, i) => <span key={p} className={`td-chip${added.includes(p) ? " added" : ""}${d?.off.includes(p) ? " off" : ""}`}>{firstOf(by.get(p))}{i === 0 && on.length > 1 ? " (lead)" : ""}{d?.off.includes(p) ? " · day off" : ""}</span>)}
          {gone.map((p) => { const to = d?.lent.find((l) => l.employeeId === p); return <span key={p} className="td-chip gone">{firstOf(by.get(p))}{to ? ` → ${truckName(to.crewId)}` : " · off this truck"}</span>; })}
          {!on.length && !gone.length && <span className="td-muted">Nobody</span>}
        </span>
      </div>
      {d?.note && <div className="td-row"><span className="td-key">Note</span><span className="td-note">{d.note}</span></div>}
      {d?.warnings.map((w) => <div key={w} className="td-warn" role="note">{w}</div>)}
      {(d?.changed || onChange) && (
        <div className="td-acts">
          {d?.changed && <span className="td-badge">Changed for this day</span>}
          {onChange && <button type="button" className="linkbtn td-change" onClick={onChange}>{d?.changed ? "Edit this day's change" : "Change for this day"}</button>}
        </div>
      )}
    </div>
  );
}

type Setup = {
  date: string;
  trucks: { id: string; name: string; color: string; dailyHours: number; usualPeople: string[]; usualVehicleId: string | null; people: string[]; vehicleId: string | null; note: string | null; peopleChanged: boolean; vehicleChanged: boolean; off: string[] }[];
  vehicles: { id: string; name: string; status: string }[];
  people: { id: string; name: string; first: string }[];
};
type Summary = {
  dates: { date: string; warnings: string[]; trucks: { crewId: string; name: string; color: string; before: { people: string[]; vehicle: string | null }; after: { people: string[]; vehicle: string | null }; workOrders: number; following: number; handPicked: { id: string; number: number; title: string; customer: string | null; people: string[] }[]; hours: { before: number; after: number; capacity: number } }[] }[];
};
const STATUS: Record<string, string> = { in_shop: "In shop", out_of_service: "Out of service" };

/**
 * "Change {truck} for {day}": the vehicle that day, who rides (the first is the lead; someone added comes off their
 * usual truck), one day or several, a note; and what it changes before it's saved: the work orders that take the
 * day's people, the hand-picked ones left alone, planned hours, warnings. Put back undoes a day's change.
 */
export function DayChangeDialog({ crewId, date, onClose, onSaved }: { crewId: string; date: string; onClose: () => void; onSaved: (message: string) => void }) {
  const [setup, setSetup] = useState<Setup | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [vehicle, setVehicle] = useState<string>("usual");
  const [people, setPeople] = useState<string[]>([]);
  const [adding, setAdding] = useState(false);
  const [until, setUntil] = useState(date);
  const [note, setNote] = useState("");
  const [also, setAlso] = useState<string[]>([]);
  const [summary, setSummary] = useState<Summary | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    api<Setup>(`/trucks/day-setup?date=${date}`).then((s) => {
      setSetup(s);
      const t = s.trucks.find((x) => x.id === crewId);
      if (!t) return setError("That truck isn't running. Turn it on in Trucks & Crews first.");
      setPeople(t.people);
      setVehicle(t.vehicleChanged ? t.vehicleId ?? "none" : "usual");
      setNote(t.note ?? "");
    }).catch((e) => setError((e as Error).message));
  }, [crewId, date]);

  const truck = setup?.trucks.find((t) => t.id === crewId);
  const name = (id: string) => setup?.people.find((p) => p.id === id)?.first ?? "Someone";
  const dates = useMemo(() => {
    const out: string[] = [];
    for (let d = date; d <= until && out.length < TRUCK_DAY_MAX_DAYS; d = plusDays(d, 1)) out.push(d);
    return out;
  }, [date, until]);
  const body = useMemo(() => {
    if (!truck) return null;
    const usualPeople = truck.usualPeople.length === people.length && truck.usualPeople.every((p, i) => p === people[i]);
    return {
      crewId, dates,
      vehicle: vehicle === "usual" ? { set: false, assetId: null } : { set: true, assetId: vehicle === "none" ? null : vehicle },
      people: { set: !usualPeople, employeeIds: people },
      note: note.trim() || null, alsoVisitIds: also,
    };
  }, [truck, crewId, dates, vehicle, people, note, also]);

  // What it would change, worked out again as the choices change.
  useEffect(() => {
    if (!body) return;
    const t = setTimeout(() => {
      api<Summary>("/trucks/days/preview", { method: "POST", body }).then(setSummary).catch((e) => setError((e as Error).message));
    }, 250);
    return () => clearTimeout(t);
  }, [body]);

  const save = async () => {
    if (!body) return;
    setBusy(true);
    try {
      const r = await api<Summary>("/trucks/days", { method: "PUT", body });
      const n = r.dates.reduce((s, d) => s + d.trucks.reduce((x, t) => x + t.following, 0), 0);
      onSaved(`${truck!.name} changed for ${dates.length === 1 ? dayWord(date) : `${dayWord(date)} to ${dayWord(until)}`}${n ? `; ${n} work order${n === 1 ? "" : "s"} took the day's people` : ""}`);
    } catch (e) { setError((e as Error).message); setBusy(false); }
  };
  const putBack = async () => {
    setBusy(true);
    try {
      await api("/trucks/days/back", { method: "POST", body: { crewId, dates } });
      onSaved(`${truck!.name} is back to usual for ${dates.length === 1 ? dayWord(date) : `${dayWord(date)} to ${dayWord(until)}`}`);
    } catch (e) { setError((e as Error).message); setBusy(false); }
  };

  const others = setup?.trucks.filter((t) => t.id !== crewId) ?? [];
  const where = (p: string) => others.find((t) => t.people.includes(p));
  const offToday = (p: string) => setup?.trucks.some((t) => t.off.includes(p)) ?? false;
  const usualVehicle = setup?.vehicles.find((v) => v.id === truck?.usualVehicleId);
  const vehicleUsedBy = (id: string) => others.find((t) => t.vehicleId === id);
  const changedNow = !!truck && (truck.peopleChanged || truck.vehicleChanged || !!truck.note);
  const candidates = (setup?.people ?? []).filter((p) => !people.includes(p.id));
  const title = truck ? `Change ${truck.name} for ${dayWord(date)}` : "Change for this day";
  // The truck's own vehicle first, then the rest of Fleet (in the shop, or on another truck that day, says so), then none.
  const vehicleChoices = !setup || !truck ? [] : [
    { id: "usual", label: usualVehicle?.name ?? "No vehicle", note: usualVehicle ? `${truck.name}'s own${STATUS[usualVehicle.status] ? ` · ${STATUS[usualVehicle.status]} in Fleet` : ""}` : "Its usual", bad: !!usualVehicle && !!STATUS[usualVehicle.status] },
    ...setup.vehicles.filter((v) => v.id !== truck.usualVehicleId).map((v) => {
      const u = vehicleUsedBy(v.id);
      return { id: v.id, label: v.name, note: [STATUS[v.status] ? `${STATUS[v.status]} in Fleet` : "", u ? `${u.name} is using it that day` : "Not on a truck that day"].filter(Boolean).join(" · "), bad: !!STATUS[v.status] || !!u };
    }),
    ...(truck.usualVehicleId ? [{ id: "none", label: "No vehicle", note: "Rides along in another truck", bad: false }] : []),
  ];

  return (
    <Dialog title={title} onClose={onClose} width={720}
      footer={<>
        {changedNow && <button type="button" className="dx-btn td-back" disabled={busy} onClick={putBack}>Put {truck?.name} back to usual</button>}
        <span style={{ flex: 1 }} />
        <button type="button" className="dx-btn" onClick={onClose}>Cancel</button>
        <button type="button" className="dx-btn dark" disabled={busy || !body} onClick={save}>{busy ? "Saving…" : dates.length === 1 ? `Save for ${dayWord(date, { month: "short", day: "numeric" })}` : `Save for ${dates.length} days`}</button>
      </>}>
      {error && <div className="td-warn" role="alert">{error}</div>}
      {!setup || !truck ? <p className="td-muted">Loading…</p> : (
        <div className="td-dialog">
          <p className="td-muted" style={{ margin: 0 }}>Usually: {usualVehicle?.name ?? "no vehicle"} · {truck.usualPeople.map(name).join(", ") || "nobody"}</p>

          <fieldset className="td-section">
            <legend>Vehicle that day</legend>
            <div className="td-vehicles">
              {vehicleChoices.map((v) => (
                  <button key={v.id} type="button" className={`td-pick${vehicle === v.id ? " on" : ""}`} aria-pressed={vehicle === v.id} onClick={() => setVehicle(v.id)}>
                    <strong>{v.label}</strong><span className={v.bad ? "td-bad" : "td-muted"}>{v.note}</span>
                  </button>
                ))}
            </div>
          </fieldset>

          <fieldset className="td-section">
            <legend>Who rides that day <span className="td-muted">· the first is the lead that day</span></legend>
            <div className="td-people">
              {people.map((p, i) => {
                const usual = truck.usualPeople.includes(p);
                const from = !usual ? setup.trucks.find((t) => t.id !== crewId && t.usualPeople.includes(p)) : null;
                return (
                  <div key={p} className="td-person">
                    <span className={`td-avatar${usual ? "" : " added"}`}>{name(p)[0]}</span>
                    <div className="td-person-text">
                      <strong>{name(p)}</strong>{i === 0 && <span className="td-tag lead">Lead that day</span>}{!usual && <span className="td-tag added">Added for the day</span>}{offToday(p) && <span className="td-tag off">Day off</span>}
                      <span className="td-muted">{usual ? `On ${truck.name} every day` : from ? `Comes off ${from.name} for the day` : "Not on a truck that day; rides as a helper"}</span>
                    </div>
                    {i > 0 && <button type="button" className="dx-btn" aria-label={`Make ${name(p)} the lead`} onClick={() => setPeople([p, ...people.filter((x) => x !== p)])}>Lead</button>}
                    <button type="button" className="dx-btn" onClick={() => setPeople(people.filter((x) => x !== p))}>Take off for the day</button>
                  </div>
                );
              })}
              {!people.length && <div className="td-empty">Nobody yet.</div>}
            </div>
            <button type="button" className="dx-btn" aria-expanded={adding} onClick={() => setAdding(!adding)}><Ico name="plus" size={14} />Add someone for the day</button>
            {adding && (
              <div className="td-candidates" role="list">
                {candidates.map((p) => {
                  const w = where(p.id);
                  const off = offToday(p.id);
                  const empties = w && w.people.filter((x) => x !== p.id && !offToday(x)).length === 0;
                  return (
                    <button key={p.id} type="button" role="listitem" className="td-candidate" disabled={off} onClick={() => { setPeople([...people, p.id]); setAdding(false); }}>
                      <strong>{p.first}</strong>
                      <span className="td-muted">{off ? "Day off that day" : w ? `On ${w.name} that day` : "Not on a truck that day"}</span>
                      {w && !off && <span className="td-effect">{empties ? `${w.name} would have nobody` : `Takes ${p.first} off ${w.name} for the day`}</span>}
                    </button>
                  );
                })}
                {!candidates.length && <span className="td-muted">Everyone on the team is on this truck.</span>}
              </div>
            )}
          </fieldset>

          <div className="td-two">
            <fieldset className="td-section">
              <legend>For</legend>
              <div className="td-span">
                <button type="button" className={`td-pill${until === date ? " on" : ""}`} aria-pressed={until === date} onClick={() => setUntil(date)}>Just {dayWord(date)}</button>
                <label className="td-through">Through <input type="date" className="dx-input" min={date} max={plusDays(date, TRUCK_DAY_MAX_DAYS - 1)} value={until} onChange={(e) => e.target.value && e.target.value >= date && setUntil(e.target.value)} aria-label="Last day of the change" /></label>
              </div>
              <span className="td-muted">After that, {truck.name} goes back to its usual vehicle and people by itself.</span>
            </fieldset>
            <label className="td-section">
              <span className="td-legend">Note for the board <span className="td-muted">(optional)</span></span>
              <input className="dx-input" value={note} maxLength={300} onChange={(e) => setNote(e.target.value)} placeholder="F-250 at the shop for brakes" />
            </label>
          </div>

          {summary && <ChangeSummary summary={summary} also={also} setAlso={setAlso} truckName={truck.name} />}
        </div>
      )}
    </Dialog>
  );
}

function ChangeSummary({ summary, also, setAlso, truckName }: { summary: Summary; also: string[]; setAlso: (x: string[]) => void; truckName: string }) {
  const warnings = [...new Set(summary.dates.flatMap((d) => d.warnings))];
  const several = summary.dates.length > 1;
  return (
    <div className="td-summary" aria-live="polite">
      {warnings.map((w) => <div key={w} className="td-warn" role="note">{w}</div>)}
      <strong>What this changes</strong>
      <ul>
        {summary.dates.map((d) => d.trucks.map((t) => {
          const changedPeople = t.before.people.join(",") !== t.after.people.join(",");
          return (
            <li key={`${d.date}${t.crewId}`}>
              {several && <span className="td-muted">{dayWord(d.date)}: </span>}
              <strong>{t.name}</strong>
              {t.before.vehicle !== t.after.vehicle && <> takes {t.after.vehicle ?? "no vehicle"}{t.before.vehicle ? ` instead of ${t.before.vehicle}` : ""};</>}
              {changedPeople ? <> rides with {t.after.people.join(", ") || "nobody"}{t.before.people.length ? ` (usually ${t.before.people.join(", ")})` : ""}.</> : !t.before.vehicle || t.before.vehicle === t.after.vehicle ? <> stays as it is.</> : null}
              {changedPeople && t.workOrders > 0 && <> {t.following} of its {t.workOrders} work order{t.workOrders === 1 ? "" : "s"} that day take{t.following === 1 ? "s" : ""} the day's people. Planned time {t.hours.before} h → <span className={t.hours.after > t.hours.capacity ? "td-bad" : undefined}>{t.hours.after} h</span> of {t.hours.capacity}; the route keeps its order and arrival times are worked out again.</>}
              {t.handPicked.length > 0 && (
                <ul className="td-handpicked">
                  {t.handPicked.map((h) => (
                    <li key={h.id}>
                      Left alone, its people were picked by hand: <a href={`/visits/${h.id}`} target="_blank" rel="noreferrer">WO-{h.number}</a> {h.customer ?? h.title} ({h.people.join(", ")}).{" "}
                      <label className="td-also"><input type="checkbox" checked={also.includes(h.id)} onChange={(e) => setAlso(e.target.checked ? [...also, h.id] : also.filter((x) => x !== h.id))} /> Give it the day's people too</label>
                    </li>
                  ))}
                </ul>
              )}
            </li>
          );
        }))}
      </ul>
      <span className="td-muted">The phone app and route sheets show {truckName}&apos;s stops to the people riding it that day.</span>
    </div>
  );
}
