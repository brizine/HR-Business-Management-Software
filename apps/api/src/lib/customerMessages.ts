import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import { aliasedTable, and, asc, eq, inArray, isNull, lte, sql } from "drizzle-orm";
import { customerName, fillMessage, formatCompanyAddress, formatMoney, type MessageResults, type MessageSendTo, type MessageSkipReason, type MessageVars } from "@crewdesk/shared";
import { db } from "../db";
import { companies, customerMessageRecipients, customerMessages, customers, emailBounces, properties, propertyAssignments } from "../db/schema";
import { CAMPAIGN_METADATA, PUBLIC_API_URL, WEB_URL, emailTransport, isUndeliverable } from "./channels";
import { listColumns } from "./customerList";
import { companyToday } from "./payRates";

/**
 * Emails to many customers at once. Creating one works out who gets it (and who's skipped, and why)
 * right away; the emails then go out one at a time in the background, so a slow mail server or a
 * restart doesn't lose any. Customers can unsubscribe with the link at the bottom.
 */

// ---------- Unsubscribe links ----------

const secret = () => process.env.JWT_SECRET ?? "dev-only-secret";
const sign = (id: string) => createHmac("sha256", secret()).update(`customer-unsubscribe:${id}`).digest("base64url");

/** A link token that unsubscribes one customer from emails sent to many customers. It doesn't expire. */
export const customerUnsubscribeToken = (customerId: string) => `${Buffer.from(customerId).toString("base64url")}.${sign(customerId)}`;

export function readCustomerUnsubscribeToken(token: string): string | null {
  const [payload, sig] = token.split(".");
  if (!payload || !sig) return null;
  let id: string;
  try { id = Buffer.from(payload, "base64url").toString(); } catch { return null; }
  if (!/^[0-9a-f-]{36}$/i.test(id)) return null;
  const expected = Buffer.from(sign(id));
  const given = Buffer.from(sig);
  return expected.length === given.length && timingSafeEqual(expected, given) ? id : null;
}

// ---------- Fill-in values ----------

