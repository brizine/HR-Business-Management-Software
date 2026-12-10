"use client";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { SERIES_SKIP_DATES_MAX, describeSeriesSkips, visitNumber, type VisitRule } from "@crewdesk/shared";
import { api, fmtDate } from "@/lib/api";
import { useAction } from "@/lib/hooks";
import { RepeatRuleFields, draftToRule, ruleDraft, type RuleDraft } from "./repeat-rule";
import { ErrorBox } from "./ui";
import { BoxTools } from "@/components/box-tools";

/**
 * A recurring work order series on a work order's page: how it repeats, how it ends, what's left, and the
 * changes: how often or the end (with what that does before it's saved), pause and resume.
 */

export type SeriesInfo = {
  id: string; label: string; rule: VisitRule; offMonths: number[]; startDate: string; end: string;
  customer: { id: string; name: string } | null; title: string;
  levelAgreementId?: string | null;
  paused: { at: string; from: string | null } | null; stopped: boolean;
  left: number; next: { id: string; number: number; date: string } | null; lastDate: string | null;
  endingSoon: boolean; ended: boolean;
  /** The days it doesn't work. */
  skipDates?: string[]; skipHolidays?: boolean; skipMove?: boolean;
};
type Check = { mode: "end" | "replace" | "same"; removed: number; made: number; first: string | null; last: string | null; label: string; end: string };

const day = (d: string | null | undefined) => (d ? new Date(`${d}T12:00:00`).toLocaleDateString([], { weekday: "short", month: "short", day: "numeric", year: "numeric" }) : "—");
const n = (k: number, one: string, many = `${one}s`) => `${k} ${k === 1 ? one : many}`;
/** "Every 2 weeks on Wed" inside a sentence: "every 2 weeks on Wed" (day names keep their capitals). */
const inSentence = (label: string) => label.charAt(0).toLowerCase() + label.slice(1);

/** Where the series stands, in a badge. */
export function SeriesBadge({ s }: { s: Pick<SeriesInfo, "paused" | "endingSoon" | "ended" | "stopped"> }) {
  if (s.paused) return <span className="badge warn">Paused</span>;
  if (s.stopped || s.ended) return <span className="badge">Ended</span>;
  if (s.endingSoon) return <span className="badge warn" title="Its last work order is within 30 days, and it makes no more">Ending soon</span>;
  return <span className="badge ok">Running</span>;
}

function Dialog({ title, children, onClose }: { title: string; children: React.ReactNode; onClose: () => void }) {
  useEffect(() => {
    const key = (e: KeyboardEvent) => { if (e.key === "Escape") onClose(); };
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  }, [onClose]);
  return (
    <div className="cal-modal-backdrop" onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div className="cal-modal card stack" role="dialog" aria-modal="true" aria-label={title} style={{ width: "min(720px, 100%)" }}>
        <h2 style={{ margin: 0 }}>{title}</h2>
        {children}
      </div>
    </div>
  );
}

