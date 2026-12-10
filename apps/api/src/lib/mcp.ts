import type { FastifyInstance } from "fastify";
import { and, eq, ilike, sql } from "drizzle-orm";
import { z } from "zod";
import { jsonSchema } from "./jsonSchema";
import { KPI_DETAILS, hasRole, kpiMonthLabel, roleInArea, type KpiCockpit, type KpiDetail, type PermissionArea, type Role } from "@crewdesk/shared";
import { db } from "../db";
import { aiActivity, crmTags, employees, mapCodes, serviceTypes } from "../db/schema";
import { WRITE_TOOLS, codeMatches, confirmCode } from "./claudeChanges";
import { SEND_TOOLS } from "./claudeSends";
import { canChange, canSend, type Connected } from "./oauth";

/**
 * Crewdesk's MCP server (Model Context Protocol, Streamable HTTP, answered as plain JSON): what Claude
 * calls once it's connected. Read-only for now. Each tool runs Crewdesk's own routes as the person who
 * connected, so Claude sees exactly what they'd see in the app and no more; tools their role can't use
 * aren't offered at all. Every call is logged (Settings → Integrations → Claude).
 */

const PROTOCOLS = ["2025-11-25", "2025-06-18", "2025-03-26", "2024-11-05"];
const SERVER = { name: "crewdesk", title: "Crewdesk", version: "1.0.0" };
const CHANGES_NOTE = "You can also make changes (add customers and properties, tags, notes, work orders, tech notes, draft estimates and invoices), always in two steps: call the tool without confirm to get a preview (nothing changes), show the preview to the person, and only after they say yes call it again with the same details and the confirm code. Never confirm on your own.";
const SENDS_NOTE = " You can also send to customers (an estimate, an invoice, a text or an email, one customer at a time) the same way: show the person the whole preview, including who it goes to and the words, and send only after they say yes. Never send anything the person hasn't seen and approved.";
const INSTRUCTIONS = [
  "Crewdesk is the business software for a lawn care and pest control company: customers and their properties (service addresses),",
  "work orders (one visit to a property, with services), the waiting list (work orders with no date yet), estimates, invoices and payments,",
  "and the KPI Cockpit (the business's key numbers). Everything here is read-only. Money comes back as dollars (\"$1,234.56\"), dates as YYYY-MM-DD.",
  "Look people and places up by name with search_customers or search_properties first, then use their ids. get_lists gives the valid tag,",
  "service, Map Code and tech names for filters. Customer details are private: share them only with the person you're helping.",
].join(" ");

/* ───────────── Tools ───────────── */

export interface Ctx {
  /** GET a Crewdesk route as the connected person (as the app would). */
  get: <T = any>(path: string, query?: Record<string, string | number | undefined | null>) => Promise<T>;
  /** POST, PUT or DELETE a Crewdesk route as the person (the change tools, once confirmed). */
  send: <T = any>(method: "POST" | "PUT" | "DELETE", path: string, body?: unknown) => Promise<T>;
  who: Connected;
  /** Who's doing it, for notes ("via Claude" unless said otherwise: the open API says which key). */
  via?: string;
}
export interface Tool<S extends z.AnyZodObject = z.AnyZodObject> {
  name: string; title: string; description: string; input: S;
  /** Who can use it: at least this role, in this area (as on the Permissions page). */
  min: Role; area?: PermissionArea;
  run: (ctx: Ctx, args: z.infer<S>) => Promise<{ data: unknown; summary: string }>;
}
const tool = <S extends z.AnyZodObject>(t: Tool<S>) => t as unknown as Tool;

export class ToolError extends Error {}
const dollars = (cents: number | null | undefined) => (cents == null ? null : (cents / 100).toLocaleString("en-US", { style: "currency", currency: "USD" }));
const id = z.string().uuid();
const limit = (n: number, max = 100) => z.number().int().min(1).max(max).default(n).describe(`How many to return (at most ${max}).`);
const date = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const daysBetween = (a: string, b: string) => Math.round((Date.parse(`${b}T12:00:00Z`) - Date.parse(`${a}T12:00:00Z`)) / 86_400_000);
const addr = (p: { street?: string | null; city?: string | null; state?: string | null; zip?: string | null } | null | undefined) =>
  p ? [p.street, p.city, [p.state, p.zip].filter(Boolean).join(" ")].filter(Boolean).join(", ") : null;

