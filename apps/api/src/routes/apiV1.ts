import type { FastifyInstance, FastifyPluginAsync, FastifyReply, FastifyRequest } from "fastify";
import { and, asc, eq } from "drizzle-orm";
import { z } from "zod";
import { API_SCOPES, CUSTOMER_KINDS, WEBHOOK_EVENTS, defaultDelivery, webhookCreateSchema, type ApiScope, type Role } from "@crewdesk/shared";
import { billingSettings } from "../lib/invoices";
import { db } from "../db";
import { apiActivity, crmTags, serviceTypes, webhookSubscriptions } from "../db/schema";
import { keyUser, type KeyUser } from "../lib/apiKeys";
import { WRITE_TOOLS } from "../lib/claudeChanges";
import { SEND_TOOLS } from "../lib/claudeSends";
import { describedAs, jsonSchema } from "../lib/jsonSchema";
import { ToolError, filters, resolve, type Ctx as ToolCtx } from "../lib/mcp";
import type { Connected } from "../lib/oauth";
import { siteUrl } from "../lib/oauth";
import { newSigningSecret, sealSecret } from "../lib/webhooks";

/**
 * Crewdesk's open API, version 1, at /api/v1 (the reference is at /developers; the OpenAPI document at
 * /api/v1/openapi.json). Each call carries an API key (`Authorization: Bearer cdk_…`, made in Settings →
 * API) and runs as the admin who made it, narrowed to the key's scopes. The handlers call Crewdesk's own
 * routes as that person, so the API follows the same rules as the app. Every change is logged with the
 * key that made it; calls are limited to 120 a minute per key.
 *
 * The endpoints are listed once below: their routes and the OpenAPI document both come from that list.
 */

type Json = Record<string, any>;
interface Ctx {
  who: KeyUser;
  /** Calls a Crewdesk route as the key's person. */
  call: (method: "GET" | "POST" | "PUT" | "DELETE", path: string, o?: { query?: Record<string, unknown>; body?: unknown }) => Promise<any>;
}
interface Endpoint {
  method: "GET" | "POST" | "DELETE";
  /** OpenAPI style: /customers/{id}. */
  path: string;
  group: string;
  summary: string;
  description?: string;
  scope: ApiScope | null;
  params?: z.ZodObject;
  query?: z.ZodObject;
  body?: z.ZodObject;
  status?: number;
  example: unknown;
  run: (ctx: Ctx, input: { params: Json; query: Json; body: Json }) => Promise<unknown>;
}

class ApiError extends Error { constructor(public status: number, message: string) { super(message); } }

const idParam = z.object({ id: z.string().guid().describe("The record's id.") });
const page = { limit: z.coerce.number().int().min(1).max(200).default(50).describe("How many to return (at most 200)."), offset: z.coerce.number().int().min(0).default(0).describe("How many to skip, for paging.") };
const date = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const address = (p: { street?: string | null; city?: string | null; state?: string | null; zip?: string | null } | null | undefined) =>
  p?.street ? [p.street, p.city, [p.state, p.zip].filter(Boolean).join(" ")].filter(Boolean).join(", ") : null;

async function tagMap(companyId: string) {
  return new Map((await db.select({ id: crmTags.id, name: crmTags.name }).from(crmTags).where(eq(crmTags.companyId, companyId))).map((t) => [t.id, t.name]));
}
const named = async (companyId: string, kind: "tag", name: string) => {
  try { return await resolve(companyId, kind, name); } catch (e) { throw new ApiError(400, (e as Error).message.replace(" get_lists shows the names.", " GET /tags lists them.")); }
};

const customerOut = (c: Json, tags: Map<string, string>) => ({
  id: c.id, number: c.number, name: c.name, firstName: c.firstName || null, lastName: c.lastName || null, companyName: c.companyName ?? null, kind: c.kind,
  email: c.email ?? null, phone: c.phone ?? null, status: c.status, address: [c.address, c.city, c.zip].filter(Boolean).join(", ") || null,
  tags: (c.tagIds ?? []).map((t: string) => tags.get(t)).filter(Boolean), balanceCents: c.balanceCents ?? 0, pastDueCents: c.overdueCents ?? 0,
  creditCents: c.creditCents ?? 0, prepaidCents: c.prepaidCents ?? 0, lastService: c.lastService ?? null, nextService: c.nextService ?? null, createdAt: c.createdAt,
});
async function customerDetail(ctx: Ctx, id: string) {
  const [c, account] = await Promise.all([ctx.call("GET", `/customers/${id}`), ctx.call("GET", "/payments/summary", { query: { customerId: id } })]);
  const tags = await tagMap(ctx.who.company.id);
  return {
    id: c.id, number: c.number, name: c.name, firstName: c.firstName || null, lastName: c.lastName || null, companyName: c.companyName ?? null, kind: c.kind,
    email: c.email ?? null, phone: c.phone ?? null, altPhone: c.altPhone ?? null, status: c.status,
    billingAddress: address({ street: c.billingStreet, city: c.billingCity, state: c.billingState, zip: c.billingZip }), notes: c.notes ?? null, source: c.source ?? null,
    preferredPayment: c.preferredPayment, autopay: c.autopay, tags: (c.tagIds ?? []).map((t: string) => tags.get(t)).filter(Boolean),
    properties: (c.properties ?? []).map((p: Json) => ({ id: p.id, name: p.name ?? null, address: address(p), role: p.role, mapCode: p.mapCode ?? null, lawnSqFt: p.lawnSqFt ?? null, status: p.status, lastService: p.lastService ?? null, nextService: p.nextService ?? null })),
    account: { pastDueCents: account.pastDueCents, outstandingCents: account.outstandingCents, paidThisYearCents: account.paidThisYearCents, creditCents: account.creditCents, prepaidCents: account.prepaidCents, notYetInvoicedCents: account.uninvoicedCents },
    createdAt: c.createdAt,
  };
}
const workOrderOut = (v: Json) => ({
  id: v.id, number: v.number, title: v.title, status: v.status, date: v.date ?? null, endDate: v.endDate ?? null, startTime: v.startTime ?? null, endTime: v.endTime ?? null,
  customerId: v.customerId, customerName: v.customer?.name ?? null, propertyId: v.propertyId ?? null, address: address(v.property),
  lines: (v.lines ?? []).map((l: Json) => ({ description: l.description, serviceTypeId: l.serviceTypeId ?? null, quantity: l.quantity ?? 1, amountCents: l.amountCents ?? 0 })),
  totalCents: v.totalCents ?? 0, budgetedHours: v.budgetedHours ?? null, crew: v.crew?.name ?? null,
  techs: (v.assignees ?? []).map((a: Json) => a.name ?? `${a.firstName ?? ""} ${a.lastName ?? ""}`.trim()), notes: v.notes ?? null, completionNotes: v.completionNotes ?? null,
  startedAt: v.startedAt ?? null, completedAt: v.completedAt ?? null, invoiceId: v.invoiceId ?? null,
});
async function invoiceDetail(ctx: Ctx, id: string) {
  const i = await ctx.call("GET", `/invoices/${id}`);
  return {
    id: i.id, number: i.number ?? null, status: i.status, issueDate: i.issueDate, dueDate: i.dueDate, customerId: i.customerId, customerName: i.customerName ?? i.customer?.name ?? null,
    propertyId: i.propertyId ?? null, poNumber: i.poNumber ?? null, subtotalCents: i.subtotalCents, discountCents: i.discountCents, taxCents: i.taxCents, totalCents: i.totalCents,
    paidCents: i.paidCents, creditedCents: i.creditedCents, balanceCents: (i.totalCents ?? 0) - (i.paidCents ?? 0) - (i.creditedCents ?? 0),
    lines: (i.lines ?? []).map((l: Json) => ({ description: l.description, serviceDate: l.serviceDate ?? null, quantity: l.quantity ?? 1, unitPriceCents: l.unitPriceCents, amountCents: l.amountCents })),
  };
}
async function propertyDetail(ctx: Ctx, id: string) {
  const p = await ctx.call("GET", `/properties/${id}`);
  return {
    id: p.id, name: p.name ?? null, address: address(p), status: p.status, mapCode: p.mapCode ?? null, lawnSqFt: p.lawnSqFt ?? null, frontSqFt: p.frontSqFt ?? null, backSqFt: p.backSqFt ?? null,
    gateCode: p.gateCode ?? null, pets: p.pets ?? null, accessNotes: p.accessNotes ?? null, notes: p.notes ?? null,
    people: (p.assignments ?? []).map((a: Json) => ({ customerId: a.customerId, name: a.name, role: a.role })),
  };
}

