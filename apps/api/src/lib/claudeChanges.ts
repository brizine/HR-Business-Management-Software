import { createHmac, timingSafeEqual } from "node:crypto";
import { and, eq, ilike, sql } from "drizzle-orm";
import { z } from "zod";
import {
  CUSTOMER_KINDS, TRIP_CHARGE_LABEL, defaultDelivery, formatMoney, lineSqFt, lineTaxRate, priceFor, taxRateFor, tripChargeFor, withAreaNote,
  type PricedService, type Role,
} from "@crewdesk/shared";
import { db } from "../db";
import { customers, properties, serviceTypes } from "../db/schema";
import { billingSettings } from "./invoices";
import type { Ctx, Tool } from "./mcp";
import { ToolError, resolve } from "./mcp";
import { companyToday } from "./payRates";

/**
 * What Claude can change, for people whose Claude access includes changes (Settings → Permissions), on
 * connections made with that allowed. Every change is two calls:
 *
 *  1. Without `confirm`: nothing changes. The answer says exactly what would happen (names, prices,
 *     dates) and gives a confirmation code, which Claude shows the person and asks them to OK.
 *  2. With that code and the same details: it's done (through Crewdesk's own routes, as the person, so
 *     every rule in the app applies). A code fits only those details, from that connection, for 10–20 minutes.
 *
 * Both calls are logged (Settings → Integrations → Claude). Nothing here charges cards, refunds, voids, deletes, sends to
 * customers or changes permissions. Sending is in claudeSends.ts, for people allowed to send.
 */

const SECRET = () => process.env.JWT_SECRET ?? "dev-only-secret";
const WINDOW_MS = 10 * 60_000;

/** The same details always give the same text (keys in order, blanks left out). */
function canonical(v: unknown): string {
  if (Array.isArray(v)) return `[${v.map(canonical).join(",")}]`;
  if (v && typeof v === "object") return `{${Object.keys(v).filter((k) => (v as Record<string, unknown>)[k] !== undefined).sort().map((k) => `${JSON.stringify(k)}:${canonical((v as Record<string, unknown>)[k])}`).join(",")}}`;
  return JSON.stringify(v ?? null);
}
const codeFor = (connectionId: string, tool: string, args: unknown, bucket: number) =>
  `ok-${createHmac("sha256", SECRET()).update(`${connectionId}|${tool}|${canonical(args)}|${bucket}`).digest("base64url").slice(0, 10)}`;
export function confirmCode(connectionId: string, tool: string, args: unknown, now = Date.now()) {
  return codeFor(connectionId, tool, args, Math.floor(now / WINDOW_MS));
}
export function codeMatches(code: string, connectionId: string, tool: string, args: unknown, now = Date.now()) {
  const b = Math.floor(now / WINDOW_MS);
  return [b, b - 1].some((x) => { const want = codeFor(connectionId, tool, args, x); return want.length === code.length && timingSafeEqual(Buffer.from(want), Buffer.from(code)); });
}

/* ───────────── Helpers ───────────── */

export const id = z.string().uuid();
const date = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
export const confirm = z.string().max(40).optional().describe("Leave this out the first time: you get a preview and a code, and nothing changes. Show the preview to the person; only if they say yes, call again with the same details and this code.");
export const money = (cents: number) => formatMoney(cents);
const addr = (p: { street?: string | null; city?: string | null; state?: string | null; zip?: string | null }) => [p.street, p.city, [p.state, p.zip].filter(Boolean).join(" ")].filter(Boolean).join(", ");
const longDay = (d: string) => new Date(`${d}T12:00:00Z`).toLocaleDateString("en-US", { weekday: "long", month: "long", day: "numeric", year: "numeric", timeZone: "UTC" });
export const who = (ctx: Ctx) => `${ctx.who.employee.firstName} ${ctx.who.employee.lastName}`.trim();
const names = async (ctx: Ctx, kind: "tag" | "tech", list: string[]) => Promise.all(list.map((n) => resolve(ctx.who.employee.companyId, kind, n)));

