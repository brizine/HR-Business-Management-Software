import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import sanitizeHtml from "sanitize-html";
import { and, asc, eq, ne, sql } from "drizzle-orm";
import {
  TIPS_MAX, TIP_SEASONS, WEBSITE_SERVICES, seasonOfDay, tipInSeason, tipSlug,
  type SiteTip, type TipInput, type TipSeason, type WebsiteTip,
} from "@crewdesk/shared";
import { db } from "../db";
import { companies, employees, websiteTips } from "../db/schema";
import { HttpError } from "./errors";
import { companyToday } from "./payRates";
import { findWebsiteDir } from "./sitePreview";

/**
 * Lawn tips for the public website. The office keeps them under Marketing → Website → Lawn Tips; the website's
 * build reads the ones that are shown. The first time the office opens Lawn Tips, the list starts from the three
 * tips the site came with, so nothing on the site changes until someone changes a tip.
 */

const LINK_OK = /^(https?:\/\/|mailto:|tel:|\/(?!\/))/i;

/** A tip's words as saved: headings, paragraphs, lists, bold, italics and links. Nothing that could run on the site. */
export function cleanTipHtml(html: string): string {
  return sanitizeHtml(html, {
    allowedTags: ["p", "br", "strong", "b", "em", "i", "u", "s", "a", "h1", "h2", "h3", "ul", "ol", "li", "blockquote", "hr"],
    allowedAttributes: { a: ["href"], p: ["style"], h3: ["style"] },
    allowedStyles: { "*": { "text-align": [/^(left|right|center)$/] } },
    allowedSchemes: ["http", "https", "mailto", "tel"],
    allowProtocolRelative: false,
    // The tip's title is the page's heading, so every heading inside it is the next size down.
    transformTags: { h1: "h3", h2: "h3", b: "strong", i: "em" },
  })
    // A link goes to a web address, an email, a phone number, or one of the site's own pages ("/weed-control/").
    // Any other link is taken off and its words are kept.
    .replace(/<a(?: href="([^"]*)")?>([\s\S]*?)<\/a>/g, (whole, href: string | undefined, words: string) => (href && LINK_OK.test(href.trim()) ? whole : words))
    .trim();
}

type BuiltIn = { slug: string; title: string; summary: string; service?: string; seasons?: string[]; body: string; confirm?: string };
/** The three tips the site came with (apps/website/src/tips.json), which the office's list starts from. None when the site isn't beside this server. */
export function builtInTips(): BuiltIn[] {
  const dir = process.env.WEBSITE_DIR ?? findWebsiteDir();
  const file = dir ? join(dir, "src", "tips.json") : null;
  if (!file || !existsSync(file)) return [];
  try {
    const list = JSON.parse(readFileSync(file, "utf8"));
    return Array.isArray(list) ? list.filter((t) => t && typeof t.slug === "string" && typeof t.title === "string" && typeof t.body === "string") : [];
  } catch {
    return [];
  }
}

const seasonsOf = (list: unknown): TipSeason[] => TIP_SEASONS.filter((s) => Array.isArray(list) && list.includes(s));
const serviceOf = (key: unknown) => (WEBSITE_SERVICES.some((s) => s.key === key) ? (key as string) : null);

/** Starts the office's list from the site's own tips, once. After this the site shows what is kept here. Says whether this call was the start. */
export async function startTips(companyId: string): Promise<boolean> {
  return db.transaction(async (tx) => {
    const [c] = await tx.select({ at: companies.websiteTipsStartedAt }).from(companies).where(eq(companies.id, companyId)).for("update");
    if (!c || c.at) return false;
    const own = builtInTips();
    if (own.length) {
      await tx.insert(websiteTips).values(own.map((t) => ({
        companyId, slug: tipSlug(t.slug) || tipSlug(t.title), title: t.title, summary: t.summary ?? "", body: cleanTipHtml(t.body),
        seasons: seasonsOf(t.seasons), service: serviceOf(t.service), published: true, confirmNote: t.confirm ?? null,
      }))).onConflictDoNothing();
    }
    await tx.update(companies).set({ websiteTipsStartedAt: new Date() }).where(eq(companies.id, companyId));
    return true;
  });
}

