import { z } from "zod";
import { normalizePhone } from "./phone";

/**
 * The company's public website (Marketing → Website): what the site reads from Crewdesk (open or waiting
 * list, hours, towns served, the customer login link) and what its forms send back (requests for an estimate).
 */

/** Taking new customers ("open") or full for now ("waitlist"): the site's buttons follow this. */
export const WEBSITE_ACCEPTING = ["open", "waitlist"] as const;
export type WebsiteAccepting = (typeof WEBSITE_ACCEPTING)[number];

/** The tag a waiting-list request puts on its customer. Not "Waiting list": that already means work orders with no date. */
export const WANTS_A_SPOT_TAG = "Wants a spot";

/** What a visitor can tick on the request form. */
export const WEBSITE_SERVICES = [
  { key: "lawn-care-program", label: "Six-visit lawn care program" },
  { key: "weed-control", label: "Weed control" },
  { key: "fertilization", label: "Fertilization" },
  { key: "grub-control", label: "Grub control" },
  { key: "flea-tick", label: "Flea and tick" },
  { key: "core-aeration", label: "Core aeration" },
  { key: "soil-testing", label: "Soil testing" },
  { key: "mole-cricket", label: "Mole cricket control" },
] as const;
export type WebsiteServiceKey = (typeof WEBSITE_SERVICES)[number]["key"];
const SERVICE_KEYS = WEBSITE_SERVICES.map((s) => s.key) as [WebsiteServiceKey, ...WebsiteServiceKey[]];
export const websiteServiceLabel = (key: string) => WEBSITE_SERVICES.find((s) => s.key === key)?.label ?? key;

export const WEBSITE_YARDS = [
  { key: "front", label: "Front yard only" },
  { key: "whole", label: "Whole yard" },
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
}

const WEEKDAY = { open: "08:00", close: "17:00" };
export const WEBSITE_DEFAULTS: WebsiteSettings = {
  enabled: false,
  // Full until someone says otherwise: a new site never promises a spot the routes can't give.
  accepting: "waitlist",
  hours: { mon: WEEKDAY, tue: WEEKDAY, wed: WEEKDAY, thu: WEEKDAY, fri: WEEKDAY, sat: null, sun: null },
  areas: [],
  loginUrl: null,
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
 * Step one of the site's request form: enough to call or text back. It is saved the moment the visitor taps
 * Continue, so a request is never lost to a second screen.
 */
export const websiteRequestSchema = z.object({
  /** Which company, where one Crewdesk serves several. */
  company: z.string().uuid().optional(),
  name: z.string().trim().min(2, "Enter your name").max(120),
  street: z.string().trim().min(4, "Enter your street address").max(200),
  zip: z.string().trim().regex(/^\d{5}(-\d{4})?$/, "Enter a 5-digit ZIP").optional().or(z.literal("").transform(() => undefined)),
  phone: z.string().trim().max(40).refine(tenDigits, "Enter a 10-digit phone number").transform((v) => normalizePhone(v)),
  /** They ticked "text me about my estimate", and the words they agreed to. */
  textConsent: z.boolean().default(false),
  consentWording: z.string().trim().max(600).optional(),
  /** The service the page they were on is about, ticked for them on step two. */
  service: z.enum(SERVICE_KEYS).optional(),
  /** Where the request came from: the page, the site that sent them, and an ad's campaign tags. */
  page: z.string().trim().max(300).optional(),
  referrer: z.string().trim().max(500).optional(),
  campaign: z.string().trim().max(300).optional(),
  /** Milliseconds between the form appearing and Continue: people take a few seconds, programs don't. */
  elapsedMs: z.number().int().nonnegative().max(86_400_000 * 7).optional(),
  /** A box people never see; only programs fill it in. */
  trap: z.string().max(300).optional(),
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