/** A customer by id (as the person can see it), with their properties. */
export async function customerOf(ctx: Ctx, customerId: string) {
  try { return await ctx.get(`/customers/${customerId}`); } catch { throw new ToolError("No customer with that id. Look them up with search_customers first."); }
}
/** The property to use: the one given, else the customer's only current one. */
function propertyOf(c: any, propertyId?: string) {
  const props = (c.properties ?? []).filter((p: any) => p.status !== "cancelled");
  if (propertyId) {
    const p = (c.properties ?? []).find((x: any) => x.id === propertyId);
    if (!p) throw new ToolError(`That property isn't one of ${c.name}'s. Their properties: ${props.map((x: any) => `${addr(x)} (${x.id})`).join("; ") || "none"}.`);
    return p;
  }
  if (props.length === 1) return props[0];
  if (!props.length) throw new ToolError(`${c.name} has no property yet. Add one first (add_property).`);
  throw new ToolError(`${c.name} has ${props.length} properties; say which (property_id): ${props.map((x: any) => `${addr(x)} (${x.id})`).join("; ")}.`);
}

type LineIn = { service: string; quantity?: number; price?: number; visits?: number };
/** Lines for services by name, priced as the work order form prices them: the property's lawn size, sales tax, and a trip charge. */
async function priceLines(ctx: Ctx, c: any, propertyId: string, wanted: LineIn[], o: { tripCharge: boolean }) {
  const companyId = ctx.who.employee.companyId;
  const [p] = await db.select().from(properties).where(and(eq(properties.id, propertyId), eq(properties.companyId, companyId)));
  if (!p) throw new ToolError("That property wasn't found.");
  const settings = await billingSettings(companyId);
  const rate = taxRateFor({ settings: settings as never, customer: c, property: p });
  const lines = [];
  for (const w of wanted) {
    const n = w.service.trim().replace(/[\\%_]/g, (x) => `\\${x}`);
    const [s] = await db.select().from(serviceTypes).where(and(eq(serviceTypes.companyId, companyId), ilike(serviceTypes.name, n)));
    if (!s) throw new ToolError(`No service named "${w.service}". get_lists shows the services.`);
    if (!s.active) throw new ToolError(`${s.name} is retired; pick a current service.`);
    const area = { lawnArea: s.defaultLawnArea };
    const listPrice = priceFor(s as unknown as PricedService, lineSqFt(area, p));
    const cents = w.price != null ? Math.round(w.price * 100) : listPrice;
    if (cents == null) throw new ToolError(`${s.name} is priced by lawn size and ${addr(p)} has no lawn size on file. Give a price, or measure the lawn first.`);
    lines.push({ serviceTypeId: s.id, description: withAreaNote(s.name, area), quantity: w.quantity ?? 1, unitPriceCents: cents, taxRate: lineTaxRate(s.taxable, rate), lawnArea: s.defaultLawnArea, visits: w.visits ?? 1, priceNote: w.price != null ? "price given" : "price list" });
  }
  if (o.tripCharge) {
    const mc = await ctx.get("/map-codes/summary").catch(() => null);
    const trip = mc?.tripCharges ? tripChargeFor(mc.codes, p.mapCode) : 0;
    if (trip) lines.push({ serviceTypeId: null, description: TRIP_CHARGE_LABEL, quantity: 1, unitPriceCents: trip, taxRate: 0, lawnArea: "whole", visits: 1, priceNote: `Map Code ${p.mapCode}` });
  }
  const subtotal = lines.reduce((t, l) => t + Math.round(l.quantity * l.unitPriceCents) * l.visits, 0);
  const tax = lines.reduce((t, l) => t + Math.round(Math.round(l.quantity * l.unitPriceCents) * l.visits * (l.taxRate / 100)), 0);
  return { property: p, lines, subtotal, tax };
}
const lineText = (l: { description: string; quantity: number; unitPriceCents: number; visits: number; priceNote: string }) =>
  `• ${l.description}: ${l.quantity !== 1 ? `${l.quantity} × ` : ""}${money(l.unitPriceCents)}${l.visits > 1 ? ` × ${l.visits} visits` : ""} (${l.priceNote})`;