async function tagNames(companyId: string) {
  return new Map((await db.select({ id: crmTags.id, name: crmTags.name }).from(crmTags).where(eq(crmTags.companyId, companyId))).map((t) => [t.id, t.name]));
}
/** A tag, service, Map Code or tech by name (as the person would say it), for the cockpit's filters. */
export async function resolve(companyId: string, kind: "tag" | "service" | "mapCode" | "tech", name: string) {
  // Matched whole (case aside): % and _ are taken literally.
  const n = name.trim().replace(/[\\%_]/g, (c) => `\\${c}`);
  if (kind === "tag") { const [t] = await db.select({ id: crmTags.id }).from(crmTags).where(and(eq(crmTags.companyId, companyId), ilike(crmTags.name, n))); if (t) return t.id; }
  if (kind === "service") { const [s] = await db.select({ id: serviceTypes.id }).from(serviceTypes).where(and(eq(serviceTypes.companyId, companyId), ilike(serviceTypes.name, n))); if (s) return s.id; }
  if (kind === "mapCode") { const [m] = await db.select({ code: mapCodes.code }).from(mapCodes).where(and(eq(mapCodes.companyId, companyId), ilike(mapCodes.code, n))); if (m) return m.code; }
  if (kind === "tech") {
    const [e] = await db.select({ id: employees.id }).from(employees)
      .where(and(eq(employees.companyId, companyId), sql`((${employees.firstName} || ' ' || ${employees.lastName}) ilike ${n} or ${employees.firstName} ilike ${n})`));
    if (e) return e.id;
  }
  throw new ToolError(`No ${kind === "mapCode" ? "Map Code" : kind} named "${name.trim()}". get_lists shows the names.`);
}
export async function filters(companyId: string, a: { from?: string; to?: string; tag?: string; service?: string; map_code?: string; tech?: string }) {
  if (!!a.from !== !!a.to) throw new ToolError("Give both from and to, or neither (the last 30 days).");
  return {
    from: a.from, to: a.to,
    tagId: a.tag ? await resolve(companyId, "tag", a.tag) : undefined,
    serviceTypeId: a.service ? await resolve(companyId, "service", a.service) : undefined,
    mapCode: a.map_code ? await resolve(companyId, "mapCode", a.map_code) : undefined,
    employeeId: a.tech ? await resolve(companyId, "tech", a.tech) : undefined,
  };
}
const filterArgs = {
  from: date.optional().describe("Start date (with to): in place of the last 30 days, this month and the last 12 months."),
  to: date.optional().describe("End date (with from)."),
  tag: z.string().max(100).optional().describe("Only customers or properties with this tag (its name)."),
  service: z.string().max(200).optional().describe("Only this service (its name); money counts that service's share."),
  map_code: z.string().max(40).optional().describe("Only properties in this Map Code."),
  tech: z.string().max(100).optional().describe("Only this person's work (their name)."),
};

const visitRow = (v: any) => ({
  id: v.id, number: `WO-${v.number}`, title: v.title, date: v.date, status: v.statusLabel ?? v.status, customer: v.customer?.name ?? null,
  address: addr(v.property), services: (v.lines ?? []).map((l: any) => l.description), budgetedHours: v.budgetedHours, total: dollars(v.totalCents),
  crew: v.crew?.name ?? null, techs: (v.assignees ?? []).map((a: any) => a.name ?? `${a.firstName ?? ""} ${a.lastName ?? ""}`.trim()), notes: v.notes ?? null,
});

