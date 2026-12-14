import { eq, sql, type SQL } from "drizzle-orm";
import {
  CUSTOMER_KIND_LABELS, REPORT_DEFS, monthLabel, monthsBetween, percentOf, reportRange,
  type CustomerKind, type ReportColumn, type ReportName, type ReportResult, type ReportRow,
} from "@crewdesk/shared";
import { db } from "../db";
import { companies } from "../db/schema";
import { HttpError } from "./errors";
import { localParts } from "./tz";

/**
 * Operations reports: close rate, sales, cancellations, customers, revenue, money owed, job costing, callbacks and
 * chemical use. Each is worked out from the company's own records for a range of dates (in the company's own time),
 * grouped one way at a time, with a line of totals. Sample customers (the demo ones) are left out of all of them.
 *
 * Every report reads its rows first and groups them here, so the totals line is counted from the same rows as the
 * groups (and a record that falls under two groups, like an estimate with two services, is still one in the total).
 */

type Ctx = { companyId: string; tz: string; today: string; from: string; to: string; by: string };
type Opts = { from?: string; to?: string; by?: string; /** Pay rates may be used (payroll admins): job costing then counts labor. */ seesPay?: boolean };

const rows = async <T>(q: SQL) => (await db.execute<T & Record<string, unknown>>(q)).rows as T[];
const A = (s: string) => sql.raw(s);
const dayOf = (c: Ctx, col: string) => sql`to_char(${A(col)} at time zone ${c.tz}, 'YYYY-MM-DD')`;
const dateOf = (c: Ctx, col: string) => sql`(${A(col)} at time zone ${c.tz})::date`;
const inDates = (c: Ctx, expr: SQL) => sql`${expr} between ${c.from}::date and ${c.to}::date`;
/** Never a demo customer. */
const real = (col: string) => sql`not exists (select 1 from customers sc where sc.id = ${A(col)} and sc.sample)`;
const n = (v: unknown) => Number(v ?? 0);
const person = (first: unknown, last: unknown) => `${first ?? ""} ${last ?? ""}`.trim();
const sum = <T>(xs: T[], f: (x: T) => number) => xs.reduce((s, x) => s + f(x), 0);
const avg = (xs: number[]) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : null);
const uniq = <T>(xs: T[]) => [...new Set(xs)];
/** Added-up fractions (hours, days, amounts) come out a hair different depending on the order the rows arrive in: keep a fixed number of places. */
const places = (x: number, p: number) => Math.round(x * 10 ** p) / 10 ** p;
const NONE = "~none";

/** Groups rows (a row can fall under several keys) and works each group's numbers out, biggest first unless told otherwise. */
function grouped<T>(list: T[], keysOf: (x: T) => { key: string; label: string; sub?: string | null; href?: string | null }[], values: (xs: T[]) => Record<string, number | null>, sortBy: string | "label" | "key"): ReportRow[] {
  const map = new Map<string, { label: string; sub?: string | null; href?: string | null; items: T[] }>();
  for (const x of list) {
    for (const k of keysOf(x)) {
      const g = map.get(k.key) ?? { label: k.label, sub: k.sub, href: k.href, items: [] };
      g.items.push(x);
      map.set(k.key, g);
    }
  }
  const out = [...map.entries()].map(([key, g]) => ({ key, label: g.label, sub: g.sub ?? null, href: g.href ?? null, values: values(g.items) }));
  if (sortBy === "key") return out.sort((a, b) => a.key.localeCompare(b.key));
  if (sortBy === "label") return out.sort((a, b) => a.label.localeCompare(b.label, undefined, { numeric: true }));
  return out.sort((a, b) => (b.values[sortBy] ?? 0) - (a.values[sortBy] ?? 0) || a.label.localeCompare(b.label));
}
/** A row for every month in the range, even the empty ones, oldest first. */
function everyMonth(c: Ctx, got: ReportRow[], empty: Record<string, number | null>): ReportRow[] {
  const by = new Map(got.map((r) => [r.key, r]));
  return monthsBetween(c.from, c.to).map((m) => by.get(m) ?? { key: m, label: monthLabel(m), sub: null, href: null, values: { ...empty } });
}
const monthKey = (day: string) => [{ key: day.slice(0, 7), label: monthLabel(day.slice(0, 7)) }];

async function context(companyId: string, name: ReportName, o: Opts, now: Date): Promise<Ctx> {
  const [co] = await db.select({ tz: companies.timezone }).from(companies).where(eq(companies.id, companyId));
  const tz = co?.tz ?? "America/Chicago";
  const today = localParts(now, tz).date;
  const def = REPORT_DEFS[name];
  const by = o.by ?? def.groups[0].key;
  if (!def.groups.some((g) => g.key === by)) throw new HttpError(400, `${def.title} can be grouped by ${def.groups.map((g) => g.label.toLowerCase()).join(", ")}`);
  const range = o.from && o.to ? { from: o.from, to: o.to } : reportRange("this-year", today);
  return { companyId, tz, today, by, ...range };
}
const result = (c: Ctx, name: ReportName, columns: ReportColumn[], list: ReportRow[], totals: Record<string, number | null>, notes: string[]): ReportResult => {
  const def = REPORT_DEFS[name];
  return {
    name, title: def.title, by: c.by, byLabel: def.groups.find((g) => g.key === c.by)!.label,
    from: def.dated ? c.from : null, to: def.dated ? c.to : null, today: c.today, columns, rows: list, totals, notes,
  };
};

/* ───────────── Close rate, and sales ───────────── */

