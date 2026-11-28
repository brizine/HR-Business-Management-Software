"use client";
import { MONTH_NAMES, MONTH_SHORT, NTH_OPTIONS, TODO_FREQS, TODO_FREQ_LABELS, WEEKDAY_NAMES, WEEKDAY_ORDER, previewVisitSeries, type TodoFreq, type VisitRule } from "@crewdesk/shared";

/**
 * How a recurring work order series repeats: daily, weekly on chosen days, monthly on a day or the Nth weekday,
 * or yearly; how it ends (a date, after N, or never); the off-season months. Used on the work order form and
 * when changing a series. The draft keeps what's typed; `draftToRule` turns it into what the API takes.
 */

export type RuleDraft = {
  freq: TodoFreq; every: string; weekdaysOnly: boolean; weekdays: number[]; by: "day" | "nth"; day: number; nth: number; weekday: number; month: number;
  end: "date" | "count" | "never"; until: string; count: string; offMonths: number[];
};

const dow = (d: string) => new Date(`${d}T00:00:00Z`).getUTCDay();
const nthOf = (d: string) => { const n = Math.ceil(Number(d.slice(8)) / 7); return n > 4 ? -1 : n; };
const plusDays = (d: string, n: number) => new Date(Date.parse(`${d}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);
const MONTH_DAYS = Array.from({ length: 31 }, (_, i) => i + 1);

/** A draft from a saved rule (changing a series), or the usual start: every week, on the first date's day, for six months. */
export function ruleDraft(start: string, rule?: VisitRule | null, offMonths: number[] = []): RuleDraft {
  const d = start || new Date().toISOString().slice(0, 10);
  return {
    freq: rule?.freq ?? "weekly", every: String(rule?.every ?? 1), weekdaysOnly: rule?.weekdaysOnly ?? false,
    weekdays: rule?.weekdays?.length ? rule.weekdays : [dow(d)], by: rule?.by ?? "day", day: rule?.day ?? Number(d.slice(8)),
    nth: rule?.nth ?? nthOf(d), weekday: rule?.weekday ?? dow(d), month: rule?.month ?? Number(d.slice(5, 7)),
    end: rule?.end ?? "date", until: rule?.until ?? plusDays(d, 180), count: String(rule?.count ?? 10), offMonths,
  };
}

/** The first date moved: a single picked weekday, the day of the month and so on follow it (as Homeworks does). */
export function followStart(draft: RuleDraft, start: string): RuleDraft {
  if (!start) return draft;
  return {
    ...draft, weekdays: draft.weekdays.length <= 1 ? [dow(start)] : draft.weekdays, day: Number(start.slice(8)), nth: nthOf(start), weekday: dow(start), month: Number(start.slice(5, 7)),
    until: draft.until <= start ? plusDays(start, 180) : draft.until,
  };
}

export function draftToRule(d: RuleDraft): { rule: VisitRule; offMonths: number[] } {
  return {
    rule: {
      freq: d.freq, every: Math.max(1, Math.min(99, Number(d.every) || 1)), weekdaysOnly: d.weekdaysOnly, weekdays: d.weekdays, by: d.by, day: d.day, nth: d.nth, weekday: d.weekday, month: d.month,
      end: d.end, until: d.end === "date" ? d.until : null, count: d.end === "count" ? Number(d.count) || null : null, offSeasonId: null,
    },
    offMonths: d.offMonths,
  };
}

/** What the settings make from `start`, in a sentence (and whether they're usable). */
export function rulePreview(start: string, d: RuleDraft) {
  if (!start) return null;
  try { const { rule, offMonths } = draftToRule(d); return previewVisitSeries(start, rule, offMonths); } catch { return null; }
}

export function RepeatRuleFields({ value: d, onChange, start, showPreview = true, endHint }: {
  value: RuleDraft; onChange: (d: RuleDraft) => void; start: string; showPreview?: boolean;
  /** Said under the end choices (changing a series: what an earlier end does). */
  endHint?: string;
}) {
  const set = (patch: Partial<RuleDraft>) => onChange({ ...d, ...patch });
  const preview = showPreview ? rulePreview(start, d) : null;
  const every = (label: string) => <input type="number" min={1} max={99} className="num-sm" aria-label={label} value={d.every} onChange={(e) => set({ every: e.target.value })} />;
  const nthPick = (
    <>
      <select aria-label="Which week" value={d.nth} onChange={(e) => set({ nth: Number(e.target.value), by: "nth" })}>{NTH_OPTIONS.map(([n, l]) => <option key={n} value={n}>{l}</option>)}</select>
      <select aria-label="Day of the week" value={d.weekday} onChange={(e) => set({ weekday: Number(e.target.value), by: "nth" })}>{WEEKDAY_ORDER.map((w) => <option key={w} value={w}>{WEEKDAY_NAMES[w]}</option>)}</select>
    </>
  );
  const monthPick = <select aria-label="Month" value={d.month} onChange={(e) => set({ month: Number(e.target.value) })}>{MONTH_NAMES.map((m, i) => <option key={m} value={i + 1}>{m}</option>)}</select>;
  return (
    <div className="stack repeat-rule" style={{ gap: 10 }}>
      <div className="formgrid">
        <label>Repeats
          <select value={d.freq} onChange={(e) => set({ freq: e.target.value as TodoFreq })}>{TODO_FREQS.map((f) => <option key={f} value={f}>{TODO_FREQ_LABELS[f]}</option>)}</select>
        </label>
      </div>
      {d.freq === "daily" && (
        <div className="stack" style={{ gap: 6 }}>
          <label className="check"><input type="radio" name="rr-daily" checked={d.weekdaysOnly} onChange={() => set({ weekdaysOnly: true })} /> Every weekday (Mon–Fri)</label>
          <label className="check wrap"><input type="radio" name="rr-daily" checked={!d.weekdaysOnly} onChange={() => set({ weekdaysOnly: false })} /> Every {every("Days apart")} day(s)</label>
        </div>
      )}
      {d.freq === "weekly" && (
        <>
          <label className="check wrap">Every {every("Weeks apart")} week(s) on</label>
          <div className="todo-weekdays" role="group" aria-label="Days of the week">
            {WEEKDAY_ORDER.map((w) => (
              <label key={w} className="check"><input type="checkbox" checked={d.weekdays.includes(w)}
                onChange={() => set({ weekdays: d.weekdays.includes(w) ? (d.weekdays.length > 1 ? d.weekdays.filter((x) => x !== w) : d.weekdays) : [...d.weekdays, w] })} /> {WEEKDAY_NAMES[w]}</label>
            ))}
          </div>
        </>
      )}
      {d.freq === "monthly" && (
        <div className="stack" style={{ gap: 6 }}>
          <label className="check wrap"><input type="radio" name="rr-monthly" checked={d.by === "day"} onChange={() => set({ by: "day" })} /> On day
            <select aria-label="Day of the month" value={d.day} onChange={(e) => set({ day: Number(e.target.value), by: "day" })}>{MONTH_DAYS.map((n) => <option key={n} value={n}>{n}</option>)}</select>
            of every {every("Months apart")} month(s)</label>
          <label className="check wrap"><input type="radio" name="rr-monthly" checked={d.by === "nth"} onChange={() => set({ by: "nth" })} /> On the {nthPick} of every {every("Months apart (by weekday)")} month(s)</label>
          {d.by === "day" && d.day > 28 && <p className="muted" style={{ margin: 0, fontSize: 12 }}>Shorter months use their last day.</p>}
        </div>
      )}
      {d.freq === "yearly" && (
        <div className="stack" style={{ gap: 6 }}>
          <label className="check wrap"><input type="radio" name="rr-yearly" checked={d.by === "day"} onChange={() => set({ by: "day" })} /> Every {every("Years apart")} year(s) on {monthPick}
            <select aria-label="Day of the month" value={d.day} onChange={(e) => set({ day: Number(e.target.value), by: "day" })}>{MONTH_DAYS.map((n) => <option key={n} value={n}>{n}</option>)}</select></label>
          <label className="check wrap"><input type="radio" name="rr-yearly" checked={d.by === "nth"} onChange={() => set({ by: "nth" })} /> On the {nthPick} of {monthPick}</label>
        </div>
      )}
      <div className="stack todo-ends" role="radiogroup" aria-label="How the series ends">
        <span className="todo-label">Ends</span>
        <label className="check wrap"><input type="radio" name="rr-end" checked={d.end === "date"} onChange={() => set({ end: "date" })} /> On
          <input type="date" aria-label="Last date" value={d.until} min={start || undefined} disabled={d.end !== "date"} onChange={(e) => set({ until: e.target.value })} /></label>
        <label className="check wrap"><input type="radio" name="rr-end" checked={d.end === "count"} onChange={() => set({ end: "count" })} /> After
          <input type="number" min={1} max={200} className="num-sm" aria-label="How many work orders" value={d.count} disabled={d.end !== "count"} onChange={(e) => set({ count: e.target.value })} /> work orders</label>
        <label className="check"><input type="radio" name="rr-end" checked={d.end === "never"} onChange={() => set({ end: "never" })} /> No end date (they carry on, made a year ahead)</label>
        {endHint && <span className="muted field-hint">{endHint}</span>}
      </div>
      <div className="stack" style={{ gap: 4 }}>
        <span className="todo-label">Off-season (no work these months)</span>
        <div className="month-chips" role="group" aria-label="Off-season months">
          {MONTH_SHORT.map((m, i) => (
            <button key={m} type="button" aria-pressed={d.offMonths.includes(i + 1)} onClick={() => set({ offMonths: d.offMonths.includes(i + 1) ? d.offMonths.filter((x) => x !== i + 1) : [...d.offMonths, i + 1] })}>{m}</button>
          ))}
        </div>
      </div>
      {preview && <p className={`todo-preview${preview.ok ? "" : " bad"}`} role="status">{preview.text}</p>}
    </div>
  );
}
