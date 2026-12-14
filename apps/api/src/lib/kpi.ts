import { and, asc, eq, inArray, sql, type SQL } from "drizzle-orm";
import {
  customerName, kpiMonths, kpiRangeLabel, milesBetween, monthEnd, yearEarlier,
  type KpiCockpit, type KpiColumn, type KpiDetail, type KpiDetailQuery, type KpiDetailRow, type KpiFilters, type KpiMonths,
  type KpiPeriod, type KpiRange, type KpiRolling, type KpiWeek,
} from "@crewdesk/shared";
import { db } from "../db";
import { companies, crmTags, customers, employees, mapCodes, serviceTypes } from "../db/schema";
import { dispatchPeople, dispatchSettings, holidaysOn } from "./dispatch";
import { HttpError } from "./errors";
import { addDaysYmd, localParts } from "./tz";

/**
 * The KPI Cockpit's numbers, worked out from the company's own records: estimates, invoices and
 * payments, work orders, recurring packages, the time clock and dispatch capacity. Sample customers
 * (the demo ones) are left out of everything.
 *
 * Filters narrow every number at once: a date range (in place of the last 30 days, this month and the
 * last 12 months), a tag (on the customer or the property), a service (records with that service; money
 * counts that service's share), a Map Code (the property's) and a tech (work orders they were on, the
 * invoices for them and the money paid on those; estimates they wrote; their time clock and capacity).
 *
 * The same rows that make each number make its list (`kpiDetail`), so a list always adds up to its tile.
 */

/* ───────────── Small helpers ───────────── */

const rows = async <T>(q: SQL) => (await db.execute<T & Record<string, unknown>>(q)).rows as T[];
const round = (x: number, places = 2) => Math.round(x * 10 ** places) / 10 ** places;
const avg = (xs: number[]) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : null);
const total = (xs: number[]) => (xs.length ? xs.reduce((a, b) => a + b, 0) : null);
const share = (xs: number[]) => (xs.length ? (xs.filter((x) => x > 0).length / xs.length) * 100 : null);
/** The weekday of a "YYYY-MM-DD" (0 = Sunday). */
const weekday = (d: string) => new Date(`${d}T12:00:00Z`).getUTCDay();
const inRange = (d: string | null | undefined, r: KpiRange) => !!d && d >= r.from && d <= r.to;
const monthRange = (m: string): KpiRange => ({ from: `${m}-01`, to: monthEnd(m) });
const yearBack = (r: KpiRange): KpiRange => ({ from: yearEarlier(r.from), to: yearEarlier(r.to) });
const minDay = (...ds: string[]) => ds.reduce((a, b) => (a < b ? a : b));

type Dated = { day: string; value: number };
function figure(items: Dated[], r: KpiRange, pick: (xs: number[]) => number | null) {
  const v = pick(items.filter((x) => inRange(x.day, r)).map((x) => x.value));
  return v == null ? null : round(v);
}
function byMonth(items: Dated[], months: string[], pick: (xs: number[]) => number | null): KpiMonths {
  return months.map((m) => figure(items, monthRange(m), pick));
}

/* ───────────── The window and the filters ───────────── */

interface Ctx {
  companyId: string; tz: string; today: string; f: KpiFilters; custom: boolean;
  /** The first table's window; "this month"; the trailing 12 months. All three are the dates picked, when picked. */
  win: KpiRange; month: KpiRange; year: KpiRange;
  months: string[];
  /** The earliest day any number looks at (a year earlier still for last year's revenue). */
  lo: string;
  bookedOutUntil: string | null;
}

async function context(companyId: string, f: KpiFilters, now: Date): Promise<Ctx> {
  const [co] = await db.select({ tz: companies.timezone, dispatch: companies.dispatchSettings }).from(companies).where(eq(companies.id, companyId));
  const tz = co?.tz ?? "America/Chicago";
  const today = localParts(now, tz).date;
  const custom = !!(f.from && f.to);
  let picked: KpiRange | null = null;
  if (custom) {
    if (f.from! > today) throw new HttpError(400, "Pick dates up to today: the cockpit looks back (what's scheduled ahead is in Booked Out For).");
    picked = { from: f.from!, to: f.to! < today ? f.to! : today };
  }
  const win = picked ?? { from: addDaysYmd(today, -29), to: today };
  const month = picked ?? { from: `${today.slice(0, 7)}-01`, to: today };
  const year = picked ?? { from: addDaysYmd(today, -364), to: today };
  const months = kpiMonths(win.to);
  return {
    companyId, tz, today, f, custom, win, month, year, months,
    lo: minDay(`${months[0]}-01`, year.from, win.from),
    bookedOutUntil: (co?.dispatch as { bookedOutUntil?: string | null } | null)?.bookedOutUntil ?? null,
  };
}

const A = (s: string) => sql.raw(s);
const dayOf = (c: Ctx, col: string) => sql`to_char(${A(col)} at time zone ${c.tz}, 'YYYY-MM-DD')`;
const dateOf = (c: Ctx, col: string) => sql`(${A(col)} at time zone ${c.tz})::date`;
const all = (parts: SQL[]) => sql.join(parts, sql` and `);

/** The customer and property side of the filters (and never a demo customer). `prop` is a column or expression. */
function scope(c: Ctx, cust: string, prop: string): SQL[] {
  const parts: SQL[] = [sql`not exists (select 1 from customers sc where sc.id = ${A(cust)} and sc.sample)`];
  if (c.f.tagId) {
    parts.push(sql`(exists (select 1 from customers tc where tc.id = ${A(cust)} and ${c.f.tagId}::uuid = any(tc.tag_ids))
      or exists (select 1 from properties tp where tp.id = ${A(prop)} and ${c.f.tagId}::uuid = any(tp.tag_ids)))`);
  }
  if (c.f.mapCode) parts.push(sql`exists (select 1 from properties mp where mp.id = ${A(prop)} and mp.map_code = ${c.f.mapCode})`);
  return parts;
}
const hasService = (c: Ctx, table: string, fk: string, id: string) =>
  sql`exists (select 1 from ${A(table)} sl where sl.${A(fk)} = ${A(id)} and sl.service_type_id = ${c.f.serviceTypeId}::uuid)`;
/** Invoices for work orders the tech was on. */
const techInvoice = (c: Ctx, inv: string) =>
  sql`exists (select 1 from visits tv join visit_assignees ta on ta.visit_id = tv.id where tv.invoice_id = ${A(inv)} and ta.employee_id = ${c.f.employeeId}::uuid)`;