/** Claude's tools' words, for the API (it has endpoints, not tools). */
const apiWords = (m: string) => m
  .replace(" Look them up with search_customers first.", "").replace(" get_lists shows the names.", " GET /services and GET /tags list services and tags.")
  .replace("(add_property)", "(POST /properties)").replace("(property_id)", "(propertyId)").replace(" Give its number (WO-2210) or id.", "").replace(/ \(list_\w+ finds them\)/, "")
  .replace("Give a customer_id or a property_id (one of them).", "Give a customer or a property.");
/**
 * Runs one of the changes Claude can make (or send), straight through: the same checks, prices and Crewdesk routes, as
 * the key's person, with no preview (the call itself is the go-ahead). Notes say which key made them.
 */
async function runChange(ctx: Ctx, name: string, args: Json) {
  const t = [...WRITE_TOOLS, ...SEND_TOOLS].find((x) => x.name === name)!;
  const parsed = t.input.safeParse(args);
  if (!parsed.success) throw new ApiError(400, parsed.error.issues.map((i) => `${i.path.join(".")} ${i.message}`.trim()).join("; "));
  const who = { employee: ctx.who.employee, company: { name: ctx.who.company.name, timezone: null }, access: ctx.who.access, connection: { id: `key:${ctx.who.key.id}`, scope: "" } } as unknown as Connected;
  const tc: ToolCtx = { who, via: `API key "${ctx.who.key.name}"`, get: (path, query) => ctx.call("GET", path, { query: query ?? undefined }), send: (method, path, body) => ctx.call(method, path, { body: body ?? {} }) };
  try {
    return (await (await t.plan(tc, parsed.data)).apply()).data as Json;
  } catch (e) {
    if (e instanceof ToolError) throw new ApiError(400, apiWords(e.message));
    throw e;
  }
}
const service = z.object({
  service: z.string().min(1).max(200).describe("The service's name (GET /services lists them)."),
  quantity: z.number().positive().max(1000).optional(),
  priceCents: z.number().int().min(0).max(100_000_000).optional().describe("In place of the price list's price."),
});

const invoiceRowOut = (i: Json) => ({ id: i.id, number: i.number ?? null, status: i.status, issueDate: i.issueDate, dueDate: i.dueDate, customerId: i.customerId, customerName: i.customerName, address: [i.street, i.zip].filter(Boolean).join(" ") || null, totalCents: i.totalCents, balanceCents: i.balanceCents, overdue: !!i.overdue });

const EXAMPLES = {
  customer: { id: "3f0c…", number: 1042, name: "Jane Example", firstName: "Jane", lastName: "Example", companyName: null, kind: "residential", email: "jane@example.com", phone: "(405) 555-0142", status: "active", address: "1201 Bluestem Dr, Norman, 73069", tags: ["Prepay"], balanceCents: 4675, pastDueCents: 0, creditCents: 0, prepaidCents: 0, lastService: "2026-10-14", nextService: "2027-02-20", createdAt: "2025-03-02T15:04:05.000Z" },
  workOrder: { id: "9a1e…", number: 2210, title: "Fertilizer round 6", status: "completed", date: "2026-11-03", customerId: "3f0c…", customerName: "Jane Example", propertyId: "77b2…", address: "1201 Bluestem Dr, Norman, OK 73069", lines: [{ description: "Fertilizer & weed control", serviceTypeId: "c1d0…", quantity: 1, amountCents: 4675 }], totalCents: 4675, budgetedHours: 0.5, crew: null, techs: ["Jarrett Henderson"], completedAt: "2026-11-03T16:20:00.000Z", invoiceId: "51aa…" },
  property: { id: "77b2…", name: null, address: "1201 Bluestem Dr, Norman, OK 73069", status: "active", mapCode: "N1", lawnSqFt: 8000, frontSqFt: null, backSqFt: null, gateCode: "1357", pets: "Dog (friendly)", accessNotes: "Side gate sticks", notes: null, people: [{ customerId: "3f0c…", name: "Jane Example", role: "bill_to" }] },
  invoice: { id: "51aa…", number: 5001, status: "sent", issueDate: "2026-11-03", dueDate: "2026-11-18", customerId: "3f0c…", customerName: "Jane Example", address: "1201 Bluestem Dr 73069", totalCents: 4675, balanceCents: 4675, overdue: false },
};