/** A work order by its id or number ("WO-2210" or 2210). */
async function workOrderOf(ctx: Ctx, ref: string) {
  const n = /^(?:wo-?\s*)?(\d+)$/i.exec(ref.trim());
  if (n) {
    const r = await ctx.get("/visits", { q: n[1], limit: 5 });
    const v = r.items.find((x: any) => x.number === Number(n[1]));
    if (v) return v;
  } else if (id.safeParse(ref).success) {
    try { return await ctx.get(`/visits/${ref}`); } catch { /* not found below */ }
  }
  throw new ToolError(`No work order ${ref}. Give its number (WO-2210) or id.`);
}
const woText = (v: any) => `WO-${v.number} (${v.title}${v.customer?.name ? `, ${v.customer.name}` : ""})`;

/**
 * What a change would do, and how to do it. `stamp`: the state it was previewed against (a document's last change, the
 * address it goes to); the confirmation code covers it, so if that changes before the yes, it has to be shown again.
 */
export type Planned = { preview: string; apply: () => Promise<{ data: unknown; summary: string }>; stamp?: string };
export interface WriteTool<S extends z.AnyZodObject = z.AnyZodObject> extends Omit<Tool<S>, "run"> {
  plan: (ctx: Ctx, args: Omit<z.infer<S>, "confirm">) => Promise<Planned>;
  /** Sends something to a customer: only for people (and connections) allowed to send. */
  sends?: boolean;
}
export const write = <S extends z.AnyZodObject>(t: WriteTool<S>) => t as unknown as WriteTool;
export const manager = { min: "manager" as Role, area: "customers" as const };

/* ───────────── The tools ───────────── */

