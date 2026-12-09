import { createHmac, randomUUID, timingSafeEqual } from "node:crypto";
import nodemailer from "nodemailer";
import type { NotificationCategory } from "@crewdesk/shared";

export const WEB_URL = (process.env.WEB_URL ?? "http://localhost:3000").replace(/\/$/, "");
export const PUBLIC_API_URL = (process.env.PUBLIC_API_URL ?? "http://localhost:4000").replace(/\/$/, "");

// ---------- Email ----------

export interface EmailMessage {
  to: string;
  subject: string;
  text: string;
  html: string;
  headers?: Record<string, string>;
  /** Files to attach (e.g. an invoice PDF). */
  attachments?: { filename: string; content: Buffer; contentType: string }[];
  /** Where replies go (e.g. the company's own email, for invoices). */
  replyTo?: string;
  /** Shown as the sender's name, e.g. the company name (the address stays EMAIL_FROM's). */
  fromName?: string;
  cc?: string[];
  /** Copied without the other recipients seeing it (the office inbox's copy of an answer sent from Crewdesk). */
  bcc?: string[];
  /**
   * A customer email: logged with the company, customer and template (Resources → Templates → Sent / History).
   * `keepBody` saves the plain-text message too; `opens` adds a tracking image to count opens.
   */
  track?: {
    companyId: string; customerId?: string | null; templateId?: string | null; keepBody?: boolean; opens?: boolean;
    /**
     * An email about the customer's own account (an invoice, an estimate, a reminder, a receipt, a notice): once it
     * has gone it's kept with their emails, so it shows in their conversation in the Email inbox. Never for one of
     * many alike (`bulk`).
     */
    keep?: SentEmailKeep;
  };
  /**
   * The same message to many customers at once (a prepay offer): sent the email service's bulk way, which for
   * Postmark is a Broadcast stream (promotional mail on its transactional stream gets sending paused).
   */
  bulk?: boolean;
  /**
   * One person's copy of an email sent to a list: its links go through Crewdesk so a click is counted, an image
   * counts the open, and the mail service is told which copy it is, so its delivery and bounce reports find it.
   */
  campaign?: { recipientId: string };
}

/* An email to a list: counting its opens and clicks. */
const trackSecret = () => process.env.JWT_SECRET ?? "dev-only-secret";
const linkSig = (recipientId: string, url: string) => createHmac("sha256", trackSecret()).update(`campaign-link:${recipientId}:${url}`).digest("base64url").slice(0, 22);
/** Whether a counted link is one Crewdesk made (so the address can't be used to send people anywhere else). */
export const campaignLinkOk = (recipientId: string, url: string, sig: string) => /^https?:\/\//i.test(url) && sig === linkSig(recipientId, url);
export const campaignLinkUrl = (recipientId: string, url: string) => `${PUBLIC_API_URL}/public/t/c/l/${recipientId}?u=${encodeURIComponent(url)}&s=${linkSig(recipientId, url)}`;
export const campaignPixelUrl = (recipientId: string) => `${PUBLIC_API_URL}/public/t/c/o/${recipientId}.gif`;
/** The name the mail service hands back with its reports (Postmark: an X-PM-Metadata- header). */
export const CAMPAIGN_METADATA = "cd-recipient";
const unescapeAttr = (s: string) => s.replace(/&amp;/g, "&").replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&lt;/g, "<").replace(/&gt;/g, ">");
const escapeAttr = (s: string) => s.replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
/** The email's web links sent through Crewdesk (all but the unsubscribe link, which must work by itself), and the image that counts an open. */
export function trackCampaignHtml(html: string, recipientId: string): string {
  const out = html.replace(/(<a\b[^>]*?\bhref=")(https?:\/\/[^"]+)(")/gi, (all, pre: string, href: string, post: string) => {
    const url = unescapeAttr(href);
    if (/\/unsubscribe\b/i.test(url) || url.startsWith(`${PUBLIC_API_URL}/public/t/`)) return all;
    return `${pre}${escapeAttr(campaignLinkUrl(recipientId, url))}${post}`;
  });
  const pixel = `<img src="${campaignPixelUrl(recipientId)}" width="1" height="1" alt="" style="display:block;border:0">`;
  return out.includes("</body>") ? out.replace("</body>", `${pixel}</body>`) : `${out}${pixel}`;
}

