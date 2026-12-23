"use client";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import type { MapCodeShape } from "./map-codes-map";
import "leaflet/dist/leaflet.css";
import {
  BACK_REASONS, BACK_REASON_LABELS, BADGE_HINTS, PREVISIT_MESSAGES, PREVISIT_WEATHER_REASON, SAMPLE_TEMPLATE_VARS, arrivalWindowText, fillTags, BADGE_LABELS, COLUMN_WIDTH_MAX, COLUMN_WIDTH_MIN, PREFERRED_PAYMENT_LABELS, PRIORITIES, PRIORITY_LABELS, ROUTE_ORDERS, ROUTE_ORDER_LABELS,
  cleanWidths, clock12, formatCustomValue, formatMoney, milesText, visitNumber,
  type CustomFieldDef, type CustomValues, type NotifyBefore, type PrevisitMessage, type PreferredPayment, type Priority, type RouteOrder, type WaitBadge,
} from "@crewdesk/shared";
import { api } from "@/lib/api";
import { useAction, useApi } from "@/lib/hooks";
import { useCustomFields } from "./custom-fields";
import { ColumnOrder, Popover, readLocal, writeLocal } from "./customer-list";
import { TagChip, type Tag } from "./customers";
import { Icon } from "./icons";
import { ErrorBox } from "./ui";
import { TimeField } from "@/components/time-field";

/* ───────────── Data ───────────── */

export type WaitRow = {
  id: string; number: number; title: string; status: string; date: string | null; priority: Priority; releaseOn: string | null; dueBy: string | null; minDaysAfterLast: number | null;
  eligible: string | null; lastServiceOn: string | null; waitingDays: number; windowStart: string | null; windowEnd: string | null; backReason: string | null;
  estMinutes: number | null; estSource: "set" | "history" | "size" | "none"; estUsed: number; estLeftOut: number; estTyped: number | null; estTechs: number; estOneTech: number | null; totalCents: number; crewId: string | null; preferredCrewId: string | null; seriesId?: string | null; propertyPackageId?: string | null;
  service: { id: string | null; name: string }; serviceTypeIds: string[]; tagIds: string[];
  /** How it's billed: "invoice", "level" or "none". */
  billing?: string;
  customer: { id: string; name: string; notifyBefore: NotifyBefore; tagIds: string[]; balanceCents?: number; source?: string | null; custom?: CustomValues };
  property: { id: string; address: string; street: string; city: string | null; zip: string | null; lat: number | null; lng: number | null; mapCode: string | null; sqFt: number | null; pets: string | null; tagIds: string[]; notifyContacts?: number; preferredPayment?: string; custom?: CustomValues };
  needsCard: boolean; badges: WaitBadge[];
  /** The day the customer was told about (their pre visit notification went out for it), if any. */
  notifiedFor?: string | null;
};
export type Crew = { id: string; name: string; color: string; dailyHours: number };
export type WaitData = { today: string; requireCard: boolean; rows: WaitRow[]; crews: Crew[] };
type Workload = { dates: string[]; holidays: Record<string, string>; crews: { id: string | null; name: string; color: string; dailyHours: number | null; days: { count: number; hours: number; drive?: number; /** Crew members with approved time off that day, and the hours the crew has left. */ off?: { name: string; hours: number }[]; availableHours?: number | null }[] }[] };
/** "Sam Lee is off" / "Sam Lee is off 4 h" / "Sam Lee and Jo Ray are off". */
const offWords = (off: { name: string; hours: number }[], dailyHours: number | null) => {
  const names = off.map((o) => (dailyHours && o.hours < dailyHours - 0.05 ? `${o.name} (${o.hours} h)` : o.name));
  return `${names.length > 1 ? `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]} are` : `${names[0]} is`} off`;
};
export type Filter = { key: string; value: string };
export type WaitView = { id?: string; name: string; shared?: boolean; mine?: boolean; filters: Filter[]; columns: string[]; sort: { key: string; dir: "asc" | "desc" } | null; /** Widths, in pixels, of the columns that were dragged wider or narrower. */ widths?: Record<string, number> };