const TOOLS: Tool[] = [
  tool({
    name: "search_customers", title: "Search customers",
    description: "Find customers by name, company, email, phone or address. Returns each one's id, contact details, balance, tags and last and next service.",
    input: z.object({
      query: z.string().max(100).describe("Name, company, email, phone or street to look for."),
      status: z.enum(["current", "active", "lead", "cancelled", "all"]).default("current").describe("current = active and leads."),
      limit: limit(15, 50),
    }),
    min: "manager", area: "customers",
    run: async ({ get, who }, a) => {
      const r = await get("/customers", { q: a.query, status: a.status, limit: a.limit });
      const tags = await tagNames(who.employee.companyId);
      const rows = r.rows.map((c: any) => ({
        id: c.id, number: c.number, name: c.name, company: c.companyName, email: c.email, phone: c.phone, status: c.status, address: [c.address, c.city, c.zip].filter(Boolean).join(", ") || null,
        properties: c.propertyCount, tags: (c.tagIds ?? []).map((t: string) => tags.get(t)).filter(Boolean), balance: dollars(c.balanceCents), pastDue: dollars(c.overdueCents),
        credit: dollars(c.creditCents), prepaid: dollars(c.prepaidCents), lastService: c.lastService, nextService: c.nextService, openEstimates: c.openEstimates,
      }));
      return { data: { total: r.total, customers: rows }, summary: `${rows.length} of ${r.total} customers` };
    },
  }),
  tool({
    name: "get_customer", title: "Customer details",
    description: "One customer: contact details, notes, tags, preferred payment, their properties, account balances, open invoices, upcoming and recent work orders, and open estimates.",
    input: z.object({ customer_id: id.describe("From search_customers.") }),
    min: "manager", area: "customers",
    run: async ({ get, who }, a) => {
      const [c, account, invoices, upcoming, recent, estimates] = await Promise.all([
        get(`/customers/${a.customer_id}`), get("/payments/summary", { customerId: a.customer_id }), get("/invoices", { customerId: a.customer_id, status: "open", limit: 20 }),
        get("/visits", { customerId: a.customer_id, status: "active", limit: 10 }), get("/visits", { customerId: a.customer_id, status: "completed", order: "recent", limit: 5 }),
        get("/estimates", { customerId: a.customer_id, status: "open", limit: 10 }),
      ]);
      const tags = await tagNames(who.employee.companyId);
      return {
        data: {
          id: c.id, number: c.number, name: c.name, kind: c.kind, company: c.companyName, email: c.email, billToEmail: c.billingEmail ?? null, phone: c.phone, altPhone: c.altPhone, status: c.status,
          billingAddress: addr({ street: c.billingStreet, city: c.billingCity, state: c.billingState, zip: c.billingZip }), preferredPayment: c.preferredPayment, autopay: c.autopay,
          tags: (c.tagIds ?? []).map((t: string) => tags.get(t)).filter(Boolean), notes: c.notes, source: c.source,
          contacts: (c.contacts ?? []).map((x: any) => ({ name: x.name, relation: x.relation, phone: x.cellPhone ?? x.phone, email: x.email })),
          properties: (c.properties ?? []).map((p: any) => ({ id: p.id, address: addr(p), role: p.role, mapCode: p.mapCode, lawnSqFt: p.lawnSqFt, status: p.status, lastService: p.lastService, nextService: p.nextService })),
          account: { pastDue: dollars(account.pastDueCents), outstanding: dollars(account.outstandingCents), paidThisYear: dollars(account.paidThisYearCents), credit: dollars(account.creditCents), prepaid: dollars(account.prepaidCents), notYetInvoiced: dollars(account.uninvoicedCents) },
          openInvoices: invoices.rows.map((i: any) => ({ id: i.id, number: i.number, issued: i.issueDate, due: i.dueDate, total: dollars(i.totalCents), balance: dollars(i.balanceCents), overdue: i.overdue })),
          upcomingWork: upcoming.items.map(visitRow), recentWork: recent.items.map(visitRow),
          openEstimates: estimates.rows.map((e: any) => ({ id: e.id, number: e.number, title: e.title, status: e.status, sent: e.sentAt?.slice(0, 10) ?? null, total: dollars(e.totalCents), expired: e.expired })),
        },
        summary: c.name,
      };
    },
  }),
  tool({
    name: "search_properties", title: "Search properties",
    description: "Find properties (service addresses) by street, city or name. Returns each one's id, bill-to customer, Map Code and lawn size.",
    input: z.object({ query: z.string().max(100).describe("Street, city or property name."), limit: limit(15, 50) }),
    min: "manager", area: "customers",
    run: async ({ get }, a) => {
      const r = await get("/properties", { q: a.query, status: "all", limit: a.limit });
      const rows = r.rows.map((p: any) => ({ id: p.id, name: p.name, address: addr(p), status: p.status, mapCode: p.mapCode, lawnSqFt: p.lawnSqFt, billTo: p.billTo ? { id: p.billTo.id, name: p.billTo.name } : null }));
      return { data: { total: r.total, properties: rows }, summary: `${rows.length} of ${r.total} properties` };
    },
  }),
  tool({
    name: "get_property", title: "Property details",
    description: "One property: address, who's on it (bill-to, residents, contacts), sizes, Map Code, gate code, pets, access and property notes, account balances, and upcoming and recent work orders.",
    input: z.object({ property_id: id.describe("From search_properties or get_customer.") }),
    min: "manager", area: "customers",
    run: async ({ get }, a) => {
      const [p, account, upcoming, recent] = await Promise.all([
        get(`/properties/${a.property_id}`), get("/payments/summary", { propertyId: a.property_id }),
        get("/visits", { propertyId: a.property_id, status: "active", limit: 10 }), get("/visits", { propertyId: a.property_id, status: "completed", order: "recent", limit: 5 }),
      ]);
      return {
        data: {
          id: p.id, name: p.name, address: addr(p), status: p.status, mapCode: p.mapCode, lawnSqFt: p.lawnSqFt, frontSqFt: p.frontSqFt, backSqFt: p.backSqFt,
          gateCode: p.gateCode, pets: p.pets, accessNotes: p.accessNotes, notes: p.notes, preferredPayment: p.preferredPayment, chemicalNotice: p.chemicalNotice,
          people: (p.assignments ?? []).map((x: any) => ({ customerId: x.customerId, name: x.name, role: x.role, phone: x.phone, email: x.email })),
          contacts: (p.contacts ?? []).map((x: any) => ({ name: x.name, relation: x.relation, phone: x.cellPhone ?? x.phone, email: x.email, notes: x.notes })),
          account: { pastDue: dollars(account.pastDueCents), outstanding: dollars(account.outstandingCents), credit: dollars(account.creditCents), prepaid: dollars(account.prepaidCents) },
          upcomingWork: upcoming.items.map(visitRow), recentWork: recent.items.map(visitRow),
        },
        summary: addr(p) ?? "property",
      };
    },
  }),
  tool({
    name: "get_schedule", title: "A day's schedule",
    description: "Each tech's stops for a day in route order (like the printed route sheet): time, work order, customer and phones, address, services with sizes, and every note for the stop. A tech sees only their own.",
    input: z.object({ date: date.optional().describe("The day (default today)."), tech: z.string().max(100).optional().describe("Only this person's stops (their name).") }),
    min: "employee",
    run: async ({ get, who }, a) => {
      const employeeId = a.tech ? await resolve(who.employee.companyId, "tech", a.tech) : undefined;
      const r = await get("/visits/route-sheet", { date: a.date, employeeId });
      const sheets = r.sheets.map((s: any) => ({
        tech: s.employee?.name ?? "Not assigned to anyone", budgetedHours: s.budgetedHours,
        stops: s.stops.map((x: any) => ({
          stop: x.stop, time: x.time || null, number: x.number, title: x.title, status: x.status, customer: x.customer.name, phones: x.customer.phones, address: x.address,
          people: x.people, services: x.services.map((v: any) => ({ name: v.name, sqFt: v.sqFt, area: v.treatedArea, hours: v.hours })), notes: x.notes,
        })),
      }));
      return { data: { date: r.date, sheets }, summary: `${sheets.reduce((t: number, s: any) => t + s.stops.length, 0)} stops on ${r.date}` };
    },
  }),
  tool({
    name: "get_waiting_list", title: "Waiting list",
    description: "Work orders waiting for a date: customer, address, Map Code, service, how long they've waited, when they're due and whether they're eligible yet.",
    input: z.object({ map_code: z.string().max(40).optional().describe("Only this Map Code."), service: z.string().max(200).optional().describe("Only this service (its name)."), limit: limit(50, 300) }),
    min: "manager", area: "customers",
    run: async ({ get }, a) => {
      const r = await get("/waitlist");
      const rows = r.rows
        .filter((w: any) => !a.map_code || (w.property?.mapCode ?? "").toLowerCase() === a.map_code.toLowerCase())
        .filter((w: any) => !a.service || (w.service?.name ?? w.title ?? "").toLowerCase().includes(a.service.toLowerCase()));
      const out = rows.slice(0, a.limit).map((w: any) => ({
        id: w.id, number: `WO-${w.number}`, title: w.title, service: w.service?.name ?? null, customer: w.customer?.name ?? null, address: addr(w.property), mapCode: w.property?.mapCode ?? null,
        priority: w.priority, waitingDays: w.waitingDays, eligibleFrom: w.releaseOn, dueBy: w.dueBy, eligible: w.eligible ?? null, lastServiceOn: w.lastServiceOn,
        estimatedMinutes: w.estMinutes, total: dollars(w.totalCents), needsCardOnFile: w.needsCard,
      }));
      return { data: { today: r.today, total: rows.length, waiting: out }, summary: `${rows.length} waiting` };
    },
  }),
  tool({
    name: "list_invoices", title: "Invoices",
    description: "Invoices by status: overdue (past due), open (sent, not fully paid), paid, draft or void. Each with customer, address, dates, total, balance and days past due.",
    input: z.object({
      status: z.enum(["overdue", "open", "paid", "draft", "void"]).default("overdue"),
      min_days_past_due: z.number().int().min(0).max(3650).optional().describe("Only invoices at least this many days past their due date."),
      customer_id: id.optional(), query: z.string().max(100).optional().describe("Customer name, street, invoice number or PO."), limit: limit(50, 200),
    }),
    min: "manager", area: "customers",
    run: async ({ get }, a) => {
      const r = await get("/invoices", { status: a.status, customerId: a.customer_id, q: a.query, limit: 500 });
      const rows = r.rows.map((i: any) => ({ ...i, daysPastDue: i.overdue ? daysBetween(i.dueDate, r.today) : 0 }))
        .filter((i: any) => a.min_days_past_due == null || i.daysPastDue >= a.min_days_past_due);
      const owed = rows.reduce((t: number, i: any) => t + (i.balanceCents ?? 0), 0);
      return {
        data: {
          today: r.today, count: rows.length, balanceDue: dollars(owed),
          invoices: rows.slice(0, a.limit).map((i: any) => ({ id: i.id, number: i.number, status: i.status, customer: i.customerName, customerId: i.customerId, address: [i.street, i.zip].filter(Boolean).join(" "), issued: i.issueDate, due: i.dueDate, total: dollars(i.totalCents), balance: dollars(i.balanceCents), daysPastDue: i.daysPastDue })),
        },
        summary: `${rows.length} invoices, ${dollars(owed)} due`,
      };
    },
  }),
  tool({
    name: "list_estimates", title: "Estimates",
    description: "Estimates by status: open (sent or changes asked, not answered), accepted, declined, draft or all. Each with customer, total, when sent, viewed and answered, and whether it has expired.",
    input: z.object({ status: z.enum(["open", "accepted", "declined", "changes", "draft", "all"]).default("open"), customer_id: id.optional(), query: z.string().max(100).optional(), limit: limit(25, 200) }),
    min: "manager", area: "customers",
    run: async ({ get }, a) => {
      const r = await get("/estimates", { status: a.status, customerId: a.customer_id, q: a.query, limit: a.limit });
      const rows = r.rows.map((e: any) => ({ id: e.id, number: e.number, title: e.title, customer: e.customer?.name ?? null, status: e.status, total: dollars(e.totalCents), issued: e.issueDate, validUntil: e.validUntil, sent: e.sentAt?.slice(0, 10) ?? null, viewed: e.viewedAt?.slice(0, 10) ?? null, answered: e.respondedAt?.slice(0, 10) ?? null, expired: e.expired }));
      return { data: { total: r.total, countsByStatus: r.counts, estimates: rows }, summary: `${rows.length} of ${r.total} estimates` };
    },
  }),
  tool({
    name: "list_payments", title: "Payments",
    description: "Money received (payments and prepayments), newest first: date, customer, invoices paid, method, amount and refunds, with the total.",
    input: z.object({ from: date.optional(), to: date.optional(), customer: z.string().max(100).optional().describe("Customer name."), method: z.enum(["card", "ach", "check", "cash", "other"]).optional(), limit: limit(50, 300) }),
    min: "manager", area: "customers",
    run: async ({ get }, a) => {
      const r = await get("/payments", { from: a.from, to: a.to, customer: a.customer, method: a.method, limit: a.limit });
      const rows = r.rows.map((p: any) => ({ received: p.receivedOn, customer: p.customer?.name ?? null, addresses: p.addresses.map((x: any) => x.address), invoices: p.invoiceNumbers, kind: p.kind, methods: p.methods, detail: p.methodDetail, reference: p.reference, amount: dollars(p.amountCents), refunded: p.refundedCents ? dollars(p.refundedCents) : null, status: p.status }));
      return { data: { count: r.total.count, total: dollars(r.total.amountCents), payments: rows, more: r.more }, summary: `${r.total.count} payments, ${dollars(r.total.amountCents)}` };
    },
  }),
  tool({
    name: "get_kpis", title: "KPI Cockpit",
    description: "The business's key numbers (the KPI Cockpit): time to close, close ratio, lead response, time to get paid, labor efficiency, attrition, client values, what's scheduled, service area, capacity and booked-out weeks, revenue by service, effective rate, average job sizes, revenue against last year, and 12-month trends. Filters narrow every number.",
    input: z.object(filterArgs),
    min: "manager", area: "customers",
    run: async ({ get, who }, a) => {
      const k = await get<KpiCockpit>("/kpi", await filters(who.employee.companyId, a));
      return { data: kpiSummary(k), summary: k.window.custom ? `${k.window.from} to ${k.window.to}` : "last 30 days" };
    },
  }),
  tool({
    name: "get_kpi_list", title: "The list behind a KPI",
    description: `The records behind one KPI Cockpit number, with what they add up to. metric is one of: ${KPI_DETAILS.join(", ")}.`,
    input: z.object({
      metric: z.enum(KPI_DETAILS),
      month: z.string().regex(/^\d{4}-\d{2}$/).optional().describe("A month on the trend (YYYY-MM)."),
      week: date.optional().describe("For bookedOut: the week's Sunday."),
      slice: z.string().max(200).optional().describe("For revenueByService: the service name (or Other)."),
      part: z.enum(["recurring", "project"]).optional().describe("For recurringVsProject."),
      period: z.enum(["today", "tomorrow", "week"]).optional().describe("For potential."),
      last_year: z.boolean().optional().describe("For monthRevenue: the same dates a year earlier."),
      ...filterArgs,
      limit: limit(100, 500),
    }),
    min: "manager", area: "customers",
    run: async ({ get, who }, a) => {
      const d = await get<KpiDetail>("/kpi/detail", { ...(await filters(who.employee.companyId, a)), metric: a.metric, month: a.month, week: a.week, service: a.slice, part: a.part, period: a.period, lastYear: a.last_year ? "1" : undefined });
      const cell = (kind: string, v: unknown) => (v == null ? null : kind === "money" ? dollars(v as number) : v);
      const rows = d.rows.slice(0, a.limit).map((r) => Object.fromEntries(d.columns.map((c) => [c.label, cell(c.kind, r.cells[c.key])])));
      return { data: { title: d.title, dates: d.sub, summary: d.summary, rows, more: d.more + Math.max(0, d.rows.length - a.limit) }, summary: `${d.title}: ${d.rows.length} rows` };
    },
  }),
  tool({
    name: "get_lists", title: "Tags, services, Map Codes and team",
    description: "The names to use in filters: the company's tags, services, Map Codes and the people who do the work.",
    input: z.object({}),
    min: "manager", area: "customers",
    run: async ({ get }) => {
      const o = await get("/kpi/options");
      return {
        data: { tags: o.tags.map((t: any) => t.name), services: o.services.filter((s: any) => s.active).map((s: any) => s.name), retiredServices: o.services.filter((s: any) => !s.active).map((s: any) => s.name), mapCodes: o.mapCodes.map((m: any) => (m.name ? `${m.code} (${m.name})` : m.code)), team: o.people.map((p: any) => p.name) },
        summary: "lists",
      };
    },
  }),
];

