import { createHash, randomBytes, randomUUID } from "node:crypto";
import { and, asc, desc, eq, gte, inArray, isNotNull, isNull, lt, sql } from "drizzle-orm";
import sanitizeHtml from "sanitize-html";
import { customerName, formatPhone } from "@crewdesk/shared";
import { db } from "../db";
import { companies, customerContacts, customerEmailFiles, customerEmails, customerMessageRecipients, customers, emailLog, employees, officeMailLeftOut, properties, propertyAssignments, propertyContacts } from "../db/schema";
import { emailTransport, isUndeliverable, OWN_MAIL_HEADER, PUBLIC_API_URL, sendingAddress, WEB_URL } from "./channels";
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
 * A new email to a customer starts here as well ("New email" in the inbox): one person writing to one customer, sent
 * and kept the same way. An answer the office writes in its own mail app instead is kept too, when a copy of it (a
 * Bcc) reaches "sent-<secret>@<the reply domain>": it's filed with the customer it went to, under the email it answers.
 *
 * Emails customers write to the office address on their own come in too, once the office mailbox forwards its mail
 * to "office-<secret>@<the reply domain>". Of that mail only what a customer sent is kept (by the sender's address): the
 * rest stays in the office mailbox alone, with a line here saying who it was from. Crewdesk's own emails coming back
 * round are dropped, and an email the office or a staff member passes on by hand is filed under whoever wrote it.
 *
 * The emails Crewdesk makes and sends about a customer's account (an invoice, an estimate, a reminder, a receipt, a
 * notice: SENT_KINDS) are kept in the conversation too, as they went, so both sides are in one place. They don't list a conversation or
 * move it up on their own (see inboxList).
 */

export type ReplySettings = {
  on: boolean; domain: string | null; forward: boolean; lastAt: string | null;
  /** Mail forwarded from the office mailbox is taken in; what happens to senders no customer has; when any last came. */
  office: boolean; officeUnknown: "leave" | "hold"; officeLastAt: string | null;
  /** While an admin has asked to watch for a mailbox's confirmation of its forwarding: until when. */
  officeWatchUntil: string | null;
  /** Answers the office sends from its own mail app are kept, when a copy reaches the "sent" address; when one last did. */
  sent: boolean; sentLastAt: string | null;
};
/** The mailbox name, on the reply domain, that the office mailbox forwards to. */
const OFFICE_BOX = "office";
/** The mailbox name, on the reply domain, that the office puts in Bcc on what it sends from its own mail app. */
const SENT_BOX = "sent";
const LEFT_OUT_DAYS = 30;
/** How long Crewdesk watches for a confirmation once an admin asks it to. */
export const OFFICE_WATCH_MS = 2 * 3_600_000;
/** How many confirmations are kept to show at once. */
const OFFICE_NOTES = 5;
type Stored = NonNullable<typeof companies.$inferSelect.emailReplies>;
/** The confirmations waiting to be acted on, newest first (one kept the old way counts too). */
const notesOf = (s: Stored | null | undefined) => s?.officeNotes ?? (s?.officeNote ? [s.officeNote] : []);

const DOMAIN = /^(?=.{4,253}$)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,24}$/;
const CODE = /^[0-9a-f]{32}$/;
const MAX_TEXT = 500_000;
const MAX_HTML = 2_000_000;
const MAX_FILE = 15 * 1024 * 1024;
const MAX_FILES_TOTAL = 30 * 1024 * 1024;
const MAX_FILES = 25;
/** Pictures set inside the message are shown with it up to this much; past it they're listed as files only. */
const MAX_INLINE = 4 * 1024 * 1024;

const settingsOf = (s: Stored | null | undefined): ReplySettings => ({
  on: !!s?.on && !!s?.domain, domain: s?.domain ?? null, forward: s?.forward !== false, lastAt: s?.lastAt ?? null,
  office: !!s?.office && !!s?.domain, officeUnknown: s?.officeUnknown === "hold" ? "hold" : "leave", officeLastAt: s?.officeLastAt ?? null,
  officeWatchUntil: s?.officeWatchUntil && Date.parse(s.officeWatchUntil) > Date.now() ? s.officeWatchUntil : null,
  sent: !!s?.sent && !!s?.domain, sentLastAt: s?.sentLastAt ?? null,
});
/**
 * The address the office mailbox forwards its mail to. Its middle part comes from the company's secret receiving
 * address, so nobody outside can write to it: the reply domain is on every customer email, and what arrives here is
 * trusted as having passed through the office mailbox (and its spam filter) first.
 */
const officeAddressOf = (domain: string | null, token: string | null | undefined) => (domain && token
  ? `${OFFICE_BOX}-${createHash("sha256").update(`office-mail:${token}`).digest("hex").slice(0, 10)}@${domain}` : null);
/**
 * The address a copy of the office's own answers goes to (in Bcc). An email that arrives there from the office's
 * address, or a staff member's, is believed to be the office's, so it is as secret as the one above, and separate
 * from it: this one can end up in a Cc by mistake, where the customer would see it, and then it alone is changed
 * (`salt`). It takes nothing but what the office sent, so knowing it doesn't let anyone write in as a customer.
 */
const sentAddressOf = (domain: string | null, token: string | null | undefined, salt?: string | null) => (domain && token
  ? `${SENT_BOX}-${createHash("sha256").update(`sent-mail:${token}:${salt ?? ""}`).digest("hex").slice(0, 10)}@${domain}` : null);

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
  const [n] = await db.select({ n: sql<number>`count(*)::int` }).from(customerEmails).where(and(eq(customerEmails.companyId, companyId), eq(customerEmails.status, "received"), isNull(customerEmails.customerId), isNull(customerEmails.trashedAt)));
  const s = settingsOf(c.r);
  // The week's forwarded mail: how much was taken in, and how much was left in the office mailbox alone.
  const week = new Date(Date.now() - 7 * 86_400_000);
  const [taken] = await db.select({ n: sql<number>`count(*)::int` }).from(customerEmails).where(and(eq(customerEmails.companyId, companyId), inArray(customerEmails.via, ["office", "forward"]), gte(customerEmails.createdAt, week)));
  const [sent] = await db.select({ n: sql<number>`count(*)::int` }).from(customerEmails).where(and(eq(customerEmails.companyId, companyId), eq(customerEmails.via, "mailapp"), gte(customerEmails.createdAt, week)));
  // Left out: what the mailbox forwarded that isn't a customer's, and (counted apart) copies of the office's own that couldn't be filed.
  const ofSent = sql`${officeMailLeftOut.why} in ('sent', 'sent-many', 'sender')`;
  const [left] = await db.select({ n: sql<number>`(count(*) filter (where not ${ofSent}))::int`, sent: sql<number>`(count(*) filter (where ${ofSent}))::int` }).from(officeMailLeftOut)
    .where(and(eq(officeMailLeftOut.companyId, companyId), gte(officeMailLeftOut.at, week)));
  return {
    ...s, officeEmail: c.email?.trim() || null, hookAddress: hookAddress(token!), emailReady: !!emailTransport(), unmatched: n?.n ?? 0,
    officeAddress: officeAddressOf(s.domain, token), officeNote: notesOf(c.r)[0] ?? null, officeNotes: notesOf(c.r), officeWeek: { taken: taken?.n ?? 0, sent: sent?.n ?? 0, leftOut: left?.n ?? 0, sentLeftOut: left?.sent ?? 0 },
    sentAddress: sentAddressOf(s.domain, token, c.r?.sentSalt), sentShown: c.r?.sentShown ?? null,
  };
}

/** Forwarded mail that wasn't taken in, newest first: who it was from and its subject (the email itself is in the office mailbox). */
export async function officeLeftOut(companyId: string) {
  const rows = await db.select().from(officeMailLeftOut).where(and(eq(officeMailLeftOut.companyId, companyId), gte(officeMailLeftOut.at, new Date(Date.now() - LEFT_OUT_DAYS * 86_400_000))))
    .orderBy(desc(officeMailLeftOut.at)).limit(50);
  return rows.map((r) => ({ id: r.id, at: r.at, from: r.fromEmail, name: r.fromName, to: r.toEmail, subject: r.subject, why: r.why }));
}