function estimateWhere(c: Ctx, e: string) {
  const parts = scope(c, `${e}.customer_id`, `${e}.property_id`);
  if (c.f.serviceTypeId) parts.push(hasService(c, "estimate_lines", "estimate_id", `${e}.id`));
  if (c.f.employeeId) parts.push(sql`${A(e)}.created_by_id = ${c.f.employeeId}::uuid`);
  return all(parts);
}
function invoiceWhere(c: Ctx, i: string, o: { service: boolean }) {
  const parts = scope(c, `${i}.customer_id`, `${i}.property_id`);
  if (o.service && c.f.serviceTypeId) parts.push(hasService(c, "invoice_lines", "invoice_id", `${i}.id`));
  if (c.f.employeeId) parts.push(techInvoice(c, `${i}.id`));
  return all(parts);
}
function visitWhere(c: Ctx, v: string) {
  const parts = scope(c, `${v}.customer_id`, `${v}.property_id`);
  if (c.f.serviceTypeId) parts.push(hasService(c, "visit_lines", "visit_id", `${v}.id`));
  if (c.f.employeeId) parts.push(sql`exists (select 1 from visit_assignees va where va.visit_id = ${A(v)}.id and va.employee_id = ${c.f.employeeId}::uuid)`);
  return all(parts);
}
function packageWhere(c: Ctx, pk: string) {
  const parts = scope(c, `${pk}.customer_id`, `${pk}.property_id`);
  if (c.f.serviceTypeId) {
    parts.push(sql`exists (select 1 from property_package_rounds pr join package_lines pl on pl.id = pr.round_id
      where pr.property_package_id = ${A(pk)}.id and pr.included and pl.service_type_id = ${c.f.serviceTypeId}::uuid)`);
  }
  if (c.f.employeeId) {
    parts.push(sql`exists (select 1 from visits tv join visit_assignees ta on ta.visit_id = tv.id where tv.property_package_id = ${A(pk)}.id and ta.employee_id = ${c.f.employeeId}::uuid)`);
  }
  return all(parts);
}
/** With a service filter, the share of an invoice (or prepayment) that's for that service. */
const invoiceShare = (c: Ctx, i: string) => (c.f.serviceTypeId
  ? sql`coalesce((select sum(l.amount_cents) from invoice_lines l where l.invoice_id = ${A(i)}.id and l.service_type_id = ${c.f.serviceTypeId}::uuid)::float
      / nullif((select sum(l.amount_cents) from invoice_lines l where l.invoice_id = ${A(i)}.id), 0), 0)`
  : sql`1`);
const prepayShare = (c: Ctx, p: string) => (c.f.serviceTypeId
  ? sql`coalesce((select sum((x->>'quantity')::float * (x->>'unitPriceCents')::float) filter (where x->>'serviceTypeId' = ${c.f.serviceTypeId})
      / nullif(sum((x->>'quantity')::float * (x->>'unitPriceCents')::float), 0) from jsonb_array_elements(${A(p)}.lines) x), 0)`
  : sql`1`);
/** A work order's money and hours: with a service filter, only that service's lines. */
const visitCents = (c: Ctx, v: string) => (c.f.serviceTypeId
  ? sql`(select coalesce(sum(l.amount_cents), 0) from visit_lines l where l.visit_id = ${A(v)}.id and l.service_type_id = ${c.f.serviceTypeId}::uuid)`
  : sql`${A(v)}.total_cents`);
const visitHours = (c: Ctx, v: string) => (c.f.serviceTypeId
  ? sql`(select coalesce(sum(l.budgeted_hours), 0) from visit_lines l where l.visit_id = ${A(v)}.id and l.service_type_id = ${c.f.serviceTypeId}::uuid)`
  : sql`coalesce(${A(v)}.budgeted_hours, 0)`);

/* ───────────── The rows behind the numbers ───────────── */

type EstRow = { id: string; number: number; customer_id: string; status: string; total: number; sent: string; accepted: string | null; closeDays: number | null; asked: string; askedDays: number; requested: boolean };
async function estimateRows(c: Ctx): Promise<EstRow[]> {
  const r = await rows<Record<string, unknown>>(sql`
    select e.id, e.number, e.customer_id, e.status, e.total_cents, ${dayOf(c, "e.sent_at")} as sent,
      case when e.status = 'accepted' and e.responded_at is not null then ${dayOf(c, "e.responded_at")} end as accepted,
      case when e.status = 'accepted' and e.responded_at is not null then greatest(0, extract(epoch from e.responded_at - e.sent_at) / 86400) end as close_days,
      ${dayOf(c, "coalesce(e.requested_at, e.created_at)")} as asked, (e.requested_at is not null) as requested,
      greatest(0, extract(epoch from e.sent_at - coalesce(e.requested_at, e.created_at)) / 86400) as asked_days
    from estimates e
    where e.company_id = ${c.companyId} and e.sent_at is not null and ${dateOf(c, "e.sent_at")} >= ${c.lo}::date - 400 and ${estimateWhere(c, "e")}`);
  return r.map((x) => ({
    id: String(x.id), number: Number(x.number), customer_id: String(x.customer_id), status: String(x.status), total: Number(x.total_cents), sent: String(x.sent),
    accepted: (x.accepted as string | null) ?? null, closeDays: x.close_days == null ? null : Number(x.close_days), asked: String(x.asked), askedDays: Number(x.asked_days), requested: !!x.requested,
  }));
}

type PaidRow = { id: string; number: number | null; customer_id: string; total: number; sent: string; paid: string; days: number };
async function paidInvoiceRows(c: Ctx): Promise<PaidRow[]> {
  const r = await rows<Record<string, unknown>>(sql`
    select i.id, i.number, i.customer_id, i.total_cents, to_char(p.paid_on, 'YYYY-MM-DD') as paid,
      to_char(coalesce(i.sent_on, ${dateOf(c, "i.emailed_at")}, ${dateOf(c, "i.mailed_at")}, i.issue_date), 'YYYY-MM-DD') as sent,
      greatest(0, p.paid_on - coalesce(i.sent_on, ${dateOf(c, "i.emailed_at")}, ${dateOf(c, "i.mailed_at")}, i.issue_date)) as days
    from invoices i
    join (select invoice_id, max(received_on) as paid_on from invoice_payments
          where company_id = ${c.companyId} and status = 'completed' and method <> 'prepaid' group by invoice_id) p on p.invoice_id = i.id
    where i.company_id = ${c.companyId} and i.status = 'paid' and p.paid_on >= ${c.lo}::date and ${invoiceWhere(c, "i", { service: true })}`);
  return r.map((x) => ({ id: String(x.id), number: x.number == null ? null : Number(x.number), customer_id: String(x.customer_id), total: Number(x.total_cents), sent: String(x.sent), paid: String(x.paid), days: Number(x.days) }));
}