export function SeriesBox({ series: s, visitId, visitDate, today, canManage, onChanged }: {
  series: SeriesInfo; visitId: string; visitDate: string | null; today: string; canManage: boolean; onChanged: () => void;
}) {
  const router = useRouter();
  const [open, setOpen] = useState<null | "change" | "pause" | "resume" | "skips">(null);
  const [note, setNote] = useState<string | null>(null);
  /** After a change the work order being looked at may be gone (replaced, or paused away): go to the series' next one. */
  const afterChange = async (msg: string) => {
    setOpen(null);
    setNote(msg);
    const still = await api(`/visits/${visitId}`).then(() => true, () => false);
    if (still) return onChanged();
    const info = await api<SeriesInfo>(`/visits/series/${s.id}`).catch(() => null);
    router.push(info?.next ? `/visits/${info.next.id}` : s.customer ? `/customers/${s.customer.id}` : "/visits");
  };
  return (
    <div className="card stack series-box">
      <div className="row box-head">
        <h2 style={{ margin: 0 }}>Recurring Series</h2>
        <SeriesBadge s={s} />
        <BoxTools name="Recurring Series" />
      </div>
      {note && <p className="notice" role="status" style={{ margin: 0 }}>{note}</p>}
      <dl className="facts">
        <dt>Repeats</dt><dd>{s.label}</dd>
        <dt>Ends</dt><dd>{s.end === "no end date" ? "No end date (made a year ahead, topped up as time passes)" : s.end[0].toUpperCase() + s.end.slice(1)}</dd>
        {s.paused && <><dt>Paused</dt><dd>From {day(s.paused.from)}. No work orders are made until it&apos;s resumed.</dd></>}
        {describeSeriesSkips(s) && <><dt>Days off</dt><dd data-series-skips>{describeSeriesSkips(s)}.{s.skipDates?.length ? ` ${s.skipDates.slice(0, 6).map((d) => fmtDate(d)).join(", ")}${s.skipDates.length > 6 ? "…" : ""}` : ""}</dd></>}
        <dt>Coming up</dt>
        <dd>
          {s.left ? <>{n(s.left, "work order")}{s.next && <> · next <Link href={`/visits/${s.next.id}`}>{visitNumber(s.next.number)}</Link> on {day(s.next.date)}</>}{s.lastDate && s.left > 1 ? ` · last on ${day(s.lastDate)}` : ""}</> : "None"}
        </dd>
      </dl>
      {s.levelAgreementId && <p style={{ margin: 0 }}><span className="badge lb">LB</span> Billed by a <Link href={`/level-billing/${s.levelAgreementId}`}>level billing agreement</Link>: its new work orders go on it too.</p>}
      {s.endingSoon && <p className="warn-text" style={{ margin: 0 }}>This series ends on {day(s.lastDate)} and makes no more. Extend it below (a later end, or no end date) to keep the work coming.</p>}
      {canManage && !s.stopped && (
        <div className="row">
          <button type="button" className="btn" onClick={() => setOpen("change")} title="Change how often it repeats, or how it ends (a later end, no end date, or earlier)">Change how often or the end…</button>
          {s.paused
            ? <button type="button" className="btn primary" onClick={() => setOpen("resume")}>Resume…</button>
            : <button type="button" className="btn" onClick={() => setOpen("pause")} title="Take its work orders off from a date, until you resume it">Pause…</button>}
          <button type="button" className="btn" onClick={() => setOpen("skips")} title="Dates it shouldn't be done on, and whether it skips holidays">Days to skip…</button>
          {!s.levelAgreementId && <Link className="btn" href={`/level-billing/new?seriesId=${s.id}`} title="Bill this recurring work order the same amount every month instead of visit by visit">Bill with Level Billing</Link>}
        </div>
      )}
      {s.stopped && <p className="muted" style={{ margin: 0 }}>Its later work orders were deleted, so it makes no more.</p>}
      {open === "change" && <ChangeSeries s={s} visitId={visitId} visitDate={visitDate} today={today} onClose={() => setOpen(null)} onDone={afterChange} />}
      {open === "skips" && <SkipDays s={s} today={today} onClose={() => setOpen(null)} onDone={afterChange} />}
      {open === "pause" && <PauseOrResume kind="pause" s={s} today={today} onClose={() => setOpen(null)} onDone={afterChange} />}
      {open === "resume" && <PauseOrResume kind="resume" s={s} today={today} onClose={() => setOpen(null)} onDone={afterChange} />}
    </div>
  );
}

function ChangeSeries({ s, visitId, visitDate, today, onClose, onDone }: { s: SeriesInfo; visitId: string; visitDate: string | null; today: string; onClose: () => void; onDone: (msg: string) => void }) {
  const [draft, setDraft] = useState<RuleDraft>(() => ruleDraft(s.startDate, s.rule, s.offMonths));
  const [from, setFrom] = useState(visitDate && visitDate > today ? visitDate : s.next?.date ?? today);
  const [check, setCheck] = useState<Check | null>(null);
  const [checkError, setCheckError] = useState<string | null>(null);
  const [checking, setChecking] = useState(false);
  const act = useAction();
  const body = () => ({ ...draftToRule(draft), from, templateVisitId: visitId });
  // What the change would do, worked out by the server as the settings change.
  const seq = useRef(0);
  useEffect(() => {
    const mine = ++seq.current;
    setChecking(true);
    const t = setTimeout(() => {
      api<Check>(`/visits/series/${s.id}/check`, { body: body() })
        .then((r) => { if (mine === seq.current) { setCheck(r); setCheckError(null); } }, (e) => { if (mine === seq.current) { setCheck(null); setCheckError((e as Error).message); } })
        .finally(() => { if (mine === seq.current) setChecking(false); });
    }, 350);
    return () => clearTimeout(t);
  }, [JSON.stringify(draft), from]); // eslint-disable-line react-hooks/exhaustive-deps
  const say = (c: Check) => c.mode === "same" ? "Nothing changes."
    : c.mode === "end"
      ? `Only the end changes: ${[c.made ? `${n(c.made, "more work order")} made` : "", c.removed ? `${n(c.removed, "work order")} past the new end taken off` : ""].filter(Boolean).join(", ")}. The rest stay as they are.`
      : `From ${day(from)}, ${n(c.removed, "open work order")} ${c.removed === 1 ? "is" : "are"} replaced by ${n(c.made, "new one")} (${inSentence(c.label)}). Work orders before then, and ones already started, done, skipped or invoiced, stay.`;
  return (
    <Dialog title="Change the Series" onClose={onClose}>
      <RepeatRuleFields value={draft} onChange={setDraft} start={from} showPreview={false}
        endHint="An earlier end takes off the open work orders after it. A later end, or no end date, makes more after the last one." />
      <label style={{ maxWidth: 320 }}>When a change to how often starts
        <input type="date" min={today} value={from} onChange={(e) => setFrom(e.target.value)} />
        <span className="muted field-hint">Only used when how often changes. The new ones copy this work order.</span>
      </label>
      {checkError ? <p className="todo-preview bad" role="status">{checkError}</p>
        : check && <p className="todo-preview" role="status">{say(check)}{check.first && check.mode !== "same" ? ` From today, the series runs ${check.first === check.last ? `on ${day(check.first)}` : `${day(check.first)} to ${check.end === "no end date" ? "no end date" : day(check.last)}`}.` : ""}</p>}
      <ErrorBox error={act.error} />
      <div className="row">
        <button type="button" className="btn primary" disabled={act.busy || checking || !!checkError || !check || check.mode === "same"}
          onClick={() => act.run(async () => { const r = await api<Check>(`/visits/series/${s.id}`, { method: "PUT", body: body() }); onDone(`Series changed: ${say(r)}`); })}>
          {act.busy ? "Saving…" : "Save the change"}
        </button>
        <button type="button" className="btn" onClick={onClose}>Cancel</button>
      </div>
    </Dialog>
  );
}

