import { randomBytes, randomUUID } from "node:crypto";
import { and, desc, eq, inArray, isNull, lt, sql } from "drizzle-orm";
import sanitizeHtml from "sanitize-html";
import { customerName } from "@crewdesk/shared";
import { db } from "../db";
import { companies, customerContacts, customerEmailFiles, customerEmails, customers, emailLog, properties, propertyAssignments, propertyContacts } from "../db/schema";
import { emailTransport, PUBLIC_API_URL, WEB_URL } from "./channels";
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

/** A customer's received emails, for their timeline. */
export async function emailsForTimeline(customerId: string, limit: number) {
  const rows = await db.select().from(customerEmails).where(and(eq(customerEmails.customerId, customerId), eq(customerEmails.status, "received"))).orderBy(desc(customerEmails.receivedAt)).limit(limit);
  const counts = rows.length ? await db.select({ id: customerEmailFiles.emailId, n: sql<number>`count(*) filter (where ${customerEmailFiles.contentId} is null)::int` }).from(customerEmailFiles).where(inArray(customerEmailFiles.emailId, rows.map((r) => r.id))).groupBy(customerEmailFiles.emailId) : [];
  return rows.map((r) => ({ id: r.id, at: r.receivedAt, from: r.fromName || r.fromEmail, subject: r.subject, said: preview(r), more: (r.text ?? "").trim().length > (r.reply ?? r.text ?? "").trim().length || !!r.html, files: counts.find((c) => c.id === r.id)?.n ?? 0, answers: r.answersSubject, unread: !r.readAt }));
}

/** The list for the office: the ones with no customer yet, or all the recent ones. */
export async function listEmails(companyId: string, o: { which: "unmatched" | "all" | "auto" | "discarded"; before?: Date | null; limit?: number }) {
  const where = [eq(customerEmails.companyId, companyId)];
  if (o.which === "unmatched") where.push(eq(customerEmails.status, "received"), isNull(customerEmails.customerId));
  else if (o.which === "all") where.push(eq(customerEmails.status, "received"));
  else if (o.which === "auto") where.push(inArray(customerEmails.status, ["auto", "spam"]));
  else where.push(eq(customerEmails.status, "discarded"));
  if (o.before) where.push(lt(customerEmails.receivedAt, o.before));
  const rows = await db.select({ e: customerEmails, c: customers }).from(customerEmails).leftJoin(customers, eq(customers.id, customerEmails.customerId))
    .where(and(...where)).orderBy(desc(customerEmails.receivedAt)).limit(Math.min(o.limit ?? 50, 100));
  return rows.map(({ e, c }) => ({
    id: e.id, at: e.receivedAt, fromEmail: e.fromEmail, fromName: e.fromName, subject: e.subject, said: preview(e, 240), status: e.status, matchedBy: e.matchedBy,
    answers: e.answersSubject, unread: !e.readAt, customer: c ? { id: c.id, name: customerName(c) } : null,
  }));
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

/** One email in full, marked read. */
export async function readEmail(companyId: string, id: string, byRead = true) {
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
  if (byRead && !e.readAt) await db.update(customerEmails).set({ readAt: new Date() }).where(eq(customerEmails.id, e.id));
  return {
    id: e.id, at: e.receivedAt, fromEmail: e.fromEmail, fromName: e.fromName, toAddress: e.toAddress, subject: e.subject, status: e.status, matchedBy: e.matchedBy,
    reply: e.reply, text: e.text, html, answers: e.answersSubject ? { subject: e.answersSubject, sentAt: e.answersSentAt } : null, forwardedAt: e.forwardedAt,
    customer: c ? { id: c.id, name: customerName(c) } : null,
    // Pictures shown inside the message aren't listed again.
    files: files.filter((f) => !(f.contentId && html?.includes("data:") && /^image\//.test(f.contentType) && f.sizeBytes <= MAX_INLINE)).map((f) => ({ id: f.id, name: f.fileName, contentType: f.contentType, sizeBytes: f.sizeBytes })),
  };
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
  await db.update(customerEmails).set({ customerId: c.id, matchedBy: "office", status: "received" }).where(eq(customerEmails.id, e.id));
  return { id: e.id, customer: { id: c.id, name: customerName(c) } };
}

/** Sets an email aside ("discarded"), or brings one back ("received": also for an out-of-office that a person did write). */
export async function setEmailStatus(companyId: string, id: string, status: "discarded" | "received") {
  const e = await emailInCompany(companyId, id);
  await db.update(customerEmails).set({ status }).where(eq(customerEmails.id, e.id));
  return { id: e.id, status };
}