type TimedRow = { id: string; number: number; title: string; customer_id: string; day: string; budgeted: number; actual: number };
async function timedRows(c: Ctx): Promise<TimedRow[]> {
  const r = await rows<Record<string, unknown>>(sql`
    select v.id, v.number, v.title, v.customer_id, ${dayOf(c, "v.completed_at")} as day, v.budgeted_hours * 60 as budgeted,
      coalesce(v.timed_minutes, extract(epoch from v.completed_at - coalesce(v.resumed_at, v.started_at)) / 60 + v.worked_before_minutes) as actual
    from visits v
    where v.company_id = ${c.companyId} and v.status = 'completed' and v.completed_at is not null and v.started_at is not null
      and coalesce(v.budgeted_hours, 0) > 0 and ${dateOf(c, "v.completed_at")} >= ${c.lo}::date and ${visitWhere(c, "v")}`);
  return r.map((x) => ({ id: String(x.id), number: Number(x.number), title: String(x.title), customer_id: String(x.customer_id), day: String(x.day), budgeted: Number(x.budgeted), actual: Number(x.actual) }))
    .filter((v) => v.actual >= 1 && v.actual <= 24 * 60);
}

type PkgRow = { id: string; customer_id: string; property_id: string; name: string; started: string; cancelled: string | null };
async function packageRows(c: Ctx): Promise<PkgRow[]> {
  const r = await rows<Record<string, unknown>>(sql`
    select pk.id, pk.customer_id, pk.property_id, pk.package_name as name, to_char(pk.started_on, 'YYYY-MM-DD') as started,
      case when pk.status = 'cancelled' then coalesce(${dayOf(c, "pk.cancelled_at")}, ${dayOf(c, "pk.updated_at")}) end as cancelled
    from property_packages pk where pk.company_id = ${c.companyId} and ${packageWhere(c, "pk")}`);
  return r.map((x) => ({ id: String(x.id), customer_id: String(x.customer_id), property_id: String(x.property_id), name: String(x.name), started: String(x.started), cancelled: (x.cancelled as string | null) ?? null }));
}
function attritionIn(pkgs: PkgRow[], r: KpiRange) {
  const running = pkgs.filter((p) => p.started <= r.to && (!p.cancelled || p.cancelled >= r.from));
  const gone = running.filter((p) => inRange(p.cancelled, r));
  return { running, gone, pct: running.length ? round((gone.length / running.length) * 100, 1) : null };
}

/** Money in: payments on invoices (not those made from a prepayment) and prepayments, less refunds; all of it, ever. */
type CashRow = { kind: "payment" | "prepayment"; id: string; invoice_id: string | null; invoice_number: number | null; customer_id: string; day: string; cents: number; method: string };
async function cashRows(c: Ctx): Promise<CashRow[]> {
  const r = await rows<Record<string, unknown>>(sql`
    select 'payment' as kind, p.id, p.invoice_id, i.number as invoice_number, p.customer_id, to_char(p.received_on, 'YYYY-MM-DD') as day,
      round((p.amount_cents - p.refunded_cents) * ${invoiceShare(c, "i")}) as cents, p.method
    from invoice_payments p join invoices i on i.id = p.invoice_id
    where p.company_id = ${c.companyId} and p.status = 'completed' and p.method <> 'prepaid' and ${invoiceWhere(c, "i", { service: false })}
    union all
    select 'prepayment', pre.id, null::uuid, null::int, pre.customer_id, to_char(pre.received_on, 'YYYY-MM-DD'),
      round((pre.amount_cents - pre.refunded_cents) * ${prepayShare(c, "pre")}), coalesce(pre.method, 'other')
    from prepayments pre
    where pre.company_id = ${c.companyId} and pre.received_on is not null and pre.status in ('open', 'closed')
      and ${all(scope(c, "pre.customer_id", "coalesce(pre.property_ids[1], pre.property_id)"))} ${c.f.employeeId ? sql`and false` : sql``}`);
  return r.map((x) => ({
    kind: x.kind as CashRow["kind"], id: String(x.id), invoice_id: (x.invoice_id as string | null) ?? null, invoice_number: x.invoice_number == null ? null : Number(x.invoice_number),
    customer_id: String(x.customer_id), day: String(x.day), cents: Number(x.cents), method: String(x.method),
  })).filter((x) => x.cents !== 0);
}

/** Customers with recurring work: a package, a repeating series or level billing, ever. */
async function recurringCustomers(c: Ctx) {
  return new Set((await rows<{ id: string }>(sql`
    select customer_id as id from property_packages where company_id = ${c.companyId}
    union select customer_id from visit_series where company_id = ${c.companyId}
    union select customer_id from level_billing_agreements where company_id = ${c.companyId}`)).map((r) => r.id));
}
function perCustomer(list: CashRow[]) {
  const by = new Map<string, { cents: number; n: number }>();
  for (const x of list) { const b = by.get(x.customer_id) ?? { cents: 0, n: 0 }; b.cents += x.cents; b.n++; by.set(x.customer_id, b); }
  const paying = [...by].filter(([, b]) => b.cents > 0);
  return { paying, value: paying.length ? Math.round(paying.reduce((t, [, b]) => t + b.cents, 0) / paying.length) : null };
}

/** Why the effective rate can't be worked out with these filters (null: it can). */
const effectiveBlocked = (c: Ctx) => (c.f.tagId || c.f.serviceTypeId || c.f.mapCode
  ? "Not worked out with a tag, service or Map Code filter: time-clock hours aren't kept by customer or service." : null);
type ClockRow = { employee_id: string; day: string; hours: number };
async function clockRows(c: Ctx): Promise<ClockRow[]> {
  const r = await rows<Record<string, unknown>>(sql`
    select t.employee_id, ${dayOf(c, "t.clock_in")} as day, extract(epoch from t.clock_out - t.clock_in) / 3600 as hours
    from time_entries t join employees e on e.id = t.employee_id
    where t.company_id = ${c.companyId} and t.clock_out is not null and not e.capacity_excluded and ${dateOf(c, "t.clock_in")} >= ${c.lo}::date
      ${c.f.employeeId ? sql`and t.employee_id = ${c.f.employeeId}::uuid` : sql``}`);
  return r.map((x) => ({ employee_id: String(x.employee_id), day: String(x.day), hours: Number(x.hours) }));
}

type WorkRow = { id: string; number: number; title: string; customer_id: string; day: string; cents: number; recurring: boolean };
async function workRows(c: Ctx): Promise<WorkRow[]> {
  const r = await rows<Record<string, unknown>>(sql`
    select v.id, v.number, v.title, v.customer_id, to_char(v.date, 'YYYY-MM-DD') as day, ${visitCents(c, "v")} as cents,
      (v.property_package_id is not null or v.series_id is not null or v.level_agreement_id is not null) as recurring
    from visits v where v.company_id = ${c.companyId} and v.status = 'completed' and v.date >= ${c.lo}::date and v.date <= ${c.today}::date and ${visitWhere(c, "v")}`);
  return r.map((x) => ({ id: String(x.id), number: Number(x.number), title: String(x.title), customer_id: String(x.customer_id), day: String(x.day), cents: Number(x.cents), recurring: !!x.recurring }))
    .filter((v) => v.cents > 0);
}