/** The cockpit as plain words and dollars, with each trend labeled by month. */
function kpiSummary(k: KpiCockpit) {
  const trend = (values: (number | null)[], money = false) => Object.fromEntries(k.months.map((m, i) => [kpiMonthLabel(m), money ? dollars(values[i]) : values[i]]));
  const m = k.monthRevenue;
  return {
    today: k.today, dates: k.window.custom ? `${k.window.from} to ${k.window.to}` : `last 30 days (${k.window.from} to ${k.window.to}); "this month" is ${k.monthWindow.from} to ${k.monthWindow.to}; "yearly" is ${k.yearWindow.from} to ${k.yearWindow.to}`,
    filters: k.filters,
    closing: {
      timeToCloseDays: k.timeToClose.value, closeRatioPercent: k.closeRatio.value, leadResponseDays: k.leadResponse.value, timeToGetPaidDays: k.timeToGetPaid.value, laborEfficiencyPercent: k.laborEfficiency.value,
      trends: { timeToCloseDays: trend(k.timeToClose.months), closeRatioPercent: trend(k.closeRatio.months), leadResponseDays: trend(k.leadResponse.months), timeToGetPaidDays: trend(k.timeToGetPaid.months), laborEfficiencyPercent: trend(k.laborEfficiency.months) },
    },
    clients: {
      attritionPercentThisMonth: k.attrition.thisMonth, attritionTrend: trend(k.attrition.months),
      lifetimeValuePerRecurringClient: dollars(k.lifetimeValueRecurringCents), annualValuePerRecurringClient: dollars(k.annualValueRecurringCents), annualValuePerProjectClient: dollars(k.annualValueProjectCents),
    },
    scheduled: Object.fromEntries(Object.entries(k.potential).map(([key, p]) => [key, { from: p.from, to: p.to, budgetedHours: p.hours, revenue: dollars(p.cents) }])),
    serviceArea: k.serviceArea.hasBusinessAddress ? { averageMiles: k.serviceArea.averageMiles, radiusMiles: k.serviceArea.radiusMiles } : "No business address set",
    capacity: { people: k.capacity.employees, weeklyHoursEach: k.capacity.hoursPerEmployee, weeklyHours: k.capacity.weeklyHours },
    bookedOut: { weeks: k.bookedOut.weeks.map((w) => ({ from: w.from, to: w.to, bookedHours: w.hours, capacityHours: w.capacity })), bookedOutUntil: k.bookedOut.until, scheduleFullThrough: k.bookedOut.fullThrough },
    revenueByService: k.revenueByService.map((s) => ({ service: s.name, revenue: dollars(s.cents) })),
    effectiveRatePerHour: k.effectiveRate.unavailable ?? dollars(k.effectiveRate.thisMonth), effectiveRateTrend: trend(k.effectiveRate.months, true),
    averageProjectSize: dollars(k.averageProject.thisMonth), averageProjectTrend: trend(k.averageProject.months, true),
    averageRecurringSize: dollars(k.averageRecurring.thisMonth), averageRecurringTrend: trend(k.averageRecurring.months, true),
    revenue: {
      collectedThisMonth: dollars(m.thisMonth), sameDatesLastYear: dollars(m.lastYear), byMonth: trend(m.months, true),
      byMonthAYearEarlier: Object.fromEntries(k.months.map((mo, i) => [kpiMonthLabel(`${Number(mo.slice(0, 4)) - 1}${mo.slice(4)}`), dollars(m.lastYearMonths[i])])),
      yearToDate: { from: m.yearToDate.from, to: m.yearToDate.to, collected: dollars(m.yearToDate.cents), lastYear: dollars(m.yearToDate.lastYearCents) },
      firstPaymentInCrewdesk: m.firstPaymentOn,
    },
    recurringVsProjectRevenue: { recurring: dollars(k.recurringVsProject.recurringCents), project: dollars(k.recurringVsProject.projectCents) },
  };
}

