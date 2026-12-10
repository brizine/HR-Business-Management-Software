import { createHmac, randomBytes } from "node:crypto";
import { lookup } from "node:dns/promises";
import { isIP } from "node:net";
import { and, asc, desc, eq, inArray, lte, sql } from "drizzle-orm";
import { customerName, type WebhookEvent } from "@crewdesk/shared";
import { db } from "../db";
import { companies, webhookDeliveries, webhookScans, webhookSubscriptions } from "../db/schema";
import { decrypt, encrypt } from "./crypto";

/**
 * Webhooks out: events sent to the addresses a company subscribes, signed so they can be checked.
 *
 * Events are found the way automations find theirs: every minute Crewdesk looks for what's new since
 * the last look (a customer added, a work order completed, an estimate answered, a payment in…), with a
 * little overlap so nothing slips between looks. Each event is queued once per subscription (its key is
 * unique), only for subscriptions made before it happened, then posted:
 *
 *   POST <url>   Crewdesk-Event: customer.created   Crewdesk-Delivery: <id>
 *   Crewdesk-Signature: t=<unix seconds>,v1=<hex HMAC-SHA256 of "<t>.<body>" with the signing secret>
 *
 * Anything but a 2xx is tried again after 1 minute, 5, 30, then 2, 6, 12 and 24 hours (8 tries), then
 * given up. A subscription failing for 3 days is turned off. Addresses on private networks are refused.
 */

const OVERLAP_MS = 2 * 60_000;
const BACKOFF_MS = [60_000, 5 * 60_000, 30 * 60_000, 2 * 3600_000, 6 * 3600_000, 12 * 3600_000, 24 * 3600_000];
const MAX_ATTEMPTS = BACKOFF_MS.length + 1;
const TURN_OFF_AFTER_MS = 3 * 86_400_000;

export const newSigningSecret = () => `whsec_${randomBytes(32).toString("base64url")}`;
export const sealSecret = (s: string) => encrypt(s, "webhook-secret");
const openSecret = (s: string) => decrypt(s, "webhook-secret");

/** The signature header for a body, as receivers check it. */
export function signature(secret: string, body: string, at = Math.floor(Date.now() / 1000)) {
  return `t=${at},v1=${createHmac("sha256", secret).update(`${at}.${body}`).digest("hex")}`;
}

/* ───────────── Finding events ───────────── */

type Found = { type: WebhookEvent; key: string; at: Date; data: Record<string, unknown> };
const rows = async <T>(q: ReturnType<typeof sql>) => (await db.execute<T & Record<string, unknown>>(q)).rows as T[];
const name = (r: { first_name?: string | null; last_name?: string | null; company_name?: string | null; kind?: string | null }) =>
  customerName({ firstName: r.first_name ?? "", lastName: r.last_name ?? "", companyName: r.company_name ?? null, kind: r.kind ?? "residential" } as never);
const address = (r: { street?: string | null; city?: string | null; state?: string | null; zip?: string | null }) =>
  r.street ? [r.street, r.city, [r.state, r.zip].filter(Boolean).join(" ")].filter(Boolean).join(", ") : null;
const iso = (d: unknown) => (d ? new Date(d as string).toISOString() : null);
const real = (alias: string) => sql.raw(`not coalesce((select sample from customers sc where sc.id = ${alias}.customer_id), false)`);