type LineRow = { invoice_id: string; number: number | null; customer_id: string; issued: string; name: string; cents: number };
/** Paid invoices' lines over a range, after the invoice's discount (late fees left out). */
async function paidLineRows(c: Ctx, r: KpiRange): Promise<LineRow[]> {
  const out = await rows<Record<string, unknown>>(sql`
    select i.id as invoice_id, i.number, i.customer_id, to_char(i.issue_date, 'YYYY-MM-DD') as issued, coalesce(st.name, 'Other items') as name,
      round(l.amount_cents * case when i.subtotal_cents > 0 then greatest(0, i.subtotal_cents - i.discount_cents)::float / i.subtotal_cents else 1 end) as cents
    from invoice_lines l join invoices i on i.id = l.invoice_id left join service_types st on st.id = l.service_type_id
    where i.company_id = ${c.companyId} and i.status = 'paid' and i.issue_date between ${r.from}::date and ${r.to}::date and not l.is_late_fee
      and ${invoiceWhere(c, "i", { service: false })} ${c.f.serviceTypeId ? sql`and l.service_type_id = ${c.f.serviceTypeId}::uuid` : sql``}`);
  return out.map((x) => ({ invoice_id: String(x.invoice_id), number: x.number == null ? null : Number(x.number), customer_id: String(x.customer_id), issued: String(x.issued), name: String(x.name), cents: Number(x.cents) }))
    .filter((x) => x.cents > 0);
}
function topServices(lines: LineRow[]) {
  const by = new Map<string, number>();
  for (const l of lines) by.set(l.name, (by.get(l.name) ?? 0) + l.cents);
  const named = [...by].filter(([n]) => n !== "Other items").sort((a, b) => b[1] - a[1]).slice(0, 5).map(([n]) => n);
  return { by, named };
}

type SchedRow = { id: string; number: number; title: string; customer_id: string; day: string; hours: number; cents: number; invoiced: boolean };
async function schedRows(c: Ctx, r: KpiRange): Promise<SchedRow[]> {
  const out = await rows<Record<string, unknown>>(sql`
    select v.id, v.number, v.title, v.customer_id, to_char(v.date, 'YYYY-MM-DD') as day, ${visitHours(c, "v")} as hours, ${visitCents(c, "v")} as cents,
      (v.billing = 'invoice' and v.level_agreement_id is null) as invoiced
    from visits v where v.company_id = ${c.companyId} and v.status <> 'skipped' and v.date between ${r.from}::date and ${r.to}::date and ${visitWhere(c, "v")}
    order by v.date, v.start_time nulls last, v.number`);
  return out.map((x) => ({ id: String(x.id), number: Number(x.number), title: String(x.title), customer_id: String(x.customer_id), day: String(x.day), hours: Number(x.hours ?? 0), cents: x.invoiced ? Number(x.cents) : 0, invoiced: !!x.invoiced }));
}

type ServedRow = { visit_id: string; property_id: string; customer_id: string; address: string; day: string; completed: boolean; miles: number };
/** Work orders at properties on the map over the window and the year window, with each property's miles from the business. */
async function servedRows(c: Ctx, depot: { lat: number; lng: number }): Promise<ServedRow[]> {
  const out = await rows<Record<string, unknown>>(sql`
    select v.id as visit_id, p.id as property_id, v.customer_id, concat_ws(', ', p.street, p.city) as address, to_char(v.date, 'YYYY-MM-DD') as day,
      (v.status = 'completed') as completed, p.lat, p.lng
    from visits v join properties p on p.id = v.property_id
    where v.company_id = ${c.companyId} and v.status <> 'skipped' and v.date between ${minDay(c.win.from, c.year.from)}::date and ${c.today}::date
      and p.lat is not null and p.lng is not null and not p.sample and ${visitWhere(c, "v")}`);
  return out.map((x) => ({
    visit_id: String(x.visit_id), property_id: String(x.property_id), customer_id: String(x.customer_id), address: String(x.address), day: String(x.day), completed: !!x.completed,
    miles: milesBetween(depot, { lat: Number(x.lat), lng: Number(x.lng) }),
  }));
}
function serviceArea(served: ServedRow[], c: Ctx) {
  const recent = served.filter((s) => s.completed && inRange(s.day, c.win));
  const year = served.filter((s) => inRange(s.day, c.year));
  const a = avg(recent.map((s) => s.miles));
  return { recent, year, averageMiles: a == null ? null : round(a), radiusMiles: year.length ? round(Math.max(...year.map((s) => s.miles))) : null };
}

async function capacityPeople(c: Ctx) {
  return (await dispatchPeople(c.companyId)).filter((p) => !p.excluded && (!c.f.employeeId || p.id === c.f.employeeId));
}
const weekHours = (p: { dailyHours: number; weeklyHours: number | null }, days: number) => Math.min(p.dailyHours * days, p.weeklyHours ?? Infinity);

/** The next 4 weeks, Sunday to Saturday, starting next Sunday. */
function nextWeeks(today: string) {
  const next = addDaysYmd(today, 7 - weekday(today));
  return [0, 1, 2, 3].map((i) => ({ from: addDaysYmd(next, i * 7), to: addDaysYmd(next, i * 7 + 6) }));
}
const thisWeek = (today: string): KpiRange => { const s = addDaysYmd(today, -weekday(today)); return { from: s, to: addDaysYmd(s, 6) }; };

/* ───────────── The cockpit ───────────── */