const roleAllows = (who: Pick<Connected, "employee" | "access">, t: { min: Role; area?: PermissionArea }) => hasRole(roleInArea(who.employee.role as Role, who.access.areas, t.area), t.min);
/** The look-up tools this person's role can use (the rest aren't offered). */
export function toolsFor(who: Pick<Connected, "employee" | "access">) {
  return TOOLS.filter((t) => roleAllows(who, t));
}
/** Every tool that changes something or sends something. */
const CHANGE_TOOLS = [...WRITE_TOOLS, ...SEND_TOOLS];
/**
 * The change tools offered: the connection was allowed to make changes (and, for the sending ones, to send), the
 * person still may, and their role can.
 */
export function changeToolsFor(who: Connected | (Pick<Connected, "employee" | "access"> & { connection?: undefined }), o: { asIfAllowed?: boolean } = {}) {
  const changes = o.asIfAllowed ? who.access.claudeChanges : who.connection ? canChange(who as Connected) : false;
  const sends = o.asIfAllowed ? !!who.access.claudeSends : who.connection ? canSend(who as Connected) : false;
  return CHANGE_TOOLS.filter((t) => (t.sends ? changes && sends : changes) && roleAllows(who, t));
}

/* ───────────── JSON-RPC ───────────── */

type Msg = { jsonrpc?: string; id?: string | number | null; method?: string; params?: any };
const ok = (id: Msg["id"], result: unknown) => ({ jsonrpc: "2.0", id, result });
const fail = (id: Msg["id"], code: number, message: string) => ({ jsonrpc: "2.0", id: id ?? null, error: { code, message } });

