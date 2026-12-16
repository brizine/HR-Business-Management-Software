"use client";
import Link from "next/link";
import { useState } from "react";
import { VISIT_STATUS_LABELS, visitNumber, type VisitStatus } from "@crewdesk/shared";
import { api, fmtDate, fmtDateTime, today } from "@/lib/api";
import { useAction } from "@/lib/hooks";
import { ErrorBox } from "./ui";
import { BoxTools } from "@/components/box-tools";
import { DateTimeField } from "@/components/time-field";

/** What a work order's page knows for these: its times and who corrected them, and its callbacks. */
export type VisitExtras = {
  id: string; number: number; status: string; kind?: string; startedAt: string | null; completedAt: string | null;
  timesEditedAt?: string | null; timesEditedBy?: string | null; timesNote?: string | null; recordedStartedAt?: string | null; recordedCompletedAt?: string | null;
  callbackReason?: string | null;
  callbackOf?: { id: string; number: number; title: string; completedAt: string | null } | null;
  callbacks?: { id: string; number: number; status: string; date: string | null; reason: string | null }[];
};

/** A moment as a datetime-local box wants it, in this computer's own time. */
const toLocal = (iso: string | null) => {
  if (!iso) return "";
  const d = new Date(iso);
  return new Date(d.getTime() - d.getTimezoneOffset() * 60_000).toISOString().slice(0, 16);
};

/** "Callback" beside a work order's name. */
export function CallbackBadge({ kind }: { kind?: string | null }) {
  return kind === "callback" ? <span className="badge warn" data-callback-badge title="A callback: a return visit, at no charge, to put right a service already done">Callback</span> : null;
}

/**
 * The office corrects when a work order was started and finished: a tech forgot to tap Arrived, or tapped Completed
 * hours later. What the phone first recorded stays on the page beside it.
 */
export function CorrectTimes({ v, onDone, startOpen, onCancel }: { v: VisitExtras; onDone: (next: unknown, message: string) => void; /** Close Out Day opens the form straight away, and takes it away on Cancel. */ startOpen?: boolean; onCancel?: () => void }) {
  const [open, setOpen] = useState(!!startOpen);
  const [start, setStart] = useState(toLocal(v.startedAt ?? v.completedAt));
  const [end, setEnd] = useState(toLocal(v.completedAt));
  const [note, setNote] = useState("");
  const act = useAction();
  const done = v.status === "completed";
  const minutes = start && end ? Math.round((new Date(end).getTime() - new Date(start).getTime()) / 60_000) : null;
  return (
    <>
      {v.timesEditedAt && (
        <p className="muted" style={{ margin: 0, fontSize: 13 }} data-times-corrected>
          Times corrected{v.timesEditedBy ? ` by ${v.timesEditedBy}` : ""} on {fmtDateTime(v.timesEditedAt)}{v.timesNote ? `: ${v.timesNote}` : ""}.
          {" "}The phone recorded {v.recordedStartedAt ? `arrived ${fmtDateTime(v.recordedStartedAt)}` : "no arrival"}{v.recordedCompletedAt ? `, completed ${fmtDateTime(v.recordedCompletedAt)}` : ""}.
        </p>
      )}
      {!open ? <div className="row"><button type="button" className="btn sm" onClick={() => { setStart(toLocal(v.startedAt ?? v.completedAt)); setEnd(toLocal(v.completedAt)); setOpen(true); }}>Correct times…</button></div> : (
        <form className="stack" style={{ gap: 8, border: "1px solid var(--line)", borderRadius: 8, padding: 12 }} data-correct-times onSubmit={(e) => {
          e.preventDefault();
          act.run(async () => {
            const r = await api<{ changed: boolean }>(`/visits/${v.id}/times`, { method: "PUT", body: { startedAt: new Date(start).toISOString(), ...(done ? { completedAt: new Date(end).toISOString() } : {}), note: note || null } });
            setOpen(false);
            onDone(r, r.changed ? "Times corrected. What the phone recorded is kept beside them." : "Those are the times it already had.");
          });
        }}>
          <strong>Correct the Times</strong>
          <div className="row" style={{ alignItems: "flex-end" }}>
            <label>Arrived<DateTimeField required value={start} onChange={(v) => setStart(v)} /></label>
            {done && <label>Completed<DateTimeField required value={end} min={start} onChange={(v) => setEnd(v)} /></label>}
            {done && minutes != null && <span className={minutes <= 0 ? "bad-text" : "muted"} style={{ paddingBottom: 8 }}>{minutes > 0 ? `${minutes >= 60 ? `${Math.floor(minutes / 60)} h ` : ""}${minutes % 60} min on site` : "The finish has to be after the start"}</span>}
          </div>
          <label>Why (optional)<input value={note} maxLength={300} onChange={(e) => setNote(e.target.value)} placeholder="Forgot to tap Arrived" /></label>
          <span className="muted" style={{ fontSize: 13 }}>The time this stop counts for in budgeted hours and in the reports is worked out again. A chemical record keeps its own start and stop times: change those on the record.</span>
          <ErrorBox error={act.error} />
          <div className="row"><button className="btn primary" disabled={act.busy || (done && (minutes ?? 0) <= 0)}>{act.busy ? "Saving…" : "Save times"}</button><button type="button" className="btn" onClick={() => { setOpen(false); onCancel?.(); }}>Cancel</button></div>
        </form>
      )}
    </>
  );
}

