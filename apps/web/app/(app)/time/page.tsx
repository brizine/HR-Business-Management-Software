"use client";
import Link from "next/link";
import { useState } from "react";
import { clockDuration, entryHours, formatDistance } from "@crewdesk/shared";
import { api, fmtDateTime } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { useApi } from "@/lib/hooks";
import { Badge, Empty, PageHead } from "@/components/ui";
import { ClockCard } from "@/components/clock-card";
import { LocationTrail } from "@/components/location-trail";

function weekStart(offset = 0) {
  const d = new Date();
  d.setHours(0, 0, 0, 0);
  d.setDate(d.getDate() - ((d.getDay() + 6) % 7) + offset * 7);
  return d;
}

/** Where a punch happened: the job site, a flagged distance, or just a map link. */
function PunchPlace({ site, flag, distance, lat, lng }: { site: string | null; flag: string | null; distance: number | null; lat: number | null; lng: number | null }) {
  const map = lat != null && lng != null ? <a href={`https://maps.google.com/?q=${lat},${lng}`} target="_blank" rel="noreferrer">map</a> : null;
  if (flag) return <div><span className="badge warn">⚠ {distance != null ? `${formatDistance(distance)} from a job site` : "away from a job site"}</span> {map}</div>;
  if (site) return <div className="muted">📍 {site} {map && <>· {map}</>}</div>;
  return map ? <div className="muted">{map}</div> : null;
}

/** "Out to lunch" under a punch that ended for lunch. */
function LunchTag({ e }: { e: { clockOutReason?: string | null } }) {
  return e.clockOutReason === "lunch" ? <div><span className="badge">🍴 Out to lunch</span></div> : null;
}

/** A punch's paid breaks: how many and how long, with their times on hover. */
function Breaks({ e }: { e: { breaks?: { startedAt: string; endedAt: string | null }[]; breakMinutes?: number } }) {
  if (!e.breaks?.length) return <span className="muted">—</span>;
  const times = e.breaks.map((b) => `${new Date(b.startedAt).toLocaleTimeString([], { timeStyle: "short" })}–${b.endedAt ? new Date(b.endedAt).toLocaleTimeString([], { timeStyle: "short" }) : "now"}`).join(", ");
  return <span title={times}>{e.breaks.length} · {e.breakMinutes} min</span>;
}