/**
 * Answers one POST to /mcp: a JSON-RPC message (or a batch). Notifications get no answer; when nothing
 * needs one, the reply is 202. `get` runs a Crewdesk route as the connected person.
 */
export async function answerMcp(body: unknown, who: Connected, run: Pick<Ctx, "get" | "send">): Promise<{ status: number; body?: unknown }> {
  const msgs = Array.isArray(body) ? body : [body];
  if (!msgs.length || msgs.some((m) => !m || typeof m !== "object")) return { status: 400, body: fail(null, -32600, "Invalid request") };
  const out: unknown[] = [];
  for (const m of msgs as Msg[]) {
    const isRequest = m.id !== undefined && m.id !== null;
    if (!m.method || m.jsonrpc !== "2.0") { if (isRequest) out.push(fail(m.id, -32600, "Invalid request")); continue; }
    if (!isRequest) continue; // notifications (initialized, cancelled …)
    out.push(await answerOne(m, who, run));
  }
  if (!out.length) return { status: 202 };
  return { status: 200, body: Array.isArray(body) ? out : out[0] };
}

async function answerOne(m: Msg, who: Connected, run: Pick<Ctx, "get" | "send">) {
  const changes = changeToolsFor(who);
  switch (m.method) {
    case "initialize": {
      const asked = String(m.params?.protocolVersion ?? "");
      return ok(m.id, {
        protocolVersion: PROTOCOLS.includes(asked) ? asked : PROTOCOLS[1],
        capabilities: { tools: { listChanged: false } },
        serverInfo: SERVER,
        instructions: `${changes.length ? INSTRUCTIONS.replace("Everything here is read-only.", CHANGES_NOTE + (changes.some((t) => t.sends) ? SENDS_NOTE : "")) : INSTRUCTIONS} You're connected as ${who.employee.firstName} ${who.employee.lastName} at ${who.company.name}.`,
      });
    }
    case "ping": return ok(m.id, {});
    case "tools/list":
      return ok(m.id, {
        tools: [
          ...toolsFor(who).map((t) => ({ name: t.name, title: t.title, description: t.description, inputSchema: jsonSchema(t.input), annotations: { title: t.title, readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false } })),
          ...changes.map((t) => ({ name: t.name, title: t.title, description: t.description, inputSchema: jsonSchema(t.input), annotations: { title: t.title, readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: !!t.sends } })),
        ],
      });
    case "tools/call": {
      const name = String(m.params?.name ?? "");
      const t = toolsFor(who).find((x) => x.name === name);
      const w = changes.find((x) => x.name === name);
      if (!t && !w) {
        const known = TOOLS.some((x) => x.name === name) || CHANGE_TOOLS.some((x) => x.name === name);
        const sending = SEND_TOOLS.some((x) => x.name === name);
        const why = CHANGE_TOOLS.some((x) => x.name === name) && !canChange(who)
          ? (who.access.claudeChanges ? "This connection was made before changes were allowed: disconnect Crewdesk in Claude and connect again to let Claude make changes." : "Your Crewdesk access lets Claude look things up but not make changes (Settings → Permissions).")
          : sending && !canSend(who)
            ? (who.access.claudeSends ? "This connection was made before sending was allowed: disconnect Crewdesk in Claude and connect again to let Claude send to customers." : "Your Crewdesk access lets Claude make changes but not send anything to customers (Settings → Permissions).")
            : `Your Crewdesk access doesn't include ${name}.`;
        return fail(m.id, -32602, known ? why : `Unknown tool: ${name}`);
      }
      const input = (t ?? w)!.input;
      const args = input.safeParse(m.params?.arguments ?? {});
      if (!args.success) return fail(m.id, -32602, `Invalid arguments for ${name}: ${args.error.issues.map((i) => `${i.path.join(".") || "input"} ${i.message}`).join("; ")}`);
      const log = (okay: boolean, summary: string) => db.insert(aiActivity).values({ companyId: who.employee.companyId, employeeId: who.employee.id, connectionId: who.connection.id, tool: name, input: (m.params?.arguments ?? {}) as Record<string, unknown>, ok: okay, summary: summary.slice(0, 300) });
      const ctx: Ctx = { ...run, who };
      try {
        if (t) {
          const r = await t.run(ctx, args.data);
          await log(true, r.summary);
          return ok(m.id, { content: [{ type: "text", text: JSON.stringify(r.data) }] });
        }
        // A change: a preview and a code first; done only with that code and the same details.
        const { confirm, ...details } = args.data as Record<string, unknown> & { confirm?: string };
        const planned = await w!.plan(ctx, details);
        // The code covers the details, and the state they were previewed against (so an edit in between means a new preview).
        const signed = planned.stamp ? { ...details, "~state": planned.stamp } : details;
        if (!confirm) {
          const code = confirmCode(who.connection.id, name, signed);
          await log(true, `Previewed: ${planned.preview.split("\n").map((l) => l.trim()).filter(Boolean).join(" ").slice(0, 300)}`);
          return ok(m.id, { content: [{ type: "text", text: `NOTHING HAS CHANGED YET. Here is what ${w!.title.toLowerCase()} would do:\n\n${planned.preview}\n\nShow this to the person and ask them to confirm. Only if they say yes, call ${name} again with exactly the same details plus confirm: "${code}" (good for about 10 minutes).` }] });
        }
        if (!codeMatches(confirm, who.connection.id, name, signed)) {
          await log(false, "Confirmation code didn't match");
          return ok(m.id, { content: [{ type: "text", text: "That confirmation code doesn't match these details (or what they're about changed since the preview), or it's more than 10–20 minutes old. Nothing was changed or sent. Call again without confirm for a fresh preview, and show it to the person again." }], isError: true });
        }
        const r = await planned.apply();
        await log(true, `Done: ${r.summary}`);
        return ok(m.id, { content: [{ type: "text", text: JSON.stringify({ done: r.summary, ...((r.data as object) ?? {}) }) }] });
      } catch (e) {
        const msg = e instanceof ToolError || e instanceof RouteError ? e.message : w ? "Something went wrong; nothing may have changed. Check in Crewdesk before trying again." : "Something went wrong looking that up.";
        await log(false, msg);
        return ok(m.id, { content: [{ type: "text", text: msg }], isError: true });
      }
    }
    default: return fail(m.id, -32601, `Method not found: ${m.method}`);
  }
}

