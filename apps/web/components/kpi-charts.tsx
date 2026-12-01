"use client";
import { useState, type ReactNode } from "react";
import { kpiMonthLabel, kpiTrend, type KpiMonths, type KpiWeek } from "@crewdesk/shared";

/**
 * The KPI Cockpit's charts, drawn as plain SVG: trend lines, the month bars, the booked-out chart
 * and the rings. Each shows its numbers on hover (and names them for screen readers).
 */

const TREND_WORD = { good: "better than the month before", bad: "worse than the month before", flat: "the same as the month before", none: "" } as const;

/** A rounded-top bar standing on the baseline. */
function barPath(x: number, y: number, w: number, h: number, r = 4) {
  if (h <= 0) return "";
  const rr = Math.min(r, w / 2, h);
  return `M${x},${y + h}V${y + rr}Q${x},${y} ${x + rr},${y}H${x + w - rr}Q${x + w},${y} ${x + w},${y + rr}V${y + h}Z`;
}

/** The hover label, kept inside its chart: centered over the point, or pinned to the near side at the ends. */
function Tip({ x, children }: { x: number; children: ReactNode }) {
  const style = x > 65 ? { right: `${Math.max(0, 100 - x - 4)}%` } : x < 35 ? { left: `${Math.max(0, x - 4)}%` } : { left: `${x}%`, transform: "translateX(-50%)" };
  return <div className="kpi-tip" style={style} role="status">{children}</div>;
}

/**
 * The 12 months as a small line, colored by which way the last month went: green when it got better,
 * red when worse, amber when the same, gray when either month has nothing. `better`: which way is good.
 */
export function Spark({ months, values, format, better, label, onPick }: { months: string[]; values: KpiMonths; format: (v: number) => string; better: "up" | "down"; label: string; onPick?: (i: number) => void }) {
  const [at, setAt] = useState<number | null>(null);
  const W = 140, H = 34, P = 4;
  const nums = values.filter((v): v is number => v != null);
  const lo = Math.min(0, ...nums), hi = Math.max(...nums, lo + 1e-9);
  const x = (i: number) => P + (i * (W - 2 * P)) / (values.length - 1);
  const y = (v: number) => (hi === lo ? H / 2 : H - P - ((v - lo) / (hi - lo)) * (H - 2 * P));
  const trend = kpiTrend(values, better);
  const segs: string[] = [];
  values.forEach((v, i) => { if (v != null && i > 0 && values[i - 1] != null) segs.push(`M${x(i - 1)},${y(values[i - 1]!)}L${x(i)},${y(v)}`); });
  const summary = `${label}, last 12 months: ${values.map((v, i) => `${kpiMonthLabel(months[i])} ${v == null ? "nothing" : format(v)}`).join(", ")}${trend !== "none" ? `. This month is ${TREND_WORD[trend]}.` : ""}`;
  return (
    <div className={`kpi-spark trend-${trend}`} onMouseLeave={() => setAt(null)}>
      <svg viewBox={`0 0 ${W} ${H}`} width={W} height={H} role="img" aria-label={summary}
        onMouseMove={(e) => { const r = e.currentTarget.getBoundingClientRect(); setAt(Math.round(((e.clientX - r.left) / r.width) * (values.length - 1))); }}
        onClick={(e) => { if (!onPick) return; e.stopPropagation(); const r = e.currentTarget.getBoundingClientRect(); onPick(Math.round(((e.clientX - r.left) / r.width) * (values.length - 1))); }}>
        {!nums.length && <line x1={P} x2={W - P} y1={H / 2} y2={H / 2} className="kpi-spark-empty" />}
        {segs.length > 0 && <path d={segs.join("")} className="kpi-spark-line" />}
        {values.map((v, i) => v != null && <circle key={i} cx={x(i)} cy={y(v)} r={i === at ? 3.5 : 2} className="kpi-spark-dot" />)}
        {at != null && <line x1={x(at)} x2={x(at)} y1={0} y2={H} className="kpi-crosshair" />}
      </svg>
      {at != null && <Tip x={(x(at) / W) * 100}><strong>{kpiMonthLabel(months[at])}</strong> {values[at] == null ? "nothing yet" : format(values[at]!)}{onPick && <span className="kpi-tip-hint"> · click for the list</span>}</Tip>}
    </div>
  );
}

