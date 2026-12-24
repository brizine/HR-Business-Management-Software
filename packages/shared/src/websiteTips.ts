import { z } from "./zodCompat";
import {
  COLUMN_DEFAULTS, DESIGN_DEFAULTS, PAGE_HIDDEN_BLOCKS, blocksOnBothScreens, designTexts, emailDesignSchema, htmlToDesign, newRow, pageHref,
  type Block, type BlockType, type EmailDesign, type Props,
} from "./emailDesign";
import { WEBSITE_SERVICES } from "./website";

/**
 * Lawn tips for the public website (Marketing → Website → Lawn Tips). The office builds each tip in Crewdesk with
 * the same builder as its email templates and estimate layouts (titles, paragraphs, lists, pictures, buttons, in
 * rows and columns), gives it a title and a summary, and says which seasons it is for and whether it shows. The
 * office drags the tips into order, and the site lists them in that order (marking the ones for the season of the
 * day "In season now"), each with a page of its own at /lawn-tips/<address>/.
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
/** Whether a tip is for this season (so marked "In season now"): one with no seasons ticked is for the whole year, and is never marked. */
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

/* ───────────── A tip in the builder ───────────── */

/**
 * What a tip's blocks start as, so a tip nobody has restyled reads like the rest of the website: its sizes, its
 * greys and its green links, with no space at the sides (the page has its own). Anything changed in the builder
 * shows on the site as it was set.
 */
const TIP_TEXT: Props = { font: "", size: 16, lineHeight: 1.75, color: "#666666", linkColor: "#4e7e0c", padTop: 6, padBottom: 6, padLeft: 0, padRight: 0 };
export const TIP_BLOCK_DEFAULTS: Partial<Record<BlockType, Props>> = {
  title: { font: "", level: "h2", size: 22, weight: "700", color: "#555555", linkColor: "#4e7e0c", lineHeight: 1.3, padTop: 16, padBottom: 4, padLeft: 0, padRight: 0 },
  paragraph: TIP_TEXT, text: TIP_TEXT, list: TIP_TEXT,
  image: { autoWidth: false, width: 100, align: "center", padTop: 8, padBottom: 8, padLeft: 0, padRight: 0 },
  button: { font: "", size: 16, weight: "700", bg: "#4e7e0c", color: "#ffffff", radius: 5, lineHeight: 1.5, cPadTop: 10, cPadBottom: 10, cPadLeft: 24, cPadRight: 24, align: "left", padLeft: 0, padRight: 0 },
  table: { font: "", size: 15, color: "#555555", lineHeight: 1.5, padLeft: 0, padRight: 0 },
  divider: { color: "#d5d5d5", padLeft: 0, padRight: 0 },
  spacer: { height: 24 },
  video: { padTop: 8, padBottom: 8 },
};
/** The blocks a tip doesn't offer: raw HTML and the email-only ones (social icons, icon rows, a menu). */
export const TIP_HIDDEN_BLOCKS = PAGE_HIDDEN_BLOCKS;
/**
 * How wide the tip is drawn in the builder: about the width the website gives a tip (its page is the tip alone, in
 * the middle, 928 wide on a computer; 900 is as wide as the builder draws).
 */
export const TIP_DESIGN_WIDTH = 900;
/** A tip's design drawn at that width, whatever width it was first built at. */
export const atTipWidth = (d: EmailDesign): EmailDesign => (d.p.width === TIP_DESIGN_WIDTH ? d : { ...d, p: { ...d.p, width: TIP_DESIGN_WIDTH } });
export const emptyTipDesign = (): EmailDesign => ({ v: 1, p: { ...DESIGN_DEFAULTS, width: TIP_DESIGN_WIDTH, bg: "#ffffff" }, rows: [] });
const tipBlock = (b: Block): Block => ({ ...b, p: { ...b.p, ...(TIP_BLOCK_DEFAULTS[b.type as BlockType] ?? {}) } });
/**
 * A tip written as plain formatted text (the site's first three, or one from the earlier editor) as a design:
 * its headings become titles, its lists list blocks and the rest paragraphs, looking as they did on the site.
 */
