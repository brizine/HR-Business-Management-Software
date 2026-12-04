import { randomBytes, randomUUID } from "node:crypto";
import { and, asc, desc, eq, inArray, isNull, lt, sql } from "drizzle-orm";
import sanitizeHtml from "sanitize-html";
import { customerName } from "@crewdesk/shared";
import { db } from "../db";
import { companies, customerContacts, customerEmailFiles, customerEmails, customers, emailLog, employees, properties, propertyAssignments, propertyContacts } from "../db/schema";
import { emailTransport, isUndeliverable, PUBLIC_API_URL, WEB_URL } from "./channels";
import { HttpError } from "./errors";
import { notify, staffWithRole } from "./notify";
import { storage } from "./storage";

/**
 * Customer replies by email.
 *
 * Each email Crewdesk sends a customer can carry a reply address of its own, "reply+<code>@<the company's reply
 * domain>", where the code is that email's line in email_log. The mail service (Postmark's inbound side) receives
 * what the customer sends back and posts it here. It is kept whole (what they wrote, the full text, the message as
 * formatted, its files), set on the customer's timeline, and a copy goes to the office inbox.
 *
 * Whose it is comes from the code first, then from the sender's address when exactly one customer has it. Anything
 * else waits in a list for the office to pick the customer. Out-of-office replies and bounces are kept but never
 * shown on a timeline.
 *
 * The office can answer from Crewdesk (Reply). The answer goes to whoever wrote, threaded under their email, with a
 * reply address of its own so what they write next comes back too; it is kept beside theirs ("out") on the timeline.
 */

export type ReplySettings = { on: boolean; domain: string | null; forward: boolean; lastAt: string | null };
type Stored = NonNullable<typeof companies.$inferSelect.emailReplies>;

const DOMAIN = /^(?=.{4,253}$)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,24}$/;
const CODE = /^[0-9a-f]{32}$/;
const MAX_TEXT = 500_000;
const MAX_HTML = 2_000_000;
const MAX_FILE = 15 * 1024 * 1024;
const MAX_FILES_TOTAL = 30 * 1024 * 1024;
const MAX_FILES = 25;
/** Pictures set inside the message are shown with it up to this much; past it they're listed as files only. */
const MAX_INLINE = 4 * 1024 * 1024;

const settingsOf = (s: Stored | null | undefined): ReplySettings => ({ on: !!s?.on && !!s?.domain, domain: s?.domain ?? null, forward: s?.forward !== false, lastAt: s?.lastAt ?? null });

/** The address the mail service posts received email to. */
export const hookAddress = (token: string) => `${PUBLIC_API_URL}/email-in/postmark/${token}`;