type Est = { id: string; status: string; total: number; day: string; closeDays: number | null; staffId: string | null; staff: string; source: string | null; services: { id: string; name: string; cents: number }[] };
/** Estimates by the day they were sent, or (accepted ones) the day they were accepted. */
async function estimateRows(c: Ctx, on: "sent" | "accepted"): Promise<Est[]> {
  const when = on === "sent" ? sql`e.sent_at is not null and ${inDates(c, dateOf(c, "e.sent_at"))}` : sql`e.status = 'accepted' and e.responded_at is not null and ${inDates(c, dateOf(c, "e.responded_at"))}`;
  const where = sql`e.company_id = ${c.companyId} and ${when} and ${real("e.customer_id")}`;
  const es = await rows<Record<string, unknown>>(sql`
    select e.id, e.status, e.total_cents, ${dayOf(c, on === "sent" ? "e.sent_at" : "e.responded_at")} as day,
      case when e.status = 'accepted' and e.responded_at is not null and e.sent_at is not null then greatest(0, extract(epoch from e.responded_at - e.sent_at) / 86400) end as close_days,
      e.created_by_id, em.first_name, em.last_name, nullif(trim(cu.source), '') as source
    from estimates e left join employees em on em.id = e.created_by_id join customers cu on cu.id = e.customer_id
    where ${where}`);
  // The services on each: what the customer chose (or would get), by service.
  const ls = await rows<Record<string, unknown>>(sql`
    select l.estimate_id, coalesce(l.service_type_id::text, ${NONE}) as service_id, coalesce(max(st.name), 'Other items') as name, coalesce(sum(l.amount_cents), 0) as cents
    from estimate_lines l join estimates e on e.id = l.estimate_id left join service_types st on st.id = l.service_type_id
    where ${where} and (not l.optional or l.selected)
    group by 1, 2`);
  const byEst = new Map<string, Est["services"]>();
  for (const l of ls) byEst.set(String(l.estimate_id), [...(byEst.get(String(l.estimate_id)) ?? []), { id: String(l.service_id), name: String(l.name), cents: n(l.cents) }]);
  return es.map((x) => ({
    id: String(x.id), status: String(x.status), total: n(x.total_cents), day: String(x.day), closeDays: x.close_days == null ? null : Number(x.close_days),
    staffId: (x.created_by_id as string | null) ?? null, staff: person(x.first_name, x.last_name) || "Nobody (made online or by the system)", source: (x.source as string | null) ?? null,
    services: byEst.get(String(x.id)) ?? [],
  }));
}
/** One estimate under each of its services, carrying that service's share of the money. */
type EstPart = Est & { cents: number };
const estKeys = (c: Ctx) => (e: EstPart) => (c.by === "staff" ? [{ key: e.staffId ?? NONE, label: e.staff }] : c.by === "month" ? monthKey(e.day)
  : c.by === "source" ? [{ key: e.source ?? NONE, label: e.source ?? "Not recorded" }] : []);
function estimateParts(c: Ctx, es: Est[]): { parts: EstPart[]; keys: (e: EstPart) => { key: string; label: string }[] } {
  if (c.by !== "service") return { parts: es.map((e) => ({ ...e, cents: e.total })), keys: estKeys(c) };
  const parts = es.flatMap((e) => (e.services.length ? e.services : [{ id: NONE, name: "Other items", cents: e.total }]).map((s) => ({ ...e, cents: s.cents, services: [s] })));
  return { parts, keys: (e) => [{ key: e.services[0].id, label: e.services[0].name }] };
}

async function closeRate(c: Ctx): Promise<ReportResult> {
  const es = await estimateRows(c, "sent");
  const values = (xs: EstPart[]) => {
    const won = xs.filter((e) => e.status === "accepted");
    return {
      sent: xs.length, accepted: won.length, declined: xs.filter((e) => e.status === "declined").length, waiting: xs.filter((e) => e.status === "sent" || e.status === "changes").length,
      closeRate: percentOf(won.length, xs.length), sentCents: sum(xs, (e) => e.cents), wonCents: sum(won, (e) => e.cents), avgDays: ((d) => (d == null ? null : places(d, 1)))(avg(won.map((e) => e.closeDays).filter((d): d is number => d != null))),
    };
  };
  const { parts, keys } = estimateParts(c, es);
  let list = grouped(parts, keys, values, c.by === "month" ? "key" : "sent");
  if (c.by === "month") list = everyMonth(c, list, values([]));
  return result(c, "close-rate", [
    { key: "sent", label: "Sent", kind: "count", hint: "Estimates sent in these dates" },
    { key: "accepted", label: "Accepted", kind: "count" }, { key: "declined", label: "Declined", kind: "count" },
    { key: "waiting", label: "No answer yet", kind: "count", hint: "Sent, or changes asked for, and not answered" },
    { key: "closeRate", label: "Close rate", kind: "percent", hint: "Accepted ÷ sent" },
    { key: "sentCents", label: "Sent $", kind: "money" }, { key: "wonCents", label: "Accepted $", kind: "money" },
    { key: "avgDays", label: "Days to accept", kind: "days", hint: "From sent to accepted, on average" },
  ], list, values(es.map((e) => ({ ...e, cents: e.total }))), [
    "Estimates are counted by the day they were sent, whenever they were answered. Close rate is accepted ÷ sent, so estimates still waiting count against it until they're answered.",
    ...(c.by === "service" ? ["By service, an estimate with two services is counted under both, each with its own share of the money, so the rows add up to more estimates than the total."] : []),
  ]);
}

