"use client";
import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { Suspense, useCallback, useMemo, useState, type ReactNode } from "react";
import { kpiMonthLabel, kpiRangeLabel, yearEarlier, type KpiCockpit, type KpiDetailName, type KpiMonths } from "@crewdesk/shared";
import { api, money } from "@/lib/api";
import { useAction, useApi } from "@/lib/hooks";
import { ErrorBox, PageHead } from "@/components/ui";
import { BookedOutChart, MonthBars, RadiusPicture, Ring, Spark, changeText } from "@/components/kpi-charts";
import { KpiDetailPanel } from "@/components/kpi-detail";

/**
 * The KPI Cockpit (like Homeworks'): how the business is doing at a glance. Three columns: the key
 * numbers with their 12-month trends and what's scheduled; the service area, the team's capacity and
 * how booked out it is; and revenue (per hour, per job, per month against last year, and recurring
 * against one-time). Filters across the top narrow every number at once and live in the link, so a
 * filtered view can be bookmarked or shared. Every number opens the list of records behind it.
 */

const one = (n: number) => n.toLocaleString("en-US", { maximumFractionDigits: 1 });
const days = (n: number) => `${one(n)} day${n === 1 ? "" : "s"}`;
const pct = (n: number) => `${one(n)}%`;
const dollars = (cents: number) => money(cents);
const wholeDollars = (cents: number) => (cents / 100).toLocaleString("en-US", { style: "currency", currency: "USD", maximumFractionDigits: 0 });
const perHour = (cents: number) => `${money(cents)}/hr`;
const hours = (n: number) => `${n.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })} hours`;
const miles = (n: number | null) => `${(n ?? 0).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })} miles`;
const longDay = (d: string) => new Date(`${d}T12:00:00Z`).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric", timeZone: "UTC" });

const FILTER_KEYS = ["from", "to", "tagId", "serviceTypeId", "mapCode", "employeeId"] as const;
type Filters = Partial<Record<(typeof FILTER_KEYS)[number], string>>;
type Options = { tags: { id: string; name: string }[]; services: { id: string; name: string; active: boolean }[]; mapCodes: { code: string; name: string | null }[]; people: { id: string; name: string }[] };
/** What a click opens: a number's list, and which month, week, slice or period. */
type Open = { metric: KpiDetailName; month?: string; week?: string; service?: string; part?: "recurring" | "project"; period?: "today" | "tomorrow" | "week"; lastYear?: boolean };

export default function KpiCockpitPage() {
  return <Suspense><KpiCockpitView /></Suspense>;
}

function KpiCockpitView() {
  const params = useSearchParams();
  const router = useRouter();
  const path = usePathname();
  const filters: Filters = useMemo(() => Object.fromEntries(FILTER_KEYS.map((k) => [k, params.get(k) ?? ""]).filter(([, v]) => v)), [params]);
  const qs = new URLSearchParams(filters as Record<string, string>).toString();
  const { data, error, reload } = useApi<KpiCockpit>(`/kpi${qs ? `?${qs}` : ""}`);
  const options = useApi<Options>("/kpi/options");
  const [open, setOpen] = useState<Open | null>(null);
  const setFilters = useCallback((next: Filters) => {
    const q = new URLSearchParams(Object.entries(next).filter(([, v]) => v) as [string, string][]).toString();
    router.replace(`${path}${q ? `?${q}` : ""}`, { scroll: false });
  }, [router, path]);
  const detailQuery = open ? new URLSearchParams({ ...(filters as Record<string, string>), ...Object.fromEntries(Object.entries(open).filter(([, v]) => v != null && v !== false).map(([k, v]) => [k, v === true ? "1" : String(v)])) }).toString() : "";
  return (
    <>
      <PageHead title="KPI Cockpit" sub={data ? longDay(data.today) : "How the business is doing at a glance"} />
      <FilterBar filters={filters} options={options.data} today={data?.today ?? null} onChange={setFilters} />
      <ErrorBox error={error} />
      {!data && !error && <p className="muted">Working out the numbers…</p>}
      {data && <Cockpit k={data} reload={reload} open={setOpen} />}
      {open && <KpiDetailPanel query={detailQuery} onClose={() => setOpen(null)} />}
    </>
  );
}

