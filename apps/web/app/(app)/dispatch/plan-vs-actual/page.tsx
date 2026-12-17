"use client";
import Link from "next/link";
import { Fragment, useState } from "react";
import { LEARN_MIN_DRIVES, clock12, learnedText, type LearningInfo } from "@crewdesk/shared";
import { useApi } from "@/lib/hooks";
import { Empty, ErrorBox, PageHead, Stat } from "@/components/ui";

/**
 * Planned versus actual arrivals. When a tech taps Arrived, the route's plan for that stop is kept; this page sets
 * it beside what happened, by crew and day, so it's plain which part of the estimate is off: when the day starts,
 * the time at each stop, or the time between stops.
 */
type Summary = {
  stops: number; arriveOff: number | null; within15: number | null; firstOff: number | null;
  onSite: { planned: number; actual: number; stops: number }; between: { planned: number; actual: number; legs: number };
};
type Stop = {
  id: string; number: string; title: string; customer: string; address: string; status: string; stop: number | null;
  planned: number; arrived: number; off: number; plannedMinutes: number | null; actualMinutes: number | null; betweenPlanned: number | null; betweenActual: number | null;
};
type Day = Summary & { date: string; crewId: string | null; crew: string; color: string | null; rows: Stop[] };
type Report = { today: string; /** Drive times corrected from the crews' own drives: on, in use, and (for admins) what was learned. */ learning?: LearningInfo; from: string; to: string; crews: { id: string; name: string }[]; totals: Summary; days: Day[] };