async function sales(c: Ctx): Promise<ReportResult> {
  const es = await estimateRows(c, "accepted");
  const values = (xs: EstPart[]): Record<string, number | null> => ({ sold: xs.length, soldCents: sum(xs, (e) => e.cents), avgCents: xs.length ? Math.round(sum(xs, (e) => e.cents) / xs.length) : null });
  const { parts, keys } = estimateParts(c, es);
  let list = grouped(parts, keys, values, c.by === "month" ? "key" : "soldCents");
  const columns: ReportColumn[] = [
    { key: "sold", label: "Estimates accepted", kind: "count" }, { key: "soldCents", label: "Accepted $", kind: "money" },
    { key: "avgCents", label: "Average", kind: "money", hint: "Accepted $ ÷ estimates accepted" },
  ];
  const totals = values(es.map((e) => ({ ...e, cents: e.total })));
  const notes = ["Estimates are counted by the day the customer accepted them, whenever they were sent."];
  if (c.by === "service") notes.push("By service, an estimate with two services is counted under both, each with its own share of the money.");
  if (c.by === "month") {
    // Packages started in each month (a renewed season counts as a start), at this season's prices.
    const pk = await rows<Record<string, unknown>>(sql`
      select to_char(pk.started_on, 'YYYY-MM-DD') as day,
        (select coalesce(sum(r.quantity * coalesce(r.season_price_cents, r.unit_price_cents)), 0) from property_package_rounds r where r.property_package_id = pk.id and r.included) as cents
      from property_packages pk where pk.company_id = ${c.companyId} and ${inDates(c, sql`pk.started_on`)} and ${real("pk.customer_id")}`);
    const byMonth = new Map<string, { n: number; cents: number }>();
    for (const p of pk) { const m = String(p.day).slice(0, 7); const g = byMonth.get(m) ?? { n: 0, cents: 0 }; g.n++; g.cents += n(p.cents); byMonth.set(m, g); }
    list = everyMonth(c, list, values([])).map((r) => ({ ...r, values: { ...r.values, packages: byMonth.get(r.key)?.n ?? 0, packageCents: byMonth.get(r.key)?.cents ?? 0 } }));
    columns.push({ key: "packages", label: "Packages started", kind: "count", hint: "Packages whose season started in the month (renewals included)" }, { key: "packageCents", label: "Package season $", kind: "money", hint: "What those packages' rounds come to for the season" });
    totals.packages = pk.length; totals.packageCents = sum(pk, (p) => n(p.cents));
    notes.push("Packages started counts every package whose season began in the month, renewals included, at what its rounds come to for the season. A package sold through an estimate is in both columns.");
  }
  return result(c, "sales", columns, list, totals, notes);
}

/* ───────────── Cancellations ───────────── */

async function cancellationsReport(c: Ctx): Promise<ReportResult> {
  const xs = await rows<Record<string, unknown>>(sql`
    select x.id, x.reason_label, to_char(x.effective_date, 'YYYY-MM-DD') as day, x.property_id, x.property_package_id, (x.reactivated_at is not null) as back, pk.package_name,
      (select e.id::text || '|' || trim(e.first_name || ' ' || e.last_name) from visits v
        join employees e on e.id = coalesce((select va.employee_id from visit_assignees va where va.visit_id = v.id order by va.employee_id limit 1), v.finished_by_id)
        where v.company_id = x.company_id and v.status = 'completed' and v.completed_at is not null and ${dateOf(c, "v.completed_at")} <= x.effective_date
          and (case when x.property_id is not null then v.property_id = x.property_id else v.customer_id = x.customer_id end)
        order by v.completed_at desc limit 1) as tech
    from cancellations x left join property_packages pk on pk.id = x.property_package_id
    where x.company_id = ${c.companyId} and ${inDates(c, sql`x.effective_date`)} and (x.customer_id is null or ${real("x.customer_id")})`);
  const services = c.by === "service" ? await rows<Record<string, unknown>>(sql`
    select x.id, st.id as service_id, st.name
    from cancellations x join property_package_rounds r on r.property_package_id = x.property_package_id and r.included
      join package_lines pl on pl.id = r.round_id join service_types st on st.id = pl.service_type_id
    where x.company_id = ${c.companyId} and ${inDates(c, sql`x.effective_date`)}
    group by x.id, st.id, st.name`) : [];
  type X = { id: string; reason: string; day: string; kind: "customer" | "property" | "package"; back: boolean; pkg: string | null; tech: { id: string; name: string } | null; services: { id: string; name: string }[] };
  const list: X[] = xs.map((x) => {
    const [tid, ...tname] = x.tech ? String(x.tech).split("|") : [];
    return {
      id: String(x.id), reason: String(x.reason_label), day: String(x.day), kind: x.property_package_id ? "package" : x.property_id ? "property" : "customer", back: !!x.back,
      pkg: (x.package_name as string | null) ?? null, tech: tid ? { id: tid, name: tname.join("|") } : null,
      services: services.filter((s) => String(s.id) === String(x.id)).map((s) => ({ id: String(s.service_id), name: String(s.name) })),
    };
  });
  const packagesOnly = c.by === "package" || c.by === "service";
  const counted = packagesOnly ? list.filter((x) => x.kind === "package") : list;
  const values = (ys: X[]): Record<string, number | null> => (packagesOnly
    ? { packages: ys.length, cameBack: ys.filter((x) => x.back).length }
    : { customers: ys.filter((x) => x.kind === "customer").length, properties: ys.filter((x) => x.kind === "property").length, packages: ys.filter((x) => x.kind === "package").length, cameBack: ys.filter((x) => x.back).length });
  const keys = (x: X) => (c.by === "reason" ? [{ key: x.reason, label: x.reason }] : c.by === "month" ? monthKey(x.day)
    : c.by === "package" ? [{ key: x.pkg ?? NONE, label: x.pkg ?? "Unnamed package" }]
    : c.by === "service" ? (x.services.length ? x.services.map((s) => ({ key: s.id, label: s.name })) : [{ key: NONE, label: "No services listed" }])
    : [{ key: x.tech?.id ?? NONE, label: x.tech?.name ?? "No completed work order there" }]);
  let out = grouped(counted, keys, values, c.by === "month" ? "key" : "packages");
  if (c.by === "month") out = everyMonth(c, out, values([]));
  const columns: ReportColumn[] = [
    ...(packagesOnly ? [] : [{ key: "customers", label: "Customers", kind: "count" as const, hint: "Customers made inactive" }, { key: "properties", label: "Properties", kind: "count" as const, hint: "Properties made inactive (with their customer, or on their own)" }]),
    { key: "packages", label: "Packages", kind: "count", hint: "Packages cancelled (with their customer or property, or on their own)" },
    { key: "cameBack", label: "Came back", kind: "count", hint: "Of those, the ones brought back since" },
  ];
  return result(c, "cancellations", columns, out, values(counted), [
    "Counted by the cancellation's effective date. Cancelling a customer also cancels the properties they pay for and the packages on them, so one customer leaving can add to all three columns.",
    ...(packagesOnly ? ["This grouping counts cancelled packages only."] : []),
    ...(c.by === "service" ? ["A package is counted under every service in it, so the rows add up to more than the total."] : []),
    ...(c.by === "tech" ? ["The tech is someone who was on the last work order completed there before it was cancelled (for a customer, at any of their properties). It says who was there last, not why they left."] : []),
  ]);
}