/** A reply domain as typed, tidied: lower case, no "@", no "https://". Null when it isn't a domain name. */
export function tidyDomain(typed: string | null | undefined): string | null {
  const d = (typed ?? "").trim().toLowerCase().replace(/^[a-z]+:\/\//, "").replace(/^.*@/, "").replace(/[/\s].*$/, "").replace(/\.$/, "");
  return DOMAIN.test(d) ? d : null;
}

// Asked for on every email that goes out, so a company's answer is kept for a short while.
const kept = new Map<string, { at: number; s: ReplySettings }>();
const KEEP_MS = 30_000;
async function cachedSettings(companyId: string) {
  const hit = kept.get(companyId);
  if (hit && Date.now() - hit.at < KEEP_MS) return hit.s;
  const [c] = await db.select({ r: companies.emailReplies }).from(companies).where(eq(companies.id, companyId));
  const s = settingsOf(c?.r);
  kept.set(companyId, { at: Date.now(), s });
  return s;
}

/** Whether a company has this receiving address: asked before an email's body is even read. */
export async function knownHook(token: string): Promise<boolean> {
  if (!/^[\w-]{20,80}$/.test(token)) return false;
  return (await db.select({ id: companies.id }).from(companies).where(eq(companies.emailRepliesToken, token)).limit(1)).length > 0;
}

export async function replySettings(companyId: string) {
  const [c] = await db.select({ r: companies.emailReplies, token: companies.emailRepliesToken, email: companies.email }).from(companies).where(eq(companies.id, companyId));
  if (!c) throw new HttpError(404, "Company not found");
  let token = c.token;
  if (!token) {
    // Made the first time the screen is opened. Two people opening it at once end up with the same one.
    await db.update(companies).set({ emailRepliesToken: randomBytes(24).toString("base64url") }).where(and(eq(companies.id, companyId), isNull(companies.emailRepliesToken)));
    token = (await db.select({ token: companies.emailRepliesToken }).from(companies).where(eq(companies.id, companyId)))[0]?.token ?? null;
  }
  const [n] = await db.select({ n: sql<number>`count(*)::int` }).from(customerEmails).where(and(eq(customerEmails.companyId, companyId), eq(customerEmails.status, "received"), isNull(customerEmails.customerId)));
  return { ...settingsOf(c.r), officeEmail: c.email?.trim() || null, hookAddress: hookAddress(token!), emailReady: !!emailTransport(), unmatched: n?.n ?? 0 };
}

export async function saveReplySettings(companyId: string, patch: { on?: boolean; domain?: string | null; forward?: boolean }) {
  const [c] = await db.select({ r: companies.emailReplies }).from(companies).where(eq(companies.id, companyId));
  const now = settingsOf(c?.r);
  let domain = now.domain;
  if (patch.domain !== undefined) {
    if (patch.domain === null || !patch.domain.trim()) domain = null;
    else {
      domain = tidyDomain(patch.domain);
      if (!domain) throw new HttpError(400, "That isn't a domain name. It looks like reply.yourcompany.com");
    }
  }
  const on = patch.on ?? (c?.r?.on ?? false);
  if (on && !domain) throw new HttpError(400, "Enter the reply domain before turning this on");
  const next: Stored = { ...(c?.r ?? {}), on: on && !!domain, domain, forward: patch.forward ?? now.forward };
  await db.update(companies).set({ emailReplies: next }).where(eq(companies.id, companyId));
  kept.delete(companyId);
  return replySettings(companyId);
}

/**
 * The reply address for one email on its way out (`logId` is its line in email_log), or null when the company
 * doesn't bring replies in. Written with the sender's name so mail apps show who the reply goes to.
 */
export async function replyAddressFor(companyId: string, logId: string, name?: string | null): Promise<string | null> {
  const s = await cachedSettings(companyId);
  if (!s.on || !s.domain) return null;
  const address = `reply+${logId.replace(/-/g, "")}@${s.domain}`;
  const shown = (name ?? "").replace(/["\\<>\r\n]/g, "").trim();
  return shown ? `"${shown}" <${address}>` : address;
}

/* ── Receiving ── */

/** A received email as the mail service posts it (Postmark's inbound JSON): the parts used here. */
export type Incoming = {
  From?: string; FromName?: string; FromFull?: { Email?: string; Name?: string };
  To?: string; ToFull?: { Email?: string; MailboxHash?: string }[]; CcFull?: { Email?: string; MailboxHash?: string }[];
  OriginalRecipient?: string; MailboxHash?: string;
  Subject?: string; MessageID?: string; Date?: string;
  TextBody?: string; HtmlBody?: string; StrippedTextReply?: string;
  Headers?: { Name?: string; Value?: string }[];
  Attachments?: { Name?: string; Content?: string; ContentType?: string; ContentLength?: number; ContentID?: string }[];
};

const str = (v: unknown) => (typeof v === "string" ? v : "");
const addressIn = (s: string) => (s.match(/<([^<>\s]+@[^<>\s]+)>/)?.[1] ?? s).trim().toLowerCase();
const header = (m: Incoming, name: string) => str(m.Headers?.find((h) => str(h?.Name).toLowerCase() === name)?.Value);

/** The code from a reply address: the mail service's own reading of it, else the "+…" part of any address written to. */
function codeOf(m: Incoming): string | null {
  const seen = [str(m.MailboxHash), ...(m.ToFull ?? []).map((t) => str(t?.MailboxHash)), ...(m.CcFull ?? []).map((t) => str(t?.MailboxHash))];
  for (const a of [str(m.OriginalRecipient), ...(m.ToFull ?? []).map((t) => str(t?.Email)), ...(m.CcFull ?? []).map((t) => str(t?.Email)), ...str(m.To).split(",")]) {
    seen.push(addressIn(a).match(/^[^@+]+\+([^@]+)@/)?.[1] ?? "");
  }
  return seen.map((c) => c.trim().toLowerCase()).find((c) => CODE.test(c)) ?? null;
}
const uuidOf = (code: string) => `${code.slice(0, 8)}-${code.slice(8, 12)}-${code.slice(12, 16)}-${code.slice(16, 20)}-${code.slice(20)}`;

/** An answer no person wrote: an out-of-office, a "couldn't be delivered", a list mailing. */
export function isAutomatic(m: Incoming, from: string): boolean {
  const auto = header(m, "auto-submitted").toLowerCase();
  if (auto && !auto.startsWith("no")) return true;
  if (header(m, "x-autoreply") || header(m, "x-autorespond") || header(m, "x-failed-recipients")) return true;
  if (/^(bulk|junk|auto_reply|list)$/i.test(header(m, "precedence").trim())) return true;
  if (/^(mailer-daemon|postmaster|no-?reply|do-?not-?reply|bounces?)([+.-][^@]*)?@/i.test(from)) return true;
  if (/multipart\/report/i.test(header(m, "content-type"))) return true;
  return /^\s*(auto(matic)?[ -]?(reply|response)|out of (the )?office|undeliverable|delivery (status notification|failure)|mail delivery (failed|subsystem)|returned mail|failure notice)\b/i.test(str(m.Subject));
}
/** The mail service's checks said so: its spam filter, or the sender's own domain disowning the message. */
function looksLikeSpam(m: Incoming): boolean {
  if (/^\s*yes\b/i.test(header(m, "x-spam-status"))) return true;
  // "Fail" (not "softfail"): the domain in the sender's address says this server may not send for it.
  if (/^\s*fail\b/i.test(header(m, "received-spf"))) return true;
  const score = Number(header(m, "x-spam-score"));
  return Number.isFinite(score) && score >= 5 && header(m, "x-spam-score") !== "";
}

/** Customers in the company who have this address: their own, their bill to email, a contact's, or a property's they're on. */
export async function customersWithEmail(companyId: string, email: string): Promise<string[]> {
  const e = email.trim().toLowerCase();
  if (!e) return [];
  const same = (col: unknown) => sql`lower(trim(${col})) = ${e}`;
  const ids = new Set<string>();
  for (const r of await db.select({ id: customers.id }).from(customers).where(and(eq(customers.companyId, companyId), sql`(${same(customers.email)} or ${same(customers.billingEmail)})`))) ids.add(r.id);
  for (const r of await db.select({ id: customerContacts.customerId }).from(customerContacts).where(and(eq(customerContacts.companyId, companyId), same(customerContacts.email)))) ids.add(r.id);
  const places = new Set<string>();
  for (const r of await db.select({ id: properties.id }).from(properties).where(and(eq(properties.companyId, companyId), same(properties.billingEmail)))) places.add(r.id);
  for (const r of await db.select({ id: propertyContacts.propertyId }).from(propertyContacts).where(and(eq(propertyContacts.companyId, companyId), same(propertyContacts.email)))) places.add(r.id);
  if (places.size) {
    for (const r of await db.select({ id: propertyAssignments.customerId }).from(propertyAssignments)
      .where(and(eq(propertyAssignments.companyId, companyId), inArray(propertyAssignments.propertyId, [...places]), isNull(propertyAssignments.endDate)))) ids.add(r.id);
  }
  return [...ids];
}

const plainFromHtml = (html: string) => sanitizeHtml(html.replace(/<(br|\/p|\/div|\/tr|\/li|\/h[1-6])\b[^>]*>/gi, "$&\n"), { allowedTags: [], allowedAttributes: {} })
  .replace(/&nbsp;/g, " ").replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/[ \t]+\n/g, "\n").replace(/\n{3,}/g, "\n\n").trim();

export type Received = { id: string; status: string; customerId: string | null; matchedBy: string | null };

/**
 * Takes in one received email for the company whose address was called. "unknown": no company has that address.
 * "duplicate": the same email was already taken in.
 */
export async function receiveEmail(token: string, m: Incoming): Promise<"unknown" | "duplicate" | Received> {
  const [co] = token ? await db.select({ id: companies.id, name: companies.name, email: companies.email, r: companies.emailReplies }).from(companies).where(eq(companies.emailRepliesToken, token)) : [];
  if (!co) return "unknown";
  const from = addressIn(str(m.FromFull?.Email) || str(m.From)).slice(0, 320);
  const fromName = (str(m.FromFull?.Name) || str(m.FromName)).trim().slice(0, 200) || null;
  const subject = str(m.Subject).trim().slice(0, 300);
  const providerId = str(m.MessageID).trim().slice(0, 200) || null;

  // Which of our emails it answers, from the code in the address it was sent to.
  const code = codeOf(m);
  const [answers] = code ? await db.select().from(emailLog).where(and(eq(emailLog.id, uuidOf(code)), eq(emailLog.companyId, co.id))) : [];

  let customerId: string | null = null;
  let matchedBy: string | null = null;
  if (answers?.customerId) {
    const [c] = await db.select({ id: customers.id }).from(customers).where(and(eq(customers.id, answers.customerId), eq(customers.companyId, co.id)));
    if (c) { customerId = c.id; matchedBy = "code"; }
  }
  if (!customerId && from) {
    const found = await customersWithEmail(co.id, from);
    if (found.length === 1) { customerId = found[0]; matchedBy = "sender"; }
  }
  const status = !from ? "spam" : isAutomatic(m, from) ? "auto" : looksLikeSpam(m) && matchedBy !== "code" ? "spam" : "received";

  const html = str(m.HtmlBody);
  const text = (str(m.TextBody).trim() ? str(m.TextBody) : html ? plainFromHtml(html.slice(0, MAX_HTML)) : "").slice(0, MAX_TEXT);
  const reply = str(m.StrippedTextReply).trim().slice(0, MAX_TEXT) || null;
  // When it came in. The email's own date is the sender's clock, so it's believed only when it's about now
  // (a delivery tried again a few hours later keeps its place on the timeline).
  const stamped = m.Date ? Date.parse(m.Date) : NaN;
  const received = stamped <= Date.now() && stamped > Date.now() - 36 * 3_600_000 ? new Date(stamped) : new Date();

  const [row] = await db.insert(customerEmails).values({
    companyId: co.id, customerId, matchedBy,
    answersLogId: answers?.id ?? null, answersSubject: answers?.subject ?? null, answersSentAt: answers?.createdAt ?? null,
    fromEmail: from || "unknown", fromName, toAddress: addressIn(str(m.OriginalRecipient) || str(m.ToFull?.[0]?.Email) || str(m.To)).slice(0, 320) || null,
    subject, reply, text: text || null, html: html && html.length <= MAX_HTML ? html : null,
    status, providerId, receivedAt: received,
    messageId: header(m, "message-id").trim().slice(0, 500) || null, refs: header(m, "references").trim().slice(0, 4000) || null,
  }).onConflictDoNothing().returning();
  if (!row) return "duplicate";

  // Its files, encrypted like every upload. One that can't be kept doesn't lose the email.
  let total = 0;
  const files: { name: string; type: string; data: Buffer }[] = [];
  for (const a of (m.Attachments ?? []).slice(0, MAX_FILES)) {
    try {
      const data = Buffer.from(str(a?.Content), "base64");
      if (!data.length || data.length > MAX_FILE || total + data.length > MAX_FILES_TOTAL) continue;
      total += data.length;
      const fileId = randomUUID();
      const key = `email-in/${co.id}/${row.id}/${fileId}`;
      await storage.put(key, data);
      const name = (str(a?.Name).replace(/[\\/\u0000-\u001f]/g, "_").trim() || "file").slice(0, 200);
      const type = /^[\w.+-]+\/[\w.+-]+$/.test(str(a?.ContentType).split(";")[0].trim()) ? str(a?.ContentType).split(";")[0].trim().toLowerCase() : "application/octet-stream";
      await db.insert(customerEmailFiles).values({ id: fileId, companyId: co.id, emailId: row.id, fileName: name, contentType: type, sizeBytes: data.length, contentId: str(a?.ContentID).replace(/^<|>$/g, "").trim() || null, storageKey: key });
      files.push({ name, type, data });
    } catch (e) { console.error("An email's file couldn't be kept:", (e as Error).message); }
  }

  await db.update(companies).set({ emailReplies: sql`coalesce(${companies.emailReplies}, '{}'::jsonb) || ${JSON.stringify({ lastAt: new Date().toISOString() })}::jsonb` }).where(eq(companies.id, co.id));
  kept.delete(co.id);

  if (status === "received") {
    const [cust] = customerId ? await db.select().from(customers).where(eq(customers.id, customerId)) : [];
    const who = cust ? customerName(cust) : fromName || from;
    const said = (reply ?? text).replace(/\s+/g, " ").trim();
    let copied = false;
    if (settingsOf(co.r).forward) {
      copied = await forwardToOffice(co, row, who, cust?.id ?? null, files).catch((e) => { console.error("A reply's copy to the office didn't go:", (e as Error).message); return false; });
    }
    notify(co.id, await staffWithRole(co.id, "manager", "customers"), {
      category: "customers",
      title: cust ? `Email from ${who}` : `Email from ${who} (no customer picked yet)`,
      body: [subject, said].filter(Boolean).join(": ").slice(0, 200) || "(no words)",
      link: cust ? { screen: "customer", id: cust.id } : { screen: "email-replies", id: row.id },
      // Whoever reads the office inbox has the whole email there already.
    }, { emailedAlready: copied ? co.email : null });
  }
  return { id: row.id, status, customerId, matchedBy };
}

const esc = (s: string) => s.replace(/[&<>"]/g, (ch) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[ch]!);

/** The office inbox's copy. Answering it writes straight to the customer. */
async function forwardToOffice(co: { id: string; name: string; email: string | null }, row: typeof customerEmails.$inferSelect, who: string, customerId: string | null, files: { name: string; type: string; data: Buffer }[]) {
  const transport = emailTransport();
  const to = co.email?.trim();
  if (!transport || !to || !row.fromEmail.includes("@")) return false;
  // Never round in circles: nothing is forwarded to the address it came from, or to a reply address.
  const domain = settingsOf((await db.select({ r: companies.emailReplies }).from(companies).where(eq(companies.id, co.id)))[0]?.r).domain;
  if (to.toLowerCase() === row.fromEmail || (domain && to.toLowerCase().endsWith(`@${domain}`))) return false;
  const page = customerId ? `${WEB_URL}/customers/${customerId}?email=${row.id}` : `${WEB_URL}/email-replies?open=${row.id}`;
  const about = row.answersSubject ? `In reply to "${row.answersSubject}"${row.answersSentAt ? `, sent ${row.answersSentAt.toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" })}` : ""}.` : "";
  const words = row.text ?? row.reply ?? "";
  const top = [`${who} <${row.fromEmail}> wrote to ${co.name}.`, about, customerId ? "It's on their timeline in Crewdesk:" : "Crewdesk couldn't tell which customer this is. Pick the customer here:", page].filter(Boolean);
  let size = 0;
  const attachments = files.filter((f) => (size += f.data.length) <= 15 * 1024 * 1024).map((f) => ({ filename: f.name, content: f.data, contentType: f.type }));
  await transport.send({
    to, subject: `${who}: ${row.subject || "(no subject)"}`.slice(0, 250), fromName: `${who} via Crewdesk`.slice(0, 120), replyTo: row.fromEmail,
    text: `${top.join("\n")}\n\n${"-".repeat(40)}\n\n${words}`,
    html: `${top.map((l) => (l === page ? `<p><a href="${esc(page)}">${customerId ? "Open their timeline" : "Pick the customer"}</a></p>` : `<p style="color:#555">${esc(l)}</p>`)).join("")}<hr><div style="white-space:pre-wrap;font-family:inherit">${esc(words)}</div>`,
    attachments: attachments.length ? attachments : undefined,
    // A forwarded copy: an out-of-office on the office inbox shouldn't answer the customer for it.
    headers: { "Auto-Submitted": "auto-forwarded", "X-Auto-Response-Suppress": "OOF, AutoReply" },
  });
  await db.update(customerEmails).set({ forwardedAt: new Date() }).where(eq(customerEmails.id, row.id));
  return true;
}

/* ── Reading ── */

type Row = typeof customerEmails.$inferSelect;
const preview = (r: Pick<Row, "reply" | "text">, n = 600) => { const s = (r.reply ?? r.text ?? "").trim(); return s.length > n ? `${s.slice(0, n).trimEnd()}…` : s; };

const staffName = sql<string | null>`${employees.firstName} || ' ' || ${employees.lastName}`;
const fileCounts = async (ids: string[]) => (ids.length
  ? await db.select({ id: customerEmailFiles.emailId, n: sql<number>`count(*) filter (where ${customerEmailFiles.contentId} is null)::int` }).from(customerEmailFiles).where(inArray(customerEmailFiles.emailId, ids)).groupBy(customerEmailFiles.emailId)
  : []);

/** A customer's emails for their timeline: what they sent, and the answers sent from Crewdesk. */
export async function emailsForTimeline(customerId: string, limit: number) {
  const rows = await db.select({ e: customerEmails, by: staffName }).from(customerEmails).leftJoin(employees, eq(employees.id, customerEmails.byId))
    .where(and(eq(customerEmails.customerId, customerId), inArray(customerEmails.status, ["received", "sent"]))).orderBy(desc(customerEmails.receivedAt)).limit(limit);
  const counts = await fileCounts(rows.map((r) => r.e.id));
  return rows.map(({ e, by }) => ({
    id: e.id, at: e.receivedAt, out: e.direction === "out", from: e.fromName || e.fromEmail, to: e.toName || e.toAddress, by, subject: e.subject, said: preview(e),
    files: counts.find((c) => c.id === e.id)?.n ?? 0, answers: e.answersSubject, unread: !e.readAt,
  }));
}

/* ── The inbox: emails gathered into conversations ── */

export type InboxFilter = "all" | "unread" | "unmatched" | "auto" | "discarded";
const INBOX_PAGE = 30;
const THREAD_PAGE = 40;
const SAID_MAX = 20_000;

/**
 * A conversation is one customer's emails (theirs and the answers sent from Crewdesk), or, while no customer is
 * picked, everything one address sent. Its key says which: "c:<customer id>" or "a:<address>".
 */
const keyOf = sql`coalesce('c:' || e.customer_id::text, 'a:' || e.from_email)`;
/** The emails a filter is about: the ones on timelines, the ones waiting for a customer, or the ones kept off them. */
const covered = (f: InboxFilter) => (f === "auto" ? sql`e.status in ('auto', 'spam')`
  : f === "discarded" ? sql`e.status = 'discarded'`
  : f === "unmatched" ? sql`e.status = 'received' and e.customer_id is null`
  : sql`e.status in ('received', 'sent')`);
const oneLine = (t: string, n: number) => { const l = t.replace(/\s+/g, " ").trim(); return l.length > n ? `${l.slice(0, n).trimEnd()}…` : l; };

/** What the top bar and the menu show: conversations with something unread, and emails waiting for a customer. */
export async function inboxCounts(companyId: string) {
  const { rows } = await db.execute(sql`
    select (count(distinct ${keyOf}) filter (where e.status = 'received' and e.direction = 'in' and e.read_at is null))::int as unread,
           (count(*) filter (where e.status = 'received' and e.direction = 'in' and e.customer_id is null))::int as unmatched,
           count(*)::int as n
    from customer_emails e where e.company_id = ${companyId}`);
  const r = rows[0] as { unread: number; unmatched: number; n: number } | undefined;
  return { unread: r?.unread ?? 0, unmatched: r?.unmatched ?? 0, any: (r?.n ?? 0) > 0, on: (await cachedSettings(companyId)).on };
}

/** The inbox's list: conversations, newest first, a page at a time. `q` looks in names, addresses, subjects and what was written. */
export async function inboxList(companyId: string, o: { filter: InboxFilter; q?: string; page?: number }) {
  const page = Math.max(1, Math.floor(o.page ?? 1));
  const q = (o.q ?? "").trim().slice(0, 200);
  const like = q ? `%${q.replace(/[\\%_]/g, "\\$&")}%` : null;
  const hit = like
    ? sql`(e.subject ilike ${like} or e.from_email ilike ${like} or e.from_name ilike ${like} or e.to_name ilike ${like} or coalesce(e.reply, e.text, '') ilike ${like}
        or exists (select 1 from customers c where c.id = e.customer_id and (coalesce(c.first_name, '') || ' ' || coalesce(c.last_name, '') ilike ${like} or c.company_name ilike ${like})))`
    : sql`true`;
  const { rows } = await db.execute(sql`
    with m as (
      select e.id, e.customer_id, e.from_email, e.from_name, e.to_name, e.to_address, e.subject, e.direction, e.status, e.read_at, e.received_at,
             left(coalesce(e.reply, e.text, ''), 600) as said, ${keyOf} as k, ${hit} as hit
      from customer_emails e where e.company_id = ${companyId} and ${covered(o.filter)}
    ), g as (
      select k, max(received_at) as last_at, count(*)::int as n, bool_or(hit) as hit,
             (count(*) filter (where direction = 'in' and status = 'received' and read_at is null))::int as unread
      from m group by k
    )
    select g.k, g.last_at, g.n, g.unread, (count(*) over ())::int as total,
           l.id, l.customer_id, l.from_email, l.from_name, l.to_name, l.to_address, l.subject, l.direction, l.status, l.said,
           exists (select 1 from customer_email_files f where f.email_id = l.id and f.content_id is null) as files,
           w.from_email as their_email, w.from_name as their_name,
           c.kind, c.first_name, c.last_name, c.company_name
    from g
    join lateral (select * from m where m.k = g.k order by m.received_at desc, m.id desc limit 1) l on true
    left join lateral (select from_email, from_name from m where m.k = g.k and m.direction = 'in' order by m.received_at desc limit 1) w on true
    left join customers c on c.id = l.customer_id
    where g.hit ${o.filter === "unread" ? sql`and g.unread > 0` : sql``}
    order by g.last_at desc, g.k
    limit ${INBOX_PAGE} offset ${(page - 1) * INBOX_PAGE}`);
  type R = {
    k: string; last_at: Date | string; n: number; unread: number; total: number; id: string; customer_id: string | null; from_email: string; from_name: string | null;
    to_name: string | null; to_address: string | null; subject: string; direction: string; status: string; said: string; files: boolean; their_email: string | null; their_name: string | null;
    kind: string | null; first_name: string | null; last_name: string | null; company_name: string | null;
  };
  const list = rows as R[];
  const counts = await inboxCounts(companyId);
  return {
    total: list[0]?.total ?? 0, page, pageSize: INBOX_PAGE, unread: counts.unread, unmatched: counts.unmatched, on: counts.on,
    threads: list.map((r) => {
      const customer = r.customer_id ? { id: r.customer_id, name: customerName({ kind: r.kind, firstName: r.first_name, lastName: r.last_name, companyName: r.company_name }) } : null;
      return {
        key: r.k, at: new Date(r.last_at), count: r.n, unread: r.unread, customer,
        // Who the conversation is with: the customer, or (none picked yet) whoever wrote.
        name: customer?.name ?? (r.their_name || r.their_email || r.from_name || r.from_email),
        address: customer ? null : r.their_email ?? r.from_email,
        last: { id: r.id, out: r.direction === "out", from: r.from_name || r.from_email, subject: r.subject, said: oneLine(r.said, 160), status: r.status, files: r.files },
      };
    }),
  };
}

/** The emails `key` stands for. Throws when it isn't a conversation's key. */
function inConversation(key: string) {
  const c = key.match(/^c:([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$/i)?.[1];
  if (c) return eq(customerEmails.customerId, c);
  const a = key.startsWith("a:") ? key.slice(2).trim().toLowerCase() : "";
  if (!a || a.length > 320) throw new HttpError(400, "That conversation wasn't found");
  return and(isNull(customerEmails.customerId), eq(customerEmails.fromEmail, a))!;
}
const statusesOf = (f: InboxFilter) => (f === "auto" ? ["auto", "spam"] : f === "discarded" ? ["discarded"] : f === "unmatched" ? ["received"] : ["received", "sent"]);

/**
 * One conversation: its emails, oldest first (the newest page; `before` asks for the ones ahead of it). What they
 * wrote comes without the quoted thread; the whole email is one click away (readEmail). Opening it marks what was
 * unread as read, unless `peek`.
 */
export async function inboxThread(companyId: string, key: string, o: { filter: InboxFilter; before?: Date | null; peek?: boolean }) {
  const where = [eq(customerEmails.companyId, companyId), inConversation(key), inArray(customerEmails.status, statusesOf(o.filter))];
  if (o.before) where.push(lt(customerEmails.receivedAt, o.before));
  const got = await db.select({ e: customerEmails, by: staffName }).from(customerEmails).leftJoin(employees, eq(employees.id, customerEmails.byId))
    .where(and(...where)).orderBy(desc(customerEmails.receivedAt), desc(customerEmails.id)).limit(THREAD_PAGE + 1);
  const rows = got.slice(0, THREAD_PAGE).reverse();
  const ids = rows.map((r) => r.e.id);
  const files = ids.length ? await db.select().from(customerEmailFiles).where(inArray(customerEmailFiles.emailId, ids)) : [];
  const answered = new Set(ids.length
    ? (await db.select({ id: customerEmails.inReplyToId }).from(customerEmails).where(and(inArray(customerEmails.inReplyToId, ids), eq(customerEmails.status, "sent")))).map((r) => r.id)
    : []);
  const customerId = key.startsWith("c:") ? key.slice(2) : null;
  const [c] = customerId ? await db.select().from(customers).where(and(eq(customers.id, customerId), eq(customers.companyId, companyId))) : [];
  const theirs = [...rows].reverse().find((r) => r.e.direction === "in")?.e;
  const fresh = rows.filter((r) => r.e.direction === "in" && r.e.status === "received" && !r.e.readAt).map((r) => r.e.id);
  // The whole conversation is read once it's opened, the emails further back than this page too.
  if (!o.peek && !o.before && o.filter !== "auto" && o.filter !== "discarded") {
    await db.update(customerEmails).set({ readAt: new Date() })
      .where(and(eq(customerEmails.companyId, companyId), inConversation(key), eq(customerEmails.direction, "in"), eq(customerEmails.status, "received"), isNull(customerEmails.readAt)));
  }
  return {
    key, customer: c ? { id: c.id, name: customerName(c) } : null,
    name: c ? customerName(c) : theirs?.fromName || theirs?.fromEmail || key.slice(2),
    address: c ? null : key.slice(2),
    earlier: got.length > THREAD_PAGE,
    emails: rows.map(({ e, by }) => {
      const said = (e.reply ?? e.text ?? "").trim();
      const why = e.direction === "in" ? cantReply(e) : null;
      return {
        id: e.id, at: e.receivedAt, out: e.direction === "out", status: e.status, subject: e.subject,
        from: e.direction === "out" ? by ?? e.fromName ?? "The office" : e.fromName || e.fromEmail, fromEmail: e.direction === "out" ? null : e.fromEmail,
        to: e.direction === "out" ? e.toName || e.toAddress : null,
        said: said.length > SAID_MAX ? `${said.slice(0, SAID_MAX).trimEnd()}…` : said,
        // "Show full email" has more to show: the quoted thread, or the message as it was formatted.
        more: !!e.html || (e.text ?? "").trim().length > said.length || said.length > SAID_MAX,
        answers: e.answersSubject ? { subject: e.answersSubject, sentAt: e.answersSentAt } : null,
        // Pictures set inside the message aren't listed as files.
        files: files.filter((f) => f.emailId === e.id && !(f.contentId && /^image\//.test(f.contentType) && e.html?.toLowerCase().includes(`cid:${f.contentId.toLowerCase()}`)))
          .map((f) => ({ id: f.id, name: f.fileName, contentType: f.contentType, sizeBytes: f.sizeBytes })),
        unread: fresh.includes(e.id), answered: answered.has(e.id), canReply: e.direction === "in" && !why, why,
      };
    }),
  };
}

/** Marks an email they sent as not read yet, so it stays in Unread for later (or for someone else). */
export async function markUnread(companyId: string, id: string) {
  const e = await emailInCompany(companyId, id);
  if (e.direction !== "in") throw new HttpError(400, "That's an email the office sent");
  await db.update(customerEmails).set({ readAt: null }).where(eq(customerEmails.id, e.id));
  return { id: e.id };
}

/** The office says whose a sender's waiting emails are: all of them go to that customer's timeline. */
export async function assignConversation(companyId: string, key: string, customerId: string) {
  if (!key.startsWith("a:")) throw new HttpError(400, "That conversation already has a customer: move its emails one at a time");
  const [c] = await db.select().from(customers).where(and(eq(customers.id, customerId), eq(customers.companyId, companyId)));
  if (!c) throw new HttpError(400, "That customer wasn't found");
  const moved = await db.update(customerEmails).set({ customerId: c.id, matchedBy: "office" })
    .where(and(eq(customerEmails.companyId, companyId), inConversation(key), eq(customerEmails.status, "received"), eq(customerEmails.direction, "in"))).returning({ id: customerEmails.id });
  if (!moved.length) throw new HttpError(404, "That conversation wasn't found");
  return { key: `c:${c.id}`, moved: moved.length, customer: { id: c.id, name: customerName(c) } };
}

async function emailInCompany(companyId: string, id: string) {
  const [e] = /^[0-9a-f-]{36}$/i.test(id) ? await db.select().from(customerEmails).where(and(eq(customerEmails.id, id), eq(customerEmails.companyId, companyId))) : [];
  if (!e) throw new HttpError(404, "That email wasn't found");
  return e;
}

/**
 * The message as formatted, made safe to show: no scripts, forms or outside content, links opening in a new tab,
 * and the pictures set inside it swapped in from its files. The page shows it in a closed frame as well.
 */
export function cleanHtml(html: string, inline: Map<string, string>): string {
  return sanitizeHtml(html, {
    allowedTags: [...sanitizeHtml.defaults.allowedTags.filter((t) => t !== "iframe"), "img", "span", "font", "center", "u", "s", "small", "big", "h1", "h2"],
    allowedAttributes: {
      "*": ["style", "align", "valign", "width", "height", "bgcolor", "color", "dir"],
      a: ["href", "title", "target", "rel"], img: ["src", "alt", "title", "width", "height"], font: ["face", "size", "color"],
      table: ["border", "cellpadding", "cellspacing", "width", "align", "bgcolor"], td: ["colspan", "rowspan", "width", "align", "valign", "bgcolor"], th: ["colspan", "rowspan", "width", "align", "valign", "bgcolor"],
    },
    allowedSchemes: ["http", "https", "mailto", "tel"],
    allowedSchemesByTag: { img: ["cid", "data"] },
    allowedStyles: { "*": {
      color: [/^[#\w\s(),.%-]+$/], "background-color": [/^[#\w\s(),.%-]+$/], "text-align": [/^(left|right|center|justify)$/], "font-weight": [/^[\w\d]+$/], "font-style": [/^\w+$/],
      "text-decoration": [/^[\w\s-]+$/], "font-size": [/^[\d.]+(px|pt|em|rem|%)$/], "font-family": [/^[\w\s,'"-]+$/], "line-height": [/^[\d.]+(px|pt|em|%)?$/],
      margin: [/^[\d.\s]+(px|pt|em|%|auto)?(\s+[\d.]+(px|pt|em|%|auto)?){0,3}$/], padding: [/^[\d.\s]+(px|pt|em|%)?(\s+[\d.]+(px|pt|em|%)?){0,3}$/],
      border: [/^[\w\s#.,()%-]+$/], "border-left": [/^[\w\s#.,()%-]+$/], "border-collapse": [/^\w+$/], width: [/^[\d.]+(px|pt|em|%)$/], "max-width": [/^[\d.]+(px|pt|em|%)$/], "vertical-align": [/^[\w-]+$/],
    } },
    transformTags: {
      a: (tagName, attribs) => ({ tagName, attribs: { ...attribs, target: "_blank", rel: "noopener noreferrer nofollow" } }),
      img: (tagName, attribs): sanitizeHtml.Tag => {
        const src = attribs.src ?? "";
        const cid = /^cid:/i.test(src) ? inline.get(src.slice(4).trim().toLowerCase()) : null;
        // A picture from the web is never fetched: it would tell its sender the email was opened.
        if (cid) return { tagName, attribs: { ...attribs, src: cid } };
        return { tagName: "span", attribs: { style: "color:#888" }, text: attribs.alt ? `[picture: ${attribs.alt}]` : "[picture]" };
      },
    },
  });
}

/** Why this email can't be answered from Crewdesk, or null when it can. */
function cantReply(e: Row): string | null {
  if (e.direction !== "in") return "That's an email the office sent";
  if (e.status !== "received") return "Bring it back first: it was set aside";
  if (!e.customerId) return "Pick the customer first, so your answer and what they write back land on their timeline";
  if (!e.fromEmail.includes("@") || isUndeliverable(e.fromEmail)) return "That address can't get email";
  if (!emailTransport()) return "Email isn't set up on this server";
  return null;
}
const subjectFor = (e: Row, company: string) => {
  const theirs = e.subject.replace(/\s+/g, " ").trim();
  return (/^re:/i.test(theirs) ? theirs : theirs ? `Re: ${theirs}` : `Reply from ${company}`).slice(0, 300);
};

/** One email in full, marked read. `employeeId`: who is looking (their name signs an answer). */
export async function readEmail(companyId: string, id: string, employeeId?: string) {
  const e = await emailInCompany(companyId, id);
  const files = await db.select().from(customerEmailFiles).where(eq(customerEmailFiles.emailId, e.id));
  const [c] = e.customerId ? await db.select().from(customers).where(eq(customers.id, e.customerId)) : [];
  let html: string | null = null;
  if (e.html) {
    const inline = new Map<string, string>();
    let used = 0;
    for (const f of files) {
      if (!f.contentId || !/^image\/(png|jpe?g|gif|webp)$/.test(f.contentType) || used + f.sizeBytes > MAX_INLINE) continue;
      try { inline.set(f.contentId.toLowerCase(), `data:${f.contentType};base64,${(await storage.get(f.storageKey)).toString("base64")}`); used += f.sizeBytes; } catch { /* shown as a file instead */ }
    }
    html = cleanHtml(e.html, inline);
  }
  if (!e.readAt) await db.update(customerEmails).set({ readAt: new Date() }).where(eq(customerEmails.id, e.id));

  const out = e.direction === "out";
  // An email they sent: the answers that went out from Crewdesk, and what a new answer would look like.
  const sent = out ? [] : await db.select({ e: customerEmails, by: staffName }).from(customerEmails).leftJoin(employees, eq(employees.id, customerEmails.byId))
    .where(and(eq(customerEmails.inReplyToId, e.id), eq(customerEmails.status, "sent"))).orderBy(asc(customerEmails.receivedAt));
  const counts = await fileCounts(sent.map((r) => r.e.id));
  let compose = null;
  if (!out) {
    const [co] = await db.select({ name: companies.name, phone: companies.phone, email: companies.email, r: companies.emailReplies }).from(companies).where(eq(companies.id, companyId));
    const [me] = employeeId ? await db.select({ n: staffName }).from(employees).where(and(eq(employees.id, employeeId), eq(employees.companyId, companyId))) : [];
    const why = cantReply(e);
    compose = {
      can: !why, why, to: e.fromEmail, subject: subjectFor(e, co?.name ?? ""),
      signature: [me?.n, co?.name, co?.phone].filter(Boolean).join("\n"),
      // Whether what they write back comes into Crewdesk, or goes to the office address.
      comesBack: (await cachedSettings(companyId)).on,
      // Whether the office inbox gets its copy of the answer.
      copied: !!officeCopy(co?.email ?? null, settingsOf(co?.r), e.fromEmail),
      // Whether the address that wrote is one on this customer's file (anyone can answer an email passed on to them).
      onFile: !!e.customerId && (await customersWithEmail(companyId, e.fromEmail)).includes(e.customerId),
    };
  }
  // An answer the office sent: who sent it, and the email it answers.
  const [by] = out && e.byId ? await db.select({ n: staffName }).from(employees).where(eq(employees.id, e.byId)) : [];
  const [parent] = out && e.inReplyToId ? await db.select().from(customerEmails).where(and(eq(customerEmails.id, e.inReplyToId), eq(customerEmails.companyId, companyId))) : [];
  return {
    id: e.id, at: e.receivedAt, direction: e.direction as "in" | "out", fromEmail: e.fromEmail, fromName: e.fromName, toAddress: e.toAddress, toName: e.toName, subject: e.subject, status: e.status, matchedBy: e.matchedBy,
    reply: e.reply, text: e.text, html, answers: e.answersSubject ? { subject: e.answersSubject, sentAt: e.answersSentAt } : null, forwardedAt: e.forwardedAt,
    customer: c ? { id: c.id, name: customerName(c) } : null,
    // Pictures shown inside the message aren't listed again.
    files: files.filter((f) => !(f.contentId && html?.includes("data:") && /^image\//.test(f.contentType) && f.sizeBytes <= MAX_INLINE)).map((f) => ({ id: f.id, name: f.fileName, contentType: f.contentType, sizeBytes: f.sizeBytes })),
    replies: sent.map(({ e: r, by: who }) => ({ id: r.id, at: r.receivedAt, by: who ?? r.fromName, said: preview(r, 2000), files: counts.find((x) => x.id === r.id)?.n ?? 0 })),
    compose,
    sentBy: out ? by?.n ?? e.fromName : null,
    inReplyTo: parent ? { id: parent.id, from: parent.fromName || parent.fromEmail, at: parent.receivedAt } : null,
  };
}

/* ── Answering ── */

const REPLY_MAX = 20_000;
const REPLY_FILES = 5;
const REPLY_FILES_TOTAL = 15 * 1024 * 1024;
/** Kinds of file mail services turn away. */
const NOT_SENDABLE = /\.(exe|bat|cmd|com|scr|pif|js|jse|vbs|vbe|wsf|msi|jar|ps1|lnk|dll|hta|cpl|reg)$/i;
const MESSAGE_ID = /^<[^<>\s]{1,300}>$/;

/** The office address an answer is copied to (unseen by the customer), while copies are on and it isn't the one being written to. */
function officeCopy(companyEmail: string | null, settings: ReturnType<typeof settingsOf>, to: string): string | null {
  const office = companyEmail?.trim().toLowerCase() || null;
  return settings.forward && office && office !== to.toLowerCase() && !(settings.domain && office.endsWith(`@${settings.domain}`)) ? office : null;
}

/** Why an email didn't go, in plain words where the cause is a common one. */
function whyNotSent(err: unknown): string {
  const e = err as { code?: string; message?: string };
  const all = `${e.code ?? ""} ${e.message ?? ""}`;
  if (/ECONNREFUSED|ECONNRESET|ETIMEDOUT|ENOTFOUND|EAI_AGAIN|ECONNECTION|ESOCKET|EDNS|Greeting never received/.test(all)) return "the mail service couldn't be reached. Nothing was sent: try again in a minute.";
  if (e.code === "EAUTH") return "the mail service refused Crewdesk's sign-in. Nothing was sent: check the email setup.";
  if (e.code === "EENVELOPE") return "the mail service wouldn't take that address. Nothing was sent.";
  return (e.message || "the mail service gave an error").slice(0, 200);
}

/**
 * The office answers an email from Crewdesk. It goes to whoever wrote (not the customer's address on file: the
 * person who wrote is the one being answered), under their subject, with their words quoted beneath, and is kept
 * on the timeline once it has gone. One that doesn't go isn't kept: the office is told, and can send it again.
 */
export async function sendReply(companyId: string, id: string, employeeId: string, o: { body: string; files?: { name: string; contentType: string; data: Buffer }[] }) {
  const e = await emailInCompany(companyId, id);
  const why = cantReply(e);
  if (why) throw new HttpError(400, why);
  const body = o.body.replace(/\r\n?/g, "\n").trim();
  if (!body) throw new HttpError(400, "Write your reply first");
  if (body.length > REPLY_MAX) throw new HttpError(400, `That's too long for one email (${REPLY_MAX.toLocaleString("en-US")} characters at most)`);
  const files = (o.files ?? []).filter((f) => f.data.length > 0);
  if (files.length > REPLY_FILES) throw new HttpError(400, `Up to ${REPLY_FILES} files can go with a reply`);
  if (files.reduce((n, f) => n + f.data.length, 0) > REPLY_FILES_TOTAL) throw new HttpError(400, "Those files are over 15 MB together");
  const bad = files.find((f) => NOT_SENDABLE.test(f.name));
  if (bad) throw new HttpError(400, `${bad.name} is a kind of file that can't be emailed`);

  const [co] = await db.select().from(companies).where(eq(companies.id, companyId));
  const [me] = await db.select({ n: staffName }).from(employees).where(and(eq(employees.id, employeeId), eq(employees.companyId, companyId)));
  const settings = settingsOf(co.emailReplies);
  const subject = subjectFor(e, co.name);
  const them = e.fromName || e.fromEmail;
  const theirs = (e.reply ?? e.text ?? "").trim().slice(0, 8000);
  const on = e.receivedAt.toLocaleDateString("en-US", { weekday: "short", month: "short", day: "numeric", year: "numeric", timeZone: co.timezone || "America/Chicago" });
  const intro = `On ${on}, ${them} wrote:`;
  const text = theirs ? `${body}\n\n${intro}\n${theirs.split("\n").map((l) => `> ${l}`).join("\n")}` : body;
  const html = `<div style="font-family:system-ui,-apple-system,'Segoe UI',sans-serif;font-size:15px;line-height:1.5;color:#1c2330"><div style="white-space:pre-wrap">${esc(body)}</div>`
    + (theirs ? `<br><div style="color:#667085">${esc(intro)}</div><blockquote style="margin:6px 0 0 4px;padding-left:10px;border-left:3px solid #d0d5dd;color:#667085;white-space:pre-wrap">${esc(theirs)}</blockquote>` : "") + "</div>";
  // Threaded under their email in their mail app.
  const mid = MESSAGE_ID.test(e.messageId ?? "") ? e.messageId! : null;
  const refs = [...new Set([...(e.refs ?? "").split(/\s+/).filter((r) => MESSAGE_ID.test(r)).slice(-20), ...(mid ? [mid] : [])])];
  // The office inbox keeps its copy of the conversation: the answer goes there too, unseen by the customer.
  const copy = officeCopy(co.email, settings, e.fromEmail);

  const [row] = await db.insert(customerEmails).values({
    companyId, customerId: e.customerId, direction: "out", status: "sending", byId: employeeId, inReplyToId: e.id,
    fromEmail: co.email?.trim().toLowerCase() ?? "", fromName: me?.n ?? null, toAddress: e.fromEmail, toName: e.fromName, subject, reply: body, text, readAt: new Date(),
  }).returning();
  try {
    await emailTransport()!.send({
      to: e.fromEmail, subject, text, html, fromName: co.name, replyTo: co.email ?? undefined, bcc: copy ? [copy] : undefined,
      headers: mid ? { "In-Reply-To": mid, References: refs.join(" ") } : undefined,
      attachments: files.length ? files.map((f) => ({ filename: f.name, content: f.data, contentType: f.contentType })) : undefined,
      // Tracked for the customer: it gets a reply address of its own, so their next answer comes back as well.
      track: { companyId, customerId: e.customerId, keepBody: true },
    });
  } catch (err) {
    await db.delete(customerEmails).where(eq(customerEmails.id, row.id));
    throw new HttpError(502, `The email didn't go: ${whyNotSent(err)}`);
  }
  for (const f of files) {
    try {
      const fileId = randomUUID();
      const key = `email-out/${companyId}/${row.id}/${fileId}`;
      await storage.put(key, f.data);
      await db.insert(customerEmailFiles).values({ id: fileId, companyId, emailId: row.id, fileName: f.name, contentType: f.contentType, sizeBytes: f.data.length, storageKey: key });
    } catch (err) { console.error("A sent reply's file couldn't be kept:", (err as Error).message); }
  }
  await db.update(customerEmails).set({ status: "sent", receivedAt: new Date(), forwardedAt: copy ? new Date() : null }).where(eq(customerEmails.id, row.id));
  if (!e.readAt) await db.update(customerEmails).set({ readAt: new Date() }).where(eq(customerEmails.id, e.id));
  return { id: row.id, to: e.fromEmail };
}

export async function emailFile(companyId: string, id: string, fileId: string) {
  const e = await emailInCompany(companyId, id);
  const [f] = /^[0-9a-f-]{36}$/i.test(fileId) ? await db.select().from(customerEmailFiles).where(and(eq(customerEmailFiles.id, fileId), eq(customerEmailFiles.emailId, e.id))) : [];
  if (!f) throw new HttpError(404, "That file wasn't found");
  return { name: f.fileName, contentType: f.contentType, data: await storage.get(f.storageKey) };
}

/** The office says whose an email is (or changes its mind). */
export async function assignEmail(companyId: string, id: string, customerId: string) {
  const e = await emailInCompany(companyId, id);
  const [c] = await db.select().from(customers).where(and(eq(customers.id, customerId), eq(customers.companyId, companyId)));
  if (!c) throw new HttpError(400, "That customer wasn't found");
  if (e.direction !== "in") throw new HttpError(400, "That's an email the office sent: move the email it answers");
  await db.update(customerEmails).set({ customerId: c.id, matchedBy: "office", status: "received" }).where(eq(customerEmails.id, e.id));
  // The answers sent to it go with it.
  await db.update(customerEmails).set({ customerId: c.id }).where(and(eq(customerEmails.inReplyToId, e.id), eq(customerEmails.direction, "out")));
  return { id: e.id, customer: { id: c.id, name: customerName(c) } };
}

/** Sets an email aside ("discarded"), or brings one back ("received": also for an out-of-office that a person did write). */
export async function setEmailStatus(companyId: string, id: string, status: "discarded" | "received") {
  const e = await emailInCompany(companyId, id);
  if (e.direction !== "in") throw new HttpError(400, "That's an email the office sent");
  await db.update(customerEmails).set({ status }).where(eq(customerEmails.id, e.id));
  return { id: e.id, status };
}