/**
 * Callbacks on a work order's page. On a callback: the work order it's for and why. On a completed work order: the
 * callbacks made for it, and (for the office) Make a callback.
 */
export function CallbackBox({ v, canManage, onMade }: { v: VisitExtras; canManage: boolean; onMade: (made: { id: string; number: number }) => void }) {
  const [open, setOpen] = useState(false);
  const [reason, setReason] = useState("");
  const [date, setDate] = useState("");
  const act = useAction();
  const isCallback = v.kind === "callback";
  const list = v.callbacks ?? [];
  const canMake = canManage && !isCallback && v.status === "completed";
  if (!isCallback && !list.length && !canMake) return null;
  return (
    <div className="card stack" data-callbacks>
      <div className="row box-head">
        <h2 style={{ margin: 0 }}>{isCallback ? "Callback" : "Callbacks"}</h2>
        {canMake && !open && <button type="button" className="btn" onClick={() => setOpen(true)}>Make a callback…</button>}
        <BoxTools name="Callbacks" />
      </div>
      {isCallback && (
        <p style={{ margin: 0 }}>
          A return visit at no charge{v.callbackOf ? <>, for <Link href={`/visits/${v.callbackOf.id}`}>{visitNumber(v.callbackOf.number)} {v.callbackOf.title}</Link>{v.callbackOf.completedAt ? ` (done ${fmtDate(v.callbackOf.completedAt.slice(0, 10))})` : ""}</> : null}.
          {v.callbackReason && <span style={{ display: "block", whiteSpace: "pre-wrap" }}>Why: {v.callbackReason}</span>}
        </p>
      )}
      {!isCallback && (list.length ? (
        <ul className="plain" style={{ margin: 0, padding: 0, listStyle: "none" }}>
          {list.map((c) => (
            <li key={c.id}>
              <Link href={`/visits/${c.id}`}>{visitNumber(c.number)}</Link> · {VISIT_STATUS_LABELS[c.status as VisitStatus] ?? c.status}{c.date ? ` · ${fmtDate(c.date)}` : c.status === "open" ? " · on the waiting list" : ""}{c.reason ? <span className="muted"> · {c.reason}</span> : null}
            </li>
          ))}
        </ul>
      ) : <p className="muted" style={{ margin: 0 }}>None. If the customer calls about this service, a callback sends someone back at no charge and keeps a record of it.</p>)}
      {open && (
        <form className="stack" style={{ gap: 8 }} data-make-callback onSubmit={(e) => {
          e.preventDefault();
          act.run(async () => {
            const made = await api<{ id: string; number: number }>(`/visits/${v.id}/callback`, { body: { reason: reason || null, date: date || null } });
            setOpen(false); setReason(""); setDate("");
            onMade(made);
          });
        }}>
          <label>Why they&apos;re going back<input value={reason} maxLength={500} onChange={(e) => setReason(e.target.value)} placeholder="Weeds along the back fence came back" autoFocus /></label>
          <label style={{ maxWidth: 260 }}>On a day (optional)<input type="date" min={today()} value={date} onChange={(e) => setDate(e.target.value)} /><span className="muted field-hint">Left blank, it goes on the waiting list as high priority.</span></label>
          <span className="muted" style={{ fontSize: 13 }}>It copies this work order&apos;s services at no charge, with no trip charge, and names this work order. The crew that did this one is on it.</span>
          <ErrorBox error={act.error} />
          <div className="row"><button className="btn primary" disabled={act.busy}>{act.busy ? "Making…" : "Make the callback"}</button><button type="button" className="btn" onClick={() => setOpen(false)}>Cancel</button></div>
        </form>
      )}
    </div>
  );
}
