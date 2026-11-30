import { eq, sql } from "drizzle-orm";
import { kpiMonths, milesBetween, type KpiCockpit, type KpiMonths, type KpiPeriod, type KpiRolling, type KpiWeek } from "@crewdesk/shared";
import { db } from "../db";
import { companies } from "../db/schema";
import { dispatchPeople, dispatchSettings, holidaysOn } from "./dispatch";
import { addDaysYmd, localParts } from "./tz";

/**
 * The KPI Cockpit's numbers, worked out from the company's own records: estimates, invoices and
 * payments, work orders, recurring packages, the time clock and dispatch capacity. Sample customers
 * (the demo ones) are left out of everything.
 */

const rows = async <T>(q: ReturnType<typeof sql>) => (await db.execute<T & Record<string, unknown>>(q)).rows as T[];
const round = (x: number, places = 2) => Math.round(x * 10 ** places) / 10 ** places;
const avg = (xs: number[]) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : null);
/** The weekday of a "YYYY-MM-DD" (0 = Sunday). */
const weekday = (d: string) => new Date(`${d}T12:00:00Z`).getUTCDay();

type Dated = { day: string; value: number };

/** Each month's figure (and the last 30 days') from dated values: `pick` turns a set of values into the figure. */
function rolling(items: Dated[], months: string[], today: string, pick: (xs: number[]) => number | null): KpiRolling {
  const since = addDaysYmd(today, -29);
  const last30 = pick(items.filter((x) => x.day >= since && x.day <= today).map((x) => x.value));
  return { last30: last30 == null ? null : round(last30), months: byMonth(items, months, pick) };
}
function byMonth(items: Dated[], months: string[], pick: (xs: number[]) => number | null): KpiMonths {
  return months.map((m) => {
    const v = pick(items.filter((x) => x.day.startsWith(m)).map((x) => x.value));
    return v == null ? null : round(v);
  });
}
const sum = (xs: number[]) => (xs.length ? xs.reduce((a, b) => a + b, 0) : null);
const share = (xs: number[]) => (xs.length ? (xs.filter((x) => x > 0).length / xs.length) * 100 : null);

