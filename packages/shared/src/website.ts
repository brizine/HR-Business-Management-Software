import { z } from "zod";
import { normalizePhone } from "./phone";

/**
 * The company's public website (Marketing → Website): what the site reads from Crewdesk (open or waiting
 * list, hours, towns served, the customer login link) and what its forms send back (requests for an estimate).
 */

/** Taking new customers ("open") or full for now ("waitlist"): the site's buttons follow this. */
export const WEBSITE_ACCEPTING = ["open", "waitlist"] as const;
export type WebsiteAccepting = (typeof WEBSITE_ACCEPTING)[number];

/** How the site's "Free estimate" buttons ask for service: the request form, or the instant estimate. */
export const WEBSITE_ASK = ["form", "instant"] as const;
export type WebsiteAsk = (typeof WEBSITE_ASK)[number];
/** The largest lawn the instant estimate prices online until the office sets its own (square feet). */
export const INSTANT_MAX_SQFT_DEFAULT = 20000;
/** What the instant estimate still needs before it can be switched on. */
export type InstantMissing = "page" | "enabled" | "template" | "outlines";
export const INSTANT_MISSING_WORDS: Record<InstantMissing, string> = {
  page: "The instant estimate page on the website (being built now).",
  enabled: "Requests from the website switched on (Marketing → Website).",
  template: "An estimate template for it to offer (choose one below).",
  outlines: "Map Code outlines for the area you serve (Settings → Lists & Fields → Map Codes).",
};

/** The tag a waiting-list request puts on its customer. Not "Waiting list": that already means work orders with no date. */
export const WANTS_A_SPOT_TAG = "Wants a spot";

/**
 * The services a request can be about, named and ordered as the company's website shows them. The two
 * at the end have pages of their own on the site but are part of the Eco Lawn Service.
 */
export const WEBSITE_SERVICES = [
  { key: "lawn-care-program", label: "Eco Lawn Service" },
  { key: "grub-control", label: "Grub Control" },
  { key: "flea-tick", label: "Flea & Tick Control" },
  { key: "mole-cricket", label: "Mole Cricket Control" },
  { key: "core-aeration", label: "Core Aeration" },
  { key: "soil-testing", label: "Soil Test" },
  { key: "weed-control", label: "Weed Control" },
  { key: "fertilization", label: "Fertilization" },
] as const;
export type WebsiteServiceKey = (typeof WEBSITE_SERVICES)[number]["key"];
const SERVICE_KEYS = WEBSITE_SERVICES.map((s) => s.key) as [WebsiteServiceKey, ...WebsiteServiceKey[]];
export const websiteServiceLabel = (key: string) => WEBSITE_SERVICES.find((s) => s.key === key)?.label ?? key;

export const WEBSITE_YARDS = [
  { key: "front", label: "Front yard only" },
  { key: "whole", label: "Front and back yard" },
] as const;
export type WebsiteYard = (typeof WEBSITE_YARDS)[number]["key"];
export const websiteYardLabel = (key: string | null | undefined) => WEBSITE_YARDS.find((y) => y.key === key)?.label ?? "";

export const WEBSITE_DAYS = ["mon", "tue", "wed", "thu", "fri", "sat", "sun"] as const;
export type WebsiteDay = (typeof WEBSITE_DAYS)[number];
export const WEBSITE_DAY_NAMES: Record<WebsiteDay, string> = { mon: "Monday", tue: "Tuesday", wed: "Wednesday", thu: "Thursday", fri: "Friday", sat: "Saturday", sun: "Sunday" };
/** A day's opening and closing time ("08:00", "17:00"), or null when closed. */
export type WebsiteHours = Record<WebsiteDay, { open: string; close: string } | null>;

/**
 * A town (or part of one) the company serves, with its ZIP codes when they are known. `city` is the town for
 * the mail where the name isn't one ("South Oklahoma City" is Oklahoma City to the post office).
 */
export interface WebsiteArea { name: string; city?: string | null; zips: string[] }

export interface WebsiteSettings {
  /** The site's forms may send requests here. Off until someone turns it on. */
  enabled: boolean;
  accepting: WebsiteAccepting;
  hours: WebsiteHours;
  areas: WebsiteArea[];
  /** Where the site's "Customer login" button goes (the old system's login until Crewdesk does the billing). */
  loginUrl: string | null;
  /** Request form or instant estimate (the instant estimate only once everything it needs is ready). */
  ask: WebsiteAsk;
  /** The estimate template the instant estimate offers: its program and add-ons. */
  instantTemplateId: string | null;
  /** Lawns bigger than this (square feet) aren't priced online: they go to the request form. */
  instantMaxSqFt: number;
}

