"use client";
import Link from "next/link";
import type { ReactNode } from "react";
import type { KpiCockpit, KpiMonths } from "@crewdesk/shared";
import { api, money } from "@/lib/api";
import { useAction, useApi } from "@/lib/hooks";
import { ErrorBox, PageHead } from "@/components/ui";
import { BookedOutChart, MonthBars, RadiusPicture, Ring, Spark } from "@/components/kpi-charts";

/**
 * The KPI Cockpit (like Homeworks'): how the business is doing at a glance. Three columns: the key
 * numbers with their 12-month trends and what's scheduled; the service area, the team's capacity and
 * how booked out it is; and revenue (per hour, per job, per month, and recurring against one-time).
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

export default function KpiCockpitPage() {
  const { data, error, reload } = useApi<KpiCockpit>("/kpi");
  return (
    <>
      <PageHead title="KPI Cockpit" sub={data ? longDay(data.today) : "How the business is doing at a glance"} />
      <ErrorBox error={error} />
      {!data && !error && <p className="muted">Working out the numbers…</p>}
      {data && <Cockpit k={data} reload={reload} />}
    </>
  );
}

function Cockpit({ k, reload }: { k: KpiCockpit; reload: () => void }) {
  const spark = (values: KpiMonths, format: (v: number) => string, better: "up" | "down", label: string) => <Spark months={k.months} values={values} format={format} better={better} label={label} />;
  const rolling = (label: string, r: { last30: number | null; months: KpiMonths }, format: (v: number) => string, better: "up" | "down", about: string) => (
    <tr key={label}>
      <th scope="row" title={about}>{label}</th>
      <td>{r.last30 == null ? <span className="muted">No Records</span> : format(r.last30)}</td>
      <td>{spark(r.months, format, better, label)}</td>
    </tr>
  );
  const c = k.capacity;
  return (
    <div className="kpi-grid">
      <div className="kpi-col">
        <table className="kpi-table card">
          <thead><tr><th>Name</th><th>30 Rolling Days</th><th>Rolling 12 Months</th></tr></thead>
          <tbody>
            {rolling("Time To Close", k.timeToClose, days, "down", "Days from sending an estimate to the customer accepting it (estimates accepted in the last 30 days).")}
            {rolling("Close Ratio", k.closeRatio, pct, "up", "Of the estimates sent in the last 30 days, the share accepted so far.")}
            {rolling("Lead Response Time", k.leadResponse, days, "down", "Days from the request (the estimate's Requested date, or when the estimate was started) to sending the estimate.")}
            {rolling("Time To Get Paid", k.timeToGetPaid, days, "down", "Days from sending an invoice to its payment in full (invoices paid in the last 30 days; ones paid from a prepayment aren't counted).")}
            {rolling("Labor Efficiency", k.laborEfficiency, pct, "up", "Budgeted hours as a share of the time actually on site (Arrived to Completed), for completed work orders. Over 100% means jobs ran faster than budgeted.")}
          </tbody>
        </table>

        <table className="kpi-table card">
          <thead><tr><th>Name</th><th>This Month</th><th>Yearly</th></tr></thead>
          <tbody>
            <tr>
              <th scope="row" title="Recurring packages cancelled this month, out of those running.">Attrition Rate</th>
              <td>{k.attrition.thisMonth == null ? <span className="muted">No Records</span> : pct(k.attrition.thisMonth)}</td>
              <td>{spark(k.attrition.months, pct, "down", "Attrition rate")}</td>
            </tr>
            <ValueRow label="Lifetime Value Per Recurring Client" cents={k.lifetimeValueRecurringCents} about="Everything collected from customers with recurring packages, divided by how many of them there are." />
            <ValueRow label="Annual Value Per Recurring Client" cents={k.annualValueRecurringCents} about="Collected over the last 12 months from customers with recurring packages, per paying customer." />
            <ValueRow label="Annual Value Per Project Client" cents={k.annualValueProjectCents} about="Collected over the last 12 months from customers without recurring packages (one-time work), per paying customer." />
          </tbody>
        </table>

        <table className="kpi-table card">
          <thead><tr><th>Period</th><th>Budgeted Hours</th><th>Revenue</th></tr></thead>
          <tbody>
            {([["Today", k.potential.today], ["Tomorrow", k.potential.tomorrow], ["This Week", k.potential.thisWeek]] as const).map(([label, p]) => (
              <tr key={label}>
                <th scope="row"><Link href={`/calendar?v=${p.from === p.to ? "day" : "week"}&d=${p.from}`} title={`Work orders scheduled ${p.from === p.to ? longDay(p.from) : `${longDay(p.from)} – ${longDay(p.to)}`}`}>{label}</Link></th>
                <td>{hours(p.hours)}</td>
                <td>{dollars(p.cents)}</td>
              </tr>
            ))}
          </tbody>
        </table>
        <p className="muted kpi-note">Revenue is what the scheduled work orders will invoice, before tax (level billing and &quot;no invoice&quot; work orders left out).</p>
      </div>

      <div className="kpi-col">
        <Tile title="Service Area" className="kpi-area">
          {k.serviceArea.hasBusinessAddress ? (
            <div className="kpi-area-body">
              <div>
                <div className="kpi-big">{miles(k.serviceArea.averageMiles)}</div>
                <p>Last 30 days&apos; average distance between the company address and the customer address</p>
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
          <Tile title="# of Employees" sub="People who count toward capacity on the dispatch board"><div className="kpi-num">{c.employees}</div></Tile>
          <Tile title="# of BH/Employees" sub="Budgeted hours each can take in a week"><div className="kpi-num">{one(c.hoursPerEmployee)}</div></Tile>
        </div>
        <Tile title="BH Per Week Capacity" sub="Budgeted hours the team can take in a 5-day week"><div className="kpi-num">{one(c.weeklyHours)}</div></Tile>

        <Tile title="Booked Out For">
          <BookedOutChart weeks={k.bookedOut.weeks} />
          <BookedOutUntil k={k} reload={reload} />
        </Tile>

        <Tile title="Revenue by Service (trailing 12 months)">
          <Ring label="Revenue by service" parts={k.revenueByService.map((s) => ({ name: s.name, value: s.cents, other: s.name === "Other" }))} format={wholeDollars} />
        </Tile>
      </div>

      <div className="kpi-col">
        <Figure title="Effective" about="Collected this month for each hour on the time clock." value={k.effectiveRate.thisMonth} format={perHour}>
          {spark(k.effectiveRate.months, perHour, "up", "Effective rate")}
        </Figure>
        <Figure title="Average Project Size" about="The average one-time work order completed this month." value={k.averageProject.thisMonth} format={dollars}>
          {spark(k.averageProject.months, dollars, "up", "Average project size")}
        </Figure>
        <Figure title="Average Recurring Size" about="The average recurring work order (from a package, a repeating series or level billing) completed this month." value={k.averageRecurring.thisMonth} format={dollars}>
          {spark(k.averageRecurring.months, dollars, "up", "Average recurring size")}
        </Figure>
        <Tile title="Month Revenue" sub="Collected this month: payments and prepayments, less refunds">
          <div className="kpi-big left">{k.monthRevenue.thisMonth == null ? <span className="muted">No Records</span> : dollars(k.monthRevenue.thisMonth)}</div>
          <MonthBars months={k.months} values={k.monthRevenue.months} format={dollars} label="Collected by month" />
        </Tile>
        <Tile title="Recurring vs Project Revenue (trailing 12 months)" sub="Completed work orders">
          <Ring label="Recurring against project revenue" format={wholeDollars} parts={[{ name: "Recurring Revenue", value: k.recurringVsProject.recurringCents }, { name: "Project Revenue", value: k.recurringVsProject.projectCents }]} />
        </Tile>
      </div>
    </div>
  );
}

function ValueRow({ label, cents, about }: { label: string; cents: number | null; about: string }) {
  return (
    <tr>
      <th scope="row" title={about}>{label}</th>
      <td className="muted">—</td>
      <td>{cents == null ? <span className="muted">No Records</span> : money(cents)}</td>
    </tr>
  );
}

function Tile({ title, sub, className, children }: { title: string; sub?: string; className?: string; children: ReactNode }) {
  return (
    <section className={`card kpi-tile ${className ?? ""}`}>
      <h2 title={sub}>{title}</h2>
      {children}
    </section>
  );
}

function Figure({ title, about, value, format, children }: { title: string; about: string; value: number | null; format: (v: number) => string; children: ReactNode }) {
  return (
    <Tile title={title} sub={about}>
      <div className="kpi-figure">
        <div className="kpi-big left">{value == null ? <span className="muted">No Records</span> : format(value)}</div>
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