/** What a kept email is: its kind, who pressed Send (nobody: it went on its own), and what it's about. */
export type SentEmailKeep = {
  kind: "invoice" | "estimate" | "estimate-reminder" | "automation" | "visit" | "receipt" | "refund" | "late-fee" | "prepay-link" | "application" | "visit-form" | "statement" | "card-link" | "price-change";
  byId?: string | null;
  /** The invoice, estimate or work order to open from it. */
  about?: { type: "invoice" | "estimate" | "visit"; id: string } | null;
  /** What it's called, or what it's for: "Invoice 1042", an automation's name, "Prepayment PP-12", a visit form's name. */
  label?: string | null;
};

export interface EmailTransport {
  send(msg: EmailMessage): Promise<void>;
}

/** Addresses on the reserved ".invalid" domain (test-company sign-ins) never get mail. */
export const isUndeliverable = (to: string) => /\.invalid>?\s*$/i.test(to.trim());

/**
 * Bulk email (the same message to many customers): SMTP_BULK_URL when it's set (for Postmark, its Broadcast stream's
 * SMTP: smtp-broadcasts.postmarkapp.com with that stream's SMTP token), else SMTP_URL; EMAIL_BULK_STREAM, when set,
 * names the stream in Postmark's X-PM-Message-Stream header. Sending through Postmark with neither set is refused,
 * so a bulk send never goes out on the transactional stream.
 */
const isPostmark = (url: string | undefined) => !!url && /postmarkapp\.com/i.test(url);
export function bulkEmailSetup(env: Record<string, string | undefined> = process.env, what = "Prepay offers"): { ok: true; stream: string | null } | { ok: false; why: string } {
  const stream = env.EMAIL_BULK_STREAM?.trim() || null;
  if (smtpSetting("SMTP_BULK_URL", env)) return { ok: true, stream };
  if (isPostmark(smtpSetting("SMTP_URL", env) ?? undefined) && !stream) {
    return { ok: false, why: `${what} go out on Postmark's Broadcast stream, which isn't set up on the server yet (SMTP_BULK_URL, or EMAIL_BULK_STREAM)` };
  }
  return { ok: true, stream };
}

const configuredFrom = () => process.env.EMAIL_FROM ?? "Crewdesk <no-reply@example.com>";
/** The address every email from this server is sent from (EMAIL_FROM's), lower case. */
export const sendingAddress = () => { const c = configuredFrom(); return (c.match(/<([^>]+)>/)?.[1] ?? c).trim().toLowerCase(); };
/** On every email this server sends, so one that finds its way back in (an office mailbox forwarding its mail here) is known as our own. */
export const OWN_MAIL_HEADER = "X-Crewdesk-Mail";

/**
 * An SMTP address (SMTP_URL, SMTP_BULK_URL) with a short wait for the connection. The mail service has several
 * network addresses (some IPv6) and the mail library picks one at random for each email; one the server can't reach
 * was waited on for the library's default 2 minutes before the next was tried, so mail went out minutes late. Now
 * it gives up on that one after 10 seconds. A connectionTimeout already in the address is kept.
 */
export function withConnectionTimeout(url: string, ms = 10_000): string {
  const at = url.indexOf("?");
  const base = at < 0 ? url : url.slice(0, at);
  const params = new URLSearchParams(at < 0 ? "" : url.slice(at + 1));
  if (!params.has("connectionTimeout")) params.set("connectionTimeout", String(ms));
  return `${base}?${params.toString()}`;
}

/**
 * An SMTP setting's value, tidied: spaces and quote marks around it taken off, and the setting's own name taken off
 * the front when it was typed into the value as well ("SMTP_BULK_URL=smtp://…", which the mail library can't read).
 * Null when it isn't set.
 */