const WEEKDAY = { open: "08:00", close: "17:00" };
export const WEBSITE_DEFAULTS: WebsiteSettings = {
  enabled: false,
  // Full until someone says otherwise: a new site never promises a spot the routes can't give.
  accepting: "waitlist",
  hours: { mon: WEEKDAY, tue: WEEKDAY, wed: WEEKDAY, thu: WEEKDAY, fri: WEEKDAY, sat: null, sun: null },
  areas: [],
  loginUrl: null,
  ask: "form",
  instantTemplateId: null,
  instantMaxSqFt: INSTANT_MAX_SQFT_DEFAULT,
};

/** The saved settings with every gap filled in. */
export function websiteSettings(saved: Partial<WebsiteSettings> | null | undefined): WebsiteSettings {
  const s = saved ?? {};
  const hours = { ...WEBSITE_DEFAULTS.hours };
  for (const d of WEBSITE_DAYS) if (s.hours && d in s.hours) hours[d] = s.hours[d] ?? null;
  return {
    enabled: s.enabled ?? WEBSITE_DEFAULTS.enabled,
    accepting: s.accepting === "open" ? "open" : s.accepting === "waitlist" ? "waitlist" : WEBSITE_DEFAULTS.accepting,
    hours,
    areas: Array.isArray(s.areas) ? s.areas.map((a) => ({ name: a.name, city: a.city || null, zips: a.zips ?? [] })) : [],
    loginUrl: s.loginUrl ?? null,
    ask: s.ask === "instant" ? "instant" : "form",
    instantTemplateId: s.instantTemplateId ?? null,
    instantMaxSqFt: typeof s.instantMaxSqFt === "number" && s.instantMaxSqFt > 0 ? Math.round(s.instantMaxSqFt) : INSTANT_MAX_SQFT_DEFAULT,
  };
}

const clock = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, "Use a time like 08:00");
const dayHours = z.object({ open: clock, close: clock }).refine((h) => h.open < h.close, "Closing has to be after opening").nullable();
const blankToNull = (v: unknown) => (typeof v === "string" && !v.trim() ? null : v);

export const websiteSettingsSchema = z.object({
  enabled: z.boolean(),
  accepting: z.enum(WEBSITE_ACCEPTING),
  hours: z.object({ mon: dayHours, tue: dayHours, wed: dayHours, thu: dayHours, fri: dayHours, sat: dayHours, sun: dayHours }),
  areas: z.array(z.object({
    name: z.string().trim().min(1, "Give the town a name").max(80),
    city: z.preprocess(blankToNull, z.string().trim().max(80).nullable()).optional(),
    zips: z.array(z.string().trim().regex(/^\d{5}$/, "ZIP codes are 5 digits")).max(60).default([]),
  })).max(40),
  loginUrl: z.preprocess(blankToNull, z.string().trim().url("Enter the whole address, starting with https://").max(500).nullable()),
  ask: z.enum(WEBSITE_ASK),
  instantTemplateId: z.preprocess(blankToNull, z.string().uuid("Choose an estimate template").nullable()),
  instantMaxSqFt: z.number({ invalid_type_error: "Type the largest lawn in square feet" }).int("Whole square feet").min(1000, "At least 1,000 sq ft").max(500000, "At most 500,000 sq ft"),
}).partial();
export type WebsiteSettingsInput = z.infer<typeof websiteSettingsSchema>;

/** "8 am", "5:30 pm". */
export function clockWords(hhmm: string) {
  const [h, m] = hhmm.split(":").map(Number);
  const hour = h % 12 || 12;
  return `${hour}${m ? `:${String(m).padStart(2, "0")}` : ""} ${h < 12 ? "am" : "pm"}`;
}

/**
 * Hours in words, days with the same times grouped: "Monday to Friday, 8 am to 5 pm" (closed days are left
 * out; no open days gives an empty list).
 */
