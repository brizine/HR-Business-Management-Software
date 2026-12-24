import { z } from "./zodCompat";

/** Texting customers from the company's own number: what can be sent, and how replies are read. */

/** Ten segments' worth, the most Homeworks lets a text be. */
export const TEXT_MAX = 1600;
export const textBodySchema = z.object({
  body: z.string().trim().min(1, "Write the text").max(TEXT_MAX, `Keep it under ${TEXT_MAX} characters`),
});

// The GSM-7 alphabet (plus its extension table, which counts double). Anything else makes the text UCS-2.
const GSM = "@£$¥èéùìòÇ\nØø\rÅåΔ_ΦΓΛΩΠΨΣΘΞÆæßÉ !\"#¤%&'()*+,-./0123456789:;<=>?¡ABCDEFGHIJKLMNOPQRSTUVWXYZÄÖÑÜ§¿abcdefghijklmnopqrstuvwxyzäöñüà";
const GSM_EXT = "^{}\\[~]|€";

/** How many text messages (segments) this body is sent as, and its length as the carrier counts it. */
export function textSegments(body: string): { segments: number; length: number; unicode: boolean } {
  const chars = [...body];
  const unicode = chars.some((c) => !GSM.includes(c) && !GSM_EXT.includes(c));
  const length = unicode ? chars.reduce((n, c) => n + (c.codePointAt(0)! > 0xffff ? 2 : 1), 0) : chars.reduce((n, c) => n + (GSM_EXT.includes(c) ? 2 : 1), 0);
  if (!length) return { segments: 0, length, unicode };
  const [single, multi] = unicode ? [70, 67] : [160, 153];
  return { segments: length <= single ? 1 : Math.ceil(length / multi), length, unicode };
}

/** Replies that mean "stop texting me" and "start again" (carriers' standard words). */
const STOP_WORDS = new Set(["STOP", "STOPALL", "UNSUBSCRIBE", "CANCEL", "END", "QUIT", "OPTOUT", "OPT-OUT", "REVOKE"]);
const START_WORDS = new Set(["START", "UNSTOP", "YES", "OPTIN", "OPT-IN"]);
export function textKeyword(body: string): "stop" | "start" | null {
  const w = body.trim().toUpperCase().replace(/[.!]+$/, "");
  return STOP_WORDS.has(w) ? "stop" : START_WORDS.has(w) && w !== "YES" ? "start" : null;
}

/** Words in a text, as the box under it counts them. */
export const textWords = (body: string) => (body.trim() ? body.trim().split(/\s+/).length : 0);

/** The Text Messages list: every conversation, the unread ones, those still open / marked done, or those with a number that isn't anyone's yet. */
export const TEXT_FILTERS = ["all", "unread", "mine", "open", "done", "unknown"] as const;
export type TextFilter = (typeof TEXT_FILTERS)[number];
export const TEXT_THREAD_STATUSES = ["open", "done"] as const;
export type TextThreadStatus = (typeof TEXT_THREAD_STATUSES)[number];

/** Two letters for the round badge beside a name ("John Example" → "JE"); a phone number gets "#". */
export function textInitials(name: string | null | undefined): string {
  const parts = (name ?? "").replace(/[^\p{L}\p{N}\s]/gu, " ").trim().split(/\s+/).filter(Boolean);
  if (!parts.length || /^\d/.test(parts[0])) return "#";
  return (parts[0][0] + (parts.length > 1 ? parts[parts.length - 1][0] : "")).toUpperCase();
}

export const TEXT_GROUP_NAME_MAX = 80;
export const textGroupSchema = z.object({ name: z.string().trim().min(1, "Give the group a name").max(TEXT_GROUP_NAME_MAX) });

/** Who a text goes to from the Send Text Messages tab: any mix of customers, employees, groups, crews and typed numbers. */
export const textSendSchema = z.object({
  body: z.string().trim().min(1, "Write the text").max(TEXT_MAX, `Keep it under ${TEXT_MAX} characters`),
  customerIds: z.array(z.string().guid()).max(5000).default([]),
  employeeIds: z.array(z.string().guid()).max(1000).default([]),
  groupIds: z.array(z.string().guid()).max(100).default([]),
  crewIds: z.array(z.string().guid()).max(100).default([]),
  phones: z.array(z.string().trim().min(7).max(30)).max(100).default([]),
  /** To go later rather than now. */
  sendAt: z.string().datetime({ offset: true }).nullish(),
  /**
   * What a text to more than one customer is: about their service, or an offer. Only asked when the company holds
   * offers to customers who agreed to them (its "offersNeedAgreement" texting choice); otherwise it isn't needed.
   */
  kind: z.enum(["service", "offer"]).optional(),
  /**
   * Before sending: only say who on it hasn't agreed to texts (customers without Agreed to texts, and typed numbers,
   * which have no record), so the screen can ask first. Nothing is sent.
   */
  check: z.boolean().optional(),
  /** Leave out the customers who haven't agreed to texts (and typed numbers). */
  onlyAgreed: z.boolean().optional(),
  /** The one customer it's to told the sender they agree to texts: recorded before it goes. */
  agreedCustomerIds: z.array(z.string().guid()).max(1).optional(),
});
export type TextSend = z.infer<typeof textSendSchema>;