/* ───────────── Customers ───────────── */

async function customersReport(c: Ctx): Promise<ReportResult> {
  type Ev = { kind: "new" | "lead" | "cancelled" | "back"; day: string; source: string | null; type: string };
  const made = await rows<Record<string, unknown>>(sql`
    select ${dayOf(c, "cu.created_at")} as day, cu.status, nullif(trim(cu.source), '') as source, cu.kind
    from customers cu where cu.company_id = ${c.companyId} and not cu.sample and ${inDates(c, dateOf(c, "cu.created_at"))}`);
  const gone = await rows<Record<string, unknown>>(sql`
    select to_char(x.effective_date, 'YYYY-MM-DD') as day, case when x.reactivated_at is not null then ${dayOf(c, "x.reactivated_at")} end as back_day, nullif(trim(cu.source), '') as source, cu.kind
    from cancellations x join customers cu on cu.id = x.customer_id
    where x.company_id = ${c.companyId} and x.property_id is null and x.property_package_id is null and not cu.sample
      and (${inDates(c, sql`x.effective_date`)} or (x.reactivated_at is not null and ${inDates(c, dateOf(c, "x.reactivated_at"))}))`);
  const evs: Ev[] = [
    ...made.map((m): Ev => ({ kind: m.status === "lead" ? "lead" : "new", day: String(m.day), source: (m.source as string | null) ?? null, type: String(m.kind) })),
    ...gone.filter((g) => String(g.day) >= c.from && String(g.day) <= c.to).map((g): Ev => ({ kind: "cancelled", day: String(g.day), source: (g.source as string | null) ?? null, type: String(g.kind) })),
    ...gone.filter((g) => g.back_day && String(g.back_day) >= c.from && String(g.back_day) <= c.to).map((g): Ev => ({ kind: "back", day: String(g.back_day), source: (g.source as string | null) ?? null, type: String(g.kind) })),
  ];
  const values = (xs: Ev[]) => {
    const k = (kind: Ev["kind"]) => xs.filter((x) => x.kind === kind).length;
    return { newCustomers: k("new"), leads: k("lead"), cancelled: k("cancelled"), cameBack: k("back"), net: k("new") - k("cancelled") + k("back") };
  };
  const keys = (e: Ev) => (c.by === "month" ? monthKey(e.day) : c.by === "source" ? [{ key: e.source ?? NONE, label: e.source ?? "Not recorded" }]
    : [{ key: e.type, label: CUSTOMER_KIND_LABELS[e.type as CustomerKind] ?? e.type }]);
  let out = grouped(evs, keys, values, c.by === "month" ? "key" : "newCustomers");
  if (c.by === "month") out = everyMonth(c, out, values([]));
  return result(c, "customers", [
    { key: "newCustomers", label: "New customers", kind: "count", hint: "Added in these dates and a customer now" },
    { key: "leads", label: "Still leads", kind: "count", hint: "Added in these dates and still a lead" },
    { key: "cancelled", label: "Cancelled", kind: "count", hint: "Customers made inactive, by the effective date" },
    { key: "cameBack", label: "Came back", kind: "count", hint: "Cancelled customers made active again in these dates" },
    { key: "net", label: "Net change", kind: "count", hint: "New customers − cancelled + came back" },
  ], out, values(evs), [
    "A new customer is counted in the month they were added to Crewdesk (as a lead or a customer), as long as they're a customer now. Leads that haven't become customers are in their own column and not in the net change.",
    "Customers brought in from another system count as new on the day they were imported.",
  ]);
}

/* ───────────── Revenue, and money owed ───────────── */