const ENDPOINTS: Endpoint[] = [
  {
    method: "GET", path: "/me", group: "Account", summary: "Who this key is", scope: null,
    description: "The company, the key's name and scopes, and the person it acts as. Good for checking a key works.",
    example: { company: { id: "8b2d…", name: "Pro Spray Lawn & Pest" }, key: { name: "Zapier", scopes: ["customers:read"], expiresAt: null }, actingAs: { id: "e4a0…", name: "Brian Henderson", role: "owner" } },
    run: async ({ who }) => ({ company: who.company, key: { name: who.key.name, scopes: who.key.scopes, expiresAt: who.key.expiresAt }, actingAs: { id: who.employee.id, name: `${who.employee.firstName} ${who.employee.lastName}`.trim(), role: who.employee.role } }),
  },
  {
    method: "GET", path: "/customers", group: "Customers", summary: "List customers", scope: "customers:read",
    query: z.object({
      q: z.string().max(100).optional().describe("Name, company, email, phone or street."),
      status: z.enum(["current", "active", "lead", "cancelled", "all"]).default("current").describe("current = active and leads."),
      tag: z.string().max(100).optional().describe("Only customers with this tag (its name)."), ...page,
    }),
    example: { data: [EXAMPLES.customer], total: 1 },
    run: async (ctx, { query }) => {
      const tags = query.tag ? await named(ctx.who.company.id, "tag", query.tag) : undefined;
      const r = await ctx.call("GET", "/customers", { query: { q: query.q, status: query.status, tags, limit: query.limit, offset: query.offset } });
      const map = await tagMap(ctx.who.company.id);
      return { data: r.rows.map((c: Json) => customerOut(c, map)), total: r.total };
    },
  },
  {
    method: "GET", path: "/customers/{id}", group: "Customers", summary: "Get a customer", scope: "customers:read", params: idParam,
    description: "Contact details, tags and notes, their properties, and their account balances.",
    example: { ...EXAMPLES.customer, billingAddress: "1201 Bluestem Dr, Norman, OK 73069", notes: "Gate on the left side", source: "Google", preferredPayment: "autopay", autopay: true, properties: [{ id: "77b2…", name: null, address: "1201 Bluestem Dr, Norman, OK 73069", role: "bill_to", mapCode: "N1", lawnSqFt: 8000, status: "active" }], account: { pastDueCents: 0, outstandingCents: 4675, paidThisYearCents: 28050, creditCents: 0, prepaidCents: 0, notYetInvoicedCents: 0 } },
    run: async (ctx, { params }) => customerDetail(ctx, params.id),
  },
  {
    method: "POST", path: "/customers", group: "Customers", summary: "Add a customer", scope: "customers:write", status: 201,
    description: "A new customer, optionally with their service address (a property) and tags. Give a name (or company name) and an email, a phone or an address: invoices go by email when there's an email, else by text, else by mail.",
    body: z.object({
      firstName: z.string().max(80).optional(), lastName: z.string().max(80).optional(), companyName: z.string().max(160).optional(),
      kind: z.enum(CUSTOMER_KINDS).default("residential").describe("Commercial and HOA customers need a company name."),
      email: z.string().max(200).optional(), phone: z.string().max(40).optional(),
      notes: z.string().max(5000).optional(), source: z.string().max(100).optional().describe("How they heard about you."),
      status: z.enum(["active", "lead"]).default("active").describe("lead: not a customer yet."),
      tags: z.array(z.string().max(100)).max(20).optional().describe("Tag names (they must already exist)."),
      property: z.object({ street: z.string().min(1).max(200), city: z.string().max(100).optional(), state: z.string().max(2).optional(), zip: z.string().max(10).optional(), name: z.string().max(120).optional() }).optional().describe("Their service address."),
    }),
    example: { ...EXAMPLES.customer, properties: [] },
    run: async (ctx, { body }) => {
      const tagIds = await Promise.all((body.tags ?? []).map((t: string) => named(ctx.who.company.id, "tag", t)));
      const p = body.property;
      const prefer = (await billingSettings(ctx.who.company.id)).newCustomerDelivery;
      const delivery = body.phone || body.email || p ? defaultDelivery({ phone: body.phone, email: body.email, billingStreet: p?.street }, prefer) : null;
      if (!delivery) throw new ApiError(400, "Give an email, a phone or an address, so invoices have somewhere to go.");
      const made = await ctx.call("POST", "/customers", {
        body: {
          kind: body.kind, firstName: body.firstName, lastName: body.lastName, companyName: body.companyName, email: body.email, phone: body.phone, notes: body.notes, source: body.source,
          status: body.status, delivery, tagIds, ...(delivery[0] === "paper" && p ? { billingStreet: p.street, billingCity: p.city, billingState: p.state, billingZip: p.zip } : {}),
          ...(p ? { property: { street: p.street, city: p.city, state: p.state, zip: p.zip, name: p.name } } : {}),
        },
      });
      return customerDetail(ctx, made.id);
    },
  },
  {
    method: "POST", path: "/customers/{id}/tags", group: "Customers", summary: "Tag a customer", scope: "customers:write", params: idParam,
    body: z.object({ tag: z.string().min(1).max(100).describe("The tag's name (it must already exist).") }),
    example: { id: "3f0c…", tags: ["Prepay", "HOA"] },
    run: async (ctx, { params, body }) => {
      const tagId = await named(ctx.who.company.id, "tag", body.tag);
      await ctx.call("POST", "/customers/bulk", { body: { ids: [params.id], addTagIds: [tagId] } });
      const c = await customerDetail(ctx, params.id);
      return { id: c.id, tags: c.tags };
    },
  },
  {
    method: "DELETE", path: "/customers/{id}/tags/{tag}", group: "Customers", summary: "Untag a customer", scope: "customers:write",
    params: z.object({ id: z.string().guid().describe("The customer's id."), tag: z.string().min(1).max(100).describe("The tag's name.") }),
    example: { id: "3f0c…", tags: ["Prepay"] },
    run: async (ctx, { params }) => {
      const tagId = await named(ctx.who.company.id, "tag", params.tag);
      await ctx.call("POST", "/customers/bulk", { body: { ids: [params.id], removeTagIds: [tagId] } });
      const c = await customerDetail(ctx, params.id);
      return { id: c.id, tags: c.tags };
    },
  },
  {
    method: "POST", path: "/customers/{id}/notes", group: "Customers", summary: "Add a note to a customer", scope: "customers:write", params: idParam, status: 201,
    description: "Adds a line to the customer's notes, dated and signed with the key's person and the key's name.",
    body: z.object({ note: z.string().trim().min(1).max(2000) }),
    example: { customerId: "3f0c…", note: "Dec 1, 2026 (Brian Henderson via API key \"Zapier\"): Asked about a spring aeration" },
    run: async (ctx, { params, body }) => {
      const r = await runChange(ctx, "add_note", { customer_id: params.id, note: body.note });
      return { customerId: params.id, note: r.note };
    },
  },
  {
    method: "GET", path: "/properties", group: "Properties", summary: "List properties", scope: "customers:read",
    query: z.object({ q: z.string().max(100).optional().describe("Street, city or property name."), status: z.enum(["active", "lead", "cancelled", "all"]).default("active").describe("active: being serviced. lead: not serviced yet. cancelled: inactive."), ...page }),
    example: { data: [{ id: "77b2…", name: null, address: "1201 Bluestem Dr, Norman, OK 73069", status: "active", mapCode: "N1", lawnSqFt: 8000, billTo: { id: "3f0c…", name: "Jane Example" } }], total: 1 },
    run: async (ctx, { query }) => {
      const r = await ctx.call("GET", "/properties", { query: { q: query.q, status: query.status, limit: query.limit, offset: query.offset } });
      return { data: r.rows.map((p: Json) => ({ id: p.id, name: p.name ?? null, address: address(p), status: p.status, mapCode: p.mapCode ?? null, lawnSqFt: p.lawnSqFt ?? null, billTo: p.billTo ? { id: p.billTo.id, name: p.billTo.name } : null })), total: r.total };
    },
  },
  {
    method: "GET", path: "/properties/{id}", group: "Properties", summary: "Get a property", scope: "customers:read", params: idParam,
    example: EXAMPLES.property,
    run: async (ctx, { params }) => propertyDetail(ctx, params.id),
  },
  {
    method: "POST", path: "/properties", group: "Properties", summary: "Add a property", scope: "customers:write", status: 201,
    description: "A service address for a customer, who's its bill-to.",
    body: z.object({
      customerId: z.string().guid(), street: z.string().trim().min(1).max(200), city: z.string().max(100).optional(), state: z.string().max(2).optional(), zip: z.string().max(10).optional(),
      name: z.string().max(120).optional().describe("A label, like \"Rental on Elm\"."), lawnSqFt: z.number().int().min(0).max(10_000_000).optional().describe("Services priced by lawn size use it."),
      gateCode: z.string().max(60).optional(), pets: z.string().max(200).optional(), accessNotes: z.string().max(2000).optional(), notes: z.string().max(5000).optional(),
    }),
    example: EXAMPLES.property,
    run: async (ctx, { body }) => {
      const r = await runChange(ctx, "add_property", { customer_id: body.customerId, street: body.street, city: body.city, state: body.state, zip: body.zip, name: body.name, lawn_sq_ft: body.lawnSqFt, gate_code: body.gateCode, pets: body.pets, access_notes: body.accessNotes, notes: body.notes });
      return propertyDetail(ctx, r.propertyId);
    },
  },
  {
    method: "POST", path: "/properties/{id}/notes", group: "Properties", summary: "Add a note to a property", scope: "customers:write", params: idParam, status: 201,
    description: "Adds a line to the property's notes, dated and signed with the key's person and the key's name.",
    body: z.object({ note: z.string().trim().min(1).max(2000) }),
    example: { propertyId: "77b2…", note: "Dec 1, 2026 (Brian Henderson via API key \"Zapier\"): New gate code 2468" },
    run: async (ctx, { params, body }) => {
      const r = await runChange(ctx, "add_note", { property_id: params.id, note: body.note });
      return { propertyId: params.id, note: r.note };
    },
  },
  {
    method: "GET", path: "/work-orders", group: "Work orders", summary: "List work orders", scope: "work_orders:read",
    query: z.object({
      from: date.optional().describe("Dated on or after."), to: date.optional().describe("Dated on or before."),
      status: z.enum(["open", "on_site", "completed", "skipped", "active"]).optional().describe("active = open or on site."),
      customerId: z.string().guid().optional(), propertyId: z.string().guid().optional(),
      limit: z.coerce.number().int().min(1).max(500).default(100).describe("How many to return (at most 500)."),
    }),
    example: { data: [EXAMPLES.workOrder], hasMore: false },
    run: async (ctx, { query }) => {
      const r = await ctx.call("GET", "/visits", { query: { from: query.from, to: query.to, status: query.status, customerId: query.customerId, propertyId: query.propertyId, limit: query.limit } });
      return { data: r.items.map(workOrderOut), hasMore: !!r.more };
    },
  },
  {
    method: "GET", path: "/work-orders/{id}", group: "Work orders", summary: "Get a work order", scope: "work_orders:read", params: idParam,
    example: EXAMPLES.workOrder,
    run: async (ctx, { params }) => workOrderOut(await ctx.call("GET", `/visits/${params.id}`)),
  },
  {
    method: "POST", path: "/work-orders", group: "Work orders", summary: "Add a work order", scope: "work_orders:write", status: 201,
    description: "A work order at a customer's property for services on the price list, priced as the work order form prices them: for the property's lawn size, with sales tax and any trip charge. With a date it's scheduled; without one it goes on the waiting list.",
    body: z.object({
      customerId: z.string().guid(), propertyId: z.string().guid().optional().describe("Needed when the customer has more than one property."),
      services: z.array(service).min(1).max(20), title: z.string().max(300).optional().describe("Defaults to the services' names."),
      date: date.optional().describe("Leave out to put it on the waiting list."), startTime: z.string().regex(/^\d{2}:\d{2}$/).optional().describe("HH:MM, 24-hour."),
      techs: z.array(z.string().max(100)).max(10).optional().describe("Names of the people doing it."), notes: z.string().max(5000).optional().describe("For the crew."),
    }),
    example: { ...EXAMPLES.workOrder, status: "open", date: null, completedAt: null, invoiceId: null },
    run: async (ctx, { body }) => {
      const r = await runChange(ctx, "create_work_order", {
        customer_id: body.customerId, property_id: body.propertyId, title: body.title, date: body.date, start_time: body.startTime, techs: body.techs, notes: body.notes,
        services: body.services.map((x: Json) => ({ service: x.service, quantity: x.quantity, price: x.priceCents != null ? x.priceCents / 100 : undefined })),
      });
      return workOrderOut(await ctx.call("GET", `/visits/${r.workOrderId}`));
    },
  },
  {
    method: "POST", path: "/work-orders/{id}/schedule", group: "Work orders", summary: "Schedule or move a work order", scope: "work_orders:write", params: idParam,
    description: "Puts a work order on a date (off the waiting list, or moving it), and optionally who does it (replacing whoever's on it).",
    body: z.object({ date, techs: z.array(z.string().max(100)).max(10).optional().describe("Names of the people doing it.") }),
    example: { ...EXAMPLES.workOrder, status: "open", date: "2026-12-15", completedAt: null, invoiceId: null },
    run: async (ctx, { params, body }) => {
      await runChange(ctx, "schedule_work_order", { work_order: params.id, date: body.date, techs: body.techs });
      return workOrderOut(await ctx.call("GET", `/visits/${params.id}`));
    },
  },
  {
    method: "POST", path: "/work-orders/{id}/tech-notes", group: "Work orders", summary: "Leave a note for the tech", scope: "work_orders:write", params: idParam, status: 201,
    description: "A note the tech sees when they arrive (optionally only between two dates).",
    body: z.object({ note: z.string().trim().min(1).max(2000), startDate: date.optional(), endDate: date.optional() }),
    example: { workOrderId: "9a1e…", note: "Dog in the back yard" },
    run: async (ctx, { params, body }) => {
      await runChange(ctx, "add_tech_note", { work_order: params.id, note: body.note, start_date: body.startDate, end_date: body.endDate });
      return { workOrderId: params.id, note: body.note };
    },
  },
  {
    method: "GET", path: "/invoices", group: "Billing", summary: "List invoices", scope: "billing:read",
    query: z.object({ status: z.enum(["open", "overdue", "paid", "draft", "void"]).default("open").describe("open = sent and not fully paid."), customerId: z.string().guid().optional(), q: z.string().max(100).optional().describe("Customer, street, invoice number or PO."), ...page }),
    example: { data: [EXAMPLES.invoice], total: 1, dueCents: 4675 },
    run: async (ctx, { query }) => {
      const r = await ctx.call("GET", "/invoices", { query: { status: query.status, customerId: query.customerId, q: query.q, limit: query.limit, offset: query.offset } });
      return { data: r.rows.map(invoiceRowOut), total: r.total, dueCents: r.dueCents };
    },
  },
  {
    method: "GET", path: "/invoices/{id}", group: "Billing", summary: "Get an invoice", scope: "billing:read", params: idParam,
    example: { ...EXAMPLES.invoice, subtotalCents: 4675, discountCents: 0, taxCents: 0, paidCents: 0, creditedCents: 0, lines: [{ description: "Fertilizer & weed control", serviceDate: "2026-11-03", quantity: 1, unitPriceCents: 4675, amountCents: 4675 }] },
    run: async (ctx, { params }) => invoiceDetail(ctx, params.id),
  },
  {
    method: "POST", path: "/invoices", group: "Billing", summary: "Make a draft invoice", scope: "billing:write", status: 201,
    description: "A draft invoice with lines you give. It isn't sent: send it in Crewdesk, or with POST /invoices/{id}/send.",
    body: z.object({
      customerId: z.string().guid(), propertyId: z.string().guid().optional(), poNumber: z.string().max(60).optional(), notes: z.string().max(2000).optional().describe("Shown on the invoice."),
      issueDate: date.optional(), dueDate: date.optional().describe("Defaults to the customer's terms."),
      lines: z.array(z.object({
        description: z.string().trim().min(1).max(500), quantity: z.number().positive().max(100_000).default(1), unitPriceCents: z.number().int().min(-100_000_000).max(100_000_000),
        serviceDate: date.optional().describe("When the work was done."), taxRate: z.number().min(0).max(30).optional().describe("Sales tax on this line, in percent."),
      })).min(1).max(100),
    }),
    example: { ...EXAMPLES.invoice, number: null, status: "draft", subtotalCents: 4675, discountCents: 0, taxCents: 0, paidCents: 0, creditedCents: 0, lines: [{ description: "Fertilizer & weed control", serviceDate: "2026-11-03", quantity: 1, unitPriceCents: 4675, amountCents: 4675 }] },
    run: async (ctx, { body }) => {
      const made = await ctx.call("POST", "/invoices", { body: { customerId: body.customerId, propertyId: body.propertyId ?? null, poNumber: body.poNumber, notes: body.notes, issueDate: body.issueDate, dueDate: body.dueDate, lines: body.lines.map((l: Json) => ({ description: l.description, quantity: l.quantity, unitPriceCents: l.unitPriceCents, serviceDate: l.serviceDate ?? null, taxRate: l.taxRate ?? 0 })) } });
      return invoiceDetail(ctx, made.id);
    },
  },
  {
    method: "POST", path: "/invoices/from-work-orders", group: "Billing", summary: "Invoice finished work", scope: "billing:write", status: 201,
    description: "Draft invoices for completed work orders: one per customer and property, priced as the work was. They aren't sent.",
    body: z.object({ workOrderIds: z.array(z.string().guid()).min(1).max(50) }),
    example: { data: [{ ...EXAMPLES.invoice, number: null, status: "draft", subtotalCents: 4675, discountCents: 0, taxCents: 0, paidCents: 0, creditedCents: 0, lines: [{ description: "Fertilizer & weed control", serviceDate: "2026-11-03", quantity: 1, unitPriceCents: 4675, amountCents: 4675 }] }], totalCents: 4675 },
    run: async (ctx, { body }) => {
      const r = await runChange(ctx, "draft_invoices", { work_orders: body.workOrderIds });
      return { data: await Promise.all((r.invoices as Json[]).map((i) => invoiceDetail(ctx, i.id))), totalCents: r.totalCents };
    },
  },
  {
    method: "POST", path: "/invoices/{id}/send", group: "Billing", summary: "Send an invoice", scope: "billing:send", params: idParam,
    description: "Sends it to the customer exactly as Crewdesk's Send button does: by email (to the address on file, with the PDF and a pay link) and/or onto the print queue to be mailed. A draft gets its number, credit or a prepayment on the account is used first, a text goes too when the customer gets invoices by text, and **autopay then charges the card or bank account on file**. Leave out via to use the customer's own delivery choices.",
    body: z.object({ via: z.enum(["email", "paper", "both"]).optional(), message: z.string().max(2000).optional().describe("A line added to the email.") }),
    example: { ...EXAMPLES.invoice, status: "paid", balanceCents: 0, autopay: { ok: true, amountCents: 4675, method: "Visa ·· 4242" } },
    run: async (ctx, { params, body }) => {
      const r = await runChange(ctx, "send_invoice", { invoice: params.id, via: body.via, message: body.message });
      const i = await invoiceDetail(ctx, params.id);
      return { ...i, autopay: r.autopay ? (r.autopay.ok ? { ok: true, amountCents: r.autopay.amountCents ?? null, method: r.autopay.method ?? null } : { ok: false, error: r.autopay.error }) : null };
    },
  },
  {
    method: "GET", path: "/payments", group: "Billing", summary: "List payments", scope: "billing:read",
    description: "Money received, newest first: payments on invoices and prepayments (a payment split over several invoices is one row).",
    query: z.object({ from: date.optional(), to: date.optional(), customer: z.string().max(100).optional().describe("Customer name."), ...page }),
    example: { data: [{ id: "pi_3P…", receivedOn: "2026-11-20", customer: { id: "3f0c…", name: "Jane Example" }, invoiceNumbers: [5001], methods: ["card"], amountCents: 4675, refundedCents: 0, status: "completed", kind: "payment" }], total: { count: 1, amountCents: 4675 }, hasMore: false },
    run: async (ctx, { query }) => {
      const r = await ctx.call("GET", "/payments", { query: { from: query.from, to: query.to, customer: query.customer, limit: query.limit, offset: query.offset } });
      return { data: r.rows.map((p: Json) => ({ id: p.key, receivedOn: p.receivedOn, customer: p.customer, invoiceNumbers: p.invoiceNumbers, methods: p.methods, amountCents: p.amountCents, refundedCents: p.refundedCents, status: p.status, kind: p.kind })), total: r.total, hasMore: !!r.more };
    },
  },
  {
    method: "GET", path: "/estimates", group: "Billing", summary: "List estimates", scope: "billing:read",
    query: z.object({ status: z.enum(["open", "draft", "sent", "accepted", "declined", "changes", "all"]).default("all").describe("open = sent or changes asked, not answered."), customerId: z.string().guid().optional(), q: z.string().max(100).optional(), ...page }),
    example: { data: [{ id: "a7e2…", number: 318, title: "Spring program", status: "accepted", customer: { id: "3f0c…", name: "Jane Example" }, totalCents: 28050, issueDate: "2026-02-10", validUntil: "2026-03-12", sentAt: "2026-02-10T14:00:00.000Z", respondedAt: "2026-02-12T18:30:00.000Z", expired: false }], total: 1 },
    run: async (ctx, { query }) => {
      const r = await ctx.call("GET", "/estimates", { query: { status: query.status, customerId: query.customerId, q: query.q, limit: Math.min(query.limit, 200), offset: query.offset } });
      return { data: r.rows.map((e: Json) => ({ id: e.id, number: e.number, title: e.title ?? null, status: e.status, customer: e.customer ? { id: e.customer.id, name: e.customer.name } : null, totalCents: e.totalCents, issueDate: e.issueDate, validUntil: e.validUntil ?? null, sentAt: e.sentAt ?? null, viewedAt: e.viewedAt ?? null, respondedAt: e.respondedAt ?? null, expired: !!e.expired })), total: r.total };
    },
  },
  {
    method: "GET", path: "/services", group: "Lists", summary: "List services", scope: "customers:read",
    example: { data: [{ id: "c1d0…", name: "Fertilizer & weed control", active: true }] },
    run: async ({ who }) => ({ data: await db.select({ id: serviceTypes.id, name: serviceTypes.name, active: serviceTypes.active }).from(serviceTypes).where(eq(serviceTypes.companyId, who.company.id)).orderBy(asc(serviceTypes.name)) }),
  },
  {
    method: "GET", path: "/tags", group: "Lists", summary: "List tags", scope: "customers:read",
    example: { data: [{ id: "0b5e…", name: "Prepay" }] },
    run: async ({ who }) => ({ data: await db.select({ id: crmTags.id, name: crmTags.name }).from(crmTags).where(and(eq(crmTags.companyId, who.company.id), eq(crmTags.archived, false))).orderBy(asc(crmTags.name)) }),
  },
  {
    method: "GET", path: "/kpis", group: "Reports", summary: "The KPI Cockpit", scope: "reports:read",
    description: "Every KPI Cockpit number with its 12-month trend (amounts in cents), narrowed by the same filters as the page.",
    query: z.object({
      from: date.optional().describe("With to: in place of the last 30 days, this month and the last 12 months."), to: date.optional(),
      tag: z.string().max(100).optional().describe("Tag name."), service: z.string().max(200).optional().describe("Service name."),
      mapCode: z.string().max(40).optional(), tech: z.string().max(100).optional().describe("A person's name."),
    }),
    example: { today: "2026-11-30", months: ["2025-12", "…", "2026-11"], closeRatio: { value: 42.5, months: [30, "…", 42.5] }, monthRevenue: { thisMonth: 4821000, lastYear: 4305000, months: ["…"] } },
    run: async (ctx, { query }) => {
      try { return await ctx.call("GET", "/kpi", { query: await filters(ctx.who.company.id, { from: query.from, to: query.to, tag: query.tag, service: query.service, map_code: query.mapCode, tech: query.tech }) }); } catch (e) {
        if (e instanceof ToolError) throw new ApiError(400, e.message.replace(" get_lists shows the names.", ""));
        throw e;
      }
    },
  },
  {
    method: "GET", path: "/webhooks", group: "Webhooks", summary: "List webhooks", scope: "webhooks:manage",
    example: { data: [{ id: "6d1f…", url: "https://hooks.zapier.com/hooks/standard/…", events: ["customer.created"], description: "Zapier", active: true, createdAt: "2026-12-01T15:00:00.000Z" }] },
    run: async ({ who }) => ({ data: (await db.select().from(webhookSubscriptions).where(eq(webhookSubscriptions.companyId, who.company.id))).map(hookOut) }),
  },
  {
    method: "POST", path: "/webhooks", group: "Webhooks", summary: "Add a webhook", scope: "webhooks:manage", status: 201,
    description: "Crewdesk posts the events chosen to the address (https). The answer includes the signing secret, once: keep it to check each delivery's Crewdesk-Signature.",
    body: webhookCreateSchema,
    example: { id: "6d1f…", url: "https://example.com/crewdesk", events: ["customer.created", "invoice.paid"], description: "Our CRM", active: true, createdAt: "2026-12-01T15:00:00.000Z", secret: "whsec_…" },
    run: async ({ who }, { body }) => {
      const secret = newSigningSecret();
      const [s] = await db.insert(webhookSubscriptions).values({ companyId: who.company.id, url: body.url, events: body.events, description: body.description ?? null, secret: sealSecret(secret), keyId: who.key.id, createdById: who.employee.id }).returning();
      return { ...hookOut(s), secret };
    },
  },
  {
    method: "DELETE", path: "/webhooks/{id}", group: "Webhooks", summary: "Remove a webhook", scope: "webhooks:manage", params: idParam,
    example: { deleted: true },
    run: async ({ who }, { params }) => {
      const [s] = await db.delete(webhookSubscriptions).where(and(eq(webhookSubscriptions.id, params.id), eq(webhookSubscriptions.companyId, who.company.id))).returning();
      if (!s) throw new ApiError(404, "Webhook not found");
      return { deleted: true };
    },
  },
];
function hookOut(s: typeof webhookSubscriptions.$inferSelect) {
  return { id: s.id, url: s.url, events: s.events, description: s.description, active: s.active, createdAt: s.createdAt, lastDeliveryAt: s.lastDeliveryAt, lastStatus: s.lastStatus };
}