export function tipDesignFromHtml(html: string): EmailDesign {
  const blocks = htmlToDesign(html).rows.flatMap((r) => r.columns.flatMap((c) => c.blocks)).map(tipBlock);
  if (!blocks.length) return emptyTipDesign();
  const row = newRow([12], blocks);
  row.columns[0].p = { ...COLUMN_DEFAULTS, padTop: 0, padBottom: 0 };
  return { ...emptyTipDesign(), rows: [row] };
}
/** A picture kept in Crewdesk (uploaded in the builder): its id, from the address the design holds. */
export const tipPictureId = (src: string): string | null => /\/public\/email-image\/([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})(?:$|[?#])/i.exec(src.trim())?.[1]?.toLowerCase() ?? null;

export const tipSchema = z.object({
  title: z.string().trim().min(3, "Give the tip a title").max(TIP_TITLE_MAX, `Keep the title to ${TIP_TITLE_MAX} characters`),
  summary: z.string().trim().min(TIP_SUMMARY_MIN, `Write a sentence or two for the summary (at least ${TIP_SUMMARY_MIN} characters)`).max(TIP_SUMMARY_MAX, `Keep the summary to ${TIP_SUMMARY_MAX} characters`),
  /** The tip as built in the builder. The site's page is drawn from it. */
  design: emailDesignSchema.optional(),
  /** The tip as plain formatted text: what is kept when there is no design. */
  body: z.string().trim().max(TIP_BODY_MAX, "That's longer than a tip can be").optional(),
  seasons: z.array(z.enum(TIP_SEASONS)).max(4).default([]).transform((s) => TIP_SEASONS.filter((x) => s.includes(x))),
  /** A service the tip is about. Not shown anywhere now: it used to pick the estimate form beside the tip, which has gone. */
  service: z.preprocess(blankToNull, z.enum(SERVICE_KEYS).nullable()).optional(),
  published: z.boolean().default(true),
  /** The tip's address on the site; left out, it is made from the title. */
  slug: z.preprocess(blankToNull, z.string().trim().toLowerCase().regex(/^[a-z0-9]+(-[a-z0-9]+)*$/, "Use small letters, numbers and dashes for the address").max(60).nullable()).optional(),
}).refine((t) => !!t.design || !!t.body, { path: ["body"], message: "Write the tip" });
export type TipInput = z.infer<typeof tipSchema>;
/** The tips dragged into a new order: their ids, top first. Any left out keep their places after these. */
export const tipOrderSchema = z.object({ ids: z.array(z.string().guid()).min(1).max(TIPS_MAX) });

/** A tip as the office's list shows it. */
export interface WebsiteTip {
  id: string; slug: string; title: string; summary: string; body: string; seasons: TipSeason[]; service: string | null; published: boolean;
  /** The tip in the builder. One written before the builder comes as a design made from its words. */
  design: EmailDesign;
  /** For this season: marked "In season now" on the site. (Where it sits in the list is the office's own order.) */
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
export function tipWarnings(t: { title: string; summary: string; body?: string; design?: EmailDesign | null }): string[] {
  const out: string[] = [];
  // Phone-only settings (the Mobile view's) are checked too: a phone's own picture needs its words as well.
  const blocks = t.design ? blocksOnBothScreens(t.design) : [];
  const said = t.design ? tipText(designTexts(t.design).join(" ")) : tipText(t.body ?? "");
  const words = `${t.title} ${t.summary} ${said}`;
  const claim = /\bsafe(ly|r|st)?\b|\bharmless\b|\bnon-?toxic\b/i.exec(words);
  if (claim) out.push(`It says "${claim[0]}". Advertising shouldn't call a treatment safe or harmless: say what is applied and when people and pets can go back on the lawn instead.`);
  const unknown = [...new Set([...words.matchAll(/\{\{\s*([A-Za-z0-9_]+)\s*\}\}/g)].map((m) => m[1]).filter((tag) => !TIP_FILL_INS.some((f) => f.tag === tag)))];
  if (unknown.length) out.push(`{{${unknown[0]}}} isn't a blank the site fills in, so it would show as typed. The blanks are ${TIP_FILL_INS.map((f) => `{{${f.tag}}}`).join(", ")}.`);
  // Counted once: a phone's own words repeat the computer's.
  if ((t.design ? tipText(designTexts(t.design, false).join(" ")) : said).split(" ").filter(Boolean).length < 60) out.push("It's short. A tip of a few paragraphs gives a reader (and Google) more to go on.");
  const pictures = blocks.filter((b) => b.type === "image" && String(b.p.src ?? "").trim());
  if (pictures.some((b) => !tipPictureId(String(b.p.src)))) out.push("A picture is at another website's address, so it's left off your site. Upload the picture itself with Add image instead.");
  if (pictures.some((b) => tipPictureId(String(b.p.src)) && !String(b.p.alt ?? "").trim())) out.push("A picture has no Alternate text. A few words saying what it shows help people who can't see it, and Google.");
  if (blocks.some((b) => b.type === "button" && !pageHref(b.p.href))) out.push("A button has no link, so it's left off the site. Give it a web address, or one of your own pages such as /free-estimate/.");
  if (blocks.some((b) => TIP_HIDDEN_BLOCKS.includes(b.type as BlockType))) out.push("HTML, Social, Icons and Menu blocks are for emails: the website leaves them out.");
  return out;
}
