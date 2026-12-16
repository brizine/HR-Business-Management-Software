"use client";
import { useEffect, useRef, useState, type CSSProperties, type KeyboardEvent, type PointerEvent } from "react";

/**
 * Time boxes with ▲ ▼ buttons beside the hour, the minutes and AM/PM, in place of the browser's own time picker
 * (whose scrolling columns need a mouse wheel). Each part can also be typed, or stepped with the keyboard's up and
 * down arrows. Holding a button down keeps it going. The value is the same as a browser time box's: "HH:MM" on the
 * 24-hour clock, or "" when empty.
 */

/** Minutes since midnight from "HH:MM" (null when it isn't one). */
const minutesOf = (v: string | undefined | null) => {
  const m = /^(\d{2}):(\d{2})/.exec(v ?? "");
  if (!m) return null;
  const h = Number(m[1]), min = Number(m[2]);
  return h < 24 && min < 60 ? h * 60 + min : null;
};
const pad = (n: number) => String(n).padStart(2, "0");
const hhmm = (total: number) => { const t = ((total % 1440) + 1440) % 1440; return `${pad(Math.floor(t / 60))}:${pad(t % 60)}`; };
/** The three parts a time box shows: hour (1 to 12), minutes and AM or PM. */
const parts = (v: string | undefined | null) => {
  const t = minutesOf(v);
  if (t == null) return { h: "", m: "", ap: "AM" as "AM" | "PM" };
  const h24 = Math.floor(t / 60);
  return { h: String(h24 % 12 || 12), m: pad(t % 60), ap: (h24 < 12 ? "AM" : "PM") as "AM" | "PM" };
};
const fromParts = (h: string, m: string, ap: "AM" | "PM") => {
  const hn = Number(h), mn = Number(m);
  if (!/^\d{1,2}$/.test(h) || !/^\d{1,2}$/.test(m) || hn < 1 || hn > 12 || mn > 59) return null;
  return hhmm(((hn % 12) + (ap === "PM" ? 12 : 0)) * 60 + mn);
};
/** Where a step starts from when the box is empty: now, on the step. */
const nowOnStep = (step: number) => { const d = new Date(); const t = d.getHours() * 60 + d.getMinutes(); return t - (t % step); };

function Arrows({ what, onStep }: { what: string; onStep: (dir: 1 | -1) => void }) {
  const timer = useRef<{ wait?: ReturnType<typeof setTimeout>; every?: ReturnType<typeof setInterval> }>({});
  const stop = () => { clearTimeout(timer.current.wait); clearInterval(timer.current.every); timer.current = {}; };
  useEffect(() => stop, []);
  const press = (dir: 1 | -1) => (e: PointerEvent<HTMLButtonElement>) => {
    // The box keeps the focus (so leaving it is still "done"), and holding the button keeps stepping.
    e.preventDefault();
    if (e.button !== 0) return;
    onStep(dir);
    stop();
    timer.current.wait = setTimeout(() => { timer.current.every = setInterval(() => onStep(dir), 110); }, 420);
  };
  return (
    <span className="tf-arrows">
      {([1, -1] as const).map((dir) => (
        <button key={dir} type="button" tabIndex={-1} className="tf-arrow" aria-label={`${what} ${dir > 0 ? "up" : "down"}`} title={`${what} ${dir > 0 ? "up" : "down"}`}
          onPointerDown={press(dir)} onPointerUp={stop} onPointerLeave={stop} onPointerCancel={stop}
          // A click from the keyboard (Enter or Space on the button) steps once.
          onClick={(e) => { if (e.detail === 0) onStep(dir); }}>
          <svg width="9" height="6" viewBox="0 0 9 6" aria-hidden="true"><path d={dir > 0 ? "M0.5 5.5 4.5 1.5 8.5 5.5" : "M0.5 0.5 4.5 4.5 8.5 0.5"} fill="none" stroke="currentColor" strokeWidth="1.6" /></svg>
        </button>
      ))}
    </span>
  );
}

export type TimeFieldProps = {
  value?: string; defaultValue?: string; onChange?: (v: string) => void;
  /** For a form read with FormData: the time goes in a hidden box with this name. */
  name?: string; required?: boolean;
  /** The earliest time it may be (a box that goes red before Send when it's earlier). */
  min?: string;
  "aria-label"?: string; id?: string; autoFocus?: boolean; className?: string; style?: CSSProperties; disabled?: boolean;
  /** Minutes the ▲ ▼ buttons move by (the keyboard's arrows move by one). */
  minuteStep?: number;
  /** Focus has left the whole box (or Enter was pressed in it): the time as it now is. */
  onDone?: (v: string) => void;
  /** Escape was pressed in it. */
  onCancel?: () => void;
};