const WEBHOOK_EXAMPLES: Record<string, Json> = {
  "customer.created": { id: "3f0c…", number: 1042, name: "Jane Example", kind: "residential", email: "jane@example.com", phone: "(405) 555-0142", status: "active", source: "Google", createdAt: "2026-12-01T15:04:05.000Z" },
  "work_order.completed": { id: "9a1e…", number: 2210, title: "Fertilizer round 6", status: "completed", date: "2026-11-03", customerId: "3f0c…", customerName: "Jane Example", propertyId: "77b2…", address: "1201 Bluestem Dr, Norman, OK 73069", totalCents: 4675, completedAt: "2026-11-03T16:20:00.000Z" },
  "invoice.paid": { id: "51aa…", number: 5001, customerId: "3f0c…", customerName: "Jane Example", totalCents: 4675, paidCents: 4675, paidAt: "2026-11-20T13:02:11.000Z" },
  "payment.received": { id: "c2b9…", kind: "payment", invoiceId: "51aa…", invoiceNumber: 5001, customerId: "3f0c…", customerName: "Jane Example", amountCents: 4675, method: "card", receivedOn: "2026-11-20" },
  "estimate.accepted": { id: "a7e2…", number: 318, title: "Spring program", status: "accepted", customerId: "3f0c…", customerName: "Jane Example", totalCents: 28050, sentAt: "2026-02-10T14:00:00.000Z", respondedAt: "2026-02-12T18:30:00.000Z" },
  "tag.added": { tag: "Prepay", tagId: "0b5e…", customerId: "3f0c…", customerName: "Jane Example", propertyId: null, address: null, at: "2026-12-01T15:10:00.000Z" },
  "text.received": { id: "7c1d…", customerId: "3f0c…", customerName: "Jane Example", from: "(405) 555-0142", body: "Can you come Thursday instead?", receivedAt: "2026-12-01T15:12:00.000Z" },
};