/**
 * A text to many customers goes to every customer who can be texted, unless the company chose to hold offers to
 * customers who agreed to them. Then the office says which of two things the text is: about their service (a
 * delay, a schedule change, a reminder), which still goes to everyone, or an offer or news, which goes only to
 * customers who agreed to offers by text.
 */
export const TEXT_KINDS = ["service", "offer"] as const;
export type TextKind = (typeof TEXT_KINDS)[number];
export const TEXT_KIND_LABELS: Record<TextKind, string> = {
  service: "About their service (a delay, a schedule change, a reminder)",
  offer: "An offer or news (goes only to customers who agreed to offers by text)",
};

/** Why someone on a send was left out. */
export const TEXT_SKIP_REASONS = {
  no_number: "No mobile number", opted_out: "Replied STOP", sample: "Sample customer", duplicate: "Same number as someone else on the list",
  no_consent: "Hasn't agreed to offers by text", no_record: "No record that this number agreed to offers by text",
  no_service_consent: "Hasn't agreed to texts about their service",
} as const;
export type TextSkipReason = keyof typeof TEXT_SKIP_REASONS;

/* ───────────── The office's texting choices ───────────── */

export const TEXT_DAYS = ["sun", "mon", "tue", "wed", "thu", "fri", "sat"] as const;
export type TextDay = (typeof TEXT_DAYS)[number];
export const TEXT_DAY_LABELS: Record<TextDay, string> = { sun: "Sunday", mon: "Monday", tue: "Tuesday", wed: "Wednesday", thu: "Thursday", fri: "Friday", sat: "Saturday" };
const clock = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, "Pick a time");
/** A day's open hours ("08:00" to "17:00"), or null when closed. */
const dayHours = z.object({ open: clock, close: clock }).refine((h) => h.open < h.close, "Closing has to be after opening").nullable();

export const textingOptionsSchema = z.object({
  /** A text sent back by itself when someone texts outside office hours. */
  autoReply: z.object({
    enabled: z.boolean(),
    message: z.string().trim().max(480),
    hours: z.object({ sun: dayHours, mon: dayHours, tue: dayHours, wed: dayHours, thu: dayHours, fri: dayHours, sat: dayHours }),
  }).refine((a) => !a.enabled || a.message.length > 0, "Write the after-hours reply"),
  /** A text sent by itself to someone whose call was missed. */
  missedCall: z.object({ enabled: z.boolean(), message: z.string().trim().max(480) }).refine((m) => !m.enabled || m.message.length > 0, "Write the missed-call text"),
  /**
   * Whether an offer sent to several customers goes only to customers with their own recorded agreement to offers
   * by text. Off unless the office turns it on: the company's texting authorization covers its texts, so an offer
   * goes to every customer who can be texted, like any other text.
   */
  offersNeedAgreement: z.boolean().optional(),
  /** With offers held to an agreement: whether the customer portal asks customers if they'd like offers and news by text. */
  offersInPortal: z.boolean().optional(),
  /**
   * Whether an invoice, estimate or receipt goes by text only to a customer with their own recorded agreement to texts
   * about their service. Off unless the office turns it on: then one without it goes by email (or is left for a call).
   */
  serviceTextsNeedAgreement: z.boolean().optional(),
  /**
   * One text sent back when someone replies STOP, telling them they're off the list. Off until the office turns it
   * on (the phone service or the carrier may already send one of its own).
   */
  stopReply: z.object({ enabled: z.boolean(), message: z.string().trim().max(320) }).refine((m) => !m.enabled || m.message.length > 0, "Write the STOP confirmation").optional(),
  /**
   * Whether a customer can have their portal sign-in code sent by text (to the mobile number on their account) as
   * well as by email. Off until the office turns it on.
   */
  portalCodes: z.boolean().optional(),
});
export type TextingChoices = z.infer<typeof textingOptionsSchema>;
/** The choices with every one filled in (what the server hands back). */
export type TextingChoicesFilled = TextingChoices & { stopReply: NonNullable<TextingChoices["stopReply"]> };

/** How a long job (bringing in past texts, copying customers to the phone service) is going. */
export interface TextingJob { startedAt: string; finishedAt?: string | null; done: number; total: number; added: number; error?: string | null }
export interface TextingOptions extends Partial<TextingChoices> { history?: TextingJob | null; contacts?: TextingJob | null }