export function smtpSetting(name: "SMTP_URL" | "SMTP_BULK_URL", env: Record<string, string | undefined> = process.env): string | null {
  const unquote = (v: string) => v.trim().replace(/^(["'])(.*)\1$/s, "$2").trim();
  const v = unquote(unquote(env[name] ?? "").replace(new RegExp(`^(export\\s+)?${name}\\s*=\\s*`, "i"), ""));
  return v || null;
}

/** Text from the mail service with any sign-in in an SMTP address hidden, so a password or token is never shown or kept. */
export const hideSmtpSecrets = (text: string) => text.replace(/\b(smtps?:\/\/)[^\s@'"]*@/gi, "$1•••@");

/** A mail connection for an SMTP setting, or a plain-words error naming the setting (never its value). */
function smtpTransport(name: "SMTP_URL" | "SMTP_BULK_URL") {
  const url = smtpSetting(name);
  if (!url || !/^smtps?:\/\//i.test(url)) throw new Error(`${name} isn't an SMTP address: its value should start with smtp:// or smtps://. Check it in the server's environment variables.`);
  return nodemailer.createTransport(withConnectionTimeout(url));
}

/** Any SMTP provider (Postmark, SendGrid, SES, Mailgun, Google Workspace…) via SMTP_URL. */
class SmtpEmail implements EmailTransport {
  // Made on first use, so a mistyped setting shows as a plain error on the email instead of stopping the server.
  private transporter: ReturnType<typeof nodemailer.createTransport> | null = null;
  private bulkTransporter: ReturnType<typeof nodemailer.createTransport> | null = null;
  async send(msg: EmailMessage) {
    // Test-company sign-ins use ".invalid" addresses, which can never receive mail; don't try.
    if (isUndeliverable(msg.to)) return;
    const { fromName, cc, bcc, bulk, campaign: _campaign, ...rest } = msg;
    const configured = configuredFrom();
    const address = configured.match(/<([^>]+)>/)?.[1] ?? configured;
    const from = fromName ? { name: fromName, address } : configured;
    let headers: Record<string, string> = { ...rest.headers, [OWN_MAIL_HEADER]: "1" };
    try {
      let transporter = this.transporter ??= smtpTransport("SMTP_URL");
      if (bulk) {
        const setup = bulkEmailSetup();
        if (!setup.ok) throw new Error(setup.why);
        if (smtpSetting("SMTP_BULK_URL")) transporter = this.bulkTransporter ??= smtpTransport("SMTP_BULK_URL");
        if (setup.stream) headers = { ...headers, "X-PM-Message-Stream": setup.stream };
      }
      await transporter.sendMail({ ...rest, headers, from, ...(cc?.length ? { cc: cc.filter((a) => !isUndeliverable(a)) } : {}), ...(bcc?.length ? { bcc: bcc.filter((a) => !isUndeliverable(a)) } : {}) });
    } catch (e) {
      // What goes back is shown on pages and kept with the email: never with a sign-in in it.
      const err = e as Error & { code?: string; responseCode?: number };
      const clean = Object.assign(new Error(hideSmtpSecrets(err?.message ?? String(e))), { code: err?.code, responseCode: err?.responseCode });
      throw clean;
    }
  }
}

let email: EmailTransport | null = smtpSetting("SMTP_URL") ? new SmtpEmail() : null;

/** The tracking image's address for one logged email. */
export const openPixelUrl = (logId: string) => `${PUBLIC_API_URL}/public/t/o/${logId}.gif`;

/** Notes each email in email_log (sent, or refused with the reason) for Email deliverability; never stops a send. */
async function logEmail(id: string, msg: EmailMessage, error: unknown) {
  try {
    const { db } = await import("../db");
    const { emailLog } = await import("../db/schema");
    const tr = msg.track;
    await db.insert(emailLog).values({
      id, to: msg.to.trim().toLowerCase().slice(0, 320), subject: msg.subject.slice(0, 300), status: error ? "failed" : "sent",
      error: error ? String((error as Error).message ?? error).slice(0, 500) : null,
      companyId: tr?.companyId ?? null, customerId: tr?.customerId ?? null, templateId: tr?.templateId ?? null, body: tr?.keepBody ? msg.text.slice(0, 20_000) : null,
    });
  } catch { /* the log is a nicety */ }
}
function logged(t: EmailTransport): EmailTransport {
  return {
    async send(msg) {
      const { track, ...plain } = msg;
      if (isUndeliverable(msg.to)) return t.send(plain);
      const id = randomUUID();
      const pixel = `<img src="${openPixelUrl(id)}" width="1" height="1" alt="" style="display:block;border:0">`;
      let out = track?.opens ? { ...plain, html: plain.html.includes("</body>") ? plain.html.replace("</body>", `${pixel}</body>`) : `${plain.html}${pixel}` } : plain;
      if (msg.campaign) out = { ...out, html: trackCampaignHtml(out.html, msg.campaign.recipientId), headers: { ...out.headers, [`X-PM-Metadata-${CAMPAIGN_METADATA}`]: msg.campaign.recipientId } };
      // A customer's email, for a company that brings replies into Crewdesk: answers come back to an address of
      // this email's own, which says whose timeline they belong on. A hiccup here never stops the send.
      if (track?.companyId && track.customerId) {
        try {
          const { replyAddressFor } = await import("./emailReplies");
          const replyTo = await replyAddressFor(track.companyId, id, msg.fromName);
          if (replyTo) out = { ...out, replyTo };
        } catch { /* replies go where they went before */ }
      }
      try { await t.send(out); } catch (e) { await logEmail(id, msg, e); throw e; }
      await logEmail(id, msg, null);
      // Kept with the customer's emails as it went (without the tracking image). Keeping it never fails the send.
      if (track?.keep && track.companyId && track.customerId && !msg.bulk) {
        try {
          const { keepSentEmail } = await import("./emailReplies");
          await keepSentEmail({
            companyId: track.companyId, customerId: track.customerId, ...track.keep, to: msg.to, cc: msg.cc ?? [],
            subject: msg.subject, text: msg.text, html: plain.html, attached: (msg.attachments ?? []).map((a) => a.filename),
          });
        } catch (e) { console.error("A sent email couldn't be kept with the customer's emails:", (e as Error).message); }
      }
    },
  };
}
let wrapped: { of: EmailTransport; as: EmailTransport } | null = null;

/** Null when email isn't configured; callers skip the channel. Sends are noted in email_log. */
export const emailTransport = () => {
  if (!email) return null;
  if (wrapped?.of !== email) wrapped = { of: email, as: logged(email) };
  return wrapped.as;
};
export function setEmailTransport(t: EmailTransport | null) {
  email = t;
}

/** Account emails (password resets) that don't go through notification preferences. */
export async function sendSystemEmail(to: string, subject: string, text: string, html: string) {
  if (!email) {
    console.warn(`Email isn't configured (SMTP_URL); couldn't send "${subject}" to ${to}`);
    return false;
  }
  await emailTransport()!.send({ to, subject, text, html });
  return true;
}

// ---------- SMS ----------

export class SmsError extends Error {
  constructor(public code: number | undefined, message: string) {
    super(message);
  }
}

/** Twilio error code for a number that replied STOP. */
export const SMS_UNSUBSCRIBED = 21610;

export interface SmsTransport {
  send(to: string, body: string): Promise<void>;
}

/**
 * Twilio Programmable Messaging. Use a Messaging Service (TWILIO_MESSAGING_SERVICE_SID)
 * so Twilio handles STOP/HELP replies; US numbers also need A2P 10DLC registration.
 */
class TwilioSms implements SmsTransport {
  async send(to: string, body: string) {
    const sid = process.env.TWILIO_ACCOUNT_SID!;
    const auth = Buffer.from(`${sid}:${process.env.TWILIO_AUTH_TOKEN}`).toString("base64");
    const sender: Record<string, string> = process.env.TWILIO_MESSAGING_SERVICE_SID
      ? { MessagingServiceSid: process.env.TWILIO_MESSAGING_SERVICE_SID }
      : { From: process.env.TWILIO_FROM ?? "" };
    const res = await fetch(`https://api.twilio.com/2010-04-01/Accounts/${sid}/Messages.json`, {
      method: "POST",
      headers: { Authorization: `Basic ${auth}`, "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ To: to, Body: body, ...sender }),
    });
    if (!res.ok) {
      const err = (await res.json().catch(() => ({}))) as { code?: number; message?: string };
      throw new SmsError(err.code, err.message ?? `Twilio error ${res.status}`);
    }
  }
}

let sms: SmsTransport | null =
  process.env.TWILIO_ACCOUNT_SID && process.env.TWILIO_AUTH_TOKEN ? new TwilioSms() : null;

export const smsTransport = () => sms;
export function setSmsTransport(t: SmsTransport | null) {
  sms = t;
}

// ---------- Unsubscribe links ----------

const secret = () => process.env.JWT_SECRET ?? "dev-only-secret";
const sign = (payload: string) => createHmac("sha256", secret()).update(`unsubscribe:${payload}`).digest("base64url");

/** A link token that turns off one category's emails for one person. It doesn't expire. */
export function unsubscribeToken(employeeId: string, category: NotificationCategory) {
  const payload = Buffer.from(JSON.stringify({ e: employeeId, c: category })).toString("base64url");
  return `${payload}.${sign(payload)}`;
}

export function readUnsubscribeToken(token: string): { employeeId: string; category: NotificationCategory } | null {
  const [payload, sig] = token.split(".");
  if (!payload || !sig) return null;
  const expected = Buffer.from(sign(payload));
  const given = Buffer.from(sig);
  if (expected.length !== given.length || !timingSafeEqual(expected, given)) return null;
  try {
    const { e, c } = JSON.parse(Buffer.from(payload, "base64url").toString());
    return { employeeId: e, category: c };
  } catch {
    return null;
  }
}