export function hoursLines(hours: WebsiteHours): string[] {
  const out: string[] = [];
  let i = 0;
  while (i < WEBSITE_DAYS.length) {
    const h = hours[WEBSITE_DAYS[i]];
    if (!h) { i++; continue; }
    let j = i;
    while (j + 1 < WEBSITE_DAYS.length) {
      const next = hours[WEBSITE_DAYS[j + 1]];
      if (!next || next.open !== h.open || next.close !== h.close) break;
      j++;
    }
    const first = WEBSITE_DAY_NAMES[WEBSITE_DAYS[i]], last = WEBSITE_DAY_NAMES[WEBSITE_DAYS[j]];
    out.push(`${i === j ? first : `${first} to ${last}`}, ${clockWords(h.open)} to ${clockWords(h.close)}`);
    i = j + 1;
  }
  return out;
}

/** The town a ZIP code belongs to, from the towns served (the first that lists it), with the town for the mail. */
export function areaForZip(areas: WebsiteArea[], zip: string | null | undefined) {
  const z5 = (zip ?? "").trim().slice(0, 5);
  const a = z5 ? areas.find((x) => x.zips.includes(z5)) : undefined;
  return a ? { name: a.name, city: a.city || a.name } : null;
}

const tenDigits = (v: string) => {
  const d = v.replace(/\D/g, "");
  return d.length === 10 || (d.length === 11 && d.startsWith("1"));
};

/**
 * What a form on the site can be for. "estimate" is the estimate form on every page (saved as "waitlist"
 * while the company is full); the others are the site's Contact, Request Online Account and Start Service forms.
 */
export const WEBSITE_FORM_KINDS = ["estimate", "message", "account", "start"] as const;
export type WebsiteFormKind = (typeof WEBSITE_FORM_KINDS)[number];
/** What a saved request is: what the form was for, with "waitlist" for an estimate asked while full. */
export const WEBSITE_REQUEST_KINDS = ["estimate", "waitlist", "message", "account", "start", "portal", "instant"] as const;
export type WebsiteRequestKind = (typeof WEBSITE_REQUEST_KINDS)[number];
const KIND_WORDS: Record<WebsiteRequestKind, { badge: string; note: string; notice: string }> = {
  estimate: { badge: "Wants an estimate", note: "Website request: wants a free estimate.", notice: "Website: someone wants an estimate" },
  waitlist: { badge: "Wants a spot", note: "Website request: wants a spot on the waiting list.", notice: "Website: someone wants a spot" },
  message: { badge: "Sent a message", note: "Website message from the Contact Us page.", notice: "Website: someone sent a message" },
  account: { badge: "Wants an online account", note: "Website request: wants an online account.", notice: "Website: someone wants an online account" },
  start: { badge: "Wants to start service", note: "Website request: wants to start service.", notice: "Website: someone wants to start service" },
  /** Not from the website: a customer asking for a service from their portal. */
  portal: { badge: "Asked in the portal", note: "Customer portal: asked for a service.", notice: "Portal: a customer asked for a service" },
  /** The instant estimate: they shaded their lawn and got an estimate straight away. */
  instant: { badge: "Instant estimate", note: "Website instant estimate: shaded their lawn and was sent an estimate.", notice: "Website: an instant estimate was made" },
};

/**
 * What a customer sends from "Request a service" in their portal: what they'd like (services the office offers there,
 * ticked; or the website's list when the office offers none; a note; or both), where, and when. A re-treat ("something
 * isn't right since my last visit") says what they're seeing instead.
 */
export const portalRequestSchema = z.object({
  customerId: z.string().uuid(),
  propertyId: z.string().uuid().nullable().optional(),
  /** Services the office marked as ones customers can ask for. */
  serviceTypeIds: z.array(z.string().uuid()).max(12).default([]),
  services: z.array(z.string().trim().min(1).max(80)).max(12).default([]),
  message: z.string().trim().max(1000).default(""),
  /** "On or after" this day; blank: as soon as possible. */
  preferredDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable().optional(),
  retreat: z.boolean().default(false),
}).refine((r) => r.retreat || r.serviceTypeIds.length > 0 || r.services.length > 0 || r.message.length > 0, "Tell us what you'd like: tick a service or write a note")
  .refine((r) => !r.retreat || r.message.length > 0, "Tell us what you're seeing, so the tech knows what to look for");