export const plusDays = (d: string, n: number) => new Date(Date.parse(`${d}T12:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);
export const dayLabel = (d: string, opts: Intl.DateTimeFormatOptions = { weekday: "short", month: "short", day: "numeric" }) => new Date(`${d}T12:00:00Z`).toLocaleDateString("en-US", { ...opts, timeZone: "UTC" });
const shortDay = (d: string | null) => (d ? dayLabel(d, { month: "short", day: "numeric" }) : "");
const hoursText = (min: number | null) => (min == null ? "" : (min / 60).toFixed(1));
const time12 = (t: string) => { const [h, m] = t.split(":").map(Number); return `${h % 12 === 0 ? 12 : h % 12}${m ? `:${String(m).padStart(2, "0")}` : ""} ${h < 12 ? "am" : "pm"}`; };
export const windowText = (s: string | null, e: string | null) => (!s ? "" : e ? `${time12(s)}–${time12(e)}` : `After ${time12(s)}`);
const sum = (rs: WaitRow[], f: (r: WaitRow) => number | null) => rs.reduce((a, r) => a + (f(r) ?? 0), 0);
export const totalsOf = (rs: WaitRow[]) => ({ count: rs.length, minutes: sum(rs, (r) => r.estMinutes), sqFt: sum(rs, (r) => r.property.sqFt), cents: sum(rs, (r) => r.totalCents) });
const totalsText = (t: ReturnType<typeof totalsOf>) => `${t.count} work order${t.count === 1 ? "" : "s"} · ${hoursText(t.minutes)} h · ${Math.round(t.sqFt).toLocaleString()} sq ft · ${formatMoney(t.cents)}`;

/** Distinct pin colors, one per service. */
const PALETTE = ["#2563eb", "#16a34a", "#9333ea", "#ea580c", "#0891b2", "#ca8a04", "#db2777", "#4f46e5", "#65a30d", "#0d9488", "#7c3aed", "#b45309"];
export function serviceColors(rows: WaitRow[]) {
  const names = [...new Map(rows.map((r) => [r.service.id ?? `name:${r.service.name}`, r.service.name])).entries()].sort((a, b) => a[1].localeCompare(b[1]));
  return new Map(names.map(([k], i) => [k, PALETTE[i % PALETTE.length]]));
}
const serviceKey = (r: WaitRow) => r.service.id ?? `name:${r.service.name}`;

/** Miles between two points (great circle). */
function miles(a: { lat: number; lng: number }, b: { lat: number; lng: number }) {
  const rad = (x: number) => (x * Math.PI) / 180;
  const h = Math.sin(rad(b.lat - a.lat) / 2) ** 2 + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(rad(b.lng - a.lng) / 2) ** 2;
  return 3958.8 * 2 * Math.asin(Math.sqrt(h));
}

export function Badges({ badges }: { badges: WaitBadge[] }) {
  if (!badges.length) return null;
  return <span className="wl-badges">{badges.map((b) => <span key={b} className={`wl-badge wl-b-${b}`} title={BADGE_HINTS[b]}>{BADGE_LABELS[b]}</span>)}</span>;
}

/** Estimated hours, and where they came from (hover). */
function EstHours({ r }: { r: WaitRow }) {
  if (r.estMinutes == null) return <span className="muted" title="No estimate yet: set setup and per-1,000 sq ft minutes on the service in the price list, or give the work order budgeted hours">—</span>;
  const h = hoursText(r.estMinutes);
  if (r.estSource === "set") return <span title="Typed on the work order (budgeted hours). Used until this property has a timed visit of this service; then its real times take over">{h} <span aria-label="typed by the office">✎</span></span>;
  // For two or more techs: what one tech would take.
  const crew = r.estTechs >= 2 && r.estOneTech != null ? `; for ${r.estTechs} techs (one tech: ${hoursText(r.estOneTech)} h)` : "";
  if (r.estSource === "size") return <span title={`Estimated from the lawn size and the service's setup and minutes per 1,000 sq ft. Used until this property has a timed visit of this service; then its real times take over${crew}`}>~{h}</span>;
  return (
    <span title={`From this property's last ${r.estUsed} visit${r.estUsed === 1 ? "" : "s"} of this service${r.estTyped != null ? ` (in place of the ${hoursText(r.estTyped)} typed on the work order)` : ""}${r.estLeftOut ? `; ${r.estLeftOut} left out as far off the usual` : ""}${crew}`}>
      {h}{r.estLeftOut ? <span className="wl-flag" aria-label="Some visits were left out"> !</span> : null}
    </span>
  );
}

/* ───────────── Filters ───────────── */

export const STATUS_LABELS: Record<string, string> = { open: "Open", on_site: "On site", completed: "Done", skipped: "Skipped" };
/** The dispatch board's own filters, offered there on top of the waiting list's. */
export const BOARD_FILTER_KINDS: { key: string; label: string }[] = [{ key: "status", label: "Status" }];
export const FILTER_KINDS: { key: string; label: string }[] = [
  { key: "service", label: "Service" }, { key: "tag", label: "Tag" }, { key: "mc", label: "Map Code" }, { key: "city", label: "City" }, { key: "zip", label: "ZIP" },
  { key: "priority", label: "Priority" }, { key: "badge", label: "Badge" }, { key: "assigned", label: "Truck" }, { key: "near", label: "Within miles of a property" },
  { key: "due", label: "Due by on or before" }, { key: "eligible", label: "Eligible by" },
];

/** Map Codes with commas between them ("801, 802, 805"); "none" stands for properties with no Map Code. */
export const mapCodeList = (v: string) => v.split(",").map((x) => x.trim()).filter(Boolean);
const NO_MC = "none";

export function describeFilter(f: Filter, ctx: { services: Map<string, string>; crews: Crew[]; tags?: Map<string, string> }) {
  switch (f.key) {
    case "q": return `Search: ${f.value}`;
    case "service": return `Service: ${ctx.services.get(f.value) ?? "a removed service"}`;
    case "mc": return `MC starts with ${mapCodeList(f.value).join(" or ")}`;
    case "mcIs": return `MC ${mapCodeList(f.value).map((c) => (c.toLowerCase() === NO_MC ? "none" : c)).join(", ")}`;
    case "tag": return `Tag: ${ctx.tags?.get(f.value) ?? "a removed tag"}`;
    case "city": return `City: ${f.value}`;
    case "zip": return `ZIP: ${f.value}`;
    case "priority": return `Priority: ${PRIORITY_LABELS[f.value as Priority] ?? f.value}`;
    case "badge": return BADGE_LABELS[f.value as WaitBadge] ?? f.value;
    case "near": { const [, , mi, ...label] = f.value.split(","); return `Within ${mi} mi of ${label.join(",")}`; }
    case "due": return `Due by ${shortDay(f.value)} or sooner`;
    case "eligible": return `Eligible by ${shortDay(f.value)}`;
    case "upcoming": return "Including ones not released yet";
    case "status": return `Status: ${STATUS_LABELS[f.value] ?? f.value}`;
    // "crew" (Assigned truck) is no longer offered; a saved view that still has it filters by the work order's truck.
    case "crew": case "assigned": return f.value === "none" ? "No truck yet" : `Truck: ${ctx.crews.find((c) => c.id === f.value)?.name ?? "a removed truck"}`;
    default: return `${f.key}: ${f.value}`;
  }
}

function matches(r: WaitRow, f: Filter): boolean {
  const v = f.value.trim().toLowerCase();
  switch (f.key) {
    case "q": return `${r.customer.name} ${r.property.address} ${r.title} ${r.service.name} ${visitNumber(r.number)}`.toLowerCase().includes(v);
    case "service": return r.serviceTypeIds.includes(f.value) || serviceKey(r) === f.value;
    case "mc": { const mc = (r.property.mapCode ?? "").trim().toLowerCase(); return !!mc && mapCodeList(v).some((c) => mc.startsWith(c.toLowerCase())); }
    case "mcIs": {
      const mc = (r.property.mapCode ?? "").trim().toLowerCase();
      const want = mapCodeList(v).map((c) => c.toLowerCase());
      return mc ? want.includes(mc) : want.includes(NO_MC);
    }
    case "tag": return r.tagIds.includes(f.value) || r.customer.tagIds.includes(f.value) || r.property.tagIds.includes(f.value);
    case "city": return (r.property.city ?? "").toLowerCase() === v;
    case "zip": return (r.property.zip ?? "").startsWith(v);
    case "priority": return r.priority === f.value;
    case "badge": return r.badges.includes(f.value as WaitBadge);
    case "near": {
      const [lat, lng, mi] = f.value.split(",").map(Number);
      return r.property.lat != null && r.property.lng != null && miles({ lat, lng }, { lat: r.property.lat, lng: r.property.lng }) <= mi;
    }
    case "due": return !!r.dueBy && r.dueBy <= f.value;
    case "eligible": return !r.eligible || r.eligible <= f.value;
    case "status": return r.status === f.value;
    case "crew": case "assigned": return f.value === "none" ? !r.crewId : r.crewId === f.value;
    default: return true;
  }
}
/** Every kind of filter must match; several of one kind match any of them (Round 3 or Round 4). */
export function applyFilters(rows: WaitRow[], filters: Filter[]) {
  const groups = new Map<string, Filter[]>();
  for (const f of filters) if (f.key !== "upcoming") groups.set(f.key, [...(groups.get(f.key) ?? []), f]);
  return rows.filter((r) => [...groups.values()].every((fs) => fs.some((f) => matches(r, f))));
}

/** Adds one filter: pick the kind, then its value (choices come from what's on the list). */
export function AddFilter({ rows, crews, tags, onAdd, kinds = FILTER_KINDS }: { rows: WaitRow[]; crews: Crew[]; tags: Tag[]; onAdd: (fs: Filter[]) => void; kinds?: { key: string; label: string }[] }) {
  const [open, setOpen] = useState(false);
  const [key, setKey] = useState(kinds[0]?.key ?? "service");
  const [value, setValue] = useState("");
  const [mi, setMi] = useState("2");
  const [mcOp, setMcOp] = useState<"is" | "starts">("is");
  const [mcPicks, setMcPicks] = useState<string[]>([]);
  // The company's map codes (Settings → Map Codes), to pick from along with any code on the list.
  const drawnCodes = useApi<{ codes: { code: string; color: string; name: string | null }[] }>("/map-codes/summary");
  const [tagQ, setTagQ] = useState("");
  const [tagPicks, setTagPicks] = useState<string[]>([]);
  const opts = useMemo(() => {
    const uniq = (xs: (string | null)[]) => [...new Set(xs.filter((x): x is string => !!x))].sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));
    return {
      service: [...new Map(rows.map((r) => [serviceKey(r), r.service.name])).entries()].sort((a, b) => a[1].localeCompare(b[1])),
      city: uniq(rows.map((r) => r.property.city)),
      // How many on the list carry each tag (on the work order, customer or property).
      tagCounts: rows.reduce((m, r) => { for (const id of new Set([...r.tagIds, ...r.customer.tagIds, ...r.property.tagIds])) m.set(id, (m.get(id) ?? 0) + 1); return m; }, new Map<string, number>()),
      // Every code: the drawn ones and any typed on a property on the list, with how many on the list carry each.
      mc: (() => {
        const m = new Map<string, { code: string; name: string | null; color: string | null; n: number }>();
        for (const c of drawnCodes.data?.codes ?? []) m.set(c.code.trim().toUpperCase(), { code: c.code, name: c.name, color: c.color, n: 0 });
        let none = 0;
        for (const r of rows) {
          const code = r.property.mapCode?.trim();
          if (!code) { none++; continue; }
          const k = code.toUpperCase();
          m.set(k, { ...(m.get(k) ?? { code, name: null, color: null, n: 0 }), n: (m.get(k)?.n ?? 0) + 1 });
        }
        return { list: [...m.values()].sort((a, b) => a.code.localeCompare(b.code, undefined, { numeric: true })), none };
      })(),
      near: rows.filter((r) => r.property.lat != null).map((r) => [r.property.id, r.property.street, r.property.lat, r.property.lng] as const).filter((x, i, a) => a.findIndex((y) => y[0] === x[0]) === i).sort((a, b) => a[1].localeCompare(b[1])),
    };
  }, [rows, drawnCodes.data]);
  const add = () => {
    if (key === "tag") {
      if (!tagPicks.length) return;
      onAdd(tagPicks.map((id) => ({ key: "tag", value: id })));
      setTagPicks([]); setTagQ(""); setOpen(false);
      return;
    }
    let v = value.trim();
    let k = key;
    if (key === "near") { const p = opts.near.find((x) => x[0] === value); if (!p || !(Number(mi) > 0)) return; v = `${p[2]},${p[3]},${Number(mi)},${p[1]}`; }
    if (key === "mc" && mcOp === "is") {
      if (!mcPicks.length) return;
      onAdd([{ key: "mcIs", value: mcPicks.join(", ") }]);
      setMcPicks([]); setOpen(false);
      return;
    }
    if (key === "mc") v = mapCodeList(v).join(", ");
    if (!v) return;
    onAdd([{ key: k, value: v }]);
    setValue(""); setOpen(false);
  };
  const shownTags = tags.filter((t) => (!t.archived || tagPicks.includes(t.id)) && (!tagQ.trim() || t.name.toLowerCase().includes(tagQ.trim().toLowerCase())))
    .sort((a, b) => (opts.tagCounts.get(b.id) ? 1 : 0) - (opts.tagCounts.get(a.id) ? 1 : 0) || a.name.localeCompare(b.name));
  let input: ReactNode;
  switch (key) {
    case "service": input = <select aria-label="Service" value={value} onChange={(e) => setValue(e.target.value)}><option value="">Pick a service</option>{opts.service.map(([k, n]) => <option key={k} value={k}>{n}</option>)}</select>; break;
    case "city": input = <select aria-label="City" value={value} onChange={(e) => setValue(e.target.value)}><option value="">Pick a city</option>{opts.city.map((c) => <option key={c} value={c}>{c}</option>)}</select>; break;
    case "priority": input = <select aria-label="Priority" value={value} onChange={(e) => setValue(e.target.value)}><option value="">Pick</option>{PRIORITIES.map((p) => <option key={p} value={p}>{PRIORITY_LABELS[p]}</option>)}</select>; break;
    case "badge": input = <select aria-label="Badge" value={value} onChange={(e) => setValue(e.target.value)}><option value="">Pick a badge</option>{(Object.keys(BADGE_LABELS) as WaitBadge[]).map((b) => <option key={b} value={b}>{BADGE_LABELS[b]}</option>)}</select>; break;
    case "assigned": input = <select aria-label="Truck" value={value} onChange={(e) => setValue(e.target.value)}><option value="">Pick</option><option value="none">No truck yet</option>{crews.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</select>; break;
    case "status": input = <select aria-label="Status" value={value} onChange={(e) => setValue(e.target.value)}><option value="">Pick</option>{Object.entries(STATUS_LABELS).map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select>; break;
    case "near": input = (
      <div className="row cl-between">
        <input aria-label="Miles" inputMode="decimal" value={mi} onChange={(e) => setMi(e.target.value)} style={{ width: 70 }} /> mi of
        <select aria-label="Property" value={value} onChange={(e) => setValue(e.target.value)}><option value="">Pick a property</option>{opts.near.map((p) => <option key={p[0]} value={p[0]}>{p[1]}</option>)}</select>
      </div>
    ); break;
    case "due": case "eligible": input = <input aria-label="Date" type="date" value={value} onChange={(e) => setValue(e.target.value)} />; break;
    case "mc": input = (
      <div className="stack" style={{ gap: 6 }}>
        <div className="cl-editor-row">
          <select aria-label="Map Code comparison" value={mcOp} onChange={(e) => setMcOp(e.target.value as "is" | "starts")}>
            <option value="is">is</option><option value="starts">starts with</option>
          </select>
          {mcOp === "starts" && <input aria-label="Map Codes" autoFocus value={value} onChange={(e) => setValue(e.target.value)} placeholder="80, 81" />}
        </div>
        {mcOp === "is" ? (
          <div className="wl-tag-list" role="group" aria-label="Map Codes">
            {opts.mc.list.map((c) => (
              <label key={c.code} className="check">
                <input type="checkbox" checked={mcPicks.includes(c.code)} onChange={(e) => setMcPicks(e.target.checked ? [...mcPicks, c.code] : mcPicks.filter((x) => x !== c.code))} />
                {c.color && <span className="mc-swatch" style={{ background: c.color }} />}<strong>{c.code}</strong>{c.name && <span className="muted">{c.name}</span>} <span className="muted">{c.n}</span>
              </label>
            ))}
            <label className="check">
              <input type="checkbox" checked={mcPicks.includes(NO_MC)} onChange={(e) => setMcPicks(e.target.checked ? [...mcPicks, NO_MC] : mcPicks.filter((x) => x !== NO_MC))} />
              <span>No Map Code</span> <span className="muted">{opts.mc.none}</span>
            </label>
            {!opts.mc.list.length && <p className="muted" style={{ margin: 0 }}>No Map Codes yet (Settings → Map Codes).</p>}
          </div>
        ) : <span className="muted" style={{ fontSize: 12 }}>Separate several with commas. 80 matches 801, 802 and so on.</span>}
      </div>
    ); break;
    case "tag": input = (
      <div className="stack" style={{ gap: 6 }}>
        <input type="search" aria-label="Search tags" autoFocus value={tagQ} onChange={(e) => setTagQ(e.target.value)} placeholder="Search tags" />
        <div className="wl-tag-list" role="group" aria-label="Tags">
          {shownTags.map((t) => (
            <label key={t.id} className="check">
              <input type="checkbox" checked={tagPicks.includes(t.id)} onChange={(e) => setTagPicks(e.target.checked ? [...tagPicks, t.id] : tagPicks.filter((x) => x !== t.id))} />
              <TagChip tag={t} /> <span className="muted">{opts.tagCounts.get(t.id) ?? 0}</span>
            </label>
          ))}
          {!shownTags.length && <p className="muted" style={{ margin: 0 }}>{tags.length ? "No tags match." : "No tags yet (Settings → Lists & Fields → Tags)."}</p>}
        </div>
        <span className="muted" style={{ fontSize: 12 }}>Shows work orders with any ticked tag, on the work order, the customer or the property.</span>
      </div>
    ); break;
    default: input = <input aria-label="Value" value={value} onChange={(e) => setValue(e.target.value)} />;
  }
  return (
    <Popover open={open} setOpen={setOpen} label={<><Icon name="sliders" size={14} /> Filter</>} className="cl-pop-wide">
      <form className="stack cl-editor" onSubmit={(e) => { e.preventDefault(); add(); }}>
        <select aria-label="Filter by" value={key} onChange={(e) => { setKey(e.target.value); setValue(""); }}>
          {kinds.map((k) => <option key={k.key} value={k.key}>{k.label}</option>)}
        </select>
        {input}
        <div className="row"><button className="btn primary" disabled={(key === "tag" && !tagPicks.length) || (key === "mc" && mcOp === "is" && !mcPicks.length)}>Apply filter{key === "tag" && tagPicks.length > 1 ? ` (${tagPicks.length} tags)` : key === "mc" && mcOp === "is" && mcPicks.length > 1 ? ` (${mcPicks.length} codes)` : ""}</button><button type="button" className="btn" onClick={() => setOpen(false)}>Cancel</button></div>
      </form>
    </Popover>
  );
}

/* ───────────── Columns ───────────── */

export type WCol = { key: string; label: string; group: string; num?: boolean; sort?: (r: WaitRow, crews: Crew[]) => string | number | null; text: (r: WaitRow, crews: Crew[]) => string; cell?: (r: WaitRow, crews: Crew[]) => ReactNode };
const crewName = (id: string | null, crews: Crew[]) => (id ? crews.find((c) => c.id === id)?.name ?? "" : "");
export const WL_COLUMNS: WCol[] = [
  { key: "property", label: "Property", group: "Property", sort: (r) => r.property.street.toLowerCase(), text: (r) => r.property.address,
    cell: (r) => <><Link href={`/properties/${r.property.id}`}><strong>{r.property.street}</strong></Link><div className="muted wl-sub"><Link href={`/customers/${r.customer.id}`}>{r.customer.name}</Link>{r.property.city ? ` · ${r.property.city}` : ""}</div></> },
  { key: "service", label: "Service", group: "Work", sort: (r) => r.service.name.toLowerCase(), text: (r) => r.service.name, cell: (r) => <Link href={`/visits/${r.id}`}>{r.service.name}</Link> },
  { key: "mc", label: "MC", group: "Property", sort: (r) => r.property.mapCode, text: (r) => r.property.mapCode ?? "" },
  // The truck this work order is on (blank when it has none yet). Key "crew" so a saved view that showed the old
  // Assigned truck column shows this in its place.
  { key: "crew", label: "Truck", group: "Work", sort: (r, c) => crewName(r.crewId, c).toLowerCase() || null, text: (r, c) => crewName(r.crewId, c),
    cell: (r, c) => { const t = r.crewId ? c.find((x) => x.id === r.crewId) : null; return t ? <><span className="wl-dot" style={{ background: t.color }} />{t.name}</> : null; } },
  { key: "eligible", label: "Eligible from", group: "Window", sort: (r) => r.eligible ?? "", text: (r) => shortDay(r.eligible) },
  { key: "due", label: "Due by", group: "Window", sort: (r) => r.dueBy ?? "9999", text: (r) => shortDay(r.dueBy) },
  { key: "est", label: "Est. hours", group: "Work", num: true, sort: (r) => r.estMinutes, text: (r) => hoursText(r.estMinutes), cell: (r) => <EstHours r={r} /> },
  { key: "sqft", label: "Sq ft", group: "Property", num: true, sort: (r) => r.property.sqFt, text: (r) => (r.property.sqFt ? Math.round(r.property.sqFt).toLocaleString() : "") },
  { key: "price", label: "Price", group: "Work", num: true, sort: (r) => r.totalCents, text: (r) => (r.totalCents ? formatMoney(r.totalCents) : "") },
  { key: "badges", label: "Badges", group: "Window", sort: (r) => r.badges.length, text: (r) => r.badges.map((b) => BADGE_LABELS[b]).join("; "), cell: (r) => <Badges badges={r.badges} /> },
  { key: "customer", label: "Customer", group: "Customer", sort: (r) => r.customer.name.toLowerCase(), text: (r) => r.customer.name, cell: (r) => <Link href={`/customers/${r.customer.id}`}>{r.customer.name}</Link> },
  { key: "number", label: "Work order", group: "Work", sort: (r) => r.number, text: (r) => visitNumber(r.number), cell: (r) => <Link href={`/visits/${r.id}`}>{visitNumber(r.number)}</Link> },
  { key: "title", label: "Title", group: "Work", sort: (r) => r.title.toLowerCase(), text: (r) => r.title },
  { key: "priority", label: "Priority", group: "Window", sort: (r) => PRIORITIES.indexOf(r.priority), text: (r) => PRIORITY_LABELS[r.priority] },
  { key: "waited", label: "Waiting (days)", group: "Window", num: true, sort: (r) => r.waitingDays, text: (r) => String(r.waitingDays) },
  { key: "released", label: "Released", group: "Window", sort: (r) => r.releaseOn ?? "", text: (r) => shortDay(r.releaseOn) },
  { key: "minDays", label: "Min. days since last", group: "Window", num: true, sort: (r) => r.minDaysAfterLast, text: (r) => (r.minDaysAfterLast ? String(r.minDaysAfterLast) : "") },
  { key: "last", label: "Last service", group: "Property", sort: (r) => r.lastServiceOn ?? "", text: (r) => shortDay(r.lastServiceOn) },
  { key: "window", label: "Appointment window", group: "Window", sort: (r) => r.windowStart ?? "", text: (r) => windowText(r.windowStart, r.windowEnd) },
  { key: "city", label: "City", group: "Property", sort: (r) => r.property.city ?? "", text: (r) => r.property.city ?? "" },
  { key: "zip", label: "ZIP", group: "Property", sort: (r) => r.property.zip ?? "", text: (r) => r.property.zip ?? "" },
  { key: "notify", label: "Pre visit notification", group: "Customer", text: (r) => { const b = r.badges.find((x) => x === "text_ahead" || x === "email_ahead" || x === "call_ahead"); return b ? BADGE_LABELS[b] : ""; } },
  { key: "pets", label: "Pets", group: "Property", text: (r) => r.property.pets ?? "" },
  { key: "back", label: "Back on the list because", group: "Window", text: (r) => r.backReason ?? "" },
  { key: "balance", label: "Balance", group: "Customer", num: true, sort: (r) => r.customer.balanceCents ?? 0, text: (r) => (r.customer.balanceCents ? formatMoney(r.customer.balanceCents) : ""),
    cell: (r) => (r.customer.balanceCents ? <Link href={`/customers/${r.customer.id}`} className={r.customer.balanceCents > 0 ? "warn-text" : undefined} title="What this customer owes on invoices that have been sent">{formatMoney(r.customer.balanceCents)}</Link> : <span className="muted">—</span>) },
  { key: "billType", label: "Bill type", group: "Work", sort: (r) => BILL_TYPE_LABELS[r.billing ?? ""] ?? "", text: (r) => BILL_TYPE_LABELS[r.billing ?? ""] ?? "" },
  { key: "payment", label: "Preferred payment", group: "Customer", sort: (r) => PREFERRED_PAYMENT_LABELS[r.property.preferredPayment as PreferredPayment] ?? "", text: (r) => PREFERRED_PAYMENT_LABELS[r.property.preferredPayment as PreferredPayment] ?? "" },
  { key: "source", label: "Source", group: "Customer", sort: (r) => (r.customer.source ?? "").toLowerCase() || null, text: (r) => r.customer.source ?? "" },
];
/** Route stops → Group stops: the route as the server measured it (nothing saved). */
type Sketch = { keys: string[]; totalMeters: number; totalDriveSeconds: number; geometry: [number, number][] | null; measured: string; start: { lat: number; lng: number } | null; end: { lat: number; lng: number } | null; stops: { key: string; located: boolean }[] };
const MANUAL_COLOR = "#2563eb";
const GROUP_COLOR = "#7c3aed";
const driveText = (seconds: number) => { const m = Math.round(seconds / 60); return m >= 60 ? `${Math.floor(m / 60)} h ${m % 60} min` : `${m} min`; };
const SELECT_FIRST = "Select the stops first: click pins on the map, tick rows, or use Group Selection on the map.";

/** Where Route stops works on: the selection (no scope), or one truck's day (a truck's heading on the dispatch board). */
export type RouteScope = { rows: WaitRow[]; date: string; crewId: string | null };
type RouteChoice = "manual" | "group" | "optimize";
/** The Route stops ▾ button and its three choices. */
function RouteMenu({ label, buttonClass, title, busy, onPick }: { label: string; buttonClass: string; title: string; busy: boolean; onPick: (k: RouteChoice) => void }) {
  const [open, setOpen] = useState(false);
  const go = (k: RouteChoice) => { setOpen(false); onPick(k); };
  return (
    <Popover open={open} setOpen={setOpen} label={busy ? "Grouping…" : label} buttonClass={buttonClass} align="right" title={title}>
      <div className="cl-menu" data-route-menu="">
        <button type="button" onClick={() => go("manual")} title="Left-click pins (or tick rows) in the order to visit, right-click one to take it off, then pick the day and truck: they go on in that order">Manual</button>
        <button type="button" onClick={() => go("group")} title="Show the stops as one numbered route on the map, from the shop and back, with the total drive. Nothing is scheduled.">Group stops</button>
        <button type="button" onClick={() => go("optimize")} title="Pick the day and truck: the stops go on in the shortest-drive order">Optimize route</button>
      </div>
    </Popover>
  );
}

/**
 * Route stops ▾, on the waiting list and the dispatch board (the top bar, the bar over the list when rows are ticked,
 * and each truck's heading, where it works on that truck's day):
 * - Manual: left-click pins (or tick rows) in the order to visit, numbered as you go; right-click a numbered pin to
 *   take it off (the ones after it move up one). Then pick the day and truck: Edit work orders opens with "In the
 *   order picked".
 * - Group stops: the stops as one numbered route on the map, from the shop and back, with the total drive. Nothing is
 *   scheduled; Edit work orders afterwards keeps that order.
 * - Optimize route: Edit work orders opens with "Optimize into the route" (shortest drive on the day and truck picked).
 * `rows` is everything that can be picked; the selection's own order is the pick order.
 */
export function useRouteStops(o: {
  rows: WaitRow[]; selected: Set<string>; setSelected: (s: Set<string>) => void; date: string | null; say: (text: string) => void;
  onEdit: (routeOrder: RouteOrder, rows: WaitRow[], at?: { date: string; crewId: string | null }) => void;
}) {
  const [mode, setMode] = useState<"manual" | "group" | null>(null);
  const [sketch, setSketch] = useState<Sketch | null>(null);
  // A truck's day the route was started from (its heading): Edit work orders opens on that day and truck.
  const [at, setAt] = useState<{ date: string; crewId: string | null } | null>(null);
  const act = useAction();
  const byId = useMemo(() => new Map(o.rows.map((r) => [r.id, r])), [o.rows]);
  const ordered = [...o.selected].map((id) => byId.get(id)).filter((r): r is WaitRow => !!r);
  const members = [...o.selected].sort().join(",");
  // A grouped route only stands for the stops it was made from: change the selection and it goes.
  useEffect(() => {
    if (sketch && sketch.keys.map((k) => k.slice(2)).sort().join(",") !== members) { setSketch(null); setMode((m) => (m === "group" ? null : m)); }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [members]);
  const close = () => { setMode(null); setSketch(null); setAt(null); };
  const pick = (k: RouteChoice, scope?: RouteScope) => {
    const where = scope ? { date: scope.date, crewId: scope.crewId } : null;
    const rs = scope ? scope.rows : ordered;
    if (k === "manual") {
      setSketch(null); setAt(where); setMode("manual");
      // From a truck's heading: start from nothing and click that truck's stops in the new order.
      if (scope) o.setSelected(new Set());
      return;
    }
    if (k === "optimize") {
      if (!rs.length) { o.say(scope ? "This truck has no open stops that day." : SELECT_FIRST); return; }
      close(); o.setSelected(new Set(rs.map((r) => r.id))); o.onEdit("optimize", rs, where ?? undefined); return;
    }
    if (rs.length < 2) { o.say(scope ? "This truck needs two or more open stops that day to group." : "Select two or more stops to group: click pins on the map, tick rows, or use Group Selection on the map."); return; }
    const date = scope?.date ?? o.date;
    if (!date) return;
    if (scope) o.setSelected(new Set(rs.map((r) => r.id)));
    void act.run(async () => {
      const s = await api<Sketch>("/dispatch/routes/sketch", { method: "POST", body: { date, keys: rs.map((r) => `v:${r.id}`) } });
      setSketch(s); setAt(where); setMode("group");
      // The selection takes the route's order, so Edit work orders ("In the order picked") keeps it.
      o.setSelected(new Set(s.keys.map((key) => key.slice(2))));
    });
  };
  const place = new Map((mode === "group" && sketch ? sketch.keys.map((k) => k.slice(2)) : ordered.map((r) => r.id)).map((id, i) => [id, i]));
  const pinOf = (r: WaitRow): NumberedPin | null => {
    const i = place.get(r.id);
    return i == null ? null : { label: String(i + 1), color: mode === "group" ? GROUP_COLOR : MANUAL_COLOR };
  };
  const lines = useMemo<MapLine[]>(() => {
    if (mode !== "group" || !sketch) return [];
    const pts: [number, number][] = sketch.geometry ?? [
      ...(sketch.start ? [[sketch.start.lat, sketch.start.lng] as [number, number]] : []),
      ...sketch.keys.map((k) => byId.get(k.slice(2))?.property).filter((p): p is WaitRow["property"] => p?.lat != null && p.lng != null).map((p) => [p.lat!, p.lng!] as [number, number]),
      ...(sketch.end ? [[sketch.end.lat, sketch.end.lng] as [number, number]] : []),
    ];
    return [{ color: GROUP_COLOR, points: pts, dashed: !sketch.geometry }];
  }, [mode, sketch, byId]);
  const list = (rs: WaitRow[]) => `${rs.slice(0, 8).map((r, i) => `${i + 1}. ${r.property.street}`).join(" · ")}${rs.length > 8 ? " …" : ""}`;
  const inRoute = sketch ? sketch.keys.map((k) => byId.get(k.slice(2))).filter((r): r is WaitRow => !!r) : [];
  const unplaced = sketch ? sketch.stops.filter((x) => !x.located).length : 0;
  /** Another Route stops ▾ button: the bar over the list, or a truck's heading (`scope`). */
  const menuFor = (m: { label?: string; buttonClass?: string; scope?: RouteScope }) => (
    <RouteMenu label={m.label ?? "Route stops ▾"} buttonClass={m.buttonClass ?? "btn"} busy={act.busy} onPick={(k) => pick(k, m.scope)}
      title={m.scope ? "Put this truck's stops for the day in order: by hand, grouped into one route, or optimized" : "Put the selected stops in order: by hand, grouped into one route, or optimized"} />
  );
  const banner = mode === "manual" ? (
    <div className="alert ok row wl-route-bar" data-route-mode="manual">
      <span><strong>Manual route:</strong> left-click pins on the map (or tick rows) in the order to visit; right-click a numbered pin to take it off (the ones after it move up one). Zoom in to click single pins. {ordered.length ? <>{ordered.length} picked: {list(ordered)}</> : "None picked yet."}</span>
      <span className="row" style={{ gap: 8 }}>
        <button type="button" className="btn primary" disabled={!ordered.length} onClick={() => { const rs = ordered; const w = at; close(); o.onEdit("picked", rs, w ?? undefined); }}>Pick day and truck</button>
        {ordered.length > 0 && <button type="button" className="btn" onClick={() => o.setSelected(new Set())}>Start over</button>}
        <button type="button" className="linkbtn" onClick={close}>Cancel</button>
      </span>
    </div>
  ) : mode === "group" && sketch ? (
    <div className="alert ok row wl-route-bar" data-route-mode="group">
      <span><strong>Grouped route:</strong> {inRoute.length} stops · {milesText(sketch.totalMeters)} mi · {driveText(sketch.totalDriveSeconds)} drive, from the shop and back{sketch.measured === "estimate" ? " (estimated)" : ""}{unplaced ? `; ${unplaced} with no map location go last` : ""}. Nothing is scheduled. {list(inRoute)}</span>
      <span className="row" style={{ gap: 8 }}>
        <button type="button" className="btn primary" onClick={() => { const rs = inRoute; const w = at; close(); o.onEdit("picked", rs, w ?? undefined); }}>Edit work orders</button>
        <button type="button" className="linkbtn" onClick={close}>Clear</button>
      </span>
    </div>
  ) : null;
  // Manual: a left-click on a pin adds it to the route, a right-click takes it off.
  const mapPick = mode === "manual" ? {
    add: (ids: string[]) => o.setSelected(new Set([...o.selected, ...ids])),
    remove: (ids: string[]) => o.setSelected(new Set([...o.selected].filter((id) => !ids.includes(id)))),
  } : undefined;
  return { menu: menuFor({}), menuFor, banner, error: act.error, pinOf: mode ? pinOf : undefined, pinKey: `${mode ?? ""}|${[...place.keys()].join(",")}`, lines, mapPick, active: !!mode };
}

/** How a work order is billed, as the Bill type column says it. */
export const BILL_TYPE_LABELS: Record<string, string> = { invoice: "Invoice", level: "Level billing", none: "Don't invoice" };
export const DEFAULT_WL_COLUMNS = ["property", "service", "mc", "crew", "eligible", "due", "est", "sqft", "price", "badges"];
const colByKey = new Map(WL_COLUMNS.map((c) => [c.key, c]));

/**
 * A column for each custom field the company added to properties ("Turf type", "Irrigation") and to customers: the
 * waiting list can show any of them. Crewdesk's own property fields (lawn sizes) already have columns.
 */
export function customColumns(propertyFields: CustomFieldDef[], customerFields: CustomFieldDef[]): WCol[] {
  const make = (f: CustomFieldDef, key: string, group: string, of: (r: WaitRow) => CustomValues | undefined): WCol => ({
    key, label: f.name, group, num: f.type === "integer" || f.type === "decimal",
    sort: (r) => { const v = of(r)?.[f.id]; return v == null || v === "" ? null : typeof v === "boolean" ? (v ? 1 : 0) : typeof v === "number" ? v : String(v).toLowerCase(); },
    text: (r) => formatCustomValue(f, of(r)?.[f.id]),
  });
  return [
    ...propertyFields.filter((f) => !f.builtin).map((f) => make(f, `pf:${f.id}`, "Property fields", (r) => r.property.custom)),
    ...customerFields.map((f) => make(f, `cf:${f.id}`, "Customer fields", (r) => r.customer.custom)),
  ];
}
/** Every waiting list column: Crewdesk's own, then the company's property and customer custom fields. */
export function useWaitColumns(): WCol[] {
  const property = useCustomFields("property"), customer = useCustomFields("customer");
  return useMemo(() => [...WL_COLUMNS, ...customColumns(property.data ?? [], customer.data ?? [])], [property.data, customer.data]);
}
const byKeyOf = (all?: WCol[]) => (all && all !== WL_COLUMNS ? new Map(all.map((c) => [c.key, c])) : colByKey);

export function sortRows(rows: WaitRow[], sort: WaitView["sort"], all?: WCol[], crews: Crew[] = []) {
  const col = sort ? byKeyOf(all).get(sort.key) : undefined;
  const key = col?.sort ?? ((r: WaitRow) => r.dueBy ?? "9999");
  const dir = sort?.dir === "desc" ? -1 : 1;
  return [...rows].sort((a, b) => {
    const x = key(a, crews), y = key(b, crews);
    if (x == null && y == null) return 0;
    if (x == null) return 1;
    if (y == null) return -1;
    const c = typeof x === "number" && typeof y === "number" ? x - y : String(x).localeCompare(String(y), undefined, { numeric: true });
    return c * dir || (a.eligible ?? "").localeCompare(b.eligible ?? "");
  });
}

/** Columns: the shown ones in order (drag to reorder; Property always first), then the rest to add. */
export function Columns({ shown, onChange, all = WL_COLUMNS, defaults = DEFAULT_WL_COLUMNS }: { shown: string[]; onChange: (keys: string[]) => void; all?: { key: string; label: string }[]; defaults?: string[] }) {
  const [open, setOpen] = useState(false);
  const colByKey = new Map(all.map((c) => [c.key, c]));
  const rest = all.filter((c) => !shown.includes(c.key));
  return (
    <Popover open={open} setOpen={setOpen} label={<><Icon name="list" size={14} /> Columns</>} className="cl-pop-wide" align="right">
      <div className="stack cl-columns">
        <div className="row" style={{ justifyContent: "space-between" }}><span><strong>Shown, in order</strong> <span className="muted cl-drag-hint">drag to reorder</span></span><button type="button" className="linkbtn" onClick={() => onChange(defaults)}>Reset</button></div>
        {/* Property always stays first. */}
        <ColumnOrder keys={shown.filter((k) => colByKey.has(k))} name={(k) => colByKey.get(k)!.label} fixed={shown[0] === "property" ? 1 : 0} onChange={onChange} />
        <div className="cl-addcols">
          {/* Side by side, a few to a line, so the whole box fits on the screen. */}
          {!!rest.length && (
            <div>
              <div className="todo-label">Add a column</div>
              {rest.map((c) => <button key={c.key} type="button" className="cl-addcol" onClick={() => onChange([...shown, c.key])}><Icon name="plus" size={12} /> {c.label}</button>)}
            </div>
          )}
          {!rest.length && <p className="muted" style={{ margin: 0 }}>Every column is shown.</p>}
        </div>
      </div>
    </Popover>
  );
}

/* ───────────── Map ───────────── */

/** `codes`: the map code areas shaded under the pins (on unless switched off). */
type MapPrefs = { height: number; collapsed: boolean; codes?: boolean };
/** A numbered pin: a stop on a crew's route, in the crew's color. */
export type NumberedPin = { label: string; color: string; dim?: boolean };
export type MapLine = { color: string; points: [number, number][]; dashed?: boolean };
/**
 * A pin per service (colored by service, red ring when its window is closing or missed), grouped
 * into numbered circles when close together. Click pins to select; "Group Selection" draws a box
 * that ticks every pin inside it, and the box stays to be resized or moved.
 *
 * The dispatch board uses the same map with `pinOf`: those rows become numbered pins in their crew's
 * color, `lines` draw each route, `flag` marks the shop, and `ghosts` (waiting-list services) show gray.
 */
export function WaitMap({ rows, colors, selected, onToggle, onSelect, onSelection, fitKey, unmapped, pinOf, pinKey, pick, lines, flag, ghosts, legend, prefsKey = "wl-map", children }: {
  rows: WaitRow[]; colors: Map<string, string>; selected: Set<string>; onToggle: (ids: string[]) => void; onSelect: (ids: string[]) => void;
  /** The whole selection, replaced: lets the selection box untick what it no longer holds. Without it the box only adds. */
  onSelection?: (ids: string[]) => void; fitKey: string; unmapped: number;
  pinOf?: (r: WaitRow) => NumberedPin | null; /** Changes when the numbering does (Route stops), so the pins are drawn again. */ pinKey?: string;
  /** Route stops → Manual: a left-click on a pin adds it to the route, a right-click takes it off. */
  pick?: { add: (ids: string[]) => void; remove: (ids: string[]) => void }; lines?: MapLine[]; flag?: { lat: number; lng: number; label: string } | null; ghosts?: WaitRow[]; legend?: ReactNode; prefsKey?: string; children?: ReactNode;
}) {
  const [prefs, setPrefs] = useState<MapPrefs>(() => readLocal(prefsKey, { height: 0, collapsed: false }));
  const [full, setFull] = useState(false);
  const [boxMode, setBoxMode] = useState(false);
  // A box is on the map, to be adjusted.
  const [boxed, setBoxed] = useState(false);
  const [zoom, setZoom] = useState(0);
  const el = useRef<HTMLDivElement>(null);
  const wrap = useRef<HTMLDivElement>(null);
  const L = useRef<typeof import("leaflet") | null>(null);
  const map = useRef<import("leaflet").Map | null>(null);
  const layer = useRef<import("leaflet").LayerGroup | null>(null);
  const codeLayer = useRef<import("leaflet").LayerGroup | null>(null);
  const [ready, setReady] = useState(false);
  const save = (p: MapPrefs) => { setPrefs(p); writeLocal(prefsKey, p); };
  // The map code areas (Settings → Map Codes), shaded under the pins; a button switches them off and on.
  const codeList = useApi<{ codes: { id: string }[] }>("/map-codes/summary");
  const hasCodes = !!codeList.data?.codes.length;
  const showCodes = hasCodes && prefs.codes !== false && !prefs.collapsed;
  const outlines = useApi<{ codes: MapCodeShape[] }>(showCodes ? "/map-codes" : null);
  const height = prefs.height || (typeof window !== "undefined" ? Math.max(280, Math.round(window.innerHeight * 0.45)) : 400);
  const mapped = rows.filter((r) => r.property.lat != null && r.property.lng != null);
  const ghostRows = (ghosts ?? []).filter((r) => r.property.lat != null && r.property.lng != null);
  const ghostIds = useMemo(() => new Set(ghostRows.map((r) => r.id)), [ghostRows]);

  // The map itself (made once while shown).
  useEffect(() => {
    if (prefs.collapsed || !el.current) return;
    let cancelled = false;
    import("leaflet").then((Lf) => {
      if (cancelled || !el.current) return;
      L.current = Lf;
      const m = Lf.map(el.current, { boxZoom: false, zoomControl: true });
      Lf.tileLayer("https://tile.openstreetmap.org/{z}/{x}/{y}.png", { maxZoom: 19, attribution: "© OpenStreetMap contributors" }).addTo(m);
      m.setView([35.22, -97.44], 11);
      // A pane of their own under the pins, so the areas never cover a pin or catch its click.
      m.createPane("mapCodes").style.zIndex = "350";
      codeLayer.current = Lf.layerGroup().addTo(m);
      layer.current = Lf.layerGroup().addTo(m);
      m.on("zoomend", () => setZoom(m.getZoom()));
      map.current = m;
      setReady(true);
      setZoom(m.getZoom());
    });
    return () => { cancelled = true; map.current?.remove(); map.current = null; layer.current = null; codeLayer.current = null; setReady(false); };
  }, [prefs.collapsed]);

  // The map code areas: each outline in its colour, dashed, with its code in the middle.
  useEffect(() => {
    const Lf = L.current, g = codeLayer.current;
    if (!ready || !Lf || !g) return;
    g.clearLayers();
    if (!showCodes) return;
    for (const c of outlines.data?.codes ?? []) {
      if (!c.outline.length) continue;
      Lf.polygon(c.outline, { pane: "mapCodes", color: c.color, weight: 2, dashArray: "6 4", fillColor: c.color, fillOpacity: 0.09, interactive: false })
        .bindTooltip(c.code.replace(/[&<>"]/g, ""), { permanent: true, direction: "center", className: "mc-map-label", pane: "mapCodes" })
        .addTo(g);
    }
  }, [ready, showCodes, outlines.data]);

  // Zoom to what's on the list when the filters change (gray waiting-list pins don't pull the view away).
  useEffect(() => {
    const m = map.current, Lf = L.current;
    const pts: [number, number][] = [...mapped.map((r) => [r.property.lat!, r.property.lng!] as [number, number]), ...(flag && mapped.length ? [[flag.lat, flag.lng] as [number, number]] : [])];
    const all = pts.length ? pts : ghostRows.map((r) => [r.property.lat!, r.property.lng!] as [number, number]);
    if (!ready || !m || !Lf || !all.length) return;
    const b = Lf.latLngBounds(all);
    if (all.length === 1) m.setView(b.getCenter(), 16); else m.fitBounds(b, { padding: [30, 30], maxZoom: 16 });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ready, fitKey]);

  // Pins and groups, redrawn when the rows, selection or zoom change.
  useEffect(() => {
    const m = map.current, Lf = L.current, g = layer.current;
    if (!ready || !m || !Lf || !g) return;
    g.clearLayers();
    const z = m.getZoom();
    const esc = (t: string) => t.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!);
    for (const l of lines ?? []) if (l.points.length > 1) Lf.polyline(l.points, { color: l.color, weight: 3, opacity: 0.85, dashArray: l.dashed ? "6 8" : undefined, interactive: false }).addTo(g);
    if (flag) {
      Lf.marker([flag.lat, flag.lng], { icon: Lf.divIcon({ className: "", iconSize: [26, 26], iconAnchor: [13, 13], html: `<div class="wl-shop" aria-hidden="true">⌂</div>` }), keyboard: false, zIndexOffset: -200 }).bindTooltip(flag.label).addTo(g);
    }
    // A click on a pin: ticks it (or, while routing by hand, adds it to the route). A right-click takes it off the route.
    const tap = (ids: string[]) => (pick ? pick.add(ids) : onToggle(ids));
    const untap = (ids: string[]) => (e: { originalEvent: Event }) => { if (!pick) return; Lf.DomEvent.preventDefault(e.originalEvent); pick.remove(ids); };
    // Stops on a route: one numbered pin each, in the crew's color (ones at the same spot share a pin, with the first number).
    const numbered = pinOf ? mapped.filter((r) => pinOf(r)) : [];
    const spots = new Map<string, WaitRow[]>();
    for (const r of numbered) { const k = `${r.property.lat},${r.property.lng}`; spots.set(k, [...(spots.get(k) ?? []), r]); }
    for (const rs of spots.values()) {
      const pins = rs.map((r) => pinOf!(r)!);
      const first = pins[0];
      const picked = rs.some((r) => selected.has(r.id));
      const closing = rs.some((r) => r.badges.includes("closing") || r.badges.includes("missed"));
      const label = pins.map((p) => p.label).filter(Boolean).sort((a, b) => (Number(a) || 0) - (Number(b) || 0))[0] ?? "";
      const icon = Lf.divIcon({ className: "", iconSize: [22, 22], iconAnchor: [11, 11], html: `<div class="wl-pin${picked ? " picked" : ""}${first.dim ? " dim" : ""}${closing ? " closing" : ""}${label.length > 2 ? " wide" : ""}" style="background:${first.color}">${esc(label)}</div>` });
      Lf.marker([rs[0].property.lat!, rs[0].property.lng!], { icon, keyboard: true, zIndexOffset: picked ? 400 : 100, title: rs.map((r) => r.property.street).join(", ") })
        .bindTooltip(rs.map((r) => `${r.property.street} · ${r.service.name}${r.estMinutes ? ` · ${hoursText(r.estMinutes)} h` : ""}`).join("<br>"))
        .on("click", () => tap(rs.map((r) => r.id)))
        .on("contextmenu", untap(rs.map((r) => r.id)))
        .addTo(g);
    }
    // Everything else groups into numbered circles when close together.
    const loose = [...mapped.filter((r) => !numbered.includes(r)), ...ghostRows];
    const cells = new Map<string, WaitRow[]>();
    for (const r of loose) {
      const p = m.project([r.property.lat!, r.property.lng!], z);
      const k = `${ghostIds.has(r.id) ? "g" : ""}${z >= 17 ? `${r.property.lat},${r.property.lng}` : `${Math.floor(p.x / 48)}:${Math.floor(p.y / 48)}`}`;
      cells.set(k, [...(cells.get(k) ?? []), r]);
    }
    for (const rs of cells.values()) {
      const lat = rs.reduce((a, r) => a + r.property.lat!, 0) / rs.length;
      const lng = rs.reduce((a, r) => a + r.property.lng!, 0) / rs.length;
      const picked = rs.filter((r) => selected.has(r.id)).length;
      const closing = rs.some((r) => r.badges.includes("closing") || r.badges.includes("missed"));
      const ghost = ghostIds.has(rs[0].id);
      if (rs.length === 1) {
        const r = rs[0];
        if (picked) Lf.circleMarker([lat, lng], { radius: 10, color: "#111827", weight: 2.5, fill: false, interactive: false }).addTo(g);
        Lf.circleMarker([lat, lng], { radius: ghost ? 5 : 6, fillColor: ghost ? "#94a3b8" : colors.get(serviceKey(r)) ?? "#2563eb", fillOpacity: ghost ? 0.85 : 0.95, color: closing ? "#dc2626" : "#ffffff", weight: closing ? (ghost ? 3 : 4) : 2 })
          .bindTooltip(`${ghost ? "Waiting list: " : ""}${r.property.street} · ${r.service.name}${r.dueBy ? ` · due ${shortDay(r.dueBy)}` : ""}${r.estMinutes ? ` · ${hoursText(r.estMinutes)} h` : ""}`)
          .on("click", () => tap([r.id]))
          .on("contextmenu", untap([r.id]))
          .addTo(g);
        continue;
      }
      const sameSpot = rs.every((r) => r.property.lat === rs[0].property.lat && r.property.lng === rs[0].property.lng);
      const size = rs.length < 10 ? 24 : rs.length < 100 ? 30 : 36;
      const icon = Lf.divIcon({
        className: "", iconSize: [size, size],
        html: `<div class="wl-cluster${ghost ? " ghost" : ""}${picked ? " picked" : ""}${closing ? " closing" : ""}" style="width:${size}px;height:${size}px">${rs.length}${picked ? `<small>${picked}✓</small>` : ""}</div>`,
      });
      Lf.marker([lat, lng], { icon, keyboard: true, zIndexOffset: ghost ? -100 : 0, title: `${rs.length} ${ghost ? "waiting " : ""}services${picked ? `, ${picked} selected` : ""}` })
        .on("click", () => {
          if (sameSpot || z >= 17) tap(rs.map((r) => r.id));
          else m.fitBounds(Lf.latLngBounds(rs.map((r) => [r.property.lat!, r.property.lng!] as [number, number])), { padding: [40, 40], maxZoom: 18 });
        })
        .addTo(g);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ready, rows, ghosts, lines, flag, selected, zoom, colors, pinKey]);

  // What the selection box works from, kept fresh without the box being drawn again.
  const live = useRef({ pins: [] as WaitRow[], selected, onSelect, onSelection });
  live.current = { pins: [...mapped, ...ghostRows], selected, onSelect, onSelection };

  // Group Selection: drag a box on the map to tick every pin inside. The shape then stays to be adjusted:
  // drag a corner to move it, or pull a side's middle dot out to add a corner there (a point, like a
  // triangle, rather than moving the whole side); double-click a corner to take it out. Drag inside the
  // shape to move it. The ticks follow. Around it the map drags as usual. Done (or Esc) takes it away and
  // leaves the ticks.
  useEffect(() => {
    const m = map.current, Lf = L.current, box = el.current;
    if (!ready || !m || !Lf || !box || !boxMode) return;
    type LL = import("leaflet").LatLng;
    type Pt = [number, number];
    let shape: import("leaflet").Polygon | null = null;
    /** The shape's corners, in order around it. */
    let pts: Pt[] = [];
    let corners: import("leaflet").Marker[] = [];
    let mids: import("leaflet").Marker[] = [];
    let owned = new Set<string>();                       // the pins the shape itself ticked
    let frame = 0;
    let drawing: { from: LL; x: number; y: number } | null = null;
    let moving: { from: LL; pts: Pt[] } | null = null;
    m.dragging.disable();
    m.doubleClickZoom.disable();
    box.style.cursor = "crosshair";
    const at = (e: PointerEvent) => m.mouseEventToLatLng(e as unknown as MouseEvent);

    /** Whether a spot is inside the shape (counting crossings of a line from it, sides as straight on the map). */
    const holds = (lat: number, lng: number) => {
      let yes = false;
      for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
        const [yi, xi] = pts[i], [yj, xj] = pts[j];
        if ((yi > lat) !== (yj > lat) && lng < ((xj - xi) * (lat - yi)) / (yj - yi) + xi) yes = !yes;
      }
      return yes;
    };
    /** Tick what the shape holds now; untick what it had ticked and no longer holds. Ticks made by hand are left alone. */
    const apply = () => {
      frame = 0;
      if (!shape || pts.length < 3) return;
      const inside = live.current.pins.filter((r) => holds(r.property.lat!, r.property.lng!)).map((r) => r.id);
      const now = live.current.selected;
      const next = new Set([...now].filter((id) => !owned.has(id)));
      const mine = new Set<string>();
      for (const id of inside) { if (owned.has(id) || !now.has(id)) mine.add(id); next.add(id); }
      owned = mine;
      if (next.size === now.size && [...next].every((id) => now.has(id))) return;
      live.current.selected = next;
      if (live.current.onSelection) live.current.onSelection([...next]); else live.current.onSelect(inside);
    };
    const soon = () => { if (!frame) frame = requestAnimationFrame(apply); };
    const redraw = () => shape?.setLatLngs(pts);
    const middle = (i: number): Pt => { const a = pts[i], b = pts[(i + 1) % pts.length]; return [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2]; };
    const ll = (h: import("leaflet").Marker): Pt => { const p = h.getLatLng(); return [p.lat, p.lng]; };
    /** Every handle where it belongs (all but the one being dragged). */
    const place = (skip?: import("leaflet").Marker) => {
      corners.forEach((h, i) => { if (h !== skip) h.setLatLng(pts[i]); });
      mids.forEach((h, i) => { if (h !== skip) h.setLatLng(middle(i)); });
    };
    const clearHandles = () => { corners.forEach((h) => h.remove()); mids.forEach((h) => h.remove()); corners = []; mids = []; };
    /** A handle on each corner (drag it; double-click takes it out), and a dot in the middle of each side to pull a new corner out of. */
    const addHandles = () => {
      clearHandles();
      corners = pts.map((p, i) => {
        const h = Lf.marker(p, {
          draggable: true, keyboard: false, zIndexOffset: 2000, title: pts.length > 3 ? "Drag to move this corner. Double-click to take it out." : "Drag to move this corner",
          icon: Lf.divIcon({ className: "wl-sel-grab corner", iconSize: [26, 26], iconAnchor: [13, 13], html: `<span class="wl-sel-handle"></span>` }),
        }).addTo(m);
        h.on("drag", () => { pts[i] = ll(h); redraw(); place(h); soon(); });
        h.on("dragend", () => { place(); soon(); });
        h.on("dblclick", (e) => {
          Lf.DomEvent.stop(e);
          if (pts.length <= 3) return;
          pts.splice(i, 1);
          redraw(); addHandles(); soon();
        });
        return h;
      });
      mids = pts.map((_, i) => {
        const h = Lf.marker(middle(i), {
          draggable: true, keyboard: false, zIndexOffset: 1900, title: "Drag to pull out a new corner here",
          icon: Lf.divIcon({ className: "wl-sel-grab mid", iconSize: [22, 22], iconAnchor: [11, 11], html: `<span class="wl-sel-mid"></span>` }),
        }).addTo(m);
        // Pulling it out puts a new corner in the side, between the two it joins; the rest of the side stays put.
        h.on("dragstart", () => { pts.splice(i + 1, 0, ll(h)); });
        h.on("drag", () => { pts[i + 1] = ll(h); redraw(); soon(); });
        h.on("dragend", () => { redraw(); addHandles(); soon(); });
        return h;
      });
    };

    // Pins, the shape's own handles and the map's buttons keep their own clicks and drags.
    const theirs = (t: EventTarget | null) => !!(t as HTMLElement | null)?.closest?.(".leaflet-control, .leaflet-marker-icon");
    const down = (e: PointerEvent) => {
      if (e.button > 0 || theirs(e.target)) return;
      const p = at(e);
      if (shape && !drawing) {
        // Inside the shape: move it. Outside: the map drags as usual.
        if (!holds(p.lat, p.lng)) return;
        m.dragging.disable();
        moving = { from: p, pts: pts.map((x) => [...x] as Pt) };
      } else {
        drawing = { from: p, x: e.clientX, y: e.clientY };
        pts = [[p.lat, p.lng], [p.lat, p.lng], [p.lat, p.lng], [p.lat, p.lng]];
        shape = Lf.polygon(pts, { color: "#111827", weight: 1.5, dashArray: "5 4", fillOpacity: 0.08, className: "wl-sel-box" }).addTo(m);
      }
      box.setPointerCapture(e.pointerId);
    };
    const move = (e: PointerEvent) => {
      if (drawing && shape) {
        // While drawing it's a box: the corner you started from and the one under the pointer.
        const a = drawing.from, b = at(e);
        pts = [[a.lat, a.lng], [a.lat, b.lng], [b.lat, b.lng], [b.lat, a.lng]];
        redraw(); soon();
        return;
      }
      if (!moving || !shape) return;
      const p = at(e), dLat = p.lat - moving.from.lat, dLng = p.lng - moving.from.lng;
      pts = moving.pts.map(([lat, lng]) => [lat + dLat, lng + dLng] as Pt);
      redraw(); place(); soon();
    };
    const up = (e: PointerEvent) => {
      if (moving) { moving = null; m.dragging.enable(); soon(); return; }
      if (!drawing || !shape) return;
      const click = Math.hypot(e.clientX - drawing.x, e.clientY - drawing.y) < 6;
      drawing = null;
      // A click isn't a box: wait for a drag.
      if (click) { shape.remove(); shape = null; pts = []; return; }
      // The shape stays to be adjusted, and the map drags again around it.
      m.dragging.enable();
      box.style.cursor = "";
      addHandles();
      setBoxed(true);
      soon();
    };
    const esc = (e: KeyboardEvent) => { if (e.key === "Escape") setBoxMode(false); };
    box.addEventListener("pointerdown", down, true);
    box.addEventListener("pointermove", move);
    box.addEventListener("pointerup", up);
    box.addEventListener("pointercancel", up);
    document.addEventListener("keydown", esc);
    return () => {
      box.removeEventListener("pointerdown", down, true); box.removeEventListener("pointermove", move); box.removeEventListener("pointerup", up); box.removeEventListener("pointercancel", up);
      document.removeEventListener("keydown", esc);
      if (frame) cancelAnimationFrame(frame);
      shape?.remove(); clearHandles();
      m.dragging.enable(); m.doubleClickZoom.enable(); box.style.cursor = "";
      setBoxed(false);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ready, boxMode]);

  // Full screen: Esc leaves; the map re-measures after any size change.
  useEffect(() => {
    if (!full) return;
    const esc = (e: KeyboardEvent) => { if (e.key === "Escape") setFull(false); };
    document.addEventListener("keydown", esc);
    return () => document.removeEventListener("keydown", esc);
  }, [full]);
  useEffect(() => { const t = setTimeout(() => map.current?.invalidateSize(), 60); return () => clearTimeout(t); }, [full, height]);

  // Drag the bottom edge to resize.
  const startResize = (e: React.PointerEvent) => {
    const y0 = e.clientY, h0 = height;
    const mv = (ev: PointerEvent) => setPrefs((p) => ({ ...p, height: Math.max(200, Math.min(window.innerHeight - 120, h0 + ev.clientY - y0)) }));
    const done = () => { window.removeEventListener("pointermove", mv); window.removeEventListener("pointerup", done); setPrefs((p) => { writeLocal(prefsKey, p); return p; }); };
    window.addEventListener("pointermove", mv);
    window.addEventListener("pointerup", done);
  };

  const services = [...colors.entries()].filter(([k]) => rows.some((r) => serviceKey(r) === k));
  return (
    <div className={`card wl-map-card${full ? " wl-map-full" : ""}`} ref={wrap}>
      <div className="wl-map-bar">
        <strong>Map</strong>
        {boxMode
          ? <span className="muted" role="status">{boxed ? "Drag a corner to move it, or a side's middle dot to pull out a new corner. Double-click a corner to take it out; drag inside to move it all. The ticks follow." : "Drag a box around the pins you want."}</span>
          : <span className="muted">{mapped.length} on the map{unmapped ? ` · ${unmapped} without a map location` : ""}</span>}
        <span className="row" style={{ gap: 6, marginLeft: "auto" }}>
          {children}
          {!prefs.collapsed && (
            <button type="button" className={`btn sm${boxMode ? " primary" : ""}`} aria-pressed={boxMode} onClick={() => setBoxMode(!boxMode)}
              title={boxMode && boxed ? "Take the shape off the map. What it ticked stays ticked." : "Drag a box on the map to tick every pin inside it. It stays so you can shape it: drag a corner, pull a side's middle dot out to add a corner, or drag inside to move it."}>
              {!boxMode ? "Group Selection" : boxed ? "Done" : "Drag on the map…"}
            </button>
          )}
          {hasCodes && !prefs.collapsed && (
            <button type="button" className={`btn sm${showCodes ? " on" : ""}`} aria-pressed={showCodes} onClick={() => save({ ...prefs, codes: !showCodes })}
              title={showCodes ? "Hide the map code areas" : "Shade the map code areas under the pins"}>Map Codes</button>
          )}
          {!prefs.collapsed && <button type="button" className="btn sm" onClick={() => setFull(!full)} aria-pressed={full}>{full ? "Exit full screen" : "Full screen"}</button>}
          {!full && <button type="button" className="btn sm" onClick={() => { setBoxMode(false); save({ ...prefs, collapsed: !prefs.collapsed }); }} aria-expanded={!prefs.collapsed}>{prefs.collapsed ? "Show map" : "Hide map"}</button>}
        </span>
      </div>
      {!prefs.collapsed && (
        <>
          <div ref={el} className="wl-map" style={{ height: full ? undefined : height }} />
          {!full && <div className="wl-resize" role="separator" aria-label="Drag to resize the map" onPointerDown={startResize} />}
          <div className="wl-legend muted">
            {legend ?? services.map(([k, c]) => <span key={k}><span className="wl-dot" style={{ background: c }} />{rows.find((r) => serviceKey(r) === k)?.service.name}</span>)}
            <span><span className="wl-dot wl-dot-closing" />Red ring: closing or missed</span>
            <span><span className="wl-dot wl-dot-picked" />Selected</span>
          </div>
        </>
      )}
    </div>
  );
}

/* ───────────── Workload strip ───────────── */

/**
 * Hours booked per crew each day of the week (on site plus the drive on their route) against their
 * day; click a day to schedule the selection into it. On the dispatch board `day` is the day shown:
 * it's highlighted, and the strip keeps its week in view.
 */
export function WorkloadStrip({ today, selectedMinutes, onPick, reloadKey, day, start, hint }: { today: string; selectedMinutes: number; onPick: (date: string, crewId: string | null) => void; reloadKey: number; day?: string; start?: string; hint?: string }) {
  const [from, setFrom] = useState(start ?? (day && day < today ? day : today));
  // Follow the day being looked at when it leaves the week shown (or the week the board shows).
  useEffect(() => { if (start) setFrom(start); else if (day && (day < from || day > plusDays(from, 6))) setFrom(day); }, [day, start]); // eslint-disable-line react-hooks/exhaustive-deps
  const w = useApi<Workload>(`/waitlist/workload?from=${from}&days=7&k=${reloadKey}`);
  const d = w.data;
  const past = day !== undefined || start !== undefined;
  return (
    <div className="card wl-work">
      <div className="wl-map-bar">
        <strong>Workload</strong>
        <span className="muted">Hours booked (on site + drive) against each truck&apos;s day{selectedMinutes ? ` · click a day to schedule the selected (${hoursText(selectedMinutes)} h)` : hint ? ` · ${hint}` : ""}</span>
        <span className="row" style={{ gap: 4, marginLeft: "auto" }}>
          <button type="button" className="btn sm" aria-label="Previous week" disabled={!past && from <= today} onClick={() => setFrom(!past && plusDays(from, -7) < today ? today : plusDays(from, -7))}>‹</button>
          <button type="button" className="btn sm" onClick={() => setFrom(today)} disabled={from === today}>This week</button>
          {/* Jump to any date: the strip starts on it. */}
          <input type="date" className="sm" value={from} min={past ? undefined : today} aria-label="Jump to a date" title="Show the week starting on this day" style={{ width: "auto", padding: "2px 6px" }}
            onChange={(e) => { const d = e.target.value; if (/^\d{4}-\d{2}-\d{2}$/.test(d)) setFrom(!past && d < today ? today : d); }} />
          <button type="button" className="btn sm" aria-label="Next week" onClick={() => setFrom(plusDays(from, 7))}>›</button>
        </span>
      </div>
      <ErrorBox error={w.error} />
      {d && (
        <div className="wl-work-scroll">
          <table className="wl-work-grid">
            <thead>
              <tr>
                <th />
                {d.dates.map((x) => (
                  <th key={x} className={[d.holidays[x] ? "holiday" : "", x === day ? "wl-on" : ""].filter(Boolean).join(" ") || undefined} aria-current={x === day ? "date" : undefined}>
                    <button type="button" className="cl-sort" onClick={() => onPick(x, null)} title={selectedMinutes ? "Schedule the selected on this day" : day ? "Show this day" : "Pick this day"}>{dayLabel(x)}</button>
                    {d.holidays[x] && <div className="wl-hol">{d.holidays[x]}</div>}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {d.crews.filter((c) => c.id || c.days.some((x) => x.count)).map((c) => (
                <tr key={c.id ?? "none"}>
                  <th scope="row"><span className="wl-dot" style={{ background: c.color }} />{c.name}{c.dailyHours ? <span className="muted"> · {c.dailyHours} h</span> : null}</th>
                  {c.days.map((x, i) => {
                    const total = Math.round((x.hours + (x.drive ?? 0)) * 10) / 10;
                    // With someone off, the crew's day is what's left of it.
                    const cap = x.off?.length ? x.availableHours ?? c.dailyHours : c.dailyHours;
                    const pct = cap ? Math.min(100, (total / cap) * 100) : x.off?.length && total > 0 ? 100 : 0;
                    const over = cap != null && (cap > 0 ? total > cap : total > 0);
                    const away = x.off?.length ? offWords(x.off, c.dailyHours) : "";
                    return (
                      <td key={i} className={[d.holidays[d.dates[i]] ? "holiday" : "", d.dates[i] === day ? "wl-on" : ""].filter(Boolean).join(" ") || undefined}>
                        <button type="button" className="wl-day" onClick={() => onPick(d.dates[i], c.id)} title={`${x.count} work order${x.count === 1 ? "" : "s"}: ${x.hours} h on site${x.drive ? ` + ${x.drive} h drive = ${total} h` : ""}${cap != null ? ` of ${cap} h` : ""}${away ? `. ${away} (approved time off)${c.dailyHours != null && cap !== c.dailyHours ? `, so their day is ${cap} h, not ${c.dailyHours}` : ""}` : ""}`}>
                          <span className={over ? "bad-text" : undefined}>{total}{cap != null ? ` / ${cap}` : ""} h</span>
                          {cap != null ? <span className="wl-bar"><span style={{ width: `${pct}%`, background: over ? "var(--bad)" : c.color }} /></span> : <span className="muted wl-count">{x.count} booked</span>}
                          {away && <span className="wl-off" data-time-off>{x.off!.length === 1 ? `${x.off![0].name.split(" ")[0]} off` : `${x.off!.length} off`}</span>}
                        </button>
                      </td>
                    );
                  })}
                </tr>
              ))}
            </tbody>
          </table>
          {d.crews.length === 1 && <p className="muted" style={{ margin: "6px 0 0" }}>No trucks yet. <Link href="/crews">Add trucks</Link> (with their hours per day) to see each one&apos;s day here.</p>}
        </div>
      )}
    </div>
  );
}

/* ───────────── Edit work orders ───────────── */

type EditPreview = { crew: string; capacityHours: number; addsMinutes: number; addsDriveSeconds: number; beforeMinutes: number; afterMinutes: number; driveSeconds: number; stops: number; measured: "road" | "estimate" | "traffic"; late: { name: string; at: number; windowEnd: string }[] };
const KEEP = "keep";

/**
 * Edit work orders (the window from the plan): moves the selection to the dispatch board in one step,
 * with the date, the truck or crew, the appointment window and where they go in the route, or back
 * to the waiting list with why. Options: the crew as each property's preferred crew, and a heads-up
 * by each customer's preference. On the waiting list there's nothing to send back, so only the
 * board half shows.
 */
/**
 * The Pre Visit Notification's message when work is put on a day: a menu of Crewdesk's prebuilt messages, and the
 * text as the first customer would get it (the company's own wording, filled in with this work order and day).
 */
function PrevisitPicker({ message, setMessage, date, windowStart, windowEnd, first }: {
  message: PrevisitMessage; setMessage: (m: PrevisitMessage) => void; date: string; windowStart: string; windowEnd: string;
  first: WaitRow | undefined;
}) {
  const list = useApi<{ company: string; messages: { key: PrevisitMessage; label: string; text: string }[] }>("/dispatch/edit/messages");
  const chosen = list.data?.messages.find((m) => m.key === message);
  const day = date ? new Date(`${date}T12:00:00Z`).toLocaleDateString("en-US", { weekday: "long", month: "long", day: "numeric", year: "numeric", timeZone: "UTC" }) : SAMPLE_TEMPLATE_VARS.EVENT_DATE;
  const text = chosen && list.data ? fillTags(chosen.text, {
    ...SAMPLE_TEMPLATE_VARS, COMPANY_NAME: list.data.company, EVENT_DATE: day, EVENT_CHANGE_REASON: PREVISIT_WEATHER_REASON,
    ...(first ? { EVENT_SERVICE: first.service.name.toLowerCase(), EVENT_PROPERTY_STREET: first.property.street, CUSTOMER_FIRST_NAME: first.customer.name.split(" ")[0] } : {}),
    ...(windowStart ? { EVENT_ARRIVAL_WINDOW: arrivalWindowText({ windowStart, windowEnd: windowEnd || null }) } : {}),
    ...(first?.date ? { EVENT_PREVIOUS_DATE: new Date(`${first.date}T12:00:00Z`).toLocaleDateString("en-US", { weekday: "long", month: "long", day: "numeric", year: "numeric", timeZone: "UTC" }) } : {}),
  }) : null;
  return (
    <div className="stack" style={{ gap: 4, margin: "0 0 0 24px" }} data-previsit="">
      <label style={{ maxWidth: 360 }}>Message
        <select value={message} onChange={(e) => setMessage(e.target.value as PrevisitMessage)}>
          {PREVISIT_MESSAGES.map((m) => <option key={m.key} value={m.key}>{m.label}</option>)}
        </select>
      </label>
      {text && <p className="muted" style={{ margin: 0, fontSize: 13 }} data-previsit-text="">The text{first ? ` to ${first.customer.name}` : ""}: “{text}”</p>}
    </div>
  );
}

export function EditWorkOrders({ rows, crews, today, initial, onClose, onDone, board }: {
  rows: WaitRow[]; crews: Crew[]; today: string; initial?: { date?: string; crewId?: string | null; to?: "board" | "waitlist"; routeOrder?: RouteOrder };
  onClose: () => void; onDone: (message: string) => void; board?: boolean;
}) {
  const common = rows.every((r) => r.preferredCrewId && r.preferredCrewId === rows[0].preferredCrewId) ? rows[0].preferredCrewId : null;
  const scheduled = rows.filter((r) => r.date);
  const sameCrew = rows.length > 0 && rows.every((r) => r.crewId === rows[0].crewId) ? rows[0].crewId : undefined;
  const [to, setTo] = useState<"board" | "waitlist">(initial?.to ?? "board");
  const [date, setDate] = useState(initial?.date ?? (scheduled.length && scheduled.every((r) => r.date === scheduled[0].date) ? scheduled[0].date! : today));
  // On the board, work orders keep the crew they have unless one is picked.
  const [crewId, setCrewId] = useState<string>(initial?.crewId !== undefined ? initial.crewId ?? "" : scheduled.length ? (sameCrew !== undefined ? sameCrew ?? "" : KEEP) : common ?? "");
  const [windowStart, setWindowStart] = useState("");
  const [windowEnd, setWindowEnd] = useState("");
  // Until one is picked: work that's moving is optimized into the crew's route; work that stays where it is keeps its order.
  const [routePick, setRouteOrder] = useState<RouteOrder | null>(initial?.routeOrder ?? null);
  const [makePreferred, setMakePreferred] = useState(false);
  // "Also move their later services": what follows each one (its series' later work orders, its package's later rounds) moves by as many days.
  const [moveLater, setMoveLater] = useState(false);
  const [notify, setNotify] = useState(rows.some((r) => r.badges.includes("text_ahead") || r.badges.includes("email_ahead") || r.badges.includes("call_ahead")));
  /** Pending dispatch: on the board for the office only; nothing goes to techs or customers until the day is confirmed. */
  const [pending, setPending] = useState(false);
  const previsit = useApi<{ sendAt: string; sweepAt: string; quiet: { start: string; end: string } }>("/previsit/settings");
  /** Of the ones already on a day, how many customers were told about it (they hear about the move right away). */
  const movingTold = rows.filter((r) => r.date && r.notifiedFor === r.date).length;
  const [earlyReason, setEarlyReason] = useState("");
  // Pre Visit Notification when it's put on a day: which prebuilt message goes (their words are Resources → Templates).
  const [message, setMessage] = useState<PrevisitMessage>("scheduled");
  const [reason, setReason] = useState<(typeof BACK_REASONS)[number]>("rain");
  const [note, setNote] = useState("");
  const act = useAction();
  const w = useApi<Workload>(date ? `/waitlist/workload?from=${date}&days=1` : null);
  const t = totalsOf(rows);
  const aCrew = crewId && crewId !== KEEP ? crewId : "";
  const routeOrder: RouteOrder = routePick ?? (rows.some((r) => r.date !== date || (crewId !== KEEP && (crewId || null) !== r.crewId)) ? "optimize" : "keep");
  const [fit, setFit] = useState<EditPreview | null>(null);
  // What it would do to that crew's day: the drive it adds, how full the day gets, and anyone reached after their window.
  useEffect(() => {
    setFit(null);
    if (to !== "board" || !aCrew || !date || !rows.length) return;
    let live = true;
    const timer = setTimeout(() => {
      api<EditPreview>("/dispatch/edit/preview", { method: "POST", body: { visitIds: rows.map((r) => r.id), date, crewId: aCrew, routeOrder } }).then((p) => { if (live) setFit(p); }).catch(() => {});
    }, 200);
    return () => { live = false; clearTimeout(timer); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [to, aCrew, date, routeOrder]);
  const moving = rows.filter((r) => r.date !== date);
  // The ones with something after them: part of a recurring series or a package, and changing day (or going past their window).
  const followed = to === "board" ? moving.filter((r) => (r.seriesId || r.propertyPackageId) && (r.date || (r.dueBy && date > r.dueBy))) : [];
  const needCard = to === "board" ? moving.filter((r) => r.needsCard) : [];
  const early = to === "board" ? moving.filter((r) => r.eligible && date < r.eligible) : [];
  const missed = to === "board" ? rows.filter((r) => r.dueBy && date > r.dueBy) : [];
  // Done ones stay put; a started one (or a skipped one) can move to another day.
  const closed = rows.filter((r) => r.status === "completed");
  const restarted = to === "board" ? moving.filter((r) => r.status === "on_site") : [];
  const reopened = to === "board" ? moving.filter((r) => r.status === "skipped") : [];
  // The tick box to make the truck picked the properties' assigned truck: only for ones that don't have it already.
  const notAssigned = aCrew ? [...new Map(rows.filter((r) => r.preferredCrewId !== aCrew).map((r) => [r.property.id, r])).values()] : [];
  const properties = new Set(rows.map((r) => r.property.id)).size;
  const lane = w.data?.crews.find((c) => (c.id ?? "") === aCrew);
  const holiday = w.data?.holidays[date];
  // Someone on the crew picked has approved time off that day.
  const awayThen = lane?.days[0]?.off?.length ? { words: offWords(lane.days[0].off, lane.dailyHours), left: lane.days[0].availableHours ?? null } : null;
  const hear = to === "board" ? moving : scheduled;
  const toText = hear.filter((r) => r.badges.includes("text_ahead")).length;
  const toEmail = hear.filter((r) => r.badges.includes("email_ahead")).length;
  const toCall = hear.filter((r) => r.badges.includes("call_ahead")).length;
  // Tenants and other property contacts ticked for service notifications hear too.
  const toContacts = hear.reduce((n, r) => n + (r.property.notifyContacts ?? 0), 0);
  const windows = rows.filter((r) => r.windowStart && windowStart && windowStart < r.windowStart);
  const capacity = fit?.capacityHours ?? lane?.dailyHours ?? null;
  const afterHours = fit ? Math.round((fit.afterMinutes / 60) * 10) / 10 : null;
  const over = capacity != null && afterHours != null && afterHours > capacity + 0.04;

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    act.run(async () => {
      const body = to === "waitlist"
        ? { visitIds: scheduled.map((x) => x.id), to, reason, note }
        : { visitIds: rows.map((x) => x.id), to, date, ...(crewId === KEEP ? {} : { crewId: crewId || null }), ...(windowStart ? { windowStart, windowEnd: windowEnd || null } : {}), routeOrder, makePreferred: makePreferred && !!aCrew && notAssigned.length > 0, pending, message, earlyReason: early.length ? earlyReason : null, moveLater: moveLater && followed.length > 0 };
      const r = await api<{ to: "board" | "waitlist"; moved: number; scheduled: number; early: number; later?: number; queued?: number } & Told>("/dispatch/edit", { method: "POST", body });
      const where = dayLabel(date, { weekday: "long", month: "short", day: "numeric" });
      const parts = [r.to === "waitlist" ? `${r.moved} back on the waiting list (${BACK_REASON_LABELS[reason].toLowerCase()}).`
        : scheduled.length === rows.length ? `Updated ${r.scheduled} for ${where}${aCrew ? ` (${crewName(aCrew, crews)})` : ""}.`
        : `Scheduled ${r.scheduled} for ${where}${aCrew ? ` (${crewName(aCrew, crews)})` : ""}.`];
      if (r.later) parts.push(`${r.later} later service${r.later === 1 ? "" : "s"} moved by as many days.`);
      if (r.queued) parts.push(`${r.queued} customer${r.queued === 1 ? " who'd" : "s who'd"} been told about the day ${r.queued === 1 ? "hears" : "hear"} the change:`, ...(toldParts(r).length ? toldParts(r) : ["held for quiet hours; it goes out when they end."]));
      else if (r.to === "board") parts.push("Customers who asked hear the evening before.");
      onDone(parts.join(" "));
    });
  };

  return (
    <div className="cal-modal-backdrop" onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <form className="cal-modal card stack wl-edit" role="dialog" aria-label="Edit work orders" onSubmit={submit}>
        <div className="row" style={{ justifyContent: "space-between" }}>
          <h2 style={{ margin: 0 }}>Edit {rows.length} Work Order{rows.length === 1 ? "" : "s"}</h2>
          <button type="button" className="btn sm" onClick={onClose} aria-label="Close"><Icon name="close" size={14} /></button>
        </div>
        <p className="muted" style={{ margin: 0 }}>{totalsText(t)}</p>
        {board && scheduled.length > 0 && (
          <div className="wl-moveto" role="group" aria-label="Move to">
            <span className="muted">Move to</span>
            <span className="wl-seg">
              <button type="button" aria-pressed={to === "board"} className={to === "board" ? "on" : ""} onClick={() => setTo("board")}>Dispatch board</button>
              <button type="button" aria-pressed={to === "waitlist"} className={to === "waitlist" ? "on" : ""} onClick={() => setTo("waitlist")}>Waiting list</button>
            </span>
          </div>
        )}
        {closed.length > 0 && <div className="alert bad">{closed.length} of these {closed.length === 1 ? "is" : "are"} already done: {closed.slice(0, 5).map((r) => r.property.street).join(", ")}{closed.length > 5 ? "…" : ""}. Unselect {closed.length === 1 ? "it" : "them"} first.</div>}
        {restarted.length > 0 && <div className="alert warn" data-restarted>{restarted.length === 1 ? "This one was started" : `${restarted.length} of these were started`} and {restarted.length === 1 ? "isn't" : "aren't"} finished: on {dayLabel(date)} {restarted.length === 1 ? "it goes" : "they go"} back to not started, keeping the time already worked.</div>}
        {reopened.length > 0 && <div className="alert warn">{reopened.length === 1 ? "This one was skipped" : `${reopened.length} of these were skipped`}: {reopened.length === 1 ? "it's" : "they're"} re-opened on {dayLabel(date)}.</div>}
        {to === "waitlist" ? (
          <>
            <div className="formgrid">
              <label>Why<select value={reason} onChange={(e) => setReason(e.target.value as (typeof BACK_REASONS)[number])}>{BACK_REASONS.map((r) => <option key={r} value={r}>{BACK_REASON_LABELS[r]}</option>)}</select></label>
              <label>Note (optional)<input value={note} maxLength={300} onChange={(e) => setNote(e.target.value)} placeholder="Gusts over 20 mph" /></label>
            </div>
            <p className="muted wl-adds" style={{ margin: 0 }}>{scheduled.length} go{scheduled.length === 1 ? "es" : ""} back to the waiting list and come{scheduled.length === 1 ? "s" : ""} off {scheduled.length === 1 ? "its route" : "their routes"}. Who does {scheduled.length === 1 ? "it" : "them"} stays the same, and the reason shows on the waiting list.</p>
          </>
        ) : (
          <>
            {needCard.length > 0 && (
              <div className="alert bad">
                <strong>Needs a card on file:</strong> {[...new Set(needCard.map((r) => r.customer.name))].join(", ")}. Add a card on their customer page, or turn the requirement off for them there, then schedule. Or unselect them.
              </div>
            )}
            <div className="formgrid">
              <label>Date *<input type="date" required min={today} value={date} onChange={(e) => setDate(e.target.value)} /></label>
              <label>Assign to Truck
                <select value={crewId} onChange={(e) => setCrewId(e.target.value)}>
                  {scheduled.length > 0 && <option value={KEEP}>Keep each one&apos;s truck</option>}
                  <option value="">No truck yet</option>
                  {crews.map((c) => <option key={c.id} value={c.id}>{c.name}{c.id === common ? " (assigned truck)" : ""}</option>)}
                </select>
              </label>
              <label>Appointment window from<TimeField value={windowStart} onChange={(v) => setWindowStart(v)} /><span className="muted wl-sub">Left empty, each keeps its own.</span></label>
              {windowStart ? <label>Until (optional)<TimeField min={windowStart} value={windowEnd} onChange={(v) => setWindowEnd(v)} /></label> : null}
              {crewId !== "" && (
                <label>Route order
                  <select value={routeOrder} onChange={(e) => setRouteOrder(e.target.value as RouteOrder)}>{ROUTE_ORDERS.map((o) => <option key={o} value={o}>{ROUTE_ORDER_LABELS[o]}</option>)}</select>
                </label>
              )}
            </div>
            {crewId !== "" && routeOrder === "picked" && rows.length > 1 && <p className="muted wl-sub" style={{ margin: 0 }} data-picked-order>After the truck&apos;s other stops, in this order: {rows.map((r, i) => `${i + 1}. ${r.property.street}`).join(" · ")}</p>}
            {aCrew ? (
              <p className={`wl-adds${over ? " bad-text" : " muted"}`} style={{ margin: 0 }}>
                {fit ? (
                  <>
                    {fit.addsMinutes || fit.addsDriveSeconds ? <>Adds {hoursText(fit.addsMinutes)} h on site{routeOrder !== "keep" ? ` + ${Math.round(fit.addsDriveSeconds / 60)} min drive` : ""}. </> : <>Already on this truck&apos;s day. </>}
                    <strong>{fit.crew} {dayLabel(date, { weekday: "short", month: "short", day: "numeric" })}: {afterHours} of {fit.capacityHours} h</strong>{over ? " — over their day." : "."}
                    {routeOrder === "keep" ? " They'll have no place in the route until you order them." : fit.measured === "estimate" ? " Drive times are estimates." : ""}
                  </>
                ) : <>Working out how it fits {crewName(aCrew, crews)}&apos;s day…</>}
              </p>
            ) : <p className="muted wl-adds" style={{ margin: 0 }}>{crewId === KEEP ? `Each keeps the truck it's on now${moving.length ? `; ${hoursText(totalsOf(moving).minutes)} h moves to ${dayLabel(date)}` : ""}.` : `${hoursText(t.minutes)} h on site. Pick a truck to see how it fits their day.`}</p>}
            {fit && fit.late.length > 0 && <div className="alert warn">Reached after their time window: {fit.late.slice(0, 6).map((l) => `${l.name} (about ${clock12(l.at)}, wanted by ${time12(l.windowEnd)})`).join("; ")}{fit.late.length > 6 ? "…" : ""}.</div>}
            {holiday && <div className="alert warn">{dayLabel(date)} is a holiday ({holiday}).</div>}
            {awayThen && <div className="alert warn" data-time-off-note>{awayThen.words} on {dayLabel(date)} (approved time off){awayThen.left != null ? `: ${lane!.name} has ${awayThen.left} h that day` : ""}.</div>}
            {missed.length > 0 && <div className="alert warn">{missed.length} will be after {missed.length === 1 ? "its" : "their"} due-by date.</div>}
            {windows.length > 0 && <div className="alert warn">{windows.length} already {windows.length === 1 ? "has" : "have"} a later appointment window; this replaces it.</div>}
            {early.length > 0 && (
              <div className="alert warn stack" style={{ gap: 6 }}>
                <span>{early.length === 1 ? "This isn't" : `${early.length} aren't`} eligible until later (minimum days since the last service): {early.slice(0, 5).map((r) => `${r.property.street} (${shortDay(r.eligible)})`).join(", ")}{early.length > 5 ? "…" : ""}.</span>
                <label>Why it&apos;s OK to do {early.length === 1 ? "it" : "them"} sooner *<input required value={earlyReason} maxLength={300} onChange={(e) => setEarlyReason(e.target.value)} placeholder="Customer asked; label allows 14 days…" /></label>
              </div>
            )}
          </>
        )}
        <div className="stack" style={{ gap: 4 }}>
          {followed.length > 0 && (
            <label className="check" data-move-later title="A later one that's on the schedule changes its date; one still waiting keeps waiting, with its window (eligible from, due by) moved. Ones already started or done aren't touched">
              <input type="checkbox" checked={moveLater} onChange={(e) => setMoveLater(e.target.checked)} /> Also move their later services by as many days
              <span className="muted"> ({followed.length} of these {followed.length === 1 ? "is" : "are"} part of a package or a recurring series)</span>
            </label>
          )}
          {to === "board" && notAssigned.length > 0 && (
            <label className="check" data-make-assigned title="A property's assigned truck is the one its new work orders, packages and recurring visits get by default (Property Info → Assigned truck). Ticking this changes it; leaving it unticked only changes the truck for these work orders.">
              <input type="checkbox" checked={makePreferred} onChange={(e) => setMakePreferred(e.target.checked)} /> Also make {crewName(aCrew, crews)} the assigned truck for {properties === 1 ? "this property" : notAssigned.length === properties ? "these properties" : `${notAssigned.length} of these properties`}
              <span className="muted"> (the truck their future work goes to by default{notAssigned.some((r) => r.preferredCrewId) ? `; now ${[...new Set(notAssigned.filter((r) => r.preferredCrewId).map((r) => crewName(r.preferredCrewId!, crews)))].join(", ")}` : "; none yet"})</span>
            </label>
          )}
          {to === "board" ? (<>
            <label className="check" title="Puts them on the day for the office only: techs don't see them on their phones or route sheets, no notice goes to the customer, and no “before a work order” automation runs, until you confirm the day on the dispatch board (Confirm pending)."><input type="checkbox" checked={pending} onChange={(e) => setPending(e.target.checked)} /> Pending dispatch (hold off techs and automations until confirmed)</label>
            <p className="muted" style={{ margin: "-2px 0 0", fontSize: 12 }} data-wording="">
              {moving.length && movingTold ? `${movingTold} of these ${moving.length === 1 ? "was" : "were"} already told about ${moving.length === 1 ? "its" : "their"} day: ${movingTold === 1 ? "that customer hears" : "those customers hear"} it moved right away (outside quiet hours). ` : ""}
              Everyone else who asked hears the evening before{previsit.data ? ` (${fmtClock(previsit.data.sendAt)}, Settings → Pre visit notifications)` : ""}, or from Send now on the dispatch board.
            </p>
          </>) : (
            <p className="muted" style={{ margin: "-2px 0 0", fontSize: 12 }}>{movingTold ? `${movingTold} of these ${movingTold === 1 ? "customer was" : "customers were"} already told about the day: ${movingTold === 1 ? "they hear" : "they hear"} it's put off, the way each asked (outside quiet hours).` : "None of these customers had been told about the day yet, so nothing is sent."}</p>
          )}
          {to === "board" && !pending && movingTold > 0 && <PrevisitPicker message={message} setMessage={setMessage} date={date} windowStart={windowStart} windowEnd={windowEnd} first={moving[0] ?? rows[0]} />}
        </div>
        <ErrorBox error={act.error} />
        <div className="row">
          <button className="btn primary" disabled={act.busy || needCard.length > 0 || closed.length > 0 || !rows.length || (to === "waitlist" && !scheduled.length)}>{to === "waitlist" ? `Move ${scheduled.length} to the waiting list` : scheduled.length === rows.length ? `Update ${rows.length}` : `Schedule ${rows.length}`}</button>
          <button type="button" className="btn" onClick={onClose}>Cancel</button>
        </div>
      </form>
    </div>
  );
}

/** Puts a scheduled work order back on the waiting list, with the reason (rain, no access…). */
export function BackToWaitlist({ visitId, onDone }: { visitId: string; onDone: () => void }) {
  const [open, setOpen] = useState(false);
  const [reason, setReason] = useState<(typeof BACK_REASONS)[number]>("rain");
  const [note, setNote] = useState("");
  const act = useAction();
  if (!open) return <button type="button" className="btn" onClick={() => setOpen(true)}>Back to waiting list</button>;
  return (
    <form className="stack" style={{ gap: 6 }} onSubmit={(e) => { e.preventDefault(); act.run(async () => { await api("/waitlist/back", { method: "POST", body: { visitIds: [visitId], reason, note } }); setOpen(false); onDone(); }); }}>
      <div className="formgrid">
        <label>Why<select value={reason} onChange={(e) => setReason(e.target.value as typeof reason)}>{BACK_REASONS.map((r) => <option key={r} value={r}>{BACK_REASON_LABELS[r]}</option>)}</select></label>
        <label>Note (optional)<input value={note} maxLength={300} onChange={(e) => setNote(e.target.value)} placeholder="Storms all afternoon" /></label>
      </div>
      <div className="row">
        <button className="btn primary" disabled={act.busy}>Move it back</button>
        <button type="button" className="btn" onClick={() => setOpen(false)}>Cancel</button>
      </div>
      <ErrorBox error={act.error} />
    </form>
  );
}

/** Who was told about a change of day, as the server reports it. */
export type Told = { texted: number; notTexted: number; emailed: number; notEmailed: number; toCall: string[] };
/** That report in sentences: "Texted 3.", "Emailed 2.", who couldn't be reached and who to call. */
/** "15:00" → "3:00 PM". */
export const fmtClock = (t: string) => { const [h, m] = t.split(":").map(Number); return `${((h + 11) % 12) + 1}:${String(m).padStart(2, "0")} ${h < 12 ? "AM" : "PM"}`; };

export function toldParts(r: Told): string[] {
  const parts: string[] = [];
  if (r.texted) parts.push(`Texted ${r.texted}.`);
  if (r.emailed) parts.push(`Emailed ${r.emailed}.`);
  if (r.notTexted) parts.push(`${r.notTexted} want a text but it wasn't sent (texting isn't connected, they have no mobile number, or they replied STOP).`);
  if (r.notEmailed) parts.push(`${r.notEmailed} want an email but it wasn't sent (no email address on file, or email isn't set up).`);
  if (r.toCall.length) parts.push(`Call ahead: ${r.toCall.join(", ")}.`);
  return parts;
}

/* ───────────── Preferences (customer and property pages) ───────────── */

/**
 * "Don't require a card on file" as a switch. Turning it on opens a box for the reason, and it only
 * takes effect once the reason is saved; turning it off requires a card again straight away.
 */
export function CardExemptToggle({ what, on, reason, placeholder, busy, exempting, setExempting, draft, setDraft, onSave, label }: {
  what: "customer" | "property"; on: boolean; reason: string; placeholder: string; busy: boolean;
  exempting: boolean; setExempting: (b: boolean) => void; draft: string; setDraft: (s: string) => void; onSave: (on: boolean) => void;
  /** Shorter words beside the switch, where a title above already says it's about the card on file. */
  label?: string;
}) {
  return (
    <div className="stack card-exempt" style={{ gap: 6 }} aria-label="Card on file">
      <label className="switch" title={on ? "Turn off to require a card or bank account on file again" : "Turn on to schedule work here without a card or bank account on file; you'll be asked why"}>
        <input type="checkbox" role="switch" checked={on || exempting} disabled={busy} onChange={(e) => {
          if (on) onSave(false);
          else { setExempting(e.target.checked); if (!e.target.checked) setDraft(""); }
        }} />
        <strong style={{ fontWeight: 500 }}>{label ?? <>Don&apos;t require a card on file for this {what}</>}</strong>
      </label>
      {on && <div className="muted">Reason: {reason || "none given"}</div>}
      {!on && exempting && (
        <form className="row" style={{ gap: 6 }} onSubmit={(e) => { e.preventDefault(); if (draft.trim()) onSave(true); }}>
          <input aria-label="Reason" required autoFocus value={draft} maxLength={300} onChange={(e) => setDraft(e.target.value)} placeholder={placeholder} style={{ flex: 1, minWidth: 160 }} />
          <button className="btn sm primary" disabled={busy || !draft.trim()}>Save reason</button><button type="button" className="btn sm" onClick={() => { setExempting(false); setDraft(""); }}>Cancel</button>
        </form>
      )}
    </div>
  );
}

/**
 * Settings: the share of one tech's time a stop takes with two techs on it (budgeted hours), with the running figure
 * from the company's own stops beside it (refreshed every few minutes while the page is open).
 */
type CrewPeriod = { key: string; label: string; percent: number | null; stops: number };
export function TwoTechCard() {
  const learned = useApi<{ periods: CrewPeriod[]; current: number }>("/waitlist/crew-factor");
  const [draft, setDraft] = useState<string | null>(null);
  const act = useAction();
  const { reload } = learned;
  useEffect(() => {
    const t = setInterval(() => reload(), 5 * 60_000);
    return () => clearInterval(t);
  }, [reload]);
  if (!learned.data) return <ErrorBox error={learned.error} />;
  const d = learned.data;
  const value = draft ?? String(d.current);
  const save = (pct: number) => act.run(async () => {
    const r = await api<{ twoTechPercent: number }>("/waitlist/settings", { method: "PUT", body: { twoTechPercent: pct } });
    learned.setData({ ...d, current: r.twoTechPercent });
    setDraft(null);
  });
  const any = d.periods.some((p) => p.stops > 0);
  return (
    <div className="card stack">
      <h2 style={{ margin: 0 }}>Two Techs on One Stop</h2>
      <p className="muted" style={{ margin: 0 }}>
        A second tech doesn&apos;t halve the time on a property, but it shortens it. Budgeted hours count every stop in one tech&apos;s
        minutes and give a work order with two techs on it this share of one tech&apos;s time (three or more count as two).
        At 60%, a yard one tech does in 40 minutes is planned at 24 for two, and a 24-minute two-tech stop counts as 40 for one.
      </p>
      <div className="row" style={{ gap: 8, alignItems: "end" }}>
        <label>Two techs take<span className="row nowrap" style={{ gap: 4 }}><input inputMode="numeric" style={{ width: 70 }} aria-label="Two techs take this percent of one tech's time" value={value} onChange={(e) => setDraft(e.target.value.replace(/\D/g, "").slice(0, 3))} />% of one tech&apos;s time</span></label>
        <button type="button" className="btn primary" disabled={act.busy || draft == null || Number(draft) === d.current} onClick={() => save(Number(draft))}>Save</button>
      </div>
      <div className="stack" style={{ gap: 6 }}>
        <strong>What two techs are actually taking</strong>
        {any ? (
          <table className="two-tech-table">
            <tbody>
              {d.periods.map((p) => (
                <tr key={p.key}>
                  <th scope="row">{p.label}</th>
                  <td className="num"><strong>{p.percent != null ? `${p.percent}%` : "—"}</strong></td>
                  <td className="muted">{p.stops} two-tech stop{p.stops === 1 ? "" : "s"}{p.percent == null ? " (too few for a figure yet)" : ""}</td>
                  <td>{p.percent != null && p.percent !== d.current && <button type="button" className="btn" disabled={act.busy} onClick={() => save(p.percent!)}>Use {p.percent}%</button>}</td>
                </tr>
              ))}
            </tbody>
          </table>
        ) : <p className="muted" style={{ margin: 0 }}>No two-tech stops to compare yet. The figures show here as they&apos;re completed.</p>}
        <p className="muted" style={{ margin: 0, fontSize: 13 }}>
          Each two-tech stop is compared with what one tech takes there: that property&apos;s own one-tech times for the same services,
          or else its lawn size, adjusted by how your one-tech stops compare with their lawn-size estimates. The middle figure is shown,
          so one odd stop doesn&apos;t swing it. Side-by-side stops and stops with three or more techs are left out. It updates as stops are
          completed; your setting only changes when you save it.
        </p>
      </div>
      <ErrorBox error={act.error} />
    </div>
  );
}

/* ───────────── The list ───────────── */

export function WaitTable({ rows, crews, columns, sort, onSort, selected, setSelected, limit, onMore, all, widths, onWidths }: {
  rows: WaitRow[]; crews: Crew[]; columns: string[]; sort: WaitView["sort"]; onSort: (key: string) => void;
  selected: Set<string>; setSelected: (s: Set<string>) => void; limit: number; onMore: () => void;
  /** Every column there is (custom fields included); left out, Crewdesk's own. */
  all?: WCol[];
  /** Given with `onWidths`, the columns can be dragged wider or narrower by the edge of their heading. */
  widths?: Record<string, number>; onWidths?: (w: Record<string, number>) => void;
}) {
  const cols = columns.map((k) => byKeyOf(all).get(k)).filter((c): c is WCol => !!c);
  // The width being dragged, shown as it moves and kept when the mouse is let go.
  const [live, setLive] = useState<{ key: string; px: number } | null>(null);
  const widthOf = (key: string) => (live?.key === key ? live.px : widths?.[key]);
  const sized = (key: string) => { const px = widthOf(key); return px ? { width: px, minWidth: px, maxWidth: px } : undefined; };
  const startResize = (key: string, e: React.MouseEvent<HTMLSpanElement>) => {
    if (!onWidths) return;
    e.preventDefault(); e.stopPropagation();
    const th = e.currentTarget.closest("th") as HTMLElement | null;
    const from = e.clientX, was = th?.getBoundingClientRect().width ?? widths?.[key] ?? 120;
    const at = (x: number) => Math.min(COLUMN_WIDTH_MAX, Math.max(COLUMN_WIDTH_MIN, Math.round(was + x - from)));
    const move = (m: MouseEvent) => setLive({ key, px: at(m.clientX) });
    const up = (m: MouseEvent) => {
      window.removeEventListener("mousemove", move); window.removeEventListener("mouseup", up);
      document.body.classList.remove("wl-resizing");
      setLive(null);
      if (Math.abs(m.clientX - from) > 2) onWidths({ ...(widths ?? {}), [key]: at(m.clientX) });
    };
    document.body.classList.add("wl-resizing");
    window.addEventListener("mousemove", move); window.addEventListener("mouseup", up);
  };
  const resetWidth = (key: string) => { if (!onWidths || !widths?.[key]) return; const next = { ...widths }; delete next[key]; onWidths(next); };
  const t = totalsOf(rows);
  const allOn = rows.length > 0 && rows.every((r) => selected.has(r.id));
  const toggle = (id: string) => { const n = new Set(selected); if (n.has(id)) n.delete(id); else n.add(id); setSelected(n); };
  const total = (k: string) => (k === "est" ? `${hoursText(t.minutes)}` : k === "sqft" ? Math.round(t.sqFt).toLocaleString() : k === "price" ? formatMoney(t.cents) : "");
  return (
    <div className="table-wrap wl-table-wrap">
      <table className="cl-table wl-table">
        <thead>
          <tr>
            <th className="cl-check"><input type="checkbox" aria-label="Select all shown" checked={allOn} onChange={() => setSelected(allOn ? new Set([...selected].filter((id) => !rows.some((r) => r.id === id))) : new Set([...selected, ...rows.map((r) => r.id)]))} /></th>
            {cols.map((c) => (
              <th key={c.key} data-col={c.key} className={`${c.num ? "num" : ""}${widthOf(c.key) ? " wl-sized" : ""}`.trim() || undefined} style={sized(c.key)} aria-sort={sort?.key === c.key ? (sort.dir === "asc" ? "ascending" : "descending") : undefined}>
                {c.sort ? <button type="button" className="cl-sort" onClick={() => onSort(c.key)}>{c.label}{sort?.key === c.key ? (sort.dir === "asc" ? " ▲" : " ▼") : ""}</button> : c.label}
                {onWidths && <span className="wl-resize" role="separator" aria-orientation="vertical" aria-label={`Width of the ${c.label} column`} title="Drag to make this column wider or narrower. Double-click to set it back." onMouseDown={(e) => startResize(c.key, e)} onDoubleClick={() => resetWidth(c.key)} />}
              </th>
            ))}
          </tr>
          <tr className="wl-totals">
            <td />
            {cols.map((c, i) => <td key={c.key} className={c.num ? "num" : undefined}>{i === 0 ? <strong>{rows.length} shown</strong> : <strong>{total(c.key)}</strong>}</td>)}
          </tr>
        </thead>
        <tbody>
          {rows.slice(0, limit).map((r) => (
            <tr key={r.id} className={selected.has(r.id) ? "picked" : undefined}>
              <td className="cl-check"><input type="checkbox" aria-label={`Select ${r.property.street}, ${r.service.name}`} checked={selected.has(r.id)} onChange={() => toggle(r.id)} /></td>
              {cols.map((c) => <td key={c.key} className={`${c.num ? "num" : ""}${widthOf(c.key) ? " wl-sized" : ""}`.trim() || undefined} style={sized(c.key)}>{c.cell ? c.cell(r, crews) : c.text(r, crews) || <span className="muted">—</span>}</td>)}
            </tr>
          ))}
        </tbody>
      </table>
      {rows.length > limit && <div className="cl-pager"><span className="muted">Showing {limit} of {rows.length}</span><button type="button" className="btn" onClick={onMore}>Show more</button></div>}
    </div>
  );
}

/** Hours, count and dollars of the selection, by crew and by service. */
export function SelectionBreakdown({ rows, crews }: { rows: WaitRow[]; crews: Crew[] }) {
  const [open, setOpen] = useState(false);
  const by = (k: (r: WaitRow) => string) => {
    const m = new Map<string, WaitRow[]>();
    for (const r of rows) m.set(k(r), [...(m.get(k(r)) ?? []), r]);
    return [...m.entries()].sort((a, b) => a[0].localeCompare(b[0]));
  };
  const table = (title: string, groups: [string, WaitRow[]][]) => (
    <div>
      <div className="todo-label">{title}</div>
      <table className="wl-break">
        <tbody>{groups.map(([name, rs]) => { const t = totalsOf(rs); return <tr key={name}><td>{name}</td><td className="num">{t.count}</td><td className="num">{hoursText(t.minutes)} h</td><td className="num">{formatMoney(t.cents)}</td></tr>; })}</tbody>
      </table>
    </div>
  );
  return (
    <Popover open={open} setOpen={setOpen} buttonClass="linkbtn" label="By truck and service" className="cl-pop-wide">
      <div className="stack" style={{ gap: 10 }}>
        {table("By assigned truck", by((r) => crewName(r.preferredCrewId, crews) || "No assigned truck"))}
        {table("By service", by((r) => r.service.name))}
      </div>
    </Popover>
  );
}

const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!);
/** The sheet Print makes: the work orders given, with the columns on screen, a line of totals and room to write. */
export function printSheet(rows: WaitRow[], columns: string[], crews: Crew[], o: { title: string; sub: string; all?: WCol[] }): string {
  const cols = columns.map((k) => byKeyOf(o.all).get(k)).filter((c): c is WCol => !!c);
  const t = totalsOf(rows);
  const cell = (c: WCol, r: WaitRow) => (c.key === "property" ? `<strong>${esc(r.property.street)}</strong><br><span class="sub">${esc([r.customer.name, r.property.city].filter(Boolean).join(" · "))}</span>` : esc(c.text(r, crews)));
  return `<!doctype html><html><head><meta charset="utf-8"><title>${esc(o.title)}</title><style>
    body { font: 12px/1.35 system-ui, -apple-system, "Segoe UI", sans-serif; color: #111; margin: 24px; }
    h1 { font-size: 18px; margin: 0 0 2px; } p { margin: 0 0 12px; color: #444; }
    table { border-collapse: collapse; width: 100%; } th, td { border-bottom: 1px solid #bbb; padding: 5px 6px; text-align: left; vertical-align: top; }
    th { border-bottom: 2px solid #111; font-size: 11px; text-transform: uppercase; letter-spacing: .03em; } .num { text-align: right; white-space: nowrap; }
    .sub { color: #555; } .box { width: 18px; } .box span { display: inline-block; width: 11px; height: 11px; border: 1px solid #111; }
    tfoot td { border-top: 2px solid #111; border-bottom: 0; font-weight: 600; } tr { page-break-inside: avoid; }
    @page { margin: 12mm; }
  </style></head><body>
  <h1>${esc(o.title)}</h1><p>${esc(o.sub)}</p>
  <table><thead><tr><th class="box"></th>${cols.map((c) => `<th class="${c.num ? "num" : ""}">${esc(c.label)}</th>`).join("")}</tr></thead>
  <tbody>${rows.map((r) => `<tr><td class="box"><span></span></td>${cols.map((c) => `<td class="${c.num ? "num" : ""}">${cell(c, r)}</td>`).join("")}</tr>`).join("")}</tbody>
  <tfoot><tr><td></td>${cols.map((c, i) => `<td class="${c.num ? "num" : ""}">${i === 0 ? `${rows.length} work order${rows.length === 1 ? "" : "s"}` : c.key === "est" ? esc(hoursText(t.minutes)) : c.key === "sqft" ? Math.round(t.sqFt).toLocaleString() : c.key === "price" ? esc(formatMoney(t.cents)) : ""}</td>`).join("")}</tr></tfoot></table>
  </body></html>`;
}
/** Opens the sheet in a window of its own and asks the browser to print it. Says false when the browser blocked the window. */
export function printRows(rows: WaitRow[], columns: string[], crews: Crew[], o: { title: string; sub: string; all?: WCol[] }): boolean {
  const win = window.open("", "_blank", "width=1000,height=800");
  if (!win) return false;
  win.document.open(); win.document.write(printSheet(rows, columns, crews, o)); win.document.close();
  win.focus();
  // The page is drawn before the print box opens.
  setTimeout(() => { try { win.print(); } catch { /* the window was closed */ } }, 150);
  return true;
}

/** Ready-made views. */
export const BUILT_IN_WAIT_VIEWS: WaitView[] = [
  { name: "Waiting List", filters: [], columns: DEFAULT_WL_COLUMNS, sort: { key: "due", dir: "asc" } },
  { name: "Closing or missed", filters: [{ key: "badge", value: "closing" }, { key: "badge", value: "missed" }], columns: DEFAULT_WL_COLUMNS, sort: { key: "due", dir: "asc" } },
  { name: "High priority", filters: [{ key: "priority", value: "high" }], columns: DEFAULT_WL_COLUMNS, sort: { key: "due", dir: "asc" } },
  { name: "Needs a card", filters: [{ key: "badge", value: "needs_card" }], columns: [...DEFAULT_WL_COLUMNS.filter((k) => k !== "badges"), "customer", "badges"], sort: { key: "customer", dir: "asc" } },
  { name: "Back from the schedule", filters: [], columns: [...DEFAULT_WL_COLUMNS, "back"], sort: { key: "waited", dir: "desc" } },
  { name: "Coming up (not released yet)", filters: [{ key: "upcoming", value: "1" }], columns: [...DEFAULT_WL_COLUMNS.slice(0, 3), "released", ...DEFAULT_WL_COLUMNS.slice(3)], sort: { key: "eligible", dir: "asc" } },
];

export function badgeLegend() {
  return (Object.keys(BADGE_LABELS) as WaitBadge[]).map((b) => <span key={b}><span className={`wl-badge wl-b-${b}`}>{BADGE_LABELS[b]}</span> {BADGE_HINTS[b].replace(/^./, (c) => c.toLowerCase())}</span>);
}

/** Priority, skip (with why) and delete for the selection. */
export function BulkMenu({ busy, isAdmin, onPriority, onSkip, onDelete, onText, onEmail, onPrint }: {
  busy: boolean; isAdmin: boolean; onPriority: (p: Priority) => void; onSkip: (reason: string) => void; onDelete: () => void;
  /** The waiting list's own: text or email the customers of the ticked work orders, or print them. */
  onText?: () => void; onEmail?: () => void; onPrint?: () => void;
}) {
  const [skipping, setSkipping] = useState(false);
  const [reason, setReason] = useState("");
  if (skipping) {
    return (
      <form className="stack" style={{ gap: 6 }} onSubmit={(e) => { e.preventDefault(); if (reason.trim()) onSkip(reason.trim()); }}>
        <label>Why are they skipped?<input autoFocus required value={reason} maxLength={300} onChange={(e) => setReason(e.target.value)} placeholder="Customer cancelled this round…" /></label>
        <div className="row"><button className="btn primary" disabled={busy}>Skip them</button><button type="button" className="btn" onClick={() => setSkipping(false)}>Back</button></div>
      </form>
    );
  }
  return (
    <div className="cl-menu">
      {(onText || onEmail || onPrint) && <>
        <div className="todo-label">Their customers</div>
        {onText && <button type="button" onClick={onText}>Text customers…</button>}
        {onEmail && <button type="button" onClick={onEmail}>Email customers…</button>}
        {onPrint && <button type="button" onClick={onPrint}>Print these work orders</button>}
        <hr />
      </>}
      <div className="todo-label">Priority</div>
      {PRIORITIES.map((p) => <button key={p} type="button" disabled={busy} onClick={() => onPriority(p)}>{PRIORITY_LABELS[p]}</button>)}
      <hr />
      <button type="button" disabled={busy} onClick={() => setSkipping(true)}>Skip…</button>
      {isAdmin && <button type="button" className="bad-text" disabled={busy} onClick={onDelete}>Delete</button>}
    </div>
  );
}

export type SavedView = { id: string; name: string; shared: boolean; mine: boolean; pinned?: boolean; config: Pick<WaitView, "filters" | "columns" | "sort" | "widths"> };
/** A saved view as the page shows it. */
export const viewOf = (v: SavedView, defaults: string[]): WaitView => {
  const c = v.config;
  return { ...c, id: v.id, name: v.name, shared: v.shared, mine: v.mine, filters: c.filters ?? [], sort: c.sort ?? null, columns: c.columns?.length ? c.columns : defaults, widths: cleanWidths(c.widths) };
};
/** Tells the side menu that the pinned views changed. */
export const pinsChanged = () => window.dispatchEvent(new Event("crewdesk:pinned-views"));
/**
 * Opens the saved view named in the address (?view=…), which is how a view pinned to the side menu opens. Each
 * click on the menu opens it afresh, even when it's the view already showing.
 */
export function useViewFromLink(saved: SavedView[] | null | undefined, defaults: string[], onPick: (v: WaitView) => void) {
  const params = useSearchParams();
  const id = params.get("view"), stamp = params.get("t") ?? "";
  const done = useRef("");
  useEffect(() => {
    if (!id || !saved || done.current === `${id}:${stamp}`) return;
    done.current = `${id}:${stamp}`;
    const v = saved.find((x) => x.id === id);
    if (v) onPick(viewOf(v, defaults));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id, stamp, saved]);
  /** The view the link asked for is gone (deleted, or no longer shared). */
  return { missing: !!id && !!saved && !saved.some((x) => x.id === id) };
}
/**
 * The view picker at the top of the waiting list and the dispatch board (one drop-down, as in the
 * plan): the two boards, then this page's ready-made views and the saved ones.
 */
export function BoardPicker({ here, view, builtIn, saved, defaults, isAdmin, onPick, onDelete, onPin, onShare }: {
  here: "waitlist" | "dispatch"; view: WaitView; builtIn: WaitView[]; saved: SavedView[] | null | undefined; defaults: string[];
  isAdmin: boolean; onPick: (v: WaitView) => void; onDelete: (id: string) => void;
  /** Pins a saved view to your own side menu, or takes it off. */
  onPin?: (id: string, pinned: boolean) => void;
  /** Shares one of your own views with everyone. */
  onShare?: (id: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const boards = [{ key: "waitlist", href: "/waitlist", label: "Waiting List" }, { key: "dispatch", href: "/dispatch", label: "Dispatch Board" }] as const;
  return (
    <Popover open={open} setOpen={setOpen} label={<><Icon name="layers" size={14} /> {view.name} ▾</>}>
      <div className="cl-menu">
        <div className="todo-label">Boards</div>
        {boards.map((b) => <Link key={b.key} href={b.href} className={b.key === here ? "wl-here" : undefined} aria-current={b.key === here ? "page" : undefined} onClick={() => setOpen(false)}>{b.label}</Link>)}
        <hr />
        <div className="todo-label">Ready-made</div>
        {builtIn.map((v) => <button key={v.name} type="button" onClick={() => { onPick(v); setOpen(false); }}>{v.name}</button>)}
        {!!saved?.length && <><hr /><div className="todo-label">Saved</div></>}
        {saved?.map((v) => (
          <div key={v.id} className="cl-menu-row" data-view={v.id}>
            <button type="button" onClick={() => { onPick(viewOf(v, defaults)); setOpen(false); }}>
              {v.name}{v.shared ? <span className="muted"> · everyone</span> : null}
            </button>
            {onShare && v.mine && !v.shared && <button type="button" className="btn sm" title="Share this view with everyone" aria-label={`Share the view ${v.name} with everyone`} onClick={() => onShare(v.id)}>Share</button>}
            {onPin && <button type="button" className={`btn sm${v.pinned ? " on" : ""}`} aria-pressed={!!v.pinned} title={v.pinned ? "Take it off your side menu" : "Pin it to your side menu, under Schedule"} aria-label={`${v.pinned ? "Unpin" : "Pin"} the view ${v.name}`} onClick={() => onPin(v.id, !v.pinned)}>{v.pinned ? "Pinned" : "Pin"}</button>}
            {(v.mine || (v.shared && isAdmin)) && <button type="button" className="btn sm" aria-label={`Delete the view ${v.name}`} onClick={() => onDelete(v.id)}>✕</button>}
          </div>
        ))}
      </div>
    </Popover>
  );
}

/** Saves the filters, columns and sort as a view, for you or for everyone. */
export function SaveView({ open, setOpen, onSave, busy }: { open: boolean; setOpen: (o: boolean) => void; onSave: (name: string, shared: boolean) => void; busy: boolean }) {
  const [name, setName] = useState("");
  const [shared, setShared] = useState(false);
  return (
    <Popover open={open} setOpen={setOpen} label="Save view">
      <form className="stack" style={{ gap: 8 }} onSubmit={(e) => { e.preventDefault(); if (name.trim()) onSave(name.trim(), shared); }}>
        <label>Name<input autoFocus required maxLength={80} value={name} onChange={(e) => setName(e.target.value)} placeholder="Round 3, MC 4" /></label>
        <label className="check"><input type="checkbox" checked={shared} onChange={(e) => setShared(e.target.checked)} /> Share with everyone</label>
        <p className="muted" style={{ margin: 0, fontSize: 13 }}>Saves the filters, columns and sort.</p>
        <div className="row"><button className="btn primary" disabled={busy}>Save</button><button type="button" className="btn" onClick={() => setOpen(false)}>Cancel</button></div>
      </form>
    </Popover>
  );
}