async function revenue(c: Ctx): Promise<ReportResult> {
  if (c.by === "service") {
    const ls = await rows<Record<string, unknown>>(sql`
      select coalesce(l.service_type_id::text, case when l.is_late_fee then 'late' else ${NONE} end) as key, coalesce(max(st.name), case when bool_or(l.is_late_fee) then 'Late fees' else 'Other items' end) as name,
        count(*)::int as lines, count(distinct i.id)::int as invoices, coalesce(sum(l.amount_cents), 0) as cents
      from invoice_lines l join invoices i on i.id = l.invoice_id left join service_types st on st.id = l.service_type_id
      where i.company_id = ${c.companyId} and i.status in ('sent', 'partial', 'paid') and ${inDates(c, sql`i.issue_date`)} and ${real("i.customer_id")}
      group by 1`);
    const [t] = await rows<Record<string, unknown>>(sql`
      select count(*)::int as invoices, coalesce(sum(i.subtotal_cents), 0) as sub, coalesce(sum(i.discount_cents), 0) as disc from invoices i
      where i.company_id = ${c.companyId} and i.status in ('sent', 'partial', 'paid') and ${inDates(c, sql`i.issue_date`)} and ${real("i.customer_id")}`);
    const list = ls.map((l): ReportRow => ({ key: String(l.key), label: String(l.name), values: { invoices: n(l.invoices), lines: n(l.lines), lineCents: n(l.cents) } }))
      .sort((a, b) => (b.values.lineCents ?? 0) - (a.values.lineCents ?? 0));
    return result(c, "revenue", [
      { key: "invoices", label: "Invoices", kind: "count", hint: "Invoices with this service on them" }, { key: "lines", label: "Lines", kind: "count" },
      { key: "lineCents", label: "Invoiced (before discounts and tax)", kind: "money" },
    ], list, { invoices: n(t?.invoices), lines: sum(ls, (l) => n(l.lines)), lineCents: sum(ls, (l) => n(l.cents)) }, [
      "Invoices that have been sent (drafts and void ones are left out), by their invoice date. By service this is each line's amount, before any discount on the whole invoice and before sales tax, so it comes to more than what was billed when invoices carry discounts.",
      "Money collected isn't split by service here: see it by month or by customer.",
    ]);
  }
  type R = { key: string; label: string; href: string | null; day: string; invoices: number; invoiced: number; tax: number; collected: number; refunded: number };
  const inv = await rows<Record<string, unknown>>(sql`
    select i.customer_id, to_char(i.issue_date, 'YYYY-MM-DD') as day, i.total_cents, i.tax_cents from invoices i
    where i.company_id = ${c.companyId} and i.status in ('sent', 'partial', 'paid') and ${inDates(c, sql`i.issue_date`)} and ${real("i.customer_id")}`);
  const cash = await rows<Record<string, unknown>>(sql`
    select p.customer_id, to_char(p.received_on, 'YYYY-MM-DD') as day, p.amount_cents, p.refunded_cents from invoice_payments p
    where p.company_id = ${c.companyId} and p.status = 'completed' and p.method <> 'prepaid' and ${inDates(c, sql`p.received_on`)} and ${real("p.customer_id")}
    union all
    select pre.customer_id, to_char(pre.received_on, 'YYYY-MM-DD'), pre.amount_cents, pre.refunded_cents from prepayments pre
    where pre.company_id = ${c.companyId} and pre.received_on is not null and pre.status in ('open', 'closed') and ${inDates(c, sql`pre.received_on`)} and ${real("pre.customer_id")}`);
  const names = c.by === "customer" ? new Map((await rows<Record<string, unknown>>(sql`
    select cu.id, coalesce(nullif(cu.company_name, ''), trim(coalesce(cu.first_name, '') || ' ' || coalesce(cu.last_name, ''))) as name from customers cu where cu.company_id = ${c.companyId}`)).map((x) => [String(x.id), String(x.name)])) : new Map<string, string>();
  const of = (customerId: unknown, day: unknown) => (c.by === "customer"
    ? { key: String(customerId), label: names.get(String(customerId)) ?? "Customer", href: `/customers/${customerId}` }
    : { key: String(day).slice(0, 7), label: monthLabel(String(day).slice(0, 7)), href: null });
  const all: R[] = [
    ...inv.map((i) => ({ ...of(i.customer_id, i.day), day: String(i.day), invoices: 1, invoiced: n(i.total_cents), tax: n(i.tax_cents), collected: 0, refunded: 0 })),
    ...cash.map((p) => ({ ...of(p.customer_id, p.day), day: String(p.day), invoices: 0, invoiced: 0, tax: 0, collected: n(p.amount_cents), refunded: n(p.refunded_cents) })),
  ];
  const values = (xs: R[]) => ({
    invoices: sum(xs, (x) => x.invoices), invoicedCents: sum(xs, (x) => x.invoiced), taxCents: sum(xs, (x) => x.tax),
    collectedCents: sum(xs, (x) => x.collected), refundedCents: sum(xs, (x) => x.refunded), netCents: sum(xs, (x) => x.collected - x.refunded),
  });
  let list = grouped(all, (x) => [{ key: x.key, label: x.label, href: x.href }], values, c.by === "month" ? "key" : "invoicedCents");
  if (c.by === "month") list = everyMonth(c, list, values([]));
  return result(c, "revenue", [
    { key: "invoices", label: "Invoices", kind: "count" }, { key: "invoicedCents", label: "Invoiced", kind: "money", hint: "Invoice totals, sales tax included" },
    { key: "taxCents", label: "Of which sales tax", kind: "money" }, { key: "collectedCents", label: "Collected", kind: "money", hint: "Payments on invoices and prepayments received" },
    { key: "refundedCents", label: "Refunded", kind: "money" }, { key: "netCents", label: "Collected, net", kind: "money", hint: "Collected − refunded" },
  ], list, values(all), [
    "Invoiced is invoices that have been sent (drafts and void ones are left out), by their invoice date. Collected is payments by the day they were received, and prepayments by the day they were paid; using a prepayment to pay an invoice isn't counted again.",
    "A refund is taken off in the month its payment was received, the same way the KPI Cockpit counts it.",
  ]);
}