/** What happened for a company between two moments, for the event types wanted. */
export async function findEvents(companyId: string, from: Date, to: Date, want: Set<string>): Promise<Found[]> {
  const out: Found[] = [];
  const between = (col: string) => sql.raw(`${col} > '${from.toISOString()}' and ${col} <= '${to.toISOString()}'`);
  const visitData = (r: any) => ({
    id: r.id, number: r.number, title: r.title, status: r.status, date: r.date, customerId: r.customer_id, customerName: name(r),
    propertyId: r.property_id, address: address(r), totalCents: Number(r.total_cents), completedAt: iso(r.completed_at), skipReason: r.skip_reason ?? undefined,
  });
  const visitQuery = (col: string) => rows<any>(sql`
    select v.*, c.first_name, c.last_name, c.company_name, c.kind, p.street, p.city, p.state, p.zip from visits v
    join customers c on c.id = v.customer_id left join properties p on p.id = v.property_id
    where v.company_id = ${companyId} and not c.sample and ${between(`v.${col}`)}`);
  if (want.has("customer.created")) {
    for (const r of await rows<any>(sql`select * from customers c where c.company_id = ${companyId} and not c.sample and ${between("c.created_at")}`)) {
      out.push({ type: "customer.created", key: `customer:${r.id}:created`, at: new Date(r.created_at), data: { id: r.id, number: r.number, name: name(r), kind: r.kind, email: r.email, phone: r.phone, status: r.status, source: r.source, createdAt: iso(r.created_at) } });
    }
  }
  if (want.has("property.created")) {
    for (const r of await rows<any>(sql`select * from properties p where p.company_id = ${companyId} and not p.sample and ${between("p.created_at")}`)) {
      out.push({ type: "property.created", key: `property:${r.id}:created`, at: new Date(r.created_at), data: { id: r.id, name: r.name, address: address(r), mapCode: r.map_code, lawnSqFt: r.lawn_sq_ft, createdAt: iso(r.created_at) } });
    }
  }
  if (want.has("tag.added") || want.has("tag.removed")) {
    for (const r of await rows<any>(sql`
      select e.*, t.name as tag_name, c.first_name, c.last_name, c.company_name, c.kind, p.street, p.city, p.state, p.zip from tag_events e join crm_tags t on t.id = e.tag_id
      left join customers c on c.id = e.customer_id left join properties p on p.id = e.property_id
      where e.company_id = ${companyId} and ${between("e.created_at")} and not coalesce(c.sample, false)`)) {
      const type = r.action === "add" ? "tag.added" : "tag.removed";
      if (!want.has(type)) continue;
      out.push({ type, key: `tag-event:${r.id}`, at: new Date(r.created_at), data: { tag: r.tag_name, tagId: r.tag_id, customerId: r.customer_id, customerName: r.customer_id ? name(r) : null, propertyId: r.property_id, address: r.property_id ? address(r) : null, at: iso(r.created_at) } });
    }
  }
  for (const [type, col] of [["work_order.created", "created_at"], ["work_order.completed", "completed_at"], ["work_order.skipped", "skipped_at"]] as const) {
    if (!want.has(type)) continue;
    for (const r of await visitQuery(col)) out.push({ type, key: `work-order:${r.id}:${type.split(".")[1]}`, at: new Date(r[col]), data: visitData(r) });
  }
  if (want.has("estimate.sent") || want.has("estimate.accepted") || want.has("estimate.declined")) {
    const est = (r: any) => ({ id: r.id, number: r.number, title: r.title, status: r.status, customerId: r.customer_id, customerName: name(r), totalCents: Number(r.total_cents), sentAt: iso(r.sent_at), respondedAt: iso(r.responded_at) });
    if (want.has("estimate.sent")) {
      for (const r of await rows<any>(sql`select e.*, c.first_name, c.last_name, c.company_name, c.kind from estimates e join customers c on c.id = e.customer_id where e.company_id = ${companyId} and not c.sample and ${between("e.sent_at")}`)) {
        out.push({ type: "estimate.sent", key: `estimate:${r.id}:sent`, at: new Date(r.sent_at), data: est(r) });
      }
    }
    for (const r of await rows<any>(sql`select e.*, c.first_name, c.last_name, c.company_name, c.kind from estimates e join customers c on c.id = e.customer_id where e.company_id = ${companyId} and not c.sample and e.status in ('accepted', 'declined') and ${between("e.responded_at")}`)) {
      const type = r.status === "accepted" ? "estimate.accepted" : "estimate.declined";
      if (want.has(type)) out.push({ type, key: `estimate:${r.id}:${r.status}`, at: new Date(r.responded_at), data: est(r) });
    }
  }
  if (want.has("invoice.paid")) {
    for (const r of await rows<any>(sql`
      select i.*, c.first_name, c.last_name, c.company_name, c.kind, max(p.created_at) as paid_at from invoices i join customers c on c.id = i.customer_id
      join invoice_payments p on p.invoice_id = i.id
      where i.company_id = ${companyId} and i.status = 'paid' and not c.sample group by i.id, c.id having ${between("max(p.created_at)")}`)) {
      out.push({ type: "invoice.paid", key: `invoice:${r.id}:paid`, at: new Date(r.paid_at), data: { id: r.id, number: r.number, customerId: r.customer_id, customerName: name(r), totalCents: Number(r.total_cents), paidCents: Number(r.paid_cents), paidAt: iso(r.paid_at) } });
    }
  }
  if (want.has("payment.received")) {
    for (const r of await rows<any>(sql`
      select p.id, p.invoice_id, i.number as invoice_number, p.customer_id, p.amount_cents, p.method, p.received_on, p.created_at, c.first_name, c.last_name, c.company_name, c.kind, 'payment' as kind_of
      from invoice_payments p join invoices i on i.id = p.invoice_id join customers c on c.id = p.customer_id
      where p.company_id = ${companyId} and p.method <> 'prepaid' and p.status = 'completed' and not c.sample and ${between("p.created_at")}
      union all
      select pp.id, null, null, pp.customer_id, pp.amount_cents, coalesce(pp.method, 'other'), pp.received_on, pp.created_at, c.first_name, c.last_name, c.company_name, c.kind, 'prepayment'
      from prepayments pp join customers c on c.id = pp.customer_id
      where pp.company_id = ${companyId} and pp.received_on is not null and pp.status in ('open', 'closed') and not c.sample and ${between("pp.created_at")}`)) {
      out.push({ type: "payment.received", key: `${r.kind_of}:${r.id}:received`, at: new Date(r.created_at), data: { id: r.id, kind: r.kind_of, invoiceId: r.invoice_id, invoiceNumber: r.invoice_number, customerId: r.customer_id, customerName: name(r), amountCents: Number(r.amount_cents), method: r.method, receivedOn: r.received_on ? String(r.received_on).slice(0, 10) : null } });
    }
  }
  if (want.has("payment.failed")) {
    for (const r of await rows<any>(sql`
      select e.*, c.first_name, c.last_name, c.company_name, c.kind from automation_events e left join customers c on c.id = e.customer_id
      where e.company_id = ${companyId} and e.kind in ('payment_declined', 'payment_retry_declined') and not coalesce(c.sample, false) and ${between("e.created_at")}`)) {
      out.push({ type: "payment.failed", key: `automation-event:${r.id}`, at: new Date(r.created_at), data: { customerId: r.customer_id, customerName: r.customer_id ? name(r) : null, invoiceId: r.subject_type === "invoice" ? r.subject_id : null, at: iso(r.created_at) } });
    }
  }
  if (want.has("text.received")) {
    for (const r of await rows<any>(sql`
      select t.*, c.first_name, c.last_name, c.company_name, c.kind from customer_texts t left join customers c on c.id = t.customer_id
      where t.company_id = ${companyId} and t.direction = 'in' and not coalesce(c.sample, false) and ${between("t.created_at")}`)) {
      out.push({ type: "text.received", key: `text:${r.id}:received`, at: new Date(r.created_at), data: { id: r.id, customerId: r.customer_id, customerName: r.customer_id ? name(r) : null, from: r.phone, body: r.body, receivedAt: iso(r.created_at) } });
    }
  }
  return out;
}