/** The office's choices for requests from the portal. */
export const portalRequestOptionsSchema = z.object({
  /** Show the customer who pays the price of each service for their property. */
  showPrices: z.boolean().default(false),
  /** A problem reported within this many days of the last service is inside the guarantee (0: no guarantee said). */
  retreatDays: z.number().int().min(0).max(365).default(30),
  /** Put a request the office would only have to copy onto the waiting list there at once. */
  straightToWaitlist: z.boolean().default(false),
});
export type PortalRequestOptions = z.infer<typeof portalRequestOptionsSchema>;
export const DEFAULT_PORTAL_REQUEST_OPTIONS: PortalRequestOptions = { showPrices: false, retreatDays: 30, straightToWaitlist: false };
export function portalRequestOptions(raw: unknown): PortalRequestOptions {
  const r = portalRequestOptionsSchema.safeParse({ ...DEFAULT_PORTAL_REQUEST_OPTIONS, ...(raw && typeof raw === "object" ? raw : {}) });
  return r.success ? r.data : { ...DEFAULT_PORTAL_REQUEST_OPTIONS };
}
/** Photos sent with a request from the portal. */
export const PORTAL_REQUEST_PHOTOS = 4;
export const PORTAL_PHOTO_MAX_BYTES = 10 * 1024 * 1024;
export const PORTAL_PHOTO_TYPES = ["image/jpeg", "image/png", "image/webp", "image/heic", "image/heif", "image/gif"] as const;
/** Where a request from the portal stands, as the customer reads it. */
export const PORTAL_REQUEST_STATES = ["received", "answered", "listed", "scheduled", "done"] as const;
export type PortalRequestState = (typeof PORTAL_REQUEST_STATES)[number];
export function portalRequestStateWords(state: PortalRequestState, day?: string | null): string {
  const nice = day ? new Date(`${day}T12:00:00Z`).toLocaleDateString("en-US", { weekday: "short", month: "short", day: "numeric", timeZone: "UTC" }) : "";
  switch (state) {
    case "received": return "Received";
    case "answered": return "Answered";
    case "listed": return "On our list to be scheduled";
    case "scheduled": return nice ? `Scheduled for ${nice}` : "Scheduled";
    case "done": return nice ? `Done ${nice}` : "Done";
  }
}
/** How many requests one customer can send from the portal in a day. */
export const PORTAL_REQUESTS_A_DAY = 5;
/** The words for a request's kind: the badge on the office's list, the first line of the timeline note, the notification. */
export const websiteKindWords = (kind: string) => KIND_WORDS[(WEBSITE_REQUEST_KINDS as readonly string[]).includes(kind) ? (kind as WebsiteRequestKind) : "estimate"];

/**
 * A form sent from the site. The estimate form's first boxes are enough to call or text back, and the rest
 * (email, yard, a note) can come with them or be added a moment later (see the details schema below).
 * Only a message from the Contact Us page may come without a street address.
 */
export const websiteRequestSchema = z.object({
  /** Which company, where one Crewdesk serves several. */
  company: z.string().uuid().optional(),
  kind: z.enum(WEBSITE_FORM_KINDS).default("estimate"),
  name: z.string().trim().min(2, "Enter your name").max(120),
  street: z.string().trim().max(200).optional(),
  zip: z.string().trim().regex(/^\d{5}(-\d{4})?$/, "Enter a 5-digit ZIP").optional().or(z.literal("").transform(() => undefined)),
  phone: z.string().trim().max(40).refine(tenDigits, "Enter a 10-digit phone number").transform((v) => normalizePhone(v)),
  email: z.string().trim().toLowerCase().max(254).email("Enter a valid email").optional().or(z.literal("").transform(() => undefined)),
  yard: z.enum(["front", "whole"]).nullable().optional(),
  message: z.string().trim().max(2000).optional(),
  /** They ticked "text me about my estimate", and the words they agreed to. */
  textConsent: z.boolean().default(false),
  consentWording: z.string().trim().max(600).optional(),
  /** The service the page they were on is about, or the ones they ticked on the Start Service form. */
  service: z.enum(SERVICE_KEYS).optional(),
  services: z.array(z.enum(SERVICE_KEYS)).max(SERVICE_KEYS.length).optional(),
  /** Where the request came from: the page, the site that sent them, and an ad's campaign tags. */
  page: z.string().trim().max(300).optional(),
  referrer: z.string().trim().max(500).optional(),
  campaign: z.string().trim().max(300).optional(),
  /** Milliseconds between the form appearing and Continue: people take a few seconds, programs don't. */
  elapsedMs: z.number().int().nonnegative().max(86_400_000 * 7).optional(),
  /** A box people never see; only programs fill it in. */
  trap: z.string().max(300).optional(),
}).superRefine((v, ctx) => {
  if (v.kind !== "message" && (v.street ?? "").length < 4) ctx.addIssue({ code: z.ZodIssueCode.custom, path: ["street"], message: "Enter your street address" });
  if (v.kind === "message" && !(v.message ?? "").trim()) ctx.addIssue({ code: z.ZodIssueCode.custom, path: ["message"], message: "Tell us how we can help" });
});
export type WebsiteRequestInput = z.infer<typeof websiteRequestSchema>;