const weekdays = { open: "08:00", close: "17:00" };
export const DEFAULT_TEXTING_CHOICES: TextingChoicesFilled = {
  autoReply: { enabled: false, message: "Thanks for your text! Our office is closed right now. We'll get back to you when we open.", hours: { sun: null, mon: weekdays, tue: weekdays, wed: weekdays, thu: weekdays, fri: weekdays, sat: null } },
  missedCall: { enabled: false, message: "Sorry we missed your call! This is {{COMPANY_NAME}}. Text us here and we'll get right back to you." },
  offersNeedAgreement: false,
  offersInPortal: false,
  serviceTextsNeedAgreement: false,
  portalCodes: false,
  stopReply: { enabled: false, message: "{{COMPANY_NAME}}: you're unsubscribed and won't get any more texts from us. Reply START to get them again." },
};
export const textingChoices = (o: TextingOptions | null | undefined): TextingChoicesFilled => ({ ...textingChoicesBase(o), serviceTextsNeedAgreement: o?.serviceTextsNeedAgreement ?? false, stopReply: o?.stopReply ?? DEFAULT_TEXTING_CHOICES.stopReply });
const textingChoicesBase = (o: TextingOptions | null | undefined): TextingChoices => ({ autoReply: o?.autoReply ?? DEFAULT_TEXTING_CHOICES.autoReply, missedCall: o?.missedCall ?? DEFAULT_TEXTING_CHOICES.missedCall, offersNeedAgreement: o?.offersNeedAgreement ?? false, offersInPortal: o?.offersInPortal ?? false, portalCodes: o?.portalCodes ?? false });

/** How long a portal sign-in code works, and how many a number can be sent by text in a day. */
export const PORTAL_CODE_MINUTES = 15;
export const PORTAL_TEXT_CODES_A_DAY = 5;
/** The text that carries a portal sign-in code. */
export const signInCodeText = (company: string, code: string) => `${code} is your ${company} sign-in code. It works for ${PORTAL_CODE_MINUTES} minutes. If you didn't ask for it, ignore this text.`;
const SIGN_IN_CODE_RE = /^\d{6}( is your [\s\S]{1,160}? sign-in code\.)/;
/**
 * A sign-in code's text as Crewdesk keeps it: the same words without the code, so nobody reading the conversation
 * can sign in with it. Any other text comes back as it is.
 */
export const withoutSignInCode = (body: string) => body.replace(SIGN_IN_CODE_RE, "••••••$1");

/** A wall clock time in a time zone, as { day, minutes since midnight }. */
export function clockIn(at: Date, timeZone: string): { day: TextDay; minutes: number } {
  const parts = new Intl.DateTimeFormat("en-US", { timeZone, weekday: "short", hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).formatToParts(at);
  const get = (t: string) => parts.find((p) => p.type === t)?.value ?? "";
  return { day: get("weekday").toLowerCase().slice(0, 3) as TextDay, minutes: Number(get("hour")) * 60 + Number(get("minute")) };
}
const mins = (hhmm: string) => Number(hhmm.slice(0, 2)) * 60 + Number(hhmm.slice(3));

/** Whether the office is open at this moment, by its texting hours. */
export function officeOpen(hours: TextingChoices["autoReply"]["hours"], at: Date, timeZone: string): boolean {
  const { day, minutes } = clockIn(at, timeZone);
  const h = hours[day];
  return !!h && minutes >= mins(h.open) && minutes < mins(h.close);
}

export const textQuietSchema = z.object({ start: clock, end: clock }).refine((q) => q.start !== q.end, "Pick two different times").nullable();
export type TextQuiet = z.infer<typeof textQuietSchema>;
/** Whether it's inside someone's quiet hours (which may run past midnight: 21:00 to 07:00). */
export function inQuietHours(q: { start: string; end: string } | null | undefined, at: Date, timeZone: string): boolean {
  if (!q) return false;
  const { minutes } = clockIn(at, timeZone);
  const s = mins(q.start), e = mins(q.end);
  return s < e ? minutes >= s && minutes < e : minutes >= s || minutes < e;
}

export const textQuickReplySchema = z.object({ title: z.string().trim().min(1, "Give it a short name").max(60), body: z.string().trim().min(1, "Write the reply").max(TEXT_MAX) });

/** Pictures on a text: what can be sent, and how big (carriers turn away large ones). */
export const TEXT_MEDIA_TYPES = ["image/jpeg", "image/png", "image/gif"] as const;
export const TEXT_MEDIA_MAX_BYTES = 1_500_000;
/** How far back past conversations can be brought in. */
export const TEXT_HISTORY_DAYS = [30, 90, 365] as const;