function PauseOrResume({ kind, s, today, onClose, onDone }: { kind: "pause" | "resume"; s: SeriesInfo; today: string; onClose: () => void; onDone: (msg: string) => void }) {
  const [from, setFrom] = useState(kind === "pause" ? s.next?.date ?? today : s.paused?.from && s.paused.from > today ? s.paused.from : today);
  const act = useAction();
  return (
    <Dialog title={kind === "pause" ? "Pause the Series" : "Resume the Series"} onClose={onClose}>
      <p style={{ margin: 0 }}>
        {kind === "pause"
          ? "Its open work orders from this date on are taken off, and no more are made until you resume it. Ones already started, done or invoiced stay."
          : `Work orders are made again from this date, ${inSentence(s.label)}${s.end === "no end date" ? ", with no end date" : `, ${s.end}`}.`}
      </p>
      <label style={{ maxWidth: 260 }}>{kind === "pause" ? "Pause from" : "Start again on"}<input type="date" min={today} value={from} onChange={(e) => setFrom(e.target.value)} /></label>
      <ErrorBox error={act.error} />
      <div className="row">
        <button type="button" className="btn primary" disabled={act.busy || !from} onClick={() => act.run(async () => {
          if (kind === "pause") { const r = await api<{ removed: number }>(`/visits/series/${s.id}/pause`, { body: { from } }); onDone(`Paused from ${day(from)}: ${n(r.removed, "work order")} taken off.`); }
          else { const r = await api<{ made: number; first: string | null }>(`/visits/series/${s.id}/resume`, { body: { from } }); onDone(`Resumed: ${n(r.made, "work order")} made${r.first ? `, the first on ${day(r.first)}` : ""}.`); }
        })}>{act.busy ? "Working…" : kind === "pause" ? "Pause" : "Resume"}</button>
        <button type="button" className="btn" onClick={onClose}>Cancel</button>
      </div>
    </Dialog>
  );
}

type SkipResult = { moved: { from: string; to: string }[]; removed: string[] };
/**
 * The days a series doesn't work: dates picked here, and the company's holidays. A work order that lands on one
 * moves to the next working day, or is left out. What it does to the work orders already made shows before it's saved.
 */
