"use client";
import { useEffect, useState } from "react";
import { LEARN_BANDS, LEARN_DAYS, LEARN_MIN_DAYS, LEARN_MIN_DRIVES, learnedText, type DispatchRouting, type DriveModel, type LearningInfo } from "@crewdesk/shared";
import { api } from "@/lib/api";

/**
 * Learning from the crews' own drives: what Crewdesk has worked out from Completed and Arrived taps, whether it's
 * correcting drive times with it, and (for admins) the switch. It sits in both boards' settings.
 */
const METHOD: Record<DispatchRouting, string> = { estimate: "Estimates", road: "Real roads", traffic: "Real roads with traffic" };
const against = (factor: number) => { const p = Math.round((factor - 1) * 100); return p === 0 ? "as the map says" : `${Math.abs(p)}% ${p > 0 ? "longer" : "less"}`; };
const mins = (seconds: number) => `${Math.round(seconds / 6) / 10} min`;
const dayOf = (iso: string) => new Date(iso).toLocaleDateString("en-US", { month: "short", day: "numeric" });

/** The times of day that have enough drives of their own to say something about. */
const told = (m: DriveModel) => m.bands.map((b, k) => ({ ...b, label: LEARN_BANDS[k] })).filter((b) => b.drives >= 5);

export function LearnBox({ info, routing, isAdmin, dx, onChanged }: {
  info: LearningInfo | undefined; routing: DispatchRouting; isAdmin: boolean;
  /** Drawn in New Dispatch's own styles. */
  dx?: boolean;
  onChanged: (text: string) => void;
}) {
  const [busy, setBusy] = useState<"" | "switch" | "learn">("");
  const [error, setError] = useState<string | null>(null);
  const [fresh, setFresh] = useState<LearningInfo | null>(null);
  // What an action answered stands until the board itself is read again.
  useEffect(() => { setFresh(null); }, [info]);
  const now = fresh ?? info;
  if (!now) return null;
  const m = now.model ?? null;
  const muted = dx ? "dx-muted" : "muted";
  const btn = dx ? "dx-btn" : "btn sm";
  const act = async (what: "switch" | "learn") => {
    setBusy(what); setError(null);
    try {
      const r = what === "switch"
        ? await api<{ learning: LearningInfo }>("/dispatch/settings", { method: "PUT", body: { learn: !now.on } })
        : await api<{ learning: LearningInfo; routes: number }>("/dispatch/settings/learn", { method: "POST" });
      setFresh(r.learning);
      onChanged(what === "learn" ? "Worked out again from the crews' latest drives."
        : r.learning.on ? (r.learning.ready ? "Drive times are now corrected from your crews' own drives." : "Turned on. Drive times will be corrected once there is enough history.")
          : "Turned off. Drive times are back to the drives as measured.");
    } catch (e) { setError((e as Error).message); }
    setBusy("");
  };
  return (
    <div className="learn-box" style={{ display: "grid", gap: 6 }}>
      <p className={muted} style={{ margin: 0 }}>
        Each time a tech taps <strong>Completed</strong> at one stop and <strong>Arrived</strong> at the next one on the route, Crewdesk sets the real time beside the drive it had planned.
        With enough of them it corrects the drive times: what getting from one stop to the next takes beyond the drive itself, and how the drive runs against the map by weekday and time of day. Nothing leaves Crewdesk.
      </p>
      {!m ? <p className={muted} style={{ margin: 0 }}>Only an admin sees what has been learned.</p> : !m.ready ? (
        <p style={{ margin: 0 }} role="status">
          <strong>Not enough history yet:</strong> {m.drives} of {LEARN_MIN_DRIVES} drives between stops, on {m.days} of {LEARN_MIN_DAYS} days, from the last {LEARN_DAYS / 7} weeks.
          {m.leftOut > 0 && <> {m.leftOut} more {m.leftOut === 1 ? "was" : "were"} left out (lunch or a break on the way, or taps out of order).</>}
        </p>
      ) : (
        <div role="status" style={{ display: "grid", gap: 4 }}>
          <p style={{ margin: 0 }}><strong>{learnedText(m)}</strong></p>
          <p className={muted} style={{ margin: 0 }}>
            On those drives the plan was off by {mins(m.errorBefore)} a drive on average; with the correction, {mins(m.errorAfter)}.
            {m.leftOut > 0 && <> {m.leftOut} {m.leftOut === 1 ? "drive was" : "drives were"} left out (lunch or a break on the way, or taps out of order).</>}
          </p>
          {told(m).length > 1 && (
            <p className={muted} style={{ margin: 0 }}>By time of day, the drive itself: {told(m).map((b) => `${b.label.toLowerCase()} ${against(b.factor)} (${b.drives})`).join("; ")}.</p>
          )}
        </div>
      )}
      <p className={muted} style={{ margin: 0 }}>
        {now.on ? (now.ready ? <><strong>In use.</strong> New routes and the ones already saved for today and later are corrected, and it&apos;s worked out again each night.</> : <><strong>On.</strong> It starts correcting by itself once there is enough history.</>)
          : <><strong>Not in use.</strong> Drive times are the drives as measured.</>}
        {m && <> This is for drives measured by {METHOD[routing]}; each way of measuring is learned on its own.{now.fittedAt ? ` Last worked out ${dayOf(now.fittedAt)}.` : ""}</>}
      </p>
      {error && <p className={dx ? "dx-note warn" : "bad-text"} role="alert" style={{ margin: 0 }}>{error}</p>}
      {isAdmin && (
        <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
          <button type="button" className={`${btn}${now.on ? "" : dx ? " dark" : " primary"}`} disabled={!!busy} onClick={() => act("switch")}>{busy === "switch" ? "Saving…" : now.on ? "Stop correcting drive times" : "Correct drive times from our crews"}</button>
          <button type="button" className={btn} disabled={!!busy} onClick={() => act("learn")}>{busy === "learn" ? "Working it out…" : "Learn again now"}</button>
        </div>
      )}
    </div>
  );
}