export async function kpiCockpit(companyId: string, f: KpiFilters = {}, now = new Date()): Promise<KpiCockpit> {
  const c = await context(companyId, f, now);
  const { months } = c;
  const [ests, paid, timed, pkgs, cash, recurring, work] = await Promise.all([
    estimateRows(c), paidInvoiceRows(c), timedRows(c), packageRows(c), cashRows(c), recurringCustomers(c), workRows(c),
  ]);

  const accepted = ests.filter((e) => e.accepted).map((e) => ({ day: e.accepted!, value: e.closeDays! }));
  const sentItems = ests.filter((e) => e.sent >= c.lo);
  const rolling = (items: Dated[], pick: (xs: number[]) => number | null): KpiRolling => ({ value: figure(items, c.win, pick), months: byMonth(items, months, pick) });
  const efficiency = (list: TimedRow[]) => { const a = list.reduce((t, v) => t + v.actual, 0); return a ? round((list.reduce((t, v) => t + v.budgeted, 0) / a) * 100, 1) : null; };

  // Money in.
  const cashItems = cash.map((x) => ({ day: x.day, value: x.cents }));
  const monthRevenue = byMonth(cashItems, months, total);
  const ytd: KpiRange = { from: `${c.month.to.slice(0, 4)}-01-01`, to: c.month.to };
  const sumIn = (r: KpiRange) => cash.filter((x) => inRange(x.day, r)).reduce((t, x) => t + x.cents, 0);

  // The effective rate: collected per time-clock hour.
  const blocked = effectiveBlocked(c);
  const clock = blocked ? [] : await clockRows(c);
  const rate = (r: KpiRange) => {
    const hours = clock.filter((x) => inRange(x.day, r)).reduce((t, x) => t + x.hours, 0);
    const cents = figure(cashItems, r, total);
    return hours > 0 && cents != null ? Math.round(cents / hours) : null;
  };

  // Work done, scheduled and booked.
  const avgCents = (list: WorkRow[], r: KpiRange) => { const xs = list.filter((w) => inRange(w.day, r)).map((w) => w.cents); return xs.length ? Math.round(xs.reduce((a, b) => a + b, 0) / xs.length) : null; };
  const oneTime = work.filter((w) => !w.recurring), recur = work.filter((w) => w.recurring);
  const weeks4 = nextWeeks(c.today);
  const week = thisWeek(c.today);
  const sched = await schedRows(c, { from: week.from, to: weeks4[3].to });
  const period = (r: KpiRange): KpiPeriod => {
    const list = sched.filter((v) => inRange(v.day, r));
    return { ...r, hours: round(list.reduce((t, v) => t + v.hours, 0)), cents: list.reduce((t, v) => t + v.cents, 0) };
  };
  const tomorrow = addDaysYmd(c.today, 1);
  const people = await capacityPeople(c);
  const weeklyHours = round(people.reduce((t, p) => t + weekHours(p, 5), 0), 1);
  const hol = await holidaysOn(companyId, weeks4[0].from, weeks4[3].to);
  const weeks: KpiWeek[] = weeks4.map((w) => {
    let days = 0;
    for (let d = addDaysYmd(w.from, 1); d < w.to; d = addDaysYmd(d, 1)) if (!hol[d]) days++;
    return { ...w, hours: round(sched.filter((v) => inRange(v.day, w)).reduce((t, v) => t + v.hours, 0), 1), capacity: round(people.reduce((t, p) => t + weekHours(p, days), 0), 1) };
  });
  const open = weeks.findIndex((w) => w.capacity <= 0 || w.hours < w.capacity);

  // Revenue by service.
  const lines = await paidLineRows(c, c.year);
  const { by, named } = topServices(lines);
  const rest = [...by].filter(([n]) => !named.includes(n)).reduce((t, [, cents]) => t + cents, 0);

  // Service area.
  const settings = await dispatchSettings(companyId);
  const area = settings.depot ? serviceArea(await servedRows(c, settings.depot), c) : null;

  const yearWork = work.filter((w) => inRange(w.day, c.year));
  return {
    today: c.today, months, window: { ...c.win, custom: c.custom }, monthWindow: c.month, yearWindow: c.year, filters: f,
    timeToClose: rolling(accepted, avg),
    closeRatio: rolling(sentItems.map((e) => ({ day: e.sent, value: e.accepted ? 1 : 0 })), share),
    leadResponse: rolling(sentItems.map((e) => ({ day: e.sent, value: e.askedDays })), avg),
    timeToGetPaid: rolling(paid.map((x) => ({ day: x.paid, value: x.days })), avg),
    laborEfficiency: { value: efficiency(timed.filter((v) => inRange(v.day, c.win))), months: months.map((m) => efficiency(timed.filter((v) => inRange(v.day, monthRange(m))))) },
    attrition: { thisMonth: attritionIn(pkgs, c.month).pct, months: months.map((m) => attritionIn(pkgs, monthRange(m)).pct) },
    lifetimeValueRecurringCents: perCustomer(cash.filter((x) => recurring.has(x.customer_id) && x.day <= c.year.to)).value,
    annualValueRecurringCents: perCustomer(cash.filter((x) => recurring.has(x.customer_id) && inRange(x.day, c.year))).value,
    annualValueProjectCents: perCustomer(cash.filter((x) => !recurring.has(x.customer_id) && inRange(x.day, c.year))).value,
    potential: { today: period({ from: c.today, to: c.today }), tomorrow: period({ from: tomorrow, to: tomorrow }), thisWeek: period(week) },
    serviceArea: { hasBusinessAddress: !!settings.depot, averageMiles: area?.averageMiles ?? null, radiusMiles: area?.radiusMiles ?? null },
    capacity: { employees: people.length, hoursPerEmployee: people.length ? round(weeklyHours / people.length, 1) : 0, weeklyHours },
    bookedOut: { weeks, until: c.bookedOutUntil, fullThrough: open === 0 ? null : open === -1 ? weeks[3].to : weeks[open - 1].to },
    revenueByService: [...named.map((n) => ({ name: n, cents: by.get(n)! })), ...(rest > 0 ? [{ name: "Other", cents: rest }] : [])],
    effectiveRate: { thisMonth: blocked ? null : rate(c.month), months: blocked ? months.map(() => null) : months.map((m) => rate(monthRange(m))), unavailable: blocked },
    averageProject: { thisMonth: avgCents(oneTime, c.month), months: months.map((m) => avgCents(oneTime, monthRange(m))) },
    averageRecurring: { thisMonth: avgCents(recur, c.month), months: months.map((m) => avgCents(recur, monthRange(m))) },
    monthRevenue: {
      thisMonth: figure(cashItems, c.month, total), lastYear: figure(cashItems, yearBack(c.month), total),
      months: monthRevenue, lastYearMonths: byMonth(cashItems, months.map(yearEarlier), total),
      yearToDate: { ...ytd, cents: sumIn(ytd), lastYearCents: sumIn(yearBack(ytd)) },
      firstPaymentOn: cash.length ? cash.reduce((a, x) => (x.day < a ? x.day : a), cash[0].day) : null,
    },
    recurringVsProject: {
      recurringCents: yearWork.filter((w) => w.recurring).reduce((t, w) => t + w.cents, 0),
      projectCents: yearWork.filter((w) => !w.recurring).reduce((t, w) => t + w.cents, 0),
    },
  };
}

/** The date the office says it's booked out until (kept with the dispatch settings); null clears it. */
export async function setBookedOutUntil(companyId: string, until: string | null) {
  const [co] = await db.select({ s: companies.dispatchSettings }).from(companies).where(eq(companies.id, companyId));
  await db.update(companies).set({ dispatchSettings: { ...((co?.s ?? {}) as object), bookedOutUntil: until } as never }).where(eq(companies.id, companyId));
  return { until };
}

/** What the filters can be set to: the company's tags, services, Map Codes and the people who do the work. */
export async function kpiOptions(companyId: string) {
  const [tags, services, codes, people] = await Promise.all([
    db.select({ id: crmTags.id, name: crmTags.name }).from(crmTags).where(and(eq(crmTags.companyId, companyId), eq(crmTags.archived, false))).orderBy(asc(crmTags.name)),
    db.select({ id: serviceTypes.id, name: serviceTypes.name, active: serviceTypes.active }).from(serviceTypes).where(eq(serviceTypes.companyId, companyId)).orderBy(asc(serviceTypes.name)),
    db.select({ code: mapCodes.code, name: mapCodes.name }).from(mapCodes).where(eq(mapCodes.companyId, companyId)).orderBy(asc(mapCodes.code)),
    dispatchPeople(companyId),
  ]);
  return { tags, services, mapCodes: codes, people: people.map((p) => ({ id: p.id, name: p.name })) };
}