/** The OpenAPI 3.1 document, made from the endpoint list (and the webhook events). */
export function openApi(site: string, apiPrefix: string) {
  const paths: Json = {};
  for (const e of ENDPOINTS) {
    const op: Json = {
      operationId: `${e.method.toLowerCase()}${e.path.replace(/\{(\w+)\}/g, "By_$1").replace(/[^A-Za-z0-9]+(.)/g, (_, c: string) => c.toUpperCase())}`,
      summary: e.summary, tags: [e.group],
      description: [e.description, e.scope ? `Scope: \`${e.scope}\`.` : "Any key."].filter(Boolean).join("\n\n"),
      ...(e.scope ? { "x-scope": e.scope } : {}),
      parameters: [
        ...Object.entries((e.params?.shape ?? {}) as Record<string, z.ZodTypeAny>).map(([name, s]) => ({ name, in: "path", required: true, schema: jsonSchema(s), description: describedAs(s) })),
        ...Object.entries((e.query?.shape ?? {}) as Record<string, z.ZodTypeAny>).map(([name, s]) => ({ name, in: "query", required: !s.isOptional(), schema: jsonSchema(s), description: describedAs(s) })),
      ],
      ...(e.body ? { requestBody: { required: true, content: { "application/json": { schema: jsonSchema(e.body) } } } } : {}),
      responses: {
        [String(e.status ?? 200)]: { description: "OK", content: { "application/json": { example: e.example } } },
        "400": { description: "Something in the request isn't right", content: { "application/json": { example: { error: "Validation failed" } } } },
        "401": { description: "No key, or it's revoked or expired" },
        "403": { description: "The key's scopes (or its person's access) don't allow this" },
        "429": { description: "More than 120 calls a minute with this key" },
      },
    };
    (paths[e.path] ??= {})[e.method.toLowerCase()] = op;
  }
  const webhooks = Object.fromEntries(WEBHOOK_EVENTS.map((ev) => [ev.key, {
    post: {
      summary: ev.label, description: `Sent when: ${ev.label.toLowerCase()}. Check the Crewdesk-Signature header (see Webhooks above), and answer with any 2xx.`,
      requestBody: { content: { "application/json": { example: { id: "d0c4…", type: ev.key, createdAt: "2026-12-01T15:04:05.000Z", company: { id: "8b2d…", name: "Pro Spray Lawn & Pest" }, data: WEBHOOK_EXAMPLES[ev.key] ?? { id: "…" } } } } },
      responses: { "200": { description: "Received" } },
    },
  }]));
  return {
    openapi: "3.1.0",
    info: {
      title: "Crewdesk API", version: "1.0.0",
      description: "Read and change Crewdesk from other software. Make a key in Crewdesk under Settings → Integrations → API and send it as `Authorization: Bearer cdk_…`. A key acts as the admin who made it, narrowed to its scopes. Amounts are in cents; dates are YYYY-MM-DD; times are ISO 8601 in UTC.",
    },
    servers: [{ url: `${site}${apiPrefix}/v1` }],
    security: [{ apiKey: [] }],
    components: { securitySchemes: { apiKey: { type: "http", scheme: "bearer", bearerFormat: "cdk_…", description: "An API key from Settings → Integrations → API." } } },
    tags: [...new Set(ENDPOINTS.map((e) => e.group))].map((name) => ({ name })),
    paths, webhooks,
    "x-scopes": API_SCOPES,
  };
}

