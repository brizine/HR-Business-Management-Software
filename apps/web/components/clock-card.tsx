"use client";
import { useEffect, useState } from "react";
import { clockDuration, hoursLabel, needsLocation, usesGeofence, type ClockState, type LocationPolicy } from "@crewdesk/shared";
import { api, fmtDateTime } from "@/lib/api";
import { useAction, useApi } from "@/lib/hooks";
import { ErrorBox } from "@/components/ui";

/**
 * The signed-in person's clock: whether they're on it, and clocking in or out (asking the browser
 * for location when the company's rules need it). Used by the Time Clock card and the top bar.
 */
export function useClockPunch() {
  const status = useApi("/time/status");
  const { busy, error, run, setError } = useAction();
  const [, tick] = useState(0);
  useEffect(() => {
    const t = setInterval(() => tick((n) => n + 1), 30_000);
    // Another page (or the top bar) clocked in or out: refresh.
    const reload = () => status.reload();
    window.addEventListener("crewdesk:clock", reload);
    return () => { clearInterval(t); window.removeEventListener("crewdesk:clock", reload); };
  }, [status.reload]); // eslint-disable-line react-hooks/exhaustive-deps
  const open = status.data?.openEntry;
  const state: ClockState = status.data?.state ?? { kind: open ? "in" : "out", since: open?.clockIn ?? null, dayStart: open?.clockIn ?? null, hoursToday: 0 };
  const usual: { lunchMinutes: number; breakMinutes: number } = status.data?.usual ?? { lunchMinutes: 0, breakMinutes: 0 };
  const rule: LocationPolicy = (open ? status.data?.locationPolicy?.clockOut : status.data?.locationPolicy?.clockIn) ?? "optional";
  const [result, setResult] = useState<string | null>(null);

  /** Paid breaks: no location needed, the hours don't change. */
  const takeBreak = (kind: "start" | "end") =>
    run(async () => {
      setResult(null);
      await api(`/time/break/${kind}`, { method: "POST" });
      setResult(kind === "start" ? "On a paid break." : "Break over. Back on the clock.");
      status.reload();
      window.dispatchEvent(new Event("crewdesk:clock"));
    });

  /** Clock in (or back from lunch), clock out, or out to lunch. */
  const punch = (kind: "clock-in" | "clock-out" | "lunch") =>
    run(async () => {
      setResult(null);
      // Ending the day while out at lunch: nothing to record but that, so no location is asked for.
      if (kind === "clock-out" && state.kind === "lunch") {
        await api("/time/clock-out", { body: {} });
        setResult("Clocked out. Your day ended when you went to lunch.");
        status.reload();
        window.dispatchEvent(new Event("crewdesk:clock"));
        return;
      }
      const strict = needsLocation(rule);
      const pos = await new Promise<GeolocationPosition | null>((res) =>
        navigator.geolocation
          ? navigator.geolocation.getCurrentPosition(res, () => res(null), { timeout: strict ? 15000 : 5000, enableHighAccuracy: usesGeofence(rule) })
          : res(null),
      );
      if (strict && !pos) {
        throw new Error("Your company requires your location to clock in or out. Allow location for this site in your browser (the icon left of the address bar), then try again.");
      }
      const where = pos ? { lat: pos.coords.latitude, lng: pos.coords.longitude, accuracy: pos.coords.accuracy } : {};
      const row = await api(kind === "clock-in" ? "/time/clock-in" : "/time/clock-out", { body: kind === "lunch" ? { ...where, lunch: true } : where });
      const at = row.siteName ? ` at ${row.siteName}` : "";
      const said = kind === "lunch" ? "Out to lunch" : kind === "clock-out" ? "Clocked out" : state.kind === "lunch" ? "Back from lunch" : "Clocked in";
      setResult(`${said}${at}.${row.clockInFlag || row.clockOutFlag ? " This punch was away from a job site, so it's flagged for your manager." : ""}`);
      status.reload();
      window.dispatchEvent(new Event("crewdesk:clock"));
    });
  return { status, open, state, usual, rule, busy, error, setError, result, setResult, punch, takeBreak };
}