/** Step two: the rest, added to the request already saved. */
export const websiteRequestDetailsSchema = z.object({
  token: z.string().min(20).max(120),
  email: z.string().trim().toLowerCase().max(254).email("Enter a valid email").optional().or(z.literal("").transform(() => undefined)),
  services: z.array(z.enum(SERVICE_KEYS)).max(SERVICE_KEYS.length).default([]),
  yard: z.enum(["front", "whole"]).nullable().optional(),
  message: z.string().trim().max(2000).optional(),
});
export type WebsiteRequestDetailsInput = z.infer<typeof websiteRequestDetailsSchema>;

/**
 * What the instant estimate page sends once the visitor has shaded their lawn and given their details: the address
 * they picked, the shapes they drew (each lawn shape marked front or back; cut-outs take away), and who they are.
 * The server finds the address again, checks the shapes are at it, and works out the size and prices itself.
 */
const latLng = z.tuple([z.number().min(-90).max(90), z.number().min(-180).max(180)]);
export const instantShapeSchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("turf"), zone: z.enum(["front", "back"]), points: z.array(latLng).min(3, "An area needs at least 3 points").max(300) }),
  z.object({ kind: z.literal("cut"), points: z.array(latLng).min(3, "A cut-out needs at least 3 points").max(300) }),
]);
export const instantStartSchema = z.object({
  company: z.string().uuid().optional(),
  address: z.string().trim().min(5, "Type your street address").max(200),
  shapes: z.array(instantShapeSchema).min(1, "Shade your lawn on the photo first").max(40, "That's more shapes than a lawn needs: start over and shade it in fewer")
    .refine((l) => l.some((s) => s.kind === "turf"), "Shade your lawn on the photo first"),
  name: z.string().trim().min(2, "Enter your name").max(120),
  phone: z.string().trim().max(40).refine(tenDigits, "Enter a 10-digit phone number").transform((v) => normalizePhone(v)),
  email: z.string().trim().toLowerCase().max(254).email("Enter a valid email").optional().or(z.literal("").transform(() => undefined)),
  textConsent: z.boolean().default(false),
  consentWording: z.string().trim().max(600).optional(),
  page: z.string().trim().max(300).optional(),
  referrer: z.string().trim().max(500).optional(),
  campaign: z.string().trim().max(300).optional(),
  elapsedMs: z.number().int().nonnegative().max(86_400_000 * 7).optional(),
  trap: z.string().max(300).optional(),
});
export type InstantStartInput = z.infer<typeof instantStartSchema>;

/** What a job application from the site carries on top of the applicant's details (the same spam checks). */
export const websiteGuardSchema = z.object({
  elapsedMs: z.number().int().nonnegative().max(86_400_000 * 7).optional(),
  trap: z.string().max(300).optional(),
});

/** A request held back from the list, and why (nothing is thrown away: the office can let it through). */
export function websiteSpamReason(o: { trap?: string | null; elapsedMs?: number | null; texts: (string | null | undefined)[] }): string | null {
  if (o.trap && o.trap.trim()) return "A hidden box that people never see was filled in";
  if (o.elapsedMs == null) return "It was not sent from the website's form";
  if (o.texts.some((t) => t && /https?:\/\/|www\.|<a\s|\[url/i.test(t))) return "It has a web link where a name or address belongs";
  return null;
}
/**
 * The quickest a real person sends step one (a browser can fill every box in one tap). Anything faster is
 * asked to send again, which the site's form does by itself a moment later; a program that never retries is
 * turned away without a person ever being held up.
 */
export const WEBSITE_MIN_FILL_MS = 1500;

/** "Dana Whitfield" → first "Dana", last "Whitfield"; one word is a first name. */
export function splitName(full: string) {
  const parts = full.trim().split(/\s+/);
  return { firstName: parts[0] ?? "", lastName: parts.slice(1).join(" ") || null };
}

export const WEBSITE_REQUEST_STATUSES = ["new", "answered", "spam"] as const;
export type WebsiteRequestStatus = (typeof WEBSITE_REQUEST_STATUSES)[number];