function SkipDays({ s, today, onClose, onDone }: { s: SeriesInfo; today: string; onClose: () => void; onDone: (msg: string) => void }) {
  const [dates, setDates] = useState<string[]>(s.skipDates ?? []);
  const [holidays, setHolidays] = useState(!!s.skipHolidays);
  const [move, setMove] = useState(s.skipMove !== false);
  const [add, setAdd] = useState("");
  const [check, setCheck] = useState<SkipResult | null>(null);
  const act = useAction();
  const body = { skipDates: dates, skipHolidays: holidays, skipMove: move };
  const seq = useRef(0);
  useEffect(() => {
    const mine = ++seq.current;
    const t = setTimeout(() => { api<SkipResult>(`/visits/series/${s.id}/skips/check`, { body }).then((r) => { if (mine === seq.current) setCheck(r); }, () => { if (mine === seq.current) setCheck(null); }); }, 300);
    return () => clearTimeout(t);
  }, [JSON.stringify(body)]); // eslint-disable-line react-hooks/exhaustive-deps
  const put = () => { if (add && !dates.includes(add) && dates.length < SERIES_SKIP_DATES_MAX) setDates([...dates, add].sort()); setAdd(""); };
  const said = (r: SkipResult) => !r.moved.length && !r.removed.length ? "None of the work orders already made lands on one of these days."
    : [r.moved.length ? `${n(r.moved.length, "work order")} already made ${r.moved.length === 1 ? "moves" : "move"}: ${r.moved.slice(0, 4).map((m) => `${fmtDate(m.from)} to ${fmtDate(m.to)}`).join("; ")}${r.moved.length > 4 ? "…" : ""}` : "",
      r.removed.length ? `${n(r.removed.length, "work order")} ${r.removed.length === 1 ? "is" : "are"} taken off (${r.removed.slice(0, 4).map((d) => fmtDate(d)).join(", ")}${r.removed.length > 4 ? "…" : ""})` : ""].filter(Boolean).join(". ") + ".";
  return (
    <Dialog title="Days to Skip" onClose={onClose}>
      <p style={{ margin: 0 }}>Days this work shouldn&apos;t be done on. They apply to the work orders already made that haven&apos;t started, and to every one made later.</p>
      <label className="check"><input type="checkbox" checked={holidays} onChange={(e) => setHolidays(e.target.checked)} /> Skip holidays</label>
      <span className="muted field-hint" style={{ marginTop: -6 }}>Your holiday list (Team → Time off → Holidays), on the day each is observed.</span>
      <div className="row" style={{ alignItems: "flex-end" }}>
        <label>A date to skip<input type="date" min={today} value={add} onChange={(e) => setAdd(e.target.value)} /></label>
        <button type="button" className="btn" disabled={!add || dates.includes(add)} onClick={put}>Add</button>
      </div>
      {dates.length > 0 && (
        <div className="row" style={{ flexWrap: "wrap", gap: 6 }} data-skip-dates>
          {dates.map((d) => <span key={d} className="tag tag-gray">{fmtDate(d)} <button type="button" className="linkbtn" aria-label={`Stop skipping ${fmtDate(d)}`} onClick={() => setDates(dates.filter((x) => x !== d))}>✕</button></span>)}
        </div>
      )}
      <fieldset className="stack" style={{ gap: 4, border: 0, padding: 0, margin: 0 }}>
        <legend style={{ fontSize: 13, fontWeight: 600, padding: 0 }}>A work order that lands on one</legend>
        <label className="check"><input type="radio" name="skip-move" checked={move} onChange={() => setMove(true)} /> Moves to the next working day</label>
        <label className="check"><input type="radio" name="skip-move" checked={!move} onChange={() => setMove(false)} /> Is left out (that visit isn&apos;t done)</label>
      </fieldset>
      {check && <p className="todo-preview" role="status" data-skip-preview>{said(check)}</p>}
      <ErrorBox error={act.error} />
      <div className="row">
        <button type="button" className="btn primary" disabled={act.busy} onClick={() => act.run(async () => {
          const r = await api<SkipResult>(`/visits/series/${s.id}/skips`, { method: "PUT", body });
          onDone(!dates.length && !holidays ? "It no longer skips any days." : `Saved. ${said(r)}`);
        })}>{act.busy ? "Saving…" : "Save"}</button>
        <button type="button" className="btn" onClick={onClose}>Cancel</button>
      </div>
    </Dialog>
  );
}

/** A customer's series, for the Recurring tab of their Work orders box. */
export function CustomerSeriesList({ series }: { series: SeriesInfo[] }) {
  return (
    <table>
      <tbody>
        {series.map((s) => (
          <tr key={s.id}>
            <td className="nowrap">{s.next ? fmtDate(s.next.date) : "—"}</td>
            <td>{s.next ? <Link href={`/visits/${s.next.id}`}>{s.title}</Link> : s.title}<div className="muted" style={{ fontSize: 13 }}>{s.label}</div></td>
            <td className="muted">{s.paused ? `Paused from ${fmtDate(s.paused.from)}` : `${n(s.left, "to go", "to go")} · ${s.end === "no end date" ? "no end date" : `ends ${s.lastDate ? fmtDate(s.lastDate) : s.end}`}`}</td>
            <td><SeriesBadge s={s} /></td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}