async function moneyOwed(c: Ctx): Promise<ReportResult> {
  const inv = await rows<Record<string, unknown>>(sql`
    select i.id, i.number, i.customer_id, coalesce(nullif(cu.company_name, ''), trim(coalesce(cu.first_name, '') || ' ' || coalesce(cu.last_name, ''))) as name,
      to_char(i.due_date, 'YYYY-MM-DD') as due, (i.total_cents - i.paid_cents - i.credited_cents) as balance, (${c.today}::date - i.due_date) as late
    from invoices i join customers cu on cu.id = i.customer_id
    where i.company_id = ${c.companyId} and i.status in ('sent', 'partial') and (i.total_cents - i.paid_cents - i.credited_cents) > 0 and not cu.sample`);
  type I = { id: string; number: number | null; customerId: string; name: string; due: string; balance: number; late: number };
  const list: I[] = inv.map((i) => ({ id: String(i.id), number: i.number == null ? null : Number(i.number), customerId: String(i.customer_id), name: String(i.name), due: String(i.due), balance: n(i.balance), late: n(i.late) }));
  const values = (xs: I[]) => {
    const band = (lo: number, hi: number) => sum(xs.filter((x) => x.late >= lo && x.late <= hi), (x) => x.balance);
    return { invoices: xs.length, currentCents: band(-1e9, 0), d30Cents: band(1, 30), d60Cents: band(31, 60), d90Cents: band(61, 90), olderCents: band(91, 1e9), totalCents: sum(xs, (x) => x.balance) };
  };
  const out = c.by === "invoice"
    ? list.sort((a, b) => b.late - a.late || b.balance - a.balance).map((i): ReportRow => ({ key: i.id, label: `${i.number != null ? `Invoice ${i.number}` : "Invoice"} · ${i.name}`, sub: `due ${i.due}${i.late > 0 ? `, ${i.late} day${i.late === 1 ? "" : "s"} past due` : ""}`, href: `/invoices/${i.id}`, values: values([i]) }))
    : grouped(list, (i) => [{ key: i.customerId, label: i.name, href: `/customers/${i.customerId}` }], values, "totalCents");
  return result(c, "money-owed", [
    { key: "invoices", label: "Invoices", kind: "count" }, { key: "currentCents", label: "Not due yet", kind: "money" },
    { key: "d30Cents", label: "1–30 days late", kind: "money" }, { key: "d60Cents", label: "31–60", kind: "money" }, { key: "d90Cents", label: "61–90", kind: "money" },
    { key: "olderCents", label: "Over 90", kind: "money" }, { key: "totalCents", label: "Owed", kind: "money" },
  ], out, values(list), [
    `As of today (${c.today}): what's still owed on invoices that have been sent, by how many days past the due date each is. Drafts and void invoices are left out; credit on a customer's account and prepayments aren't taken off.`,
  ]);
}

/* ───────────── Job costing, callbacks, chemical use ───────────── */

/** The main service of a work order: its first line with a service, else its first line. */
const mainService = (v: string) => sql`(select coalesce(l.service_type_id::text, ${NONE}) || '|' || coalesce(st.name, l.description) from visit_lines l left join service_types st on st.id = l.service_type_id
  where l.visit_id = ${A(v)}.id order by (l.service_type_id is null), l.sort_order limit 1)`;
const serviceOf = (x: unknown) => { const [id, ...name] = x ? String(x).split("|") : [NONE, "No services"]; return { key: id, label: name.join("|") || "No services" }; };