const longDate = (ymd: string | null) => (ymd ? new Date(`${ymd}T12:00:00Z`).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric", timeZone: "UTC" }) : null);

type CompanyInfo = { name: string; phone: string | null; email: string | null; address: string };
export async function companyInfo(companyId: string): Promise<CompanyInfo> {
  const [c] = await db.select().from(companies).where(eq(companies.id, companyId));
  return { name: c.name, phone: c.phone, email: c.email, address: formatCompanyAddress(c) };
}

/** Each customer's fill-in values (name, balance, next and last service), by customer id. */
export async function messageVars(companyId: string, customerIds: string[], company: CompanyInfo): Promise<Map<string, MessageVars>> {
  const out = new Map<string, MessageVars>();
  if (!customerIds.length) return out;
  const today = await companyToday(companyId);
  const cols = listColumns(today, `${today.slice(0, 4)}-01-01`);
  for (let i = 0; i < customerIds.length; i += 1000) {
    const rows = await db
      .select({ id: customers.id, number: customers.number, firstName: customers.firstName, lastName: customers.lastName, companyName: customers.companyName,
        balance: cols.balance, next: cols.nextService, last: cols.lastService })
      .from(customers)
      .where(and(eq(customers.companyId, companyId), inArray(customers.id, customerIds.slice(i, i + 1000))));
    for (const r of rows) {
      const name = customerName(r);
      out.set(r.id, {
        first_name: r.firstName?.trim() || name, last_name: r.lastName ?? "", name, customer_number: String(r.number),
        balance: formatMoney(r.balance), next_service: longDate(r.next) ?? "not scheduled yet", last_service: longDate(r.last) ?? "none yet",
        company: company.name, company_phone: company.phone ?? "",
      });
    }
  }
  return out;
}

// ---------- The email ----------

const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
/** Plain text to simple HTML: paragraphs, line breaks and clickable links. */
function textToHtml(text: string) {
  return text.split(/\n{2,}/).map((para) => `<p>${esc(para).replace(/(https?:\/\/[^\s<]+[^\s<.,;:!?)])/g, '<a href="$1">$1</a>').replace(/\n/g, "<br>")}</p>`).join("\n");
}

/** The email one customer gets: the message filled in, with the company's details and an unsubscribe link at the bottom. */
export function renderCustomerEmail(o: { company: CompanyInfo; subject: string; body: string; vars: MessageVars; customerId?: string }) {
  const subject = fillMessage(o.subject, o.vars).replace(/\s+/g, " ").trim();
  const body = fillMessage(o.body, o.vars).trim();
  const token = o.customerId ? customerUnsubscribeToken(o.customerId) : null;
  const unsubscribe = token ? `${WEB_URL}/unsubscribe?customer=${encodeURIComponent(token)}` : null;
  const footer = [o.company.name, o.company.address, o.company.phone].filter(Boolean).join(" · ");
  const text = `${body}\n\n--\n${footer}${unsubscribe ? `\nDon't want these emails? Unsubscribe: ${unsubscribe}` : ""}\n`;
  const html = `<div style="font-family:system-ui,-apple-system,Segoe UI,Roboto,sans-serif;font-size:15px;line-height:1.5;color:#1d2939">
${textToHtml(body)}
<hr style="border:0;border-top:1px solid #eaecf0;margin:24px 0 12px">
<p style="color:#667085;font-size:12px">${esc(footer)}${unsubscribe ? `<br>Don't want these emails? <a href="${esc(unsubscribe)}" style="color:#667085">Unsubscribe</a>. You'll still get your invoices and receipts.` : ""}</p>
</div>`;
  const headers: Record<string, string> = token
    ? { "List-Unsubscribe": `<${PUBLIC_API_URL}/public/unsubscribe/customer?token=${encodeURIComponent(token)}>`, "List-Unsubscribe-Post": "List-Unsubscribe=One-Click" }
    : {};
  return { subject, text, html, headers };
}

// ---------- Creating a message ----------

/** Works out who gets it (in list order) and who's skipped, and saves the message; sending starts in the background. */
export async function createCustomerMessage(o: {
  companyId: string; byId: string; subject: string; body: string; audience: string | null;
  /** Who it's for: the customers, or the list already worked out with `recipientsFor`. */
  customerIds?: string[]; rows?: Recipient[];
  /** With `customerIds`: them, the residents at the properties they pay for, or both. */
  sendTo?: MessageSendTo;
  /** Written to go later: it waits as "scheduled" until then. */
  sendAt?: Date | null;
  /**
   * Formatted, with {{TAGS}}: an email template (Resources → Templates), or a Resources → Documents
   * document (as the email itself or attached as a PDF).
   */
  doc?: { emailTemplateId: string | null; docId?: string | null; docName?: string | null; docContent?: string | null; attachPdf?: boolean };
}) {
  const rows = o.rows ?? await recipientsFor(o.companyId, o.customerIds ?? [], o.sendTo ?? "customers");
  const going = rows.filter((r) => r.status === "queued").length;
  const later = going > 0 && o.sendAt && +o.sendAt > Date.now() ? o.sendAt : null;
  const message = await db.transaction(async (tx) => {
    const [m] = await tx.insert(customerMessages).values({ companyId: o.companyId, subject: o.subject, body: o.body, audience: o.audience, byId: o.byId,
      ...(o.doc ? { format: "template", ...o.doc } : {}),
      sendTo: o.sendTo ?? "customers", sendAt: later,
      // More than one person on it: it goes by the bulk email service. One person's email is theirs alone.
      bulk: going > 1,
      status: later ? "scheduled" : going ? "sending" : "sent", finishedAt: going ? null : new Date() }).returning();
    for (let i = 0; i < rows.length; i += 500) {
      await tx.insert(customerMessageRecipients).values(rows.slice(i, i + 500).map((r) => ({ ...r, companyId: o.companyId, messageId: m.id })));
    }
    return m;
  });
  return message;
}

export type Recipient = { customerId: string; name: string; email: string | null; status: "queued" | "skipped"; skipReason: MessageSkipReason | null };

/** The addresses (lower case) the mail service said don't work, or whose owner marked an email as spam. */
export async function bouncedAddresses(companyId: string, emails: string[]): Promise<Set<string>> {
  const out = new Set<string>();
  const list = [...new Set(emails.map((e) => e.trim().toLowerCase()).filter(Boolean))];
  for (let i = 0; i < list.length; i += 1000) {
    for (const r of await db.select({ email: emailBounces.email }).from(emailBounces).where(and(eq(emailBounces.companyId, companyId), inArray(emailBounces.email, list.slice(i, i + 1000))))) out.add(r.email);
  }
  return out;
}

/**
 * The residents (a tenant, say) at the properties each of these customers pays for now, by the customer's id, in
 * the order the properties were added. Residents are customers too, so their own unsubscribe and address apply.
 */
async function residentsOf(companyId: string, customerIds: string[]): Promise<Map<string, string[]>> {
  const out = new Map<string, string[]>();
  const billTo = aliasedTable(propertyAssignments, "bill_to_assignment");
  for (let i = 0; i < customerIds.length; i += 1000) {
    const rows = await db.select({ payer: billTo.customerId, resident: propertyAssignments.customerId }).from(billTo)
      .innerJoin(propertyAssignments, and(eq(propertyAssignments.propertyId, billTo.propertyId), eq(propertyAssignments.role, "resident"), isNull(propertyAssignments.endDate)))
      .innerJoin(properties, eq(properties.id, billTo.propertyId))
      .where(and(eq(properties.companyId, companyId), eq(billTo.role, "bill_to"), isNull(billTo.endDate), inArray(billTo.customerId, customerIds.slice(i, i + 1000))))
      .orderBy(asc(properties.createdAt), asc(propertyAssignments.startDate));
    for (const r of rows) if (r.resident !== r.payer) out.set(r.payer, [...(out.get(r.payer) ?? []), r.resident]);
  }
  return out;
}

/**
 * Each person's address, or why they're skipped (no email, unsubscribed, sample, an address that bounced, the same
 * address as one earlier on the list). `sendTo`: the customers picked, the residents at the properties they pay
 * for, or both (each customer, then their residents).
 */
export async function recipientsFor(companyId: string, customerIds: string[], sendTo: MessageSendTo = "customers"): Promise<Recipient[]> {
  let ids = customerIds;
  if (sendTo !== "customers") {
    const residents = await residentsOf(companyId, customerIds);
    ids = [...new Set(customerIds.flatMap((id) => [...(sendTo === "both" ? [id] : []), ...(residents.get(id) ?? [])]))];
  }
  const found = new Map<string, typeof customers.$inferSelect>();
  for (let i = 0; i < ids.length; i += 1000) {
    const rows = await db.select().from(customers).where(and(eq(customers.companyId, companyId), inArray(customers.id, ids.slice(i, i + 1000))));
    for (const r of rows) found.set(r.id, r);
  }
  const bounced = await bouncedAddresses(companyId, [...found.values()].map((c) => c.email ?? ""));
  const seen = new Set<string>();
  const out: Recipient[] = [];
  for (const id of ids) {
    const c = found.get(id);
    if (!c) continue;
    const email = c.email?.trim() || null;
    const skip: MessageSkipReason | null = c.sample ? "sample" : !email ? "no_email" : c.emailOptOutAt ? "unsubscribed" : isUndeliverable(email) ? "undeliverable"
      : bounced.has(email.toLowerCase()) ? "bounced" : seen.has(email.toLowerCase()) ? "duplicate" : null;
    if (!skip) seen.add(email!.toLowerCase());
    out.push({ customerId: c.id, name: customerName(c), email, status: skip ? "skipped" : "queued", skipReason: skip });
  }
  return out;
}

/** Emails written to go later whose time has come: they start sending. */
export async function releaseScheduledMessages(now = new Date()) {
  const due = await db.update(customerMessages).set({ status: "sending" }).where(and(eq(customerMessages.status, "scheduled"), lte(customerMessages.sendAt, now))).returning({ id: customerMessages.id });
  if (due.length) void drainCustomerMessages().catch((err) => console.error("scheduled customer emails failed", err));
  return due.length;
}

// ---------- Sending ----------

let gapMs = 250;
/** Tests send without the pause between emails. */
export function setMessageGap(ms: number) { gapMs = ms; }
const pause = (ms: number) => (ms ? new Promise((r) => setTimeout(r, ms)) : Promise.resolve());

let onlyCompanies: string[] | null = null;
/** Tests share one database: each test file's queue run takes only its own companies' emails. */
export function setMessageQueueScope(companyIds: string[] | null) { onlyCompanies = companyIds; }

let running: Promise<void> | null = null;

/**
 * Sends every queued customer email, one at a time (with a short pause, to stay under mail
 * servers' limits). Only one run at a time in this server; the database lock keeps two servers
 * from sending the same email. Called right after a message is created and by the scheduler, which
 * picks up anything left after a restart.
 */
export function drainCustomerMessages(): Promise<void> {
  if (!running) running = drain().finally(() => { running = null; });
  return running;
}

async function drain() {
  const transport = emailTransport();
  // Ones caught mid-send by a restart: we can't tell whether they went, so don't send them twice.
  await db.update(customerMessageRecipients).set({ status: "failed", error: "Interrupted while sending (the server restarted); it may not have gone" })
    .where(and(eq(customerMessageRecipients.status, "sending"), sql`${customerMessageRecipients.createdAt} < now() - interval '15 minutes'`));
  const companiesSeen = new Map<string, CompanyInfo>();
  const messagesSeen = new Map<string, typeof customerMessages.$inferSelect>();
  // Whether a message went to one customer alone (from their page, say): that one is kept with their emails.
  const alone = new Map<string, boolean>();
  for (;;) {
    // Claim a few at a time.
    const batch = await db.execute<{ id: string }>(sql`
      update customer_message_recipients set status = 'sending'
      where id in (
        select r.id from customer_message_recipients r join customer_messages m on m.id = r.message_id
        where r.status = 'queued' and m.status = 'sending'
          ${onlyCompanies ? sql`and r.company_id in (${sql.join(onlyCompanies.map((i) => sql`${i}::uuid`), sql`, `)})` : sql``}
        order by r.created_at, r.id limit 10 for update of r skip locked)
      returning id`);
    const ids = batch.rows.map((r) => r.id);
    if (!ids.length) break;
    const rows = await db.select().from(customerMessageRecipients).where(inArray(customerMessageRecipients.id, ids)).orderBy(asc(customerMessageRecipients.createdAt));
    for (const r of rows) {
      let m = messagesSeen.get(r.messageId);
      if (!m) { [m] = await db.select().from(customerMessages).where(eq(customerMessages.id, r.messageId)); messagesSeen.set(m.id, m); }
      let company = companiesSeen.get(r.companyId);
      if (!company) { company = await companyInfo(r.companyId); companiesSeen.set(r.companyId, company); }
      let went: { subject: string; text: string; html: string; files?: { name: string; contentType: string; data: Buffer }[] } | null = null;
      // Written to go later, or far down a long list: they may have unsubscribed, or their address bounced, since it was lined up.
      if (r.customerId && r.email) {
        const [now] = await db.select({ out: customers.emailOptOutAt }).from(customers).where(eq(customers.id, r.customerId));
        const why: MessageSkipReason | null = now?.out ? "unsubscribed" : (await bouncedAddresses(r.companyId, [r.email])).size ? "bounced" : null;
        if (why) { await db.update(customerMessageRecipients).set({ status: "skipped", skipReason: why }).where(eq(customerMessageRecipients.id, r.id)); continue; }
      }
      try {
        if (!transport) throw new Error("Email isn't set up on this server");
        if (m.format === "template") {
          // A document (Resources → Documents): the templates' tags and letterhead, and the PDF when asked for.
          const { sendDocMessage } = await import("./docs");
          const d = await sendDocMessage(m, { customerId: r.customerId, email: r.email!, recipientId: r.id });
          went = { subject: d.email.subject, text: d.email.text, html: d.email.html, files: d.attachments?.map((a) => ({ name: a.filename, contentType: a.contentType, data: a.content })) };
        } else {
          const vars = r.customerId ? (await messageVars(r.companyId, [r.customerId], company)).get(r.customerId) ?? {} : {};
          const email = renderCustomerEmail({ company, subject: m.subject, body: m.body, vars, customerId: r.customerId ?? undefined });
          await transport.send({ to: r.email!, ...email, fromName: company.name, replyTo: company.email ?? undefined, bulk: m.bulk, campaign: { recipientId: r.id }, track: { companyId: r.companyId, customerId: r.customerId } });
          went = email;
        }
        await db.update(customerMessageRecipients).set({ status: "sent", sentAt: new Date(), error: null }).where(eq(customerMessageRecipients.id, r.id));
      } catch (err) {
        went = null;
        await db.update(customerMessageRecipients).set({ status: "failed", error: (err as Error).message.slice(0, 300) }).where(eq(customerMessageRecipients.id, r.id));
      }
      // One email to one customer is kept with their emails, so it shows in their conversation in the Email inbox.
      // An email to a list isn't: it's on each timeline and under Bulk Emails. Keeping it never fails the send.
      if (went && r.customerId) {
        try {
          if (!alone.has(m.id)) alone.set(m.id, (await db.select({ n: sql<number>`count(*)::int` }).from(customerMessageRecipients).where(eq(customerMessageRecipients.messageId, m.id)))[0]?.n === 1);
          if (alone.get(m.id)) {
            const { keepPageEmail } = await import("./emailReplies");
            const emailId = await keepPageEmail({ companyId: r.companyId, customerId: r.customerId, byId: m.byId, to: r.email!, toName: r.name, ...went, files: went.files ?? [] });
            await db.update(customerMessageRecipients).set({ emailId }).where(eq(customerMessageRecipients.id, r.id));
          }
        } catch (err) { console.error("An email to one customer couldn't be kept with their emails:", (err as Error).message); }
      }
      await pause(gapMs);
    }
    await finishDone([...new Set(rows.map((r) => r.messageId))]);
  }
  // Messages stopped mid-way, or with nothing left to send, are finished.
  await finishDone();
}

/** Marks messages with nothing left queued as sent. */
async function finishDone(ids?: string[]) {
  await db.execute(sql`
    update customer_messages m set status = 'sent', finished_at = now()
    where m.status = 'sending' ${ids?.length ? sql`and m.id in (${sql.join(ids.map((i) => sql`${i}::uuid`), sql`, `)})` : sql``}
      and not exists (select 1 from customer_message_recipients r where r.message_id = m.id and r.status in ('queued', 'sending'))`);
}

/** What happened after each message went: how many were delivered, opened, clicked, bounced and unsubscribed. */
export async function messageResults(messageIds: string[]): Promise<Map<string, MessageResults>> {
  const out = new Map<string, MessageResults>();
  if (!messageIds.length) return out;
  const r = customerMessageRecipients;
  const rows = await db.select({
    id: r.messageId, delivered: sql<number>`count(${r.deliveredAt})::int`, opened: sql<number>`count(${r.openedAt})::int`, clicked: sql<number>`count(${r.clickedAt})::int`,
    bounced: sql<number>`count(${r.bouncedAt})::int`, unsubscribed: sql<number>`count(${r.unsubscribedAt})::int`,
  }).from(r).where(inArray(r.messageId, messageIds)).groupBy(r.messageId);
  for (const x of rows) out.set(x.id, { delivered: x.delivered, opened: x.opened, clicked: x.clicked, bounced: x.bounced, unsubscribed: x.unsubscribed });
  return out;
}

/* ───────────── What the mail service reports back ───────────── */

/** The address the mail service posts its delivery and bounce reports to, made the first time an admin asks. */
export async function emailEventsAddress(companyId: string): Promise<string> {
  let [c] = await db.select({ t: companies.emailEventsToken }).from(companies).where(eq(companies.id, companyId));
  if (!c?.t) {
    await db.update(companies).set({ emailEventsToken: randomBytes(24).toString("base64url") }).where(and(eq(companies.id, companyId), isNull(companies.emailEventsToken)));
    [c] = await db.select({ t: companies.emailEventsToken }).from(companies).where(eq(companies.id, companyId));
  }
  return `${PUBLIC_API_URL}/public/email-events/postmark/${c!.t}`;
}

const str = (v: unknown) => (typeof v === "string" ? v : v == null ? "" : String(v));
/** A field of the report, whatever capitals it came with. */
const field = (o: Record<string, unknown>, name: string) => { const k = Object.keys(o).find((x) => x.toLowerCase() === name.toLowerCase()); return k ? o[k] : undefined; };
const when = (v: unknown) => { const d = new Date(str(v)); return Number.isNaN(+d) ? new Date() : d; };

/**
 * One report from the mail service (Postmark's webhooks): an email was delivered, it bounced, someone marked it as
 * spam, or an address was unsubscribed there. The copy it's about is found by the note Crewdesk sent with it. A
 * hard bounce or a spam complaint puts the address on the list that emails to several people skip; a spam
 * complaint or an unsubscribe there also unsubscribes the customer here. Returns what it did (for the tests).
 */
export async function receiveEmailEvent(token: string, body: Record<string, unknown>): Promise<"unknown" | "ignored" | "delivered" | "bounced" | "complaint" | "unsubscribed"> {
  if (!/^[A-Za-z0-9_-]{20,64}$/.test(token)) return "unknown";
  const [co] = await db.select({ id: companies.id }).from(companies).where(eq(companies.emailEventsToken, token));
  if (!co) return "unknown";
  const kind = str(field(body, "RecordType")).toLowerCase();
  const meta = field(body, "Metadata");
  const noted = meta && typeof meta === "object" ? str(field(meta as Record<string, unknown>, CAMPAIGN_METADATA)) : "";
  const [rcp] = /^[0-9a-f-]{36}$/i.test(noted) ? await db.select().from(customerMessageRecipients).where(and(eq(customerMessageRecipients.id, noted), eq(customerMessageRecipients.companyId, co.id))) : [];
  const email = (str(field(body, "Recipient")) || str(field(body, "Email")) || rcp?.email || "").trim().toLowerCase();
  const suppress = async (k: "hard" | "complaint", detail: string, at: Date) => {
    if (!email) return;
    await db.insert(emailBounces).values({ companyId: co.id, email, kind: k, detail: detail.slice(0, 500) || null, at })
      .onConflictDoUpdate({ target: [emailBounces.companyId, emailBounces.email], set: { kind: k, detail: detail.slice(0, 500) || null, at } });
  };
  const unsubscribe = async (at: Date) => {
    if (email) await db.update(customers).set({ emailOptOutAt: at }).where(and(eq(customers.companyId, co.id), sql`lower(${customers.email}) = ${email}`, isNull(customers.emailOptOutAt)));
    if (rcp) await db.update(customerMessageRecipients).set({ unsubscribedAt: at }).where(and(eq(customerMessageRecipients.id, rcp.id), isNull(customerMessageRecipients.unsubscribedAt)));
  };
  if (kind === "delivery") {
    if (!rcp) return "ignored";
    await db.update(customerMessageRecipients).set({ deliveredAt: when(field(body, "DeliveredAt")) }).where(and(eq(customerMessageRecipients.id, rcp.id), isNull(customerMessageRecipients.deliveredAt)));
    return "delivered";
  }
  if (kind === "bounce") {
    const type = str(field(body, "Type")), at = when(field(body, "BouncedAt"));
    // The address is no good when the mail service says it stopped sending to it, or calls it a hard bounce.
    const hard = field(body, "Inactive") === true || /^hardbounce$/i.test(type);
    const detail = [str(field(body, "Name")) || type, str(field(body, "Description")) || str(field(body, "Details"))].filter(Boolean).join(": ");
    if (rcp) await db.update(customerMessageRecipients).set({ bouncedAt: at, bounceKind: hard ? "hard" : "soft", bounceDetail: detail.slice(0, 500) || null }).where(eq(customerMessageRecipients.id, rcp.id));
    if (hard) await suppress("hard", detail, at);
    return rcp || hard ? "bounced" : "ignored";
  }
  if (kind === "spamcomplaint") {
    const at = when(field(body, "BouncedAt"));
    if (rcp) await db.update(customerMessageRecipients).set({ bouncedAt: at, bounceKind: "complaint", bounceDetail: "They marked it as spam" }).where(eq(customerMessageRecipients.id, rcp.id));
    await suppress("complaint", "They marked an email as spam", at);
    await unsubscribe(at);
    return "complaint";
  }
  if (kind === "subscriptionchange") {
    // Unsubscribed at the mail service (its own link, or by hand there). Being put back on there doesn't put them back on here.
    if (field(body, "SuppressSending") !== true) return "ignored";
    const reason = str(field(body, "SuppressionReason")).toLowerCase();
    if (reason && reason !== "manualsuppression") return "ignored";
    await unsubscribe(when(field(body, "ChangedAt")));
    return "unsubscribed";
  }
  return "ignored";
}

/** Counts by status, for a message (or several). */
export async function messageCounts(messageIds: string[]) {
  if (!messageIds.length) return new Map<string, Record<string, number>>();
  const rows = await db.select({ messageId: customerMessageRecipients.messageId, status: customerMessageRecipients.status, n: sql<number>`count(*)::int` })
    .from(customerMessageRecipients).where(inArray(customerMessageRecipients.messageId, messageIds)).groupBy(customerMessageRecipients.messageId, customerMessageRecipients.status);
  const out = new Map<string, Record<string, number>>();
  for (const r of rows) {
    const c = out.get(r.messageId) ?? { total: 0, queued: 0, sending: 0, sent: 0, failed: 0, skipped: 0 };
    c[r.status] = (c[r.status] ?? 0) + r.n;
    c.total += r.n;
    out.set(r.messageId, c);
  }
  return out;
}