export async function kpiCockpit(companyId: string, now = new Date()): Promise<KpiCockpit> {
  const [co] = await db.select({ tz: companies.timezone, dispatch: companies.dispatchSettings }).from(companies).where(eq(companies.id, companyId));
  const tz = co?.tz ?? "America/Chicago";
  const today = localParts(now, tz).date;
  const months = kpiMonths(today);
  const since = `${months[0]}-01`;
  const yearAgo = addDaysYmd(today, -364);
  const thisMonth = months[months.length - 1];
  const local = (col: string) => sql.raw(`to_char(${col} at time zone `);
  const day = (col: string) => sql`${local(col)}${tz}, 'YYYY-MM-DD')`;
  const notSample = (alias: string) => sql.raw(`not exists (select 1 from customers sc where sc.id = ${alias}.customer_id and sc.sample)`);

  /* ───── Estimates: time to close, close ratio, lead response ───── */
  const sent = await rows<{ sent_day: string; accepted_day: string | null; close_days: number | null; asked_days: number }>(sql`
    select ${day("e.sent_at")} as sent_day,
      case when e.status = 'accepted' and e.responded_at is not null then ${day("e.responded_at")} end as accepted_day,
      case when e.status = 'accepted' and e.responded_at is not null then greatest(0, extract(epoch from e.responded_at - e.sent_at) / 86400) end as close_days,
      greatest(0, extract(epoch from e.sent_at - coalesce(e.requested_at, e.created_at)) / 86400) as asked_days
    from estimates e
    where e.company_id = ${companyId} and e.sent_at is not null and ${notSample("e")}
      and (e.sent_at at time zone ${tz})::date >= ${since}::date - 400`);
  const timeToClose = rolling(sent.filter((e) => e.accepted_day && e.accepted_day >= since).map((e) => ({ day: e.accepted_day!, value: Number(e.close_days) })), months, today, avg);
  const sentSince = sent.filter((e) => e.sent_day >= since);
  const closeRatio = rolling(sentSince.map((e) => ({ day: e.sent_day, value: e.accepted_day ? 1 : 0 })), months, today, share);
  const leadResponse = rolling(sentSince.map((e) => ({ day: e.sent_day, value: Number(e.asked_days) })), months, today, avg);

  /* ───── Invoices: time to get paid ───── */
  const paid = await rows<{ paid_day: string; days: number }>(sql`
    select to_char(p.paid_on, 'YYYY-MM-DD') as paid_day,
      greatest(0, p.paid_on - coalesce(i.sent_on, (i.emailed_at at time zone ${tz})::date, (i.mailed_at at time zone ${tz})::date, i.issue_date)) as days
    from invoices i
    join (select invoice_id, max(received_on) as paid_on from invoice_payments
          where company_id = ${companyId} and status = 'completed' and method <> 'prepaid' group by invoice_id) p on p.invoice_id = i.id
    where i.company_id = ${companyId} and i.status = 'paid' and p.paid_on >= ${since}::date and ${notSample("i")}`);
  const timeToGetPaid = rolling(paid.map((x) => ({ day: x.paid_day, value: Number(x.days) })), months, today, avg);

  /* ───── Work orders: labor efficiency ───── */
  const done = await rows<{ done_day: string; budgeted: number; actual: number }>(sql`
    select ${day("v.completed_at")} as done_day, v.budgeted_hours * 60 as budgeted,
      coalesce(v.timed_minutes, extract(epoch from v.completed_at - v.started_at) / 60) as actual
    from visits v
    where v.company_id = ${companyId} and v.status = 'completed' and v.completed_at is not null and v.started_at is not null
      and coalesce(v.budgeted_hours, 0) > 0 and (v.completed_at at time zone ${tz})::date >= ${since}::date and ${notSample("v")}`);
  const timed = done.map((v) => ({ day: v.done_day, budgeted: Number(v.budgeted), actual: Number(v.actual) })).filter((v) => v.actual >= 1 && v.actual <= 24 * 60);
  // Hours budgeted over hours on site, for the work orders in each window (not an average of each one's percent).
  const efficiency = (list: typeof timed) => { const a = list.reduce((t, v) => t + v.actual, 0); return a ? (list.reduce((t, v) => t + v.budgeted, 0) / a) * 100 : null; };
  const since30 = addDaysYmd(today, -29);
  const laborEfficiency: KpiRolling = {
    last30: ((x) => (x == null ? null : round(x, 1)))(efficiency(timed.filter((v) => v.day >= since30 && v.day <= today))),
    months: months.map((m) => ((x) => (x == null ? null : round(x, 1)))(efficiency(timed.filter((v) => v.day.startsWith(m))))),
  };

  /* ───── Recurring packages: attrition ───── */
  const pkgs = await rows<{ started: string; cancelled: string | null }>(sql`
    select to_char(pp.started_on, 'YYYY-MM-DD') as started, case when pp.status = 'cancelled' then coalesce(${day("pp.cancelled_at")}, to_char(pp.updated_at at time zone ${tz}, 'YYYY-MM-DD')) end as cancelled
    from property_packages pp where pp.company_id = ${companyId} and ${notSample("pp")}`);
  const attritionMonths = months.map((m) => {
    const first = `${m}-01`, last = `${m}-31`;
    const running = pkgs.filter((p) => p.started <= last && (!p.cancelled || p.cancelled >= first));
    if (!running.length) return null;
    return round((running.filter((p) => p.cancelled && p.cancelled >= first && p.cancelled <= last).length / running.length) * 100, 1);
  });

  /* ───── Money collected: client values, month revenue, effective rate ───── */
  const collected = (await rows<{ customer_id: string; day: string; cents: number }>(sql`
    select p.customer_id, to_char(p.received_on, 'YYYY-MM-DD') as day, (p.amount_cents - p.refunded_cents) as cents
    from invoice_payments p where p.company_id = ${companyId} and p.status = 'completed' and p.method <> 'prepaid' and ${notSample("p")}
    union all
    select pp.customer_id, to_char(pp.received_on, 'YYYY-MM-DD'), (pp.amount_cents - pp.refunded_cents)
    from prepayments pp where pp.company_id = ${companyId} and pp.received_on is not null and pp.status in ('open', 'closed') and ${notSample("pp")}`))
    .map((r) => ({ customer: r.customer_id, day: r.day, cents: Number(r.cents) }));
  const recurringCustomers = new Set((await rows<{ id: string }>(sql`
    select customer_id as id from property_packages where company_id = ${companyId}
    union select customer_id from visit_series where company_id = ${companyId}
    union select customer_id from level_billing_agreements where company_id = ${companyId}`)).map((r) => r.id));
  const perCustomer = (list: typeof collected) => {
    const by = new Map<string, number>();
    for (const c of list) by.set(c.customer, (by.get(c.customer) ?? 0) + c.cents);
    const paying = [...by.values()].filter((x) => x > 0);
    return paying.length ? Math.round(paying.reduce((a, b) => a + b, 0) / paying.length) : null;
  };
  const lastYear = collected.filter((c) => c.day >= yearAgo && c.day <= today);
  const monthRevenue = byMonth(collected.map((c) => ({ day: c.day, value: c.cents })), months, sum);

  const clock = await rows<{ day: string; hours: number }>(sql`
    select ${day("t.clock_in")} as day, extract(epoch from t.clock_out - t.clock_in) / 3600 as hours
    from time_entries t join employees e on e.id = t.employee_id
    where t.company_id = ${companyId} and t.clock_out is not null and not e.capacity_excluded and (t.clock_in at time zone ${tz})::date >= ${since}::date`);
  const effectiveMonths = months.map((m, i) => {
    const hours = clock.filter((c) => c.day.startsWith(m)).reduce((t, c) => t + Number(c.hours), 0);
    const cents = monthRevenue[i];
    return hours > 0 && cents != null ? Math.round(cents / hours) : null;
  });

  /* ───── Completed work: average sizes, recurring against one-time ───── */
  const work = (await rows<{ day: string; cents: number; recurring: boolean }>(sql`
    select to_char(v.date, 'YYYY-MM-DD') as day, v.total_cents as cents,
      (v.property_package_id is not null or v.series_id is not null or v.level_agreement_id is not null) as recurring
    from visits v where v.company_id = ${companyId} and v.status = 'completed' and v.date >= ${since < yearAgo ? since : yearAgo}::date and v.date <= ${today}::date
      and v.total_cents > 0 and ${notSample("v")}`)).map((v) => ({ day: v.day, value: Number(v.cents), recurring: !!v.recurring }));
  const averageOf = (list: Dated[]) => byMonth(list, months, (xs) => (xs.length ? Math.round(xs.reduce((a, b) => a + b, 0) / xs.length) : null));
  const averageProject = averageOf(work.filter((w) => !w.recurring));
  const averageRecurring = averageOf(work.filter((w) => w.recurring));
  const yearWork = work.filter((w) => w.day >= yearAgo);

  /* ───── Revenue by service (paid invoices, last 12 months) ───── */
  const bySvc = await rows<{ name: string | null; cents: number }>(sql`
    select st.name, sum(l.amount_cents * case when i.subtotal_cents > 0 then greatest(0, i.subtotal_cents - i.discount_cents)::float / i.subtotal_cents else 1 end)::bigint as cents
    from invoice_lines l join invoices i on i.id = l.invoice_id left join service_types st on st.id = l.service_type_id
    where i.company_id = ${companyId} and i.status = 'paid' and i.issue_date >= ${yearAgo}::date and not l.is_late_fee and ${notSample("i")}
    group by st.name having sum(l.amount_cents) > 0 order by 2 desc`);
  const services = bySvc.map((s) => ({ name: s.name ?? "Other items", cents: Number(s.cents) }));
  const top = services.filter((s) => s.name !== "Other items").slice(0, 5);
  const restCents = services.filter((s) => !top.includes(s)).reduce((t, s) => t + s.cents, 0);
  const revenueByService = [...top, ...(restCents > 0 ? [{ name: "Other", cents: restCents }] : [])];

  /* ───── Scheduled: potential revenue, booked out ───── */
  const sunday = addDaysYmd(today, -weekday(today));
  const nextSunday = addDaysYmd(sunday, 7);
  const lastDay = addDaysYmd(nextSunday, 27);
  const sched = (await rows<{ day: string; hours: number | null; cents: number; invoiced: boolean }>(sql`
    select to_char(v.date, 'YYYY-MM-DD') as day, v.budgeted_hours as hours, v.total_cents as cents,
      (v.billing = 'invoice' and v.level_agreement_id is null) as invoiced
    from visits v where v.company_id = ${companyId} and v.status <> 'skipped' and v.date between ${sunday}::date and ${lastDay}::date and ${notSample("v")}`))
    .map((v) => ({ day: v.day, hours: Number(v.hours ?? 0), cents: v.invoiced ? Number(v.cents) : 0 }));
  const period = (from: string, to: string): KpiPeriod => {
    const list = sched.filter((v) => v.day >= from && v.day <= to);
    return { from, to, hours: round(list.reduce((t, v) => t + v.hours, 0)), cents: list.reduce((t, v) => t + v.cents, 0) };
  };
  const tomorrow = addDaysYmd(today, 1);

  const people = (await dispatchPeople(companyId)).filter((p) => !p.excluded);
  const weekCap = (days: number) => people.reduce((t, p) => t + Math.min(p.dailyHours * days, p.weeklyHours ?? Infinity), 0);
  const weeklyHours = round(weekCap(5), 1);
  const hol = await holidaysOn(companyId, nextSunday, lastDay);
  const weeks: KpiWeek[] = [0, 1, 2, 3].map((i) => {
    const from = addDaysYmd(nextSunday, i * 7), to = addDaysYmd(from, 6);
    let workdays = 0;
    for (let d = addDaysYmd(from, 1); d < to; d = addDaysYmd(d, 1)) if (!hol[d]) workdays++;
    return { from, to, hours: round(sched.filter((v) => v.day >= from && v.day <= to).reduce((t, v) => t + v.hours, 0), 1), capacity: round(weekCap(workdays), 1) };
  });
  // Booked solid through the Saturday before the first week with room (none when next week has room).
  const open = weeks.findIndex((w) => w.capacity <= 0 || w.hours < w.capacity);
  const fullThrough = open === 0 ? null : open === -1 ? weeks[3].to : weeks[open - 1].to;
  const until = (co?.dispatch as { bookedOutUntil?: string | null } | null)?.bookedOutUntil ?? null;

  /* ───── Service area ───── */
  const settings = await dispatchSettings(companyId);
  let averageMiles: number | null = null, radiusMiles: number | null = null;
  if (settings.depot) {
    const served = await rows<{ lat: number; lng: number }>(sql`
      select distinct p.id, p.lat, p.lng
      from visits v join properties p on p.id = v.property_id
      where v.company_id = ${companyId} and v.status <> 'skipped' and v.date between ${yearAgo}::date and ${today}::date
        and p.lat is not null and p.lng is not null and not p.sample and ${notSample("v")}`);
    const miles = served.map((p) => milesBetween(settings.depot!, { lat: Number(p.lat), lng: Number(p.lng) }));
    // The last 30 days' completed work orders, each at its property's distance.
    const recentVisits = await rows<{ lat: number; lng: number }>(sql`
      select p.lat, p.lng from visits v join properties p on p.id = v.property_id
      where v.company_id = ${companyId} and v.status = 'completed' and v.date between ${since30}::date and ${today}::date
        and p.lat is not null and p.lng is not null and not p.sample and ${notSample("v")}`);
    const a = avg(recentVisits.map((p) => milesBetween(settings.depot!, { lat: Number(p.lat), lng: Number(p.lng) })));
    averageMiles = a == null ? null : round(a);
    radiusMiles = miles.length ? round(Math.max(...miles)) : null;
  }

  return {
    today, months,
    timeToClose, closeRatio, leadResponse, timeToGetPaid, laborEfficiency,
    attrition: { thisMonth: attritionMonths[11], months: attritionMonths },
    lifetimeValueRecurringCents: perCustomer(collected.filter((c) => recurringCustomers.has(c.customer))),
    annualValueRecurringCents: perCustomer(lastYear.filter((c) => recurringCustomers.has(c.customer))),
    annualValueProjectCents: perCustomer(lastYear.filter((c) => !recurringCustomers.has(c.customer))),
    potential: { today: period(today, today), tomorrow: period(tomorrow, tomorrow), thisWeek: period(sunday, addDaysYmd(sunday, 6)) },
    serviceArea: { hasBusinessAddress: !!settings.depot, averageMiles, radiusMiles },
    capacity: { employees: people.length, hoursPerEmployee: people.length ? round(weeklyHours / people.length, 1) : 0, weeklyHours },
    bookedOut: { weeks, until, fullThrough },
    revenueByService,
    effectiveRate: { thisMonth: effectiveMonths[11], months: effectiveMonths },
    averageProject: { thisMonth: averageProject[11], months: averageProject },
    averageRecurring: { thisMonth: averageRecurring[11], months: averageRecurring },
    monthRevenue: { thisMonth: monthRevenue[11], months: monthRevenue },
    recurringVsProject: {
      recurringCents: yearWork.filter((w) => w.recurring).reduce((t, w) => t + w.value, 0),
      projectCents: yearWork.filter((w) => !w.recurring).reduce((t, w) => t + w.value, 0),
    },
  };
}

/** The date the office says it's booked out until (kept with the dispatch settings); null clears it. */
export async function setBookedOutUntil(companyId: string, until: string | null) {
  const [co] = await db.select({ s: companies.dispatchSettings }).from(companies).where(eq(companies.id, companyId));
  await db.update(companies).set({ dispatchSettings: { ...((co?.s ?? {}) as object), bookedOutUntil: until } as never }).where(eq(companies.id, companyId));
  return { until };
}