export const WRITE_TOOLS: WriteTool[] = [
  write({
    name: "add_customer", title: "Add a customer",
    description: "Adds a customer, optionally with their service address (a property) and tags. Needs a name (or company name) and an email, a phone or an address. Previews first; see confirm.",
    input: z.object({
      first_name: z.string().max(80).optional(), last_name: z.string().max(80).optional(), company_name: z.string().max(160).optional(),
      kind: z.enum(CUSTOMER_KINDS).default("residential").describe("commercial and hoa need a company name."),
      email: z.string().max(200).optional(), phone: z.string().max(40).optional(), notes: z.string().max(5000).optional(),
      source: z.string().max(100).optional().describe("How they heard about the company."), status: z.enum(["active", "lead"]).default("active"),
      tags: z.array(z.string().max(100)).max(20).optional().describe("Tag names that already exist."),
      street: z.string().max(200).optional().describe("Their service address (adds a property)."), city: z.string().max(100).optional(), state: z.string().max(2).optional(), zip: z.string().max(10).optional(),
      confirm,
    }),
    ...manager,
    plan: async (ctx, a) => {
      const tagIds = await names(ctx, "tag", a.tags ?? []);
      const prefer = (await billingSettings(ctx.who.employee.companyId)).newCustomerDelivery;
      const delivery = a.phone || a.email || a.street ? defaultDelivery({ phone: a.phone, email: a.email, billingStreet: a.street }, prefer) : null;
      if (!delivery) throw new ToolError("Give an email, a phone or an address, so invoices have somewhere to go.");
      const name = [a.first_name, a.last_name].filter(Boolean).join(" ") || a.company_name;
      if (!name) throw new ToolError("Give a name or a company name.");
      const place = a.street ? addr({ street: a.street, city: a.city, state: a.state, zip: a.zip }) : null;
      return {
        preview: [`Add a new ${a.status === "lead" ? "lead" : "customer"}: ${name}${a.company_name && name !== a.company_name ? ` (${a.company_name})` : ""}, ${a.kind}.`,
          a.email && `Email: ${a.email}`, a.phone && `Phone: ${a.phone}`, place && `Property: ${place}`, a.source && `Source: ${a.source}`, a.tags?.length && `Tags: ${a.tags.join(", ")}`, a.notes && `Notes: ${a.notes}`,
          `Invoices will go by ${delivery[0] === "paper" ? "mail" : delivery[0]}.`].filter(Boolean).join("\n"),
        apply: async () => {
          const made = await ctx.send("POST", "/customers", {
            kind: a.kind, firstName: a.first_name, lastName: a.last_name, companyName: a.company_name, email: a.email, phone: a.phone, notes: a.notes, source: a.source, status: a.status, delivery, tagIds,
            ...(delivery[0] === "paper" ? { billingStreet: a.street, billingCity: a.city, billingState: a.state, billingZip: a.zip } : {}),
            ...(a.street ? { property: { street: a.street, city: a.city, state: a.state, zip: a.zip } } : {}),
          });
          return { data: { customerId: made.id, number: made.number, name: made.name }, summary: `Added ${made.name} (#${made.number})` };
        },
      };
    },
  }),
  write({
    name: "add_property", title: "Add a property",
    description: "Adds a service address to a customer (they're its bill-to). Previews first; see confirm.",
    input: z.object({
      customer_id: id, street: z.string().min(1).max(200), city: z.string().max(100).optional(), state: z.string().max(2).optional(), zip: z.string().max(10).optional(),
      name: z.string().max(120).optional().describe("A label, like \"Rental on Elm\"."), lawn_sq_ft: z.number().int().min(0).max(10_000_000).optional(),
      gate_code: z.string().max(60).optional(), pets: z.string().max(200).optional(), access_notes: z.string().max(2000).optional(), notes: z.string().max(5000).optional(),
      confirm,
    }),
    ...manager,
    plan: async (ctx, a) => {
      const c = await customerOf(ctx, a.customer_id);
      const place = addr({ street: a.street, city: a.city, state: a.state, zip: a.zip });
      return {
        preview: [`Add the property ${place}${a.name ? ` ("${a.name}")` : ""} for ${c.name} (bill-to).`, a.lawn_sq_ft != null && `Lawn: ${a.lawn_sq_ft.toLocaleString("en-US")} sq ft`, a.gate_code && `Gate code: ${a.gate_code}`, a.pets && `Pets: ${a.pets}`, a.access_notes && `Access: ${a.access_notes}`, a.notes && `Notes: ${a.notes}`].filter(Boolean).join("\n"),
        apply: async () => {
          const p = await ctx.send("POST", "/properties", { billToCustomerId: a.customer_id, street: a.street, city: a.city, state: a.state, zip: a.zip, name: a.name, lawnSqFt: a.lawn_sq_ft, gateCode: a.gate_code, pets: a.pets, accessNotes: a.access_notes, notes: a.notes });
          return { data: { propertyId: p.id, address: place }, summary: `Added ${place} for ${c.name}` };
        },
      };
    },
  }),
  write({
    name: "tag_customer", title: "Tag or untag a customer",
    description: "Puts tags on a customer and/or takes them off (tag names that already exist). Previews first; see confirm.",
    input: z.object({ customer_id: id, add: z.array(z.string().max(100)).max(20).optional(), remove: z.array(z.string().max(100)).max(20).optional(), confirm }),
    ...manager,
    plan: async (ctx, a) => {
      if (!a.add?.length && !a.remove?.length) throw new ToolError("Say which tags to add or remove.");
      const c = await customerOf(ctx, a.customer_id);
      const [addIds, removeIds] = await Promise.all([names(ctx, "tag", a.add ?? []), names(ctx, "tag", a.remove ?? [])]);
      return {
        preview: `${c.name}: ${[a.add?.length && `add ${a.add.join(", ")}`, a.remove?.length && `remove ${a.remove.join(", ")}`].filter(Boolean).join("; ")}.`,
        apply: async () => {
          await ctx.send("POST", "/customers/bulk", { ids: [a.customer_id], addTagIds: addIds, removeTagIds: removeIds });
          return { data: { customerId: a.customer_id }, summary: `Tags changed for ${c.name}` };
        },
      };
    },
  }),
  write({
    name: "add_note", title: "Add a note",
    description: "Adds a dated note to a customer's or a property's notes (it says it came from you via Claude). Give customer_id or property_id. Previews first; see confirm.",
    input: z.object({ customer_id: id.optional(), property_id: id.optional(), note: z.string().trim().min(1).max(2000), confirm }),
    ...manager,
    plan: async (ctx, a) => {
      if (!!a.customer_id === !!a.property_id) throw new ToolError("Give a customer_id or a property_id (one of them).");
      const companyId = ctx.who.employee.companyId;
      const today = await companyToday(companyId);
      const line = `${new Date(`${today}T12:00:00Z`).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric", timeZone: "UTC" })} (${who(ctx)} via ${ctx.via ?? "Claude"}): ${a.note}`;
      const label = a.customer_id ? (await customerOf(ctx, a.customer_id)).name : addr(await ctx.get(`/properties/${a.property_id}`).catch(() => { throw new ToolError("No property with that id."); }));
      return {
        preview: `Add to ${label}'s notes:\n"${line}"`,
        apply: async () => {
          const set = { updatedAt: new Date() };
          if (a.customer_id) await db.update(customers).set({ ...set, notes: sql`concat_ws(E'\\n', nullif(${customers.notes}, ''), ${line}::text)` }).where(and(eq(customers.id, a.customer_id), eq(customers.companyId, companyId)));
          else await db.update(properties).set({ ...set, notes: sql`concat_ws(E'\\n', nullif(${properties.notes}, ''), ${line}::text)` }).where(and(eq(properties.id, a.property_id!), eq(properties.companyId, companyId)));
          return { data: { note: line }, summary: `Note added to ${label}` };
        },
      };
    },
  }),
  write({
    name: "create_work_order", title: "Create a work order",
    description: "Creates a work order at a customer's property for services from the price list (priced for that property's lawn, with sales tax and any trip charge, as the work order form does). With a date it's scheduled; without one it goes on the waiting list. Previews first; see confirm.",
    input: z.object({
      customer_id: id, property_id: id.optional().describe("Needed when the customer has more than one property."),
      services: z.array(z.object({ service: z.string().max(200).describe("Service name, from get_lists."), quantity: z.number().positive().max(1000).optional(), price: z.number().min(0).max(1_000_000).optional().describe("Dollars, to use instead of the price list.") })).min(1).max(20),
      title: z.string().max(300).optional().describe("Defaults to the services' names."),
      date: date.optional().describe("YYYY-MM-DD. Leave out to put it on the waiting list."),
      start_time: z.string().regex(/^\d{2}:\d{2}$/).optional().describe("HH:MM, 24-hour."),
      techs: z.array(z.string().max(100)).max(10).optional().describe("Names of the people doing it."),
      notes: z.string().max(5000).optional().describe("For the crew."),
      confirm,
    }),
    ...manager,
    plan: async (ctx, a) => {
      const c = await customerOf(ctx, a.customer_id);
      const p = propertyOf(c, a.property_id);
      const priced = await priceLines(ctx, c, p.id, a.services, { tripCharge: true });
      const techIds = await names(ctx, "tech", a.techs ?? []);
      const title = a.title ?? a.services.map((s) => s.service).join(", ");
      return {
        preview: [`New work order "${title}" for ${c.name} at ${addr(priced.property)}:`, ...priced.lines.map(lineText),
          `Total ${money(priced.subtotal)}${priced.tax ? ` plus ${money(priced.tax)} tax` : ""}.`,
          a.date ? `Scheduled ${longDay(a.date)}${a.start_time ? ` at ${a.start_time}` : ""}${a.techs?.length ? ` for ${a.techs.join(", ")}` : ""}.` : "On the waiting list (no date yet).",
          a.notes && `Crew notes: ${a.notes}`].filter(Boolean).join("\n"),
        apply: async () => {
          const v = await ctx.send("POST", "/visits", {
            title, customerId: a.customer_id, propertyId: p.id, scheduling: a.date ? "single" : "waitlist", date: a.date ?? null, startTime: a.start_time ?? null,
            assigneeIds: techIds, notes: a.notes ?? null,
            lines: priced.lines.map((l) => ({ serviceTypeId: l.serviceTypeId, description: l.description, quantity: l.quantity, unitPriceCents: l.unitPriceCents, taxRate: l.taxRate, lawnArea: l.lawnArea })),
          });
          return { data: { workOrderId: v.id, number: `WO-${v.number}` }, summary: `Created WO-${v.number} for ${c.name}` };
        },
      };
    },
  }),
  write({
    name: "schedule_work_order", title: "Schedule or move a work order",
    description: "Puts a work order on a date (from the waiting list, or moving it), and optionally who does it. Previews first; see confirm.",
    input: z.object({ work_order: z.string().max(60).describe("Its number (WO-2210) or id."), date, techs: z.array(z.string().max(100)).max(10).optional().describe("Who does it (replaces whoever's on it now)."), confirm }),
    ...manager,
    plan: async (ctx, a) => {
      const v = await workOrderOf(ctx, a.work_order);
      if (v.status === "completed" || v.status === "skipped") throw new ToolError(`${woText(v)} is already ${v.status}.`);
      const techIds = a.techs ? await names(ctx, "tech", a.techs) : null;
      return {
        preview: `${woText(v)}: ${v.date ? `move from ${longDay(v.date)} to ${longDay(a.date)}` : `schedule for ${longDay(a.date)} (off the waiting list)`}${a.techs ? `; done by ${a.techs.join(", ") || "nobody yet"}` : ""}.`,
        apply: async () => {
          if (v.date) await ctx.send("POST", "/dispatch/reschedule", { keys: [`v:${v.id}`], date: a.date });
          else await ctx.send("POST", "/waitlist/schedule", { visitIds: [v.id], date: a.date });
          if (techIds) await ctx.send("POST", "/dispatch/assign", { keys: [`v:${v.id}`], employeeIds: techIds });
          return { data: { workOrderId: v.id, date: a.date }, summary: `WO-${v.number} on ${a.date}` };
        },
      };
    },
  }),
  write({
    name: "add_tech_note", title: "Leave a note for the tech",
    description: "A note the tech sees when they arrive at a work order (optionally only between two dates). Previews first; see confirm.",
    input: z.object({ work_order: z.string().max(60).describe("Its number (WO-2210) or id."), note: z.string().trim().min(1).max(2000), start_date: date.optional(), end_date: date.optional(), confirm }),
    ...manager,
    plan: async (ctx, a) => {
      const v = await workOrderOf(ctx, a.work_order);
      return {
        preview: `Note for the tech on ${woText(v)}: "${a.note}"${a.start_date || a.end_date ? ` (${a.start_date ?? "now"} to ${a.end_date ?? "no end"})` : ""}.`,
        apply: async () => {
          await ctx.send("POST", `/visits/${v.id}/tech-notes`, { body: a.note, scope: "visit", startDate: a.start_date ?? null, endDate: a.end_date ?? null });
          return { data: { workOrderId: v.id }, summary: `Tech note on WO-${v.number}` };
        },
      };
    },
  }),
  write({
    name: "draft_estimate", title: "Draft an estimate",
    description: "Makes a draft estimate for a customer's property from price-list services (priced for that lawn, with tax). It isn't sent: someone reviews and sends it in Crewdesk. Previews first; see confirm.",
    input: z.object({
      customer_id: id, property_id: id.optional(),
      services: z.array(z.object({ service: z.string().max(200), quantity: z.number().positive().max(1000).optional(), price: z.number().min(0).max(1_000_000).optional().describe("Dollars, instead of the price list."), visits: z.number().int().min(1).max(52).optional().describe("How many visits (e.g. 6 rounds).") })).min(1).max(30),
      title: z.string().max(300).optional(), valid_until: date.optional(), customer_notes: z.string().max(5000).optional().describe("Shown to the customer."),
      confirm,
    }),
    ...manager,
    plan: async (ctx, a) => {
      const c = await customerOf(ctx, a.customer_id);
      const p = propertyOf(c, a.property_id);
      const priced = await priceLines(ctx, c, p.id, a.services, { tripCharge: false });
      return {
        preview: [`Draft estimate${a.title ? ` "${a.title}"` : ""} for ${c.name} at ${addr(priced.property)} (not sent):`, ...priced.lines.map(lineText),
          `Total ${money(priced.subtotal)}${priced.tax ? ` plus ${money(priced.tax)} tax` : ""}.`, a.valid_until && `Good until ${longDay(a.valid_until)}.`, a.customer_notes && `For the customer: ${a.customer_notes}`].filter(Boolean).join("\n"),
        apply: async () => {
          const e = await ctx.send("POST", "/estimates", {
            customerId: a.customer_id, propertyId: p.id, title: a.title, validUntil: a.valid_until ?? null, customerNotes: a.customer_notes,
            lines: priced.lines.map((l) => ({ serviceTypeId: l.serviceTypeId, description: l.description, quantity: l.quantity, unitPriceCents: l.unitPriceCents, lawnArea: l.lawnArea, visits: l.visits })),
          });
          return { data: { estimateId: e.id, number: e.number }, summary: `Drafted estimate #${e.number} for ${c.name}` };
        },
      };
    },
  }),
  write({
    name: "draft_invoices", title: "Draft invoices for finished work",
    description: "Makes draft invoices for completed work orders (one per customer and property). They aren't sent: someone reviews and sends them in Crewdesk. Previews first; see confirm.",
    input: z.object({ work_orders: z.array(z.string().max(60)).min(1).max(50).describe("Numbers (WO-2210) or ids."), confirm }),
    ...manager,
    plan: async (ctx, a) => {
      const vs = await Promise.all(a.work_orders.map((w) => workOrderOf(ctx, w)));
      const notDone = vs.filter((v) => v.status !== "completed");
      if (notDone.length) throw new ToolError(`Only completed work can be invoiced: ${notDone.map(woText).join(", ")} ${notDone.length === 1 ? "isn't" : "aren't"} completed.`);
      const already = vs.filter((v) => v.invoiceId && v.invoice?.status !== "void");
      if (already.length) throw new ToolError(`Already invoiced: ${already.map(woText).join(", ")}.`);
      const total = vs.reduce((t, v) => t + (v.billableCents ?? v.totalCents ?? 0), 0);
      return {
        preview: [`Draft invoices (not sent) for:`, ...vs.map((v) => `• ${woText(v)}, ${v.date ?? ""}: ${money(v.billableCents ?? v.totalCents ?? 0)}`), `About ${money(total)} before tax.`].join("\n"),
        apply: async () => {
          const r = await ctx.send("POST", "/visits/invoice", { ids: vs.map((v) => v.id) });
          return { data: { invoices: r.invoices, totalCents: r.totalCents }, summary: r.summary ?? `${r.invoices.length} draft invoices` };
        },
      };
    },
  }),
];