/* ───────────── Routes ───────────── */

declare module "fastify" { interface FastifyRequest { apiKey?: KeyUser } }

/** Signs a short session for the key's person and calls Crewdesk's own routes with it. */
function caller(root: FastifyInstance, apiPrefix: string, who: KeyUser): Ctx["call"] {
  const e = who.employee;
  const token = root.jwt.sign({ sub: e.id, companyId: e.companyId, role: e.role as Role, ver: e.tokenVersion, purpose: "session" }, { expiresIn: "2m" });
  return async (method, path, o = {}) => {
    const qs = new URLSearchParams(Object.entries(o.query ?? {}).filter(([, v]) => v != null && v !== "").map(([k, v]) => [k, String(v)])).toString();
    const res = await root.inject({ method, url: `${apiPrefix}${path}${qs ? `?${qs}` : ""}`, headers: { authorization: `Bearer ${token}`, ...(o.body ? { "content-type": "application/json" } : {}) }, ...(o.body ? { payload: JSON.stringify(o.body) } : {}) });
    const body = (() => { try { return res.json(); } catch { return null; } })();
    if (res.statusCode >= 400) throw new ApiError(res.statusCode === 403 ? 403 : res.statusCode, res.statusCode === 403 ? "The key's person doesn't have access to that in Crewdesk." : body?.error ?? `Crewdesk answered ${res.statusCode}`);
    return body;
  };
}