function ManagerView() {
  const [week, setWeek] = useState(0);
  const from = weekStart(week);
  const to = weekStart(week + 1);
  const range = `from=${from.toISOString()}&to=${to.toISOString()}`;
  const sheets = useApi<any[]>(`/time/timesheets?${range}`);
  const who = useApi<any[]>("/time/who-is-in");
  const [selected, setSelected] = useState<string | null>(null);
  const entries = useApi<any[]>(selected ? `/time/entries?employeeId=${selected}&${range}` : null);
  const [editing, setEditing] = useState<string | null>(null);
  const [trail, setTrail] = useState<{ employeeId: string; name: string; date?: string } | null>(null);
  const showTrail = (t: { employeeId: string; name: string; date?: string }) => {
    setTrail(t);
    requestAnimationFrame(() => document.getElementById("location-trail")?.scrollIntoView({ behavior: "smooth", block: "start" }));
  };

  const local = (d: string | null) => (d ? new Date(new Date(d).getTime() - new Date().getTimezoneOffset() * 60000).toISOString().slice(0, 16) : "");

  return (
    <>
      <div className="card">
        <h2>On the Clock Now ({who.data?.filter((w) => w.state !== "lunch").length ?? 0})</h2>
        {who.data?.some((w) => w.state !== "lunch") ? (
          <div className="row">{who.data.filter((w) => w.state !== "lunch").map((w) => (
            <span key={w.entryId} className={`badge ${w.state === "break" ? "warn" : "ok"}`}>
              {w.firstName} {w.lastName} · since {new Date(w.clockIn).toLocaleTimeString([], { timeStyle: "short" })}
              {w.state === "break" && ` · on a break ${clockDuration(w.since)}`}
              {w.site ? ` · ${w.site}` : w.flag ? ` · ⚠ ${formatDistance(w.distance)} from a job site` : ""}
              {" · "}<a href="#" onClick={(ev) => { ev.preventDefault(); showTrail({ employeeId: w.employeeId, name: `${w.firstName} ${w.lastName}` }); }}>trail</a>
            </span>
          ))}</div>
        ) : <Empty>No one is clocked in.</Empty>}
        {who.data?.some((w) => w.state === "lunch") && (
          <p className="muted" style={{ marginBottom: 0 }}>
            Out at lunch: {who.data.filter((w) => w.state === "lunch").map((w) => `${w.firstName} ${w.lastName} (${clockDuration(w.since)})`).join(", ")}
          </p>
        )}
      </div>
      <div className="card">
        <div className="row" style={{ justifyContent: "space-between", marginBottom: 8 }}>
          <h2 style={{ margin: 0 }}>Timesheets: Week of {from.toLocaleDateString()}</h2>
          <div className="row">
            <button className="btn sm" onClick={() => setWeek(week - 1)}>← Prev</button>
            <button className="btn sm" onClick={() => setWeek(0)}>This week</button>
            <button className="btn sm" onClick={() => setWeek(week + 1)}>Next →</button>
          </div>
        </div>
        {sheets.data?.length ? (
          <div className="tablewrap"><table>
            <thead><tr><th>Employee</th><th>Scheduled</th><th>Regular</th><th>Overtime</th><th>Total</th><th>Unapproved</th><th>Flagged</th><th /></tr></thead>
            <tbody>{sheets.data.map((s) => (
              <tr key={s.employeeId}>
                <td>{s.name} {s.clockedIn && <Badge value="active" />}</td>
                <td className="muted">{s.scheduledHours ? s.scheduledHours.toFixed(2) : "—"}</td>
                <td>{s.regularHours.toFixed(2)}</td>
                <td style={{ color: s.overtimeHours ? "var(--warn)" : undefined }}>{s.overtimeHours.toFixed(2)}</td>
                <td><strong>{s.totalHours.toFixed(2)}</strong></td>
                <td>{s.unapproved || "—"}</td>
                <td>{s.flagged ? <span className="badge warn" title="Punches away from a job site">{s.flagged}</span> : "—"}</td>
                <td><button className="btn sm" onClick={() => setSelected(selected === s.employeeId ? null : s.employeeId)}>{selected === s.employeeId ? "Hide" : "Entries"}</button></td>
              </tr>
            ))}</tbody>
          </table></div>
        ) : <Empty>No time recorded this week.</Empty>}
      </div>
      {trail && <div id="location-trail"><LocationTrail key={`${trail.employeeId}:${trail.date ?? ""}`} {...trail} onClose={() => setTrail(null)} /></div>}
      {selected && entries.data && (
        <div className="card">
          <div className="row" style={{ justifyContent: "space-between", marginBottom: 8 }}>
            <h2 style={{ margin: 0 }}>Entries</h2>
            <button className="btn primary sm" onClick={() => {
              const ids = entries.data!.filter((e) => !e.approvedAt && e.clockOut).map((e) => e.id);
              if (ids.length) api("/time/entries/approve", { body: { ids } }).then(() => { entries.reload(); sheets.reload(); });
            }}>Approve all</button>
          </div>
          <table>
            <thead><tr><th>In</th><th>Out</th><th>Hours</th><th>Paid breaks</th><th>Status</th><th /></tr></thead>
            <tbody>{entries.data.map((e) => editing === e.id ? (
              <tr key={e.id}><td colSpan={6}>
                <form className="row" onSubmit={(ev) => {
                  ev.preventDefault();
                  const f = new FormData(ev.currentTarget);
                  const clockOut = f.get("clockOut") as string;
                  api(`/time/entries/${e.id}`, { method: "PATCH", body: {
                    clockIn: new Date(f.get("clockIn") as string).toISOString(),
                    clockOut: clockOut ? new Date(clockOut).toISOString() : null,
                    note: (f.get("note") as string) || undefined,
                  } }).then(() => { setEditing(null); entries.reload(); sheets.reload(); }, (err) => alert(err.message));
                }}>
                  <input type="datetime-local" name="clockIn" defaultValue={local(e.clockIn)} style={{ width: 200 }} required />
                  <input type="datetime-local" name="clockOut" defaultValue={local(e.clockOut)} style={{ width: 200 }} />
                  <input name="note" placeholder="Reason for edit" defaultValue={e.note ?? ""} style={{ width: 200 }} />
                  <button className="btn primary sm">Save</button>
                  <button type="button" className="btn sm" onClick={() => setEditing(null)}>Cancel</button>
                </form>
              </td></tr>
            ) : (
              <tr key={e.id}>
                <td>{fmtDateTime(e.clockIn)}<PunchPlace site={e.clockInSite} flag={e.clockInFlag} distance={e.clockInDistance} lat={e.clockInLat} lng={e.clockInLng} /></td>
                <td>{e.clockOut ? fmtDateTime(e.clockOut) : <Badge value="active" />}{e.clockOut && <PunchPlace site={e.clockOutSite} flag={e.clockOutFlag} distance={e.clockOutDistance} lat={e.clockOutLat} lng={e.clockOutLng} />}<LunchTag e={e} /></td>
                <td>{entryHours(e).toFixed(2)}</td>
                <td><Breaks e={e} /></td>
                <td>{e.approvedAt ? <Badge value="approved" /> : <Badge value="pending" />}</td>
                <td className="row" style={{ gap: 4 }}>
                  <button className="btn sm" onClick={() => setEditing(e.id)}>Edit</button>
                  <button className="btn sm danger" onClick={() => {
                    if (!confirm(`Delete this time entry (in ${fmtDateTime(e.clockIn)}${e.clockOut ? `, out ${fmtDateTime(e.clockOut)}` : ", still clocked in"})? Its hours come off the timesheet. This can't be undone.`)) return;
                    api(`/time/entries/${e.id}`, { method: "DELETE" }).then(() => { entries.reload(); sheets.reload(); }, (err) => alert(err.message));
                  }}>Delete</button>
                  <button className="btn sm" onClick={() => showTrail({ employeeId: selected!, name: sheets.data?.find((s) => s.employeeId === selected)?.name ?? "", date: new Intl.DateTimeFormat("en-CA").format(new Date(e.clockIn)) })}>Location trail</button>
                </td>
              </tr>
            ))}</tbody>
          </table>
        </div>
      )}
    </>
  );
}