export function TimeField({ value, defaultValue, onChange, name, required, min, id, autoFocus, className, style, disabled, minuteStep = 5, onDone, onCancel, ...rest }: TimeFieldProps) {
  const label = rest["aria-label"];
  const controlled = value !== undefined;
  const [p, setP] = useState(() => parts(controlled ? value : defaultValue));
  const current = fromParts(p.h, p.m, p.ap) ?? "";
  // The parts as they are this moment, for a button held down (its repeats outlive the render that started them).
  const latest = useRef(p);
  latest.current = p;
  // A new time from outside (another box changed it, or it was put back): show it.
  useEffect(() => {
    if (controlled && (value ?? "") !== current && !(value === "" && !p.h && !p.m)) setP(parts(value));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [value]);
  const box = useRef<HTMLSpanElement>(null);
  const hourBox = useRef<HTMLInputElement>(null);
  useEffect(() => { if (autoFocus) hourBox.current?.focus(); }, [autoFocus]);

  const put = (next: { h: string; m: string; ap: "AM" | "PM" }) => {
    latest.current = next;
    setP(next);
    const v = fromParts(next.h, next.m, next.ap);
    if (v != null) onChange?.(v);
    else if (!next.h && !next.m) onChange?.("");
  };
  const shift = (by: number, snap = 1) => {
    const now = latest.current;
    const t = minutesOf(fromParts(now.h, now.m, now.ap));
    let total = t == null ? nowOnStep(snap) : t;
    if (t != null) {
      if (snap > 1 && total % snap) total = by > 0 ? total - (total % snap) + snap : total - (total % snap);
      else total += by;
    }
    put(parts(hhmm(total)));
  };
  const typed = (which: "h" | "m", raw: string) => {
    const d = raw.replace(/\D/g, "").slice(0, 2);
    if (which === "h") {
      const n = Number(d);
      // 13 to 23 typed in the hour: that hour of the afternoon; 0 is 12 AM.
      if (d.length === 2 && n >= 13 && n <= 23) return put({ ...p, h: String(n - 12), ap: "PM" });
      if (d === "00") return put({ ...p, h: "12", ap: "AM" });
      return put({ ...p, h: d, m: d && !p.m ? "00" : p.m });
    }
    // Minutes typed with no hour yet: the hour starts at this hour.
    const n = parts(hhmm(nowOnStep(60)));
    put({ ...p, m: d, h: d && !p.h ? n.h : p.h, ap: d && !p.h ? n.ap : p.ap });
  };
  const keys = (which: "h" | "m" | "ap") => (e: KeyboardEvent<HTMLElement>) => {
    if (e.key === "ArrowUp" || e.key === "ArrowDown") {
      e.preventDefault();
      const dir = e.key === "ArrowUp" ? 1 : -1;
      if (which === "ap") shift(dir * 720); else shift(dir * (which === "h" ? 60 : 1));
    } else if (which === "ap" && /^[ap]$/i.test(e.key)) {
      e.preventDefault(); put({ ...p, ap: e.key.toLowerCase() === "a" ? "AM" : "PM" });
    } else if (e.key === "Enter" && onDone) {
      e.preventDefault(); onDone(current);
    } else if (e.key === "Escape" && onCancel) {
      e.preventDefault(); onCancel();
    }
  };
  // Too early, or needed and empty: the hour box says so, the way a browser time box would.
  const early = min && minutesOf(min) != null && minutesOf(current) != null && minutesOf(current)! < minutesOf(min)!;
  useEffect(() => {
    hourBox.current?.setCustomValidity(early ? `Make it ${parts(min).h}:${parts(min).m} ${parts(min).ap} or later` : (p.h || p.m) && !current ? "Type the hour (1 to 12) and the minutes" : "");
  }, [early, current, p.h, p.m, min]);

  return (
    <span ref={box} className={`tf${disabled ? " disabled" : ""}${className ? ` ${className}` : ""}`} style={style} role="group" aria-label={label} id={id} data-time-field
      onBlur={(e) => { if (onDone && !box.current?.contains(e.relatedTarget as Node | null)) onDone(current); }}>
      <input ref={hourBox} className="tf-part" type="text" inputMode="numeric" value={p.h} placeholder="--" disabled={disabled} required={required}
        aria-label={label ? `${label}: hour` : undefined} onChange={(e) => typed("h", e.target.value)} onKeyDown={keys("h")} onFocus={(e) => e.target.select()} />
      <Arrows what="Hour" onStep={(dir) => !disabled && shift(dir * 60)} />
      <span className="tf-colon" aria-hidden="true">:</span>
      <input className="tf-part" type="text" inputMode="numeric" value={p.m} placeholder="--" disabled={disabled} required={required}
        aria-label={label ? `${label}: minutes` : "Minutes"} onChange={(e) => typed("m", e.target.value)} onKeyDown={keys("m")} onFocus={(e) => e.target.select()}
        onBlur={() => { if (/^\d$/.test(p.m)) put({ ...p, m: pad(Number(p.m)) }); }} />
      <Arrows what="Minutes" onStep={(dir) => !disabled && shift(dir * minuteStep, minuteStep)} />
      <button type="button" className="tf-ampm" disabled={disabled} aria-label={`${p.ap}: switch to ${p.ap === "AM" ? "PM" : "AM"}`} title="AM or PM (click to switch)"
        onKeyDown={keys("ap")} onClick={() => (current ? shift(720) : put({ ...p, ap: p.ap === "AM" ? "PM" : "AM" }))}>{p.ap}</button>
      {!required && !disabled && current && (
        <button type="button" className="tf-clear" tabIndex={-1} aria-label="Clear the time" title="Clear" onPointerDown={(e) => e.preventDefault()} onClick={() => put({ h: "", m: "", ap: p.ap })}>×</button>
      )}
      {name && <input type="hidden" name={name} value={current} />}
    </span>
  );
}

/** "YYYY-MM-DDTHH:MM" as a date box and a time box (the value a browser date-and-time box has), "" when empty. */
export function DateTimeField({ value, defaultValue, onChange, name, required, min, id, className, style, disabled, minuteStep, ...rest }: {
  value?: string; defaultValue?: string; onChange?: (v: string) => void; name?: string; required?: boolean; min?: string;
  "aria-label"?: string; id?: string; className?: string; style?: CSSProperties; disabled?: boolean; minuteStep?: number;
}) {
  const label = rest["aria-label"];
  const controlled = value !== undefined;
  const start = (controlled ? value : defaultValue) ?? "";
  const [date, setDate] = useState(start.slice(0, 10));
  const [time, setTime] = useState(start.slice(11, 16));
  useEffect(() => {
    if (controlled && (value ?? "") !== (date && time ? `${date}T${time}` : "")) { setDate((value ?? "").slice(0, 10)); setTime((value ?? "").slice(11, 16)); }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [value]);
  const emit = (d: string, t: string) => onChange?.(d && t ? `${d}T${t}` : "");
  const minDate = min?.slice(0, 10);
  const minTime = min && date === minDate ? min.slice(11, 16) : undefined;
  return (
    <span className={`dtf${className ? ` ${className}` : ""}`} style={style} role="group" aria-label={label} id={id} data-date-time-field>
      <input type="date" value={date} min={minDate} required={required} disabled={disabled} aria-label={label ? `${label}: date` : undefined}
        onChange={(e) => {
          const d = e.target.value;
          // A date picked first: the time starts at now (on the step), so the box has a whole value to adjust.
          const t = time || (d ? (() => { const n = new Date(); const s = minuteStep ?? 5; const m = n.getHours() * 60 + n.getMinutes(); return hhmm(m - (m % s)); })() : "");
          setDate(d); setTime(t); emit(d, t);
        }} />
      <TimeField value={time} required={required || !!date} disabled={disabled} min={minTime} minuteStep={minuteStep} aria-label={label ? `${label}: time` : "Time"}
        onChange={(t) => { setTime(t); emit(date, t); }} />
      {name && <input type="hidden" name={name} value={date && time ? `${date}T${time}` : ""} />}
    </span>
  );
}

/** A moment as a date-and-time box's value ("YYYY-MM-DDTHH:MM") in this computer's time; "" for none. */
export const localDateTime = (d: Date | string | null | undefined) => {
  if (!d) return "";
  const t = new Date(d);
  return Number.isNaN(+t) ? "" : new Date(+t - t.getTimezoneOffset() * 60_000).toISOString().slice(0, 16);
};
