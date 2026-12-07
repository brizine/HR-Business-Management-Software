import { z } from "zod";
import { WEBSITE_SERVICES } from "./website";

/**
 * Lawn tips for the public website (Marketing → Website → Lawn Tips). The office writes each tip in Crewdesk: a
 * title, a summary, the tip's own words, the seasons it is for and whether it shows. The site lists the tips for
 * the season of the day first, and gives each a page of its own at /lawn-tips/<address>/.
 */

export const TIP_SEASONS = ["spring", "summer", "fall", "winter"] as const;
export type TipSeason = (typeof TIP_SEASONS)[number];
export const TIP_SEASON_LABELS: Record<TipSeason, string> = { spring: "Spring", summer: "Summer", fall: "Fall", winter: "Winter" };
/** The months each season covers, as the site reads them. */
export const TIP_SEASON_MONTHS: Record<TipSeason, string> = { spring: "March to May", summer: "June to August", fall: "September to November", winter: "December to February" };
/** The season a month (1 to 12) falls in. */
export const seasonOfMonth = (month: number): TipSeason => (["winter", "winter", "spring", "spring", "spring", "summer", "summer", "summer", "fall", "fall", "fall", "winter"] as const)[(((month - 1) % 12) + 12) % 12];
/** The season a day ("YYYY-MM-DD") falls in. */
export const seasonOfDay = (day: string): TipSeason => seasonOfMonth(Number(day.slice(5, 7)));
/** Whether a tip is for this season: one with no seasons ticked is for the whole year, and isn't put first for any of them. */
export const tipInSeason = (seasons: readonly string[], season: TipSeason) => seasons.includes(season);
/** "Spring and summer", "All year". */
export function tipSeasonWords(seasons: readonly string[]): string {
  const have = TIP_SEASONS.filter((s) => seasons.includes(s));
  if (!have.length || have.length === TIP_SEASONS.length) return "All year";
  const names = have.map((s, i) => (i ? TIP_SEASON_LABELS[s].toLowerCase() : TIP_SEASON_LABELS[s]));
  return names.length === 1 ? names[0] : `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}`;
}

/** The blanks a tip can carry; the site fills them in when it is built. */
export const TIP_FILL_INS = [
  { tag: "TOWNS", label: "The towns you serve" },
  { tag: "PHONE", label: "Your phone number" },
  { tag: "OR_TEXT", label: "\" or text\" (shows only when your number takes texts)" },
] as const;

export const TIP_TITLE_MAX = 110;
/** What Google shows under a link: too short says little, too long is cut off. */
export const TIP_SUMMARY_MIN = 50;
export const TIP_SUMMARY_MAX = 180;
export const TIP_BODY_MAX = 30_000;
/** The most tips a company keeps (the page stays a page). */
export const TIPS_MAX = 60;

/** "When to Water in July?" → "when-to-water-in-july": the tip's address on the site. */
export function tipSlug(title: string): string {
  return title.toLowerCase().normalize("NFKD").replace(/[̀-ͯ]/g, "").replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 60).replace(/-+$/, "");
}

const blankToNull = (v: unknown) => (typeof v === "string" && v.trim() === "" ? null : v);
const SERVICE_KEYS = WEBSITE_SERVICES.map((s) => s.key) as [string, ...string[]];

export const tipSchema = z.object({
  title: z.string().trim().min(3, "Give the tip a title").max(TIP_TITLE_MAX, `Keep the title to ${TIP_TITLE_MAX} characters`),
  summary: z.string().trim().min(TIP_SUMMARY_MIN, `Write a sentence or two for the summary (at least ${TIP_SUMMARY_MIN} characters)`).max(TIP_SUMMARY_MAX, `Keep the summary to ${TIP_SUMMARY_MAX} characters`),
  body: z.string().trim().min(1, "Write the tip").max(TIP_BODY_MAX, "That's longer than a tip can be"),
  seasons: z.array(z.enum(TIP_SEASONS)).max(4).default([]).transform((s) => TIP_SEASONS.filter((x) => s.includes(x))),
  /** The service the estimate form beside the tip is about; none for a general one. */
  service: z.preprocess(blankToNull, z.enum(SERVICE_KEYS).nullable()).optional(),
  published: z.boolean().default(true),
  /** The tip's address on the site; left out, it is made from the title. */
  slug: z.preprocess(blankToNull, z.string().trim().toLowerCase().regex(/^[a-z0-9]+(-[a-z0-9]+)*$/, "Use small letters, numbers and dashes for the address").max(60).nullable()).optional(),
});
export type TipInput = z.infer<typeof tipSchema>;

/** A tip as the office's list shows it. */
export interface WebsiteTip {
  id: string; slug: string; title: string; summary: string; body: string; seasons: TipSeason[]; service: string | null; published: boolean;
  /** For this season, so first on the site. */
  inSeason: boolean;
  /** A note from when the site was written, asking the office to check the tip's facts. It goes when the tip is saved. */
  confirmNote: string | null;
  updatedAt: string; updatedBy: string | null;
}

/** A tip as the website's build reads it. */
export interface SiteTip { slug: string; title: string; summary: string; service: string | null; seasons: string[]; body: string; confirm?: string }

/** Plain words out of a tip's HTML (for counting and for checking the wording). */
export const tipText = (html: string) => html.replace(/<[^>]+>/g, " ").replace(/&nbsp;/g, " ").replace(/&amp;/g, "&").replace(/\s+/g, " ").trim();

/**
 * Things worth a second look before a tip goes on the site. None of them stops a save. A lawn and pest company
 * shouldn't call a treatment safe in its advertising: say what is applied and when to go back on the lawn instead.
 */
export function tipWarnings(t: { title: string; summary: string; body: string }): string[] {
  const out: string[] = [];
  const words = `${t.title} ${t.summary} ${tipText(t.body)}`;
  const claim = /\bsafe(ly|r|st)?\b|\bharmless\b|\bnon-?toxic\b/i.exec(words);
  if (claim) out.push(`It says "${claim[0]}". Advertising shouldn't call a treatment safe or harmless: say what is applied and when people and pets can go back on the lawn instead.`);
  const unknown = [...new Set([...words.matchAll(/\{\{\s*([A-Za-z0-9_]+)\s*\}\}/g)].map((m) => m[1]).filter((tag) => !TIP_FILL_INS.some((f) => f.tag === tag)))];
  if (unknown.length) out.push(`{{${unknown[0]}}} isn't a blank the site fills in, so it would show as typed. The blanks are ${TIP_FILL_INS.map((f) => `{{${f.tag}}}`).join(", ")}.`);
  if (tipText(t.body).split(" ").filter(Boolean).length < 60) out.push("It's short. A tip of a few paragraphs gives a reader (and Google) more to go on.");
  return out;
}