/**
 * Truck tablets set up from the phone app (More → Make this a truck tablet): someone on the clock signs in on one with
 * their PIN. Remove one that's lost or retired and it stops working at once.
 */
function TruckTablets() {
  const list = useApi<{ id: string; name: string; lastUsedAt: string | null; createdAt: string; setUpBy: string | null }[]>("/tablets");
  if (!list.data) return null;
  return (
    <div className="card">
      <h2>Truck Tablets ({list.data.length})</h2>
      <p className="muted" style={{ marginTop: 0 }}>Set one up in the phone app on the tablet: More → Make this a truck tablet. Whoever runs the truck clocks in on their own phone, then signs in on the tablet with their PIN (set under More → Tablet PIN).</p>
      {list.data.length ? (
        <table>
          <thead><tr><th>Tablet</th><th>Set up</th><th>Last sign-in</th><th /></tr></thead>
          <tbody>{list.data.map((t) => (
            <tr key={t.id}>
              <td><strong>{t.name}</strong></td>
              <td className="muted">{fmtDateTime(t.createdAt)}{t.setUpBy ? ` by ${t.setUpBy}` : ""}</td>
              <td className="muted">{t.lastUsedAt ? fmtDateTime(t.lastUsedAt) : "Not yet"}</td>
              <td><button className="btn sm danger" onClick={() => {
                if (!confirm(`Remove ${t.name}? It stops working at once; set it up again in the app to use it.`)) return;
                api(`/tablets/${t.id}`, { method: "DELETE" }).then(() => list.reload(), (err) => alert(err.message));
              }}>Remove</button></td>
            </tr>
          ))}</tbody>
        </table>
      ) : <Empty>No truck tablets yet.</Empty>}
    </div>
  );
}

function MyEntries() {
  const { me } = useAuth();
  const from = weekStart(-1).toISOString();
  // Your own punches (Time clock admins would otherwise get everyone's).
  const { data } = useApi<any[]>(me ? `/time/entries?employeeId=${me.user.id}&from=${from}` : null);
  return (
    <div className="card">
      <h2>My Recent Time</h2>
      {data?.length ? (
        <table>
          <thead><tr><th>In</th><th>Out</th><th>Hours</th><th>Paid breaks</th><th>Status</th></tr></thead>
          <tbody>{data.map((e) => (
            <tr key={e.id}>
              <td>{fmtDateTime(e.clockIn)}</td>
              <td>{e.clockOut ? fmtDateTime(e.clockOut) : "—"}<LunchTag e={e} /></td>
              <td>{entryHours(e).toFixed(2)}</td>
              <td><Breaks e={e} /></td>
              <td>{e.approvedAt ? <Badge value="approved" /> : <Badge value="pending" />}</td>
            </tr>
          ))}</tbody>
        </table>
      ) : <Empty>No entries in the last two weeks.</Empty>}
    </div>
  );
}

export default function Time() {
  const { can } = useAuth();
  return (
    <>
      <PageHead title="Time Clock" sub="Clock in and out, review timesheets, fix missed punches">
        {can("admin", "time") && <Link className="btn" href="/job-sites">Job sites & location rules</Link>}
      </PageHead>
      <ClockCard />
      {can("admin", "time") ? <><ManagerView /><TruckTablets /></> : <MyEntries />}
    </>
  );
}