/** A Crewdesk route answered with an error (shown to Claude as the tool's error). */
export class RouteError extends Error {}

/** `get` and `send` for a request: run routes on `app` as the person, with a session good for two minutes. */
export function routeRunner(app: FastifyInstance, apiPrefix: string, who: Connected): Pick<Ctx, "get" | "send"> {
  const e = who.employee;
  const token = app.jwt.sign({ sub: e.id, companyId: e.companyId, role: e.role as Role, ver: e.tokenVersion, purpose: "session" }, { expiresIn: "2m" });
  const call = async (method: "GET" | "POST" | "PUT" | "DELETE", path: string, query?: Record<string, unknown>, body?: unknown) => {
    const qs = new URLSearchParams(Object.entries(query ?? {}).filter(([, v]) => v != null && v !== "").map(([k, v]) => [k, String(v)])).toString();
    const res = await app.inject({
      method, url: `${apiPrefix}${path}${qs ? `?${qs}` : ""}`,
      headers: { authorization: `Bearer ${token}`, ...(body !== undefined ? { "content-type": "application/json" } : {}) }, ...(body !== undefined ? { payload: JSON.stringify(body) } : {}),
    });
    if (res.statusCode >= 400) {
      const msg = (() => { try { const j = res.json(); return (j.issues?.length ? `${j.error}: ${j.issues.map((i: { path?: string[]; message: string }) => `${(i.path ?? []).join(".")} ${i.message}`.trim()).join("; ")}` : j.error) as string; } catch { return null; } })();
      throw new RouteError(res.statusCode === 404 ? (msg ?? "Not found") : res.statusCode === 403 ? "Your Crewdesk access doesn't include that." : (msg ?? `Crewdesk answered ${res.statusCode}`));
    }
    return res.json();
  };
  return { get: (path, query) => call("GET", path, query), send: (method, path, body) => call(method, path, undefined, body ?? {}) };
}