/** "+12%" / "−8%" from last year to this (null when last year had nothing). */
export function changeText(now: number | null, before: number | null) {
  if (now == null || !before) return null;
  const pct = Math.round(((now - before) / before) * 100);
  return pct === 0 ? "the same" : `${pct > 0 ? "up" : "down"} ${Math.abs(pct)}%`;
}

/**
 * The 12 months as bars (Month Revenue). `lastYear`: the same months a year earlier, drawn as a gray
 * line with dots on the same scale, with a legend; the hover gives both and the change.
 */
export function MonthBars({ months, values, lastYear, format, label, onPick }: { months: string[]; values: KpiMonths; lastYear?: KpiMonths; format: (v: number) => string; label: string; onPick?: (i: number) => void }) {
  const [at, setAt] = useState<number | null>(null);
  const W = 300, H = 120, B = 16, slot = W / values.length, bw = Math.max(4, slot - 8);
  const prior = lastYear?.some((v) => v != null) ? lastYear : null;
  const hi = Math.max(1, ...values.map((v) => v ?? 0), ...(prior ?? []).map((v) => v ?? 0));
  const y = (v: number) => H - B - (v / hi) * (H - B - 8);
  const cx = (i: number) => i * slot + slot / 2;
  const segs: string[] = [];
  prior?.forEach((v, i) => { if (v != null && i > 0 && prior[i - 1] != null) segs.push(`M${cx(i - 1)},${y(prior[i - 1]!)}L${cx(i)},${y(v)}`); });
  const yearOf = (m: string) => `${Number(m.slice(0, 4)) - 1}${m.slice(4)}`;
  return (
    <div className="kpi-chart" onMouseLeave={() => setAt(null)}>
      <svg viewBox={`0 0 ${W} ${H}`} className="kpi-svg" role="img"
        aria-label={`${label}: ${values.map((v, i) => `${kpiMonthLabel(months[i])} ${v == null ? "nothing" : format(v)}${prior ? `, a year earlier ${prior[i] == null ? "nothing" : format(prior[i]!)}` : ""}`).join("; ")}`}>
        <line x1={0} x2={W} y1={H - B} y2={H - B} className="kpi-axis" />
        {values.map((v, i) => {
          const h = (H - B) - y(v ?? 0);
          return (
            <g key={i} onMouseEnter={() => setAt(i)} onClick={(e) => { if (onPick) { e.stopPropagation(); onPick(i); } }} className={onPick ? "kpi-pickable" : undefined}>
              <rect x={i * slot} y={0} width={slot} height={H} fill="transparent" />
              <path d={barPath(i * slot + (slot - bw) / 2, H - B - h, bw, h)} className={`kpi-bar${at === i ? " on" : ""}`} />
              <text x={cx(i)} y={H - 3} className="kpi-tick" textAnchor="middle">{kpiMonthLabel(months[i], true).slice(0, 1)}</text>
            </g>
          );
        })}
        {prior && segs.length > 0 && <path d={segs.join("")} className="kpi-prior-line" />}
        {prior?.map((v, i) => v != null && <circle key={i} cx={cx(i)} cy={y(v)} r={at === i ? 3.5 : 2.5} className="kpi-prior-dot" />)}
      </svg>
      {prior && (
        <div className="kpi-legend">
          <span><i className="kpi-key bar" /> This year</span>
          <span><i className="kpi-key prior" /> A year earlier</span>
        </div>
      )}
      {at != null && (
        <Tip x={((at + 0.5) / values.length) * 100}>
          <strong>{kpiMonthLabel(months[at])}</strong> {values[at] == null ? "nothing" : format(values[at]!)}
          {prior && <> · {kpiMonthLabel(yearOf(months[at]))} {prior[at] == null ? "nothing" : format(prior[at]!)}{changeText(values[at], prior[at]) ? ` (${changeText(values[at], prior[at])})` : ""}</>}
          {onPick && <span className="kpi-tip-hint"> · click for the list</span>}
        </Tip>
      )}
    </div>
  );
}