async function jobCosting(c: Ctx, seesPay: boolean): Promise<ReportResult> {
  const vs = await rows<Record<string, unknown>>(sql`
    select v.id, v.property_id, v.customer_id, ${dayOf(c, "v.completed_at")} as day, v.billing, v.total_cents,
      case when v.started_at is not null then coalesce(v.timed_minutes, extract(epoch from v.completed_at - coalesce(v.resumed_at, v.started_at)) / 60 + v.worked_before_minutes) end as minutes,
      (select coalesce(sum(vp.cost_cents), 0) from visit_products vp where vp.visit_id = v.id) as materials,
      (select count(*)::int from visit_products vp where vp.visit_id = v.id and vp.cost_cents is null) as uncosted,
      ${mainService("v")} as service, p.street, p.city,
      coalesce(nullif(cu.company_name, ''), trim(coalesce(cu.first_name, '') || ' ' || coalesce(cu.last_name, ''))) as customer
    from visits v join customers cu on cu.id = v.customer_id left join properties p on p.id = v.property_id
    where v.company_id = ${c.companyId} and v.status = 'completed' and v.completed_at is not null and ${inDates(c, dateOf(c, "v.completed_at"))} and not cu.sample`);
  // Each tech's hourly pay on the day of the work (a salary is spread over 2,080 hours a year). Without anyone listed on it, whoever finished it.
  const rates = seesPay ? await rows<Record<string, unknown>>(sql`
    select v.id, coalesce(sum(coalesce(
        (select case when pr.pay_type = 'hourly' then pr.pay_rate_cents else pr.pay_rate_cents / 2080.0 end from pay_rates pr
          where pr.employee_id = w.employee_id and pr.effective_date <= ${dateOf(c, "v.completed_at")} order by pr.effective_date desc limit 1),
        case when e.pay_type = 'hourly' then e.pay_rate_cents else e.pay_rate_cents / 2080.0 end)), 0) as rate, count(*)::int as people
    from visits v
      join lateral (select va.employee_id from visit_assignees va where va.visit_id = v.id
        union select v.finished_by_id where v.finished_by_id is not null and not exists (select 1 from visit_assignees va where va.visit_id = v.id)) w on true
      join employees e on e.id = w.employee_id
    where v.company_id = ${c.companyId} and v.status = 'completed' and v.completed_at is not null and ${inDates(c, dateOf(c, "v.completed_at"))}
    group by v.id`) : [];
  const rateOf = new Map(rates.map((r) => [String(r.id), { rate: Number(r.rate), people: n(r.people) }]));
  type J = { id: string; propertyId: string | null; customerId: string; customer: string; address: string | null; city: string | null; day: string; service: { key: string; label: string }; revenue: number; minutes: number | null; people: number; labor: number | null; materials: number; uncosted: number };
  const jobs: J[] = vs.map((v) => {
    const m = v.minutes == null ? null : Number(v.minutes);
    const minutes = m != null && m >= 1 && m <= 16 * 60 ? m : null;
    const r = rateOf.get(String(v.id));
    return {
      id: String(v.id), propertyId: (v.property_id as string | null) ?? null, customerId: String(v.customer_id), customer: String(v.customer), address: (v.street as string | null) ?? null, city: (v.city as string | null) ?? null,
      day: String(v.day), service: serviceOf(v.service), revenue: v.billing === "none" ? 0 : n(v.total_cents), minutes, people: r?.people ?? 0,
      labor: seesPay && minutes != null && r && r.people > 0 ? Math.round((minutes / 60) * r.rate) : null, materials: n(v.materials), uncosted: n(v.uncosted),
    };
  });
  const values = (xs: J[]): Record<string, number | null> => {
    const revenueCents = sum(xs, (j) => j.revenue), materialCents = sum(xs, (j) => j.materials);
    if (!seesPay) return { jobs: xs.length, revenueCents, materialCents, afterCents: revenueCents - materialCents, afterPct: percentOf(revenueCents - materialCents, revenueCents) };
    const laborCents = sum(xs, (j) => j.labor ?? 0), hours = places(sum(xs, (j) => (j.labor != null && j.minutes != null ? (j.minutes / 60) * j.people : 0)), 2);
    const costCents = laborCents + materialCents;
    return { jobs: xs.length, revenueCents, hours, laborCents, materialCents, costCents, marginCents: revenueCents - costCents, marginPct: percentOf(revenueCents - costCents, revenueCents) };
  };
  const keys = (j: J) => (c.by === "property" ? [{ key: j.propertyId ?? NONE, label: j.address ?? "No property", sub: [j.customer, j.city].filter(Boolean).join(" · "), href: j.propertyId ? `/properties/${j.propertyId}` : null }]
    : c.by === "customer" ? [{ key: j.customerId, label: j.customer, href: `/customers/${j.customerId}` }] : c.by === "service" ? [j.service] : monthKey(j.day));
  let list = grouped(jobs, keys, values, c.by === "month" ? "key" : "revenueCents");
  if (c.by === "month") list = everyMonth(c, list, values([]));
  const untimed = jobs.filter((j) => j.minutes == null).length, nobody = jobs.filter((j) => j.minutes != null && j.people === 0).length, uncosted = jobs.filter((j) => j.uncosted > 0).length;
  const columns: ReportColumn[] = seesPay ? [
    { key: "jobs", label: "Work orders", kind: "count", hint: "Completed in these dates" }, { key: "revenueCents", label: "Revenue", kind: "money", hint: "The work orders' totals (nothing for ones set to Don't invoice)" },
    { key: "hours", label: "Labor hours", kind: "hours", hint: "Time on site × the people on it" }, { key: "laborCents", label: "Labor", kind: "money" },
    { key: "materialCents", label: "Materials", kind: "money" }, { key: "costCents", label: "Cost", kind: "money", hint: "Labor + materials" },
    { key: "marginCents", label: "Margin", kind: "money", hint: "Revenue − cost" }, { key: "marginPct", label: "Margin %", kind: "percent", hint: "Margin ÷ revenue" },
  ] : [
    { key: "jobs", label: "Work orders", kind: "count", hint: "Completed in these dates" }, { key: "revenueCents", label: "Revenue", kind: "money", hint: "The work orders' totals (nothing for ones set to Don't invoice)" },
    { key: "materialCents", label: "Materials", kind: "money" }, { key: "afterCents", label: "After materials", kind: "money", hint: "Revenue − materials" },
    { key: "afterPct", label: "After materials %", kind: "percent" },
  ];
  return result(c, "job-costing", columns, list, values(jobs), [
    "Completed work orders, by the day they were completed. Revenue is each work order's total before sales tax; a work order set to Don't invoice (a callback, say) brings in nothing but still costs. Materials are the products recorded on the work order, at the cost in force that day.",
    ...(seesPay ? [
      "Labor is the time on site (Arrived to Completed) times the hourly pay, on that day, of each person on the work order; a salary is spread over 2,080 hours a year. Drive time, load-up, payroll taxes, benefits, equipment and overhead aren't included, so the real margin is lower than this.",
      ...(untimed ? [`${untimed} work order${untimed === 1 ? " has" : "s have"} no usable times (no Arrived tap, or times that can't be right), so no labor is counted for ${untimed === 1 ? "it" : "them"}. Correct the times on the work order to fix that.`] : []),
      ...(nobody ? [`${nobody} work order${nobody === 1 ? " has" : "s have"} nobody listed on ${nobody === 1 ? "it" : "them"}, so no labor is counted.`] : []),
    ] : ["Labor isn't shown: it's worked out from pay rates, which only payroll admins see. A payroll admin sees labor, total cost and margin on this report."]),
    ...(uncosted ? [`${uncosted} work order${uncosted === 1 ? " uses" : "s use"} a product that had no cost on that day, so ${uncosted === 1 ? "its" : "their"} materials are understated. Add the cost under Chemical Tracking.`] : []),
  ]);
}

async function callbacksReport(c: Ctx): Promise<ReportResult> {
  // The people on a work order: everyone listed on it, else whoever finished it.
  const crew = (v: string) => sql`(select string_agg(e.id::text || '|' || trim(e.first_name || ' ' || e.last_name), '~') from employees e
    where e.id in (select va.employee_id from visit_assignees va where va.visit_id = ${A(v)}.id)
      or (e.id = ${A(v)}.finished_by_id and not exists (select 1 from visit_assignees va where va.visit_id = ${A(v)}.id)))`;
  const done = await rows<Record<string, unknown>>(sql`
    select 'job' as kind, ${dayOf(c, "v.completed_at")} as day, ${mainService("v")} as service, ${crew("v")} as crew
    from visits v where v.company_id = ${c.companyId} and v.kind = 'service' and v.status = 'completed' and v.completed_at is not null
      and ${inDates(c, dateOf(c, "v.completed_at"))} and ${real("v.customer_id")}
    union all
    select 'callback', ${dayOf(c, "cb.created_at")}, ${mainService("o")}, ${crew("o")}
    from visits cb left join visits o on o.id = cb.callback_of_id
    where cb.company_id = ${c.companyId} and cb.kind = 'callback' and cb.status <> 'cancelled' and ${inDates(c, dateOf(c, "cb.created_at"))} and ${real("cb.customer_id")}`);
  type E = { kind: "job" | "callback"; day: string; service: { key: string; label: string }; crew: { key: string; label: string }[] };
  const evs: E[] = done.map((d) => ({
    kind: d.kind as E["kind"], day: String(d.day), service: serviceOf(d.service),
    crew: d.crew ? String(d.crew).split("~").map((p) => { const [id, ...name] = p.split("|"); return { key: id, label: name.join("|") }; }) : [{ key: NONE, label: "Nobody listed" }],
  }));
  const values = (xs: E[]) => { const jobs = xs.filter((x) => x.kind === "job").length, callbacks = xs.filter((x) => x.kind === "callback").length; return { jobs, callbacks, rate: percentOf(callbacks, jobs) }; };
  const keys = (e: E) => (c.by === "service" ? [e.service] : c.by === "tech" ? e.crew : monthKey(e.day));
  let list = grouped(evs, keys, values, c.by === "month" ? "key" : "callbacks");
  if (c.by === "month") list = everyMonth(c, list, values([]));
  return result(c, "callbacks", [
    { key: "jobs", label: "Work orders completed", kind: "count", hint: "Ordinary work orders completed in these dates (callbacks aren't counted here)" },
    { key: "callbacks", label: "Callbacks", kind: "count", hint: "Callbacks made in these dates" },
    { key: "rate", label: "Callback rate", kind: "percent", hint: "Callbacks ÷ work orders completed" },
  ], list, values(evs), [
    "A callback is counted on the day it was made, under the service and the people of the work order it's for. Work orders completed are the ordinary ones finished in the same dates, so the rate compares the two over the same stretch; a callback for work done before these dates still counts here.",
    ...(c.by === "tech" ? ["A work order with two people on it counts for both, so the rows add up to more than the total."] : []),
  ]);
}