export async function saveReplySettings(companyId: string, patch: {
  on?: boolean; domain?: string | null; forward?: boolean; office?: boolean; officeUnknown?: "leave" | "hold"; clearOfficeNote?: boolean;
  /** Watch for a mailbox's confirmation for the next while (true), or stop (false). */ watchOffice?: boolean;
  sent?: boolean; /** The "sent" address got out: make a new one (the old one stops working). */ newSentAddress?: boolean; clearSentShown?: boolean;
}) {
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
  const office = patch.office ?? (c?.r?.office ?? false);
  const sent = patch.sent ?? (c?.r?.sent ?? false);
  if ((patch.on || patch.office || patch.sent) && !domain) throw new HttpError(400, "Enter the reply domain before turning this on");
  const next: Stored = {
    ...(c?.r ?? {}), on: on && !!domain, domain, forward: patch.forward ?? now.forward,
    office: office && !!domain, officeUnknown: patch.officeUnknown ?? now.officeUnknown,
    ...(patch.clearOfficeNote ? { officeNote: null, officeNotes: [] } : {}),
    ...(patch.watchOffice !== undefined ? { officeWatchUntil: patch.watchOffice ? new Date(Date.now() + OFFICE_WATCH_MS).toISOString() : null } : {}),
    sent: sent && !!domain,
    ...(patch.newSentAddress ? { sentSalt: randomBytes(9).toString("base64url"), sentShown: null } : patch.clearSentShown ? { sentShown: null } : {}),
  };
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
  To?: string; Cc?: string; ToFull?: { Email?: string; Name?: string; MailboxHash?: string }[]; CcFull?: { Email?: string; Name?: string; MailboxHash?: string }[]; BccFull?: { Email?: string; MailboxHash?: string }[];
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

/**
 * An answer no person wrote: an out-of-office, a "couldn't be delivered", a list mailing. `forwarded`: it came by
 * way of a mailbox that forwards its mail, which may say so with the same header an automatic answer uses.
 */
export function isAutomatic(m: Incoming, from: string, forwarded = false): boolean {
  const auto = header(m, "auto-submitted").toLowerCase();
  if (auto && !auto.startsWith("no") && !(forwarded && auto.startsWith("auto-forwarded"))) return true;
  if (header(m, "x-autoreply") || header(m, "x-autorespond") || header(m, "x-failed-recipients")) return true;
  if (/^(bulk|junk|auto_reply|list)$/i.test(header(m, "precedence").trim())) return true;
  if (/^(mailer-daemon|postmaster|no-?reply|do-?not-?reply|bounces?)([+.-][^@]*)?@/i.test(from)) return true;
  if (/multipart\/report/i.test(header(m, "content-type"))) return true;
  return /^\s*(auto(matic)?[ -]?(reply|response)|out of (the )?office|undeliverable|delivery (status notification|failure)|mail delivery (failed|subsystem)|returned mail|failure notice)\b/i.test(str(m.Subject));
}
/** A mailing sent to many (a newsletter, a store's offers): it says how to get off its list. */
const isMailing = (m: Incoming) => !!(header(m, "list-unsubscribe") || header(m, "list-id"));
/**
 * The mail service's checks said so: its spam filter, or the sender's own domain disowning the message.
 * `forwarded`: a mailbox passed it on, so the server it came from was never going to be the sender's own.
 */
function looksLikeSpam(m: Incoming, forwarded = false): boolean {
  if (/^\s*yes\b/i.test(header(m, "x-spam-status"))) return true;
  // "Fail" (not "softfail"): the domain in the sender's address says this server may not send for it.
  if (!forwarded && /^\s*fail\b/i.test(header(m, "received-spf"))) return true;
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

/* ── Mail the office mailbox forwards ── */

/** Whether it was sent (or forwarded, or copied) to this address of ours on the reply domain. */
function addressedTo(m: Incoming, address: string | null): boolean {
  if (!address) return false;
  return [str(m.OriginalRecipient), ...[...(m.ToFull ?? []), ...(m.CcFull ?? []), ...(m.BccFull ?? [])].map((t) => str(t?.Email)), ...str(m.To).split(",")].some((a) => addressIn(a) === address);
}
/** Whether the address is where the people the email went to can see it: in To or Cc, not Bcc. */
const shownTo = (m: Incoming, address: string) => [...[...(m.ToFull ?? []), ...(m.CcFull ?? [])].map((t) => str(t?.Email)), ...str(m.To).split(","), ...str(m.Cc).split(",")].some((a) => addressIn(a) === address);

type Recipient = { email: string; name: string | null };
/** Who an email went to (To and Cc), leaving out the company's own: `own` addresses, anything on the reply domain, and its staff's sign-ins. */
async function outsideRecipients(m: Incoming, companyId: string, own: string[], domain: string | null): Promise<Recipient[]> {
  const seen = new Map<string, string | null>();
  for (const t of [...(m.ToFull ?? []), ...(m.CcFull ?? [])]) {
    const e = addressIn(str(t?.Email));
    if (e.includes("@") && !seen.has(e)) seen.set(e, str(t?.Name).trim().slice(0, 200) || null);
  }
  if (!seen.size) for (const a of [...str(m.To).split(","), ...str(m.Cc).split(",")]) { const e = addressIn(a); if (e.includes("@") && !seen.has(e)) seen.set(e, null); }
  const list = [...seen].filter(([e]) => e.length <= 320 && !own.includes(e) && !(domain && e.endsWith(`@${domain}`))).slice(0, 20);
  if (!list.length) return [];
  const staff = new Set((await db.select({ e: sql<string>`lower(${employees.email})` }).from(employees)
    .where(and(eq(employees.companyId, companyId), eq(employees.status, "active"), inArray(sql`lower(${employees.email})`, list.map(([e]) => e))))).map((r) => r.e));
  return list.filter(([e]) => !staff.has(e)).map(([email, name]) => ({ email, name }));
}

/** The office mailbox's provider asking for the forwarding to be confirmed (Gmail emails a code and a link to the address being forwarded to). */
const GMAIL_CHECK = "forwarding-noreply@google.com";
const asksToConfirmForwarding = (s: string) => /forward/i.test(s) && /\b(confirm|verif|code\b)/i.test(s);
/**
 * Another provider's confirmation, known by what it says: its subject, or, while an admin is watching for one, the
 * start of the email too (some providers' subject only says "Verification code").
 */
const looksLikeForwardingCheck = (subject: string, text: string, watching: boolean) =>
  (/forward/i.test(subject) && /\b(confirm|verif)/i.test(subject)) || (watching && asksToConfirmForwarding(`${subject}\n${text.slice(0, 3000)}`));

/** One of this server's own emails coming back round: its mark is still on it, or it's the office's copy of a reply (which links back here). */
function carriesOurMark(m: Incoming, text: string): boolean {
  if (header(m, OWN_MAIL_HEADER.toLowerCase())) return true;
  return text.includes(`${WEB_URL}/email-replies?open=`) || (text.includes(`${WEB_URL}/customers/`) && text.includes("?email="));
}

const FWD_SUBJECT = /^\s*(?:fwd?|fw)\s*:\s*/i;
const FWD_MARK = /^\s*(?:-{2,}\s*(?:forwarded message|original message)\s*-{2,}|begin forwarded message:?|_{10,})\s*$/i;
const ADDRESS = /[^\s<>"'()[\],;:]+@[^\s<>"'()[\],;:]+\.[a-z]{2,24}/i;

/**
 * An email someone passed on ("Fwd:"), opened up: who wrote the one inside, its subject, and what it said. Mail
 * apps set the original under a few header lines ("From: … / Date: … / Subject: … / To: …"); the first such block
 * that isn't quoted is the email that was passed on. Null when this isn't a forward, or the block names no address.
 */
export function unwrapForward(subject: string, text: string): { from: string; name: string | null; subject: string | null; body: string } | null {
  const lines = text.replace(/\r\n?/g, "\n").split("\n");
  const tidy = (l: string) => l.replace(/\*/g, "").trim();
  for (let i = 0; i < lines.length && i < 600; i++) {
    const first = tidy(lines[i]).match(/^From:\s*(.+)$/i);
    if (!first) continue;
    // A forward says so: in its subject, or on a line just above the block.
    if (!FWD_SUBJECT.test(subject) && !lines.slice(Math.max(0, i - 3), i).some((l) => FWD_MARK.test(l))) continue;
    const block: string[] = [];
    let end = i + 1;
    while (end < lines.length && tidy(lines[end]) !== "" && end - i < 12) block.push(tidy(lines[end++]));
    if (!block.some((l) => /^(sent|date|subject|to):/i.test(l))) continue;
    const from = (first[1].match(/<([^<>\s]+@[^<>\s]+)>/)?.[1] ?? first[1].match(/\[mailto:([^\]\s]+@[^\]\s]+)\]/i)?.[1] ?? first[1].match(ADDRESS)?.[0] ?? "").toLowerCase();
    if (!from) return null;
    const name = first[1].replace(/<[^>]*>|\[mailto:[^\]]*\]/gi, "").replace(/["']/g, "").trim();
    const inner = block.find((l) => /^subject:/i.test(l))?.replace(/^subject:\s*/i, "").trim();
    return { from: from.slice(0, 320), name: name && name.toLowerCase() !== from ? name.slice(0, 200) : null, subject: inner ? inner.slice(0, 300) : null, body: lines.slice(end).join("\n").trim() };
  }
  return null;
}

/** Notes an email that wasn't taken in: who sent it and its subject (and, for one the office sent, who it went to), nothing else. */
async function leaveOut(companyId: string, why: "unknown" | "list" | "spam" | "sent" | "sent-many" | "sender", from: string, fromName: string | null, subject: string, to: string | null = null) {
  await db.insert(officeMailLeftOut).values({ companyId, fromEmail: from || "unknown", fromName, subject, why, toEmail: to });
  await db.delete(officeMailLeftOut).where(and(eq(officeMailLeftOut.companyId, companyId), lt(officeMailLeftOut.at, new Date(Date.now() - LEFT_OUT_DAYS * 86_400_000))));
}

/**
 * When it came in. The email's own date is the sender's clock, so it's believed only when it's about now (a
 * delivery tried again a few hours later keeps its place on the timeline).
 */
function whenOf(m: Incoming): Date {
  const stamped = m.Date ? Date.parse(m.Date) : NaN;
  return stamped <= Date.now() && stamped > Date.now() - 36 * 3_600_000 ? new Date(stamped) : new Date();
}

/** An email's files, encrypted like every upload. One that can't be kept doesn't lose the email. */
async function keepFiles(companyId: string, emailId: string, m: Incoming) {
  let total = 0;
  const files: { name: string; type: string; data: Buffer }[] = [];
  for (const a of (m.Attachments ?? []).slice(0, MAX_FILES)) {
    try {
      const data = Buffer.from(str(a?.Content), "base64");
      if (!data.length || data.length > MAX_FILE || total + data.length > MAX_FILES_TOTAL) continue;
      total += data.length;
      const fileId = randomUUID();
      const key = `email-in/${companyId}/${emailId}/${fileId}`;
      await storage.put(key, data);
      const name = (str(a?.Name).replace(/[\\/\u0000-\u001f]/g, "_").trim() || "file").slice(0, 200);
      const type = /^[\w.+-]+\/[\w.+-]+$/.test(str(a?.ContentType).split(";")[0].trim()) ? str(a?.ContentType).split(";")[0].trim().toLowerCase() : "application/octet-stream";
      await db.insert(customerEmailFiles).values({ id: fileId, companyId, emailId, fileName: name, contentType: type, sizeBytes: data.length, contentId: str(a?.ContentID).replace(/^<|>$/g, "").trim() || null, storageKey: key });
      files.push({ name, type, data });
    } catch (e) { console.error("An email's file couldn't be kept:", (e as Error).message); }
  }
  return files;
}

const UUID = "[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}";
/** The email one of the office's copies is about: the copy links to it, and a mail app quotes the copy under the answer. */
const LINKED = new RegExp(`${WEB_URL.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}/(?:customers/${UUID}\\?email=|email-replies\\?open=)(${UUID})`, "i");

/** A subject that says the email is an answer ("Re:", and what other mail apps put), and the subject under it. */
const ANSWER_SUBJECT = /^\s*(re|aw|sv|antw)\s*:/i;
const bareSubject = (s: string) => s.replace(/^(\s*(re|aw|sv|antw)\s*:)+/i, "").replace(/\s+/g, " ").trim().toLowerCase();

/**
 * An email the office wrote in its own mail app (to a customer, with a copy to Crewdesk), kept beside the ones sent
 * from here. Whose it is comes from who it went to: an address on one customer's file, or one that customer has
 * written in from. The email it answers is found by the thread (or, for an answer to the office's copy of a reply,
 * by the copy's link quoted under it, or failing both by its "Re:" subject), and that settles whose it is where
 * the address alone doesn't. One that went to nobody's customer, or to more than one customer's address, isn't
 * kept: a line says who it went to.
 */
async function keepSent(co: { id: string; email: string | null }, m: Incoming, o: {
  from: string; fromName: string | null; /** The staff member whose sign-in address sent it, when it wasn't the office's. */ staffId: string | null;
  subject: string; text: string; html: string; reply: string | null; providerId: string | null; outside: Recipient[];
  /** The "sent" address was in To or Cc. */ shown: boolean;
}): Promise<"duplicate" | "left-out" | Received> {
  const emails = o.outside.map((r) => r.email);
  const messageId = header(m, "message-id").trim().slice(0, 500) || null;
  if (messageId && (await db.select({ id: customerEmails.id }).from(customerEmails).where(and(eq(customerEmails.companyId, co.id), eq(customerEmails.messageId, messageId), eq(customerEmails.direction, "out"))).limit(1)).length) return "duplicate";
  // Where Crewdesk sends from the office's own address, one of its emails that lost its mark looks like the office's: the log of what Crewdesk sent tells them apart.
  if (o.from === sendingAddress()) {
    const [own] = await db.select({ id: emailLog.id }).from(emailLog)
      .where(and(eq(emailLog.companyId, co.id), inArray(sql`lower(${emailLog.to})`, emails), eq(emailLog.subject, o.subject), gte(emailLog.createdAt, new Date(Date.now() - 12 * 3_600_000)))).limit(1);
    if (own) return "left-out";
  }
  // The settings screen says when a copy last came, and warns when the address was where the customer could see it.
  const noted = { sentLastAt: new Date().toISOString(), ...(o.shown ? { sentShown: { at: new Date().toISOString(), to: emails[0] } } : {}) };
  await db.update(companies).set({ emailReplies: sql`coalesce(${companies.emailReplies}, '{}'::jsonb) || ${JSON.stringify(noted)}::jsonb` }).where(eq(companies.id, co.id));
  kept.delete(co.id);

  // The email it answers.
  const ids = [...new Set(`${header(m, "in-reply-to")} ${header(m, "references")}`.split(/\s+/).filter((r) => MESSAGE_ID.test(r)))].slice(-30);
  let [parent] = ids.length
    ? await db.select().from(customerEmails).where(and(eq(customerEmails.companyId, co.id), eq(customerEmails.direction, "in"), inArray(customerEmails.messageId, ids))).orderBy(desc(customerEmails.receivedAt)).limit(1)
    : [];
  if (!parent) {
    const linked = `${o.text}\n${o.html}`.match(LINKED)?.[1];
    if (linked) [parent] = await db.select().from(customerEmails).where(and(eq(customerEmails.id, linked.toLowerCase()), eq(customerEmails.companyId, co.id), eq(customerEmails.direction, "in")));
  }
  if (!parent && ANSWER_SUBJECT.test(o.subject) && bareSubject(o.subject)) {
    // A mail app that began the answer afresh ("Answer in your mail app" does) leaves only the subject to go by: the latest email under it from someone this went to.
    const recent = await db.select().from(customerEmails).where(and(eq(customerEmails.companyId, co.id), eq(customerEmails.direction, "in"), eq(customerEmails.status, "received"),
      inArray(customerEmails.fromEmail, emails), gte(customerEmails.receivedAt, new Date(Date.now() - 90 * 86_400_000)))).orderBy(desc(customerEmails.receivedAt)).limit(40);
    const same = recent.find((r) => bareSubject(r.subject) === bareSubject(o.subject));
    if (same) parent = same;
  }
  // Whose each address is: the customers with it on file, and the ones it has written in for.
  const owners = new Map<string, string[]>();
  for (const e of emails) {
    const wrote = await db.selectDistinct({ id: customerEmails.customerId }).from(customerEmails)
      .where(and(eq(customerEmails.companyId, co.id), eq(customerEmails.direction, "in"), eq(customerEmails.status, "received"), eq(customerEmails.fromEmail, e), isNotNull(customerEmails.customerId)));
    owners.set(e, [...new Set([...(await customersWithEmail(co.id, e)), ...wrote.map((w) => w.id!)])]);
  }
  let customerId: string | null = null;
  let to: Recipient | null = null;
  if (parent?.customerId) {
    to = o.outside.find((r) => r.email === parent.fromEmail) ?? o.outside.find((r) => owners.get(r.email)!.includes(parent.customerId!)) ?? null;
    if (to) customerId = parent.customerId;
  }
  if (!customerId || !to) {
    const whose = new Map<string, Recipient>();
    for (const r of o.outside) for (const c of owners.get(r.email)!) if (!whose.has(c)) whose.set(c, r);
    if (whose.size !== 1) {
      await leaveOut(co.id, whose.size ? "sent-many" : "sent", o.from, o.fromName, o.subject, emails[0]);
      return "left-out";
    }
    [[customerId, to]] = [...whose];
  }
  const answered = parent && parent.customerId === customerId ? parent : null;
  const [c] = await db.select().from(customers).where(eq(customers.id, customerId));
  const toName = to.name || (answered && to.email === answered.fromEmail ? answered.fromName : null) || (c ? (await addressesOf(co, c)).find((a) => a.email === to!.email)?.name : null) || null;

  const [row] = await db.insert(customerEmails).values({
    companyId: co.id, customerId, direction: "out", status: "sent", via: "mailapp", byId: o.staffId, inReplyToId: answered?.id ?? null,
    fromEmail: o.from, fromName: o.fromName, toAddress: to.email, toName, subject: o.subject, reply: o.reply, text: o.text || null,
    html: o.html && o.html.length <= MAX_HTML ? o.html : null, providerId: o.providerId, receivedAt: whenOf(m), readAt: new Date(),
    messageId, refs: header(m, "references").trim().slice(0, 4000) || null,
  }).onConflictDoNothing().returning();
  if (!row) return "duplicate";
  await keepFiles(co.id, row.id, m);
  // Answered, so read.
  if (answered && !answered.readAt) await db.update(customerEmails).set({ readAt: new Date() }).where(eq(customerEmails.id, answered.id));
  return { id: row.id, status: "sent", customerId, matchedBy: null };
}

/**
 * Takes in one received email for the company whose address was called. "unknown": no company has that address.
 * "duplicate": the same email was already taken in. "left-out": mail the office mailbox forwarded that isn't a
 * customer's (or is Crewdesk's own, coming back round), so nothing of it is kept.
 */
export async function receiveEmail(token: string, m: Incoming): Promise<"unknown" | "duplicate" | "left-out" | Received> {
  const [co] = token ? await db.select({ id: companies.id, name: companies.name, email: companies.email, r: companies.emailReplies }).from(companies).where(eq(companies.emailRepliesToken, token)) : [];
  if (!co) return "unknown";
  const settings = settingsOf(co.r);
  let from = addressIn(str(m.FromFull?.Email) || str(m.From)).slice(0, 320);
  let fromName = (str(m.FromFull?.Name) || str(m.FromName)).trim().slice(0, 200) || null;
  let subject = str(m.Subject).trim().slice(0, 300);
  const providerId = str(m.MessageID).trim().slice(0, 200) || null;
  const html = str(m.HtmlBody);
  const text = (str(m.TextBody).trim() ? str(m.TextBody) : html ? plainFromHtml(html.slice(0, MAX_HTML)) : "").slice(0, MAX_TEXT);
  let reply = str(m.StrippedTextReply).trim().slice(0, MAX_TEXT) || null;

  // Which of our emails it answers, from the code in the address it was sent to.
  const code = codeOf(m);
  const [answers] = code ? await db.select().from(emailLog).where(and(eq(emailLog.id, uuidOf(code)), eq(emailLog.companyId, co.id))) : [];

  // Mail the office mailbox forwards: everything that mailbox gets, so most of it isn't a customer's. And the
  // office's own answers, written in its mail app with a copy (a Bcc) to the "sent" address.
  let via: "office" | "forward" | null = null;
  let passedOnBy: string | null = null;
  const sentAddress = sentAddressOf(settings.domain, token, co.r?.sentSalt);
  const toOffice = !answers && addressedTo(m, officeAddressOf(settings.domain, token));
  const toSent = !answers && addressedTo(m, sentAddress);
  if (toOffice || toSent) {
    via = "office";
    const office = co.email?.trim().toLowerCase() || "";
    const [staff] = from && from !== office
      ? await db.select({ id: employees.id }).from(employees).where(and(eq(employees.companyId, co.id), eq(employees.status, "active"), sql`lower(${employees.email}) = ${from}`))
      : [];
    // The mailbox's provider asking to confirm the forwarding: kept for the settings screen, where the admin acts on it.
    // Gmail's is known by its sender. Another provider's is known only by what it says, so it's believed only before
    // any mail has been forwarded, or while an admin is watching for one (moving the mailbox to another provider):
    // otherwise forwarding works and there's nothing left to confirm, and an email that merely says "confirm your
    // forwarding" mustn't be shown on the settings screen as if the mailbox had sent it.
    const watching = !!settings.officeWatchUntil;
    if (toOffice && (from === GMAIL_CHECK || ((!settings.officeLastAt || watching) && looksLikeForwardingCheck(subject, text, watching) && from !== office && !staff && !(await customersWithEmail(co.id, from)).length))) {
      const note = { at: new Date().toISOString(), from: fromName ? `${fromName} <${from}>` : from, subject, text: text.slice(0, 6000) };
      // Each mailbox that forwards here sends its own, perhaps within the same minute: the newest few are kept.
      const r = companies.emailReplies;
      await db.update(companies).set({
        emailReplies: sql`coalesce(${r}, '{}'::jsonb) || jsonb_build_object('officeNote', null, 'officeNotes', jsonb_path_query_array(jsonb_build_array(${JSON.stringify(note)}::jsonb)
          || coalesce(${r}->'officeNotes', case when jsonb_typeof(${r}->'officeNote') = 'object' then jsonb_build_array(${r}->'officeNote') else '[]'::jsonb end), ${`$[0 to ${OFFICE_NOTES - 1}]`}::jsonpath))`,
      }).where(eq(companies.id, co.id));
      kept.delete(co.id);
      return "left-out";
    }
    // An email the office itself wrote to someone outside (in its mail app: Crewdesk's own carry its mark), with its
    // copy to the "sent" address: an answer to keep. Only that address takes them. What the office mailbox forwards
    // is never taken as the office's own writing: anyone can send that mailbox an email that claims to be from it.
    if (toSent) {
      const ours = !!from && (from === office || !!staff);
      const outside = ours && !header(m, OWN_MAIL_HEADER.toLowerCase()) ? await outsideRecipients(m, co.id, [office, from, sendingAddress()], settings.domain) : [];
      // The mailbox's own automatic reply (an out-of-office) isn't an answer anyone wrote.
      if (outside.length && settings.sent && !isAutomatic(m, from)) {
        return keepSent(co, m, { from, fromName, staffId: staff?.id ?? null, subject, text, html, reply, providerId, outside, shown: !!sentAddress && shownTo(m, sentAddress) });
      }
      if (!toOffice) {
        // Anyone else's email there is noted, not kept.
        if (settings.sent && from && !ours) await leaveOut(co.id, "sender", from, fromName, subject);
        return "left-out";
      }
    }
    if (!settings.office) return "left-out";
    // The settings screen says when the mailbox last forwarded anything: the sign that the forwarding works.
    await db.update(companies).set({ emailReplies: sql`coalesce(${companies.emailReplies}, '{}'::jsonb) || ${JSON.stringify({ officeLastAt: new Date().toISOString() })}::jsonb` }).where(eq(companies.id, co.id));
    kept.delete(co.id);
    if (carriesOurMark(m, text)) return "left-out";
    // Passed on by hand (or by a mailbox rule that wraps what it forwards): it's filed under whoever wrote the email inside.
    const inner = from === office || staff ? unwrapForward(subject, text) : null;
    if (inner) {
      via = "forward";
      passedOnBy = staff?.id ?? null;
      from = inner.from;
      fromName = inner.name;
      subject = inner.subject ?? subject.replace(FWD_SUBJECT, "");
      reply = inner.body.slice(0, MAX_TEXT) || null;
    } else if (from === office || from === sendingAddress()) {
      // The office's own mail, or one of Crewdesk's that lost its mark on the way.
      return "left-out";
    }
  }

  let customerId: string | null = null;
  let matchedBy: string | null = null;
  let withAddress = 0;
  if (answers?.customerId) {
    const [c] = await db.select({ id: customers.id }).from(customers).where(and(eq(customers.id, answers.customerId), eq(customers.companyId, co.id)));
    if (c) { customerId = c.id; matchedBy = "code"; }
  }
  if (!customerId && from) {
    const found = await customersWithEmail(co.id, from);
    withAddress = found.length;
    if (found.length === 1) { customerId = found[0]; matchedBy = "sender"; }
  }
  // The office or its staff writing to some other address on the reply domain (a copy to a "sent" address that has
  // since been changed, say) isn't a customer writing in, unless a customer has that address.
  if (!via && !answers && !withAddress && from) {
    const ours = from === co.email?.trim().toLowerCase()
      || (await db.select({ id: employees.id }).from(employees).where(and(eq(employees.companyId, co.id), eq(employees.status, "active"), sql`lower(${employees.email}) = ${from}`)).limit(1)).length > 0;
    if (ours) return "left-out";
  }
  const automatic = !!from && isAutomatic(m, from, !!via);
  if (via && !withAddress) {
    // Nobody's customer by this address. Mailings and junk never come in; a person's email does only if the office asked for that.
    const why = !from || automatic || isMailing(m) ? "list" : looksLikeSpam(m, true) ? "spam" : "unknown";
    if (why !== "unknown" || settings.officeUnknown !== "hold") {
      await leaveOut(co.id, why, from, fromName, subject);
      return "left-out";
    }
  }
  // The office mailbox has its own spam filter, and what it lets through and forwards isn't judged again here.
  const status = !from ? "spam" : automatic ? "auto" : !via && looksLikeSpam(m) && matchedBy !== "code" ? "spam" : "received";

  // The email's own id: one that reaches Crewdesk two ways (answered to a reply address with the office copied in) is kept once.
  const messageId = via === "forward" ? null : header(m, "message-id").trim().slice(0, 500) || null;
  if (messageId) {
    const [same] = await db.select().from(customerEmails).where(and(eq(customerEmails.companyId, co.id), eq(customerEmails.messageId, messageId), eq(customerEmails.direction, "in"))).limit(1);
    if (same) {
      // The reply address says more than the sender's address does: which email it answers, and whose it is for certain.
      if (answers && !same.answersLogId) {
        await db.update(customerEmails).set({
          answersLogId: answers.id, answersSubject: answers.subject, answersSentAt: answers.createdAt,
          ...(matchedBy === "code" && same.matchedBy !== "office" ? { customerId, matchedBy } : {}),
        }).where(eq(customerEmails.id, same.id));
      }
      return "duplicate";
    }
  }

  const [row] = await db.insert(customerEmails).values({
    companyId: co.id, customerId, matchedBy, via, byId: passedOnBy,
    answersLogId: answers?.id ?? null, answersSubject: answers?.subject ?? null, answersSentAt: answers?.createdAt ?? null,
    fromEmail: from || "unknown", fromName, toAddress: addressIn(str(m.OriginalRecipient) || str(m.ToFull?.[0]?.Email) || str(m.To)).slice(0, 320) || null,
    subject, reply, text: text || null, html: html && html.length <= MAX_HTML ? html : null,
    status, providerId, receivedAt: whenOf(m),
    messageId, refs: via === "forward" ? null : header(m, "references").trim().slice(0, 4000) || null,
  }).onConflictDoNothing().returning();
  if (!row) return "duplicate";

  const files = await keepFiles(co.id, row.id, m);

  await db.update(companies).set({ emailReplies: sql`coalesce(${companies.emailReplies}, '{}'::jsonb) || ${JSON.stringify({ lastAt: new Date().toISOString() })}::jsonb` }).where(eq(companies.id, co.id));
  kept.delete(co.id);

  if (status === "received") {
    const [cust] = customerId ? await db.select().from(customers).where(eq(customers.id, customerId)) : [];
    const who = cust ? customerName(cust) : fromName || from;
    const said = (reply ?? text).replace(/\s+/g, " ").trim();
    let copied = false;
    // What the office mailbox forwarded (or the office passed on) is in the office's hands already: no copy goes back.
    if (settings.forward && !via) {
      copied = await forwardToOffice(co, row, who, cust?.id ?? null, files).catch((e) => { console.error("A reply's copy to the office didn't go:", (e as Error).message); return false; });
    }
    notify(co.id, await staffWithRole(co.id, "manager", "customers"), {
      kind: "customers.email",
      title: cust ? `Email from ${who}` : `Email from ${who} (no customer picked yet)`,
      body: [subject, said].filter(Boolean).join(": ").slice(0, 200) || "(no words)",
      link: cust ? { screen: "customer", id: cust.id } : { screen: "email-replies", id: row.id },
      // Whoever reads the office inbox has the whole email there already.
    }, { emailedAlready: copied || via === "office" ? co.email : null });
  }
  return { id: row.id, status, customerId, matchedBy };
}

const esc = (s: string) => s.replace(/[&<>"]/g, (ch) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[ch]!);

/** The office inbox's copy. Answering it writes straight to the customer. */
async function forwardToOffice(co: { id: string; name: string; email: string | null }, row: typeof customerEmails.$inferSelect, who: string, customerId: string | null, files: { name: string; type: string; data: Buffer }[], extra?: string | null) {
  const transport = emailTransport();
  const to = co.email?.trim();
  const portal = row.via === "portal";
  const hasAddress = row.fromEmail.includes("@");
  // One written in the portal goes to the office even when they have no email address (the copy says how to reach them).
  if (!transport || !to || (!hasAddress && !portal)) return false;
  // Never round in circles: nothing is forwarded to the address it came from, or to a reply address.
  const domain = settingsOf((await db.select({ r: companies.emailReplies }).from(companies).where(eq(companies.id, co.id)))[0]?.r).domain;
  if (to.toLowerCase() === row.fromEmail || (domain && to.toLowerCase().endsWith(`@${domain}`))) return false;
  const page = customerId ? `${WEB_URL}/customers/${customerId}?email=${row.id}` : `${WEB_URL}/email-replies?open=${row.id}`;
  const about = row.answersSubject ? `In reply to "${row.answersSubject}"${row.answersSentAt ? `, sent ${row.answersSentAt.toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" })}` : ""}.` : "";
  const words = row.text ?? row.reply ?? "";
  const top = [
    portal ? `${who}${hasAddress ? ` <${row.fromEmail}>` : ""} sent this from their customer portal.${hasAddress ? "" : ` They have no email address on file${extra ? `: ${extra}` : ", so call or text them"}.`}` : `${who} <${row.fromEmail}> wrote to ${co.name}.`,
    about, customerId ? "It's on their timeline in Crewdesk:" : "Crewdesk couldn't tell which customer this is. Pick the customer here:", page,
  ].filter(Boolean);
  let size = 0;
  const attachments = files.filter((f) => (size += f.data.length) <= 15 * 1024 * 1024).map((f) => ({ filename: f.name, content: f.data, contentType: f.type }));
  await transport.send({
    to, subject: `${who}: ${row.subject || "(no subject)"}`.slice(0, 250), fromName: `${who} via Crewdesk`.slice(0, 120), replyTo: hasAddress ? row.fromEmail : undefined,
    text: `${top.join("\n")}\n\n${"-".repeat(40)}\n\n${words}`,
    html: `${top.map((l) => (l === page ? `<p><a href="${esc(page)}">${customerId ? "Open their timeline" : "Pick the customer"}</a></p>` : `<p style="color:#555">${esc(l)}</p>`)).join("")}<hr><div style="white-space:pre-wrap;font-family:inherit">${esc(words)}</div>`,
    attachments: attachments.length ? attachments : undefined,
    // A forwarded copy: an out-of-office on the office inbox shouldn't answer the customer for it.
    headers: { "Auto-Submitted": "auto-forwarded", "X-Auto-Response-Suppress": "OOF, AutoReply" },
  });
  await db.update(customerEmails).set({ forwardedAt: new Date() }).where(eq(customerEmails.id, row.id));
  return true;
}

/**
 * A message a customer wrote in their portal ("Send us a message"). It's kept like an email from them, so it's in the
 * Emails inbox (unread) and on their timeline; a copy goes to the office inbox where copies of their emails go; and
 * the people who answer customers are told. The office answers it with Reply, which emails whoever wrote it; someone
 * with no email address is called or texted instead.
 */
export async function keepPortalMessage(companyId: string, customerId: string, o: { fromEmail: string | null; subject: string; body: string }) {
  const [co] = await db.select().from(companies).where(eq(companies.id, companyId));
  const [cust] = await db.select().from(customers).where(and(eq(customers.id, customerId), eq(customers.companyId, companyId)));
  if (!co || !cust) throw new HttpError(404, "Customer not found");
  const who = customerName(cust);
  // Whoever is signed in is the one being answered: their sign-in address, else the address on the account.
  const from = (o.fromEmail || cust.email || "").trim().toLowerCase();
  const [row] = await db.insert(customerEmails).values({
    companyId, customerId, matchedBy: "portal", via: "portal", fromEmail: from, fromName: who,
    subject: o.subject.slice(0, 300), reply: o.body, text: o.body, status: "received", receivedAt: new Date(),
  }).returning();
  const phone = cust.phone ?? cust.altPhone;
  let copied = false;
  if (settingsOf(co.emailReplies).forward) {
    copied = await forwardToOffice(co, row, who, cust.id, [], phone ? `their phone is ${formatPhone(phone)}` : null).catch((e) => { console.error("A portal message's copy to the office didn't go:", (e as Error).message); return false; });
  }
  notify(companyId, await staffWithRole(companyId, "manager", "customers"), {
    kind: "customers.portal_message", title: `Portal message from ${who}`,
    body: [o.subject, o.body.replace(/\s+/g, " ").trim()].filter(Boolean).join(": ").slice(0, 200),
    link: { screen: "customer", id: cust.id },
  }, { emailedAlready: copied ? co.email : null });
  return row;
}

/** What these customers wrote in the portal lately, newest first, each with the answers the office sent from Crewdesk. */
export async function portalMessages(companyId: string, customerIds: string[], limit = 10) {
  if (!customerIds.length) return [];
  const rows = await db.select().from(customerEmails)
    .where(and(eq(customerEmails.companyId, companyId), inArray(customerEmails.customerId, customerIds), eq(customerEmails.via, "portal"), eq(customerEmails.direction, "in")))
    .orderBy(desc(customerEmails.receivedAt)).limit(limit);
  const answers = rows.length ? await db.select({ e: customerEmails, first: employees.firstName }).from(customerEmails).leftJoin(employees, eq(employees.id, customerEmails.byId))
    .where(and(eq(customerEmails.companyId, companyId), eq(customerEmails.direction, "out"), eq(customerEmails.status, "sent"), inArray(customerEmails.inReplyToId, rows.map((r) => r.id))))
    .orderBy(asc(customerEmails.receivedAt)) : [];
  return rows.map((r) => ({
    id: r.id, at: r.receivedAt.toISOString(), customerId: r.customerId!, subject: r.subject, body: r.text ?? r.reply ?? "",
    // The office's own words, by first name (never the quoted thread under them).
    answers: answers.filter((a) => a.e.inReplyToId === r.id).map((a) => ({ at: a.e.receivedAt.toISOString(), by: a.first ?? null, body: (a.e.reply ?? "").trim() })).filter((a) => a.body),
  }));
}

/** How many messages a customer has sent from the portal in the last day. */
export async function portalMessagesToday(companyId: string, customerId: string): Promise<number> {
  const [{ n }] = await db.select({ n: sql<number>`count(*)::int` }).from(customerEmails)
    .where(and(eq(customerEmails.companyId, companyId), eq(customerEmails.customerId, customerId), eq(customerEmails.via, "portal"), eq(customerEmails.direction, "in"), sql`${customerEmails.createdAt} > now() - interval '1 day'`));
  return n;
}

/* ── Reading ── */

type Row = typeof customerEmails.$inferSelect;
const preview = (r: Pick<Row, "reply" | "text">, n = 600) => { const s = (r.reply ?? r.text ?? "").trim(); return s.length > n ? `${s.slice(0, n).trimEnd()}…` : s; };

const staffName = sql<string | null>`${employees.firstName} || ' ' || ${employees.lastName}`;
const fileCounts = async (ids: string[]) => (ids.length
  ? await db.select({ id: customerEmailFiles.emailId, n: sql<number>`count(*) filter (where ${customerEmailFiles.contentId} is null)::int` }).from(customerEmailFiles).where(inArray(customerEmailFiles.emailId, ids)).groupBy(customerEmailFiles.emailId)
  : []);

/**
 * How an email reached Crewdesk: one they wrote that wasn't an answer to a reply address, or one the office sent
 * some other way than Reply or New email (from its own mail app, or with Email Customers on the customer's page).
 */
const howItCame = (e: Pick<Row, "direction" | "via">, by: string | null) => (e.direction !== "in" ? (e.via === "mailapp" ? "Sent from the mail app" : e.via === "page" ? "Sent with Email Customers" : null)
  : e.via === "portal" ? "Sent from their customer portal" : e.via === "office" ? "Written to the office address" : e.via === "forward" ? `Passed on by ${by ?? "the office"}` : null);

/**
 * Emails Crewdesk makes and sends about a customer's own account, kept with their emails once they've gone (the
 * sender asks for it: EmailMessage.track.keep). Invoices, estimates, reminders about an estimate nobody answered,
 * emails an automation sends, and notices about a visit; receipts for a payment or a prepayment, notices of a refund
 * or a late fee, the link to pay a prepayment, the notice after a chemical application, a copy of a visit form, and
 * a statement.
 */
export const SENT_KINDS = ["invoice", "estimate", "estimate-reminder", "automation", "visit", "receipt", "refund", "late-fee", "prepay-link", "application", "visit-form", "statement", "card-link", "price-change"] as const;
type SentKind = (typeof SENT_KINDS)[number];
const isSentKind = (via: string | null): via is SentKind => !!via && (SENT_KINDS as readonly string[]).includes(via);
/** For SQL over `customer_emails e`: whether a row is one of them. */
const SENT_SQL = sql.raw(`(e.direction = 'out' and coalesce(e.via, '') in (${SENT_KINDS.map((k) => `'${k}'`).join(", ")}))`);
/**
 * What one of them is, for the screens: what to call it, whether it went on its own (nobody pressed Send), the
 * invoice, estimate or work order to open, and the files that went with it (by name: they aren't kept again).
 */
const SENT_WHAT: Record<SentKind, (label: string | null) => string> = {
  invoice: (l) => l ?? "Invoice",
  estimate: (l) => l ?? "Estimate",
  "estimate-reminder": (l) => `Reminder about ${l ?? "an estimate"}`,
  automation: (l) => l ?? "Automation email",
  visit: () => "Visit notice",
  receipt: (l) => `Receipt for ${l ?? "a payment"}`,
  refund: (l) => (l ? `Refund notice for ${l}` : "Refund notice"),
  "late-fee": (l) => (l ? `Late fee notice for ${l}` : "Late fee notice"),
  "prepay-link": (l) => `Pay link for ${l ?? "a prepayment"}`,
  application: () => "Application notice",
  "visit-form": (l) => (l ? `Visit form (${l})` : "Visit form"),
  statement: (l) => l ?? "Statement",
  "card-link": (l) => l ?? "Link to add a card",
  "price-change": (l) => l ?? "Price change notice",
};
function sentInfo(e: Pick<Row, "direction" | "via" | "aboutType" | "aboutId" | "aboutLabel" | "byId" | "attached">) {
  if (e.direction !== "out" || !isSentKind(e.via)) return null;
  return {
    kind: e.via, what: SENT_WHAT[e.via](e.aboutLabel), auto: !e.byId,
    link: e.aboutId && e.aboutType === "invoice" ? { href: `/invoices/${e.aboutId}`, label: "Open the invoice" }
      : e.aboutId && e.aboutType === "estimate" ? { href: `/estimates/${e.aboutId}`, label: "Open the estimate" }
      : e.aboutId && e.aboutType === "visit" ? { href: `/visits/${e.aboutId}`, label: "Open the work order" } : null,
    attached: e.attached ? e.attached.split("\n").filter(Boolean) : [],
  };
}

/** A customer's emails for their timeline: what they sent, and what was sent to them (answers, new emails, invoices, receipts and notices). */
export async function emailsForTimeline(customerId: string, limit: number) {
  const rows = await db.select({ e: customerEmails, by: staffName }).from(customerEmails).leftJoin(employees, eq(employees.id, customerEmails.byId))
    .where(and(eq(customerEmails.customerId, customerId), inArray(customerEmails.status, ["received", "sent"]))).orderBy(desc(customerEmails.receivedAt)).limit(limit);
  const counts = await fileCounts(rows.map((r) => r.e.id));
  return rows.map(({ e, by }) => ({
    id: e.id, at: e.receivedAt, out: e.direction === "out", from: e.fromName || e.fromEmail, to: e.toName || e.toAddress, by, subject: e.subject, said: preview(e),
    files: counts.find((c) => c.id === e.id)?.n ?? 0, answers: e.answersSubject, unread: !e.readAt, how: howItCame(e, by),
    // Out: a new email the office started, not an answer to one of theirs.
    started: e.direction === "out" && !e.inReplyToId,
    sent: sentInfo(e),
    // In the Trash on the Emails page: still shown here, answered once it's taken out.
    trashed: !!e.trashedAt,
  }));
}

/** The invoices (of these) whose email is kept with the customer's emails: the timeline shows that, not a second line. */
export async function invoicesWithKeptEmail(customerId: string, invoiceIds: string[]): Promise<Set<string>> {
  if (!invoiceIds.length) return new Set();
  const rows = await db.selectDistinct({ id: customerEmails.aboutId }).from(customerEmails)
    .where(and(eq(customerEmails.customerId, customerId), eq(customerEmails.via, "invoice"), eq(customerEmails.status, "sent"), inArray(customerEmails.aboutId, invoiceIds)));
  return new Set(rows.map((r) => r.id!));
}

/* ── The inbox: emails gathered into conversations ── */

export type InboxFilter = "all" | "unread" | "unmatched" | "auto" | "trash" | "sent";
const INBOX_PAGE = 30;
const THREAD_PAGE = 40;
const SAID_MAX = 20_000;

/**
 * A conversation is one customer's emails (theirs and the answers sent from Crewdesk), or, while no customer is
 * picked, everything one address sent. Its key says which: "c:<customer id>" or "a:<address>".
 */
const keyOf = sql`coalesce('c:' || e.customer_id::text, 'a:' || e.from_email)`;
/**
 * The emails a filter is about: the ones on timelines, the ones waiting for a customer, the ones kept off timelines,
 * or the ones in the Trash (any of those: the Trash takes them off this page only).
 */
const covered = (f: InboxFilter) => (f === "trash" ? sql`e.trashed_at is not null and e.status in ('received', 'sent', 'auto', 'spam')`
  : f === "auto" ? sql`e.trashed_at is null and e.status in ('auto', 'spam')`
  : f === "unmatched" ? sql`e.trashed_at is null and e.status = 'received' and e.customer_id is null`
  : sql`e.trashed_at is null and e.status in ('received', 'sent')`);
const oneLine = (t: string, n: number) => { const l = t.replace(/\s+/g, " ").trim(); return l.length > n ? `${l.slice(0, n).trimEnd()}…` : l; };

/** What the top bar and the menu show: conversations with something unread, and emails waiting for a customer. */
export async function inboxCounts(companyId: string) {
  const { rows } = await db.execute(sql`
    select (count(distinct ${keyOf}) filter (where e.status = 'received' and e.direction = 'in' and e.read_at is null and e.trashed_at is null))::int as unread,
           (count(*) filter (where e.status = 'received' and e.direction = 'in' and e.customer_id is null and e.trashed_at is null))::int as unmatched,
           count(*)::int as n
    from customer_emails e where e.company_id = ${companyId}`);
  const r = rows[0] as { unread: number; unmatched: number; n: number } | undefined;
  const s = await cachedSettings(companyId);
  return { unread: r?.unread ?? 0, unmatched: r?.unmatched ?? 0, any: (r?.n ?? 0) > 0, on: s.on || s.office || s.sent };
}

/**
 * The inbox's list: conversations, newest first, a page at a time. `q` looks in names, addresses, subjects and what was written.
 *
 * Invoices, estimates, receipts and notices Crewdesk sent (SENT_KINDS) are in a conversation but don't make one: a
 * customer who only ever got those isn't listed, and one who was just invoiced doesn't jump to the top, or invoice
 * day would bury what customers wrote. A search finds them all the same, and `filter: "sent"` lists them: every customer who
 * was sent one, by when the last one went.
 */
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
      select e.id, e.customer_id, e.from_email, e.from_name, e.to_name, e.to_address, e.subject, e.direction, e.status, e.read_at, e.received_at, e.via, e.about_label,
             left(coalesce(e.reply, e.text, ''), 600) as said, ${keyOf} as k, ${hit} as hit, ${SENT_SQL} as sys
      from customer_emails e where e.company_id = ${companyId} and ${covered(o.filter)}
    ), g0 as (
      select k, max(received_at) filter (where not sys) as said_at, max(received_at) filter (where sys) as sys_at, count(*)::int as n, bool_or(hit) as hit,
             (count(*) filter (where direction = 'in' and status = 'received' and read_at is null ${o.filter === "trash" ? sql`and false` : sql``}))::int as unread
      from m group by k
    ), g as (
      select g0.*, ${o.filter === "sent" ? sql`sys_at` : sql`coalesce(said_at, sys_at)`} as last_at from g0
    )
    select g.k, g.last_at, g.n, g.unread, (count(*) over ())::int as total,
           l.id, l.customer_id, l.from_email, l.from_name, l.to_name, l.to_address, l.subject, l.direction, l.status, l.said, l.sys, l.via, l.about_label,
           exists (select 1 from customer_email_files f where f.email_id = l.id and f.content_id is null) as files,
           w.from_email as their_email, w.from_name as their_name,
           c.kind, c.first_name, c.last_name, c.company_name
    from g
    join lateral (select * from m where m.k = g.k and ${o.filter === "sent" ? sql`m.sys` : sql`(g.said_at is null or not m.sys)`} order by m.received_at desc, m.id desc limit 1) l on true
    left join lateral (select from_email, from_name from m where m.k = g.k and m.direction = 'in' order by m.received_at desc limit 1) w on true
    left join customers c on c.id = l.customer_id
    where g.hit ${o.filter === "unread" ? sql`and g.unread > 0` : sql``} ${o.filter === "sent" ? sql`and g.sys_at is not null` : like || o.filter === "trash" ? sql`` : sql`and g.said_at is not null`}
    order by g.last_at desc, g.k
    limit ${INBOX_PAGE} offset ${(page - 1) * INBOX_PAGE}`);
  type R = {
    k: string; last_at: Date | string; n: number; unread: number; total: number; id: string; customer_id: string | null; from_email: string; from_name: string | null;
    to_name: string | null; to_address: string | null; subject: string; direction: string; status: string; said: string; files: boolean; their_email: string | null; their_name: string | null;
    kind: string | null; first_name: string | null; last_name: string | null; company_name: string | null; sys: boolean; via: string | null; about_label: string | null;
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
        last: {
          id: r.id, out: r.direction === "out", from: r.from_name || r.from_email, subject: r.subject, said: oneLine(r.said, 160), status: r.status, files: r.files,
          // One Crewdesk sent (an invoice, a reminder): what it is, to say so in place of "You:".
          sent: r.sys ? sentInfo({ direction: "out", via: r.via, aboutType: null, aboutId: null, aboutLabel: r.about_label, byId: null, attached: null })?.what ?? null : null,
        },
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
/** The statuses an email can be put in the Trash in (not one still being sent). */
const TRASHABLE = ["received", "sent", "auto", "spam"];
/** A conversation's emails a filter shows (the thread's side of `covered`). */
const shownIn = (f: InboxFilter) => (f === "trash"
  ? and(isNotNull(customerEmails.trashedAt), inArray(customerEmails.status, TRASHABLE))!
  : and(isNull(customerEmails.trashedAt), inArray(customerEmails.status, f === "auto" ? ["auto", "spam"] : f === "unmatched" ? ["received"] : ["received", "sent"]))!);

/**
 * One conversation: its emails, oldest first (the newest page; `before` asks for the ones ahead of it). What they
 * wrote comes without the quoted thread; the whole email is one click away (readEmail). Opening it marks what was
 * unread as read, unless `peek`.
 */
export async function inboxThread(companyId: string, key: string, o: { filter: InboxFilter; before?: Date | null; peek?: boolean }) {
  const where = [eq(customerEmails.companyId, companyId), inConversation(key), shownIn(o.filter)];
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
  if (!o.peek && !o.before && o.filter !== "auto" && o.filter !== "trash") {
    await db.update(customerEmails).set({ readAt: new Date() })
      .where(and(eq(customerEmails.companyId, companyId), inConversation(key), eq(customerEmails.direction, "in"), eq(customerEmails.status, "received"), isNull(customerEmails.readAt), isNull(customerEmails.trashedAt)));
  }
  // How many of the conversation's emails are in the Trash (out of it, they're one click away). In it: who put each there.
  const [binned] = await db.select({ n: sql<number>`count(*)::int` }).from(customerEmails)
    .where(and(eq(customerEmails.companyId, companyId), inConversation(key), shownIn("trash")));
  const binners = o.filter === "trash" ? await namesOf(rows.map((r) => r.e.trashedById)) : new Map<string, string>();
  return {
    key, customer: c ? { id: c.id, name: customerName(c) } : null,
    name: c ? customerName(c) : theirs?.fromName || theirs?.fromEmail || key.slice(2),
    address: c ? null : key.slice(2),
    earlier: got.length > THREAD_PAGE,
    inTrash: binned?.n ?? 0,
    emails: rows.map(({ e, by }) => {
      const said = (e.reply ?? e.text ?? "").trim();
      const why = e.direction === "in" ? cantReply(e) : null;
      return {
        id: e.id, at: e.receivedAt, out: e.direction === "out", status: e.status, subject: e.subject,
        from: e.direction === "out" ? by ?? e.fromName ?? "The office" : e.fromName || e.fromEmail, fromEmail: e.direction === "out" ? null : e.fromEmail,
        to: e.direction === "out" ? e.toName || e.toAddress : null,
        // Out: a new email the office started, not an answer to one of theirs.
        started: e.direction === "out" && !e.inReplyToId,
        said: said.length > SAID_MAX ? `${said.slice(0, SAID_MAX).trimEnd()}…` : said,
        // "Show full email" has more to show: the quoted thread, or the message as it was formatted.
        more: !!e.html || (e.text ?? "").trim().length > said.length || said.length > SAID_MAX,
        answers: e.answersSubject ? { subject: e.answersSubject, sentAt: e.answersSentAt } : null, how: howItCame(e, by),
        // An invoice, an estimate or a reminder Crewdesk sent: what it is, and who pressed Send (nobody: on its own).
        sent: sentInfo(e), by: e.direction === "out" ? by : null,
        // Pictures set inside the message aren't listed as files.
        files: files.filter((f) => f.emailId === e.id && !(f.contentId && /^image\//.test(f.contentType) && e.html?.toLowerCase().includes(`cid:${f.contentId.toLowerCase()}`)))
          .map((f) => ({ id: f.id, name: f.fileName, contentType: f.contentType, sizeBytes: f.sizeBytes })),
        unread: fresh.includes(e.id), answered: answered.has(e.id), canReply: e.direction === "in" && !why, why,
        trashed: e.trashedAt ? { at: e.trashedAt, by: e.trashedById ? binners.get(e.trashedById) ?? null : null } : null,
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
  if (e.status !== "received") return "Bring it back first: it was taken for an automatic reply or spam";
  if (e.trashedAt) return "Take it out of the Trash first";
  if (!e.customerId) return "Pick the customer first, so your answer and what they write back land on their timeline";
  // Written in the portal by someone with no email address on file (they signed in with a code by text).
  if (e.via === "portal" && !e.fromEmail) return "They have no email address on file, so this can't be answered by email. Call or text them instead";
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
  // One Crewdesk made itself (sent with Email Customers, or an invoice, an estimate or a reminder) is shown as it
  // was sent, pictures and all: nothing in it is anyone else's. The page still draws it in a closed frame.
  const ours = e.direction === "out" && (e.via === "page" || isSentKind(e.via));
  if (ours) html = e.html;
  else if (e.html) {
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
  let mailAppBcc: string | null = null;
  if (!out) {
    const [co] = await db.select({ name: companies.name, phone: companies.phone, email: companies.email, r: companies.emailReplies, token: companies.emailRepliesToken }).from(companies).where(eq(companies.id, companyId));
    // "Answer in your mail app" puts the copy address in Bcc itself, so an answer written there is kept as well.
    if (settingsOf(co?.r).sent) mailAppBcc = sentAddressOf(settingsOf(co?.r).domain, co?.token, co?.r?.sentSalt);
    const [me] = employeeId ? await db.select({ n: staffName }).from(employees).where(and(eq(employees.id, employeeId), eq(employees.companyId, companyId))) : [];
    const why = cantReply(e);
    compose = {
      can: !why, why, to: e.fromEmail, subject: subjectFor(e, co?.name ?? ""),
      signature: [me?.n, co?.name, co?.phone].filter(Boolean).join("\n"),
      // Whether what they write back comes into Crewdesk, or goes to the office address.
      comesBack: settingsOf(co?.r).on || settingsOf(co?.r).office,
      // Whether the office inbox gets its copy of the answer.
      copied: !!officeCopy(co?.email ?? null, settingsOf(co?.r), e.fromEmail),
      // Whether the address that wrote is one on this customer's file (anyone can answer an email passed on to them).
      onFile: !!e.customerId && (await customersWithEmail(companyId, e.fromEmail)).includes(e.customerId),
    };
  }
  // An answer the office sent: who sent it, and the email it answers. One of theirs that was passed on: who by.
  const [by] = e.byId ? await db.select({ n: staffName }).from(employees).where(eq(employees.id, e.byId)) : [];
  const [parent] = out && e.inReplyToId ? await db.select().from(customerEmails).where(and(eq(customerEmails.id, e.inReplyToId), eq(customerEmails.companyId, companyId))) : [];
  // Sent with Email Customers: its record under Bulk Emails (the template or document used, and whether it went).
  const [listed] = ours && e.via === "page" ? await db.select({ id: customerMessageRecipients.messageId }).from(customerMessageRecipients).where(and(eq(customerMessageRecipients.emailId, e.id), eq(customerMessageRecipients.companyId, companyId))).limit(1) : [];
  return {
    id: e.id, at: e.receivedAt, direction: e.direction as "in" | "out", fromEmail: e.fromEmail, fromName: e.fromName, toAddress: e.toAddress, toName: e.toName, subject: e.subject, status: e.status, matchedBy: e.matchedBy,
    reply: e.reply, text: e.text, html, answers: e.answersSubject ? { subject: e.answersSubject, sentAt: e.answersSentAt } : null, forwardedAt: e.forwardedAt,
    how: howItCame(e, by?.n ?? null),
    customer: c ? { id: c.id, name: customerName(c) } : null,
    // Pictures shown inside the message aren't listed again.
    files: files.filter((f) => !(f.contentId && html?.includes("data:") && /^image\//.test(f.contentType) && f.sizeBytes <= MAX_INLINE)).map((f) => ({ id: f.id, name: f.fileName, contentType: f.contentType, sizeBytes: f.sizeBytes })),
    replies: sent.map(({ e: r, by: who }) => ({ id: r.id, at: r.receivedAt, by: who ?? r.fromName, said: preview(r, 2000), files: counts.find((x) => x.id === r.id)?.n ?? 0, how: howItCame(r, who) })),
    compose, mailAppBcc,
    ours, messageId: listed?.id ?? null,
    // An invoice, an estimate or a reminder Crewdesk sent: what it is, and who else got a copy. Its links are off.
    sent: sentInfo(e), cc: e.cc ? e.cc.split(", ").filter(Boolean) : [],
    sentBy: out ? by?.n ?? e.fromName : null,
    started: out && !e.inReplyToId,
    inReplyTo: parent ? { id: parent.id, from: parent.fromName || parent.fromEmail, at: parent.receivedAt } : null,
    // In the Trash on the Emails page (it's still on the timeline): since when, and who put it there.
    trashed: e.trashedAt ? { at: e.trashedAt, by: e.trashedById ? (await namesOf([e.trashedById])).get(e.trashedById) ?? null : null } : null,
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

type Sendable = { name: string; contentType: string; data: Buffer };
/** What the office wrote and the files with it, checked before anything is sent. */
function checked(o: { body: string; files?: Sendable[] }, what: "reply" | "email") {
  const body = o.body.replace(/\r\n?/g, "\n").trim();
  if (!body) throw new HttpError(400, `Write your ${what} first`);
  if (body.length > REPLY_MAX) throw new HttpError(400, `That's too long for one email (${REPLY_MAX.toLocaleString("en-US")} characters at most)`);
  const files = (o.files ?? []).filter((f) => f.data.length > 0);
  if (files.length > REPLY_FILES) throw new HttpError(400, `Up to ${REPLY_FILES} files can go with ${what === "reply" ? "a reply" : "an email"}`);
  if (files.reduce((n, f) => n + f.data.length, 0) > REPLY_FILES_TOTAL) throw new HttpError(400, "Those files are over 15 MB together");
  const bad = files.find((f) => NOT_SENDABLE.test(f.name));
  if (bad) throw new HttpError(400, `${bad.name} is a kind of file that can't be emailed`);
  return { body, files };
}

/**
 * Sends an email the office wrote from Crewdesk and keeps it ("out") once it has gone. One that doesn't go isn't
 * kept: the office is told, and can send it again. `body` is what they typed; `text` and `html` are what goes.
 */
async function sendAndKeep(co: typeof companies.$inferSelect, m: {
  customerId: string | null; byId: string; byName: string | null; inReplyToId: string | null; to: string; toName: string | null;
  subject: string; body: string; text: string; html: string; headers?: Record<string, string>; files: Sendable[];
}) {
  // The office inbox keeps its copy of the conversation: the email goes there too, unseen by the customer.
  const copy = officeCopy(co.email, settingsOf(co.emailReplies), m.to);
  const [row] = await db.insert(customerEmails).values({
    companyId: co.id, customerId: m.customerId, direction: "out", status: "sending", byId: m.byId, inReplyToId: m.inReplyToId,
    fromEmail: co.email?.trim().toLowerCase() ?? "", fromName: m.byName, toAddress: m.to, toName: m.toName, subject: m.subject, reply: m.body, text: m.text, readAt: new Date(),
  }).returning();
  try {
    await emailTransport()!.send({
      to: m.to, subject: m.subject, text: m.text, html: m.html, fromName: co.name, replyTo: co.email ?? undefined, bcc: copy ? [copy] : undefined,
      headers: m.headers,
      attachments: m.files.length ? m.files.map((f) => ({ filename: f.name, content: f.data, contentType: f.contentType })) : undefined,
      // Tracked for the customer: it gets a reply address of its own, so their answer comes back as well.
      track: { companyId: co.id, customerId: m.customerId, keepBody: true },
    });
  } catch (err) {
    await db.delete(customerEmails).where(eq(customerEmails.id, row.id));
    throw new HttpError(502, `The email didn't go: ${whyNotSent(err)}`);
  }
  for (const f of m.files) {
    try {
      const fileId = randomUUID();
      const key = `email-out/${co.id}/${row.id}/${fileId}`;
      await storage.put(key, f.data);
      await db.insert(customerEmailFiles).values({ id: fileId, companyId: co.id, emailId: row.id, fileName: f.name, contentType: f.contentType, sizeBytes: f.data.length, storageKey: key });
    } catch (err) { console.error("A sent email's file couldn't be kept:", (err as Error).message); }
  }
  await db.update(customerEmails).set({ status: "sent", receivedAt: new Date(), forwardedAt: copy ? new Date() : null }).where(eq(customerEmails.id, row.id));
  return row.id;
}

/**
 * An email sent to one customer with Email Customers (from their page: a typed message or a template,
 * or a document from Resources → Documents), kept with their emails after it went. It's the email as Crewdesk made
 * it, so it's shown as sent. The unsubscribe link is taken out of the kept copy: it's the customer's to press, and
 * pressed from here it would take them off the list.
 */
export async function keepPageEmail(o: {
  companyId: string; customerId: string; byId: string | null; to: string; toName: string | null;
  subject: string; text: string; html: string; files: Sendable[];
}): Promise<string> {
  return keepOurs({ ...o, via: "page", html: o.html.replace(/<a\b[^>]*href="[^"]*\/unsubscribe\?customer=[^"]*"[^>]*>([^<]*)<\/a>/g, "$1") });
}

/**
 * An invoice, an estimate, a receipt or a notice Crewdesk sent a customer (SENT_KINDS), kept with their emails after
 * it went. Every link in the kept copy is switched off: they're the customer's own (pay, accept, unsubscribe), and
 * pressed from here they'd count as the customer's doing (an estimate would show as viewed). The files that went
 * with it are noted by name only: an invoice's PDF is on the invoice (a visit form's on the work order), and a copy
 * with every email would add up fast.
 */
export async function keepSentEmail(o: {
  companyId: string; customerId: string; kind: SentKind; byId?: string | null; about?: { type: "invoice" | "estimate" | "visit"; id: string } | null; label?: string | null;
  to: string; cc: string[]; subject: string; text: string; html: string; attached: string[];
}): Promise<string> {
  const [c] = await db.select().from(customers).where(and(eq(customers.id, o.customerId), eq(customers.companyId, o.companyId)));
  if (!c) throw new Error("That customer isn't this company's");
  // Whoever pressed Send, when that was a person on the staff (not an API key, say).
  const [by] = o.byId ? await db.select({ id: employees.id }).from(employees).where(and(eq(employees.id, o.byId), eq(employees.companyId, o.companyId))) : [];
  // The plain-text side spells its links out. They go the same way: the customer's own pages are theirs to open.
  const own = [WEB_URL, PUBLIC_API_URL].map((u) => u.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("|");
  const text = o.text.replace(/(Unsubscribe:)\s*\S*\/unsubscribe\?customer=\S+/g, "$1 (link taken out of this copy)").replace(new RegExp(`(?:${own})/[^\\s<>"')]*`, "g"), "(link)");
  return keepOurs({
    companyId: o.companyId, customerId: c.id, via: o.kind, byId: by?.id ?? null, to: o.to, toName: customerName(c), subject: o.subject, text,
    html: o.html.replace(/(<a\b[^>]*?)\s+href\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)/gi, "$1"), files: [],
    about: o.about ?? null, label: o.label?.trim().slice(0, 200) || null, cc: o.cc.map((a) => a.trim().toLowerCase()).filter(Boolean).join(", ").slice(0, 2000) || null,
    attached: o.attached.map((n) => n.replace(/\s+/g, " ").trim().slice(0, 200)).filter(Boolean).slice(0, MAX_FILES).join("\n") || null,
  });
}

/** Keeps an email Crewdesk made, as an email the office sent the customer. */
async function keepOurs(o: {
  companyId: string; customerId: string; via: string; byId: string | null; to: string; toName: string | null; subject: string; text: string; html: string; files: Sendable[];
  about?: { type: string; id: string } | null; label?: string | null; cc?: string | null; attached?: string | null;
}): Promise<string> {
  const [co] = await db.select({ name: companies.name, email: companies.email }).from(companies).where(eq(companies.id, o.companyId));
  const text = o.text.replace(/(Unsubscribe:)\s*\S*\/unsubscribe\?customer=\S+/g, "$1 (link taken out of this copy)").trim().slice(0, MAX_TEXT);
  const html = o.html;
  // What was written, without the company's details and the unsubscribe line under it.
  const foot = text.lastIndexOf("\n\n--\n");
  const [row] = await db.insert(customerEmails).values({
    companyId: o.companyId, customerId: o.customerId, direction: "out", status: "sent", via: o.via, byId: o.byId,
    fromEmail: co?.email?.trim().toLowerCase() ?? "", fromName: co?.name ?? null, toAddress: o.to.trim().toLowerCase().slice(0, 320), toName: o.toName,
    subject: o.subject.slice(0, 300), reply: (foot > 0 ? text.slice(0, foot) : text).trim() || null, text: text || null, html: html.length <= MAX_HTML ? html : null,
    aboutType: o.about?.type ?? null, aboutId: o.about?.id ?? null, aboutLabel: o.label ?? null, cc: o.cc ?? null, attached: o.attached ?? null,
    readAt: new Date(),
  }).returning({ id: customerEmails.id });
  for (const f of o.files.slice(0, MAX_FILES)) {
    try {
      const fileId = randomUUID();
      const key = `email-out/${o.companyId}/${row.id}/${fileId}`;
      await storage.put(key, f.data);
      await db.insert(customerEmailFiles).values({ id: fileId, companyId: o.companyId, emailId: row.id, fileName: f.name.slice(0, 200), contentType: f.contentType, sizeBytes: f.data.length, storageKey: key });
    } catch (err) { console.error("A sent email's file couldn't be kept:", (err as Error).message); }
  }
  return row.id;
}
const WRITTEN = "font-family:system-ui,-apple-system,'Segoe UI',sans-serif;font-size:15px;line-height:1.5;color:#1c2330";

/**
 * The office answers an email from Crewdesk. It goes to whoever wrote (not the customer's address on file: the
 * person who wrote is the one being answered), under their subject, with their words quoted beneath, and is kept
 * on the timeline once it has gone.
 */
export async function sendReply(companyId: string, id: string, employeeId: string, o: { body: string; files?: Sendable[] }) {
  const e = await emailInCompany(companyId, id);
  const why = cantReply(e);
  if (why) throw new HttpError(400, why);
  const { body, files } = checked(o, "reply");

  const [co] = await db.select().from(companies).where(eq(companies.id, companyId));
  const [me] = await db.select({ n: staffName }).from(employees).where(and(eq(employees.id, employeeId), eq(employees.companyId, companyId)));
  const subject = subjectFor(e, co.name);
  const them = e.fromName || e.fromEmail;
  const theirs = (e.reply ?? e.text ?? "").trim().slice(0, 8000);
  const on = e.receivedAt.toLocaleDateString("en-US", { weekday: "short", month: "short", day: "numeric", year: "numeric", timeZone: co.timezone || "America/Chicago" });
  const intro = `On ${on}, ${them} wrote:`;
  const text = theirs ? `${body}\n\n${intro}\n${theirs.split("\n").map((l) => `> ${l}`).join("\n")}` : body;
  const html = `<div style="${WRITTEN}"><div style="white-space:pre-wrap">${esc(body)}</div>`
    + (theirs ? `<br><div style="color:#667085">${esc(intro)}</div><blockquote style="margin:6px 0 0 4px;padding-left:10px;border-left:3px solid #d0d5dd;color:#667085;white-space:pre-wrap">${esc(theirs)}</blockquote>` : "") + "</div>";
  // Threaded under their email in their mail app.
  const mid = MESSAGE_ID.test(e.messageId ?? "") ? e.messageId! : null;
  const refs = [...new Set([...(e.refs ?? "").split(/\s+/).filter((r) => MESSAGE_ID.test(r)).slice(-20), ...(mid ? [mid] : [])])];
  const sentId = await sendAndKeep(co, {
    customerId: e.customerId, byId: employeeId, byName: me?.n ?? null, inReplyToId: e.id, to: e.fromEmail, toName: e.fromName, subject, body, text, html,
    headers: mid ? { "In-Reply-To": mid, References: refs.join(" ") } : undefined, files,
  });
  if (!e.readAt) await db.update(customerEmails).set({ readAt: new Date() }).where(eq(customerEmails.id, e.id));
  return { id: sentId, to: e.fromEmail };
}

/* ── Starting a new email ── */

const ADDRESS_OK = /^[^\s@<>"',;:()]+@[^\s@<>"',;:()]+\.[a-z]{2,24}$/i;
const SUBJECT_MAX = 300;
type Customer = typeof customers.$inferSelect;

/**
 * The addresses a new email to a customer can go to: the ones on their file (their own, their bill to email, their
 * contacts', and those of the properties they're on now), then any others they've written in from. These are the
 * same addresses whose emails land on this customer's timeline, so nothing goes to an address the office hasn't seen.
 */
async function addressesOf(co: { id: string; email: string | null }, c: Customer) {
  const list: { email: string; name: string | null; what: string; onFile: boolean }[] = [];
  const ours = [co.email?.trim().toLowerCase(), sendingAddress()];
  const add = (email: string | null | undefined, name: string | null, what: string, onFile = true) => {
    const e = email?.trim().toLowerCase();
    if (!e || e.length > 320 || !ADDRESS_OK.test(e) || isUndeliverable(e) || ours.includes(e) || list.some((a) => a.email === e)) return;
    list.push({ email: e, name: name?.replace(/\s+/g, " ").trim() || null, what, onFile });
  };
  const name = customerName(c);
  add(c.email, name, "Email");
  add(c.billingEmail, name, "Bill to email");
  for (const k of await db.select().from(customerContacts).where(and(eq(customerContacts.companyId, co.id), eq(customerContacts.customerId, c.id))).orderBy(asc(customerContacts.sortOrder), asc(customerContacts.name))) {
    add(k.email, k.name, k.relation?.trim() ? `Contact, ${k.relation.trim()}` : "Contact");
  }
  const places = await db.select({ id: properties.id, name: properties.name, street: properties.street, billingEmail: properties.billingEmail }).from(propertyAssignments)
    .innerJoin(properties, eq(properties.id, propertyAssignments.propertyId))
    .where(and(eq(propertyAssignments.companyId, co.id), eq(propertyAssignments.customerId, c.id), isNull(propertyAssignments.endDate))).orderBy(asc(properties.street));
  const at = (p: { name: string | null; street: string }) => p.name?.trim() || p.street;
  for (const p of places) add(p.billingEmail, name, `Bill to email for ${at(p)}`);
  if (places.length) {
    for (const k of await db.select().from(propertyContacts).where(and(eq(propertyContacts.companyId, co.id), inArray(propertyContacts.propertyId, places.map((p) => p.id)))).orderBy(asc(propertyContacts.name))) {
      add(k.email, k.name, `${k.relation?.trim() || "Contact"} at ${at(places.find((p) => p.id === k.propertyId)!)}`);
    }
  }
  const wrote = await db.select({ email: customerEmails.fromEmail, name: sql<string | null>`max(${customerEmails.fromName})`, last: sql<Date>`max(${customerEmails.receivedAt})` }).from(customerEmails)
    .where(and(eq(customerEmails.companyId, co.id), eq(customerEmails.customerId, c.id), eq(customerEmails.direction, "in"), eq(customerEmails.status, "received")))
    .groupBy(customerEmails.fromEmail).orderBy(desc(sql`max(${customerEmails.receivedAt})`)).limit(20);
  for (const w of wrote) add(w.email, w.name, "They wrote in from it", false);
  return list;
}

/** Why a new email can't be written to this customer from Crewdesk, or null when it can. */
function cantWrite(c: Customer, co: { testOfCompanyId: string | null }, addresses: unknown[]): string | null {
  if (c.sample && !co.testOfCompanyId) return "That's a sample customer, and sample customers aren't emailed";
  if (!addresses.length) return `${customerName(c)} has no email address on file: add one on their page first`;
  if (!emailTransport()) return "Email isn't set up on this server";
  return null;
}

/** What a new email to a customer starts from: who it can go to, the writer's signature, and where their answer will land. */
export async function newEmailFor(companyId: string, customerId: string, employeeId: string) {
  const [c] = await db.select().from(customers).where(and(eq(customers.id, customerId), eq(customers.companyId, companyId)));
  if (!c) throw new HttpError(404, "That customer wasn't found");
  const [co] = await db.select().from(companies).where(eq(companies.id, companyId));
  const [me] = await db.select({ n: staffName }).from(employees).where(and(eq(employees.id, employeeId), eq(employees.companyId, companyId)));
  const settings = settingsOf(co.emailReplies);
  const addresses = await addressesOf(co, c);
  const why = cantWrite(c, co, addresses);
  return {
    customer: { id: c.id, name: customerName(c) }, can: !why, why, addresses,
    signature: [me?.n, co.name, co.phone].filter(Boolean).join("\n"),
    // Whether what they write back comes into Crewdesk, or goes to the office address.
    comesBack: settings.on || settings.office,
    // Whether the office inbox gets its copy.
    copied: !!addresses.length && !!officeCopy(co.email, settings, addresses[0].email),
    // They left the mailings (emails sent to many customers). A personal email still goes: the office is reminded.
    unsubscribedAt: c.emailOptOutAt,
  };
}

/**
 * The office starts a new email to a customer from Crewdesk: one person writing to one customer, at an address the
 * office already has for them. It goes out like an answer does (from the company, with a reply address of its own
 * so what they write back comes in), and is kept in their conversation and on their timeline once it has gone.
 */
export async function sendNewEmail(companyId: string, employeeId: string, o: { customerId: string; to: string; subject: string; body: string; files?: Sendable[] }) {
  const [c] = await db.select().from(customers).where(and(eq(customers.id, o.customerId), eq(customers.companyId, companyId)));
  if (!c) throw new HttpError(404, "That customer wasn't found");
  const [co] = await db.select().from(companies).where(eq(companies.id, companyId));
  const addresses = await addressesOf(co, c);
  const why = cantWrite(c, co, addresses);
  if (why) throw new HttpError(400, why);
  const to = addresses.find((a) => a.email === o.to.trim().toLowerCase());
  if (!to) throw new HttpError(400, `That isn't one of the addresses Crewdesk has for ${customerName(c)}: add it on their page first`);
  const subject = o.subject.replace(/\s+/g, " ").trim();
  if (!subject) throw new HttpError(400, "Give the email a subject");
  if (subject.length > SUBJECT_MAX) throw new HttpError(400, `That subject is too long (${SUBJECT_MAX} characters at most)`);
  const { body, files } = checked(o, "email");
  const [me] = await db.select({ n: staffName }).from(employees).where(and(eq(employees.id, employeeId), eq(employees.companyId, companyId)));
  const id = await sendAndKeep(co, {
    customerId: c.id, byId: employeeId, byName: me?.n ?? null, inReplyToId: null, to: to.email, toName: to.name, subject, body, text: body,
    html: `<div style="${WRITTEN};white-space:pre-wrap">${esc(body)}</div>`, files,
  });
  return { id, to: to.email, key: `c:${c.id}` };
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

/** Brings back one Crewdesk kept off the timeline (an out-of-office or spam that a person did write). */
export async function setEmailStatus(companyId: string, id: string, status: "received") {
  const e = await emailInCompany(companyId, id);
  if (e.direction !== "in") throw new HttpError(400, "That's an email the office sent");
  await db.update(customerEmails).set({ status }).where(eq(customerEmails.id, e.id));
  return { id: e.id, status };
}

/* ── The Trash: off the Emails page, still on the timeline; deleted for good only from there ── */

/** Staff names by id (who put an email in the Trash). */
async function namesOf(ids: (string | null)[]) {
  const want = [...new Set(ids.filter((x): x is string => !!x))];
  const rows = want.length ? await db.select({ id: employees.id, n: staffName }).from(employees).where(inArray(employees.id, want)) : [];
  return new Map(rows.map((r) => [r.id, r.n ?? ""]));
}

/** Puts one email in the Trash: gone from the Emails page's lists and counts, still on the customer's timeline. */
export async function trashEmail(companyId: string, id: string, employeeId: string) {
  const e = await emailInCompany(companyId, id);
  if (!TRASHABLE.includes(e.status)) throw new HttpError(400, "That email is still being sent");
  if (!e.trashedAt) await db.update(customerEmails).set({ trashedAt: new Date(), trashedById: employeeId }).where(eq(customerEmails.id, e.id));
  return { id: e.id };
}

/** Takes one email out of the Trash, back where it was on the Emails page. */
export async function untrashEmail(companyId: string, id: string) {
  const e = await emailInCompany(companyId, id);
  await db.update(customerEmails).set({ trashedAt: null, trashedById: null }).where(eq(customerEmails.id, e.id));
  return { id: e.id };
}

/** Puts a conversation in the Trash: the emails of it that `filter` shows (what's on screen), not the ones in other lists. */
export async function trashConversation(companyId: string, key: string, filter: InboxFilter, employeeId: string) {
  if (filter === "trash") throw new HttpError(400, "That conversation is already in the Trash");
  const done = await db.update(customerEmails).set({ trashedAt: new Date(), trashedById: employeeId })
    .where(and(eq(customerEmails.companyId, companyId), inConversation(key), shownIn(filter))).returning({ id: customerEmails.id });
  // Which ones went in, so Undo takes out just those.
  return { trashed: done.length, ids: done.map((r) => r.id) };
}

/** Takes a conversation out of the Trash: everything of it, or (Undo) just the emails named. */
export async function untrashConversation(companyId: string, key: string, ids?: string[]) {
  const done = await db.update(customerEmails).set({ trashedAt: null, trashedById: null })
    .where(and(eq(customerEmails.companyId, companyId), inConversation(key), shownIn("trash"), ids ? inArray(customerEmails.id, ids.length ? ids : [randomUUID()]) : undefined)).returning({ id: customerEmails.id });
  return { restored: done.length };
}

/**
 * Deletes emails for good: from the timeline as well, with their files. Only ones in the Trash; an answer to one of
 * them stays, no longer linked to it.
 */
async function deleteForGood(companyId: string, ids: string[]) {
  if (!ids.length) return 0;
  const files = await db.select({ emailId: customerEmailFiles.emailId, key: customerEmailFiles.storageKey }).from(customerEmailFiles).where(inArray(customerEmailFiles.emailId, ids));
  const gone = new Set((await db.delete(customerEmails)
    .where(and(eq(customerEmails.companyId, companyId), inArray(customerEmails.id, ids), isNotNull(customerEmails.trashedAt))).returning({ id: customerEmails.id })).map((r) => r.id));
  // The rows are gone (their file rows with them). A stored file that won't go is only space: nothing points to it.
  for (const f of files) if (gone.has(f.emailId)) await storage.remove(f.key).catch(() => undefined);
  return gone.size;
}

/** Deletes one email in the Trash for good. */
export async function deleteEmail(companyId: string, id: string) {
  const e = await emailInCompany(companyId, id);
  if (!e.trashedAt) throw new HttpError(400, "Only an email in the Trash can be deleted. Put it in the Trash first");
  return { deleted: await deleteForGood(companyId, [e.id]) };
}

/** Deletes for good everything of a conversation that's in the Trash. */
export async function deleteConversation(companyId: string, key: string) {
  const ids = await db.select({ id: customerEmails.id }).from(customerEmails)
    .where(and(eq(customerEmails.companyId, companyId), inConversation(key), shownIn("trash")));
  return { deleted: await deleteForGood(companyId, ids.map((r) => r.id)) };
}