const plusDays = (d: string, n: number) => new Date(Date.parse(`${d}T12:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);
const dayText = (d: string) => new Date(`${d}T12:00:00Z`).toLocaleDateString("en-US", { weekday: "short", month: "short", day: "numeric", timeZone: "UTC" });
/** "12 min late", "3 min early", "on time". */
const spanText = (minutes: number) => { const m = Math.abs(Math.round(minutes)); return m >= 90 ? `${Math.floor(m / 60)} h${m % 60 ? ` ${m % 60} min` : ""}` : `${m} min`; };
const offText = (n: number | null) => (n == null ? "—" : Math.abs(n) < 1 ? "on time" : `${spanText(n)} ${n > 0 ? "late" : "early"}`);
const offTone = (n: number | null) => (n == null ? undefined : n > 15 ? "bad" as const : n > 5 ? "warn" as const : "ok" as const);
const pct = (planned: number, actual: number) => (planned > 0 ? Math.round(((actual - planned) / planned) * 100) : null);
const overText = (planned: number, actual: number) => { const p = pct(planned, actual); return p == null ? "" : p === 0 ? "as planned" : `${Math.abs(p)}% ${p > 0 ? "over" : "under"}`; };
const hm = (min: number) => (min >= 90 ? `${(Math.round(min / 6) / 10).toString()} h` : `${Math.round(min)} min`);

/** Where the learning from the crews' own drives stands, and where it is switched. */
function LearningNote({ info }: { info: LearningInfo }) {
  const m = info.model;
  const soFar = m ? ` (${m.drives} so far)` : "";
  return (
    <div className="card">
      <h2 style={{ marginTop: 0 }}>Learning from our crews</h2>
      <p style={{ margin: 0 }}>
        {info.on && info.ready ? <>Drive times are being corrected from your crews&apos; own drives. {m ? learnedText(m) : ""} </>
          : info.on ? <>Learning from your crews is on. It starts correcting drive times once there are {LEARN_MIN_DRIVES} drives between stops to go on{soFar}. </>
            : info.ready ? <>There is enough history to correct drive times from your crews&apos; own drives, and it isn&apos;t in use yet. {m ? learnedText(m) : ""} </>
              : <>Crewdesk can correct drive times from your crews&apos; own drives once there are {LEARN_MIN_DRIVES} drives between stops to go on{soFar}. </>}
        It&apos;s switched under <strong>Day plan</strong> on the <Link href="/dispatch">Dispatch Board</Link>.
      </p>
    </div>
  );
}

/** What the numbers say, in sentences: which part of the plan to fix first. */
function findings(t: Summary): string[] {
  if (t.stops < 20) return [`Only ${t.stops} stop${t.stops === 1 ? "" : "s"} compared so far. That's too few to judge the estimates; it fills in as crews tap Arrived and Completed on routed days.`];
  const out: string[] = [];
  if (t.firstOff != null && Math.abs(t.firstOff) >= 5) out.push(t.firstOff > 0
    ? `Days start late: the first stop is reached about ${Math.round(t.firstOff)} minutes after the plan. Move the truck's usual start time (Trucks & Crews page) or add loading-up minutes (Day plan on the Dispatch Board).`
    : `Days start early: the first stop is reached about ${Math.round(-t.firstOff)} minutes before the plan. The start time or the loading-up minutes can come down.`);
  const site = pct(t.onSite.planned, t.onSite.actual);
  if (site != null && t.onSite.stops >= 10 && Math.abs(site) >= 10) out.push(site > 0
    ? `Stops take ${site}% longer than estimated (${hm(t.onSite.actual)} against ${hm(t.onSite.planned)} planned over ${t.onSite.stops} stops). The estimates learn from each property's own finished visits, so this narrows as history builds.`
    : `Stops take ${-site}% less time than estimated (${hm(t.onSite.actual)} against ${hm(t.onSite.planned)} planned over ${t.onSite.stops} stops).`);
  const legs = pct(t.between.planned, t.between.actual);
  if (legs != null && t.between.legs >= 10 && Math.abs(legs) >= 10) {
    const each = Math.round((t.between.actual - t.between.planned) / t.between.legs);
    out.push(legs > 0
      ? `The time between stops runs ${legs}% over the plan, about ${each} minute${each === 1 ? "" : "s"} a leg. This is the part that Real roads with traffic and Learn from our crews improve; it also holds fuel stops and breaks the plan doesn't know about.`
      : `The time between stops runs ${-legs}% under the plan: the drive estimates are on the slow side.`);
  }
  if (!out.length) out.push("The plan is holding: the day's start, the time at stops and the time between them are all within 10% of what happened.");
  return out;
}

export default function PlanVsActualPage() {
  const [range, setRange] = useState<{ from: string; to: string } | null>(null);
  const [crewId, setCrewId] = useState("");
  const [open, setOpen] = useState<string | null>(null);
  const q = new URLSearchParams();
  if (range) { q.set("from", range.from); q.set("to", range.to); } else q.set("days", "14");
  if (crewId) q.set("crewId", crewId);
  const { data: d, error } = useApi<Report>(`/dispatch/plan-vs-actual?${q}`);
  const t = d?.totals;
  const last = (n: number) => d && setRange({ from: plusDays(d.today, -(n - 1)), to: d.today });
  return (
    <>
      <PageHead title="Planned vs Actual Arrivals" sub="How each truck's day went against its route's plan: the start of the day, the time at each stop and the time between stops.">
        <Link className="btn" href="/dispatch">Dispatch Board</Link>
      </PageHead>
      <ErrorBox error={error} />
      <div className="wl-toolbar">
        <label className="pva-field">From<input type="date" value={range?.from ?? d?.from ?? ""} max={range?.to ?? d?.to} onChange={(e) => e.target.value && setRange({ from: e.target.value, to: range?.to ?? d?.to ?? e.target.value })} /></label>
        <label className="pva-field">To<input type="date" value={range?.to ?? d?.to ?? ""} min={range?.from ?? d?.from} onChange={(e) => e.target.value && setRange({ from: range?.from ?? d?.from ?? e.target.value, to: e.target.value })} /></label>
        <button type="button" className="btn" onClick={() => last(7)}>Last 7 days</button>
        <button type="button" className="btn" onClick={() => last(30)}>Last 30 days</button>
        <label className="pva-field">Truck
          <select value={crewId} onChange={(e) => setCrewId(e.target.value)}>
            <option value="">All trucks</option>
            {(d?.crews ?? []).map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
          </select>
        </label>
      </div>
      {t && (
        <>
          <div className="stats">
            <Stat label="Stops compared" value={t.stops} />
            <Stat label="Average arrival" value={offText(t.arriveOff)} tone={offTone(t.arriveOff)} />
            <Stat label="Arrived within 15 minutes of the plan" value={t.within15 == null ? "—" : `${Math.round(t.within15 * 100)}%`} />
            <Stat label="First stop of the day" value={offText(t.firstOff)} tone={offTone(t.firstOff)} />
            <Stat label={`Time at stops${t.onSite.stops ? `: ${hm(t.onSite.actual)} against ${hm(t.onSite.planned)} planned` : ""}`} value={t.onSite.stops ? overText(t.onSite.planned, t.onSite.actual) : "—"} />
            <Stat label={`Time between stops${t.between.legs ? `: ${hm(t.between.actual)} against ${hm(t.between.planned)} planned` : ""}`} value={t.between.legs ? overText(t.between.planned, t.between.actual) : "—"} />
          </div>
          {t.stops > 0 && (
            <div className="card">
              <h2 style={{ marginTop: 0 }}>What this says</h2>
              <ul className="pva-list">{findings(t).map((f) => <li key={f}>{f}</li>)}</ul>
            </div>
          )}
          {d?.learning && <LearningNote info={d.learning} />}
        </>
      )}
      {d && !d.days.length && (
        <Empty>
          No stops to compare in these days. A stop is compared when it was on a saved route (ordered on a dispatch board) and its tech tapped Arrived.
        </Empty>
      )}
      {d && d.days.length > 0 && (
        <div className="tablewrap">
          <table>
            <thead><tr><th>Day</th><th>Truck</th><th className="num">Stops</th><th>First stop</th><th>Average arrival</th><th className="num">Within 15 min</th><th>Time at stops</th><th>Time between stops</th><th /></tr></thead>
            <tbody>
              {d.days.map((day) => {
                const key = `${day.date}|${day.crewId ?? ""}`;
                const shown = open === key;
                return (
                  <Fragment key={key}>
                    <tr>
                      <td className="nowrap"><Link href={`/dispatch?date=${day.date}`}>{dayText(day.date)}</Link></td>
                      <td>{day.color && <span className="wl-dot" style={{ background: day.color }} />}{day.crew}</td>
                      <td className="num">{day.stops}</td>
                      <td className={day.firstOff != null && day.firstOff > 15 ? "bad-text" : undefined}>{offText(day.firstOff)}</td>
                      <td className={day.arriveOff != null && day.arriveOff > 15 ? "bad-text" : undefined}>{offText(day.arriveOff)}</td>
                      <td className="num">{day.within15 == null ? "—" : `${Math.round(day.within15 * 100)}%`}</td>
                      <td>{day.onSite.stops ? <>{hm(day.onSite.actual)} <span className="muted">of {hm(day.onSite.planned)} planned</span></> : <span className="muted">—</span>}</td>
                      <td>{day.between.legs ? <>{hm(day.between.actual)} <span className="muted">of {hm(day.between.planned)} planned</span></> : <span className="muted">—</span>}</td>
                      <td><button type="button" className="linkbtn" aria-expanded={shown} onClick={() => setOpen(shown ? null : key)}>{shown ? "Hide stops" : "Show stops"}</button></td>
                    </tr>
                    {shown && (
                      <tr className="pva-stops">
                        <td colSpan={9}>
                          <table>
                            <thead><tr><th className="num">Stop</th><th>Work order</th><th>Customer</th><th>Planned</th><th>Arrived</th><th>Difference</th><th className="num">At the stop (min)</th><th className="num">From the stop before (min)</th></tr></thead>
                            <tbody>
                              {day.rows.map((r) => (
                                <tr key={r.id}>
                                  <td className="num">{r.stop ?? "—"}</td>
                                  <td><Link href={`/visits/${r.id}`}>{r.number}</Link> {r.title}</td>
                                  <td>{r.customer}<div className="muted">{r.address}</div></td>
                                  <td className="nowrap">{clock12(r.planned)}</td>
                                  <td className="nowrap">{clock12(r.arrived)}</td>
                                  <td className={r.off > 15 ? "bad-text nowrap" : "nowrap"}>{offText(r.off)}</td>
                                  <td className="num">{r.actualMinutes != null ? <>{r.actualMinutes} <span className="muted">of {r.plannedMinutes ?? "—"}</span></> : <span className="muted">{r.status === "on_site" ? "on site" : "—"}</span>}</td>
                                  <td className="num">{r.betweenActual != null ? <>{r.betweenActual} <span className="muted">of {r.betweenPlanned}</span></> : <span className="muted">—</span>}</td>
                                </tr>
                              ))}
                            </tbody>
                          </table>
                        </td>
                      </tr>
                    )}
                  </Fragment>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
      <p className="muted pva-foot">
        Planned times come from the route as it stood when the tech tapped Arrived: the start time, loading up, the drive to each stop, the minutes estimated at each one, and lunch. &ldquo;From the stop before&rdquo; is the time from one stop&apos;s Completed to the next one&apos;s Arrived, for stops next to each other on the route; planned lunch counts in its planned figure.
      </p>
    </>
  );
}