/** "Clocked in", "On lunch", "On break" or "Clocked out", how long it has run, and whether it's past the usual length. */
export function clockWords(state: ClockState, usual: { lunchMinutes: number; breakMinutes: number }, now = new Date()) {
  const ran = state.since ? Math.floor((now.getTime() - new Date(state.since).getTime()) / 60_000) : 0;
  const limit = state.kind === "lunch" ? usual.lunchMinutes : state.kind === "break" ? usual.breakMinutes : 0;
  return {
    label: state.kind === "in" ? "Clocked in" : state.kind === "lunch" ? "On lunch" : state.kind === "break" ? "On break" : "Clocked out",
    time: state.kind === "in" ? hoursLabel(state.hoursToday) : state.since ? clockDuration(state.since, now) : "",
    over: limit > 0 && ran > limit,
    usual: limit,
  };
}

/** The buttons for where someone is on the clock: clock in; lunch, break or clock out; end the break; back from lunch. */
export function ClockActions({ clock, small, after }: { clock: ReturnType<typeof useClockPunch>; small?: boolean; after?: () => void }) {
  const { state, busy, status, punch, takeBreak } = clock;
  const cls = small ? "btn sm" : "btn";
  const go = (f: () => Promise<unknown>) => async () => { await f(); after?.(); };
  const disabled = busy || status.loading;
  if (state.kind === "out") return <button className={`${cls} primary`} disabled={disabled} onClick={go(() => punch("clock-in"))}>Clock in</button>;
  if (state.kind === "lunch") return (
    <div className="row" style={{ gap: 6 }}>
      <button className={`${cls} primary`} disabled={disabled} onClick={go(() => punch("clock-in"))}>Back from lunch</button>
      <button className={cls} disabled={disabled} onClick={go(() => { if (!confirm("End your day? You'll be clocked out from when you went to lunch.")) return Promise.resolve(); return punch("clock-out"); })}>Done for the day</button>
    </div>
  );
  if (state.kind === "break") return (
    <div className="row" style={{ gap: 6 }}>
      <button className={`${cls} primary`} disabled={disabled} onClick={go(() => takeBreak("end"))}>End break</button>
      <button className={cls} disabled={disabled} onClick={go(() => { if (!confirm("Clock out now? Your break ends too.")) return Promise.resolve(); return punch("clock-out"); })}>Clock out</button>
    </div>
  );
  return (
    <div className="row" style={{ gap: 6 }}>
      <button className={cls} disabled={disabled} onClick={go(() => punch("lunch"))}>Lunch</button>
      <button className={cls} disabled={disabled} onClick={go(() => takeBreak("start"))}>Break</button>
      <button className={`${cls} primary`} disabled={disabled} onClick={go(() => { if (!confirm("Clock out now?")) return Promise.resolve(); return punch("clock-out"); })}>Clock out</button>
    </div>
  );
}

/** Clock in or out as the signed-in person (Time clock page and their own employee page). */
export function ClockCard({ title = "My Time Clock" }: { title?: string }) {
  const clock = useClockPunch();
  const { open, state, usual, rule, error, result } = clock;
  const words = clockWords(state, usual);

  return (
    <div className="card">
      <h2>{title}</h2>
      {state.kind === "out" ? <p className="muted">You are clocked out.</p> : (
        <p>
          <strong>{words.label}</strong>{state.kind !== "in" && <> for <span style={{ color: words.over ? "var(--warn)" : undefined }}>{words.time}</span>{words.usual ? ` (usual ${words.usual} min${state.kind === "lunch" ? ", unpaid" : ", paid"})` : ""}</>}.
          {" "}Today: <strong>{hoursLabel(state.hoursToday)}</strong> worked since {state.dayStart ? fmtDateTime(state.dayStart) : ""}.
        </p>
      )}
      {rule !== "optional" && (
        <p className="muted" style={{ marginTop: 0 }}>
          📍 {usesGeofence(rule) ? `Clock ${open ? "out" : "in"} at a job site${rule === "geofence_flag" ? " (punches elsewhere are flagged)" : ""}.` : `Location is required to clock ${open ? "out" : "in"}.`}
        </p>
      )}
      {result && <p role="status">{result}</p>}
      <ErrorBox error={error} />
      <ClockActions clock={clock} />
    </div>
  );
}