/* ───────────── The list behind a number ───────────── */

const LIMIT = 500;
const col = (key: string, label: string, kind: KpiColumn["kind"] = "text"): KpiColumn => ({ key, label, kind });
const money = (cents: number) => (cents / 100).toLocaleString("en-US", { style: "currency", currency: "USD" });
const one = (n: number) => n.toLocaleString("en-US", { maximumFractionDigits: 1 });
const plural = (n: number, word: string, many = `${word}s`) => `${n.toLocaleString("en-US")} ${n === 1 ? word : many}`;
const ESTIMATE_STATUS: Record<string, string> = { accepted: "Accepted", sent: "Waiting", declined: "Declined", changes: "Changes asked", draft: "Draft" };

async function namesOf(ids: string[]) {
  const list = [...new Set(ids)];
  const cs = list.length ? await db.select().from(customers).where(inArray(customers.id, list)) : [];
  return new Map(cs.map((x) => [x.id, customerName(x)]));
}

/** "Tag: HOA · Service: Aeration", for a list's heading. */
async function filterNote(c: Ctx) {
  const bits: string[] = [];
  if (c.f.tagId) { const [t] = await db.select({ n: crmTags.name }).from(crmTags).where(and(eq(crmTags.id, c.f.tagId), eq(crmTags.companyId, c.companyId))); bits.push(`Tag: ${t?.n ?? "?"}`); }
  if (c.f.serviceTypeId) { const [s] = await db.select({ n: serviceTypes.name }).from(serviceTypes).where(and(eq(serviceTypes.id, c.f.serviceTypeId), eq(serviceTypes.companyId, c.companyId))); bits.push(`Service: ${s?.n ?? "?"}`); }
  if (c.f.mapCode) bits.push(`Map Code: ${c.f.mapCode}`);
  if (c.f.employeeId) { const [e] = await db.select({ f: employees.firstName, l: employees.lastName }).from(employees).where(and(eq(employees.id, c.f.employeeId), eq(employees.companyId, c.companyId))); bits.push(`Tech: ${e ? `${e.f} ${e.l}` : "?"}`); }
  return bits;
}