/** The event as delivered: what it is, when, which company, and what it's about. */
const envelope = (company: { id: string; name: string }, e: { type: string; at: Date; data: Record<string, unknown> }) =>
  ({ type: e.type, createdAt: e.at.toISOString(), company: { id: company.id, name: company.name }, data: e.data });

/** Looks for new events in each company with a live subscription and queues them. */
export async function scanEvents(now = new Date()) {
  const subs = await db.select().from(webhookSubscriptions).where(eq(webhookSubscriptions.active, true));
  const byCompany = new Map<string, (typeof subs)[number][]>();
  for (const s of subs) byCompany.set(s.companyId, [...(byCompany.get(s.companyId) ?? []), s]);
  let queued = 0;
  for (const [companyId, list] of byCompany) {
    const [scan] = await db.select().from(webhookScans).where(eq(webhookScans.companyId, companyId));
    const earliest = list.reduce((a, s) => (s.createdAt < a ? s.createdAt : a), list[0].createdAt);
    const from = new Date((scan?.scannedThrough ?? earliest).getTime() - OVERLAP_MS);
    const [company] = await db.select({ id: companies.id, name: companies.name }).from(companies).where(eq(companies.id, companyId));
    const events = await findEvents(companyId, from, now, new Set(list.flatMap((s) => s.events)));
    for (const e of events) {
      for (const s of list) {
        if (!s.events.includes(e.type) || e.at < s.createdAt) continue;
        const [row] = await db.insert(webhookDeliveries).values({ companyId, subscriptionId: s.id, eventType: e.type, eventKey: e.key, payload: envelope(company, e) })
          .onConflictDoNothing().returning({ id: webhookDeliveries.id });
        if (row) queued++;
      }
    }
    await db.insert(webhookScans).values({ companyId, scannedThrough: now }).onConflictDoUpdate({ target: webhookScans.companyId, set: { scannedThrough: now } });
  }
  return queued;
}

