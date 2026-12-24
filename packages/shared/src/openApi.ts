import { z } from "./zodCompat";

/**
 * Crewdesk's open API: what an API key can be allowed to do (its scopes) and the events webhooks
 * send. A key acts as the admin who made it, narrowed to its scopes.
 */

export const API_SCOPES = [
  { key: "customers:read", label: "Read customers, properties, services and tags" },
  { key: "customers:write", label: "Add customers and properties, tag or untag customers, and add notes" },
  { key: "work_orders:read", label: "Read work orders" },
  { key: "work_orders:write", label: "Add work orders (priced from the price list), schedule them, and leave notes for the tech" },
  { key: "billing:read", label: "Read invoices, payments and estimates" },
  { key: "billing:write", label: "Make draft invoices (from finished work orders, or with your own lines)" },
  { key: "billing:send", label: "Send invoices to customers (by email or the print queue; autopay then charges cards on file)" },
  { key: "reports:read", label: "Read the KPI Cockpit" },
  { key: "webhooks:manage", label: "Add and remove webhooks (Zapier and the like do this for you)" },
] as const;
export type ApiScope = (typeof API_SCOPES)[number]["key"];
export const API_SCOPE_KEYS = API_SCOPES.map((s) => s.key) as [ApiScope, ...ApiScope[]];

export const WEBHOOK_EVENTS = [
  { key: "customer.created", label: "A customer was added" },
  { key: "property.created", label: "A property was added" },
  { key: "tag.added", label: "A tag was put on a customer or property" },
  { key: "tag.removed", label: "A tag was taken off a customer or property" },
  { key: "work_order.created", label: "A work order was added" },
  { key: "work_order.completed", label: "A work order was completed" },
  { key: "work_order.skipped", label: "A work order was skipped" },
  { key: "estimate.sent", label: "An estimate was sent" },
  { key: "estimate.accepted", label: "A customer accepted an estimate" },
  { key: "estimate.declined", label: "A customer declined an estimate" },
  { key: "invoice.paid", label: "An invoice was paid in full" },
  { key: "payment.received", label: "A payment or prepayment came in" },
  { key: "payment.failed", label: "A card or bank payment was declined" },
  { key: "text.received", label: "A customer sent a text" },
] as const;
export type WebhookEvent = (typeof WEBHOOK_EVENTS)[number]["key"];
export const WEBHOOK_EVENT_KEYS = WEBHOOK_EVENTS.map((e) => e.key) as [WebhookEvent, ...WebhookEvent[]];

/** A new API key: a name to tell it apart, what it may do, and when it stops (never, or in so many days). */
export const apiKeyCreateSchema = z.object({
  name: z.string().trim().min(1, "Give the key a name").max(80),
  scopes: z.array(z.enum(API_SCOPE_KEYS)).min(1, "Pick at least one thing it may do"),
  expiresInDays: z.union([z.literal(30), z.literal(90), z.literal(365), z.null()]).default(null),
});

const webhookUrl = z.string().trim().url("Enter the full address, starting https://").max(500)
  .refine((u) => /^https:\/\//i.test(u) || process.env.WEBHOOK_ALLOW_HTTP === "true", "The address must start with https://");
/** A webhook: where to send events, which events, and a note to say what it's for. */
export const webhookCreateSchema = z.object({
  url: webhookUrl,
  events: z.array(z.enum(WEBHOOK_EVENT_KEYS)).min(1, "Pick at least one event").max(WEBHOOK_EVENT_KEYS.length),
  description: z.string().trim().max(200).optional(),
});
export const webhookUpdateSchema = z.object({
  url: webhookUrl.optional(),
  events: z.array(z.enum(WEBHOOK_EVENT_KEYS)).min(1).max(WEBHOOK_EVENT_KEYS.length).optional(),
  description: z.string().trim().max(200).nullable().optional(),
  active: z.boolean().optional(),
});