/* ───────────── Filters ───────────── */

/** Ready-made date ranges, from the company's today. */
function presets(today: string) {
  const y = Number(today.slice(0, 4)), m = Number(today.slice(5, 7));
  const iso = (d: Date) => d.toISOString().slice(0, 10);
  const lastMonthEnd = iso(new Date(Date.UTC(y, m - 1, 0)));
  return [
    { key: "month", label: "This month", from: `${today.slice(0, 7)}-01`, to: today },
    { key: "lastMonth", label: "Last month", from: `${lastMonthEnd.slice(0, 7)}-01`, to: lastMonthEnd },
    { key: "year", label: "This year", from: `${y}-01-01`, to: today },
    { key: "lastYear", label: "Last year", from: `${y - 1}-01-01`, to: `${y - 1}-12-31` },
  ];
}

function FilterBar({ filters, options, today, onChange }: { filters: Filters; options: Options | null; today: string | null; onChange: (f: Filters) => void }) {
  const set = (patch: Filters) => onChange({ ...filters, ...patch });
  const list = today ? presets(today) : [];
  const preset = !filters.from ? "rolling" : list.find((p) => p.from === filters.from && p.to === filters.to)?.key ?? "custom";
  const [custom, setCustom] = useState(preset === "custom");
  const any = FILTER_KEYS.some((k) => filters[k]);
  const pickDates = (key: string) => {
    if (key === "rolling") { setCustom(false); set({ from: "", to: "" }); return; }
    if (key === "custom") { setCustom(true); if (!filters.from && today) set({ from: `${today.slice(0, 7)}-01`, to: today }); return; }
    const p = list.find((x) => x.key === key);
    setCustom(false);
    if (p) set({ from: p.from, to: p.to });
  };
  return (
    <div className="kpi-filters card" role="group" aria-label="Filters">
      <label>Dates
        <select value={custom ? "custom" : preset} onChange={(e) => pickDates(e.target.value)}>
          <option value="rolling">Last 30 days</option>
          {list.map((p) => <option key={p.key} value={p.key}>{p.label}</option>)}
          <option value="custom">Pick dates…</option>
        </select>
      </label>
      {(custom || preset === "custom") && (
        <>
          <label>From<input type="date" value={filters.from ?? ""} max={today ?? undefined} onChange={(e) => e.target.value && set({ from: e.target.value, to: filters.to && filters.to >= e.target.value ? filters.to : e.target.value })} /></label>
          <label>To<input type="date" value={filters.to ?? ""} min={filters.from} onChange={(e) => e.target.value && set({ to: e.target.value })} /></label>
        </>
      )}
      <label>Tag
        <select value={filters.tagId ?? ""} onChange={(e) => set({ tagId: e.target.value })}>
          <option value="">Any</option>
          {options?.tags.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
        </select>
      </label>
      <label>Service
        <select value={filters.serviceTypeId ?? ""} onChange={(e) => set({ serviceTypeId: e.target.value })}>
          <option value="">Any</option>
          {options?.services.map((s) => <option key={s.id} value={s.id}>{s.name}{s.active ? "" : " (retired)"}</option>)}
        </select>
      </label>
      <label>Map Code
        <select value={filters.mapCode ?? ""} onChange={(e) => set({ mapCode: e.target.value })}>
          <option value="">Any</option>
          {options?.mapCodes.map((m) => <option key={m.code} value={m.code}>{m.code}{m.name ? ` · ${m.name}` : ""}</option>)}
        </select>
      </label>
      <label>Tech
        <select value={filters.employeeId ?? ""} onChange={(e) => set({ employeeId: e.target.value })}>
          <option value="">Anyone</option>
          {options?.people.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
        </select>
      </label>
      {any && <button type="button" className="btn sm" onClick={() => { setCustom(false); onChange({}); }}>Clear filters</button>}
    </div>
  );
}

/* ───────────── The cockpit ───────────── */

function Cockpit({ k, reload, open }: { k: KpiCockpit; reload: () => void; open: (o: Open) => void }) {
  const custom = k.window.custom;
  const picked = kpiRangeLabel(k.window);
  const spark = (metric: KpiDetailName, values: KpiMonths, format: (v: number) => string, better: "up" | "down", label: string) =>
    <Spark months={k.months} values={values} format={format} better={better} label={label} onPick={(i) => open({ metric, month: k.months[i] })} />;
  const rolling = (metric: KpiDetailName, label: string, r: { value: number | null; months: KpiMonths }, format: (v: number) => string, better: "up" | "down", about: string) => (
    <Row key={metric} label={label} about={about} onOpen={() => open({ metric })}>
      <td>{r.value == null ? <span className="muted">No Records</span> : format(r.value)}</td>
      <td>{spark(metric, r.months, format, better, label)}</td>
    </Row>
  );
  const c = k.capacity;
  const narrowed = !!(k.filters.tagId || k.filters.serviceTypeId || k.filters.mapCode || k.filters.employeeId);
  return (
    <>
      {(custom || narrowed) && (
        <p className="kpi-scope">
          {custom && <>Showing <strong>{picked}</strong> in place of the last 30 days, this month and the last 12 months; trend lines show the 12 months up to {kpiMonthLabel(k.months[11])}. </>}
          {narrowed && <>Only records that match the filters count. What&apos;s scheduled ahead follows the filters but not the dates.</>}
        </p>
      )}
      <div className="kpi-grid">
        <div className="kpi-col">
          <table className="kpi-table card">
            <thead><tr><th>Name</th><th>{custom ? "Picked Dates" : "30 Rolling Days"}</th><th>Rolling 12 Months</th></tr></thead>
            <tbody>
              {rolling("timeToClose", "Time To Close", k.timeToClose, days, "down", "Days from sending an estimate to the customer accepting it (estimates accepted in these dates).")}
              {rolling("closeRatio", "Close Ratio", k.closeRatio, pct, "up", "Of the estimates sent in these dates, the share accepted so far.")}
              {rolling("leadResponse", "Lead Response Time", k.leadResponse, days, "down", "Days from the request (the estimate's Requested date, or when the estimate was started) to sending the estimate.")}
              {rolling("timeToGetPaid", "Time To Get Paid", k.timeToGetPaid, days, "down", "Days from sending an invoice to its payment in full (invoices paid in these dates; ones paid from a prepayment aren't counted).")}
              {rolling("laborEfficiency", "Labor Efficiency", k.laborEfficiency, pct, "up", "Budgeted hours as a share of the time actually on site (Arrived to Completed), for completed work orders. Over 100% means jobs ran faster than budgeted.")}
            </tbody>
          </table>

          <table className="kpi-table card">
            <thead><tr><th>Name</th><th>{custom ? "Picked Dates" : "This Month"}</th><th>{custom ? "Trend / Value" : "Yearly"}</th></tr></thead>
            <tbody>
              <Row label="Attrition Rate" about="Recurring packages cancelled, out of those running." onOpen={() => open({ metric: "attrition" })}>
                <td>{k.attrition.thisMonth == null ? <span className="muted">No Records</span> : pct(k.attrition.thisMonth)}</td>
                <td>{spark("attrition", k.attrition.months, pct, "down", "Attrition rate")}</td>
              </Row>
              <ValueRow label="Lifetime Value Per Recurring Client" cents={k.lifetimeValueRecurringCents} onOpen={() => open({ metric: "lifetimeValueRecurring" })}
                about="Everything collected from customers with recurring work (a package, a repeating series or level billing), per paying customer." />
              <ValueRow label={custom ? "Value Per Recurring Client" : "Annual Value Per Recurring Client"} cents={k.annualValueRecurringCents} onOpen={() => open({ metric: "annualValueRecurring" })}
                about={`Collected ${custom ? "in these dates" : "over the last 12 months"} from customers with recurring work, per paying customer.`} />
              <ValueRow label={custom ? "Value Per Project Client" : "Annual Value Per Project Client"} cents={k.annualValueProjectCents} onOpen={() => open({ metric: "annualValueProject" })}
                about={`Collected ${custom ? "in these dates" : "over the last 12 months"} from customers without recurring work (one-time work), per paying customer.`} />
            </tbody>
          </table>

          <table className="kpi-table card">
            <thead><tr><th>Period</th><th>Budgeted Hours</th><th>Revenue</th></tr></thead>
            <tbody>
              {([["Today", "today", k.potential.today], ["Tomorrow", "tomorrow", k.potential.tomorrow], ["This Week", "week", k.potential.thisWeek]] as const).map(([label, period, p]) => (
                <Row key={label} label={label} about={`Work orders scheduled ${p.from === p.to ? longDay(p.from) : `${longDay(p.from)} – ${longDay(p.to)}`}`} onOpen={() => open({ metric: "potential", period })}>
                  <td>{hours(p.hours)}</td>
                  <td>{dollars(p.cents)}</td>
                </Row>
              ))}
            </tbody>
          </table>
          <p className="muted kpi-note">Revenue is what the scheduled work orders will invoice, before tax (level billing and &quot;no invoice&quot; work orders left out).</p>
        </div>

        <div className="kpi-col">
          <Tile title="Service Area" className="kpi-area" onOpen={k.serviceArea.hasBusinessAddress ? () => open({ metric: "serviceArea" }) : undefined}>
            {k.serviceArea.hasBusinessAddress ? (
              <div className="kpi-area-body">
                <div>
                  <div className="kpi-big">{miles(k.serviceArea.averageMiles)}</div>
                  <p>{custom ? "Picked dates'" : "Last 30 days'"} average distance between the company address and the customer address</p>
                </div>
                <div>
                  <div className="kpi-big">{miles(k.serviceArea.radiusMiles)}</div>
                  <RadiusPicture miles={miles(k.serviceArea.radiusMiles)} />
                  <p>Your clients are inside of this radius</p>
                </div>
              </div>
            ) : <p className="muted">Add the business address in <Link href="/settings/company-info">Settings → Company Info</Link> to see how far your work is.</p>}
          </Tile>

          <div className="kpi-pair">
            <Tile title="# of Employees" sub="People who count toward capacity on the dispatch board" onOpen={() => open({ metric: "capacity" })}><div className="kpi-num">{c.employees}</div></Tile>
            <Tile title="# of BH/Employees" sub="Budgeted hours each can take in a week" onOpen={() => open({ metric: "capacity" })}><div className="kpi-num">{one(c.hoursPerEmployee)}</div></Tile>
          </div>
          <Tile title="BH Per Week Capacity" sub="Budgeted hours the team can take in a 5-day week" onOpen={() => open({ metric: "capacity" })}><div className="kpi-num">{one(c.weeklyHours)}</div></Tile>

          <Tile title="Booked Out For" listButton={() => open({ metric: "bookedOut", week: k.bookedOut.weeks[0].from })}>
            <BookedOutChart weeks={k.bookedOut.weeks} onPick={(i) => open({ metric: "bookedOut", week: k.bookedOut.weeks[i].from })} />
            <BookedOutUntil k={k} reload={reload} />
          </Tile>

          <Tile title={`Revenue by Service (${custom ? "picked dates" : "trailing 12 months"})`} listButton={() => open({ metric: "revenueByService" })}>
            <Ring label="Revenue by service" parts={k.revenueByService.map((s) => ({ name: s.name, value: s.cents, other: s.name === "Other" }))} format={wholeDollars}
              onPick={(i) => open({ metric: "revenueByService", service: k.revenueByService[i].name })} />
          </Tile>
        </div>

        <div className="kpi-col">
          <Figure title="Effective" about={k.effectiveRate.unavailable ?? `Collected ${custom ? "in these dates" : "this month"} for each hour on the time clock.`} value={k.effectiveRate.thisMonth} format={perHour}
            empty={k.effectiveRate.unavailable ? "Not with these filters" : undefined} onOpen={() => open({ metric: "effectiveRate" })}>
            {spark("effectiveRate", k.effectiveRate.months, perHour, "up", "Effective rate")}
          </Figure>
          <Figure title="Average Project Size" about={`The average one-time work order completed ${custom ? "in these dates" : "this month"}.`} value={k.averageProject.thisMonth} format={dollars} onOpen={() => open({ metric: "averageProject" })}>
            {spark("averageProject", k.averageProject.months, dollars, "up", "Average project size")}
          </Figure>
          <Figure title="Average Recurring Size" about={`The average recurring work order (from a package, a repeating series or level billing) completed ${custom ? "in these dates" : "this month"}.`} value={k.averageRecurring.thisMonth} format={dollars} onOpen={() => open({ metric: "averageRecurring" })}>
            {spark("averageRecurring", k.averageRecurring.months, dollars, "up", "Average recurring size")}
          </Figure>
          <MonthRevenue k={k} open={open} />
          <Tile title={`Recurring vs Project Revenue (${custom ? "picked dates" : "trailing 12 months"})`} sub="Completed work orders" listButton={() => open({ metric: "recurringVsProject", part: "recurring" })}>
            <Ring label="Recurring against project revenue" format={wholeDollars}
              parts={[{ name: "Recurring Revenue", value: k.recurringVsProject.recurringCents }, { name: "Project Revenue", value: k.recurringVsProject.projectCents }]}
              onPick={(i) => open({ metric: "recurringVsProject", part: i === 0 ? "recurring" : "project" })} />
          </Tile>
        </div>
      </div>
    </>
  );
}

/** Collected this month (or in the dates picked) against the same dates a year earlier, and the year to date against last year's. */
function MonthRevenue({ k, open }: { k: KpiCockpit; open: (o: Open) => void }) {
  const m = k.monthRevenue;
  const custom = k.window.custom;
  const before = custom ? "the same dates last year" : kpiMonthLabel(yearEarlier(k.months[11]));
  const change = changeText(m.thisMonth ?? 0, m.lastYear) ?? "";
  const ytdChange = changeText(m.yearToDate.cents, m.yearToDate.lastYearCents) ?? "";
  const noHistory = m.firstPaymentOn && m.firstPaymentOn > yearEarlier(k.monthWindow.from) ? ` Crewdesk's payments start ${longDay(m.firstPaymentOn)}.` : "";
  return (
    <Tile title={custom ? "Revenue (picked dates)" : "Month Revenue"} sub="Collected: payments and prepayments, less refunds" onOpen={() => open({ metric: "monthRevenue" })}>
      <div className="kpi-big left">{m.thisMonth == null ? <span className="muted">No Records</span> : dollars(m.thisMonth)}</div>
      <div className="kpi-compare">
        {m.lastYear != null && m.lastYear > 0 ? (
          <button type="button" className="kpi-link" onClick={(e) => { e.stopPropagation(); open({ metric: "monthRevenue", lastYear: true }); }} title="The payments a year earlier">
            {change && change !== "the same" && <span className={change.startsWith("up") ? "kpi-up" : "kpi-down"} aria-hidden="true">{change.startsWith("up") ? "▲" : "▼"} </span>}
            {change === "the same" ? "The same as" : `${change[0].toUpperCase()}${change.slice(1)} from`} {dollars(m.lastYear)} in {before}
          </button>
        ) : <span className="muted">Nothing recorded for {before}.{noHistory}</span>}
      </div>
      <div className="kpi-compare muted">
        Year to date ({kpiRangeLabel(m.yearToDate)}): <strong>{dollars(m.yearToDate.cents)}</strong>
        {m.yearToDate.lastYearCents > 0 ? `, ${ytdChange === "the same" ? "the same as" : `${ytdChange} from`} ${dollars(m.yearToDate.lastYearCents)} last year` : "; nothing recorded for last year's"}
      </div>
      <MonthBars months={k.months} values={m.months} lastYear={m.lastYearMonths} format={dollars} label="Collected by month" onPick={(i) => open({ metric: "monthRevenue", month: k.months[i] })} />
    </Tile>
  );
}

/** A table row that opens its list: click anywhere on it, or its name (a button, for the keyboard). */
function Row({ label, about, onOpen, children }: { label: string; about: string; onOpen: () => void; children: ReactNode }) {
  return (
    <tr className="kpi-click" onClick={onOpen}>
      <th scope="row"><button type="button" className="kpi-link" title={`${about} Click for the list.`} onClick={(e) => { e.stopPropagation(); onOpen(); }}>{label}</button></th>
      {children}
    </tr>
  );
}

function ValueRow({ label, cents, about, onOpen }: { label: string; cents: number | null; about: string; onOpen: () => void }) {
  return (
    <Row label={label} about={about} onOpen={onOpen}>
      <td className="muted">—</td>
      <td>{cents == null ? <span className="muted">No Records</span> : money(cents)}</td>
    </Row>
  );
}

/**
 * A tile. `onOpen`: the whole tile opens its list (its title is a button, for the keyboard). `listButton`:
 * for a tile with its own controls, a "List" button in the corner instead.
 */
function Tile({ title, sub, className, onOpen, listButton, children }: { title: string; sub?: string; className?: string; onOpen?: () => void; listButton?: () => void; children: ReactNode }) {
  return (
    <section className={`card kpi-tile ${onOpen ? "kpi-click" : ""} ${className ?? ""}`} onClick={onOpen}>
      <div className="kpi-tile-head">
        {onOpen
          ? <h2><button type="button" className="kpi-link" title={`${sub ? `${sub}. ` : ""}Click for the list.`} onClick={(e) => { e.stopPropagation(); onOpen(); }}>{title}</button></h2>
          : <h2 title={sub}>{title}</h2>}
        {listButton && <button type="button" className="btn sm" onClick={listButton}>List</button>}
      </div>
      {children}
    </section>
  );
}

function Figure({ title, about, value, format, empty, onOpen, children }: { title: string; about: string; value: number | null; format: (v: number) => string; empty?: string; onOpen: () => void; children: ReactNode }) {
  return (
    <Tile title={title} sub={about} onOpen={onOpen}>
      <div className="kpi-figure">
        {value == null && empty
          ? <p className="kpi-unavailable">{about}</p>
          : <div className="kpi-big left">{value == null ? <span className="muted">No Records</span> : format(value)}</div>}
        {children}
      </div>
    </Tile>
  );
}

/** The date the office says it's booked out until, and what the schedule says. */
function BookedOutUntil({ k, reload }: { k: KpiCockpit; reload: () => void }) {
  const act = useAction();
  const save = (until: string) => act.run(async () => { await api("/kpi/booked-out-until", { method: "PUT", body: { until } }); reload(); });
  const full = k.bookedOut.fullThrough;
  return (
    <div className="kpi-until">
      <label>Booked Out Until
        <input type="date" value={k.bookedOut.until ?? ""} disabled={act.busy} onChange={(e) => save(e.target.value)} />
      </label>
      {k.bookedOut.until && <button type="button" className="btn sm" disabled={act.busy} onClick={() => save("")}>Clear</button>}
      <p className="muted">
        {full ? `By the schedule, every week is full through ${longDay(full)}.` : "By the schedule, next week still has room."}
        {!k.capacity.employees && " Set who counts toward capacity in New Dispatch: View, then Routing and capacity."}
      </p>
      <ErrorBox error={act.error} />
    </div>
  );
}