/* ───────────── Sending ───────────── */

/** Private, loopback and link-local addresses (so a webhook can't reach inside the server's network). */
export function isPrivateAddress(ip: string) {
  if (isIP(ip) === 4) {
    const [a, b] = ip.split(".").map(Number);
    return a === 10 || a === 127 || a === 0 || (a === 169 && b === 254) || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || (a === 100 && b >= 64 && b <= 127) || a >= 224;
  }
  const v = ip.toLowerCase();
  if (v.startsWith("::ffff:")) return isPrivateAddress(v.slice(7));
  return v === "::1" || v === "::" || v.startsWith("fc") || v.startsWith("fd") || v.startsWith("fe8") || v.startsWith("fe9") || v.startsWith("fea") || v.startsWith("feb");
}
async function checkAddress(url: string) {
  const u = new URL(url);
  if (u.protocol !== "https:" && !(u.protocol === "http:" && process.env.WEBHOOK_ALLOW_HTTP === "true")) throw new Error("The address must start with https://");
  if (process.env.WEBHOOK_ALLOW_PRIVATE === "true") return;
  const host = u.hostname.replace(/^\[|\]$/g, "");
  const ips = isIP(host) ? [host] : (await lookup(host, { all: true })).map((a) => a.address);
  if (!ips.length || ips.some(isPrivateAddress)) throw new Error("That address is on a private network");
}

/** Why a delivery couldn't be made, in words. */
function plainError(e: Error & { cause?: { code?: string } }) {
  const code = e.cause?.code ?? (e as { code?: string }).code;
  if (e.name === "TimeoutError") return "No answer within 10 seconds";
  if (code === "ENOTFOUND" || code === "EAI_AGAIN") return "That address couldn't be found (check the spelling)";
  if (code === "ECONNREFUSED") return "Nothing answered at that address";
  if (code === "ECONNRESET") return "The connection was dropped";
  if (code && /CERT|SSL|TLS/i.test(code)) return "Its security certificate isn't valid";
  return e.message.slice(0, 300);
}