const short = (d: string) => new Date(`${d}T12:00:00Z`).toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "UTC" });
/** "Dec 6–12", or "Dec 27–Jan 2" across a month's end. */
const span = (from: string, to: string) => (from.slice(0, 7) === to.slice(0, 7) ? `${short(from)}–${Number(to.slice(8))}` : `${short(from)}–${short(to)}`);
const hrs = (n: number) => `${n.toLocaleString("en-US", { maximumFractionDigits: 1 })} hours`;

/** The next 4 weeks: budgeted hours booked (bars) against capacity (the dashed line). */
export function BookedOutChart({ weeks, onPick }: { weeks: KpiWeek[]; onPick?: (i: number) => void }) {
  const [at, setAt] = useState<number | null>(null);
  const W = 360, H = 190, L = 34, B = 34, T = 8;
  const hi = Math.max(1, ...weeks.flatMap((w) => [w.hours, w.capacity]));
  const step = niceStep(hi / 4);
  const top = Math.ceil(hi / step) * step;
  const y = (v: number) => T + (H - B - T) * (1 - v / top);
  const slot = (W - L) / weeks.length, bw = Math.min(34, slot * 0.4);
  const ticks = Array.from({ length: Math.round(top / step) + 1 }, (_, i) => i * step);
  return (
    <div className="kpi-chart" onMouseLeave={() => setAt(null)}>
      <svg viewBox={`0 0 ${W} ${H}`} className="kpi-svg" role="img"
        aria-label={`Booked hours for the next 4 weeks: ${weeks.map((w) => `${short(w.from)} to ${short(w.to)}, ${hrs(w.hours)} of ${hrs(w.capacity)}`).join("; ")}`}>
        {ticks.map((t) => (
          <g key={t}>
            <line x1={L} x2={W} y1={y(t)} y2={y(t)} className={t === 0 ? "kpi-axis" : "kpi-gridline"} />
            <text x={L - 6} y={y(t) + 3} className="kpi-tick" textAnchor="end">{t.toLocaleString("en-US")}</text>
          </g>
        ))}
        {weeks.map((w, i) => {
          const cx = L + slot * i + slot / 2;
          return (
            <g key={w.from} onMouseEnter={() => setAt(i)} onClick={() => onPick?.(i)} className={onPick ? "kpi-pickable" : undefined}>
              <rect x={L + slot * i} y={0} width={slot} height={H} fill="transparent" />
              <path d={barPath(cx - bw / 2, y(w.hours), bw, y(0) - y(w.hours))} className={`kpi-bar${at === i ? " on" : ""}`} />
              <line x1={L + slot * i + 6} x2={L + slot * (i + 1) - 6} y1={y(w.capacity)} y2={y(w.capacity)} className="kpi-capacity" />
              <text x={cx} y={H - B + 14} className="kpi-tick strong" textAnchor="middle">+{i + 1} week{i ? "s" : ""}</text>
              <text x={cx} y={H - B + 27} className="kpi-tick" textAnchor="middle">{span(w.from, w.to)}</text>
            </g>
          );
        })}
      </svg>
      <div className="kpi-legend">
        <span><i className="kpi-key bar" /> Budgeted hours booked</span>
        <span><i className="kpi-key cap" /> Capacity</span>
      </div>
      {at != null && (
        <Tip x={((L + slot * at + slot / 2) / W) * 100}>
          <strong>{span(weeks[at].from, weeks[at].to)}</strong> {hrs(weeks[at].hours)} booked of {hrs(weeks[at].capacity)}
          {weeks[at].capacity > 0 && ` (${Math.round((weeks[at].hours / weeks[at].capacity) * 100)}%)`}
          {onPick && <span className="kpi-tip-hint"> · click for the list</span>}
        </Tip>
      )}
    </div>
  );
}

function niceStep(raw: number) {
  const p = 10 ** Math.floor(Math.log10(Math.max(raw, 1e-9)));
  const n = raw / p;
  return (n <= 1 ? 1 : n <= 2 ? 2 : n <= 2.5 ? 2.5 : n <= 5 ? 5 : 10) * p;
}

/**
 * A ring of parts (Revenue by Service, Recurring vs Project), each part in its own color in a fixed
 * order (the last, "Other", in gray), with a legend that names each and gives its amount and share.
 */