export async function kpiDetail(companyId: string, f: KpiFilters, q: KpiDetailQuery, now = new Date()): Promise<KpiDetail> {
  const c = await context(companyId, f, now);
  const pickMonth = (base: KpiRange) => { const r = q.month ? monthRange(q.month) : base; return q.lastYear ? yearBack(r) : r; };
  const note = await filterNote(c);
  const out = (o: { title: string; range?: KpiRange | null; rangeText?: string; summary: string | null; columns: KpiColumn[]; rows: KpiDetailRow[]; link?: KpiDetail["link"] }): KpiDetail => ({
    title: o.title, sub: [o.rangeText ?? (o.range ? kpiRangeLabel(o.range) : null), ...note].filter(Boolean).join(" · "),
    summary: o.summary, columns: o.columns, rows: o.rows.slice(0, LIMIT), more: Math.max(0, o.rows.length - LIMIT), link: o.link ?? null,
  });
  const cust = (id: string, names: Map<string, string>) => names.get(id) ?? "";

  switch (q.metric) {
    case "timeToClose": case "closeRatio": case "leadResponse": {
      const r = pickMonth(c.win);
      const ests = await estimateRows(c);
      if (q.metric === "timeToClose") {
        const list = ests.filter((e) => inRange(e.accepted, r)).sort((a, b) => b.closeDays! - a.closeDays!);
        const names = await namesOf(list.map((e) => e.customer_id));
        const a = avg(list.map((e) => e.closeDays!));
        return out({
          title: "Time To Close", range: r, summary: a == null ? "No estimates accepted in these dates." : `Average ${one(a)} days over ${plural(list.length, "accepted estimate")}.`,
          columns: [col("number", "Estimate"), col("customer", "Customer"), col("sent", "Sent", "date"), col("accepted", "Accepted", "date"), col("days", "Days", "days"), col("total", "Total", "money")],
          rows: list.map((e) => ({ href: `/estimates/${e.id}`, cells: { number: `#${e.number}`, customer: cust(e.customer_id, names), sent: e.sent, accepted: e.accepted, days: round(e.closeDays!, 1), total: e.total } })),
        });
      }
      const list = ests.filter((e) => inRange(e.sent, r));
      const names = await namesOf(list.map((e) => e.customer_id));
      if (q.metric === "closeRatio") {
        const won = list.filter((e) => e.accepted).length;
        list.sort((a, b) => b.sent.localeCompare(a.sent));
        return out({
          title: "Close Ratio", range: r, summary: list.length ? `${won} of ${plural(list.length, "estimate")} sent were accepted (${one((won / list.length) * 100)}%).` : "No estimates sent in these dates.",
          columns: [col("number", "Estimate"), col("customer", "Customer"), col("sent", "Sent", "date"), col("status", "Answer"), col("total", "Total", "money")],
          rows: list.map((e) => ({ href: `/estimates/${e.id}`, cells: { number: `#${e.number}`, customer: cust(e.customer_id, names), sent: e.sent, status: ESTIMATE_STATUS[e.status] ?? e.status, total: e.total } })),
        });
      }
      list.sort((a, b) => b.askedDays - a.askedDays);
      const a = avg(list.map((e) => e.askedDays));
      return out({
        title: "Lead Response Time", range: r, summary: a == null ? "No estimates sent in these dates." : `Average ${one(a)} days over ${plural(list.length, "estimate")}. Without a Requested date, the clock starts when the estimate was started.`,
        columns: [col("number", "Estimate"), col("customer", "Customer"), col("from", "From"), col("asked", "Date", "date"), col("sent", "Sent", "date"), col("days", "Days", "days")],
        rows: list.map((e) => ({ href: `/estimates/${e.id}`, cells: { number: `#${e.number}`, customer: cust(e.customer_id, names), from: e.requested ? "Requested" : "Started", asked: e.asked, sent: e.sent, days: round(e.askedDays, 1) } })),
      });
    }
    case "timeToGetPaid": {
      const r = pickMonth(c.win);
      const list = (await paidInvoiceRows(c)).filter((x) => inRange(x.paid, r)).sort((a, b) => b.days - a.days);
      const names = await namesOf(list.map((x) => x.customer_id));
      const a = avg(list.map((x) => x.days));
      return out({
        title: "Time To Get Paid", range: r, summary: a == null ? "No invoices paid in full in these dates." : `Average ${one(a)} days over ${plural(list.length, "invoice")}. Invoices paid from a prepayment aren't counted.`,
        columns: [col("number", "Invoice"), col("customer", "Customer"), col("sent", "Sent", "date"), col("paid", "Paid", "date"), col("days", "Days", "days"), col("total", "Total", "money")],
        rows: list.map((x) => ({ href: `/invoices/${x.id}`, cells: { number: x.number ? `#${x.number}` : "Draft", customer: cust(x.customer_id, names), sent: x.sent, paid: x.paid, days: x.days, total: x.total } })),
      });
    }
    case "laborEfficiency": {
      const r = pickMonth(c.win);
      const list = (await timedRows(c)).filter((v) => inRange(v.day, r)).sort((a, b) => a.budgeted / a.actual - b.budgeted / b.actual);
      const names = await namesOf(list.map((v) => v.customer_id));
      const b = list.reduce((t, v) => t + v.budgeted, 0) / 60, a = list.reduce((t, v) => t + v.actual, 0) / 60;
      return out({
        title: "Labor Efficiency", range: r,
        summary: a ? `${one(b)} budgeted hours over ${one(a)} hours on site: ${one((b / a) * 100)}%. Slowest against the budget first.` : "No completed work orders with budgeted hours and an Arrived and Completed time in these dates.",
        columns: [col("number", "Work order"), col("customer", "Customer"), col("day", "Completed", "date"), col("budgeted", "Budgeted", "hours"), col("actual", "On site", "hours"), col("pct", "Efficiency", "pct")],
        rows: list.map((v) => ({ href: `/visits/${v.id}`, cells: { number: `WO-${v.number}`, customer: cust(v.customer_id, names), day: v.day, budgeted: round(v.budgeted / 60), actual: round(v.actual / 60), pct: round((v.budgeted / v.actual) * 100, 1) } })),
      });
    }
    case "attrition": {
      const r = pickMonth(c.month);
      const { running, gone, pct } = attritionIn(await packageRows(c), r);
      const names = await namesOf(gone.map((p) => p.customer_id));
      return out({
        title: "Attrition Rate", range: r, summary: running.length ? `${gone.length} of ${plural(running.length, "running package")} cancelled (${one(pct ?? 0)}%).` : "No recurring packages running in these dates.",
        columns: [col("customer", "Customer"), col("name", "Package"), col("started", "Started", "date"), col("cancelled", "Cancelled", "date")],
        rows: gone.sort((a, b) => b.cancelled!.localeCompare(a.cancelled!)).map((p) => ({ href: `/customers/${p.customer_id}`, cells: { customer: cust(p.customer_id, names), name: p.name, started: p.started, cancelled: p.cancelled } })),
      });
    }
    case "lifetimeValueRecurring": case "annualValueRecurring": case "annualValueProject": {
      const [cash, recurring] = await Promise.all([cashRows(c), recurringCustomers(c)]);
      const life = q.metric === "lifetimeValueRecurring";
      const list = cash.filter((x) => (q.metric === "annualValueProject" ? !recurring.has(x.customer_id) : recurring.has(x.customer_id)) && (life ? x.day <= c.year.to : inRange(x.day, c.year)));
      const { paying, value } = perCustomer(list);
      const names = await namesOf(paying.map(([id]) => id));
      const title = life ? "Lifetime Value Per Recurring Client" : q.metric === "annualValueRecurring" ? (c.custom ? "Value Per Recurring Client" : "Annual Value Per Recurring Client") : (c.custom ? "Value Per Project Client" : "Annual Value Per Project Client");
      return out({
        title, range: life ? null : c.year, rangeText: life ? `Everything collected through ${kpiRangeLabel({ from: c.year.to, to: c.year.to })}` : undefined,
        summary: value == null ? "No payments from these customers." : `Average ${money(value)} over ${plural(paying.length, "paying customer")}. Recurring customers have (or had) a package, a repeating series or level billing.`,
        columns: [col("customer", "Customer"), col("n", "Payments", "num"), col("cents", "Collected", "money")],
        rows: paying.sort((a, b) => b[1].cents - a[1].cents).map(([id, b]) => ({ href: `/customers/${id}`, cells: { customer: cust(id, names), n: b.n, cents: b.cents } })),
      });
    }
    case "potential": {
      const which = q.period ?? "today";
      const r = which === "today" ? { from: c.today, to: c.today } : which === "tomorrow" ? { from: addDaysYmd(c.today, 1), to: addDaysYmd(c.today, 1) } : thisWeek(c.today);
      const list = await schedRows(c, r);
      const names = await namesOf(list.map((v) => v.customer_id));
      return out({
        title: which === "today" ? "Today" : which === "tomorrow" ? "Tomorrow" : "This Week", range: r,
        summary: `${plural(list.length, "work order")}: ${one(list.reduce((t, v) => t + v.hours, 0))} budgeted hours, ${money(list.reduce((t, v) => t + v.cents, 0))} to invoice (before tax; level billing and "no invoice" work orders show no revenue).`,
        columns: [col("number", "Work order"), col("customer", "Customer"), col("title", "Title"), col("day", "Date", "date"), col("hours", "Budgeted", "hours"), col("cents", "Revenue", "money")],
        rows: list.map((v) => ({ href: `/visits/${v.id}`, cells: { number: `WO-${v.number}`, customer: cust(v.customer_id, names), title: v.title, day: v.day, hours: round(v.hours), cents: v.invoiced ? v.cents : null } })),
        link: { href: `/calendar?v=${r.from === r.to ? "day" : "week"}&d=${r.from}`, label: "Open in the calendar" },
      });
    }
    case "bookedOut": {
      const w = q.week ?? nextWeeks(c.today)[0].from;
      const r = { from: w, to: addDaysYmd(w, 6) };
      const list = await schedRows(c, r);
      const names = await namesOf(list.map((v) => v.customer_id));
      return out({
        title: "Booked Out For", range: r, summary: `${plural(list.length, "work order")}, ${one(list.reduce((t, v) => t + v.hours, 0))} budgeted hours.`,
        columns: [col("number", "Work order"), col("customer", "Customer"), col("title", "Title"), col("day", "Date", "date"), col("hours", "Budgeted", "hours")],
        rows: list.map((v) => ({ href: `/visits/${v.id}`, cells: { number: `WO-${v.number}`, customer: cust(v.customer_id, names), title: v.title, day: v.day, hours: round(v.hours) } })),
        link: { href: `/calendar?v=week&d=${r.from}`, label: "Open in the calendar" },
      });
    }
    case "capacity": {
      const people = await capacityPeople(c);
      const sumWeek = people.reduce((t, p) => t + weekHours(p, 5), 0);
      return out({
        title: "Capacity", rangeText: "A 5-day week",
        summary: `${plural(people.length, "person", "people")}, ${one(sumWeek)} budgeted hours a week in all. Set each person's hours, or exclude office people, in New Dispatch: View, then Routing and capacity.`,
        columns: [col("name", "Person"), col("daily", "Hours a day", "hours"), col("cap", "Weekly cap", "hours"), col("week", "Hours a week", "hours")],
        rows: people.map((p) => ({ href: `/people/${p.id}`, cells: { name: p.name, daily: p.dailyHours, cap: p.weeklyHours, week: round(weekHours(p, 5), 1) } })),
      });
    }
    case "serviceArea": {
      const settings = await dispatchSettings(companyId);
      if (!settings.depot) return out({ title: "Service Area", summary: "Add the business address in Settings → Company Info to see how far your work is.", columns: [], rows: [] });
      const { recent, year, averageMiles, radiusMiles } = serviceArea(await servedRows(c, settings.depot), c);
      const byProp = new Map<string, { s: ServedRow; recent: number; last: string }>();
      for (const s of year) { const b = byProp.get(s.property_id) ?? { s, recent: 0, last: s.day }; if (s.day > b.last) b.last = s.day; byProp.set(s.property_id, b); }
      for (const s of recent) { const b = byProp.get(s.property_id) ?? { s, recent: 0, last: s.day }; b.recent++; byProp.set(s.property_id, b); }
      const list = [...byProp.values()].sort((a, b) => b.s.miles - a.s.miles);
      const names = await namesOf(list.map((x) => x.s.customer_id));
      return out({
        title: "Service Area", range: c.year,
        summary: `Average ${one(averageMiles ?? 0)} miles over ${plural(recent.length, "completed work order")} (${kpiRangeLabel(c.win)}); the farthest property is ${one(radiusMiles ?? 0)} miles out. Straight-line miles from the business address.`,
        columns: [col("address", "Property"), col("customer", "Customer"), col("miles", "Miles", "miles"), col("recent", "In the average", "num"), col("last", "Last work order", "date")],
        rows: list.map((x) => ({ href: `/properties/${x.s.property_id}`, cells: { address: x.s.address, customer: cust(x.s.customer_id, names), miles: round(x.s.miles), recent: x.recent, last: x.last } })),
      });
    }
    case "revenueByService": {
      const lines = await paidLineRows(c, c.year);
      const { named } = topServices(lines);
      const list = (q.service ? lines.filter((l) => (q.service === "Other" ? !named.includes(l.name) : l.name === q.service)) : lines).sort((a, b) => b.issued.localeCompare(a.issued));
      const names = await namesOf(list.map((l) => l.customer_id));
      return out({
        title: q.service ? `Revenue by Service: ${q.service}` : "Revenue by Service", range: c.year,
        summary: `${money(list.reduce((t, l) => t + l.cents, 0))} on ${plural(new Set(list.map((l) => l.invoice_id)).size, "paid invoice")} (after invoice discounts; late fees left out).`,
        columns: [col("number", "Invoice"), col("customer", "Customer"), col("issued", "Issued", "date"), col("name", "Service"), col("cents", "Amount", "money")],
        rows: list.map((l) => ({ href: `/invoices/${l.invoice_id}`, cells: { number: l.number ? `#${l.number}` : "", customer: cust(l.customer_id, names), issued: l.issued, name: l.name, cents: l.cents } })),
      });
    }
    case "effectiveRate": {
      const r = pickMonth(c.month);
      const blocked = effectiveBlocked(c);
      if (blocked) return out({ title: "Effective", range: r, summary: blocked, columns: [], rows: [] });
      const [clock, cash] = await Promise.all([clockRows(c), cashRows(c)]);
      const by = new Map<string, number>();
      for (const x of clock.filter((x) => inRange(x.day, r))) by.set(x.employee_id, (by.get(x.employee_id) ?? 0) + x.hours);
      const hours = [...by.values()].reduce((a, b) => a + b, 0);
      const cents = cash.filter((x) => inRange(x.day, r)).reduce((t, x) => t + x.cents, 0);
      const people = by.size ? await db.select({ id: employees.id, f: employees.firstName, l: employees.lastName }).from(employees).where(inArray(employees.id, [...by.keys()])) : [];
      return out({
        title: "Effective", range: r,
        summary: hours ? `${money(cents)} collected over ${one(hours)} hours on the time clock: ${money(Math.round(cents / hours))} an hour. People excluded from capacity aren't counted.` : "No time-clock hours in these dates.",
        columns: [col("name", "Person"), col("hours", "Clock hours", "hours")],
        rows: [...by].sort((a, b) => b[1] - a[1]).map(([id, h]) => { const p = people.find((x) => x.id === id); return { href: `/people/${id}`, cells: { name: p ? `${p.f} ${p.l}` : "", hours: round(h) } }; }),
        link: { href: "/time", label: "Open the time clock" },
      });
    }
    case "averageProject": case "averageRecurring": case "recurringVsProject": {
      const recurringWanted = q.metric === "averageRecurring" || (q.metric === "recurringVsProject" && q.part === "recurring");
      const r = q.metric === "recurringVsProject" ? c.year : pickMonth(c.month);
      const list = (await workRows(c)).filter((w) => w.recurring === recurringWanted && inRange(w.day, r)).sort((a, b) => b.day.localeCompare(a.day));
      const names = await namesOf(list.map((w) => w.customer_id));
      const sum = list.reduce((t, w) => t + w.cents, 0);
      const title = q.metric === "averageProject" ? "Average Project Size" : q.metric === "averageRecurring" ? "Average Recurring Size" : recurringWanted ? "Recurring Revenue" : "Project Revenue";
      return out({
        title, range: r,
        summary: list.length ? `${q.metric === "recurringVsProject" ? money(sum) : `Average ${money(Math.round(sum / list.length))}`} over ${plural(list.length, `completed ${recurringWanted ? "recurring" : "one-time"} work order`)}.` : "No completed work orders in these dates.",
        columns: [col("number", "Work order"), col("customer", "Customer"), col("title", "Title"), col("day", "Date", "date"), col("cents", "Amount", "money")],
        rows: list.map((w) => ({ href: `/visits/${w.id}`, cells: { number: `WO-${w.number}`, customer: cust(w.customer_id, names), title: w.title, day: w.day, cents: w.cents } })),
      });
    }
    case "monthRevenue": {
      const r = pickMonth(c.month);
      const list = (await cashRows(c)).filter((x) => inRange(x.day, r)).sort((a, b) => b.day.localeCompare(a.day));
      const names = await namesOf(list.map((x) => x.customer_id));
      return out({
        title: q.lastYear ? "Month Revenue, a year earlier" : "Month Revenue", range: r,
        summary: list.length ? `${money(list.reduce((t, x) => t + x.cents, 0))} from ${plural(list.length, "payment")} (prepayments included, refunds taken off).` : "Nothing collected in these dates.",
        columns: [col("day", "Received", "date"), col("customer", "Customer"), col("what", "For"), col("method", "Method"), col("cents", "Amount", "money")],
        rows: list.map((x) => ({
          href: x.invoice_id ? `/invoices/${x.invoice_id}` : `/customers/${x.customer_id}`,
          cells: { day: x.day, customer: cust(x.customer_id, names), what: x.kind === "prepayment" ? "Prepayment" : x.invoice_number ? `Invoice #${x.invoice_number}` : "Invoice", method: x.method === "ach" ? "ACH" : x.method.charAt(0).toUpperCase() + x.method.slice(1), cents: x.cents },
        })),
        link: { href: `/payments?from=${r.from}&to=${r.to}`, label: "Open in Payments" },
      });
    }
  }
}