/** The office's list: tips for this season first, then the rest, each by title. Hidden ones are in it too. */
export async function listTips(companyId: string): Promise<{ season: TipSeason; tips: WebsiteTip[] }> {
  await startTips(companyId);
  const season = seasonOfDay(await companyToday(companyId));
  const rows = await db.select({ t: websiteTips, first: employees.firstName, last: employees.lastName }).from(websiteTips)
    .leftJoin(employees, eq(employees.id, websiteTips.updatedById)).where(eq(websiteTips.companyId, companyId)).orderBy(asc(websiteTips.title));
  const tips = rows.map(({ t, first, last }): WebsiteTip => ({
    id: t.id, slug: t.slug, title: t.title, summary: t.summary, body: t.body, seasons: seasonsOf(t.seasons), service: t.service, published: t.published,
    inSeason: tipInSeason(t.seasons, season), confirmNote: t.confirmNote, updatedAt: t.updatedAt.toISOString(), updatedBy: first ? `${first} ${last ?? ""}`.trim() : null,
  }));
  return { season, tips: [...tips.filter((t) => t.inSeason), ...tips.filter((t) => !t.inSeason)] };
}

/** An address nobody else on the list has: the one asked for, or the title's, with a number after it when taken. */
async function freeSlug(companyId: string, wanted: string, exceptId?: string): Promise<string> {
  const base = tipSlug(wanted) || "tip";
  const taken = new Set((await db.select({ slug: websiteTips.slug }).from(websiteTips)
    .where(and(eq(websiteTips.companyId, companyId), exceptId ? ne(websiteTips.id, exceptId) : undefined))).map((r) => r.slug));
  if (!taken.has(base)) return base;
  for (let n = 2; n < 200; n++) { const s = `${base.slice(0, 56)}-${n}`; if (!taken.has(s)) return s; }
  throw new HttpError(400, "Give the tip a different address");
}

function cleaned(b: TipInput) {
  const body = cleanTipHtml(b.body);
  if (!body.replace(/<[^>]+>/g, "").trim()) throw new HttpError(400, "Write the tip");
  return { title: b.title, summary: b.summary, body, seasons: b.seasons, service: b.service ?? null, published: b.published };
}

export async function addTip(companyId: string, by: string, b: TipInput) {
  await startTips(companyId);
  const [{ n }] = await db.select({ n: sql<number>`count(*)::int` }).from(websiteTips).where(eq(websiteTips.companyId, companyId));
  if (n >= TIPS_MAX) throw new HttpError(400, `Up to ${TIPS_MAX} tips. Delete one you no longer show first`);
  const [row] = await db.insert(websiteTips).values({ companyId, ...cleaned(b), slug: await freeSlug(companyId, b.slug || b.title), updatedById: by }).returning({ id: websiteTips.id });
  return row.id;
}

/** Saves a tip. The office has now read it, so the note asking them to check it goes. A new address is taken only when it's asked for. */
export async function saveTip(companyId: string, id: string, by: string, b: TipInput) {
  const [was] = await db.select().from(websiteTips).where(and(eq(websiteTips.id, id), eq(websiteTips.companyId, companyId)));
  if (!was) throw new HttpError(404, "Tip not found");
  const slug = b.slug && b.slug !== was.slug ? await freeSlug(companyId, b.slug, id) : was.slug;
  if (b.slug && slug !== tipSlug(b.slug)) throw new HttpError(400, "Another tip already has that address");
  await db.update(websiteTips).set({ ...cleaned(b), slug, confirmNote: null, updatedById: by, updatedAt: new Date() }).where(eq(websiteTips.id, id));
  return id;
}

export async function deleteTip(companyId: string, id: string) {
  const gone = await db.delete(websiteTips).where(and(eq(websiteTips.id, id), eq(websiteTips.companyId, companyId))).returning({ id: websiteTips.id });
  if (!gone.length) throw new HttpError(404, "Tip not found");
}

/**
 * The tips the website shows, for its build: the ones marked shown, in the office's order. Null until the office
 * has opened Lawn Tips, which tells the site to use its own.
 */
export async function siteTips(companyId: string): Promise<SiteTip[] | null> {
  const [c] = await db.select({ at: companies.websiteTipsStartedAt }).from(companies).where(eq(companies.id, companyId));
  if (!c?.at) return null;
  const rows = await db.select().from(websiteTips).where(and(eq(websiteTips.companyId, companyId), eq(websiteTips.published, true))).orderBy(asc(websiteTips.title));
  return rows.map((t) => ({ slug: t.slug, title: t.title, summary: t.summary, service: t.service, seasons: seasonsOf(t.seasons), body: t.body, ...(t.confirmNote ? { confirm: t.confirmNote } : {}) }));
}