async function chemicals(c: Ctx): Promise<ReportResult> {
  const ps = await rows<Record<string, unknown>>(sql`
    select vp.visit_id, coalesce(vp.product_id::text, vp.product_name) as product_key, vp.product_name, vp.unit, vp.amount, vp.area_sq_ft, vp.cost_cents,
      coalesce(vp.service_type_id::text, ${NONE}) as service_id, coalesce(st.name, 'No service') as service, ${dayOf(c, "v.completed_at")} as day,
      (select string_agg(e.id::text || '|' || trim(e.first_name || ' ' || e.last_name), '~') from employees e
        where e.id in (select va.employee_id from visit_assignees va where va.visit_id = v.id)
          or (e.id = v.finished_by_id and not exists (select 1 from visit_assignees va where va.visit_id = v.id))) as crew
    from visit_products vp join visits v on v.id = vp.visit_id left join service_types st on st.id = vp.service_type_id
    where vp.company_id = ${c.companyId} and v.status = 'completed' and v.completed_at is not null and ${inDates(c, dateOf(c, "v.completed_at"))} and ${real("v.customer_id")}`);
  type P = { visitId: string; key: string; name: string; unit: string; amount: number; sqFt: number; cost: number | null; service: { key: string; label: string }; day: string; crew: { key: string; label: string }[] };
  const list: P[] = ps.map((p) => ({
    visitId: String(p.visit_id), key: `${p.product_key}|${p.unit}`, name: String(p.product_name), unit: String(p.unit), amount: Number(p.amount), sqFt: Number(p.area_sq_ft), cost: p.cost_cents == null ? null : n(p.cost_cents),
    service: { key: String(p.service_id), label: String(p.service) }, day: String(p.day),
    crew: p.crew ? String(p.crew).split("~").map((x) => { const [id, ...name] = x.split("|"); return { key: id, label: name.join("|") }; }) : [{ key: NONE, label: "Nobody listed" }],
  }));
  const byProduct = c.by === "product";
  const values = (xs: P[]): Record<string, number | null> => ({
    applications: uniq(xs.map((x) => x.visitId)).length, ...(byProduct ? { amount: places(sum(xs, (x) => x.amount), 4) } : { products: xs.length }),
    sqFt: Math.round(sum(xs, (x) => x.sqFt)), costCents: sum(xs, (x) => x.cost ?? 0),
  });
  const keys = (p: P) => (byProduct ? [{ key: p.key, label: p.name, sub: p.unit }] : c.by === "service" ? [p.service] : c.by === "tech" ? p.crew : monthKey(p.day));
  let out = grouped(list, keys, values, c.by === "month" ? "key" : "costCents");
  if (c.by === "month") out = everyMonth(c, out, values([]));
  const totals = values(list);
  if (byProduct) totals.amount = null;
  const uncosted = list.filter((p) => p.cost == null).length;
  return result(c, "chemicals", [
    { key: "applications", label: "Work orders", kind: "count", hint: "Completed work orders it was applied on" },
    byProduct ? { key: "amount", label: "Amount", kind: "number", hint: "In the unit under the product's name" } : { key: "products", label: "Product lines", kind: "count", hint: "Products recorded across those work orders" },
    { key: "sqFt", label: "Sq ft treated", kind: "count", hint: "Each product's area, added up (a lawn treated with two products counts twice)" },
    { key: "costCents", label: "Cost", kind: "money", hint: "At the cost in force on the day of each work order" },
  ], out, totals, [
    "Products recorded on completed work orders, by the day the work order was completed, at the cost in force that day. This is what the work orders say was applied; the official application records are under Chemical Tracking.",
    ...(byProduct ? ["Amounts aren't added up across products (the units differ), so the totals line leaves that column blank."] : []),
    ...(c.by === "tech" ? ["A work order with two people on it counts for both, so the rows add up to more than the total."] : []),
    ...(uncosted ? [`${uncosted} product line${uncosted === 1 ? " has" : "s have"} no cost (the product had none on that day), so the cost is understated.`] : []),
  ]);
}

/** One report, for these dates, grouped this way. */
export async function runReport(companyId: string, name: ReportName, o: Opts = {}, now = new Date()): Promise<ReportResult> {
  const c = await context(companyId, name, o, now);
  switch (name) {
    case "close-rate": return closeRate(c);
    case "sales": return sales(c);
    case "cancellations": return cancellationsReport(c);
    case "customers": return customersReport(c);
    case "revenue": return revenue(c);
    case "money-owed": return moneyOwed(c);
    case "job-costing": return jobCosting(c, !!o.seesPay);
    case "callbacks": return callbacksReport(c);
    case "chemicals": return chemicals(c);
  }
}