export function Ring({ parts, format, label, empty = "No Records", onPick }: { parts: { name: string; value: number; other?: boolean }[]; format: (v: number) => string; label: string; empty?: string; onPick?: (i: number) => void }) {
  const [at, setAt] = useState<number | null>(null);
  const total = parts.reduce((t, p) => t + Math.max(0, p.value), 0);
  const R = 52, SW = 18, C = 2 * Math.PI * R;
  let run = 0;
  const pct = (v: number) => (total ? `${Math.round((v / total) * 100)}%` : "");
  return (
    <div className="kpi-ring" onMouseLeave={() => setAt(null)}>
      <svg viewBox="0 0 140 140" width={140} height={140} role="img"
        aria-label={total ? `${label}: ${parts.map((p) => `${p.name} ${format(p.value)} (${pct(p.value)})`).join(", ")}` : `${label}: ${empty}`}>
        <circle cx={70} cy={70} r={R} className="kpi-ring-track" strokeWidth={SW} fill="none" />
        {total > 0 && parts.map((p, i) => {
          const len = (Math.max(0, p.value) / total) * C;
          // A 2px gap between parts (none when one part is the whole ring).
          const gap = parts.filter((q) => q.value > 0).length > 1 ? Math.min(2, len / 2) : 0;
          const seg = (
            <circle key={p.name} cx={70} cy={70} r={R} fill="none" strokeWidth={at === i ? SW + 4 : SW}
              className={`${p.other ? "kpi-part other" : `kpi-part s${i + 1}`}${onPick ? " kpi-pickable" : ""}`}
              strokeDasharray={`${Math.max(0, len - gap)} ${C}`} strokeDashoffset={-run} transform="rotate(-90 70 70)"
              onMouseEnter={() => setAt(i)} onClick={() => onPick?.(i)} />
          );
          run += len;
          return seg;
        })}
        <text x={70} y={at == null ? 74 : 68} textAnchor="middle" className="kpi-ring-total">{total ? format(at == null ? total : parts[at].value) : "—"}</text>
        {at != null && <text x={70} y={86} textAnchor="middle" className="kpi-tick">{pct(parts[at].value)}</text>}
      </svg>
      {total > 0 ? (
        <ul className="kpi-legend list">
          {parts.map((p, i) => (
            <li key={p.name} className={at === i ? "on" : ""} onMouseEnter={() => setAt(i)}>
              {onPick ? (
                <button type="button" className="kpi-legend-row" onClick={() => onPick(i)} onFocus={() => setAt(i)} title={`The list behind ${p.name}`}>
                  <i className={p.other ? "kpi-key other" : `kpi-key s${i + 1}`} />
                  <span className="name">{p.name}</span>
                  <span className="amt">{format(p.value)}</span>
                  <span className="muted pct">{pct(p.value)}</span>
                </button>
              ) : (
                <>
                  <i className={p.other ? "kpi-key other" : `kpi-key s${i + 1}`} />
                  <span className="name">{p.name}</span>
                  <span className="amt">{format(p.value)}</span>
                  <span className="muted pct">{pct(p.value)}</span>
                </>
              )}
            </li>
          ))}
        </ul>
      ) : <p className="kpi-empty">{empty}</p>}
    </div>
  );
}

/** The service area picture: the business at the center, the radius its customers sit inside. */
export function RadiusPicture({ miles }: { miles: string }) {
  return (
    <svg viewBox="0 0 120 120" width={110} height={110} role="img" aria-label={`Customers within ${miles}`}>
      <circle cx={60} cy={60} r={50} className="kpi-radius" />
      <path d="M60 37a9 9 0 0 1 9 9c0 7-9 15-9 15s-9-8-9-15a9 9 0 0 1 9-9z" className="kpi-pin" />
      <circle cx={60} cy={46} r={3} className="kpi-pin-dot" />
      <line x1={60} y1={60} x2={110} y2={60} className="kpi-radius-line" />
      <circle cx={110} cy={60} r={3.5} className="kpi-radius-end" />
      <text x={60} y={84} textAnchor="middle" className="kpi-radius-label">Radius</text>
    </svg>
  );
}