const fastifyPath = (p: string) => p.replace(/\{(\w+)\}/g, ":$1");

export const apiV1Routes: FastifyPluginAsync<{ apiPrefix: string; root: FastifyInstance }> = async (app, opts) => {
  // The reference document: no key needed.
  app.get("/openapi.json", async (req) => openApi(siteUrl(req), opts.apiPrefix));

  await app.register(async (api) => {
    api.addHook("preHandler", async (req: FastifyRequest, reply: FastifyReply) => {
      const bearer = /^Bearer\s+(\S+)$/i.exec(req.headers.authorization ?? "");
      const who = bearer ? await keyUser(bearer[1]) : null;
      if (!who) return reply.status(401).header("WWW-Authenticate", 'Bearer realm="Crewdesk API"').send({ error: bearer ? "That API key isn't valid (revoked, expired, or its person is no longer an admin)." : "Send an API key: Authorization: Bearer cdk_…" });
      req.apiKey = who;
    });
    // Every change is logged with the key.
    api.addHook("onResponse", async (req, reply) => {
      if (req.method === "GET" || !req.apiKey) return;
      await db.insert(apiActivity).values({ companyId: req.apiKey.company.id, keyId: req.apiKey.key.id, method: req.method, path: req.url.split("?")[0].slice(0, 300), status: reply.statusCode }).catch(() => {});
    });
    const limit = { rateLimit: { max: 120, timeWindow: "1 minute", keyGenerator: (req: FastifyRequest) => (req.headers.authorization ?? req.ip).slice(-24) } };

    for (const e of ENDPOINTS) {
      api.route({
        method: e.method, url: fastifyPath(e.path), config: limit,
        handler: async (req, reply) => {
          const who = req.apiKey!;
          if (e.scope && !who.key.scopes.includes(e.scope)) return reply.status(403).send({ error: `This key doesn't have the ${e.scope} scope.` });
          const input = {
            params: e.params ? e.params.safeParse(req.params) : { success: true as const, data: {} },
            query: e.query ? e.query.safeParse(req.query ?? {}) : { success: true as const, data: {} },
            body: e.body ? e.body.safeParse(req.body ?? {}) : { success: true as const, data: {} },
          };
          for (const part of [input.params, input.query, input.body]) {
            if (!part.success) return reply.status(400).send({ error: "Validation failed", issues: part.error.issues.map((i) => ({ path: i.path.join("."), message: i.message })) });
          }
          try {
            const data = await e.run({ who, call: caller(opts.root, opts.apiPrefix, who) }, { params: input.params.data as Json, query: input.query.data as Json, body: input.body.data as Json });
            return reply.status(e.status ?? 200).send(data);
          } catch (err) {
            if (err instanceof ApiError) return reply.status(err.status).send({ error: err.message });
            throw err;
          }
        },
      });
    }
  });
};

export const API_ENDPOINTS = ENDPOINTS;