/** Posts one delivery; returns how it went (and records it). */
export async function deliver(id: string, now = new Date()) {
  const [d] = await db.select().from(webhookDeliveries).where(eq(webhookDeliveries.id, id));
  if (!d) return null;
  const [s] = await db.select().from(webhookSubscriptions).where(eq(webhookSubscriptions.id, d.subscriptionId));
  if (!s) return null;
  const body = JSON.stringify({ id: d.id, ...d.payload });
  let status: number | null = null, error: string | null = null;
  try {
    await checkAddress(s.url);
    const res = await fetch(s.url, {
      method: "POST", redirect: "manual", signal: AbortSignal.timeout(10_000), body,
      headers: { "content-type": "application/json", "user-agent": "Crewdesk-Webhooks/1.0", "crewdesk-event": d.eventType, "crewdesk-delivery": d.id, "crewdesk-signature": signature(openSecret(s.secret), body) },
    });
    status = res.status;
    await res.arrayBuffer().catch(() => null);
    if (status < 200 || status >= 300) error = `Answered ${status}`;
  } catch (e) {
    error = plainError(e as Error & { cause?: { code?: string } });
  }
  const attempts = d.attempts + 1;
  // A test ping says how it went but doesn't count toward the webhook's failing streak.
  if (d.eventType === "ping") {
    await db.update(webhookDeliveries).set({ status: error ? "failed" : "delivered", attempts, lastStatus: status, lastError: error, deliveredAt: error ? null : now }).where(eq(webhookDeliveries.id, d.id));
    await db.update(webhookSubscriptions).set({ lastDeliveryAt: now, lastStatus: status, ...(error ? {} : { failingSince: null }) }).where(eq(webhookSubscriptions.id, s.id));
    return { ok: !error, status, error, attempts };
  }
  if (!error) {
    await db.update(webhookDeliveries).set({ status: "delivered", attempts, lastStatus: status, lastError: null, deliveredAt: now }).where(eq(webhookDeliveries.id, d.id));
    await db.update(webhookSubscriptions).set({ lastDeliveryAt: now, lastStatus: status, failingSince: null }).where(eq(webhookSubscriptions.id, s.id));
  } else {
    const gaveUp = attempts >= MAX_ATTEMPTS;
    await db.update(webhookDeliveries).set({ status: gaveUp ? "failed" : "pending", attempts, lastStatus: status, lastError: error, nextAttemptAt: new Date(now.getTime() + BACKOFF_MS[Math.min(attempts - 1, BACKOFF_MS.length - 1)]) }).where(eq(webhookDeliveries.id, d.id));
    const failingSince = s.failingSince ?? now;
    await db.update(webhookSubscriptions).set({ lastDeliveryAt: now, lastStatus: status, failingSince, ...(now.getTime() - failingSince.getTime() > TURN_OFF_AFTER_MS ? { active: false } : {}) }).where(eq(webhookSubscriptions.id, s.id));
  }
  return { ok: !error, status, error, attempts };
}

/** Sends what's due (a batch at a time). */
export async function deliverDue(now = new Date(), limit = 50) {
  const due = await db.select({ id: webhookDeliveries.id }).from(webhookDeliveries).innerJoin(webhookSubscriptions, eq(webhookSubscriptions.id, webhookDeliveries.subscriptionId))
    .where(and(eq(webhookDeliveries.status, "pending"), lte(webhookDeliveries.nextAttemptAt, now), eq(webhookSubscriptions.active, true))).orderBy(asc(webhookDeliveries.nextAttemptAt)).limit(limit);
  for (const d of due) await deliver(d.id, now);
  return due.length;
}

/** Every minute: find new events, then send what's due. */
let running = false;
export async function runWebhooks(now = new Date()) {
  if (running) return;
  running = true;
  try { await scanEvents(now); await deliverDue(now); } finally { running = false; }
}

/** A "ping" to check an address works, sent right away. */
export async function sendTest(companyId: string, subscriptionId: string) {
  const [company] = await db.select({ id: companies.id, name: companies.name }).from(companies).where(eq(companies.id, companyId));
  const [row] = await db.insert(webhookDeliveries).values({
    companyId, subscriptionId, eventType: "ping", eventKey: `ping:${randomBytes(8).toString("hex")}`,
    payload: envelope(company, { type: "ping", at: new Date(), data: { message: "A test from Crewdesk. Your webhook works." } }),
  }).returning();
  return deliver(row.id);
}

/** The latest deliveries for a subscription (Settings → Integrations → API). */
export async function recentDeliveries(companyId: string, subscriptionId: string, limit = 25) {
  return db.select({ id: webhookDeliveries.id, eventType: webhookDeliveries.eventType, status: webhookDeliveries.status, attempts: webhookDeliveries.attempts, lastStatus: webhookDeliveries.lastStatus, lastError: webhookDeliveries.lastError, createdAt: webhookDeliveries.createdAt, deliveredAt: webhookDeliveries.deliveredAt, nextAttemptAt: webhookDeliveries.nextAttemptAt })
    .from(webhookDeliveries).where(and(eq(webhookDeliveries.companyId, companyId), eq(webhookDeliveries.subscriptionId, subscriptionId))).orderBy(desc(webhookDeliveries.createdAt)).limit(limit);
}

/** Try a delivery again now (from the delivery log). */
export async function retryDelivery(companyId: string, id: string) {
  const [d] = await db.update(webhookDeliveries).set({ status: "pending", nextAttemptAt: new Date() }).where(and(eq(webhookDeliveries.id, id), eq(webhookDeliveries.companyId, companyId), inArray(webhookDeliveries.status, ["pending", "failed"]))).returning();
  return d ? deliver(d.id) : null;
}


